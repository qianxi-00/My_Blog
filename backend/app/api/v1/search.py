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
import logging
import re
import time
from typing import Any, Dict, List, Optional, Sequence, Tuple

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import func, or_, select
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
) -> Optional[Dict[str, List[Dict[str, Any]]]]:
    """严格只读查询 sag2_corpus.db 的 sag2_passages_fts（BM25 排序 + 按文档去重）。"""
    db_path = sag2_retriever.get_sag2_db_path()
    if not db_path.is_file():
        return None

    fts_tokens_str = sag2_retriever.tokenize_for_fts(query)
    terms = [t for t in fts_tokens_str.split() if t]
    if not terms:
        # 极短或纯停用词兜底切分，供 FTS5 尝试检索
        terms = [t.lower() for t in re.findall(r"[a-zA-Z0-9\-_.+]{2,}|[\u4e00-\u9fff]+", query)]
    fts_query = sag2_retriever._build_fts_or_query(terms, max_terms=16)
    if not fts_query:
        return None

    w_title, w_heading, w_body = sag2_retriever.FTS_BM25_WEIGHTS
    results: Dict[str, List[Dict[str, Any]]] = {
        "articles": [],
        "hotspots": [],
        "prompts": [],
        "threads": [],
    }

    conn = None
    try:
        conn = sag2_retriever._open_readonly_db(db_path)
        fetch_limit = max(limit * 5, 25)

        for dtype in requested_types:
            sql = (
                f"SELECT p.doc_type, p.doc_id, p.slug, p.url, p.title, p.heading, "
                f"p.category, p.topic_tag, p.published_at, p.body, p.is_comment, "
                f"d.summary AS doc_summary, d.heat_score AS doc_heat_score, "
                f"d.comment_count AS doc_comment_count, "
                f"bm25(sag2_passages_fts, {w_title}, {w_heading}, {w_body}) AS bm25_score "
                f"FROM sag2_passages_fts "
                f"JOIN sag2_passages p ON p.rowid = sag2_passages_fts.rowid "
                f"LEFT JOIN sag2_documents d ON d.doc_key = p.doc_key "
                f"WHERE sag2_passages_fts MATCH ? AND p.doc_type = ? "
                f"ORDER BY bm25_score ASC "
                f"LIMIT ?"
            )
            rows = conn.execute(sql, (fts_query, dtype, fetch_limit)).fetchall()

            seen_doc_ids: set[int] = set()
            bucket_key = _TYPE_TO_KEY[dtype]
            bucket = results[bucket_key]

            for row in rows:
                doc_id = int(row["doc_id"])
                if doc_id in seen_doc_ids:
                    continue
                seen_doc_ids.add(doc_id)

                title = str(row["title"] or "")
                slug = row["slug"]
                url = str(row["url"] or sag2_retriever.build_doc_url(dtype, doc_id, slug))
                category = row["category"]
                topic_tag = row["topic_tag"]
                doc_summary = str(row["doc_summary"] or "").strip()
                snippet = _build_snippet(row["body"] or doc_summary, query, terms)
                bm25_raw = float(row["bm25_score"] or 0.0)
                score = round(abs(bm25_raw), 4)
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
                        "score": score,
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
                        "score": score,
                    })
                elif dtype == "prompt":
                    bucket.append({
                        "id": doc_id,
                        "title": title,
                        "url": url,
                        "description": doc_summary or snippet,
                        "snippet": snippet,
                        "category": category,
                        "score": score,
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
                        "score": score,
                    })

                if len(bucket) >= limit:
                    break
    except Exception as exc:
        logger.warning("SAG2 FTS5 统一检索降级至主库: %s", exc)
        return None
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass

    total_hits = sum(len(v) for v in results.values())
    if total_hits == 0:
        return None
    return results


