"""
统计 API + 首屏聚合（home-bootstrap）+ 异步批量浏览量信标（beacon）
"""

from __future__ import annotations

import asyncio
from collections import Counter
from datetime import datetime, date, timedelta, timezone
import hashlib
import json
import logging
import os
from pathlib import Path
import random
import re
import threading
from typing import Any, Dict, List, Optional, Set, Tuple

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import and_, case, func, or_, select, update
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
from ...models.hot_topic import HotTopic, HotTopicSource, HotTopicTag
from ...models.prompt import Prompt
from ...models.stats import PageView, DailyStat
from ...schemas.article import ArticleListResponse, TagResponse
from ...schemas.stats import (
    PageViewCreate, DailyStatResponse, DailyStatUpdate, StatsOverview, PopularArticle,
    PublicOverviewStats,
)
from ...services.hot_topic_service import list_hot_topics
from ...services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS
from ...services.sag2.sag2_retriever import _open_readonly_db, get_sag2_db_path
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


async def _get_hotspot_source_counts(db: AsyncSession, topic_ids: List[int]) -> Dict[int, int]:
    """单次 GROUP BY 聚合 hot_topic_sources 真实信源条数，彻底杜绝首页热点显示来源 0。"""
    clean_ids = list(dict.fromkeys(int(tid) for tid in topic_ids if tid is not None))
    if not clean_ids:
        return {}
    rows = (
        await db.execute(
            select(HotTopicSource.topic_id, func.count(HotTopicSource.id))
            .where(HotTopicSource.topic_id.in_(clean_ids))
            .group_by(HotTopicSource.topic_id)
        )
    ).all()
    return {int(tid): int(cnt or 0) for tid, cnt in rows}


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
    hotspot_ids = [item.id for item in hotspot_items]
    comment_counts = await _get_hotspot_comment_counts(db, hotspot_ids)
    source_counts = await _get_hotspot_source_counts(db, hotspot_ids)
    hotspots_payload: List[Dict[str, Any]] = []
    for item in hotspot_items:
        dumped = _to_list_item(item, comment_count=comment_counts.get(item.id, 0)).model_dump(mode="json")
        dumped["source_count"] = max(
            int(getattr(item, "source_count", 0) or 0),
            int(dumped.get("source_count") or 0),
            int(source_counts.get(item.id, 0)),
        )
        hotspots_payload.append(dumped)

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


_ARCHIVES_OVERVIEW_CACHE_KEY = "stats:archives_overview"


def _to_cst_date(value: Optional[Any]) -> Optional[date]:
    """将 datetime / date / ISO 日期字符串统一转换为北京时间自然日。"""
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            return value.astimezone(_CST).date()
        return (value + timedelta(hours=8)).date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        raw = value.strip()
        if len(raw) >= 10:
            try:
                return date.fromisoformat(raw[:10])
            except ValueError:
                return None
    return None


def _get_ai_daily_days_count() -> int:
    """读取滚动 AI 日报索引天数（优先静态目录，未挂载时回退 30 天窗口）。"""
    candidates: List[Path] = []
    env_path = (os.getenv("AI_DAILY_INDEX_PATH") or "").strip()
    if env_path:
        candidates.append(Path(env_path))
    candidates.extend([
        Path("/var/www/blog/dist/data/ai-daily-index.json"),
        Path("/data/static-cache/data/ai-daily-index.json"),
        Path("/data/ai-daily-index.json"),
        Path(__file__).resolve().parents[4] / "frontend" / "public" / "data" / "ai-daily-index.json",
    ])
    for path in candidates:
        try:
            if not path.is_file():
                continue
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                total = data.get("total")
                if isinstance(total, int) and total >= 0:
                    return total
                months = data.get("months")
                if isinstance(months, list):
                    return sum(len(m.get("days") or []) for m in months if isinstance(m, dict))
        except Exception:
            continue
    return 30


