"""开放订阅与 AI Agent 发现端点（根路径与 /api/v1/feeds 别名挂载）

- GET /feed.xml                 —— RSS 2.0（最新 30 篇已发布文章 + 30 篇已发布热点按发布时间降序合并）
- GET /rss.xml                  —— RSS 2.0 别名直出（消除软 404）
- GET /atom.xml                 —— Atom 1.0 订阅源（RFC 4287，消除软 404）
- GET /feed.json                —— JSON Feed 1.1（https://jsonfeed.org/version/1.1）
- GET /feed/custom.xml          —— 个性化定制 RSS 2.0（别名 /api/v1/feeds/custom.xml）
- GET /feed/custom.json         —— 个性化定制 JSON Feed 1.1（别名 /api/v1/feeds/custom.json）
- GET /sitemap.xml              —— 全量 XML Sitemap（核心栏目 + 全部已发布文章 + 全部已发布热点 + 全部已批准提示词 + 公开论坛主题）
- GET /llms.txt                 —— 面向 AI Agent 的结构化站点索引（原创精选 + 20 条 AI 系统教学专栏 / 236 讲 + 提示词库 + 最新热点）
- GET /llms-full.txt            —— 2026 AI-Native 全量结构化知识语料（别名 /api/v1/feeds/llms-full.txt，纯标量投影 + Weak ETag/304）
- GET /api/v1/feeds/ai-manifest.json —— 面向科研 Agent / MCP 客户端的只读平台能力清单 JSON（Weak ETag/304）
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
from ...models.hot_topic import HotTopic, HotTopicSource
from ...models.prompt import Prompt
from ...models.settings import SiteSetting

router = APIRouter(tags=["Open Feeds"])

FEED_CACHE_TTL = 300
FEED_CACHE_CONTROL = f"public, max-age={FEED_CACHE_TTL}, s-maxage=600"
LLMS_FULL_CACHE_TTL = 300
LLMS_FULL_CACHE_CONTROL = f"public, max-age={LLMS_FULL_CACHE_TTL}, s-maxage=600, stale-while-revalidate=1800"
CUSTOM_FEED_CACHE_TTL = 120
CUSTOM_FEED_CACHE_CONTROL = f"public, max-age={CUSTOM_FEED_CACHE_TTL}, s-maxage={CUSTOM_FEED_CACHE_TTL}"
DEFAULT_SITE_ORIGIN = "https://blog.qianxi7988.me"
LLMS_FULL_TOP_HOTSPOTS_LIMIT = 120
LLMS_FULL_TOP_PROMPTS_LIMIT = 40
# XML 1.0 第五版非法字符集：C0 控制字符（保留 \t \n \r）、DEL、UTF-16 孤立代理项与非字符 \ufffe/\uffff
_XML_ILLEGAL_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff\ufffe\uffff]")
_XML_ATTR_WS_RE = re.compile(r"[\r\n\t]+")
_CUSTOM_FEED_MAX_CSV_ITEMS = 12
_CUSTOM_FEED_MAX_TOKEN_LEN = 48
_CUSTOM_FEED_MAX_QUERY_LEN = 80

# 16 大 Research OS 交互实验舱（严格对齐首页 4 分类 × 4 旗舰板块）
RESEARCH_OS_LABS: Tuple[Dict[str, str], ...] = (
    # ① 交互沙盒与计算 (4)
    {
        "key": "lab",
        "category": "交互沙盒与计算",
        "path": "/lab",
        "title": "算法与显存实验室",
        "description": "Muon / GRPO / FlashAttention / KV-Cache 浏览器端零负载实时仿真。",
    },
    {
        "key": "calculators",
        "category": "交互沙盒与计算",
        "path": "/calculators",
        "title": "系统与显存计算器",
        "description": "参数/激活显存、KV-Cache、训练算力与多卡吞吐带宽一站式估算。",
    },
    {
        "key": "inspector",
        "category": "交互沙盒与计算",
        "path": "/inspector",
        "title": "LLM 内部机制显微镜",
        "description": "Token 分词、注意力权重、RoPE 位置编码与采样参数实时可视化。",
    },
    {
        "key": "studio",
        "category": "交互沙盒与计算",
        "path": "/studio",
        "title": "架构图与公式工坊",
        "description": "10 套 AI 系统 Mermaid 架构图模板实时导出 SVG/2×PNG 与 KaTeX 推导板。",
    },
    # ② 论文评测与拆解 (4)
    {
        "key": "papers",
        "category": "论文评测与拆解",
        "path": "/papers",
        "title": "论文与代码探索器",
        "description": "聚合 arXiv 前沿论文脉冲与开源代码链接，按方向快速筛选并直达精读。",
    },
    {
        "key": "benchmarks",
        "category": "论文评测与拆解",
        "path": "/benchmarks",
        "title": "模型帕累托与显卡匹配",
        "description": "2026 主流大模型成本/性能帕累托前沿分析、AIHOT/Artificial Analysis/OpenRouter 实时榜单同步与本地 GPU 集群显存匹配器。",
    },
    {
        "key": "compare",
        "category": "论文评测与拆解",
        "path": "/compare",
        "title": "架构对决矩阵",
        "description": "主流大模型、注意力机制与推理框架多维横向 PK 对比。",
    },
    {
        "key": "deconstruct",
        "category": "论文评测与拆解",
        "path": "/deconstruct",
        "title": "论文拆解与反 Slop 体检",
        "description": "SSE 流式审稿诊断、核心公式与证据链结构化拆解体检台。",
    },
    # ③ 图谱雷达与专著 (4)
    {
        "key": "constellation",
        "category": "图谱雷达与专著",
        "path": "/constellation",
        "title": "神经知识星图",
        "description": "全站知识图谱拓扑与 20 条 AI 系统教学专栏 236 讲学习星轨打卡。",
    },
    {
        "key": "radar",
        "category": "图谱雷达与专著",
        "path": "/radar",
        "title": "AI 技术雷达与演进史",
        "description": "采纳/试验/评估/暂缓四象限雷达图与大模型关键演进时间线。",
    },
    {
        "key": "roadmaps",
        "category": "图谱雷达与专著",
        "path": "/roadmaps",
        "title": "六大通关路线图",
        "description": "融合原创深文与 20 条 AI 系统教学专栏（236 讲）的跨语料技能树，支持 .ics 日历课表导出。",
    },
    {
        "key": "collections",
        "category": "图谱雷达与专著",
        "path": "/collections",
        "title": "技术专著书架",
        "description": "将全站原创长文与系统专栏编排成可沉浸连读的技术专著与主题书架。",
    },
    # ④ 工作台与助记订阅 (4)
    {
        "key": "workspace",
        "category": "工作台与助记订阅",
        "path": "/workspace",
        "title": "个人科研工作台",
        "description": "统一管理书签收藏、论文批注、阅读历史与学习进度个人看板。",
    },
    {
        "key": "prompts",
        "category": "工作台与助记订阅",
        "path": "/prompts",
        "title": "Prompt A/B 竞技场",
        "description": "双路流式盲测、实时词级 Diff、本地 Fork 派生仓与多语言 SDK 代码生成。",
    },
    {
        "key": "deck",
        "category": "工作台与助记订阅",
        "path": "/deck",
        "title": "间隔重复闪卡",
        "description": "基于 SM-2 记忆曲线的 AI 核心概念主动回忆与本地复习卡组。",
    },
    {
        "key": "digest",
        "category": "工作台与助记订阅",
        "path": "/digest",
        "title": "定制 RSS 订阅",
        "description": "按主题、评分阈值与更新频率定制高信噪比专属 RSS / JSON 订阅源。",
    },
)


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
    """面向 LLM / AI Agent 的结构化站点索引（原创精选 + 20 条 AI 系统教学专栏 / 236 讲 + 精选提示词库 + 最新热点，带字节缓存 + Weak ETag/304）。"""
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

    # 统计全部 AI 教学专栏的已发布讲次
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

    curriculum_tracks = _load_curriculum_tracks()
    track_count = len(curriculum_tracks)
    total_planned_lessons = sum(
        int(t.get("total_lessons") or len(t.get("lessons") or []))
        for t in curriculum_tracks
    )

    lines: List[str] = [
        f"# {site_title}",
        "",
        f"> {site_desc}",
        f"> Full AI-Native Corpus & Machine Manifest: [llms-full.txt]({origin}/llms-full.txt) · [ai-manifest.json]({origin}/api/v1/feeds/ai-manifest.json)",
        "",
        "## Core Pages",
        f"- [Home]({origin}/): 站点首页与精选内容入口",
        f"- [Articles]({origin}/articles): 站长原创技术文章、机器学习与工程实践",
        f"- [AI Hotspots]({origin}/hotspots): 每日 AI 论文深度精读、技术热点与 {track_count} 条 AI 系统教学专栏（共 {total_planned_lessons} 讲）",
        f"- [Neural Knowledge Constellation]({origin}/constellation): 全站神经知识星图与 {track_count} 条 AI 系统教学专栏 {total_planned_lessons} 讲学习路径",
        f"- [Algorithm & Memory Lab]({origin}/lab): 浏览器端交互实验沙箱（Muon / GRPO / FlashAttention / KV-Cache / Pyodide）",
        f"- [AI Engineering Observatory]({origin}/observatory): Agentic-SAG2 只读超图指标、反 Slop 质量分布与开放协议遥测",
        f"- [Tech & Paper Battle]({origin}/compare): 站内深度论文与架构双栏横评对比台",
        f"- [Knowledge SRS Deck]({origin}/deck): 间隔重复知识闪卡与 SRS 主动回忆复习台",
        f"- [Custom Geek Digest]({origin}/digest): 个性化高信噪比 AI 订阅流定制台（按分类/标签/专栏/质量分生成专属 RSS、JSON Feed 与 OPML 订阅包）",
        f"- [AI Tech Radar & Timeline]({origin}/radar): AI 技术雷达与大模型演进时间线（四象限技术成熟度与关键里程碑）",
        f"- [Paper Deconstructor & Anti-Slop Critic]({origin}/deconstruct): 论文深度拆解与反 Slop 质量体检台（SSE 流式审稿）",
        f"- [Core AI Tech Glossary]({origin}/glossary): AI 核心概念词典（公式、直觉解释与站内延伸阅读双向索引）",
        f"- [Model Pareto & GPU Arena]({origin}/benchmarks): 2026 大模型性能/成本帕累托前沿榜（融合 AIHOT / Artificial Analysis / OpenRouter 实时基准同步）与本地 GPU 显存匹配器",
        f"- [6 AI Research Roadmaps]({origin}/roadmaps): 六大跨语料通关研究路线图（原创长文 × {track_count} 条专栏 {total_planned_lessons} 讲融合技能树 + .ics 日历课表导出）",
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
        f"- [LLMs Full Corpus]({origin}/llms-full.txt): 2026 AI-Native 全量结构化语料文本（同源 API 别名 `{origin}/api/v1/feeds/llms-full.txt`，含 16 大实验舱、全量原创、{track_count} 条专栏 {total_planned_lessons} 讲课纲、Top 120 高分论文精读与 Top 40 工程 Prompt 索引）",
        f"- [AI Agent Manifest JSON]({origin}/api/v1/feeds/ai-manifest.json): 面向科研 Agent 与 MCP 客户端的只读平台能力清单 JSON（语料实时计数、全公开只读接口 Schema 与零 PII 声明）",
        f"- [Unified Search API]({origin}/api/v1/search?q=RAG): 全站只读 FTS5 BM25 统一检索 API",
        f"- [Knowledge Graph API]({origin}/api/v1/stats/knowledge-graph): 全站知识图谱与教学专栏拓扑 JSON",
        f"- [Observatory Telemetry API]({origin}/api/v1/stats/observatory): Agentic-SAG2 与反 Slop 内容质量遥测 JSON",
        f"- [Health Check API]({origin}/api/v1/health): 轻量级服务健康状态探针",
        f"- [Articles API]({origin}/api/v1/articles): 公开文章列表 JSON（支持 `search`、`category`、`page`、`page_size`）",
        f"- [Hotspots API]({origin}/api/v1/hotspots): 公开 AI 热点列表 JSON（支持 `q`、`category`、`topic_tag`、`series_key`）",
        f"- [Learning Paths API]({origin}/api/v1/hotspots/paths): {track_count} 条 AI 系统教学专栏（共 {total_planned_lessons} 讲）与讲次进度 JSON",
        f"- [Benchmarks Matrix API]({origin}/api/v1/benchmarks/matrix): 2026 主流大模型规格、AIHOT/Artificial Analysis/OpenRouter 实时基准同步、帕累托前沿与站内解读关联 JSON（120s 缓存 + ETag）",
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
        f"## AI Learning Paths ({track_count} Curriculum Tracks · {total_planned_lessons} Planned Lectures)",
    ]

    if curriculum_tracks:
        for track in curriculum_tracks:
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


def _clean_inline(value: Optional[str], max_len: int = 0) -> str:
    """清洗文本并将换行折叠为空格，用于单行 Markdown / 协议输出。"""
    text = _clean_text(value, max_len=max_len)
    if not text:
        return ""
    return re.sub(r"\s+", " ", text).strip()


def _sanitize_http_url(url: Optional[str]) -> Optional[str]:
    """仅放行安全公开的 http/https 链接，拦截 curriculum:// 等内部合成协议。"""
    cleaned = _clean_inline(url, max_len=500)
    if not cleaned:
        return None
    low = cleaned.lower()
    if low.startswith("https://") or low.startswith("http://"):
        return cleaned
    return None


