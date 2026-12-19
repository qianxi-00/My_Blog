"""
AI 架构与论文横向对决矩阵引擎 API（GET /api/v1/compare/catalog & /matrix）

核心设计：
1. 纯只读标量 SQL（零 ORM 级联加载、零写库、严格过滤 status == "published"），
   目录检索避免读取正文大字段，仅用 SQL `length()` 计算字数，响应 < 25ms；
2. `GET /api/v1/compare/catalog`（120s 缓存 + ETag/304）：返回全部已发布原创文章
   (`a:{id}`) + 全部已发布教学专栏 + Top 150 高分热点 (`h:{id}`)；
3. `GET /api/v1/compare/matrix?ids=a:142,a:141,h:1364`（最多 4 项，60s 缓存 + ETag/304）：
   批量提取核心定位、30s 核心结论、公式/代码/表格/Mermaid 结构信号、信息密度指标、
   一手安全参考信源（仅 http/https），并计算跨文档标签交集/差集与五维内容雷达评分。
"""

from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter
from datetime import date, datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response, compute_etag, dumps_bytes, local_cache
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article, ArticleBody, ArticleTag, Tag
from ...models.hot_topic import HotTopic, HotTopicBody, HotTopicSource, HotTopicTag

router = APIRouter(prefix="/compare", tags=["Compare"])

# 公开对比目录与矩阵字节缓存策略（复用 LocalVersionedBytesCache，SQLite PRAGMA data_version 跨进程写自动失效）
COMPARE_CATALOG_MAX_AGE = 120
COMPARE_CATALOG_S_MAXAGE = 300
COMPARE_CATALOG_SWR = 600
COMPARE_CATALOG_TTL = COMPARE_CATALOG_MAX_AGE
COMPARE_CATALOG_ALL_CACHE_KEY = "compare:v1:catalog:all"

COMPARE_MATRIX_MAX_AGE = 60
COMPARE_MATRIX_S_MAXAGE = 180
COMPARE_MATRIX_SWR = 300
COMPARE_MATRIX_TTL = COMPARE_MATRIX_MAX_AGE

_MAX_COMPARE_ITEMS = 4
_TOP_HOTSPOTS_LIMIT = 150
_UID_RE = re.compile(r"^([ah]):(\d+)$", re.IGNORECASE)


def _build_public_compare_catalog_response(
    request: Request,
    payload_bytes: bytes,
    etag: str,
) -> Response:
    """统一输出对比目录公开字节缓存响应（Cache-Control + Weak ETag + 304 Not Modified）。"""
    return build_public_json_response(
        request,
        payload_bytes,
        etag,
        max_age=COMPARE_CATALOG_MAX_AGE,
        s_maxage=COMPARE_CATALOG_S_MAXAGE,
        swr=COMPARE_CATALOG_SWR,
    )


def _build_public_compare_matrix_response(
    request: Request,
    payload_bytes: bytes,
    etag: str,
) -> Response:
    """统一输出对比矩阵公开字节缓存响应（Cache-Control + Weak ETag + 304 Not Modified）。"""
    return build_public_json_response(
        request,
        payload_bytes,
        etag,
        max_age=COMPARE_MATRIX_MAX_AGE,
        s_maxage=COMPARE_MATRIX_S_MAXAGE,
        swr=COMPARE_MATRIX_SWR,
    )


def invalidate_compare_cache() -> None:
    """主动清理本进程内所有对比目录与对比矩阵字节缓存。"""
    local_cache.delete_pattern("compare:*")


def _build_catalog_cache_key(q_clean: str) -> str:
    if not q_clean:
        return COMPARE_CATALOG_ALL_CACHE_KEY
    q_hash = hashlib.blake2b(q_clean.lower().encode("utf-8"), digest_size=10).hexdigest()
    return f"compare:v1:catalog:q:{q_hash}"


def _build_matrix_cache_key(parsed_ids: Sequence[Tuple[str, int, str]]) -> str:
    norm_key = ",".join(uid for _, _, uid in parsed_ids)
    cache_hash = hashlib.blake2b(norm_key.encode("utf-8"), digest_size=10).hexdigest()
    return f"compare:v1:matrix:{cache_hash}"

# Markdown 信号解析正则（无回溯风险）
_FENCE_BLOCK_RE = re.compile(r"```([a-zA-Z0-9_+#.\-]*)[ \t]*\r?\n([\s\S]*?)```")
_DISPLAY_MATH_RE = re.compile(r"\$\$[\s\S]+?\$\$")
_INLINE_MATH_RE = re.compile(r"(?<!\$)\$(?!\$|\s)([^$\n]{2,120}?)(?<!\s)\$(?!\$)")
_TABLE_SEP_RE = re.compile(r"^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$", re.MULTILINE)
_IMAGE_RE = re.compile(r"!\[[^\]]*\]\([^)]+\)")
_HEADING_RE = re.compile(r"^(#{2,3})\s+(.+?)\s*$", re.MULTILINE)
_MD_LINK_RE = re.compile(r"(?<!!)\[([^\]]{1,160})\]\((https?://[^\s)]+)\)")
_REF_SECTION_RE = re.compile(
    r"^#{2,3}\s*(?:参考资料|参考文献|参考信源|延伸阅读|References?|Sources?)\s*$",
    re.IGNORECASE | re.MULTILINE,
)
_BULLET_LINE_RE = re.compile(r"^[ \t]*(?:[-*+]|\d+\.)\s+(.+)$", re.MULTILINE)
_MD_STRIP_RE = re.compile(r"```[\s\S]*?```|!\[[^\]]*\]\([^)]+\)|\[([^\]]+)\]\([^)]+\)|[#>*`_~]+")
_WS_RE = re.compile(r"\s+")

