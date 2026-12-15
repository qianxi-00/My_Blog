"""Agentic-SAG2 Zero-Vector Corpus Indexer & Incremental Synchronizer.

Builds and incrementally maintains the sanitized read-only knowledge volume at
`SAG2_DATA_DIR` (default `/data/sag2`):
  - `sag2_corpus.db`            (SQLite FTS5 + passage store + BM25 IDF term stats; ZERO PII tables)
  - `docs/{articles,hotspots,prompts,forum}/*.md`  (Read-only Markdown tree for sandbox Read/Grep/Glob)
  - `analytics_snapshot.json`   (Anonymized aggregate stats for admin workspace; ZERO PII)

Security guarantees:
- Reads `blog.db` via strict read-only URI (`?mode=ro` + `PRAGMA query_only = ON`).
- Copies ONLY public/published content:
  * `articles` (`status = 'published'`)
  * `hot_topics` (`status = 'published'`) + `hot_topic_bodies` + tags + series metadata
  * `prompts` (`status = 'approved'`)
  * `forum_threads` + `forum_posts` (`status = 'approved'` and `is_hidden = 0`)
  * `comments` (`status = 'approved'`) attached to published articles/hotspots
- NEVER reads or copies `users`, `admins`, `email_verification_codes`, `subscribers`,
  passwords, emails, IP addresses, or user identifiers.
- Stores `sag2_corpus.db` with `PRAGMA journal_mode = DELETE` so the read-only Docker
  sandbox container (`:ro` volume mount) can open it with `?mode=ro` without needing
  to create `-wal`/`-shm` sidecar files.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import logging
import math
import os
import re
import sqlite3
import tempfile
import threading
import time
from collections import Counter
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterable, Iterator, List, Optional, Sequence, Tuple

try:
    import fcntl
except ImportError:  # pragma: no cover
    fcntl = None  # type: ignore

from .sag2_retriever import (
    ANALYTICS_SNAPSHOT_FILENAME,
    CORPUS_DB_FILENAME,
    build_doc_url,
    extract_sentences,
    get_sag2_data_dir,
    normalize_doc_type,
    tokenize_for_fts,
    tokenize_text,
)

logger = logging.getLogger(__name__)

SCHEMA_VERSION = "1"
DEFAULT_SOURCE_DB_PATH = "/data/blog.db"
LOCK_FILENAME = ".sag2_write.lock"

PASSAGE_TARGET_CHARS = 950
PASSAGE_MAX_CHARS = 1200

_WRITE_LOCK = threading.Lock()

_FRONTMATTER_RE = re.compile(
    r"^\ufeff?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)"
)
_HEADING_LINE_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")

_DOC_DIR_MAP = {
    "article": "articles",
    "hotspot": "hotspots",
    "prompt": "prompts",
    "forum": "forum",
}


def _chmod_best_effort(path: Path, mode: int) -> None:
    try:
        os.chmod(path, mode)
    except OSError:
        pass


def _ensure_tree_readable(root: Path) -> None:
    """Enforce `chmod a+rX` (`0o755` dirs, `0o644` files) so uid=10001 :ro sandbox never breaks."""
    if not root.exists():
        return
    _chmod_best_effort(root, 0o755)
    for dirpath, dirnames, filenames in os.walk(root):
        dp = Path(dirpath)
        _chmod_best_effort(dp, 0o755)
        for d in dirnames:
            _chmod_best_effort(dp / d, 0o755)
        for f in filenames:
            _chmod_best_effort(dp / f, 0o644)


@contextmanager
def _cross_process_write_lock(data_dir: Path) -> Iterator[None]:
    """Serialize SAG2 corpus writes across threads and OS processes via `_WRITE_LOCK` + `fcntl.flock`."""
    data_dir.mkdir(parents=True, exist_ok=True)
    _chmod_best_effort(data_dir, 0o755)
    lock_path = data_dir / LOCK_FILENAME
    with _WRITE_LOCK:
        if fcntl is None:
            yield
            return
        fd = os.open(str(lock_path), os.O_CREAT | os.O_RDWR, 0o644)
        try:
            _chmod_best_effort(lock_path, 0o644)
            fcntl.flock(fd, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(fd, fcntl.LOCK_UN)
        finally:
            os.close(fd)


# ---------------------------------------------------------------------------
# Helpers: Paths, Atomic Writes, Source DB Inspection
# ---------------------------------------------------------------------------


def resolve_source_db_path(source_db_path: Optional[str | Path] = None) -> Path:
    if source_db_path is not None:
        return Path(source_db_path)
    env_path = os.getenv("DB_PATH", "").strip()
    if env_path:
        return Path(env_path)
    try:
        from ...core.config import settings  # type: ignore

        if getattr(settings, "DB_PATH", None):
            return Path(settings.DB_PATH)
    except Exception:
        pass
    return Path(DEFAULT_SOURCE_DB_PATH)


def _open_source_readonly(source_db_path: Path) -> sqlite3.Connection:
    resolved = source_db_path.resolve()
    if not resolved.is_file():
        raise FileNotFoundError(f"Source blog database not found: {resolved}")
    conn = sqlite3.connect(f"file:{resolved}?mode=ro", uri=True, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA query_only = ON")
    return conn


def _table_exists(conn: sqlite3.Connection, table_name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?",
        (table_name,),
    ).fetchone()
    return row is not None


def _table_columns(conn: sqlite3.Connection, table_name: str) -> set[str]:
    if not _table_exists(conn, table_name):
        return set()
    rows = conn.execute(f"PRAGMA table_info({table_name})").fetchall()
    return {str(r["name"]) for r in rows}


def _atomic_write_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    _chmod_best_effort(path.parent, 0o755)
    if path.parent.parent.exists():
        _chmod_best_effort(path.parent.parent, 0o755)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fp:
            fp.write(text)
        os.chmod(tmp_name, 0o644)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def _strip_frontmatter(md: Optional[str]) -> str:
    if not md:
        return ""
    s = str(md)
    if ("\n" not in s and "\r" not in s) and ("\\n" in s or "\\r" in s):
        s = s.replace("\\r\\n", "\n").replace("\\n", "\n").replace("\\r", "\n")
    return _FRONTMATTER_RE.sub("", s, count=1).strip()


def _dedup_strings(values: Iterable[Optional[str]]) -> List[str]:
    out: List[str] = []
    seen: set[str] = set()
    for v in values:
        if not v:
            continue
        cleaned = str(v).strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
    return out


def _parse_json_list(raw: Any) -> List[str]:
    if not raw:
        return []
    if isinstance(raw, list):
        return _dedup_strings(str(x) for x in raw if x is not None)
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return _dedup_strings(str(x) for x in parsed if x is not None)
        except Exception:
            return []
    return []


def _utc_now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat()


def _compute_idf(total_passages: int, df: int) -> float:
    """Standard BM25 IDF: ln(1 + (N - df + 0.5) / (df + 0.5))."""
    if df <= 0 or total_passages <= 0:
        return 0.0
    numerator = max(0.0, float(total_passages - df) + 0.5)
    return math.log(1.0 + numerator / (float(df) + 0.5))


# ---------------------------------------------------------------------------
# Sentence-Overlapping Passage Chunker (~950 target, 1200 max, >=1 sentence overlap)
# ---------------------------------------------------------------------------


def _split_markdown_sections(md: str) -> List[Tuple[str, str]]:
    """Split Markdown into `(heading, body)` sections while respecting fenced code blocks."""
    cleaned = _strip_frontmatter(md)
    if not cleaned:
        return []

    sections: List[Tuple[str, List[str]]] = []
    current_heading = ""
    current_lines: List[str] = []
    in_fence = False

    for line in cleaned.splitlines():
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            current_lines.append(line)
            continue

        if not in_fence:
            m = _HEADING_LINE_RE.match(line)
            if m:
                body_text = "\n".join(current_lines).strip()
                if body_text:
                    sections.append((current_heading, current_lines))
                current_heading = m.group(2).strip()
                current_lines = []
                continue
        current_lines.append(line)

    tail = "\n".join(current_lines).strip()
    if tail:
        sections.append((current_heading, current_lines))

    return [(h, "\n".join(lines).strip()) for h, lines in sections if "\n".join(lines).strip()]


def _split_oversized_sentence(sent: str, max_chars: int) -> List[str]:
    if len(sent) <= max_chars:
        return [sent]
    chunks: List[str] = []
    step = max(200, max_chars - 120)
    pos = 0
    while pos < len(sent):
        piece = sent[pos : pos + max_chars].strip()
        if piece:
            chunks.append(piece)
        if pos + max_chars >= len(sent):
            break
        pos += step
    return chunks


def chunk_markdown_passages(
    md: str,
    *,
    target_chars: int = PASSAGE_TARGET_CHARS,
    max_chars: int = PASSAGE_MAX_CHARS,
) -> List[Dict[str, Any]]:
    """Split Markdown into sentence-overlapping passages (~950 target, 1200 max, >=1 full sentence overlap)."""
    sections = _split_markdown_sections(md)
    if not sections:
        return []

    passages: List[Dict[str, Any]] = []
    cursor = 0

    for heading, body in sections:
        raw_sents = extract_sentences(body)
        sents: List[str] = []
        for s in raw_sents:
            sents.extend(_split_oversized_sentence(s, max_chars))
        if not sents:
            continue

        idx = 0
        n_sents = len(sents)
        while idx < n_sents:
            chunk_sents: List[str] = []
            chunk_len = 0
            start_idx = idx

            while idx < n_sents:
                s = sents[idx]
                add_len = len(s) + (1 if chunk_sents else 0)
                if chunk_sents and chunk_len + add_len > max_chars:
                    break
                if chunk_sents and chunk_len >= target_chars:
                    break
                chunk_sents.append(s)
                chunk_len += add_len
                idx += 1
                if chunk_len >= target_chars:
                    break

            text_val = "\n".join(chunk_sents).strip()
            if text_val:
                if len(text_val) > max_chars:
                    text_val = text_val[:max_chars]
                passages.append({
                    "heading": heading,
                    "body": text_val,
                    "char_start": cursor,
                    "char_end": cursor + len(text_val),
                    "is_comment": False,
                })
                cursor += len(text_val) + 1

            if idx >= n_sents:
                break

            # >= 1 full sentence overlap with previous chunk, while guaranteeing forward progress
            if idx - start_idx >= 2:
                # Rewind by 1 full sentence if it fits comfortably with the next sentence
                overlap_sent = sents[idx - 1]
                next_sent = sents[idx]
                if len(overlap_sent) + len(next_sent) + 1 <= max_chars:
                    idx = idx - 1

    return passages


def chunk_comments_passages(comments: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Group approved comments into passages (<= 1200 chars each, no PII)."""
    if not comments:
        return []
    passages: List[Dict[str, Any]] = []
    buf: List[str] = []
    buf_len = 0
    for c in comments:
        role_tag = " [站长回复]" if c.get("is_admin_reply") else ""
        nick = (c.get("nickname") or "读者").strip()
        body = (c.get("content") or "").strip()
        if not body:
            continue
        line = f"{nick}{role_tag}：{body}"
        if len(line) > PASSAGE_MAX_CHARS:
            line = line[:PASSAGE_MAX_CHARS]
        if buf and buf_len + len(line) + 1 > PASSAGE_TARGET_CHARS:
            passages.append({
                "heading": "读者评论",
                "body": "\n".join(buf),
                "char_start": 0,
                "char_end": buf_len,
                "is_comment": True,
            })
            buf = [line]
            buf_len = len(line)
        else:
            buf.append(line)
            buf_len += len(line) + (1 if len(buf) > 1 else 0)
    if buf:
        passages.append({
            "heading": "读者评论",
            "body": "\n".join(buf),
            "char_start": 0,
            "char_end": buf_len,
            "is_comment": True,
        })
    return passages


