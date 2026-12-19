"""论坛核心领域服务层（从 forum.py 抽离）

职责边界：
- 隐私脱敏身份计算（`actor_hash` SHA-256、客户端 IP 提取、`user_identifier`）与反滥用（蜜罐 + LRU 限流）；
- 帖子热度重力分计算与热点排序（HN 重力时间衰减 + 置顶优先）；
- 技术立场投票序列化/解析、票数批量聚合与幂等改票；
- 原文双向引用校验（已发布文章/热点）与反向关联主题查询；
- 社区实时脉搏指标聚合与响应 DTO 组装。
"""

from __future__ import annotations

import hashlib
import json
import re
from datetime import datetime
from typing import Dict, List, Optional

from fastapi import HTTPException, Request, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ..core.ratelimit import consume_sliding_window
from ..core.redis import cache_delete_pattern, get_redis
from ..core.security import utc_now_naive
from ..models.article import Article
from ..models.forum import (
    ForumCategory,
    ForumPollVote,
    ForumPost,
    ForumThread,
)
from ..models.hot_topic import HotTopic
from ..models.user import User
from ..schemas.forum import (
    FORUM_THREAD_KINDS,
    ForumPollCreate,
    ForumPollOptionResult,
    ForumPollResponse,
    ForumPostResponse,
    ForumPulseResponse,
    ForumRefType,
    ForumRelatedThreadItem,
    ForumRelatedThreadsResponse,
    ForumThreadDetailResponse,
    ForumThreadListItem,
)

# Redis 未启用时的进程内滑动窗口限流桶（action -> OrderedDict[ip, timestamps]）
# 由 forum.py 直接别名导出为 `_memory_rl_buckets` 保持既有单测 100% 兼容
memory_rl_buckets: Dict[str, Dict[str, List[float]]] = {}


async def invalidate_forum_caches() -> None:
    await cache_delete_pattern("forum:*")
    await cache_delete_pattern("search:*")


def schedule_forum_sag2_sync(thread_id: int) -> None:
    try:
        from .sag2.sync_hook import schedule_sag2_sync

        schedule_sag2_sync("forum", int(thread_id))
    except Exception:
        pass


# -------------------------
# 脱敏身份与反滥用
# -------------------------


def get_user_identifier(request: Request) -> str:
    ip = request.client.host if request.client else "unknown"
    ua = request.headers.get("user-agent", "")
    raw = f"{ip}:{ua}"
    return hashlib.md5(raw.encode()).hexdigest()[:32]


def extract_client_ip(request: Request) -> str:
    """提取客户端 IP 仅用于内存计算 SHA-256 脱敏摘要，绝不落库或回传。"""
    cf_ip = (request.headers.get("cf-connecting-ip") or "").strip()
    if cf_ip:
        return cf_ip[:64]
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first[:64]
    if request.client and request.client.host:
        return str(request.client.host)[:64]
    return "unknown"


def compute_poll_actor_hash(request: Request, user: Optional[User]) -> str:
    """计算投票者隐私脱敏摘要：登录态基于 user:{id}，访客基于 anon:{ip}|{ua} 的 SHA-256。"""
    if user is not None:
        raw = f"user:{int(user.id)}"
    else:
        ip = extract_client_ip(request)
        ua = (request.headers.get("user-agent") or "").strip()[:256]
        raw = f"anon:{ip}|{ua}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def memory_rate_limit(action: str, ip: str, limit: int, window_seconds: int) -> None:
    """进程内滑动窗口限流（复用核心 OrderedDict LRU + Retry-After 引擎）。"""
    consume_sliding_window(
        memory_rl_buckets,
        name=action,
        key=ip,
        limit=limit,
        window_seconds=window_seconds,
    )


async def enforce_rate_limit(
    request: Request,
    action: str,
    limit: int,
    window_seconds: int,
) -> None:
    ip = request.client.host if request.client else "unknown"
    redis = get_redis()
    if not redis:
        memory_rate_limit(action, ip, limit, window_seconds)
        return

    key = f"rl:forum:{action}:{ip}"
    try:
        current = await redis.incr(key)
        if current == 1:
            await redis.expire(key, window_seconds)
        if current > limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="操作过于频繁，请稍后再试",
                headers={"Retry-After": str(max(1, int(window_seconds)))},
            )
    except HTTPException:
        raise
    except Exception:
        memory_rate_limit(action, ip, limit, window_seconds)
        return


