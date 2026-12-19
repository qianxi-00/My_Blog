"""
Prompt API
"""

import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import joinedload, load_only, noload, selectinload

from ...core.cache import build_public_json_response, set_private_no_store
from ...core.database import get_db
from ...core.deps import get_current_admin, get_current_user, get_optional_user
from ...core.ratelimit import rate_limit
from ...core.redis import (
    CacheKeys,
    cache_delete,
    cache_delete_pattern,
    cache_get_bytes,
    cache_set_bytes,
)
from ...models.admin import Admin
from ...models.prompt import Prompt
from ...models.user import User
from ...schemas.prompt import (
    AdminPromptResponse,
    PromptAdminStatsResponse,
    PromptBatchRequest,
    PromptBatchResponse,
    PromptCategoryFacet,
    PromptCreate,
    PromptListResponse,
    PromptResponse,
    PromptUpdate,
    PromptUserSubmit,
)
from ...schemas.common import PaginatedResponse
from ...services.cache_purge import purge_prompts, schedule_purge
from ...services.notification_service import create_notification

router = APIRouter()

PROMPT_PUBLIC_MAX_AGE = 30
PROMPT_PUBLIC_S_MAXAGE = 180
PROMPT_PUBLIC_SWR = 300
PROMPT_LIST_CACHE_TTL = 120
PROMPT_DETAIL_CACHE_TTL = 180

def _prompt_list_options():
    """延迟构建 Prompt 列表列投影与关联选项，避免模块导入期提前触发 SQLAlchemy mapper 配置。"""
    return (
        load_only(
            Prompt.id,
            Prompt.title,
            Prompt.description,
            Prompt.content,
            Prompt.category,
            Prompt.use_count,
            Prompt.like_count,
            Prompt.created_at,
        ),
        noload(Prompt.author),
    )


def _prompt_author_options():
    """延迟构建 Prompt 详情作者单次 joinedload 选项（仅取公开展示字段）。"""
    return (
        joinedload(Prompt.author).load_only(
            User.id,
            User.username,
            User.display_name,
        ),
    )

_PROMPT_CODE_SEGMENT_RE = re.compile(r"(```[\s\S]*?```|`[^`\r\n]+`)")
_UNESCAPED_CRLF_RE = re.compile(r"(?<!\\)\\r\\n")
_UNESCAPED_LF_RE = re.compile(r"(?<!\\)\\n")
_UNESCAPED_CR_RE = re.compile(r"(?<!\\)\\r")


def _unescape_prose_newlines(text: str) -> str:
    text = _UNESCAPED_CRLF_RE.sub("\n", text)
    text = _UNESCAPED_LF_RE.sub("\n", text)
    text = _UNESCAPED_CR_RE.sub("\n", text)
    return text


def _normalize_prompt_text(value: Optional[str]) -> Optional[str]:
    """安全归一化库内双重转义的字面量 \\n / \\r\\n，同时保护代码块与行内代码中的合法转义。"""
    if not value or ("\\n" not in value and "\\r" not in value):
        return value
    if "\n" not in value and "\r" not in value:
        return _unescape_prose_newlines(value)
    parts = _PROMPT_CODE_SEGMENT_RE.split(value)
    for i in range(0, len(parts), 2):
        if "\\n" in parts[i] or "\\r" in parts[i]:
            parts[i] = _unescape_prose_newlines(parts[i])
    return "".join(parts)


def _to_prompt_list_response(prompt: Prompt) -> PromptListResponse:
    item = PromptListResponse.model_validate(prompt)
    item.description = _normalize_prompt_text(item.description)
    item.content = _normalize_prompt_text(item.content) or ""
    return item


def _to_prompt_response(prompt: Prompt) -> PromptResponse:
    item = PromptResponse.model_validate(prompt)
    item.description = _normalize_prompt_text(item.description)
    item.content = _normalize_prompt_text(item.content) or ""
    return item


async def _invalidate_prompt_caches(prompt_id: Optional[int] = None) -> None:
    await cache_delete_pattern("prompts:*")
    await cache_delete_pattern("search:*")
    await cache_delete(CacheKeys.STATS_PUBLIC_OVERVIEW)
    if prompt_id is not None:
        await cache_delete(CacheKeys.prompt_detail(prompt_id))


def _schedule_prompt_sag2_sync(prompt_id: int) -> None:
    try:
        from ...services.sag2.sync_hook import schedule_sag2_sync

        schedule_sag2_sync("prompt", int(prompt_id))
    except Exception:
        pass


