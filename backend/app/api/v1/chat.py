"""
AI 聊天 API（前台小魄罗：多模态附件 / 硅基流动双 ASR / 深度思考 & 联网双开关 / 500K 上下文仪 / 登录双向同步 & 24h 临时清理）
"""

import asyncio
import hashlib as _hashlib
import json
import logging
import os
import re as _re_mod
from datetime import datetime, timedelta
from typing import Any, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy import func as sa_func, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ...core.database import get_db
from ...core.deps import get_current_admin, get_optional_user
from ...core.ratelimit import rate_limit
from ...models.article import Article, ArticleBody
from ...models.chat import ChatMessage, ChatQaCache, ChatSession
from ...models.chat_attachment import ChatAttachment
from ...models.hot_topic import HotTopic, HotTopicBody
from ...models.user import User
from ...schemas.chat import (
    ChatAsrResponse,
    ChatAttachmentResponse,
    ChatMessageCreate,
    ChatMessageResponse,
    ChatSessionBatchDeleteRequest,
    ChatSessionBatchDeleteResponse,
    ChatSessionResponse,
    ChatSessionWithMessages,
    MyChatSessionItem,
    PaperCriticStreamRequest,
    PromptLabRequest,
    PromptLabResponse,
    PromptLabStreamRequest,
    PromptOptimizeRequest,
)
from ...services.arag_agent import ARAG_SYSTEM_PROMPT, build_arag_agent
from ...services.chat_media_service import (
    build_attachments_context,
    check_attachment_access,
    estimate_tokens,
    save_and_schedule_attachment,
    serialize_attachment,
    transcribe_audio_bytes,
)
from ...services.llm_router import resolve_model_endpoints
from ...services.openai_service import OpenAIService
from .stats import record_ai_call

router = APIRouter()
logger = logging.getLogger(__name__)

# 前台 Agentic-SAG2 并发配额（默认 2，避免挤压后台写稿流水线并发池）
_ARAG_SEMAPHORE = asyncio.Semaphore(max(1, int(os.getenv("ARAG_MAX_CONCURRENCY", "2"))))

_MAX_CONTEXT_TOKENS = 500_000
_EPHEMERAL_TTL_HOURS = 24
_MAX_ATTACHMENTS_PER_TURN = 10

# 2026-09-30：chat 全部是直连 LLM 的端点，加进程内限流兜底。
_CHAT_LIMIT = dict(limit=20, window_seconds=60, key_scope="ip")
_CHAT_HEAVY_LIMIT = dict(limit=6, window_seconds=60, key_scope="ip")
_CHAT_UPLOAD_LIMIT = dict(limit=20, window_seconds=60, key_scope="ip")
_CHAT_ASR_LIMIT = dict(limit=12, window_seconds=60, key_scope="ip")
_LAB_LIMIT = dict(limit=10, window_seconds=60, key_scope="ip")


def _client_ip(request: Request) -> Optional[str]:
    """取客户端 IP。nginx 已覆写 X-Forwarded-For，所以它可信。"""
    cf_ip = request.headers.get("cf-connecting-ip")
    if cf_ip and cf_ip.strip():
        return cf_ip.strip()[:64]
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        first = forwarded.split(",")[0].strip()
        if first:
            return first[:64]
    return request.client.host if request.client else None


def _is_admin(user: Optional[User]) -> bool:
    return user is not None and user.role in ("admin", "super_admin")


def _owns_session(session: ChatSession, user: Optional[User], ip: Optional[str]) -> bool:
    """会话归属判定：登录用户按 user_id，匿名按创建时的 IP。存量无主行任何人都不算主人。"""
    if _is_admin(user):
        return True
    if session.user_id is not None:
        return user is not None and int(user.id) == int(session.user_id)
    if session.owner_ip is not None:
        return ip is not None and session.owner_ip == ip
    return False


def _is_expired_ephemeral(session: ChatSession) -> bool:
    return bool(
        getattr(session, "is_ephemeral", False)
        and getattr(session, "expires_at", None) is not None
        and session.expires_at < datetime.utcnow()
    )


async def _load_owned_session(
    session_id: str, db: AsyncSession, user: Optional[User], ip: Optional[str]
) -> ChatSession:
    result = await db.execute(
        select(ChatSession)
        .options(selectinload(ChatSession.messages))
        .where(ChatSession.id == session_id)
    )
    session = result.scalar_one_or_none()
    if not session:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="会话不存在")
    if not _owns_session(session, user, ip):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权访问该会话")
    if _is_expired_ephemeral(session) and not _is_admin(user):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="临时会话已过期")
    return session


def _safe_json_loads(raw: Optional[str], default: Any = None) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


def _serialize_chat_session(session: ChatSession) -> ChatSessionResponse:
    return ChatSessionResponse(
        id=session.id,
        title=session.title,
        is_ephemeral=bool(getattr(session, "is_ephemeral", False)),
        expires_at=getattr(session, "expires_at", None),
        synced_to_admin=bool(getattr(session, "synced_to_admin", False)),
        last_context_tokens=int(getattr(session, "last_context_tokens", 0) or 0),
        enable_thinking=bool(getattr(session, "enable_thinking", False)),
        enable_web_search=bool(getattr(session, "enable_web_search", False)),
        created_at=session.created_at,
        updated_at=session.updated_at,
    )


def _serialize_chat_message(msg: ChatMessage) -> ChatMessageResponse:
    parsed_trace = _safe_json_loads(getattr(msg, "tool_trace_json", None), None)
    if parsed_trace is not None and not isinstance(parsed_trace, list):
        parsed_trace = None
    parsed_attachments = _safe_json_loads(getattr(msg, "attachments_json", None), [])
    if not isinstance(parsed_attachments, list):
        parsed_attachments = []
    parsed_usage = _safe_json_loads(getattr(msg, "token_usage_json", None), None)
    if parsed_usage is not None and not isinstance(parsed_usage, dict):
        parsed_usage = None

    return ChatMessageResponse(
        id=msg.id,
        session_id=msg.session_id,
        role=msg.role,
        content=msg.content,
        thinking_content=getattr(msg, "thinking_content", None),
        tool_trace=parsed_trace,
        attachments=parsed_attachments,
        token_usage=parsed_usage,
        created_at=msg.created_at,
    )


def _sse(event_type: str, data: dict) -> str:
    return f"event: {event_type}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _tool_kind(tool_name: str) -> str:
    if tool_name.startswith("sag2_"):
        return "sag2"
    if tool_name in ("web_search_live", "web_fetch_url"):
        return "web"
    return "tool"


def _parse_tool_output(output: Any) -> Any:
    content = getattr(output, "content", None)
    text_val = content if isinstance(content, str) else (
        output if isinstance(output, str) else json.dumps(output, ensure_ascii=False, default=str)
    )
    try:
        return json.loads(text_val)
    except Exception:
        return text_val


def _extract_sag2_trace(output: Any) -> Optional[dict]:
    parsed = _parse_tool_output(output)
    if isinstance(parsed, dict) and isinstance(parsed.get("sag2_trace"), dict):
        return parsed["sag2_trace"]
    return None


def _extract_web_results(output: Any) -> Optional[list[dict[str, Any]]]:
    parsed = _parse_tool_output(output)
    if isinstance(parsed, dict) and isinstance(parsed.get("results"), list) and "engine" in parsed:
        return [item for item in parsed["results"] if isinstance(item, dict)]
    return None


