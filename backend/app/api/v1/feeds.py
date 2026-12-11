"""开放订阅与 AI Agent 发现端点（根路径挂载）

- GET /feed.xml     —— RSS 2.0（最新 30 篇已发布文章 + 30 篇已发布热点按发布时间降序合并）
- GET /sitemap.xml  —— XML Sitemap（核心导航页 + 全部已发布文章 + 最新 1000 篇热点 + 最新 200 篇公开论坛主题）
- GET /llms.txt     —— 面向 AI Agent 的站点结构与最新内容摘要（Markdown）
"""

from __future__ import annotations

import os
import re
from datetime import datetime, timezone
from email.utils import format_datetime
from typing import Any, Dict, List, Optional
from xml.sax.saxutils import escape as xml_escape

from fastapi import APIRouter, Depends, Response
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.config import settings
from ...core.database import get_db
from ...models.article import Article
from ...models.forum import ForumThread
from ...models.hot_topic import HotTopic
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
    cleaned = _XML_ILLEGAL_CTRL_RE.sub("", str(value)).strip()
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


@router.get("/feed.xml")
async def get_rss_feed(db: AsyncSession = Depends(get_db)) -> Response:
    """RSS 2.0 订阅源（合并最新 30 篇已发布文章 + 30 篇已发布热点）。"""
    origin = _resolve_site_origin()
    site_title, site_desc = await _load_site_meta(db)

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
        f'    <atom:link href="{_xml_text(origin)}/feed.xml" rel="self" type="application/rss+xml" />',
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
        headers={
            "Cache-Control": FEED_CACHE_CONTROL,
            "Vary": "Accept-Encoding",
        },
    )


@router.get("/sitemap.xml")
async def get_sitemap(db: AsyncSession = Depends(get_db)) -> Response:
    """标准 XML Sitemap（核心页面 + 全部已发布文章 + 最新 1000 篇热点 + 最新 200 篇公开论坛主题）。"""
    origin = _resolve_site_origin()
    today_iso = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    core_pages = [
        ("/", "daily", "1.0"),
        ("/articles", "daily", "0.9"),
        ("/hotspots", "hourly", "0.9"),
        ("/aihot", "hourly", "0.8"),
        ("/prompts", "weekly", "0.7"),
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

    hotspots = (
        await db.execute(
            select(HotTopic.id, HotTopic.updated_at, HotTopic.published_at, HotTopic.created_at)
            .where(HotTopic.status == "published")
            .order_by(desc(HotTopic.published_at), desc(HotTopic.created_at), desc(HotTopic.id))
            .limit(1000)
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
            .limit(200)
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
        headers={
            "Cache-Control": FEED_CACHE_CONTROL,
            "Vary": "Accept-Encoding",
        },
    )


@router.get("/llms.txt")
async def get_llms_txt(db: AsyncSession = Depends(get_db)) -> Response:
    """面向 LLM / AI Agent 的站点索引与最新内容摘要（text/markdown）。"""
    origin = _resolve_site_origin()
    site_title, site_desc = await _load_site_meta(db)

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
            .limit(15)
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

    lines: List[str] = [
        f"# {site_title}",
        "",
        f"> {site_desc}",
        "",
        "## Core Pages",
        f"- [Home]({origin}/): 站点首页与精选内容入口",
        f"- [Articles]({origin}/articles): 原创技术文章、机器学习与工程实践",
        f"- [AI Hotspots]({origin}/hotspots): 每日 AI 论文深度精读与技术热点解析",
        f"- [AI Intelligence Hub]({origin}/aihot): AIHOT 精选动态流、48h 热点榜、主题追踪、日报周报、模型榜与额度重置监控",
        f"- [Prompts]({origin}/prompts): 精选 AI 提示词库",
        f"- [Forum]({origin}/forum): 技术社区讨论与问答",
        f"- [Archives]({origin}/archives): 全站时间轴归档",
        "",
        "## Feeds & Public APIs",
        f"- [RSS 2.0 Feed]({origin}/feed.xml): 最新已发布文章与 AI 热点订阅源",
        f"- [XML Sitemap]({origin}/sitemap.xml): 全站索引地图",
        f"- [Articles API]({origin}/api/v1/articles): 公开文章列表 JSON（支持 `search`、`category`、`page`、`page_size`）",
        f"- [Hotspots API]({origin}/api/v1/hotspots): 公开 AI 热点列表 JSON（支持 `q` 全文检索、`category`、`topic_tag`）",
        f"- [Prompts API]({origin}/api/v1/prompts): 公开 Prompt 库 JSON",
        f"- [Forum API]({origin}/api/v1/forum/threads): 公开社区主题列表 JSON",
        f"- [AIHOT Feed Snapshot]({origin}/data/ai-feed.json): 静态化 AIHOT 精选/全量动态 JSON",
        f"- [AIHOT Hot Stories Snapshot]({origin}/data/ai-hot-stories.json): 48h 热点榜与事件时间线 JSON",
        f"- [AIHOT Topics Snapshot]({origin}/data/ai-topics.json): 公司与技术方向主题聚合 JSON",
        "",
        "## Latest Articles",
    ]

    if articles:
        for row in articles:
            date_str = _iso_date(row.published_at or row.created_at)
            summary = _clean_text(row.summary, max_len=140).replace("\n", " ")
            title = _clean_text(row.title).replace("\n", " ")
            suffix = f": {summary}" if summary else ""
            lines.append(f"- [{title}]({origin}/articles/{row.id}) ({date_str}){suffix}")
    else:
        lines.append("- (暂无已发布文章)")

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

    body = "\n".join(lines) + "\n"
    return Response(
        content=body.encode("utf-8"),
        media_type="text/markdown; charset=utf-8",
        headers={
            "Cache-Control": FEED_CACHE_CONTROL,
            "Vary": "Accept-Encoding",
        },
    )
