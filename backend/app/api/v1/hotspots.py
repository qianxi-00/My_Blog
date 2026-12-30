"""
每日热点 API
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
import hashlib
import json
import logging
from typing import Any, Optional, Iterable
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import and_, case, delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only, noload

from ...core.cache import build_public_json_response, set_private_no_store
from ...core.config import settings
from ...core.database import get_db
from ...core.deps import get_current_admin, get_current_admin_optional
from ...core.redis import (
    CacheKeys,
    cache_delete,
    cache_delete_pattern,
    cache_get_bytes,
    cache_set_bytes,
)
from ...models.admin import Admin
from ...models.comment import Comment
from ...models.article import Tag
from ...models.hot_topic import HotTopic, HotTopicBody, HotTopicSource, HotTopicTag
from ...schemas.common import PaginatedResponse
from ...schemas.hot_topic import (
    HotTopicAdminStatsResponse,
    HotTopicArchiveCount,
    HotTopicBatchRequest,
    HotTopicBatchResponse,
    HotTopicCreateRequest,
    HotTopicDetailResponse,
    HotTopicDomainCount,
    HotTopicFacetCount,
    HotTopicListItem,
    HotTopicMetaResponse,
    HotTopicPublishRequest,
    HotTopicSeriesCount,
    HotTopicSourceResponse,
    HotTopicTaskRunRequest,
    HotTopicTaskRunResponse,
    HotTopicUpdateRequest,
    HotFetchJobResponse,
    LearningPathItem,
    LearningPathOverview,
    SeriesLessonItem,
)
from ...services.cache_purge import purge_hotspot, schedule_purge
from ...services.hot_topic_service import (
    build_cst_today_published_clause,
    build_hotspot_search_clause,
    build_series_info,
    create_hot_topic,
    create_hot_topics_from_sources,
    ensure_hotspot_settings,
    get_adjacent_hot_topics,
    get_hot_topic_body,
    get_hot_topic_detail,
    hide_hot_topic,
    list_hot_jobs,
    list_hot_topics,
    load_topic_source_summary_map,
    load_topic_tag_names_map,
    publish_hot_topic,
    resolve_related_hotspots,
    update_hot_topic,
)
from ...services.sag2.sync_hook import schedule_sag2_sync

logger = logging.getLogger(__name__)
router = APIRouter()

CST = timezone(timedelta(hours=8))
FRONTEND_PAGE_SIZE_DEFAULT = 12
FRONTEND_PAGE_SIZE_MAX = 100
HOTSPOT_LIST_CACHE_TTL = 60
HOTSPOT_DETAIL_CACHE_TTL = 300
HOTSPOT_META_CACHE_TTL = 300
HOTSPOT_FEATURED_CACHE_TTL = 120
HOTSPOT_SOURCES_CACHE_TTL = 300


def _dedup_preserve_order(values: Iterable[str | None]) -> list[str]:
    seen = set()
    result: list[str] = []
    for value in values or []:
        if not value:
            continue
        cleaned = str(value).strip()
        if not cleaned or cleaned in seen:
            continue
        seen.add(cleaned)
        result.append(cleaned)
    return result


def _cache_key(prefix: str, **params) -> str:
    material = "&".join(f"{k}={v}" for k, v in sorted(params.items()) if v is not None)
    digest = hashlib.md5(material.encode("utf-8")).hexdigest()[:16]
    return f"hotspots:{prefix}:{digest}"


async def _invalidate_hotspot_caches() -> None:
    await cache_delete_pattern("hotspots:*")
    await cache_delete(CacheKeys.STATS_HOME_BOOTSTRAP)
    await cache_delete(CacheKeys.STATS_PUBLIC_OVERVIEW)


async def _best_effort_materialize_hotspot(
    db: AsyncSession,
    topic_id: Optional[int] = None,
    *,
    series_key_hint: Optional[str] = None,
) -> list[int]:
    sibling_ids: list[int] = []
    try:
        from ...services import prerender_service
        if topic_id is not None:
            await prerender_service.materialize_hotspot(
                db, topic_id, series_key_hint=series_key_hint
            )
            if series_key_hint:
                sibling_ids = await prerender_service.get_series_sibling_ids(
                    db, series_key_hint, exclude_id=topic_id
                )
        else:
            if series_key_hint:
                sibling_ids = await prerender_service.refresh_series_siblings(
                    db, series_key_hint
                )
            await prerender_service.materialize_global_snapshots(db)
    except ImportError:
        pass
    except Exception as exc:
        logger.warning("materialize_hotspot(%s) 失败: %s", topic_id, exc)
    if topic_id is not None:
        schedule_sag2_sync("hotspot", int(topic_id))
    return sibling_ids


def _clean_source_domain(raw_domain: Optional[str], raw_url: Optional[str] = None) -> Optional[str]:
    candidate = (raw_domain or "").strip().lower()
    if not candidate and raw_url:
        try:
            candidate = (urlparse(str(raw_url).strip()).netloc or "").strip().lower()
        except Exception:
            candidate = ""
    if "://" in candidate:
        try:
            candidate = (urlparse(candidate).netloc or "").strip().lower()
        except Exception:
            pass
    if "/" in candidate:
        candidate = candidate.split("/", 1)[0]
    if ":" in candidate:
        candidate = candidate.split(":", 1)[0]
    if candidate.startswith("www."):
        candidate = candidate[4:]
    return candidate or None


def _derive_source_type_from_domain(domain: str) -> str:
    dom = (domain or "").strip().lower()
    if dom == "arxiv.org" or dom.endswith(".arxiv.org"):
        return "arxiv"
    if dom == "github.com" or dom.endswith(".github.com") or dom.endswith(".githubusercontent.com"):
        return "github"
    if dom == "huggingface.co" or dom.endswith(".huggingface.co") or dom == "hf.co":
        return "huggingface"
    return "web"


def _normalized_source_domains(sources: Iterable) -> list[str]:
    domains = [
        _clean_source_domain(getattr(s, "source_domain", None), getattr(s, "source_url", None))
        for s in (sources or [])
    ]
    return _dedup_preserve_order(domains)


def _normalized_source_types(sources: Iterable, domains: Optional[list[str]] = None) -> list[str]:
    explicit = [
        s.lower()
        for s in _dedup_preserve_order([getattr(s, "source_type", None) for s in (sources or [])])
        if s.lower() != "manual"
    ]
    if explicit:
        return explicit
    resolved_domains = domains if domains is not None else _normalized_source_domains(sources)
    if not resolved_domains:
        return []
    return _dedup_preserve_order([_derive_source_type_from_domain(d) for d in resolved_domains])


def _parse_tags_json(raw: Any) -> list[str]:
    if not raw:
        return []
    if isinstance(raw, (list, tuple, set)):
        return [str(item).strip() for item in raw if item and str(item).strip()]
    if isinstance(raw, str):
        text_val = raw.strip()
        if not text_val:
            return []
        try:
            parsed = json.loads(text_val)
            if isinstance(parsed, list):
                return [str(item).strip() for item in parsed if item and str(item).strip()]
        except Exception:
            return [part.strip() for part in text_val.split(",") if part.strip()]
    return []


def _merged_topic_tags(topic, extra_tags: Optional[Iterable[str]] = None) -> list[str]:
    candidates: list[str] = []
    # 0. Explicit direct SQL hot_topic_tags lookup (immune to ORM refresh/identity-map staleness)
    for name in extra_tags or []:
        if name:
            candidates.append(str(name).strip())
    # 1. ORM M2M tags (prefer already-loaded __dict__ entry to never trigger async lazy-load)
    topic_dict = getattr(topic, "__dict__", {})
    orm_tags = topic_dict["tags"] if "tags" in topic_dict else getattr(topic, "tags", None)
    for t in orm_tags or []:
        name = getattr(t, "name", None) if not isinstance(t, str) else t
        if name:
            candidates.append(str(name).strip())
    # 2. Optional tags_json column/attribute (JSON list)
    candidates.extend(_parse_tags_json(getattr(topic, "tags_json", None)))
    # 3. Already-loaded key_points_json["tags"] / ["keywords"] (avoid triggering lazy load)
    kp = topic_dict.get("key_points_json")
    if isinstance(kp, dict):
        if kp.get("tags"):
            candidates.extend(_parse_tags_json(kp.get("tags")))
        if kp.get("keywords"):
            candidates.extend(_parse_tags_json(kp.get("keywords")))
    # 4. Normalized LLM topic_tag
    topic_tag = getattr(topic, "topic_tag", None)
    if topic_tag:
        candidates.append(str(topic_tag).strip())

    placeholders = {"无", "无标签", "暂无标签", "-", "none", "null", "n/a"}

    # Deduplicate (case-insensitive) and drop empty placeholders
    seen_lower: set[str] = set()
    merged: list[str] = []
    for item in candidates:
        cleaned = (item or "").strip().lstrip("#").strip()
        if not cleaned or cleaned.lower() in placeholders:
            continue
        key = cleaned.lower()
        if key in seen_lower:
            continue
        seen_lower.add(key)
        merged.append(cleaned)

    # Drop generic bare "AI" if more meaningful labels exist
    if len(merged) > 1:
        filtered = [t for t in merged if t.lower() != "ai"]
        if filtered:
            merged = filtered

    # 5. Final graceful fallback when a hotspot has primary_category but no tags yet
    if not merged:
        fallback_cat = (getattr(topic, "primary_category", None) or "").strip()
        if fallback_cat and fallback_cat.lower() not in placeholders:
            merged.append(fallback_cat)
    return merged


def _parse_toc_json(raw: Any) -> list[dict[str, Any]]:
    if not raw:
        return []
    if isinstance(raw, list):
        return raw
    if isinstance(raw, str):
        try:
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []


async def _get_hotspot_comment_counts(db: AsyncSession, topic_ids: Iterable[int]) -> dict[int, int]:
    ids = [int(topic_id) for topic_id in topic_ids if topic_id is not None]
    if not ids:
        return {}

    result = await db.execute(
        select(Comment.target_id, func.count(Comment.id))
        .where(Comment.target_type == "hotspot")
        .where(Comment.status == "approved")
        .where(Comment.target_id.in_(ids))
        .group_by(Comment.target_id)
    )
    return {int(target_id): int(count) for target_id, count in result.all()}


def _to_list_item(
    topic,
    comment_count: int = 0,
    explicit_tags: Optional[Iterable[str]] = None,
    explicit_sources: Optional[Iterable] = None,
) -> HotTopicListItem:
    if explicit_sources is not None:
        sources = list(explicit_sources)
    else:
        topic_dict = getattr(topic, "__dict__", {})
        sources = topic_dict.get("sources") or []
    source_domains = _normalized_source_domains(sources)
    source_types = _normalized_source_types(sources, domains=source_domains)
    return HotTopicListItem(
        id=topic.id,
        topic_date=topic.topic_date,
        title=topic.title,
        slug=topic.slug,
        summary=topic.summary,
        heat_score=topic.heat_score,
        status=topic.status,
        primary_category=topic.primary_category,
        topic_tag=topic.topic_tag,
        series_key=getattr(topic, "series_key", None),
        series_title=getattr(topic, "series_title", None),
        lesson_order=getattr(topic, "lesson_order", None),
        difficulty_level=getattr(topic, "difficulty_level", None),
        review_score=getattr(topic, "review_score", None),
        published_at=topic.published_at,
        article_id=topic.article_id,
        comment_count=comment_count,
        source_count=len(sources),
        tags=_merged_topic_tags(topic, extra_tags=explicit_tags),
        source_type=source_types[0] if source_types else None,
        source_types=source_types,
        source_domains=source_domains,
        created_at=topic.created_at,
    )


def _normalize_markdown_payload(value: Optional[str]) -> Optional[str]:
    if not value:
        return value
    if ("\n" not in value and "\r" not in value) and ("\\n" in value or "\\r" in value):
        return value.replace("\\r\\n", "\n").replace("\\n", "\n").replace("\\r", "\n")
    return value


def _to_detail(
    topic,
    comment_count: int = 0,
    body: Optional[HotTopicBody] = None,
    prev_item: Optional[dict[str, Any]] = None,
    next_item: Optional[dict[str, Any]] = None,
    series_info: Optional[dict[str, Any]] = None,
    related_hotspots: Optional[list[dict[str, Any]]] = None,
    omit_md_if_rendered: bool = False,
    explicit_tags: Optional[Iterable[str]] = None,
) -> HotTopicDetailResponse:
    sources = topic.sources or []
    source_domains = _normalized_source_domains(sources)
    source_types = _normalized_source_types(sources, domains=source_domains)
    rendered_html = body.rendered_html if body else None
    has_rendered_html = bool(rendered_html and rendered_html.strip())
    if omit_md_if_rendered and has_rendered_html:
        normalized_analysis_md: Optional[str] = ""
    else:
        analysis_md = (body.analysis_md if body and body.analysis_md else None) or topic.analysis_md
        normalized_analysis_md = _normalize_markdown_payload(analysis_md)
    toc = _parse_toc_json(body.toc_json) if body else []
    return HotTopicDetailResponse(
        id=topic.id,
        topic_date=topic.topic_date,
        title=topic.title,
        slug=topic.slug,
        summary=topic.summary,
        analysis_md=normalized_analysis_md,
        key_points_json=topic.key_points_json,
        heat_score=topic.heat_score,
        status=topic.status,
        primary_category=topic.primary_category,
        topic_tag=topic.topic_tag,
        series_key=getattr(topic, "series_key", None),
        series_title=getattr(topic, "series_title", None),
        lesson_order=getattr(topic, "lesson_order", None),
        difficulty_level=getattr(topic, "difficulty_level", None),
        review_score=getattr(topic, "review_score", None),
        series_info=series_info,
        related_hotspots=related_hotspots or [],
        published_at=topic.published_at,
        article_id=topic.article_id,
        comment_count=comment_count,
        source_count=len(sources),
        source_type=source_types[0] if source_types else None,
        source_types=source_types,
        source_domains=source_domains,
        tags=_merged_topic_tags(topic, extra_tags=explicit_tags),
        sources=[HotTopicSourceResponse.model_validate(s) for s in sources],
        rendered_html=rendered_html,
        toc=toc,
        prev=prev_item,
        next=next_item,
        created_at=topic.created_at,
        updated_at=topic.updated_at,
    )


def _hotspot_public_filters(
    resolved_search: Optional[str] = None,
    resolved_from_date: Optional[date] = None,
    resolved_to_date: Optional[date] = None,
):
    filters = [HotTopic.status == "published"]
    if resolved_search:
        filters.append(build_hotspot_search_clause(resolved_search))
    if resolved_from_date:
        filters.append(HotTopic.topic_date >= resolved_from_date)
    if resolved_to_date:
        filters.append(HotTopic.topic_date <= resolved_to_date)
    return filters


@router.get("", response_model=PaginatedResponse[HotTopicListItem])
async def get_hotspots(
    request: Request,
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(FRONTEND_PAGE_SIZE_DEFAULT, ge=1, le=FRONTEND_PAGE_SIZE_MAX),
    status_filter: Optional[str] = Query(None, alias="status"),
    search: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
    tag: Optional[str] = Query(None),
    source: Optional[str] = Query(None, description="来源域名或来源类型"),
    source_type: Optional[str] = Query(None),
    source_domain: Optional[str] = Query(None, description="来源域名筛选"),
    topic_date: Optional[date] = Query(None),
    topic_date_from: Optional[date] = Query(None),
    topic_date_to: Optional[date] = Query(None),
    from_date: Optional[date] = Query(None, alias="from"),
    to_date: Optional[date] = Query(None, alias="to"),
    primary_category: Optional[str] = Query(None),
    category: Optional[str] = Query(None),
    topic_tag: Optional[str] = Query(None),
    series_key: Optional[str] = Query(None),
    series_slug: Optional[str] = Query(None, description="教学专栏 slug（series_key 别名）"),
    curriculum_only: bool = Query(False, description="仅看教学专栏讲次（series_key 非空）"),
    published_today: bool = Query(False, description="仅看今日已发布热点（CST UTC+8）"),
    sort: Optional[str] = Query("latest"),
    sort_by: Optional[str] = Query(None, description="服务端排序字段: published_at/heat_score/review_score/created_at/lesson_order"),
    sort_order: Optional[str] = Query("desc", description="排序方向: asc/desc"),
    db: AsyncSession = Depends(get_db),
    admin: Optional[Admin] = Depends(get_current_admin_optional),
):
    admin_mode = admin is not None
    resolved_search = (q or search or "").strip() or None
    resolved_category = (category or primary_category or "").strip() or None
    resolved_topic_tag = (topic_tag or "").strip() or None
    resolved_series_key = (series_key or series_slug or "").strip() or None
    resolved_source = (source_domain or source_type or source or "").strip() or None
    resolved_sort_by = (sort_by or "").strip().lower() or None
    resolved_sort_order = (sort_order or "desc").strip().lower()
    if resolved_sort_order not in ("asc", "desc"):
        resolved_sort_order = "desc"
    if resolved_sort_by not in {None, "published_at", "heat_score", "review_score", "created_at", "lesson_order"}:
        resolved_sort_by = None
    resolved_from_date = topic_date_from or from_date
    resolved_to_date = topic_date_to or to_date

    if resolved_source and resolved_source.lower() == "manual":
        resolved_source = "__manual_blocked__"

    cache_key: Optional[str] = None
    if admin_mode:
        set_private_no_store(response)
    else:
        normalized_sort_key = (sort or "latest").strip().lower() or "latest"
        cache_key = _cache_key(
            "list_v3",
            page=page,
            page_size=page_size,
            search=resolved_search,
            tag=tag,
            source=resolved_source,
            topic_date=topic_date,
            from_date=resolved_from_date,
            to_date=resolved_to_date,
            category=resolved_category,
            topic_tag=resolved_topic_tag,
            series_key=resolved_series_key,
            curriculum_only=curriculum_only or None,
            published_today=datetime.now(CST).date().isoformat() if published_today else None,
            sort=normalized_sort_key,
            sort_by=resolved_sort_by,
            sort_order=resolved_sort_order if resolved_sort_by else None,
        )
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(request, hit[0], hit[1])

    items, total = await list_hot_topics(
        db=db,
        page=page,
        page_size=page_size,
        status_filter=status_filter,
        search=resolved_search,
        tag=tag,
        source_domain=resolved_source,
        topic_date=topic_date,
        from_date=resolved_from_date,
        to_date=resolved_to_date,
        primary_category=resolved_category,
        topic_tag=resolved_topic_tag,
        series_key=resolved_series_key,
        curriculum_only=curriculum_only,
        published_today=published_today,
        sort=sort,
        sort_by=resolved_sort_by,
        sort_order=resolved_sort_order,
        admin_mode=admin_mode,
    )
    item_ids = [i.id for i in items]
    comment_counts = await _get_hotspot_comment_counts(db, item_ids)
    tag_map = await load_topic_tag_names_map(db, item_ids)
    source_map = await load_topic_source_summary_map(db, item_ids)

    resp = PaginatedResponse(
        data=[
            _to_list_item(
                i,
                comment_count=comment_counts.get(i.id, 0),
                explicit_tags=tag_map.get(i.id),
                explicit_sources=source_map.get(i.id, ()),
            )
            for i in items
        ],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )

    if not admin_mode and cache_key:
        raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=HOTSPOT_LIST_CACHE_TTL)
        return build_public_json_response(request, raw_bytes, etag)

    return resp


@router.get("/admin/stats", response_model=HotTopicAdminStatsResponse)
async def get_hotspots_admin_stats(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    """管理员热点全库聚合统计（无缓存，彻底替代前端 page_size=100 截断统计）"""
    set_private_no_store(response)

    is_today_published = build_cst_today_published_clause()
    is_curriculum = and_(HotTopic.series_key.is_not(None), HotTopic.series_key != "")

    agg_row = (
        await db.execute(
            select(
                func.count(HotTopic.id),
                func.sum(case((HotTopic.status == "published", 1), else_=0)),
                func.sum(case((HotTopic.status == "draft", 1), else_=0)),
                func.sum(case((HotTopic.status == "hidden", 1), else_=0)),
                func.sum(case((is_today_published, 1), else_=0)),
                func.sum(case((is_curriculum, 1), else_=0)),
                func.avg(HotTopic.review_score),
                func.sum(case((HotTopic.status == "scheduled", 1), else_=0)),
            )
        )
    ).one()

    cat_rows = (
        await db.execute(
            select(HotTopic.primary_category, func.count(HotTopic.id))
            .where(HotTopic.primary_category.is_not(None), HotTopic.primary_category != "")
            .group_by(HotTopic.primary_category)
            .order_by(func.count(HotTopic.id).desc(), HotTopic.primary_category.asc())
        )
    ).all()
    categories = [HotTopicFacetCount(name=str(name), count=int(cnt or 0)) for name, cnt in cat_rows if name]

    domain_rows = (
        await db.execute(
            select(HotTopicSource.source_domain, HotTopicSource.source_url, HotTopicSource.topic_id)
        )
    ).all()
    domain_topics: dict[str, set[int]] = {}
    for raw_dom, raw_url, tid in domain_rows:
        dom = _clean_source_domain(raw_dom, raw_url)
        if dom and tid is not None:
            domain_topics.setdefault(dom, set()).add(int(tid))
    source_domains = [
        HotTopicDomainCount(domain=dom, count=len(tids))
        for dom, tids in sorted(domain_topics.items(), key=lambda kv: (-len(kv[1]), kv[0]))[:30]
    ]

    track_title_map: dict[str, str] = {}
    try:
        from ...services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS
        for track in CURRICULUM_TRACKS:
            skey = str(track.get("series_key") or "").strip()
            if skey:
                track_title_map[skey] = str(track.get("series_title") or track.get("title") or skey)
    except Exception:
        pass

    series_rows = (
        await db.execute(
            select(
                HotTopic.series_key,
                func.max(HotTopic.series_title),
                func.count(HotTopic.id),
            )
            .where(HotTopic.series_key.is_not(None), HotTopic.series_key != "")
            .group_by(HotTopic.series_key)
            .order_by(func.count(HotTopic.id).desc(), HotTopic.series_key.asc())
        )
    ).all()
    series = [
        HotTopicSeriesCount(
            slug=str(slug),
            title=track_title_map.get(str(slug)) or (str(title).strip() if title else str(slug)),
            count=int(cnt or 0),
        )
        for slug, title, cnt in series_rows
        if slug
    ]

    avg_score = round(float(agg_row[6]), 1) if agg_row[6] is not None else None
    return HotTopicAdminStatsResponse(
        total=int(agg_row[0] or 0),
        published=int(agg_row[1] or 0),
        scheduled=int(agg_row[7] or 0),
        draft=int(agg_row[2] or 0),
        hidden=int(agg_row[3] or 0),
        today_published=int(agg_row[4] or 0),
        curriculum_count=int(agg_row[5] or 0),
        avg_review_score=avg_score,
        categories=categories,
        source_domains=source_domains,
        series=series,
    )


@router.post("/admin/batch", response_model=HotTopicBatchResponse)
async def batch_hotspots_action(
    payload: HotTopicBatchRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    """管理员批量治理热点（发布 / 隐藏 / 转草稿 / 删除）"""
    set_private_no_store(response)

    unique_ids = list(dict.fromkeys(int(i) for i in payload.ids if int(i) > 0))
    if not unique_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="ids 不能为空")

    rows = (
        await db.execute(
            select(HotTopic)
            .options(
                load_only(
                    HotTopic.id,
                    HotTopic.status,
                    HotTopic.published_at,
                    HotTopic.series_key,
                ),
                noload(HotTopic.article),
                noload(HotTopic.creator),
                noload(HotTopic.sources),
                noload(HotTopic.tags),
            )
            .where(HotTopic.id.in_(unique_ids))
        )
    ).scalars().all()
    by_id = {int(t.id): t for t in rows}
    affected_ids = [i for i in unique_ids if i in by_id]
    not_found_ids = [i for i in unique_ids if i not in by_id]

    if affected_ids:
        affected_series_keys: set[str] = {
            str(getattr(by_id[tid], "series_key", None) or "").strip()
            for tid in affected_ids
            if getattr(by_id[tid], "series_key", None)
        }
        now = datetime.now()
        if payload.action == "publish":
            for tid in affected_ids:
                topic = by_id[tid]
                topic.status = "published"
                if topic.published_at is None:
                    topic.published_at = now
        elif payload.action == "hide":
            for tid in affected_ids:
                by_id[tid].status = "hidden"
        elif payload.action == "draft":
            for tid in affected_ids:
                by_id[tid].status = "draft"
        elif payload.action == "delete":
            await db.execute(
                delete(Comment).where(
                    Comment.target_type == "hotspot",
                    Comment.target_id.in_(affected_ids),
                )
            )
            await db.execute(delete(HotTopicBody).where(HotTopicBody.topic_id.in_(affected_ids)))
            await db.execute(delete(HotTopicSource).where(HotTopicSource.topic_id.in_(affected_ids)))
            await db.execute(delete(HotTopicTag).where(HotTopicTag.topic_id.in_(affected_ids)))
            await db.execute(delete(HotTopic).where(HotTopic.id.in_(affected_ids)))

        await db.commit()
        await _invalidate_hotspot_caches()

        purge_extra_ids: list[int] = list(affected_ids)
        if payload.action != "delete" and len(affected_ids) <= 10:
            for tid in affected_ids:
                skey = str(getattr(by_id[tid], "series_key", None) or "").strip() or None
                sibs = await _best_effort_materialize_hotspot(db, tid, series_key_hint=skey)
                purge_extra_ids.extend(sibs)
        for skey in affected_series_keys:
            sibs = await _best_effort_materialize_hotspot(db, None, series_key_hint=skey)
            purge_extra_ids.extend(sibs)
        for tid in affected_ids:
            schedule_sag2_sync("hotspot", tid)
        await _best_effort_materialize_hotspot(db, None)
        schedule_purge(purge_hotspot(extra_topic_ids=purge_extra_ids))

    action_labels = {
        "publish": "发布",
        "hide": "隐藏",
        "draft": "转为草稿",
        "delete": "删除",
    }
    label = action_labels.get(payload.action, payload.action)
    return HotTopicBatchResponse(
        action=payload.action,
        affected=len(affected_ids),
        affected_ids=affected_ids,
        not_found_ids=not_found_ids,
        message=f"已批量{label} {len(affected_ids)} 条热点",
    )



@router.get("/featured", response_model=list[HotTopicListItem])
async def get_hotspots_featured(
    request: Request,
    limit: int = Query(3, ge=1, le=10),
    db: AsyncSession = Depends(get_db),
):
    cache_key = _cache_key("featured_v3", limit=limit)
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    items, _ = await list_hot_topics(
        db=db,
        page=1,
        page_size=limit,
        sort="hottest",
        admin_mode=False,
        include_total=False,
    )
    item_ids = [i.id for i in items]
    comment_counts = await _get_hotspot_comment_counts(db, item_ids)
    tag_map = await load_topic_tag_names_map(db, item_ids)
    source_map = await load_topic_source_summary_map(db, item_ids)
    resp = [
        _to_list_item(
            i,
            comment_count=comment_counts.get(i.id, 0),
            explicit_tags=tag_map.get(i.id),
            explicit_sources=source_map.get(i.id, ()),
        ).model_dump(mode="json")
        for i in items
    ]
    raw_bytes, etag = await cache_set_bytes(cache_key, resp, ttl=HOTSPOT_FEATURED_CACHE_TTL)
    return build_public_json_response(request, raw_bytes, etag)


@router.get("/meta", response_model=HotTopicMetaResponse)
async def get_hotspots_meta(
    request: Request,
    search: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
    topic_date_from: Optional[date] = Query(None),
    topic_date_to: Optional[date] = Query(None),
    from_date: Optional[date] = Query(None, alias="from"),
    to_date: Optional[date] = Query(None, alias="to"),
    tag_limit: int = Query(50, ge=1, le=500),
    domain_limit: int = Query(50, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
):
    resolved_search = (q or search or "").strip() or None
    resolved_from_date = topic_date_from or from_date
    resolved_to_date = topic_date_to or to_date

    cache_key = _cache_key(
        "meta",
        search=resolved_search,
        from_date=resolved_from_date,
        to_date=resolved_to_date,
        tag_limit=tag_limit,
        domain_limit=domain_limit,
    )
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    filters = _hotspot_public_filters(
        resolved_search=resolved_search,
        resolved_from_date=resolved_from_date,
        resolved_to_date=resolved_to_date,
    )

    total_published = await db.scalar(select(func.count(HotTopic.id)).where(*filters)) or 0

    featured_result = await db.execute(
        select(HotTopic.id)
        .where(*filters)
        .order_by(
            HotTopic.heat_score.desc(),
            HotTopic.published_at.desc(),
            HotTopic.id.desc(),
        )
        .limit(3)
    )
    featured_ids = [row[0] for row in featured_result.all()]

    category_result = await db.execute(
        select(HotTopic.primary_category, func.count(HotTopic.id))
        .where(*filters)
        .where(HotTopic.primary_category.isnot(None))
        .group_by(HotTopic.primary_category)
        .order_by(func.count(HotTopic.id).desc(), HotTopic.primary_category.asc())
    )
    category_counts = [
        HotTopicFacetCount(name=name, count=int(count))
        for name, count in category_result.all()
        if name
    ]

    topic_tag_result = await db.execute(
        select(HotTopic.topic_tag, func.count(HotTopic.id))
        .where(*filters)
        .where(HotTopic.topic_tag.isnot(None))
        .where(HotTopic.topic_tag != "")
        .group_by(HotTopic.topic_tag)
        .order_by(func.count(HotTopic.id).desc(), HotTopic.topic_tag.asc())
    )
    topic_tag_counts = [
        HotTopicFacetCount(name=name, count=int(count))
        for name, count in topic_tag_result.all()
        if name
    ]

    tag_result = await db.execute(
        select(Tag.name, func.count(func.distinct(HotTopic.id)))
        .select_from(HotTopic)
        .join(HotTopic.tags)
        .where(*filters)
        .group_by(Tag.name)
        .order_by(func.count(func.distinct(HotTopic.id)).desc(), Tag.name.asc())
        .limit(tag_limit)
    )
    tag_counts = [
        HotTopicFacetCount(name=name, count=int(count))
        for name, count in tag_result.all()
        if name
    ]

    source_type_result = await db.execute(
        select(HotTopicSource.source_type, func.count(func.distinct(HotTopic.id)))
        .select_from(HotTopic)
        .join(HotTopic.sources)
        .where(*filters)
        .where(HotTopicSource.source_type != "manual")
        .group_by(HotTopicSource.source_type)
        .order_by(func.count(func.distinct(HotTopic.id)).desc(), HotTopicSource.source_type.asc())
    )
    source_type_counts = [
        HotTopicFacetCount(name=name, count=int(count))
        for name, count in source_type_result.all()
        if name
    ]

    source_domain_result = await db.execute(
        select(HotTopicSource.source_domain, func.count(func.distinct(HotTopic.id)))
        .select_from(HotTopic)
        .join(HotTopic.sources)
        .where(*filters)
        .where(HotTopicSource.source_domain.isnot(None))
        .group_by(HotTopicSource.source_domain)
        .order_by(func.count(func.distinct(HotTopic.id)).desc(), HotTopicSource.source_domain.asc())
        .limit(domain_limit)
    )
    source_domain_counts = [
        HotTopicFacetCount(name=name, count=int(count))
        for name, count in source_domain_result.all()
        if name
    ]

    month_expr = (
        func.strftime("%Y-%m", HotTopic.topic_date)
        if settings.DB_TYPE == "sqlite"
        else func.date_format(HotTopic.topic_date, "%Y-%m")
    )
    archive_result = await db.execute(
        select(month_expr, func.count(HotTopic.id))
        .where(*filters)
        .group_by(month_expr)
        .order_by(month_expr.desc())
    )
    archive_month_counts = [
        HotTopicArchiveCount(month=month, count=int(count))
        for month, count in archive_result.all()
        if month
    ]

    resp = HotTopicMetaResponse(
        total_published=int(total_published),
        featured_ids=featured_ids,
        category_counts=category_counts,
        topic_tag_counts=topic_tag_counts,
        tag_counts=tag_counts,
        source_type_counts=source_type_counts,
        source_domain_counts=source_domain_counts,
        archive_month_counts=archive_month_counts,
    )
    raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=HOTSPOT_META_CACHE_TTL)
    return build_public_json_response(request, raw_bytes, etag)


@router.get("/paths", response_model=LearningPathOverview)
async def get_hotspot_learning_paths(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """返回一期 5 条结构化 AI 系统教学路径及当前已发布讲次进度。"""
    cache_key = _cache_key("paths", phase="phase1")
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    try:
        from ...services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS
    except Exception:
        CURRICULUM_TRACKS = []

    rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.slug,
                HotTopic.series_key,
                HotTopic.lesson_order,
                HotTopic.difficulty_level,
                HotTopic.review_score,
            )
            .where(HotTopic.status == "published")
            .where(HotTopic.series_key.isnot(None))
            .where(HotTopic.series_key != "")
            .order_by(
                func.coalesce(HotTopic.lesson_order, 999999).asc(),
                func.coalesce(HotTopic.review_score, 0).desc(),
                HotTopic.id.desc(),
            )
        )
    ).all()

    lessons_by_track: dict[str, list[SeriesLessonItem]] = {}
    seen_lesson_keys: set[tuple[str, int]] = set()
    for row in rows:
        key = (row.series_key or "").strip()
        if not key:
            continue
        if row.lesson_order is not None and int(row.lesson_order) > 0:
            dedup_key = (key, int(row.lesson_order))
            if dedup_key in seen_lesson_keys:
                continue
            seen_lesson_keys.add(dedup_key)
        lessons_by_track.setdefault(key, []).append(
            SeriesLessonItem(
                id=int(row.id),
                title=row.title,
                slug=row.slug,
                lesson_order=row.lesson_order,
                difficulty_level=row.difficulty_level,
            )
        )

    track_items: list[LearningPathItem] = []
    total_lessons_all = 0
    published_lessons_all = 0

    for track in CURRICULUM_TRACKS:
        skey = track["series_key"]
        lessons = lessons_by_track.get(skey, [])
        declared_total = int(track.get("total_lessons") or len(track.get("lessons") or []) or len(lessons))
        pub_cnt = min(declared_total, len(lessons)) if declared_total > 0 else len(lessons)
        total_lessons_all += declared_total
        published_lessons_all += pub_cnt
        track_items.append(
            LearningPathItem(
                series_key=skey,
                title=track.get("series_title") or track.get("title") or skey,
                subtitle=track.get("subtitle"),
                description=track.get("description"),
                phase=track.get("phase") or "phase1",
                phase_label=track.get("phase_label") or "一期",
                difficulty_level=track.get("difficulty_range") or track.get("difficulty_level"),
                beginner_friendly=bool(track.get("beginner_friendly", False)),
                primary_category=track.get("primary_category"),
                total_lessons=declared_total,
                published_count=pub_cnt,
                completed=(declared_total > 0 and pub_cnt >= declared_total),
                lessons=lessons,
            )
        )

    phase1_items = [item for item in track_items if item.phase == "phase1"]
    phase1_completed = bool(phase1_items) and all(item.completed for item in phase1_items)
    resp = LearningPathOverview(
        phase="all",
        total_tracks=len(track_items),
        total_lessons=total_lessons_all,
        published_lessons=published_lessons_all,
        phase1_completed=phase1_completed,
        tracks=track_items,
    )
    raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=HOTSPOT_META_CACHE_TTL)
    return build_public_json_response(request, raw_bytes, etag)


@router.get("/{topic_id}", response_model=HotTopicDetailResponse)
async def get_hotspot_detail(
    topic_id: int,
    request: Request,
    response: Response,
    include_md: bool = Query(False, description="是否包含原始 Markdown（默认在存在预渲染 HTML 时精简省略）"),
    db: AsyncSession = Depends(get_db),
    admin: Optional[Admin] = Depends(get_current_admin_optional),
):
    admin_mode = admin is not None
    cache_key: Optional[str] = None
    if admin_mode:
        set_private_no_store(response)
    else:
        cache_key = _cache_key("detail_v4", topic_id=topic_id, include_md=include_md or None)
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(request, hit[0], hit[1])

    topic = await get_hot_topic_detail(db, topic_id, admin_mode=admin_mode, load_tags=False)
    if not topic:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="热点不存在")

    body = await get_hot_topic_body(db, topic.id)
    prev_item, next_item = await get_adjacent_hot_topics(db, topic)
    comment_counts = await _get_hotspot_comment_counts(db, [topic.id])
    tag_map = await load_topic_tag_names_map(db, [topic.id])
    series_info = await build_series_info(db, topic)
    related_hotspots = await resolve_related_hotspots(db, topic)
    resp = _to_detail(
        topic,
        comment_count=comment_counts.get(topic.id, 0),
        body=body,
        prev_item=prev_item,
        next_item=next_item,
        series_info=series_info,
        related_hotspots=related_hotspots,
        omit_md_if_rendered=(not admin_mode and not include_md),
        explicit_tags=tag_map.get(topic.id),
    )
    if not admin_mode and cache_key:
        raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=HOTSPOT_DETAIL_CACHE_TTL)
        return build_public_json_response(request, raw_bytes, etag)
    return resp


@router.get("/{topic_id}/sources", response_model=list[HotTopicSourceResponse])
async def get_hotspot_sources(
    topic_id: int,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Optional[Admin] = Depends(get_current_admin_optional),
):
    admin_mode = admin is not None
    cache_key: Optional[str] = None
    if admin_mode:
        set_private_no_store(response)
    else:
        cache_key = _cache_key("sources", topic_id=topic_id)
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(request, hit[0], hit[1])

    row = (await db.execute(select(HotTopic.id, HotTopic.status).where(HotTopic.id == topic_id))).first()
    if not row or (not admin_mode and row.status != "published"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="热点不存在")

    sources_result = await db.execute(
        select(HotTopicSource).where(HotTopicSource.topic_id == topic_id)
    )
    sources = sources_result.scalars().all()
    resp = [HotTopicSourceResponse.model_validate(s).model_dump(mode="json") for s in sources]
    if not admin_mode and cache_key:
        raw_bytes, etag = await cache_set_bytes(cache_key, resp, ttl=HOTSPOT_SOURCES_CACHE_TTL)
        return build_public_json_response(request, raw_bytes, etag)
    return resp


@router.post("", response_model=HotTopicDetailResponse, status_code=status.HTTP_201_CREATED)
async def create_hotspot_item(
    payload: HotTopicCreateRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    set_private_no_store(response)
    try:
        topic = await create_hot_topic(db, payload, created_by=admin.id if admin else None)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    await _invalidate_hotspot_caches()
    skey = getattr(topic, "series_key", None)
    sibs = await _best_effort_materialize_hotspot(db, topic.id, series_key_hint=skey)
    schedule_purge(purge_hotspot(topic.id, extra_topic_ids=sibs))
    body = await get_hot_topic_body(db, topic.id)
    comment_counts = await _get_hotspot_comment_counts(db, [topic.id])
    tag_map = await load_topic_tag_names_map(db, [topic.id])
    return _to_detail(topic, comment_count=comment_counts.get(topic.id, 0), body=body, explicit_tags=tag_map.get(topic.id))


@router.post("/tasks/run", response_model=HotTopicTaskRunResponse)
async def run_hotspot_task(
    request: HotTopicTaskRunRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    set_private_no_store(response)
    result = await create_hot_topics_from_sources(
        db=db,
        run_date=request.topic_date,
        trigger_mode="manual",
        source_overrides=[s.model_dump() for s in request.sources] if request.sources else None,
        auto_publish=request.auto_publish,
    )
    if result.get("created_topic_ids"):
        await _invalidate_hotspot_caches()
        for tid in result["created_topic_ids"]:
            await _best_effort_materialize_hotspot(db, tid)
        schedule_purge(purge_hotspot())
    return HotTopicTaskRunResponse(**result)


@router.get("/tasks/list", response_model=PaginatedResponse[HotFetchJobResponse])
async def get_hotspot_tasks(
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    set_private_no_store(response)
    items, total = await list_hot_jobs(db, page, page_size)
    return PaginatedResponse(
        data=[HotFetchJobResponse.model_validate(i) for i in items],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )


@router.put("/{topic_id}", response_model=HotTopicDetailResponse)
async def edit_hotspot(
    topic_id: int,
    response: Response,
    payload: HotTopicUpdateRequest,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    set_private_no_store(response)
    topic = await get_hot_topic_detail(db, topic_id, admin_mode=True)
    if not topic:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="热点不存在")

    prev_series_key = getattr(topic, "series_key", None)
    updated = await update_hot_topic(
        db,
        topic,
        title=payload.title,
        summary=payload.summary,
        analysis_md=payload.analysis_md,
        key_points_json=payload.key_points_json,
        heat_score=payload.heat_score,
        primary_category=payload.primary_category,
        tag_names=payload.tag_names,
        status=payload.status,
        published_at=payload.published_at,
    )
    await _invalidate_hotspot_caches()
    skey = getattr(updated, "series_key", None) or prev_series_key
    sibs = await _best_effort_materialize_hotspot(db, updated.id, series_key_hint=skey)
    schedule_purge(purge_hotspot(updated.id, extra_topic_ids=sibs))
    body = await get_hot_topic_body(db, updated.id)
    comment_counts = await _get_hotspot_comment_counts(db, [updated.id])
    tag_map = await load_topic_tag_names_map(db, [updated.id])
    return _to_detail(updated, comment_count=comment_counts.get(updated.id, 0), body=body, explicit_tags=tag_map.get(updated.id))


@router.post("/{topic_id}/publish", response_model=HotTopicDetailResponse)
async def publish_hotspot_item(
    topic_id: int,
    response: Response,
    payload: HotTopicPublishRequest,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    set_private_no_store(response)
    topic = await get_hot_topic_detail(db, topic_id, admin_mode=True)
    if not topic:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="热点不存在")

    updated = await publish_hot_topic(db, topic, published_at=payload.published_at)
    await _invalidate_hotspot_caches()
    skey = getattr(updated, "series_key", None)
    sibs = await _best_effort_materialize_hotspot(db, updated.id, series_key_hint=skey)
    schedule_purge(purge_hotspot(updated.id, extra_topic_ids=sibs))
    body = await get_hot_topic_body(db, updated.id)
    comment_counts = await _get_hotspot_comment_counts(db, [updated.id])
    tag_map = await load_topic_tag_names_map(db, [updated.id])
    return _to_detail(updated, comment_count=comment_counts.get(updated.id, 0), body=body, explicit_tags=tag_map.get(updated.id))


@router.post("/{topic_id}/hide", response_model=HotTopicDetailResponse)
async def hide_hotspot_item(
    topic_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    set_private_no_store(response)
    topic = await get_hot_topic_detail(db, topic_id, admin_mode=True, load_tags=False)
    if not topic:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="热点不存在")

    skey = getattr(topic, "series_key", None)
    updated = await hide_hot_topic(db, topic)
    await _invalidate_hotspot_caches()
    sibs = await _best_effort_materialize_hotspot(db, updated.id, series_key_hint=skey)
    schedule_purge(purge_hotspot(updated.id, extra_topic_ids=sibs))
    body = await get_hot_topic_body(db, updated.id)
    comment_counts = await _get_hotspot_comment_counts(db, [updated.id])
    tag_map = await load_topic_tag_names_map(db, [updated.id])
    return _to_detail(updated, comment_count=comment_counts.get(updated.id, 0), body=body, explicit_tags=tag_map.get(updated.id))


@router.delete("/{topic_id}")
async def delete_hotspot_item(
    topic_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    set_private_no_store(response)
    row = (
        await db.execute(select(HotTopic.id, HotTopic.series_key).where(HotTopic.id == topic_id))
    ).first()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="热点不存在")

    skey = row.series_key
    await db.execute(delete(Comment).where(Comment.target_type == "hotspot", Comment.target_id == topic_id))
    await db.execute(delete(HotTopicBody).where(HotTopicBody.topic_id == topic_id))
    await db.execute(delete(HotTopicSource).where(HotTopicSource.topic_id == topic_id))
    await db.execute(delete(HotTopicTag).where(HotTopicTag.topic_id == topic_id))
    await db.execute(delete(HotTopic).where(HotTopic.id == topic_id))
    await db.commit()
    await _invalidate_hotspot_caches()
    sibs = await _best_effort_materialize_hotspot(db, topic_id, series_key_hint=skey)
    schedule_sag2_sync("hotspot", topic_id)
    schedule_purge(purge_hotspot(topic_id, extra_topic_ids=sibs))
    return {"message": "删除成功"}


@router.post("/settings/init")
async def init_hotspot_settings(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    set_private_no_store(response)
    await ensure_hotspot_settings(db)
    return {"message": "热点默认配置已初始化"}
