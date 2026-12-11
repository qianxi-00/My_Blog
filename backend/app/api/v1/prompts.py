"""
Prompt API
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload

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
    PromptCreate, PromptUserSubmit, PromptUpdate,
    PromptResponse, PromptListResponse
)
from ...schemas.common import PaginatedResponse
from ...services.cache_purge import purge_prompts, schedule_purge
from ...services.notification_service import create_notification

router = APIRouter()


async def _invalidate_prompt_caches(prompt_id: Optional[int] = None) -> None:
    await cache_delete_pattern("prompts:*")
    await cache_delete(CacheKeys.STATS_PUBLIC_OVERVIEW)
    if prompt_id is not None:
        await cache_delete(CacheKeys.prompt_detail(prompt_id))


@router.get("", response_model=PaginatedResponse[PromptListResponse])
async def get_prompts(
    request: Request,
    page: int = Query(1, ge=1),
    page_size: int = Query(10, ge=1, le=50),
    category: Optional[str] = None,
    db: AsyncSession = Depends(get_db)
):
    """
    获取 Prompt 列表（仅已审核）
    """
    cache_key = CacheKeys.prompts_list(page=page, page_size=page_size, category=category)
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(request, hit[0], hit[1])

    count_query = select(func.count(Prompt.id)).where(Prompt.status == "approved")
    query = select(Prompt).where(Prompt.status == "approved")

    if category:
        count_query = count_query.where(Prompt.category == category)
        query = query.where(Prompt.category == category)

    total = (await db.execute(count_query)).scalar() or 0

    offset = (page - 1) * page_size
    query = query.order_by(Prompt.use_count.desc(), Prompt.created_at.desc()).offset(offset).limit(page_size)

    result = await db.execute(query)
    prompts = result.scalars().all()

    resp = PaginatedResponse(
        data=[PromptListResponse.model_validate(p) for p in prompts],
        total=int(total),
        page=page,
        page_size=page_size,
        total_pages=(int(total) + page_size - 1) // page_size
    )
    raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=120)
    return build_public_json_response(request, raw_bytes, etag)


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
        data=[PromptResponse.model_validate(p) for p in prompts],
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
            return build_public_json_response(request, hit[0], hit[1])

    conditions = [Prompt.id == prompt_id]
    if not is_admin:
        conditions.append(Prompt.status == "approved")

    result = await db.execute(
        select(Prompt)
        .options(selectinload(Prompt.author))
        .where(*conditions)
    )
    prompt = result.scalar_one_or_none()

    if not prompt:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Prompt 不存在"
        )

    resp = PromptResponse.model_validate(prompt)
    if cache_key:
        raw_bytes, etag = await cache_set_bytes(cache_key, resp.model_dump(mode="json"), ttl=300)
        return build_public_json_response(request, raw_bytes, etag)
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
