#!/usr/bin/env python3
"""Parallel, idempotent Scheme A pre-render & static materialization backfill.

Backfills:
  - `hot_topic_bodies` + `{out_dir}/content/hotspots/{id}.json{,.gz}` + `{out_dir}/seo/hotspots/{id}.html{,.gz}`
  - `article_bodies` + `{out_dir}/content/articles/{id}.json{,.gz}` (+ slug) + `{out_dir}/seo/articles/{id}.html{,.gz}`
  - `{out_dir}/data/home-bootstrap.json{,.gz}`
  - `{out_dir}/data/hotspots-meta.json{,.gz}`

Uses pure stdlib `sqlite3` (no SQLAlchemy required) + `backend/app/services/prerender_service.py`
and `ProcessPoolExecutor` so each worker keeps a warm Node 22 renderer process.
Commits SQLite writes in small batches to avoid holding long write locks.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO_ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.prerender_service import (  # noqa: E402
    atomic_write_with_gzip,
    build_seo_html,
    compute_content_hash,
    get_materialize_dir,
    normalize_markdown_payload,
    render_markdown_full,
)


def _default_db_path() -> Path:
    for candidate in (
        os.environ.get("DB_PATH"),
        "/data/blog/data/blog.db",
        "/data/blog.db",
    ):
        if candidate and Path(candidate).is_file():
            return Path(candidate)
    return Path(os.environ.get("DB_PATH") or "/data/blog/data/blog.db")


def _connect(db_path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path), timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


def _ensure_body_tables(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS hot_topic_bodies (
            topic_id INTEGER PRIMARY KEY REFERENCES hot_topics(id) ON DELETE CASCADE,
            analysis_md TEXT,
            rendered_html TEXT,
            toc_json TEXT,
            content_hash VARCHAR(64),
            updated_at DATETIME
        );
        CREATE TABLE IF NOT EXISTS article_bodies (
            article_id INTEGER PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
            content_md TEXT,
            rendered_html TEXT,
            toc_json TEXT,
            content_hash VARCHAR(64),
            updated_at DATETIME
        );
        """
    )
    conn.commit()


def _dedup(values: List[Optional[str]]) -> List[str]:
    seen = set()
    out: List[str] = []
    for v in values:
        if not v:
            continue
        c = str(v).strip()
        if c and c not in seen:
            seen.add(c)
            out.append(c)
    return out


def _json_bytes(obj: Any) -> bytes:
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _parse_json_maybe(raw: Any) -> Any:
    if raw is None or isinstance(raw, (dict, list)):
        return raw
    try:
        return json.loads(raw)
    except Exception:
        return None


def _render_job(args: Tuple[str, int, str, bool]) -> Tuple[str, int, str, str, str, List[Dict[str, Any]], str]:
    """Executed inside ProcessPoolExecutor worker (each process has its own warm Node worker)."""
    kind, item_id, raw_md, allow_html = args
    normalized = normalize_markdown_payload(raw_md)
    content_hash = compute_content_hash(normalized)
    rendered_html, toc = render_markdown_full(normalized, allow_html=allow_html)
    toc_json = json.dumps(toc, ensure_ascii=False, separators=(",", ":"))
    return kind, item_id, normalized, rendered_html, toc_json, toc, content_hash


