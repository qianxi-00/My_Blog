"""管理员运维与高产流水线监控 API

能力概览：
- GET  /api/v1/admin/ops/pending-summary           —— 聚合待审队列计数（评论/文章/Prompt/论坛举报）
- GET  /api/v1/admin/ops/pipeline-overview         —— 42篇/天高产热点流水线监控（CST 时区对齐）
- POST /api/v1/admin/ops/pipeline-jobs/{id}/requeue —— 将 failed 任务重入 pending 队列
- GET  /api/v1/admin/ops/system-health             —— 数据库/预渲染覆盖率/缓存/SMTP 脱敏健康摘要
- POST /api/v1/admin/ops/cache/refresh             —— 清理核心缓存并尽力重建全局快照

所有接口强制管理员鉴权 + `Cache-Control: private, no-store`。
"""

from __future__ import annotations

import logging
import os
from datetime import datetime, time, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func, select, text
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import local_cache, set_private_no_store
from ...core.config import settings
from ...core.database import get_db
from ...core.deps import get_current_admin
from ...core.redis import CacheKeys, cache_delete, cache_delete_pattern, get_redis
from ...models.article import Article, ArticleBody
from ...models.comment import Comment
from ...models.forum import ForumReport
from ...models.hot_topic import HotTopic, HotTopicBody
from ...models.hotspot_bulk import HotspotGenJob, HotspotTopicBank
from ...models.prompt import Prompt
from ...models.user import User
from ...services import prerender_service
from ...services.email_service import email_service

logger = logging.getLogger(__name__)
router = APIRouter()

CST = timezone(timedelta(hours=8))
DAILY_PIPELINE_QUOTA = 42


def _now_cst() -> datetime:
    return datetime.now(CST)


