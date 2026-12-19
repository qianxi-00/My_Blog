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
import secrets
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import case, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only, noload, selectinload

from ...core.cache import build_public_json_response, set_private_no_store
from ...core.database import get_db
from ...core.deps import get_current_admin, get_current_user, get_optional_user
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...core.security import utc_now_naive
from ...models.forum import ForumCategory, ForumPollVote, ForumPost, ForumPostLike, ForumReport, ForumThread, ForumThreadLike
from ...models.user import User
from ...schemas.common import PaginatedResponse
from ...schemas.forum import (
    FORUM_THREAD_KINDS, ForumAcceptPostRequest, ForumCategoryCreateRequest, ForumCategoryResponse,
    ForumCategoryUpdateRequest, ForumHideRequest, ForumPollResponse, ForumPollVoteRequest,
    ForumPostAdminUpdateRequest, ForumPostCreateRequest, ForumPostResponse, ForumPulseResponse,
    ForumRefType, ForumRelatedThreadsResponse, ForumReportConfirmRequest, ForumReportItemResponse,
    ForumReportRequest, ForumReportedTargetResponse, ForumThreadAdminUpdateRequest,
    ForumThreadCreateRequest, ForumThreadDetailResponse, ForumThreadListItem,
)
from ...services.forum_service import (
    batch_poll_vote_counts as _batch_poll_vote_counts, build_poll_response as _build_poll_response,
    cast_poll_vote, compute_forum_pulse, compute_poll_actor_hash as _compute_poll_actor_hash,
    enforce_rate_limit as _rate_limit, fetch_related_threads, get_user_identifier as _get_user_identifier,
    invalidate_forum_caches as _invalidate_forum_caches, memory_rl_buckets as _memory_rl_buckets,
    normalize_thread_kind as _normalize_thread_kind, parse_poll_json as _parse_poll_json,
    rank_hot_threads, reject_if_honeypot_filled as _reject_if_honeypot_filled,
    resolve_reference as _resolve_reference, schedule_forum_sag2_sync as _schedule_forum_sag2_sync,
    serialize_poll as _serialize_poll, slugify_category_name as _slugify,
    to_post_response as _to_post_response, to_thread_detail as _to_thread_detail,
    to_thread_list_item as _to_thread_list_item,
)
from ...services.notification_service import create_notification

router = APIRouter()
_FORUM_PUB_CC = {"max_age": 20, "s_maxage": 120, "swr": 300}
_FORUM_LEADERBOARD_TTL = 120


# -------------------------
# 版块接口（公开读取 + 管理员维护）
# -------------------------


@router.get("/categories", response_model=list[ForumCategoryResponse])
async def list_categories(
    request: Request, response: Response, include_inactive: bool = Query(False),
    current_user: Optional[User] = Depends(get_optional_user), db: AsyncSession = Depends(get_db),
):
    is_admin_all = bool(include_inactive and current_user and current_user.is_admin_role)
    can_cache = current_user is None and not include_inactive
    cache_key: Optional[str] = None
    if can_cache:
        cache_key = "forum:categories:active"
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(request, hit[0], hit[1], max_age=120, s_maxage=300, swr=600)
    else:
        set_private_no_store(response)

    query = select(ForumCategory).options(noload(ForumCategory.threads)).order_by(ForumCategory.sort_order.asc(), ForumCategory.id.asc())
    if not is_admin_all:
        query = query.where(ForumCategory.is_active == True)
    items = (await db.execute(query)).scalars().all()
    counts_map = dict((await db.execute(
        select(ForumThread.category_id, func.count(ForumThread.id))
        .where(ForumThread.status == "approved", ForumThread.is_hidden == False)
        .group_by(ForumThread.category_id)
    )).all())

    resp: List[ForumCategoryResponse] = []
    for cat in items:
        c = ForumCategoryResponse.model_validate(cat)
        c.thread_count = int(counts_map.get(cat.id, 0) or 0)
        resp.append(c)
    if cache_key is not None:
        raw_bytes, etag = await cache_set_bytes(cache_key, [c.model_dump(mode="json") for c in resp], ttl=120)
        return build_public_json_response(request, raw_bytes, etag, max_age=120, s_maxage=300, swr=600)
    return resp