def _coze_source_clause():
    return or_(
        func.lower(func.coalesce(Prompt.submitted_by, "")).like("%coze%"),
        func.coalesce(Prompt.submitted_by, "").like("%扣子%"),
        func.lower(func.coalesce(Prompt.description, "")).like("%coze%"),
        func.coalesce(Prompt.description, "").like("%扣子%"),
    )


def _infer_prompt_source(prompt: Prompt) -> str:
    sub = (prompt.submitted_by or "").lower()
    desc = (prompt.description or "").lower()
    if "coze" in sub or "扣子" in sub or "coze" in desc or "扣子" in desc:
        return "coze"
    author = getattr(prompt, "author", None)
    if author is not None and getattr(author, "role", None) in ("admin", "super_admin"):
        return "admin"
    if prompt.author_id is None and prompt.submitted_by:
        return "import"
    if prompt.author_id is not None or prompt.submitted_by:
        return "user"
    return "admin"


def _to_admin_prompt_response(prompt: Prompt) -> AdminPromptResponse:
    base = _to_prompt_response(prompt).model_dump()
    return AdminPromptResponse(
        **base,
        source=_infer_prompt_source(prompt),
        usage_count=int(prompt.use_count or 0),
    )


@router.get("", response_model=PaginatedResponse[PromptListResponse])
async def get_prompts(
    request: Request,
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=100),
    category: Optional[str] = None,
    search: Optional[str] = Query(None, description="搜索关键字（标题/描述/内容）"),
    sort: Literal["popular", "latest", "likes"] = Query("popular", description="排序方式: popular / latest / likes"),
    db: AsyncSession = Depends(get_db),
):
    """
    获取 Prompt 列表（仅已审核，支持搜索与排序；公开列表走 LocalVersionedBytesCache + 弱 ETag 304）
    """
    norm_search = (search or "").strip()
    norm_cat = (category or "").strip() or None
    if norm_cat and norm_cat.lower() == "all":
        norm_cat = None

    cache_key: Optional[str] = None
    if not norm_search:
        cache_key = CacheKeys.prompts_list(
            page=page,
            page_size=page_size,
            category=norm_cat,
            sort=sort,
        )
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(
                request,
                hit[0],
                hit[1],
                max_age=PROMPT_PUBLIC_MAX_AGE,
                s_maxage=PROMPT_PUBLIC_S_MAXAGE,
                swr=PROMPT_PUBLIC_SWR,
            )

    conditions = [Prompt.status == "approved"]
    if norm_cat:
        conditions.append(Prompt.category == norm_cat)
    if norm_search:
        like = f"%{norm_search}%"
        conditions.append(
            or_(
                Prompt.title.ilike(like),
                func.coalesce(Prompt.description, "").ilike(like),
                Prompt.content.ilike(like),
            )
        )

    total = (await db.execute(select(func.count(Prompt.id)).where(*conditions))).scalar() or 0

    if int(total) == 0:
        prompts = []
    else:
        if sort == "latest":
            order_cols = (Prompt.created_at.desc(), Prompt.id.desc())
        elif sort == "likes":
            order_cols = (Prompt.like_count.desc(), Prompt.use_count.desc(), Prompt.created_at.desc(), Prompt.id.desc())
        else:
            order_cols = (Prompt.use_count.desc(), Prompt.created_at.desc(), Prompt.id.desc())

        offset = (page - 1) * page_size
        result = await db.execute(
            select(Prompt)
            .options(*_prompt_list_options())
            .where(*conditions)
            .order_by(*order_cols)
            .offset(offset)
            .limit(page_size)
        )
        prompts = result.scalars().all()

    resp = PaginatedResponse(
        data=[_to_prompt_list_response(p) for p in prompts],
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=(int(total) + page_size - 1) // page_size,
    )
    if cache_key is not None:
        raw_bytes, etag = await cache_set_bytes(
            cache_key,
            resp.model_dump(mode="json"),
            ttl=PROMPT_LIST_CACHE_TTL,
        )
        return build_public_json_response(
            request,
            raw_bytes,
            etag,
            max_age=PROMPT_PUBLIC_MAX_AGE,
            s_maxage=PROMPT_PUBLIC_S_MAXAGE,
            swr=PROMPT_PUBLIC_SWR,
        )
    return resp


