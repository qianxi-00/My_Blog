"""论坛 API

能力概览：
- 公开读：版块列表（含帖子计数）、主题列表（置顶/排序/已解决筛选/关键词）、主题详情、楼层分页
- 混合写：发主题、回复楼层支持登录用户（自动绑定账号与通知）与访客（蜜罐 + 严格 IP 限流 + 可选昵称/内部邮箱）
- 登录互动：点赞主题/楼层、采纳最佳回答、举报主题/楼层
- 自治改删：作者本人（或管理员）编辑、删除自己的主题与楼层（编辑写入 edited_at）
- 管理员管理：版块增删改、置顶/加精/锁定/隐藏主题与楼层、管理视角全量主题列表、举报队列审结
- 兼容保留：`/forum/categories`、`/forum/threads`（含 q/category_id/page/page_size）、`/forum/posts/{id}`，保障既有 Agent 技能零退化
"""

from __future__ import annotations

import hashlib
import json
import re
import secrets
import time
from datetime import datetime
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ...core.cache import build_public_json_response, set_private_no_store
from ...core.database import get_db
from ...core.deps import get_current_admin, get_current_user, get_optional_user
from ...core.redis import cache_delete_pattern, cache_get_bytes, cache_set_bytes, get_redis
from ...core.security import utc_now_naive
from ...models.article import Article
from ...models.forum import (
    ForumCategory,
    ForumPollVote,
    ForumPost,
    ForumPostLike,
    ForumReport,
    ForumThread,
    ForumThreadLike,
)
from ...models.hot_topic import HotTopic
from ...models.user import User
from ...schemas.common import PaginatedResponse
from ...schemas.forum import (
    FORUM_THREAD_KINDS,
    ForumAcceptPostRequest,
    ForumCategoryCreateRequest,
    ForumCategoryResponse,
    ForumCategoryUpdateRequest,
    ForumHideRequest,
    ForumPollCreate,
    ForumPollOptionResult,
    ForumPollResponse,
    ForumPollVoteRequest,
    ForumPostAdminUpdateRequest,
    ForumPostCreateRequest,
    ForumPostResponse,
    ForumPulseResponse,
    ForumRefType,
    ForumRelatedThreadItem,
    ForumRelatedThreadsResponse,
    ForumReportConfirmRequest,
    ForumReportItemResponse,
    ForumReportRequest,
    ForumReportedTargetResponse,
    ForumThreadAdminUpdateRequest,
    ForumThreadCreateRequest,
    ForumThreadDetailResponse,
    ForumThreadListItem,
)
from ...services.notification_service import create_notification

router = APIRouter()

# Redis 未启用时的进程内滑动窗口限流桶（action -> ip -> timestamps）
_memory_rl_buckets: Dict[str, Dict[str, List[float]]] = {}


async def _invalidate_forum_caches() -> None:
    await cache_delete_pattern("forum:*")
    await cache_delete_pattern("search:*")


def _schedule_forum_sag2_sync(thread_id: int) -> None:
    try:
        from ...services.sag2.sync_hook import schedule_sag2_sync

        schedule_sag2_sync("forum", int(thread_id))
    except Exception:
        pass


# -------------------------
# 工具函数：身份展示与反滥用
# -------------------------


def _get_user_identifier(request: Request) -> str:
    ip = request.client.host if request.client else "unknown"
    ua = request.headers.get("user-agent", "")
    raw = f"{ip}:{ua}"
    return hashlib.md5(raw.encode()).hexdigest()[:32]


def _extract_client_ip(request: Request) -> str:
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


def _compute_poll_actor_hash(request: Request, user: Optional[User]) -> str:
    """计算投票者隐私脱敏摘要：登录态基于 user:{id}，访客基于 anon:{ip}|{ua} 的 SHA-256。"""
    if user is not None:
        raw = f"user:{int(user.id)}"
    else:
        ip = _extract_client_ip(request)
        ua = (request.headers.get("user-agent") or "").strip()[:256]
        raw = f"anon:{ip}|{ua}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _normalize_thread_kind(kind: Optional[str]) -> Optional[str]:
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


def _serialize_poll(poll: Optional[ForumPollCreate]) -> Optional[str]:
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


def _parse_poll_json(raw: Optional[str]) -> Optional[tuple[str, List[str]]]:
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


def _compute_hot_score(
    *,
    like_count: int,
    reply_count: int,
    is_featured: bool,
    has_poll: bool,
    created_at: Optional[datetime],
    now: datetime,
) -> float:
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


async def _resolve_reference(
    db: AsyncSession,
    ref_type: Optional[str],
    ref_id: Optional[int],
    ref_title: Optional[str],
) -> tuple[Optional[str], Optional[int], Optional[str]]:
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


async def _batch_poll_vote_counts(db: AsyncSession, thread_ids: List[int]) -> Dict[int, int]:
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


async def _build_poll_response(
    db: AsyncSession,
    thread: ForumThread,
    actor_hash: Optional[str] = None,
) -> Optional[ForumPollResponse]:
    parsed = _parse_poll_json(thread.poll_json)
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


def _memory_rate_limit(action: str, ip: str, limit: int, window_seconds: int) -> None:
    now = time.monotonic()
    store = _memory_rl_buckets.setdefault(action, {})
    if len(store) > 1024:
        for k in [k for k, ts in store.items() if not ts or now - ts[-1] >= window_seconds]:
            store.pop(k, None)
    hits = [t for t in store.get(ip, []) if now - t < window_seconds]
    if len(hits) >= limit:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="操作过于频繁，请稍后再试",
        )
    hits.append(now)
    store[ip] = hits


async def _rate_limit(request: Request, action: str, limit: int, window_seconds: int) -> None:
    ip = request.client.host if request.client else "unknown"
    redis = get_redis()
    if not redis:
        _memory_rate_limit(action, ip, limit, window_seconds)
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
            )
    except HTTPException:
        raise
    except Exception:
        _memory_rate_limit(action, ip, limit, window_seconds)
        return


def _reject_if_honeypot_filled(value: Optional[str]) -> None:
    if value and value.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="请求无效")


def _slugify(name: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "-", name.strip().lower()).strip("-")
    return cleaned[:45] if cleaned else "board"


def _thread_author_fields(thread: ForumThread) -> dict:
    u = thread.user
    return {
        "user_id": thread.user_id,
        "username": u.username if u else None,
        "author_nickname": thread.author_nickname,
        "author_display_name": (u.display_name or u.username) if u else thread.author_nickname,
        "author_avatar": u.avatar_url if u else None,
        "author_role": u.role if u else None,
    }


def _to_thread_list_item(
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
        has_poll=_parse_poll_json(thread.poll_json) is not None,
        poll_total_votes=poll_total_votes,
        hot_score=hot_score,
        last_post_at=thread.last_post_at,
        edited_at=thread.edited_at,
        created_at=thread.created_at,
        **_thread_author_fields(thread),
    )


