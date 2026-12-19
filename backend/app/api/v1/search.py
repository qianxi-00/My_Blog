"""
统一全站 BM25 倒排检索 API（GET /api/v1/search）

核心路径：
1. 优先以严格只读方式（`?mode=ro` + `PRAGMA query_only = ON`）直查 `sag2_corpus.db` 的
   `sag2_passages_fts` 倒排索引，按 BM25 排序并按 `(doc_type, doc_id)` 去重，输出各领域
   Top-N 命中记录与上下文摘要片段（`engine="sag2_fts5"`）；
2. 若 `sag2_corpus.db` 尚未构建、不可读或倒排检索返回为空，自动优雅回退至主库只读查询
   （`articles` / `hot_topics` / `prompts` / `forum_threads`，`engine="db_fallback"`）；
3. 响应通过 `build_public_json_response` 走 30s 公共缓存（ETag + 304）。
"""

from __future__ import annotations

import asyncio
import hashlib
import heapq
import logging
import re
import sqlite3
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ...core.cache import build_public_json_response
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article
from ...models.forum import ForumThread
from ...models.hot_topic import HotTopic
from ...models.prompt import Prompt
from ...services.sag2 import sag2_retriever

router = APIRouter()
logger = logging.getLogger(__name__)

_ALL_TYPES: Tuple[str, ...] = ("article", "hotspot", "prompt", "forum")
_TYPE_TO_KEY: Dict[str, str] = {
    "article": "articles",
    "hotspot": "hotspots",
    "prompt": "prompts",
    "forum": "threads",
}

_MD_NOISE_RE = re.compile(r"```[\s\S]*?```|!\[[^\]]*\]\([^)]+\)|\[([^\]]+)\]\([^)]+\)|[#>*`_~]+")
_WS_RE = re.compile(r"\s+")
_COMPACT_STRIP_RE = re.compile(r"[\s\-_.+/]+")
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_ASCII_WORD_SPLIT_RE = re.compile(r"[\s\-_.+/]+")

# 只读文档标题映射缓存：key = (resolved_path_str, st_mtime_ns, st_size, st_ino)
# value = {(doc_type, doc_id): (raw_title, norm_title, compact_title)}
_DOC_TITLE_CACHE_LOCK = threading.Lock()
_DOC_TITLE_CACHE: Dict[Tuple[str, int, int, int], Dict[Tuple[str, int], Tuple[str, str, str]]] = {}
_DOC_TITLE_CACHE_MAX = 4


def _empty_facets() -> Dict[str, int]:
    return {"all": 0, "article": 0, "hotspot": 0, "prompt": 0, "forum": 0}


def _normalize_match_text(text: Optional[str]) -> str:
    if not text:
        return ""
    return _WS_RE.sub(" ", str(text).strip().lower())


def _compact_match_text(norm_text: str) -> str:
    if not norm_text:
        return ""
    return _COMPACT_STRIP_RE.sub("", norm_text)


def _compile_ascii_boundary_regex(parts: Sequence[str]) -> Optional[re.Pattern[str]]:
    clean_parts = [p for p in parts if p]
    if not clean_parts:
        return None
    joined = r"[\s\-_.+/]*".join(re.escape(p) for p in clean_parts)
    # 末字符为字母时使用 (?![a-z])，使 Flash Attention 可命中 FlashAttention3 / ZeRO 命中 ZeRO3，
    # 同时阻止 PPO 误命中 support、RAG 误命中 storage。
    last_char = clean_parts[-1][-1]
    right_boundary = r"(?![a-z])" if ("a" <= last_char <= "z") else r"(?![a-z0-9])"
    return re.compile(r"(?<![a-z0-9])" + joined + right_boundary)


@dataclass(frozen=True)
class _QueryMatchContext:
    q_norm: str
    q_compact: str
    has_cjk: bool
    phrase_re: Optional[re.Pattern[str]]
    compact_phrase_re: Optional[re.Pattern[str]]
    term_matchers: Tuple[Tuple[bool, str, Optional[re.Pattern[str]]], ...]


