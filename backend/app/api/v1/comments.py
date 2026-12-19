"""
评论 API
"""

from __future__ import annotations

from typing import List, Dict, Tuple
import hashlib
import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy import case, select, update, func
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload, load_only, noload, selectinload

from ...core.cache import set_private_no_store
from ...core.database import get_db
from ...core.deps import get_current_admin, resolve_optional_user
from ...core.ratelimit import rate_limit
from ...core.redis import cache_delete_pattern
from ...core.security import utc_now_naive
from ...models.admin import Admin  # noqa: F401  # Admin 模型休眠保留（历史数据引用），认证已切 users
from ...models.article import Article
from ...models.comment import Comment, CommentLike, CommentReport
from ...models.hot_topic import HotTopic
from ...models.user import User
from ...schemas.comment import (
    CommentAdminStatsResponse,
    CommentBatchRequest,
    CommentBatchResponse,
    CommentCreate,
    CommentTargetCreate,
    AdminReplyCreate,
    CommentUpdate,
    CommentResponse,
    CommentListResponse,
    CommentPendingResponse,
    CommentReportRequest,
    ReportedCommentResponse,
    CommentReportResponse,
)
from ...services.notification_service import create_notification

router = APIRouter()

# 游客身份的评论也走这个 Bearer 解析（无 token 即访客）
_comment_security = HTTPBearer(auto_error=False)


async def get_comment_author(
    credentials: HTTPAuthorizationCredentials | None = Depends(_comment_security),
    db: AsyncSession = Depends(get_db),
) -> User | None:
    """评论场景的可选登录用户：无 token / token 无效一律按访客处理，不报错。

    2026-09-30 起实现已并入 core.deps.get_optional_user（同一份判定口径，
    避免"接口层已登出、评论还能署名"这类漂移）。
    """
    if credentials is None:
        return None
    return await resolve_optional_user(credentials.credentials, db)


SUPPORTED_COMMENT_TARGETS = {"article", "hotspot"}

_COMMENT_USER_COLUMNS = (
    User.id,
    User.username,
    User.display_name,
    User.avatar_url,
    User.role,
)

# 读路径与非删除写路径统一禁止 Comment.parent / Comment.article 隐式 selectin 级联
_COMMENT_READ_NOLOAD = (
    noload(Comment.parent),
    noload(Comment.article),
)


async def _invalidate_hotspot_caches_if_needed(target_type: str) -> None:
    if (target_type or "").strip().lower() == "hotspot":
        await cache_delete_pattern("hotspots:*")


def generate_default_nickname() -> str:
    """生成默认游客昵称（游客 + 短 UUID）"""
    short_uuid = str(uuid.uuid4())[:8]
    return f"游客_{short_uuid}"


def generate_avatar_url(email: str = None, nickname: str = "") -> str:
    """生成头像 URL（使用 DiceBear API）"""
    seed = email or nickname or "anonymous"
    return f"https://api.dicebear.com/7.x/avataaars/svg?seed={seed}"


def get_user_identifier(request: Request) -> str:
    """获取用户唯一标识（IP + User-Agent 的 hash）"""
    ip = request.client.host if request.client else "unknown"
    ua = request.headers.get("user-agent", "")
    raw = f"{ip}:{ua}"
    return hashlib.md5(raw.encode()).hexdigest()[:32]


def build_comment_tree(comments: List[Comment]) -> List[CommentResponse]:
    """构建评论树（嵌套回复）"""
    comment_dict: Dict[int, CommentResponse] = {}
    root_comments: List[CommentResponse] = []

    # 第一遍：创建所有评论的响应对象
    for comment in comments:
        user = comment.user
        response = CommentResponse(
            id=comment.id,
            article_id=comment.article_id,
            target_type=comment.target_type,
            target_id=comment.target_id,
            parent_id=comment.parent_id,
            nickname=comment.nickname,
            avatar_url=(user.avatar_url if user and user.avatar_url else comment.avatar_url),
            content=comment.content,
            is_admin_reply=comment.is_admin_reply,
            admin_display_name=(
                comment.admin.display_name
                if comment.admin
                else ((user.display_name or user.username) if comment.is_admin_reply and user else None)
            ),
            user_id=comment.user_id,
            username=user.username if user else None,
            user_display_name=(user.display_name or user.username) if user else None,
            user_role=user.role if user else None,
            status=comment.status,
            like_count=comment.like_count,
            is_reported=comment.is_reported,
            edited_at=comment.edited_at,
            created_at=comment.created_at,
            replies=[],
        )
        comment_dict[comment.id] = response

    # 第二遍：构建树结构
    for comment in comments:
        response = comment_dict[comment.id]
        if comment.parent_id and comment.parent_id in comment_dict:
            comment_dict[comment.parent_id].replies.append(response)
        else:
            root_comments.append(response)

    return root_comments