@router.get("/archives-overview")
async def get_archives_overview(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """知识档案馆全站聚合统计（6 大知识域计数 + 近 365 天 CST 创作热力图 + 年度分布 + 连续活跃天数，缓存 120s + ETag）。"""
    hit = await cache_get_bytes(_ARCHIVES_OVERVIEW_CACHE_KEY)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    articles_count = int((await db.execute(
        select(func.count(Article.id)).where(Article.status == "published")
    )).scalar() or 0)
    hotspots_count = int((await db.execute(
        select(func.count(HotTopic.id)).where(HotTopic.status == "published")
    )).scalar() or 0)
    curriculum_lessons_count = int((await db.execute(
        select(func.count(HotTopic.id)).where(
            HotTopic.status == "published",
            HotTopic.series_key.is_not(None),
            HotTopic.series_key != "",
        )
    )).scalar() or 0)
    prompts_count = int((await db.execute(
        select(func.count(Prompt.id)).where(Prompt.status == "approved")
    )).scalar() or 0)
    forum_threads_count = int((await db.execute(
        select(func.count(ForumThread.id)).where(
            ForumThread.status == "approved",
            ForumThread.is_hidden == False,
        )
    )).scalar() or 0)
    ai_daily_days = _get_ai_daily_days_count()

    # 轻量日期聚合：不读正文，只取时间戳/自然日列
    daily_articles: Counter[str] = Counter()
    daily_hotspots: Counter[str] = Counter()
    year_articles: Counter[int] = Counter()
    year_hotspots: Counter[int] = Counter()

    art_dates = (await db.execute(
        select(Article.published_at, Article.created_at).where(Article.status == "published")
    )).all()
    for row in art_dates:
        d = _to_cst_date(row.published_at or row.created_at)
        if d is not None:
            daily_articles[d.isoformat()] += 1
            year_articles[d.year] += 1

    hot_date_rows = (await db.execute(
        select(HotTopic.topic_date, func.count(HotTopic.id))
        .where(HotTopic.status == "published")
        .group_by(HotTopic.topic_date)
    )).all()
    for raw_date, cnt in hot_date_rows:
        d = _to_cst_date(raw_date)
        if d is not None:
            n = int(cnt or 0)
            daily_hotspots[d.isoformat()] += n
            year_hotspots[d.year] += n

    today = _today_cst()
    start_date = today - timedelta(days=364)
    heatmap: List[Dict[str, Any]] = []
    for offset in range(365):
        day = start_date + timedelta(days=offset)
        day_str = day.isoformat()
        a_cnt = int(daily_articles.get(day_str, 0))
        h_cnt = int(daily_hotspots.get(day_str, 0))
        heatmap.append({
            "date": day_str,
            "count": a_cnt + h_cnt,
            "articles": a_cnt,
            "hotspots": h_cnt,
        })

    active_days_365 = sum(1 for item in heatmap if item["count"] > 0)

    def _day_total(d: date) -> int:
        ds = d.isoformat()
        return int(daily_articles.get(ds, 0)) + int(daily_hotspots.get(ds, 0))

    streak_days = 0
    cursor = today if _day_total(today) > 0 else (today - timedelta(days=1))
    while _day_total(cursor) > 0:
        streak_days += 1
        cursor -= timedelta(days=1)

    all_years = sorted(set(year_articles.keys()) | set(year_hotspots.keys()), reverse=True)
    years = [
        {
            "year": int(y),
            "total": int(year_articles.get(y, 0)) + int(year_hotspots.get(y, 0)),
            "articles": int(year_articles.get(y, 0)),
            "hotspots": int(year_hotspots.get(y, 0)),
        }
        for y in all_years
    ]

    payload = {
        "counts": {
            "articles": articles_count,
            "hotspots": hotspots_count,
            "curriculum_lessons": curriculum_lessons_count,
            "prompts": prompts_count,
            "forum_threads": forum_threads_count,
            "ai_daily_days": ai_daily_days,
            "total": articles_count + hotspots_count + prompts_count + forum_threads_count + ai_daily_days,
        },
        "heatmap": heatmap,
        "years": years,
        "streak_days": streak_days,
        "active_days_365": active_days_365,
    }
    raw_bytes, etag = await cache_set_bytes(_ARCHIVES_OVERVIEW_CACHE_KEY, payload, ttl=120)
    return build_public_json_response(request, raw_bytes, etag)


@router.get("/random-pick")
async def get_random_pick(
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """知识档案馆「手气不错 · 随机漫游」：随机返回一篇已发布原创文章或高分热点精读（严格不缓存）。"""
    set_private_no_store(response)

    art_rows = (await db.execute(
        select(
            Article.id,
            Article.slug,
            Article.title,
            Article.category,
            Article.summary,
            Article.published_at,
            Article.created_at,
        )
        .where(Article.status == "published")
        .order_by(Article.published_at.desc(), Article.id.desc())
        .limit(200)
    )).all()

    hot_rows = (await db.execute(
        select(
            HotTopic.id,
            HotTopic.slug,
            HotTopic.title,
            HotTopic.primary_category,
            HotTopic.summary,
            HotTopic.published_at,
            HotTopic.topic_date,
        )
        .where(HotTopic.status == "published")
        .order_by(
            func.coalesce(HotTopic.review_score, 0).desc(),
            HotTopic.heat_score.desc(),
            HotTopic.id.desc(),
        )
        .limit(200)
    )).all()

    if not art_rows and not hot_rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="暂无可漫游的公开内容",
        )

    pick_article = bool(art_rows) and (not hot_rows or random.random() < 0.4)
    if pick_article:
        item = random.choice(art_rows)
        slug = item.slug or str(item.id)
        pub_dt = item.published_at or item.created_at
        return {
            "type": "article",
            "id": int(item.id),
            "slug": slug,
            "title": item.title,
            "url": f"/articles/{item.slug}" if item.slug else f"/articles/{item.id}",
            "category": item.category,
            "summary": (item.summary or "")[:240] or None,
            "published_at": pub_dt.isoformat() if isinstance(pub_dt, datetime) else (str(pub_dt) if pub_dt else None),
        }

    item = random.choice(hot_rows)
    slug = item.slug or str(item.id)
    pub_val = item.published_at or item.topic_date
    return {
        "type": "hotspot",
        "id": int(item.id),
        "slug": slug,
        "title": item.title,
        "url": f"/hotspots/{item.id}",
        "category": item.primary_category,
        "summary": (item.summary or "")[:240] or None,
        "published_at": pub_val.isoformat() if isinstance(pub_val, (datetime, date)) else (str(pub_val) if pub_val else None),
    }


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


# ====================================
# Wave 3: 神经知识星图 + AI 工程透明观测台（纯标量只读 + 高缓存）
# ====================================

_KNOWLEDGE_GRAPH_CACHE_KEY = "stats:knowledge_graph_v2"
_OBSERVATORY_CACHE_KEY = "stats:observatory"
PUBLIC_ANALYTICS_MAX_AGE = 60
PUBLIC_ANALYTICS_S_MAXAGE = 300
PUBLIC_ANALYTICS_SWR = 600
_KG_SUMMARY_MAX_CHARS = 72
_KG_KEY_POINT_MAX_CHARS = 44
_KG_KEY_POINTS_LIMIT = 2

_STANDARD_DOMAINS: Tuple[Dict[str, str], ...] = (
    {"key": "AI模型", "label": "AI模型", "color": "#0ea5e9", "description": "大模型架构、多模态、世界模型与后训练"},
    {"key": "AI应用", "label": "AI应用", "color": "#8b5cf6", "description": "Agent 工程、RAG、编码智能体与生产落地"},
    {"key": "AI基础设施", "label": "AI基础设施", "color": "#10b981", "description": "高效推理、GPU 内核、分布式训练与系统工程"},
    {"key": "AI行业", "label": "AI行业", "color": "#f59e0b", "description": "开源生态、前沿论文动向与产业演进"},
    {"key": "AI政策与安全", "label": "AI政策与安全", "color": "#f43f5e", "description": "安全护栏、对齐评测、治理与可信 AI"},
)
_STANDARD_DOMAIN_KEYS: Set[str] = {d["key"] for d in _STANDARD_DOMAINS}


def _normalize_domain(
    primary_category: Optional[str],
    topic_tag: Optional[str] = None,
    tags: Optional[List[str]] = None,
) -> str:
    """将文章/热点的自由分类与标签规范归类到 5 大标准技术星系。"""
    raw_primary = (primary_category or "").strip()
    if raw_primary in _STANDARD_DOMAIN_KEYS:
        return raw_primary

    blob = " ".join(
        part.strip().lower()
        for part in [raw_primary, topic_tag or "", *(tags or [])]
        if part and str(part).strip()
    )
    if any(k in blob for k in ("安全", "政策", "对齐", "伦理", "governance", "safety", "alignment", "policy", "guardrail", "沙盒")):
        return "AI政策与安全"
    if any(k in blob for k in ("基础", "infra", "推理", "部署", "内核", "kernel", "gpu", "cuda", "quant", "量化", "并行", "kv", "vllm", "sglang", "系统", "架构", "数据库", "docker", "nginx", "性能", "运维", "网络")):
        return "AI基础设施"
    if any(k in blob for k in ("模型", "model", "llm", "transformer", "attention", "moe", "rl", "强化学习", "微调", "训练", "多模态", "vla", "具身", "世界模型", "diffusion", "视觉", "语音", "论文")):
        return "AI模型"
    if any(k in blob for k in ("行业", "商业", "产业", "融资", "market", "industry", "开源生态", "芯片", "硬件", "榜单")):
        return "AI行业"
    return "AI应用"


def _trim_kg_text(raw: Optional[str], max_chars: int = _KG_SUMMARY_MAX_CHARS) -> str:
    """将知识星图节点摘要/要点压缩到简洁可读长度（<= max_chars），显著降低传输体积。"""
    cleaned = re.sub(r"\s+", " ", str(raw or "")).strip()
    if not cleaned:
        return ""
    if len(cleaned) <= max_chars:
        return cleaned
    if max_chars <= 1:
        return cleaned[:max_chars]
    return cleaned[: max_chars - 1].rstrip(" ，,。.;；:：-") + "…"


def _compact_kg_dict(raw: Dict[str, Any], *, keep_keys: Set[str] = frozenset()) -> Dict[str, Any]:
    """剔除 None / 空字符串 / 空列表等冗余字段，保留前端必填语义键。"""
    out: Dict[str, Any] = {}
    for k, v in raw.items():
        if k in keep_keys:
            out[k] = v
            continue
        if v is None or v == "" or v == []:
            continue
        out[k] = v
    return out


def _extract_key_points(
    raw: Any,
    limit: int = _KG_KEY_POINTS_LIMIT,
    max_chars: int = _KG_KEY_POINT_MAX_CHARS,
) -> List[str]:
    """安全提取 HotTopic.key_points_json 为高密度简洁字符串列表（控长度减重）。"""
    if raw is None:
        return []
    obj = raw
    if isinstance(raw, str):
        try:
            obj = json.loads(raw)
        except Exception:
            text = _trim_kg_text(raw, max_chars)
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
        if not candidates:
            candidates = list(obj.values())
    result: List[str] = []
    seen: Set[str] = set()
    for item in candidates:
        if isinstance(item, dict):
            text = _trim_kg_text(
                str(item.get("text") or item.get("title") or item.get("point") or ""),
                max_chars,
            )
        elif isinstance(item, (str, int, float)):
            text = _trim_kg_text(str(item), max_chars)
        else:
            continue
        if text and text not in seen:
            seen.add(text)
            result.append(text)
            if len(result) >= limit:
                break
    return result


def _iso_or_none(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


async def build_knowledge_graph_payload(db: AsyncSession) -> Dict[str, Any]:
    """纯标量 SQL 构建高信噪比神经知识星图（~180-240 核心节点 + 56 讲课程矩阵）。"""
    # 1. 全部已发布原创文章（纯标量列，绝不读正文、绝不触发 selectin）
    art_rows = (
        await db.execute(
            select(
                Article.id,
                Article.slug,
                Article.title,
                Article.summary,
                Article.category,
                Article.view_count,
                Article.like_count,
                Article.read_time_minutes,
                Article.published_at,
                Article.created_at,
            )
            .where(Article.status == "published")
            .order_by(Article.published_at.desc(), Article.id.desc())
        )
    ).all()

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
            cleaned = (tname or "").strip()
            if cleaned:
                art_tags_map.setdefault(int(aid), []).append(cleaned)

    # 2. 全部已发布五维课程讲次（series_key 非空）
    curr_rows = (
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
                HotTopic.published_at,
                HotTopic.topic_date,
            )
            .where(
                HotTopic.status == "published",
                HotTopic.series_key.is_not(None),
                HotTopic.series_key != "",
            )
            .order_by(HotTopic.series_key.asc(), func.coalesce(HotTopic.lesson_order, 999).asc(), HotTopic.id.asc())
        )
    ).all()

    # 3. 精选 Top 80 非专栏前沿热点（review_score DESC, heat_score DESC）
    hot_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.slug,
                HotTopic.title,
                HotTopic.summary,
                HotTopic.primary_category,
                HotTopic.topic_tag,
                HotTopic.review_score,
                HotTopic.heat_score,
                HotTopic.key_points_json,
                HotTopic.published_at,
                HotTopic.topic_date,
            )
            .where(
                HotTopic.status == "published",
                or_(HotTopic.series_key.is_(None), HotTopic.series_key == ""),
            )
            .order_by(
                func.coalesce(HotTopic.review_score, 0).desc(),
                HotTopic.heat_score.desc(),
                HotTopic.id.desc(),
            )
            .limit(80)
        )
    ).all()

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
            cleaned = (tname or "").strip()
            if cleaned:
                hot_tags_map.setdefault(int(tid), []).append(cleaned)

    nodes: List[Dict[str, Any]] = []
    content_nodes: List[Dict[str, Any]] = []
    domain_counts: Counter[str] = Counter()
    tag_counter: Counter[str] = Counter()

    def _clean_tags(raw_tags: List[str], topic_tag: Optional[str] = None) -> List[str]:
        out: List[str] = []
        seen: Set[str] = set()
        for item in [*(raw_tags or []), topic_tag or ""]:
            s = str(item or "").strip()
            if not s or len(s) > 28 or s in _STANDARD_DOMAIN_KEYS or s == "未分类":
                continue
            key = s.lower()
            if key not in seen:
                seen.add(key)
                out.append(s)
        return out[:4]

    # 原创恒星节点（轻量化：摘要 <= 72 字，剔除 null 与前端未消费字段）
    for r in art_rows:
        aid = int(r.id)
        tags = _clean_tags(art_tags_map.get(aid, []))
        domain = _normalize_domain(r.category, None, tags)
        domain_counts[domain] += 1
        for t in tags:
            tag_counter[t] += 1
        node = _compact_kg_dict(
            {
                "id": f"article:{aid}",
                "kind": "article",
                "title": r.title,
                "summary": _trim_kg_text(r.summary, _KG_SUMMARY_MAX_CHARS),
                "url": f"/articles/{aid}",
                "domain": domain,
                "tags": tags,
                "weight": round(min(3.2, 1.55 + (int(r.view_count or 0) / 1200.0)), 2),
            },
            keep_keys={"id", "kind", "title", "url", "domain", "weight"},
        )
        nodes.append(node)
        content_nodes.append(node)

    # 五维课程星轨节点 + 建立 (series_key, lesson_order) -> 已发布记录映射
    published_lessons_map: Dict[Tuple[str, int], Dict[str, Any]] = {}
    curr_nodes_by_series: Dict[str, List[Dict[str, Any]]] = {}
    for r in curr_rows:
        hid = int(r.id)
        tags = _clean_tags(hot_tags_map.get(hid, []), r.topic_tag)
        domain = _normalize_domain(r.primary_category, r.topic_tag, tags)
        domain_counts[domain] += 1
        for t in tags:
            tag_counter[t] += 1
        lesson_idx = int(r.lesson_order) if r.lesson_order is not None else 0
        s_key = (r.series_key or "").strip()
        kps = _extract_key_points(r.key_points_json)
        short_summary = _trim_kg_text(r.summary, _KG_SUMMARY_MAX_CHARS)
        review_score = int(r.review_score) if r.review_score is not None else None
        node = _compact_kg_dict(
            {
                "id": f"curriculum:{hid}",
                "kind": "curriculum",
                "title": r.title,
                "summary": short_summary,
                "url": f"/hotspots/{hid}",
                "domain": domain,
                "tags": tags,
                "key_points": kps,
                "series_key": s_key or None,
                "series_title": r.series_title,
                "lesson_index": lesson_idx or None,
                "review_score": review_score,
                "weight": round(min(2.8, 1.35 + (float(r.review_score or 85) - 70.0) / 40.0), 2),
            },
            keep_keys={"id", "kind", "title", "url", "domain", "weight"},
        )
        nodes.append(node)
        content_nodes.append(node)
        if s_key:
            curr_nodes_by_series.setdefault(s_key, []).append(node)
            if lesson_idx > 0 and (s_key, lesson_idx) not in published_lessons_map:
                published_lessons_map[(s_key, lesson_idx)] = {
                    "hotspot_id": hid,
                    "node_id": node["id"],
                    "title": r.title,
                    "summary": short_summary,
                    "url": f"/hotspots/{hid}",
                    "review_score": review_score,
                }

    # 前沿卫星节点（Top 80 非专栏热点：保留精炼摘要与标签，省略冗余 key_points 避免包体膨胀）
    for r in hot_rows:
        hid = int(r.id)
        tags = _clean_tags(hot_tags_map.get(hid, []), r.topic_tag)
        domain = _normalize_domain(r.primary_category, r.topic_tag, tags)
        domain_counts[domain] += 1
        for t in tags:
            tag_counter[t] += 1
        score = int(r.review_score) if r.review_score is not None else None
        node = _compact_kg_dict(
            {
                "id": f"hotspot:{hid}",
                "kind": "hotspot",
                "title": r.title,
                "summary": _trim_kg_text(r.summary, _KG_SUMMARY_MAX_CHARS),
                "url": f"/hotspots/{hid}",
                "domain": domain,
                "tags": tags,
                "review_score": score,
                "weight": round(min(2.4, 0.95 + (float(score or 80) - 65.0) / 50.0), 2),
            },
            keep_keys={"id", "kind", "title", "url", "domain", "weight"},
        )
        nodes.append(node)
        content_nodes.append(node)

    # 领域枢纽节点（5 大标准分类）
    domain_nodes: List[Dict[str, Any]] = []
    for d_spec in _STANDARD_DOMAINS:
        d_key = d_spec["key"]
        domain_nodes.append({
            "id": f"domain:{d_key}",
            "kind": "domain",
            "title": d_spec["label"],
            "summary": _trim_kg_text(d_spec["description"], _KG_SUMMARY_MAX_CHARS),
            "url": f"/hotspots?category={d_key}",
            "domain": d_key,
            "color": d_spec["color"],
            "count": int(domain_counts.get(d_key, 0)),
            "weight": 3.6,
        })

    # 高频核心技术标签枢纽（频次 >= 2 的 Top 16，防止图谱膨胀）
    top_tags = [(name, cnt) for name, cnt in tag_counter.most_common(16) if cnt >= 2]
    top_tag_set: Set[str] = {name for name, _ in top_tags}
    tag_nodes: List[Dict[str, Any]] = []
    tag_to_domain_votes: Dict[str, Counter[str]] = {}
    for cn in content_nodes:
        for t in cn.get("tags") or []:
            if t in top_tag_set:
                tag_to_domain_votes.setdefault(t, Counter())[cn["domain"]] += 1

    for name, cnt in top_tags:
        dominant_domain = (
            tag_to_domain_votes.get(name, Counter()).most_common(1)[0][0]
            if tag_to_domain_votes.get(name)
            else "AI应用"
        )
        tag_nodes.append({
            "id": f"tag:{name}",
            "kind": "tag",
            "title": f"#{name}",
            "summary": f"高频核心技术标签，覆盖站内 {cnt} 篇关联内容",
            "url": f"/articles?tag={name}",
            "domain": dominant_domain,
            "tags": [name],
            "count": int(cnt),
            "weight": round(min(2.6, 1.3 + cnt * 0.08), 2),
        })

    all_nodes = domain_nodes + tag_nodes + nodes

    # 4. 构建清爽高信噪比边集（拒绝毛线球：每内容节点除课程序边外仅保留 Top 3 最高权边）
    edges: List[Dict[str, Any]] = []
    seen_edges: Set[Tuple[str, str, str]] = set()
    node_edge_count: Counter[str] = Counter()

    def _add_edge(src: str, dst: str, kind: str, weight: float, label: Optional[str] = None) -> bool:
        if src == dst:
            return False
        key = (src, dst, kind) if kind == "curriculum_seq" else (min(src, dst), max(src, dst), kind)
        if key in seen_edges:
            return False
        seen_edges.add(key)
        edge: Dict[str, Any] = {
            "source": src,
            "target": dst,
            "kind": kind,
            "weight": round(weight, 3),
        }
        if label:
            edge["label"] = label
        edges.append(edge)
        return True

    # 4a. 教学专栏先后讲序边（必保）
    for s_key, s_nodes in curr_nodes_by_series.items():
        ordered = sorted(s_nodes, key=lambda n: (n.get("lesson_index") or 999, n["id"]))
        for prev_node, next_node in zip(ordered, ordered[1:]):
            if _add_edge(prev_node["id"], next_node["id"], "curriculum_seq", 1.0, s_key):
                node_edge_count[prev_node["id"]] += 1
                node_edge_count[next_node["id"]] += 1

    # 4b. 标签枢纽挂接所属主领域（每标签 1 条）
    for tnode in tag_nodes:
        _add_edge(tnode["id"], f"domain:{tnode['domain']}", "domain_tag", 0.78)

    # 4c. 倒排索引：按标签快速找最相关的跨文档邻居（避免 O(N^2) 全扫描）
    tag_to_nodes: Dict[str, List[Dict[str, Any]]] = {}
    for cn in content_nodes:
        for t in cn.get("tags") or []:
            tag_to_nodes.setdefault(t.lower(), []).append(cn)

    # 每个内容节点精选 Top 3~4 条最高权边（domain 枢纽 + 最多 1~2 个高频 tag 枢纽 + 最多 1 条最强跨文边）
    for cn in content_nodes:
        nid = cn["id"]
        cn_tags = cn.get("tags") or []
        candidates: List[Tuple[float, str, str, Optional[str]]] = [
            (0.72, f"domain:{cn['domain']}", "belongs_domain", None),
        ]
        matched_hub_tags = [t for t in cn_tags if t in top_tag_set]
        matched_hub_tags.sort(key=lambda t: tag_counter[t], reverse=True)
        for t in matched_hub_tags[:2]:
            candidates.append((0.66, f"tag:{t}", "shared_tag", None))

        peer_scores: Dict[str, Tuple[float, str]] = {}
        cn_tag_set = {t.lower() for t in cn_tags}
        for tl in cn_tag_set:
            for peer in tag_to_nodes.get(tl, [])[:24]:
                pid = peer["id"]
                if pid == nid:
                    continue
                if cn["kind"] == "curriculum" and peer["kind"] == "curriculum" and cn.get("series_key") == peer.get("series_key"):
                    continue
                overlap = len(cn_tag_set & {pt.lower() for pt in (peer.get("tags") or [])})
                if overlap <= 0:
                    continue
                score = 0.45 + 0.12 * min(overlap, 3)
                if peer["domain"] == cn["domain"]:
                    score += 0.08
                if peer["kind"] != cn["kind"]:
                    score += 0.06
                prev = peer_scores.get(pid)
                if prev is None or score > prev[0]:
                    peer_scores[pid] = (score, tl)

        if peer_scores:
            best_pid, (best_score, _shared_label) = max(peer_scores.items(), key=lambda kv: kv[1][0])
            candidates.append((best_score, best_pid, "semantic_link", None))

        candidates.sort(key=lambda item: item[0], reverse=True)
        max_non_seq = 2 if cn["kind"] == "curriculum" else 3
        added = 0
        for weight, target_id, kind, label in candidates:
            if added >= max_non_seq:
                break
            if node_edge_count[nid] >= 4:
                break
            if _add_edge(nid, target_id, kind, weight, label):
                node_edge_count[nid] += 1
                added += 1

    # 5. 五维教学专栏完整目录矩阵（5 条路径 56 讲，与已发布记录精准合流）
    curriculum_tracks: List[Dict[str, Any]] = []
    total_planned_lessons = 0
    total_published_lessons = 0
    for track in CURRICULUM_TRACKS:
        s_key = track["series_key"]
        lessons_out: List[Dict[str, Any]] = []
        pub_cnt = 0
        for lesson in track["lessons"]:
            l_order = int(lesson["lesson_order"])
            pub_info = published_lessons_map.get((s_key, l_order))
            is_pub = pub_info is not None
            if is_pub:
                pub_cnt += 1
            lessons_out.append(
                _compact_kg_dict(
                    {
                        "external_id": lesson["external_id"],
                        "series_key": s_key,
                        "lesson_index": l_order,
                        "difficulty_level": lesson["difficulty_level"],
                        "title": pub_info["title"] if pub_info else lesson["title"],
                        "published": is_pub,
                        "hotspot_id": pub_info["hotspot_id"] if pub_info else None,
                        "node_id": pub_info["node_id"] if pub_info else None,
                        "url": pub_info["url"] if pub_info else None,
                        "summary": pub_info["summary"] if pub_info else _trim_kg_text(lesson["learning_goal"], _KG_SUMMARY_MAX_CHARS),
                        "review_score": pub_info["review_score"] if pub_info else None,
                    },
                    keep_keys={"external_id", "series_key", "lesson_index", "difficulty_level", "title", "published", "summary"},
                )
            )
        total_planned_lessons += len(lessons_out)
        total_published_lessons += pub_cnt
        curriculum_tracks.append({
            "series_key": s_key,
            "series_title": track["series_title"],
            "subtitle": track["subtitle"],
            "description": track["description"],
            "difficulty_range": track["difficulty_range"],
            "beginner_friendly": bool(track["beginner_friendly"]),
            "primary_category": track["primary_category"],
            "topic_tag": track["topic_tag"],
            "icon": track["icon"],
            "total_lessons": len(lessons_out),
            "published_count": pub_cnt,
            "completion_pct": round((pub_cnt / len(lessons_out)) * 100, 1) if lessons_out else 0.0,
            "lessons": lessons_out,
        })

    return {
        "nodes": all_nodes,
        "edges": edges,
        "domains": list(_STANDARD_DOMAINS),
        "curriculum_tracks": curriculum_tracks,
        "meta": {
            "total_nodes": len(all_nodes),
            "total_edges": len(edges),
            "counts": {
                "domain": len(domain_nodes),
                "tag": len(tag_nodes),
                "article": len(art_rows),
                "curriculum": len(curr_rows),
                "hotspot": len(hot_rows),
            },
            "curriculum_total_planned": total_planned_lessons,
            "curriculum_total_published": total_published_lessons,
            "generated_at": datetime.now(_CST).isoformat(),
        },
    }


