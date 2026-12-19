"""开放订阅与 AI Agent 发现端点（根路径挂载）

- GET /feed.xml     —— RSS 2.0（最新 30 篇已发布文章 + 30 篇已发布热点按发布时间降序合并）
- GET /rss.xml      —— RSS 2.0 别名直出（消除软 404）
- GET /atom.xml     —— Atom 1.0 订阅源（RFC 4287，消除软 404）
- GET /feed.json    —— JSON Feed 1.1（https://jsonfeed.org/version/1.1）
- GET /sitemap.xml  —— 全量 XML Sitemap（核心栏目 + 全部已发布文章 + 全部已发布热点 + 全部已批准提示词 + 公开论坛主题）
- GET /llms.txt     —— 面向 AI Agent 的结构化站点索引（原创精选 + 5 条 AI 教学专栏 + 提示词库 + 最新热点）
"""

from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from email.utils import format_datetime
from typing import Any, Dict, List, Optional
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, Response
from sqlalchemy import desc, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.config import settings
from ...core.database import get_db
from ...models.article import Article
from ...models.forum import ForumThread
from ...models.hot_topic import HotTopic
from ...models.prompt import Prompt
from ...models.settings import SiteSetting

router = APIRouter(tags=["Open Feeds"])

FEED_CACHE_CONTROL = "public, max-age=300, s-maxage=600"
DEFAULT_SITE_ORIGIN = "https://blog.qianxi7988.me"
_XML_ILLEGAL_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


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
    return xml_escape(_clean_text(value, max_len=max_len))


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


async def _render_rss_feed(db: AsyncSession, self_path: str = "/feed.xml") -> Response:
    origin = _resolve_site_origin()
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
        f'    <atom:link href="{_xml_text(origin)}{self_path}" rel="self" type="application/rss+xml" />',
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
    xml_body = "\n".join(lines) + "\n"

    return Response(
        content=xml_body.encode("utf-8"),
        media_type="application/rss+xml; charset=utf-8",
        headers={"Cache-Control": FEED_CACHE_CONTROL},
    )


@router.get("/feed.xml")
async def get_rss_feed(db: AsyncSession = Depends(get_db)) -> Response:
    """RSS 2.0 订阅源（合并最新 30 篇已发布文章 + 30 篇已发布热点）。"""
    return await _render_rss_feed(db, self_path="/feed.xml")


@router.get("/rss.xml")
async def get_rss_feed_alias(db: AsyncSession = Depends(get_db)) -> Response:
    """RSS 2.0 标准路径直出（消除软 404）。"""
    return await _render_rss_feed(db, self_path="/rss.xml")


@router.get("/atom.xml")
async def get_atom_feed(db: AsyncSession = Depends(get_db)) -> Response:
    """Atom 1.0 订阅源（RFC 4287，合并最新 30 篇已发布文章 + 30 篇已发布热点）。"""
    origin = _resolve_site_origin()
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
        f'  <link href="{_xml_text(origin)}/" rel="alternate" type="text/html" />',
        f'  <link href="{_xml_text(origin)}/atom.xml" rel="self" type="application/atom+xml" />',
        "  <author><name>千禧</name></author>",
    ]

    for item in entries:
        pub_iso = _rfc3339(item["pub_dt"])
        lines.append("  <entry>")
        lines.append(f"    <id>{_xml_text(item['guid'])}</id>")
        lines.append(f"    <title>{_xml_text(item['title'], max_len=240)}</title>")
        lines.append(f'    <link href="{_xml_text(item["link"])}" rel="alternate" type="text/html" />')
        lines.append(f"    <published>{pub_iso}</published>")
        lines.append(f"    <updated>{pub_iso}</updated>")
        if item.get("category"):
            lines.append(f'    <category term="{_xml_text(item["category"], max_len=64)}" />')
        lines.append(f"    <summary>{_xml_text(item['description'], max_len=600)}</summary>")
        lines.append("  </entry>")

    lines.append("</feed>")
    xml_body = "\n".join(lines) + "\n"

    return Response(
        content=xml_body.encode("utf-8"),
        media_type="application/atom+xml; charset=utf-8",
        headers={"Cache-Control": FEED_CACHE_CONTROL},
    )


