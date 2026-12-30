"""
每日热点服务
"""

from __future__ import annotations

import hashlib
import os
import re
from pathlib import Path
from datetime import datetime, date, time, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple
from urllib.parse import urlparse

import httpx
from sqlalchemy import and_, bindparam, func, literal_column, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only, noload, selectinload
from slugify import slugify

from ..core.config import settings
from ..models.article import Article, Tag
from ..models.hot_topic import HotTopic, HotTopicBody, HotTopicSource, HotTopicTag, HotFetchJob
from ..models.settings import SiteSetting
from ..services.openai_service import OpenAIService


DEFAULT_CATEGORY = "AI"
DEFAULT_ANALYSIS_TEMPLATE = (
    "## 这篇内容讲了什么\n"
    "{what}\n\n"
    "## 核心观点\n"
    "{points}\n\n"
    "## 为什么值得关注\n"
    "{why}\n\n"
    "## 技术亮点\n"
    "{highlights}\n\n"
    "## 潜在局限\n"
    "{limits}\n\n"
    "## 对开发者与行业趋势的启发\n"
    "{insights}"
)


DEFAULT_ARTICLE_ARCHIVE_DIR = Path("/data/My_Blog/Articles")
# HuggingFace Space / read-only containers may not have the blog server archive path.
# Prefer explicit env, then common writable fallbacks, then /tmp.
_HF_ARCHIVE_FALLBACKS = (
    Path(os.environ["HOTSPOT_ARCHIVE_DIR"]) if os.environ.get("HOTSPOT_ARCHIVE_DIR") else None,
    Path("/data/My_Blog/Articles"),
    Path("/data/Articles"),
    Path("/app/Articles"),
    Path("/tmp/My_Blog/Articles"),
)
HOTSPOT_PAGE_SIZE_DEFAULT = 12
HOTSPOT_PAGE_SIZE_MAX = 100
HOTSPOT_DETAIL_MAX_AGE_SECONDS = 300
HOTSPOT_SOURCE_TYPE_MANUAL_BLOCK = "__manual_blocked__"


def _sanitize_filename_component(value: str, fallback: str = "uncategorized") -> str:
    cleaned = re.sub(r"[^\w\-\u4e00-\u9fff]+", "-", (value or "").strip(), flags=re.UNICODE)
    cleaned = re.sub(r"-+", "-", cleaned).strip("-_. ")
    return cleaned or fallback


def _build_hotspot_archive_markdown(topic: HotTopic) -> str:
    published = topic.published_at.isoformat(sep=" ", timespec="seconds") if topic.published_at else ""
    tags = ", ".join([t.name for t in (topic.tags or [])])
    source_lines = []
    for src in (topic.sources or []):
        line = f"- [{src.source_name}]({src.source_url})"
        if src.original_title:
            line += f" — {src.original_title}"
        source_lines.append(line)
    source_block = "\n".join(source_lines) if source_lines else "- 暂无来源记录"
    body = topic.analysis_md or topic.summary or topic.title
    return f"# {topic.title}\n\n> 分类：{topic.primary_category or '未分类'}\n> 发布：{published or topic.topic_date.isoformat()}\n> 热度：{topic.heat_score}\n> 标签：{tags or '无'}\n> Slug：{topic.slug}\n\n## 摘要\n\n{topic.summary or '暂无摘要'}\n\n## 正文\n\n{body}\n\n## 来源\n\n{source_block}\n"


def _archive_root_candidates() -> List[Path]:
    roots: List[Path] = []
    for item in _HF_ARCHIVE_FALLBACKS:
        if item is None:
            continue
        if item not in roots:
            roots.append(item)
    if DEFAULT_ARTICLE_ARCHIVE_DIR not in roots:
        roots.insert(0, DEFAULT_ARTICLE_ARCHIVE_DIR)
    return roots


def _persist_hotspot_markdown(topic: HotTopic) -> str:
    """Persist hotspot markdown archive best-effort.

    Must never break create/publish API when archive filesystem is missing
    (common on HuggingFace Spaces where /data/My_Blog/Articles is unavailable).
    """
    category = _sanitize_filename_component(topic.primary_category or "未分类")
    topic_day = topic.topic_date.isoformat() if topic.topic_date else datetime.now().date().isoformat()
    filename = f"{_sanitize_filename_component(topic.slug or topic.title, fallback='hotspot')}.md"
    content = _build_hotspot_archive_markdown(topic)
    errors: List[str] = []
    for root in _archive_root_candidates():
        try:
            archive_dir = root / category / topic_day
            archive_dir.mkdir(parents=True, exist_ok=True)
            file_path = archive_dir / filename
            file_path.write_text(content, encoding="utf-8")
            return str(file_path)
        except Exception as exc:  # noqa: BLE001 - archive is non-critical side effect
            errors.append(f"{root}: {type(exc).__name__}: {exc}")
    # Soft-fail: keep API create/update working even if no writable archive path exists.
    return f"unpersisted://{category}/{topic_day}/{filename}"


def _normalize_url(url: str) -> str:
    parsed = urlparse(url.strip())
    scheme = (parsed.scheme or "https").lower()
    netloc = parsed.netloc.lower()
    path = parsed.path.rstrip("/")
    return f"{scheme}://{netloc}{path}"


def _extract_domain(url: str) -> str:
    parsed = urlparse(url)
    return parsed.netloc.lower()


def _strip_html(text: str) -> str:
    cleaned = re.sub(r"<[^>]+>", "", text)
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned.strip()


def _hash_for_dedupe(title: str, url: str) -> str:
    source = f"{title.strip().lower()}::{_normalize_url(url)}"
    return hashlib.sha256(source.encode("utf-8")).hexdigest()


def _safe_excerpt(text: str, max_len: int = 300) -> str:
    text = _strip_html(text)
    return text[:max_len].strip()


def _normalize_sort(sort: Optional[str]) -> str:
    value = (sort or "latest").strip().lower()
    mapping = {
        "latest": "latest",
        "newest": "latest",
        "recent": "latest",
        "published_at": "latest",
        "hottest": "hottest",
        "hot": "hottest",
        "heat": "hottest",
        "heat_score": "hottest",
        "featured": "hottest",
        "top": "hottest",
        "top3": "hottest",
        "lesson": "lesson",
        "lesson_order": "lesson",
        "order": "lesson",
    }
    return mapping.get(value, "latest")


async def _get_setting_map(db: AsyncSession) -> Dict[str, SiteSetting]:
    result = await db.execute(select(SiteSetting))
    settings = result.scalars().all()
    return {s.key: s for s in settings}


def _parse_json_setting(raw: Optional[str], default: Any) -> Any:
    if not raw:
        return default
    import json

    try:
        return json.loads(raw)
    except Exception:
        return default


async def get_hotspot_sources_config(db: AsyncSession) -> List[Dict[str, str]]:
    setting_map = await _get_setting_map(db)
    default_sources = [
        {
            "source_type": "rss",
            "source_name": "OpenAI Blog",
            "source_url": "https://openai.com/news/rss.xml",
            "source_domain": "openai.com",
        },
        {
            "source_type": "rss",
            "source_name": "Anthropic News",
            "source_url": "https://www.anthropic.com/news/rss.xml",
            "source_domain": "anthropic.com",
        },
    ]
    item = setting_map.get("hotspot_sources")
    return _parse_json_setting(item.value if item else None, default_sources)


