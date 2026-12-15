"""
管理后台只读 AI Agentic-SAG2 工作台 API（v4：受控内网联网代理 + 双向同步 + 社区只读审计）
- 所有公开管理路由严格强制 Depends(get_current_admin) 管理员鉴权；
- 内网只读联网代理路由（/internal/web-search、/internal/web-fetch）严格强制 X-Sandbox-Token 常量时间校验。
"""

import asyncio
import hmac
import json
import logging
import os
from datetime import datetime, timedelta
from typing import Any, AsyncGenerator, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, status
from fastapi.responses import StreamingResponse
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ...core.config import settings
from ...core.database import get_db
from ...core.deps import get_current_admin, security
from ...models.admin import Admin
from ...models.agent import AgentMessage, AgentSession
from ...models.chat import ChatMessage, ChatSession
from ...models.chat_attachment import ChatAttachment
from ...models.user import User
from ...schemas.agent import (
    AgentChatRequest,
    AgentMessageResponse,
    AgentSessionBatchDeleteRequest,
    AgentSessionBatchDeleteResponse,
    AgentSessionRename,
    AgentSessionResponse,
    AgentSessionWithMessages,
    InternalWebFetchRequest,
    InternalWebSearchRequest,
)
from ...services.agent import AgentService
from ...services.agent.service import (
    check_sandbox_health,
    run_controlled_web_fetch,
    run_controlled_web_search,
    validate_public_http_url,
)
from ...services.chat_media_service import check_attachment_access, serialize_attachment

logger = logging.getLogger(__name__)
router = APIRouter()


def _sse_event(event_type: str, data: dict) -> str:
    payload = json.dumps(data, ensure_ascii=False)
    return f"event: {event_type}\ndata: {payload}\n\n"


def _safe_json_loads(raw: Optional[str], default: Any = None) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def verify_sandbox_internal_token(
    x_sandbox_token: Optional[str] = Header(default=None, alias="X-Sandbox-Token"),
    authorization: Optional[str] = Header(default=None),
) -> None:
    """
    严格校验沙箱内网调用令牌（常量时间比对）：
    - 未配置 SANDBOX_INTERNAL_TOKEN 时 fail-closed 返回 503，绝不裸奔放行；
    - 缺失或令牌不匹配时返回 401。
    """
    expected = str(
        os.getenv("SANDBOX_INTERNAL_TOKEN")
        or getattr(settings, "SANDBOX_INTERNAL_TOKEN", "")
        or ""
    ).strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Sandbox internal token is not configured",
        )

    provided = ""
    if x_sandbox_token:
        provided = x_sandbox_token.strip()
    elif authorization and authorization.lower().startswith("bearer "):
        provided = authorization[7:].strip()

    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid sandbox internal token",
        )


def _ensure_session_access(session: AgentSession, current_admin: Admin) -> None:
    """校验管理员对后台 AgentSession 的访问权限（超级管理员可看全部，否则需归属匹配）。"""
    owner_id = getattr(session, "admin_id", None)
    if owner_id is not None and current_admin.role != "super_admin":
        if int(owner_id) != int(current_admin.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="无权访问该会话",
            )


def _agent_message_to_response(msg: AgentMessage) -> AgentMessageResponse:
    attachments_parsed = _safe_json_loads(getattr(msg, "attachments_json", None), [])
    if not isinstance(attachments_parsed, list):
        attachments_parsed = []
    usage_parsed = _safe_json_loads(getattr(msg, "token_usage_json", None), None)
    if not isinstance(usage_parsed, dict):
        usage_parsed = None
    return AgentMessageResponse(
        id=msg.id,
        session_id=msg.session_id,
        role=msg.role,
        content=msg.content,
        tool_calls=msg.tool_calls,
        tool_call_id=msg.tool_call_id,
        tool_name=msg.tool_name,
        thinking_content=getattr(msg, "thinking_content", None),
        tool_trace=None,
        attachments=attachments_parsed,
        token_usage=usage_parsed,
        created_at=msg.created_at,
    )