@router.get("/public-stats")
async def get_public_prompts_stats(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """公开 Prompt 聚合统计（仅已审核，120s 公共缓存）。"""
    cache_key = "prompts:public_stats"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1], max_age=120, s_maxage=300, swr=600)

    agg = (
        await db.execute(
            select(
                func.count(Prompt.id),
                func.coalesce(func.sum(Prompt.use_count), 0),
                func.coalesce(func.sum(Prompt.like_count), 0),
            ).where(Prompt.status == "approved")
        )
    ).one()

    cat_rows = (
        await db.execute(
            select(Prompt.category, func.count(Prompt.id))
            .where(Prompt.status == "approved")
            .group_by(Prompt.category)
            .order_by(func.count(Prompt.id).desc(), Prompt.category.asc())
        )
    ).all()

    payload = {
        "total": int(agg[0] or 0),
        "total_uses": int(agg[1] or 0),
        "total_likes": int(agg[2] or 0),
        "categories": [
            {"name": str(name), "count": int(cnt or 0)}
            for name, cnt in cat_rows
            if name
        ],
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=120)
    return build_public_json_response(request, raw_bytes, etag, max_age=120, s_maxage=300, swr=600)


@router.get("/admin/list", response_model=PaginatedResponse[AdminPromptResponse])
async def get_admin_prompts_list(
    response: Response,
    status_filter: Optional[str] = Query("all", alias="status", description="all/approved/pending/rejected"),
    category: Optional[str] = Query(None),
    source: Optional[str] = Query("all", description="all/coze/admin/user/import"),
    search: Optional[str] = Query(None),
    sort: str = Query("latest", description="latest/popular/likes"),
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    """管理员专用 Prompt 列表（无缓存，支持全状态/分类/来源/搜索/排序）"""
    set_private_no_store(response)

    conditions = []
    norm_status = (status_filter or "all").strip().lower()
    if norm_status in ("approved", "pending", "rejected"):
        conditions.append(Prompt.status == norm_status)

    norm_cat = (category or "").strip()
    if norm_cat and norm_cat.lower() != "all":
        conditions.append(Prompt.category == norm_cat)

    norm_source = (source or "all").strip().lower()
    if norm_source in ("coze", "admin", "user", "import"):
        is_coze = _coze_source_clause()
        if norm_source == "coze":
            conditions.append(is_coze)
        elif norm_source == "import":
            conditions.append(
                and_(
                    ~is_coze,
                    Prompt.author_id.is_(None),
                    Prompt.submitted_by.is_not(None),
                    func.trim(Prompt.submitted_by) != "",
                )
            )
        elif norm_source == "admin":
            conditions.append(
                and_(
                    ~is_coze,
                    or_(
                        and_(
                            Prompt.author_id.is_(None),
                            or_(Prompt.submitted_by.is_(None), func.trim(Prompt.submitted_by) == ""),
                        ),
                        Prompt.author.has(User.role.in_(("admin", "super_admin"))),
                    ),
                )
            )
        elif norm_source == "user":
            conditions.append(
                and_(
                    ~is_coze,
                    Prompt.author_id.is_not(None),
                    ~Prompt.author.has(User.role.in_(("admin", "super_admin"))),
                )
            )

    norm_search = (search or "").strip()
    if norm_search:
        like = f"%{norm_search}%"
        conditions.append(
            or_(
                Prompt.title.ilike(like),
                Prompt.description.ilike(like),
                Prompt.content.ilike(like),
                Prompt.submitted_by.ilike(like),
            )
        )

    total = (
        await db.execute(select(func.count(Prompt.id)).where(*conditions))
    ).scalar() or 0

    norm_sort = (sort or "latest").strip().lower()
    if norm_sort == "popular":
        order_cols = (Prompt.use_count.desc(), Prompt.created_at.desc(), Prompt.id.desc())
    elif norm_sort == "likes":
        order_cols = (Prompt.like_count.desc(), Prompt.created_at.desc(), Prompt.id.desc())
    else:
        order_cols = (Prompt.created_at.desc(), Prompt.id.desc())

    offset = (page - 1) * page_size
    rows = (
        await db.execute(
            select(Prompt)
            .options(selectinload(Prompt.author))
            .where(*conditions)
            .order_by(*order_cols)
            .offset(offset)
            .limit(page_size)
        )
    ).scalars().all()

    return PaginatedResponse(
        data=[_to_admin_prompt_response(p) for p in rows],
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=(int(total) + page_size - 1) // page_size,
    )


@router.get("/admin/stats", response_model=PromptAdminStatsResponse)
async def get_admin_prompts_stats(
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    """管理员 Prompt 统计摘要（无缓存）"""
    set_private_no_store(response)

    is_coze = _coze_source_clause()

    agg = (
        await db.execute(
            select(
                func.count(Prompt.id),
                func.sum(case((Prompt.status == "approved", 1), else_=0)),
                func.sum(case((Prompt.status == "pending", 1), else_=0)),
                func.sum(case((Prompt.status == "rejected", 1), else_=0)),
                func.sum(case((is_coze, 1), else_=0)),
                func.coalesce(func.sum(Prompt.use_count), 0),
                func.coalesce(func.sum(Prompt.like_count), 0),
            )
        )
    ).one()

    cat_rows = (
        await db.execute(
            select(Prompt.category, func.count(Prompt.id))
            .group_by(Prompt.category)
            .order_by(func.count(Prompt.id).desc(), Prompt.category.asc())
        )
    ).all()

    return PromptAdminStatsResponse(
        total=int(agg[0] or 0),
        approved=int(agg[1] or 0),
        pending=int(agg[2] or 0),
        rejected=int(agg[3] or 0),
        coze_synced=int(agg[4] or 0),
        total_usage=int(agg[5] or 0),
        total_likes=int(agg[6] or 0),
        categories=[
            PromptCategoryFacet(name=str(name), count=int(cnt or 0))
            for name, cnt in cat_rows
            if name
        ],
    )


@router.post("/admin/batch", response_model=PromptBatchResponse)
async def batch_prompts_action(
    payload: PromptBatchRequest,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin),
):
    """管理员批量处理 Prompt（通过 / 驳回 / 删除）"""
    set_private_no_store(response)

    unique_ids = list(dict.fromkeys(int(i) for i in payload.ids if int(i) > 0))
    if not unique_ids:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="ids 不能为空")

    rows = (
        await db.execute(select(Prompt).where(Prompt.id.in_(unique_ids)))
    ).scalars().all()
    by_id = {int(p.id): p for p in rows}
    affected_ids = [i for i in unique_ids if i in by_id]
    not_found_ids = [i for i in unique_ids if i not in by_id]

    if affected_ids:
        if payload.action == "approve":
            for pid in affected_ids:
                p = by_id[pid]
                p.status = "approved"
                if p.author_id:
                    await create_notification(
                        db,
                        user_id=p.author_id,
                        type="prompt_review",
                        title=f"你提交的提示词「{p.title}」已审核通过",
                        snippet=p.description or (p.content[:120] if p.content else None),
                        link=f"/prompts/{p.id}",
                        actor=admin,
                        target_type="prompt",
                        target_id=p.id,
                    )
        elif payload.action == "reject":
            for pid in affected_ids:
                p = by_id[pid]
                p.status = "rejected"
                if p.author_id:
                    await create_notification(
                        db,
                        user_id=p.author_id,
                        type="prompt_review",
                        title=f"你提交的提示词「{p.title}」未通过审核",
                        snippet="可在用户中心重新编辑并等待审核或查看说明",
                        link="/user",
                        actor=admin,
                        target_type="prompt",
                        target_id=p.id,
                    )
        elif payload.action == "delete":
            for pid in affected_ids:
                await db.delete(by_id[pid])

        await db.commit()
        for pid in affected_ids:
            await _invalidate_prompt_caches(pid)
            _schedule_prompt_sag2_sync(pid)
        schedule_purge(purge_prompts())

    labels = {"approve": "审核通过", "reject": "驳回", "delete": "删除"}
    return PromptBatchResponse(
        action=payload.action,
        affected=len(affected_ids),
        affected_ids=affected_ids,
        not_found_ids=not_found_ids,
        message=f"已批量{labels.get(payload.action, payload.action)} {len(affected_ids)} 条 Prompt",
    )