async def get_hotspot_whitelist_domains(db: AsyncSession) -> List[str]:
    setting_map = await _get_setting_map(db)
    default_domains = ["openai.com", "anthropic.com", "huggingface.co", "arxiv.org", "github.com"]
    item = setting_map.get("hotspot_whitelist_domains")
    domains = _parse_json_setting(item.value if item else None, default_domains)
    return [d.lower() for d in domains]


async def get_hotspot_analysis_prompt(db: AsyncSession) -> str:
    setting_map = await _get_setting_map(db)
    item = setting_map.get("hotspot_analysis_prompt")
    if item and item.value:
        return item.value
    return (
        "你是技术编辑。请基于给定标题、摘要与来源，输出 JSON，字段包括："
        "what, points, why, highlights, limits, insights。"
        "必须谨慎，不可虚构原文事实。"
    )


async def ensure_hotspot_settings(db: AsyncSession) -> None:
    exists = await _get_setting_map(db)
    defaults: List[Tuple[str, str, str, str]] = [
        (
            "hotspot_sources",
            "json",
            '[{"source_type":"rss","source_name":"OpenAI Blog","source_url":"https://openai.com/news/rss.xml","source_domain":"openai.com"},{"source_type":"rss","source_name":"Anthropic News","source_url":"https://www.anthropic.com/news/rss.xml","source_domain":"anthropic.com"}]',
            "每日热点来源配置(JSON)",
        ),
        (
            "hotspot_whitelist_domains",
            "json",
            '["openai.com","anthropic.com","huggingface.co","arxiv.org","github.com"]',
            "每日热点来源域名白名单(JSON)",
        ),
        (
            "hotspot_daily_limit",
            "number",
            "8",
            "每日热点最大条数",
        ),
        (
            "hotspot_auto_publish",
            "boolean",
            "false",
            "每日热点是否自动发布",
        ),
        (
            "hotspot_analysis_prompt",
            "string",
            "你是技术编辑。请基于给定标题、摘要与来源，输出 JSON，字段包括：what, points, why, highlights, limits, insights。必须谨慎，不可虚构原文事实。",
            "每日热点分析提示词",
        ),
    ]

    from ..models.settings import SiteSetting

    for key, stype, value, desc in defaults:
        if key in exists:
            continue
        db.add(
            SiteSetting(
                key=key,
                type=stype,
                value=value,
                description=desc,
            )
        )
    await db.commit()


async def _fetch_rss_items(source: Dict[str, str]) -> List[Dict[str, Any]]:
    # 简化版 RSS 抓取（兼容首版）
    url = source["source_url"]
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.get(url)
        resp.raise_for_status()
        content = resp.text

    items: List[Dict[str, Any]] = []
    blocks = re.findall(r"<item>([\s\S]*?)</item>", content)
    for block in blocks[:30]:
        title_match = re.search(r"<title>([\s\S]*?)</title>", block)
        link_match = re.search(r"<link>([\s\S]*?)</link>", block)
        desc_match = re.search(r"<description>([\s\S]*?)</description>", block)
        pub_match = re.search(r"<pubDate>([\s\S]*?)</pubDate>", block)

        if not title_match or not link_match:
            continue

        title = _strip_html(title_match.group(1))
        link = _strip_html(link_match.group(1))
        if not title or not link:
            continue

        description = _strip_html(desc_match.group(1)) if desc_match else ""
        pub_date = _strip_html(pub_match.group(1)) if pub_match else ""
        items.append(
            {
                "title": title,
                "url": link,
                "summary": _safe_excerpt(description),
                "published_raw": pub_date,
                "source_name": source.get("source_name", "未知来源"),
                "source_type": source.get("source_type", "rss"),
                "source_domain": source.get("source_domain") or _extract_domain(link),
            }
        )
    return items


def _domain_allowed(url: str, whitelist: List[str]) -> bool:
    domain = _extract_domain(url)
    return any(domain == w or domain.endswith(f".{w}") for w in whitelist)


async def _generate_analysis(
    ai: OpenAIService,
    prompt: str,
    title: str,
    summary: str,
    source_name: str,
    source_url: str,
) -> Tuple[str, Dict[str, Any]]:
    payload = (
        f"标题：{title}\n"
        f"摘要：{summary or '无'}\n"
        f"来源：{source_name}\n"
        f"链接：{source_url}\n"
        "请严格输出 JSON，不要附加解释。"
    )

    raw = await ai.chat(
        messages=[{"role": "user", "content": payload}],
        system_prompt=prompt,
        max_tokens=900,
        temperature=0.3,
    )

    import json

    data: Dict[str, Any] = {}
    try:
        cleaned = raw.strip()
        if cleaned.startswith("```"):
            cleaned = re.sub(r"^```(?:json)?", "", cleaned).strip()
            cleaned = re.sub(r"```$", "", cleaned).strip()
        data = json.loads(cleaned)
    except Exception:
        # 降级：保留最小结构
        data = {
            "what": summary or "该内容介绍了与 AI 相关的最新动态。",
            "points": "- 信息提炼失败，建议查看原文。",
            "why": "具备参考价值，建议结合原文判断。",
            "highlights": "- 暂无自动提炼结果",
            "limits": "- 自动分析失败，可能因原文结构异常",
            "insights": "- 建议关注原文后续更新",
        }

    analysis_md = DEFAULT_ANALYSIS_TEMPLATE.format(
        what=data.get("what", ""),
        points=data.get("points", ""),
        why=data.get("why", ""),
        highlights=data.get("highlights", ""),
        limits=data.get("limits", ""),
        insights=data.get("insights", ""),
    )

    return analysis_md, data


async def _ensure_topic_article(db: AsyncSession, topic: HotTopic) -> int:
    """热点不再创建普通文章锚点，避免串到普通文章页。"""
    topic.article_id = None
    _persist_hotspot_markdown(topic)
    return 0


