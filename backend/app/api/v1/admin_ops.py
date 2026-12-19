"""管理员运维与高产流水线监控 API

能力概览：
- GET  /api/v1/admin/ops/pending-summary                —— 聚合待审队列计数（评论/文章/Prompt/论坛举报）
- GET  /api/v1/admin/ops/pipeline-overview              —— 50篇/天高产热点流水线 + 教学专栏 + 精修队列监控（CST 对齐）
- POST /api/v1/admin/ops/pipeline-jobs/{id}/requeue     —— 将单条 failed 任务重入 pending 队列
- POST /api/v1/admin/ops/pipeline-jobs/batch-requeue    —— 批量重入近期 failed 任务（默认跳过历史周末失败批次）
- POST /api/v1/admin/ops/hotspots/{id}/rework           —— 单篇高优返稿精修 / 彻底回炉入队
- GET  /api/v1/admin/ops/hotspots/quality-audit         —— 已发布热点质量体检（低分/缺图/短文）
- GET  /api/v1/admin/ops/quality-radar                  —— 全站内容质量与反 Slop 审计雷达（高速标量扫描）
- POST /api/v1/admin/ops/enqueue-polish/{hotspot_id}    —— 一键将热点推入高优（priority=10）v3 精修队列（幂等）
- POST /api/v1/admin/ops/hotspots/batch-rework          —— 批量入炉精修 / 彻底回炉
- GET  /api/v1/admin/ops/system-health                  —— 数据库/预渲染覆盖率/缓存/SMTP 脱敏健康摘要
- POST /api/v1/admin/ops/cache/refresh                  —— 清理核心缓存并尽力重建全局快照

所有接口强制管理员鉴权 + `Cache-Control: private, no-store`。
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import time as time_mod
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Dict, List, Literal, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select, text
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import local_cache, set_private_no_store
from ...core.config import settings
from ...core.database import get_db
from ...core.deps import get_current_admin
from ...core.redis import CacheKeys, cache_delete, cache_delete_pattern, get_redis
from ...models.article import Article, ArticleBody, ArticleTag
from ...models.comment import Comment
from ...models.forum import ForumReport
from ...models.hot_topic import HotTopic, HotTopicBody, HotTopicTag
from ...models.hotspot_bulk import HotspotGenJob, HotspotReworkJob, HotspotTopicBank
from ...models.prompt import Prompt
from ...models.user import User
from ...services import prerender_service
from ...services.email_service import email_service

logger = logging.getLogger(__name__)
router = APIRouter()

CST = timezone(timedelta(hours=8))
DAILY_PIPELINE_QUOTA = 50
PIPELINE_SCHEDULE_WINDOW = "00:30–23:30 CST"

_IMG_MD_RE = re.compile(r"!\[[^\]]*\]\([^)\s]+\)")
_IMG_HTML_RE = re.compile(r"<img\b[^>]*\bsrc=", re.IGNORECASE)
_TABLE_SEP_RE = re.compile(r"(?m)^\|[\s:|-]+\|\s*$")
_MERMAID_RE = re.compile(r"```\s*mermaid\b", re.IGNORECASE)
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_FENCE_LINE_RE = re.compile(r"(?m)^[ \t]*```([^\r\n`]*)")

_RADAR_CLICHE_THRESHOLDS: Dict[str, int] = {
    "账本": 4,
    "不只是": 3,
    "闭环": 4,
}
_RADAR_FABRICATED_MARKERS: tuple[str, ...] = ("笔者构造", "非论文实测", "来源待补")
_RADAR_VALID_DEFECTS = frozenset({
    "all",
    "cliche_overuse",
    "fabricated_or_broken_ref",
    "no_code_block",
    "short_summary",
    "low_or_missing_score",
})
_DEFAULT_V3_POLISH_INSTRUCTION = (
    "Anti-Slop v3 定向精修：消除「账本/不只是/闭环」等高频口头禅与虚构/待补表述，"
    "补充可运行或贴合工程实践的非 Mermaid 代码块，并打磨 90~150 字高密度摘要与 30 秒结构化导读。"
)


class EnqueuePolishRequest(BaseModel):
    mode: Literal["admin_polish", "admin_full_rework"] = "admin_polish"
    instruction: Optional[str] = Field(None, max_length=2000)


class HotspotReworkRequest(BaseModel):
    mode: Literal["admin_polish", "admin_full_rework"] = "admin_polish"
    instruction: Optional[str] = Field(None, max_length=2000)


class BatchReworkRequest(BaseModel):
    hotspot_ids: List[int] = Field(..., min_length=1, max_length=100)
    mode: Literal["admin_polish", "admin_full_rework"] = "admin_polish"
    instruction: Optional[str] = Field(None, max_length=2000)


class BatchRequeueRequest(BaseModel):
    job_ids: Optional[List[int]] = None
    since_date: Optional[str] = None


class ReworkJobRequeueRequest(BaseModel):
    mode: Optional[Literal["auto_polish_draft", "admin_polish", "admin_full_rework"]] = None
    instruction: Optional[str] = Field(None, max_length=2000)


class BatchReworkRequeueRequest(BaseModel):
    rework_ids: Optional[List[int]] = None
    mode: Optional[Literal["auto_polish_draft", "admin_polish", "admin_full_rework"]] = None
    instruction: Optional[str] = Field(None, max_length=2000)
    only_failed: bool = False


def _now_cst() -> datetime:
    return datetime.now(CST)


def _cst_day_bounds_in_local_naive(cst_date: date) -> tuple[datetime, datetime]:
    """将 CST 某日零点边界换算到当前运行环境 `datetime.now()` 所在时区的 naive datetime。"""
    cst_start = datetime.combine(cst_date, time.min)
    cst_end = cst_start + timedelta(days=1)
    offset_hours = round((_now_cst().replace(tzinfo=None) - datetime.now()).total_seconds() / 3600)
    delta = timedelta(hours=offset_hours)
    return cst_start - delta, cst_end - delta


def _iso_or_none(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    return value.isoformat()


def _serialize_job(
    job: HotspotGenJob,
    title: Optional[str],
    *,
    review_score: Optional[int] = None,
    has_active_rework: bool = False,
) -> Dict[str, Any]:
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
        "review_score": review_score,
        "has_active_rework": has_active_rework,
    }


def _serialize_rework_job(
    job: HotspotReworkJob,
    hotspot_title: Optional[str] = None,
    topic_title: Optional[str] = None,
) -> Dict[str, Any]:
    resolved_title = (
        hotspot_title
        or topic_title
        or (f"热点 #{job.hotspot_id}" if job.hotspot_id else None)
        or (f"选题 #{job.topic_id}" if job.topic_id else f"Rework #{job.id}")
    )
    return {
        "id": job.id,
        "hotspot_id": job.hotspot_id,
        "topic_id": job.topic_id,
        "title": resolved_title,
        "mode": job.mode,
        "priority": int(job.priority or 0),
        "status": job.status,
        "instruction": job.instruction,
        "before_score": job.before_score,
        "after_score": job.after_score,
        "attempts": int(job.attempts or 0),
        "worker": job.worker,
        "error": job.error,
        "created_at": _iso_or_none(job.created_at),
        "started_at": _iso_or_none(job.started_at),
        "finished_at": _iso_or_none(job.finished_at),
    }


def _diagnose_hotspot_quality(body_md: Optional[str], review_score: Optional[int]) -> Dict[str, Any]:
    text_md = body_md or ""
    img_count = len(_IMG_MD_RE.findall(text_md)) + len(_IMG_HTML_RE.findall(text_md))
    table_count = len(_TABLE_SEP_RE.findall(text_md))
    mermaid_count = len(_MERMAID_RE.findall(text_md))
    cjk_count = len(_CJK_RE.findall(text_md))
    char_count = cjk_count if cjk_count > 0 else len(re.sub(r"\s+", "", text_md))

    issues: List[str] = []
    if review_score is None:
        issues.append("未记录审稿分")
    elif review_score < 85:
        issues.append(f"审稿分低于 85 ({review_score})")

    if img_count < 2:
        issues.append(f"配图不足 ({img_count}/2)")
    if table_count < 2:
        issues.append(f"表格不足 ({table_count}/2)")
    if mermaid_count < 2:
        issues.append(f"Mermaid 图不足 ({mermaid_count}/2)")
    if char_count < 4500:
        issues.append(f"正文偏短 ({char_count} 字)")

    return {
        "img_count": img_count,
        "table_count": table_count,
        "mermaid_count": mermaid_count,
        "char_count": char_count,
        "review_score": review_score,
        "issues": issues,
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
    """高产档（50篇/天 · 00:30–23:30 CST）热点流水线、一期教学进度与精修队列监控总览。"""
    set_private_no_store(response)

    today_cst_date = _now_cst().date()
    today_cst_str = today_cst_date.isoformat()
    today_start = datetime.combine(today_cst_date, time.min)
    today_end = today_start + timedelta(days=1)
    window_start = today_start - timedelta(days=6)

    today_counts = {"pending": 0, "running": 0, "polishing": 0, "done": 0, "failed": 0, "total": 0}
    all_job_counts = {"pending": 0, "running": 0, "polishing": 0, "done": 0, "failed": 0}
    bank_counts = {"pending": 0, "used": 0, "skipped": 0, "total": 0}
    daily_7d_map: Dict[str, Dict[str, Any]] = {}
    for offset in range(6, -1, -1):
        d_str = (today_cst_date - timedelta(days=offset)).isoformat()
        daily_7d_map[d_str] = {"date": d_str, "done": 0, "failed": 0}

    today_jobs: List[Dict[str, Any]] = []
    recent_jobs: List[Dict[str, Any]] = []
    legacy_cap = int(getattr(settings, "LEGACY_AUTO_POLISH_DAILY_CAP", 10) or 10)
    rework_counts = {
        "pending": 0,
        "running": 0,
        "done": 0,
        "failed": 0,
        "legacy_auto_today": 0,
        "legacy_auto_cap": legacy_cap,
    }
    recent_rework_jobs: List[Dict[str, Any]] = []

    try:
        from ...services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS
    except Exception:
        CURRICULUM_TRACKS = []

    curriculum_tracks_progress: List[Dict[str, Any]] = []
    total_curr_lessons = 0
    total_curr_published = 0
    total_curr_pending = 0
    phase1_completed = False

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

        # 5. 今日（CST）完整排期任务（全量返回，与顶部 today_counts 口径 100% 一致；若今日未入队则回退最近 50 条）
        active_rw_hids: set[int] = set()
        active_rw_tids: set[int] = set()
        try:
            active_rw_rows = (
                await db.execute(
                    select(HotspotReworkJob.hotspot_id, HotspotReworkJob.topic_id).where(
                        HotspotReworkJob.status.in_(("pending", "running"))
                    )
                )
            ).all()
            for r_hid, r_tid in active_rw_rows:
                if r_hid is not None:
                    active_rw_hids.add(int(r_hid))
                if r_tid is not None:
                    active_rw_tids.add(int(r_tid))
        except (OperationalError, ProgrammingError):
            pass

        today_job_rows = (
            await db.execute(
                select(HotspotGenJob, HotspotTopicBank.title, HotTopic.review_score)
                .outerjoin(HotspotTopicBank, HotspotGenJob.topic_id == HotspotTopicBank.id)
                .outerjoin(HotTopic, HotspotGenJob.hotspot_id == HotTopic.id)
                .where(
                    HotspotGenJob.scheduled_at >= today_start,
                    HotspotGenJob.scheduled_at < today_end,
                )
                .order_by(HotspotGenJob.scheduled_at.desc(), HotspotGenJob.id.desc())
            )
        ).all()

        recent_job_rows = (
            await db.execute(
                select(HotspotGenJob, HotspotTopicBank.title, HotTopic.review_score)
                .outerjoin(HotspotTopicBank, HotspotGenJob.topic_id == HotspotTopicBank.id)
                .outerjoin(HotTopic, HotspotGenJob.hotspot_id == HotTopic.id)
                .order_by(HotspotGenJob.scheduled_at.desc(), HotspotGenJob.id.desc())
                .limit(max(60, len(today_job_rows)))
            )
        ).all()

        def _pack_job(job: HotspotGenJob, title: Optional[str], rscore: Optional[int]) -> Dict[str, Any]:
            return _serialize_job(
                job,
                title,
                review_score=rscore,
                has_active_rework=(
                    (job.hotspot_id is not None and int(job.hotspot_id) in active_rw_hids)
                    or (job.topic_id is not None and int(job.topic_id) in active_rw_tids)
                ),
            )

        today_jobs = [_pack_job(job, title, rscore) for job, title, rscore in today_job_rows]
        recent_jobs = [_pack_job(job, title, rscore) for job, title, rscore in recent_job_rows]
    except (OperationalError, ProgrammingError) as exc:
        logger.warning("pipeline-overview 主队列查询降级返回空统计: %s", exc)
        today_jobs = []

    # 6. 一期教学路径进度统计
    try:
        pub_rows = (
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
        published_by_series = {str(k): int(v or 0) for k, v in pub_rows if k}

        pend_rows = (
            await db.execute(
                select(HotspotTopicBank.series_key, func.count(HotspotTopicBank.id))
                .where(
                    HotspotTopicBank.source == "curriculum",
                    HotspotTopicBank.status == "pending",
                    HotspotTopicBank.series_key.is_not(None),
                    HotspotTopicBank.series_key != "",
                )
                .group_by(HotspotTopicBank.series_key)
            )
        ).all()
        pending_by_series = {str(k): int(v or 0) for k, v in pend_rows if k}

        for track in CURRICULUM_TRACKS:
            skey = track["series_key"]
            declared_total = int(track.get("total_lessons") or len(track.get("lessons") or []))
            pub_cnt = published_by_series.get(skey, 0)
            pend_cnt = pending_by_series.get(skey, 0)
            completed = declared_total > 0 and pub_cnt >= declared_total
            total_curr_lessons += declared_total
            total_curr_published += pub_cnt
            total_curr_pending += pend_cnt
            curriculum_tracks_progress.append(
                {
                    "series_key": skey,
                    "title": track.get("series_title") or track.get("title") or skey,
                    "total_lessons": declared_total,
                    "published_count": pub_cnt,
                    "pending_count": pend_cnt,
                    "completed": completed,
                }
            )
        phase1_completed = bool(curriculum_tracks_progress) and all(
            t["completed"] for t in curriculum_tracks_progress
        )
    except (OperationalError, ProgrammingError) as exc:
        logger.warning("pipeline-overview 教学进度查询降级: %s", exc)

    # 7. 独立精修与旧文翻新队列统计
    try:
        rw_rows = (
            await db.execute(
                select(HotspotReworkJob.status, func.count(HotspotReworkJob.id)).group_by(
                    HotspotReworkJob.status
                )
            )
        ).all()
        for st, cnt in rw_rows:
            if st in ("pending", "running", "done", "failed"):
                rework_counts[st] = int(cnt or 0)

        today_local_start, today_local_end = _cst_day_bounds_in_local_naive(today_cst_date)
        legacy_today = (
            await db.scalar(
                select(func.count(HotspotReworkJob.id)).where(
                    HotspotReworkJob.mode == "legacy_auto_polish",
                    HotspotReworkJob.created_at >= today_local_start,
                    HotspotReworkJob.created_at < today_local_end,
                )
            )
            or 0
        )
        rework_counts["legacy_auto_today"] = int(legacy_today)

        recent_rw_rows = (
            await db.execute(
                select(HotspotReworkJob, HotTopic.title, HotspotTopicBank.title)
                .outerjoin(HotTopic, HotspotReworkJob.hotspot_id == HotTopic.id)
                .outerjoin(HotspotTopicBank, HotspotReworkJob.topic_id == HotspotTopicBank.id)
                .order_by(HotspotReworkJob.id.desc())
                .limit(60)
            )
        ).all()
        recent_rework_jobs = [
            _serialize_rework_job(rw_job, hotspot_title=ht_title, topic_title=tb_title)
            for rw_job, ht_title, tb_title in recent_rw_rows
        ]
    except (OperationalError, ProgrammingError) as exc:
        logger.warning("pipeline-overview 精修队列查询降级: %s", exc)

    return {
        "today_cst": today_cst_str,
        "daily_quota": DAILY_PIPELINE_QUOTA,
        "schedule_window": PIPELINE_SCHEDULE_WINDOW,
        "today_counts": today_counts,
        "all_job_counts": all_job_counts,
        "bank_counts": bank_counts,
        "daily_7d": list(daily_7d_map.values()),
        "today_jobs": today_jobs,
        "recent_jobs": recent_jobs,
        "curriculum_progress": {
            "tracks": curriculum_tracks_progress,
            "total_lessons": total_curr_lessons,
            "published_count": total_curr_published,
            "pending_count": total_curr_pending,
            "phase1_completed": phase1_completed,
        },
        "phase1_completed": phase1_completed,
        "rework_counts": rework_counts,
        "recent_rework_jobs": recent_rework_jobs,
    }


@router.post("/pipeline-jobs/{job_id}/requeue")
async def requeue_pipeline_job(
    job_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """将失败的高产流水线任务重新放回 pending 队列（重置尝试次数，保留 topic_id 与 scheduled_at）。"""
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
    job.attempts = 0
    job.error = None
    job.started_at = None
    job.finished_at = None
    if hasattr(job, "next_retry_at"):
        job.next_retry_at = None
    await db.commit()
    await db.refresh(job)

    title = (
        await db.execute(select(HotspotTopicBank.title).where(HotspotTopicBank.id == job.topic_id))
    ).scalar_one_or_none()

    payload = _serialize_job(job, title)
    payload["message"] = "任务已重新加入队列"
    return payload


@router.post("/pipeline-jobs/{job_id}/rework")
async def rework_pipeline_job(
    job_id: int,
    payload: HotspotReworkRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """从生产排期队列直接发起返稿精修/彻底回炉（支持已发布成稿与失败草稿）。"""
    set_private_no_store(response)

    job = (
        await db.execute(select(HotspotGenJob).where(HotspotGenJob.id == job_id))
    ).scalar_one_or_none()
    if job is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="流水线任务不存在")

    cleaned_instruction = (payload.instruction or "").strip() or None

    # 1. 已成稿：复用热点精修/彻底回炉入队逻辑（自动去重）
    if job.hotspot_id:
        topic = (
            await db.execute(select(HotTopic).where(HotTopic.id == job.hotspot_id))
        ).scalar_one_or_none()
        if topic is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="关联热点成稿不存在")

        existing = (
            await db.execute(
                select(HotspotReworkJob)
                .where(
                    HotspotReworkJob.hotspot_id == job.hotspot_id,
                    HotspotReworkJob.status.in_(("pending", "running")),
                )
                .order_by(HotspotReworkJob.id.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if existing is not None:
            data = _serialize_rework_job(existing, hotspot_title=topic.title)
            data["deduped"] = True
            data["message"] = "该成稿已在精修队列中，无需重复入队"
            return data

        rw = HotspotReworkJob(
            hotspot_id=job.hotspot_id,
            topic_id=job.topic_id,
            mode=payload.mode,
            priority=10,
            status="pending",
            instruction=cleaned_instruction,
            before_score=getattr(topic, "review_score", None),
        )
        db.add(rw)
        await db.commit()
        await db.refresh(rw)
        data = _serialize_rework_job(rw, hotspot_title=topic.title)
        data["deduped"] = False
        data["message"] = (
            "已加入高优彻底回炉队列" if payload.mode == "admin_full_rework" else "已加入高优返稿精修队列"
        )
        return data

    # 2. 未发布（如 failed / polishing）：优先找该 topic 的既有草稿精修记录重置，否则建彻底回炉任务
    bank_title = (
        await db.execute(select(HotspotTopicBank.title).where(HotspotTopicBank.id == job.topic_id))
    ).scalar_one_or_none()

    active_rw = (
        await db.execute(
            select(HotspotReworkJob)
            .where(
                HotspotReworkJob.topic_id == job.topic_id,
                HotspotReworkJob.status.in_(("pending", "running")),
            )
            .order_by(HotspotReworkJob.id.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if active_rw is not None:
        data = _serialize_rework_job(active_rw, topic_title=bank_title)
        data["deduped"] = True
        data["message"] = "该选题已在精修队列中，无需重复入队"
        return data

    prev_draft_rw = (
        await db.execute(
            select(HotspotReworkJob)
            .where(HotspotReworkJob.topic_id == job.topic_id)
            .order_by(HotspotReworkJob.id.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    if prev_draft_rw is not None and payload.mode == "admin_polish" and (prev_draft_rw.draft_md or "").strip():
        prev_draft_rw.status = "pending"
        prev_draft_rw.mode = "auto_polish_draft"
        prev_draft_rw.priority = 10
        prev_draft_rw.attempts = 0
        prev_draft_rw.error = None
        prev_draft_rw.started_at = None
        prev_draft_rw.finished_at = None
        prev_draft_rw.next_retry_at = None
        if cleaned_instruction:
            prev_draft_rw.instruction = cleaned_instruction
        job.status = "polishing"
        job.error = "人工发起草稿返稿精修"
        await db.commit()
        await db.refresh(prev_draft_rw)
        data = _serialize_rework_job(prev_draft_rw, topic_title=bank_title)
        data["deduped"] = False
        data["message"] = "已将失败草稿重新送入高优精修队列"
        return data

    rw = HotspotReworkJob(
        hotspot_id=None,
        topic_id=job.topic_id,
        mode="admin_full_rework",
        priority=10,
        status="pending",
        instruction=cleaned_instruction,
        publish_at=job.scheduled_at,
    )
    db.add(rw)
    job.status = "polishing"
    job.error = "人工发起彻底回炉重造"
    await db.commit()
    await db.refresh(rw)
    data = _serialize_rework_job(rw, topic_title=bank_title)
    data["deduped"] = False
    data["message"] = "已加入高优彻底回炉队列"
    return data


@router.post("/pipeline-jobs/batch-requeue")
async def batch_requeue_pipeline_jobs(
    payload: Optional[BatchRequeueRequest] = None,
    response: Response = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """批量重入失败的流水线任务：默认跳过早期被忽略的历史周末失败批次，显式传 job_ids 时按列表全量重入。"""
    if response is not None:
        set_private_no_store(response)

    req = payload or BatchRequeueRequest()
    today_cst_date = _now_cst().date()
    requeued_ids: List[int] = []
    skipped_old_count = 0

    if req.job_ids:
        unique_ids = list(dict.fromkeys(int(i) for i in req.job_ids if int(i) > 0))
        jobs = (
            await db.execute(
                select(HotspotGenJob).where(
                    HotspotGenJob.id.in_(unique_ids),
                    HotspotGenJob.status == "failed",
                )
            )
        ).scalars().all()
        eligible_jobs = list(jobs)
    else:
        since_dt: Optional[datetime] = None
        if req.since_date:
            try:
                parsed_date = date.fromisoformat(req.since_date.strip())
                since_dt = datetime.combine(parsed_date, time.min)
            except ValueError as exc:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="since_date 格式无效，需为 YYYY-MM-DD",
                ) from exc
        else:
            since_dt = datetime.combine(today_cst_date - timedelta(days=1), time.min)

        all_failed = (
            await db.execute(select(HotspotGenJob).where(HotspotGenJob.status == "failed"))
        ).scalars().all()

        eligible_jobs = []
        for job in all_failed:
            sched = job.scheduled_at
            if sched is None:
                skipped_old_count += 1
                continue
            # 未显式指定 since_date 时，默认跳过早于今天的周末历史失败批次
            if not req.since_date and sched.date() < today_cst_date and sched.weekday() in (5, 6):
                skipped_old_count += 1
                continue
            if since_dt is not None and sched < since_dt:
                skipped_old_count += 1
                continue
            eligible_jobs.append(job)

    for job in eligible_jobs:
        job.status = "pending"
        job.attempts = 0
        job.error = None
        job.started_at = None
        job.finished_at = None
        if hasattr(job, "next_retry_at"):
            job.next_retry_at = None
        requeued_ids.append(int(job.id))

    if requeued_ids:
        await db.commit()

    return {
        "requeued_count": len(requeued_ids),
        "requeued_job_ids": requeued_ids,
        "skipped_old_count": skipped_old_count,
        "message": (
            f"已批量重入 {len(requeued_ids)} 条失败任务"
            + (f"（跳过 {skipped_old_count} 条早期历史失败）" if skipped_old_count else "")
        ),
    }


@router.post("/rework-jobs/{rework_id}/requeue")
async def requeue_rework_job(
    rework_id: int,
    payload: Optional[ReworkJobRequeueRequest] = None,
    response: Response = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """重置失败的精修/回炉任务（attempts 清零、priority=10），或对已完成的精修记录再建一条高优返稿精修。"""
    if response is not None:
        set_private_no_store(response)

    req = payload or ReworkJobRequeueRequest()
    rw = (
        await db.execute(select(HotspotReworkJob).where(HotspotReworkJob.id == rework_id))
    ).scalar_one_or_none()
    if rw is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="精修任务不存在")

    if rw.status in ("pending", "running"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"该精修任务已在执行或排队中（当前状态：{rw.status}）",
        )

    cleaned_instruction = (req.instruction or "").strip() or None

    ht_title = None
    tb_title = None
    if rw.hotspot_id:
        ht_title = (
            await db.execute(select(HotTopic.title).where(HotTopic.id == rw.hotspot_id))
        ).scalar_one_or_none()
    if rw.topic_id:
        tb_title = (
            await db.execute(select(HotspotTopicBank.title).where(HotspotTopicBank.id == rw.topic_id))
        ).scalar_one_or_none()

    if rw.status == "done":
        if not rw.hotspot_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="已完成的精修任务缺少关联 hotspot_id，无法再次精修",
            )
        active_existing = (
            await db.execute(
                select(HotspotReworkJob)
                .where(
                    HotspotReworkJob.hotspot_id == rw.hotspot_id,
                    HotspotReworkJob.status.in_(("pending", "running")),
                )
                .order_by(HotspotReworkJob.id.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if active_existing is not None:
            data = _serialize_rework_job(active_existing, hotspot_title=ht_title, topic_title=tb_title)
            data["deduped"] = True
            data["message"] = "该热点已在精修队列中，无需重复入队"
            return data
        new_mode = req.mode if req.mode in ("admin_polish", "admin_full_rework") else "admin_polish"
        new_rw = HotspotReworkJob(
            hotspot_id=rw.hotspot_id,
            topic_id=rw.topic_id,
            mode=new_mode,
            priority=10,
            status="pending",
            instruction=cleaned_instruction,
            before_score=rw.after_score or rw.before_score,
        )
        db.add(new_rw)
        await db.commit()
        await db.refresh(new_rw)
        data = _serialize_rework_job(new_rw, hotspot_title=ht_title, topic_title=tb_title)
        data["message"] = (
            "已新建高优彻底回炉任务" if new_mode == "admin_full_rework" else "已新建高优返稿精修任务"
        )
        return data

    # status == 'failed'：原地重置，清空 attempts 与 next_retry_at，允许切换模式（如彻底回炉）
    if req.mode:
        if req.mode == "admin_polish" and not rw.hotspot_id and (rw.draft_md or "").strip():
            rw.mode = "auto_polish_draft"
        else:
            rw.mode = req.mode
    if cleaned_instruction is not None:
        rw.instruction = cleaned_instruction
    rw.status = "pending"
    rw.priority = max(int(rw.priority or 0), 10)
    rw.attempts = 0
    rw.error = None
    rw.started_at = None
    rw.finished_at = None
    rw.next_retry_at = None

    if rw.topic_id and rw.mode in ("auto_polish_draft", "admin_full_rework"):
        gen_job = (
            await db.execute(
                select(HotspotGenJob).where(
                    HotspotGenJob.topic_id == rw.topic_id,
                    HotspotGenJob.status == "failed",
                )
            )
        ).scalar_one_or_none()
        if gen_job is not None:
            gen_job.status = "polishing"
            gen_job.error = "人工重试精修中"

    await db.commit()
    await db.refresh(rw)
    data = _serialize_rework_job(rw, hotspot_title=ht_title, topic_title=tb_title)
    data["message"] = f"精修任务 #{rw.id} 已重置并重新入队（默认自动重试 3 次，403 自动重试）"
    return data


@router.post("/rework-jobs/batch-requeue")
async def batch_requeue_rework_jobs(
    payload: Optional[BatchReworkRequeueRequest] = None,
    response: Response = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """批量重试失败精修任务，或对选中的精修记录批量发起返稿精修/彻底回炉。"""
    if response is not None:
        set_private_no_store(response)

    req = payload or BatchReworkRequeueRequest()
    cleaned_instruction = (req.instruction or "").strip() or None
    requeued_ids: List[int] = []
    created_ids: List[int] = []
    skipped_count = 0

    if req.rework_ids:
        unique_ids = list(dict.fromkeys(int(i) for i in req.rework_ids if int(i) > 0))
        rows = (
            await db.execute(select(HotspotReworkJob).where(HotspotReworkJob.id.in_(unique_ids)))
        ).scalars().all()
    else:
        rows = (
            await db.execute(select(HotspotReworkJob).where(HotspotReworkJob.status == "failed"))
        ).scalars().all()

    active_hids = {
        int(h)
        for h in (
            await db.execute(
                select(HotspotReworkJob.hotspot_id).where(
                    HotspotReworkJob.hotspot_id.is_not(None),
                    HotspotReworkJob.status.in_(("pending", "running")),
                )
            )
        ).scalars().all()
        if h is not None
    }

    for rw in rows:
        if rw.status in ("pending", "running"):
            skipped_count += 1
            continue
        if rw.status == "failed":
            if req.mode:
                if req.mode == "admin_polish" and not rw.hotspot_id and (rw.draft_md or "").strip():
                    rw.mode = "auto_polish_draft"
                else:
                    rw.mode = req.mode
            if cleaned_instruction is not None:
                rw.instruction = cleaned_instruction
            rw.status = "pending"
            rw.priority = max(int(rw.priority or 0), 10)
            rw.attempts = 0
            rw.error = None
            rw.started_at = None
            rw.finished_at = None
            rw.next_retry_at = None
            requeued_ids.append(int(rw.id))
            if rw.topic_id and rw.mode in ("auto_polish_draft", "admin_full_rework"):
                gen_job = (
                    await db.execute(
                        select(HotspotGenJob).where(
                            HotspotGenJob.topic_id == rw.topic_id,
                            HotspotGenJob.status == "failed",
                        )
                    )
                ).scalar_one_or_none()
                if gen_job is not None:
                    gen_job.status = "polishing"
                    gen_job.error = "人工批量重试精修中"
        elif rw.status == "done" and not req.only_failed and rw.hotspot_id:
            if int(rw.hotspot_id) in active_hids:
                skipped_count += 1
                continue
            new_mode = req.mode if req.mode in ("admin_polish", "admin_full_rework") else "admin_polish"
            new_rw = HotspotReworkJob(
                hotspot_id=rw.hotspot_id,
                topic_id=rw.topic_id,
                mode=new_mode,
                priority=10,
                status="pending",
                instruction=cleaned_instruction,
                before_score=rw.after_score or rw.before_score,
            )
            db.add(new_rw)
            await db.flush()
            created_ids.append(int(new_rw.id))
            active_hids.add(int(rw.hotspot_id))
        else:
            skipped_count += 1

    if requeued_ids or created_ids:
        await db.commit()

    total_ops = len(requeued_ids) + len(created_ids)
    return {
        "requeued_count": len(requeued_ids),
        "created_count": len(created_ids),
        "requeued_job_ids": requeued_ids,
        "created_job_ids": created_ids,
        "skipped_count": skipped_count,
        "message": (
            f"已入队 {total_ops} 条精修任务"
            + (f"（重试失败 {len(requeued_ids)} 条" if requeued_ids else "")
            + (
                f"{'，' if requeued_ids else '（'}新建返稿 {len(created_ids)} 条"
                if created_ids
                else ""
            )
            + ("）" if (requeued_ids or created_ids) else "")
            + (f"，跳过 {skipped_count} 条" if skipped_count else "")
        ),
    }


@router.get("/hotspots/quality-audit")
async def get_hotspot_quality_audit(
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    filter_type: str = Query("all"),
    search: Optional[str] = Query(None),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """扫描已发布热点的图/表/Mermaid/字数与审稿分，筛出待精修或待回炉的旧文。"""
    set_private_no_store(response)

    normalized_filter = (filter_type or "all").strip().lower()
    if normalized_filter not in {"all", "low_score", "missing_media", "short_body"}:
        normalized_filter = "all"

    stmt = (
        select(
            HotTopic.id,
            HotTopic.title,
            HotTopic.slug,
            HotTopic.topic_date,
            HotTopic.primary_category,
            HotTopic.series_key,
            HotTopic.series_title,
            HotTopic.lesson_order,
            HotTopic.published_at,
            HotTopic.review_score,
            HotTopic.analysis_md,
            HotTopicBody.analysis_md.label("body_md"),
        )
        .outerjoin(HotTopicBody, HotTopic.id == HotTopicBody.topic_id)
        .where(HotTopic.status == "published")
    )

    if search and search.strip():
        like = f"%{search.strip()}%"
        stmt = stmt.where(HotTopic.title.ilike(like))

    rows = (await db.execute(stmt)).all()

    active_rework_ids: set[int] = set()
    try:
        rw_active = (
            await db.execute(
                select(HotspotReworkJob.hotspot_id).where(
                    HotspotReworkJob.hotspot_id.is_not(None),
                    HotspotReworkJob.status.in_(("pending", "running")),
                )
            )
        ).scalars().all()
        active_rework_ids = {int(hid) for hid in rw_active if hid is not None}
    except (OperationalError, ProgrammingError):
        active_rework_ids = set()

    diagnosed_all: List[Dict[str, Any]] = []
    low_score_count = 0
    missing_media_count = 0
    short_body_count = 0

    for row in rows:
        md = row.body_md if row.body_md else row.analysis_md
        diag = _diagnose_hotspot_quality(md, row.review_score)

        is_low_score = diag["review_score"] is None or diag["review_score"] < 85
        is_missing_media = (
            diag["img_count"] < 2 or diag["table_count"] < 2 or diag["mermaid_count"] < 2
        )
        is_short_body = diag["char_count"] < 4500

        if is_low_score:
            low_score_count += 1
        if is_missing_media:
            missing_media_count += 1
        if is_short_body:
            short_body_count += 1

        include = (
            normalized_filter == "all"
            or (normalized_filter == "low_score" and is_low_score)
            or (normalized_filter == "missing_media" and is_missing_media)
            or (normalized_filter == "short_body" and is_short_body)
        )
        if not include:
            continue

        diagnosed_all.append(
            {
                "id": int(row.id),
                "title": row.title,
                "slug": row.slug,
                "topic_date": row.topic_date.isoformat() if row.topic_date else None,
                "primary_category": row.primary_category,
                "series_key": row.series_key,
                "series_title": row.series_title,
                "lesson_order": row.lesson_order,
                "published_at": _iso_or_none(row.published_at),
                "img_count": diag["img_count"],
                "table_count": diag["table_count"],
                "mermaid_count": diag["mermaid_count"],
                "char_count": diag["char_count"],
                "review_score": diag["review_score"],
                "issues": diag["issues"],
                "has_pending_rework": int(row.id) in active_rework_ids,
            }
        )

    diagnosed_all.sort(
        key=lambda item: (
            -len(item["issues"]),
            item["review_score"] if item["review_score"] is not None else -1,
            item["char_count"],
            -item["id"],
        )
    )

    total = len(diagnosed_all)
    total_pages = max(1, (total + page_size - 1) // page_size)
    offset = (page - 1) * page_size
    page_items = diagnosed_all[offset : offset + page_size]

    return {
        "data": page_items,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
        "summary": {
            "total_scanned": len(rows),
            "low_score_count": low_score_count,
            "missing_media_count": missing_media_count,
            "short_body_count": short_body_count,
        },
    }


@router.post("/hotspots/{hotspot_id}/rework")
async def rework_hotspot(
    hotspot_id: int,
    payload: HotspotReworkRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """为指定热点创建高优先级（priority=10）的返稿精修或彻底回炉任务（同篇 pending/running 自动去重）。"""
    set_private_no_store(response)

    topic = (
        await db.execute(select(HotTopic).where(HotTopic.id == hotspot_id))
    ).scalar_one_or_none()
    if topic is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="热点不存在")

    existing = (
        await db.execute(
            select(HotspotReworkJob)
            .where(
                HotspotReworkJob.hotspot_id == hotspot_id,
                HotspotReworkJob.status.in_(("pending", "running")),
            )
            .order_by(HotspotReworkJob.id.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    if existing is not None:
        data = _serialize_rework_job(existing, hotspot_title=topic.title)
        data["deduped"] = True
        data["message"] = "该热点已在精修队列中，无需重复入队"
        return data

    cleaned_instruction = (payload.instruction or "").strip() or None
    job = HotspotReworkJob(
        hotspot_id=hotspot_id,
        mode=payload.mode,
        priority=10,
        status="pending",
        instruction=cleaned_instruction,
        before_score=getattr(topic, "review_score", None),
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)

    data = _serialize_rework_job(job, hotspot_title=topic.title)
    data["deduped"] = False
    data["message"] = (
        "已加入高优彻底回炉队列" if payload.mode == "admin_full_rework" else "已加入高优返稿精修队列"
    )
    return data


@router.post("/hotspots/batch-rework")
async def batch_rework_hotspots(
    payload: BatchReworkRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """批量将选中的热点加入高优精修/回炉队列（自动跳过不存在或已在队列中的文章）。"""
    set_private_no_store(response)

    unique_ids = list(dict.fromkeys(int(hid) for hid in payload.hotspot_ids if int(hid) > 0))
    if not unique_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="hotspot_ids 不能为空")

    topic_rows = (
        await db.execute(
            select(HotTopic.id, HotTopic.review_score).where(HotTopic.id.in_(unique_ids))
        )
    ).all()
    existing_topics = {int(r.id): r.review_score for r in topic_rows}

    active_rows = (
        await db.execute(
            select(HotspotReworkJob.hotspot_id).where(
                HotspotReworkJob.hotspot_id.in_(list(existing_topics.keys()) or [-1]),
                HotspotReworkJob.status.in_(("pending", "running")),
            )
        )
    ).scalars().all()
    active_ids = {int(hid) for hid in active_rows if hid is not None}

    cleaned_instruction = (payload.instruction or "").strip() or None
    not_found_ids: List[int] = []
    skipped_count = 0
    created_jobs: List[HotspotReworkJob] = []

    for hid in unique_ids:
        if hid not in existing_topics:
            not_found_ids.append(hid)
            continue
        if hid in active_ids:
            skipped_count += 1
            continue
        job = HotspotReworkJob(
            hotspot_id=hid,
            mode=payload.mode,
            priority=10,
            status="pending",
            instruction=cleaned_instruction,
            before_score=existing_topics[hid],
        )
        db.add(job)
        created_jobs.append(job)

    if created_jobs:
        await db.commit()
        for job in created_jobs:
            await db.refresh(job)

    created_job_ids = [int(job.id) for job in created_jobs]
    return {
        "created_count": len(created_job_ids),
        "skipped_count": skipped_count,
        "not_found_ids": not_found_ids,
        "created_job_ids": created_job_ids,
        "message": (
            f"已批量入队 {len(created_job_ids)} 篇"
            + (f"，跳过已在队列 {skipped_count} 篇" if skipped_count else "")
            + (f"，未找到 {len(not_found_ids)} 篇" if not_found_ids else "")
        ),
    }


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


async def _ping_sandbox_health() -> tuple[bool, str]:
    sandbox_url = (
        os.getenv("AGENT_SANDBOX_URL")
        or getattr(settings, "AGENT_SANDBOX_URL", None)
        or "http://qianxi-agent-sandbox:7865"
    ).strip().rstrip("/")
    if not sandbox_url:
        return False, "AGENT_SANDBOX_URL 未配置"

    headers: Dict[str, str] = {}
    token = (
        os.getenv("SANDBOX_INTERNAL_TOKEN")
        or getattr(settings, "SANDBOX_INTERNAL_TOKEN", None)
        or ""
    ).strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
        headers["X-Sandbox-Token"] = token

    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            resp = await client.get(f"{sandbox_url}/health", headers=headers)
        if resp.status_code == 200:
            try:
                data = resp.json()
                if isinstance(data, dict):
                    ok = bool(data.get("ok", data.get("status") in (None, "ok", "healthy")))
                    detail = str(
                        data.get("detail")
                        or data.get("status")
                        or ("ok" if ok else "unhealthy")
                    )
                    return ok, detail
            except Exception:
                pass
            return True, "ok"
        return False, f"HTTP {resp.status_code}"
    except Exception as exc:
        return False, f"{type(exc).__name__}: {str(exc)[:120]}"


async def _collect_sag2_status() -> Dict[str, Any]:
    def _read_status() -> Dict[str, Any]:
        try:
            from ...services.sag2.sag2_retriever import get_sag2_status

            return dict(get_sag2_status() or {})
        except Exception as exc:
            logger.warning("get_sag2_status 降级返回空状态: %s", exc)
            return {
                "ready": False,
                "total_passages": 0,
                "doc_counts": {},
                "vocab_size": 0,
                "db_size_bytes": 0,
                "built_at": None,
                "updated_at": None,
                "jev_configured": bool((os.getenv("JEV_API_KEY") or "").strip()),
                "jev_model": "jev-1.13-free",
            }

    st, (sandbox_healthy, sandbox_detail) = await asyncio.gather(
        asyncio.to_thread(_read_status),
        _ping_sandbox_health(),
    )

    db_size_bytes = float(st.get("db_size_bytes", 0) or 0)
    return {
        "corpus_ready": bool(st.get("ready", False)),
        "passage_count": int(st.get("total_passages", 0) or 0),
        "doc_counts": dict(st.get("doc_counts") or {}),
        "term_count": int(st.get("vocab_size", 0) or 0),
        "db_size_mb": round(db_size_bytes / (1024 * 1024), 2),
        "last_rebuilt_at": st.get("updated_at") or st.get("built_at"),
        "jev_configured": bool(
            st.get("jev_configured", bool((os.getenv("JEV_API_KEY") or "").strip()))
        ),
        "jev_model": str(st.get("jev_model") or "jev-1.13-free"),
        "sandbox_healthy": sandbox_healthy,
        "sandbox_detail": sandbox_detail,
    }


@router.get("/sag2-status")
async def get_sag2_ops_status(
    response: Response,
    admin: User = Depends(get_current_admin),
):
    """查看 SAG2 零向量语料库状态与只读沙箱容器健康度（管理员，无缓存）"""
    set_private_no_store(response)
    return await _collect_sag2_status()


@router.post("/sag2-rebuild")
async def trigger_sag2_rebuild(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """触发 SAG2 知识库原子全量重建并返回最新状态（管理员，无缓存）"""
    set_private_no_store(response)

    source_db_path = _resolve_sqlite_file_path(db)
    t0 = time_mod.perf_counter()
    try:
        from ...services.sag2.sag2_indexer import rebuild_sag2_corpus

        await asyncio.to_thread(rebuild_sag2_corpus, source_db_path=source_db_path)
    except ImportError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"SAG2 索引模块不可用: {exc}",
        ) from exc
    except Exception as exc:
        logger.exception("SAG2 全量重建失败")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"SAG2 知识库重建失败: {str(exc)[:200]}",
        ) from exc

    elapsed_ms = int((time_mod.perf_counter() - t0) * 1000)
    updated = await _collect_sag2_status()
    return {
        **updated,
        "rebuilt": True,
        "elapsed_ms": elapsed_ms,
        "message": (
            f"SAG2 知识库原子重建完成：{updated['passage_count']} 个证据块，"
            f"{updated['term_count']} 词项（耗时 {elapsed_ms}ms）"
        ),
    }


def _count_non_mermaid_code_blocks(md: str) -> int:
    """线性扫描围栏代码块数量（排除 mermaid 图表块），零正则回溯。"""
    if "```" not in md:
        return 0
    in_fence = False
    count = 0
    for m in _FENCE_LINE_RE.finditer(md):
        lang = (m.group(1) or "").strip().split()[0].lower() if (m.group(1) or "").strip() else ""
        if not in_fence:
            in_fence = True
            if lang != "mermaid":
                count += 1
        else:
            in_fence = False
    return count


def _has_structured_hotspot_intro(key_points_json: Any) -> bool:
    if not key_points_json:
        return False
    if isinstance(key_points_json, dict):
        for key in ("points", "takeaways", "bullets", "summary"):
            val = key_points_json.get(key)
            if isinstance(val, list) and any(str(x).strip() for x in val):
                return True
            if isinstance(val, str) and val.strip():
                return True
        return False
    if isinstance(key_points_json, list):
        return any(str(x).strip() for x in key_points_json)
    if isinstance(key_points_json, str):
        return len(key_points_json.strip()) > 4
    return False


def _scan_item_defects(
    *,
    item_id: int,
    content_type: Literal["hotspot", "article"],
    title: str,
    slug: Optional[str],
    category: Optional[str],
    summary: Optional[str],
    body_md: Optional[str],
    review_score: Optional[int],
    has_pending_rework: bool,
) -> Dict[str, Any]:
    text_md = body_md or ""
    clean_summary = (summary or "").strip()
    summary_len = len(clean_summary)
    code_block_count = _count_non_mermaid_code_blocks(text_md)

    cliche_counts = {word: text_md.count(word) for word in _RADAR_CLICHE_THRESHOLDS}
    cliche_hits = [
        f"{word}×{cnt}"
        for word, cnt in cliche_counts.items()
        if cnt >= _RADAR_CLICHE_THRESHOLDS[word]
    ]
    fabricated_hits = [marker for marker in _RADAR_FABRICATED_MARKERS if marker in text_md]

    defects: List[Dict[str, str]] = []
    severity = 0

    if fabricated_hits:
        defects.append(
            {
                "code": "fabricated_or_broken_ref",
                "label": "疑似虚构/死链",
                "detail": "命中：" + "、".join(fabricated_hits),
            }
        )
        severity += 40 + 10 * len(fabricated_hits)

    if cliche_hits:
        defects.append(
            {
                "code": "cliche_overuse",
                "label": "口头禅超标",
                "detail": " / ".join(cliche_hits),
            }
        )
        excess = sum(
            max(0, cliche_counts[w] - th + 1)
            for w, th in _RADAR_CLICHE_THRESHOLDS.items()
            if cliche_counts[w] >= th
        )
        severity += 28 + min(30, excess * 3)

    if code_block_count == 0:
        defects.append(
            {
                "code": "no_code_block",
                "label": "缺少代码块",
                "detail": "0 个非 Mermaid 代码块",
            }
        )
        severity += 16

    if summary_len < 45:
        defects.append(
            {
                "code": "short_summary",
                "label": "摘要过短",
                "detail": f"当前 {summary_len} 字（建议 ≥45 字）",
            }
        )
        severity += 14

    if content_type == "hotspot":
        if review_score is None:
            defects.append(
                {
                    "code": "low_or_missing_score",
                    "label": "未记录审稿分",
                    "detail": "历史旧文无审稿分",
                }
            )
            severity += 12
        elif review_score < 85:
            defects.append(
                {
                    "code": "low_or_missing_score",
                    "label": f"低审稿分 ({review_score})",
                    "detail": f"审稿分 {review_score} < 85 发布线",
                }
            )
            severity += 20 + max(0, 85 - review_score)

    return {
        "id": int(item_id),
        "content_type": content_type,
        "title": title,
        "slug": slug,
        "url": f"/hotspots/{item_id}" if content_type == "hotspot" else f"/articles/{item_id}",
        "category": category or "未分类",
        "review_score": review_score,
        "summary_len": summary_len,
        "code_block_count": code_block_count,
        "cliche_counts": cliche_counts,
        "defects": defects,
        "defect_codes": [d["code"] for d in defects],
        "severity": severity,
        "has_pending_rework": has_pending_rework,
    }


def _read_storage_telemetry(sqlite_path: Optional[str]) -> Dict[str, Any]:
    db_size_bytes = 0
    wal_size_bytes = 0
    shm_size_bytes = 0
    if sqlite_path:
        for attr, suffix in (
            ("db", ""),
            ("wal", "-wal"),
            ("shm", "-shm"),
        ):
            target = f"{sqlite_path}{suffix}"
            if os.path.isfile(target):
                try:
                    sz = int(os.path.getsize(target))
                except OSError:
                    sz = 0
                if attr == "db":
                    db_size_bytes = sz
                elif attr == "wal":
                    wal_size_bytes = sz
                else:
                    shm_size_bytes = sz

    sag2_raw: Dict[str, Any] = {}
    try:
        from ...services.sag2.sag2_retriever import get_sag2_status

        sag2_raw = dict(get_sag2_status() or {})
    except Exception as exc:
        logger.warning("quality-radar 读取 SAG2 只读状态降级: %s", exc)

    sag2_doc_counts = dict(sag2_raw.get("doc_counts") or {})
    sag2_total_docs = int(
        sag2_raw.get("total_documents")
        or sum(int(v or 0) for v in sag2_doc_counts.values())
    )
    sag2_db_bytes = int(sag2_raw.get("db_size_bytes") or 0)

    return {
        "db_size_bytes": db_size_bytes,
        "wal_size_bytes": wal_size_bytes,
        "shm_size_bytes": shm_size_bytes,
        "db_size_mb": round(db_size_bytes / (1024 * 1024), 2),
        "wal_size_mb": round(wal_size_bytes / (1024 * 1024), 2),
        "sag2": {
            "ready": bool(sag2_raw.get("ready", False)),
            "total_documents": sag2_total_docs,
            "total_passages": int(sag2_raw.get("total_passages") or 0),
            "vocab_size": int(sag2_raw.get("vocab_size") or 0),
            "doc_counts": sag2_doc_counts,
            "db_size_bytes": sag2_db_bytes,
            "db_size_mb": round(sag2_db_bytes / (1024 * 1024), 2),
            "updated_at": sag2_raw.get("updated_at") or sag2_raw.get("built_at"),
            "readonly_mode": True,
        },
    }


@router.get("/quality-radar")
async def get_content_quality_radar(
    response: Response,
    defect_type: str = Query("all"),
    content_type: Literal["all", "hotspot", "article"] = Query("all"),
    limit: int = Query(20, ge=1, le=50),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """全站内容质量与反 Slop 审计雷达（管理员鉴权，高速标量扫描）。"""
    set_private_no_store(response)
    t0 = time_mod.perf_counter()

    norm_defect = (defect_type or "all").strip().lower()
    if norm_defect not in _RADAR_VALID_DEFECTS:
        norm_defect = "all"

    # 1. 标量拉取已发布热点与原创文章（不触发 ORM relationship 加载）
    hotspot_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.slug,
                HotTopic.summary,
                HotTopic.primary_category,
                HotTopic.topic_tag,
                HotTopic.review_score,
                HotTopic.key_points_json,
                HotTopic.analysis_md,
                HotTopicBody.analysis_md.label("body_md"),
            )
            .outerjoin(HotTopicBody, HotTopic.id == HotTopicBody.topic_id)
            .where(HotTopic.status == "published")
        )
    ).all()

    article_rows = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.slug,
                Article.summary,
                Article.category,
                Article.ai_intro_adopted,
                Article.content_md,
                ArticleBody.content_md.label("body_md"),
            )
            .outerjoin(ArticleBody, Article.id == ArticleBody.article_id)
            .where(Article.status == "published")
        )
    ).all()

    tagged_hotspot_ids: set[int] = set()
    tagged_article_ids: set[int] = set()
    active_rework_ids: set[int] = set()
    try:
        ht_tag_rows = (
            await db.execute(select(HotTopicTag.topic_id).distinct())
        ).scalars().all()
        tagged_hotspot_ids = {int(tid) for tid in ht_tag_rows if tid is not None}
    except (OperationalError, ProgrammingError):
        pass

    try:
        art_tag_rows = (
            await db.execute(select(ArticleTag.article_id).distinct())
        ).scalars().all()
        tagged_article_ids = {int(aid) for aid in art_tag_rows if aid is not None}
    except (OperationalError, ProgrammingError):
        pass

    try:
        rw_rows = (
            await db.execute(
                select(HotspotReworkJob.hotspot_id).where(
                    HotspotReworkJob.hotspot_id.is_not(None),
                    HotspotReworkJob.status.in_(("pending", "running")),
                )
            )
        ).scalars().all()
        active_rework_ids = {int(hid) for hid in rw_rows if hid is not None}
    except (OperationalError, ProgrammingError):
        pass

    # 2. 扫描指标与病灶统计
    score_bands = {
        "excellent_90_plus": 0,
        "good_85_89": 0,
        "warning_75_84": 0,
        "low_under_75": 0,
        "unscored": 0,
    }
    scored_sum = 0
    scored_count = 0

    defect_counts: Dict[str, int] = {
        "cliche_overuse": 0,
        "fabricated_or_broken_ref": 0,
        "no_code_block": 0,
        "short_summary": 0,
        "low_or_missing_score": 0,
    }

    hotspot_tagged = 0
    hotspot_with_intro = 0
    article_tagged = 0
    article_with_intro = 0

    clean_slop_items = 0
    with_code_items = 0
    good_summary_items = 0

    anomalies_all: List[Dict[str, Any]] = []

    for row in hotspot_rows:
        hid = int(row.id)
        md = row.body_md if row.body_md else row.analysis_md
        rscore = int(row.review_score) if row.review_score is not None else None
        if rscore is None:
            score_bands["unscored"] += 1
        else:
            scored_sum += rscore
            scored_count += 1
            if rscore >= 90:
                score_bands["excellent_90_plus"] += 1
            elif rscore >= 85:
                score_bands["good_85_89"] += 1
            elif rscore >= 75:
                score_bands["warning_75_84"] += 1
            else:
                score_bands["low_under_75"] += 1

        if hid in tagged_hotspot_ids or bool((row.topic_tag or "").strip()):
            hotspot_tagged += 1
        if _has_structured_hotspot_intro(row.key_points_json):
            hotspot_with_intro += 1

        scanned = _scan_item_defects(
            item_id=hid,
            content_type="hotspot",
            title=row.title or f"热点 #{hid}",
            slug=row.slug,
            category=row.primary_category,
            summary=row.summary,
            body_md=md,
            review_score=rscore,
            has_pending_rework=hid in active_rework_ids,
        )
        codes = scanned["defect_codes"]
        for c in codes:
            if c in defect_counts:
                defect_counts[c] += 1
        if "cliche_overuse" not in codes and "fabricated_or_broken_ref" not in codes:
            clean_slop_items += 1
        if "no_code_block" not in codes:
            with_code_items += 1
        if "short_summary" not in codes:
            good_summary_items += 1
        if scanned["defects"]:
            anomalies_all.append(scanned)

    for row in article_rows:
        aid = int(row.id)
        md = row.body_md if row.body_md else row.content_md
        if aid in tagged_article_ids:
            article_tagged += 1
        if bool(row.ai_intro_adopted):
            article_with_intro += 1

        scanned = _scan_item_defects(
            item_id=aid,
            content_type="article",
            title=row.title or f"文章 #{aid}",
            slug=row.slug,
            category=row.category,
            summary=row.summary,
            body_md=md,
            review_score=None,
            has_pending_rework=False,
        )
        codes = scanned["defect_codes"]
        for c in codes:
            if c in defect_counts:
                defect_counts[c] += 1
        if "cliche_overuse" not in codes and "fabricated_or_broken_ref" not in codes:
            clean_slop_items += 1
        if "no_code_block" not in codes:
            with_code_items += 1
        if "short_summary" not in codes:
            good_summary_items += 1
        if scanned["defects"]:
            anomalies_all.append(scanned)

    total_hotspots = len(hotspot_rows)
    total_articles = len(article_rows)
    total_items = total_hotspots + total_articles

    def _pct(num: int, den: int) -> float:
        return round((num / den) * 100.0, 1) if den > 0 else 100.0

    tag_total_covered = hotspot_tagged + article_tagged
    intro_total_covered = hotspot_with_intro + article_with_intro

    # 3. 综合健康度总分（0~100）
    if total_items == 0:
        health_score = 100
    else:
        slop_clean_ratio = clean_slop_items / total_items
        code_ratio = with_code_items / total_items
        summary_ratio = good_summary_items / total_items
        tag_ratio = tag_total_covered / total_items
        intro_ratio = intro_total_covered / total_items

        if total_hotspots > 0:
            passing_hotspots = score_bands["excellent_90_plus"] + score_bands["good_85_89"]
            score_pass_ratio = passing_hotspots / total_hotspots
            avg_score_ratio = ((scored_sum / scored_count) / 100.0) if scored_count > 0 else 0.7
            score_component = 0.65 * score_pass_ratio + 0.35 * avg_score_ratio
        else:
            score_component = 1.0

        raw_score = (
            35.0 * slop_clean_ratio
            + 25.0 * score_component
            + 10.0 * code_ratio
            + 10.0 * summary_ratio
            + 10.0 * tag_ratio
            + 10.0 * intro_ratio
        )
        health_score = max(0, min(100, int(round(raw_score))))

    grade = "A" if health_score >= 85 else ("B" if health_score >= 70 else ("C" if health_score >= 55 else "D"))

    # 4. 筛选与排序 Top N 异常清单
    filtered_anomalies = [
        item
        for item in anomalies_all
        if (content_type == "all" or item["content_type"] == content_type)
        and (norm_defect == "all" or norm_defect in item["defect_codes"])
    ]
    filtered_anomalies.sort(
        key=lambda x: (
            -x["severity"],
            -len(x["defects"]),
            x["review_score"] if x["review_score"] is not None else -1,
            -x["id"],
        )
    )

    # 5. 存储与 SAG2 只读语料水位（零写库）
    sqlite_path = _resolve_sqlite_file_path(db)
    storage = await asyncio.to_thread(_read_storage_telemetry, sqlite_path)
    db_journal_mode = "unknown"
    try:
        row_jm = (await db.execute(text("PRAGMA journal_mode"))).first()
        if row_jm and row_jm[0]:
            db_journal_mode = str(row_jm[0]).lower()
    except Exception:
        db_journal_mode = settings.DB_TYPE or "sqlite"
    storage["journal_mode"] = db_journal_mode

    scan_ms = round((time_mod.perf_counter() - t0) * 1000, 2)

    return {
        "health_score": health_score,
        "health_grade": grade,
        "scan_ms": scan_ms,
        "totals": {
            "total_items": total_items,
            "hotspots": total_hotspots,
            "articles": total_articles,
            "anomalous_items": len(anomalies_all),
            "clean_items": max(0, total_items - len(anomalies_all)),
            "active_rework_count": len(active_rework_ids),
        },
        "score_bands": {
            **score_bands,
            "scored_count": scored_count,
            "avg_score": round(scored_sum / scored_count, 1) if scored_count > 0 else None,
        },
        "coverage": {
            "tag_coverage_pct": _pct(tag_total_covered, total_items),
            "hotspot_tag_covered": hotspot_tagged,
            "hotspot_tag_pct": _pct(hotspot_tagged, total_hotspots),
            "article_tag_covered": article_tagged,
            "article_tag_pct": _pct(article_tagged, total_articles),
            "intro_30s_coverage_pct": _pct(intro_total_covered, total_items),
            "hotspot_intro_covered": hotspot_with_intro,
            "hotspot_intro_pct": _pct(hotspot_with_intro, total_hotspots),
            "article_intro_covered": article_with_intro,
            "article_intro_pct": _pct(article_with_intro, total_articles),
        },
        "defect_counts": defect_counts,
        "storage": storage,
        "anomalies_total": len(filtered_anomalies),
        "anomalies": filtered_anomalies[:limit],
    }


@router.post("/enqueue-polish/{hotspot_id}")
async def enqueue_hotspot_polish(
    hotspot_id: int,
    payload: Optional[EnqueuePolishRequest] = None,
    response: Response = None,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """一键将指定热点推入 hotspot_rework_jobs（priority=10 高优定向精修，幂等防重复入队）。"""
    if response is not None:
        set_private_no_store(response)

    req = payload or EnqueuePolishRequest()

    topic = (
        await db.execute(select(HotTopic).where(HotTopic.id == hotspot_id))
    ).scalar_one_or_none()
    if topic is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="热点文章不存在")

    existing = (
        await db.execute(
            select(HotspotReworkJob)
            .where(
                HotspotReworkJob.hotspot_id == hotspot_id,
                HotspotReworkJob.status.in_(("pending", "running")),
            )
            .order_by(HotspotReworkJob.id.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    if existing is not None:
        data = _serialize_rework_job(existing, hotspot_title=topic.title)
        data["job_id"] = int(existing.id)
        data["enqueued"] = False
        data["deduped"] = True
        data["already_queued"] = True
        data["message"] = "该热点已在高优精修队列中，无需重复入队"
        return data

    cleaned_instruction = (req.instruction or "").strip() or _DEFAULT_V3_POLISH_INSTRUCTION
    job = HotspotReworkJob(
        hotspot_id=hotspot_id,
        mode=req.mode,
        priority=10,
        status="pending",
        instruction=cleaned_instruction,
        before_score=getattr(topic, "review_score", None),
    )
    db.add(job)
    await db.commit()
    await db.refresh(job)

    data = _serialize_rework_job(job, hotspot_title=topic.title)
    data["job_id"] = int(job.id)
    data["enqueued"] = True
    data["deduped"] = False
    data["already_queued"] = False
    data["message"] = (
        f"已将「{topic.title[:28]}」派发至高优 v3 精修队列（priority=10）"
    )
    return data