# ---------------------------------------------------------------------------
# Public Content Extraction from blog.db (STRICTLY PUBLIC / PUBLISHED ONLY)
# ---------------------------------------------------------------------------


def _fetch_approved_comments_map(
    src: sqlite3.Connection,
    target_type: str,
    target_ids: Optional[Sequence[int]] = None,
) -> Dict[int, List[Dict[str, Any]]]:
    """Fetch approved public comments (nickname + content + is_admin_reply ONLY; zero email/IP)."""
    if not _table_exists(src, "comments"):
        return {}
    cols = _table_columns(src, "comments")
    has_target = "target_type" in cols and "target_id" in cols

    where = ["status = 'approved'"]
    params: List[Any] = []
    if has_target:
        where.append("target_type = ?")
        params.append(target_type)
        id_col = "target_id"
    elif target_type == "article" and "article_id" in cols:
        id_col = "article_id"
    else:
        return {}

    if target_ids is not None:
        ids = [int(x) for x in target_ids]
        if not ids:
            return {}
        placeholders = ",".join("?" for _ in ids)
        where.append(f"{id_col} IN ({placeholders})")
        params.extend(ids)

    admin_col = "COALESCE(is_admin_reply, 0)" if "is_admin_reply" in cols else "0"
    created_col = "created_at" if "created_at" in cols else "NULL"
    sql = (
        f"SELECT {id_col} AS tid, nickname, content, {admin_col} AS is_admin_reply, {created_col} AS created_at "
        f"FROM comments WHERE {' AND '.join(where)} ORDER BY id ASC"
    )
    out: Dict[int, List[Dict[str, Any]]] = {}
    for row in src.execute(sql, params).fetchall():
        tid = row["tid"]
        if tid is None:
            continue
        out.setdefault(int(tid), []).append({
            "nickname": str(row["nickname"] or "读者"),
            "content": str(row["content"] or ""),
            "is_admin_reply": bool(row["is_admin_reply"]),
            "created_at": str(row["created_at"]) if row["created_at"] else None,
        })
    return out


def _extract_articles(src: sqlite3.Connection, only_id: Optional[int] = None) -> List[Dict[str, Any]]:
    if not _table_exists(src, "articles"):
        return []
    cols = _table_columns(src, "articles")
    has_bodies = _table_exists(src, "article_bodies")
    has_tags = _table_exists(src, "article_tags") and _table_exists(src, "tags")

    where = ["a.status = 'published'"]
    params: List[Any] = []
    if only_id is not None:
        where.append("a.id = ?")
        params.append(int(only_id))

    body_join = "LEFT JOIN article_bodies ab ON ab.article_id = a.id" if has_bodies else ""
    content_expr = "COALESCE(NULLIF(ab.content_md, ''), a.content_md)" if has_bodies else "a.content_md"

    sql = (
        f"SELECT a.id, a.title, a.slug, a.summary, {content_expr} AS content_md, "
        f"a.category, "
        f"{'a.view_count' if 'view_count' in cols else '0'} AS view_count, "
        f"{'a.like_count' if 'like_count' in cols else '0'} AS like_count, "
        f"{'a.comment_count' if 'comment_count' in cols else '0'} AS comment_count, "
        f"{'a.published_at' if 'published_at' in cols else 'a.created_at'} AS published_at, "
        f"{'a.updated_at' if 'updated_at' in cols else 'a.created_at'} AS updated_at, "
        f"a.created_at "
        f"FROM articles a {body_join} "
        f"WHERE {' AND '.join(where)} ORDER BY a.id ASC"
    )
    rows = src.execute(sql, params).fetchall()
    if not rows:
        return []

    article_ids = [int(r["id"]) for r in rows]
    tags_map: Dict[int, List[str]] = {}
    if has_tags:
        placeholders = ",".join("?" for _ in article_ids)
        t_rows = src.execute(
            f"SELECT at.article_id, t.name FROM article_tags at "
            f"JOIN tags t ON t.id = at.tag_id "
            f"WHERE at.article_id IN ({placeholders}) ORDER BY t.name ASC",
            article_ids,
        ).fetchall()
        for tr in t_rows:
            tags_map.setdefault(int(tr["article_id"]), []).append(str(tr["name"]))

    comments_map = _fetch_approved_comments_map(src, "article", article_ids)

    docs: List[Dict[str, Any]] = []
    for r in rows:
        aid = int(r["id"])
        slug = str(r["slug"]).strip() if r["slug"] else None
        raw_md = _strip_frontmatter(r["content_md"] or "")
        summary = str(r["summary"] or "").strip()
        comments = comments_map.get(aid, [])
        full_md = raw_md
        if comments:
            comment_lines = [
                f"- **{c['nickname']}{' (站长回复)' if c['is_admin_reply'] else ''}**: {c['content']}"
                for c in comments
                if c.get("content")
            ]
            if comment_lines:
                full_md = f"{raw_md}\n\n## 读者评论\n" + "\n".join(comment_lines)

        docs.append({
            "doc_key": f"article:{aid}",
            "doc_type": "article",
            "doc_id": aid,
            "slug": slug,
            "url": build_doc_url("article", aid, slug),
            "title": str(r["title"] or f"文章 #{aid}").strip(),
            "summary": summary,
            "category": str(r["category"]).strip() if r["category"] else None,
            "topic_tag": None,
            "tags": _dedup_strings(tags_map.get(aid, [])),
            "series_key": None,
            "series_title": None,
            "lesson_order": None,
            "difficulty_level": None,
            "heat_score": 0.0,
            "view_count": int(r["view_count"] or 0),
            "like_count": int(r["like_count"] or 0),
            "comment_count": len(comments) or int(r["comment_count"] or 0),
            "review_score": None,
            "published_at": str(r["published_at"] or r["created_at"] or ""),
            "updated_at": str(r["updated_at"] or r["created_at"] or ""),
            "body_md": raw_md,
            "content_md": full_md,
            "comments": comments,
        })
    return docs