async def create_hot_topics_from_sources(
    db: AsyncSession,
    run_date: Optional[date] = None,
    trigger_mode: str = "manual",
    source_overrides: Optional[List[Dict[str, str]]] = None,
    auto_publish: bool = False,
) -> Dict[str, Any]:
    await ensure_hotspot_settings(db)

    run_date = run_date or date.today()
    sources = source_overrides or await get_hotspot_sources_config(db)
    whitelist = await get_hotspot_whitelist_domains(db)
    prompt = await get_hotspot_analysis_prompt(db)

    setting_map = await _get_setting_map(db)
    daily_limit_setting = setting_map.get("hotspot_daily_limit")
    daily_limit = 8
    if daily_limit_setting and daily_limit_setting.value:
        try:
            daily_limit = max(1, min(30, int(daily_limit_setting.value)))
        except Exception:
            daily_limit = 8

    job = HotFetchJob(
        run_date=run_date,
        trigger_mode=trigger_mode,
        status="running",
        source_count=len(sources),
    )
    db.add(job)
    await db.flush()

    candidates: List[Dict[str, Any]] = []
    errors: List[str] = []

    for s in sources:
        try:
            if s.get("source_type", "rss") == "rss":
                items = await _fetch_rss_items(s)
            else:
                items = []
            candidates.extend(items)
        except Exception as e:
            errors.append(f"{s.get('source_name', '未知来源')}: {str(e)}")

    job.candidate_count = len(candidates)

    dedupe_seen: set[str] = set()
    selected: List[Dict[str, Any]] = []

    # 先按白名单过滤 + 去重
    for item in candidates:
        url = item["url"]
        if not _domain_allowed(url, whitelist):
            continue
        dedupe = _hash_for_dedupe(item["title"], url)
        if dedupe in dedupe_seen:
            continue
        dedupe_seen.add(dedupe)
        item["dedupe_hash"] = dedupe
        selected.append(item)
        if len(selected) >= daily_limit:
            break

    ai = OpenAIService()
    created_topic_ids: List[int] = []

    for item in selected:
        try:
            title = item["title"].strip()
            slug_base = slugify(title, lowercase=True, separator="-")[:180] or "hot-topic"
            slug = f"{slug_base}-{int(datetime.now().timestamp())}"[:220]

            summary = item.get("summary") or ""
            analysis_md, key_points = await _generate_analysis(
                ai,
                prompt,
                title,
                summary,
                item.get("source_name", "未知来源"),
                item["url"],
            )

            topic = HotTopic(
                topic_date=run_date,
                title=title,
                slug=slug,
                summary=summary,
                analysis_md=analysis_md,
                key_points_json=key_points,
                heat_score=75,
                status="published" if auto_publish else "draft",
                primary_category=DEFAULT_CATEGORY,
                published_at=datetime.now() if auto_publish else None,
            )
            db.add(topic)
            await db.flush()

            # 来源
            src = HotTopicSource(
                topic_id=topic.id,
                source_type=item.get("source_type", "rss"),
                source_name=item.get("source_name", "未知来源"),
                source_domain=item.get("source_domain") or _extract_domain(item["url"]),
                source_url=_normalize_url(item["url"]),
                original_title=title,
                content_snippet=summary,
                dedupe_hash=item.get("dedupe_hash"),
                quality_score=80,
            )
            db.add(src)

            # 默认标签
            tag_name = "AI热点"
            tag = await db.scalar(select(Tag).where(Tag.name == tag_name))
            if not tag:
                tag = Tag(name=tag_name, slug=slugify(tag_name, lowercase=True))
                db.add(tag)
                await db.flush()
            topic.tags.append(tag)

            # 评论锚点
            await _ensure_topic_article(db, topic)

            created_topic_ids.append(topic.id)
        except Exception as e:
            errors.append(f"topic_create:{item.get('title', 'unknown')} -> {str(e)}")

    job.selected_count = len(created_topic_ids)
    if errors and created_topic_ids:
        job.status = "partial"
    elif errors and not created_topic_ids:
        job.status = "failed"
    else:
        job.status = "success"
    job.error_message = "\n".join(errors) if errors else None
    job.finished_at = datetime.now()

    await db.commit()

    return {
        "job_id": job.id,
        "status": job.status,
        "source_count": job.source_count,
        "candidate_count": job.candidate_count,
        "selected_count": job.selected_count,
        "created_topic_ids": created_topic_ids,
        "errors": errors,
    }


def build_hotspot_search_clause(search: str):
    """构造热点全文检索条件：SQLite 且关键词 ≥ 3 字符走 FTS5 trigram，否则回退 LIKE。"""
    cleaned = (search or "").strip()
    if settings.DB_TYPE == "sqlite" and len(cleaned) >= 3:
        escaped = '"' + cleaned.replace('"', '""') + '"'
        fts_subquery = (
            select(literal_column("rowid"))
            .select_from(text("hot_topics_fts"))
            .where(text("hot_topics_fts MATCH :fts_q").bindparams(fts_q=escaped))
        )
        return HotTopic.id.in_(fts_subquery)

    like = f"%{cleaned}%"
    return or_(
        HotTopic.title.ilike(like),
        HotTopic.summary.ilike(like),
        HotTopic.analysis_md.ilike(like),
    )


CST = timezone(timedelta(hours=8))


def build_cst_today_published_clause():
    """与 /hotspots/admin/stats 完全同源的今日已发布（CST UTC+8）SQL 条件。"""
    now_cst = datetime.now(CST)
    today_cst = now_cst.date()
    cst_start = datetime.combine(today_cst, time.min)
    cst_end = cst_start + timedelta(days=1)
    offset_hours = round((now_cst.replace(tzinfo=None) - datetime.now()).total_seconds() / 3600)
    delta = timedelta(hours=offset_hours)
    today_local_start = cst_start - delta
    today_local_end = cst_end - delta
    return and_(
        HotTopic.status == "published",
        or_(
            HotTopic.topic_date == today_cst,
            and_(HotTopic.published_at >= today_local_start, HotTopic.published_at < today_local_end),
            and_(HotTopic.published_at >= cst_start, HotTopic.published_at < cst_end),
        ),
    )