def _to_thread_detail(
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
        **_thread_author_fields(thread),
    )


def _to_post_response(post: ForumPost, viewer_liked: bool = False) -> ForumPostResponse:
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


# -------------------------
# 版块接口（公开读取 + 管理员维护）
# -------------------------


@router.get("/categories", response_model=list[ForumCategoryResponse])
async def list_categories(
    request: Request,
    include_inactive: bool = Query(False),
    current_user: Optional[User] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    is_admin_all = bool(include_inactive and current_user and current_user.is_admin_role)
    cache_key: Optional[str] = None
    if not is_admin_all:
        cache_key = "forum:categories:active"
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(request, hit[0], hit[1], max_age=120, s_maxage=300, swr=600)

    query = select(ForumCategory).order_by(ForumCategory.sort_order.asc(), ForumCategory.id.asc())
    if not is_admin_all:
        query = query.where(ForumCategory.is_active == True)

    items = (await db.execute(query)).scalars().all()

    counts_map = dict(
        (
            await db.execute(
                select(ForumThread.category_id, func.count(ForumThread.id))
                .where(ForumThread.status == "approved", ForumThread.is_hidden == False)
                .group_by(ForumThread.category_id)
            )
        ).all()
    )

    resp: List[ForumCategoryResponse] = []
    for cat in items:
        c = ForumCategoryResponse.model_validate(cat)
        c.thread_count = int(counts_map.get(cat.id, 0) or 0)
        resp.append(c)

    if cache_key is not None:
        raw_bytes, etag = await cache_set_bytes(
            cache_key,
            [c.model_dump(mode="json") for c in resp],
            ttl=120,
        )
        return build_public_json_response(request, raw_bytes, etag, max_age=120, s_maxage=300, swr=600)
    return resp


@router.post("/categories", response_model=ForumCategoryResponse, status_code=201)
async def create_category(
    payload: ForumCategoryCreateRequest,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """创建论坛版块（管理员）"""
    name = payload.name.strip()
    if (await db.execute(select(ForumCategory.id).where(ForumCategory.name == name))).scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="版块名称已存在")

    slug = (payload.slug or "").strip() or _slugify(name)
    if (await db.execute(select(ForumCategory.id).where(ForumCategory.slug == slug))).scalar_one_or_none():
        slug = f"{slug[:40]}-{int(utc_now_naive().timestamp()) % 10000}"

    if payload.is_default:
        await db.execute(update(ForumCategory).values(is_default=False))

    cat = ForumCategory(
        name=name,
        slug=slug,
        description=payload.description.strip() if payload.description else None,
        icon=payload.icon.strip() if payload.icon else None,
        color=payload.color.strip() if payload.color else None,
        is_default=payload.is_default,
        sort_order=payload.sort_order,
        is_active=True,
    )
    db.add(cat)
    await db.commit()
    await db.refresh(cat)
    await _invalidate_forum_caches()
    return ForumCategoryResponse.model_validate(cat)


@router.put("/categories/{category_id}", response_model=ForumCategoryResponse)
async def update_category(
    category_id: int,
    payload: ForumCategoryUpdateRequest,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """更新论坛版块（管理员）"""
    cat = (await db.execute(select(ForumCategory).where(ForumCategory.id == category_id))).scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="版块不存在")

    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        new_name = data["name"].strip()
        dup = (
            await db.execute(
                select(ForumCategory.id).where(ForumCategory.name == new_name, ForumCategory.id != category_id)
            )
        ).scalar_one_or_none()
        if dup:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="版块名称已存在")
        cat.name = new_name

    if "slug" in data:
        new_slug = (data["slug"] or "").strip() or None
        if new_slug:
            dup_s = (
                await db.execute(
                    select(ForumCategory.id).where(ForumCategory.slug == new_slug, ForumCategory.id != category_id)
                )
            ).scalar_one_or_none()
            if dup_s:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="版块标识 slug 已存在")
        cat.slug = new_slug

    if "description" in data:
        cat.description = data["description"].strip() if data["description"] else None
    if "icon" in data:
        cat.icon = data["icon"].strip() if data["icon"] else None
    if "color" in data:
        cat.color = data["color"].strip() if data["color"] else None
    if "sort_order" in data and data["sort_order"] is not None:
        cat.sort_order = data["sort_order"]
    if "is_active" in data and data["is_active"] is not None:
        cat.is_active = data["is_active"]
    if data.get("is_default") is True:
        await db.execute(update(ForumCategory).where(ForumCategory.id != category_id).values(is_default=False))
        cat.is_default = True
    elif data.get("is_default") is False:
        cat.is_default = False

    await db.commit()
    await db.refresh(cat)
    await _invalidate_forum_caches()

    cnt = (
        await db.execute(
            select(func.count(ForumThread.id)).where(
                ForumThread.category_id == category_id,
                ForumThread.status == "approved",
                ForumThread.is_hidden == False,
            )
        )
    ).scalar() or 0
    resp = ForumCategoryResponse.model_validate(cat)
    resp.thread_count = int(cnt)
    return resp


@router.delete("/categories/{category_id}")
async def delete_category(
    category_id: int,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """删除版块（须先清空该版块下的非删除主题）"""
    cat = (await db.execute(select(ForumCategory).where(ForumCategory.id == category_id))).scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="版块不存在")

    existing_threads = (
        await db.execute(
            select(func.count(ForumThread.id)).where(
                ForumThread.category_id == category_id,
                ForumThread.status != "deleted",
            )
        )
    ).scalar() or 0
    if existing_threads > 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"该版块下仍有 {existing_threads} 个主题，请先迁移或删除后再删除版块",
        )

    await db.delete(cat)
    await db.commit()
    await _invalidate_forum_caches()
    return {"message": "版块已删除"}


# -------------------------
# 管理员后台管理列表与举报队列
# -------------------------