async def _resolve_comment_target(
    db: AsyncSession,
    target_type: str,
    target_id: int,
    require_published: bool = True,
):
    normalized_type = (target_type or "").strip().lower()
    if normalized_type not in SUPPORTED_COMMENT_TARGETS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="不支持的评论目标类型，仅支持 article / hotspot",
        )

    if normalized_type == "article":
        # 仅做标量列投影，彻底杜绝 Article 默认 5 路 selectin 级联加载正文/评论/点赞/图片
        query = select(Article.id, Article.title, Article.author_id).where(Article.id == target_id)
        if require_published:
            query = query.where(Article.status == "published")
        result = await db.execute(query)
        target = result.first()
        if not target:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="文章不存在")
        return normalized_type, target

    query = select(HotTopic.id, HotTopic.title).where(HotTopic.id == target_id)
    if require_published:
        query = query.where(HotTopic.status == "published")
    result = await db.execute(query)
    target = result.first()
    if not target:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="热点不存在")
    return normalized_type, target


async def _recount_article_comment_counts(db: AsyncSession, article_ids: set[int]) -> None:
    """批量重算多篇文章的已通过评论数（1 次 GROUP BY + 1 次 UPDATE，杜绝循环内 N+1）。"""
    ids = sorted({int(aid) for aid in article_ids if aid})
    if not ids:
        return

    rows = (
        await db.execute(
            select(Comment.article_id, func.count(Comment.id))
            .where(Comment.target_type == "article")
            .where(Comment.article_id.in_(ids))
            .where(Comment.status == "approved")
            .group_by(Comment.article_id)
        )
    ).all()
    counts = {int(aid): int(cnt or 0) for aid, cnt in rows if aid is not None}

    if len(ids) == 1:
        aid = ids[0]
        await db.execute(
            update(Article)
            .where(Article.id == aid)
            .values(comment_count=counts.get(aid, 0))
        )
        return

    await db.execute(
        update(Article)
        .where(Article.id.in_(ids))
        .values(
            comment_count=case(
                {aid: counts.get(aid, 0) for aid in ids},
                value=Article.id,
                else_=0,
            )
        )
    )


async def _recount_article_comment_count(db: AsyncSession, article_id: int | None) -> None:
    if not article_id:
        return
    await _recount_article_comment_counts(db, {int(article_id)})


async def _get_target_titles(db: AsyncSession, comments: List[Comment]) -> Dict[Tuple[str, int], str]:
    title_map: Dict[Tuple[str, int], str] = {}

    article_ids = sorted(
        {
            int(cid)
            for c in comments
            if c.target_type == "article"
            for cid in (c.target_id, c.article_id)
            if cid
        }
    )
    hotspot_ids = sorted({int(c.target_id) for c in comments if c.target_type == "hotspot" and c.target_id})

    if article_ids:
        result = await db.execute(select(Article.id, Article.title).where(Article.id.in_(article_ids)))
        for article_id, title in result.all():
            title_map[("article", int(article_id))] = title

    if hotspot_ids:
        result = await db.execute(select(HotTopic.id, HotTopic.title).where(HotTopic.id.in_(hotspot_ids)))
        for hotspot_id, title in result.all():
            title_map[("hotspot", int(hotspot_id))] = title

    return title_map