def reject_if_honeypot_filled(value: Optional[str]) -> None:
    if value and value.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="请求无效")


def slugify_category_name(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip().lower()).strip("-")
    return cleaned[:45] if cleaned else "board"


# -------------------------
# 帖型、立场投票与热度重力分
# -------------------------


def normalize_thread_kind(kind: Optional[str]) -> Optional[str]:
    if kind is None:
        return None
    cleaned = kind.strip()
    if not cleaned:
        return None
    if cleaned not in FORUM_THREAD_KINDS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"不支持的讨论类型，可选：{' / '.join(FORUM_THREAD_KINDS)}",
        )
    return cleaned


def serialize_poll(poll: Optional[ForumPollCreate]) -> Optional[str]:
    if poll is None:
        return None
    question = (poll.question or "").strip()
    if not question:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="投票议题不能为空")
    seen: set[str] = set()
    cleaned_options: List[str] = []
    for raw_opt in poll.options:
        opt = (raw_opt or "").strip()
        if not opt or opt in seen:
            continue
        if len(opt) > 80:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="单个投票选项长度不能超过 80 字符",
            )
        seen.add(opt)
        cleaned_options.append(opt)
    if len(cleaned_options) < 2 or len(cleaned_options) > 5:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="技术投票需包含 2~5 个互不相同的有效选项",
        )
    return json.dumps({"question": question[:200], "options": cleaned_options}, ensure_ascii=False)


def parse_poll_json(raw: Optional[str]) -> Optional[tuple[str, List[str]]]:
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except Exception:
        return None
    if not isinstance(data, dict):
        return None
    question = str(data.get("question") or "").strip()
    options_raw = data.get("options")
    if not question or not isinstance(options_raw, list):
        return None
    options = [str(o).strip() for o in options_raw if str(o).strip()]
    if len(options) < 2:
        return None
    return question, options[:5]


def compute_hot_score(
    *,
    like_count: int,
    reply_count: int,
    is_featured: bool,
    has_poll: bool,
    created_at: Optional[datetime],
    now: datetime,
) -> float:
    """HN 风格重力衰减热度分：综合点赞、回复、加精/投票权重与发帖时长衰减。"""
    age_hours = 0.0
    if created_at is not None:
        age_hours = max(0.0, (now - created_at).total_seconds() / 3600.0)
    engagement = (
        max(0, int(like_count or 0)) * 3.0
        + max(0, int(reply_count or 0)) * 5.0
        + (6.0 if is_featured else 0.0)
        + (2.0 if has_poll else 0.0)
        + 1.0
    )
    return round(engagement / ((age_hours + 2.0) ** 1.35), 4)


async def rank_hot_threads(
    db: AsyncSession,
    filters: list,
    *,
    offset: int,
    page_size: int,
    now: Optional[datetime] = None,
) -> tuple[List[ForumThread], int, Dict[int, float]]:
    """按重力热度分与置顶优先排序并分页拉取主题 ORM 对象。"""
    ref_now = now or utc_now_naive()
    cand_rows = (
        await db.execute(
            select(
                ForumThread.id,
                ForumThread.is_pinned,
                ForumThread.like_count,
                ForumThread.reply_count,
                ForumThread.is_featured,
                ForumThread.poll_json,
                ForumThread.created_at,
            ).where(*filters)
        )
    ).all()

    scored = []
    hot_scores: Dict[int, float] = {}
    for tid, is_pinned, likes, replies, is_feat, poll_raw, created_at in cand_rows:
        score = compute_hot_score(
            like_count=likes,
            reply_count=replies,
            is_featured=bool(is_feat),
            has_poll=parse_poll_json(poll_raw) is not None,
            created_at=created_at,
            now=ref_now,
        )
        scored.append((1 if is_pinned else 0, score, created_at or datetime.min, int(tid)))
        hot_scores[int(tid)] = score

    scored.sort(key=lambda item: (item[0], item[1], item[2], item[3]), reverse=True)
    total = len(scored)
    page_ids = [item[3] for item in scored[offset : offset + page_size]]
    if not page_ids:
        return [], total, hot_scores

    loaded = (
        await db.execute(
            select(ForumThread)
            .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
            .where(ForumThread.id.in_(page_ids))
        )
    ).scalars().all()
    by_id = {t.id: t for t in loaded}
    threads = [by_id[tid] for tid in page_ids if tid in by_id]
    return threads, total, hot_scores