@router.get("/admin/threads", response_model=PaginatedResponse[ForumThreadListItem])
async def admin_list_threads(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    category_id: Optional[int] = Query(None),
    q: Optional[str] = Query(None),
    is_hidden: Optional[bool] = Query(None),
    is_reported: Optional[bool] = Query(None),
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """管理端全量主题列表（含隐藏/被举报筛选）"""
    query = (
        select(ForumThread)
        .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
        .where(ForumThread.status == "approved")
    )
    if category_id is not None:
        query = query.where(ForumThread.category_id == category_id)
    if is_hidden is not None:
        query = query.where(ForumThread.is_hidden == is_hidden)
    if is_reported is not None:
        query = query.where(ForumThread.is_reported == is_reported)
    if q and q.strip():
        query = query.where(ForumThread.title.ilike(f"%{q.strip()}%"))

    total = (
        await db.execute(select(func.count()).select_from(query.order_by(None).subquery()))
    ).scalar() or 0

    rows = (
        await db.execute(
            query.order_by(ForumThread.is_pinned.desc(), ForumThread.created_at.desc(), ForumThread.id.desc())
            .offset((page - 1) * page_size)
            .limit(page_size)
        )
    ).scalars().all()

    return PaginatedResponse(
        data=[_to_thread_list_item(t) for t in rows],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )


@router.get("/reports", response_model=List[ForumReportedTargetResponse])
async def list_forum_reports(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """获取社区待处理举报队列（管理员）"""
    pending_reports = (
        await db.execute(
            select(ForumReport)
            .where(ForumReport.status == "pending")
            .order_by(ForumReport.created_at.desc(), ForumReport.id.desc())
        )
    ).scalars().all()

    grouped: Dict[tuple[str, int], List[ForumReport]] = {}
    for rep in pending_reports:
        grouped.setdefault((rep.target_type, rep.target_id), []).append(rep)

    thread_ids = [tid for (ttype, tid) in grouped if ttype == "thread"]
    post_ids = [pid for (ttype, pid) in grouped if ttype == "post"]

    threads_map: Dict[int, ForumThread] = {}
    posts_map: Dict[int, ForumPost] = {}
    post_threads_map: Dict[int, ForumThread] = {}

    if thread_ids:
        rows = (
            await db.execute(
                select(ForumThread)
                .options(selectinload(ForumThread.user))
                .where(ForumThread.id.in_(thread_ids))
            )
        ).scalars().all()
        threads_map = {t.id: t for t in rows}
    if post_ids:
        rows = (
            await db.execute(
                select(ForumPost)
                .options(selectinload(ForumPost.user))
                .where(ForumPost.id.in_(post_ids))
            )
        ).scalars().all()
        posts_map = {p.id: p for p in rows}
        parent_thread_ids = sorted({p.thread_id for p in rows})
        if parent_thread_ids:
            t_rows = (
                await db.execute(select(ForumThread).where(ForumThread.id.in_(parent_thread_ids)))
            ).scalars().all()
            post_threads_map = {t.id: t for t in t_rows}

    result: List[ForumReportedTargetResponse] = []
    for (ttype, tid), reps in grouped.items():
        if ttype == "thread":
            t = threads_map.get(tid)
            if not t or t.status == "deleted":
                continue
            author_name = (t.user.display_name or t.user.username) if t.user else t.author_nickname
            result.append(
                ForumReportedTargetResponse(
                    target_type="thread",
                    target_id=tid,
                    thread_id=t.id,
                    thread_title=t.title,
                    floor=1,
                    author_name=author_name,
                    content_preview=t.title,
                    is_hidden=t.is_hidden,
                    report_count=max(t.report_count, len(reps)),
                    reports=[ForumReportItemResponse.model_validate(r) for r in reps],
                )
            )
        else:
            p = posts_map.get(tid)
            if not p or p.status == "deleted":
                continue
            t = post_threads_map.get(p.thread_id)
            author_name = (p.user.display_name or p.user.username) if p.user else p.nickname
            preview = p.content[:140] + ("..." if len(p.content) > 140 else "")
            result.append(
                ForumReportedTargetResponse(
                    target_type="post",
                    target_id=tid,
                    thread_id=p.thread_id,
                    thread_title=t.title if t else f"主题 #{p.thread_id}",
                    floor=p.floor,
                    author_name=author_name,
                    content_preview=preview,
                    is_hidden=p.is_hidden,
                    report_count=max(p.report_count, len(reps)),
                    reports=[ForumReportItemResponse.model_validate(r) for r in reps],
                )
            )

    return result


@router.put("/reports/{target_type}/{target_id}/dismiss")
async def dismiss_forum_report(
    target_type: str,
    target_id: int,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """驳回举报并恢复状态（管理员）"""
    ttype = target_type.strip().lower()
    if ttype not in ("thread", "post"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="target_type 必须是 thread 或 post")

    if ttype == "thread":
        target = (await db.execute(select(ForumThread).where(ForumThread.id == target_id))).scalar_one_or_none()
    else:
        target = (await db.execute(select(ForumPost).where(ForumPost.id == target_id))).scalar_one_or_none()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="目标不存在")

    await db.execute(
        update(ForumReport)
        .where(
            ForumReport.target_type == ttype,
            ForumReport.target_id == target_id,
            ForumReport.status == "pending",
        )
        .values(status="processed")
    )
    target.is_reported = False
    target.report_count = 0
    await db.commit()
    return {"message": "已驳回举报"}


@router.put("/reports/{target_type}/{target_id}/confirm")
async def confirm_forum_report(
    target_type: str,
    target_id: int,
    payload: ForumReportConfirmRequest,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """确认举报有效：支持 delete（删除）或 hide（隐藏）"""
    ttype = target_type.strip().lower()
    action = (payload.action or "delete").strip().lower()
    if ttype not in ("thread", "post"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="target_type 必须是 thread 或 post")
    if action not in ("delete", "hide"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="action 必须是 delete 或 hide")

    if ttype == "thread":
        thread = (await db.execute(select(ForumThread).where(ForumThread.id == target_id))).scalar_one_or_none()
        if not thread:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")
        if action == "delete":
            thread.status = "deleted"
        else:
            thread.is_hidden = True
        thread.is_reported = False
    else:
        post = (await db.execute(select(ForumPost).where(ForumPost.id == target_id))).scalar_one_or_none()
        if not post:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="楼层不存在")
        thread = (await db.execute(select(ForumThread).where(ForumThread.id == post.thread_id))).scalar_one_or_none()
        if action == "delete":
            if post.floor == 1 and thread is not None:
                thread.status = "deleted"
            elif post.status != "deleted":
                post.status = "deleted"
                if thread is not None:
                    thread.reply_count = max(0, thread.reply_count - 1)
                    if thread.accepted_post_id == post.id:
                        thread.accepted_post_id = None
                        thread.is_solved = False
        else:
            post.is_hidden = True
        post.is_reported = False

    await db.execute(
        update(ForumReport)
        .where(
            ForumReport.target_type == ttype,
            ForumReport.target_id == target_id,
            ForumReport.status == "pending",
        )
        .values(status="processed")
    )
    await db.commit()
    await _invalidate_forum_caches()
    if thread is not None:
        _schedule_forum_sag2_sync(thread.id)
    return {"message": "举报已处理"}


# -------------------------
# 公开阅读 + 登录发布/互动接口
# -------------------------


@router.get("/pulse", response_model=ForumPulseResponse)
async def get_forum_pulse(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """社区实时脉搏指标（公开缓存 60s）"""
    cache_key = "forum:pulse:v1"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1], max_age=30, s_maxage=60, swr=120)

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

    resp = ForumPulseResponse(
        total_threads=total_threads,
        solved_threads=solved_threads,
        unanswered_threads=unanswered_threads,
        poll_threads=poll_threads,
        active_categories=active_categories,
        total_replies=total_replies,
        kind_counts=kind_counts,
    )
    raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=60)
    return build_public_json_response(request, raw_bytes, etag, max_age=30, s_maxage=60, swr=120)