@router.post("/categories", response_model=ForumCategoryResponse, status_code=201)
async def create_category(payload: ForumCategoryCreateRequest, db: AsyncSession = Depends(get_db), admin: User = Depends(get_current_admin)):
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
        name=name, slug=slug, description=payload.description.strip() if payload.description else None,
        icon=payload.icon.strip() if payload.icon else None, color=payload.color.strip() if payload.color else None,
        is_default=payload.is_default, sort_order=payload.sort_order, is_active=True,
    )
    db.add(cat)
    await db.commit()
    await db.refresh(cat)
    await _invalidate_forum_caches()
    return ForumCategoryResponse.model_validate(cat)


@router.put("/categories/{category_id}", response_model=ForumCategoryResponse)
async def update_category(category_id: int, payload: ForumCategoryUpdateRequest, db: AsyncSession = Depends(get_db), admin: User = Depends(get_current_admin)):
    """更新论坛版块（管理员）"""
    cat = (await db.execute(select(ForumCategory).where(ForumCategory.id == category_id))).scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="版块不存在")

    data = payload.model_dump(exclude_unset=True)
    if "name" in data and data["name"] is not None:
        new_name = data["name"].strip()
        if (await db.execute(select(ForumCategory.id).where(ForumCategory.name == new_name, ForumCategory.id != category_id))).scalar_one_or_none():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="版块名称已存在")
        cat.name = new_name
    if "slug" in data:
        new_slug = (data["slug"] or "").strip() or None
        if new_slug and (await db.execute(select(ForumCategory.id).where(ForumCategory.slug == new_slug, ForumCategory.id != category_id))).scalar_one_or_none():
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
    cnt = (await db.execute(select(func.count(ForumThread.id)).where(
        ForumThread.category_id == category_id, ForumThread.status == "approved", ForumThread.is_hidden == False
    ))).scalar() or 0
    resp = ForumCategoryResponse.model_validate(cat)
    resp.thread_count = int(cnt)
    return resp


@router.delete("/categories/{category_id}")
async def delete_category(category_id: int, db: AsyncSession = Depends(get_db), admin: User = Depends(get_current_admin)):
    """删除版块（须先清空该版块下的非删除主题）"""
    cat = (await db.execute(select(ForumCategory).where(ForumCategory.id == category_id))).scalar_one_or_none()
    if not cat:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="版块不存在")
    existing_threads = (await db.execute(
        select(func.count(ForumThread.id)).where(ForumThread.category_id == category_id, ForumThread.status != "deleted")
    )).scalar() or 0
    if existing_threads > 0:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"该版块下仍有 {existing_threads} 个主题，请先迁移或删除后再删除版块")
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
async def get_forum_pulse(request: Request, db: AsyncSession = Depends(get_db)):
    """社区实时脉搏指标（公开缓存 60s + Weak ETag 304）"""
    cache_key = "forum:pulse:v1"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1], **_FORUM_PUB_CC)
    resp = await compute_forum_pulse(db)
    raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=60)
    return build_public_json_response(request, raw_bytes, etag, **_FORUM_PUB_CC)