def _extract_hotspots(src: sqlite3.Connection, only_id: Optional[int] = None) -> List[Dict[str, Any]]:
    if not _table_exists(src, "hot_topics"):
        return []
    cols = _table_columns(src, "hot_topics")
    has_bodies = _table_exists(src, "hot_topic_bodies")
    has_tags = _table_exists(src, "hot_topic_tags") and _table_exists(src, "tags")

    where = ["h.status = 'published'"]
    params: List[Any] = []
    if only_id is not None:
        where.append("h.id = ?")
        params.append(int(only_id))

    body_join = "LEFT JOIN hot_topic_bodies hb ON hb.topic_id = h.id" if has_bodies else ""
    analysis_expr = (
        "COALESCE(NULLIF(hb.analysis_md, ''), h.analysis_md)" if has_bodies else "h.analysis_md"
    )

    series_col = (
        "h.series_key"
        if "series_key" in cols
        else ("h.series_slug" if "series_slug" in cols else "NULL")
    )
    series_title_col = "h.series_title" if "series_title" in cols else "NULL"
    lesson_col = (
        "h.lesson_order"
        if "lesson_order" in cols
        else ("h.lesson_number" if "lesson_number" in cols else "NULL")
    )
    diff_col = "h.difficulty_level" if "difficulty_level" in cols else "NULL"
    review_col = "h.review_score" if "review_score" in cols else "NULL"
    topic_tag_col = "h.topic_tag" if "topic_tag" in cols else "NULL"
    tags_json_col = "h.tags_json" if "tags_json" in cols else "NULL"
    key_points_col = "h.key_points_json" if "key_points_json" in cols else "NULL"
    heat_col = "h.heat_score" if "heat_score" in cols else "0"
    cat_col = "h.primary_category" if "primary_category" in cols else "NULL"
    pub_col = "COALESCE(h.published_at, h.created_at)" if "published_at" in cols else "h.created_at"
    upd_col = "COALESCE(h.updated_at, h.created_at)" if "updated_at" in cols else "h.created_at"

    sql = (
        f"SELECT h.id, h.title, h.slug, h.summary, {analysis_expr} AS analysis_md, "
        f"{cat_col} AS primary_category, {topic_tag_col} AS topic_tag, "
        f"{tags_json_col} AS tags_json, {key_points_col} AS key_points_json, "
        f"{series_col} AS series_key, {series_title_col} AS series_title, "
        f"{lesson_col} AS lesson_order, {diff_col} AS difficulty_level, "
        f"{review_col} AS review_score, {heat_col} AS heat_score, "
        f"{pub_col} AS published_at, {upd_col} AS updated_at "
        f"FROM hot_topics h {body_join} "
        f"WHERE {' AND '.join(where)} ORDER BY h.id ASC"
    )
    rows = src.execute(sql, params).fetchall()
    if not rows:
        return []

    topic_ids = [int(r["id"]) for r in rows]
    m2m_tags: Dict[int, List[str]] = {}
    if has_tags:
        placeholders = ",".join("?" for _ in topic_ids)
        t_rows = src.execute(
            f"SELECT ht.topic_id, t.name FROM hot_topic_tags ht "
            f"JOIN tags t ON t.id = ht.tag_id "
            f"WHERE ht.topic_id IN ({placeholders}) ORDER BY t.name ASC",
            topic_ids,
        ).fetchall()
        for tr in t_rows:
            m2m_tags.setdefault(int(tr["topic_id"]), []).append(str(tr["name"]))

    comments_map = _fetch_approved_comments_map(src, "hotspot", topic_ids)

    docs: List[Dict[str, Any]] = []
    for r in rows:
        hid = int(r["id"])
        slug = str(r["slug"]).strip() if r["slug"] else None
        raw_md = _strip_frontmatter(r["analysis_md"] or "")
        summary = str(r["summary"] or "").strip()
        if not raw_md and summary:
            raw_md = summary

        # Merge M2M tags, tags_json column, key_points_json["tags"], and topic_tag
        merged_tags: List[str] = list(m2m_tags.get(hid, []))
        merged_tags.extend(_parse_json_list(r["tags_json"]))
        kp_raw = r["key_points_json"]
        if kp_raw:
            try:
                kp = json.loads(kp_raw) if isinstance(kp_raw, str) else kp_raw
                if isinstance(kp, dict):
                    merged_tags.extend(_parse_json_list(kp.get("tags")))
            except Exception:
                pass
        topic_tag = str(r["topic_tag"]).strip() if r["topic_tag"] else None
        if topic_tag:
            merged_tags.append(topic_tag)

        comments = comments_map.get(hid, [])
        full_md = raw_md
        if comments:
            comment_lines = [
                f"- **{c['nickname']}{' (站长回复)' if c['is_admin_reply'] else ''}**: {c['content']}"
                for c in comments
                if c.get("content")
            ]
            if comment_lines:
                full_md = f"{raw_md}\n\n## 读者评论\n" + "\n".join(comment_lines)

        docs.append({
            "doc_key": f"hotspot:{hid}",
            "doc_type": "hotspot",
            "doc_id": hid,
            "slug": slug,
            "url": build_doc_url("hotspot", hid, slug),
            "title": str(r["title"] or f"热点 #{hid}").strip(),
            "summary": summary,
            "category": str(r["primary_category"]).strip() if r["primary_category"] else None,
            "topic_tag": topic_tag,
            "tags": _dedup_strings(merged_tags),
            "series_key": str(r["series_key"]).strip() if r["series_key"] else None,
            "series_title": str(r["series_title"]).strip() if r["series_title"] else None,
            "lesson_order": int(r["lesson_order"]) if r["lesson_order"] is not None else None,
            "difficulty_level": str(r["difficulty_level"]).strip() if r["difficulty_level"] else None,
            "heat_score": float(r["heat_score"] or 0.0),
            "view_count": 0,
            "like_count": 0,
            "comment_count": len(comments),
            "review_score": int(r["review_score"]) if r["review_score"] is not None else None,
            "published_at": str(r["published_at"] or ""),
            "updated_at": str(r["updated_at"] or ""),
            "body_md": raw_md,
            "content_md": full_md,
            "comments": comments,
        })
    return docs


def _extract_prompts(src: sqlite3.Connection, only_id: Optional[int] = None) -> List[Dict[str, Any]]:
    if not _table_exists(src, "prompts"):
        return []
    cols = _table_columns(src, "prompts")
    where = ["status = 'approved'"]
    params: List[Any] = []
    if only_id is not None:
        where.append("id = ?")
        params.append(int(only_id))

    sql = (
        f"SELECT id, title, description, content, category, "
        f"{'use_count' if 'use_count' in cols else '0'} AS use_count, "
        f"{'like_count' if 'like_count' in cols else '0'} AS like_count, "
        f"created_at, {'updated_at' if 'updated_at' in cols else 'created_at'} AS updated_at "
        f"FROM prompts WHERE {' AND '.join(where)} ORDER BY id ASC"
    )
    rows = src.execute(sql, params).fetchall()
    docs: List[Dict[str, Any]] = []
    for r in rows:
        pid = int(r["id"])
        desc = str(r["description"] or "").strip()
        content = str(r["content"] or "").strip()
        body_parts = []
        if desc:
            body_parts.append(f"## 简介\n{desc}")
        if content:
            body_parts.append(f"## Prompt 内容\n{content}")
        body_md = "\n\n".join(body_parts)
        cat = str(r["category"]).strip() if r["category"] else None
        docs.append({
            "doc_key": f"prompt:{pid}",
            "doc_type": "prompt",
            "doc_id": pid,
            "slug": None,
            "url": build_doc_url("prompt", pid),
            "title": str(r["title"] or f"Prompt #{pid}").strip(),
            "summary": desc[:300],
            "category": cat,
            "topic_tag": cat,
            "tags": [cat] if cat else [],
            "series_key": None,
            "series_title": None,
            "lesson_order": None,
            "difficulty_level": None,
            "heat_score": float(r["use_count"] or 0),
            "view_count": int(r["use_count"] or 0),
            "like_count": int(r["like_count"] or 0),
            "comment_count": 0,
            "review_score": None,
            "published_at": str(r["created_at"] or ""),
            "updated_at": str(r["updated_at"] or r["created_at"] or ""),
            "body_md": body_md,
            "content_md": body_md,
            "comments": [],
        })
    return docs