# -------------------------
# 原文双向引用校验与关联聚合
# -------------------------


async def resolve_reference(
    db: AsyncSession,
    ref_type: Optional[str],
    ref_id: Optional[int],
    ref_title: Optional[str],
) -> tuple[Optional[str], Optional[int], Optional[str]]:
    """校验并规范化关联的已发布文章/热点，缺失 ref_title 时自动回填规范标题。"""
    if ref_type is None and ref_id is None:
        return None, None, None
    if ref_type is None or ref_id is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="关联原文需同时提供 ref_type 与 ref_id",
        )
    norm_type = ref_type.strip().lower()
    if norm_type == "article":
        canonical = await db.scalar(
            select(Article.title).where(Article.id == ref_id, Article.status == "published").limit(1)
        )
        if not canonical:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="关联的原创文章不存在或未发布",
            )
    elif norm_type == "hotspot":
        canonical = await db.scalar(
            select(HotTopic.title).where(HotTopic.id == ref_id, HotTopic.status == "published").limit(1)
        )
        if not canonical:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="关联的 AI 热点不存在或未发布",
            )
    else:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="ref_type 仅支持 article 或 hotspot",
        )
    resolved_title = ((ref_title or "").strip() or str(canonical))[:240]
    return norm_type, int(ref_id), resolved_title


async def batch_poll_vote_counts(db: AsyncSession, thread_ids: List[int]) -> Dict[int, int]:
    if not thread_ids:
        return {}
    rows = (
        await db.execute(
            select(ForumPollVote.thread_id, func.count(ForumPollVote.id))
            .where(ForumPollVote.thread_id.in_(thread_ids))
            .group_by(ForumPollVote.thread_id)
        )
    ).all()
    return {int(tid): int(cnt or 0) for tid, cnt in rows}


async def build_poll_response(
    db: AsyncSession,
    thread: ForumThread,
    actor_hash: Optional[str] = None,
) -> Optional[ForumPollResponse]:
    parsed = parse_poll_json(thread.poll_json)
    if parsed is None:
        return None
    question, options = parsed
    count_rows = (
        await db.execute(
            select(ForumPollVote.option_index, func.count(ForumPollVote.id))
            .where(ForumPollVote.thread_id == thread.id)
            .group_by(ForumPollVote.option_index)
        )
    ).all()
    counts_by_idx: Dict[int, int] = {int(idx): int(cnt or 0) for idx, cnt in count_rows}
    total_votes = sum(counts_by_idx.get(i, 0) for i in range(len(options)))

    viewer_vote: Optional[int] = None
    if actor_hash:
        voted_idx = await db.scalar(
            select(ForumPollVote.option_index)
            .where(
                ForumPollVote.thread_id == thread.id,
                ForumPollVote.actor_hash == actor_hash,
            )
            .limit(1)
        )
        if voted_idx is not None and 0 <= int(voted_idx) < len(options):
            viewer_vote = int(voted_idx)

    opt_results: List[ForumPollOptionResult] = []
    for i, label in enumerate(options):
        votes = counts_by_idx.get(i, 0)
        percent = round((votes * 100.0) / total_votes, 1) if total_votes > 0 else 0.0
        opt_results.append(
            ForumPollOptionResult(index=i, label=label, votes=votes, percent=percent)
        )

    return ForumPollResponse(
        question=question,
        options=opt_results,
        total_votes=total_votes,
        viewer_vote=viewer_vote,
    )


