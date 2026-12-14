"""
统计 API + 首屏聚合（home-bootstrap）+ 异步批量浏览量信标（beacon）
"""

from __future__ import annotations

import asyncio
from collections import Counter
from datetime import datetime, date, timedelta, timezone
import hashlib
import logging
import threading
from typing import Any, Dict, List, Optional, Set, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response, loads_bytes, set_private_no_store
from ...core.database import async_session_maker, get_db
from ...core.deps import get_current_admin
from ...core.redis import (
    CacheKeys,
    cache_delete,
    cache_get,
    cache_get_bytes,
    cache_set,
    cache_set_bytes,
)
from ...models.admin import Admin
from ...models.article import Article, ArticleTag, Tag
from ...models.comment import Comment
from ...models.forum import ForumThread
from ...models.hot_topic import HotTopic
from ...models.prompt import Prompt
from ...models.stats import PageView, DailyStat
from ...schemas.article import ArticleListResponse, TagResponse
from ...schemas.stats import (
    PageViewCreate, DailyStatResponse, DailyStatUpdate, StatsOverview, PopularArticle,
    PublicOverviewStats,
)
from ...services.hot_topic_service import list_hot_topics
from .articles import _article_list_options
from .hotspots import _get_hotspot_comment_counts, _to_list_item
from .settings import build_public_site_settings

logger = logging.getLogger(__name__)
router = APIRouter()

_CST = timezone(timedelta(hours=8))


def _today_cst() -> date:
    """统一以北京时间（UTC+8）统计自然日，避免 UTC 容器在 00:00~08:00 CST 错日。"""
    return datetime.now(_CST).date()


def _client_ip(request: Request) -> str:
    """提取真实访客 IP（优先 Cloudflare CF-Connecting-IP，其次 X-Forwarded-For 首跳）。"""
    cf_ip = (request.headers.get("cf-connecting-ip") or "").strip()
    if cf_ip:
        return cf_ip[:64]
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        return xff.split(",")[0].strip()[:64]
    return request.client.host if request.client else ""


# ====================================
# 异步批量浏览量 & 访客聚合器（每 15s 单事务刷盘）
# ====================================
_BEACON_FLUSH_INTERVAL_SECONDS = 15
_BEACON_MAX_PENDING_KEYS = 10000
_MAX_DAILY_VISITOR_HASHES = 100000
_beacon_lock = threading.Lock()
_beacon_counts: Counter[Tuple[str, int]] = Counter()
_seen_visitor_date: str = ""
_seen_visitor_hashes: Set[str] = set()
_pending_unique_visitors: Dict[str, int] = {}
_beacon_task: Optional[asyncio.Task] = None


def record_beacon_hit(target_type: str, target_id: int, visitor_ip: str = "") -> None:
    """将单次浏览计数与日独立访客去重写入内存状态（O(1)，零 DB 锁）。"""
    today_str = str(_today_cst())
    visitor_hash = ""
    if visitor_ip:
        visitor_hash = hashlib.sha256(f"{today_str}:{visitor_ip}".encode("utf-8")).hexdigest()[:16]

    with _beacon_lock:
        global _seen_visitor_date
        if _seen_visitor_date != today_str:
            _seen_visitor_date = today_str
            _seen_visitor_hashes.clear()

        if len(_beacon_counts) < _BEACON_MAX_PENDING_KEYS or (target_type, target_id) in _beacon_counts:
            _beacon_counts[(target_type, target_id)] += 1

        if visitor_hash and visitor_hash not in _seen_visitor_hashes:
            if len(_seen_visitor_hashes) < _MAX_DAILY_VISITOR_HASHES:
                _seen_visitor_hashes.add(visitor_hash)
            _pending_unique_visitors[today_str] = _pending_unique_visitors.get(today_str, 0) + 1


def _drain_beacon_counts() -> Tuple[Dict[Tuple[str, int], int], Dict[str, int]]:
    with _beacon_lock:
        if not _beacon_counts and not _pending_unique_visitors:
            return {}, {}
        drained = dict(_beacon_counts)
        uv_drained = dict(_pending_unique_visitors)
        _beacon_counts.clear()
        _pending_unique_visitors.clear()
        return drained, uv_drained