def _to_pending_response(comment: Comment, title_map: Dict[Tuple[str, int], str]) -> CommentPendingResponse:
    target_title = title_map.get((comment.target_type, comment.target_id))
    if not target_title and comment.article_id:
        target_title = title_map.get(("article", int(comment.article_id)))
    target_title = target_title or "未知目标"

    return CommentPendingResponse(
        id=comment.id,
        article_id=comment.article_id,
        article_title=target_title,  # 兼容旧前端字段
        target_type=comment.target_type,
        target_id=comment.target_id,
        target_title=target_title,
        parent_id=comment.parent_id,
        nickname=comment.nickname,
        email=comment.email,
        avatar_url=comment.avatar_url,
        content=comment.content,
        ip_address=comment.ip_address,
        status=comment.status,
        like_count=comment.like_count,
        report_count=comment.report_count,
        is_reported=comment.is_reported,
        created_at=comment.created_at,
    )


async def _get_target_comments(
    target_type: str,
    target_id: int,
    db: AsyncSession,
) -> CommentListResponse:
    normalized_type, resolved_target = await _resolve_comment_target(db, target_type, target_id, require_published=True)

    result = await db.execute(
        select(Comment)
        .options(
            joinedload(Comment.admin),
            joinedload(Comment.user).load_only(*_COMMENT_USER_COLUMNS),
            *_COMMENT_READ_NOLOAD,
        )
        .where(Comment.target_type == normalized_type)
        .where(Comment.target_id == resolved_target.id)
        .where(Comment.status == "approved")
        .order_by(Comment.created_at.asc())
    )
    comments = result.scalars().all()

    tree = build_comment_tree(list(comments))
    return CommentListResponse(total=len(comments), comments=tree)


async def _create_target_comment(
    target_type: str,
    target_id: int,
    comment_data: CommentCreate,
    request: Request,
    db: AsyncSession,
    author: User | None = None,
) -> CommentResponse:
    normalized_type, resolved_target = await _resolve_comment_target(db, target_type, target_id, require_published=True)

    parent_comment: Comment | None = None
    if comment_data.parent_id:
        result = await db.execute(
            select(Comment)
            .options(*_COMMENT_READ_NOLOAD)
            .where(Comment.id == comment_data.parent_id)
            .where(Comment.target_type == normalized_type)
            .where(Comment.target_id == resolved_target.id)
        )
        parent_comment = result.scalar_one_or_none()
        if not parent_comment:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="父评论不存在",
            )

    if author is not None:
        # 登录用户：身份以资料为准，忽略请求里的昵称/邮箱
        nickname = author.display_name or author.username
        email = author.email
        avatar_url = author.avatar_url or generate_avatar_url(author.username)
        user_id = author.id
    else:
        nickname = comment_data.nickname.strip() if comment_data.nickname else None
        if not nickname:
            nickname = generate_default_nickname()
        email = comment_data.email
        avatar_url = generate_avatar_url(comment_data.email, nickname)
        user_id = None

    article_id = resolved_target.id if normalized_type == "article" else None

    comment = Comment(
        article_id=article_id,
        target_type=normalized_type,
        target_id=resolved_target.id,
        parent_id=comment_data.parent_id,
        nickname=nickname,
        email=email,
        avatar_url=avatar_url,
        content=comment_data.content,
        user_id=user_id,
        status="approved",
        ip_address=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )

    db.add(comment)

    if normalized_type == "article":
        await db.execute(
            update(Article)
            .where(Article.id == article_id)
            .values(comment_count=Article.comment_count + 1)
        )

    # 通知父评论作者与文章作者（跳过本人、去重）
    notified_ids: set[int] = set()
    link = f"/articles/{resolved_target.id}#comments" if normalized_type == "article" else f"/hotspots/{resolved_target.id}#comments"
    if parent_comment is not None and parent_comment.user_id:
        if author is None or parent_comment.user_id != author.id:
            await create_notification(
                db,
                user_id=parent_comment.user_id,
                type="comment_reply",
                title=f"{nickname} 回复了你在《{resolved_target.title}》下的评论",
                snippet=comment_data.content,
                link=link,
                actor=author,
                actor_name=nickname,
                actor_avatar=avatar_url,
                target_type=normalized_type,
                target_id=resolved_target.id,
            )
            notified_ids.add(parent_comment.user_id)

    if normalized_type == "article" and resolved_target.author_id and resolved_target.author_id not in notified_ids:
        if author is None or resolved_target.author_id != author.id:
            await create_notification(
                db,
                user_id=resolved_target.author_id,
                type="comment_reply",
                title=f"{nickname} 评论了你的文章《{resolved_target.title}》",
                snippet=comment_data.content,
                link=link,
                actor=author,
                actor_name=nickname,
                actor_avatar=avatar_url,
                target_type="article",
                target_id=resolved_target.id,
            )

    await db.commit()
    await db.refresh(comment)

    await _invalidate_hotspot_caches_if_needed(normalized_type)

    return CommentResponse(
        id=comment.id,
        article_id=comment.article_id,
        target_type=comment.target_type,
        target_id=comment.target_id,
        parent_id=comment.parent_id,
        nickname=comment.nickname,
        avatar_url=comment.avatar_url,
        content=comment.content,
        is_admin_reply=False,
        user_id=author.id if author else None,
        username=author.username if author else None,
        user_display_name=(author.display_name or author.username) if author else None,
        user_role=author.role if author else None,
        status=comment.status,
        like_count=0,
        is_reported=False,
        edited_at=comment.edited_at,
        created_at=comment.created_at,
        replies=[],
    )