def _build_query_match_context(query: str, terms: Sequence[str]) -> _QueryMatchContext:
    q_norm = _normalize_match_text(query)
    q_compact = _compact_match_text(q_norm)
    has_cjk = bool(_CJK_RE.search(q_norm))

    phrase_re: Optional[re.Pattern[str]] = None
    compact_phrase_re: Optional[re.Pattern[str]] = None
    if not has_cjk and q_norm:
        ascii_parts = [p for p in _ASCII_WORD_SPLIT_RE.split(q_norm) if p and re.search(r"[a-z0-9]", p)]
        phrase_re = _compile_ascii_boundary_regex(ascii_parts)
        if len(q_compact) >= 4 and re.search(r"[a-z][a-z]", q_compact):
            compact_phrase_re = _compile_ascii_boundary_regex([q_compact])

    seen_terms: set[str] = set()
    matchers: List[Tuple[bool, str, Optional[re.Pattern[str]]]] = []
    for raw_t in terms:
        t = _normalize_match_text(raw_t)
        if not t or t in seen_terms:
            continue
        seen_terms.add(t)
        t_has_cjk = bool(_CJK_RE.search(t))
        if t_has_cjk:
            matchers.append((True, t, None))
        else:
            t_parts = [p for p in _ASCII_WORD_SPLIT_RE.split(t) if p and re.search(r"[a-z0-9]", p)]
            t_re = _compile_ascii_boundary_regex(t_parts)
            if t_re is not None:
                matchers.append((False, t, t_re))

    return _QueryMatchContext(
        q_norm=q_norm,
        q_compact=q_compact,
        has_cjk=has_cjk,
        phrase_re=phrase_re,
        compact_phrase_re=compact_phrase_re,
        term_matchers=tuple(matchers),
    )


def _score_title_and_domain(
    title_norm: str,
    title_compact: str,
    doc_type: str,
    base_bm25: float,
    ctx: _QueryMatchContext,
) -> Tuple[float, bool, str]:
    """计算标题精确匹配与原创深文（article）提权后的综合分。

    返回 `(final_score, title_hit, match_level)`：
    - `exact`：标题与查询完全等价（+48）
    - `phrase`：标题包含查询短语（边界安全，避免 PPO 误中 support）（+32，前缀再 +4）
    - `all_terms`：多词查询的全部关键词均命中标题（+22）
    - `partial`：部分关键词命中标题（按比例最高 +10）
    - `body`：仅正文命中（+0）
    原创深度长文（`article`）额外叠加权威基线 +6，命中标题时叠加 +20（partial 时 +6），
    确保站长原创长文在全站综合检索中稳居头排而不被上千篇热点淹没。
    """
    match_level = "body"
    title_boost = 0.0

    if title_norm and ctx.q_norm:
        if title_norm == ctx.q_norm or (len(ctx.q_compact) >= 2 and title_compact == ctx.q_compact):
            match_level = "exact"
            title_boost = 48.0
        else:
            phrase_hit = False
            if ctx.has_cjk:
                if ctx.q_norm in title_norm or (len(ctx.q_compact) >= 2 and ctx.q_compact in title_compact):
                    phrase_hit = True
            else:
                if ctx.phrase_re is not None and ctx.phrase_re.search(title_norm) is not None:
                    phrase_hit = True
                elif ctx.compact_phrase_re is not None and ctx.compact_phrase_re.search(title_compact) is not None:
                    phrase_hit = True

            if phrase_hit:
                match_level = "phrase"
                is_prefix = title_norm.startswith(ctx.q_norm) or (
                    len(ctx.q_compact) >= 2 and title_compact.startswith(ctx.q_compact)
                )
                title_boost = 36.0 if is_prefix else 32.0
            elif ctx.term_matchers:
                matched_terms = 0
                for is_cjk, term_str, term_re in ctx.term_matchers:
                    if is_cjk:
                        if term_str in title_norm:
                            matched_terms += 1
                    elif term_re is not None and term_re.search(title_norm) is not None:
                        matched_terms += 1
                total_terms = len(ctx.term_matchers)
                if matched_terms == total_terms:
                    match_level = "all_terms"
                    title_boost = 22.0
                elif matched_terms > 0:
                    match_level = "partial"
                    title_boost = round(10.0 * (matched_terms / total_terms), 2)

    domain_boost = 0.0
    if doc_type == "article":
        domain_boost = 6.0
        if match_level in ("exact", "phrase", "all_terms"):
            domain_boost += 20.0
        elif match_level == "partial":
            domain_boost += 6.0
    elif doc_type == "prompt":
        domain_boost = 1.0

    final_score = round(max(0.0, float(base_bm25)) + title_boost + domain_boost, 4)
    return final_score, match_level != "body", match_level