@router.get("/related-threads", response_model=ForumRelatedThreadsResponse)
async def list_related_threads(
    request: Request,
    ref_type: ForumRefType = Query(..., description="关联原文类型：article 或 hotspot"),
    ref_id: int = Query(..., ge=1, description="关联原文 ID"),
    limit: int = Query(10, ge=1, le=30),
    db: AsyncSession = Depends(get_db),
):
    """按关联文章/热点反向查询社区专题讨论（公开缓存）"""
    cache_key = f"forum:related:{ref_type}:{ref_id}:{limit}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1], max_age=30, s_maxage=60, swr=120)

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

    poll_counts = await _batch_poll_vote_counts(db, [t.id for t in rows])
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
            has_poll=_parse_poll_json(t.poll_json) is not None,
            poll_total_votes=poll_counts.get(t.id, 0),
            author_display_name=(t.user.display_name or t.user.username) if t.user else t.author_nickname,
            created_at=t.created_at,
            last_post_at=t.last_post_at,
        )
        for t in rows
    ]
    resp = ForumRelatedThreadsResponse(ref_type=ref_type, ref_id=ref_id, total=total, items=items)
    raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=60)
    return build_public_json_response(request, raw_bytes, etag, max_age=30, s_maxage=60, swr=120)


@router.get("/threads", response_model=PaginatedResponse[ForumThreadListItem])
async def list_threads(
    request: Request,
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
    category_id: Optional[int] = Query(None),
    q: Optional[str] = Query(None, description="搜索关键字（标题/关联原文标题）"),
    search: Optional[str] = Query(None, description="搜索关键字别名（同 q）"),
    tag: Optional[str] = Query(None, description="按帖型（架构思辨/论文复现/性能调优/开源Show）或版块筛选"),
    thread_kind: Optional[str] = Query(None, description="按帖型精确筛选"),
    ref_type: Optional[ForumRefType] = Query(None, description="按关联原文类型筛选"),
    ref_id: Optional[int] = Query(None, ge=1, description="按关联原文 ID 筛选"),
    sort: str = Query(
        "latest_activity",
        description="hot / latest / active / unanswered / solved（兼容 latest_activity / hottest / most_replies）",
    ),
    solved: str = Query("all", description="all / solved / unsolved"),
    featured: Optional[bool] = Query(None),
    current_user: Optional[User] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    norm_q = (search or q or "").strip()
    norm_tag = (tag or "").strip()
    norm_kind = (thread_kind or "").strip()
    sort_mode = (sort or "latest_activity").strip().lower()
    can_cache = current_user is None and not norm_q
    cache_key: Optional[str] = None
    if can_cache:
        key_raw = (
            f"page={page}&page_size={page_size}&category_id={category_id}"
            f"&sort={sort_mode}&solved={solved}&featured={featured}"
            f"&tag={norm_tag}&kind={norm_kind}&ref_type={ref_type}&ref_id={ref_id}"
        )
        cache_key = f"forum:threads:{hashlib.md5(key_raw.encode('utf-8')).hexdigest()[:12]}"
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(request, hit[0], hit[1], max_age=30, s_maxage=60, swr=120)

    filters = [ForumThread.status == "approved", ForumThread.is_hidden == False]

    if category_id is not None:
        filters.append(ForumThread.category_id == category_id)
    if norm_q:
        filters.append(
            or_(
                ForumThread.title.ilike(f"%{norm_q}%"),
                ForumThread.ref_title.ilike(f"%{norm_q}%"),
            )
        )
    if norm_kind:
        filters.append(ForumThread.thread_kind == norm_kind)
    if norm_tag:
        if norm_tag in FORUM_THREAD_KINDS:
            filters.append(ForumThread.thread_kind == norm_tag)
        else:
            cat_ids_subq = select(ForumCategory.id).where(
                or_(ForumCategory.slug == norm_tag, ForumCategory.name == norm_tag)
            )
            filters.append(
                or_(
                    ForumThread.thread_kind == norm_tag,
                    ForumThread.category_id.in_(cat_ids_subq),
                    ForumThread.title.ilike(f"%{norm_tag}%"),
                )
            )
    if ref_type is not None:
        filters.append(ForumThread.ref_type == ref_type)
    if ref_id is not None:
        filters.append(ForumThread.ref_id == ref_id)

    if solved == "solved" or sort_mode == "solved":
        filters.append(ForumThread.is_solved == True)
    elif solved == "unsolved" or sort_mode == "unanswered":
        filters.append(ForumThread.is_solved == False)
    if featured is not None:
        filters.append(ForumThread.is_featured == featured)

    offset = (page - 1) * page_size
    hot_scores: Dict[int, float] = {}

    if sort_mode in ("hot", "hottest"):
        # 综合回复数、点赞数、置顶、加精/投票与时间衰减（HN 风格重力模型，跨方言稳定）
        now = utc_now_naive()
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
        for tid, is_pinned, likes, replies, is_feat, poll_raw, created_at in cand_rows:
            score = _compute_hot_score(
                like_count=likes,
                reply_count=replies,
                is_featured=bool(is_feat),
                has_poll=_parse_poll_json(poll_raw) is not None,
                created_at=created_at,
                now=now,
            )
            scored.append((1 if is_pinned else 0, score, created_at or datetime.min, int(tid)))
            hot_scores[int(tid)] = score
        scored.sort(key=lambda item: (item[0], item[1], item[2], item[3]), reverse=True)
        total = len(scored)
        page_ids = [item[3] for item in scored[offset : offset + page_size]]
        if page_ids:
            loaded = (
                await db.execute(
                    select(ForumThread)
                    .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
                    .where(ForumThread.id.in_(page_ids))
                )
            ).scalars().all()
            by_id = {t.id: t for t in loaded}
            threads = [by_id[tid] for tid in page_ids if tid in by_id]
        else:
            threads = []
    else:
        query = (
            select(ForumThread)
            .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
            .where(*filters)
        )
        # 置顶帖永远优先
        if sort_mode == "latest":
            order_clauses = [ForumThread.is_pinned.desc(), ForumThread.created_at.desc(), ForumThread.id.desc()]
        elif sort_mode == "unanswered":
            order_clauses = [
                ForumThread.is_pinned.desc(),
                (ForumThread.reply_count == 0).desc(),
                ForumThread.reply_count.asc(),
                ForumThread.created_at.desc(),
                ForumThread.id.desc(),
            ]
        elif sort_mode == "most_replies":
            order_clauses = [
                ForumThread.is_pinned.desc(),
                ForumThread.reply_count.desc(),
                ForumThread.last_post_at.desc(),
                ForumThread.created_at.desc(),
            ]
        else:
            # active / latest_activity / solved / default
            order_clauses = [
                ForumThread.is_pinned.desc(),
                (ForumThread.last_post_at.is_(None)).asc(),
                ForumThread.last_post_at.desc(),
                ForumThread.created_at.desc(),
                ForumThread.id.desc(),
            ]
        query = query.order_by(*order_clauses)

        total = (
            await db.execute(select(func.count()).select_from(query.order_by(None).subquery()))
        ).scalar() or 0
        threads = (await db.execute(query.offset(offset).limit(page_size))).scalars().all()

    thread_ids = [t.id for t in threads]
    liked_ids: set[int] = set()
    if current_user is not None and thread_ids:
        liked_ids = set(
            (
                await db.execute(
                    select(ForumThreadLike.thread_id).where(
                        ForumThreadLike.user_id == current_user.id,
                        ForumThreadLike.thread_id.in_(thread_ids),
                    )
                )
            ).scalars().all()
        )

    poll_counts = await _batch_poll_vote_counts(db, thread_ids)

    resp = PaginatedResponse(
        data=[
            _to_thread_list_item(
                t,
                viewer_liked=(t.id in liked_ids),
                poll_total_votes=poll_counts.get(t.id, 0),
                hot_score=hot_scores.get(t.id),
            )
            for t in threads
        ],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )
    if cache_key is not None:
        raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=30)
        return build_public_json_response(request, raw_bytes, etag, max_age=30, s_maxage=60, swr=120)
    return resp