@router.get("", response_model=CommentListResponse)
async def get_comments(
    target_type: str = Query(..., description="评论目标类型：article / hotspot"),
    target_id: int = Query(..., ge=1, description="评论目标 ID"),
    db: AsyncSession = Depends(get_db),
):
    """通用评论查询接口（推荐前端按 target_type / target_id 调用）"""
    return await _get_target_comments(target_type, target_id, db)


@router.post("", response_model=CommentResponse, status_code=status.HTTP_201_CREATED)
async def create_comment_by_target(
    comment_data: CommentTargetCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    author: User | None = Depends(get_comment_author),
    _rl: None = Depends(rate_limit("comment", 5, 60, "ip")),
):
    """通用评论提交接口（支持 article / hotspot；登录用户自动绑定身份）"""
    return await _create_target_comment(comment_data.target_type, comment_data.target_id, comment_data, request, db, author)


@router.get("/target/{target_type}/{target_id}", response_model=CommentListResponse)
async def get_target_comments(
    target_type: str,
    target_id: int,
    db: AsyncSession = Depends(get_db),
):
    """按目标类型获取评论（article / hotspot）"""
    return await _get_target_comments(target_type, target_id, db)


@router.post("/target/{target_type}/{target_id}", response_model=CommentResponse)
async def create_target_comment(
    target_type: str,
    target_id: int,
    comment_data: CommentCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    author: User | None = Depends(get_comment_author),
    _rl: None = Depends(rate_limit("comment", 5, 60, "ip")),
):
    """按目标类型提交评论（article / hotspot；登录用户自动绑定身份）"""
    return await _create_target_comment(target_type, target_id, comment_data, request, db, author)


@router.get("/article/{article_id}", response_model=CommentListResponse)
async def get_article_comments(
    article_id: int,
    db: AsyncSession = Depends(get_db),
):
    """获取文章评论（已审核的）"""
    return await _get_target_comments("article", article_id, db)


@router.post("/article/{article_id}", response_model=CommentResponse)
async def create_comment(
    article_id: int,
    comment_data: CommentCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    author: User | None = Depends(get_comment_author),
    _rl: None = Depends(rate_limit("comment", 5, 60, "ip")),
):
    """提交文章评论（无需审核，直接发布；登录用户自动绑定身份）"""
    return await _create_target_comment("article", article_id, comment_data, request, db, author)


@router.get("/hotspot/{target_id}", response_model=CommentListResponse)
async def get_hotspot_comments(
    target_id: int,
    db: AsyncSession = Depends(get_db),
):
    """获取热点评论（已审核的）"""
    return await _get_target_comments("hotspot", target_id, db)


@router.post("/hotspot/{target_id}", response_model=CommentResponse)
async def create_hotspot_comment(
    target_id: int,
    comment_data: CommentCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    author: User | None = Depends(get_comment_author),
    _rl: None = Depends(rate_limit("comment", 5, 60, "ip")),
):
    """提交热点评论（无需审核，直接发布；登录用户自动绑定身份）"""
    return await _create_target_comment("hotspot", target_id, comment_data, request, db, author)