def _get_doc_title_map(
    conn: sqlite3.Connection,
    db_path: Path,
) -> Dict[Tuple[str, int], Tuple[str, str, str]]:
    """从只读 sag2_documents 加载 (doc_type, doc_id) -> (title, norm, compact)（按文件 stat 缓存）。"""
    st = db_path.stat()
    cache_key = (str(db_path), int(st.st_mtime_ns), int(st.st_size), int(st.st_ino))
    with _DOC_TITLE_CACHE_LOCK:
        cached = _DOC_TITLE_CACHE.get(cache_key)
        if cached is not None:
            return cached

    cur = conn.cursor()
    cur.row_factory = None
    title_map: Dict[Tuple[str, int], Tuple[str, str, str]] = {}
    try:
        for dtype, doc_id, title in cur.execute("SELECT doc_type, doc_id, title FROM sag2_documents"):
            raw = str(title or "")
            norm = _normalize_match_text(raw)
            title_map[(str(dtype), int(doc_id))] = (raw, norm, _compact_match_text(norm))
    except sqlite3.OperationalError:
        title_map = {}

    with _DOC_TITLE_CACHE_LOCK:
        if len(_DOC_TITLE_CACHE) >= _DOC_TITLE_CACHE_MAX:
            _DOC_TITLE_CACHE.clear()
        _DOC_TITLE_CACHE[cache_key] = title_map
    return title_map


def _parse_requested_types(types_param: Optional[str]) -> List[str]:
    if not types_param or not types_param.strip():
        return list(_ALL_TYPES)
    out: List[str] = []
    seen: set[str] = set()
    for raw in types_param.split(","):
        norm = sag2_retriever.normalize_doc_type(raw.strip())
        if norm in _TYPE_TO_KEY and norm not in seen:
            seen.add(norm)
            out.append(norm)
    return out or list(_ALL_TYPES)


def _resolve_doc_type_filter(
    types_param: Optional[str],
    doc_type_param: Optional[str],
) -> Tuple[str, List[str]]:
    """解析 `doc_type=all|article|hotspot|prompt|forum` 单域过滤与传统 `types` 逗号列表。"""
    base_types = _parse_requested_types(types_param)
    raw_dt = (doc_type_param or "").strip().lower()
    if not raw_dt or raw_dt == "all":
        return "all", base_types
    norm = sag2_retriever.normalize_doc_type(raw_dt)
    if norm in _TYPE_TO_KEY:
        return norm, [norm]
    return "all", base_types


def _clean_plain_text(raw: Optional[str]) -> str:
    if not raw:
        return ""
    cleaned = _MD_NOISE_RE.sub(lambda m: m.group(1) or " ", str(raw))
    return _WS_RE.sub(" ", cleaned).strip()


def _build_snippet(
    raw_text: Optional[str],
    query: str,
    terms: Sequence[str],
    max_len: int = 160,
) -> str:
    plain = _clean_plain_text(raw_text)
    if not plain:
        return ""
    if len(plain) <= max_len:
        return plain

    lower = plain.lower()
    hit_pos = -1
    q_low = (query or "").strip().lower()
    if q_low:
        hit_pos = lower.find(q_low)
    if hit_pos < 0:
        for term in terms:
            t = (term or "").strip().lower()
            if not t:
                continue
            pos = lower.find(t)
            if pos >= 0 and (hit_pos < 0 or pos < hit_pos):
                hit_pos = pos

    if hit_pos < 0:
        return plain[:max_len].rstrip() + "…"

    start = max(0, hit_pos - 42)
    end = min(len(plain), start + max_len)
    if end - start < max_len and start > 0:
        start = max(0, end - max_len)
    piece = plain[start:end].strip()
    if start > 0:
        piece = "…" + piece
    if end < len(plain):
        piece = piece + "…"
    return piece


