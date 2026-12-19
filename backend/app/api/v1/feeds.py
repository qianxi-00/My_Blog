"""开放订阅与 AI Agent 发现端点（根路径与 /api/v1/feeds 别名挂载）

- GET /feed.xml                 —— RSS 2.0（最新 30 篇已发布文章 + 30 篇已发布热点按发布时间降序合并）
- GET /rss.xml                  —— RSS 2.0 别名直出（消除软 404）
- GET /atom.xml                 —— Atom 1.0 订阅源（RFC 4287，消除软 404）
- GET /feed.json                —— JSON Feed 1.1（https://jsonfeed.org/version/1.1）
- GET /feed/custom.xml          —— 个性化定制 RSS 2.0（别名 /api/v1/feeds/custom.xml）
- GET /feed/custom.json         —— 个性化定制 JSON Feed 1.1（别名 /api/v1/feeds/custom.json）
- GET /sitemap.xml              —— 全量 XML Sitemap（核心栏目 + 全部已发布文章 + 全部已发布热点 + 全部已批准提示词 + 公开论坛主题）
- GET /llms.txt                 —— 面向 AI Agent 的结构化站点索引（原创精选 + 5 条 AI 教学专栏 + 提示词库 + 最新热点）
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from datetime import datetime, timezone
from email.utils import format_datetime
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlencode
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import etag_matches
from ...core.config import settings
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article
from ...models.forum import ForumThread
from ...models.hot_topic import HotTopic
from ...models.prompt import Prompt
from ...models.settings import SiteSetting

router = APIRouter(tags=["Open Feeds"])

FEED_CACHE_TTL = 300
FEED_CACHE_CONTROL = f"public, max-age={FEED_CACHE_TTL}, s-maxage=600"
CUSTOM_FEED_CACHE_TTL = 120
CUSTOM_FEED_CACHE_CONTROL = f"public, max-age={CUSTOM_FEED_CACHE_TTL}, s-maxage={CUSTOM_FEED_CACHE_TTL}"
DEFAULT_SITE_ORIGIN = "https://blog.qianxi7988.me"
# XML 1.0 第五版非法字符集：C0 控制字符（保留 \t \n \r）、DEL、UTF-16 孤立代理项与非字符 \ufffe/\uffff
_XML_ILLEGAL_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff\ufffe\uffff]")
_XML_ATTR_WS_RE = re.compile(r"[\r\n\t]+")
_CUSTOM_FEED_MAX_CSV_ITEMS = 12
_CUSTOM_FEED_MAX_TOKEN_LEN = 48
_CUSTOM_FEED_MAX_QUERY_LEN = 80


def _resolve_site_origin() -> str:
    env_origin = (os.environ.get("SITE_ORIGIN") or "").strip().rstrip("/")
    if env_origin:
        return env_origin
    cfg_url = (settings.SITE_URL or "").strip().rstrip("/")
    if cfg_url and not cfg_url.startswith("http://localhost") and not cfg_url.startswith("http://127.0.0.1"):
        return cfg_url
    return DEFAULT_SITE_ORIGIN


def _clean_text(value: Optional[str], max_len: int = 0) -> str:
    if not value:
        return ""
    cleaned = _XML_ILLEGAL_CTRL_RE.sub("", str(value))
    if ("\n" not in cleaned and "\r" not in cleaned) and ("\\n" in cleaned or "\\r" in cleaned):
        cleaned = cleaned.replace("\\r\\n", "\n").replace("\\n", "\n").replace("\\r", "\n")
    cleaned = cleaned.strip()
    if max_len > 0 and len(cleaned) > max_len:
        return cleaned[: max_len - 1].rstrip() + "…"
    return cleaned


def _xml_text(value: Optional[str], max_len: int = 0) -> str:
    """XML 1.0 文本节点安全转义：剔除非法控制字符并转义 & / < / >（确保 ]]> 转为 ]]&gt;）。"""
    return xml_escape(_clean_text(value, max_len=max_len))


def _xml_attr(value: Optional[str], max_len: int = 0) -> str:
    """XML 1.0 属性值安全转义：折叠换行并转义 & / < / > / \" / '，阻断属性注入与解析破坏。"""
    cleaned = _XML_ATTR_WS_RE.sub(" ", _clean_text(value, max_len=max_len)).strip()
    return xml_escape(cleaned, {'"': "&quot;", "'": "&apos;"})


def _xml_cdata(value: Optional[str], max_len: int = 0) -> str:
    """XML 1.0 CDATA 安全封装：剔除非法控制字符并按标准将 ]]> 拆分为 ]]]]><![CDATA[>。"""
    cleaned = _clean_text(value, max_len=max_len).replace("]]>", "]]]]><![CDATA[>")
    return f"<![CDATA[{cleaned}]]>"


def _feed_scope_digest(db: AsyncSession, origin: str) -> str:
    """纯内存生成（零 SQL）站点源与数据库绑定指纹，防止跨源或测试隔离库污染。"""
    bind = getattr(db, "bind", None)
    bind_url = str(getattr(bind, "url", "")) if bind is not None else ""
    raw = f"{origin}|{bind_url}".encode("utf-8")
    return hashlib.blake2b(raw, digest_size=6).hexdigest()


def _build_feed_response(
    request: Optional[Request],
    payload_bytes: bytes,
    etag: str,
    *,
    media_type: str,
    cache_control: str,
    extra_headers: Optional[Dict[str, str]] = None,
) -> Response:
    """统一构造带 Weak ETag + Vary + Cache-Control 的公开订阅响应（支持 304 Not Modified）。"""
    headers: Dict[str, str] = {
        "Cache-Control": cache_control,
        "ETag": etag,
        "Vary": "Accept-Encoding",
    }
    if extra_headers:
        headers.update(extra_headers)
    if etag_matches(request, etag):
        return Response(status_code=304, headers=headers)
    return Response(content=payload_bytes, media_type=media_type, headers=headers)


def _ensure_utc(dt_val: Optional[datetime]) -> datetime:
    if dt_val is None:
        return datetime.now(timezone.utc)
    if dt_val.tzinfo is None:
        return dt_val.replace(tzinfo=timezone.utc)
    return dt_val.astimezone(timezone.utc)


def _rfc2822(dt_val: Optional[datetime]) -> str:
    return format_datetime(_ensure_utc(dt_val), usegmt=True)


def _rfc3339(dt_val: Optional[datetime]) -> str:
    return _ensure_utc(dt_val).strftime("%Y-%m-%dT%H:%M:%SZ")


def _iso_date(dt_val: Optional[datetime]) -> str:
    return _ensure_utc(dt_val).strftime("%Y-%m-%d")


async def _load_site_meta(db: AsyncSession) -> tuple[str, str]:
    rows = (
        await db.execute(
            select(SiteSetting.key, SiteSetting.value).where(
                SiteSetting.key.in_(("site_title", "site_description"))
            )
        )
    ).all()
    kv = {k: v for k, v in rows if v}
    title = _clean_text(kv.get("site_title")) or "DevLog · 千禧的个人博客"
    desc_text = (
        _clean_text(kv.get("site_description"))
        or "原创技术文章、每日 AI 论文与热点精读、实时 AI 情报与技术社区。"
    )
    return title, desc_text