async def list_hot_topics(
    db: AsyncSession,
    page: int,
    page_size: int,
    status_filter: Optional[str] = None,
    search: Optional[str] = None,
    tag: Optional[str] = None,
    source_domain: Optional[str] = None,
    topic_date: Optional[date] = None,
    from_date: Optional[date] = None,
    to_date: Optional[date] = None,
    primary_category: Optional[str] = None,
    topic_tag: Optional[str] = None,
    series_key: Optional[str] = None,
    curriculum_only: bool = False,
    published_today: bool = False,
    sort: Optional[str] = None,
    sort_by: Optional[str] = None,
    sort_order: Optional[str] = None,
    admin_mode: bool = False,
    *,
    include_total: bool = True,
    load_relations: bool = False,
):
    normalized_page = max(1, page)
    normalized_page_size = max(1, min(page_size or HOTSPOT_PAGE_SIZE_DEFAULT, HOTSPOT_PAGE_SIZE_MAX))
    normalized_sort = _normalize_sort(sort)
    normalized_sort_by = (sort_by or "").strip().lower() or None
    is_asc = (sort_order or "desc").strip().lower() == "asc"
    normalized_series_key = (series_key or "").strip() or None

    # 仅投影 HotTopic.id 以 100% 命中复合覆盖索引，避免扫主表大行
    base_query = select(HotTopic.id)
    requires_dedup = False

    if not admin_mode:
        base_query = base_query.where(HotTopic.status == "published")
    elif status_filter and status_filter.strip().lower() != "all":
        base_query = base_query.where(HotTopic.status == status_filter.strip())

    if search:
        base_query = base_query.where(build_hotspot_search_clause(search))

    if tag:
        cleaned_tag = tag.strip()
        requires_dedup = True
        base_query = base_query.outerjoin(HotTopic.tags).where(
            or_(Tag.name == cleaned_tag, HotTopic.topic_tag == cleaned_tag)
        )

    if source_domain:
        normalized_source = source_domain.strip().lower()
        if normalized_source.startswith("www."):
            normalized_source = normalized_source[4:]
        if normalized_source == HOTSPOT_SOURCE_TYPE_MANUAL_BLOCK:
            base_query = base_query.where(HotTopic.id == -1)
        else:
            requires_dedup = True
            dom_col = func.lower(func.coalesce(HotTopicSource.source_domain, ""))
            url_col = func.lower(func.coalesce(HotTopicSource.source_url, ""))
            type_col = func.lower(func.coalesce(HotTopicSource.source_type, ""))
            if normalized_source == "arxiv":
                src_cond = or_(
                    type_col == "arxiv",
                    dom_col.like("%arxiv.org%"),
                    url_col.like("%arxiv.org%"),
                )
            elif normalized_source == "github":
                src_cond = or_(
                    type_col == "github",
                    dom_col.like("%github.com%"),
                    dom_col.like("%githubusercontent.com%"),
                    url_col.like("%github.com%"),
                    url_col.like("%githubusercontent.com%"),
                )
            elif normalized_source == "huggingface":
                src_cond = or_(
                    type_col == "huggingface",
                    dom_col.like("%huggingface.co%"),
                    dom_col.like("%hf.co%"),
                    url_col.like("%huggingface.co%"),
                    url_col.like("%hf.co%"),
                )
            elif normalized_source == "web":
                src_cond = or_(
                    type_col == "web",
                    and_(
                        type_col == "manual",
                        or_(dom_col != "", url_col != ""),
                        ~dom_col.like("%arxiv.org%"),
                        ~dom_col.like("%github.com%"),
                        ~dom_col.like("%githubusercontent.com%"),
                        ~dom_col.like("%huggingface.co%"),
                        ~dom_col.like("%hf.co%"),
                        ~url_col.like("%arxiv.org%"),
                        ~url_col.like("%github.com%"),
                        ~url_col.like("%githubusercontent.com%"),
                        ~url_col.like("%huggingface.co%"),
                        ~url_col.like("%hf.co%"),
                    ),
                )
            else:
                src_cond = or_(
                    dom_col == normalized_source,
                    dom_col == f"www.{normalized_source}",
                    type_col == normalized_source,
                    url_col.like(f"%://{normalized_source}/%"),
                    url_col.like(f"%://www.{normalized_source}/%"),
                )
            base_query = base_query.join(HotTopic.sources).where(src_cond)

    if topic_date:
        base_query = base_query.where(HotTopic.topic_date == topic_date)
    if from_date:
        base_query = base_query.where(HotTopic.topic_date >= from_date)
    if to_date:
        base_query = base_query.where(HotTopic.topic_date <= to_date)
    if primary_category:
        base_query = base_query.where(HotTopic.primary_category == primary_category.strip())
    if topic_tag:
        base_query = base_query.where(HotTopic.topic_tag == topic_tag.strip())
    if normalized_series_key:
        base_query = base_query.where(HotTopic.series_key == normalized_series_key)
    elif curriculum_only:
        base_query = base_query.where(HotTopic.series_key.is_not(None), HotTopic.series_key != "")
    if published_today:
        base_query = base_query.where(build_cst_today_published_clause())

    if requires_dedup:
        base_query = base_query.group_by(HotTopic.id)

    if normalized_sort_by == "published_at":
        pub_expr = func.coalesce(HotTopic.published_at, HotTopic.created_at)
        order_clauses = (
            pub_expr.asc() if is_asc else pub_expr.desc(),
            HotTopic.id.asc() if is_asc else HotTopic.id.desc(),
        )
    elif normalized_sort_by == "heat_score":
        order_clauses = (
            HotTopic.heat_score.asc() if is_asc else HotTopic.heat_score.desc(),
            HotTopic.published_at.desc(),
            HotTopic.id.desc(),
        )
    elif normalized_sort_by == "review_score":
        order_clauses = (
            HotTopic.review_score.is_(None).asc(),
            HotTopic.review_score.asc() if is_asc else HotTopic.review_score.desc(),
            HotTopic.id.desc(),
        )
    elif normalized_sort_by == "created_at":
        order_clauses = (
            HotTopic.created_at.asc() if is_asc else HotTopic.created_at.desc(),
            HotTopic.id.asc() if is_asc else HotTopic.id.desc(),
        )
    elif normalized_sort_by == "lesson_order":
        order_clauses = (
            func.coalesce(HotTopic.lesson_order, 999999).asc()
            if is_asc
            else func.coalesce(HotTopic.lesson_order, -1).desc(),
            HotTopic.id.asc(),
        )
    elif normalized_sort == "hottest":
        # 严格对齐复合覆盖索引 ix_hot_topics_status_heat_pub_id，消除 TEMP B-TREE
        order_clauses = (
            HotTopic.heat_score.desc(),
            HotTopic.published_at.desc(),
            HotTopic.id.desc(),
        )
    elif normalized_sort == "lesson" or (normalized_series_key and normalized_sort == "latest"):
        # 专栏学习模式严格按讲次升序排列（第 1 讲 → 末讲）
        order_clauses = (
            func.coalesce(HotTopic.lesson_order, 999999).asc(),
            HotTopic.id.asc(),
        )
    else:
        # "latest" 按 **created_at**（真实写作时间）排，不用 published_at。
        # 三十四期实测：十八期的 redate 均摊脚本会把老文章的 published_at
        # 改到**未来日期**（10-28 ~ 10-31），于是"最新"列表被 23 篇老文
        # 占满，刚写的文章反被挤到第 23~31 位——读者看不到新文章。
        # created_at 不受 redate 影响，才是"最近写了什么"的正确依据
        # （未 redate 的文章 published_at 与 created_at 相差固定 8 小时时区差，
        #  排序结果一致，所以换成 created_at 对正常文章无副作用）。
        order_clauses = (
            HotTopic.created_at.desc(),
            HotTopic.id.desc(),
        )

    # 显式列投影 + 全量 noload：严禁在列表查询读取 analysis_md / key_points_json 及隐式 selectin 级联
    list_options = (
        load_only(
            HotTopic.id,
            HotTopic.topic_date,
            HotTopic.title,
            HotTopic.slug,
            HotTopic.summary,
            HotTopic.heat_score,
            HotTopic.status,
            HotTopic.primary_category,
            HotTopic.topic_tag,
            HotTopic.series_key,
            HotTopic.series_title,
            HotTopic.lesson_order,
            HotTopic.difficulty_level,
            HotTopic.review_score,
            HotTopic.published_at,
            HotTopic.article_id,
            HotTopic.created_at,
        ),
        selectinload(HotTopic.sources) if load_relations else noload(HotTopic.sources),
        selectinload(HotTopic.tags) if load_relations else noload(HotTopic.tags),
        noload(HotTopic.article),
        noload(HotTopic.creator),
    )

    offset = (normalized_page - 1) * normalized_page_size

    if offset == 0 and not requires_dedup:
        # 首页无多表去重：沿覆盖索引直接读取轻列行，消除 id->IN 二次往返
        direct_query = (
            base_query.with_only_columns(HotTopic)
            .options(*list_options)
            .order_by(*order_clauses)
            .limit(normalized_page_size)
        )
        ordered_items = list((await db.execute(direct_query)).scalars().all())
        if not include_total or len(ordered_items) < normalized_page_size:
            total = len(ordered_items)
        else:
            total = await db.scalar(base_query.with_only_columns(func.count(HotTopic.id))) or 0
        return ordered_items, int(total)

    ordered_ids_query = base_query.order_by(*order_clauses)
    page_ids_result = await db.execute(ordered_ids_query.offset(offset).limit(normalized_page_size))
    page_ids = [row[0] for row in page_ids_result.all()]

    if not include_total:
        total = len(page_ids)
    elif offset == 0 and len(page_ids) < normalized_page_size:
        total = len(page_ids)
    elif requires_dedup:
        total = await db.scalar(select(func.count()).select_from(base_query.subquery())) or 0
    else:
        total = await db.scalar(base_query.with_only_columns(func.count(HotTopic.id))) or 0

    if not page_ids:
        return [], int(total)

    query = select(HotTopic).options(*list_options).where(HotTopic.id.in_(page_ids))
    result = await db.execute(query)
    items_by_id = {item.id: item for item in result.scalars().all()}
    ordered_items = [items_by_id[item_id] for item_id in page_ids if item_id in items_by_id]

    return ordered_items, int(total)


