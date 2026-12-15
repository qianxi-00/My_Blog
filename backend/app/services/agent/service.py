"""
管理后台 AgentService（100% 物理级只读 Agentic-SAG2 版）

执行链路：
1. 首选代理至独立只读沙箱容器 `qianxi-agent-sandbox`（Claude Agent SDK + 进程内 SAG2 MCP Server
   + PreToolUse 只读硬钩子），主业务库仅持久化 `agent_sessions` / `agent_messages` 对话记录；
2. 若沙箱容器处于维护重启或暂不可达状态，自动优雅降级为进程内纯只读 Agentic-SAG2 工具循环
   （仅暴露 registry.py 中 4 个只读 SAG2 工具，经 Magpie 完成推理，绝无任何写库能力）。
"""

from __future__ import annotations

import json
import logging
import os
from typing import Any, AsyncGenerator, Dict, List, Optional

import httpx
from openai import AsyncOpenAI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.agent import AgentMessage, AgentSession, normalize_tool_arguments
from app.models.stats import DailyStat
from .registry import build_all_tools, dispatch

logger = logging.getLogger(__name__)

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
        if isinstance(result.get("items"), list):
            return f"返回 {len(result['items'])} 条目录"
        if "content" in result and isinstance(result.get("title"), str):
            return f"已读取《{result['title'][:40]}》"
        if "totals" in result or "total_documents" in result:
            return "已获取脱敏统计快照"
    return f"{name} 完成"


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
    """后台只读 Agentic-SAG2 服务（沙箱优先 + 进程内只读兜底）"""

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

    async def _save_message(
        self,
        db: AsyncSession,
        session_id: str,
        role: str,
        content: Optional[str],
        tool_calls: Optional[Any] = None,
        tool_call_id: Optional[str] = None,
        tool_name: Optional[str] = None,
    ) -> AgentMessage:
        message = AgentMessage(
            session_id=session_id,
            role=role,
            content=content,
            tool_calls=tool_calls,
            tool_call_id=tool_call_id,
            tool_name=tool_name,
        )
        db.add(message)
        await db.flush()
        return message

    async def _auto_title_if_needed(
        self,
        db: AsyncSession,
        session_id: str,
        current_title: Optional[str],
        user_content: str,
    ) -> None:
        if current_title in (None, "", "新对话"):
            new_title = user_content[:30] + ("..." if len(user_content) > 30 else "")
            await db.execute(
                text("UPDATE agent_sessions SET title = :t WHERE id = :sid"),
                {"t": new_title, "sid": session_id},
            )

    async def chat_stream(
        self,
        db: AsyncSession,
        session: AgentSession,
        user_content: str,
        token: str,
        history_messages: List[AgentMessage],
        role: str = "admin",
    ) -> AsyncGenerator[Dict[str, Any], None]:
        """后台只读 Agentic-SAG2 对话 SSE 流（沙箱优先，不可达时自动降级为进程内只读循环）。"""
        # 提前取出局部变量，避免 commit/rollback 后触发 detached ORM refresh
        session_id = session.id
        current_title = session.title

        await self._save_message(db, session_id, "user", user_content)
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

        # 2. 优雅降级：进程内严格只读 SAG2 循环（零写工具）
        async for event in self._stream_inprocess_readonly(
            db=db,
            session_id=session_id,
            current_title=current_title,
            user_content=user_content,
            token=token,
            history_messages=history_messages,
            role=role,
        ):
            yield event

    async def _stream_via_sandbox(
        self,
        db: AsyncSession,
        session_id: str,
        current_title: Optional[str],
        user_content: str,
        history_messages: List[AgentMessage],
        sandbox_base: str,
    ) -> AsyncGenerator[Dict[str, Any], None]:
        """代理 SSE 请求至独立只读沙箱容器，并把工具轨迹与回答落盘到主库 agent_messages。"""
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
            if m.role in ("user", "assistant") and (m.content or "").strip()
        ]
        payload = {
            "query": user_content,
            "session_id": session_id,
            "history": compact_history,
        }

        timeout = httpx.Timeout(connect=4.0, read=180.0, write=10.0, pool=5.0)
        text_parts: List[str] = []
        recorded_tool_calls: List[Dict[str, Any]] = []
        recorded_tool_results: List[Dict[str, Any]] = []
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
                        "data": {"session_id": session_id, "mode": "sandbox", "read_only": True},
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
                                    yield {"type": "tool_result", "data": data}
                                elif event_type == "text":
                                    chunk_text = str(data.get("content") or "")
                                    if chunk_text:
                                        text_parts.append(chunk_text)
                                        yield {"type": "text", "data": {"content": chunk_text}}
                                elif event_type == "thinking":
                                    yield {"type": "thinking", "data": data}
                                elif event_type == "error":
                                    saw_error = True
                                    yield {"type": "error", "data": data}
                                elif event_type == "done":
                                    saw_done = True
                            event_type = ""
                            data_lines = []
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.ReadTimeout, httpx.RemoteProtocolError) as exc:
            raise _SandboxUnavailableError(str(exc)) from exc

        # 持久化本轮工具轨迹与最终助手回答
        final_text = "".join(text_parts)
        if recorded_tool_calls:
            await self._save_message(
                db=db,
                session_id=session_id,
                role="assistant",
                content=None,
                tool_calls=recorded_tool_calls,
            )
            for tr in recorded_tool_results:
                await self._save_message(
                    db=db,
                    session_id=session_id,
                    role="tool",
                    content=tr["content"],
                    tool_call_id=tr["tool_call_id"],
                    tool_name=tr["tool_name"],
                )

        if final_text:
            await self._save_message(
                db=db,
                session_id=session_id,
                role="assistant",
                content=final_text,
            )
            await self._auto_title_if_needed(db, session_id, current_title, user_content)

        await self._record_ai_calls(db, max(1, len(recorded_tool_calls) + 1))
        await db.commit()

        if not saw_error:
            yield {
                "type": "done",
                "data": {"session_id": session_id, "mode": "sandbox", "read_only": True},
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
        history_messages: List[AgentMessage],
        role: str = "admin",
    ) -> AsyncGenerator[Dict[str, Any], None]:
        """进程内严格只读 SAG2 兜底循环（沙箱维护重启时自动接管，0 写工具）。"""
        yield {
            "type": "ready",
            "data": {"session_id": session_id, "mode": "fallback", "read_only": True},
        }

        llm_messages: List[Dict[str, Any]] = [{"role": "system", "content": READONLY_AGENT_SYSTEM_PROMPT}]
        for item in history_messages[-24:]:
            if item.role == "tool":
                llm_messages.append(
                    {
                        "role": "tool",
                        "content": item.content or "",
                        "tool_call_id": item.tool_call_id,
                    }
                )
            elif item.tool_calls:
                llm_messages.append(
                    {
                        "role": "assistant",
                        "content": item.content,
                        "tool_calls": item.tool_calls,
                    }
                )
            else:
                llm_messages.append(
                    {
                        "role": item.role,
                        "content": item.content or "",
                    }
                )
        llm_messages.append({"role": "user", "content": user_content})

        readonly_tools = build_all_tools(role=role)
        round_count = 0
        llm_call_count = 0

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
                    client = ep.client(timeout=45.0, max_retries=1)
                    stream = await client.chat.completions.create(
                        model=ep.model_id,
                        messages=llm_messages,
                        tools=readonly_tools,
                        tool_choice="auto",
                        max_tokens=settings.AGENT_MAX_TOKENS,
                        temperature=settings.AGENT_TEMPERATURE,
                        stream=True,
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
                if not chunk.choices:
                    continue
                delta = chunk.choices[0].delta

                reasoning_delta = getattr(delta, "reasoning_content", None)
                if reasoning_delta:
                    yield {"type": "thinking", "data": {"content": reasoning_delta}}

                if delta.content:
                    content_buffer += delta.content
                    if tool_calls_detected:
                        yield {"type": "thinking", "data": {"content": delta.content}}

                if delta.tool_calls:
                    if not tool_calls_detected:
                        tool_calls_detected = True
                        if content_buffer and not thinking_flushed:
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

                await self._save_message(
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

                    yield {
                        "type": "tool_start",
                        "data": {
                            "tool_call_id": tc_info["id"],
                            "name": tool_name,
                            "arguments": arguments,
                            "kind": "sag2" if tool_name.startswith("sag2_") else "tool",
                        },
                    }

                    result, kind = await dispatch(
                        name=tool_name,
                        args=parsed_args,
                        token=token,
                        db=db,
                        role=role,
                    )

                    result_json = json.dumps(result, ensure_ascii=False, default=str)
                    await self._save_message(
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

                    event_payload: Dict[str, Any] = {
                        "tool_call_id": tc_info["id"],
                        "name": tool_name,
                        "ok": bool(result.get("ok", True)) if isinstance(result, dict) else True,
                        "kind": kind,
                        "result": result,
                        "summary": _summarize_tool_result(tool_name, result),
                    }
                    if isinstance(result, dict) and isinstance(result.get("sag2_trace"), dict):
                        event_payload["sag2_trace"] = result["sag2_trace"]

                    yield {"type": "tool_result", "data": event_payload}

                continue

            # 最终回答
            final_text = content_buffer
            await self._save_message(
                db=db,
                session_id=session_id,
                role="assistant",
                content=final_text,
            )
            await self._auto_title_if_needed(db, session_id, current_title, user_content)

            chunk_size = 120
            for i in range(0, len(final_text), chunk_size):
                yield {"type": "text", "data": {"content": final_text[i : i + chunk_size]}}

            await self._record_ai_calls(db, llm_call_count)
            await db.commit()
            yield {
                "type": "done",
                "data": {"session_id": session_id, "mode": "fallback", "read_only": True},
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