async def _load_feed_entries(db: AsyncSession, origin: str) -> List[Dict[str, Any]]:
    """加载并合并最新已发布文章与 AI 热点条目（供 RSS / Atom / JSON Feed 共享）。"""
    articles = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.summary,
                Article.category,
                Article.published_at,
                Article.created_at,
            )
            .where(Article.status == "published")
            .order_by(desc(Article.published_at), desc(Article.created_at), desc(Article.id))
            .limit(30)
        )
    ).all()

    hotspots = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.summary,
                HotTopic.primary_category,
                HotTopic.published_at,
                HotTopic.created_at,
            )
            .where(HotTopic.status == "published")
            .order_by(desc(HotTopic.published_at), desc(HotTopic.created_at), desc(HotTopic.id))
            .limit(30)
        )
    ).all()

    entries: List[Dict[str, Any]] = []
    for row in articles:
        pub = _ensure_utc(row.published_at or row.created_at)
        entries.append(
            {
                "title": row.title,
                "link": f"{origin}/articles/{row.id}",
                "guid": f"{origin}/articles/{row.id}",
                "pub_dt": pub,
                "category": row.category or "技术文章",
                "description": row.summary or row.title,
            }
        )

    for row in hotspots:
        pub = _ensure_utc(row.published_at or row.created_at)
        entries.append(
            {
                "title": row.title,
                "link": f"{origin}/hotspots/{row.id}",
                "guid": f"{origin}/hotspots/{row.id}",
                "pub_dt": pub,
                "category": row.primary_category or "AI 热点",
                "description": row.summary or row.title,
            }
        )

    entries.sort(key=lambda item: item["pub_dt"], reverse=True)
    return entries


async def _render_rss_feed(
    request: Request,
    db: AsyncSession,
    self_path: str = "/feed.xml",
) -> Response:
    origin = _resolve_site_origin()
    scope = _feed_scope_digest(db, origin)
    cache_key = f"feeds:v1:rss:{self_path}:{scope}"
    cached = await cache_get_bytes(cache_key)
    if cached is not None:
        return _build_feed_response(
            request,
            cached[0],
            cached[1],
            media_type="application/rss+xml; charset=utf-8",
            cache_control=FEED_CACHE_CONTROL,
        )

    site_title, site_desc = await _load_site_meta(db)
    entries = await _load_feed_entries(db, origin)
    last_build = _rfc2822(entries[0]["pub_dt"] if entries else datetime.now(timezone.utc))

    lines: List[str] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        "  <channel>",
        f"    <title>{_xml_text(site_title)}</title>",
        f"    <link>{_xml_text(origin)}/</link>",
        f"    <description>{_xml_text(site_desc)}</description>",
        "    <language>zh-CN</language>",
        f"    <lastBuildDate>{last_build}</lastBuildDate>",
        f'    <atom:link href="{_xml_attr(f"{origin}{self_path}")}" rel="self" type="application/rss+xml" />',
    ]

    for item in entries:
        lines.append("    <item>")
        lines.append(f"      <title>{_xml_text(item['title'], max_len=240)}</title>")
        lines.append(f"      <link>{_xml_text(item['link'])}</link>")
        lines.append(f'      <guid isPermaLink="true">{_xml_text(item["guid"])}</guid>')
        lines.append(f"      <pubDate>{_rfc2822(item['pub_dt'])}</pubDate>")
        if item.get("category"):
            lines.append(f"      <category>{_xml_text(item['category'], max_len=64)}</category>")
        lines.append(f"      <description>{_xml_text(item['description'], max_len=600)}</description>")
        lines.append("    </item>")

    lines.append("  </channel>")
    lines.append("</rss>")
    xml_bytes = ("\n".join(lines) + "\n").encode("utf-8")
    raw_bytes, etag = await cache_set_bytes(cache_key, xml_bytes, ttl=FEED_CACHE_TTL)

    return _build_feed_response(
        request,
        raw_bytes,
        etag,
        media_type="application/rss+xml; charset=utf-8",
        cache_control=FEED_CACHE_CONTROL,
    )


