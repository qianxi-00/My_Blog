"""
轻量极客表情反应 API（Geek Emoji Reactions）
支持：
- GET  /api/v1/reactions?target_type=...&target_id=...
- POST /api/v1/reactions/toggle
"""

from __future__ import annotations

import hashlib
from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import set_private_no_store
from ...core.database import get_db
from ...core.deps import get_optional_user
from ...core.ratelimit import rate_limit
from ...models.article import Article
from ...models.forum import ForumThread
from ...models.hot_topic import HotTopic
from ...models.reaction import ContentReaction, REACTION_TYPES
from ...models.user import User

router = APIRouter()

TargetType = Literal["article", "hotspot", "forum_thread"]
ReactionType = Literal["fire", "brain", "tool", "bulb"]

_toggle_rate_limit = rate_limit("reactions_toggle", limit=30, window_seconds=60, key_scope="ip")


class ReactionSummaryResponse(BaseModel):
    target_type: TargetType
    target_id: int
    counts: Dict[str, int]
    total: int
    reacted: List[ReactionType]


class ReactionToggleRequest(BaseModel):
    target_type: TargetType
    target_id: int = Field(..., ge=1)
    reaction_type: ReactionType


class ReactionToggleResponse(ReactionSummaryResponse):
    reaction_type: ReactionType
    active: bool


def _extract_client_ip(request: Request) -> str:
    """提取访客 IP 仅用于内存计算 SHA-256 摘要，绝不落库或回传。"""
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


def compute_actor_hash(request: Request, user: Optional[User]) -> str:
    """计算隐私脱敏后的反应者摘要：登录用户基于 user:{id}，匿名访客基于 ip+ua 的 SHA-256。"""
    if user is not None:
        raw = f"user:{int(user.id)}"
    else:
        ip = _extract_client_ip(request)
        ua = (request.headers.get("user-agent") or "").strip()[:256]
        raw = f"anon:{ip}|{ua}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


async def _verify_target_exists(db: AsyncSession, target_type: TargetType, target_id: int) -> None:
    if target_type == "article":
        exists = await db.scalar(
            select(Article.id).where(Article.id == target_id, Article.status == "published").limit(1)
        )
    elif target_type == "hotspot":
        exists = await db.scalar(
            select(HotTopic.id).where(HotTopic.id == target_id, HotTopic.status == "published").limit(1)
        )
    else:
        exists = await db.scalar(
            select(ForumThread.id)
            .where(
                ForumThread.id == target_id,
                ForumThread.status == "approved",
                ForumThread.is_hidden.is_(False),
            )
            .limit(1)
        )
    if not exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="目标内容不存在或未公开")


async def _fetch_reaction_summary(
    db: AsyncSession,
    target_type: TargetType,
    target_id: int,
    actor_hash: str,
) -> dict:
    count_rows = (
        await db.execute(
            select(ContentReaction.reaction_type, func.count(ContentReaction.id))
            .where(
                ContentReaction.target_type == target_type,
                ContentReaction.target_id == target_id,
            )
            .group_by(ContentReaction.reaction_type)
        )
    ).all()

    counts: Dict[str, int] = {rtype: 0 for rtype in REACTION_TYPES}
    for rtype, cnt in count_rows:
        if rtype in counts:
            counts[rtype] = int(cnt or 0)

    reacted_rows = (
        await db.execute(
            select(ContentReaction.reaction_type).where(
                ContentReaction.target_type == target_type,
                ContentReaction.target_id == target_id,
                ContentReaction.actor_hash == actor_hash,
            )
        )
    ).scalars().all()
    reacted_set = set(reacted_rows)
    reacted = [rtype for rtype in REACTION_TYPES if rtype in reacted_set]

    return {
        "target_type": target_type,
        "target_id": target_id,
        "counts": counts,
        "total": sum(counts.values()),
        "reacted": reacted,
    }


@router.get("", response_model=ReactionSummaryResponse)
async def get_reactions(
    request: Request,
    response: Response,
    target_type: TargetType = Query(..., description="目标类型: article | hotspot | forum_thread"),
    target_id: int = Query(..., ge=1, description="目标内容 ID"),
    db: AsyncSession = Depends(get_db),
    user: Optional[User] = Depends(get_optional_user),
):
    """查询指定内容的四类极客表情计数及当前访客已点亮状态。"""
    set_private_no_store(response)
    actor_hash = compute_actor_hash(request, user)
    return await _fetch_reaction_summary(db, target_type, target_id, actor_hash)


@router.post("/toggle", response_model=ReactionToggleResponse)
async def toggle_reaction(
    payload: ReactionToggleRequest,
    request: Request,
    response: Response,
    _rl: None = Depends(_toggle_rate_limit),
    db: AsyncSession = Depends(get_db),
    user: Optional[User] = Depends(get_optional_user),
):
    """幂等点亮/取消指定内容的极客表情反应（带滑动窗口防刷限流）。"""
    set_private_no_store(response)
    await _verify_target_exists(db, payload.target_type, payload.target_id)
    actor_hash = compute_actor_hash(request, user)

    existing_id = await db.scalar(
        select(ContentReaction.id)
        .where(
            ContentReaction.target_type == payload.target_type,
            ContentReaction.target_id == payload.target_id,
            ContentReaction.reaction_type == payload.reaction_type,
            ContentReaction.actor_hash == actor_hash,
        )
        .limit(1)
    )

    if existing_id is not None:
        await db.execute(delete(ContentReaction).where(ContentReaction.id == existing_id))
        await db.commit()
        active = False
    else:
        db.add(
            ContentReaction(
                target_type=payload.target_type,
                target_id=payload.target_id,
                reaction_type=payload.reaction_type,
                actor_hash=actor_hash,
            )
        )
        try:
            await db.commit()
        except IntegrityError:
            await db.rollback()
        active = True

    summary = await _fetch_reaction_summary(db, payload.target_type, payload.target_id, actor_hash)
    return {
        **summary,
        "reaction_type": payload.reaction_type,
        "active": active,
    }