@router.get("/pending", response_model=PaginatedResponse[PromptResponse])
async def get_pending_prompts(
    response: Response,
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=50),
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    获取待审核 Prompt（管理员）
    """
    set_private_no_store(response)
    total = (await db.execute(
        select(func.count(Prompt.id)).where(Prompt.status == "pending")
    )).scalar() or 0

    offset = (page - 1) * page_size
    query = (
        select(Prompt)
        .options(selectinload(Prompt.author))
        .where(Prompt.status == "pending")
        .order_by(Prompt.created_at.desc())
        .offset(offset)
        .limit(page_size)
    )

    result = await db.execute(query)
    prompts = result.scalars().all()

    return PaginatedResponse(
        data=[_to_prompt_response(p) for p in prompts],
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=(int(total) + page_size - 1) // page_size
    )


@router.get("/{prompt_id}", response_model=PromptResponse)
async def get_prompt(
    prompt_id: int,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
    current_user: User | None = Depends(get_optional_user),
):
    """
    获取 Prompt 详情

    2026-09-30 修复：原先这里零 status 过滤，匿名遍历 id 即可读到 pending/rejected
    的提示词全文（列表端点是有 status=="approved" 过滤的）。现在未登录用户与普通用户
    只能读已通过审核的；管理员可读全部。
    """
    is_admin = current_user is not None and current_user.role in ("admin", "super_admin")
    cache_key: Optional[str] = None
    if is_admin:
        set_private_no_store(response)
    else:
        cache_key = CacheKeys.prompt_detail(prompt_id)
        hit = await cache_get_bytes(cache_key)
        if hit is not None:
            return build_public_json_response(
                request,
                hit[0],
                hit[1],
                max_age=PROMPT_PUBLIC_MAX_AGE,
                s_maxage=PROMPT_PUBLIC_S_MAXAGE,
                swr=PROMPT_PUBLIC_SWR,
            )

    conditions = [Prompt.id == prompt_id]
    if not is_admin:
        conditions.append(Prompt.status == "approved")

    result = await db.execute(
        select(Prompt)
        .options(*_prompt_author_options())
        .where(*conditions)
    )
    prompt = result.scalar_one_or_none()

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 不存在"
        )

    resp = _to_prompt_response(prompt)
    if cache_key:
        raw_bytes, etag = await cache_set_bytes(
            cache_key,
            resp.model_dump(mode="json"),
            ttl=PROMPT_DETAIL_CACHE_TTL,
        )
        return build_public_json_response(
            request,
            raw_bytes,
            etag,
            max_age=PROMPT_PUBLIC_MAX_AGE,
            s_maxage=PROMPT_PUBLIC_S_MAXAGE,
            swr=PROMPT_PUBLIC_SWR,
        )
    return resp


@router.post("", response_model=PromptResponse)
async def create_prompt(
    prompt_data: PromptCreate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    创建 Prompt（管理员，直接发布）
    """
    set_private_no_store(response)
    prompt = Prompt(
        title=prompt_data.title,
        description=prompt_data.description,
        content=prompt_data.content,
        category=prompt_data.category,
        author_id=admin.id,
        status="approved"
    )

    db.add(prompt)
    await db.commit()
    await db.refresh(prompt)

    result = await db.execute(
        select(Prompt)
        .options(selectinload(Prompt.author))
        .where(Prompt.id == prompt.id)
    )
    prompt = result.scalar_one()

    await _invalidate_prompt_caches(prompt.id)
    _schedule_prompt_sag2_sync(prompt.id)
    schedule_purge(purge_prompts(prompt.id))
    return PromptResponse.model_validate(prompt)