@router.post("/threads", response_model=ForumThreadDetailResponse, status_code=201)
async def create_thread(
    payload: ForumThreadCreateRequest,
    request: Request,
    current_user: Optional[User] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    """创建论坛主题（支持登录用户绑定账号与访客发帖）"""
    _reject_if_honeypot_filled(payload.honeypot)
    if current_user is not None:
        await _rate_limit(request, action="thread", limit=5, window_seconds=60)
    else:
        await _rate_limit(request, action="thread_guest", limit=3, window_seconds=120)

    category = await db.scalar(
        select(ForumCategory).where(
            ForumCategory.id == payload.category_id,
            ForumCategory.is_active == True,
        )
    )
    if not category:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="分类不存在或已停用")

    clean_title = payload.title.strip()
    if not clean_title:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="标题不能为空")
    if not payload.content.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="内容不能为空")

    norm_kind = _normalize_thread_kind(payload.thread_kind)
    norm_ref_type, norm_ref_id, norm_ref_title = await _resolve_reference(
        db, payload.ref_type, payload.ref_id, payload.ref_title
    )
    poll_serialized = _serialize_poll(payload.poll)

    if current_user is not None:
        display_name = (current_user.display_name or current_user.username)[:50]
        author_user_id: Optional[int] = current_user.id
        author_email: Optional[str] = current_user.email
        is_admin_post = current_user.is_admin_role
    else:
        display_name = (payload.nickname or "").strip()[:50] or f"游客{secrets.token_hex(2).upper()}"
        author_user_id = None
        author_email = str(payload.email).strip()[:100] if payload.email else None
        is_admin_post = False

    now = utc_now_naive()

    thread = ForumThread(
        category_id=payload.category_id,
        title=clean_title,
        status="approved",
        is_pinned=False,
        is_locked=False,
        is_featured=False,
        is_hidden=False,
        is_solved=False,
        reply_count=0,
        view_count=0,
        like_count=0,
        ref_type=norm_ref_type,
        ref_id=norm_ref_id,
        ref_title=norm_ref_title,
        thread_kind=norm_kind,
        poll_json=poll_serialized,
        last_post_at=now,
        last_floor=0,
        user_id=author_user_id,
        author_nickname=display_name,
        author_email=author_email,
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
        user_identifier=_get_user_identifier(request),
    )
    db.add(thread)
    await db.flush()

    post = ForumPost(
        thread_id=thread.id,
        parent_id=None,
        floor=1,
        user_id=author_user_id,
        nickname=display_name,
        email=author_email,
        content=payload.content,
        status="approved",
        is_admin_post=is_admin_post,
        admin_id=None,
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
        user_identifier=_get_user_identifier(request),
    )
    db.add(post)
    await db.flush()

    thread.last_floor = 1
    thread.last_post_id = post.id
    thread.last_post_at = now

    await db.commit()
    await _invalidate_forum_caches()
    _schedule_forum_sag2_sync(thread.id)
    thread = (
        await db.execute(
            select(ForumThread)
            .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
            .where(ForumThread.id == thread.id)
        )
    ).scalar_one()

    actor_hash = _compute_poll_actor_hash(request, current_user)
    poll_resp = await _build_poll_response(db, thread, actor_hash=actor_hash)
    return _to_thread_detail(thread, viewer_liked=False, poll=poll_resp)