def _chat_message_to_response(msg: ChatMessage) -> AgentMessageResponse:
    """将前台同步/社区用户的 ChatMessage 统一映射为 AgentMessageResponse（完整保留思考链、轨迹、附件与用量）。"""
    trace_parsed = _safe_json_loads(getattr(msg, "tool_trace_json", None), None)
    if not isinstance(trace_parsed, list):
        trace_parsed = None
    attachments_parsed = _safe_json_loads(getattr(msg, "attachments_json", None), [])
    if not isinstance(attachments_parsed, list):
        attachments_parsed = []
    usage_parsed = _safe_json_loads(getattr(msg, "token_usage_json", None), None)
    if not isinstance(usage_parsed, dict):
        usage_parsed = None
    return AgentMessageResponse(
        id=msg.id,
        session_id=msg.session_id,
        role=msg.role,
        content=msg.content,
        tool_calls=None,
        tool_call_id=None,
        tool_name=None,
        thinking_content=getattr(msg, "thinking_content", None),
        tool_trace=trace_parsed,
        attachments=attachments_parsed,
        token_usage=usage_parsed,
        created_at=msg.created_at,
    )


async def _load_ready_attachments(
    db: AsyncSession,
    attachment_ids: List[str],
    current_admin: Admin,
    session_id: str,
) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """校验并绑定本轮附件，返回 (attachments_context, attachments_meta)。"""
    cleaned_ids = []
    seen = set()
    for raw_id in attachment_ids or []:
        aid = str(raw_id or "").strip()
        if aid and aid not in seen:
            seen.add(aid)
            cleaned_ids.append(aid)
        if len(cleaned_ids) >= 10:
            break

    if not cleaned_ids:
        return [], []

    result = await db.execute(
        select(ChatAttachment).where(ChatAttachment.id.in_(cleaned_ids))
    )
    rows_by_id = {att.id: att for att in result.scalars().all()}

    attachments_context: List[Dict[str, Any]] = []
    attachments_meta: List[Dict[str, Any]] = []
    changed = False

    for aid in cleaned_ids:
        att = rows_by_id.get(aid)
        if att is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"附件不存在或已过期: {aid}",
            )
        if not check_attachment_access(att, current_admin, owner_ip=None):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="无权使用该附件",
            )
        if att.parse_status in ("pending", "running"):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"附件「{att.filename}」仍在解析中，请稍候完成后再发送",
            )
        if att.parse_status != "ready":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"附件「{att.filename}」解析失败：{att.error_msg or '请移除后重试'}",
            )
        if att.session_id != session_id:
            att.session_id = session_id
            changed = True
        attachments_context.append(
            {
                "id": att.id,
                "filename": att.filename,
                "kind": att.kind,
                "parse_engine": att.parse_engine or "parser",
                "token_estimate": int(att.token_estimate or 0),
                "extracted_text": att.extracted_text or "",
            }
        )
        attachments_meta.append(serialize_attachment(att))

    if changed:
        await db.flush()

    return attachments_context, attachments_meta


# ------------------------------------------------------------------ #
#  内网受控只读联网代理（仅供 qianxi-agent-sandbox 调用，绝不向沙箱下发搜索密钥）
# ------------------------------------------------------------------ #


@router.post("/internal/web-search")
async def internal_web_search(
    payload: InternalWebSearchRequest,
    _: None = Depends(verify_sandbox_internal_token),
):
    """沙箱受控只读联网搜索内网代理（严格 X-Sandbox-Token 鉴权，零 LLM 费用）。"""
    return await run_controlled_web_search(query=payload.query, count=payload.count)


@router.post("/internal/web-fetch")
async def internal_web_fetch(
    payload: InternalWebFetchRequest,
    _: None = Depends(verify_sandbox_internal_token),
):
    """沙箱受控只读网页抽取内网代理（严格 X-Sandbox-Token 鉴权 + SSRF 公网 URL 校验）。"""
    try:
        validate_public_http_url(payload.url)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    return await run_controlled_web_fetch(payload.url)