def _query_sag2_fts5_sync(
    query: str,
    requested_types: Sequence[str],
    limit: int,
) -> Optional[Tuple[Dict[str, List[Dict[str, Any]]], Dict[str, int]]]:
    """严格只读单次扫描查询 sag2_corpus.db 的 sag2_passages_fts：
    - 单次 FTS5 扫描同时产出四域精确 facets 分布计数；
    - 结合只读缓存的标题映射对标题精确/短语命中与原创深度长文（article）显著提权；
    - 仅回表补齐最终 Top-N 命中行，保持 <40ms 极速响应与零外部网络调用。
    """
    db_path = sag2_retriever.get_sag2_db_path()
    if not db_path.is_file():
        return None

    fts_tokens_str = sag2_retriever.tokenize_for_fts(query)
    terms = [t for t in fts_tokens_str.split() if t]
    if not terms:
        # 极短或纯停用词兜底切分，供 FTS5 尝试检索
        terms = [t.lower() for t in re.findall(r"[a-zA-Z0-9\-_.+]{2,}|[\u4e00-\u9fff]+", query)]

    ctx = _build_query_match_context(query, terms)
    fts_terms = list(terms)
    # 若多词 ASCII 查询（如 "Flash Attention" / "KV Cache"），额外追加去分隔拼接词以召回 FlashAttention 等写法
    if not ctx.has_cjk and len(terms) >= 2 and 4 <= len(ctx.q_compact) <= 32 and ctx.q_compact not in fts_terms:
        fts_terms.append(ctx.q_compact)

    fts_query = sag2_retriever._build_fts_or_query(fts_terms, max_terms=16)
    if not fts_query:
        return None

    results: Dict[str, List[Dict[str, Any]]] = {
        "articles": [],
        "hotspots": [],
        "prompts": [],
        "threads": [],
    }
    facets = _empty_facets()
    active_types = [t for t in requested_types if t in _TYPE_TO_KEY]
    all_types_set = set(_ALL_TYPES)
    w_title, w_heading, w_body = sag2_retriever.FTS_BM25_WEIGHTS

    resolved = db_path.resolve()
    try:
        conn = sag2_retriever._open_readonly_db(resolved)
    except Exception as exc:
        logger.warning("SAG2 FTS5 统一检索打开只读库失败，降级至主库: %s", exc)
        return None

    try:
        conn.execute("PRAGMA cache_size = -16384")
        conn.execute("PRAGMA temp_store = MEMORY")
        try:
            conn.execute("PRAGMA mmap_size = 134217728")
        except sqlite3.DatabaseError:
            pass

        meta_map = sag2_retriever._get_passage_meta_map(conn, resolved)
        title_map = _get_doc_title_map(conn, resolved)

        cur = conn.cursor()
        cur.row_factory = None
        fts_sql = (
            f"SELECT rowid, bm25(sag2_passages_fts, {w_title}, {w_heading}, {w_body}) "
            f"FROM sag2_passages_fts "
            f"WHERE sag2_passages_fts MATCH ?"
        )
        best_per_doc: Dict[Tuple[str, int], Tuple[float, int]] = {}
        for rowid, score in cur.execute(fts_sql, (fts_query,)):
            info = meta_map.get(int(rowid))
            if info is None or info[0] not in all_types_set:
                continue
            sc = float(score or 0.0)
            prev = best_per_doc.get(info)
            if prev is None or sc < prev[0]:
                best_per_doc[info] = (sc, int(rowid))

        # 补充召回：处理如搜索 "FlashAttention" 但标题写作 "Flash Attention" 未被单 token FTS5 命中的情形
        if title_map and ctx.q_norm:
            missing_title_docs: List[Tuple[str, int]] = []
            for doc_key, (_raw_t, t_norm, t_compact) in title_map.items():
                if doc_key in best_per_doc or doc_key[0] not in all_types_set:
                    continue
                if t_norm == ctx.q_norm or (len(ctx.q_compact) >= 3 and t_compact == ctx.q_compact):
                    missing_title_docs.append(doc_key)
                elif ctx.has_cjk:
                    if ctx.q_norm in t_norm or (len(ctx.q_compact) >= 2 and ctx.q_compact in t_compact):
                        missing_title_docs.append(doc_key)
                elif ctx.phrase_re is not None and ctx.phrase_re.search(t_norm) is not None:
                    missing_title_docs.append(doc_key)
                elif ctx.compact_phrase_re is not None and ctx.compact_phrase_re.search(t_compact) is not None:
                    missing_title_docs.append(doc_key)

            for dtype_m, doc_id_m in missing_title_docs[:32]:
                row_m = cur.execute(
                    "SELECT rowid FROM sag2_passages WHERE doc_type = ? AND doc_id = ? ORDER BY chunk_index ASC LIMIT 1",
                    (dtype_m, doc_id_m),
                ).fetchone()
                if row_m is not None:
                    best_per_doc[(dtype_m, doc_id_m)] = (-1.0, int(row_m[0]))

        if not best_per_doc:
            return None

        # 四域精确去重文档命中分布计数（facets）
        candidates_by_type: Dict[str, List[Tuple[int, float, int]]] = {t: [] for t in _ALL_TYPES}
        for (dtype, doc_id), (bm25_raw, rid) in best_per_doc.items():
            candidates_by_type[dtype].append((doc_id, bm25_raw, rid))

        for dtype in _ALL_TYPES:
            facets[dtype] = len(candidates_by_type[dtype])
        facets["all"] = sum(facets[dtype] for dtype in _ALL_TYPES)

        if facets["all"] == 0:
            return None

        # 对激活域做「标题精确匹配 + 原创深文（article）优先提权」精排，再取每域 Top-limit 回表
        ordered_picks: Dict[str, List[Tuple[float, bool, int, int]]] = {}
        chosen_rowids: List[int] = []
        for dtype in active_types:
            cands = candidates_by_type[dtype]
            if not cands:
                ordered_picks[dtype] = []
                continue
            scored_cands: List[Tuple[float, bool, int, int]] = []
            for doc_id, bm25_raw, rid in cands:
                t_info = title_map.get((dtype, doc_id))
                t_norm = t_info[1] if t_info else ""
                t_compact = t_info[2] if t_info else ""
                boosted_score, title_hit, _lvl = _score_title_and_domain(
                    t_norm,
                    t_compact,
                    dtype,
                    abs(bm25_raw),
                    ctx,
                )
                scored_cands.append((boosted_score, title_hit, doc_id, rid))
            top_cands = heapq.nlargest(limit, scored_cands, key=lambda item: (item[0], -item[2], -item[3]))
            ordered_picks[dtype] = top_cands
            chosen_rowids.extend(rid for _sc, _th, _did, rid in top_cands)

        rows_by_rowid: Dict[int, Dict[str, Any]] = {}
        if chosen_rowids:
            placeholders = ",".join("?" for _ in chosen_rowids)
            detail_sql = (
                "SELECT p.rowid, p.doc_type, p.doc_id, p.slug, p.url, p.title, p.heading, "
                "p.category, p.topic_tag, p.published_at, p.body, p.is_comment, "
                "d.summary AS doc_summary, d.heat_score AS doc_heat_score, "
                "d.comment_count AS doc_comment_count "
                "FROM sag2_passages p "
                "LEFT JOIN sag2_documents d ON d.doc_key = p.doc_key "
                f"WHERE p.rowid IN ({placeholders})"
            )
            for row in conn.execute(detail_sql, chosen_rowids):
                rows_by_rowid[int(row["rowid"])] = dict(row)
    except Exception as exc:
        logger.warning("SAG2 FTS5 统一检索降级至主库: %s", exc)
        return None
    finally:
        conn.close()

    for dtype in active_types:
        bucket_key = _TYPE_TO_KEY[dtype]
        bucket = results[bucket_key]
        for boosted_score, title_hit, _doc_id, rid in ordered_picks.get(dtype, []):
            row = rows_by_rowid.get(rid)
            if row is None:
                continue
            doc_id = int(row["doc_id"])
            title = str(row["title"] or "")
            slug = row["slug"]
            url = str(row["url"] or sag2_retriever.build_doc_url(dtype, doc_id, slug))
            category = row["category"]
            topic_tag = row["topic_tag"]
            doc_summary = str(row["doc_summary"] or "").strip()
            snippet = _build_snippet(row["body"] or doc_summary, query, terms)
            published_at = row["published_at"]

            if dtype == "article":
                bucket.append({
                    "id": doc_id,
                    "title": title,
                    "slug": slug,
                    "url": url,
                    "summary": doc_summary or snippet,
                    "snippet": snippet,
                    "category": category,
                    "published_at": published_at,
                    "score": boosted_score,
                    "title_hit": title_hit,
                    "doc_type": "article",
                    "is_original": True,
                })
            elif dtype == "hotspot":
                bucket.append({
                    "id": doc_id,
                    "title": title,
                    "slug": slug,
                    "url": url,
                    "summary": doc_summary or snippet,
                    "snippet": snippet,
                    "category": category,
                    "primary_category": category,
                    "topic_tag": topic_tag,
                    "heat_score": float(row["doc_heat_score"] or 0.0),
                    "published_at": published_at,
                    "score": boosted_score,
                    "title_hit": title_hit,
                    "doc_type": "hotspot",
                    "is_original": False,
                })
            elif dtype == "prompt":
                bucket.append({
                    "id": doc_id,
                    "title": title,
                    "url": url,
                    "description": doc_summary or snippet,
                    "snippet": snippet,
                    "category": category,
                    "score": boosted_score,
                    "title_hit": title_hit,
                    "doc_type": "prompt",
                    "is_original": False,
                })
            elif dtype == "forum":
                bucket.append({
                    "id": doc_id,
                    "title": title,
                    "url": url,
                    "snippet": snippet,
                    "category_name": category,
                    "reply_count": int(row["doc_comment_count"] or 0),
                    "published_at": published_at,
                    "score": boosted_score,
                    "title_hit": title_hit,
                    "doc_type": "forum",
                    "is_original": False,
                })

    return results, facets