def _build_hotspot_payload(
    row: sqlite3.Row,
    sources: List[Dict[str, Any]],
    tags: List[str],
    comment_count: int,
    prev_item: Optional[Dict[str, Any]],
    next_item: Optional[Dict[str, Any]],
    normalized_md: str,
    rendered_html: str,
    toc: List[Dict[str, Any]],
) -> Dict[str, Any]:
    source_types = [
        s for s in _dedup([x.get("source_type") for x in sources]) if s.lower() != "manual"
    ]
    source_domains = _dedup([x.get("source_domain") for x in sources])
    key_points = _parse_json_maybe(row["key_points_json"])
    if not isinstance(key_points, dict):
        key_points = {}
    if row["published_at"]:
        key_points.setdefault("last_modified", row["updated_at"] or row["published_at"])
        key_points.setdefault("cache_max_age", 300)

    return {
        "id": row["id"],
        "topic_date": row["topic_date"],
        "title": row["title"],
        "slug": row["slug"],
        "summary": row["summary"],
        "analysis_md": normalized_md,
        "rendered_html": rendered_html,
        "toc": toc,
        "prev": prev_item,
        "next": next_item,
        "key_points_json": key_points,
        "heat_score": float(row["heat_score"] or 0),
        "status": row["status"],
        "primary_category": row["primary_category"],
        "topic_tag": row["topic_tag"],
        "published_at": row["published_at"],
        "article_id": row["article_id"],
        "comment_count": int(comment_count),
        "source_count": len(sources),
        "source_type": source_types[0] if source_types else None,
        "source_types": source_types,
        "source_domains": source_domains,
        "tags": _dedup(tags),
        "sources": sources,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _build_article_payload(
    row: sqlite3.Row,
    author: Dict[str, Any],
    tags: List[Dict[str, Any]],
    prev_item: Optional[Dict[str, Any]],
    next_item: Optional[Dict[str, Any]],
    normalized_md: str,
    rendered_html: str,
    toc: List[Dict[str, Any]],
) -> Dict[str, Any]:
    adopted = bool(row["ai_intro_adopted"])
    return {
        "id": row["id"],
        "title": row["title"],
        "slug": row["slug"],
        "summary": row["summary"],
        "content_md": normalized_md,
        "content_html": None,
        "toc_html": None,
        "rendered_html": rendered_html,
        "toc": toc,
        "prev": prev_item,
        "next": next_item,
        "cover_image": row["cover_image"],
        "category": row["category"],
        "author": author,
        "tags": tags,
        "status": row["status"],
        "review_note": None,
        "is_pinned": bool(row["is_pinned"]),
        "scheduled_at": row["scheduled_at"],
        "published_at": row["published_at"],
        "read_time_minutes": row["read_time_minutes"],
        "view_count": int(row["view_count"] or 0),
        "like_count": int(row["like_count"] or 0),
        "comment_count": int(row["comment_count"] or 0),
        "ai_intro": row["ai_intro"] if adopted else None,
        "ai_intro_adopted": adopted,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def _backfill_hotspots(
    conn: sqlite3.Connection,
    out_dir: Path,
    workers: int,
    force: bool,
    dry_run: bool,
    limit: Optional[int],
) -> Tuple[int, int, int]:
    rows = conn.execute(
        """
        SELECT id, topic_date, title, slug, summary, analysis_md, key_points_json,
               heat_score, status, primary_category, topic_tag, published_at,
               article_id, created_at, updated_at
        FROM hot_topics
        ORDER BY created_at DESC, id DESC
        """
    ).fetchall()

    # Build prev/next map across ALL published hotspots (prev=newer, next=older)
    pub_rows = [r for r in rows if r["status"] == "published"]
    neighbors: Dict[int, Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]] = {}
    for idx, r in enumerate(pub_rows):
        prev_r = pub_rows[idx - 1] if idx > 0 else None
        next_r = pub_rows[idx + 1] if idx + 1 < len(pub_rows) else None
        neighbors[r["id"]] = (
            {"id": prev_r["id"], "title": prev_r["title"], "slug": prev_r["slug"]} if prev_r else None,
            {"id": next_r["id"], "title": next_r["title"], "slug": next_r["slug"]} if next_r else None,
        )

    existing_hashes: Dict[int, str] = {}
    try:
        for b in conn.execute("SELECT topic_id, content_hash FROM hot_topic_bodies").fetchall():
            existing_hashes[int(b["topic_id"])] = b["content_hash"] or ""
    except sqlite3.OperationalError:
        pass

    # Preload sources, tags, comment counts in bulk (3 fast queries instead of 3N)
    sources_map: Dict[int, List[Dict[str, Any]]] = {}
    for s in conn.execute(
        """
        SELECT id, topic_id, source_type, source_name, source_domain, source_url,
               original_title, published_at, content_snippet, quality_score, created_at
        FROM hot_topic_sources
        ORDER BY id ASC
        """
    ).fetchall():
        sources_map.setdefault(int(s["topic_id"]), []).append({
            "id": s["id"],
            "source_type": s["source_type"],
            "source_name": s["source_name"],
            "source_domain": s["source_domain"],
            "source_url": s["source_url"],
            "original_title": s["original_title"],
            "published_at": s["published_at"],
            "content_snippet": s["content_snippet"],
            "quality_score": float(s["quality_score"] or 0),
            "created_at": s["created_at"],
        })

    tags_map: Dict[int, List[str]] = {}
    for t in conn.execute(
        """
        SELECT htt.topic_id, t.name
        FROM hot_topic_tags htt
        JOIN tags t ON t.id = htt.tag_id
        """
    ).fetchall():
        tags_map.setdefault(int(t["topic_id"]), []).append(t["name"])

    comments_map: Dict[int, int] = {}
    for c in conn.execute(
        """
        SELECT target_id, COUNT(id) AS cnt
        FROM comments
        WHERE target_type = 'hotspot' AND status = 'approved'
        GROUP BY target_id
        """
    ).fetchall():
        comments_map[int(c["target_id"])] = int(c["cnt"])

    target_rows = rows[:limit] if limit else rows
    jobs: List[Tuple[str, int, str, bool]] = []
    rows_by_id: Dict[int, sqlite3.Row] = {}
    skipped = 0

    for r in target_rows:
        tid = int(r["id"])
        rows_by_id[tid] = r
        md_hash = compute_content_hash(r["analysis_md"])
        json_gz = out_dir / "content" / "hotspots" / f"{tid}.json.gz"
        seo_gz = out_dir / "seo" / "hotspots" / f"{tid}.html.gz"
        files_ok = (r["status"] != "published") or (json_gz.is_file() and seo_gz.is_file())
        if not force and existing_hashes.get(tid) == md_hash and files_ok:
            skipped += 1
            continue
        jobs.append(("hotspot", tid, r["analysis_md"] or "", False))

    print(f"[hotspots] total={len(target_rows)} to_render={len(jobs)} skipped={skipped}")
    if dry_run or not jobs:
        return len(jobs), skipped, 0

    rendered_count = 0
    errors = 0
    batch_rows: List[Tuple[Any, ...]] = []
    t0 = time.perf_counter()

    def _flush_batch() -> None:
        if not batch_rows:
            return
        conn.executemany(
            """
            INSERT INTO hot_topic_bodies (topic_id, analysis_md, rendered_html, toc_json, content_hash, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(topic_id) DO UPDATE SET
                analysis_md = excluded.analysis_md,
                rendered_html = excluded.rendered_html,
                toc_json = excluded.toc_json,
                content_hash = excluded.content_hash,
                updated_at = excluded.updated_at
            """,
            batch_rows,
        )
        conn.commit()
        batch_rows.clear()

    with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
        for result in pool.map(_render_job, jobs, chunksize=4):
            try:
                _, tid, norm_md, rendered_html, toc_json, toc, content_hash = result
                row = rows_by_id[tid]
                now_iso = dt.datetime.now().isoformat(sep=" ", timespec="seconds")
                batch_rows.append((tid, norm_md, rendered_html, toc_json, content_hash, now_iso))

                if row["status"] == "published":
                    prev_item, next_item = neighbors.get(tid, (None, None))
                    payload = _build_hotspot_payload(
                        row=row,
                        sources=sources_map.get(tid, []),
                        tags=tags_map.get(tid, []),
                        comment_count=comments_map.get(tid, 0),
                        prev_item=prev_item,
                        next_item=next_item,
                        normalized_md=norm_md,
                        rendered_html=rendered_html,
                        toc=toc,
                    )
                    atomic_write_with_gzip(
                        out_dir / "content" / "hotspots" / f"{tid}.json",
                        _json_bytes(payload),
                    )
                    img_m = re.search(r'<img\b[^>]*\bsrc="([^"]+)"', rendered_html)
                    seo_bytes = build_seo_html(
                        base_dir=out_dir,
                        title=row["title"],
                        description=row["summary"] or row["title"],
                        canonical_path=f"/hotspots/{tid}",
                        rendered_html=rendered_html,
                        published_iso=row["published_at"],
                        updated_iso=row["updated_at"],
                        image_url=img_m.group(1) if img_m else None,
                        category=row["primary_category"],
                    )
                    atomic_write_with_gzip(
                        out_dir / "seo" / "hotspots" / f"{tid}.html",
                        seo_bytes,
                    )

                rendered_count += 1
                if len(batch_rows) >= 25:
                    _flush_batch()
                if rendered_count % 50 == 0 or rendered_count == len(jobs):
                    elapsed = time.perf_counter() - t0
                    rate = rendered_count / max(elapsed, 0.001)
                    print(f"  [hotspots] {rendered_count}/{len(jobs)} ({rate:.1f}/s)")
            except Exception as exc:
                errors += 1
                print(f"  [hotspots] ERROR: {exc}", file=sys.stderr)

    _flush_batch()
    return rendered_count, skipped, errors


def _backfill_articles(
    conn: sqlite3.Connection,
    out_dir: Path,
    workers: int,
    force: bool,
    dry_run: bool,
    limit: Optional[int],
) -> Tuple[int, int, int]:
    rows = conn.execute(
        """
        SELECT id, title, slug, summary, content_md, cover_image, category, author_id,
               status, is_pinned, scheduled_at, published_at, read_time_minutes,
               view_count, like_count, comment_count, ai_intro, ai_intro_adopted,
               created_at, updated_at
        FROM articles
        ORDER BY COALESCE(published_at, created_at) DESC, id DESC
        """
    ).fetchall()

    pub_rows = [r for r in rows if r["status"] == "published"]
    neighbors: Dict[int, Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]] = {}
    for idx, r in enumerate(pub_rows):
        prev_r = pub_rows[idx - 1] if idx > 0 else None
        next_r = pub_rows[idx + 1] if idx + 1 < len(pub_rows) else None
        neighbors[r["id"]] = (
            {"id": prev_r["id"], "title": prev_r["title"], "slug": prev_r["slug"]} if prev_r else None,
            {"id": next_r["id"], "title": next_r["title"], "slug": next_r["slug"]} if next_r else None,
        )

    existing_hashes: Dict[int, str] = {}
    try:
        for b in conn.execute("SELECT article_id, content_hash FROM article_bodies").fetchall():
            existing_hashes[int(b["article_id"])] = b["content_hash"] or ""
    except sqlite3.OperationalError:
        pass

    users_map: Dict[int, Dict[str, Any]] = {}
    for u in conn.execute(
        """
        SELECT id, username, display_name, avatar_url, bio, qq, wechat, github, bilibili, email, role
        FROM users
        """
    ).fetchall():
        users_map[int(u["id"])] = {
            "id": u["id"],
            "username": u["username"],
            "display_name": u["display_name"],
            "avatar_url": u["avatar_url"],
            "bio": u["bio"],
            "qq": u["qq"],
            "wechat": u["wechat"],
            "github": u["github"],
            "bilibili": u["bilibili"],
            "email": None if u["role"] == "user" else u["email"],
            "role": u["role"],
        }

    tags_map: Dict[int, List[Dict[str, Any]]] = {}
    for t in conn.execute(
        """
        SELECT at.article_id, t.id, t.name, t.slug, t.color, t.created_at
        FROM article_tags at
        JOIN tags t ON t.id = at.tag_id
        """
    ).fetchall():
        tags_map.setdefault(int(t["article_id"]), []).append({
            "id": t["id"],
            "name": t["name"],
            "slug": t["slug"],
            "color": t["color"],
            "created_at": t["created_at"],
        })

    target_rows = rows[:limit] if limit else rows
    jobs: List[Tuple[str, int, str, bool]] = []
    rows_by_id: Dict[int, sqlite3.Row] = {}
    skipped = 0

    for r in target_rows:
        aid = int(r["id"])
        rows_by_id[aid] = r
        md_hash = compute_content_hash(r["content_md"])
        json_gz = out_dir / "content" / "articles" / f"{aid}.json.gz"
        seo_gz = out_dir / "seo" / "articles" / f"{aid}.html.gz"
        files_ok = (r["status"] != "published") or (json_gz.is_file() and seo_gz.is_file())
        if not force and existing_hashes.get(aid) == md_hash and files_ok:
            skipped += 1
            continue
        jobs.append(("article", aid, r["content_md"] or "", True))

    print(f"[articles] total={len(target_rows)} to_render={len(jobs)} skipped={skipped}")
    if dry_run or not jobs:
        return len(jobs), skipped, 0

    rendered_count = 0
    errors = 0
    batch_rows: List[Tuple[Any, ...]] = []
    t0 = time.perf_counter()

    def _flush_batch() -> None:
        if not batch_rows:
            return
        conn.executemany(
            """
            INSERT INTO article_bodies (article_id, content_md, rendered_html, toc_json, content_hash, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(article_id) DO UPDATE SET
                content_md = excluded.content_md,
                rendered_html = excluded.rendered_html,
                toc_json = excluded.toc_json,
                content_hash = excluded.content_hash,
                updated_at = excluded.updated_at
            """,
            batch_rows,
        )
        conn.commit()
        batch_rows.clear()

    with concurrent.futures.ProcessPoolExecutor(max_workers=workers) as pool:
        for result in pool.map(_render_job, jobs, chunksize=4):
            try:
                _, aid, norm_md, rendered_html, toc_json, toc, content_hash = result
                row = rows_by_id[aid]
                now_iso = dt.datetime.now().isoformat(sep=" ", timespec="seconds")
                batch_rows.append((aid, norm_md, rendered_html, toc_json, content_hash, now_iso))

                if row["status"] == "published":
                    prev_item, next_item = neighbors.get(aid, (None, None))
                    author = users_map.get(int(row["author_id"]), {
                        "id": row["author_id"],
                        "username": "admin",
                        "display_name": "千禧",
                        "avatar_url": None,
                        "bio": None,
                        "qq": None,
                        "wechat": None,
                        "github": None,
                        "bilibili": None,
                        "email": None,
                        "role": "super_admin",
                    })
                    payload = _build_article_payload(
                        row=row,
                        author=author,
                        tags=tags_map.get(aid, []),
                        prev_item=prev_item,
                        next_item=next_item,
                        normalized_md=norm_md,
                        rendered_html=rendered_html,
                        toc=toc,
                    )
                    raw_bytes = _json_bytes(payload)
                    atomic_write_with_gzip(
                        out_dir / "content" / "articles" / f"{aid}.json",
                        raw_bytes,
                    )
                    if row["slug"]:
                        atomic_write_with_gzip(
                            out_dir / "content" / "articles" / "slug" / f"{row['slug']}.json",
                            raw_bytes,
                        )
                    seo_bytes = build_seo_html(
                        base_dir=out_dir,
                        title=row["title"],
                        description=row["summary"] or row["title"],
                        canonical_path=f"/articles/{aid}",
                        rendered_html=rendered_html,
                        published_iso=row["published_at"],
                        updated_iso=row["updated_at"],
                        author_name=author.get("display_name") or author.get("username") or "千禧",
                        image_url=row["cover_image"],
                        category=row["category"],
                    )
                    atomic_write_with_gzip(
                        out_dir / "seo" / "articles" / f"{aid}.html",
                        seo_bytes,
                    )

                rendered_count += 1
                if len(batch_rows) >= 25:
                    _flush_batch()
                if rendered_count % 20 == 0 or rendered_count == len(jobs):
                    elapsed = time.perf_counter() - t0
                    rate = rendered_count / max(elapsed, 0.001)
                    print(f"  [articles] {rendered_count}/{len(jobs)} ({rate:.1f}/s)")
            except Exception as exc:
                errors += 1
                print(f"  [articles] ERROR: {exc}", file=sys.stderr)

    _flush_batch()
    return rendered_count, skipped, errors