@router.get("/feed.xml")
async def get_rss_feed(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """RSS 2.0 订阅源（合并最新 30 篇已发布文章 + 30 篇已发布热点，带字节缓存 + Weak ETag/304）。"""
    return await _render_rss_feed(request, db, self_path="/feed.xml")


@router.get("/rss.xml")
async def get_rss_feed_alias(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """RSS 2.0 标准路径直出（消除软 404，带字节缓存 + Weak ETag/304）。"""
    return await _render_rss_feed(request, db, self_path="/rss.xml")


@router.get("/atom.xml")
async def get_atom_feed(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """Atom 1.0 订阅源（RFC 4287，合并最新 30 篇已发布文章 + 30 篇已发布热点，带字节缓存 + Weak ETag/304）。"""
    origin = _resolve_site_origin()
    scope = _feed_scope_digest(db, origin)
    cache_key = f"feeds:v1:atom:{scope}"
    cached = await cache_get_bytes(cache_key)
    if cached is not None:
        return _build_feed_response(
            request,
            cached[0],
            cached[1],
            media_type="application/atom+xml; charset=utf-8",
            cache_control=FEED_CACHE_CONTROL,
        )

    site_title, site_desc = await _load_site_meta(db)
    entries = await _load_feed_entries(db, origin)
    updated_iso = _rfc3339(entries[0]["pub_dt"] if entries else datetime.now(timezone.utc))

    lines: List[str] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="zh-CN">',
        f"  <id>{_xml_text(origin)}/</id>",
        f"  <title>{_xml_text(site_title)}</title>",
        f"  <subtitle>{_xml_text(site_desc)}</subtitle>",
        f"  <updated>{updated_iso}</updated>",
        f'  <link href="{_xml_attr(f"{origin}/")}" rel="alternate" type="text/html" />',
        f'  <link href="{_xml_attr(f"{origin}/atom.xml")}" rel="self" type="application/atom+xml" />',
        "  <author><name>千禧</name></author>",
    ]

    for item in entries:
        pub_iso = _rfc3339(item["pub_dt"])
        lines.append("  <entry>")
        lines.append(f"    <id>{_xml_text(item['guid'])}</id>")
        lines.append(f"    <title>{_xml_text(item['title'], max_len=240)}</title>")
        lines.append(f'    <link href="{_xml_attr(item["link"])}" rel="alternate" type="text/html" />')
        lines.append(f"    <published>{pub_iso}</published>")
        lines.append(f"    <updated>{pub_iso}</updated>")
        if item.get("category"):
            lines.append(f'    <category term="{_xml_attr(item["category"], max_len=64)}" />')
        lines.append(f"    <summary>{_xml_text(item['description'], max_len=600)}</summary>")
        lines.append("  </entry>")

    lines.append("</feed>")
    xml_bytes = ("\n".join(lines) + "\n").encode("utf-8")
    raw_bytes, etag = await cache_set_bytes(cache_key, xml_bytes, ttl=FEED_CACHE_TTL)

    return _build_feed_response(
        request,
        raw_bytes,
        etag,
        media_type="application/atom+xml; charset=utf-8",
        cache_control=FEED_CACHE_CONTROL,
    )


@router.get("/feed.json")
async def get_json_feed(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """JSON Feed 1.1 订阅源（https://jsonfeed.org/version/1.1，带字节缓存 + Weak ETag/304）。"""
    origin = _resolve_site_origin()
    scope = _feed_scope_digest(db, origin)
    cache_key = f"feeds:v1:json:{scope}"
    cached = await cache_get_bytes(cache_key)
    if cached is not None:
        return _build_feed_response(
            request,
            cached[0],
            cached[1],
            media_type="application/feed+json; charset=utf-8",
            cache_control=FEED_CACHE_CONTROL,
        )

    site_title, site_desc = await _load_site_meta(db)
    entries = await _load_feed_entries(db, origin)

    items: List[Dict[str, Any]] = []
    for item in entries:
        summary_text = _clean_text(item["description"], max_len=600)
        entry_obj: Dict[str, Any] = {
            "id": item["guid"],
            "url": item["link"],
            "title": _clean_text(item["title"], max_len=240),
            "summary": summary_text,
            "content_text": summary_text,
            "date_published": _rfc3339(item["pub_dt"]),
        }
        cat = _clean_text(item.get("category"), max_len=64)
        if cat:
            entry_obj["tags"] = [cat]
        items.append(entry_obj)

    payload = {
        "version": "https://jsonfeed.org/version/1.1",
        "title": site_title,
        "home_page_url": f"{origin}/",
        "feed_url": f"{origin}/feed.json",
        "description": site_desc,
        "language": "zh-CN",
        "authors": [{"name": "千禧", "url": f"{origin}/"}],
        "items": items,
    }
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    raw_bytes, etag = await cache_set_bytes(cache_key, body, ttl=FEED_CACHE_TTL)
    return _build_feed_response(
        request,
        raw_bytes,
        etag,
        media_type="application/feed+json; charset=utf-8",
        cache_control=FEED_CACHE_CONTROL,
    )


def _sanitize_csv_tokens(raw: Optional[str], *, max_items: int = _CUSTOM_FEED_MAX_CSV_ITEMS) -> List[str]:
    """清洗并规范排序逗号分隔查询参数：去控制字符、空白、重复项、限长限个数，确保等价参数命中同一缓存桶。"""
    if not raw:
        return []
    tokens: List[str] = []
    seen: set[str] = set()
    for part in str(raw).split(","):
        cleaned = _clean_text(part, max_len=_CUSTOM_FEED_MAX_TOKEN_LEN)
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        tokens.append(cleaned)
        if len(tokens) >= max_items:
            break
    tokens.sort()
    return tokens


def _sanitize_search_query(raw: Optional[str]) -> str:
    """清洗关键词查询，移除控制字符并折叠空白。"""
    if not raw:
        return ""
    cleaned = _XML_ILLEGAL_CTRL_RE.sub("", str(raw))
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if len(cleaned) > _CUSTOM_FEED_MAX_QUERY_LEN:
        cleaned = cleaned[:_CUSTOM_FEED_MAX_QUERY_LEN].strip()
    return cleaned


def _escape_like_pattern(term: str) -> str:
    """转义 SQL LIKE 通配符，防止 % / _ 被误解析。"""
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _build_custom_feed_params(
    *,
    include_originals: bool,
    include_hotspots: bool,
    curriculum_only: bool,
    categories: Optional[str],
    topic_tag: Optional[str],
    series_key: Optional[str],
    min_score: Optional[int],
    q: Optional[str],
    limit: int,
) -> Dict[str, Any]:
    cat_list = _sanitize_csv_tokens(categories)
    tag_list = _sanitize_csv_tokens(topic_tag)
    series_list = _sanitize_csv_tokens(series_key, max_items=8)
    query_str = _sanitize_search_query(q)
    safe_min_score: Optional[int] = int(min_score) if (min_score is not None and min_score > 0) else None
    safe_limit = max(1, min(100, int(limit)))
    return {
        "include_originals": bool(include_originals),
        "include_hotspots": bool(include_hotspots),
        "curriculum_only": bool(curriculum_only),
        "categories": cat_list,
        "topic_tags": tag_list,
        "series_keys": series_list,
        "min_score": safe_min_score,
        "q": query_str,
        "limit": safe_limit,
    }


def _build_canonical_query_string(params: Dict[str, Any]) -> str:
    pairs: List[Tuple[str, str]] = []
    if not params["include_originals"]:
        pairs.append(("include_originals", "false"))
    if not params["include_hotspots"]:
        pairs.append(("include_hotspots", "false"))
    if params["curriculum_only"]:
        pairs.append(("curriculum_only", "true"))
    if params["categories"]:
        pairs.append(("categories", ",".join(params["categories"])))
    if params["topic_tags"]:
        pairs.append(("topic_tag", ",".join(params["topic_tags"])))
    if params["series_keys"]:
        pairs.append(("series_key", ",".join(params["series_keys"])))
    if params["min_score"] is not None:
        pairs.append(("min_score", str(params["min_score"])))
    if params["q"]:
        pairs.append(("q", params["q"]))
    if params["limit"] != 30:
        pairs.append(("limit", str(params["limit"])))
    return urlencode(pairs)


def _describe_custom_filters(params: Dict[str, Any]) -> str:
    parts: List[str] = []
    if params["include_originals"] and not params["include_hotspots"]:
        parts.append("仅原创深度")
    elif params["include_hotspots"] and not params["include_originals"]:
        parts.append("仅AI专栏" if params["curriculum_only"] else "仅AI精读")
    elif params["curriculum_only"]:
        parts.append("原创+教学专栏")
    if params["categories"]:
        parts.append("/".join(params["categories"][:3]))
    if params["topic_tags"]:
        parts.append("#" + "/".join(params["topic_tags"][:2]))
    if params["series_keys"]:
        parts.append("专栏:" + ",".join(params["series_keys"][:2]))
    if params["min_score"] is not None:
        parts.append(f"≥{params['min_score']}分")
    if params["q"]:
        parts.append(f"关键词:{params['q'][:16]}")
    return " · ".join(parts) if parts else "全站定制流"


def _custom_feed_cache_key(
    fmt: str,
    self_path: str,
    params: Dict[str, Any],
    *,
    scope: str = "",
) -> str:
    canonical = json.dumps(
        {"p": params, "path": self_path, "s": scope},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    digest = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:20]
    return f"feeds:custom:{fmt}:{digest}"


async def _load_custom_feed_entries(
    db: AsyncSession,
    origin: str,
    params: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """纯只读标量 SQL 加载定制化订阅条目（按发布时间降序合并，严禁加载大正文列）。"""
    limit = params["limit"]
    categories: List[str] = params["categories"]
    topic_tags: List[str] = params["topic_tags"]
    series_keys: List[str] = params["series_keys"]
    min_score: Optional[int] = params["min_score"]
    query_str: str = params["q"]
    like_pat = _escape_like_pattern(query_str) if query_str else None

    entries: List[Dict[str, Any]] = []

    if params["include_originals"]:
        art_stmt = select(
            Article.id,
            Article.title,
            Article.summary,
            Article.category,
            Article.published_at,
            Article.created_at,
        ).where(Article.status == "published")

        if categories:
            art_stmt = art_stmt.where(Article.category.in_(categories))
        if like_pat:
            art_stmt = art_stmt.where(
                or_(
                    Article.title.ilike(like_pat, escape="\\"),
                    Article.summary.ilike(like_pat, escape="\\"),
                    Article.category.ilike(like_pat, escape="\\"),
                )
            )
        art_stmt = art_stmt.order_by(
            desc(Article.published_at),
            desc(Article.created_at),
            desc(Article.id),
        ).limit(limit)

        art_rows = (await db.execute(art_stmt)).all()
        for row in art_rows:
            pub = _ensure_utc(row.published_at or row.created_at)
            cat = _clean_text(row.category, max_len=64) or "原创技术"
            entries.append(
                {
                    "kind": "article",
                    "item_id": int(row.id),
                    "title": row.title,
                    "link": f"{origin}/articles/{row.id}",
                    "guid": f"{origin}/articles/{row.id}",
                    "pub_dt": pub,
                    "category": cat,
                    "topic_tag": None,
                    "series_key": None,
                    "series_title": None,
                    "lesson_order": None,
                    "review_score": None,
                    "description": row.summary or row.title,
                    "tags": [t for t in ("原创长文", cat) if t],
                }
            )

    if params["include_hotspots"]:
        ht_stmt = select(
            HotTopic.id,
            HotTopic.title,
            HotTopic.summary,
            HotTopic.primary_category,
            HotTopic.topic_tag,
            HotTopic.series_key,
            HotTopic.series_title,
            HotTopic.lesson_order,
            HotTopic.review_score,
            HotTopic.published_at,
            HotTopic.created_at,
        ).where(HotTopic.status == "published")

        if params["curriculum_only"]:
            ht_stmt = ht_stmt.where(HotTopic.series_key.is_not(None), HotTopic.series_key != "")
        if series_keys:
            ht_stmt = ht_stmt.where(HotTopic.series_key.in_(series_keys))
        if categories:
            ht_stmt = ht_stmt.where(HotTopic.primary_category.in_(categories))
        if topic_tags:
            ht_stmt = ht_stmt.where(HotTopic.topic_tag.in_(topic_tags))
        if min_score is not None:
            ht_stmt = ht_stmt.where(
                HotTopic.review_score.is_not(None),
                HotTopic.review_score >= min_score,
            )
        if like_pat:
            ht_stmt = ht_stmt.where(
                or_(
                    HotTopic.title.ilike(like_pat, escape="\\"),
                    HotTopic.summary.ilike(like_pat, escape="\\"),
                    HotTopic.primary_category.ilike(like_pat, escape="\\"),
                    HotTopic.topic_tag.ilike(like_pat, escape="\\"),
                    HotTopic.series_title.ilike(like_pat, escape="\\"),
                )
            )

        ht_stmt = ht_stmt.order_by(
            desc(HotTopic.published_at),
            desc(HotTopic.created_at),
            desc(HotTopic.id),
        ).limit(limit)

        ht_rows = (await db.execute(ht_stmt)).all()
        for row in ht_rows:
            pub = _ensure_utc(row.published_at or row.created_at)
            cat = _clean_text(row.primary_category, max_len=64) or "AI 热点"
            ttag = _clean_text(row.topic_tag, max_len=40) or None
            skey = _clean_text(row.series_key, max_len=64) or None
            stitle = _clean_text(row.series_title, max_len=120) or None
            score = int(row.review_score) if row.review_score is not None else None
            tags_dedup: List[str] = []
            for candidate in (cat, ttag, stitle):
                if candidate and candidate not in tags_dedup:
                    tags_dedup.append(candidate)
            entries.append(
                {
                    "kind": "hotspot",
                    "item_id": int(row.id),
                    "title": row.title,
                    "link": f"{origin}/hotspots/{row.id}",
                    "guid": f"{origin}/hotspots/{row.id}",
                    "pub_dt": pub,
                    "category": cat,
                    "topic_tag": ttag,
                    "series_key": skey,
                    "series_title": stitle,
                    "lesson_order": int(row.lesson_order) if row.lesson_order is not None else None,
                    "review_score": score,
                    "description": row.summary or row.title,
                    "tags": tags_dedup,
                }
            )

    entries.sort(key=lambda item: (item["pub_dt"], item["item_id"]), reverse=True)
    return entries[:limit]


async def _render_custom_rss_feed(
    request: Request,
    db: AsyncSession,
    *,
    self_path: str,
    params: Dict[str, Any],
) -> Response:
    origin = _resolve_site_origin()
    scope = _feed_scope_digest(db, origin)
    cache_key = _custom_feed_cache_key("rss", self_path, params, scope=scope)
    cached = await cache_get_bytes(cache_key)
    if cached is not None:
        raw_bytes, etag = cached
        return _build_feed_response(
            request,
            raw_bytes,
            etag,
            media_type="application/rss+xml; charset=utf-8",
            cache_control=CUSTOM_FEED_CACHE_CONTROL,
            extra_headers={"X-Feed-Cache": "HIT"},
        )

    site_title, _site_desc = await _load_site_meta(db)
    entries = await _load_custom_feed_entries(db, origin, params)
    filter_summary = _describe_custom_filters(params)
    qs = _build_canonical_query_string(params)
    self_url = f"{origin}{self_path}" + (f"?{qs}" if qs else "")
    last_build = _rfc2822(entries[0]["pub_dt"] if entries else datetime.now(timezone.utc))

    lines: List[str] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
        "  <channel>",
        f"    <title>{_xml_text(f'{site_title} · 定制订阅（{filter_summary}）', max_len=240)}</title>",
        f"    <link>{_xml_text(origin)}/digest</link>",
        f"    <description>{_xml_text(f'高信噪比个性化技术订阅流：{filter_summary}', max_len=400)}</description>",
        "    <language>zh-CN</language>",
        f"    <lastBuildDate>{last_build}</lastBuildDate>",
        f'    <atom:link href="{_xml_attr(self_url)}" rel="self" type="application/rss+xml" />',
    ]

    for item in entries:
        badges: List[str] = []
        if item["kind"] == "article":
            badges.append("原创")
        if item["review_score"] is not None:
            badges.append(f"质量{item['review_score']}分")
        if item["series_title"]:
            order_part = f" 第{item['lesson_order']}讲" if item["lesson_order"] is not None else ""
            badges.append(f"专栏:{item['series_title']}{order_part}")
        desc_prefix = f"[{' · '.join(badges)}] " if badges else ""
        full_desc = f"{desc_prefix}{_clean_text(item['description'], max_len=520)}"

        lines.append("    <item>")
        lines.append(f"      <title>{_xml_text(item['title'], max_len=240)}</title>")
        lines.append(f"      <link>{_xml_text(item['link'])}</link>")
        lines.append(f'      <guid isPermaLink="true">{_xml_text(item["guid"])}</guid>')
        lines.append(f"      <pubDate>{_rfc2822(item['pub_dt'])}</pubDate>")
        for tag in item.get("tags") or []:
            lines.append(f"      <category>{_xml_text(tag, max_len=64)}</category>")
        lines.append(f"      <description>{_xml_text(full_desc, max_len=600)}</description>")
        lines.append("    </item>")

    lines.append("  </channel>")
    lines.append("</rss>")
    xml_bytes = ("\n".join(lines) + "\n").encode("utf-8")
    raw_bytes, etag = await cache_set_bytes(cache_key, xml_bytes, ttl=CUSTOM_FEED_CACHE_TTL)

    return _build_feed_response(
        request,
        raw_bytes,
        etag,
        media_type="application/rss+xml; charset=utf-8",
        cache_control=CUSTOM_FEED_CACHE_CONTROL,
        extra_headers={"X-Feed-Cache": "MISS"},
    )


async def _render_custom_json_feed(
    request: Request,
    db: AsyncSession,
    *,
    self_path: str,
    params: Dict[str, Any],
) -> Response:
    origin = _resolve_site_origin()
    scope = _feed_scope_digest(db, origin)
    cache_key = _custom_feed_cache_key("json", self_path, params, scope=scope)
    cached = await cache_get_bytes(cache_key)
    if cached is not None:
        raw_bytes, etag = cached
        return _build_feed_response(
            request,
            raw_bytes,
            etag,
            media_type="application/feed+json; charset=utf-8",
            cache_control=CUSTOM_FEED_CACHE_CONTROL,
            extra_headers={"X-Feed-Cache": "HIT"},
        )

    site_title, _site_desc = await _load_site_meta(db)
    entries = await _load_custom_feed_entries(db, origin, params)
    filter_summary = _describe_custom_filters(params)
    qs = _build_canonical_query_string(params)
    self_url = f"{origin}{self_path}" + (f"?{qs}" if qs else "")
    rss_url = f"{origin}/api/v1/feeds/custom.xml" + (f"?{qs}" if qs else "")
    json_url = f"{origin}/api/v1/feeds/custom.json" + (f"?{qs}" if qs else "")

    items: List[Dict[str, Any]] = []
    for item in entries:
        summary_text = _clean_text(item["description"], max_len=600)
        entry_obj: Dict[str, Any] = {
            "id": item["guid"],
            "url": item["link"],
            "title": _clean_text(item["title"], max_len=240),
            "summary": summary_text,
            "content_text": summary_text,
            "date_published": _rfc3339(item["pub_dt"]),
            "_devlog": {
                "kind": item["kind"],
                "item_id": item["item_id"],
                "category": item["category"],
                "topic_tag": item["topic_tag"],
                "review_score": item["review_score"],
                "series_key": item["series_key"],
                "series_title": item["series_title"],
                "lesson_order": item["lesson_order"],
            },
        }
        if item.get("tags"):
            entry_obj["tags"] = item["tags"]
        items.append(entry_obj)

    payload: Dict[str, Any] = {
        "version": "https://jsonfeed.org/version/1.1",
        "title": f"{site_title} · 定制订阅（{filter_summary}）",
        "home_page_url": f"{origin}/digest",
        "feed_url": self_url,
        "description": f"高信噪比个性化技术订阅流：{filter_summary}",
        "language": "zh-CN",
        "authors": [{"name": "千禧", "url": f"{origin}/"}],
        "items": items,
        "_devlog_meta": {
            "total_items": len(items),
            "filter_summary": filter_summary,
            "filters": params,
            "rss_url": rss_url,
            "json_url": json_url,
            "generated_at": _rfc3339(datetime.now(timezone.utc)),
        },
    }
    body_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    raw_bytes, etag = await cache_set_bytes(cache_key, body_bytes, ttl=CUSTOM_FEED_CACHE_TTL)

    return _build_feed_response(
        request,
        raw_bytes,
        etag,
        media_type="application/feed+json; charset=utf-8",
        cache_control=CUSTOM_FEED_CACHE_CONTROL,
        extra_headers={"X-Feed-Cache": "MISS"},
    )


@router.get("/feed/custom.xml")
async def get_custom_rss_feed(
    request: Request,
    include_originals: bool = Query(default=True, description="是否包含站长原创文章"),
    include_hotspots: bool = Query(default=True, description="是否包含 AI 论文与热点精读"),
    curriculum_only: bool = Query(default=False, description="热点部分是否仅限系统教学专栏"),
    categories: Optional[str] = Query(default=None, max_length=300, description="逗号分隔分类过滤"),
    topic_tag: Optional[str] = Query(default=None, max_length=240, description="逗号分隔主题标签过滤"),
    series_key: Optional[str] = Query(default=None, max_length=240, description="逗号分隔教学专栏键"),
    min_score: Optional[int] = Query(default=None, ge=0, le=100, description="热点最低反 Slop 质量分"),
    q: Optional[str] = Query(default=None, max_length=80, description="关键词过滤"),
    limit: int = Query(default=30, ge=1, le=100, description="返回条数上限（1-100）"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """个性化高信噪比定制 RSS 2.0 订阅源（120s 参数化缓存 + Weak ETag/304）。"""
    params = _build_custom_feed_params(
        include_originals=include_originals,
        include_hotspots=include_hotspots,
        curriculum_only=curriculum_only,
        categories=categories,
        topic_tag=topic_tag,
        series_key=series_key,
        min_score=min_score,
        q=q,
        limit=limit,
    )
    return await _render_custom_rss_feed(request, db, self_path="/feed/custom.xml", params=params)


@router.get("/api/v1/feeds/custom.xml")
async def get_custom_rss_feed_api_alias(
    request: Request,
    include_originals: bool = Query(default=True, description="是否包含站长原创文章"),
    include_hotspots: bool = Query(default=True, description="是否包含 AI 论文与热点精读"),
    curriculum_only: bool = Query(default=False, description="热点部分是否仅限系统教学专栏"),
    categories: Optional[str] = Query(default=None, max_length=300, description="逗号分隔分类过滤"),
    topic_tag: Optional[str] = Query(default=None, max_length=240, description="逗号分隔主题标签过滤"),
    series_key: Optional[str] = Query(default=None, max_length=240, description="逗号分隔教学专栏键"),
    min_score: Optional[int] = Query(default=None, ge=0, le=100, description="热点最低反 Slop 质量分"),
    q: Optional[str] = Query(default=None, max_length=80, description="关键词过滤"),
    limit: int = Query(default=30, ge=1, le=100, description="返回条数上限（1-100）"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """个性化定制 RSS 2.0 订阅源（/api/v1 代理友好别名，120s 参数化缓存 + Weak ETag/304）。"""
    params = _build_custom_feed_params(
        include_originals=include_originals,
        include_hotspots=include_hotspots,
        curriculum_only=curriculum_only,
        categories=categories,
        topic_tag=topic_tag,
        series_key=series_key,
        min_score=min_score,
        q=q,
        limit=limit,
    )
    return await _render_custom_rss_feed(request, db, self_path="/api/v1/feeds/custom.xml", params=params)


@router.get("/feed/custom.json")
async def get_custom_json_feed(
    request: Request,
    include_originals: bool = Query(default=True, description="是否包含站长原创文章"),
    include_hotspots: bool = Query(default=True, description="是否包含 AI 论文与热点精读"),
    curriculum_only: bool = Query(default=False, description="热点部分是否仅限系统教学专栏"),
    categories: Optional[str] = Query(default=None, max_length=300, description="逗号分隔分类过滤"),
    topic_tag: Optional[str] = Query(default=None, max_length=240, description="逗号分隔主题标签过滤"),
    series_key: Optional[str] = Query(default=None, max_length=240, description="逗号分隔教学专栏键"),
    min_score: Optional[int] = Query(default=None, ge=0, le=100, description="热点最低反 Slop 质量分"),
    q: Optional[str] = Query(default=None, max_length=80, description="关键词过滤"),
    limit: int = Query(default=30, ge=1, le=100, description="返回条数上限（1-100）"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """个性化高信噪比定制 JSON Feed 1.1 订阅源（120s 参数化缓存 + Weak ETag/304）。"""
    params = _build_custom_feed_params(
        include_originals=include_originals,
        include_hotspots=include_hotspots,
        curriculum_only=curriculum_only,
        categories=categories,
        topic_tag=topic_tag,
        series_key=series_key,
        min_score=min_score,
        q=q,
        limit=limit,
    )
    return await _render_custom_json_feed(request, db, self_path="/feed/custom.json", params=params)


@router.get("/api/v1/feeds/custom.json")
async def get_custom_json_feed_api_alias(
    request: Request,
    include_originals: bool = Query(default=True, description="是否包含站长原创文章"),
    include_hotspots: bool = Query(default=True, description="是否包含 AI 论文与热点精读"),
    curriculum_only: bool = Query(default=False, description="热点部分是否仅限系统教学专栏"),
    categories: Optional[str] = Query(default=None, max_length=300, description="逗号分隔分类过滤"),
    topic_tag: Optional[str] = Query(default=None, max_length=240, description="逗号分隔主题标签过滤"),
    series_key: Optional[str] = Query(default=None, max_length=240, description="逗号分隔教学专栏键"),
    min_score: Optional[int] = Query(default=None, ge=0, le=100, description="热点最低反 Slop 质量分"),
    q: Optional[str] = Query(default=None, max_length=80, description="关键词过滤"),
    limit: int = Query(default=30, ge=1, le=100, description="返回条数上限（1-100）"),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """个性化定制 JSON Feed 1.1 订阅源（/api/v1 代理友好别名，120s 参数化缓存 + Weak ETag/304）。"""
    params = _build_custom_feed_params(
        include_originals=include_originals,
        include_hotspots=include_hotspots,
        curriculum_only=curriculum_only,
        categories=categories,
        topic_tag=topic_tag,
        series_key=series_key,
        min_score=min_score,
        q=q,
        limit=limit,
    )
    return await _render_custom_json_feed(request, db, self_path="/api/v1/feeds/custom.json", params=params)


@router.get("/sitemap.xml")
async def get_sitemap(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """全量 XML Sitemap（核心栏目 + 全部已发布文章 + 全部已发布热点 + 全部已批准提示词 + 公开论坛主题，带字节缓存 + Weak ETag/304）。"""
    origin = _resolve_site_origin()
    scope = _feed_scope_digest(db, origin)
    cache_key = f"feeds:v1:sitemap:{scope}"
    cached = await cache_get_bytes(cache_key)
    if cached is not None:
        return _build_feed_response(
            request,
            cached[0],
            cached[1],
            media_type="application/xml; charset=utf-8",
            cache_control=FEED_CACHE_CONTROL,
        )

    today_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    core_pages = [
        ("/", "daily", "1.0"),
        ("/articles", "daily", "0.9"),
        ("/hotspots", "hourly", "0.9"),
        ("/constellation", "daily", "0.8"),
        ("/lab", "weekly", "0.8"),
        ("/observatory", "daily", "0.7"),
        ("/compare", "daily", "0.8"),
        ("/deck", "daily", "0.8"),
        ("/digest", "weekly", "0.8"),
        ("/radar", "daily", "0.8"),
        ("/deconstruct", "weekly", "0.8"),
        ("/glossary", "weekly", "0.8"),
        ("/benchmarks", "daily", "0.8"),
        ("/roadmaps", "weekly", "0.8"),
        ("/studio", "weekly", "0.8"),
        ("/papers", "daily", "0.8"),
        ("/calculators", "weekly", "0.8"),
        ("/collections", "weekly", "0.8"),
        ("/workspace", "daily", "0.8"),
        ("/inspector", "weekly", "0.8"),
        ("/briefings", "weekly", "0.8"),
        ("/about", "monthly", "0.7"),
        ("/aihot", "hourly", "0.8"),
        ("/ai-daily", "hourly", "0.7"),
        ("/ai-weekly", "daily", "0.7"),
        ("/leaderboard", "daily", "0.7"),
        ("/ai-resets", "hourly", "0.6"),
        ("/prompts", "weekly", "0.8"),
        ("/forum", "daily", "0.7"),
        ("/archives", "weekly", "0.6"),
    ]

    articles = (
        await db.execute(
            select(Article.id, Article.updated_at, Article.published_at, Article.created_at)
            .where(Article.status == "published")
            .order_by(desc(Article.published_at), desc(Article.created_at), desc(Article.id))
        )
    ).all()

    # 全量收录所有已发布热点（解除 1,000 条截断）
    hotspots = (
        await db.execute(
            select(HotTopic.id, HotTopic.updated_at, HotTopic.published_at, HotTopic.created_at)
            .where(HotTopic.status == "published")
            .order_by(desc(HotTopic.published_at), desc(HotTopic.created_at), desc(HotTopic.id))
        )
    ).all()

    # 全量收录所有已批准提示词详情页 /prompts/:id
    prompts = (
        await db.execute(
            select(Prompt.id, Prompt.updated_at, Prompt.created_at)
            .where(Prompt.status == "approved")
            .order_by(desc(Prompt.use_count), desc(Prompt.created_at), desc(Prompt.id))
        )
    ).all()

    threads = (
        await db.execute(
            select(
                ForumThread.id,
                ForumThread.updated_at,
                ForumThread.last_post_at,
                ForumThread.created_at,
            )
            .where(ForumThread.status == "approved", ForumThread.is_hidden == False)
            .order_by(desc(ForumThread.last_post_at), desc(ForumThread.created_at), desc(ForumThread.id))
        )
    ).all()

    lines: List[str] = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]

    for path, changefreq, priority in core_pages:
        loc = f"{origin}{path}" if path != "/" else f"{origin}/"
        lines.append("  <url>")
        lines.append(f"    <loc>{_xml_text(loc)}</loc>")
        lines.append(f"    <lastmod>{today_iso}</lastmod>")
        lines.append(f"    <changefreq>{changefreq}</changefreq>")
        lines.append(f"    <priority>{priority}</priority>")
        lines.append("  </url>")

    for row in articles:
        lastmod = _iso_date(row.updated_at or row.published_at or row.created_at)
        lines.append("  <url>")
        lines.append(f"    <loc>{_xml_text(f'{origin}/articles/{row.id}')}</loc>")
        lines.append(f"    <lastmod>{lastmod}</lastmod>")
        lines.append("    <changefreq>weekly</changefreq>")
        lines.append("    <priority>0.8</priority>")
        lines.append("  </url>")

    for row in hotspots:
        lastmod = _iso_date(row.updated_at or row.published_at or row.created_at)
        lines.append("  <url>")
        lines.append(f"    <loc>{_xml_text(f'{origin}/hotspots/{row.id}')}</loc>")
        lines.append(f"    <lastmod>{lastmod}</lastmod>")
        lines.append("    <changefreq>weekly</changefreq>")
        lines.append("    <priority>0.7</priority>")
        lines.append("  </url>")

    for row in prompts:
        lastmod = _iso_date(row.updated_at or row.created_at)
        lines.append("  <url>")
        lines.append(f"    <loc>{_xml_text(f'{origin}/prompts/{row.id}')}</loc>")
        lines.append(f"    <lastmod>{lastmod}</lastmod>")
        lines.append("    <changefreq>weekly</changefreq>")
        lines.append("    <priority>0.6</priority>")
        lines.append("  </url>")

    for row in threads:
        lastmod = _iso_date(row.last_post_at or row.updated_at or row.created_at)
        lines.append("  <url>")
        lines.append(f"    <loc>{_xml_text(f'{origin}/forum/threads/{row.id}')}</loc>")
        lines.append(f"    <lastmod>{lastmod}</lastmod>")
        lines.append("    <changefreq>weekly</changefreq>")
        lines.append("    <priority>0.5</priority>")
        lines.append("  </url>")

    lines.append("</urlset>")
    xml_bytes = ("\n".join(lines) + "\n").encode("utf-8")
    raw_bytes, etag = await cache_set_bytes(cache_key, xml_bytes, ttl=FEED_CACHE_TTL)

    return _build_feed_response(
        request,
        raw_bytes,
        etag,
        media_type="application/xml; charset=utf-8",
        cache_control=FEED_CACHE_CONTROL,
    )


@router.get("/llms.txt")
async def get_llms_txt(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """面向 LLM / AI Agent 的结构化站点索引（原创精选 + 5 条 AI 教学专栏 + 精选提示词库 + 最新热点，带字节缓存 + Weak ETag/304）。"""
    origin = _resolve_site_origin()
    scope = _feed_scope_digest(db, origin)
    cache_key = f"feeds:v1:llms:{scope}"
    cached = await cache_get_bytes(cache_key)
    if cached is not None:
        return _build_feed_response(
            request,
            cached[0],
            cached[1],
            media_type="text/markdown; charset=utf-8",
            cache_control=FEED_CACHE_CONTROL,
        )

    site_title, site_desc = await _load_site_meta(db)

    articles = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.summary,
                Article.category,
                Article.is_pinned,
                Article.published_at,
                Article.created_at,
            )
            .where(Article.status == "published")
            .order_by(
                desc(Article.is_pinned),
                desc(Article.published_at),
                desc(Article.created_at),
                desc(Article.id),
            )
            .limit(20)
        )
    ).all()

    hotspots = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.summary,
                HotTopic.primary_category,
                HotTopic.published_at,
                HotTopic.created_at,
            )
            .where(HotTopic.status == "published")
            .order_by(desc(HotTopic.published_at), desc(HotTopic.created_at), desc(HotTopic.id))
            .limit(15)
        )
    ).all()

    prompts = (
        await db.execute(
            select(
                Prompt.id,
                Prompt.title,
                Prompt.description,
                Prompt.category,
                Prompt.use_count,
                Prompt.like_count,
            )
            .where(Prompt.status == "approved")
            .order_by(desc(Prompt.use_count), desc(Prompt.like_count), desc(Prompt.id))
            .limit(20)
        )
    ).all()

    # 统计 5 条 AI 教学专栏的已发布讲次
    series_count_rows = (
        await db.execute(
            select(HotTopic.series_key, func.count(HotTopic.id))
            .where(
                HotTopic.status == "published",
                HotTopic.series_key.is_not(None),
                HotTopic.series_key != "",
            )
            .group_by(HotTopic.series_key)
        )
    ).all()
    series_published_map = {str(k): int(c or 0) for k, c in series_count_rows if k}

    forum_threads = (
        await db.execute(
            select(
                ForumThread.id,
                ForumThread.title,
                ForumThread.reply_count,
                ForumThread.is_solved,
                ForumThread.last_post_at,
                ForumThread.created_at,
            )
            .where(ForumThread.status == "approved", ForumThread.is_hidden == False)
            .order_by(desc(ForumThread.last_post_at), desc(ForumThread.created_at), desc(ForumThread.id))
            .limit(20)
        )
    ).all()

    try:
        from ...services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS
    except Exception:
        CURRICULUM_TRACKS = []

    lines: List[str] = [
        f"# {site_title}",
        "",
        f"> {site_desc}",
        "",
        "## Core Pages",
        f"- [Home]({origin}/): 站点首页与精选内容入口",
        f"- [Articles]({origin}/articles): 站长原创技术文章、机器学习与工程实践",
        f"- [AI Hotspots]({origin}/hotspots): 每日 AI 论文深度精读、技术热点与 5 条系统教学专栏",
        f"- [Neural Knowledge Constellation]({origin}/constellation): 全站神经知识星图与 5 条 AI 教学专栏 56 讲学习路径",
        f"- [Algorithm & Memory Lab]({origin}/lab): 浏览器端交互实验沙箱（Muon / GRPO / FlashAttention / KV-Cache / Pyodide）",
        f"- [AI Engineering Observatory]({origin}/observatory): Agentic-SAG2 只读超图指标、反 Slop 质量分布与开放协议遥测",
        f"- [Tech & Paper Battle]({origin}/compare): 站内深度论文与架构双栏横评对比台",
        f"- [Knowledge SRS Deck]({origin}/deck): 间隔重复知识闪卡与 SRS 主动回忆复习台",
        f"- [Custom Geek Digest]({origin}/digest): 个性化高信噪比 AI 订阅流定制台（按分类/标签/专栏/质量分生成专属 RSS、JSON Feed 与 OPML 订阅包）",
        f"- [AI Tech Radar & Timeline]({origin}/radar): AI 技术雷达与大模型演进时间线（四象限技术成熟度与关键里程碑）",
        f"- [Paper Deconstructor & Anti-Slop Critic]({origin}/deconstruct): 论文深度拆解与反 Slop 质量体检台（SSE 流式审稿）",
        f"- [Core AI Tech Glossary]({origin}/glossary): AI 核心概念词典（公式、直觉解释与站内延伸阅读双向索引）",
        f"- [Model Pareto & GPU Arena]({origin}/benchmarks): 2026 大模型性能/成本帕累托前沿榜与本地 GPU 显存匹配器",
        f"- [6 AI Research Roadmaps]({origin}/roadmaps): 六大跨语料通关研究路线图（原创长文 × 56 讲教学专栏融合技能树 + .ics 日历课表导出）",
        f"- [Diagram & Formula Studio]({origin}/studio): 科研架构图与数学公式实时工坊（Mermaid SVG/2×PNG 导出与 KaTeX 推导板）",
        f"- [Paper Explorer & Code Hub]({origin}/papers): arXiv 论文脉冲与开源代码探索库（多维筛选、速览与直达精读）",
        f"- [AI Systems Calculators]({origin}/calculators): 大模型显存/算力/吞吐/KV-Cache 与量化工程计算器套件",
        f"- [Series Collections Bookshelf]({origin}/collections): 体系化技术专著书架与专题长文合集",
        f"- [Personal Research Workspace]({origin}/workspace): 个人科研工作台（阅读记录、书签收藏、论文批注与学习进度看板）",
        f"- [LLM Internals Inspector]({origin}/inspector): LLM 内部机制显微镜（Token 分词、注意力权重、RoPE 与采样参数实时可视化）",
        f"- [AI Engineering Weekly Briefings]({origin}/briefings): AI 工程精读周刊（每周深度精选归档、核心论文脉络与工程洞察）",
        f"- [About & System Architecture]({origin}/about): 关于 DevLog 与系统架构白皮书（站长自述、设计哲学与 SAG2 只读架构）",
        f"- [AI Intelligence Hub]({origin}/aihot): AIHOT 精选动态流、48h 热点榜、主题追踪、日报周报、模型榜与额度重置监控",
        f"- [Prompts]({origin}/prompts): 精选 AI 提示词工作台与 A/B 竞技场（变量填槽、双路流式盲测、实时 Diff 与 SDK 代码生成）",
        f"- [Forum]({origin}/forum): 技术社区讨论与问答",
        f"- [Archives]({origin}/archives): 全站知识档案馆与时间轴",
        "",
        "## Feeds & Public APIs",
        f"- [RSS 2.0 Feed]({origin}/feed.xml): 最新已发布文章与 AI 热点订阅源（别名 `{origin}/rss.xml`）",
        f"- [Atom 1.0 Feed]({origin}/atom.xml): RFC 4287 标准 Atom 订阅源",
        f"- [JSON Feed 1.1]({origin}/feed.json): 结构化 JSON Feed 1.1 订阅源",
        f"- [Custom RSS 2.0 Feed]({origin}/feed/custom.xml): 个性化过滤 RSS 2.0（同源 API 别名 `{origin}/api/v1/feeds/custom.xml`，支持 `include_originals`、`include_hotspots`、`curriculum_only`、`series_key`、`categories`、`topic_tag`、`min_score`、`q`、`limit`，120s 参数化缓存）",
        f"- [Custom JSON Feed 1.1]({origin}/feed/custom.json): 个性化过滤 JSON Feed 1.1（同源 API 别名 `{origin}/api/v1/feeds/custom.json`，支持同上筛选参数并返回 `_devlog` 质量分/专栏扩展元数据）",
        f"- [XML Sitemap]({origin}/sitemap.xml): 全量站点地图（含全部原创文章、热点精读、提示词、公开论坛主题与交互实验页）",
        f"- [Unified Search API]({origin}/api/v1/search?q=RAG): 全站只读 FTS5 BM25 统一检索 API",
        f"- [Knowledge Graph API]({origin}/api/v1/stats/knowledge-graph): 全站知识图谱与教学专栏拓扑 JSON",
        f"- [Observatory Telemetry API]({origin}/api/v1/stats/observatory): Agentic-SAG2 与反 Slop 内容质量遥测 JSON",
        f"- [Health Check API]({origin}/api/v1/health): 轻量级服务健康状态探针",
        f"- [Articles API]({origin}/api/v1/articles): 公开文章列表 JSON（支持 `search`、`category`、`page`、`page_size`）",
        f"- [Hotspots API]({origin}/api/v1/hotspots): 公开 AI 热点列表 JSON（支持 `q`、`category`、`topic_tag`、`series_key`）",
        f"- [Learning Paths API]({origin}/api/v1/hotspots/paths): 5 条 AI 教学专栏与讲次进度 JSON",
        f"- [Benchmarks Matrix API]({origin}/api/v1/benchmarks/matrix): 2026 主流大模型规格、帕累托基准与站内解读关联 JSON（120s 缓存 + ETag）",
        f"- [Research Roadmaps API]({origin}/api/v1/roadmaps/tracks): 六大跨语料通关路线图（原创深文 × 教学专栏依赖树）JSON（120s 缓存 + ETag）",
        f"- [Paper Explorer API]({origin}/api/v1/papers/explorer): arXiv 论文脉冲与开源代码库聚合检索 JSON",
        f"- [Series Collections API]({origin}/api/v1/collections/bookshelf): 技术专著书架与专题合集目录 JSON",
        f"- [Weekly Briefings API]({origin}/api/v1/briefings/issues): AI 工程精读周刊往期与最新刊期 JSON 接口",
        f"- [Prompts API]({origin}/api/v1/prompts): 公开 Prompt 提示词库 JSON",
        f"- [Forum API]({origin}/api/v1/forum/threads): 公开社区主题列表 JSON",
        f"- [AIHOT Feed Snapshot]({origin}/data/ai-feed.json): 静态化 AIHOT 精选/全量动态 JSON",
        f"- [AIHOT Hot Stories Snapshot]({origin}/data/ai-hot-stories.json): 48h 热点榜与事件时间线 JSON",
        f"- [AIHOT Topics Snapshot]({origin}/data/ai-topics.json): 公司与技术方向主题聚合 JSON",
        "",
        "## AI Learning Paths (5 Curriculum Tracks)",
    ]

    if CURRICULUM_TRACKS:
        for track in CURRICULUM_TRACKS:
            skey = str(track.get("series_key") or "").strip()
            stitle = _clean_text(track.get("series_title") or track.get("title") or skey)
            subtitle = _clean_text(track.get("subtitle") or track.get("description"), max_len=140).replace("\n", " ")
            total_lessons = int(track.get("total_lessons") or len(track.get("lessons") or []))
            pub_lessons = series_published_map.get(skey, 0)
            diff = _clean_text(track.get("difficulty_range") or track.get("difficulty_level"))
            meta = f"（已发布 {pub_lessons}/{total_lessons} 讲" + (f" · {diff}" if diff else "") + "）"
            suffix = f": {subtitle}" if subtitle else ""
            lines.append(f"- [{stitle}]({origin}/hotspots?series_key={skey}) {meta}{suffix}")
    else:
        lines.append(f"- [全部 AI 系统教学专栏]({origin}/hotspots?curriculum_only=true)")

    lines.append("")
    lines.append("## Featured & Latest Original Articles")

    if articles:
        for row in articles:
            date_str = _iso_date(row.published_at or row.created_at)
            cat = _clean_text(row.category)
            cat_prefix = f"[{cat}] " if cat else ""
            pin_prefix = "[置顶] " if row.is_pinned else ""
            summary = _clean_text(row.summary, max_len=140).replace("\n", " ")
            title = _clean_text(row.title).replace("\n", " ")
            suffix = f": {summary}" if summary else ""
            lines.append(f"- {pin_prefix}{cat_prefix}[{title}]({origin}/articles/{row.id}) ({date_str}){suffix}")
    else:
        lines.append("- (暂无已发布文章)")

    lines.append("")
    lines.append("## Curated Prompt Library")

    if prompts:
        for row in prompts:
            cat = _clean_text(row.category)
            cat_prefix = f"[{cat}] " if cat else ""
            title = _clean_text(row.title).replace("\n", " ")
            desc_str = _clean_text(row.description, max_len=140).replace("\n", " ")
            suffix = f": {desc_str}" if desc_str else ""
            lines.append(f"- {cat_prefix}[{title}]({origin}/prompts/{row.id}){suffix}")
    else:
        lines.append("- (暂无已批准提示词)")

    lines.append("")
    lines.append("## Latest AI Hotspots")

    if hotspots:
        for row in hotspots:
            date_str = _iso_date(row.published_at or row.created_at)
            cat = _clean_text(row.primary_category)
            cat_prefix = f"[{cat}] " if cat else ""
            summary = _clean_text(row.summary, max_len=140).replace("\n", " ")
            title = _clean_text(row.title).replace("\n", " ")
            suffix = f": {summary}" if summary else ""
            lines.append(f"- {cat_prefix}[{title}]({origin}/hotspots/{row.id}) ({date_str}){suffix}")
    else:
        lines.append("- (暂无已发布热点)")

    lines.append("")
    lines.append("## Public Forum Discussions")

    if forum_threads:
        for row in forum_threads:
            date_str = _iso_date(row.last_post_at or row.created_at)
            solved_prefix = "[已解决] " if row.is_solved else ""
            title = _clean_text(row.title).replace("\n", " ")
            replies = int(row.reply_count or 0)
            lines.append(f"- {solved_prefix}[{title}]({origin}/forum/threads/{row.id}) ({date_str}, {replies} 回复)")
    else:
        lines.append("- (暂无公开论坛讨论)")

    body_bytes = ("\n".join(lines) + "\n").encode("utf-8")
    raw_bytes, etag = await cache_set_bytes(cache_key, body_bytes, ttl=FEED_CACHE_TTL)
    return _build_feed_response(
        request,
        raw_bytes,
        etag,
        media_type="text/markdown; charset=utf-8",
        cache_control=FEED_CACHE_CONTROL,
    )