def _restore_beacon_counts(
    items: Dict[Tuple[str, int], int],
    uv_items: Optional[Dict[str, int]] = None,
) -> None:
    with _beacon_lock:
        for key, delta in items.items():
            if len(_beacon_counts) < _BEACON_MAX_PENDING_KEYS or key in _beacon_counts:
                _beacon_counts[key] += delta
        if uv_items:
            for d_str, uv_delta in uv_items.items():
                if uv_delta > 0:
                    _pending_unique_visitors[d_str] = _pending_unique_visitors.get(d_str, 0) + uv_delta


async def flush_view_beacons() -> int:
    """将内存聚合的浏览计数与独立访客增量在单条 SQLite 事务中批量落盘。"""
    drained, uv_drained = _drain_beacon_counts()
    if not drained and not uv_drained:
        return 0

    article_deltas: Dict[int, int] = {}
    total_views_delta = 0
    article_views_delta = 0
    for (target_type, target_id), delta in drained.items():
        if delta <= 0:
            continue
        total_views_delta += delta
        if target_type == "article":
            article_deltas[target_id] = article_deltas.get(target_id, 0) + delta
            article_views_delta += delta

    today_str = str(_today_cst())
    total_uv_delta = sum(v for v in uv_drained.values() if v > 0)
    if total_views_delta <= 0 and total_uv_delta <= 0:
        return 0

    try:
        async with async_session_maker() as db:
            for article_id, delta in article_deltas.items():
                await db.execute(
                    update(Article)
                    .where(Article.id == article_id)
                    .values(view_count=func.coalesce(Article.view_count, 0) + delta)
                )

            daily_dates = set(uv_drained.keys())
            if total_views_delta > 0 or article_views_delta > 0:
                daily_dates.add(today_str)

            for d_str in sorted(daily_dates):
                tv_inc = total_views_delta if d_str == today_str else 0
                av_inc = article_views_delta if d_str == today_str else 0
                uv_inc = max(0, int(uv_drained.get(d_str, 0) or 0))
                if tv_inc == 0 and av_inc == 0 and uv_inc == 0:
                    continue

                daily_stat = (
                    await db.execute(select(DailyStat).where(DailyStat.date == d_str))
                ).scalar_one_or_none()
                if daily_stat is not None:
                    daily_stat.total_views = int(daily_stat.total_views or 0) + tv_inc
                    daily_stat.article_views = int(daily_stat.article_views or 0) + av_inc
                    daily_stat.unique_visitors = int(daily_stat.unique_visitors or 0) + uv_inc
                else:
                    db.add(
                        DailyStat(
                            date=d_str,
                            total_views=tv_inc,
                            unique_visitors=uv_inc,
                            article_views=av_inc,
                        )
                    )

            await db.commit()
        await cache_delete(CacheKeys.STATS_OVERVIEW)
        return total_views_delta
    except Exception as exc:
        logger.warning("flush_view_beacons 失败，将保留计数重试: %s", exc)
        _restore_beacon_counts(drained, uv_drained)
        return 0


async def _beacon_flush_loop(interval_seconds: int) -> None:
    while True:
        try:
            await asyncio.sleep(interval_seconds)
            await flush_view_beacons()
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.warning("view beacon flusher loop error: %s", exc)


def start_view_beacon_flusher(interval_seconds: int = _BEACON_FLUSH_INTERVAL_SECONDS) -> None:
    """在 FastAPI lifespan 启动时开启后台 15s 批量落盘协程。"""
    global _beacon_task
    if _beacon_task is not None and not _beacon_task.done():
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    _beacon_task = loop.create_task(_beacon_flush_loop(interval_seconds))


async def stop_view_beacon_flusher() -> None:
    """在 FastAPI lifespan 关闭前停止协程并执行最终一次落盘。"""
    global _beacon_task
    task = _beacon_task
    _beacon_task = None
    if task is not None and not task.done():
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass
    await flush_view_beacons()