def _backfill_globals(conn: sqlite3.Connection, out_dir: Path, dry_run: bool) -> None:
    if dry_run:
        print("[globals] dry-run: would materialize home-bootstrap.json(.gz) and hotspots-meta.json(.gz)")
        return

    settings_dict = {
        r["key"]: r["value"]
        for r in conn.execute("SELECT key, value FROM site_settings").fetchall()
    }
    owner = conn.execute(
        "SELECT avatar_url, bio, email, wechat, github, qq, bilibili FROM users WHERE role='super_admin' AND status='active' ORDER BY id LIMIT 1"
    ).fetchone()
    if owner is None:
        try:
            owner = conn.execute(
                "SELECT avatar_url, bio, email, wechat, github, qq, bilibili FROM admins WHERE role='super_admin' ORDER BY id LIMIT 1"
            ).fetchone()
        except sqlite3.OperationalError:
            owner = None

    def _as_bool(raw: Optional[str], default: bool = True) -> bool:
        if raw is None:
            return default
        return str(raw).strip().lower() not in ("false", "0", "no", "off")

    public_settings = {
        "site_title": settings_dict.get("site_title") or "DevLog",
        "site_description": settings_dict.get("site_description") or "",
        "admin_avatar": ((owner["avatar_url"] if owner and owner["avatar_url"] else settings_dict.get("admin_avatar", "")) or ""),
        "admin_bio": ((owner["bio"] if owner and owner["bio"] else settings_dict.get("admin_bio", "")) or ""),
        "contact": {
            "email": (owner["email"] if owner and owner["email"] else settings_dict.get("contact_email")),
            "wechat": (owner["wechat"] if owner and owner["wechat"] else settings_dict.get("contact_wechat")),
            "github": (owner["github"] if owner and owner["github"] else settings_dict.get("contact_github")),
            "qq": (owner["qq"] if owner and owner["qq"] else settings_dict.get("contact_qq")),
            "bilibili": (owner["bilibili"] if owner and owner["bilibili"] else settings_dict.get("contact_bilibili")),
        },
        "registration_enabled": _as_bool(settings_dict.get("user_registration_enabled"), True),
        "email_verification_required": _as_bool(settings_dict.get("email_verification_required"), True),
    }

    # Top 5 published articles
    users_map = {
        int(u["id"]): {
            "id": u["id"],
            "username": u["username"],
            "display_name": u["display_name"],
            "avatar_url": u["avatar_url"],
            "bio": u["bio"],
            "qq": u["qq"],
            "wechat": u["wechat"],
            "github": u["github"],
            "bilibili": u["bilibili"],
            "email": None if u["role"] == "user" else u["email"],
            "role": u["role"],
        }
        for u in conn.execute(
            "SELECT id, username, display_name, avatar_url, bio, qq, wechat, github, bilibili, email, role FROM users"
        ).fetchall()
    }
    top_articles = conn.execute(
        """
        SELECT id, title, slug, summary, cover_image, category, author_id, status,
               is_pinned, published_at, read_time_minutes, view_count, like_count,
               comment_count, created_at
        FROM articles
        WHERE status = 'published'
        ORDER BY is_pinned DESC, published_at DESC, created_at DESC, id DESC
        LIMIT 5
        """
    ).fetchall()
    art_tags: Dict[int, List[Dict[str, Any]]] = {}
    if top_articles:
        aids = ",".join(str(int(a["id"])) for a in top_articles)
        for t in conn.execute(
            f"SELECT at.article_id, t.id, t.name, t.slug, t.color, t.created_at FROM article_tags at JOIN tags t ON t.id = at.tag_id WHERE at.article_id IN ({aids})"
        ).fetchall():
            art_tags.setdefault(int(t["article_id"]), []).append({
                "id": t["id"],
                "name": t["name"],
                "slug": t["slug"],
                "color": t["color"],
                "created_at": t["created_at"],
            })
    articles_list = [
        {
            "id": a["id"],
            "title": a["title"],
            "slug": a["slug"],
            "summary": a["summary"],
            "cover_image": a["cover_image"],
            "category": a["category"],
            "author": users_map.get(int(a["author_id"])),
            "tags": art_tags.get(int(a["id"]), []),
            "status": a["status"],
            "review_note": None,
            "is_pinned": bool(a["is_pinned"]),
            "published_at": a["published_at"],
            "read_time_minutes": a["read_time_minutes"],
            "view_count": int(a["view_count"] or 0),
            "like_count": int(a["like_count"] or 0),
            "comment_count": int(a["comment_count"] or 0),
            "created_at": a["created_at"],
        }
        for a in top_articles
    ]

    # Top 8 latest published hotspots
    top_hs = conn.execute(
        """
        SELECT id, topic_date, title, slug, summary, heat_score, status,
               primary_category, topic_tag, published_at, article_id, created_at
        FROM hot_topics
        WHERE status = 'published'
        ORDER BY created_at DESC, id DESC
        LIMIT 8
        """
    ).fetchall()
    hotspots_list = []
    if top_hs:
        hids = ",".join(str(int(h["id"])) for h in top_hs)
        hs_tags: Dict[int, List[str]] = {}
        for t in conn.execute(
            f"SELECT htt.topic_id, t.name FROM hot_topic_tags htt JOIN tags t ON t.id = htt.tag_id WHERE htt.topic_id IN ({hids})"
        ).fetchall():
            hs_tags.setdefault(int(t["topic_id"]), []).append(t["name"])
        hs_src: Dict[int, List[sqlite3.Row]] = {}
        for s in conn.execute(
            f"SELECT topic_id, source_type, source_domain FROM hot_topic_sources WHERE topic_id IN ({hids})"
        ).fetchall():
            hs_src.setdefault(int(s["topic_id"]), []).append(s)
        hs_cmts = {
            int(c["target_id"]): int(c["cnt"])
            for c in conn.execute(
                f"SELECT target_id, COUNT(id) AS cnt FROM comments WHERE target_type='hotspot' AND status='approved' AND target_id IN ({hids}) GROUP BY target_id"
            ).fetchall()
        }
        for h in top_hs:
            hid = int(h["id"])
            srcs = hs_src.get(hid, [])
            stypes = [s for s in _dedup([x["source_type"] for x in srcs]) if s.lower() != "manual"]
            sdoms = _dedup([x["source_domain"] for x in srcs])
            hotspots_list.append({
                "id": hid,
                "topic_date": h["topic_date"],
                "title": h["title"],
                "slug": h["slug"],
                "summary": h["summary"],
                "heat_score": float(h["heat_score"] or 0),
                "status": h["status"],
                "primary_category": h["primary_category"],
                "topic_tag": h["topic_tag"],
                "published_at": h["published_at"],
                "article_id": h["article_id"],
                "comment_count": hs_cmts.get(hid, 0),
                "source_count": len(srcs),
                "tags": _dedup(hs_tags.get(hid, [])),
                "source_type": stypes[0] if stypes else None,
                "source_types": stypes,
                "source_domains": sdoms,
                "created_at": h["created_at"],
            })

    # Top 8 article tags
    top_tags = [
        {
            "id": t["id"],
            "name": t["name"],
            "slug": t["slug"],
            "color": t["color"],
            "created_at": t["created_at"],
        }
        for t in conn.execute(
            """
            SELECT t.id, t.name, t.slug, t.color, t.created_at, COUNT(a.id) AS cnt
            FROM tags t
            JOIN article_tags at ON at.tag_id = t.id
            JOIN articles a ON a.id = at.article_id
            WHERE a.status = 'published'
            GROUP BY t.id
            ORDER BY cnt DESC, t.name ASC
            LIMIT 8
            """
        ).fetchall()
    ]

    bootstrap = {
        "settings": public_settings,
        "articles": articles_list,
        "hotspots": hotspots_list,
        "tags": top_tags,
    }
    atomic_write_with_gzip(out_dir / "data" / "home-bootstrap.json", _json_bytes(bootstrap))

    # Hotspots Meta
    total_published = int(
        conn.execute("SELECT COUNT(id) FROM hot_topics WHERE status='published'").fetchone()[0]
    )
    featured_ids = [
        int(r[0])
        for r in conn.execute(
            """
            SELECT id FROM hot_topics WHERE status='published'
            ORDER BY heat_score DESC, published_at DESC, topic_date DESC, id DESC
            LIMIT 3
            """
        ).fetchall()
    ]
    category_counts = [
        {"name": r[0], "count": int(r[1])}
        for r in conn.execute(
            """
            SELECT primary_category, COUNT(id) FROM hot_topics
            WHERE status='published' AND primary_category IS NOT NULL AND primary_category != ''
            GROUP BY primary_category ORDER BY COUNT(id) DESC, primary_category ASC
            """
        ).fetchall()
    ]
    topic_tag_counts = [
        {"name": r[0], "count": int(r[1])}
        for r in conn.execute(
            """
            SELECT topic_tag, COUNT(id) FROM hot_topics
            WHERE status='published' AND topic_tag IS NOT NULL AND topic_tag != ''
            GROUP BY topic_tag ORDER BY COUNT(id) DESC, topic_tag ASC
            """
        ).fetchall()
    ]
    tag_counts = [
        {"name": r[0], "count": int(r[1])}
        for r in conn.execute(
            """
            SELECT t.name, COUNT(DISTINCT h.id) FROM hot_topics h
            JOIN hot_topic_tags htt ON htt.topic_id = h.id
            JOIN tags t ON t.id = htt.tag_id
            WHERE h.status='published'
            GROUP BY t.name ORDER BY COUNT(DISTINCT h.id) DESC, t.name ASC
            LIMIT 50
            """
        ).fetchall()
    ]
    source_type_counts = [
        {"name": r[0], "count": int(r[1])}
        for r in conn.execute(
            """
            SELECT s.source_type, COUNT(DISTINCT h.id) FROM hot_topics h
            JOIN hot_topic_sources s ON s.topic_id = h.id
            WHERE h.status='published' AND s.source_type != 'manual'
            GROUP BY s.source_type ORDER BY COUNT(DISTINCT h.id) DESC, s.source_type ASC
            """
        ).fetchall()
    ]
    source_domain_counts = [
        {"name": r[0], "count": int(r[1])}
        for r in conn.execute(
            """
            SELECT s.source_domain, COUNT(DISTINCT h.id) FROM hot_topics h
            JOIN hot_topic_sources s ON s.topic_id = h.id
            WHERE h.status='published' AND s.source_domain IS NOT NULL AND s.source_domain != ''
            GROUP BY s.source_domain ORDER BY COUNT(DISTINCT h.id) DESC, s.source_domain ASC
            LIMIT 50
            """
        ).fetchall()
    ]
    archive_month_counts = [
        {"month": r[0], "count": int(r[1])}
        for r in conn.execute(
            """
            SELECT strftime('%Y-%m', topic_date) AS m, COUNT(id) FROM hot_topics
            WHERE status='published' AND topic_date IS NOT NULL
            GROUP BY m ORDER BY m DESC
            """
        ).fetchall()
        if r[0]
    ]

    meta = {
        "total_published": total_published,
        "featured_ids": featured_ids,
        "category_counts": category_counts,
        "topic_tag_counts": topic_tag_counts,
        "tag_counts": tag_counts,
        "source_type_counts": source_type_counts,
        "source_domain_counts": source_domain_counts,
        "archive_month_counts": archive_month_counts,
    }
    atomic_write_with_gzip(out_dir / "data" / "hotspots-meta.json", _json_bytes(meta))
    print(
        f"[globals] materialized home-bootstrap.json ({len(articles_list)} articles, {len(hotspots_list)} hotspots) "
        f"& hotspots-meta.json ({total_published} published, {len(topic_tag_counts)} topic_tags)"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Backfill Scheme A pre-rendered HTML/TOC and static .json/.html(.gz)")
    parser.add_argument("--db", type=Path, default=_default_db_path(), help="Path to SQLite blog.db")
    parser.add_argument("--out-dir", type=Path, default=get_materialize_dir(), help="Materialized static output directory")
    parser.add_argument("--workers", type=int, default=min(4, os.cpu_count() or 2), help="Parallel worker processes")
    parser.add_argument("--only", choices=["all", "hotspots", "articles", "globals"], default="all")
    parser.add_argument("--force", action="store_true", help="Re-render even if content_hash and files match")
    parser.add_argument("--dry-run", action="store_true", help="Preview counts without modifying DB or writing files")
    parser.add_argument("--limit", type=int, default=None, help="Limit rows per type (for smoke tests)")
    args = parser.parse_args()

    if not args.db.is_file():
        print(f"ERROR: DB not found: {args.db}", file=sys.stderr)
        return 1

    t_start = time.perf_counter()
    conn = _connect(args.db)
    try:
        if not args.dry_run:
            _ensure_body_tables(conn)

        total_errors = 0
        if args.only in ("all", "hotspots"):
            _, _, err = _backfill_hotspots(conn, args.out_dir, args.workers, args.force, args.dry_run, args.limit)
            total_errors += err
        if args.only in ("all", "articles"):
            _, _, err = _backfill_articles(conn, args.out_dir, args.workers, args.force, args.dry_run, args.limit)
            total_errors += err
        if args.only in ("all", "globals"):
            _backfill_globals(conn, args.out_dir, args.dry_run)
    finally:
        conn.close()

    elapsed = time.perf_counter() - t_start
    print(f"BACKFILL_DONE elapsed={elapsed:.2f}s errors={total_errors} dry_run={args.dry_run}")
    return 1 if total_errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