_LANG_ALIASES: Dict[str, str] = {
    "py": "python",
    "python3": "python",
    "js": "javascript",
    "ts": "typescript",
    "tsx": "typescript",
    "jsx": "javascript",
    "sh": "bash",
    "shell": "bash",
    "zsh": "bash",
    "c++": "cpp",
    "cc": "cpp",
    "cu": "cuda",
    "yml": "yaml",
    "rs": "rust",
    "golang": "go",
}

_EXCLUDED_HEADINGS = {
    "参考资料",
    "参考文献",
    "参考信源",
    "延伸阅读",
    "结语",
    "总结",
    "references",
    "sources",
}


def _iso_or_none(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _estimate_read_minutes(char_count: int, explicit_minutes: Optional[int] = None) -> int:
    if explicit_minutes is not None and int(explicit_minutes) > 0:
        return int(explicit_minutes)
    if char_count <= 0:
        return 2
    return max(2, min(45, int(math.ceil(char_count / 450.0))))


def _clean_tags(raw_tags: Iterable[str], topic_tag: Optional[str] = None, limit: int = 8) -> List[str]:
    out: List[str] = []
    seen: Set[str] = set()
    for raw in [*list(raw_tags), topic_tag or ""]:
        cleaned = str(raw or "").strip()
        if not cleaned or len(cleaned) > 32 or cleaned == "未分类":
            continue
        low = cleaned.lower()
        if low in seen:
            continue
        seen.add(low)
        out.append(cleaned)
        if len(out) >= limit:
            break
    return out


def _strip_markdown_inline(text: str) -> str:
    if not text:
        return ""
    cleaned = _MD_STRIP_RE.sub(lambda m: m.group(1) or " ", text)
    return _WS_RE.sub(" ", cleaned).strip()


def _safe_http_url(raw_url: Optional[str]) -> Optional[str]:
    if not raw_url:
        return None
    url = str(raw_url).strip()
    if not url or len(url) > 1000:
        return None
    parsed = urlparse(url)
    if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
        return None
    return url


def _extract_domain(url: str) -> str:
    parsed = urlparse(url)
    host = (parsed.netloc or "").lower()
    if host.startswith("www."):
        host = host[4:]
    return host


def _extract_key_points(raw: Any, limit: int = 5) -> List[str]:
    if raw is None:
        return []
    data = raw
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return []
        try:
            data = json.loads(s)
        except Exception:
            return [_strip_markdown_inline(s)[:180]] if s else []

    if isinstance(data, dict):
        items = data.get("points") or data.get("items") or data.get("key_points") or []
    elif isinstance(data, list):
        items = data
    else:
        return []

    out: List[str] = []
    seen: Set[str] = set()
    for item in items:
        if isinstance(item, dict):
            text = str(item.get("text") or item.get("title") or item.get("point") or "").strip()
        elif isinstance(item, (str, int, float)):
            text = str(item).strip()
        else:
            continue
        cleaned = _strip_markdown_inline(text)[:180]
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            out.append(cleaned)
            if len(out) >= limit:
                break
    return out


def _extract_adopted_ai_intro(ai_intro_raw: Optional[str], adopted: bool) -> List[str]:
    """严格遵循红线：仅当站长已采纳 (ai_intro_adopted=True) 时才提取 ai_intro.summary。"""
    if not adopted or not ai_intro_raw:
        return []
    try:
        parsed = json.loads(ai_intro_raw)
    except Exception:
        return []
    if not isinstance(parsed, dict):
        return []
    out: List[str] = []
    summary = _strip_markdown_inline(str(parsed.get("summary") or ""))
    if summary:
        out.append(summary[:200])
    # 兼容未来可选 key_points 字段
    for extra in _extract_key_points(parsed.get("key_points"), limit=4):
        if extra not in out:
            out.append(extra)
    return out[:5]


def _extract_markdown_summary(md: str, max_len: int = 220) -> str:
    if not md:
        return ""
    # 去掉代码块与标题行，提取第一段有实质内容的文字
    no_code = _FENCE_BLOCK_RE.sub("", md)
    for block in re.split(r"\r?\n\s*\r?\n", no_code):
        line = block.strip()
        if not line or line.startswith("#") or line.startswith("|") or line.startswith("!["):
            continue
        plain = _strip_markdown_inline(line)
        if len(plain) >= 20:
            return plain[:max_len].rstrip() + ("…" if len(plain) > max_len else "")
    plain = _strip_markdown_inline(no_code)
    return plain[:max_len].rstrip() + ("…" if len(plain) > max_len else "")


def _extract_markdown_references(md: str, limit: int = 8) -> List[Dict[str, str]]:
    if not md:
        return []
    refs: List[Dict[str, str]] = []
    seen_urls: Set[str] = set()

    # 优先从「参考资料 / References」章节抓取
    search_slices: List[str] = []
    ref_match = _REF_SECTION_RE.search(md)
    if ref_match:
        search_slices.append(md[ref_match.end():])
    search_slices.append(md)

    for idx, chunk in enumerate(search_slices):
        for m in _MD_LINK_RE.finditer(chunk):
            raw_title, raw_url = m.group(1), m.group(2)
            safe_url = _safe_http_url(raw_url)
            if not safe_url or safe_url in seen_urls:
                continue
            domain = _extract_domain(safe_url)
            # 跳过纯图床/站内锚点噪声
            if idx == 1 and any(skip in domain for skip in ("jsdelivr.net", "githubusercontent.com", "blog.qianxi7988.me")):
                continue
            title = _strip_markdown_inline(raw_title)[:120] or domain
            seen_urls.add(safe_url)
            refs.append({
                "title": title,
                "url": safe_url,
                "domain": domain,
                "source_name": domain,
            })
            if len(refs) >= limit:
                return refs
    return refs


def _analyze_markdown_signals(md: Optional[str]) -> Dict[str, Any]:
    text = md or ""
    code_langs: Counter[str] = Counter()
    mermaid_count = 0
    code_block_count = 0

    for m in _FENCE_BLOCK_RE.finditer(text):
        raw_lang = (m.group(1) or "").strip().lower()
        if raw_lang == "mermaid":
            mermaid_count += 1
            continue
        code_block_count += 1
        norm_lang = _LANG_ALIASES.get(raw_lang, raw_lang or "text")
        code_langs[norm_lang] += 1

    # 去除代码块再统计公式/表格/标题/字数，防止代码中的 $ 或 # 误判
    body_no_code = _FENCE_BLOCK_RE.sub("\n", text)
    display_math_count = len(_DISPLAY_MATH_RE.findall(body_no_code))
    body_no_display_math = _DISPLAY_MATH_RE.sub(" ", body_no_code)
    inline_math_count = len(_INLINE_MATH_RE.findall(body_no_display_math))
    formula_count = display_math_count + inline_math_count
    has_math = formula_count > 0

    table_count = len(_TABLE_SEP_RE.findall(body_no_code))
    image_count = len(_IMAGE_RE.findall(body_no_code))

    outline_headings: List[str] = []
    heading_count = 0
    for hm in _HEADING_RE.finditer(body_no_code):
        heading_count += 1
        level = hm.group(1)
        clean_h = _strip_markdown_inline(hm.group(2))
        if not clean_h or clean_h.lower() in _EXCLUDED_HEADINGS:
            continue
        if level == "##" and len(outline_headings) < 6:
            outline_headings.append(clean_h[:72])

    # 若无 H2 则退化取 H3
    if not outline_headings:
        for hm in _HEADING_RE.finditer(body_no_code):
            clean_h = _strip_markdown_inline(hm.group(2))
            if clean_h and clean_h.lower() not in _EXCLUDED_HEADINGS:
                outline_headings.append(clean_h[:72])
                if len(outline_headings) >= 5:
                    break

    # 兜底要点提取（给缺少 key_points/ai_intro 的文章）
    fallback_bullets: List[str] = []
    for bm in _BULLET_LINE_RE.finditer(body_no_code):
        cleaned = _strip_markdown_inline(bm.group(1))
        if 14 <= len(cleaned) <= 160 and not cleaned.startswith("http"):
            fallback_bullets.append(cleaned)
            if len(fallback_bullets) >= 4:
                break

    plain_len = len(_WS_RE.sub("", _strip_markdown_inline(text)))

    return {
        "has_math": has_math,
        "formula_count": formula_count,
        "display_math_count": display_math_count,
        "code_block_count": code_block_count,
        "code_languages": dict(code_langs.most_common(6)),
        "mermaid_count": mermaid_count,
        "table_count": table_count,
        "image_count": image_count,
        "heading_count": heading_count,
        "outline_headings": outline_headings,
        "fallback_bullets": fallback_bullets,
        "plain_char_count": plain_len,
    }


def _compute_density_and_radar(
    *,
    char_count: int,
    signals: Dict[str, Any],
    ref_count: int,
    review_score: Optional[int],
    heat_score: Optional[float],
    view_count: Optional[int],
) -> Tuple[float, Dict[str, int]]:
    """确定性计算信息密度分（0-100）与五维内容雷达评分（0-100）。"""
    formulas = int(signals["formula_count"])
    code_blocks = int(signals["code_block_count"])
    code_lang_diversity = len(signals["code_languages"])
    tables = int(signals["table_count"])
    mermaids = int(signals["mermaid_count"])
    images = int(signals["image_count"])
    headings = int(signals["heading_count"])

    depth_score = int(round(min(100.0, 28.0 + min(char_count, 8500) / 8500.0 * 54.0 + min(headings, 12) * 1.5)))
    math_score = int(round(min(100.0, 18.0 + (22.0 if signals["has_math"] else 0.0) + min(formulas, 20) * 3.0)))
    code_score = int(round(min(100.0, 18.0 + min(code_blocks, 8) * 8.5 + min(code_lang_diversity, 4) * 3.5)))
    visual_score = int(round(min(100.0, 16.0 + min(tables, 5) * 10.0 + min(mermaids, 4) * 11.0 + min(images, 5) * 5.0)))

    quality_bonus = 0.0
    if review_score is not None:
        quality_bonus = max(0.0, min(35.0, (float(review_score) - 65.0)))
    elif view_count is not None:
        quality_bonus = min(30.0, math.log1p(max(0, int(view_count))) * 4.2)
    elif heat_score is not None:
        quality_bonus = min(30.0, float(heat_score) * 0.3)
    evidence_score = int(round(min(100.0, 22.0 + min(ref_count, 8) * 6.5 + quality_bonus)))

    density = round(
        depth_score * 0.28
        + math_score * 0.18
        + code_score * 0.20
        + visual_score * 0.18
        + evidence_score * 0.16,
        1,
    )
    radar = {
        "depth": depth_score,
        "math": math_score,
        "code": code_score,
        "visual": visual_score,
        "evidence": evidence_score,
    }
    return density, radar


def _parse_compare_ids(raw_ids: str) -> List[Tuple[str, int, str]]:
    """解析并校验 ids=a:142,a:141,h:1364，去重保序，限制 1~4 项。"""
    tokens = [tok.strip() for tok in (raw_ids or "").split(",") if tok.strip()]
    if not tokens:
        raise HTTPException(status_code=400, detail="请至少提供 1 个有效对比 ID（格式如 a:142,h:1364）")

    parsed: List[Tuple[str, int, str]] = []
    seen: Set[str] = set()
    for tok in tokens:
        m = _UID_RE.match(tok)
        if not m:
            raise HTTPException(
                status_code=400,
                detail=f"无效的对比 ID 格式: {tok[:32]}（仅支持 a:<id> 或 h:<id>）",
            )
        prefix = m.group(1).lower()
        entity_id = int(m.group(2))
        if entity_id <= 0:
            raise HTTPException(status_code=400, detail=f"对比 ID 必须为正整数: {tok[:32]}")
        uid = f"{prefix}:{entity_id}"
        if uid not in seen:
            seen.add(uid)
            parsed.append((prefix, entity_id, uid))

    if len(parsed) > _MAX_COMPARE_ITEMS:
        raise HTTPException(
            status_code=400,
            detail=f"单次最多同时对比 {_MAX_COMPARE_ITEMS} 篇文章（当前传入 {len(parsed)} 篇）",
        )
    return parsed


async def _load_catalog_payload(db: AsyncSession, q_clean: str = "") -> Dict[str, Any]:
    """纯标量 SQL 构建可对比高价值目录：全部已发布原创 + 全部专栏 + Top 150 高分热点。"""
    like = f"%{q_clean}%" if q_clean else None

    # 1. 全部已发布原创文章（仅用 SQL length() 计算字数，严禁读取正文 blob）
    art_stmt = select(
        Article.id,
        Article.slug,
        Article.title,
        Article.summary,
        Article.category,
        Article.read_time_minutes,
        Article.view_count,
        Article.like_count,
        Article.published_at,
        Article.created_at,
        func.length(func.coalesce(Article.content_md, "")).label("char_len"),
    ).where(Article.status == "published")
    if like is not None:
        art_stmt = art_stmt.where(
            or_(
                Article.title.ilike(like),
                func.coalesce(Article.summary, "").ilike(like),
                func.coalesce(Article.category, "").ilike(like),
            )
        )
    art_stmt = art_stmt.order_by(Article.is_pinned.desc(), Article.published_at.desc(), Article.id.desc())
    art_rows = (await db.execute(art_stmt)).all()

    art_ids = [int(r.id) for r in art_rows]
    art_tags_map: Dict[int, List[str]] = {}
    if art_ids:
        at_rows = (
            await db.execute(
                select(ArticleTag.article_id, Tag.name)
                .join(Tag, Tag.id == ArticleTag.tag_id)
                .where(ArticleTag.article_id.in_(art_ids))
            )
        ).all()
        for aid, tname in at_rows:
            if tname:
                art_tags_map.setdefault(int(aid), []).append(str(tname).strip())

    # 2. 全部已发布教学专栏讲次（56 讲体系优先全量纳入）
    curr_stmt = select(
        HotTopic.id,
        HotTopic.slug,
        HotTopic.title,
        HotTopic.summary,
        HotTopic.primary_category,
        HotTopic.topic_tag,
        HotTopic.series_key,
        HotTopic.series_title,
        HotTopic.lesson_order,
        HotTopic.difficulty_level,
        HotTopic.review_score,
        HotTopic.heat_score,
        HotTopic.published_at,
        HotTopic.topic_date,
        func.length(func.coalesce(HotTopic.analysis_md, "")).label("char_len"),
    ).where(
        HotTopic.status == "published",
        HotTopic.series_key.is_not(None),
        HotTopic.series_key != "",
    )
    if like is not None:
        curr_stmt = curr_stmt.where(
            or_(
                HotTopic.title.ilike(like),
                func.coalesce(HotTopic.summary, "").ilike(like),
                func.coalesce(HotTopic.series_title, "").ilike(like),
                func.coalesce(HotTopic.topic_tag, "").ilike(like),
            )
        )
    curr_stmt = curr_stmt.order_by(
        HotTopic.series_key.asc(),
        func.coalesce(HotTopic.lesson_order, 999).asc(),
        HotTopic.id.asc(),
    )
    curr_rows = (await db.execute(curr_stmt)).all()

    # 3. 高分非专栏前沿热点 Top 150
    hot_stmt = select(
        HotTopic.id,
        HotTopic.slug,
        HotTopic.title,
        HotTopic.summary,
        HotTopic.primary_category,
        HotTopic.topic_tag,
        HotTopic.review_score,
        HotTopic.heat_score,
        HotTopic.published_at,
        HotTopic.topic_date,
        func.length(func.coalesce(HotTopic.analysis_md, "")).label("char_len"),
    ).where(
        HotTopic.status == "published",
        or_(HotTopic.series_key.is_(None), HotTopic.series_key == ""),
    )
    if like is not None:
        hot_stmt = hot_stmt.where(
            or_(
                HotTopic.title.ilike(like),
                func.coalesce(HotTopic.summary, "").ilike(like),
                func.coalesce(HotTopic.primary_category, "").ilike(like),
                func.coalesce(HotTopic.topic_tag, "").ilike(like),
            )
        )
    hot_stmt = hot_stmt.order_by(
        func.coalesce(HotTopic.review_score, 0).desc(),
        HotTopic.heat_score.desc(),
        HotTopic.id.desc(),
    ).limit(_TOP_HOTSPOTS_LIMIT)
    hot_rows = (await db.execute(hot_stmt)).all()

    selected_hot_ids = [int(r.id) for r in curr_rows] + [int(r.id) for r in hot_rows]
    hot_tags_map: Dict[int, List[str]] = {}
    if selected_hot_ids:
        ht_rows = (
            await db.execute(
                select(HotTopicTag.topic_id, Tag.name)
                .join(Tag, Tag.id == HotTopicTag.tag_id)
                .where(HotTopicTag.topic_id.in_(selected_hot_ids))
            )
        ).all()
        for tid, tname in ht_rows:
            if tname:
                hot_tags_map.setdefault(int(tid), []).append(str(tname).strip())

    items: List[Dict[str, Any]] = []
    for r in art_rows:
        aid = int(r.id)
        word_count = int(r.char_len or 0)
        items.append({
            "uid": f"a:{aid}",
            "kind": "article",
            "id": aid,
            "title": r.title,
            "summary": (r.summary or "")[:180],
            "url": f"/articles/{aid}",
            "category": r.category or "原创专栏",
            "tags": _clean_tags(art_tags_map.get(aid, [])),
            "series_key": None,
            "series_title": None,
            "lesson_order": None,
            "review_score": None,
            "heat_score": None,
            "view_count": int(r.view_count or 0),
            "word_count": word_count,
            "read_time_minutes": _estimate_read_minutes(word_count, r.read_time_minutes),
            "published_at": _iso_or_none(r.published_at or r.created_at),
        })

    for r in curr_rows:
        hid = int(r.id)
        word_count = int(r.char_len or 0)
        items.append({
            "uid": f"h:{hid}",
            "kind": "curriculum",
            "id": hid,
            "title": r.title,
            "summary": (r.summary or "")[:180],
            "url": f"/hotspots/{hid}",
            "category": r.primary_category or "AI模型",
            "tags": _clean_tags(hot_tags_map.get(hid, []), r.topic_tag),
            "series_key": r.series_key,
            "series_title": r.series_title,
            "lesson_order": int(r.lesson_order) if r.lesson_order is not None else None,
            "difficulty_level": r.difficulty_level,
            "review_score": int(r.review_score) if r.review_score is not None else None,
            "heat_score": float(r.heat_score or 0),
            "view_count": None,
            "word_count": word_count,
            "read_time_minutes": _estimate_read_minutes(word_count),
            "published_at": _iso_or_none(r.published_at or r.topic_date),
        })

    for r in hot_rows:
        hid = int(r.id)
        word_count = int(r.char_len or 0)
        items.append({
            "uid": f"h:{hid}",
            "kind": "hotspot",
            "id": hid,
            "title": r.title,
            "summary": (r.summary or "")[:180],
            "url": f"/hotspots/{hid}",
            "category": r.primary_category or "AI模型",
            "tags": _clean_tags(hot_tags_map.get(hid, []), r.topic_tag),
            "series_key": None,
            "series_title": None,
            "lesson_order": None,
            "review_score": int(r.review_score) if r.review_score is not None else None,
            "heat_score": float(r.heat_score or 0),
            "view_count": None,
            "word_count": word_count,
            "read_time_minutes": _estimate_read_minutes(word_count),
            "published_at": _iso_or_none(r.published_at or r.topic_date),
        })

    return {
        "items": items,
        "counts": {
            "total": len(items),
            "article": len(art_rows),
            "curriculum": len(curr_rows),
            "hotspot": len(hot_rows),
        },
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


async def _load_matrix_payload(
    db: AsyncSession,
    parsed_ids: Sequence[Tuple[str, int, str]],
) -> Dict[str, Any]:
    """按最多 4 个 a:{id}/h:{id} 批量标量查询并构建横向对比矩阵数据包。"""
    a_ids = [eid for prefix, eid, _ in parsed_ids if prefix == "a"]
    h_ids = [eid for prefix, eid, _ in parsed_ids if prefix == "h"]

    items_by_uid: Dict[str, Dict[str, Any]] = {}

    if a_ids:
        art_rows = (
            await db.execute(
                select(
                    Article.id,
                    Article.slug,
                    Article.title,
                    Article.summary,
                    Article.category,
                    Article.content_md,
                    Article.read_time_minutes,
                    Article.view_count,
                    Article.like_count,
                    Article.ai_intro,
                    Article.ai_intro_adopted,
                    Article.published_at,
                    Article.created_at,
                ).where(
                    Article.id.in_(a_ids),
                    Article.status == "published",
                )
            )
        ).all()

        found_a_ids = [int(r.id) for r in art_rows]
        body_fallback_map: Dict[int, str] = {}
        missing_body_a_ids = [int(r.id) for r in art_rows if not (r.content_md or "").strip()]
        if missing_body_a_ids:
            ab_rows = (
                await db.execute(
                    select(ArticleBody.article_id, ArticleBody.content_md).where(
                        ArticleBody.article_id.in_(missing_body_a_ids)
                    )
                )
            ).all()
            for aid, md in ab_rows:
                if md:
                    body_fallback_map[int(aid)] = str(md)

        art_tags_map: Dict[int, List[str]] = {}
        if found_a_ids:
            at_rows = (
                await db.execute(
                    select(ArticleTag.article_id, Tag.name)
                    .join(Tag, Tag.id == ArticleTag.tag_id)
                    .where(ArticleTag.article_id.in_(found_a_ids))
                )
            ).all()
            for aid, tname in at_rows:
                if tname:
                    art_tags_map.setdefault(int(aid), []).append(str(tname).strip())

        for r in art_rows:
            aid = int(r.id)
            uid = f"a:{aid}"
            md = (r.content_md or "").strip() or body_fallback_map.get(aid, "")
            signals = _analyze_markdown_signals(md)
            refs = _extract_markdown_references(md, limit=8)
            tags = _clean_tags(art_tags_map.get(aid, []))

            conclusions = _extract_adopted_ai_intro(r.ai_intro, bool(r.ai_intro_adopted))
            if len(conclusions) < 3:
                for fb in signals["fallback_bullets"]:
                    if fb not in conclusions:
                        conclusions.append(fb)
                        if len(conclusions) >= 4:
                            break
            if not conclusions and signals["outline_headings"]:
                conclusions = [f"核心章节：{h}" for h in signals["outline_headings"][:3]]

            summary = (r.summary or "").strip() or _extract_markdown_summary(md)
            char_count = signals["plain_char_count"] or len(md)
            read_minutes = _estimate_read_minutes(char_count, r.read_time_minutes)
            density, radar = _compute_density_and_radar(
                char_count=char_count,
                signals=signals,
                ref_count=len(refs),
                review_score=None,
                heat_score=None,
                view_count=int(r.view_count or 0),
            )
            evidence_elements = (
                signals["formula_count"]
                + signals["code_block_count"]
                + signals["table_count"]
                + signals["mermaid_count"]
                + signals["image_count"]
            )

            items_by_uid[uid] = {
                "uid": uid,
                "kind": "article",
                "id": aid,
                "title": r.title,
                "url": f"/articles/{aid}",
                "category": r.category or "原创专栏",
                "tags": tags,
                "series_key": None,
                "series_title": None,
                "lesson_order": None,
                "published_at": _iso_or_none(r.published_at or r.created_at),
                "summary": summary[:260],
                "key_conclusions": conclusions[:5],
                "signals": {
                    "has_math": signals["has_math"],
                    "formula_count": signals["formula_count"],
                    "code_block_count": signals["code_block_count"],
                    "code_languages": signals["code_languages"],
                    "mermaid_count": signals["mermaid_count"],
                    "table_count": signals["table_count"],
                    "image_count": signals["image_count"],
                    "heading_count": signals["heading_count"],
                    "outline_headings": signals["outline_headings"],
                },
                "metrics": {
                    "char_count": char_count,
                    "read_time_minutes": read_minutes,
                    "info_density_score": density,
                    "evidence_elements": evidence_elements,
                    "review_score": None,
                    "heat_score": None,
                    "view_count": int(r.view_count or 0),
                    "like_count": int(r.like_count or 0),
                },
                "radar": radar,
                "references": refs,
            }

    if h_ids:
        hot_rows = (
            await db.execute(
                select(
                    HotTopic.id,
                    HotTopic.slug,
                    HotTopic.title,
                    HotTopic.summary,
                    HotTopic.primary_category,
                    HotTopic.topic_tag,
                    HotTopic.series_key,
                    HotTopic.series_title,
                    HotTopic.lesson_order,
                    HotTopic.difficulty_level,
                    HotTopic.review_score,
                    HotTopic.heat_score,
                    HotTopic.key_points_json,
                    HotTopic.analysis_md,
                    HotTopic.published_at,
                    HotTopic.topic_date,
                ).where(
                    HotTopic.id.in_(h_ids),
                    HotTopic.status == "published",
                )
            )
        ).all()

        found_h_ids = [int(r.id) for r in hot_rows]
        hot_body_fallback_map: Dict[int, str] = {}
        missing_body_h_ids = [int(r.id) for r in hot_rows if not (r.analysis_md or "").strip()]
        if missing_body_h_ids:
            hb_rows = (
                await db.execute(
                    select(HotTopicBody.topic_id, HotTopicBody.analysis_md).where(
                        HotTopicBody.topic_id.in_(missing_body_h_ids)
                    )
                )
            ).all()
            for tid, md in hb_rows:
                if md:
                    hot_body_fallback_map[int(tid)] = str(md)

        hot_tags_map: Dict[int, List[str]] = {}
        hot_sources_map: Dict[int, List[Dict[str, str]]] = {}
        if found_h_ids:
            ht_rows = (
                await db.execute(
                    select(HotTopicTag.topic_id, Tag.name)
                    .join(Tag, Tag.id == HotTopicTag.tag_id)
                    .where(HotTopicTag.topic_id.in_(found_h_ids))
                )
            ).all()
            for tid, tname in ht_rows:
                if tname:
                    hot_tags_map.setdefault(int(tid), []).append(str(tname).strip())

            hs_rows = (
                await db.execute(
                    select(
                        HotTopicSource.topic_id,
                        HotTopicSource.source_name,
                        HotTopicSource.source_domain,
                        HotTopicSource.source_url,
                        HotTopicSource.original_title,
                    )
                    .where(HotTopicSource.topic_id.in_(found_h_ids))
                    .order_by(HotTopicSource.quality_score.desc(), HotTopicSource.id.asc())
                )
            ).all()
            for tid, sname, sdomain, surl, orig_title in hs_rows:
                safe_url = _safe_http_url(surl)
                if not safe_url:
                    continue
                domain = (sdomain or "").strip() or _extract_domain(safe_url)
                hot_sources_map.setdefault(int(tid), []).append({
                    "title": _strip_markdown_inline(orig_title or sname or domain)[:120],
                    "url": safe_url,
                    "domain": domain,
                    "source_name": (sname or domain)[:60],
                })

        for r in hot_rows:
            hid = int(r.id)
            uid = f"h:{hid}"
            md = (r.analysis_md or "").strip() or hot_body_fallback_map.get(hid, "")
            signals = _analyze_markdown_signals(md)
            tags = _clean_tags(hot_tags_map.get(hid, []), r.topic_tag)

            # 合并表内来源 + 正文参考资料链接（按 URL 去重，严禁非 HTTP 协议）
            refs: List[Dict[str, str]] = []
            seen_ref_urls: Set[str] = set()
            for src in hot_sources_map.get(hid, []) + _extract_markdown_references(md, limit=8):
                u = src["url"]
                if u in seen_ref_urls:
                    continue
                seen_ref_urls.add(u)
                refs.append(src)
                if len(refs) >= 8:
                    break

            conclusions = _extract_key_points(r.key_points_json, limit=5)
            if len(conclusions) < 3:
                for fb in signals["fallback_bullets"]:
                    if fb not in conclusions:
                        conclusions.append(fb)
                        if len(conclusions) >= 4:
                            break
            if not conclusions and signals["outline_headings"]:
                conclusions = [f"核心章节：{h}" for h in signals["outline_headings"][:3]]

            summary = (r.summary or "").strip() or _extract_markdown_summary(md)
            char_count = signals["plain_char_count"] or len(md)
            read_minutes = _estimate_read_minutes(char_count)
            r_score = int(r.review_score) if r.review_score is not None else None
            h_score = float(r.heat_score or 0)
            density, radar = _compute_density_and_radar(
                char_count=char_count,
                signals=signals,
                ref_count=len(refs),
                review_score=r_score,
                heat_score=h_score,
                view_count=None,
            )
            evidence_elements = (
                signals["formula_count"]
                + signals["code_block_count"]
                + signals["table_count"]
                + signals["mermaid_count"]
                + signals["image_count"]
            )
            kind = "curriculum" if (r.series_key or "").strip() else "hotspot"

            items_by_uid[uid] = {
                "uid": uid,
                "kind": kind,
                "id": hid,
                "title": r.title,
                "url": f"/hotspots/{hid}",
                "category": r.primary_category or "AI模型",
                "tags": tags,
                "series_key": r.series_key,
                "series_title": r.series_title,
                "lesson_order": int(r.lesson_order) if r.lesson_order is not None else None,
                "difficulty_level": r.difficulty_level,
                "published_at": _iso_or_none(r.published_at or r.topic_date),
                "summary": summary[:260],
                "key_conclusions": conclusions[:5],
                "signals": {
                    "has_math": signals["has_math"],
                    "formula_count": signals["formula_count"],
                    "code_block_count": signals["code_block_count"],
                    "code_languages": signals["code_languages"],
                    "mermaid_count": signals["mermaid_count"],
                    "table_count": signals["table_count"],
                    "image_count": signals["image_count"],
                    "heading_count": signals["heading_count"],
                    "outline_headings": signals["outline_headings"],
                },
                "metrics": {
                    "char_count": char_count,
                    "read_time_minutes": read_minutes,
                    "info_density_score": density,
                    "evidence_elements": evidence_elements,
                    "review_score": r_score,
                    "heat_score": h_score,
                    "view_count": None,
                    "like_count": None,
                },
                "radar": radar,
                "references": refs,
            }

    # 按请求顺序拼装，缺失/未发布 ID 归入 missing_ids（不暴露草稿是否存在）
    ordered_items: List[Dict[str, Any]] = []
    missing_ids: List[str] = []
    for _, _, uid in parsed_ids:
        item = items_by_uid.get(uid)
        if item is not None:
            ordered_items.append(item)
        else:
            missing_ids.append(uid)

    # 跨项标签交集 / 差集 / 全集统计（不区分大小写归并）
    tag_doc_freq: Counter[str] = Counter()
    tag_display_name: Dict[str, str] = {}
    for item in ordered_items:
        seen_in_item: Set[str] = set()
        for t in item["tags"]:
            low = t.lower()
            tag_display_name.setdefault(low, t)
            if low not in seen_in_item:
                seen_in_item.add(low)
                tag_doc_freq[low] += 1

    shared_tags = [
        tag_display_name[low]
        for low, cnt in tag_doc_freq.most_common()
        if cnt >= 2
    ]
    all_tags = [tag_display_name[low] for low, _ in tag_doc_freq.most_common()]
    unique_tags_by_uid: Dict[str, List[str]] = {}
    radar_scores_by_uid: Dict[str, Dict[str, int]] = {}
    for item in ordered_items:
        uid = item["uid"]
        unique_tags_by_uid[uid] = [t for t in item["tags"] if tag_doc_freq[t.lower()] == 1]
        radar_scores_by_uid[uid] = item["radar"]

    return {
        "items": ordered_items,
        "missing_ids": missing_ids,
        "comparison": {
            "shared_tags": shared_tags,
            "unique_tags_by_uid": unique_tags_by_uid,
            "all_tags": all_tags,
            "radar_scores_by_uid": radar_scores_by_uid,
        },
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/catalog")
async def get_compare_catalog(
    request: Request,
    q: str = Query("", max_length=120, description="可选标题/标签快速筛选词"),
    db: AsyncSession = Depends(get_db),
):
    """获取可横向对比的高价值候选文章目录（LocalVersionedBytesCache + Weak ETag/304，纯标量 SQL）。"""
    q_clean = (q or "").strip()
    cache_key = _build_catalog_cache_key(q_clean)

    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return _build_public_compare_catalog_response(request, hit[0], hit[1])

    payload = await _load_catalog_payload(db, q_clean=q_clean)
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=COMPARE_CATALOG_TTL)
    return _build_public_compare_catalog_response(request, raw_bytes, etag)


@router.get("/matrix")
async def get_compare_matrix(
    request: Request,
    ids: str = Query(..., max_length=120, description="逗号分隔的对比项 ID（最多 4 项），例如 a:142,a:141,h:1364"),
    db: AsyncSession = Depends(get_db),
):
    """批量提取 1~4 篇站内文章的结构化横向对决矩阵（LocalVersionedBytesCache + Weak ETag/304，非法/全缺失请求不入缓存）。"""
    parsed_ids = _parse_compare_ids(ids)
    cache_key = _build_matrix_cache_key(parsed_ids)

    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return _build_public_compare_matrix_response(request, hit[0], hit[1])

    payload = await _load_matrix_payload(db, parsed_ids)
    # 防缓存污染：若全部请求的 ID 均不存在或未发布（items 为空），保持原 JSON 契约但不写入服务端缓存
    if not payload.get("items"):
        raw_bytes = dumps_bytes(payload)
        etag = compute_etag(raw_bytes)
        return _build_public_compare_matrix_response(request, raw_bytes, etag)

    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=COMPARE_MATRIX_TTL)
    return _build_public_compare_matrix_response(request, raw_bytes, etag)