async def cast_poll_vote(
    db: AsyncSession,
    *,
    thread_id: int,
    option_index: int,
    actor_hash: str,
) -> tuple[ForumPollResponse, bool]:
    """执行立场投票/改票（支持并发唯一索引冲突自愈），返回 (最新投票聚合, 是否写入变更)。"""
    thread = (
        await db.execute(
            select(ForumThread).where(ForumThread.id == thread_id, ForumThread.status == "approved")
        )
    ).scalar_one_or_none()
    if not thread or thread.is_hidden:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    parsed = parse_poll_json(thread.poll_json)
    if parsed is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="该主题未开启技术立场投票")
    _, options = parsed
    if option_index < 0 or option_index >= len(options):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="投票选项下标越界")

    existing = (
        await db.execute(
            select(ForumPollVote).where(
                ForumPollVote.thread_id == thread_id,
                ForumPollVote.actor_hash == actor_hash,
            )
        )
    ).scalar_one_or_none()

    mutated = False
    if existing is not None:
        if existing.option_index != option_index:
            existing.option_index = option_index
            existing.updated_at = utc_now_naive()
            await db.commit()
            mutated = True
    else:
        db.add(
            ForumPollVote(
                thread_id=thread_id,
                option_index=option_index,
                actor_hash=actor_hash,
            )
        )
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
            existing = (
                await db.execute(
                    select(ForumPollVote).where(
                        ForumPollVote.thread_id == thread_id,
                        ForumPollVote.actor_hash == actor_hash,
                    )
                )
            ).scalar_one_or_none()
            if existing is not None and existing.option_index != option_index:
                existing.option_index = option_index
                existing.updated_at = utc_now_naive()
                await db.commit()
        mutated = True

    poll_resp = await build_poll_response(db, thread, actor_hash=actor_hash)
    assert poll_resp is not None
    return poll_resp, mutated


async def fetch_related_threads(
    db: AsyncSession,
    *,
    ref_type: ForumRefType,
    ref_id: int,
    limit: int,
) -> ForumRelatedThreadsResponse:
    """按关联文章/热点反向查询社区专题讨论并附带投票计数。"""
    base = (
        select(ForumThread)
        .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
        .where(
            ForumThread.status == "approved",
            ForumThread.is_hidden == False,
            ForumThread.ref_type == ref_type,
            ForumThread.ref_id == ref_id,
        )
    )
    total = int((await db.execute(select(func.count()).select_from(base.subquery()))).scalar() or 0)
    rows = (
        await db.execute(
            base.order_by(
                ForumThread.is_pinned.desc(),
                ForumThread.like_count.desc(),
                ForumThread.reply_count.desc(),
                ForumThread.created_at.desc(),
                ForumThread.id.desc(),
            ).limit(limit)
        )
    ).scalars().all()

    poll_counts = await batch_poll_vote_counts(db, [t.id for t in rows])
    items = [
        ForumRelatedThreadItem(
            id=t.id,
            title=t.title,
            thread_kind=t.thread_kind,
            category_id=t.category_id,
            category_name=t.category.name if t.category else None,
            reply_count=t.reply_count,
            like_count=t.like_count,
            is_solved=t.is_solved,
            has_poll=parse_poll_json(t.poll_json) is not None,
            poll_total_votes=poll_counts.get(t.id, 0),
            author_display_name=(t.user.display_name or t.user.username) if t.user else t.author_nickname,
            created_at=t.created_at,
            last_post_at=t.last_post_at,
        )
        for t in rows
    ]
    return ForumRelatedThreadsResponse(ref_type=ref_type, ref_id=ref_id, total=total, items=items)


async def compute_forum_pulse(db: AsyncSession) -> ForumPulseResponse:
    """聚合社区实时脉搏指标（总帖数/已解决/待解答/投票帖/活跃版块/帖型分布）。"""
    public_cond = (ForumThread.status == "approved", ForumThread.is_hidden == False)
    agg = (
        await db.execute(
            select(
                func.count(ForumThread.id),
                func.coalesce(func.sum(ForumThread.reply_count), 0),
            ).where(*public_cond)
        )
    ).one()
    total_threads = int(agg[0] or 0)
    total_replies = int(agg[1] or 0)

    solved_threads = int(
        (
            await db.execute(
                select(func.count(ForumThread.id)).where(*public_cond, ForumThread.is_solved == True)
            )
        ).scalar()
        or 0
    )
    unanswered_threads = max(0, total_threads - solved_threads)

    poll_threads = int(
        (
            await db.execute(
                select(func.count(ForumThread.id)).where(
                    *public_cond,
                    ForumThread.poll_json.is_not(None),
                    ForumThread.poll_json != "",
                )
            )
        ).scalar()
        or 0
    )

    active_categories = int(
        (
            await db.execute(
                select(func.count(ForumCategory.id)).where(ForumCategory.is_active == True)
            )
        ).scalar()
        or 0
    )

    kind_rows = (
        await db.execute(
            select(ForumThread.thread_kind, func.count(ForumThread.id))
            .where(*public_cond, ForumThread.thread_kind.is_not(None))
            .group_by(ForumThread.thread_kind)
        )
    ).all()
    kind_counts = {str(k): int(v or 0) for k, v in kind_rows if k}

    return ForumPulseResponse(
        total_threads=total_threads,
        solved_threads=solved_threads,
        unanswered_threads=unanswered_threads,
        poll_threads=poll_threads,
        active_categories=active_categories,
        total_replies=total_replies,
        kind_counts=kind_counts,
    )