@router.get("/knowledge-graph")
async def get_knowledge_graph(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """全站神经知识星图 + 五维 56 讲课程矩阵（60s 字节级缓存 + Weak ETag 304，纯标量 SQL）。"""
    hit = await cache_get_bytes(_KNOWLEDGE_GRAPH_CACHE_KEY)
    if hit is not None:
        return build_public_json_response(
            request,
            hit[0],
            hit[1],
            max_age=PUBLIC_ANALYTICS_MAX_AGE,
            s_maxage=PUBLIC_ANALYTICS_S_MAXAGE,
            swr=PUBLIC_ANALYTICS_SWR,
        )

    payload = await build_knowledge_graph_payload(db)
    raw_bytes, etag = await cache_set_bytes(
        _KNOWLEDGE_GRAPH_CACHE_KEY,
        payload,
        ttl=PUBLIC_ANALYTICS_MAX_AGE,
    )
    return build_public_json_response(
        request,
        raw_bytes,
        etag,
        max_age=PUBLIC_ANALYTICS_MAX_AGE,
        s_maxage=PUBLIC_ANALYTICS_S_MAXAGE,
        swr=PUBLIC_ANALYTICS_SWR,
    )


def _sag2_corpus_fingerprint() -> str:
    """轻量只读语料文件指纹（零 sqlite3.connect / 零写锁），用于在 sag2_corpus.db 更新时自动轮换观测台缓存。"""
    db_path = get_sag2_db_path()
    try:
        st = db_path.stat()
    except OSError:
        return "missing"
    change_counter = 0
    if st.st_size >= 28:
        try:
            with open(db_path, "rb") as fh:
                fh.seek(24)
                raw = fh.read(4)
                if len(raw) == 4:
                    change_counter = int.from_bytes(raw, "big")
        except OSError:
            change_counter = 0
    return f"{int(st.st_mtime_ns)}:{int(st.st_size)}:{int(st.st_ino)}:{change_counter}"


def _read_sag2_telemetry_readonly(expected_counts: Dict[str, int]) -> Dict[str, Any]:
    """严格以 ?mode=ro + PRAGMA query_only=ON 读取 sag2_corpus.db 的公开脱敏指标（零路径/密钥泄露）。"""
    base: Dict[str, Any] = {
        "available": False,
        "engine": {
            "paper": "arXiv:2610.22588v2",
            "architecture": "Agentic-SAG2 Zero-Vector Multi-Hop Hypergraph",
            "index_backend": "SQLite FTS5 + BM25 IDF",
            "isolation": "Physical Read-Only Sandbox (?mode=ro)",
        },
        "journal_mode": None,
        "documents_count": 0,
        "passages_count": 0,
        "vocabulary_size": 0,
        "fts_indexed": False,
        "overall_coverage_pct": 0.0,
        "domains": [],
        "last_indexed_at": None,
    }

    db_path = get_sag2_db_path()
    if not db_path.is_file():
        return base

    conn = None
    try:
        conn = _open_readonly_db(db_path)
        jm_row = conn.execute("PRAGMA journal_mode").fetchone()
        journal_mode = str(jm_row[0]).upper() if jm_row and jm_row[0] else None

        tables = {
            str(r[0])
            for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }
        docs_count = 0
        passages_count = 0
        vocab_size = 0
        fts_indexed = "sag2_passages_fts" in tables
        last_indexed_at: Optional[str] = None
        doc_by_type: Dict[str, int] = {}
        passage_by_type: Dict[str, int] = {}

        if "sag2_documents" in tables:
            docs_count = int(conn.execute("SELECT COUNT(*) FROM sag2_documents").fetchone()[0] or 0)
            for row in conn.execute(
                "SELECT doc_type, COUNT(*) AS cnt FROM sag2_documents GROUP BY doc_type"
            ).fetchall():
                doc_by_type[str(row["doc_type"])] = int(row["cnt"] or 0)

        if "sag2_passages" in tables:
            passages_count = int(conn.execute("SELECT COUNT(*) FROM sag2_passages").fetchone()[0] or 0)
            for row in conn.execute(
                "SELECT doc_type, COUNT(*) AS cnt FROM sag2_passages GROUP BY doc_type"
            ).fetchall():
                passage_by_type[str(row["doc_type"])] = int(row["cnt"] or 0)

        if "sag2_term_stats" in tables:
            vocab_size = int(conn.execute("SELECT COUNT(*) FROM sag2_term_stats").fetchone()[0] or 0)

        if "sag2_meta" in tables:
            for meta_key in ("built_at", "updated_at", "last_sync_at", "last_reconcile_at"):
                row = conn.execute(
                    "SELECT value FROM sag2_meta WHERE key = ?",
                    (meta_key,),
                ).fetchone()
                if row and row["value"]:
                    last_indexed_at = str(row["value"])
                    break

        domain_specs = [
            ("article", "原创文章"),
            ("hotspot", "AI 热点精读"),
            ("prompt", "精选提示词"),
            ("forum", "硬核讨论"),
        ]
        domains_out: List[Dict[str, Any]] = []
        total_expected = 0
        total_indexed = 0
        for dtype, label in domain_specs:
            exp = max(0, int(expected_counts.get(dtype, 0)))
            idx_docs = max(0, int(doc_by_type.get(dtype, 0)))
            idx_passages = max(0, int(passage_by_type.get(dtype, 0)))
            total_expected += exp
            total_indexed += min(idx_docs, exp) if exp > 0 else idx_docs
            cov = round(min(100.0, (idx_docs / exp) * 100.0), 1) if exp > 0 else (100.0 if idx_docs > 0 else 0.0)
            domains_out.append({
                "doc_type": dtype,
                "label": label,
                "indexed_documents": idx_docs,
                "expected_documents": exp,
                "passages": idx_passages,
                "coverage_pct": cov,
            })

        overall_cov = (
            round(min(100.0, (total_indexed / total_expected) * 100.0), 1)
            if total_expected > 0
            else (100.0 if docs_count > 0 else 0.0)
        )

        base.update({
            "available": True,
            "journal_mode": journal_mode,
            "documents_count": docs_count,
            "passages_count": passages_count,
            "vocabulary_size": vocab_size,
            "fts_indexed": fts_indexed,
            "overall_coverage_pct": overall_cov,
            "domains": domains_out,
            "last_indexed_at": last_indexed_at,
        })
        return base
    except Exception as exc:
        logger.warning("observatory SAG2 readonly probe degraded: %s", exc)
        return base
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


async def build_observatory_payload(db: AsyncSession) -> Dict[str, Any]:
    """构建公开透明的 AI 工程遥测观测台数据（零敏感运维信息，纯只读标量聚合）。"""
    # 1. 生态资产公开计数
    articles_count = int(
        (await db.execute(select(func.count(Article.id)).where(Article.status == "published"))).scalar() or 0
    )
    hotspots_count = int(
        (await db.execute(select(func.count(HotTopic.id)).where(HotTopic.status == "published"))).scalar() or 0
    )
    prompts_count = int(
        (await db.execute(select(func.count(Prompt.id)).where(Prompt.status == "approved"))).scalar() or 0
    )
    threads_count = int(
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
    comments_count = int(
        (await db.execute(select(func.count(Comment.id)).where(Comment.status == "approved"))).scalar() or 0
    )

    # 2. Anti-Slop v3 审稿质量直方图（单条聚合 SQL）
    bucket_expr = case(
        (HotTopic.review_score >= 95, "95-100"),
        (HotTopic.review_score >= 90, "90-94"),
        (HotTopic.review_score >= 85, "85-89"),
        (HotTopic.review_score >= 80, "80-84"),
        else_="<80",
    )
    hist_rows = (
        await db.execute(
            select(bucket_expr.label("bucket"), func.count(HotTopic.id))
            .where(HotTopic.status == "published", HotTopic.review_score.is_not(None))
            .group_by(bucket_expr)
        )
    ).all()
    hist_map = {str(bucket): int(cnt or 0) for bucket, cnt in hist_rows}
    bucket_order = ("95-100", "90-94", "85-89", "80-84", "<80")
    scored_total = sum(hist_map.values())
    score_histogram = [
        {
            "bucket": b,
            "count": hist_map.get(b, 0),
            "pct": round((hist_map.get(b, 0) / scored_total) * 100.0, 1) if scored_total > 0 else 0.0,
        }
        for b in bucket_order
    ]

    score_agg = (
        await db.execute(
            select(
                func.avg(HotTopic.review_score),
                func.sum(case((HotTopic.review_score >= 85, 1), else_=0)),
            ).where(HotTopic.status == "published", HotTopic.review_score.is_not(None))
        )
    ).one()
    avg_review_score = round(float(score_agg[0]), 1) if score_agg[0] is not None else 0.0
    pass_85_count = int(score_agg[1] or 0)
    pass_rate_85_pct = round((pass_85_count / scored_total) * 100.0, 1) if scored_total > 0 else 0.0

    # 3. 近 7 日（CST）日产出与平均审稿分
    today = _today_cst()
    start_7d = today - timedelta(days=6)
    daily_rows = (
        await db.execute(
            select(
                HotTopic.topic_date,
                func.count(HotTopic.id),
                func.avg(HotTopic.review_score),
            )
            .where(HotTopic.status == "published", HotTopic.topic_date >= start_7d)
            .group_by(HotTopic.topic_date)
        )
    ).all()
    daily_map: Dict[str, Tuple[int, Optional[float]]] = {}
    for raw_d, cnt, avg_s in daily_rows:
        d = _to_cst_date(raw_d)
        if d is not None:
            daily_map[d.isoformat()] = (int(cnt or 0), round(float(avg_s), 1) if avg_s is not None else None)

    daily_7d: List[Dict[str, Any]] = []
    total_7d_count = 0
    weighted_score_sum = 0.0
    scored_days_weight = 0
    for offset in range(7):
        day = start_7d + timedelta(days=offset)
        ds = day.isoformat()
        cnt, avg_s = daily_map.get(ds, (0, None))
        total_7d_count += cnt
        if avg_s is not None and cnt > 0:
            weighted_score_sum += avg_s * cnt
            scored_days_weight += cnt
        daily_7d.append({
            "date": ds,
            "label": ds[5:],
            "count": cnt,
            "avg_score": avg_s,
        })

    avg_daily_output_7d = round(total_7d_count / 7.0, 1)
    avg_score_7d = round(weighted_score_sum / scored_days_weight, 1) if scored_days_weight > 0 else avg_review_score

    # 4. 5 大标准分类分布 + topic_tag Top 10 分布
    cat_rows = (
        await db.execute(
            select(HotTopic.primary_category, HotTopic.topic_tag, func.count(HotTopic.id))
            .where(HotTopic.status == "published")
            .group_by(HotTopic.primary_category, HotTopic.topic_tag)
        )
    ).all()
    std_cat_counter: Counter[str] = Counter()
    topic_tag_counter: Counter[str] = Counter()
    for p_cat, t_tag, cnt in cat_rows:
        n = int(cnt or 0)
        std_domain = _normalize_domain(p_cat, t_tag)
        std_cat_counter[std_domain] += n
        cleaned_tag = (t_tag or "").strip()
        if cleaned_tag and cleaned_tag != "未分类":
            topic_tag_counter[cleaned_tag] += n

    cat_total = sum(std_cat_counter.values())
    category_distribution = [
        {
            "key": d["key"],
            "label": d["label"],
            "color": d["color"],
            "count": int(std_cat_counter.get(d["key"], 0)),
            "pct": round((std_cat_counter.get(d["key"], 0) / cat_total) * 100.0, 1) if cat_total > 0 else 0.0,
        }
        for d in _STANDARD_DOMAINS
    ]

    tag_total = sum(topic_tag_counter.values())
    topic_tag_distribution = [
        {
            "tag": tag,
            "count": int(cnt),
            "pct": round((cnt / tag_total) * 100.0, 1) if tag_total > 0 else 0.0,
        }
        for tag, cnt in topic_tag_counter.most_common(10)
    ]

    # 5. 五维教学专栏 56 讲建设进度（单条分组查询）
    curr_rows = (
        await db.execute(
            select(HotTopic.series_key, func.count(func.distinct(HotTopic.lesson_order)))
            .where(
                HotTopic.status == "published",
                HotTopic.series_key.is_not(None),
                HotTopic.series_key != "",
            )
            .group_by(HotTopic.series_key)
        )
    ).all()
    curr_pub_map = {str(sk): int(cnt or 0) for sk, cnt in curr_rows if sk}

    curriculum_tracks_progress: List[Dict[str, Any]] = []
    total_planned = 0
    total_published = 0
    for track in CURRICULUM_TRACKS:
        s_key = track["series_key"]
        planned = int(track["total_lessons"])
        published = min(planned, curr_pub_map.get(s_key, 0))
        total_planned += planned
        total_published += published
        curriculum_tracks_progress.append({
            "series_key": s_key,
            "series_title": track["series_title"],
            "primary_category": track["primary_category"],
            "beginner_friendly": bool(track["beginner_friendly"]),
            "published_lessons": published,
            "total_lessons": planned,
            "completion_pct": round((published / planned) * 100.0, 1) if planned > 0 else 0.0,
        })

    # 6. Agentic-SAG2 只读语料库遥测
    sag2_telemetry = _read_sag2_telemetry_readonly({
        "article": articles_count,
        "hotspot": hotspots_count,
        "prompt": prompts_count,
        "forum": threads_count,
    })

    # 7. 开放协议与生态矩阵
    protocols = [
        {
            "id": "rss",
            "name": "RSS 2.0 Feed",
            "path": "/feed.xml",
            "format": "application/rss+xml",
            "description": "标准全站 RSS 订阅流，含原创长文与前沿热点精读",
            "status": "active",
        },
        {
            "id": "rss-alias",
            "name": "RSS 兼容入口",
            "path": "/rss.xml",
            "format": "application/rss+xml",
            "description": "兼容主流阅读器自动发现的 RSS 别名路径",
            "status": "active",
        },
        {
            "id": "atom",
            "name": "Atom 1.0 Feed",
            "path": "/atom.xml",
            "format": "application/atom+xml",
            "description": "符合 RFC 4287 的 Atom 订阅源，支持精确更新时间",
            "status": "active",
        },
        {
            "id": "json-feed",
            "name": "JSON Feed 1.1",
            "path": "/feed.json",
            "format": "application/feed+json",
            "description": "面向开发者与自动化流水线的结构化 JSON 订阅协议",
            "status": "active",
        },
        {
            "id": "sitemap",
            "name": "XML Sitemap",
            "path": "/sitemap.xml",
            "format": "application/xml",
            "description": "全站规范 BrowserRouter 路由索引，助力搜索引擎实时收录",
            "status": "active",
        },
        {
            "id": "llms-txt",
            "name": "llms.txt Agent 发现协议",
            "path": "/llms.txt",
            "format": "text/markdown",
            "description": "面向 AI Coding / Research Agent 的结构化站点地图与知识目录",
            "status": "active",
        },
    ]

    return {
        "sag2": sag2_telemetry,
        "content_engine": {
            "version": "Anti-Slop v3",
            "scored_total": scored_total,
            "avg_review_score": avg_review_score,
            "pass_rate_85_pct": pass_rate_85_pct,
            "score_histogram": score_histogram,
            "daily_7d": daily_7d,
            "avg_daily_output_7d": avg_daily_output_7d,
            "avg_score_7d": avg_score_7d,
            "category_distribution": category_distribution,
            "topic_tag_distribution": topic_tag_distribution,
            "curriculum_progress": {
                "total_published": total_published,
                "total_planned": total_planned,
                "overall_pct": round((total_published / total_planned) * 100.0, 1) if total_planned > 0 else 0.0,
                "tracks": curriculum_tracks_progress,
            },
        },
        "ecosystem": {
            "counts": {
                "articles": articles_count,
                "hotspots": hotspots_count,
                "prompts": prompts_count,
                "forum_threads": threads_count,
                "comments": comments_count,
                "total_assets": articles_count + hotspots_count + prompts_count + threads_count,
            },
            "protocols": protocols,
        },
        "generated_at": datetime.now(_CST).isoformat(),
    }


@router.get("/observatory")
async def get_observatory_stats(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """2026 AI 工程透明观测台（60s 字节级缓存 + Weak ETag 304，零敏感运维信息，纯只读标量聚合）。"""
    cache_key = f"{_OBSERVATORY_CACHE_KEY}:{_sag2_corpus_fingerprint()}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(
            request,
            hit[0],
            hit[1],
            max_age=PUBLIC_ANALYTICS_MAX_AGE,
            s_maxage=PUBLIC_ANALYTICS_S_MAXAGE,
            swr=PUBLIC_ANALYTICS_SWR,
        )

    payload = await build_observatory_payload(db)
    raw_bytes, etag = await cache_set_bytes(
        cache_key,
        payload,
        ttl=PUBLIC_ANALYTICS_MAX_AGE,
    )
    return build_public_json_response(
        request,
        raw_bytes,
        etag,
        max_age=PUBLIC_ANALYTICS_MAX_AGE,
        s_maxage=PUBLIC_ANALYTICS_S_MAXAGE,
        swr=PUBLIC_ANALYTICS_SWR,
    )