@router.post("/{comment_id}/like")
async def like_comment(
    comment_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """点赞评论"""
    result = await db.execute(
        select(Comment).options(*_COMMENT_READ_NOLOAD).where(Comment.id == comment_id)
    )
    comment = result.scalar_one_or_none()

    if not comment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="评论不存在")

    user_id = get_user_identifier(request)

    result = await db.execute(
        select(CommentLike.id)
        .where(CommentLike.comment_id == comment_id)
        .where(CommentLike.user_identifier == user_id)
        .limit(1)
    )
    existing_like = result.scalar_one_or_none()

    if existing_like:
        await db.delete(existing_like)
        comment.like_count = max(0, comment.like_count - 1)
        await db.commit()
        return {"message": "已取消点赞", "like_count": comment.like_count, "liked": False}

    like = CommentLike(comment_id=comment_id, user_identifier=user_id)
    db.add(like)
    comment.like_count += 1
    await db.commit()
    return {"message": "点赞成功", "like_count": comment.like_count, "liked": True}


@router.get("/{comment_id}/like-status")
async def get_like_status(
    comment_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """获取点赞状态"""
    user_id = get_user_identifier(request)

    result = await db.execute(
        select(CommentLike.id)
        .where(CommentLike.comment_id == comment_id)
        .where(CommentLike.user_identifier == user_id)
        .limit(1)
    )
    existing_like = result.scalar_one_or_none()

    return {"liked": existing_like is not None}


@router.post("/{comment_id}/report")
async def report_comment(
    comment_id: int,
    report_data: CommentReportRequest,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """举报评论"""
    result = await db.execute(
        select(Comment).options(*_COMMENT_READ_NOLOAD).where(Comment.id == comment_id)
    )
    comment = result.scalar_one_or_none()

    if not comment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="评论不存在")

    user_id = get_user_identifier(request)

    result = await db.execute(
        select(CommentReport)
        .where(CommentReport.comment_id == comment_id)
        .where(CommentReport.reporter_identifier == user_id)
        .order_by(CommentReport.id.desc())
        .limit(1)
    )
    existing = result.scalars().first()

    # 只有 pending（处理中）才算占位；被 dismiss_report 置为 processed 的那条已结案，
    # 不该再永久堵死该用户。
    if existing and existing.status == "pending":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="您已经举报过该评论")

    if existing:
        # 就地复活旧记录：comment_reports 上有 uq_comment_report(comment_id, reporter_identifier)
        # 唯一约束，旧行不删就再插一行会直接 IntegrityError 500。
        existing.reason = report_data.reason
        existing.description = report_data.description
        existing.status = "pending"
    else:
        report = CommentReport(
            comment_id=comment_id,
            reporter_identifier=user_id,
            reason=report_data.reason,
            description=report_data.description,
            status="pending",
        )
        db.add(report)

    comment.report_count += 1
    comment.is_reported = True

    await db.commit()

    return {"message": "举报成功，我们会尽快处理"}


# ========== 管理员接口 ==========