def _extract_key_points(raw: Any, limit: int = 3) -> List[str]:
    """安全提取 HotTopic.key_points_json.points 前 N 条简洁结论要点。"""
    if raw is None or limit <= 0:
        return []
    obj = raw
    if isinstance(raw, str):
        try:
            obj = json.loads(raw)
        except Exception:
            text = _clean_inline(raw, max_len=200)
            return [text] if text else []

    candidates: List[Any] = []
    if isinstance(obj, list):
        candidates = obj
    elif isinstance(obj, dict):
        for key in ("points", "key_points", "items", "highlights", "takeaways"):
            val = obj.get(key)
            if isinstance(val, list):
                candidates = val
                break

    result: List[str] = []
    seen: set[str] = set()
    for item in candidates:
        if isinstance(item, dict):
            text = _clean_inline(
                str(item.get("text") or item.get("title") or item.get("point") or ""),
                max_len=200,
            )
        elif isinstance(item, (str, int, float)):
            text = _clean_inline(str(item), max_len=200)
        else:
            continue
        if text and text not in seen:
            seen.add(text)
            result.append(text)
            if len(result) >= limit:
                break
    return result


def _pick_primary_source_url(sources: List[Tuple[str, str]]) -> Optional[str]:
    """从候选来源列表中择优返回论文源链接（优先 arXiv / GitHub，其次最高分合法 HTTP 链接）。"""
    valid: List[str] = []
    for raw_url, _name in sources:
        safe_url = _sanitize_http_url(raw_url)
        if safe_url and safe_url not in valid:
            valid.append(safe_url)
    if not valid:
        return None
    for url in valid:
        if "arxiv.org/" in url.lower():
            return url
    for url in valid:
        if "github.com/" in url.lower():
            return url
    return valid[0]