async def build_home_bootstrap_payload(db: AsyncSession) -> Dict[str, Any]:
    """构造首页 1-RTT 聚合数据包（供 /stats/home-bootstrap 与静态快照共用）。"""
    public_settings = await build_public_site_settings(db)

    # Top 5 已发布文章（显式列投影，严禁读正文）
    articles_result = await db.execute(
        select(Article)
        .options(*_article_list_options())
        .where(Article.status == "published")
        .order_by(Article.published_at.desc(), Article.created_at.desc())
        .limit(5)
    )
    articles = articles_result.scalars().all()
    articles_payload = [ArticleListResponse.model_validate(a).model_dump(mode="json") for a in articles]

    # Top 8 最新已发布热点（走覆盖索引 + 列投影）
    hotspot_items, _ = await list_hot_topics(
        db=db,
        page=1,
        page_size=8,
        sort="latest",
        admin_mode=False,
    )
    comment_counts = await _get_hotspot_comment_counts(db, [item.id for item in hotspot_items])
    hotspots_payload = [
        _to_list_item(item, comment_count=comment_counts.get(item.id, 0)).model_dump(mode="json")
        for item in hotspot_items
    ]

    # Top 8 已发布文章关联的热门标签
    tags_result = await db.execute(
        select(Tag)
        .join(ArticleTag, ArticleTag.tag_id == Tag.id)
        .join(Article, Article.id == ArticleTag.article_id)
        .where(Article.status == "published")
        .group_by(Tag.id)
        .order_by(func.count(Article.id).desc(), Tag.name.asc())
        .limit(8)
    )
    tags = tags_result.scalars().all()
    tags_payload = [TagResponse.model_validate(t).model_dump(mode="json") for t in tags]

    return {
        "settings": public_settings.model_dump(mode="json"),
        "articles": articles_payload,
        "hotspots": hotspots_payload,
        "tags": tags_payload,
    }


@router.get("/home-bootstrap")
async def get_home_bootstrap(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """首页 1-RTT 聚合接口：一次返回 settings + 最新 5 篇文章 + 最新 8 篇热点 + 热门 8 标签。"""
    hit = await cache_get_bytes(CacheKeys.STATS_HOME_BOOTSTRAP)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    payload = await build_home_bootstrap_payload(db)
    raw_bytes, etag = await cache_set_bytes(CacheKeys.STATS_HOME_BOOTSTRAP, payload, ttl=60)
    return build_public_json_response(request, raw_bytes, etag)


@router.post("/beacon")
async def record_view_beacon(
    request: Request,
    response: Response,
):
    """异步浏览量上报（兼容 navigator.sendBeacon 的 text/plain 与 application/json）。"""
    set_private_no_store(response)
    raw_body = await request.body()
    if not raw_body:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="empty beacon payload")

    try:
        payload = loads_bytes(raw_body)
    except Exception:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid beacon json")

    if not isinstance(payload, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="invalid beacon object")

    target_type = str(payload.get("target_type") or "").strip().lower()
    if target_type not in ("article", "hotspot", "page"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="target_type must be article, hotspot, or page",
        )

    raw_id = payload.get("target_id", 1 if target_type == "page" else None)
    try:
        target_id = int(raw_id)
    except (TypeError, ValueError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="target_id must be a positive integer")
    if target_id <= 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="target_id must be a positive integer")

    record_beacon_hit(target_type, target_id, visitor_ip=_client_ip(request))
    return {"ok": True}