@router.get("/admin/stats", response_model=CommentAdminStatsResponse)
async def get_comments_admin_stats(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """管理员评论统计摘要（无缓存）"""
    set_private_no_store(response)

    agg = (
        await db.execute(
            select(
                func.count(Comment.id),
                func.sum(case((Comment.status == "approved", 1), else_=0)),
                func.sum(case((Comment.status == "pending", 1), else_=0)),
                func.sum(case((Comment.is_reported == True, 1), else_=0)),
            )
        )
    ).one()

    return CommentAdminStatsResponse(
        total=int(agg[0] or 0),
        approved=int(agg[1] or 0),
        pending=int(agg[2] or 0),
        reported=int(agg[3] or 0),
    )


@router.post("/admin/batch", response_model=CommentBatchResponse)
async def batch_comments_action(
    payload: CommentBatchRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """管理员批量治理评论（通过 / 删除 / 驳回举报）"""
    set_private_no_store(response)

    unique_ids = list(dict.fromkeys(int(i) for i in payload.ids if int(i) > 0))
    if not unique_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="ids 不能为空")

    query = select(Comment).where(Comment.id.in_(unique_ids))
    if payload.action == "delete":
        query = query.options(selectinload(Comment.replies))
    else:
        query = query.options(*_COMMENT_READ_NOLOAD)
    rows = (await db.execute(query)).scalars().all()
    by_id = {int(c.id): c for c in rows}
    affected_ids = [i for i in unique_ids if i in by_id]
    not_found_ids = [i for i in unique_ids if i not in by_id]

    touched_article_ids: set[int] = set()
    touched_hotspot = False

    if affected_ids:
        if payload.action == "approve":
            for cid in affected_ids:
                c = by_id[cid]
                c.status = "approved"
                if c.target_type == "article" and c.article_id:
                    touched_article_ids.add(int(c.article_id))
                elif c.target_type == "hotspot":
                    touched_hotspot = True
            await db.commit()
        elif payload.action == "dismiss_reports":
            await db.execute(
                update(CommentReport)
                .where(CommentReport.comment_id.in_(affected_ids))
                .values(status="processed")
            )
            for cid in affected_ids:
                c = by_id[cid]
                c.is_reported = False
                c.report_count = 0
            await db.commit()
        elif payload.action == "delete":
            for cid in affected_ids:
                c = by_id[cid]
                if c.target_type == "article" and c.article_id:
                    touched_article_ids.add(int(c.article_id))
                elif c.target_type == "hotspot":
                    touched_hotspot = True
                await db.delete(c)
            await db.commit()

        if touched_article_ids:
            await _recount_article_comment_counts(db, touched_article_ids)
            await db.commit()

        if touched_hotspot:
            await _invalidate_hotspot_caches_if_needed("hotspot")

    labels = {
        "approve": "审核通过",
        "delete": "删除",
        "dismiss_reports": "驳回举报",
    }
    return CommentBatchResponse(
        action=payload.action,
        affected=len(affected_ids),
        affected_ids=affected_ids,
        not_found_ids=not_found_ids,
        message=f"已批量{labels.get(payload.action, payload.action)} {len(affected_ids)} 条评论",
    )


@router.get("/pending", response_model=List[CommentPendingResponse])
async def get_pending_comments(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """获取待审核评论（管理员）"""
    result = await db.execute(
        select(Comment)
        .options(*_COMMENT_READ_NOLOAD)
        .where(Comment.status == "pending")
        .order_by(Comment.created_at.desc())
    )
    comments = result.scalars().all()
    title_map = await _get_target_titles(db, list(comments))

    return [_to_pending_response(c, title_map) for c in comments]


@router.get("/reported", response_model=List[ReportedCommentResponse])
async def get_reported_comments(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """获取被举报的评论（管理员）"""
    result = await db.execute(
        select(Comment)
        .options(selectinload(Comment.reports), *_COMMENT_READ_NOLOAD)
        .where(Comment.is_reported == True)
        .order_by(Comment.created_at.desc())
    )
    comments = result.scalars().all()
    title_map = await _get_target_titles(db, list(comments))

    return [
        ReportedCommentResponse(
            comment=_to_pending_response(c, title_map),
            reports=[
                CommentReportResponse(
                    id=r.id,
                    comment_id=r.comment_id,
                    reason=r.reason,
                    description=r.description,
                    status=r.status,
                    created_at=r.created_at,
                )
                for r in c.reports
            ],
        )
        for c in comments
    ]


@router.get("/approved", response_model=List[CommentPendingResponse])
async def get_approved_comments(
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """获取已通过评论（管理员）"""
    result = await db.execute(
        select(Comment)
        .options(*_COMMENT_READ_NOLOAD)
        .where(Comment.status == "approved")
        .order_by(Comment.created_at.desc())
    )
    comments = result.scalars().all()
    title_map = await _get_target_titles(db, list(comments))

    return [_to_pending_response(c, title_map) for c in comments]


@router.put("/{comment_id}/approve")
async def approve_comment(
    comment_id: int,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """审核通过评论（管理员）"""
    result = await db.execute(
        select(Comment).options(*_COMMENT_READ_NOLOAD).where(Comment.id == comment_id)
    )
    comment = result.scalar_one_or_none()

    if not comment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="评论不存在")

    comment.status = "approved"
    await db.commit()

    # 审核通过会改变 approved 集合，必须重算文章评论数（与删除路径同一入口，避免计数只增不减）
    if comment.target_type == "article":
        await _recount_article_comment_count(db, comment.article_id)
        await db.commit()

    await _invalidate_hotspot_caches_if_needed(comment.target_type)

    return {"message": "审核通过"}


@router.put("/{comment_id}/reject")
async def reject_comment(
    comment_id: int,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """拒绝评论（管理员）"""
    result = await db.execute(
        select(Comment).options(*_COMMENT_READ_NOLOAD).where(Comment.id == comment_id)
    )
    comment = result.scalar_one_or_none()

    if not comment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="评论不存在")

    comment.status = "rejected"
    await db.commit()

    # 拒绝同样改变 approved 集合，重算口径与删除路径保持一致
    if comment.target_type == "article":
        await _recount_article_comment_count(db, comment.article_id)
        await db.commit()

    await _invalidate_hotspot_caches_if_needed(comment.target_type)

    return {"message": "已拒绝"}


@router.put("/{comment_id}/dismiss-report")
async def dismiss_report(
    comment_id: int,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """驳回举报（举报无效，保留评论）"""
    result = await db.execute(
        select(Comment).options(*_COMMENT_READ_NOLOAD).where(Comment.id == comment_id)
    )
    comment = result.scalar_one_or_none()

    if not comment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="评论不存在")

    await db.execute(
        update(CommentReport)
        .where(CommentReport.comment_id == comment_id)
        .values(status="processed")
    )

    comment.is_reported = False
    comment.report_count = 0

    await db.commit()

    return {"message": "举报已驳回，评论保留"}


@router.put("/{comment_id}/confirm-report")
async def confirm_report(
    comment_id: int,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """确认举报有效（删除评论及其回复）"""
    result = await db.execute(
        select(Comment)
        .options(selectinload(Comment.replies))
        .where(Comment.id == comment_id)
    )
    comment = result.scalar_one_or_none()

    if not comment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="评论不存在")

    article_id = comment.article_id
    target_type = comment.target_type
    await db.delete(comment)
    await db.commit()

    if target_type == "article":
        await _recount_article_comment_count(db, article_id)
        await db.commit()

    await _invalidate_hotspot_caches_if_needed(target_type)

    return {"message": "举报确认，评论已删除"}


@router.put("/{comment_id}", response_model=CommentResponse)
async def update_comment(
    comment_id: int,
    data: CommentUpdate,
    db: AsyncSession = Depends(get_db),
    author: User | None = Depends(get_comment_author),
):
    """编辑评论（管理员可改任意；普通用户只能改自己发的）"""
    if author is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="请先登录")

    result = await db.execute(
        select(Comment)
        .options(
            joinedload(Comment.admin),
            joinedload(Comment.user).load_only(*_COMMENT_USER_COLUMNS),
            *_COMMENT_READ_NOLOAD,
        )
        .where(Comment.id == comment_id)
    )
    comment = result.scalar_one_or_none()
    if not comment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="评论不存在")

    if not author.is_admin_role and comment.user_id != author.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="只能编辑自己的评论")

    new_content = data.content.strip()
    if not new_content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="评论内容不能为空")

    user = comment.user
    admin_rel = comment.admin

    comment.content = new_content
    comment.edited_at = utc_now_naive()
    await db.commit()
    await db.refresh(comment)
    await _invalidate_hotspot_caches_if_needed(comment.target_type)

    resolved_admin_display = (
        admin_rel.display_name
        if admin_rel
        else ((user.display_name or user.username) if comment.is_admin_reply and user else None)
    )

    return CommentResponse(
        id=comment.id,
        article_id=comment.article_id,
        target_type=comment.target_type,
        target_id=comment.target_id,
        parent_id=comment.parent_id,
        nickname=comment.nickname,
        avatar_url=(user.avatar_url if user and user.avatar_url else comment.avatar_url),
        content=comment.content,
        is_admin_reply=comment.is_admin_reply,
        admin_display_name=resolved_admin_display,
        user_id=comment.user_id,
        username=user.username if user else None,
        user_display_name=(user.display_name or user.username) if user else None,
        user_role=user.role if user else None,
        status=comment.status,
        like_count=comment.like_count,
        is_reported=comment.is_reported,
        edited_at=comment.edited_at,
        created_at=comment.created_at,
        replies=[],
    )