# ------------------------------------------------------------------ #
#  管理后台只读 AI 工作台公开端点（全部严格 Depends(get_current_admin)）
# ------------------------------------------------------------------ #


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
    """后台只读 Agentic-SAG2 聊天（SSE，支持深度思考/受控联网/多模态附件与本人前台会话双向续聊）"""
    session_id: str
    target_kind = "agent"
    session_source = "admin"
    session_obj: Any = None

    if request.session_id:
        result = await db.execute(
            select(AgentSession)
            .options(selectinload(AgentSession.messages))
            .where(AgentSession.id == request.session_id)
        )
        agent_session = result.scalar_one_or_none()
        if agent_session is not None:
            _ensure_session_access(agent_session, current_admin)
            session_obj = agent_session
            session_id = agent_session.id
            target_kind = "agent"
            session_source = getattr(agent_session, "source", None) or "admin"
        else:
            chat_res = await db.execute(
                select(ChatSession).where(ChatSession.id == request.session_id)
            )
            chat_session = chat_res.scalar_one_or_none()
            if (
                chat_session is None
                or bool(getattr(chat_session, "is_ephemeral", False))
                or chat_session.user_id is None
            ):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="会话不存在",
                )
            if int(chat_session.user_id) != int(current_admin.id):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="社区用户对话仅支持只读审计，不可代发消息",
                )
            session_obj = chat_session
            session_id = chat_session.id
            target_kind = "chat"
            session_source = "frontend_sync"
    else:
        agent_session = AgentSession(
            title="新对话",
            source="admin",
            admin_id=int(current_admin.id),
        )
        db.add(agent_session)
        await db.commit()
        await db.refresh(agent_session)
        session_obj = agent_session
        session_id = agent_session.id
        target_kind = "agent"
        session_source = "admin"

    attachments_context, attachments_meta = await _load_ready_attachments(
        db=db,
        attachment_ids=request.attachment_ids,
        current_admin=current_admin,
        session_id=session_id,
    )

    if target_kind == "chat":
        history_result = await db.execute(
            select(ChatMessage)
            .where(ChatMessage.session_id == session_id)
            .order_by(ChatMessage.created_at.asc(), ChatMessage.id.asc())
        )
        history_messages: List[Any] = list(history_result.scalars().all())
    else:
        history_result = await db.execute(
            select(AgentMessage)
            .where(AgentMessage.session_id == session_id)
            .order_by(AgentMessage.created_at.asc(), AgentMessage.id.asc())
        )
        history_messages = list(history_result.scalars().all())

    service = AgentService()
    token = credentials.credentials if credentials else ""
    admin_role = current_admin.role
    enable_thinking = bool(request.enable_thinking)
    enable_web_search = bool(request.enable_web_search)

    async def generate() -> AsyncGenerator[str, None]:
        try:
            async for event in service.chat_stream(
                db=db,
                session=session_obj,
                user_content=request.content,
                token=token,
                history_messages=history_messages,
                role=admin_role,
                enable_thinking=enable_thinking,
                enable_web_search=enable_web_search,
                attachments_context=attachments_context,
                attachments_meta=attachments_meta,
                target_kind=target_kind,
                session_source=session_source,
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
    scope: Literal["mine", "community"] = Query("mine"),
    keyword: Optional[str] = None,
    limit: int = 200,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
):
    """
    获取 Agent 会话列表：
    - scope="mine"（默认）：合并管理员后台 AgentSession（含无主历史会话）与本人前台非临时 ChatSession（source="frontend_sync"）
    - scope="community"：只读审计列表，展示其他登录用户在小魄罗创建的非临时 ChatSession（source="community_chat", is_read_only_audit=True）
    """
    limit = max(1, min(limit, 500))
    kw = (keyword or "").strip()

    if scope == "community":
        chat_count_sq = (
            select(func.count(ChatMessage.id))
            .where(ChatMessage.session_id == ChatSession.id)
            .correlate(ChatSession)
            .scalar_subquery()
        )
        q = (
            select(ChatSession, User, chat_count_sq.label("message_count"))
            .join(User, ChatSession.user_id == User.id)
            .where(
                ChatSession.is_ephemeral.is_(False),
                ChatSession.user_id.is_not(None),
                ChatSession.user_id != int(current_admin.id),
            )
        )
        if kw:
            q = q.where(
                or_(
                    ChatSession.title.contains(kw),
                    User.username.contains(kw),
                    User.display_name.contains(kw),
                )
            )
        q = q.order_by(ChatSession.updated_at.desc(), ChatSession.created_at.desc()).limit(limit)
        rows = (await db.execute(q)).all()
        return [
            AgentSessionResponse(
                id=cs.id,
                title=cs.title,
                created_at=cs.created_at,
                updated_at=cs.updated_at or cs.created_at,
                message_count=int(count or 0),
                source="community_chat",
                is_read_only_audit=True,
                last_context_tokens=int(getattr(cs, "last_context_tokens", 0) or 0),
                enable_thinking=bool(getattr(cs, "enable_thinking", False)),
                enable_web_search=bool(getattr(cs, "enable_web_search", False)),
                owner_user_id=cs.user_id,
                owner_username=user.username,
                owner_display_name=user.display_name,
                linked_chat_session_id=cs.id,
            )
            for cs, user, count in rows
        ]

    # scope == "mine": 合并 AgentSession + 管理员本人前台同步 ChatSession
    agent_count_sq = (
        select(func.count(AgentMessage.id))
        .where(AgentMessage.session_id == AgentSession.id)
        .correlate(AgentSession)
        .scalar_subquery()
    )
    agent_q = select(AgentSession, agent_count_sq.label("message_count")).where(
        or_(
            AgentSession.admin_id.is_(None),
            AgentSession.admin_id == int(current_admin.id),
        )
    )
    if kw:
        agent_q = agent_q.where(AgentSession.title.contains(kw))
    agent_q = agent_q.order_by(AgentSession.updated_at.desc(), AgentSession.created_at.desc()).limit(limit)
    agent_rows = (await db.execute(agent_q)).all()

    chat_count_sq = (
        select(func.count(ChatMessage.id))
        .where(ChatMessage.session_id == ChatSession.id)
        .correlate(ChatSession)
        .scalar_subquery()
    )
    chat_q = select(ChatSession, chat_count_sq.label("message_count")).where(
        ChatSession.user_id == int(current_admin.id),
        ChatSession.is_ephemeral.is_(False),
    )
    if kw:
        chat_q = chat_q.where(ChatSession.title.contains(kw))
    chat_q = chat_q.order_by(ChatSession.updated_at.desc(), ChatSession.created_at.desc()).limit(limit)
    chat_rows = (await db.execute(chat_q)).all()

    combined: List[AgentSessionResponse] = []
    seen_ids = set()

    for item, count in agent_rows:
        seen_ids.add(item.id)
        src = getattr(item, "source", None) or "admin"
        if src not in ("admin", "frontend_sync", "community_chat"):
            src = "admin"
        combined.append(
            AgentSessionResponse(
                id=item.id,
                title=item.title,
                created_at=item.created_at,
                updated_at=item.updated_at or item.created_at,
                message_count=int(count or 0),
                source=src,
                is_read_only_audit=False,
                last_context_tokens=int(getattr(item, "last_context_tokens", 0) or 0),
                enable_thinking=False,
                enable_web_search=False,
                owner_user_id=getattr(item, "admin_id", None),
                owner_username=current_admin.username,
                owner_display_name=getattr(current_admin, "display_name", None),
                linked_chat_session_id=getattr(item, "linked_chat_session_id", None),
            )
        )

    for cs, count in chat_rows:
        if cs.id in seen_ids:
            continue
        seen_ids.add(cs.id)
        combined.append(
            AgentSessionResponse(
                id=cs.id,
                title=cs.title,
                created_at=cs.created_at,
                updated_at=cs.updated_at or cs.created_at,
                message_count=int(count or 0),
                source="frontend_sync",
                is_read_only_audit=False,
                last_context_tokens=int(getattr(cs, "last_context_tokens", 0) or 0),
                enable_thinking=bool(getattr(cs, "enable_thinking", False)),
                enable_web_search=bool(getattr(cs, "enable_web_search", False)),
                owner_user_id=cs.user_id,
                owner_username=current_admin.username,
                owner_display_name=getattr(current_admin, "display_name", None),
                linked_chat_session_id=cs.id,
            )
        )

    combined.sort(key=lambda s: s.updated_at or s.created_at, reverse=True)
    return combined[:limit]


