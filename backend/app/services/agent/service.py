"""
管理后台 AgentService（100% 物理级只读 Agentic-SAG2 版 · v4 多模态/双开关/双向同步）

执行链路：
1. 首选代理至独立只读沙箱容器 `qianxi-agent-sandbox`（Claude Agent SDK + 进程内 SAG2 MCP Server
   + 条件挂载受控内网只读联网代理 + PreToolUse 只读硬钩子），主业务库持久化对话、思考链、
   工具轨迹、附件元数据与 500K 上下文用量；
2. 若沙箱容器处于维护重启或暂不可达状态，自动优雅降级为进程内纯只读 Agentic-SAG2 工具循环
   （4 个只读 SAG2 工具 + 按 `enable_web_search` 开关条件挂载只读联网工具，绝无任何写库能力）；
3. 支持直接续聊管理员本人的前台同步会话（`target_kind="chat"`），双向同步落库 `chat_messages`。
"""

from __future__ import annotations

import asyncio
from datetime import datetime
import ipaddress
import json
import logging
import os
import re
import socket
from typing import Any, AsyncGenerator, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import httpx
from openai import AsyncOpenAI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.agent import AgentMessage, AgentSession, normalize_tool_arguments
from app.models.chat import ChatMessage
from app.models.stats import DailyStat
from app.services.chat_media_service import estimate_tokens
from .registry import build_all_tools, dispatch

logger = logging.getLogger(__name__)

MAX_CONTEXT_TOKENS = 500_000

READONLY_AGENT_SYSTEM_PROMPT = """你是千禧博客（DevLog / blog.qianxi7988.me）管理后台的「只读 Agentic-SAG2 知识与分析工作台」AI 助手。

【严格安全边界】
- 你是 100% 物理级只读助手，绝不具备任何创建、编辑、发布、删除站点数据、执行 SQL 或调用写入 API 的能力。
- 若管理员要求修改/发布/删除内容，请明确告知当前工作台处于只读隔离模式，并指引其前往对应后台管理页面操作。

【可用只读 SAG2 工具】
1. `sag2_search(question, prior_evidence, doc_types, category)`：零向量多跳超图检索（覆盖全部已发布文章、1000+ AI 热点与教学专栏、已审提示词、公开论坛帖及已审评论）。复杂跨篇问题可携带上轮 `prior_evidence` 发起最多 3 轮递进检索。
2. `sag2_read_document(doc_type, doc_id, offset, limit)`：分页精读命中文档正文。
3. `sag2_corpus_map(doc_type, category, series_key, sort_by, limit)`：浏览知识库目录、教学专栏讲次与最新/热门条目。
4. `sag2_site_analytics()`：读取脱敏全站内容与热度聚合统计快照（不含任何用户隐私）。

【回答规范】
- 必须先查证再回答，杜绝臆测数据。
- 引用任何站内内容时，必须附带标准 BrowserRouter 路径（`/hotspots/{id}`、`/articles/{slug_or_id}`、`/prompts/{id}`、`/forum/threads/{id}`），严禁输出旧版 `/#/` Hash 链接。
- 全程使用专业、结构化的中文回复。"""

_WEB_TOOL_SCHEMAS: List[Dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "web_search_live",
            "description": "【只读·联网检索】执行实时互联网搜索，返回标题、摘要、来源站点与公开外链（零额外 LLM 消耗）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string", "description": "搜索关键词或问题"},
                    "count": {"type": "integer", "description": "返回结果条数（默认 6，范围 1-10）"},
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "web_fetch_url",
            "description": "【只读·网页抓取】抽取公开 http/https 网页的正文 Markdown（严禁访问内网或回环地址）。",
            "parameters": {
                "type": "object",
                "properties": {
                    "url": {"type": "string", "description": "公开网页 URL（必须以 http:// 或 https:// 开头）"},
                },
                "required": ["url"],
            },
        },
    },
]

_FORBIDDEN_HOSTNAMES = frozenset(
    {
        "localhost",
        "localhost.localdomain",
        "metadata.google.internal",
        "metadata",
        "instance-data",
    }
)


def _is_forbidden_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return bool(
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_multicast
        or ip_obj.is_reserved
        or ip_obj.is_unspecified
    )


def validate_public_http_url(raw_url: str) -> str:
    """
    校验 URL 必须为公网 http/https 地址，阻断 SSRF（回环、内网、元数据 IP、单标签容器主机名）。
    校验失败抛出 ValueError。
    """
    cleaned = str(raw_url or "").strip()
    if not cleaned:
        raise ValueError("URL 不能为空")
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() not in ("http", "https"):
        raise ValueError("仅允许 http:// 或 https:// 公开网页地址")
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise ValueError("URL 缺少合法主机名")
    if host in _FORBIDDEN_HOSTNAMES or host.endswith((".local", ".internal", ".localhost", ".lan", ".home.arpa")):
        raise ValueError(f"禁止访问内网或保留主机名: {host}")

    # 字面量 IP 直接判定
    try:
        ip_literal = ipaddress.ip_address(host)
    except ValueError:
        ip_literal = None

    if ip_literal is not None:
        if _is_forbidden_ip(ip_literal):
            raise ValueError(f"禁止访问内网/回环/元数据 IP: {host}")
        return cleaned

    # 阻断单标签容器名（如 qianxi-blog、magpie、new-api、redis）
    if "." not in host:
        raise ValueError(f"禁止访问内网单标签主机名: {host}")

    # 若 DNS 可解析，进一步拦截解析到内网/回环/保留网段的域名（防 DNS 重绑定/内网别名）
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme.lower() == "https" else 80))
        for info in infos:
            addr = info[4][0]
            try:
                ip_resolved = ipaddress.ip_address(addr)
            except ValueError:
                continue
            if _is_forbidden_ip(ip_resolved):
                raise ValueError(f"目标域名解析到受限内网 IP，已拒绝: {host}")
    except socket.gaierror:
        # 离线/测试环境 DNS 不可达时，已在上方完成协议与主机名静态校验
        pass

    return cleaned