def _load_curriculum_tracks() -> List[Dict[str, Any]]:
    try:
        from ...services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS
        return list(CURRICULUM_TRACKS)
    except Exception:
        return []


async def _render_llms_full_txt(request: Request, db: AsyncSession) -> Response:
    """构建 2026 AI-Native 全量结构化知识语料（llmstxt.org llms-full.txt 规范，纯标量投影 + Weak ETag/304）。"""
    origin = _resolve_site_origin()
    scope = _feed_scope_digest(db, origin)
    cache_key = f"feeds:v1:llms-full:{scope}"
    cached = await cache_get_bytes(cache_key)
    if cached is not None:
        return _build_feed_response(
            request,
            cached[0],
            cached[1],
            media_type="text/plain; charset=utf-8",
            cache_control=LLMS_FULL_CACHE_CONTROL,
        )

    site_title, site_desc = await _load_site_meta(db)
    curriculum_tracks = _load_curriculum_tracks()

    # 1. 全部已发布原创深文（纯标量投影，严禁读取 content_md / content_html 大字段）
    article_rows = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.summary,
                Article.category,
                Article.is_pinned,
                Article.read_time_minutes,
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
        )
    ).all()

    # 2. 全部 AI 教学专栏已发布讲次（纯标量投影，严禁读取 analysis_md）
    curriculum_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.summary,
                HotTopic.key_points_json,
                HotTopic.series_key,
                HotTopic.series_title,
                HotTopic.lesson_order,
                HotTopic.difficulty_level,
                HotTopic.review_score,
                HotTopic.published_at,
                HotTopic.created_at,
            )
            .where(
                HotTopic.status == "published",
                HotTopic.series_key.is_not(None),
                HotTopic.series_key != "",
            )
            .order_by(
                HotTopic.series_key.asc(),
                HotTopic.lesson_order.asc(),
                HotTopic.id.asc(),
            )
        )
    ).all()

    published_curriculum_map: Dict[Tuple[str, int], Any] = {}
    extra_curriculum_by_series: Dict[str, List[Any]] = {}
    known_track_keys = {str(t.get("series_key") or "").strip() for t in curriculum_tracks}
    for row in curriculum_rows:
        skey = _clean_inline(row.series_key)
        if not skey:
            continue
        if skey in known_track_keys and row.lesson_order is not None:
            published_curriculum_map[(skey, int(row.lesson_order))] = row
        else:
            extra_curriculum_by_series.setdefault(skey, []).append(row)

    # 3. 殿堂级高分 AI 前沿论文精读精选（Top 120 按 review_score DESC, id DESC，纯标量投影）
    top_hotspot_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.summary,
                HotTopic.key_points_json,
                HotTopic.review_score,
                HotTopic.primary_category,
                HotTopic.topic_tag,
                HotTopic.published_at,
                HotTopic.created_at,
            )
            .where(HotTopic.status == "published")
            .order_by(
                desc(func.coalesce(HotTopic.review_score, 0)),
                desc(HotTopic.id),
            )
            .limit(LLMS_FULL_TOP_HOTSPOTS_LIMIT)
        )
    ).all()

    # 批量获取 Top 120 论文精读的源链接（≤ 120 个 ID，安全远低于 SQLite 999 绑定上限）
    sources_by_topic: Dict[int, List[Tuple[str, str]]] = {}
    top_hotspot_ids = [int(r.id) for r in top_hotspot_rows]
    if top_hotspot_ids:
        src_rows = (
            await db.execute(
                select(
                    HotTopicSource.topic_id,
                    HotTopicSource.source_url,
                    HotTopicSource.source_name,
                )
                .where(HotTopicSource.topic_id.in_(top_hotspot_ids))
                .order_by(
                    HotTopicSource.topic_id.asc(),
                    desc(HotTopicSource.quality_score),
                    HotTopicSource.id.asc(),
                )
            )
        ).all()
        for sr in src_rows:
            sources_by_topic.setdefault(int(sr.topic_id), []).append(
                (str(sr.source_url or ""), str(sr.source_name or ""))
            )

    # 4. 精选工程 Prompt 模板索引（Top 40，严禁读取 content 大字段与 submitted_by）
    prompt_rows = (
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
            .limit(LLMS_FULL_TOP_PROMPTS_LIMIT)
        )
    ).all()

    # 5. 全库公开规模计数（轻量聚合）
    total_hotspots = int(
        (
            await db.execute(
                select(func.count(HotTopic.id)).where(HotTopic.status == "published")
            )
        ).scalar()
        or 0
    )
    total_prompts = int(
        (
            await db.execute(
                select(func.count(Prompt.id)).where(Prompt.status == "approved")
            )
        ).scalar()
        or 0
    )
    total_planned_lectures = sum(
        int(t.get("total_lessons") or len(t.get("lessons") or []))
        for t in curriculum_tracks
    )

    generated_iso = _rfc3339(datetime.now(timezone.utc))
    lines: List[str] = [
        f"# {site_title} — Full AI-Native Knowledge Corpus (llms-full.txt)",
        "",
        f"> {site_desc}",
        f"> Platform: DevLog v6 | Spec: llmstxt.org/llms-full.txt | Origin: {origin} | Generated: {generated_iso}",
        "> Privacy & Safety: 100% public read-only knowledge projection. Zero drafts, zero hidden content, zero PII.",
        f"> Companion Index & Machine Manifest: {origin}/llms.txt | {origin}/api/v1/feeds/ai-manifest.json",
        f"> Corpus Snapshot: {len(article_rows)} published original articles · {total_hotspots} published AI paper/hotspot deep dives · {len(curriculum_tracks)} curriculum tracks ({len(curriculum_rows)}/{total_planned_lectures} lectures published) · {total_prompts} approved prompt templates · {len(RESEARCH_OS_LABS)} interactive Research OS labs.",
        "",
        "## 1. Research OS Interactive Labs (16 Flagship Modules)",
        "",
        "| # | Category | Lab Module | URL | Description |",
        "|---|---|---|---|---|",
    ]

    for idx, lab in enumerate(RESEARCH_OS_LABS, start=1):
        lines.append(
            f"| {idx} | {lab['category']} | {lab['title']} | {origin}{lab['path']} | {lab['description']} |"
        )

    lines.extend(
        [
            "",
            "Companion Research Portals:",
            f"- AI Engineering Weekly Briefings: {origin}/briefings",
            f"- AI Engineering Observatory: {origin}/observatory",
            f"- Core AI Tech Glossary: {origin}/glossary",
            f"- About & System Architecture: {origin}/about",
            f"- AI Intelligence Hub (AIHOT): {origin}/aihot",
            f"- Public Tech Forum: {origin}/forum",
            f"- Full Archives Timeline: {origin}/archives",
            "",
            "## 2. Open Syndication & AI Discovery Protocols",
            "",
            f"- Concise LLM Index (`llms.txt`): {origin}/llms.txt",
            f"- Full AI-Native Corpus (`llms-full.txt`): {origin}/llms-full.txt (API alias: {origin}/api/v1/feeds/llms-full.txt)",
            f"- Machine-Readable Agent Manifest (`ai-manifest.json`): {origin}/api/v1/feeds/ai-manifest.json",
            f"- RSS 2.0 Feed: {origin}/feed.xml (alias: {origin}/rss.xml)",
            f"- Atom 1.0 Feed: {origin}/atom.xml",
            f"- JSON Feed 1.1: {origin}/feed.json",
            f"- Custom Filtered Feeds: {origin}/feed/custom.xml | {origin}/feed/custom.json (API aliases: /api/v1/feeds/custom.xml, /api/v1/feeds/custom.json)",
            f"- XML Sitemap: {origin}/sitemap.xml",
            f"- Unified Read-Only BM25 Search API: {origin}/api/v1/search?q=<keyword>",
            f"- Model Benchmarks & GPU Pareto API: {origin}/api/v1/benchmarks/matrix",
            f"- Research Roadmaps API: {origin}/api/v1/roadmaps/tracks",
            f"- Paper Explorer & Code Hub API: {origin}/api/v1/papers/explorer",
            f"- Series Collections Bookshelf API: {origin}/api/v1/collections/bookshelf",
            f"- Weekly Briefings API: {origin}/api/v1/briefings/issues",
            f"- Knowledge Graph Topology API: {origin}/api/v1/stats/knowledge-graph",
            f"- Engineering Observatory Telemetry API: {origin}/api/v1/stats/observatory",
            "",
            f"## 3. All Published Original Technical Articles ({len(article_rows)})",
            "",
        ]
    )

    if article_rows:
        for row in article_rows:
            title = _clean_inline(row.title, max_len=240)
            cat = _clean_inline(row.category, max_len=64) or "原创技术"
            date_str = _iso_date(row.published_at or row.created_at)
            pin_tag = "[置顶] " if row.is_pinned else ""
            read_tag = f" · {int(row.read_time_minutes)} min" if row.read_time_minutes else ""
            summary = _clean_inline(row.summary, max_len=360)
            lines.append(
                f"- {pin_tag}[{cat}] [{title}]({origin}/articles/{row.id}) ({date_str}{read_tag})"
            )
            if summary:
                lines.append(f"  Summary: {summary}")
    else:
        lines.append("- (No published original articles yet)")

    lines.extend(
        [
            "",
            f"## 4. {len(curriculum_tracks)} AI Systems Curriculum Tracks ({total_planned_lectures} Structured Lectures)",
            "",
        ]
    )

    if curriculum_tracks:
        for track in curriculum_tracks:
            skey = _clean_inline(track.get("series_key"))
            stitle = _clean_inline(track.get("series_title") or track.get("title") or skey)
            subtitle = _clean_inline(track.get("subtitle") or track.get("description"), max_len=220)
            diff_range = _clean_inline(track.get("difficulty_range"))
            lessons = list(track.get("lessons") or [])
            pub_count = sum(
                1 for les in lessons if (skey, int(les.get("lesson_order") or 0)) in published_curriculum_map
            )
            lines.append(
                f"### {stitle} (`{skey}` · {pub_count}/{len(lessons)} published"
                + (f" · {diff_range}" if diff_range else "")
                + ")"
            )
            lines.append(f"Track URL: {origin}/hotspots?series_key={skey}")
            if subtitle:
                lines.append(f"Overview: {subtitle}")
            for les in lessons:
                order_num = int(les.get("lesson_order") or 0)
                pub_row = published_curriculum_map.get((skey, order_num))
                if pub_row is not None:
                    l_title = _clean_inline(pub_row.title, max_len=240)
                    l_url = f"{origin}/hotspots/{pub_row.id}"
                    l_diff = _clean_inline(pub_row.difficulty_level or les.get("difficulty_level"))
                    l_score = f" · Score {int(pub_row.review_score)}" if pub_row.review_score is not None else ""
                    meta_bits = " · ".join(b for b in (l_diff,) if b)
                    meta_str = f" ({meta_bits}{l_score})" if (meta_bits or l_score) else ""
                    lines.append(f"- Lesson {order_num:02d}: [{l_title}]({l_url}){meta_str}")
                    kps = _extract_key_points(pub_row.key_points_json, limit=3)
                    l_summary = _clean_inline(pub_row.summary, max_len=280)
                    if l_summary:
                        lines.append(f"  Summary: {l_summary}")
                    if kps:
                        lines.append(f"  Key Takeaways: {' ; '.join(kps)}")
                    elif les.get("learning_goal"):
                        lines.append(f"  Learning Goal: {_clean_inline(les.get('learning_goal'), max_len=240)}")
                else:
                    l_title = _clean_inline(les.get("title"), max_len=240)
                    l_diff = _clean_inline(les.get("difficulty_level"))
                    l_goal = _clean_inline(les.get("learning_goal"), max_len=240)
                    diff_tag = f" ({l_diff})" if l_diff else ""
                    lines.append(f"- Lesson {order_num:02d} [Planned]: {l_title}{diff_tag}")
                    if l_goal:
                        lines.append(f"  Learning Goal: {l_goal}")
            lines.append("")
    else:
        lines.append("- (Curriculum catalog unavailable)")
        lines.append("")

    for extra_key, extra_rows in sorted(extra_curriculum_by_series.items()):
        extra_title = _clean_inline(extra_rows[0].series_title) or extra_key
        lines.append(f"### {extra_title} (`{extra_key}` · {len(extra_rows)} published)")
        lines.append(f"Track URL: {origin}/hotspots?series_key={extra_key}")
        for pub_row in extra_rows:
            l_title = _clean_inline(pub_row.title, max_len=240)
            order_prefix = f"Lesson {int(pub_row.lesson_order):02d}: " if pub_row.lesson_order is not None else ""
            lines.append(f"- {order_prefix}[{l_title}]({origin}/hotspots/{pub_row.id})")
            l_summary = _clean_inline(pub_row.summary, max_len=260)
            if l_summary:
                lines.append(f"  Summary: {l_summary}")
        lines.append("")

    lines.append(
        f"## 5. Hall of Fame: Top Scored AI Papers & Deep Dives (Top {len(top_hotspot_rows)})"
    )
    lines.append("")

    if top_hotspot_rows:
        for rank, row in enumerate(top_hotspot_rows, start=1):
            title = _clean_inline(row.title, max_len=240)
            cat = _clean_inline(row.primary_category, max_len=64) or "AI 热点"
            ttag = _clean_inline(row.topic_tag, max_len=40)
            date_str = _iso_date(row.published_at or row.created_at)
            score_str = f"Score {int(row.review_score)}/100" if row.review_score is not None else "Unscored"
            tag_part = f" · #{ttag}" if ttag else ""
            lines.append(
                f"{rank}. [{cat}{tag_part}] [{title}]({origin}/hotspots/{row.id}) | {score_str} | {date_str}"
            )
            summary = _clean_inline(row.summary, max_len=300)
            if summary:
                lines.append(f"   Summary: {summary}")
            kps = _extract_key_points(row.key_points_json, limit=3)
            if kps:
                lines.append(f"   30s Key Points: {' | '.join(kps)}")
            primary_src = _pick_primary_source_url(sources_by_topic.get(int(row.id), []))
            if primary_src:
                lines.append(f"   Source: {primary_src}")
    else:
        lines.append("- (No published AI hotspots yet)")

    lines.extend(
        [
            "",
            f"## 6. Curated Engineering Prompt Templates Index (Top {len(prompt_rows)})",
            "",
        ]
    )

    if prompt_rows:
        for row in prompt_rows:
            title = _clean_inline(row.title, max_len=160)
            cat = _clean_inline(row.category, max_len=40) or "Other"
            desc_str = _clean_inline(row.description, max_len=240)
            uses = int(row.use_count or 0)
            likes = int(row.like_count or 0)
            suffix = f": {desc_str}" if desc_str else ""
            lines.append(
                f"- [{cat}] [{title}]({origin}/prompts/{row.id}) (uses={uses}, likes={likes}){suffix}"
            )
    else:
        lines.append("- (No approved prompt templates yet)")

    body_bytes = ("\n".join(lines) + "\n").encode("utf-8")
    raw_bytes, etag = await cache_set_bytes(cache_key, body_bytes, ttl=LLMS_FULL_CACHE_TTL)
    return _build_feed_response(
        request,
        raw_bytes,
        etag,
        media_type="text/plain; charset=utf-8",
        cache_control=LLMS_FULL_CACHE_CONTROL,
    )