def _title_match_predicate(column: Any, like: str, compact_like: Optional[str]) -> Any:
    if compact_like:
        normalized_col = func.replace(func.replace(column, " ", ""), "-", "")
        return or_(column.ilike(like), normalized_col.ilike(compact_like))
    return column.ilike(like)


async def _query_main_db_fallback(
    db: AsyncSession,
    query: str,
    requested_types: Sequence[str],
    limit: int,
) -> Tuple[Dict[str, List[Dict[str, Any]]], Dict[str, int]]:
    like = f"%{query}%"
    terms = [t for t in re.split(r"\s+", query) if t]
    ctx = _build_query_match_context(query, terms)
    compact_like = f"%{ctx.q_compact}%" if len(ctx.q_compact) >= 3 and ctx.q_compact != ctx.q_norm else None
    candidate_limit = max(limit * 4, 24)
    active_set = set(requested_types)

    results: Dict[str, List[Dict[str, Any]]] = {
        "articles": [],
        "hotspots": [],
        "prompts": [],
        "threads": [],
    }
    facets = _empty_facets()

    # 1. Article
    art_title_pred = _title_match_predicate(Article.title, like, compact_like)
    art_where = (
        Article.status == "published",
        or_(
            art_title_pred,
            func.coalesce(Article.summary, "").ilike(like),
            Article.content_md.ilike(like),
        ),
    )
    facets["article"] = int((await db.execute(select(func.count(Article.id)).where(*art_where))).scalar() or 0)
    if "article" in active_set and facets["article"] > 0:
        rows = (
            await db.execute(
                select(Article)
                .where(*art_where)
                .order_by(
                    case((art_title_pred, 0), else_=1),
                    Article.is_pinned.desc(),
                    Article.published_at.desc(),
                    Article.id.desc(),
                )
                .limit(candidate_limit)
            )
        ).scalars().all()
        scored_articles: List[Tuple[float, int, Dict[str, Any]]] = []
        for a in rows:
            t_norm = _normalize_match_text(a.title)
            score, title_hit, _ = _score_title_and_domain(t_norm, _compact_match_text(t_norm), "article", 1.0, ctx)
            snippet = _build_snippet(a.summary or a.content_md, query, terms)
            scored_articles.append((
                score,
                int(a.id),
                {
                    "id": int(a.id),
                    "title": a.title,
                    "slug": a.slug,
                    "url": sag2_retriever.build_doc_url("article", int(a.id), a.slug),
                    "summary": a.summary or snippet,
                    "snippet": snippet,
                    "category": a.category,
                    "published_at": (a.published_at or a.created_at).isoformat() if (a.published_at or a.created_at) else None,
                    "score": score,
                    "title_hit": title_hit,
                    "doc_type": "article",
                    "is_original": True,
                },
            ))
        scored_articles.sort(key=lambda item: (-item[0], -item[1]))
        results["articles"] = [item[2] for item in scored_articles[:limit]]

    # 2. Hotspot
    hot_title_pred = _title_match_predicate(HotTopic.title, like, compact_like)
    hot_where = (
        HotTopic.status == "published",
        or_(
            hot_title_pred,
            func.coalesce(HotTopic.summary, "").ilike(like),
            func.coalesce(HotTopic.analysis_md, "").ilike(like),
        ),
    )
    facets["hotspot"] = int((await db.execute(select(func.count(HotTopic.id)).where(*hot_where))).scalar() or 0)
    if "hotspot" in active_set and facets["hotspot"] > 0:
        rows = (
            await db.execute(
                select(HotTopic)
                .where(*hot_where)
                .order_by(
                    case((hot_title_pred, 0), else_=1),
                    HotTopic.published_at.desc(),
                    HotTopic.created_at.desc(),
                    HotTopic.id.desc(),
                )
                .limit(candidate_limit)
            )
        ).scalars().all()
        scored_hotspots: List[Tuple[float, int, Dict[str, Any]]] = []
        for h in rows:
            t_norm = _normalize_match_text(h.title)
            score, title_hit, _ = _score_title_and_domain(t_norm, _compact_match_text(t_norm), "hotspot", 1.0, ctx)
            snippet = _build_snippet(h.summary or h.analysis_md, query, terms)
            scored_hotspots.append((
                score,
                int(h.id),
                {
                    "id": int(h.id),
                    "title": h.title,
                    "slug": h.slug,
                    "url": sag2_retriever.build_doc_url("hotspot", int(h.id)),
                    "summary": h.summary or snippet,
                    "snippet": snippet,
                    "category": h.primary_category,
                    "primary_category": h.primary_category,
                    "topic_tag": h.topic_tag,
                    "heat_score": float(h.heat_score or 0),
                    "published_at": (h.published_at or h.created_at).isoformat() if (h.published_at or h.created_at) else None,
                    "score": score,
                    "title_hit": title_hit,
                    "doc_type": "hotspot",
                    "is_original": False,
                },
            ))
        scored_hotspots.sort(key=lambda item: (-item[0], -item[1]))
        results["hotspots"] = [item[2] for item in scored_hotspots[:limit]]

    # 3. Prompt
    prm_title_pred = _title_match_predicate(Prompt.title, like, compact_like)
    prm_where = (
        Prompt.status == "approved",
        or_(
            prm_title_pred,
            func.coalesce(Prompt.description, "").ilike(like),
            Prompt.content.ilike(like),
        ),
    )
    facets["prompt"] = int((await db.execute(select(func.count(Prompt.id)).where(*prm_where))).scalar() or 0)
    if "prompt" in active_set and facets["prompt"] > 0:
        rows = (
            await db.execute(
                select(Prompt)
                .where(*prm_where)
                .order_by(
                    case((prm_title_pred, 0), else_=1),
                    Prompt.use_count.desc(),
                    Prompt.created_at.desc(),
                    Prompt.id.desc(),
                )
                .limit(candidate_limit)
            )
        ).scalars().all()
        scored_prompts: List[Tuple[float, int, Dict[str, Any]]] = []
        for p in rows:
            t_norm = _normalize_match_text(p.title)
            score, title_hit, _ = _score_title_and_domain(t_norm, _compact_match_text(t_norm), "prompt", 1.0, ctx)
            snippet = _build_snippet(p.description or p.content, query, terms)
            scored_prompts.append((
                score,
                int(p.id),
                {
                    "id": int(p.id),
                    "title": p.title,
                    "url": sag2_retriever.build_doc_url("prompt", int(p.id)),
                    "description": p.description or snippet,
                    "snippet": snippet,
                    "category": p.category,
                    "score": score,
                    "title_hit": title_hit,
                    "doc_type": "prompt",
                    "is_original": False,
                },
            ))
        scored_prompts.sort(key=lambda item: (-item[0], -item[1]))
        results["prompts"] = [item[2] for item in scored_prompts[:limit]]

    # 4. Forum
    forum_title_pred = _title_match_predicate(ForumThread.title, like, compact_like)
    forum_where = (
        ForumThread.status == "approved",
        ForumThread.is_hidden == False,
        forum_title_pred,
    )
    facets["forum"] = int((await db.execute(select(func.count(ForumThread.id)).where(*forum_where))).scalar() or 0)
    if "forum" in active_set and facets["forum"] > 0:
        rows = (
            await db.execute(
                select(ForumThread)
                .options(selectinload(ForumThread.category))
                .where(*forum_where)
                .order_by(ForumThread.is_pinned.desc(), ForumThread.last_post_at.desc(), ForumThread.id.desc())
                .limit(candidate_limit)
            )
        ).scalars().all()
        scored_threads: List[Tuple[float, int, Dict[str, Any]]] = []
        for t in rows:
            t_norm = _normalize_match_text(t.title)
            score, title_hit, _ = _score_title_and_domain(t_norm, _compact_match_text(t_norm), "forum", 1.0, ctx)
            scored_threads.append((
                score,
                int(t.id),
                {
                    "id": int(t.id),
                    "title": t.title,
                    "url": sag2_retriever.build_doc_url("forum", int(t.id)),
                    "snippet": t.title,
                    "category_name": t.category.name if t.category else None,
                    "reply_count": int(t.reply_count or 0),
                    "published_at": t.created_at.isoformat() if t.created_at else None,
                    "score": score,
                    "title_hit": title_hit,
                    "doc_type": "forum",
                    "is_original": False,
                },
            ))
        scored_threads.sort(key=lambda item: (-item[0], -item[1]))
        results["threads"] = [item[2] for item in scored_threads[:limit]]

    facets["all"] = sum(facets[dtype] for dtype in _ALL_TYPES)
    return results, facets