async def _query_main_db_fallback(
    db: AsyncSession,
    query: str,
    requested_types: Sequence[str],
    limit: int,
) -> Dict[str, List[Dict[str, Any]]]:
    like = f"%{query}%"
    terms = [t for t in re.split(r"\s+", query) if t]
    results: Dict[str, List[Dict[str, Any]]] = {
        "articles": [],
        "hotspots": [],
        "prompts": [],
        "threads": [],
    }

    if "article" in requested_types:
        rows = (
            await db.execute(
                select(Article)
                .where(
                    Article.status == "published",
                    or_(
                        Article.title.ilike(like),
                        func.coalesce(Article.summary, "").ilike(like),
                        Article.content_md.ilike(like),
                    ),
                )
                .order_by(Article.is_pinned.desc(), Article.published_at.desc(), Article.id.desc())
                .limit(limit)
            )
        ).scalars().all()
        for a in rows:
            snippet = _build_snippet(a.summary or a.content_md, query, terms)
            results["articles"].append({
                "id": int(a.id),
                "title": a.title,
                "slug": a.slug,
                "url": sag2_retriever.build_doc_url("article", int(a.id), a.slug),
                "summary": a.summary or snippet,
                "snippet": snippet,
                "category": a.category,
                "published_at": (a.published_at or a.created_at).isoformat() if (a.published_at or a.created_at) else None,
            })

    if "hotspot" in requested_types:
        rows = (
            await db.execute(
                select(HotTopic)
                .where(
                    HotTopic.status == "published",
                    or_(
                        HotTopic.title.ilike(like),
                        func.coalesce(HotTopic.summary, "").ilike(like),
                        func.coalesce(HotTopic.analysis_md, "").ilike(like),
                    ),
                )
                .order_by(HotTopic.published_at.desc(), HotTopic.created_at.desc(), HotTopic.id.desc())
                .limit(limit)
            )
        ).scalars().all()
        for h in rows:
            snippet = _build_snippet(h.summary or h.analysis_md, query, terms)
            results["hotspots"].append({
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
            })

    if "prompt" in requested_types:
        rows = (
            await db.execute(
                select(Prompt)
                .where(
                    Prompt.status == "approved",
                    or_(
                        Prompt.title.ilike(like),
                        func.coalesce(Prompt.description, "").ilike(like),
                        Prompt.content.ilike(like),
                    ),
                )
                .order_by(Prompt.use_count.desc(), Prompt.created_at.desc(), Prompt.id.desc())
                .limit(limit)
            )
        ).scalars().all()
        for p in rows:
            snippet = _build_snippet(p.description or p.content, query, terms)
            results["prompts"].append({
                "id": int(p.id),
                "title": p.title,
                "url": sag2_retriever.build_doc_url("prompt", int(p.id)),
                "description": p.description or snippet,
                "snippet": snippet,
                "category": p.category,
            })

    if "forum" in requested_types:
        rows = (
            await db.execute(
                select(ForumThread)
                .options(selectinload(ForumThread.category))
                .where(
                    ForumThread.status == "approved",
                    ForumThread.is_hidden == False,
                    ForumThread.title.ilike(like),
                )
                .order_by(ForumThread.is_pinned.desc(), ForumThread.last_post_at.desc(), ForumThread.id.desc())
                .limit(limit)
            )
        ).scalars().all()
        for t in rows:
            results["threads"].append({
                "id": int(t.id),
                "title": t.title,
                "url": sag2_retriever.build_doc_url("forum", int(t.id)),
                "snippet": t.title,
                "category_name": t.category.name if t.category else None,
                "reply_count": int(t.reply_count or 0),
                "published_at": t.created_at.isoformat() if t.created_at else None,
            })

    return results


@router.get("")
async def unified_search(
    request: Request,
    q: str = Query("", max_length=200, description="搜索关键词"),
    types: str = Query("article,hotspot,prompt,forum", description="逗号分隔搜索域"),
    limit: int = Query(6, ge=1, le=20, description="每个领域最大返回条数"),
    db: AsyncSession = Depends(get_db),
):
    """全站统一极速 BM25 倒排检索（优先直查 sag2_corpus.db FTS5，缺省优雅回退主库）。"""
    q_clean = (q or "").strip()
    requested_types = _parse_requested_types(types)
    types_key = ",".join(sorted(requested_types))

    if not q_clean:
        engine_label = "sag2_fts5" if sag2_retriever.get_sag2_db_path().is_file() else "db_fallback"
        empty_payload = {
            "query": "",
            "engine": engine_label,
            "took_ms": 0.0,
            "articles": [],
            "hotspots": [],
            "prompts": [],
            "threads": [],
        }
        cache_key = f"search:v1:empty:{engine_label}:{types_key}:{limit}"
        raw_bytes, etag = await cache_set_bytes(cache_key, empty_payload, ttl=30)
        return build_public_json_response(request, raw_bytes, etag, max_age=30, s_maxage=60, swr=120)

    db_path_str = str(sag2_retriever.get_sag2_db_path())
    cache_hash = hashlib.md5(
        f"{q_clean.lower()}|{types_key}|{limit}|{db_path_str}".encode("utf-8")
    ).hexdigest()[:16]
    cache_key = f"search:v1:{cache_hash}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1], max_age=30, s_maxage=60, swr=120)

    t0 = time.perf_counter()
    fts_results = await asyncio.to_thread(_query_sag2_fts5_sync, q_clean, requested_types, limit)
    if fts_results is not None:
        engine_used = "sag2_fts5"
        grouped = fts_results
    else:
        engine_used = "db_fallback"
        grouped = await _query_main_db_fallback(db, q_clean, requested_types, limit)

    took_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    payload = {
        "query": q_clean,
        "engine": engine_used,
        "took_ms": took_ms,
        "articles": grouped["articles"],
        "hotspots": grouped["hotspots"],
        "prompts": grouped["prompts"],
        "threads": grouped["threads"],
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=30)
    return build_public_json_response(request, raw_bytes, etag, max_age=30, s_maxage=60, swr=120)