@router.get("/public-overview", response_model=PublicOverviewStats)
async def get_public_overview_stats(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """获取首页公开核心指标统计"""
    hit = await cache_get_bytes(CacheKeys.STATS_PUBLIC_OVERVIEW)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    articles_count = (await db.execute(
        select(func.count(Article.id)).where(Article.status == "published")
    )).scalar() or 0
    hotspots_count = (await db.execute(
        select(func.count(HotTopic.id)).where(HotTopic.status == "published")
    )).scalar() or 0
    prompts_count = (await db.execute(
        select(func.count(Prompt.id)).where(Prompt.status == "approved")
    )).scalar() or 0
    threads_count = (await db.execute(
        select(func.count(ForumThread.id))
        .where(ForumThread.status == "approved", ForumThread.is_hidden == False)
    )).scalar() or 0

    resp = PublicOverviewStats(
        articles_count=int(articles_count),
        hotspots_count=int(hotspots_count),
        prompts_count=int(prompts_count),
        threads_count=int(threads_count),
    )
    raw_bytes, etag = await cache_set_bytes(CacheKeys.STATS_PUBLIC_OVERVIEW, resp.model_dump(mode="json"), ttl=60)
    return build_public_json_response(request, raw_bytes, etag)


@router.post("/page-view")
async def record_page_view(
    page_view: PageViewCreate,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    """
    记录页面访问（公开）
    """
    set_private_no_store(response)
    view = PageView(
        page_path=page_view.page_path,
        article_id=page_view.article_id,
        ip_address=_client_ip(request) or None,
        user_agent=request.headers.get("user-agent"),
        referer=page_view.referer
    )

    db.add(view)
    await db.commit()

    return {"message": "已记录"}


@router.get("/overview", response_model=StatsOverview)
async def get_stats_overview(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    获取统计概览（管理员）
    """
    set_private_no_store(response)
    cached = await cache_get(CacheKeys.STATS_OVERVIEW)
    if cached:
        return cached

    today = _today_cst()
    today_start = datetime.combine(today, datetime.min.time()) - timedelta(hours=8)
    today_end = today_start + timedelta(days=1)

    result = await db.execute(
        select(func.count())
        .select_from(PageView)
        .where(PageView.created_at >= today_start)
        .where(PageView.created_at < today_end)
    )
    pv_today_views = result.scalar() or 0

    result = await db.execute(
        select(func.count(func.distinct(PageView.ip_address)))
        .where(PageView.created_at >= today_start)
        .where(PageView.created_at < today_end)
    )
    pv_today_visitors = result.scalar() or 0

    result = await db.execute(select(func.count(Article.id)))
    total_articles = result.scalar() or 0

    result = await db.execute(
        select(func.count(Comment.id)).where(Comment.status == "approved")
    )
    total_comments = result.scalar() or 0

    result = await db.execute(
        select(func.count(Comment.id)).where(Comment.status == "pending")
    )
    pending_comments = result.scalar() or 0

    result = await db.execute(
        select(DailyStat).where(DailyStat.date == str(today))
    )
    today_stat = result.scalar_one_or_none()
    today_views = max(int(pv_today_views), int(today_stat.total_views or 0) if today_stat else 0)
    today_visitors = max(int(pv_today_visitors), int(today_stat.unique_visitors or 0) if today_stat else 0)
    today_ai_calls = int(today_stat.ai_api_calls or 0) if today_stat else 0

    result = await db.execute(select(func.sum(DailyStat.ai_api_calls)))
    total_ai_calls = result.scalar() or 0

    resp = StatsOverview(
        today_views=today_views,
        today_visitors=today_visitors,
        total_articles=total_articles,
        total_comments=total_comments,
        pending_comments=pending_comments,
        today_ai_calls=today_ai_calls,
        total_ai_calls=total_ai_calls
    )
    await cache_set(CacheKeys.STATS_OVERVIEW, resp.model_dump(mode="json"), ttl=30)
    return resp


@router.get("/daily", response_model=List[DailyStatResponse])
async def get_daily_stats(
    response: Response,
    days: int = Query(7, ge=1, le=90),
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    获取每日统计（管理员）
    聚合 daily_stats（beacon 批量统计 + ai_api_calls）与历史 page_views / comments
    """
    set_private_no_store(response)
    today = _today_cst()
    start_date = today - timedelta(days=days - 1)
    start_dt = datetime.combine(start_date, datetime.min.time()) - timedelta(hours=8)

    pv_query = (
        select(
            func.date(PageView.created_at, "+8 hours").label("d"),
            func.count().label("total_views"),
            func.count(func.distinct(PageView.ip_address)).label("unique_visitors"),
            func.count(PageView.article_id).label("article_views"),
        )
        .where(PageView.created_at >= start_dt)
        .group_by(func.date(PageView.created_at, "+8 hours"))
    )
    pv_result = await db.execute(pv_query)
    pv_map: dict = {}
    for row in pv_result:
        day_str = str(row.d)
        pv_map[day_str] = {
            "total_views": int(row.total_views or 0),
            "unique_visitors": int(row.unique_visitors or 0),
            "article_views": int(row.article_views or 0),
        }

    comment_query = (
        select(
            func.date(Comment.created_at, "+8 hours").label("d"),
            func.count().label("cnt"),
        )
        .where(Comment.created_at >= start_dt)
        .group_by(func.date(Comment.created_at, "+8 hours"))
    )
    cm_result = await db.execute(comment_query)
    cm_map: dict = {}
    for row in cm_result:
        cm_map[str(row.d)] = int(row.cnt or 0)

    ds_result = await db.execute(
        select(DailyStat).where(DailyStat.date >= str(start_date))
    )
    ds_map: dict = {}
    for ds in ds_result.scalars().all():
        ds_map[str(ds.date)] = {
            "total_views": int(ds.total_views or 0),
            "unique_visitors": int(ds.unique_visitors or 0),
            "article_views": int(ds.article_views or 0),
            "new_comments": int(ds.new_comments or 0),
            "ai_api_calls": int(ds.ai_api_calls or 0),
        }

    merged: List[DailyStatResponse] = []
    for i in range(days):
        d = start_date + timedelta(days=i)
        d_str = str(d)
        pv = pv_map.get(d_str, {})
        ds = ds_map.get(d_str, {})
        merged.append(DailyStatResponse(
            date=d,
            total_views=max(pv.get("total_views", 0), ds.get("total_views", 0)),
            unique_visitors=max(pv.get("unique_visitors", 0), ds.get("unique_visitors", 0)),
            article_views=max(pv.get("article_views", 0), ds.get("article_views", 0)),
            new_comments=max(cm_map.get(d_str, 0), ds.get("new_comments", 0)),
            ai_api_calls=ds.get("ai_api_calls", 0),
        ))

    return merged


@router.get("/popular-articles", response_model=List[PopularArticle])
async def get_popular_articles(
    response: Response,
    limit: int = Query(10, ge=1, le=50),
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    获取热门文章（管理员，显式列投影不读正文）
    """
    set_private_no_store(response)
    result = await db.execute(
        select(Article.id, Article.title, Article.view_count, Article.published_at)
        .where(Article.status == "published")
        .order_by(Article.view_count.desc())
        .limit(limit)
    )
    rows = result.all()

    return [
        PopularArticle(
            id=row.id,
            title=row.title,
            view_count=row.view_count,
            published_at=row.published_at
        )
        for row in rows
    ]


@router.put("/update-daily")
async def update_daily_stats(
    body: DailyStatUpdate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    修改指定日期的统计数据（增量式，管理员）
    """
    set_private_no_store(response)
    result = await db.execute(
        select(DailyStat).where(DailyStat.date == body.date)
    )
    daily_stat = result.scalar_one_or_none()

    if daily_stat:
        daily_stat.total_views += body.total_views
        daily_stat.unique_visitors += body.unique_visitors
        daily_stat.article_views += body.article_views
        daily_stat.new_comments += body.new_comments
        daily_stat.ai_api_calls += body.ai_api_calls
    else:
        daily_stat = DailyStat(
            date=body.date,
            total_views=body.total_views,
            unique_visitors=body.unique_visitors,
            article_views=body.article_views,
            new_comments=body.new_comments,
            ai_api_calls=body.ai_api_calls,
        )
        db.add(daily_stat)

    await db.commit()
    return {"message": f"已更新 {body.date} 的统计数据"}


async def record_ai_call(db: AsyncSession, count: int = 1):
    """
    记录 AI API 调用次数
    """
    today_str = str(_today_cst())

    result = await db.execute(
        select(DailyStat).where(DailyStat.date == today_str)
    )
    daily_stat = result.scalar_one_or_none()

    if daily_stat:
        daily_stat.ai_api_calls += count
    else:
        daily_stat = DailyStat(
            date=today_str,
            ai_api_calls=count
        )
        db.add(daily_stat)

    await db.commit()