@router.delete("/{comment_id}")
async def delete_comment(
    comment_id: int,
    db: AsyncSession = Depends(get_db),
    author: User | None = Depends(get_comment_author),
):
    """删除评论（管理员可删任意；普通用户只能删自己发的）"""
    if author is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="请先登录")

    result = await db.execute(select(Comment).where(Comment.id == comment_id))
    comment = result.scalar_one_or_none()

    if not comment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="评论不存在")

    if not author.is_admin_role and comment.user_id != author.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="只能删除自己的评论")

    article_id = comment.article_id
    target_type = comment.target_type
    await db.delete(comment)
    await db.commit()

    if target_type == "article":
        await _recount_article_comment_count(db, article_id)
        await db.commit()

    await _invalidate_hotspot_caches_if_needed(target_type)

    return {"message": "删除成功"}


@router.post("/{comment_id}/reply", response_model=CommentResponse)
async def admin_reply_comment(
    comment_id: int,
    reply_data: AdminReplyCreate,
    db: AsyncSession = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """管理员回复评论"""
    result = await db.execute(
        select(Comment).options(*_COMMENT_READ_NOLOAD).where(Comment.id == comment_id)
    )
    parent_comment = result.scalar_one_or_none()

    if not parent_comment:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="评论不存在")

    admin_name = admin.display_name or admin.username
    admin_avatar = admin.avatar_url or generate_avatar_url(admin.username)
    clean_content = reply_data.content.strip()
    if not clean_content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="回复内容不能为空")

    reply = Comment(
        article_id=parent_comment.article_id,
        target_type=parent_comment.target_type,
        target_id=parent_comment.target_id,
        parent_id=comment_id,
        nickname=admin_name,
        avatar_url=admin_avatar,
        content=clean_content,
        is_admin_reply=True,
        admin_id=admin.id,
        user_id=admin.id,
        status="approved",
    )

    db.add(reply)

    if parent_comment.target_type == "article" and reply.article_id:
        await db.execute(
            update(Article)
            .where(Article.id == reply.article_id)
            .values(comment_count=Article.comment_count + 1)
        )

    if parent_comment.user_id and parent_comment.user_id != admin.id:
        target_title_map = await _get_target_titles(db, [parent_comment])
        target_title = target_title_map.get((parent_comment.target_type, parent_comment.target_id)) or "内容"
        link = (
            f"/articles/{parent_comment.target_id}#comments"
            if parent_comment.target_type == "article"
            else f"/hotspots/{parent_comment.target_id}#comments"
        )
        await create_notification(
            db,
            user_id=parent_comment.user_id,
            type="comment_reply",
            title=f"{admin_name} 回复了你在《{target_title}》下的评论",
            snippet=clean_content,
            link=link,
            actor=admin,
            actor_name=admin_name,
            actor_avatar=admin_avatar,
            target_type=parent_comment.target_type,
            target_id=parent_comment.target_id,
        )

    await db.commit()
    await db.refresh(reply)

    await _invalidate_hotspot_caches_if_needed(reply.target_type)

    return CommentResponse(
        id=reply.id,
        article_id=reply.article_id,
        target_type=reply.target_type,
        target_id=reply.target_id,
        parent_id=reply.parent_id,
        nickname=reply.nickname,
        avatar_url=reply.avatar_url,
        content=reply.content,
        is_admin_reply=True,
        admin_display_name=admin_name,
        user_id=admin.id,
        username=admin.username,
        user_display_name=admin_name,
        user_role=admin.role,
        status=reply.status,
        like_count=0,
        is_reported=False,
        edited_at=reply.edited_at,
        created_at=reply.created_at,
        replies=[],
    )