@router.get("/sessions/{session_id}", response_model=AgentSessionWithMessages)
async def get_session_detail(
    session_id: str,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
):
    """获取会话详情（自动识别后台 AgentSession、本人前台同步会话与社区只读审计会话）。"""
    result = await db.execute(
        select(AgentSession)
        .options(selectinload(AgentSession.messages))
        .where(AgentSession.id == session_id)
    )
    session = result.scalar_one_or_none()

    if session is not None:
        _ensure_session_access(session, current_admin)
        msgs = sorted(session.messages, key=lambda m: (m.created_at, m.id))
        src = getattr(session, "source", None) or "admin"
        if src not in ("admin", "frontend_sync", "community_chat"):
            src = "admin"
        return AgentSessionWithMessages(
            id=session.id,
            title=session.title,
            created_at=session.created_at,
            updated_at=session.updated_at or session.created_at,
            message_count=len(msgs),
            source=src,
            is_read_only_audit=False,
            last_context_tokens=int(getattr(session, "last_context_tokens", 0) or 0),
            enable_thinking=False,
            enable_web_search=False,
            owner_user_id=getattr(session, "admin_id", None),
            owner_username=current_admin.username,
            owner_display_name=getattr(current_admin, "display_name", None),
            linked_chat_session_id=getattr(session, "linked_chat_session_id", None),
            messages=[_agent_message_to_response(msg) for msg in msgs],
        )

    # 回查非临时登录用户 ChatSession（本人前台同步 或 社区用户只读审计）
    chat_res = await db.execute(
        select(ChatSession, User)
        .outerjoin(User, ChatSession.user_id == User.id)
        .options(selectinload(ChatSession.messages))
        .where(
            ChatSession.id == session_id,
            ChatSession.is_ephemeral.is_(False),
            ChatSession.user_id.is_not(None),
        )
    )
    row = chat_res.first()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="会话不存在",
        )

    chat_session, owner_user = row
    is_own_sync = int(chat_session.user_id) == int(current_admin.id)
    msgs = sorted(chat_session.messages, key=lambda m: (m.created_at, m.id))
    return AgentSessionWithMessages(
        id=chat_session.id,
        title=chat_session.title,
        created_at=chat_session.created_at,
        updated_at=chat_session.updated_at or chat_session.created_at,
        message_count=len(msgs),
        source="frontend_sync" if is_own_sync else "community_chat",
        is_read_only_audit=not is_own_sync,
        last_context_tokens=int(getattr(chat_session, "last_context_tokens", 0) or 0),
        enable_thinking=bool(getattr(chat_session, "enable_thinking", False)),
        enable_web_search=bool(getattr(chat_session, "enable_web_search", False)),
        owner_user_id=chat_session.user_id,
        owner_username=owner_user.username if owner_user else None,
        owner_display_name=owner_user.display_name if owner_user else None,
        linked_chat_session_id=chat_session.id,
        messages=[_chat_message_to_response(msg) for msg in msgs],
    )