@router.get("")
async def unified_search(
    request: Request,
    q: str = Query("", max_length=200, description="搜索关键词"),
    types: str = Query("article,hotspot,prompt,forum", description="逗号分隔搜索域"),
    doc_type: Optional[str] = Query(None, description="单域快捷过滤：all|article|hotspot|prompt|forum"),
    limit: int = Query(6, ge=1, le=20, description="每个领域最大返回条数"),
    db: AsyncSession = Depends(get_db),
):
    """全站统一极速 BM25 倒排检索（标题精确匹配 + 原创深文优先提权 + 四域 Facets 分面计数）。"""
    q_clean = (q or "").strip()
    active_doc_type, requested_types = _resolve_doc_type_filter(types, doc_type)
    types_key = ",".join(sorted(requested_types))

    if not q_clean:
        engine_label = "sag2_fts5" if sag2_retriever.get_sag2_db_path().is_file() else "db_fallback"
        empty_payload = {
            "query": "",
            "engine": engine_label,
            "took_ms": 0.0,
            "doc_type": active_doc_type,
            "facets": _empty_facets(),
            "articles": [],
            "hotspots": [],
            "prompts": [],
            "threads": [],
        }
        cache_key = f"search:v2:empty:{engine_label}:{types_key}:{active_doc_type}:{limit}"
        raw_bytes, etag = await cache_set_bytes(cache_key, empty_payload, ttl=30)
        return build_public_json_response(request, raw_bytes, etag, max_age=30, s_maxage=180, swr=300)

    db_path_str = str(sag2_retriever.get_sag2_db_path())
    cache_hash = hashlib.md5(
        f"{q_clean.lower()}|{types_key}|{active_doc_type}|{limit}|{db_path_str}".encode("utf-8")
    ).hexdigest()[:16]
    cache_key = f"search:v2:{cache_hash}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1], max_age=30, s_maxage=180, swr=300)

    t0 = time.perf_counter()
    fts_outcome = await asyncio.to_thread(_query_sag2_fts5_sync, q_clean, requested_types, limit)
    if fts_outcome is not None:
        engine_used = "sag2_fts5"
        grouped, facets = fts_outcome
    else:
        engine_used = "db_fallback"
        grouped, facets = await _query_main_db_fallback(db, q_clean, requested_types, limit)

    took_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    payload = {
        "query": q_clean,
        "engine": engine_used,
        "took_ms": took_ms,
        "doc_type": active_doc_type,
        "facets": facets,
        "articles": grouped["articles"],
        "hotspots": grouped["hotspots"],
        "prompts": grouped["prompts"],
        "threads": grouped["threads"],
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=30)
    return build_public_json_response(request, raw_bytes, etag, max_age=30, s_maxage=180, swr=300)