async def build_series_info(db: AsyncSession, topic: HotTopic) -> Optional[Dict[str, Any]]:
    """构造所属教学专栏的目录、进度与上一讲/下一讲导航数据。"""
    series_key = (getattr(topic, "series_key", None) or "").strip()
    if not series_key:
        return None

    rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.slug,
                HotTopic.lesson_order,
                HotTopic.difficulty_level,
                HotTopic.review_score,
            )
            .where(HotTopic.status == "published")
            .where(HotTopic.series_key == series_key)
            .order_by(
                func.coalesce(HotTopic.lesson_order, 999999).asc(),
                func.coalesce(HotTopic.review_score, 0).desc(),
                HotTopic.id.desc(),
            )
        )
    ).all()

    lessons: List[Dict[str, Any]] = []
    seen_orders: set[int] = set()
    for r in rows:
        if r.lesson_order is not None and int(r.lesson_order) > 0:
            order_val = int(r.lesson_order)
            if order_val in seen_orders:
                continue
            seen_orders.add(order_val)
        lessons.append(
            {
                "id": int(r.id),
                "title": r.title,
                "slug": r.slug,
                "lesson_order": r.lesson_order,
                "difficulty_level": r.difficulty_level,
            }
        )

    track_meta = None
    try:
        from .hotspot_pipeline.curriculum_catalog import get_track_meta

        track_meta = get_track_meta(series_key)
    except Exception:
        track_meta = None

    series_title = (
        (track_meta or {}).get("series_title")
        or getattr(topic, "series_title", None)
        or series_key
    )
    total_lessons = int((track_meta or {}).get("total_lessons") or len(lessons))
    if len(lessons) > total_lessons:
        total_lessons = len(lessons)

    prev_lesson: Optional[Dict[str, Any]] = None
    next_lesson: Optional[Dict[str, Any]] = None
    current_idx = next((idx for idx, item in enumerate(lessons) if item["id"] == topic.id), None)
    if current_idx is not None:
        if current_idx > 0:
            prev_lesson = lessons[current_idx - 1]
        if current_idx + 1 < len(lessons):
            next_lesson = lessons[current_idx + 1]
    elif getattr(topic, "lesson_order", None) is not None and lessons:
        cur_order = int(topic.lesson_order)
        for item in lessons:
            item_order = item.get("lesson_order")
            if item_order is None:
                continue
            if item_order < cur_order:
                prev_lesson = item
            elif item_order > cur_order and next_lesson is None:
                next_lesson = item

    return {
        "series_key": series_key,
        "series_title": series_title,
        "total_lessons": total_lessons,
        "published_count": len(lessons),
        "current_order": getattr(topic, "lesson_order", None),
        "lessons": lessons,
        "prev_lesson": prev_lesson,
        "next_lesson": next_lesson,
    }


_GENERIC_HOTSPOT_TAGS: frozenset[str] = frozenset({
    "ai",
    "ai热点",
    "人工智能",
    "研究论文",
    "论文",
    "大模型",
    "llm",
    "开源",
    "工具",
    "行业动态",
    "教程",
    "技术博客",
    "热点",
})

_TITLE_EN_STOPWORDS: frozenset[str] = frozenset({
    "the", "and", "for", "with", "from", "via", "using", "based", "into",
    "over", "under", "new", "how", "why", "what", "when", "your", "our",
    "its", "are", "was", "were", "can", "will", "not", "all", "one", "two",
    "towards", "toward", "paper", "study", "survey", "review", "report",
    "system", "systems", "method", "methods", "approach", "model", "models",
    "ai", "llm", "llms", "open", "source", "deep", "learning", "neural",
})

_TITLE_ZH_STOP_BIGRAMS: frozenset[str] = frozenset({
    "深度", "解析", "解读", "实战", "原理", "入门", "指南", "报告", "论文",
    "开源", "发布", "突破", "如何", "为何", "全面", "彻底", "一文", "从零",
    "系列", "核心", "技术", "实现", "方案", "框架", "系统", "模型", "人工",
    "智能", "应用", "前沿", "综述", "研究", "实验", "评测", "实测", "分析",
    "教程", "详解", "机制", "方法", "问题", "挑战", "未来", "趋势", "时代",
    "为什么", "是什么", "怎么", "带来", "提升", "优化", "基于", "面向",
})

_EN_TOKEN_RE = re.compile(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)*")
_ZH_SEGMENT_RE = re.compile(r"[\u4e00-\u9fff]{2,}")


def _extract_title_features(title: Optional[str]) -> Tuple[set[str], set[str]]:
    """提取标题中的英文技术词与中文核心 bigram，用于轻量语义打分。"""
    text_val = (title or "").strip().lower()
    if not text_val:
        return set(), set()

    en_tokens: set[str] = set()
    for tok in _EN_TOKEN_RE.findall(text_val):
        if len(tok) < 2 or tok in _TITLE_EN_STOPWORDS:
            continue
        en_tokens.add(tok)
        if "-" in tok:
            for part in tok.split("-"):
                if len(part) >= 2 and part not in _TITLE_EN_STOPWORDS:
                    en_tokens.add(part)

    zh_bigrams: set[str] = set()
    for seg in _ZH_SEGMENT_RE.findall(text_val):
        for idx in range(len(seg) - 1):
            bg = seg[idx : idx + 2]
            if bg not in _TITLE_ZH_STOP_BIGRAMS:
                zh_bigrams.add(bg)

    return en_tokens, zh_bigrams


def _parse_curated_related_ids(raw: Any, exclude_id: int) -> List[int]:
    """安全解析 topic.related_ids_json 中的显式关联 ID 列表（去重保序）。"""
    import json

    if not raw:
        return []
    parsed: Any = raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
        except Exception:
            return []
    if isinstance(parsed, dict):
        parsed = parsed.get("related_ids") or parsed.get("ids") or []
    if not isinstance(parsed, list):
        return []

    ordered_ids: List[int] = []
    seen: set[int] = set()
    for entry in parsed:
        candidate = entry.get("id") if isinstance(entry, dict) else entry
        try:
            tid = int(candidate)
        except (TypeError, ValueError):
            continue
        if tid <= 0 or tid == exclude_id or tid in seen:
            continue
        seen.add(tid)
        ordered_ids.append(tid)
        if len(ordered_ids) >= 8:
            break
    return ordered_ids