def _extract_forum_threads(src: sqlite3.Connection, only_id: Optional[int] = None) -> List[Dict[str, Any]]:
    if not _table_exists(src, "forum_threads"):
        return []
    t_cols = _table_columns(src, "forum_threads")
    has_cats = _table_exists(src, "forum_categories")
    has_posts = _table_exists(src, "forum_posts")
    p_cols = _table_columns(src, "forum_posts") if has_posts else set()

    where = ["ft.status = 'approved'"]
    if "is_hidden" in t_cols:
        where.append("COALESCE(ft.is_hidden, 0) = 0")
    params: List[Any] = []
    if only_id is not None:
        where.append("ft.id = ?")
        params.append(int(only_id))

    cat_join = "LEFT JOIN forum_categories fc ON fc.id = ft.category_id" if has_cats else ""
    cat_expr = "fc.name" if has_cats else "NULL"

    sql = (
        f"SELECT ft.id, ft.title, {cat_expr} AS category_name, "
        f"{'ft.view_count' if 'view_count' in t_cols else '0'} AS view_count, "
        f"{'ft.like_count' if 'like_count' in t_cols else '0'} AS like_count, "
        f"{'ft.reply_count' if 'reply_count' in t_cols else '0'} AS reply_count, "
        f"{'ft.is_solved' if 'is_solved' in t_cols else '0'} AS is_solved, "
        f"ft.created_at, {'ft.updated_at' if 'updated_at' in t_cols else 'ft.created_at'} AS updated_at "
        f"FROM forum_threads ft {cat_join} "
        f"WHERE {' AND '.join(where)} ORDER BY ft.id ASC"
    )
    rows = src.execute(sql, params).fetchall()
    if not rows:
        return []

    thread_ids = [int(r["id"]) for r in rows]
    posts_map: Dict[int, List[Dict[str, Any]]] = {}
    if has_posts:
        placeholders = ",".join("?" for _ in thread_ids)
        p_where = [f"thread_id IN ({placeholders})", "status = 'approved'"]
        if "is_hidden" in p_cols:
            p_where.append("COALESCE(is_hidden, 0) = 0")
        admin_col = "COALESCE(is_admin_post, 0)" if "is_admin_post" in p_cols else "0"
        p_rows = src.execute(
            f"SELECT thread_id, floor, nickname, content, {admin_col} AS is_admin_post "
            f"FROM forum_posts WHERE {' AND '.join(p_where)} ORDER BY floor ASC, id ASC",
            thread_ids,
        ).fetchall()
        for pr in p_rows:
            posts_map.setdefault(int(pr["thread_id"]), []).append({
                "floor": int(pr["floor"] or 1),
                "nickname": str(pr["nickname"] or "匿名用户"),
                "content": str(pr["content"] or ""),
                "is_admin_post": bool(pr["is_admin_post"]),
            })

    docs: List[Dict[str, Any]] = []
    for r in rows:
        tid = int(r["id"])
        posts = posts_map.get(tid, [])
        sections = []
        summary = ""
        for p in posts:
            role_tag = " [站长]" if p["is_admin_post"] else ""
            floor = p["floor"]
            heading = f"## #{floor} {p['nickname']}{role_tag}"
            content = p["content"].strip()
            if not summary and content:
                summary = content[:240]
            if content:
                sections.append(f"{heading}\n{content}")
        body_md = "\n\n".join(sections) if sections else str(r["title"] or "")
        cat = str(r["category_name"]).strip() if r["category_name"] else "社区论坛"
        tags = [cat]
        if r["is_solved"]:
            tags.append("已解决")

        docs.append({
            "doc_key": f"forum:{tid}",
            "doc_type": "forum",
            "doc_id": tid,
            "slug": None,
            "url": build_doc_url("forum", tid),
            "title": str(r["title"] or f"论坛主题 #{tid}").strip(),
            "summary": summary,
            "category": cat,
            "topic_tag": cat,
            "tags": _dedup_strings(tags),
            "series_key": None,
            "series_title": None,
            "lesson_order": None,
            "difficulty_level": None,
            "heat_score": float(r["reply_count"] or 0),
            "view_count": int(r["view_count"] or 0),
            "like_count": int(r["like_count"] or 0),
            "comment_count": int(r["reply_count"] or max(0, len(posts) - 1)),
            "review_score": None,
            "published_at": str(r["created_at"] or ""),
            "updated_at": str(r["updated_at"] or r["created_at"] or ""),
            "body_md": body_md,
            "content_md": body_md,
            "comments": [],
        })
    return docs


# ---------------------------------------------------------------------------
# Corpus DB DDL & Passage Building
# ---------------------------------------------------------------------------