@router.get("/threads/{thread_id}", response_model=ForumThreadDetailResponse)
async def get_thread(
    thread_id: int,
    request: Request,
    current_user: Optional[User] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    thread = (
        await db.execute(
            select(ForumThread)
            .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
            .where(ForumThread.id == thread_id)
        )
    ).scalar_one_or_none()
    if not thread or thread.status != "approved":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")
    if thread.is_hidden and not (current_user and current_user.is_admin_role):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    thread.view_count += 1
    await db.commit()
    thread = (
        await db.execute(
            select(ForumThread)
            .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
            .where(ForumThread.id == thread_id)
        )
    ).scalar_one()

    viewer_liked = False
    if current_user is not None:
        viewer_liked = (
            await db.execute(
                select(ForumThreadLike.id).where(
                    ForumThreadLike.thread_id == thread_id,
                    ForumThreadLike.user_id == current_user.id,
                )
            )
        ).scalar_one_or_none() is not None

    actor_hash = _compute_poll_actor_hash(request, current_user)
    poll_resp = await _build_poll_response(db, thread, actor_hash=actor_hash)
    return _to_thread_detail(thread, viewer_liked=viewer_liked, poll=poll_resp)


@router.post("/threads/{thread_id}/poll-vote", response_model=ForumPollResponse)
async def vote_thread_poll(
    thread_id: int,
    payload: ForumPollVoteRequest,
    request: Request,
    response: Response,
    current_user: Optional[User] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    """对主题附带的技术路线立场投票表态（登录 user:{id} / 访客 SHA-256 脱敏防刷，支持改票）"""
    await _rate_limit(request, action="poll_vote", limit=30, window_seconds=60)
    set_private_no_store(response)

    thread = (
        await db.execute(
            select(ForumThread).where(ForumThread.id == thread_id, ForumThread.status == "approved")
        )
    ).scalar_one_or_none()
    if not thread or thread.is_hidden:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    parsed = _parse_poll_json(thread.poll_json)
    if parsed is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="该主题未开启技术立场投票")
    _, options = parsed
    if payload.option_index < 0 or payload.option_index >= len(options):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="投票选项下标越界")

    actor_hash = _compute_poll_actor_hash(request, current_user)
    existing = (
        await db.execute(
            select(ForumPollVote).where(
                ForumPollVote.thread_id == thread_id,
                ForumPollVote.actor_hash == actor_hash,
            )
        )
    ).scalar_one_or_none()

    if existing is not None:
        if existing.option_index != payload.option_index:
            existing.option_index = payload.option_index
            existing.updated_at = utc_now_naive()
            await db.commit()
            await _invalidate_forum_caches()
    else:
        db.add(
            ForumPollVote(
                thread_id=thread_id,
                option_index=payload.option_index,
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
            if existing is not None and existing.option_index != payload.option_index:
                existing.option_index = payload.option_index
                existing.updated_at = utc_now_naive()
                await db.commit()
        await _invalidate_forum_caches()

    poll_resp = await _build_poll_response(db, thread, actor_hash=actor_hash)
    assert poll_resp is not None
    return poll_resp


@router.get("/threads/{thread_id}/posts", response_model=PaginatedResponse[ForumPostResponse])
async def list_posts(
    thread_id: int,
    page: int = Query(1, ge=1),
    page_size: int = Query(30, ge=1, le=100),
    current_user: Optional[User] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    thread = await db.scalar(select(ForumThread).where(ForumThread.id == thread_id))
    if not thread or thread.status != "approved":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")
    if thread.is_hidden and not (current_user and current_user.is_admin_role):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    base = (
        select(ForumPost)
        .options(selectinload(ForumPost.user), selectinload(ForumPost.admin))
        .where(ForumPost.thread_id == thread_id, ForumPost.status == "approved")
    )
    if not (current_user and current_user.is_admin_role):
        base = base.where(ForumPost.is_hidden == False)
    base = base.order_by(ForumPost.floor.asc())

    total = (
        await db.execute(select(func.count()).select_from(base.order_by(None).subquery()))
    ).scalar() or 0

    posts = (
        await db.execute(base.offset((page - 1) * page_size).limit(page_size))
    ).scalars().all()

    liked_post_ids: set[int] = set()
    if current_user is not None and posts:
        p_ids = [p.id for p in posts]
        liked_post_ids = set(
            (
                await db.execute(
                    select(ForumPostLike.post_id).where(
                        ForumPostLike.user_id == current_user.id,
                        ForumPostLike.post_id.in_(p_ids),
                    )
                )
            ).scalars().all()
        )

    return PaginatedResponse(
        data=[_to_post_response(p, viewer_liked=(p.id in liked_post_ids)) for p in posts],
        total=total,
        page=page,
        page_size=page_size,
        total_pages=(total + page_size - 1) // page_size,
    )


@router.post("/threads/{thread_id}/posts", response_model=ForumPostResponse, status_code=201)
async def create_post(
    thread_id: int,
    payload: ForumPostCreateRequest,
    request: Request,
    current_user: Optional[User] = Depends(get_optional_user),
    db: AsyncSession = Depends(get_db),
):
    """回复论坛主题（支持登录用户绑定账号与访客回复；自动给主题作者/被引用楼层作者发站内通知）"""
    _reject_if_honeypot_filled(payload.honeypot)
    if current_user is not None:
        await _rate_limit(request, action="post", limit=10, window_seconds=30)
    else:
        await _rate_limit(request, action="post_guest", limit=6, window_seconds=60)

    thread = (
        await db.execute(select(ForumThread).where(ForumThread.id == thread_id))
    ).scalar_one_or_none()
    if not thread or thread.status != "approved" or thread.is_hidden:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")
    if thread.is_locked:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="该主题已锁定，无法回复")

    parent_post: Optional[ForumPost] = None
    if payload.parent_id:
        parent_post = await db.scalar(
            select(ForumPost).where(
                ForumPost.id == payload.parent_id,
                ForumPost.thread_id == thread_id,
                ForumPost.status == "approved",
            )
        )
        if not parent_post:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="引用楼层不存在")

    if not payload.content.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="回复内容不能为空")

    if current_user is not None:
        display_name = (current_user.display_name or current_user.username)[:50]
        author_user_id: Optional[int] = current_user.id
        author_email: Optional[str] = current_user.email
        is_admin_post = current_user.is_admin_role
        actor_name = current_user.display_name or current_user.username
    else:
        display_name = (payload.nickname or "").strip()[:50] or f"游客{secrets.token_hex(2).upper()}"
        author_user_id = None
        author_email = str(payload.email).strip()[:100] if payload.email else None
        is_admin_post = False
        actor_name = display_name

    now = utc_now_naive()

    await db.execute(
        update(ForumThread)
        .where(ForumThread.id == thread_id)
        .values(
            last_floor=ForumThread.last_floor + 1,
            reply_count=ForumThread.reply_count + 1,
            last_post_at=now,
        )
        .execution_options(synchronize_session=False)
    )
    next_floor = await db.scalar(select(ForumThread.last_floor).where(ForumThread.id == thread_id))
    if next_floor is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    post = ForumPost(
        thread_id=thread_id,
        parent_id=payload.parent_id,
        floor=next_floor,
        user_id=author_user_id,
        nickname=display_name,
        email=author_email,
        content=payload.content,
        status="approved",
        is_admin_post=is_admin_post,
        admin_id=None,
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
        user_identifier=_get_user_identifier(request),
    )
    db.add(post)
    await db.flush()
    thread.last_post_id = post.id

    # 发送站内通知（跳过本人；访客回复注册用户时 actor=None 仍安全下发通知；对同一个人只发一条）
    notified_ids: set[int] = set()
    link = f"/forum/threads/{thread.id}"
    if parent_post is not None and parent_post.user_id and parent_post.user_id != author_user_id:
        await create_notification(
            db,
            user_id=parent_post.user_id,
            type="forum_reply",
            title=f"{actor_name} 回复了你在「{thread.title}」中的 #{parent_post.floor} 楼",
            snippet=payload.content,
            link=link,
            actor=current_user,
            actor_name=actor_name,
            target_type="thread",
            target_id=thread.id,
        )
        notified_ids.add(parent_post.user_id)

    if thread.user_id and thread.user_id != author_user_id and thread.user_id not in notified_ids:
        await create_notification(
            db,
            user_id=thread.user_id,
            type="forum_reply",
            title=f"{actor_name} 回复了你的主题「{thread.title}」",
            snippet=payload.content,
            link=link,
            actor=current_user,
            actor_name=actor_name,
            target_type="thread",
            target_id=thread.id,
        )

    await db.commit()
    await _invalidate_forum_caches()
    _schedule_forum_sag2_sync(thread_id)
    post = (
        await db.execute(
            select(ForumPost)
            .options(selectinload(ForumPost.user), selectinload(ForumPost.admin))
            .where(ForumPost.id == post.id)
        )
    ).scalar_one()
    return _to_post_response(post, viewer_liked=False)


# -------------------------
# 点赞 / 采纳最佳回答 / 举报
# -------------------------