@router.get("/leaderboard")
async def get_forum_leaderboard(
    request: Request,
    limit: int = Query(6, ge=1, le=20),
    poll_limit: int = Query(5, ge=1, le=10),
    db: AsyncSession = Depends(get_db),
):
    """极客思辨贡献榜 & 焦点立场投票交锋 Top 5（120s 字节缓存 + Weak ETag 304，严格零 PII）。"""
    cache_key = f"forum:leaderboard:v1:{limit}:{poll_limit}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1], **_FORUM_PUB_CC)

    pub_cond = (ForumThread.status == "approved", ForumThread.is_hidden == False)
    g_row = (await db.execute(select(
        func.count(ForumThread.id),
        func.coalesce(func.sum(case((ForumThread.is_solved == True, 1), else_=0)), 0),
        func.coalesce(func.sum(ForumThread.reply_count), 0),
    ).where(*pub_cond))).one()
    total_threads, solved_threads, total_replies = int(g_row[0] or 0), int(g_row[1] or 0), int(g_row[2] or 0)
    solve_rate = round((solved_threads * 100.0) / total_threads, 1) if total_threads > 0 else 0.0

    stats_by_uid: Dict[int, Dict[str, int]] = {}
    def _b(uid: int) -> Dict[str, int]:
        return stats_by_uid.setdefault(uid, {"thread_count": 0, "reply_count": 0, "solved_count": 0, "likes_received": 0})

    for uid, t_cnt, t_likes in (await db.execute(
        select(ForumThread.user_id, func.count(ForumThread.id), func.coalesce(func.sum(ForumThread.like_count), 0))
        .where(*pub_cond, ForumThread.user_id.is_not(None)).group_by(ForumThread.user_id)
    )).all():
        b = _b(int(uid)); b["thread_count"] += int(t_cnt or 0); b["likes_received"] += int(t_likes or 0)

    for uid, r_cnt, p_likes in (await db.execute(
        select(ForumPost.user_id, func.coalesce(func.sum(case((ForumPost.floor > 1, 1), else_=0)), 0), func.coalesce(func.sum(ForumPost.like_count), 0))
        .join(ForumThread, ForumThread.id == ForumPost.thread_id)
        .where(*pub_cond, ForumPost.status == "approved", ForumPost.is_hidden == False, ForumPost.user_id.is_not(None))
        .group_by(ForumPost.user_id)
    )).all():
        b = _b(int(uid)); b["reply_count"] += int(r_cnt or 0); b["likes_received"] += int(p_likes or 0)

    for uid, s_cnt in (await db.execute(
        select(ForumPost.user_id, func.count(ForumThread.id))
        .join(ForumThread, ForumThread.accepted_post_id == ForumPost.id)
        .where(*pub_cond, ForumThread.is_solved == True, ForumPost.status == "approved", ForumPost.is_hidden == False, ForumPost.user_id.is_not(None))
        .group_by(ForumPost.user_id)
    )).all():
        _b(int(uid))["solved_count"] += int(s_cnt or 0)

    contributors: List[dict] = []
    if stats_by_uid:
        # 严格零 PII 标量白名单查询：仅选 id / username / display_name / avatar_url / role
        u_rows = (await db.execute(
            select(User.id, User.username, User.display_name, User.avatar_url, User.role)
            .where(User.id.in_(list(stats_by_uid.keys())), User.status == "active")
        )).all()
        for uid, uname, dname, avatar, role in u_rows:
            clean_u = (uname or "").strip()
            b = stats_by_uid.get(int(uid))
            if not clean_u or not b:
                continue
            impact = b["thread_count"] * 10 + b["reply_count"] * 4 + b["solved_count"] * 15 + b["likes_received"] * 3
            if impact <= 0:
                continue
            contributors.append({
                "username": clean_u, "nickname": (dname or clean_u).strip(), "avatar": avatar or None, "role": role or None,
                "thread_count": b["thread_count"], "reply_count": b["reply_count"],
                "solved_count": b["solved_count"], "likes_received": b["likes_received"], "impact_score": impact,
            })
    contributors.sort(key=lambda x: (x["impact_score"], x["solved_count"], x["likes_received"], x["thread_count"], x["reply_count"], x["username"]), reverse=True)

    poll_rows = (await db.execute(
        select(ForumThread.id, ForumThread.title, ForumThread.thread_kind, ForumThread.poll_json, ForumThread.reply_count, ForumThread.like_count, ForumThread.is_solved)
        .where(*pub_cond, ForumThread.poll_json.is_not(None), ForumThread.poll_json != "")
    )).all()
    parsed_polls, poll_tids = [], []
    for tid, title, t_kind, poll_raw, r_cnt, l_cnt, is_solved in poll_rows:
        parsed = _parse_poll_json(poll_raw)
        if parsed is not None:
            parsed_polls.append((int(tid), str(title), t_kind, parsed[0], parsed[1], int(r_cnt or 0), int(l_cnt or 0), bool(is_solved)))
            poll_tids.append(int(tid))

    votes_map: Dict[int, Dict[int, int]] = {}
    if poll_tids:
        for tid, oidx, cnt in (await db.execute(
            select(ForumPollVote.thread_id, ForumPollVote.option_index, func.count(ForumPollVote.id))
            .where(ForumPollVote.thread_id.in_(poll_tids)).group_by(ForumPollVote.thread_id, ForumPollVote.option_index)
        )).all():
            votes_map.setdefault(int(tid), {})[int(oidx)] = int(cnt or 0)

    ranked_polls, total_poll_votes = [], 0
    for tid, title, t_kind, question, options, r_cnt, l_cnt, is_solved in parsed_polls:
        oc = votes_map.get(tid, {})
        t_votes = sum(oc.get(i, 0) for i in range(len(options)))
        total_poll_votes += t_votes
        opt_items = [{"index": i, "label": lbl, "votes": oc.get(i, 0), "percent": round((oc.get(i, 0) * 100.0) / t_votes, 1) if t_votes > 0 else 0.0} for i, lbl in enumerate(options)]
        by_v = sorted(opt_items, key=lambda o: (o["votes"], -o["index"]), reverse=True)
        lead, runner = (by_v[0] if len(by_v) >= 1 else None), (by_v[1] if len(by_v) >= 2 else None)
        ranked_polls.append(((t_votes, r_cnt, l_cnt, tid), {
            "thread_id": tid, "title": title, "thread_url": f"/forum/threads/{tid}", "thread_kind": t_kind,
            "question": question, "total_votes": t_votes, "reply_count": r_cnt, "is_solved": is_solved,
            "leading_option": lead["label"] if lead else None, "leading_percent": lead["percent"] if lead else 0.0,
            "runner_up_option": runner["label"] if runner else None, "runner_up_percent": runner["percent"] if runner else 0.0,
            "options": opt_items,
        }))
    ranked_polls.sort(key=lambda pair: pair[0], reverse=True)

    payload = {
        "contributors": contributors[:limit],
        "hot_polls": [pair[1] for pair in ranked_polls[:poll_limit]],
        "summary": {
            "total_threads": total_threads, "solved_threads": solved_threads, "solve_rate": solve_rate,
            "poll_threads": len(parsed_polls), "total_poll_votes": total_poll_votes,
            "total_replies": total_replies, "active_contributors": len(contributors),
        },
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=_FORUM_LEADERBOARD_TTL)
    return build_public_json_response(request, raw_bytes, etag, **_FORUM_PUB_CC)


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

    resp = await fetch_related_threads(db, ref_type=ref_type, ref_id=ref_id, limit=limit)
    raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=60)
    return build_public_json_response(request, raw_bytes, etag, max_age=30, s_maxage=60, swr=120)


@router.get("/threads", response_model=PaginatedResponse[ForumThreadListItem])
async def list_threads(
    request: Request,
    response: Response,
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
            return build_public_json_response(request, hit[0], hit[1], max_age=30, s_maxage=120, swr=300)
    else:
        set_private_no_store(response)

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
        threads, total, hot_scores = await rank_hot_threads(
            db, filters, offset=offset, page_size=page_size
        )
    else:
        query = (
            select(ForumThread)
            .options(
                selectinload(ForumThread.category).noload(ForumCategory.threads),
                selectinload(ForumThread.user).load_only(
                    User.id, User.username, User.display_name, User.avatar_url, User.role
                ),
                noload(ForumThread.posts),
                noload(ForumThread.last_post),
            )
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
        return build_public_json_response(request, raw_bytes, etag, max_age=30, s_maxage=120, swr=300)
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

    actor_hash = _compute_poll_actor_hash(request, current_user)
    poll_resp, mutated = await cast_poll_vote(
        db,
        thread_id=thread_id,
        option_index=payload.option_index,
        actor_hash=actor_hash,
    )
    if mutated:
        await _invalidate_forum_caches()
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