@router.post("/submit", response_model=PromptResponse,
             dependencies=[Depends(rate_limit("prompt_submit", limit=3, window_seconds=86400, key_scope="user"))])
async def submit_prompt(
    prompt_data: PromptUserSubmit,
    response: Response,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    提交 Prompt（2026-09-26 二期：必须登录，绑定账号 + 3 次/天；进审核队列）。
    管理员与用户本人后续在「我的提示词」/ 审核队列里处置。
    """
    set_private_no_store(response)
    prompt = Prompt(
        title=prompt_data.title,
        description=prompt_data.description,
        content=prompt_data.content,
        category=prompt_data.category,
        author_id=user.id,
        submitted_by=user.display_name or user.username,
        status="pending"
    )

    db.add(prompt)
    await db.commit()
    await db.refresh(prompt)

    return PromptResponse.model_validate(prompt)


@router.put("/{prompt_id}", response_model=PromptResponse)
async def update_prompt(
    prompt_id: int,
    prompt_data: PromptUpdate,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    更新 Prompt（作者或超级管理员）
    """
    set_private_no_store(response)
    result = await db.execute(
        select(Prompt)
        .options(selectinload(Prompt.author))
        .where(Prompt.id == prompt_id)
    )
    prompt = result.scalar_one_or_none()

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 不存在"
        )

    if admin.role != "super_admin" and prompt.author_id != admin.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="权限不足"
        )

    update_data = prompt_data.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(prompt, field, value)

    await db.commit()
    await db.refresh(prompt)

    await _invalidate_prompt_caches(prompt.id)
    _schedule_prompt_sag2_sync(prompt.id)
    schedule_purge(purge_prompts(prompt.id))
    return PromptResponse.model_validate(prompt)