# -------------------------
# 响应 DTO 映射器
# -------------------------


def thread_author_fields(thread: ForumThread) -> dict:
    u = thread.user
    return {
        "user_id": thread.user_id,
        "username": u.username if u else None,
        "author_nickname": thread.author_nickname,
        "author_display_name": (u.display_name or u.username) if u else thread.author_nickname,
        "author_avatar": u.avatar_url if u else None,
        "author_role": u.role if u else None,
    }


def to_thread_list_item(
    thread: ForumThread,
    viewer_liked: bool = False,
    poll_total_votes: int = 0,
    hot_score: Optional[float] = None,
) -> ForumThreadListItem:
    return ForumThreadListItem(
        id=thread.id,
        category_id=thread.category_id,
        category_name=thread.category.name if thread.category else None,
        category_slug=thread.category.slug if thread.category else None,
        title=thread.title,
        reply_count=thread.reply_count,
        view_count=thread.view_count,
        like_count=thread.like_count,
        viewer_liked=viewer_liked,
        is_pinned=thread.is_pinned,
        is_locked=thread.is_locked,
        is_featured=thread.is_featured,
        is_solved=thread.is_solved,
        is_hidden=thread.is_hidden,
        accepted_post_id=thread.accepted_post_id,
        ref_type=thread.ref_type,
        ref_id=thread.ref_id,
        ref_title=thread.ref_title,
        thread_kind=thread.thread_kind,
        has_poll=parse_poll_json(thread.poll_json) is not None,
        poll_total_votes=poll_total_votes,
        hot_score=hot_score,
        last_post_at=thread.last_post_at,
        edited_at=thread.edited_at,
        created_at=thread.created_at,
        **thread_author_fields(thread),
    )


def to_thread_detail(
    thread: ForumThread,
    viewer_liked: bool = False,
    poll: Optional[ForumPollResponse] = None,
) -> ForumThreadDetailResponse:
    return ForumThreadDetailResponse(
        id=thread.id,
        category_id=thread.category_id,
        category_name=thread.category.name if thread.category else None,
        category_slug=thread.category.slug if thread.category else None,
        title=thread.title,
        reply_count=thread.reply_count,
        view_count=thread.view_count,
        like_count=thread.like_count,
        viewer_liked=viewer_liked,
        is_pinned=thread.is_pinned,
        is_locked=thread.is_locked,
        is_featured=thread.is_featured,
        is_solved=thread.is_solved,
        is_hidden=thread.is_hidden,
        accepted_post_id=thread.accepted_post_id,
        is_reported=thread.is_reported,
        report_count=thread.report_count,
        ref_type=thread.ref_type,
        ref_id=thread.ref_id,
        ref_title=thread.ref_title,
        thread_kind=thread.thread_kind,
        poll=poll,
        last_post_at=thread.last_post_at,
        edited_at=thread.edited_at,
        created_at=thread.created_at,
        updated_at=thread.updated_at,
        **thread_author_fields(thread),
    )


def to_post_response(post: ForumPost, viewer_liked: bool = False) -> ForumPostResponse:
    u = post.user
    admin_rel = post.admin
    display_name = (
        (u.display_name or u.username)
        if u
        else (admin_rel.display_name if admin_rel else post.nickname)
    )
    return ForumPostResponse(
        id=post.id,
        thread_id=post.thread_id,
        parent_id=post.parent_id,
        floor=post.floor,
        user_id=post.user_id,
        username=u.username if u else None,
        nickname=post.nickname,
        author_display_name=display_name,
        author_avatar=u.avatar_url if u else (admin_rel.avatar_url if admin_rel else None),
        author_role=u.role if u else ("admin" if post.is_admin_post else None),
        content=post.content,
        is_admin_post=post.is_admin_post,
        admin_display_name=(
            (u.display_name or u.username)
            if (u and u.is_admin_role)
            else (admin_rel.display_name if admin_rel else None)
        ),
        like_count=post.like_count,
        viewer_liked=viewer_liked,
        is_hidden=post.is_hidden,
        is_reported=post.is_reported,
        report_count=post.report_count,
        edited_at=post.edited_at,
        created_at=post.created_at,
    )