@router.patch("/sessions/{session_id}", response_model=AgentSessionResponse)
async def rename_session(
    session_id: str,
    payload: AgentSessionRename,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
):
    """重命名会话（支持后台会话与管理员本人的前台同步会话，禁止修改社区用户审计会话）。"""
    result = await db.execute(select(AgentSession).where(AgentSession.id == session_id))
    session = result.scalar_one_or_none()

    if session is not None:
        _ensure_session_access(session, current_admin)
        session.title = payload.title.strip()[:100]
        session.updated_at = datetime.now()
        await db.commit()
        await db.refresh(session)
        return AgentSessionResponse(
            id=session.id,
            title=session.title,
            created_at=session.created_at,
            updated_at=session.updated_at,
            source=getattr(session, "source", None) or "admin",
            is_read_only_audit=False,
            last_context_tokens=int(getattr(session, "last_context_tokens", 0) or 0),
            owner_user_id=getattr(session, "admin_id", None),
            linked_chat_session_id=getattr(session, "linked_chat_session_id", None),
        )

    chat_res = await db.execute(
        select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.is_ephemeral.is_(False),
            ChatSession.user_id.is_not(None),
        )
    )
    chat_session = chat_res.scalar_one_or_none()
    if chat_session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="会话不存在",
        )
    if int(chat_session.user_id) != int(current_admin.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="社区用户对话仅支持只读审计，不可修改",
        )

    chat_session.title = payload.title.strip()[:100]
    chat_session.updated_at = datetime.now()
    await db.commit()
    await db.refresh(chat_session)
    return AgentSessionResponse(
        id=chat_session.id,
        title=chat_session.title,
        created_at=chat_session.created_at,
        updated_at=chat_session.updated_at,
        source="frontend_sync",
        is_read_only_audit=False,
        last_context_tokens=int(getattr(chat_session, "last_context_tokens", 0) or 0),
        enable_thinking=bool(getattr(chat_session, "enable_thinking", False)),
        enable_web_search=bool(getattr(chat_session, "enable_web_search", False)),
        owner_user_id=chat_session.user_id,
        owner_username=current_admin.username,
        owner_display_name=getattr(current_admin, "display_name", None),
        linked_chat_session_id=chat_session.id,
    )