def _init_corpus_schema(conn: sqlite3.Connection) -> None:
    # Use DELETE journal mode so the DB is a single immutable file readable inside
    # read-only (:ro) Docker sandbox volumes without creating -wal/-shm sidecars.
    conn.execute("PRAGMA journal_mode = DELETE")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS sag2_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sag2_documents (
            doc_key TEXT PRIMARY KEY,
            doc_type TEXT NOT NULL,
            doc_id INTEGER NOT NULL,
            slug TEXT,
            url TEXT NOT NULL,
            title TEXT NOT NULL,
            summary TEXT,
            category TEXT,
            topic_tag TEXT,
            tags_json TEXT,
            series_key TEXT,
            series_title TEXT,
            lesson_order INTEGER,
            difficulty_level TEXT,
            heat_score REAL NOT NULL DEFAULT 0,
            view_count INTEGER NOT NULL DEFAULT 0,
            like_count INTEGER NOT NULL DEFAULT 0,
            comment_count INTEGER NOT NULL DEFAULT 0,
            review_score INTEGER,
            published_at TEXT,
            updated_at TEXT,
            content_md TEXT NOT NULL,
            char_count INTEGER NOT NULL DEFAULT 0,
            passage_count INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX IF NOT EXISTS ix_sag2_docs_type_id ON sag2_documents(doc_type, doc_id);
        CREATE INDEX IF NOT EXISTS ix_sag2_docs_type_slug ON sag2_documents(doc_type, slug);
        CREATE INDEX IF NOT EXISTS ix_sag2_docs_type_cat ON sag2_documents(doc_type, category);
        CREATE INDEX IF NOT EXISTS ix_sag2_docs_series ON sag2_documents(series_key, lesson_order);

        CREATE TABLE IF NOT EXISTS sag2_passages (
            rowid INTEGER PRIMARY KEY AUTOINCREMENT,
            passage_id TEXT UNIQUE NOT NULL,
            doc_key TEXT NOT NULL,
            doc_type TEXT NOT NULL,
            doc_id INTEGER NOT NULL,
            slug TEXT,
            url TEXT NOT NULL,
            title TEXT NOT NULL,
            heading TEXT NOT NULL DEFAULT '',
            chunk_index INTEGER NOT NULL DEFAULT 0,
            category TEXT,
            topic_tag TEXT,
            tags_json TEXT,
            series_key TEXT,
            lesson_order INTEGER,
            published_at TEXT,
            body TEXT NOT NULL,
            char_start INTEGER NOT NULL DEFAULT 0,
            char_end INTEGER NOT NULL DEFAULT 0,
            is_comment INTEGER NOT NULL DEFAULT 0,
            body_tok TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS ix_sag2_passages_doc_key ON sag2_passages(doc_key);
        CREATE INDEX IF NOT EXISTS ix_sag2_passages_type_id ON sag2_passages(doc_type, doc_id);

        CREATE VIRTUAL TABLE IF NOT EXISTS sag2_passages_fts USING fts5(
            title_tok,
            heading_tok,
            body_tok,
            tokenize="unicode61 tokenchars '-_.+'"
        );

        CREATE TABLE IF NOT EXISTS sag2_term_stats (
            term TEXT PRIMARY KEY,
            df INTEGER NOT NULL,
            idf REAL NOT NULL
        );
        """
    )


def _build_passages_for_doc(doc: Dict[str, Any]) -> List[Dict[str, Any]]:
    body_chunks = chunk_markdown_passages(doc.get("body_md") or "")
    if not body_chunks:
        fallback_text = (doc.get("summary") or doc.get("title") or "").strip()
        if fallback_text:
            body_chunks = [{
                "heading": "",
                "body": fallback_text[:PASSAGE_MAX_CHARS],
                "char_start": 0,
                "char_end": min(len(fallback_text), PASSAGE_MAX_CHARS),
                "is_comment": False,
            }]
    comment_chunks = chunk_comments_passages(doc.get("comments") or [])

    doc_key = doc["doc_key"]
    title = doc["title"]
    tags = doc.get("tags") or []
    meta_title_text = " ".join(
        x for x in (title, doc.get("topic_tag"), " ".join(tags), doc.get("series_title")) if x
    )
    title_tok = tokenize_for_fts(meta_title_text)
    title_tok_set = set(title_tok.split()) if title_tok else set()
    tags_json = json.dumps(tags, ensure_ascii=False)

    out: List[Dict[str, Any]] = []
    body_idx = 0
    comment_idx = 0
    for chunk in body_chunks + comment_chunks:
        is_comment = bool(chunk.get("is_comment"))
        if is_comment:
            pid = f"{doc_key}#c{comment_idx}"
            c_idx = 10000 + comment_idx
            comment_idx += 1
        else:
            pid = f"{doc_key}#p{body_idx}"
            c_idx = body_idx
            body_idx += 1

        heading = str(chunk.get("heading") or "")
        body = str(chunk.get("body") or "")
        heading_tok = tokenize_for_fts(heading)
        body_tok_list = tokenize_text(body)
        body_tok = " ".join(body_tok_list)

        unique_terms = set(title_tok_set)
        if heading_tok:
            unique_terms.update(heading_tok.split())
        unique_terms.update(body_tok_list)

        out.append({
            "passage_id": pid,
            "doc_key": doc_key,
            "doc_type": doc["doc_type"],
            "doc_id": doc["doc_id"],
            "slug": doc.get("slug"),
            "url": doc["url"],
            "title": title,
            "heading": heading,
            "chunk_index": c_idx,
            "category": doc.get("category"),
            "topic_tag": doc.get("topic_tag"),
            "tags_json": tags_json,
            "series_key": doc.get("series_key"),
            "lesson_order": doc.get("lesson_order"),
            "published_at": doc.get("published_at"),
            "body": body,
            "char_start": int(chunk.get("char_start") or 0),
            "char_end": int(chunk.get("char_end") or len(body)),
            "is_comment": 1 if is_comment else 0,
            "title_tok": title_tok,
            "heading_tok": heading_tok,
            "body_tok": body_tok,
            "unique_terms": unique_terms,
        })
    return out


# ---------------------------------------------------------------------------
# Markdown Tree & Anonymized Analytics Snapshot Export
# ---------------------------------------------------------------------------


def _render_doc_markdown(doc: Dict[str, Any]) -> str:
    """Render a sanitized public Markdown document with clean YAML frontmatter (zero PII)."""
    tags = doc.get("tags") or []

    def _yaml_str(val: Optional[str]) -> str:
        return json.dumps(val or "", ensure_ascii=False)

    fm_lines = [
        "---",
        f"doc_key: {_yaml_str(doc['doc_key'])}",
        f"doc_type: {_yaml_str(doc['doc_type'])}",
        f"doc_id: {int(doc['doc_id'])}",
        f"url: {_yaml_str(doc['url'])}",
        f"title: {_yaml_str(doc['title'])}",
    ]
    if doc.get("slug"):
        fm_lines.append(f"slug: {_yaml_str(doc['slug'])}")
    if doc.get("category"):
        fm_lines.append(f"category: {_yaml_str(doc['category'])}")
    if doc.get("topic_tag"):
        fm_lines.append(f"topic_tag: {_yaml_str(doc['topic_tag'])}")
    if tags:
        fm_lines.append(f"tags: {json.dumps(tags, ensure_ascii=False)}")
    if doc.get("series_key"):
        fm_lines.append(f"series_key: {_yaml_str(doc['series_key'])}")
    if doc.get("series_title"):
        fm_lines.append(f"series_title: {_yaml_str(doc['series_title'])}")
    if doc.get("lesson_order") is not None:
        fm_lines.append(f"lesson_order: {int(doc['lesson_order'])}")
    if doc.get("published_at"):
        fm_lines.append(f"published_at: {_yaml_str(doc['published_at'])}")
    fm_lines.append("---")
    fm_lines.append("")
    fm_lines.append(f"# {doc['title']}")
    fm_lines.append("")
    if doc.get("summary"):
        fm_lines.append(f"> {doc['summary'].strip()}")
        fm_lines.append("")
    fm_lines.append(doc.get("content_md") or "")
    fm_lines.append("")
    return "\n".join(fm_lines)


def _doc_markdown_path(root: Path, doc_type: str, doc_id: int) -> Path:
    subdir = _DOC_DIR_MAP.get(doc_type, f"{doc_type}s")
    return root / "docs" / subdir / f"{int(doc_id)}.md"


def _export_markdown_tree(root: Path, docs: List[Dict[str, Any]]) -> None:
    docs_root = root / "docs"
    expected_by_dir: Dict[Path, set[str]] = {}
    for subdir in _DOC_DIR_MAP.values():
        d = docs_root / subdir
        d.mkdir(parents=True, exist_ok=True)
        expected_by_dir[d] = set()

    for doc in docs:
        path = _doc_markdown_path(root, doc["doc_type"], doc["doc_id"])
        expected_by_dir.setdefault(path.parent, set()).add(path.name)
        _atomic_write_text(path, _render_doc_markdown(doc))

    # Clean stale .md files removed/unpublished since last full build
    for directory, expected_names in expected_by_dir.items():
        if not directory.is_dir():
            continue
        for entry in directory.iterdir():
            if entry.is_file() and entry.suffix == ".md" and entry.name not in expected_names:
                try:
                    entry.unlink()
                except OSError:
                    pass


def _write_analytics_snapshot_from_corpus(conn: sqlite3.Connection, root: Path) -> Dict[str, Any]:
    """Compute and atomically write anonymized `analytics_snapshot.json` purely from `sag2_corpus.db`."""
    type_rows = conn.execute(
        "SELECT doc_type, COUNT(*) AS cnt, COALESCE(SUM(comment_count), 0) AS c_cnt "
        "FROM sag2_documents GROUP BY doc_type"
    ).fetchall()
    counts = {str(r["doc_type"]): int(r["cnt"]) for r in type_rows}
    approved_comments = sum(
        int(r["c_cnt"]) for r in type_rows if str(r["doc_type"]) in ("article", "hotspot")
    )
    forum_replies = sum(
        int(r["c_cnt"]) for r in type_rows if str(r["doc_type"]) == "forum"
    )

    total_passages = int(
        (conn.execute("SELECT COUNT(*) AS cnt FROM sag2_passages").fetchone() or {"cnt": 0})["cnt"]
    )
    vocab_size = int(
        (conn.execute("SELECT COUNT(*) AS cnt FROM sag2_term_stats").fetchone() or {"cnt": 0})["cnt"]
    )

    def _cat_stats(dtype: str) -> List[Dict[str, Any]]:
        rows = conn.execute(
            "SELECT category AS name, COUNT(*) AS count FROM sag2_documents "
            "WHERE doc_type = ? AND category IS NOT NULL AND category != '' "
            "GROUP BY category ORDER BY count DESC, category ASC",
            (dtype,),
        ).fetchall()
        return [{"name": str(r["name"]), "count": int(r["count"])} for r in rows]

    hs_topic_tags = [
        {"name": str(r["name"]), "count": int(r["count"])}
        for r in conn.execute(
            "SELECT topic_tag AS name, COUNT(*) AS count FROM sag2_documents "
            "WHERE doc_type = 'hotspot' AND topic_tag IS NOT NULL AND topic_tag != '' "
            "GROUP BY topic_tag ORDER BY count DESC, topic_tag ASC LIMIT 40"
        ).fetchall()
    ]

    learning_paths = [
        {
            "series_key": str(r["series_key"]),
            "series_title": str(r["series_title"]),
            "lesson_count": int(r["lesson_count"]),
            "avg_review_score": round(float(r["avg_review_score"]), 2)
            if r["avg_review_score"] is not None
            else None,
        }
        for r in conn.execute(
            "SELECT series_key, COALESCE(MAX(series_title), series_key) AS series_title, "
            "COUNT(*) AS lesson_count, AVG(review_score) AS avg_review_score "
            "FROM sag2_documents "
            "WHERE doc_type = 'hotspot' AND series_key IS NOT NULL AND series_key != '' "
            "GROUP BY series_key ORDER BY lesson_count DESC, series_key ASC"
        ).fetchall()
    ]

    top_hotspots = [
        {
            "id": int(r["doc_id"]),
            "title": str(r["title"]),
            "url": str(r["url"]),
            "category": r["category"],
            "heat_score": float(r["heat_score"] or 0.0),
            "review_score": int(r["review_score"]) if r["review_score"] is not None else None,
            "published_at": r["published_at"],
        }
        for r in conn.execute(
            "SELECT doc_id, title, url, category, heat_score, review_score, published_at "
            "FROM sag2_documents WHERE doc_type = 'hotspot' "
            "ORDER BY heat_score DESC, published_at DESC, doc_id DESC LIMIT 15"
        ).fetchall()
    ]

    top_articles = [
        {
            "id": int(r["doc_id"]),
            "slug": r["slug"],
            "title": str(r["title"]),
            "url": str(r["url"]),
            "category": r["category"],
            "view_count": int(r["view_count"] or 0),
            "like_count": int(r["like_count"] or 0),
            "comment_count": int(r["comment_count"] or 0),
            "published_at": r["published_at"],
        }
        for r in conn.execute(
            "SELECT doc_id, slug, title, url, category, view_count, like_count, comment_count, published_at "
            "FROM sag2_documents WHERE doc_type = 'article' "
            "ORDER BY view_count DESC, like_count DESC, doc_id DESC LIMIT 15"
        ).fetchall()
    ]

    top_prompts = [
        {
            "id": int(r["doc_id"]),
            "title": str(r["title"]),
            "url": str(r["url"]),
            "category": r["category"],
            "use_count": int(r["view_count"] or 0),
            "like_count": int(r["like_count"] or 0),
        }
        for r in conn.execute(
            "SELECT doc_id, title, url, category, view_count, like_count "
            "FROM sag2_documents WHERE doc_type = 'prompt' "
            "ORDER BY view_count DESC, like_count DESC, doc_id DESC LIMIT 10"
        ).fetchall()
    ]

    recent_hotspots = [
        {
            "id": int(r["doc_id"]),
            "title": str(r["title"]),
            "url": str(r["url"]),
            "category": r["category"],
            "topic_tag": r["topic_tag"],
            "published_at": r["published_at"],
        }
        for r in conn.execute(
            "SELECT doc_id, title, url, category, topic_tag, published_at "
            "FROM sag2_documents WHERE doc_type = 'hotspot' "
            "ORDER BY COALESCE(published_at, updated_at, '') DESC, doc_id DESC LIMIT 15"
        ).fetchall()
    ]

    recent_articles = [
        {
            "id": int(r["doc_id"]),
            "slug": r["slug"],
            "title": str(r["title"]),
            "url": str(r["url"]),
            "category": r["category"],
            "published_at": r["published_at"],
        }
        for r in conn.execute(
            "SELECT doc_id, slug, title, url, category, published_at "
            "FROM sag2_documents WHERE doc_type = 'article' "
            "ORDER BY COALESCE(published_at, updated_at, '') DESC, doc_id DESC LIMIT 15"
        ).fetchall()
    ]

    snapshot = {
        "generated_at": _utc_now_iso(),
        "totals": {
            "articles": counts.get("article", 0),
            "hotspots": counts.get("hotspot", 0),
            "prompts": counts.get("prompt", 0),
            "forum_threads": counts.get("forum", 0),
            "forum_replies": forum_replies,
            "approved_comments": approved_comments,
            "total_documents": sum(counts.values()),
            "total_passages": total_passages,
            "vocab_size": vocab_size,
        },
        "hotspot_categories": _cat_stats("hotspot"),
        "hotspot_topic_tags": hs_topic_tags,
        "article_categories": _cat_stats("article"),
        "prompt_categories": _cat_stats("prompt"),
        "forum_categories": _cat_stats("forum"),
        "learning_paths": learning_paths,
        "top_hotspots_by_heat": top_hotspots,
        "top_articles_by_views": top_articles,
        "top_prompts_by_use": top_prompts,
        "recent_hotspots": recent_hotspots,
        "recent_articles": recent_articles,
    }

    _atomic_write_text(
        root / ANALYTICS_SNAPSHOT_FILENAME,
        json.dumps(snapshot, ensure_ascii=False, indent=2),
    )
    return snapshot


# ---------------------------------------------------------------------------
# Public Indexing API: Atomic Full Rebuild, Incremental Upsert/Delete & Reconcile
# ---------------------------------------------------------------------------


def _insert_doc_and_passages_in_tx(
    conn: sqlite3.Connection,
    doc: Dict[str, Any],
) -> Tuple[int, Counter[str]]:
    """Insert a single document + its passages & FTS rows inside an open transaction."""
    passages = _build_passages_for_doc(doc)
    conn.execute(
        """
        INSERT INTO sag2_documents (
            doc_key, doc_type, doc_id, slug, url, title, summary,
            category, topic_tag, tags_json, series_key, series_title,
            lesson_order, difficulty_level, heat_score, view_count,
            like_count, comment_count, review_score, published_at,
            updated_at, content_md, char_count, passage_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            doc["doc_key"],
            doc["doc_type"],
            doc["doc_id"],
            doc["slug"],
            doc["url"],
            doc["title"],
            doc["summary"],
            doc["category"],
            doc["topic_tag"],
            json.dumps(doc["tags"], ensure_ascii=False),
            doc["series_key"],
            doc["series_title"],
            doc["lesson_order"],
            doc["difficulty_level"],
            doc["heat_score"],
            doc["view_count"],
            doc["like_count"],
            doc["comment_count"],
            doc["review_score"],
            doc["published_at"],
            doc["updated_at"],
            doc["content_md"],
            len(doc["content_md"]),
            len(passages),
        ),
    )

    added_df: Counter[str] = Counter()
    for p in passages:
        cur = conn.execute(
            """
            INSERT INTO sag2_passages (
                passage_id, doc_key, doc_type, doc_id, slug, url, title,
                heading, chunk_index, category, topic_tag, tags_json,
                series_key, lesson_order, published_at, body,
                char_start, char_end, is_comment, body_tok
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                p["passage_id"],
                p["doc_key"],
                p["doc_type"],
                p["doc_id"],
                p["slug"],
                p["url"],
                p["title"],
                p["heading"],
                p["chunk_index"],
                p["category"],
                p["topic_tag"],
                p["tags_json"],
                p["series_key"],
                p["lesson_order"],
                p["published_at"],
                p["body"],
                p["char_start"],
                p["char_end"],
                p["is_comment"],
                p["body_tok"],
            ),
        )
        rowid = int(cur.lastrowid)
        conn.execute(
            "INSERT INTO sag2_passages_fts(rowid, title_tok, heading_tok, body_tok) "
            "VALUES (?, ?, ?, ?)",
            (rowid, p["title_tok"], p["heading_tok"], p["body_tok"]),
        )
        for term in p["unique_terms"]:
            added_df[term] += 1

    return len(passages), added_df


def _is_doc_stale(existing: sqlite3.Row, doc: Dict[str, Any]) -> bool:
    """Return True if an indexed document in `sag2_documents` differs from `blog.db`."""
    tags_json = json.dumps(doc.get("tags") or [], ensure_ascii=False)
    checks = (
        (existing["slug"], doc.get("slug")),
        (existing["url"], doc.get("url")),
        (existing["title"], doc.get("title")),
        (existing["summary"] or "", doc.get("summary") or ""),
        (existing["category"], doc.get("category")),
        (existing["topic_tag"], doc.get("topic_tag")),
        (existing["tags_json"] or "[]", tags_json),
        (existing["series_key"], doc.get("series_key")),
        (existing["series_title"], doc.get("series_title")),
        (existing["lesson_order"], doc.get("lesson_order")),
        (existing["difficulty_level"], doc.get("difficulty_level")),
        (existing["review_score"], doc.get("review_score")),
        (int(existing["comment_count"] or 0), int(doc.get("comment_count") or 0)),
        (existing["published_at"] or "", doc.get("published_at") or ""),
        (existing["updated_at"] or "", doc.get("updated_at") or ""),
        (existing["content_md"] or "", doc.get("content_md") or ""),
    )
    return any(a != b for a, b in checks)


def _rebuild_sag2_corpus_locked(
    src_path: Path,
    root: Path,
    *,
    export_markdown: bool = True,
    export_analytics: bool = True,
) -> Dict[str, Any]:
    """Caller must already hold `_cross_process_write_lock(root)`."""
    t0 = time.perf_counter()
    target_db = root / CORPUS_DB_FILENAME

    src = _open_source_readonly(src_path)
    try:
        articles = _extract_articles(src)
        hotspots = _extract_hotspots(src)
        prompts = _extract_prompts(src)
        forums = _extract_forum_threads(src)
    finally:
        src.close()

    all_docs = articles + hotspots + prompts + forums
    doc_counts = {
        "article": len(articles),
        "hotspot": len(hotspots),
        "prompt": len(prompts),
        "forum": len(forums),
    }

    fd, tmp_db_str = tempfile.mkstemp(prefix=".sag2_corpus.", suffix=".db", dir=str(root))
    os.close(fd)
    tmp_db = Path(tmp_db_str)

    try:
        dst = sqlite3.connect(str(tmp_db), timeout=30.0)
        dst.row_factory = sqlite3.Row
        try:
            _init_corpus_schema(dst)

            df_counter: Counter[str] = Counter()
            total_passages = 0

            with dst:
                for doc in all_docs:
                    n_passages, added_df = _insert_doc_and_passages_in_tx(dst, doc)
                    total_passages += n_passages
                    for term, cnt in added_df.items():
                        df_counter[term] += cnt

                # Precompute BM25 IDF term stats
                term_rows = [
                    (term, int(df_val), _compute_idf(total_passages, int(df_val)))
                    for term, df_val in df_counter.items()
                    if df_val > 0
                ]
                if term_rows:
                    dst.executemany(
                        "INSERT INTO sag2_term_stats(term, df, idf) VALUES (?, ?, ?)",
                        term_rows,
                    )

                built_at = _utc_now_iso()
                meta_items = [
                    ("schema_version", SCHEMA_VERSION),
                    ("built_at", built_at),
                    ("updated_at", built_at),
                    ("total_documents", str(len(all_docs))),
                    ("total_passages", str(total_passages)),
                    ("vocab_size", str(len(term_rows))),
                    ("doc_counts_json", json.dumps(doc_counts, ensure_ascii=False)),
                ]
                dst.executemany(
                    "INSERT OR REPLACE INTO sag2_meta(key, value) VALUES (?, ?)",
                    meta_items,
                )

            if export_analytics:
                _write_analytics_snapshot_from_corpus(dst, root)

            # Optimize FTS5 segments and ensure clean DELETE journal mode before atomic swap
            dst.execute("INSERT INTO sag2_passages_fts(sag2_passages_fts) VALUES('optimize')")
            dst.execute("PRAGMA journal_mode = DELETE")
            dst.commit()
        finally:
            dst.close()

        os.chmod(tmp_db, 0o644)
        os.replace(tmp_db, target_db)
    except Exception:
        try:
            tmp_db.unlink()
        except OSError:
            pass
        raise

    if export_markdown:
        _export_markdown_tree(root, all_docs)

    _ensure_tree_readable(root)

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "ok": True,
        "db_path": str(target_db),
        "total_documents": len(all_docs),
        "total_passages": total_passages,
        "vocab_size": len(df_counter),
        "doc_counts": doc_counts,
        "elapsed_ms": elapsed_ms,
        "built_at": built_at,
    }


def rebuild_sag2_corpus(
    source_db_path: Optional[str | Path] = None,
    data_dir: Optional[str | Path] = None,
    *,
    export_markdown: bool = True,
    export_analytics: bool = True,
) -> Dict[str, Any]:
    """Atomically rebuild `sag2_corpus.db`, Markdown tree, and `analytics_snapshot.json`."""
    src_path = resolve_source_db_path(source_db_path)
    root = get_sag2_data_dir(data_dir)
    with _cross_process_write_lock(root):
        return _rebuild_sag2_corpus_locked(
            src_path,
            root,
            export_markdown=export_markdown,
            export_analytics=export_analytics,
        )


def _recompute_meta_and_idfs(conn: sqlite3.Connection, delta_df: Counter[str]) -> Tuple[int, int, int, Dict[str, int]]:
    """Apply df deltas, refresh BM25 IDF values, and update `sag2_meta` inside an open transaction."""
    total_passages = int(
        (conn.execute("SELECT COUNT(*) AS cnt FROM sag2_passages").fetchone() or {"cnt": 0})["cnt"]
    )

    for term, delta in delta_df.items():
        if delta == 0:
            continue
        row = conn.execute("SELECT df FROM sag2_term_stats WHERE term = ?", (term,)).fetchone()
        new_df = (int(row["df"]) if row else 0) + int(delta)
        if new_df <= 0:
            conn.execute("DELETE FROM sag2_term_stats WHERE term = ?", (term,))
        else:
            conn.execute(
                "INSERT OR REPLACE INTO sag2_term_stats(term, df, idf) VALUES (?, ?, ?)",
                (term, new_df, _compute_idf(total_passages, new_df)),
            )

    # Recompute IDF across existing terms to keep exact BM25 IDF for updated N
    all_terms = conn.execute("SELECT term, df FROM sag2_term_stats").fetchall()
    if all_terms:
        updated_rows = [
            (_compute_idf(total_passages, int(r["df"])), str(r["term"])) for r in all_terms
        ]
        conn.executemany("UPDATE sag2_term_stats SET idf = ? WHERE term = ?", updated_rows)

    type_rows = conn.execute(
        "SELECT doc_type, COUNT(*) AS cnt FROM sag2_documents GROUP BY doc_type"
    ).fetchall()
    doc_counts = {str(r["doc_type"]): int(r["cnt"]) for r in type_rows}
    total_documents = sum(doc_counts.values())
    vocab_size = len(all_terms)
    now_iso = _utc_now_iso()

    conn.executemany(
        "INSERT OR REPLACE INTO sag2_meta(key, value) VALUES (?, ?)",
        [
            ("schema_version", SCHEMA_VERSION),
            ("updated_at", now_iso),
            ("total_documents", str(total_documents)),
            ("total_passages", str(total_passages)),
            ("vocab_size", str(vocab_size)),
            ("doc_counts_json", json.dumps(doc_counts, ensure_ascii=False)),
        ],
    )
    return total_documents, total_passages, vocab_size, doc_counts


def _delete_doc_rows(conn: sqlite3.Connection, doc_key: str) -> Counter[str]:
    """Delete all passage/FTS/document rows for `doc_key` and return negative df deltas."""
    delta_df: Counter[str] = Counter()
    old_rows = conn.execute(
        "SELECT rowid, title, heading, topic_tag, tags_json, body_tok FROM sag2_passages WHERE doc_key = ?",
        (doc_key,),
    ).fetchall()
    for r in old_rows:
        rowid = int(r["rowid"])
        # Retrieve exact indexed tokens from FTS or reconstruct unique terms
        fts_row = conn.execute(
            "SELECT title_tok, heading_tok, body_tok FROM sag2_passages_fts WHERE rowid = ?",
            (rowid,),
        ).fetchone()
        unique_terms: set[str] = set()
        if fts_row:
            for col in ("title_tok", "heading_tok", "body_tok"):
                val = str(fts_row[col] or "")
                if val:
                    unique_terms.update(val.split())
        else:
            val = str(r["body_tok"] or "")
            if val:
                unique_terms.update(val.split())
        for t in unique_terms:
            delta_df[t] -= 1
        conn.execute("DELETE FROM sag2_passages_fts WHERE rowid = ?", (rowid,))

    conn.execute("DELETE FROM sag2_passages WHERE doc_key = ?", (doc_key,))
    conn.execute("DELETE FROM sag2_documents WHERE doc_key = ?", (doc_key,))
    return delta_df


def _delete_sag2_document_locked(dtype: str, doc_id: int, root: Path) -> Dict[str, Any]:
    """Caller must already hold `_cross_process_write_lock(root)`."""
    db_path = root / CORPUS_DB_FILENAME
    doc_key = f"{dtype}:{int(doc_id)}"

    md_path = _doc_markdown_path(root, dtype, int(doc_id))
    try:
        md_path.unlink()
    except FileNotFoundError:
        pass
    except OSError:
        pass

    if not db_path.is_file():
        return {"ok": True, "action": "skipped_no_db", "doc_key": doc_key}

    conn = sqlite3.connect(str(db_path), timeout=15.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode = DELETE")
        conn.execute("PRAGMA busy_timeout = 5000")
        with conn:
            delta_df = _delete_doc_rows(conn, doc_key)
            total_docs, total_passages, vocab_size, _ = _recompute_meta_and_idfs(conn, delta_df)
        _write_analytics_snapshot_from_corpus(conn, root)
        conn.execute("PRAGMA journal_mode = DELETE")
        conn.commit()
    finally:
        conn.close()

    _chmod_best_effort(root, 0o755)
    _chmod_best_effort(db_path, 0o644)
    _chmod_best_effort(root / ANALYTICS_SNAPSHOT_FILENAME, 0o644)

    return {
        "ok": True,
        "action": "deleted",
        "doc_key": doc_key,
        "total_documents": total_docs,
        "total_passages": total_passages,
        "vocab_size": vocab_size,
    }


def delete_sag2_document(
    doc_type: str,
    doc_id: int,
    *,
    data_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """Incrementally remove a single document from `sag2_corpus.db` and the Markdown tree."""
    dtype = normalize_doc_type(doc_type)
    if not dtype:
        return {"ok": False, "error": f"Unsupported doc_type: {doc_type}"}

    root = get_sag2_data_dir(data_dir)
    with _cross_process_write_lock(root):
        return _delete_sag2_document_locked(dtype, int(doc_id), root)


def upsert_sag2_document(
    doc_type: str,
    doc_id: int,
    *,
    source_db_path: Optional[str | Path] = None,
    data_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """Incrementally upsert (or delete if unpublished/hidden) one document into SAG2."""
    dtype = normalize_doc_type(doc_type)
    if not dtype:
        return {"ok": False, "error": f"Unsupported doc_type: {doc_type}"}

    src_path = resolve_source_db_path(source_db_path)
    root = get_sag2_data_dir(data_dir)
    db_path = root / CORPUS_DB_FILENAME

    with _cross_process_write_lock(root):
        # If corpus DB hasn't been initialized yet, perform a clean atomic full rebuild
        if not db_path.is_file():
            return _rebuild_sag2_corpus_locked(
                src_path,
                root,
                export_markdown=True,
                export_analytics=True,
            )

        src = _open_source_readonly(src_path)
        try:
            if dtype == "article":
                docs = _extract_articles(src, only_id=int(doc_id))
            elif dtype == "hotspot":
                docs = _extract_hotspots(src, only_id=int(doc_id))
            elif dtype == "prompt":
                docs = _extract_prompts(src, only_id=int(doc_id))
            elif dtype == "forum":
                docs = _extract_forum_threads(src, only_id=int(doc_id))
            else:
                docs = []
        finally:
            src.close()

        if not docs:
            return _delete_sag2_document_locked(dtype, int(doc_id), root)

        doc = docs[0]
        doc_key = doc["doc_key"]

        conn = sqlite3.connect(str(db_path), timeout=15.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode = DELETE")
            conn.execute("PRAGMA busy_timeout = 5000")
            with conn:
                delta_df = _delete_doc_rows(conn, doc_key)
                n_passages, added_df = _insert_doc_and_passages_in_tx(conn, doc)
                for term, cnt in added_df.items():
                    delta_df[term] += cnt
                total_docs, total_passages, vocab_size, _ = _recompute_meta_and_idfs(conn, delta_df)
            _write_analytics_snapshot_from_corpus(conn, root)
            conn.execute("PRAGMA journal_mode = DELETE")
            conn.commit()
        finally:
            conn.close()

        md_path = _doc_markdown_path(root, dtype, int(doc_id))
        _atomic_write_text(md_path, _render_doc_markdown(doc))
        _chmod_best_effort(root, 0o755)
        _chmod_best_effort(root / "docs", 0o755)
        _chmod_best_effort(md_path.parent, 0o755)
        _chmod_best_effort(md_path, 0o644)
        _chmod_best_effort(db_path, 0o644)
        _chmod_best_effort(root / ANALYTICS_SNAPSHOT_FILENAME, 0o644)

    return {
        "ok": True,
        "action": "upserted",
        "doc_key": doc_key,
        "passages": n_passages,
        "total_documents": total_docs,
        "total_passages": total_passages,
        "vocab_size": vocab_size,
    }


def reconcile_and_optimize_sag2_corpus(
    source_db_path: Optional[str | Path] = None,
    data_dir: Optional[str | Path] = None,
) -> Dict[str, Any]:
    """Reconcile published/approved docs in `blog.db` against `sag2_corpus.db` and optimize FTS5.

    - Upserts missing or stale published/approved docs
    - Deletes unpublished, hidden, or removed docs (and stale `.md` files)
    - Runs FTS5 `optimize`
    - Refreshes `analytics_snapshot.json`
    - Enforces `PRAGMA journal_mode = DELETE` and `chmod a+rX` (`0o755` dirs / `0o644` files)
    """
    t0 = time.perf_counter()
    src_path = resolve_source_db_path(source_db_path)
    root = get_sag2_data_dir(data_dir)
    db_path = root / CORPUS_DB_FILENAME

    with _cross_process_write_lock(root):
        if not db_path.is_file():
            rebuilt = _rebuild_sag2_corpus_locked(
                src_path,
                root,
                export_markdown=True,
                export_analytics=True,
            )
            return {
                "ok": True,
                "db_path": rebuilt["db_path"],
                "added": int(rebuilt["total_documents"]),
                "updated": 0,
                "deleted": 0,
                "optimized": True,
                "total_documents": int(rebuilt["total_documents"]),
                "total_passages": int(rebuilt["total_passages"]),
                "vocab_size": int(rebuilt["vocab_size"]),
                "doc_counts": rebuilt["doc_counts"],
                "elapsed_ms": int((time.perf_counter() - t0) * 1000),
            }

        src = _open_source_readonly(src_path)
        try:
            articles = _extract_articles(src)
            hotspots = _extract_hotspots(src)
            prompts = _extract_prompts(src)
            forums = _extract_forum_threads(src)
        finally:
            src.close()

        all_src_docs = articles + hotspots + prompts + forums
        src_by_key = {doc["doc_key"]: doc for doc in all_src_docs}

        conn = sqlite3.connect(str(db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        try:
            _init_corpus_schema(conn)
            conn.execute("PRAGMA busy_timeout = 5000")

            existing_rows = conn.execute(
                """
                SELECT doc_key, doc_type, doc_id, slug, url, title, summary,
                       category, topic_tag, tags_json, series_key, series_title,
                       lesson_order, difficulty_level, heat_score, view_count,
                       like_count, comment_count, review_score, published_at,
                       updated_at, content_md, char_count
                FROM sag2_documents
                """
            ).fetchall()
            existing_by_key = {str(r["doc_key"]): r for r in existing_rows}

            to_delete = sorted(k for k in existing_by_key if k not in src_by_key)
            to_add = sorted(k for k in src_by_key if k not in existing_by_key)
            to_update = sorted(
                k
                for k in src_by_key
                if k in existing_by_key and _is_doc_stale(existing_by_key[k], src_by_key[k])
            )

            delta_df: Counter[str] = Counter()
            with conn:
                for dk in to_delete:
                    sub_del = _delete_doc_rows(conn, dk)
                    for term, cnt in sub_del.items():
                        delta_df[term] += cnt

                for dk in to_add + to_update:
                    doc = src_by_key[dk]
                    if dk in existing_by_key:
                        sub_del = _delete_doc_rows(conn, dk)
                        for term, cnt in sub_del.items():
                            delta_df[term] += cnt
                    _, sub_add = _insert_doc_and_passages_in_tx(conn, doc)
                    for term, cnt in sub_add.items():
                        delta_df[term] += cnt

                if to_delete or to_add or to_update:
                    total_docs, total_passages, vocab_size, doc_counts = _recompute_meta_and_idfs(
                        conn, delta_df
                    )
                else:
                    type_rows = conn.execute(
                        "SELECT doc_type, COUNT(*) AS cnt FROM sag2_documents GROUP BY doc_type"
                    ).fetchall()
                    doc_counts = {str(r["doc_type"]): int(r["cnt"]) for r in type_rows}
                    total_docs = sum(doc_counts.values())
                    total_passages = int(
                        (conn.execute("SELECT COUNT(*) AS cnt FROM sag2_passages").fetchone() or {"cnt": 0})["cnt"]
                    )
                    vocab_size = int(
                        (conn.execute("SELECT COUNT(*) AS cnt FROM sag2_term_stats").fetchone() or {"cnt": 0})["cnt"]
                    )

            conn.execute("INSERT INTO sag2_passages_fts(sag2_passages_fts) VALUES('optimize')")
            conn.execute("PRAGMA journal_mode = DELETE")
            conn.commit()
            _write_analytics_snapshot_from_corpus(conn, root)
        finally:
            conn.close()

        # Reconcile Markdown files on disk: write added/updated/missing, remove deleted/orphans
        docs_root = root / "docs"
        expected_by_dir: Dict[Path, set[str]] = {}
        for subdir in _DOC_DIR_MAP.values():
            d = docs_root / subdir
            d.mkdir(parents=True, exist_ok=True)
            expected_by_dir[d] = set()

        dirty_keys = set(to_add) | set(to_update)
        for doc in all_src_docs:
            md_path = _doc_markdown_path(root, doc["doc_type"], doc["doc_id"])
            expected_by_dir.setdefault(md_path.parent, set()).add(md_path.name)
            if doc["doc_key"] in dirty_keys or not md_path.is_file():
                _atomic_write_text(md_path, _render_doc_markdown(doc))

        for directory, expected_names in expected_by_dir.items():
            if not directory.is_dir():
                continue
            for entry in directory.iterdir():
                if entry.is_file() and entry.suffix == ".md" and entry.name not in expected_names:
                    try:
                        entry.unlink()
                    except OSError:
                        pass

        _ensure_tree_readable(root)

    elapsed_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "ok": True,
        "db_path": str(db_path),
        "added": len(to_add),
        "updated": len(to_update),
        "deleted": len(to_delete),
        "optimized": True,
        "total_documents": total_docs,
        "total_passages": total_passages,
        "vocab_size": vocab_size,
        "doc_counts": doc_counts,
        "elapsed_ms": elapsed_ms,
    }


def sync_sag2_item_background(
    doc_type: str,
    doc_id: int,
    *,
    source_db_path: Optional[str | Path] = None,
    data_dir: Optional[str | Path] = None,
) -> None:
    """Fail-safe, non-blocking background incremental SAG2 sync hook for `prerender_service.py`.

    Delegates to `sync_hook.schedule_sag2_sync` so concurrent calls from API handlers
    and `prerender_service` coalesce cleanly per `(doc_type, doc_id)`.
    Can be disabled in unit tests via `DISABLE_SAG2_AUTO_SYNC=1` or `SAG2_DISABLE_AUTO_SYNC=1`.
    """
    from .sync_hook import schedule_sag2_sync

    schedule_sag2_sync(
        doc_type,
        int(doc_id),
        source_db_path=source_db_path,
        data_dir=data_dir,
    )


# ---------------------------------------------------------------------------
# CLI Entrypoint (used by deploy_backend.sh / ops cron)
# ---------------------------------------------------------------------------


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Build or sync Agentic-SAG2 read-only knowledge corpus.")
    parser.add_argument("--rebuild", action="store_true", help="Run full atomic rebuild of sag2_corpus.db")
    parser.add_argument("--upsert", nargs=2, metavar=("DOC_TYPE", "DOC_ID"), help="Incremental upsert one item")
    parser.add_argument("--delete", nargs=2, metavar=("DOC_TYPE", "DOC_ID"), help="Incremental delete one item")
    parser.add_argument(
        "--reconcile-optimize",
        action="store_true",
        help="Reconcile blog.db against sag2_corpus.db, sync diffs, and optimize FTS5 segments",
    )
    parser.add_argument("--source-db", default=None, help="Path to source blog.db")
    parser.add_argument("--data-dir", default=None, help="Target SAG2_DATA_DIR")
    args = parser.parse_args(argv)

    if args.upsert:
        res = upsert_sag2_document(
            args.upsert[0],
            int(args.upsert[1]),
            source_db_path=args.source_db,
            data_dir=args.data_dir,
        )
    elif args.delete:
        res = delete_sag2_document(args.delete[0], int(args.delete[1]), data_dir=args.data_dir)
    elif args.reconcile_optimize:
        res = reconcile_and_optimize_sag2_corpus(
            source_db_path=args.source_db,
            data_dir=args.data_dir,
        )
    else:
        res = rebuild_sag2_corpus(source_db_path=args.source_db, data_dir=args.data_dir)

    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