@router.post("/threads/{thread_id}/like")
async def toggle_thread_like(
    thread_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """点赞 / 取消点赞主题（登录用户）"""
    thread = (
        await db.execute(
            select(ForumThread).where(ForumThread.id == thread_id, ForumThread.status == "approved")
        )
    ).scalar_one_or_none()
    if not thread or thread.is_hidden:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    existing = (
        await db.execute(
            select(ForumThreadLike).where(
                ForumThreadLike.thread_id == thread_id,
                ForumThreadLike.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()

    if existing is not None:
        await db.delete(existing)
        thread.like_count = max(0, thread.like_count - 1)
        await db.commit()
        await _invalidate_forum_caches()
        return {"liked": False, "like_count": thread.like_count}

    db.add(ForumThreadLike(thread_id=thread_id, user_id=current_user.id))
    thread.like_count += 1
    await db.commit()
    await _invalidate_forum_caches()
    return {"liked": True, "like_count": thread.like_count}


@router.post("/posts/{post_id}/like")
async def toggle_post_like(
    post_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """点赞 / 取消点赞楼层（登录用户）"""
    post = (
        await db.execute(select(ForumPost).where(ForumPost.id == post_id, ForumPost.status == "approved"))
    ).scalar_one_or_none()
    if not post or post.is_hidden:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="楼层不存在")

    existing = (
        await db.execute(
            select(ForumPostLike).where(
                ForumPostLike.post_id == post_id,
                ForumPostLike.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none()

    if existing is not None:
        await db.delete(existing)
        post.like_count = max(0, post.like_count - 1)
        await db.commit()
        await _invalidate_forum_caches()
        return {"liked": False, "like_count": post.like_count}

    db.add(ForumPostLike(post_id=post_id, user_id=current_user.id))
    post.like_count += 1
    await db.commit()
    await _invalidate_forum_caches()
    return {"liked": True, "like_count": post.like_count}


@router.post("/threads/{thread_id}/accept-post")
async def accept_best_answer(
    thread_id: int,
    payload: ForumAcceptPostRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """采纳 / 取消采纳最佳回答（楼主或管理员）"""
    thread = (
        await db.execute(select(ForumThread).where(ForumThread.id == thread_id, ForumThread.status == "approved"))
    ).scalar_one_or_none()
    if not thread:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    if not current_user.is_admin_role and thread.user_id != current_user.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="只有楼主或管理员可采纳最佳回答")

    if payload.post_id is None:
        thread.accepted_post_id = None
        thread.is_solved = False
        await db.commit()
        await _invalidate_forum_caches()
        return {"thread_id": thread.id, "is_solved": False, "accepted_post_id": None}

    post = (
        await db.execute(
            select(ForumPost).where(
                ForumPost.id == payload.post_id,
                ForumPost.thread_id == thread_id,
                ForumPost.status == "approved",
                ForumPost.is_hidden == False,
            )
        )
    ).scalar_one_or_none()
    if not post:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="回复楼层不存在或不可见")
    if post.floor == 1:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="不能将首帖主楼采纳为最佳回答")

    thread.accepted_post_id = post.id
    thread.is_solved = True

    if post.user_id:
        await create_notification(
            db,
            user_id=post.user_id,
            type="forum_accepted",
            title=f"你在主题「{thread.title}」的回复被采纳为最佳回答",
            snippet=post.content,
            link=f"/forum/threads/{thread.id}",
            actor=current_user,
            target_type="thread",
            target_id=thread.id,
        )

    await db.commit()
    await _invalidate_forum_caches()
    return {
        "thread_id": thread.id,
        "is_solved": True,
        "accepted_post_id": thread.accepted_post_id,
    }


@router.post("/threads/{thread_id}/report")
async def report_thread(
    thread_id: int,
    payload: ForumReportRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """举报主题（登录用户）"""
    thread = (
        await db.execute(select(ForumThread).where(ForumThread.id == thread_id, ForumThread.status == "approved"))
    ).scalar_one_or_none()
    if not thread:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    existing = (
        await db.execute(
            select(ForumReport).where(
                ForumReport.target_type == "thread",
                ForumReport.target_id == thread_id,
                ForumReport.user_id == current_user.id,
                ForumReport.status == "pending",
            )
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="您已经举报过该主题，正在处理中")

    db.add(
        ForumReport(
            target_type="thread",
            target_id=thread_id,
            user_id=current_user.id,
            reporter_identifier=_get_user_identifier(request),
            reason=payload.reason.strip(),
            description=payload.description.strip() if payload.description else None,
            status="pending",
        )
    )
    thread.report_count += 1
    thread.is_reported = True
    await db.commit()
    return {"message": "举报成功，我们会尽快核查"}


@router.post("/posts/{post_id}/report")
async def report_post(
    post_id: int,
    payload: ForumReportRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """举报楼层（登录用户）"""
    post = (
        await db.execute(select(ForumPost).where(ForumPost.id == post_id, ForumPost.status == "approved"))
    ).scalar_one_or_none()
    if not post:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="楼层不存在")

    existing = (
        await db.execute(
            select(ForumReport).where(
                ForumReport.target_type == "post",
                ForumReport.target_id == post_id,
                ForumReport.user_id == current_user.id,
                ForumReport.status == "pending",
            )
        )
    ).scalar_one_or_none()
    if existing:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="您已经举报过该楼层，正在处理中")

    db.add(
        ForumReport(
            target_type="post",
            target_id=post_id,
            user_id=current_user.id,
            reporter_identifier=_get_user_identifier(request),
            reason=payload.reason.strip(),
            description=payload.description.strip() if payload.description else None,
            status="pending",
        )
    )
    post.report_count += 1
    post.is_reported = True
    await db.commit()
    return {"message": "举报成功，我们会尽快核查"}


# -------------------------
# 编辑 / 删除 / 隐藏（作者自治 + 管理员管理）
# -------------------------


@router.put("/threads/{thread_id}", response_model=ForumThreadDetailResponse)
async def update_thread(
    thread_id: int,
    payload: ForumThreadAdminUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """更新主题（作者本人可改标题/分类/首帖正文/帖型/关联/投票；置顶/锁定/加精/隐藏仅限管理员）"""
    thread = await db.scalar(
        select(ForumThread)
        .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
        .where(ForumThread.id == thread_id, ForumThread.status == "approved")
    )
    if not thread:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    is_owner = thread.user_id is not None and thread.user_id == current_user.id
    if not current_user.is_admin_role and not is_owner:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="只能编辑自己发布的主题")

    admin_only_touched = any(
        val is not None
        for val in (payload.is_pinned, payload.is_locked, payload.is_featured, payload.is_hidden)
    )
    if admin_only_touched and not current_user.is_admin_role:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="置顶、锁定、加精和隐藏操作仅限管理员",
        )

    content_changed = False
    now = utc_now_naive()

    if payload.title is not None:
        clean_title = payload.title.strip()
        if not clean_title:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="标题不能为空")
        thread.title = clean_title
        content_changed = True

    if payload.category_id is not None and payload.category_id != thread.category_id:
        category = await db.scalar(
            select(ForumCategory).where(
                ForumCategory.id == payload.category_id,
                ForumCategory.is_active == True,
            )
        )
        if not category:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="分类不存在")
        thread.category_id = payload.category_id
        content_changed = True

    if payload.content is not None:
        if not payload.content.strip():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="内容不能为空")
        floor1 = await db.scalar(
            select(ForumPost).where(ForumPost.thread_id == thread_id, ForumPost.floor == 1)
        )
        if floor1 is not None:
            floor1.content = payload.content
            floor1.edited_at = now
        content_changed = True

    if payload.thread_kind is not None:
        thread.thread_kind = _normalize_thread_kind(payload.thread_kind)
        content_changed = True

    if payload.ref_type is not None or payload.ref_id is not None:
        norm_ref_type, norm_ref_id, norm_ref_title = await _resolve_reference(
            db, payload.ref_type, payload.ref_id, payload.ref_title
        )
        thread.ref_type = norm_ref_type
        thread.ref_id = norm_ref_id
        thread.ref_title = norm_ref_title
        content_changed = True

    if payload.poll is not None:
        thread.poll_json = _serialize_poll(payload.poll)
        content_changed = True

    if content_changed:
        thread.edited_at = now

    if current_user.is_admin_role:
        if payload.is_pinned is not None:
            thread.is_pinned = payload.is_pinned
        if payload.is_locked is not None:
            thread.is_locked = payload.is_locked
        if payload.is_featured is not None:
            thread.is_featured = payload.is_featured
        if payload.is_hidden is not None:
            thread.is_hidden = payload.is_hidden

    await db.commit()
    await _invalidate_forum_caches()
    _schedule_forum_sag2_sync(thread.id)
    thread = (
        await db.execute(
            select(ForumThread)
            .options(selectinload(ForumThread.category), selectinload(ForumThread.user))
            .where(ForumThread.id == thread_id)
        )
    ).scalar_one()

    viewer_liked = (
        await db.execute(
            select(ForumThreadLike.id).where(
                ForumThreadLike.thread_id == thread_id,
                ForumThreadLike.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none() is not None
    actor_hash = _compute_poll_actor_hash(request, current_user)
    poll_resp = await _build_poll_response(db, thread, actor_hash=actor_hash)
    return _to_thread_detail(thread, viewer_liked=viewer_liked, poll=poll_resp)


@router.delete("/threads/{thread_id}")
async def delete_thread(
    thread_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """删除主题（作者本人或管理员）"""
    thread = await db.scalar(select(ForumThread).where(ForumThread.id == thread_id))
    if not thread or thread.status == "deleted":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")

    is_owner = thread.user_id is not None and thread.user_id == current_user.id
    if not current_user.is_admin_role and not is_owner:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="只能删除自己发布的主题")

    thread.status = "deleted"
    await db.commit()
    await _invalidate_forum_caches()
    _schedule_forum_sag2_sync(thread_id)
    return {"message": "删除成功"}


@router.put("/threads/{thread_id}/hide")
async def toggle_thread_hidden(
    thread_id: int,
    payload: ForumHideRequest,
    admin: User = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """隐藏 / 恢复显示主题（管理员）"""
    thread = await db.scalar(select(ForumThread).where(ForumThread.id == thread_id))
    if not thread or thread.status == "deleted":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="主题不存在")
    thread.is_hidden = payload.is_hidden
    await db.commit()
    await _invalidate_forum_caches()
    _schedule_forum_sag2_sync(thread_id)
    return {"message": "已隐藏" if payload.is_hidden else "已恢复显示", "is_hidden": thread.is_hidden}


@router.put("/posts/{post_id}", response_model=ForumPostResponse)
async def update_post(
    post_id: int,
    payload: ForumPostAdminUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """编辑楼层正文（作者本人或管理员）"""
    post = await db.scalar(
        select(ForumPost)
        .options(selectinload(ForumPost.user), selectinload(ForumPost.admin))
        .where(ForumPost.id == post_id, ForumPost.status == "approved")
    )
    if not post:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="楼层不存在")

    is_owner = post.user_id is not None and post.user_id == current_user.id
    if not current_user.is_admin_role and not is_owner:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="只能编辑自己发表的楼层")

    if not payload.content.strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="内容不能为空")

    now = utc_now_naive()
    post.content = payload.content
    post.edited_at = now
    if post.floor == 1:
        await db.execute(
            update(ForumThread).where(ForumThread.id == post.thread_id).values(edited_at=now)
        )

    await db.commit()
    await _invalidate_forum_caches()
    _schedule_forum_sag2_sync(post.thread_id)
    post = (
        await db.execute(
            select(ForumPost)
            .options(selectinload(ForumPost.user), selectinload(ForumPost.admin))
            .where(ForumPost.id == post_id)
        )
    ).scalar_one()

    viewer_liked = (
        await db.execute(
            select(ForumPostLike.id).where(
                ForumPostLike.post_id == post_id,
                ForumPostLike.user_id == current_user.id,
            )
        )
    ).scalar_one_or_none() is not None
    return _to_post_response(post, viewer_liked=viewer_liked)


@router.delete("/posts/{post_id}")
async def delete_post(
    post_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """删除回复楼层（作者本人或管理员；首帖 floor=1 请删除主题）"""
    post = await db.scalar(select(ForumPost).where(ForumPost.id == post_id))
    if not post or post.status == "deleted":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="楼层不存在")

    is_owner = post.user_id is not None and post.user_id == current_user.id
    if not current_user.is_admin_role and not is_owner:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="只能删除自己发表的楼层")

    if post.floor == 1:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="主楼层不能单独删除，请删除整个主题")

    post.status = "deleted"
    thread = await db.scalar(select(ForumThread).where(ForumThread.id == post.thread_id))
    if thread is not None:
        thread.reply_count = max(0, thread.reply_count - 1)
        if thread.accepted_post_id == post.id:
            thread.accepted_post_id = None
            thread.is_solved = False

    await db.commit()
    await _invalidate_forum_caches()
    _schedule_forum_sag2_sync(post.thread_id)
    return {"message": "删除成功"}


@router.put("/posts/{post_id}/hide")
async def toggle_post_hidden(
    post_id: int,
    payload: ForumHideRequest,
    admin: User = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    """隐藏 / 恢复显示楼层（管理员）"""
    post = await db.scalar(select(ForumPost).where(ForumPost.id == post_id))
    if not post or post.status == "deleted":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="楼层不存在")
    post.is_hidden = payload.is_hidden
    await db.commit()
    await _invalidate_forum_caches()
    _schedule_forum_sag2_sync(post.thread_id)
    return {"message": "已隐藏" if payload.is_hidden else "已恢复显示", "is_hidden": post.is_hidden}