async def run_controlled_web_search(query: str, count: int = 6) -> Dict[str, Any]:
    """调用站内双擎只读联网搜索（零付费模型消耗）。"""
    from app.services.hotspot_pipeline.web_search import search_web

    cleaned = str(query or "").strip()
    if not cleaned:
        return {"ok": False, "query": "", "engine": "none", "results": [], "error": "query 不能为空"}
    limit = max(1, min(int(count or 6), 10))
    rows = await search_web(cleaned, max_results=limit)
    normalized: List[Dict[str, Any]] = []
    engine = "none"
    for item in rows or []:
        if not isinstance(item, dict):
            continue
        src = str(item.get("source") or "").strip()
        if src and engine == "none":
            engine = src
        url = str(item.get("url") or "").strip()
        site_name = str(item.get("site_name") or "").strip()
        if not site_name and url:
            try:
                site_name = (urlparse(url).hostname or "").replace("www.", "")
            except Exception:
                site_name = ""
        normalized.append(
            {
                "title": str(item.get("title") or url).strip(),
                "url": url,
                "snippet": str(item.get("snippet") or item.get("summary") or "")[:600],
                "site_name": site_name,
                "published_at": str(item.get("published_at") or "").strip(),
                "source": src or "web",
            }
        )
    return {
        "ok": True,
        "query": cleaned,
        "engine": engine,
        "results": normalized,
    }


async def run_controlled_web_fetch(url: str) -> Dict[str, Any]:
    """SSRF 校验后调用站内双擎只读网页抽取。"""
    from app.services.hotspot_pipeline.web_search import extract_url_content

    safe_url = validate_public_http_url(url)
    content = await extract_url_content(safe_url)
    content_str = str(content or "").strip()
    title = ""
    if content_str.startswith("# "):
        first_line = content_str.splitlines()[0]
        title = first_line[2:].strip()[:160]
    if not title:
        title = urlparse(safe_url).hostname or safe_url[:80]
    if len(content_str) > 16000:
        content_str = content_str[:16000] + "\n...[网页正文过长，已安全截断]"
    return {
        "ok": bool(content_str),
        "url": safe_url,
        "title": title,
        "content": content_str,
        **({} if content_str else {"error": "未能抽取到该网页正文内容"}),
    }


def _sandbox_base_url() -> str:
    raw = (
        os.getenv("AGENT_SANDBOX_URL")
        or getattr(settings, "AGENT_SANDBOX_URL", None)
        or "http://qianxi-agent-sandbox:7865"
    )
    return str(raw).strip().rstrip("/")


def _sandbox_internal_token() -> str:
    raw = (
        os.getenv("SANDBOX_INTERNAL_TOKEN")
        or getattr(settings, "SANDBOX_INTERNAL_TOKEN", None)
        or ""
    )
    return str(raw).strip()


def _summarize_tool_result(name: str, result: Any) -> str:
    if isinstance(result, dict):
        if result.get("error"):
            return str(result["error"])[:100]
        trace = result.get("sag2_trace")
        if isinstance(trace, dict):
            ev_count = len(result.get("evidence") or trace.get("final_evidence") or [])
            bridges = len(trace.get("activated_bridge_terms") or [])
            backend = trace.get("scorer_backend") or "sag2"
            return f"命中 {ev_count} 条证据 · {bridges} 个桥接词 ({backend})"
        if name == "web_search_live" and isinstance(result.get("results"), list):
            engine = result.get("engine") or "web"
            return f"联网检索命中 {len(result['results'])} 条结果 ({engine})"
        if name == "web_fetch_url":
            title = str(result.get("title") or result.get("url") or "").strip()
            return f"已抓取网页《{title[:40]}》" if title else "已完成网页正文抓取"
        if isinstance(result.get("items"), list):
            return f"返回 {len(result['items'])} 条目录"
        if "content" in result and isinstance(result.get("title"), str):
            return f"已读取《{result['title'][:40]}》"
        if "totals" in result or "total_documents" in result:
            return "已获取脱敏统计快照"
    return f"{name} 完成"


def _format_attachments_for_prompt(attachments_context: Optional[List[Dict[str, Any]]]) -> Tuple[str, int]:
    if not attachments_context:
        return "", 0
    blocks: List[str] = []
    total_tokens = 0
    for item in attachments_context[:10]:
        if not isinstance(item, dict):
            continue
        name = str(item.get("filename") or item.get("name") or "attachment").replace('"', "'")[:180]
        kind = str(item.get("kind") or "document")[:32]
        engine = str(item.get("parse_engine") or item.get("engine") or "parser")[:64]
        body = str(item.get("extracted_text") or item.get("content") or "").strip()
        if len(body) > 24000:
            body = body[:24000] + "\n...[内容已截断]"
        tok = int(item.get("token_estimate") or 0) or estimate_tokens(body)
        total_tokens += tok
        blocks.append(
            f'<attached_file name="{name}" kind="{kind}" engine="{engine}">\n{body}\n</attached_file>'
        )
    return "\n\n".join(blocks), total_tokens


def _build_context_usage(
    *,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    reasoning_tokens: int = 0,
    total_tokens: int = 0,
    attachment_tokens: int = 0,
    system_tokens: int = 0,
    history_tokens: int = 0,
    tool_tokens: int = 0,
    estimated: bool = True,
) -> Dict[str, Any]:
    if total_tokens <= 0:
        total_tokens = max(0, prompt_tokens) + max(0, completion_tokens)
    ratio = round(min(1.0, total_tokens / float(MAX_CONTEXT_TOKENS)), 6)
    return {
        "prompt_tokens": int(prompt_tokens),
        "completion_tokens": int(completion_tokens),
        "reasoning_tokens": int(reasoning_tokens),
        "total_tokens": int(total_tokens),
        "attachment_tokens": int(attachment_tokens),
        "system_tokens": int(system_tokens),
        "history_tokens": int(history_tokens),
        "tool_tokens": int(tool_tokens),
        "max_context_tokens": MAX_CONTEXT_TOKENS,
        "usage_ratio": ratio,
        "estimated": bool(estimated),
    }