@router.get("/llms-full.txt")
async def get_llms_full_txt(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """2026 AI-Native 全量结构化语料协议端点（llmstxt.org 标准，纯标量投影 + Weak ETag/304）。"""
    return await _render_llms_full_txt(request, db)


@router.get("/api/v1/feeds/llms-full.txt")
async def get_llms_full_txt_api_alias(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """2026 AI-Native 全量结构化语料协议端点（/api/v1 代理友好别名，与 /llms-full.txt 共享版本化字节缓存）。"""
    return await _render_llms_full_txt(request, db)


@router.get("/api/v1/feeds/ai-manifest.json")
async def get_ai_manifest_json(request: Request, db: AsyncSession = Depends(get_db)) -> Response:
    """面向外部科研 Agent / MCP 客户端的只读机器可读平台能力清单 JSON（Weak ETag/304 + 零 PII）。"""
    origin = _resolve_site_origin()
    scope = _feed_scope_digest(db, origin)
    cache_key = f"feeds:v1:ai-manifest:{scope}"
    cached = await cache_get_bytes(cache_key)
    if cached is not None:
        return _build_feed_response(
            request,
            cached[0],
            cached[1],
            media_type="application/json; charset=utf-8",
            cache_control=LLMS_FULL_CACHE_CONTROL,
        )

    site_title, site_desc = await _load_site_meta(db)
    curriculum_tracks = _load_curriculum_tracks()

    # 仅执行轻量标量 COUNT 聚合，严禁扫描大正文与任何用户敏感列
    published_articles = int(
        (await db.execute(select(func.count(Article.id)).where(Article.status == "published"))).scalar() or 0
    )
    published_hotspots = int(
        (await db.execute(select(func.count(HotTopic.id)).where(HotTopic.status == "published"))).scalar() or 0
    )
    high_score_hotspots = int(
        (
            await db.execute(
                select(func.count(HotTopic.id)).where(
                    HotTopic.status == "published",
                    HotTopic.review_score.is_not(None),
                    HotTopic.review_score >= 85,
                )
            )
        ).scalar()
        or 0
    )
    approved_prompts = int(
        (await db.execute(select(func.count(Prompt.id)).where(Prompt.status == "approved"))).scalar() or 0
    )
    public_forum_threads = int(
        (
            await db.execute(
                select(func.count(ForumThread.id)).where(
                    ForumThread.status == "approved",
                    ForumThread.is_hidden == False,
                )
            )
        ).scalar()
        or 0
    )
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
    published_curriculum_lectures = sum(series_published_map.values())
    planned_curriculum_lectures = sum(
        int(t.get("total_lessons") or len(t.get("lessons") or []))
        for t in curriculum_tracks
    )

    tracks_manifest: List[Dict[str, Any]] = []
    for track in curriculum_tracks:
        skey = _clean_inline(track.get("series_key"))
        total_les = int(track.get("total_lessons") or len(track.get("lessons") or []))
        tracks_manifest.append(
            {
                "series_key": skey,
                "series_title": _clean_inline(track.get("series_title") or track.get("title") or skey),
                "subtitle": _clean_inline(track.get("subtitle"), max_len=180),
                "difficulty_range": _clean_inline(track.get("difficulty_range")),
                "total_lessons": total_les,
                "published_lessons": series_published_map.get(skey, 0),
                "url": f"{origin}/hotspots?series_key={skey}",
            }
        )

    endpoints_schema: List[Dict[str, Any]] = [
        {
            "id": "llms_txt",
            "method": "GET",
            "path": "/llms.txt",
            "url": f"{origin}/llms.txt",
            "category": "ai_discovery",
            "response_format": "text/markdown; charset=utf-8",
            "supports_etag_304": True,
            "description": "Concise llmstxt.org Markdown site index for AI agents.",
            "query_params": [],
        },
        {
            "id": "llms_full_txt",
            "method": "GET",
            "path": "/llms-full.txt",
            "url": f"{origin}/llms-full.txt",
            "alias_path": "/api/v1/feeds/llms-full.txt",
            "category": "ai_discovery",
            "response_format": "text/plain; charset=utf-8",
            "supports_etag_304": True,
            "description": (
                f"Full structured AI-native knowledge corpus (16 labs, all published originals, "
                f"{len(curriculum_tracks)} curriculum tracks / {planned_curriculum_lectures}-lecture syllabus, "
                f"top 120 scored paper deep dives with 30s key points & source links, top 40 prompt templates)."
            ),
            "query_params": [],
        },
        {
            "id": "ai_manifest",
            "method": "GET",
            "path": "/api/v1/feeds/ai-manifest.json",
            "url": f"{origin}/api/v1/feeds/ai-manifest.json",
            "category": "ai_discovery",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": True,
            "description": "Machine-readable platform capability manifest for research agents and MCP clients.",
            "query_params": [],
        },
        {
            "id": "unified_search",
            "method": "GET",
            "path": "/api/v1/search",
            "url": f"{origin}/api/v1/search",
            "category": "retrieval",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": False,
            "description": "Unified read-only SQLite FTS5 BM25 search across articles, hotspots, prompts, and public forum threads.",
            "query_params": [
                {"name": "q", "type": "string", "required": True, "description": "Search query keywords"},
                {"name": "types", "type": "string", "required": False, "description": "Comma-separated entity types: article,hotspot,prompt,forum"},
                {"name": "limit", "type": "integer", "required": False, "description": "Max results per type"},
            ],
        },
        {
            "id": "rss_feed",
            "method": "GET",
            "path": "/feed.xml",
            "url": f"{origin}/feed.xml",
            "alias_path": "/rss.xml",
            "category": "syndication",
            "response_format": "application/rss+xml; charset=utf-8",
            "supports_etag_304": True,
            "description": "RSS 2.0 feed of latest published articles and AI hotspots.",
            "query_params": [],
        },
        {
            "id": "atom_feed",
            "method": "GET",
            "path": "/atom.xml",
            "url": f"{origin}/atom.xml",
            "category": "syndication",
            "response_format": "application/atom+xml; charset=utf-8",
            "supports_etag_304": True,
            "description": "RFC 4287 Atom 1.0 feed of latest published content.",
            "query_params": [],
        },
        {
            "id": "json_feed",
            "method": "GET",
            "path": "/feed.json",
            "url": f"{origin}/feed.json",
            "category": "syndication",
            "response_format": "application/feed+json; charset=utf-8",
            "supports_etag_304": True,
            "description": "JSON Feed 1.1 structured feed.",
            "query_params": [],
        },
        {
            "id": "custom_json_feed",
            "method": "GET",
            "path": "/api/v1/feeds/custom.json",
            "url": f"{origin}/api/v1/feeds/custom.json",
            "alias_path": "/feed/custom.json",
            "category": "syndication",
            "response_format": "application/feed+json; charset=utf-8",
            "supports_etag_304": True,
            "description": "Parameterized high-signal custom JSON Feed 1.1 (also available as custom.xml).",
            "query_params": [
                {"name": "include_originals", "type": "boolean", "required": False, "description": "Include original articles"},
                {"name": "include_hotspots", "type": "boolean", "required": False, "description": "Include AI hotspots"},
                {"name": "curriculum_only", "type": "boolean", "required": False, "description": "Restrict hotspots to curriculum lectures"},
                {"name": "categories", "type": "string", "required": False, "description": "Comma-separated category filter"},
                {"name": "topic_tag", "type": "string", "required": False, "description": "Comma-separated topic tag filter"},
                {"name": "series_key", "type": "string", "required": False, "description": "Comma-separated curriculum track keys"},
                {"name": "min_score", "type": "integer", "required": False, "description": "Minimum anti-slop review score (0-100)"},
                {"name": "q", "type": "string", "required": False, "description": "Keyword filter"},
                {"name": "limit", "type": "integer", "required": False, "description": "Item limit (1-100)"},
            ],
        },
        {
            "id": "sitemap_xml",
            "method": "GET",
            "path": "/sitemap.xml",
            "url": f"{origin}/sitemap.xml",
            "category": "syndication",
            "response_format": "application/xml; charset=utf-8",
            "supports_etag_304": True,
            "description": "Complete XML Sitemap covering all core pages, published articles, hotspots, prompts, and public forum threads.",
            "query_params": [],
        },
        {
            "id": "benchmarks_matrix",
            "method": "GET",
            "path": "/api/v1/benchmarks/matrix",
            "url": f"{origin}/api/v1/benchmarks/matrix",
            "category": "rankings",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": True,
            "description": (
                "2026 LLM Pareto frontier benchmark matrix with live AIHOT / Artificial Analysis / OpenRouter "
                "benchmark sync and GPU VRAM compatibility data."
            ),
            "query_params": [
                {"name": "license", "type": "string", "required": False, "description": "Filter by license: all | open | closed"},
            ],
        },
        {
            "id": "roadmaps_tracks",
            "method": "GET",
            "path": "/api/v1/roadmaps/tracks",
            "url": f"{origin}/api/v1/roadmaps/tracks",
            "category": "curriculum",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": True,
            "description": "Six cross-corpus AI research roadmaps combining original essays and curriculum lectures.",
            "query_params": [],
        },
        {
            "id": "papers_explorer",
            "method": "GET",
            "path": "/api/v1/papers/explorer",
            "url": f"{origin}/api/v1/papers/explorer",
            "category": "research",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": True,
            "description": "Aggregated arXiv paper pulse, GitHub/HF code links, and scored deep dives.",
            "query_params": [
                {"name": "category", "type": "string", "required": False, "description": "Category filter"},
                {"name": "q", "type": "string", "required": False, "description": "Keyword search"},
            ],
        },
        {
            "id": "collections_bookshelf",
            "method": "GET",
            "path": "/api/v1/collections/bookshelf",
            "url": f"{origin}/api/v1/collections/bookshelf",
            "category": "research",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": True,
            "description": "Curated technical monograph series and multi-part reading collections.",
            "query_params": [],
        },
        {
            "id": "briefings_issues",
            "method": "GET",
            "path": "/api/v1/briefings/issues",
            "url": f"{origin}/api/v1/briefings/issues",
            "category": "research",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": True,
            "description": "Weekly AI engineering briefings archive and curated highlights.",
            "query_params": [],
        },
        {
            "id": "articles_list",
            "method": "GET",
            "path": "/api/v1/articles",
            "url": f"{origin}/api/v1/articles",
            "category": "corpus",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": False,
            "description": "Paginated list of published original technical articles.",
            "query_params": [
                {"name": "search", "type": "string", "required": False, "description": "Search keyword"},
                {"name": "category", "type": "string", "required": False, "description": "Category filter"},
                {"name": "page", "type": "integer", "required": False, "description": "Page number"},
                {"name": "page_size", "type": "integer", "required": False, "description": "Items per page"},
            ],
        },
        {
            "id": "hotspots_list",
            "method": "GET",
            "path": "/api/v1/hotspots",
            "url": f"{origin}/api/v1/hotspots",
            "category": "corpus",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": False,
            "description": "Paginated list of published AI paper analyses, hotspots, and curriculum lectures.",
            "query_params": [
                {"name": "q", "type": "string", "required": False, "description": "Search keyword"},
                {"name": "category", "type": "string", "required": False, "description": "Primary category"},
                {"name": "topic_tag", "type": "string", "required": False, "description": "Normalized topic tag"},
                {"name": "series_key", "type": "string", "required": False, "description": "Curriculum track key"},
            ],
        },
        {
            "id": "hotspots_paths",
            "method": "GET",
            "path": "/api/v1/hotspots/paths",
            "url": f"{origin}/api/v1/hotspots/paths",
            "category": "curriculum",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": False,
            "description": (
                f"{len(curriculum_tracks)} structured AI systems curriculum tracks "
                f"({planned_curriculum_lectures} planned lectures) with per-lecture progress."
            ),
            "query_params": [],
        },
        {
            "id": "prompts_list",
            "method": "GET",
            "path": "/api/v1/prompts",
            "url": f"{origin}/api/v1/prompts",
            "category": "corpus",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": False,
            "description": "Public library of approved engineering prompt templates.",
            "query_params": [
                {"name": "search", "type": "string", "required": False, "description": "Search keyword"},
                {"name": "category", "type": "string", "required": False, "description": "Prompt category"},
                {"name": "sort", "type": "string", "required": False, "description": "Sort order: popular | latest | likes"},
            ],
        },
        {
            "id": "knowledge_graph",
            "method": "GET",
            "path": "/api/v1/stats/knowledge-graph",
            "url": f"{origin}/api/v1/stats/knowledge-graph",
            "category": "telemetry",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": True,
            "description": "Site-wide neural knowledge graph topology and curriculum links.",
            "query_params": [],
        },
        {
            "id": "observatory_telemetry",
            "method": "GET",
            "path": "/api/v1/stats/observatory",
            "url": f"{origin}/api/v1/stats/observatory",
            "category": "telemetry",
            "response_format": "application/json; charset=utf-8",
            "supports_etag_304": True,
            "description": "Agentic-SAG2 read-only hypergraph metrics, anti-slop score histogram, and protocol telemetry.",
            "query_params": [],
        },
    ]

    payload: Dict[str, Any] = {
        "schema_version": "2026-01",
        "platform": {
            "name": site_title,
            "version": "DevLog v6",
            "description": site_desc,
            "origin": origin,
            "language": "zh-CN",
            "architecture": "FastAPI + SQLite WAL + Agentic-SAG2 Read-Only Corpus",
        },
        "privacy_and_safety": {
            "read_only": True,
            "pii_free": True,
            "auth_required": False,
            "draft_or_hidden_excluded": True,
            "statement": (
                "All endpoints exposed in this manifest are 100% public read-only projections "
                "with zero PII (no emails, IP addresses, credentials, or unpublished/hidden content)."
            ),
        },
        "corpus_stats": {
            "published_articles": published_articles,
            "published_hotspots": published_hotspots,
            "high_score_hotspots_85_plus": high_score_hotspots,
            "curriculum_tracks": len(curriculum_tracks),
            "curriculum_planned_lectures": planned_curriculum_lectures,
            "curriculum_published_lectures": published_curriculum_lectures,
            "approved_prompts": approved_prompts,
            "public_forum_threads": public_forum_threads,
            "research_os_labs": len(RESEARCH_OS_LABS),
        },
        "protocols": {
            "llms_txt": f"{origin}/llms.txt",
            "llms_full_txt": f"{origin}/llms-full.txt",
            "llms_full_api_alias": f"{origin}/api/v1/feeds/llms-full.txt",
            "ai_manifest": f"{origin}/api/v1/feeds/ai-manifest.json",
            "sitemap_xml": f"{origin}/sitemap.xml",
            "rss_xml": f"{origin}/feed.xml",
            "atom_xml": f"{origin}/atom.xml",
            "json_feed": f"{origin}/feed.json",
            "custom_rss_xml": f"{origin}/api/v1/feeds/custom.xml",
            "custom_json_feed": f"{origin}/api/v1/feeds/custom.json",
        },
        "research_os_labs": [
            {
                "key": lab["key"],
                "category": lab["category"],
                "title": lab["title"],
                "path": lab["path"],
                "url": f"{origin}{lab['path']}",
                "description": lab["description"],
            }
            for lab in RESEARCH_OS_LABS
        ],
        "curriculum_tracks": tracks_manifest,
        "endpoints": endpoints_schema,
        "generated_at": _rfc3339(datetime.now(timezone.utc)),
    }

    body_bytes = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    raw_bytes, etag = await cache_set_bytes(cache_key, body_bytes, ttl=LLMS_FULL_CACHE_TTL)
    return _build_feed_response(
        request,
        raw_bytes,
        etag,
        media_type="application/json; charset=utf-8",
        cache_control=LLMS_FULL_CACHE_CONTROL,
    )