def _summarize_tool_output(output: Any) -> str:
    """把工具输出压成给前端芯片用的一行摘要。"""
    parsed = _parse_tool_output(output)
    if isinstance(parsed, list):
        return f"{len(parsed)} 条结果"
    if isinstance(parsed, dict):
        if "error" in parsed and parsed["error"]:
            return str(parsed["error"])[:80]
        trace = parsed.get("sag2_trace")
        if isinstance(trace, dict):
            ev_count = len(parsed.get("evidence") or trace.get("final_evidence") or [])
            bridges = len(trace.get("activated_bridge_terms") or [])
            backend = trace.get("scorer_backend") or "sag2"
            return f"命中 {ev_count} 条证据 · {bridges} 个桥接词 ({backend})"
        if "engine" in parsed and isinstance(parsed.get("results"), list):
            return f"联网命中 {len(parsed['results'])} 条结果 ({parsed.get('engine') or 'web'})"
        if "url" in parsed and "content" in parsed:
            title = str(parsed.get("title") or "").strip()
            if title:
                return f"已抓取《{title[:36]}》"
            return f"已抓取网页 ({len(str(parsed.get('content') or ''))} 字)"
        for key in ("evidence", "results", "items", "matched_blocks"):
            value = parsed.get(key)
            if isinstance(value, list):
                return f"{len(value)} 条结果"
        if "content" in parsed and isinstance(parsed.get("title"), str):
            return f"已读《{parsed['title'][:36]}》"
        return "完成"
    return str(parsed)[:80]


def _normalize_question(question: str) -> str:
    """QA 缓存的键归一化：小写、压空白、去标点——挡"全角半角/多个空格"这类假性差异。"""
    cleaned = (question or "").strip().lower()
    cleaned = _re_mod.sub(r"\s+", " ", cleaned)
    cleaned = _re_mod.sub(r"[，。？！、,.?!~～;；:：\s]+$", "", cleaned)
    return cleaned


def _question_hash(question: str) -> str:
    return _hashlib.sha256(_normalize_question(question).encode("utf-8")).hexdigest()


def _has_citation(text_val: str) -> bool:
    """回答里是否带了站内或外部来源引用。"""
    if not text_val:
        return False
    return any(
        token in text_val
        for token in (
            "http://",
            "https://",
            "/articles/",
            "/hotspots/",
            "/prompts/",
            "/forum/",
        )
    )


_QA_CACHE_TTL_DAYS = 7


# ====================================
# 多模态附件上传 / 轮询 / 安全下载 / ASR
# ====================================

@router.post(
    "/attachments/upload",
    response_model=ChatAttachmentResponse,
    dependencies=[Depends(rate_limit("chat_attachment_upload", **_CHAT_UPLOAD_LIMIT))],
)
async def upload_chat_attachment(
    request: Request,
    file: UploadFile = File(...),
    session_id: Optional[str] = Form(None),
    scope: str = Form("chat"),
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """上传聊天多模态附件（图片/PDF 异步走 PaddleOCR-VL-1.8，音频走硅基流动双 ASR，文档/代码本地直读）。"""
    clean_scope = (scope or "chat").strip().lower()
    if clean_scope not in ("chat", "agent"):
        clean_scope = "chat"
    if clean_scope == "agent" and not _is_admin(current_user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="需要管理员权限上传后台工作台附件")

    file_bytes = await file.read()
    if not file_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="上传文件不能为空")

    att = await save_and_schedule_attachment(
        db,
        file_bytes=file_bytes,
        filename=file.filename or "upload.bin",
        mime_type=file.content_type or "application/octet-stream",
        user=current_user,
        owner_ip=_client_ip(request),
        session_id=(session_id or "").strip() or None,
        scope=clean_scope,
    )
    return ChatAttachmentResponse(**serialize_attachment(att))


@router.get("/attachments/{attachment_id}", response_model=ChatAttachmentResponse)
async def get_chat_attachment_status(
    attachment_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """查询单个附件最新解析状态与 Token 估算。"""
    att = (
        await db.execute(select(ChatAttachment).where(ChatAttachment.id == attachment_id))
    ).scalar_one_or_none()
    if not att:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="附件不存在")
    if not check_attachment_access(att, current_user, _client_ip(request)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权访问该附件")
    return ChatAttachmentResponse(**serialize_attachment(att))


@router.get("/attachments/{attachment_id}/raw")
async def download_chat_attachment_raw(
    attachment_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """鉴权流式返回附件原文件（用于图片预览或原文件下载，强制 X-Content-Type-Options: nosniff）。"""
    att = (
        await db.execute(select(ChatAttachment).where(ChatAttachment.id == attachment_id))
    ).scalar_one_or_none()
    if not att:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="附件不存在")
    if not check_attachment_access(att, current_user, _client_ip(request)):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权访问该附件")
    if not att.storage_path or not os.path.isfile(att.storage_path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="附件文件已清理或不存在")

    disposition = "inline" if att.kind == "image" else "attachment"
    return FileResponse(
        path=att.storage_path,
        media_type=att.mime_type or "application/octet-stream",
        filename=att.filename,
        content_disposition_type=disposition,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "private, max-age=3600",
        },
    )


@router.post(
    "/asr",
    response_model=ChatAsrResponse,
    dependencies=[Depends(rate_limit("chat_asr", **_CHAT_ASR_LIMIT))],
)
async def transcribe_chat_audio(
    request: Request,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """麦克风录音或短音频即时转文字（硅基流动免费双 ASR：XingChenGSR-V1.0 主用 + SenseVoiceSmall 自动容灾）。"""
    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="音频文件不能为空")

    res = await transcribe_audio_bytes(
        data=audio_bytes,
        filename=file.filename or "recording.webm",
        mime_type=file.content_type or "audio/webm",
        user=current_user,
        owner_ip=_client_ip(request),
        db=db,
    )
    return ChatAsrResponse(
        text=str(res.get("text") or ""),
        model_used=str(res.get("model_used") or ""),
        duration_ms=int(res.get("duration_ms") or 0),
    )


# ====================================
# 会话管理与流式对话
# ====================================