@router.get("/feed.json")
async def get_json_feed(db: AsyncSession = Depends(get_db)) -> Response:
    """JSON Feed 1.1 订阅源（https://jsonfeed.org/version/1.1）。"""
    origin = _resolve_site_origin()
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
    return Response(
        content=body,
        media_type="application/feed+json; charset=utf-8",
        headers={"Cache-Control": FEED_CACHE_CONTROL},
    )


@router.get("/sitemap.xml")
async def get_sitemap(db: AsyncSession = Depends(get_db)) -> Response:
    """全量 XML Sitemap（核心栏目 + 全部已发布文章 + 全部已发布热点 + 全部已批准提示词 + 公开论坛主题）。"""
    origin = _resolve_site_origin()
    today_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    core_pages = [
        ("/", "daily", "1.0"),
        ("/articles", "daily", "0.9"),
        ("/hotspots", "hourly", "0.9"),
        ("/constellation", "daily", "0.8"),
        ("/lab", "weekly", "0.8"),
        ("/observatory", "daily", "0.7"),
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
    xml_body = "\n".join(lines) + "\n"

    return Response(
        content=xml_body.encode("utf-8"),
        media_type="application/xml; charset=utf-8",
        headers={"Cache-Control": FEED_CACHE_CONTROL},
    )


@router.get("/llms.txt")
async def get_llms_txt(db: AsyncSession = Depends(get_db)) -> Response:
    """面向 LLM / AI Agent 的结构化站点索引（原创精选 + 5 条 AI 教学专栏 + 精选提示词库 + 最新热点）。"""
    origin = _resolve_site_origin()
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
        f"- [AI Intelligence Hub]({origin}/aihot): AIHOT 精选动态流、48h 热点榜、主题追踪、日报周报、模型榜与额度重置监控",
        f"- [Prompts]({origin}/prompts): 精选 AI 提示词工作台与 A/B 竞技场（变量填槽、双路流式盲测、实时 Diff 与 SDK 代码生成）",
        f"- [Forum]({origin}/forum): 技术社区讨论与问答",
        f"- [Archives]({origin}/archives): 全站知识档案馆与时间轴",
        "",
        "## Feeds & Public APIs",
        f"- [RSS 2.0 Feed]({origin}/feed.xml): 最新已发布文章与 AI 热点订阅源（别名 `{origin}/rss.xml`）",
        f"- [Atom 1.0 Feed]({origin}/atom.xml): RFC 4287 标准 Atom 订阅源",
        f"- [JSON Feed 1.1]({origin}/feed.json): 结构化 JSON Feed 1.1 订阅源",
        f"- [XML Sitemap]({origin}/sitemap.xml): 全量站点地图（含全部原创文章、热点精读、提示词、公开论坛主题与交互实验页）",
        f"- [Unified Search API]({origin}/api/v1/search?q=RAG): 全站只读 FTS5 BM25 统一检索 API",
        f"- [Knowledge Graph API]({origin}/api/v1/stats/knowledge-graph): 全站知识图谱与教学专栏拓扑 JSON",
        f"- [Observatory Telemetry API]({origin}/api/v1/stats/observatory): Agentic-SAG2 与反 Slop 内容质量遥测 JSON",
        f"- [Health Check API]({origin}/api/v1/health): 轻量级服务健康状态探针",
        f"- [Articles API]({origin}/api/v1/articles): 公开文章列表 JSON（支持 `search`、`category`、`page`、`page_size`）",
        f"- [Hotspots API]({origin}/api/v1/hotspots): 公开 AI 热点列表 JSON（支持 `q`、`category`、`topic_tag`、`series_key`）",
        f"- [Learning Paths API]({origin}/api/v1/hotspots/paths): 5 条 AI 教学专栏与讲次进度 JSON",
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

    body = "\n".join(lines) + "\n"
    return Response(
        content=body.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={"Cache-Control": FEED_CACHE_CONTROL},
    )