async def resolve_related_hotspots(
    db: AsyncSession,
    topic: HotTopic,
    limit: int = 5,
) -> List[Dict[str, Any]]:
    """多维语义精准关联推荐（纯标量轻量查询 < 15ms，绝不按粗粒度 primary_category 乱推）。

    打分维度（按权重从高到低）：
    1. hot_topic_tags 共同技术标签重合数（权重最高，过滤泛化停用标签）
    2. 同 series_key 邻近讲次（±1/±2 讲优先）
    3. 标题核心技术词（英文术语 + 中文核心 bigram）语义重合
    4. 同 topic_tag 精细主题匹配
    5. primary_category / review_score / heat_score 仅作弱平局消歧（单独存在无法越过语义门槛）
    """
    max_items = max(1, min(int(limit or 5), 8))
    cur_id = int(topic.id)
    curated_ids = _parse_curated_related_ids(getattr(topic, "related_ids_json", None), exclude_id=cur_id)
    cur_series_key = (getattr(topic, "series_key", None) or "").strip() or None
    cur_lesson_order = getattr(topic, "lesson_order", None)
    cur_topic_tag = (getattr(topic, "topic_tag", None) or "").strip() or None
    cur_category = (getattr(topic, "primary_category", None) or "").strip() or None
    cur_en_tokens, cur_zh_bigrams = _extract_title_features(getattr(topic, "title", None))

    # 1. 轻量标量查询当前热点的 hot_topic_tags（避免触发 async lazy-load）
    cur_tag_rows = (
        await db.execute(
            select(Tag.id, Tag.name)
            .select_from(HotTopicTag)
            .join(Tag, Tag.id == HotTopicTag.tag_id)
            .where(HotTopicTag.topic_id == cur_id)
        )
    ).all()
    tag_weights: Dict[int, float] = {}
    for tag_id, tag_name in cur_tag_rows:
        norm_name = (tag_name or "").strip().lower()
        if not norm_name:
            continue
        tag_weights[int(tag_id)] = 1.5 if norm_name in _GENERIC_HOTSPOT_TAGS else 16.0

    # 2. 按共同标签聚合候选 topic_id 及标签得分（仅扫索引表 hot_topic_tags）
    shared_tag_scores: Dict[int, float] = {}
    shared_specific_tag_counts: Dict[int, int] = {}
    if tag_weights:
        overlap_rows = (
            await db.execute(
                select(HotTopicTag.topic_id, HotTopicTag.tag_id)
                .where(HotTopicTag.tag_id.in_(list(tag_weights.keys())))
                .where(HotTopicTag.topic_id != cur_id)
            )
        ).all()
        for cand_tid, matched_tag_id in overlap_rows:
            cid = int(cand_tid)
            w = tag_weights.get(int(matched_tag_id), 0.0)
            shared_tag_scores[cid] = shared_tag_scores.get(cid, 0.0) + w
            if w >= 10.0:
                shared_specific_tag_counts[cid] = shared_specific_tag_counts.get(cid, 0) + 1

    top_tag_cand_ids = [
        cid
        for cid, _ in sorted(shared_tag_scores.items(), key=lambda kv: (-kv[1], -kv[0]))[:80]
    ]

    # 3. 构造纯标量候选集（仅投影轻量字段，绝不读 analysis_md / summary / key_points_json）
    scalar_cols = (
        HotTopic.id,
        HotTopic.title,
        HotTopic.slug,
        HotTopic.primary_category,
        HotTopic.topic_tag,
        HotTopic.series_key,
        HotTopic.lesson_order,
        HotTopic.review_score,
        HotTopic.heat_score,
    )
    candidates_by_id: Dict[int, Any] = {}

    focused_ids = list(dict.fromkeys([*curated_ids, *top_tag_cand_ids]))
    focused_conditions = []
    if focused_ids:
        focused_conditions.append(HotTopic.id.in_(focused_ids))
    if cur_series_key:
        focused_conditions.append(HotTopic.series_key == cur_series_key)
    if cur_topic_tag:
        focused_conditions.append(HotTopic.topic_tag == cur_topic_tag)

    if focused_conditions:
        focused_rows = (
            await db.execute(
                select(*scalar_cols)
                .where(HotTopic.status == "published")
                .where(HotTopic.id != cur_id)
                .where(or_(*focused_conditions))
                .order_by(HotTopic.review_score.desc(), HotTopic.heat_score.desc(), HotTopic.id.desc())
                .limit(180)
            )
        ).all()
        for row in focused_rows:
            candidates_by_id[int(row.id)] = row

    # 补充近期已发布标量池用于跨标签/跨分类的标题关键词语义发现（如快权重记忆 -> 长上下文记忆架构）
    if cur_en_tokens or cur_zh_bigrams:
        recent_rows = (
            await db.execute(
                select(*scalar_cols)
                .where(HotTopic.status == "published")
                .where(HotTopic.id != cur_id)
                .order_by(HotTopic.created_at.desc(), HotTopic.id.desc())
                .limit(160)
            )
        ).all()
        for row in recent_rows:
            cid = int(row.id)
            if cid not in candidates_by_id:
                candidates_by_id[cid] = row

    if not candidates_by_id:
        return []

    def _score_candidate(row: Any) -> Tuple[float, float]:
        """返回 (semantic_score, total_score)。
        semantic_score 不含 primary_category/review_score/heat_score 弱平局项，用于硬过滤不相关文章。
        """
        cid = int(row.id)
        sem = 0.0

        # 维度 1：共同标签重合（最高权重）
        sem += shared_tag_scores.get(cid, 0.0)
        if shared_specific_tag_counts.get(cid, 0) >= 2:
            sem += 6.0  # 多专业标签共现额外加成

        # 维度 2：同教学专栏邻近讲次
        cand_series = (row.series_key or "").strip() or None
        if cur_series_key and cand_series == cur_series_key:
            if cur_lesson_order is not None and row.lesson_order is not None:
                diff = abs(int(row.lesson_order) - int(cur_lesson_order))
                if diff == 1:
                    sem += 18.0
                elif diff == 2:
                    sem += 12.0
                elif diff <= 4:
                    sem += 8.0
                else:
                    sem += 5.0
            else:
                sem += 8.0

        # 维度 3：精细主题标签 topic_tag 一致
        cand_topic_tag = (row.topic_tag or "").strip() or None
        if cur_topic_tag and cand_topic_tag and cur_topic_tag == cand_topic_tag:
            sem += 5.0

        # 维度 4：标题核心技术词与中文 bigram 语义匹配
        cand_en, cand_zh = _extract_title_features(row.title)
        if cur_en_tokens and cand_en:
            en_overlap = len(cur_en_tokens & cand_en)
            if en_overlap > 0:
                sem += min(24.0, en_overlap * 8.0)
        if cur_zh_bigrams and cand_zh:
            zh_inter = len(cur_zh_bigrams & cand_zh)
            if zh_inter > 0:
                zh_union = len(cur_zh_bigrams | cand_zh)
                jaccard = zh_inter / max(1, zh_union)
                sem += min(17.5, zh_inter * 3.5) + jaccard * 10.0

        # 维度 5：弱平局消歧（绝不能单独跨过语义门槛 4.0）
        tie = 0.0
        if cur_category and row.primary_category and cur_category == row.primary_category:
            tie += 1.5
        if row.review_score is not None:
            tie += min(max(float(row.review_score), 0.0), 100.0) * 0.015
        if row.heat_score is not None:
            tie += min(max(float(row.heat_score), 0.0), 100.0) * 0.005

        return sem, sem + tie

    scored: Dict[int, Tuple[float, float]] = {
        cid: _score_candidate(row) for cid, row in candidates_by_id.items()
    }

    def _serialize(row: Any) -> Dict[str, Any]:
        return {
            "id": int(row.id),
            "title": row.title,
            "slug": row.slug,
            "primary_category": row.primary_category,
            "topic_tag": row.topic_tag,
        }

    # 4. 若存在显式 curated related_ids_json，先做语义有效性校验（剔除旧粗粒度分类乱连的无相关文章）
    SEMANTIC_MIN_SCORE = 4.0
    if curated_ids:
        valid_curated = [
            cid
            for cid in curated_ids
            if cid in candidates_by_id and scored[cid][0] >= SEMANTIC_MIN_SCORE
        ]
        if valid_curated:
            valid_curated.sort(
                key=lambda cid: (-scored[cid][1], curated_ids.index(cid))
            )
            return [_serialize(candidates_by_id[cid]) for cid in valid_curated[:max_items]]

    # 5. 全量多维语义重排：仅保留真正具备语义相关度（semantic_score >= 4.0）的候选
    ranked_ids = [
        cid
        for cid, (sem, _tot) in scored.items()
        if sem >= SEMANTIC_MIN_SCORE
    ]
    ranked_ids.sort(key=lambda cid: (-scored[cid][1], -cid))
    return [_serialize(candidates_by_id[cid]) for cid in ranked_ids[:max_items]]