@router.delete("/{prompt_id}")
async def delete_prompt(
    prompt_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    删除 Prompt（作者或超级管理员）
    """
    set_private_no_store(response)
    result = await db.execute(select(Prompt).where(Prompt.id == prompt_id))
    prompt = result.scalar_one_or_none()

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 不存在"
        )

    if admin.role != "super_admin" and prompt.author_id != admin.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="权限不足"
        )

    await db.delete(prompt)
    await db.commit()

    await _invalidate_prompt_caches(prompt_id)
    _schedule_prompt_sag2_sync(prompt_id)
    schedule_purge(purge_prompts(prompt_id))
    return {"message": "删除成功"}


@router.put("/{prompt_id}/approve")
async def approve_prompt(
    prompt_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    审核通过 Prompt（管理员）
    """
    set_private_no_store(response)
    result = await db.execute(select(Prompt).where(Prompt.id == prompt_id))
    prompt = result.scalar_one_or_none()

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 不存在"
        )

    prompt.status = "approved"
    if prompt.author_id:
        await create_notification(
            db,
            user_id=prompt.author_id,
            type="prompt_review",
            title=f"你提交的提示词「{prompt.title}」已审核通过",
            snippet=prompt.description or (prompt.content[:120] if prompt.content else None),
            link=f"/prompts/{prompt.id}",
            actor=admin,
            target_type="prompt",
            target_id=prompt.id,
        )
    await db.commit()

    await _invalidate_prompt_caches(prompt.id)
    _schedule_prompt_sag2_sync(prompt.id)
    schedule_purge(purge_prompts(prompt.id))
    return {"message": "审核通过"}


@router.put("/{prompt_id}/reject")
async def reject_prompt(
    prompt_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db),
    admin: Admin = Depends(get_current_admin)
):
    """
    拒绝 Prompt（管理员）
    """
    set_private_no_store(response)
    result = await db.execute(select(Prompt).where(Prompt.id == prompt_id))
    prompt = result.scalar_one_or_none()

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 不存在"
        )

    prompt.status = "rejected"
    if prompt.author_id:
        await create_notification(
            db,
            user_id=prompt.author_id,
            type="prompt_review",
            title=f"你提交的提示词「{prompt.title}」未通过审核",
            snippet="可在用户中心重新编辑并等待审核或查看说明",
            link="/user",
            actor=admin,
            target_type="prompt",
            target_id=prompt.id,
        )
    await db.commit()

    await _invalidate_prompt_caches(prompt.id)
    _schedule_prompt_sag2_sync(prompt.id)
    schedule_purge(purge_prompts(prompt.id))
    return {"message": "已拒绝"}


@router.post("/{prompt_id}/use")
async def record_prompt_use(
    prompt_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    """
    记录 Prompt 使用次数
    """
    set_private_no_store(response)
    result = await db.execute(select(Prompt).where(Prompt.id == prompt_id))
    prompt = result.scalar_one_or_none()

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 不存在"
        )

    prompt.use_count += 1
    await db.commit()

    await _invalidate_prompt_caches(prompt.id)
    return {"message": "已记录", "use_count": prompt.use_count}


@router.post("/{prompt_id}/like")
async def like_prompt(
    prompt_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    """
    点赞 Prompt（公开访问）
    """
    set_private_no_store(response)
    result = await db.execute(select(Prompt).where(Prompt.id == prompt_id))
    prompt = result.scalar_one_or_none()

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 不存在"
        )

    prompt.like_count += 1
    await db.commit()

    await _invalidate_prompt_caches(prompt.id)
    return {"message": "点赞成功", "like_count": prompt.like_count}


@router.post("/{prompt_id}/unlike")
async def unlike_prompt(
    prompt_id: int,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    """
    取消点赞 Prompt（公开访问）
    """
    set_private_no_store(response)
    result = await db.execute(select(Prompt).where(Prompt.id == prompt_id))
    prompt = result.scalar_one_or_none()

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 不存在"
        )

    if prompt.like_count > 0:
        prompt.like_count -= 1
        await db.commit()
        await _invalidate_prompt_caches(prompt.id)

    return {"message": "取消点赞成功", "like_count": prompt.like_count}