def _iso_or_none(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    return value.isoformat()


def _serialize_job(job: HotspotGenJob, title: Optional[str]) -> Dict[str, Any]:
    return {
        "id": job.id,
        "topic_id": job.topic_id,
        "title": title or f"Topic #{job.topic_id}",
        "status": job.status,
        "attempts": int(job.attempts or 0),
        "worker": job.worker,
        "scheduled_at": _iso_or_none(job.scheduled_at),
        "started_at": _iso_or_none(job.started_at),
        "finished_at": _iso_or_none(job.finished_at),
        "error": job.error,
        "hot_topic_id": job.hotspot_id,
        "hotspot_id": job.hotspot_id,
    }


@router.get("/pending-summary")
async def get_pending_summary(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """一次查询返回全站待审核/待处理数量汇总。"""
    set_private_no_store(response)

    pending_comments_sq = (
        select(func.count(Comment.id)).where(Comment.status == "pending").scalar_subquery()
    )
    pending_articles_sq = (
        select(func.count(Article.id)).where(Article.status == "pending_review").scalar_subquery()
    )
    pending_prompts_sq = (
        select(func.count(Prompt.id)).where(Prompt.status == "pending").scalar_subquery()
    )
    pending_forum_reports_sq = (
        select(func.count(ForumReport.id)).where(ForumReport.status == "pending").scalar_subquery()
    )

    row = (
        await db.execute(
            select(
                pending_comments_sq,
                pending_articles_sq,
                pending_prompts_sq,
                pending_forum_reports_sq,
            )
        )
    ).one()

    pending_comments = int(row[0] or 0)
    pending_articles = int(row[1] or 0)
    pending_prompts = int(row[2] or 0)
    pending_forum_reports = int(row[3] or 0)

    return {
        "pending_comments": pending_comments,
        "pending_articles": pending_articles,
        "pending_prompts": pending_prompts,
        "pending_forum_reports": pending_forum_reports,
        "total_pending": pending_comments + pending_articles + pending_prompts + pending_forum_reports,
    }


@router.get("/pipeline-overview")
async def get_pipeline_overview(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """高产档（42篇/天）热点流水线监控总览（按北京时间 UTC+8 对齐 scheduled_at）。"""
    set_private_no_store(response)

    today_cst_date = _now_cst().date()
    today_cst_str = today_cst_date.isoformat()
    today_start = datetime.combine(today_cst_date, time.min)
    today_end = today_start + timedelta(days=1)
    window_start = today_start - timedelta(days=6)

    today_counts = {"pending": 0, "running": 0, "done": 0, "failed": 0, "total": 0}
    all_job_counts = {"pending": 0, "running": 0, "done": 0, "failed": 0}
    bank_counts = {"pending": 0, "used": 0, "skipped": 0, "total": 0}
    daily_7d_map: Dict[str, Dict[str, Any]] = {}
    for offset in range(6, -1, -1):
        d_str = (today_cst_date - timedelta(days=offset)).isoformat()
        daily_7d_map[d_str] = {"date": d_str, "done": 0, "failed": 0}

    recent_jobs: List[Dict[str, Any]] = []

    try:
        # 1. 今日（CST）任务状态分布
        today_rows = (
            await db.execute(
                select(HotspotGenJob.status, func.count(HotspotGenJob.id))
                .where(
                    HotspotGenJob.scheduled_at >= today_start,
                    HotspotGenJob.scheduled_at < today_end,
                )
                .group_by(HotspotGenJob.status)
            )
        ).all()
        for st, cnt in today_rows:
            c = int(cnt or 0)
            if st in today_counts:
                today_counts[st] = c
            today_counts["total"] += c

        # 2. 全量任务状态分布
        all_rows = (
            await db.execute(
                select(HotspotGenJob.status, func.count(HotspotGenJob.id)).group_by(HotspotGenJob.status)
            )
        ).all()
        for st, cnt in all_rows:
            if st in all_job_counts:
                all_job_counts[st] = int(cnt or 0)

        # 3. 选题库余量统计
        bank_rows = (
            await db.execute(
                select(HotspotTopicBank.status, func.count(HotspotTopicBank.id)).group_by(
                    HotspotTopicBank.status
                )
            )
        ).all()
        for st, cnt in bank_rows:
            c = int(cnt or 0)
            if st in bank_counts:
                bank_counts[st] = c
            bank_counts["total"] += c

        # 4. 近 7 天（含今天，CST）每日产出与失败统计
        recent_7d_rows = (
            await db.execute(
                select(HotspotGenJob.scheduled_at, HotspotGenJob.status).where(
                    HotspotGenJob.scheduled_at >= window_start,
                    HotspotGenJob.scheduled_at < today_end,
                    HotspotGenJob.status.in_(("done", "failed")),
                )
            )
        ).all()
        for sched_at, st in recent_7d_rows:
            if sched_at is None:
                continue
            d_key = sched_at.date().isoformat()
            bucket = daily_7d_map.get(d_key)
            if bucket is not None and st in ("done", "failed"):
                bucket[st] += 1

        # 5. 最近 30 条任务记录（含选题标题）
        job_rows = (
            await db.execute(
                select(HotspotGenJob, HotspotTopicBank.title)
                .outerjoin(HotspotTopicBank, HotspotGenJob.topic_id == HotspotTopicBank.id)
                .order_by(HotspotGenJob.scheduled_at.desc(), HotspotGenJob.id.desc())
                .limit(30)
            )
        ).all()
        recent_jobs = [_serialize_job(job, title) for job, title in job_rows]
    except (OperationalError, ProgrammingError) as exc:
        logger.warning("pipeline-overview 查询降级返回空统计: %s", exc)

    return {
        "today_cst": today_cst_str,
        "daily_quota": DAILY_PIPELINE_QUOTA,
        "today_counts": today_counts,
        "all_job_counts": all_job_counts,
        "bank_counts": bank_counts,
        "daily_7d": list(daily_7d_map.values()),
        "recent_jobs": recent_jobs,
    }


@router.post("/pipeline-jobs/{job_id}/requeue")
async def requeue_pipeline_job(
    job_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """将失败的高产流水线任务重新放回 pending 队列（保留 topic_id 与 scheduled_at）。"""
    set_private_no_store(response)

    job = (
        await db.execute(select(HotspotGenJob).where(HotspotGenJob.id == job_id))
    ).scalar_one_or_none()
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="流水线任务不存在")

    if job.status != "failed":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"仅支持重入 failed 状态的任务（当前状态：{job.status}）",
        )

    job.status = "pending"
    job.error = None
    job.started_at = None
    job.finished_at = None
    await db.commit()
    await db.refresh(job)

    title = (
        await db.execute(select(HotspotTopicBank.title).where(HotspotTopicBank.id == job.topic_id))
    ).scalar_one_or_none()

    payload = _serialize_job(job, title)
    payload["message"] = "任务已重新加入队列"
    return payload


def _resolve_sqlite_file_path(db: AsyncSession) -> Optional[str]:
    try:
        bind = db.get_bind()
        url = getattr(bind, "url", None)
        if url is not None and str(url.drivername).startswith("sqlite"):
            db_file = url.database
            if db_file and db_file != ":memory:":
                return db_file
            return None
    except Exception:
        pass
    if settings.DB_TYPE == "sqlite" and settings.DB_PATH and settings.DB_PATH != ":memory:":
        return settings.DB_PATH
    return None


@router.get("/system-health")
async def get_system_health(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """返回数据库体积/WAL 模式、预渲染覆盖率、缓存后端与脱敏 SMTP 状态（零密钥）。"""
    set_private_no_store(response)

    db_size_bytes = 0
    db_journal_mode = "unknown"

    bind = None
    try:
        bind = db.get_bind()
    except Exception:
        bind = None

    is_sqlite = (
        (bind is not None and str(getattr(bind, "url", "")).startswith("sqlite"))
        or settings.DB_TYPE == "sqlite"
    )

    if is_sqlite:
        sqlite_path = _resolve_sqlite_file_path(db)
        if sqlite_path and os.path.isfile(sqlite_path):
            try:
                db_size_bytes = int(os.path.getsize(sqlite_path))
            except OSError:
                db_size_bytes = 0
        try:
            row = (await db.execute(text("PRAGMA journal_mode"))).first()
            if row and row[0]:
                db_journal_mode = str(row[0]).lower()
        except Exception:
            db_journal_mode = "sqlite"
    else:
        db_journal_mode = settings.DB_TYPE or "mysql"

    total_published_articles = int(
        (
            await db.execute(
                select(func.count(Article.id)).where(Article.status == "published")
            )
        ).scalar()
        or 0
    )
    prerendered_articles = int(
        (
            await db.execute(
                select(func.count(ArticleBody.article_id))
                .join(Article, Article.id == ArticleBody.article_id)
                .where(
                    Article.status == "published",
                    ArticleBody.rendered_html.is_not(None),
                    ArticleBody.rendered_html != "",
                )
            )
        ).scalar()
        or 0
    )

    total_published_hotspots = int(
        (
            await db.execute(
                select(func.count(HotTopic.id)).where(HotTopic.status == "published")
            )
        ).scalar()
        or 0
    )
    prerendered_hotspots = int(
        (
            await db.execute(
                select(func.count(HotTopicBody.topic_id))
                .join(HotTopic, HotTopic.id == HotTopicBody.topic_id)
                .where(
                    HotTopic.status == "published",
                    HotTopicBody.rendered_html.is_not(None),
                    HotTopicBody.rendered_html != "",
                )
            )
        ).scalar()
        or 0
    )

    cache_backend = "redis" if get_redis() is not None else "memory"

    return {
        "db_size_bytes": db_size_bytes,
        "db_journal_mode": db_journal_mode,
        "prerendered_articles": prerendered_articles,
        "total_published_articles": total_published_articles,
        "prerendered_hotspots": prerendered_hotspots,
        "total_published_hotspots": total_published_hotspots,
        "cache_backend": cache_backend,
        "smtp": email_service.get_status_summary(),
    }


@router.post("/cache/refresh")
async def refresh_site_cache(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """清空核心缓存键并尽力刷新全局静态快照（home-bootstrap.json / hotspots-meta.json）。"""
    set_private_no_store(response)

    exact_keys = (
        CacheKeys.SETTINGS_PUBLIC,
        CacheKeys.SETTINGS_ALL,
        CacheKeys.STATS_HOME_BOOTSTRAP,
        CacheKeys.STATS_PUBLIC_OVERVIEW,
        CacheKeys.STATS_OVERVIEW,
        CacheKeys.ARTICLES_TAGS,
        CacheKeys.ARTICLES_CATEGORIES,
        CacheKeys.ARTICLES_ARCHIVES,
    )
    for key in exact_keys:
        await cache_delete(key)

    for pattern in ("articles:*", "hotspots:*", "prompts:*", "stats:*", "feeds:*"):
        await cache_delete_pattern(pattern)

    local_cache.clear()

    snapshots_refreshed = False
    try:
        await prerender_service.materialize_global_snapshots(db)
        snapshots_refreshed = True
    except Exception as exc:
        logger.warning("refresh_site_cache materialize_global_snapshots 降级忽略: %s", exc)

    return {
        "message": "全站缓存已刷新" + ("，全局快照已重建" if snapshots_refreshed else ""),
        "refreshed_at": _now_cst().isoformat(),
        "snapshots_refreshed": snapshots_refreshed,
    }