async def get_hot_topic_body(db: AsyncSession, topic_id: int) -> Optional[HotTopicBody]:
    """按主键读取垂直正文表 hot_topic_bodies（未回填时返回 None）。"""
    result = await db.execute(select(HotTopicBody).where(HotTopicBody.topic_id == topic_id))
    return result.scalar_one_or_none()


async def load_topic_tag_names_map(
    db: AsyncSession,
    topic_ids: Iterable[int],
) -> Dict[int, List[str]]:
    """批量直接查询 hot_topic_tags -> tags 关联名映射，彻底规避异步 ORM 缓存/refresh 漏载标签。"""
    ids = list(dict.fromkeys(int(tid) for tid in topic_ids if tid is not None))
    if not ids:
        return {}

    rows = (
        await db.execute(
            select(HotTopicTag.topic_id, Tag.name)
            .select_from(HotTopicTag)
            .join(Tag, Tag.id == HotTopicTag.tag_id)
            .where(HotTopicTag.topic_id.in_(ids))
            .order_by(HotTopicTag.topic_id.asc(), Tag.id.asc())
        )
    ).all()

    tag_map: Dict[int, List[str]] = {tid: [] for tid in ids}
    seen_per_topic: Dict[int, set[str]] = {tid: set() for tid in ids}
    for tid, name in rows:
        tid_int = int(tid)
        cleaned = (str(name) if name is not None else "").strip()
        if not cleaned:
            continue
        key = cleaned.lower()
        if key in seen_per_topic[tid_int]:
            continue
        seen_per_topic[tid_int].add(key)
        tag_map[tid_int].append(cleaned)
    return tag_map


async def load_topic_source_summary_map(
    db: AsyncSession,
    topic_ids: Iterable[int],
) -> Dict[int, List[Any]]:
    """批量轻量标量读取热点来源摘要列（仅 4 列，避免 selectinload 整行加载 content_snippet 等大字段）。"""
    ids = list(dict.fromkeys(int(tid) for tid in topic_ids if tid is not None))
    if not ids:
        return {}

    rows = (
        await db.execute(
            select(
                HotTopicSource.topic_id,
                HotTopicSource.source_type,
                HotTopicSource.source_domain,
                HotTopicSource.source_url,
            )
            .where(HotTopicSource.topic_id.in_(ids))
            .order_by(HotTopicSource.topic_id.asc(), HotTopicSource.id.asc())
        )
    ).all()

    source_map: Dict[int, List[Any]] = {tid: [] for tid in ids}
    for row in rows:
        source_map[int(row.topic_id)].append(row)
    return source_map


async def get_adjacent_hot_topics(
    db: AsyncSession,
    topic: HotTopic,
) -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """通过复合索引快速点查上一篇（更新）/ 下一篇（更旧）已发布热点。"""
    prev_stmt = (
        select(HotTopic.id, HotTopic.title, HotTopic.slug)
        .where(HotTopic.status == "published")
        .where(
            or_(
                HotTopic.created_at > topic.created_at,
                and_(HotTopic.created_at == topic.created_at, HotTopic.id > topic.id),
            )
        )
        .order_by(HotTopic.created_at.asc(), HotTopic.id.asc())
        .limit(1)
    )
    next_stmt = (
        select(HotTopic.id, HotTopic.title, HotTopic.slug)
        .where(HotTopic.status == "published")
        .where(
            or_(
                HotTopic.created_at < topic.created_at,
                and_(HotTopic.created_at == topic.created_at, HotTopic.id < topic.id),
            )
        )
        .order_by(HotTopic.created_at.desc(), HotTopic.id.desc())
        .limit(1)
    )
    prev_row = (await db.execute(prev_stmt)).first()
    next_row = (await db.execute(next_stmt)).first()
    prev_item = {"id": prev_row.id, "title": prev_row.title, "slug": prev_row.slug} if prev_row else None
    next_item = {"id": next_row.id, "title": next_row.title, "slug": next_row.slug} if next_row else None
    return prev_item, next_item


async def get_hot_topic_detail(
    db: AsyncSession,
    topic_id: int,
    admin_mode: bool = False,
    *,
    load_tags: bool = True,
) -> Optional[HotTopic]:
    result = await db.execute(
        select(HotTopic)
        .options(
            selectinload(HotTopic.sources),
            selectinload(HotTopic.tags) if load_tags else noload(HotTopic.tags),
            noload(HotTopic.article),
            noload(HotTopic.creator),
        )
        .where(HotTopic.id == topic_id)
    )
    topic = result.scalar_one_or_none()
    if not topic:
        return None
    if not admin_mode and topic.status != "published":
        return None

    if not admin_mode:
        topic.key_points_json = dict(topic.key_points_json or {})
        if topic.published_at:
            topic.key_points_json.setdefault(
                "last_modified",
                topic.updated_at.isoformat() if topic.updated_at else topic.published_at.isoformat(),
            )
            topic.key_points_json.setdefault("cache_max_age", HOTSPOT_DETAIL_MAX_AGE_SECONDS)

    return topic