def _classify_session_time_bucket(
    ts: Optional[datetime],
    now_utc: datetime,
    tz_offset_minutes: int = 480,
) -> str:
    """按用户本地时区自然日将时间映射到 today / last_7_days / last_30_days / last_year / older。"""
    if ts is None:
        return "older"
    if ts.tzinfo is not None:
        ts_naive = ts.replace(tzinfo=None)
    else:
        ts_naive = ts
    offset = timedelta(minutes=tz_offset_minutes)
    local_now = now_utc + offset
    local_ts = ts_naive + offset
    diff_days = (local_now.date() - local_ts.date()).days
    if diff_days <= 0:
        return "today"
    if diff_days <= 7:
        return "last_7_days"
    if diff_days <= 30:
        return "last_30_days"
    if diff_days <= 365:
        return "last_year"
    return "older"


def _is_untitled_or_empty(title: Optional[str], message_count: int) -> bool:
    clean_title = (title or "").strip()
    return (
        message_count <= 0
        or clean_title in ("", "新对话", "未命名对话")
        or clean_title.startswith("你是博客前台的桌宠")
    )


async def _cleanup_attachments_for_sessions(db: AsyncSession, session_ids: List[str]) -> None:
    """删除关联会话的附件记录与磁盘文件（幂等容错）。"""
    if not session_ids:
        return
    att_rows = (
        await db.execute(select(ChatAttachment).where(ChatAttachment.session_id.in_(session_ids)))
    ).scalars().all()
    for att in att_rows:
        if att.storage_path:
            try:
                if os.path.isfile(att.storage_path):
                    os.remove(att.storage_path)
            except OSError:
                pass
        await db.delete(att)


