"""
管理后台只读 AI Agentic-SAG2 工作台 API
所有路由严格强制 Depends(get_current_admin) 管理员鉴权。
"""

import asyncio
import json
import logging
from datetime import datetime
from typing import AsyncGenerator, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ...core.database import get_db
from ...core.deps import get_current_admin, security
from ...models.admin import Admin
from ...models.agent import AgentMessage, AgentSession
from ...schemas.agent import (
    AgentChatRequest,
    AgentMessageResponse,
    AgentSessionRename,
    AgentSessionResponse,
    AgentSessionWithMessages,
)
from ...services.agent import AgentService
from ...services.agent.service import check_sandbox_health

logger = logging.getLogger(__name__)
router = APIRouter()


def _sse_event(event_type: str, data: dict) -> str:
    payload = json.dumps(data, ensure_ascii=False)
    return f"event: {event_type}\ndata: {payload}\n\n"


def _ensure_session_access(session: AgentSession, current_admin: Admin) -> None:
    """校验管理员对会话的访问权限（超级管理员可看全部，若有 admin_id 归属列则校验归属）。"""
    owner_id = getattr(session, "admin_id", None)
    if owner_id is not None and current_admin.role != "super_admin":
        if int(owner_id) != int(current_admin.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="无权访问该会话",
            )


@router.get("/status")
async def get_agent_status(
    current_admin: Admin = Depends(get_current_admin),
):
    """获取后台只读 Agent 沙箱与 SAG2 语料状态（仅管理员）。"""
    _ = current_admin
    sandbox = await check_sandbox_health()
    corpus: dict = {}
    try:
        from ...services.sag2 import sag2_retriever

        corpus = await asyncio.to_thread(sag2_retriever.get_sag2_status)
    except Exception as exc:  # noqa: BLE001
        corpus = {"ready": False, "error": str(exc)}

    return {
        "read_only": True,
        "mode": "sandbox" if sandbox.get("reachable") else "fallback",
        "sandbox": sandbox,
        "corpus": corpus,
    }


@router.post("/chat")
async def chat_with_agent(
    request: AgentChatRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
):
    """后台只读 Agentic-SAG2 聊天（SSE）"""
    # 会话 id 与 admin role 提前取成局部变量：生成器执行期间 commit/rollback
    # 会 expire ORM 对象，届时访问属性会触发 detached refresh 异常。
    session_id: str
    if request.session_id:
        result = await db.execute(
            select(AgentSession)
            .options(selectinload(AgentSession.messages))
            .where(AgentSession.id == request.session_id)
        )
        session = result.scalar_one_or_none()
        if not session:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="会话不存在",
            )
        _ensure_session_access(session, current_admin)
        session_id = session.id
    else:
        session = AgentSession(title="新对话")
        db.add(session)
        await db.commit()
        await db.refresh(session)
        session_id = session.id

    history_result = await db.execute(
        select(AgentMessage)
        .where(AgentMessage.session_id == session_id)
        .order_by(AgentMessage.created_at.asc())
    )
    history_messages = list(history_result.scalars().all())

    service = AgentService()
    token = credentials.credentials if credentials else ""
    admin_role = current_admin.role

    async def generate() -> AsyncGenerator[str, None]:
        try:
            async for event in service.chat_stream(
                db=db,
                session=session,
                user_content=request.content,
                token=token,
                history_messages=history_messages,
                role=admin_role,
            ):
                yield _sse_event(event["type"], event["data"])
        except Exception as exc:
            logger.exception("agent chat 流式失败 session_id=%s", session_id)
            await db.rollback()
            yield _sse_event("error", {"message": str(exc)})

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@router.get("/sessions", response_model=list[AgentSessionResponse])
async def get_sessions(
    keyword: Optional[str] = None,
    limit: int = 100,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
):
    """获取 Agent 会话列表"""
    _ = current_admin
    limit = max(1, min(limit, 500))

    count_sq = (
        select(func.count(AgentMessage.id))
        .where(AgentMessage.session_id == AgentSession.id)
        .correlate(AgentSession)
        .scalar_subquery()
    )
    query = select(AgentSession, count_sq.label("message_count"))

    if keyword:
        query = query.where(AgentSession.title.contains(keyword.strip()))
    query = query.order_by(AgentSession.updated_at.desc(), AgentSession.created_at.desc()).limit(limit)

    rows = (await db.execute(query)).all()
    return [
        AgentSessionResponse(
            id=item.id,
            title=item.title,
            created_at=item.created_at,
            updated_at=item.updated_at,
            message_count=count or 0,
        )
        for item, count in rows
    ]


@router.get("/sessions/{session_id}", response_model=AgentSessionWithMessages)
async def get_session_detail(
    session_id: str,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
):
    """获取 Agent 会话详情"""
    result = await db.execute(
        select(AgentSession)
        .options(selectinload(AgentSession.messages))
        .where(AgentSession.id == session_id)
    )
    session = result.scalar_one_or_none()

    if not session:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="会话不存在",
        )
    _ensure_session_access(session, current_admin)

    return AgentSessionWithMessages(
        id=session.id,
        title=session.title,
        created_at=session.created_at,
        updated_at=session.updated_at,
        messages=[AgentMessageResponse.model_validate(msg) for msg in session.messages],
    )


@router.patch("/sessions/{session_id}")
async def rename_session(
    session_id: str,
    payload: AgentSessionRename,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
):
    """重命名会话"""
    result = await db.execute(select(AgentSession).where(AgentSession.id == session_id))
    session = result.scalar_one_or_none()

    if not session:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="会话不存在",
        )
    _ensure_session_access(session, current_admin)

    session.title = payload.title.strip()[:100]
    session.updated_at = datetime.now()
    await db.commit()
    await db.refresh(session)
    return AgentSessionResponse.model_validate(session)


@router.delete("/sessions/{session_id}")
async def delete_session(
    session_id: str,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
):
    """删除 Agent 会话"""
    result = await db.execute(select(AgentSession).where(AgentSession.id == session_id))
    session = result.scalar_one_or_none()

    if not session:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="会话不存在",
        )
    _ensure_session_access(session, current_admin)

    await db.delete(session)
    await db.commit()
    return {"message": "删除成功"}