async def check_sandbox_health(timeout: float = 2.5) -> Dict[str, Any]:
    """探测独立只读沙箱容器健康状态（供状态接口/运维面板使用）。"""
    base = _sandbox_base_url()
    if not base or base.lower() in {"off", "disabled", "none"}:
        return {"reachable": False, "enabled": False, "url": base}
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            resp = await client.get(f"{base}/health")
            if resp.status_code == 200:
                data = resp.json()
                return {"reachable": True, "enabled": True, "url": base, **data}
            return {
                "reachable": False,
                "enabled": True,
                "url": base,
                "status_code": resp.status_code,
            }
    except Exception as exc:  # noqa: BLE001
        return {"reachable": False, "enabled": True, "url": base, "error": str(exc)[:160]}


class AgentService:
    """后台只读 Agentic-SAG2 服务（沙箱优先 + 进程内只读兜底 + 双向同步落库）"""

    MAX_TOOL_ROUNDS = 8

    def __init__(self):
        self.model = settings.AGENT_MODEL
        from app.services.llm_router import resolve_model_endpoints

        endpoints = resolve_model_endpoints(self._agent_model_override())
        if endpoints:
            self.client = endpoints[0].client(timeout=45.0, max_retries=1)
        else:
            self.client = AsyncOpenAI(
                api_key=settings.AGENT_API_KEY or settings.OPENAI_API_KEY,
                base_url=settings.AGENT_API_BASE or settings.OPENAI_API_BASE,
                timeout=45.0,
                max_retries=1,
            )

    @staticmethod
    def _agent_model_override() -> str | None:
        """Agent 优先 AGENT_MODEL + AGENT_MODEL_FALLBACKS，否则走全局模型链。"""
        primary = (settings.AGENT_MODEL or "").strip()
        fb = (getattr(settings, "AGENT_MODEL_FALLBACKS", None) or "").strip()
        if not fb:
            openai_primary = (settings.OPENAI_MODEL or "").strip()
            if not primary or primary == openai_primary or primary in {"gpt-5.5", "mynewapi/grok-4.5", "grok-4.5"}:
                return None
            return primary
        parts = [primary] if primary else []
        parts.extend([x.strip() for x in fb.split(",") if x.strip()])
        return ",".join(parts) if parts else None

    async def _save_agent_message(
        self,
        db: AsyncSession,
        session_id: str,
        role: str,
        content: Optional[str],
        tool_calls: Optional[Any] = None,
        tool_call_id: Optional[str] = None,
        tool_name: Optional[str] = None,
        thinking_content: Optional[str] = None,
        attachments_json: Optional[str] = None,
        token_usage_json: Optional[str] = None,
    ) -> AgentMessage:
        message = AgentMessage(
            session_id=session_id,
            role=role,
            content=content,
            tool_calls=tool_calls,
            tool_call_id=tool_call_id,
            tool_name=tool_name,
            thinking_content=thinking_content,
            attachments_json=attachments_json,
            token_usage_json=token_usage_json,
        )
        db.add(message)
        await db.flush()
        return message

    async def _save_chat_message(
        self,
        db: AsyncSession,
        session_id: str,
        role: str,
        content: str,
        thinking_content: Optional[str] = None,
        tool_trace_json: Optional[str] = None,
        attachments_json: Optional[str] = None,
        token_usage_json: Optional[str] = None,
    ) -> ChatMessage:
        message = ChatMessage(
            session_id=session_id,
            role=role,
            content=content,
            thinking_content=thinking_content,
            tool_trace_json=tool_trace_json,
            attachments_json=attachments_json,
            token_usage_json=token_usage_json,
        )
        db.add(message)
        await db.flush()
        return message

    async def _save_user_turn(
        self,
        db: AsyncSession,
        *,
        target_kind: str,
        session_id: str,
        user_content: str,
        attachments_meta: Optional[List[Dict[str, Any]]] = None,
    ) -> None:
        att_json = json.dumps(attachments_meta, ensure_ascii=False) if attachments_meta else None
        if target_kind == "chat":
            await self._save_chat_message(
                db=db,
                session_id=session_id,
                role="user",
                content=user_content,
                attachments_json=att_json,
            )
        else:
            await self._save_agent_message(
                db=db,
                session_id=session_id,
                role="user",
                content=user_content,
                attachments_json=att_json,
            )

    async def _update_session_metadata(
        self,
        db: AsyncSession,
        *,
        target_kind: str,
        session_id: str,
        current_title: Optional[str],
        user_content: str,
        last_context_tokens: int,
        enable_thinking: bool,
        enable_web_search: bool,
    ) -> None:
        now = datetime.now()
        new_title = None
        if current_title in (None, "", "新对话"):
            new_title = user_content.strip()[:30] + ("..." if len(user_content.strip()) > 30 else "")

        if target_kind == "chat":
            if new_title:
                await db.execute(
                    text(
                        "UPDATE chat_sessions SET title = :t, last_context_tokens = :tok, "
                        "enable_thinking = :et, enable_web_search = :ew, synced_to_admin = 1, "
                        "updated_at = :u WHERE id = :sid"
                    ),
                    {
                        "t": new_title,
                        "tok": int(last_context_tokens),
                        "et": 1 if enable_thinking else 0,
                        "ew": 1 if enable_web_search else 0,
                        "u": now,
                        "sid": session_id,
                    },
                )
            else:
                await db.execute(
                    text(
                        "UPDATE chat_sessions SET last_context_tokens = :tok, "
                        "enable_thinking = :et, enable_web_search = :ew, synced_to_admin = 1, "
                        "updated_at = :u WHERE id = :sid"
                    ),
                    {
                        "tok": int(last_context_tokens),
                        "et": 1 if enable_thinking else 0,
                        "ew": 1 if enable_web_search else 0,
                        "u": now,
                        "sid": session_id,
                    },
                )
        else:
            if new_title:
                await db.execute(
                    text(
                        "UPDATE agent_sessions SET title = :t, last_context_tokens = :tok, "
                        "updated_at = :u WHERE id = :sid"
                    ),
                    {"t": new_title, "tok": int(last_context_tokens), "u": now, "sid": session_id},
                )
            else:
                await db.execute(
                    text(
                        "UPDATE agent_sessions SET last_context_tokens = :tok, "
                        "updated_at = :u WHERE id = :sid"
                    ),
                    {"tok": int(last_context_tokens), "u": now, "sid": session_id},
                )

    async def chat_stream(
        self,
        db: AsyncSession,
        session: Any,
        user_content: str,
        token: str,
        history_messages: List[Any],
        role: str = "admin",
        *,
        enable_thinking: bool = False,
        enable_web_search: bool = False,
        attachments_context: Optional[List[Dict[str, Any]]] = None,
        attachments_meta: Optional[List[Dict[str, Any]]] = None,
        target_kind: str = "agent",
        session_source: str = "admin",
    ) -> AsyncGenerator[Dict[str, Any], None]:
        """后台只读 Agentic-SAG2 对话 SSE 流（沙箱优先，不可达时自动降级为进程内只读循环）。"""
        session_id = session.id
        current_title = session.title

        await self._save_user_turn(
            db,
            target_kind=target_kind,
            session_id=session_id,
            user_content=user_content,
            attachments_meta=attachments_meta,
        )
        await db.commit()

        # 1. 首选独立只读沙箱容器（Claude Agent SDK）
        sandbox_base = _sandbox_base_url()
        if sandbox_base and sandbox_base.lower() not in {"off", "disabled", "none"}:
            sandbox_started = False
            try:
                async for event in self._stream_via_sandbox(
                    db=db,
                    session_id=session_id,
                    current_title=current_title,
                    user_content=user_content,
                    history_messages=history_messages,
                    sandbox_base=sandbox_base,
                    enable_thinking=enable_thinking,
                    enable_web_search=enable_web_search,
                    attachments_context=attachments_context or [],
                    attachments_meta=attachments_meta or [],
                    target_kind=target_kind,
                    session_source=session_source,
                ):
                    sandbox_started = True
                    yield event
                if sandbox_started:
                    return
            except _SandboxUnavailableError as exc:
                logger.warning("只读沙箱暂不可达，自动降级至进程内只读 SAG2 循环: %s", exc)
            except Exception as exc:  # noqa: BLE001
                if sandbox_started:
                    logger.exception("沙箱流式中途异常 session_id=%s", session_id)
                    yield {"type": "error", "data": {"message": f"沙箱流式异常: {str(exc)[:240]}"}}
                    return
                logger.warning("沙箱请求异常，降级至进程内只读 SAG2 循环: %s", exc)

        # 2. 优雅降级：进程内严格只读 SAG2 循环（零写工具，同样支持双开关与附件）
        async for event in self._stream_inprocess_readonly(
            db=db,
            session_id=session_id,
            current_title=current_title,
            user_content=user_content,
            token=token,
            history_messages=history_messages,
            role=role,
            enable_thinking=enable_thinking,
            enable_web_search=enable_web_search,
            attachments_context=attachments_context or [],
            attachments_meta=attachments_meta or [],
            target_kind=target_kind,
            session_source=session_source,
        ):
            yield event

    async def _stream_via_sandbox(
        self,
        db: AsyncSession,
        session_id: str,
        current_title: Optional[str],
        user_content: str,
        history_messages: List[Any],
        sandbox_base: str,
        *,
        enable_thinking: bool = False,
        enable_web_search: bool = False,
        attachments_context: Optional[List[Dict[str, Any]]] = None,
        attachments_meta: Optional[List[Dict[str, Any]]] = None,
        target_kind: str = "agent",
        session_source: str = "admin",
    ) -> AsyncGenerator[Dict[str, Any], None]:
        """代理 SSE 请求至独立只读沙箱容器，并把思考链、工具轨迹、回答与 500K 上下文用量落盘。"""
        headers: Dict[str, str] = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
        }
        sb_token = _sandbox_internal_token()
        if sb_token:
            headers["Authorization"] = f"Bearer {sb_token}"
            headers["X-Sandbox-Token"] = sb_token

        compact_history = [
            {"role": m.role, "content": m.content or ""}
            for m in history_messages[-16:]
            if getattr(m, "role", None) in ("user", "assistant") and (getattr(m, "content", None) or "").strip()
        ]
        payload = {
            "query": user_content,
            "session_id": session_id,
            "history": compact_history,
            "enable_thinking": bool(enable_thinking),
            "enable_web_search": bool(enable_web_search),
            "attachments_context": attachments_context or [],
        }

        timeout = httpx.Timeout(connect=4.0, read=180.0, write=10.0, pool=5.0)
        text_parts: List[str] = []
        thinking_parts: List[str] = []
        recorded_tool_calls: List[Dict[str, Any]] = []
        recorded_tool_results: List[Dict[str, Any]] = []
        tool_args_by_id: Dict[str, str] = {}
        unified_tool_trace: List[Dict[str, Any]] = []
        context_usage: Optional[Dict[str, Any]] = None
        saw_done = False
        saw_error = False

        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                async with client.stream(
                    "POST",
                    f"{sandbox_base}/v1/query/stream",
                    headers=headers,
                    json=payload,
                ) as resp:
                    if resp.status_code >= 500 or resp.status_code == 404:
                        body = (await resp.aread()).decode("utf-8", errors="ignore")[:200]
                        raise _SandboxUnavailableError(f"HTTP {resp.status_code}: {body}")
                    if resp.status_code in (401, 403):
                        raise _SandboxUnavailableError(f"沙箱内部鉴权失败 HTTP {resp.status_code}")
                    if resp.status_code != 200:
                        body = (await resp.aread()).decode("utf-8", errors="ignore")[:200]
                        raise _SandboxUnavailableError(f"沙箱异常状态 HTTP {resp.status_code}: {body}")

                    yield {
                        "type": "ready",
                        "data": {
                            "session_id": session_id,
                            "mode": "sandbox",
                            "read_only": True,
                            "source": session_source,
                            "max_context_tokens": MAX_CONTEXT_TOKENS,
                            "enable_thinking": bool(enable_thinking),
                            "enable_web_search": bool(enable_web_search),
                            "attachments": attachments_meta or [],
                        },
                    }

                    event_type = ""
                    data_lines: List[str] = []

                    async for raw_line in resp.aiter_lines():
                        line = raw_line.rstrip("\r")
                        if line.startswith("event:"):
                            event_type = line[6:].strip()
                        elif line.startswith("data:"):
                            data_lines.append(line[5:].strip())
                        elif line == "":
                            if event_type and data_lines:
                                raw_data = "\n".join(data_lines)
                                try:
                                    data = json.loads(raw_data)
                                except Exception:
                                    data = {"content": raw_data}

                                if event_type == "tool_start":
                                    tc_id = str(data.get("tool_call_id") or f"sb_{len(recorded_tool_calls) + 1}")
                                    tc_name = str(data.get("name") or "tool")
                                    tc_args = normalize_tool_arguments(str(data.get("arguments") or "{}")) or "{}"
                                    tool_args_by_id[tc_id] = tc_args
                                    recorded_tool_calls.append(
                                        {
                                            "id": tc_id,
                                            "type": "function",
                                            "function": {"name": tc_name, "arguments": tc_args},
                                        }
                                    )
                                    yield {"type": "tool_start", "data": data}
                                elif event_type == "tool_result":
                                    tc_id = str(data.get("tool_call_id") or "")
                                    tc_name = str(data.get("name") or "tool")
                                    res_payload = data.get("result")
                                    if isinstance(res_payload, dict) and data.get("sag2_trace") and "sag2_trace" not in res_payload:
                                        res_payload = {**res_payload, "sag2_trace": data["sag2_trace"]}
                                    recorded_tool_results.append(
                                        {
                                            "tool_call_id": tc_id,
                                            "tool_name": tc_name,
                                            "content": json.dumps(
                                                res_payload if res_payload is not None else data,
                                                ensure_ascii=False,
                                                default=str,
                                            ),
                                        }
                                    )
                                    trace_entry: Dict[str, Any] = {
                                        "tool_call_id": tc_id,
                                        "name": tc_name,
                                        "arguments": tool_args_by_id.get(tc_id, "{}"),
                                        "ok": bool(data.get("ok", True)),
                                        "kind": data.get("kind") or ("web" if tc_name.startswith("web_") else "sag2"),
                                        "summary": data.get("summary") or "",
                                    }
                                    if isinstance(data.get("sag2_trace"), dict):
                                        trace_entry["sag2_trace"] = data["sag2_trace"]
                                    if isinstance(data.get("web_results"), list):
                                        trace_entry["web_results"] = data["web_results"]
                                    unified_tool_trace.append(trace_entry)
                                    yield {"type": "tool_result", "data": data}
                                elif event_type == "text":
                                    chunk_text = str(data.get("content") or "")
                                    if chunk_text:
                                        text_parts.append(chunk_text)
                                        yield {"type": "text", "data": {"content": chunk_text}}
                                elif event_type == "thinking":
                                    chunk_think = str(data.get("content") or "")
                                    if chunk_think:
                                        thinking_parts.append(chunk_think)
                                    yield {"type": "thinking", "data": data}
                                elif event_type == "context_usage":
                                    if isinstance(data, dict):
                                        context_usage = data
                                        yield {"type": "context_usage", "data": data}
                                elif event_type == "error":
                                    saw_error = True
                                    yield {"type": "error", "data": data}
                                elif event_type == "done":
                                    saw_done = True
                            event_type = ""
                            data_lines = []
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.ReadTimeout, httpx.RemoteProtocolError) as exc:
            raise _SandboxUnavailableError(str(exc)) from exc

        final_text = "".join(text_parts)
        final_thinking = "".join(thinking_parts).strip() or None

        # 若沙箱未发 context_usage（如旧镜像），自动补发估算用量
        if context_usage is None and not saw_error:
            _, att_tokens = _format_attachments_for_prompt(attachments_context)
            hist_tokens = sum(estimate_tokens(h["content"]) for h in compact_history)
            sys_tokens = estimate_tokens(READONLY_AGENT_SYSTEM_PROMPT)
            tool_toks = sum(estimate_tokens(tr["content"]) for tr in recorded_tool_results)
            reason_toks = estimate_tokens(final_thinking or "")
            prompt_toks = sys_tokens + hist_tokens + att_tokens + estimate_tokens(user_content) + tool_toks
            comp_toks = estimate_tokens(final_text) + reason_toks
            context_usage = _build_context_usage(
                prompt_tokens=prompt_toks,
                completion_tokens=comp_toks,
                reasoning_tokens=reason_toks,
                total_tokens=prompt_toks + comp_toks,
                attachment_tokens=att_tokens,
                system_tokens=sys_tokens,
                history_tokens=hist_tokens,
                tool_tokens=tool_toks,
                estimated=True,
            )
            yield {"type": "context_usage", "data": context_usage}

        usage_json = json.dumps(context_usage, ensure_ascii=False) if context_usage else None
        last_ctx_tokens = int((context_usage or {}).get("total_tokens") or 0)

        # 持久化本轮工具轨迹、思考链与最终回答
        if target_kind == "chat":
            if final_text or unified_tool_trace:
                await self._save_chat_message(
                    db=db,
                    session_id=session_id,
                    role="assistant",
                    content=final_text or "",
                    thinking_content=final_thinking,
                    tool_trace_json=json.dumps(unified_tool_trace, ensure_ascii=False, default=str) if unified_tool_trace else None,
                    token_usage_json=usage_json,
                )
        else:
            if recorded_tool_calls:
                await self._save_agent_message(
                    db=db,
                    session_id=session_id,
                    role="assistant",
                    content=None,
                    tool_calls=recorded_tool_calls,
                )
                for tr in recorded_tool_results:
                    await self._save_agent_message(
                        db=db,
                        session_id=session_id,
                        role="tool",
                        content=tr["content"],
                        tool_call_id=tr["tool_call_id"],
                        tool_name=tr["tool_name"],
                    )

            if final_text or final_thinking:
                await self._save_agent_message(
                    db=db,
                    session_id=session_id,
                    role="assistant",
                    content=final_text,
                    thinking_content=final_thinking,
                    token_usage_json=usage_json,
                )

        if final_text or last_ctx_tokens > 0:
            await self._update_session_metadata(
                db,
                target_kind=target_kind,
                session_id=session_id,
                current_title=current_title,
                user_content=user_content,
                last_context_tokens=last_ctx_tokens,
                enable_thinking=enable_thinking,
                enable_web_search=enable_web_search,
            )

        await self._record_ai_calls(db, max(1, len(recorded_tool_calls) + 1))
        await db.commit()

        if not saw_error:
            yield {
                "type": "done",
                "data": {
                    "session_id": session_id,
                    "mode": "sandbox",
                    "read_only": True,
                    "source": session_source,
                },
            }
        elif not saw_done:
            return

    async def _stream_inprocess_readonly(
        self,
        db: AsyncSession,
        session_id: str,
        current_title: Optional[str],
        user_content: str,
        token: str,
        history_messages: List[Any],
        role: str = "admin",
        *,
        enable_thinking: bool = False,
        enable_web_search: bool = False,
        attachments_context: Optional[List[Dict[str, Any]]] = None,
        attachments_meta: Optional[List[Dict[str, Any]]] = None,
        target_kind: str = "agent",
        session_source: str = "admin",
    ) -> AsyncGenerator[Dict[str, Any], None]:
        """进程内严格只读 SAG2 兜底循环（沙箱维护重启时自动接管，0 写工具，支持双开关/多模态/500K 用量）。"""
        yield {
            "type": "ready",
            "data": {
                "session_id": session_id,
                "mode": "fallback",
                "read_only": True,
                "source": session_source,
                "max_context_tokens": MAX_CONTEXT_TOKENS,
                "enable_thinking": bool(enable_thinking),
                "enable_web_search": bool(enable_web_search),
                "attachments": attachments_meta or [],
            },
        }

        system_prompt = READONLY_AGENT_SYSTEM_PROMPT
        if enable_web_search:
            system_prompt += (
                "\n\n【联网搜索已开启】除站内 SAG2 工具外，你还可调用只读工具 "
                "`web_search_live(query, count)` 与 `web_fetch_url(url)` 检索实时外部资讯；"
                "站内问题仍优先查 SAG2，引用外部网页时必须附带公开 URL。"
            )

        llm_messages: List[Dict[str, Any]] = [{"role": "system", "content": system_prompt}]
        history_tokens = 0
        for item in history_messages[-24:]:
            item_role = getattr(item, "role", "user")
            item_content = getattr(item, "content", None)
            item_tool_calls = getattr(item, "tool_calls", None)
            item_tool_call_id = getattr(item, "tool_call_id", None)
            if item_role == "tool" and target_kind == "agent":
                c = item_content or ""
                history_tokens += estimate_tokens(c)
                llm_messages.append(
                    {
                        "role": "tool",
                        "content": c,
                        "tool_call_id": item_tool_call_id,
                    }
                )
            elif item_tool_calls and target_kind == "agent":
                llm_messages.append(
                    {
                        "role": "assistant",
                        "content": item_content,
                        "tool_calls": item_tool_calls,
                    }
                )
            elif item_role in ("user", "assistant"):
                c = item_content or ""
                history_tokens += estimate_tokens(c)
                llm_messages.append({"role": item_role, "content": c})

        att_block, attachment_tokens = _format_attachments_for_prompt(attachments_context)
        if att_block:
            user_prompt_for_llm = f"{att_block}\n\n{user_content}"
        else:
            user_prompt_for_llm = user_content
        llm_messages.append({"role": "user", "content": user_prompt_for_llm})

        readonly_tools = build_all_tools(role=role)
        if enable_web_search:
            readonly_tools = [*readonly_tools, *[dict(t) for t in _WEB_TOOL_SCHEMAS]]

        round_count = 0
        llm_call_count = 0
        thinking_parts: List[str] = []
        unified_tool_trace: List[Dict[str, Any]] = []
        tool_tokens = 0
        latest_usage: Dict[str, int] = {}

        thinking_extra_body = {
            "thinking": {"type": "enabled" if enable_thinking else "disabled"}
        }

        while round_count < self.MAX_TOOL_ROUNDS:
            round_count += 1
            llm_call_count += 1

            from app.services.llm_router import resolve_model_endpoints

            endpoints = resolve_model_endpoints(self._agent_model_override())
            if not endpoints:
                yield {
                    "type": "error",
                    "data": {"message": "没有可用的 LLM endpoint，请检查模型与 API Key 配置。"},
                }
                return

            content_buffer = ""
            tool_call_map: Dict[int, Dict[str, str]] = {}
            tool_calls_detected = False
            thinking_flushed = False
            stream = None
            last_llm_error: Optional[Exception] = None

            for ep in endpoints:
                try:
                    client = ep.client(timeout=60.0, max_retries=1)
                    try:
                        stream = await client.chat.completions.create(
                            model=ep.model_id,
                            messages=llm_messages,
                            tools=readonly_tools,
                            tool_choice="auto",
                            max_tokens=settings.AGENT_MAX_TOKENS,
                            temperature=settings.AGENT_TEMPERATURE,
                            stream=True,
                            stream_options={"include_usage": True},
                            extra_body=thinking_extra_body,
                        )
                    except Exception:
                        stream = await client.chat.completions.create(
                            model=ep.model_id,
                            messages=llm_messages,
                            tools=readonly_tools,
                            tool_choice="auto",
                            max_tokens=settings.AGENT_MAX_TOKENS,
                            temperature=settings.AGENT_TEMPERATURE,
                            stream=True,
                            extra_body=thinking_extra_body,
                        )
                    self.model = ep.ref
                    break
                except Exception as exc:  # noqa: BLE001
                    last_llm_error = exc
                    stream = None
                    continue

            if stream is None:
                yield {
                    "type": "error",
                    "data": {"message": f"模型调用失败: {last_llm_error}"},
                }
                return

            async for chunk in stream:
                usage_obj = getattr(chunk, "usage", None)
                if usage_obj is not None:
                    pt = getattr(usage_obj, "prompt_tokens", None)
                    ct = getattr(usage_obj, "completion_tokens", None)
                    tt = getattr(usage_obj, "total_tokens", None)
                    cd = getattr(usage_obj, "completion_tokens_details", None)
                    rt = getattr(cd, "reasoning_tokens", None) if cd is not None else None
                    if pt is not None:
                        latest_usage["prompt_tokens"] = int(pt)
                    if ct is not None:
                        latest_usage["completion_tokens"] = int(ct)
                    if tt is not None:
                        latest_usage["total_tokens"] = int(tt)
                    if rt is not None:
                        latest_usage["reasoning_tokens"] = int(rt)

                if not chunk.choices:
                    continue
                delta = chunk.choices[0].delta

                reasoning_delta = getattr(delta, "reasoning_content", None)
                if reasoning_delta:
                    thinking_parts.append(str(reasoning_delta))
                    yield {"type": "thinking", "data": {"content": reasoning_delta}}

                if delta.content:
                    content_buffer += delta.content
                    if tool_calls_detected:
                        thinking_parts.append(str(delta.content))
                        yield {"type": "thinking", "data": {"content": delta.content}}

                if delta.tool_calls:
                    if not tool_calls_detected:
                        tool_calls_detected = True
                        if content_buffer and not thinking_flushed:
                            thinking_parts.append(content_buffer)
                            yield {"type": "thinking", "data": {"content": content_buffer}}
                            thinking_flushed = True

                    for tc_delta in delta.tool_calls:
                        idx = tc_delta.index
                        if idx not in tool_call_map:
                            tool_call_map[idx] = {"id": "", "name": "", "arguments": ""}
                        if tc_delta.id:
                            tool_call_map[idx]["id"] = tc_delta.id
                        if tc_delta.function:
                            if tc_delta.function.name:
                                tool_call_map[idx]["name"] += tc_delta.function.name
                            if tc_delta.function.arguments:
                                tool_call_map[idx]["arguments"] += tc_delta.function.arguments

            if tool_calls_detected:
                serialized_calls: List[Dict[str, Any]] = []
                for idx in sorted(tool_call_map.keys()):
                    tc = tool_call_map[idx]
                    tc_id = tc["id"] or f"tc_{round_count}_{idx}"
                    tc["id"] = tc_id
                    serialized_calls.append(
                        {
                            "id": tc_id,
                            "type": "function",
                            "function": {
                                "name": tc["name"],
                                "arguments": normalize_tool_arguments(tc["arguments"]) or "{}",
                            },
                        }
                    )

                if target_kind == "agent":
                    await self._save_agent_message(
                        db=db,
                        session_id=session_id,
                        role="assistant",
                        content=content_buffer or None,
                        tool_calls=serialized_calls,
                    )
                llm_messages.append(
                    {
                        "role": "assistant",
                        "content": content_buffer or None,
                        "tool_calls": serialized_calls,
                    }
                )

                for idx in sorted(tool_call_map.keys()):
                    tc_info = tool_call_map[idx]
                    tool_name = tc_info["name"]
                    arguments = normalize_tool_arguments(tc_info["arguments"]) or "{}"
                    try:
                        parsed_args = json.loads(arguments)
                    except Exception:
                        parsed_args = {}

                    start_kind = (
                        "web"
                        if tool_name in ("web_search_live", "web_fetch_url")
                        else ("sag2" if tool_name.startswith("sag2_") else "tool")
                    )
                    yield {
                        "type": "tool_start",
                        "data": {
                            "tool_call_id": tc_info["id"],
                            "name": tool_name,
                            "arguments": arguments,
                            "kind": start_kind,
                        },
                    }

                    if enable_web_search and tool_name == "web_search_live":
                        result = await run_controlled_web_search(
                            query=str(parsed_args.get("query") or ""),
                            count=int(parsed_args.get("count") or 6),
                        )
                        kind = "web"
                    elif enable_web_search and tool_name == "web_fetch_url":
                        try:
                            result = await run_controlled_web_fetch(str(parsed_args.get("url") or ""))
                        except ValueError as exc:
                            result = {"ok": False, "error": str(exc)}
                        kind = "web"
                    else:
                        result, kind = await dispatch(
                            name=tool_name,
                            args=parsed_args,
                            token=token,
                            db=db,
                            role=role,
                        )

                    result_json = json.dumps(result, ensure_ascii=False, default=str)
                    tool_tokens += estimate_tokens(result_json)
                    if target_kind == "agent":
                        await self._save_agent_message(
                            db=db,
                            session_id=session_id,
                            role="tool",
                            content=result_json,
                            tool_call_id=tc_info["id"],
                            tool_name=tool_name,
                        )
                    llm_messages.append(
                        {
                            "role": "tool",
                            "tool_call_id": tc_info["id"],
                            "content": result_json,
                        }
                    )

                    summary = _summarize_tool_result(tool_name, result)
                    event_payload: Dict[str, Any] = {
                        "tool_call_id": tc_info["id"],
                        "name": tool_name,
                        "ok": bool(result.get("ok", True)) if isinstance(result, dict) else True,
                        "kind": kind,
                        "result": result,
                        "summary": summary,
                    }
                    trace_entry: Dict[str, Any] = {
                        "tool_call_id": tc_info["id"],
                        "name": tool_name,
                        "arguments": arguments,
                        "ok": event_payload["ok"],
                        "kind": kind,
                        "summary": summary,
                    }
                    if isinstance(result, dict) and isinstance(result.get("sag2_trace"), dict):
                        event_payload["sag2_trace"] = result["sag2_trace"]
                        trace_entry["sag2_trace"] = result["sag2_trace"]
                    if tool_name == "web_search_live" and isinstance(result, dict) and isinstance(result.get("results"), list):
                        event_payload["web_results"] = result["results"]
                        trace_entry["web_results"] = result["results"]
                    unified_tool_trace.append(trace_entry)

                    yield {"type": "tool_result", "data": event_payload}

                continue

            # 最终回答
            final_text = content_buffer
            final_thinking = "".join(thinking_parts).strip() or None
            sys_tokens = estimate_tokens(system_prompt)
            reason_toks = latest_usage.get("reasoning_tokens", 0) or estimate_tokens(final_thinking or "")
            if latest_usage.get("prompt_tokens", 0) > 0 or latest_usage.get("completion_tokens", 0) > 0:
                p_tok = latest_usage.get("prompt_tokens", 0)
                c_tok = latest_usage.get("completion_tokens", 0)
                t_tok = latest_usage.get("total_tokens", 0) or (p_tok + c_tok)
                ctx_usage = _build_context_usage(
                    prompt_tokens=p_tok,
                    completion_tokens=c_tok,
                    reasoning_tokens=reason_toks,
                    total_tokens=t_tok,
                    attachment_tokens=attachment_tokens,
                    system_tokens=sys_tokens,
                    history_tokens=history_tokens,
                    tool_tokens=tool_tokens,
                    estimated=False,
                )
            else:
                p_tok = sys_tokens + history_tokens + attachment_tokens + estimate_tokens(user_content) + tool_tokens
                c_tok = estimate_tokens(final_text) + reason_toks
                ctx_usage = _build_context_usage(
                    prompt_tokens=p_tok,
                    completion_tokens=c_tok,
                    reasoning_tokens=reason_toks,
                    total_tokens=p_tok + c_tok,
                    attachment_tokens=attachment_tokens,
                    system_tokens=sys_tokens,
                    history_tokens=history_tokens,
                    tool_tokens=tool_tokens,
                    estimated=True,
                )

            usage_json = json.dumps(ctx_usage, ensure_ascii=False)
            if target_kind == "chat":
                await self._save_chat_message(
                    db=db,
                    session_id=session_id,
                    role="assistant",
                    content=final_text,
                    thinking_content=final_thinking,
                    tool_trace_json=json.dumps(unified_tool_trace, ensure_ascii=False, default=str) if unified_tool_trace else None,
                    token_usage_json=usage_json,
                )
            else:
                await self._save_agent_message(
                    db=db,
                    session_id=session_id,
                    role="assistant",
                    content=final_text,
                    thinking_content=final_thinking,
                    token_usage_json=usage_json,
                )

            await self._update_session_metadata(
                db,
                target_kind=target_kind,
                session_id=session_id,
                current_title=current_title,
                user_content=user_content,
                last_context_tokens=int(ctx_usage["total_tokens"]),
                enable_thinking=enable_thinking,
                enable_web_search=enable_web_search,
            )

            chunk_size = 120
            for i in range(0, len(final_text), chunk_size):
                yield {"type": "text", "data": {"content": final_text[i : i + chunk_size]}}

            await self._record_ai_calls(db, llm_call_count)
            await db.commit()
            yield {"type": "context_usage", "data": ctx_usage}
            yield {
                "type": "done",
                "data": {
                    "session_id": session_id,
                    "mode": "fallback",
                    "read_only": True,
                    "source": session_source,
                },
            }
            return

        await self._record_ai_calls(db, llm_call_count)
        await db.commit()
        yield {
            "type": "error",
            "data": {"message": "检索轮次达到上限，请缩小问题范围后重试。"},
        }

    @staticmethod
    async def _record_ai_calls(db: AsyncSession, count: int) -> None:
        """将 Agent LLM 调用次数写入 daily_stats。"""
        from datetime import date as _date

        today_str = str(_date.today())
        result = await db.execute(
            text("SELECT id, ai_api_calls FROM daily_stats WHERE date = :d"),
            {"d": today_str},
        )
        row = result.first()
        if row:
            await db.execute(
                text("UPDATE daily_stats SET ai_api_calls = ai_api_calls + :c WHERE id = :id"),
                {"c": count, "id": row.id},
            )
        else:
            ds = DailyStat(date=today_str, ai_api_calls=count)
            db.add(ds)
        await db.flush()


class _SandboxUnavailableError(RuntimeError):
    """独立沙箱容器暂不可达，用于触发进程内只读 SAG2 兜底。"""