@router.post("/sessions/batch-delete", response_model=AgentSessionBatchDeleteResponse)
async def batch_delete_sessions(
    payload: AgentSessionBatchDeleteRequest,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
):
    """
    批量删除后台工作台会话（支持勾选 ID 列表与按时间桶一键清理）：
    - 仅作用于管理员本人的 AgentSession（含无主历史会话）及本人前台同步 ChatSession；
    - 严格保护社区用户只读审计会话，任何他人会话一律跳过并记入 skipped_ids。
    """
    cleaned_ids = list(dict.fromkeys(str(sid).strip() for sid in (payload.session_ids or []) if str(sid).strip()))
    bucket = payload.bucket
    if not cleaned_ids and not bucket:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="请至少勾选会话或指定要清理的时间分组",
        )

    now_utc = datetime.utcnow()
    deleted_ids: List[str] = []
    skipped_ids: List[str] = []

    if cleaned_ids:
        # 1) 匹配管理员有权删除的 AgentSession
        agent_rows = (
            await db.execute(select(AgentSession).where(AgentSession.id.in_(cleaned_ids)))
        ).scalars().all()
        agent_by_id = {row.id: row for row in agent_rows}

        # 2) 匹配管理员本人的非临时 ChatSession（他人会话不删）
        chat_rows = (
            await db.execute(select(ChatSession).where(ChatSession.id.in_(cleaned_ids)))
        ).scalars().all()
        chat_by_id = {row.id: row for row in chat_rows}

        for sid in cleaned_ids:
            ag = agent_by_id.get(sid)
            if ag is not None:
                owner_id = getattr(ag, "admin_id", None)
                if owner_id is not None and current_admin.role != "super_admin" and int(owner_id) != int(current_admin.id):
                    skipped_ids.append(sid)
                    continue
                await db.delete(ag)
                deleted_ids.append(sid)
                continue

            cs = chat_by_id.get(sid)
            if cs is not None:
                if cs.user_id is None or int(cs.user_id) != int(current_admin.id) or bool(getattr(cs, "is_ephemeral", False)):
                    skipped_ids.append(sid)
                    continue
                await db.delete(cs)
                deleted_ids.append(sid)
                continue

            skipped_ids.append(sid)

    if bucket:
        deleted_set = set(deleted_ids)

        # 查管理员本人/无主 AgentSession
        agent_count_sq = (
            select(func.count(AgentMessage.id))
            .where(AgentMessage.session_id == AgentSession.id)
            .correlate(AgentSession)
            .scalar_subquery()
        )
        agent_q = select(AgentSession, agent_count_sq.label("message_count")).where(
            or_(
                AgentSession.admin_id.is_(None),
                AgentSession.admin_id == int(current_admin.id),
            )
        )
        for ag, msg_count in (await db.execute(agent_q)).all():
            if ag.id in deleted_set:
                continue
            ts = ag.updated_at or ag.created_at
            matched = (
                bucket == "all"
                or (bucket == "empty_or_untitled" and _is_untitled_or_empty(ag.title, int(msg_count or 0)))
                or _classify_session_time_bucket(ts, now_utc, payload.tz_offset_minutes) == bucket
            )
            if matched:
                await db.delete(ag)
                deleted_ids.append(ag.id)
                deleted_set.add(ag.id)

        # 查管理员本人前台同步 ChatSession（绝不查社区他人会话）
        chat_count_sq = (
            select(func.count(ChatMessage.id))
            .where(ChatMessage.session_id == ChatSession.id)
            .correlate(ChatSession)
            .scalar_subquery()
        )
        chat_q = select(ChatSession, chat_count_sq.label("message_count")).where(
            ChatSession.user_id == int(current_admin.id),
            ChatSession.is_ephemeral.is_(False),
        )
        for cs, msg_count in (await db.execute(chat_q)).all():
            if cs.id in deleted_set:
                continue
            ts = cs.updated_at or cs.created_at
            matched = (
                bucket == "all"
                or (bucket == "empty_or_untitled" and _is_untitled_or_empty(cs.title, int(msg_count or 0)))
                or _classify_session_time_bucket(ts, now_utc, payload.tz_offset_minutes) == bucket
            )
            if matched:
                await db.delete(cs)
                deleted_ids.append(cs.id)
                deleted_set.add(cs.id)

    if deleted_ids:
        await _cleanup_attachments_for_sessions(db, deleted_ids)
        await db.commit()

    return AgentSessionBatchDeleteResponse(
        deleted_count=len(deleted_ids),
        deleted_ids=deleted_ids,
        skipped_ids=skipped_ids,
        message=f"已批量删除 {len(deleted_ids)} 条会话" if deleted_ids else "没有符合条件的可删除会话",
    )


@router.delete("/sessions/{session_id}")
async def delete_session(
    session_id: str,
    db: AsyncSession = Depends(get_db),
    current_admin: Admin = Depends(get_current_admin),
):
    """删除会话（支持后台会话与管理员本人的前台同步会话，禁止删除社区用户审计会话）。"""
    result = await db.execute(select(AgentSession).where(AgentSession.id == session_id))
    session = result.scalar_one_or_none()

    if session is not None:
        _ensure_session_access(session, current_admin)
        await _cleanup_attachments_for_sessions(db, [session.id])
        await db.delete(session)
        await db.commit()
        return {"message": "删除成功"}

    chat_res = await db.execute(
        select(ChatSession).where(
            ChatSession.id == session_id,
            ChatSession.is_ephemeral.is_(False),
            ChatSession.user_id.is_not(None),
        )
    )
    chat_session = chat_res.scalar_one_or_none()
    if chat_session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="会话不存在",
        )
    if int(chat_session.user_id) != int(current_admin.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="社区用户对话仅支持只读审计，不可删除",
        )

    await _cleanup_attachments_for_sessions(db, [chat_session.id])
    await db.delete(chat_session)
    await db.commit()
    return {"message": "删除成功"}