@router.post(
    "/session",
    response_model=ChatSessionResponse,
    dependencies=[Depends(rate_limit("chat_session", **_CHAT_LIMIT))],
)
async def create_session(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """创建聊天会话（登录用户永久云端双向同步，未登录访客标 24 小时临时过期）。"""
    is_guest = current_user is None
    session = ChatSession(
        title="新对话",
        user_id=current_user.id if current_user else None,
        owner_ip=_client_ip(request),
        is_ephemeral=is_guest,
        expires_at=(datetime.utcnow() + timedelta(hours=_EPHEMERAL_TTL_HOURS)) if is_guest else None,
        synced_to_admin=not is_guest,
    )
    db.add(session)
    await db.commit()
    await db.refresh(session)
    return _serialize_chat_session(session)


@router.post(
    "/message/agentic",
    dependencies=[Depends(rate_limit("chat_message", **_CHAT_HEAVY_LIMIT))],
)
async def send_message_agentic(
    message_data: ChatMessageCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """
    A-RAG / Agentic-SAG2 流式对话（SSE）

    事件协议：
    - ready: {"session_id", "is_ephemeral", "expires_at", "synced", "max_context_tokens", "enable_thinking", "enable_web_search", "attachments"}
    - reasoning: {"content"}
    - tool_start: {"tool_call_id", "name", "input", "arguments", "kind"}
    - tool_result: {"tool_call_id", "name", "ok", "kind", "summary", "sag2_trace"?, "web_results"?}
    - text: {"content"}
    - evidence_warning: {"message"}
    - context_usage: {"prompt_tokens", "completion_tokens", "reasoning_tokens", "total_tokens", "attachment_tokens", "system_tokens", "history_tokens", "tool_tokens", "max_context_tokens", "usage_ratio", "estimated"}
    - done: {"session_id", "cached"?, "is_ephemeral", "synced"}
    - error: {"message"}
    """
    client_ip = _client_ip(request)
    is_guest = current_user is None
    enable_thinking = bool(message_data.enable_thinking)
    enable_web_search = bool(message_data.enable_web_search)

    if message_data.session_id:
        result = await db.execute(
            select(ChatSession)
            .options(selectinload(ChatSession.messages))
            .where(ChatSession.id == message_data.session_id)
        )
        session = result.scalar_one_or_none()
        if not session:
            session = ChatSession(
                title="新对话",
                user_id=current_user.id if current_user else None,
                owner_ip=client_ip,
                is_ephemeral=is_guest,
                expires_at=(datetime.utcnow() + timedelta(hours=_EPHEMERAL_TTL_HOURS)) if is_guest else None,
                synced_to_admin=not is_guest,
                enable_thinking=enable_thinking,
                enable_web_search=enable_web_search,
            )
            db.add(session)
            await db.flush()
        elif not _owns_session(session, current_user, client_ip):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权访问该会话")
        elif _is_expired_ephemeral(session) and not _is_admin(current_user):
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="临时会话已过期，请开启新对话")
        else:
            session.enable_thinking = enable_thinking
            session.enable_web_search = enable_web_search
            session.updated_at = datetime.utcnow()
    else:
        session = ChatSession(
            title="新对话",
            user_id=current_user.id if current_user else None,
            owner_ip=client_ip,
            is_ephemeral=is_guest,
            expires_at=(datetime.utcnow() + timedelta(hours=_EPHEMERAL_TTL_HOURS)) if is_guest else None,
            synced_to_admin=not is_guest,
            enable_thinking=enable_thinking,
            enable_web_search=enable_web_search,
        )
        db.add(session)
        await db.flush()

    # 提前取成局部变量，避免流式生成器内访问 detached ORM 对象
    session_id = session.id
    session_is_ephemeral = bool(session.is_ephemeral)
    session_expires_at = session.expires_at.isoformat() if session.expires_at else None
    session_synced = bool(session.synced_to_admin)

    # 校验并绑定本轮附件（不把长篇 OCR 原文塞入用户气泡 content）
    raw_att_ids = [str(aid).strip() for aid in (message_data.attachment_ids or []) if str(aid).strip()]
    dedup_att_ids = list(dict.fromkeys(raw_att_ids))[:_MAX_ATTACHMENTS_PER_TURN]
    att_context_block = ""
    attachment_tokens = 0
    attachment_summaries: list[dict[str, Any]] = []

    if dedup_att_ids:
        att_rows = (
            await db.execute(select(ChatAttachment).where(ChatAttachment.id.in_(dedup_att_ids)))
        ).scalars().all()
        att_by_id = {a.id: a for a in att_rows}
        ordered_atts: list[ChatAttachment] = []
        for aid in dedup_att_ids:
            att = att_by_id.get(aid)
            if att is None:
                raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="部分附件不存在或已过期")
            if not check_attachment_access(att, current_user, client_ip):
                raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="无权使用该附件")
            if att.parse_status != "ready":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"附件《{att.filename}》尚未解析就绪（当前状态：{att.parse_status}）",
                )
            att.session_id = session_id
            ordered_atts.append(att)

        att_context_block, attachment_tokens, attachment_summaries = build_attachments_context(ordered_atts)

    user_message = ChatMessage(
        session_id=session_id,
        role="user",
        content=message_data.content,
        attachments_json=json.dumps(attachment_summaries, ensure_ascii=False) if attachment_summaries else None,
    )
    db.add(user_message)
    await db.flush()
    await db.refresh(user_message)
    await db.commit()

    result = await db.execute(
        select(ChatMessage)
        .where(ChatMessage.session_id == session_id)
        .order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
        .limit(10)
    )
    history = list(reversed(result.scalars().all()))
    is_first_turn = len(history) <= 1
    history_msgs = [{"role": msg.role, "content": msg.content} for msg in history]

    # 仅在喂给 LLM 的当轮消息里注入 <attached_file> 上下文块
    if att_context_block and history_msgs:
        history_msgs[-1]["content"] = f"{history_msgs[-1]['content']}\n\n{att_context_block}"

    system_tokens_est = estimate_tokens(ARAG_SYSTEM_PROMPT)
    history_tokens_est = sum(estimate_tokens(m.content) for m in history)

    # ---- QA 一级缓存：开启深度思考 / 联网搜索 / 附带多模态附件时一律绕过缓存 ----
    bypass_cache = enable_thinking or enable_web_search or bool(attachment_summaries)
    q_hash = _question_hash(message_data.content)
    cached_hit = None
    if not bypass_cache:
        qa_ttl_cutoff = datetime.utcnow() - timedelta(days=_QA_CACHE_TTL_DAYS)
        cached_hit = (
            await db.execute(
                select(ChatQaCache).where(
                    ChatQaCache.question_hash == q_hash,
                    ChatQaCache.created_at > qa_ttl_cutoff,
                )
            )
        ).scalar_one_or_none()

    if cached_hit:
        cached_answer = cached_hit.answer
        cached_completion_tokens = estimate_tokens(cached_answer)
        cached_prompt_tokens = system_tokens_est + history_tokens_est
        cached_total_tokens = cached_prompt_tokens + cached_completion_tokens
        cached_usage = {
            "prompt_tokens": cached_prompt_tokens,
            "completion_tokens": cached_completion_tokens,
            "reasoning_tokens": 0,
            "total_tokens": cached_total_tokens,
            "attachment_tokens": 0,
            "system_tokens": system_tokens_est,
            "history_tokens": history_tokens_est,
            "tool_tokens": 0,
            "max_context_tokens": _MAX_CONTEXT_TOKENS,
            "usage_ratio": round(min(1.0, cached_total_tokens / _MAX_CONTEXT_TOKENS), 6),
            "estimated": True,
        }

        async def replay():
            yield _sse("ready", {
                "session_id": session_id,
                "is_ephemeral": session_is_ephemeral,
                "expires_at": session_expires_at,
                "synced": session_synced,
                "max_context_tokens": _MAX_CONTEXT_TOKENS,
                "enable_thinking": enable_thinking,
                "enable_web_search": enable_web_search,
                "attachments": attachment_summaries,
            })
            yield _sse("text", {"content": cached_answer})
            yield _sse("context_usage", cached_usage)
            yield _sse("done", {
                "session_id": session_id,
                "cached": True,
                "is_ephemeral": session_is_ephemeral,
                "synced": session_synced,
            })

        async def replay_persist():
            cached_hit.hit_count += 1
            cached_hit.last_hit_at = datetime.utcnow()
            db.add(cached_hit)
            assistant_message = ChatMessage(
                session_id=session_id,
                role="assistant",
                content=cached_answer,
                token_usage_json=json.dumps(cached_usage, ensure_ascii=False),
            )
            db.add(assistant_message)
            now_dt = datetime.utcnow()
            if is_first_turn:
                title = message_data.content[:20] + "..." if len(message_data.content) > 20 else message_data.content
                await db.execute(
                    text(
                        "UPDATE chat_sessions SET title = :t, last_context_tokens = :tok, updated_at = :now "
                        "WHERE id = :sid"
                    ),
                    {"t": title, "tok": cached_total_tokens, "now": now_dt, "sid": session_id},
                )
            else:
                await db.execute(
                    text(
                        "UPDATE chat_sessions SET last_context_tokens = :tok, updated_at = :now "
                        "WHERE id = :sid"
                    ),
                    {"tok": cached_total_tokens, "now": now_dt, "sid": session_id},
                )
            await db.commit()

        await replay_persist()
        return StreamingResponse(
            replay(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    async def generate():
        yield _sse("ready", {
            "session_id": session_id,
            "is_ephemeral": session_is_ephemeral,
            "expires_at": session_expires_at,
            "synced": session_synced,
            "max_context_tokens": _MAX_CONTEXT_TOKENS,
            "enable_thinking": enable_thinking,
            "enable_web_search": enable_web_search,
            "attachments": attachment_summaries,
        })

        if _ARAG_SEMAPHORE.locked():
            yield _sse("error", {"message": "小魄罗正在招呼太多客人啦，请稍等片刻再试～"})
            return

        async with _ARAG_SEMAPHORE:
            final_text = ""
            reasoning_chunks: list[str] = []
            tool_trace_entries: list[dict[str, Any]] = []
            tool_call_count = 0
            tool_output_tokens_est = 0
            last_real_usage: dict[str, int] = {}
            max_reasoning_tokens_real = 0

            def _capture_usage(usage_dict: dict[str, int]) -> None:
                nonlocal last_real_usage, max_reasoning_tokens_real
                if usage_dict.get("total_tokens", 0) > 0 or usage_dict.get("prompt_tokens", 0) > 0:
                    last_real_usage = dict(usage_dict)
                rt = int(usage_dict.get("reasoning_tokens") or 0)
                if rt > max_reasoning_tokens_real:
                    max_reasoning_tokens_real = rt

            try:
                queue: asyncio.Queue = asyncio.Queue()
                agent = build_arag_agent(
                    on_reasoning=lambda delta: queue.put_nowait(("reasoning", {"content": delta})),
                    enable_thinking=enable_thinking,
                    enable_web_search=enable_web_search,
                    on_usage=_capture_usage,
                )
                stream = await agent.astream_events({"messages": history_msgs}, version="v3")

                async def pump_messages():
                    async for message in stream.messages:
                        async for delta in message.text:
                            if delta:
                                await queue.put(("text", {"content": delta}))

                async def pump_tools():
                    async for call in stream.tool_calls:
                        nonlocal tool_call_count, tool_output_tokens_est
                        tool_call_count += 1
                        call_id = str(getattr(call, "id", "") or f"call_{tool_call_count}")
                        kind = _tool_kind(call.tool_name)
                        input_text = call.input if isinstance(call.input, str) else json.dumps(
                            call.input if call.input else {}, ensure_ascii=False, default=str
                        )
                        await queue.put(("tool_start", {
                            "tool_call_id": call_id,
                            "name": call.tool_name,
                            "input": input_text[:200],
                            "arguments": input_text[:200],
                            "kind": kind,
                        }))
                        async for _ in getattr(call, "output_deltas", []):
                            pass
                        error = getattr(call, "error", None)
                        raw_out_text = (
                            getattr(call.output, "content", None)
                            if error is None
                            else str(error)
                        )
                        if not isinstance(raw_out_text, str):
                            raw_out_text = json.dumps(call.output, ensure_ascii=False, default=str) if error is None else str(error)
                        tool_output_tokens_est += estimate_tokens(raw_out_text[:24000])

                        summary = _summarize_tool_output(call.output) if error is None else str(error)[:120]
                        result_payload: dict[str, Any] = {
                            "tool_call_id": call_id,
                            "name": call.tool_name,
                            "ok": error is None,
                            "kind": kind,
                            "summary": summary,
                        }
                        trace_entry: dict[str, Any] = {
                            "tool_call_id": call_id,
                            "name": call.tool_name,
                            "input": input_text[:200],
                            "arguments": input_text[:200],
                            "ok": error is None,
                            "kind": kind,
                            "summary": summary,
                        }
                        if error is None:
                            sag2_trace = _extract_sag2_trace(call.output)
                            if sag2_trace is not None:
                                result_payload["sag2_trace"] = sag2_trace
                                trace_entry["sag2_trace"] = sag2_trace
                            web_results = _extract_web_results(call.output)
                            if web_results is not None:
                                result_payload["web_results"] = web_results
                                trace_entry["web_results"] = web_results

                        tool_trace_entries.append(trace_entry)
                        await queue.put(("tool_result", result_payload))

                tasks = [
                    asyncio.create_task(pump_messages()),
                    asyncio.create_task(pump_tools()),
                ]
                try:
                    while any(not t.done() for t in tasks) or not queue.empty():
                        try:
                            kind, data = await asyncio.wait_for(queue.get(), timeout=0.25)
                        except asyncio.TimeoutError:
                            continue
                        if kind == "text":
                            final_text += data["content"]
                        elif kind == "reasoning" and data.get("content"):
                            reasoning_chunks.append(data["content"])
                        yield _sse(kind, data)
                    failed = next((t for t in tasks if t.done() and t.exception()), None)
                    if failed is not None:
                        raise failed.exception()
                finally:
                    for t in tasks:
                        t.cancel()

                thinking_content = "".join(reasoning_chunks).strip() or None
                reasoning_est = estimate_tokens(thinking_content) if thinking_content else 0

                if last_real_usage and (last_real_usage.get("total_tokens", 0) > 0 or last_real_usage.get("prompt_tokens", 0) > 0):
                    prompt_tokens = int(last_real_usage.get("prompt_tokens") or 0)
                    completion_tokens = int(last_real_usage.get("completion_tokens") or 0)
                    reasoning_tokens = max(int(last_real_usage.get("reasoning_tokens") or 0), max_reasoning_tokens_real)
                    if reasoning_tokens <= 0 and reasoning_est > 0:
                        reasoning_tokens = reasoning_est
                    total_tokens = int(last_real_usage.get("total_tokens") or (prompt_tokens + completion_tokens))
                    estimated_flag = False
                else:
                    prompt_tokens = system_tokens_est + history_tokens_est + attachment_tokens + tool_output_tokens_est
                    reasoning_tokens = reasoning_est
                    completion_tokens = estimate_tokens(final_text) + reasoning_tokens
                    total_tokens = prompt_tokens + completion_tokens
                    estimated_flag = True

                context_usage_payload = {
                    "prompt_tokens": int(prompt_tokens),
                    "completion_tokens": int(completion_tokens),
                    "reasoning_tokens": int(reasoning_tokens),
                    "total_tokens": int(total_tokens),
                    "attachment_tokens": int(attachment_tokens),
                    "system_tokens": int(system_tokens_est),
                    "history_tokens": int(history_tokens_est),
                    "tool_tokens": int(tool_output_tokens_est),
                    "max_context_tokens": _MAX_CONTEXT_TOKENS,
                    "usage_ratio": round(min(1.0, total_tokens / _MAX_CONTEXT_TOKENS), 6),
                    "estimated": estimated_flag,
                }

                if tool_call_count > 0 and final_text and not _has_citation(final_text):
                    yield _sse("evidence_warning", {"message": "这次小魄罗没有引用到文章来源，答案请自行核实～"})
                yield _sse("context_usage", context_usage_payload)
                yield _sse("done", {
                    "session_id": session_id,
                    "is_ephemeral": session_is_ephemeral,
                    "synced": session_synced,
                })
            except Exception as e:
                thinking_content = "".join(reasoning_chunks).strip() or None
                context_usage_payload = None
                error_text = str(e)
                if "Invalid token" in error_text or "401" in error_text:
                    yield _sse("error", {"message": "模型网关鉴权失败，暂时无法回答，请站长检查后端 AI 配置。"})
                else:
                    yield _sse("error", {"message": f"A-RAG 服务暂时不可用：{error_text[:200]}"})

            # 持久化本轮回答 + 思考链 + 工具轨迹 + 上下文用量
            if final_text:
                assistant_message = ChatMessage(
                    session_id=session_id,
                    role="assistant",
                    content=final_text,
                    thinking_content=thinking_content,
                    tool_trace_json=json.dumps(tool_trace_entries, ensure_ascii=False) if tool_trace_entries else None,
                    token_usage_json=json.dumps(context_usage_payload, ensure_ascii=False) if context_usage_payload else None,
                )
                db.add(assistant_message)
                last_tok = int((context_usage_payload or {}).get("total_tokens") or 0)
                now_dt = datetime.utcnow()
                if is_first_turn:
                    title = message_data.content[:20] + "..." if len(message_data.content) > 20 else message_data.content
                    await db.execute(
                        text(
                            "UPDATE chat_sessions SET title = :t, last_context_tokens = :tok, updated_at = :now "
                            "WHERE id = :sid"
                        ),
                        {"t": title, "tok": last_tok, "now": now_dt, "sid": session_id},
                    )
                else:
                    await db.execute(
                        text(
                            "UPDATE chat_sessions SET last_context_tokens = :tok, updated_at = :now "
                            "WHERE id = :sid"
                        ),
                        {"tok": last_tok, "now": now_dt, "sid": session_id},
                    )
                await record_ai_call(db)
                await db.commit()

                # 仅在未开启深度思考/联网搜索且无附件时写入共享 QA 缓存
                if (not bypass_cache) and tool_call_count > 0 and _has_citation(final_text):
                    try:
                        db.add(ChatQaCache(
                            question_hash=q_hash,
                            question=message_data.content,
                            answer=final_text,
                        ))
                        await db.commit()
                    except Exception:
                        await db.rollback()
                        try:
                            existing = (
                                await db.execute(
                                    select(ChatQaCache).where(ChatQaCache.question_hash == q_hash)
                                )
                            ).scalar_one_or_none()
                            if existing is not None:
                                existing.answer = final_text
                                existing.created_at = datetime.utcnow()
                                await db.commit()
                        except Exception:
                            await db.rollback()

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---- QA 缓存管理通道（仅管理员） ----

@router.get("/qa-cache", dependencies=[Depends(get_current_admin)])
async def list_qa_cache(
    db: AsyncSession = Depends(get_db),
    stale_only: bool = False,
):
    """列出 QA 缓存条目（按创建时间倒序，前 50 条）。?stale_only=true 只看过期行。"""
    cutoff = datetime.utcnow() - timedelta(days=_QA_CACHE_TTL_DAYS)
    q = select(ChatQaCache).order_by(ChatQaCache.created_at.desc()).limit(50)
    if stale_only:
        q = q.where(ChatQaCache.created_at <= cutoff)
    rows = (await db.execute(q)).scalars().all()
    return {
        "total_shown": len(rows),
        "ttl_days": _QA_CACHE_TTL_DAYS,
        "items": [
            {
                "id": r.id,
                "question": r.question,
                "answer_preview": (r.answer or "")[:200],
                "hit_count": r.hit_count,
                "created_at": r.created_at,
                "stale": r.created_at <= cutoff,
            }
            for r in rows
        ],
    }


@router.delete("/qa-cache", dependencies=[Depends(get_current_admin)])
async def clear_qa_cache(
    stale_only: bool = True,
    db: AsyncSession = Depends(get_db),
):
    """清 QA 缓存。默认只清过期行（stale_only=true）；传 false 全清。"""
    cutoff = datetime.utcnow() - timedelta(days=_QA_CACHE_TTL_DAYS)
    q = select(ChatQaCache)
    if stale_only:
        q = q.where(ChatQaCache.created_at <= cutoff)
    rows = (await db.execute(q)).scalars().all()
    for r in rows:
        await db.delete(r)
    await db.commit()
    return {"deleted": len(rows), "stale_only": stale_only}


@router.delete("/qa-cache/{cache_id}", dependencies=[Depends(get_current_admin)])
async def delete_qa_cache_entry(
    cache_id: int,
    db: AsyncSession = Depends(get_db),
):
    """单删一条 QA 缓存（清那条答得差的）。"""
    row = (await db.execute(select(ChatQaCache).where(ChatQaCache.id == cache_id))).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="缓存条目不存在")
    await db.delete(row)
    await db.commit()
    return {"deleted": 1, "id": cache_id}


async def _query_my_sessions(db: AsyncSession, current_user: Optional[User]) -> list[MyChatSessionItem]:
    if not current_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录后可查看自己的同步对话记录")

    rows = (
        await db.execute(
            select(
                ChatSession.id,
                ChatSession.title,
                sa_func.count(ChatMessage.id).label("msg_count"),
                ChatSession.is_ephemeral,
                ChatSession.expires_at,
                ChatSession.synced_to_admin,
                ChatSession.last_context_tokens,
                ChatSession.enable_thinking,
                ChatSession.enable_web_search,
                ChatSession.created_at,
                ChatSession.updated_at,
            )
            .outerjoin(ChatMessage, ChatMessage.session_id == ChatSession.id)
            .where(
                ChatSession.user_id == current_user.id,
                ChatSession.is_ephemeral == False,
            )
            .group_by(ChatSession.id)
            .order_by(
                sa_func.coalesce(ChatSession.updated_at, ChatSession.created_at).desc(),
                ChatSession.created_at.desc(),
            )
            .limit(200)
        )
    ).all()
    return [
        MyChatSessionItem(
            id=r.id,
            title=r.title,
            message_count=int(r.msg_count or 0),
            is_ephemeral=bool(r.is_ephemeral),
            expires_at=r.expires_at,
            synced_to_admin=bool(r.synced_to_admin),
            last_context_tokens=int(r.last_context_tokens or 0),
            enable_thinking=bool(r.enable_thinking),
            enable_web_search=bool(r.enable_web_search),
            created_at=r.created_at,
            updated_at=r.updated_at,
        )
        for r in rows
    ]


def _classify_chat_time_bucket(
    ts: Optional[datetime],
    now_utc: datetime,
    tz_offset_minutes: int = 480,
) -> str:
    """按客户端时区自然日将时间分为 today / last_7_days / last_30_days / last_year / older。"""
    if ts is None:
        return "older"
    ts_naive = ts.replace(tzinfo=None) if ts.tzinfo is not None else ts
    offset = timedelta(minutes=tz_offset_minutes)
    diff_days = ((now_utc + offset).date() - (ts_naive + offset).date()).days
    if diff_days <= 0:
        return "today"
    if diff_days <= 7:
        return "last_7_days"
    if diff_days <= 30:
        return "last_30_days"
    if diff_days <= 365:
        return "last_year"
    return "older"


def _is_chat_empty_or_untitled(title: Optional[str], message_count: int) -> bool:
    clean_title = (title or "").strip()
    return (
        message_count <= 0
        or clean_title in ("", "新对话", "未命名对话")
        or clean_title.startswith("你是博客前台的桌宠")
    )


async def _cleanup_chat_attachments(db: AsyncSession, session_ids: list[str]) -> None:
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


@router.get("/sessions/mine", response_model=list[MyChatSessionItem])
async def list_my_synced_sessions(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """登录用户跨设备永久同步的 AI 对话列表（按最近更新时间倒序，未登录返回 401）。"""
    _ = request
    return await _query_my_sessions(db, current_user)


@router.get("/sessions", response_model=list[MyChatSessionItem])
async def list_my_sessions(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """兼容别名：同 GET /api/v1/chat/sessions/mine。"""
    _ = request
    return await _query_my_sessions(db, current_user)


@router.post("/sessions/batch-delete", response_model=ChatSessionBatchDeleteResponse)
async def batch_delete_my_sessions(
    payload: ChatSessionBatchDeleteRequest,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """登录用户批量删除自己的同步对话（支持勾选 ID 列表或按时间桶一键清理）。"""
    if not current_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="登录后可批量管理自己的同步对话")

    cleaned_ids = list(dict.fromkeys(str(sid).strip() for sid in (payload.session_ids or []) if str(sid).strip()))
    bucket = payload.bucket
    if not cleaned_ids and not bucket:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="请至少勾选会话或指定要清理的时间分组")

    now_utc = datetime.utcnow()
    deleted_ids: list[str] = []
    deleted_set: set[str] = set()

    if cleaned_ids:
        rows = (
            await db.execute(
                select(ChatSession).where(
                    ChatSession.id.in_(cleaned_ids),
                    ChatSession.user_id == current_user.id,
                    ChatSession.is_ephemeral == False,
                )
            )
        ).scalars().all()
        for sess in rows:
            await db.delete(sess)
            deleted_ids.append(sess.id)
            deleted_set.add(sess.id)

    if bucket:
        msg_count_sq = (
            select(sa_func.count(ChatMessage.id))
            .where(ChatMessage.session_id == ChatSession.id)
            .correlate(ChatSession)
            .scalar_subquery()
        )
        rows = (
            await db.execute(
                select(ChatSession, msg_count_sq.label("msg_count")).where(
                    ChatSession.user_id == current_user.id,
                    ChatSession.is_ephemeral == False,
                )
            )
        ).all()
        for sess, msg_count in rows:
            if sess.id in deleted_set:
                continue
            ts = sess.updated_at or sess.created_at
            matched = (
                bucket == "all"
                or (bucket == "empty_or_untitled" and _is_chat_empty_or_untitled(sess.title, int(msg_count or 0)))
                or _classify_chat_time_bucket(ts, now_utc, payload.tz_offset_minutes) == bucket
            )
            if matched:
                await db.delete(sess)
                deleted_ids.append(sess.id)
                deleted_set.add(sess.id)

    if deleted_ids:
        await _cleanup_chat_attachments(db, deleted_ids)
        await db.commit()

    return ChatSessionBatchDeleteResponse(
        deleted_count=len(deleted_ids),
        deleted_ids=deleted_ids,
        message=f"已批量删除 {len(deleted_ids)} 条对话" if deleted_ids else "没有符合条件的可删除对话",
    )


@router.get("/session/{session_id}/history", response_model=ChatSessionWithMessages)
async def get_session_history(
    session_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """获取会话完整历史（含思考链、工具/SAG2 轨迹、附件元数据与上下文用量）。"""
    session = await _load_owned_session(session_id, db, current_user, _client_ip(request))
    ordered_messages = sorted(session.messages, key=lambda m: (m.created_at or datetime.min, m.id or 0))
    return ChatSessionWithMessages(
        id=session.id,
        title=session.title,
        is_ephemeral=bool(getattr(session, "is_ephemeral", False)),
        expires_at=getattr(session, "expires_at", None),
        synced_to_admin=bool(getattr(session, "synced_to_admin", False)),
        last_context_tokens=int(getattr(session, "last_context_tokens", 0) or 0),
        enable_thinking=bool(getattr(session, "enable_thinking", False)),
        enable_web_search=bool(getattr(session, "enable_web_search", False)),
        created_at=session.created_at,
        updated_at=session.updated_at,
        messages=[_serialize_chat_message(m) for m in ordered_messages],
    )


@router.delete("/session/{session_id}")
async def delete_session(
    session_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """删除会话（严格归属校验）。"""
    session = await _load_owned_session(session_id, db, current_user, _client_ip(request))
    await _cleanup_chat_attachments(db, [session.id])
    await db.delete(session)
    await db.commit()
    return {"message": "删除成功"}


@router.post(
    "/prompt-lab",
    response_model=PromptLabResponse,
    dependencies=[Depends(rate_limit("prompt_lab", **_LAB_LIMIT))],
)
async def prompt_lab(
    request: PromptLabRequest,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """Prompt 实验室 - 测试 Prompt 效果"""
    _ = current_user
    openai_service = OpenAIService()

    full_prompt = request.prompt
    if request.input_text:
        full_prompt = f"{request.prompt}\n\n输入内容：\n{request.input_text}"

    try:
        result, usage = await openai_service.complete(
            prompt=full_prompt,
            max_tokens=request.max_tokens,
            temperature=request.temperature,
        )
        await record_ai_call(db)
        return PromptLabResponse(
            result=result,
            prompt_tokens=usage.get("prompt_tokens", 0),
            completion_tokens=usage.get("completion_tokens", 0),
            total_tokens=usage.get("total_tokens", 0),
        )
    except Exception as e:
        logger.exception("prompt-lab 调用失败")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="AI 服务暂时不可用，请稍后再试",
        ) from e


def _apply_prompt_variables(template: str, variables: dict[str, str]) -> str:
    """将模板中的 【变量】 / {{变量}} / [变量] / {变量} 替换为实际值（跳过 Markdown 链接 [text](url)）。"""
    rendered = template
    for raw_key, raw_val in (variables or {}).items():
        key = str(raw_key or "").strip()
        if not key or raw_val is None:
            continue
        val = str(raw_val)
        if not val:
            continue
        escaped = _re_mod.escape(key)
        rendered = rendered.replace(f"【{key}】", val)
        rendered = _re_mod.sub(r"\{\{\s*" + escaped + r"\s*\}\}", lambda _m, v=val: v, rendered)
        rendered = _re_mod.sub(r"\[" + escaped + r"\](?!\()", lambda _m, v=val: v, rendered)
        rendered = _re_mod.sub(r"(?<!\{)\{" + escaped + r"\}(?!\})", lambda _m, v=val: v, rendered)
    return rendered


def _extract_stream_chunk_parts(chunk: Any) -> tuple[str, str, Optional[dict[str, int]]]:
    """兼容 OpenAI SDK 对象与 dict chunk，提取 (reasoning_delta, text_delta, usage_dict)。"""
    reasoning_delta = ""
    text_delta = ""
    usage_dict: Optional[dict[str, int]] = None

    raw_usage = chunk.get("usage") if isinstance(chunk, dict) else getattr(chunk, "usage", None)
    if raw_usage is not None:
        if isinstance(raw_usage, dict):
            pt = int(raw_usage.get("prompt_tokens") or 0)
            ct = int(raw_usage.get("completion_tokens") or 0)
            tt = int(raw_usage.get("total_tokens") or (pt + ct))
            details = raw_usage.get("completion_tokens_details") or {}
            rt = int(
                raw_usage.get("reasoning_tokens")
                or (details.get("reasoning_tokens") if isinstance(details, dict) else 0)
                or 0
            )
        else:
            pt = int(getattr(raw_usage, "prompt_tokens", 0) or 0)
            ct = int(getattr(raw_usage, "completion_tokens", 0) or 0)
            tt = int(getattr(raw_usage, "total_tokens", 0) or (pt + ct))
            details = getattr(raw_usage, "completion_tokens_details", None)
            rt = int(
                getattr(raw_usage, "reasoning_tokens", 0)
                or (getattr(details, "reasoning_tokens", 0) if details is not None else 0)
                or 0
            )
        if pt > 0 or ct > 0 or tt > 0:
            usage_dict = {
                "prompt_tokens": max(0, pt),
                "completion_tokens": max(0, ct),
                "reasoning_tokens": max(0, rt),
                "total_tokens": max(0, tt),
            }

    choices = chunk.get("choices") if isinstance(chunk, dict) else getattr(chunk, "choices", None)
    if choices:
        first = choices[0]
        delta = first.get("delta") if isinstance(first, dict) else getattr(first, "delta", None)
        if delta is not None:
            if isinstance(delta, dict):
                r_val = delta.get("reasoning_content")
                t_val = delta.get("content")
            else:
                r_val = getattr(delta, "reasoning_content", None)
                if not r_val:
                    extra = getattr(delta, "model_extra", None)
                    if isinstance(extra, dict):
                        r_val = extra.get("reasoning_content")
                t_val = getattr(delta, "content", None)
            if isinstance(r_val, str) and r_val:
                reasoning_delta = r_val
            if isinstance(t_val, str) and t_val:
                text_delta = t_val

    return reasoning_delta, text_delta, usage_dict


_PROMPT_OPTIMIZE_GOAL_GUIDES: dict[str, str] = {
    "structured": (
        "目标：结构化工程改写。补齐清晰的角色设定（Role）、任务背景（Context）、"
        "核心目标（Goal）、硬性约束（Constraints）、执行步骤（Workflow）与输出格式（Output Format），"
        "确保可直接用于生产级工程任务。"
    ),
    "clarity": (
        "目标：更清晰具体。消除原始指令中的模糊表述与歧义，补充边界条件、验收标准与"
        "输入输出规范，让模型一次命中预期。"
    ),
    "concise": (
        "目标：精简高密度。删去重复客套和冗余描述，显著压缩 Token 消耗，同时 100% 保留"
        "关键指令、约束条件与输出结构。"
    ),
    "agent": (
        "目标：Agent 系统指令化。面向具备多步规划与只读工具调用能力的 AI Agent，"
        "补齐工具检索优先原则、拒答与越界保护边界、零幻觉引证规范与结构化总结格式。"
    ),
}

_PROMPT_OPTIMIZE_SYSTEM_PROMPT = """你是一名资深 Prompt Engineer（提示词架构师），擅长诊断、重构与工程化打磨高质量大模型提示词。

请严格按以下中文 Markdown 结构输出（不要输出多余寒暄）：

### 诊断要点
- 用 3~5 条简明要点指出原始 Prompt 的具体问题（如目标模糊、缺少约束、输出格式未定、变量未抽离等）。

### 优化后 Prompt 模板
```markdown
（在此给出可直接复制使用的完整优化后 Prompt，将可替换的用户参数统一用 【变量名】 标出）
```

### 推荐变量位
- 逐条列出模板中的每个 `【变量名】`，说明其含义与填写示例。"""


def _stream_magpie_sse(
    *,
    messages: list[dict[str, str]],
    enable_thinking: bool,
    temperature: float,
    max_tokens: int,
    db: Optional[AsyncSession],
    operation_label: str,
    record_stats: bool = True,
    meta_payload: Optional[dict[str, Any]] = None,
) -> StreamingResponse:
    """统一走 Magpie / resolve_model_endpoints() 的纯只读 SSE 流式生成。"""

    async def generate():
        if meta_payload is not None:
            yield _sse("meta", meta_payload)

        endpoints = resolve_model_endpoints()
        if not endpoints:
            yield _sse("error", {"message": "当前未配置可用的 AI 模型网关，请稍后再试"})
            return

        prompt_est = sum(estimate_tokens(m.get("content", "")) for m in messages)
        emitted_any = False
        used_model = ""
        text_chunks: list[str] = []
        reasoning_chunks: list[str] = []
        real_usage: Optional[dict[str, int]] = None
        last_error: Optional[Exception] = None

        for ep in endpoints:
            client = ep.client(timeout=180.0, max_retries=1)
            extra_body = {"thinking": {"type": "enabled" if enable_thinking else "disabled"}}
            try:
                try:
                    stream = await client.chat.completions.create(
                        model=ep.model_id,
                        messages=messages,
                        max_tokens=max_tokens,
                        temperature=temperature,
                        stream=True,
                        stream_options={"include_usage": True},
                        extra_body=extra_body,
                    )
                except TypeError:
                    stream = await client.chat.completions.create(
                        model=ep.model_id,
                        messages=messages,
                        max_tokens=max_tokens,
                        temperature=temperature,
                        stream=True,
                        extra_body=extra_body,
                    )

                used_model = ep.model_id
                async for chunk in stream:
                    r_delta, t_delta, u_dict = _extract_stream_chunk_parts(chunk)
                    if u_dict is not None:
                        real_usage = u_dict
                    if r_delta:
                        emitted_any = True
                        reasoning_chunks.append(r_delta)
                        yield _sse("reasoning", {"content": r_delta})
                    if t_delta:
                        emitted_any = True
                        text_chunks.append(t_delta)
                        yield _sse("text", {"content": t_delta})
                break
            except Exception as exc:  # noqa: BLE001
                last_error = exc
                logger.warning("%s endpoint %s failed: %s", operation_label, ep.ref, exc)
                if emitted_any:
                    yield _sse("error", {"message": f"流式生成中断：{str(exc)[:180]}"})
                    return
                continue
        else:
            err_msg = str(last_error)[:180] if last_error else "所有模型端点均不可用"
            yield _sse("error", {"message": f"AI 服务暂时不可用：{err_msg}"})
            return

        full_text = "".join(text_chunks)
        full_reasoning = "".join(reasoning_chunks)
        if real_usage is not None:
            usage_payload = {
                "prompt_tokens": real_usage["prompt_tokens"],
                "completion_tokens": real_usage["completion_tokens"],
                "reasoning_tokens": real_usage["reasoning_tokens"],
                "total_tokens": real_usage["total_tokens"],
                "estimated": False,
                "model": used_model,
            }
        else:
            reasoning_tok = estimate_tokens(full_reasoning) if full_reasoning else 0
            completion_tok = estimate_tokens(full_text) + reasoning_tok
            usage_payload = {
                "prompt_tokens": prompt_est,
                "completion_tokens": completion_tok,
                "reasoning_tokens": reasoning_tok,
                "total_tokens": prompt_est + completion_tok,
                "estimated": True,
                "model": used_model,
            }

        if record_stats and db is not None:
            try:
                await record_ai_call(db)
            except Exception:
                logger.warning("%s record_ai_call 失败（不影响流输出）", operation_label, exc_info=True)

        yield _sse("usage", usage_payload)
        yield _sse("done", {"ok": True, "model": used_model})

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post(
    "/prompt-lab/stream",
    dependencies=[Depends(rate_limit("prompt_lab_stream", **_LAB_LIMIT))],
)
async def prompt_lab_stream(
    payload: PromptLabStreamRequest,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """Prompt 实验室 SSE 流式试跑（100% 纯只读生成，支持变量填槽与深度思考开关）。"""
    _ = current_user
    rendered_prompt = _apply_prompt_variables(payload.prompt, payload.variables)
    full_prompt = rendered_prompt
    if payload.input_text and payload.input_text.strip():
        full_prompt = f"{rendered_prompt}\n\n输入内容：\n{payload.input_text.strip()}"

    return _stream_magpie_sse(
        messages=[{"role": "user", "content": full_prompt}],
        enable_thinking=bool(payload.enable_thinking),
        temperature=float(payload.temperature),
        max_tokens=int(payload.max_tokens),
        db=db,
        operation_label="prompt-lab/stream",
    )


@router.post(
    "/prompt-optimize/stream",
    dependencies=[Depends(rate_limit("prompt_optimize_stream", **_LAB_LIMIT))],
)
async def prompt_optimize_stream(
    payload: PromptOptimizeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """AI 提示词优化师 SSE 流式改写（100% 纯只读生成：诊断要点 + 优化后模板 + 推荐变量位）。"""
    _ = current_user
    goal_guide = _PROMPT_OPTIMIZE_GOAL_GUIDES.get(payload.goal, _PROMPT_OPTIMIZE_GOAL_GUIDES["structured"])
    user_parts = [
        f"【优化方向】{payload.goal}",
        goal_guide,
        "",
        "【原始 Prompt】",
        payload.prompt.strip(),
    ]
    if payload.context and payload.context.strip():
        user_parts.extend(["", "【补充使用场景与约束】", payload.context.strip()])

    return _stream_magpie_sse(
        messages=[
            {"role": "system", "content": _PROMPT_OPTIMIZE_SYSTEM_PROMPT},
            {"role": "user", "content": "\n".join(user_parts)},
        ],
        enable_thinking=False,
        temperature=0.5,
        max_tokens=2200,
        db=db,
        operation_label="prompt-optimize/stream",
    )


_PAPER_CRITIC_MAX_CHARS = 12000

_PAPER_CRITIC_LENS_META: dict[str, dict[str, str]] = {
    "mechanism": {
        "label": "核心机制与数学假设拆解",
        "system": (
            "你是顶会领域主席（NeurIPS / ICML / OSDI）兼资深 AI 系统架构师。"
            "请以高信息密度、零套话（严禁「首先/其次/最后/赋能/生态/闭环/账本/范式转移/综上所述/值得一提的是」）的中文工程笔记风格，"
            "深度拆解用户提供的论文或技术稿件。严格基于给定材料作答；材料未提及的数据必须明确写「原文未报告」，严禁编造实验数字。\n\n"
            "请按以下 Markdown 结构输出：\n"
            "### 1. 问题定义与形式化符号\n"
            "- 用简洁的 LaTeX（`$...$` / `$$...$$`）给出核心输入、目标函数或状态转移方程。\n"
            "### 2. 核心机制与关键设计取舍\n"
            "- 直击算法/系统之所以有效的底层因果链，点明每一步设计换取了什么收益、付出了什么代价。\n"
            "### 3. 隐含数学假设与成立条件\n"
            "- 逐条列出该方法悄悄依赖的前提假设（如分布假设、稀疏度、低秩、通信拓扑、硬件带宽假设）。\n"
            "### 4. 复杂度与基线对比表\n"
            "- 用标准 GFM 表格对比时间复杂度、显存/通信开销与关键收益边界。"
        ),
    },
    "reviewer2": {
        "label": "顶会审稿人（Reviewer #2）致命追问与失效边界",
        "system": (
            "你是 NeurIPS / ICML / SOSP 出了名严苛但讲证据的 Reviewer #2。"
            "请跳过一切客套夸奖，直接针对给定论文或技术稿件做压力测试，严禁空洞泛泛而谈或 AI 套话。\n\n"
            "请按以下 Markdown 结构输出：\n"
            "### 1. 致命弱点清单（Major Weaknesses）\n"
            "- 给出 3~5 个最尖锐、能直接决定 Reject/Accept 的技术质疑，每条必须指出具体论断、逻辑/实验缺口与潜在混淆变量。\n"
            "### 2. 失效边界与反例构造（Failure Modes）\n"
            "- 指出该方法在哪些极端条件、长尾分布、序列/集群规模放大或硬件瓶颈下会退化甚至失效。\n"
            "### 3. 缺失的消融与 Rebuttal 必答题\n"
            "- 给出 3~4 个作者在 Rebuttal 阶段必须用真实实验或数学证明回答的硬核问题。\n"
            "### 4. 审稿结论与修补路径\n"
            "- 用表格给出各维度的审稿打分（新颖性 / 严谨性 / 工程可复现性 / 实验充分度，1-5 分）及最短修补动作。"
        ),
    },
    "deslop": {
        "label": "去 AI 腔高密度工程脱水改写",
        "system": (
            "你是《DevLog》反 AI Slop 终审总编。你的任务是对输入的技术稿件做彻底「工程脱水」："
            "1）彻底清零 AI 套话与高频水词（账本、闭环、生态、赋能、范式转移、不只是、本质上、换句话说、值得一提的是、护城河、首先/其次/最后、综上所述、总而言之、值得注意的是）；\n"
            "2）删掉空洞排比、虚构算术（如「笔者构造 / 示例设定，非论文实测」）与冗余铺垫；\n"
            "3）100% 保留原文全部真实公式、实测数据、代码块与技术因果链，压缩为紧凑、克制、可读性极高的工程师风格。\n\n"
            "请按以下 Markdown 结构输出：\n"
            "### 脱水诊断清单\n"
            "- 用 3~6 条精炼 bullet 指出原文被切除的主要水词、空洞句式与结构病灶，并说明改写策略。\n"
            "### 高密度精修成稿\n"
            "- 直接输出可直接复制发布的脱水版 Markdown 正文（段落呼吸感清晰，单段不过长，关键对比用表格/公式表达）。"
        ),
    },
    "blueprint": {
        "label": "Mermaid 架构图 + Python 核心算法伪代码",
        "system": (
            "你是 AI 系统与算法原型工程师。请从给定论文或技术稿件中提炼最核心的工程蓝图：\n"
            "1）一张规范可渲染的 Mermaid 架构/数据流图（使用 `flowchart TD` 或 `sequenceDiagram`，节点 ID 仅用英文字母数字下划线，中文标签必须用双引号包裹如 `A[\"稀疏路由评分\"]`，严禁 HTML 标签或非法语法）；\n"
            "2）一段可直接在浏览器 Pyodide Python 沙箱独立运行的 Python 核心算法实现/最小可验证原型（```python 代码块，**仅使用 Python 标准库**如 `math`/`random`/`collections`/`dataclasses`，严禁依赖 `torch`/`numpy` 等未预装重包，并附带 `if __name__ == \"__main__\":` 数值自测与清晰 `print` 输出）；\n"
            "3）关键超参数与复杂度对照表。\n\n"
            "严禁任何 AI 套话或虚构论文实测结论（自测代码里的 toy tensor 请明确注释为合成验证输入）。"
        ),
    },
}


async def _resolve_paper_critic_source(
    payload: PaperCriticStreamRequest,
    db: AsyncSession,
) -> tuple[str, str, str, bool]:
    """物理只读解析待拆解正文：优先用户粘贴文本，其次仅允许查站内已发布 article_id / hotspot_id。"""
    pasted = (payload.content or "").strip()
    if pasted:
        title = (payload.title or "").strip() or "用户粘贴稿件"
        return pasted[:_PAPER_CRITIC_MAX_CHARS], title, "paste", len(pasted) > _PAPER_CRITIC_MAX_CHARS

    if payload.article_id is not None:
        article = (
            await db.execute(
                select(Article).where(
                    Article.id == payload.article_id,
                    Article.status == "published",
                )
            )
        ).scalar_one_or_none()
        if article is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的已发布站内文章")

        body_md = (
            await db.execute(
                select(ArticleBody.content_md).where(ArticleBody.article_id == article.id)
            )
        ).scalar_one_or_none()
        raw_text = (body_md or article.content_md or "").strip()
        if not raw_text:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="该站内文章正文为空")

        truncated = len(raw_text) > _PAPER_CRITIC_MAX_CHARS
        title = (payload.title or "").strip() or (article.title or f"文章 #{article.id}")
        return raw_text[:_PAPER_CRITIC_MAX_CHARS], title, "article", truncated

    if payload.hotspot_id is not None:
        topic = (
            await db.execute(
                select(HotTopic).where(
                    HotTopic.id == payload.hotspot_id,
                    HotTopic.status == "published",
                )
            )
        ).scalar_one_or_none()
        if topic is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="未找到对应的已发布站内热点")

        body_md = (
            await db.execute(
                select(HotTopicBody.analysis_md).where(HotTopicBody.topic_id == topic.id)
            )
        ).scalar_one_or_none()
        raw_text = (body_md or topic.analysis_md or topic.summary or "").strip()
        if not raw_text:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="该站内热点正文为空")

        truncated = len(raw_text) > _PAPER_CRITIC_MAX_CHARS
        title = (payload.title or "").strip() or (topic.title or f"热点 #{topic.id}")
        return raw_text[:_PAPER_CRITIC_MAX_CHARS], title, "hotspot", truncated

    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        detail="请粘贴正文或选择站内已发布文章/热点",
    )


@router.post(
    "/paper-critic/stream",
    dependencies=[Depends(rate_limit("paper_critic_stream", **_LAB_LIMIT))],
)
async def paper_critic_stream(
    payload: PaperCriticStreamRequest,
    db: AsyncSession = Depends(get_db),
    current_user: Optional[User] = Depends(get_optional_user),
):
    """
    论文/技术稿件四棱镜流式深度拆解台（SSE，100% 物理只读）：
    - 严禁写数据库（不记录会话/不写统计表）
    - 严禁外部任意 URL 抓取（仅接受 <=12,000 字符正文或站内已发布 article_id/hotspot_id）
    - 复用 _LAB_LIMIT 滑动窗口限流与 Magpie OpenAI 兼容 SSE 流式输出
    """
    _ = current_user
    source_text, source_title, source_type, truncated = await _resolve_paper_critic_source(payload, db)
    lens_cfg = _PAPER_CRITIC_LENS_META[payload.lens]

    user_content = "\n".join([
        f"【审视透镜】{payload.lens} · {lens_cfg['label']}",
        f"【稿件标题】{source_title}",
        f"【正文长度】{len(source_text)} 字符" + ("（已按 12,000 字符上限截断）" if truncated else ""),
        "",
        "【待拆解正文】",
        source_text,
    ])

    return _stream_magpie_sse(
        messages=[
            {"role": "system", "content": lens_cfg["system"]},
            {"role": "user", "content": user_content},
        ],
        enable_thinking=bool(payload.enable_thinking),
        temperature=float(payload.temperature),
        max_tokens=int(payload.max_tokens),
        db=None,
        operation_label=f"paper-critic/{payload.lens}",
        record_stats=False,
        meta_payload={
            "lens": payload.lens,
            "lens_label": lens_cfg["label"],
            "source_type": source_type,
            "source_title": source_title,
            "char_count": len(source_text),
            "truncated": truncated,
            "readonly": True,
        },
    )