async def _resolve_tags_batch(db: AsyncSession, tag_names: Iterable[str]) -> List[Tag]:
    cleaned_names: List[str] = []
    seen: set[str] = set()
    for raw in tag_names or []:
        cleaned = (raw or "").strip()
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        cleaned_names.append(cleaned)
    if not cleaned_names:
        return []

    existing_rows = (
        await db.execute(select(Tag).where(Tag.name.in_(cleaned_names)))
    ).scalars().all()
    by_name: Dict[str, Tag] = {t.name: t for t in existing_rows}

    created: List[Tag] = []
    for name in cleaned_names:
        if name not in by_name:
            tag = Tag(name=name, slug=slugify(name, lowercase=True))
            db.add(tag)
            by_name[name] = tag
            created.append(tag)
    if created:
        await db.flush()

    return [by_name[name] for name in cleaned_names]


async def create_hot_topic(
    db: AsyncSession,
    payload,
    created_by: Optional[int] = None,
):
    slug = (payload.slug or "").strip()
    if not slug:
        raise ValueError("slug 不能为空")

    existing = await db.scalar(
        select(HotTopic)
        .options(
            selectinload(HotTopic.sources),
            selectinload(HotTopic.tags),
            noload(HotTopic.article),
            noload(HotTopic.creator),
        )
        .where(HotTopic.slug == slug)
    )
    if existing and payload.upsert_strategy != "update":
        raise ValueError("slug 已存在，请更换 slug 或使用 update 策略")

    # Resolve tags in a single batch query before mutating relationship collections.
    new_tags = await _resolve_tags_batch(db, payload.tag_names or [])

    source_items = payload.sources or []
    new_sources: List[HotTopicSource] = []
    for src in source_items:
        source_url = _normalize_url(src.source_url)
        new_sources.append(
            HotTopicSource(
                source_type=src.source_type or "manual",
                source_name=src.source_name,
                source_domain=(src.source_domain or _extract_domain(source_url)) if source_url else src.source_domain,
                source_url=source_url,
                original_title=src.original_title,
                published_at=src.published_at,
                content_snippet=src.content_snippet,
                dedupe_hash=_hash_for_dedupe(src.original_title or payload.title, source_url),
                quality_score=src.quality_score or 0,
            )
        )

    final_status = payload.status if payload.status in {"draft", "published", "hidden", "scheduled"} else "draft"
    if payload.auto_publish:
        final_status = "published"

    if existing:
        topic = existing
        topic.topic_date = payload.topic_date
        topic.title = payload.title.strip()
        topic.slug = slug
        topic.summary = payload.summary
        topic.analysis_md = payload.analysis_md
        topic.key_points_json = payload.key_points_json or {}
        topic.heat_score = payload.heat_score or 0
        topic.primary_category = payload.primary_category
        # Relationships were selectinloaded above; assignment is safe.
        topic.sources = new_sources
        topic.tags = new_tags
    else:
        # Important: assign collections BEFORE flush. After flush the object is
        # persistent and async lazy-load of sources/tags raises MissingGreenlet.
        topic = HotTopic(
            topic_date=payload.topic_date,
            title=payload.title.strip(),
            slug=slug,
            summary=payload.summary,
            analysis_md=payload.analysis_md,
            key_points_json=payload.key_points_json or {},
            heat_score=payload.heat_score or 0,
            status="draft",
            primary_category=payload.primary_category,
            created_by=created_by,
            sources=new_sources,
            tags=new_tags,
        )
        db.add(topic)

    topic.status = final_status
    if final_status == "published":
        topic.published_at = payload.published_at or topic.published_at or datetime.now()
    elif payload.published_at is not None:
        topic.published_at = payload.published_at

    topic.article_id = None
    archive_path = _persist_hotspot_markdown(topic)
    if topic.key_points_json is None:
        topic.key_points_json = {}
    if isinstance(topic.key_points_json, dict):
        topic.key_points_json.setdefault("archive_markdown_path", archive_path)
        topic.key_points_json.setdefault("pipeline_state", "published" if final_status == "published" else "draft_ready")
        topic.key_points_json.setdefault("publish_pending", final_status != "published")

    await db.commit()
    await db.refresh(topic, attribute_names=["id", "status", "published_at", "created_at", "updated_at"])
    return topic


async def update_hot_topic(
    db: AsyncSession,
    topic: HotTopic,
    title: Optional[str] = None,
    summary: Optional[str] = None,
    analysis_md: Optional[str] = None,
    key_points_json: Optional[Dict[str, Any]] = None,
    heat_score: Optional[float] = None,
    primary_category: Optional[str] = None,
    tag_names: Optional[List[str]] = None,
    status: Optional[str] = None,
    published_at: Optional[datetime] = None,
):
    if title is not None:
        topic.title = title.strip()
    if summary is not None:
        topic.summary = summary
    if analysis_md is not None:
        topic.analysis_md = analysis_md
    if key_points_json is not None:
        topic.key_points_json = key_points_json
    if heat_score is not None:
        topic.heat_score = heat_score
    if primary_category is not None:
        topic.primary_category = primary_category

    if status is not None:
        topic.status = status
        if status == "published":
            topic.published_at = published_at or topic.published_at or datetime.now()

    if published_at is not None:
        topic.published_at = published_at

    if tag_names is not None:
        topic.tags = await _resolve_tags_batch(db, tag_names)

    # 热点不得同步到普通文章，确保 article_id 保持为空
    topic.article_id = None

    archive_path = _persist_hotspot_markdown(topic)
    if topic.key_points_json is None:
        topic.key_points_json = {}
    if isinstance(topic.key_points_json, dict):
        topic.key_points_json["archive_markdown_path"] = archive_path

    await db.commit()
    await db.refresh(topic, attribute_names=["id", "status", "published_at", "created_at", "updated_at"])
    return topic


async def publish_hot_topic(db: AsyncSession, topic: HotTopic, published_at: Optional[datetime] = None):
    topic.status = "published"
    topic.published_at = published_at or datetime.now()
    await _ensure_topic_article(db, topic)
    topic.article_id = None

    archive_path = _persist_hotspot_markdown(topic)
    if topic.key_points_json is None:
        topic.key_points_json = {}
    if isinstance(topic.key_points_json, dict):
        topic.key_points_json["archive_markdown_path"] = archive_path

    await db.commit()
    await db.refresh(topic, attribute_names=["id", "status", "published_at", "created_at", "updated_at"])
    return topic


async def hide_hot_topic(db: AsyncSession, topic: HotTopic):
    topic.status = "hidden"
    await db.commit()
    await db.refresh(topic, attribute_names=["id", "status", "published_at", "created_at", "updated_at"])
    return topic


async def list_hot_jobs(db: AsyncSession, page: int, page_size: int):
    query = select(HotFetchJob).order_by(HotFetchJob.id.desc())

    total = await db.scalar(select(func.count(HotFetchJob.id))) or 0

    offset = (page - 1) * page_size
    result = await db.execute(query.offset(offset).limit(page_size))
    items = result.scalars().all()
    return items, int(total)
