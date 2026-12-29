"""热点文章流水线（LangGraph StateGraph 版）——openclaw cron 的博客内重建。

流程（千禧拍板：分细、先检索后写作、审稿不过回修、mermaid 当配图）：

    选题 ──► 资料检索(工具循环) ──► 写作 ──► mermaid校验 ──► 审稿 ──► 入队 ──► 发布
                search_github/       ▲         ▲           │
                search_arxiv/        │(语法错误回修)        ├─ revise 且轮次<2 → 回写作
                fetch_url/aihot     └─────────┘           └─ fail/超轮 → failed 落盘，不发布

回修轮次：mermaid 校验失败与审稿 revise 都会把稿件送回 write；
revision_round 在 **审稿节点** 递增（每过一次 review 计一轮），上限 2 轮
防死循环——第 3 次审稿仍不 pass 即落 failed/ 留人工，绝不带病发布。

模型：grok-4.7 经 NewAPI（容器 env OPENAI_API_BASE/KEY/MODEL，与 A-RAG 同链路）。
发布：SQLAlchemy service 层直建 hot_topics + sources + topic_tag（tag_hotspots 词表）。
"""

from __future__ import annotations

import asyncio
import contextvars
import datetime as dt
import json
import operator
import re
from collections.abc import Iterator, MutableMapping
from pathlib import Path
from typing import Annotated, Any, Literal, TypedDict

import yaml
from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_openai import ChatOpenAI
from langgraph.graph import END, START, StateGraph
from sqlalchemy import delete, func, select

from ...core.config import settings
from ...core.database import async_session_maker
from ...models.article import Tag
from ...models.hot_topic import HotTopic, HotTopicBody, HotTopicSource, HotTopicTag
from .prompts import (
    BULK_REVIEWER_SYSTEM_PROMPT,
    GROK_DEFAULT_MAX_TOKENS,
    KNOWLEDGE_TRACKS,
    MERMAID_FIX_INSTRUCTION,
    RESEARCH_SYSTEM_PROMPT,
    REVIEWER_SYSTEM_PROMPT,
    REVISION_INSTRUCTION,
    TOPIC_PICK_CURRICULUM_PROMPT,
    TOPIC_PICK_PROMPT,
    WRITER_SYSTEM_PROMPT,
)
from .quality_gates import (
    apply_review_quality_gates,
    audit_antislop_signals,
    build_review_audit_addendum,
    heal_markdown_artifacts,
    run_structural_quality_gates,
)
from .tools import RESEARCH_TOOLS, RESEARCH_TOOLS_BY_NAME, search_aihot, validate_mermaid_blocks

# 队列根：容器内 /data = 宿主 /data/blog/data（数据卷挂载）——落这里宿主可直接查稿。
# 宿主实际路径：/data/blog/data/pipeline/hotspot_queue/
QUEUE_ROOT = Path("/data/pipeline/hotspot_queue")
# 二十一期 loop 闭环（千禧拍板"failed 之后要返工，不能就这么没了"）：
# - 字数线 6500 → 6000 下限（上下浮动 500；prompt 锚 6500，6000-7000 均可）
#   实测 step-5-preview 首稿 4500-6300 字、每轮回修只涨 500-1500，6500 硬线
#   超轮 failed 率过高——6336/5823 这类稿子在新线下直接达标或一轮回修即过
# - 结构闸 3 → 4 轮
# - failed 自动重试一次（retry_used 防无限循环）：超轮不再落盘等人工，
#   清空状态自动回选题重跑；重试再失败才落盘
MAX_STRUCTURE_ROUNDS = 4
MAX_REVISION_ROUNDS = 3    # 审稿：内容性修订
# 三十期：审稿服务不可用时的原地重试预算（不消耗 revision_round，
# 也不回写作层——审稿抖动不该让已写好的稿子作废）
MAX_REVIEW_STRIKES = 3
MAX_RESEARCH_TOOL_CALLS = 24
# 二十四期：字数从"固定 6000 硬线"改成"动态目标 + 4500 硬底"。
# 千禧拍板："评估一下是不是字数要求太强硬导致一直达不到？加一个根据选题
# 动态调整长度。但最少不要低于 4500 字，不然太短。"
# 数据支撑（近 60 篇）：中位数 6260、均值 6349，27 篇 <6000、最短 2592——
# 固定 6000 让"选题本来就支撑不了 6000 字"的稿子反复回修直到超轮落 failed。
# 现在：规划层按选题丰度自己定目标（5000-8000），程序只守 4500 底线。
MIN_BODY_CHARS = 4500      # 分层硬底（深度论文/专栏 4500，工具/动态 3600，对齐体检线）
DEFAULT_TARGET_CHARS = 5400  # 规划层没给目标时的兜底锚点
MAX_BODY_CHARS_SOFT = 7500   # 超过此字数在审稿侧扣分减脂，终结万字车轱辘话
MAX_POLISH_BODY_CHARS_SOFT = 7500  # 精修模式超长减脂上限（硬底 4500、目标 4800-6200，超过 7500 才减脂）
MAX_TITLE_CHARS = 28         # 标题长度硬上限（≤28 字，禁反问句与双冒号）
MAX_RETRY = 1
# 二十期质量门槛：审稿 pass 但分数低于此线强制 revise（每天 3 篇自动发布，
# 千禧要求"确保写作质量"——发布线交给程序判定）
MIN_REVIEW_SCORE = 82


# ---------------------------------------------------------------------------
# State
# ---------------------------------------------------------------------------


class PipelineState(TypedDict):
    # 输入
    mode: str  # "hot" | "curriculum"
    track_slot: str  # curriculum 模式的知识线 slot（1800~2200）
    queue_slot: str  # 原版槽位语义，默认 "pipeline"
    publish: bool  # True=审稿通过后真发布；False=只入队 pending
    # 流程产物
    topic: str
    direction: str
    primary_category: str
    sources: list[dict]
    draft_md: str
    mermaid_errors: list[str]
    review_verdict: str
    review_score: int  # 审稿分数（0-100）；pass 且 >= MIN_REVIEW_SCORE 才放行发布
    review_notes: str
    review_section_fixes: list[dict]  # 审稿结构化局部修订清单 [{"heading": ..., "issue": ...}]
    topic_tag: str
    revision_round: int  # 审稿回修轮次（内容性，上限 MAX_REVISION_ROUNDS）
    structure_round: int  # 结构闸回修轮次（字数/表格/mermaid，上限 MAX_STRUCTURE_ROUNDS）
    retry_used: bool  # failed 自动重试是否已用（二十一期 loop 闭环：超轮先回炉重跑一次）
    review_strikes: int  # 审稿服务不可用的连续次数（三十期：原地重试审稿的预算）
    rework_file: str  # 非空 = 回炉模式：拿该文件做底稿，跳过选题/检索直进结构闸
    # 二十三期 harness 中间态（老图不用这几个字段，TypedDict 允许缺省）
    plan: dict  # 规划层产物：目标/todolist/章节大纲/配图计划
    section_results: list[dict]  # 执行层产物：每节 {heading, md, chars}
    polish_pending: bool  # True = 满轮次 75-84 分转入待精修池，不发布
    hotspot_id: int | None
    failed_reason: str
    log: Annotated[list[str], operator.add]

# 高产档运行上下文：PipelineState 没有 bulk_topic / publish_at 这两个键，
# 塞进 initial state 会被 LangGraph 按 schema 丢掉（实测计划层拿到空 topic）。
# 使用 ContextVar 隔离每个 asyncio Task：并发 worker 互不覆盖，
# 同时保持 dict 接口（RUN_CTX.get / [] / clear）100% 向后兼容。
_RUN_CTX_VAR: contextvars.ContextVar[dict[str, Any] | None] = contextvars.ContextVar(
    "hotspot_pipeline_run_ctx", default=None
)


class _ContextDict(MutableMapping[str, Any]):
    """每个 asyncio Task 独立的上下文 dict 代理。"""

    def _data(self) -> dict[str, Any]:
        d = _RUN_CTX_VAR.get()
        if d is None:
            d = {}
            _RUN_CTX_VAR.set(d)
        return d

    def set_task_ctx(self, data: dict[str, Any]) -> contextvars.Token[dict[str, Any] | None]:
        return _RUN_CTX_VAR.set(dict(data))

    def reset_task_ctx(self, token: contextvars.Token[dict[str, Any] | None]) -> None:
        _RUN_CTX_VAR.reset(token)

    def __getitem__(self, key: str) -> Any:
        return self._data()[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self._data()[key] = value

    def __delitem__(self, key: str) -> None:
        del self._data()[key]

    def __iter__(self) -> Iterator[str]:
        return iter(self._data())

    def __len__(self) -> int:
        return len(self._data())

    def clear(self) -> None:
        d = _RUN_CTX_VAR.get()
        if d is not None:
            d.clear()


RUN_CTX: _ContextDict = _ContextDict()
# v2 深度质量档（bulk / curriculum / polish）：
# 彻底取消 76 分带病兜底直发，硬门槛提至 85 分，最多 3 轮审稿回修；
# 满轮次仍 75-84 分则转入 polish_queue（hotspot_rework_jobs），< 75 分触发清盘重跑。
BULK_PROFILE = {
    "min_score": 85,
    "max_revision": 3,
    "research_calls": 8,
}


def _profile() -> dict:
    """当前任务档位参数（bulk/curriculum/polish=v2 85 分严格档，否则兼容常规档）。"""
    if RUN_CTX.get("profile") in ("bulk", "curriculum", "polish"):
        return BULK_PROFILE
    return {
        "min_score": MIN_REVIEW_SCORE,
        "max_revision": MAX_REVISION_ROUNDS,
        "research_calls": MAX_RESEARCH_TOOL_CALLS,
    }


# ---------------------------------------------------------------------------
# 基础设施
# ---------------------------------------------------------------------------


def resolve_rework_model(now_bj: dt.datetime | None = None) -> str:
    """解析精修/回炉任务专用模型；若配置了 CST 截止日（含当日 23:59:59）且已过期则自动回切空字符串（即 PIPELINE_MODEL）。"""
    model = str(getattr(settings, "PIPELINE_REWORK_MODEL", "") or "").strip()
    if not model:
        return ""
    until_raw = str(getattr(settings, "PIPELINE_REWORK_MODEL_UNTIL", "") or "").strip()
    if until_raw:
        try:
            until_date = dt.date.fromisoformat(until_raw[:10])
        except ValueError:
            _log(f"忽略非法 PIPELINE_REWORK_MODEL_UNTIL={until_raw!r}，安全回切默认模型")
            return ""
        cur_bj = now_bj if now_bj is not None else _now_bj()
        if cur_bj.date() > until_date:
            return ""
    return model


def _llm(temperature: float = 0.0, max_tokens: int = GROK_DEFAULT_MAX_TOKENS) -> ChatOpenAI:
    """流水线专用模型链路（容器 env PIPELINE_API_BASE/KEY/MODEL，走 magpie 路由组）。

    独立 PIPELINE_* 配置（runtime.env 注入），不占 A-RAG 的 OPENAI_* 链路。
    显式断言：key 缺失直接炸——ChatOpenAI 在 api_key=None 时会静默 fallback 到
    环境变量 OPENAI_API_KEY，宁可启动即失败，不带病跑。
    """
    if not settings.PIPELINE_API_KEY:
        raise RuntimeError(
            "PIPELINE_API_KEY 未配置（runtime.env）——拒绝静默 fallback 到 OPENAI_API_KEY"
        )
    eff_model = str(RUN_CTX.get("model_override") or "").strip() or settings.PIPELINE_MODEL
    kwargs: dict[str, Any] = {
        "base_url": settings.PIPELINE_API_BASE,
        "api_key": settings.PIPELINE_API_KEY,
        "model": eff_model,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "timeout": 1500,  # 25 分钟：读论文全文/写 800+ 字章节都够
        "max_retries": 2,
    }
    effort = str(getattr(settings, "PIPELINE_REASONING_EFFORT", "") or "").strip()
    if effort:
        kwargs["reasoning_effort"] = effort
    return ChatOpenAI(**kwargs)


def is_retryable_403_error(exc_or_msg: Any) -> bool:
    """判定是否为上游账号池临时风控/403（如 WorkBuddy HTTP 403 / 11140），重试即可切到健康账号。"""
    msg = str(exc_or_msg or "")
    low = msg.lower()
    return (
        "error code: 403" in low
        or "http 403" in low
        or "status code: 403" in low
        or "permissiondenied" in low
        or "permission_error" in low
        or "11140" in msg
        or "request illegal" in low
        or "restricted this account" in low
    )


async def ainvoke_llm_guarded(
    llm: Any,
    messages: Any,
    *,
    attempts: int = 4,
    label: str = "llm",
) -> Any:
    """全流水线统一的全局 LLM 信号量守卫（严格遵守 HOTSPOT_LLM_CONCURRENCY <= 8）。

    403（账号受限切换重试）/429/限流/超时均先释放信号量再退避重试，避免占着槽位空等导致并发死锁。
    """
    from .writer import get_global_llm_semaphore

    sem = get_global_llm_semaphore()
    last_exc: Exception | None = None
    base_try = max(1, int(attempts))
    max_403_try = max(base_try, 6)
    i = 0
    while True:
        try:
            async with sem:
                return await llm.ainvoke(messages)
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            msg = str(exc)
            low = msg.lower()
            if is_retryable_403_error(msg):
                if i >= max_403_try - 1:
                    raise
                wait = min(20, 2 * (i + 1))
                _log(f"{label} 遇 403 账号受限/风控（{msg[:70]}）——释放信号量 {wait}s 后自动切号重试({i + 2}/{max_403_try})")
                await asyncio.sleep(wait)
                i += 1
                continue
            if i >= base_try - 1:
                raise
            if "429" in msg or "rate_limit" in low or "concurrency" in low or "timeout" in low or "timed out" in low:
                wait = min(60, 5 * (2 ** i))
                _log(f"{label} 限流/超时（{msg[:60]}）——释放信号量 {wait}s 后重试({i + 2}/{base_try})")
                await asyncio.sleep(wait)
                i += 1
                continue
            raise
    raise last_exc  # type: ignore[misc]


def _extract_json(text: str) -> dict:
    """从 LLM 输出里抠第一个 JSON 对象（容忍代码块包裹与前后说明）。

    二十三期实测加固：LLM 经常在 JSON 字符串值里写未转义的中文引号
    （如 reason: "标题太长：改短"），裸 json.loads 直接炸——整轮 run 白费。
    解析失败时做一轮修复：把值内部的中文引号/弯引号换成安全字符再试。
    """
    text = text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.S)
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError(f"LLM 输出无 JSON: {text[:200]}")
    raw = text[start : end + 1]
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        fixed = _repair_json_quotes(raw)
        if fixed is None:
            raise ValueError(f"LLM JSON 解析失败且修复无效: {exc}; 片段={raw[max(0, exc.pos - 60):exc.pos + 60]}") from exc
        return json.loads(fixed)


# JSON 字符串内部会破坏解析的裸引号对：中文引号、弯引号、全角引号
_JSON_UNSAFE_QUOTES = "‘’‛“”„‟＂＇"


def _repair_json_quotes(raw: str) -> str | None:
    """把 JSON 值内部的中文/弯引号换成 ASCII 安全引号，让 json.loads 能过。

    逐字符扫描并跟踪"是否在字符串内"：在字符串内的中文引号替换为普通单引号
    （内容语义不变），字符串外的引号保持原样。不修改转义序列。
    """
    out: list[str] = []
    in_str = False
    escaped = False
    for ch in raw:
        if escaped:
            out.append(ch)
            escaped = False
            continue
        if ch == "\\":
            out.append(ch)
            escaped = True
            continue
        if ch == '"':
            in_str = not in_str
            out.append(ch)
            continue
        if in_str and ch in _JSON_UNSAFE_QUOTES:
            out.append("'")  # 值内部的中文引号 → 单引号，语义不变且 JSON 合法
            continue
        out.append(ch)
    repaired = "".join(out)
    try:
        json.loads(repaired)
        return repaired
    except json.JSONDecodeError:
        return None


def _now_bj() -> dt.datetime:
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=8)))


def _log(msg: str) -> None:
    print(f"[hotspot-pipeline] {msg}", flush=True)


def _parse_frontmatter(markdown: str) -> tuple[dict, str]:
    """切分 frontmatter 与正文；返回 (fm, body)。"""
    stripped = markdown.lstrip()
    if not stripped.startswith("---"):
        return {}, markdown
    end = stripped.find("\n---", 3)
    if end == -1:
        return {}, markdown
    try:
        fm = yaml.safe_load(stripped[4:end]) or {}
    except Exception:
        return {}, markdown
    return fm, stripped[end + 4 :]


def _chinese_chars(text: str) -> int:
    return len(re.findall(r"[\u4e00-\u9fff]", text))


# ---------------------------------------------------------------------------
# 节点 1：选题
# ---------------------------------------------------------------------------


def _queue_titles(days: int = 30, limit: int = 300) -> list[str]:
    """队列里近 N 天的稿件标题（pending + failed）——查重第二数据源。"""
    titles: list[str] = []
    cutoff_ts = (_now_bj() - dt.timedelta(days=days)).timestamp()
    for sub in ("pending", "failed"):
        base = QUEUE_ROOT / sub
        if not base.exists():
            continue
        files = sorted(base.rglob("*.md"), key=lambda f: f.stat().st_mtime if f.exists() else 0, reverse=True)
        for md in files[:limit]:
            try:
                if md.stat().st_mtime < cutoff_ts:
                    continue
                head = md.read_text(encoding="utf-8")[:800]
                m = re.search(r'^title:\s*["\']?(.+?)["\']?\s*$', head, re.M)
                if m:
                    titles.append(m.group(1).strip())
            except OSError:
                continue
    return titles[:limit]


async def used_arxiv_ids_for_dedupe(days: int = 30) -> set[str]:
    """近 N 天（默认 30 天）已发布的**锚点论文 arXiv ID** 集合——撞题的硬判据。"""
    since = (_now_bj() - dt.timedelta(days=days)).replace(tzinfo=None)
    ids: set[str] = set()
    async with async_session_maker() as db:
        rows = (
            await db.execute(
                select(HotTopicSource.source_url)
                .join(HotTopic, HotTopic.id == HotTopicSource.topic_id)
                .where(HotTopic.status == "published", HotTopic.created_at >= since)
            )
        ).scalars().all()
    for u in rows:
        m = re.search(r"arxiv\.org/(?:abs|pdf|html)/(\d{4}\.\d{4,5})", str(u or ""))
        if m:
            ids.add(m.group(1))
    for sub in ("pending", "failed"):
        base = QUEUE_ROOT / sub
        if not base.exists():
            continue
        for md in sorted(base.rglob("*.md"))[:300]:
            try:
                head = md.read_text(encoding="utf-8")[:2000]
            except OSError:
                continue
            for m in re.finditer(r"arxiv\.org/(?:abs|pdf|html)/(\d{4}\.\d{4,5})", head):
                ids.add(m.group(1))
    return ids


async def recent_titles_for_dedupe(days: int = 30, limit: int = 300) -> str:
    """查重清单：近 30 天（默认 limit=300）已发布文章 + 队列存稿——选题/规划层共用。"""
    since = (_now_bj() - dt.timedelta(days=days)).replace(tzinfo=None)
    async with async_session_maker() as db:
        rows = (
            await db.execute(
                select(HotTopic.title, HotTopic.summary, HotTopic.created_at)
                .where(HotTopic.status == "published", HotTopic.created_at >= since)
                .order_by(HotTopic.created_at.desc())
                .limit(limit)
            )
        ).all()
    lines: list[str] = []
    for title, summary, ctime in rows:
        s = re.sub(r"\s+", " ", str(summary or "")).strip()[:80]
        d = ctime.strftime("%m-%d") if hasattr(ctime, "strftime") else str(ctime)[:10]
        lines.append(f"- [{d}] {title}" + (f"\n  摘要: {s}" if s else ""))
    queued = _queue_titles(days=days, limit=limit)
    for t in queued:
        lines.append(f"- [队列存稿] {t}")
    if queued:
        _log(f"查重清单含 {len(queued)} 篇队列存稿标题")
    _log(f"查重清单：近 {days} 天已发布 {len(rows)} 篇 + 队列 {len(queued)} 篇")
    return "\n".join(lines) or "（暂无）"


async def pick_topic(state: PipelineState) -> dict:
    recent_titles = await recent_titles_for_dedupe()
    mode = state["mode"]
    if mode == "curriculum":
        track = KNOWLEDGE_TRACKS.get(state.get("track_slot") or "1900", KNOWLEDGE_TRACKS["1900"])
        prompt = TOPIC_PICK_CURRICULUM_PROMPT.format(track_name=track, lesson_history=recent_titles)
    else:
        candidates_raw = await search_aihot.ainvoke({"category": ""})
        prompt = TOPIC_PICK_PROMPT.format(candidates=candidates_raw, recent_titles=recent_titles)

    resp = await ainvoke_llm_guarded(
        _llm(temperature=0.3),
        [HumanMessage(content=prompt)],
        attempts=3,
        label="pick_topic",
    )
    result = _extract_json(resp.content if isinstance(resp.content, str) else str(resp.content))
    topic = result.get("topic", "")
    _log(f"选题: {topic}（{result.get('primary_category', '?')}）")
    return {
        "topic": topic,
        "direction": result.get("direction", ""),
        "primary_category": result.get("primary_category", "其他"),
        "log": [f"选题: {topic}"],
    }


# ---------------------------------------------------------------------------
# 节点 2：资料检索（LLM + 工具循环）
# ---------------------------------------------------------------------------


async def research(state: PipelineState) -> dict:
    prefetched: list[dict] = [
        s for s in (state.get("prefetched_sources") or []) if isinstance(s, dict) and s.get("url")
    ]
    max_calls = int(state.get("max_research_calls") or _profile()["research_calls"])
    system = RESEARCH_SYSTEM_PROMPT.format(topic=state["topic"], direction=state["direction"])
    model_with_tools = _llm(temperature=0.2).bind_tools(RESEARCH_TOOLS)

    intro = "开始收集资料。"
    extra_hints = state.get("research_hints") or ""
    if prefetched:
        already = "\n".join(
            f"- {s.get('name', '?')} ({s.get('url')})" for s in prefetched[:8]
        )
        intro = (
            "系统已并行预抓取到以下一手来源（无需重复抓取相同 URL，请用 web_search / fetch_url / search_github / search_blog_history 补充跨源基准、代码实现细节与站内关联好文）：\n"
            + already
            + (f"\n\n推荐检索线索：\n{extra_hints}" if extra_hints else "")
            + "\n\n请补充缺失角度的资料后直接输出完整 sources JSON。"
        )
    elif extra_hints:
        intro = f"请优先围绕以下线索调用 web_search / search_github / fetch_url / search_blog_history 收集一手资料：\n{extra_hints}\n\n收集够后输出完整 sources JSON。"
    messages: list[Any] = [SystemMessage(content=system), HumanMessage(content=intro)]

    async def _run_tool_call(call: dict[str, Any]) -> tuple[dict[str, Any], str]:
        tool = RESEARCH_TOOLS_BY_NAME.get(call["name"])
        if tool is None:
            return call, f"未知工具: {call['name']}"
        try:
            obs = await tool.ainvoke(call["args"])
            return call, str(obs)
        except Exception as exc:  # noqa: BLE001
            return call, f"工具调用异常: {exc}"

    tool_calls_made = 0
    while tool_calls_made < max_calls:
        resp = await ainvoke_llm_guarded(
            model_with_tools,
            messages,
            attempts=3,
            label="research",
        )
        messages.append(resp)
        calls = getattr(resp, "tool_calls", None) or []
        if not calls:
            break
        batch = list(calls[: max(1, max_calls - tool_calls_made)])
        results = await asyncio.gather(*[_run_tool_call(c) for c in batch])
        for call, observation in results:
            messages.append(ToolMessage(content=observation, tool_call_id=call["id"]))
            tool_calls_made += 1
            _log(f"research tool #{tool_calls_made}: {call['name']}({str(call['args'])[:80]})")

    # 兜底总结：并行 tool_calls 会很快烧完上限，此时循环退出 messages[-1] 是
    # ToolMessage（工具文本），直接 _extract_json 必炸——用无工具 LLM 强制汇总一次。
    last = messages[-1]
    needs_summary = getattr(last, "type", "") == "tool" or "{" not in str(
        getattr(last, "content", "")
    )
    if needs_summary:
        summary = await ainvoke_llm_guarded(
            _llm(temperature=0.2),
            messages
            + [
                HumanMessage(
                    content="资料收集阶段到此为止（工具调用已达上限或尚未汇总）。"
                    "请立即基于以上材料输出 sources JSON，禁止再调用任何工具。"
                )
            ],
            attempts=3,
            label="research-summary",
        )
        messages.append(summary)

    # 四十二期：汇总 JSON 坏掉不能整轮作废。实测 stepfun 会在 facts 字符串里
    # 吐出未转义的英文双引号（…他说"FFN 层稀疏化"…），JSON 直接解析失败——
    # 老代码让 _extract_json 抛出去，research 整个失败，10 次工具调用攒的
    # 资料全丢。现在退化成"空资料"，走下面已有的二次总结 + 程序化抽取兜底。
    try:
        result = _extract_json(messages[-1].content)
    except ValueError as exc:
        _log(f"检索汇总 JSON 解析失败（{exc}）——转兜底")
        result = {}
    sources = result.get("sources") or []

    # 空资料防线（dry-run 实测：14 次工具调用后总结 LLM 偷懒输出空数组，
    # write 拿 0 份资料先天营养不良）：先重罚一次强约束总结；
    # 仍空则程序化从 ToolMessage 里抽 URL 兜底——绝不给 write 空手。
    if not sources:
        _log("检索汇总为空，触发强约束二次总结")
        retry_resp = await ainvoke_llm_guarded(
            _llm(temperature=0.0),
            messages
            + [
                HumanMessage(
                    content="刚才的汇总漏了所有资料。重新输出 sources JSON——"
                    "必须包含你在工具结果里实际见过的每一份来源（至少 3 份），"
                    "每份含 name/url/kind/facts。sources 为空数组=任务失败。"
                )
            ],
            attempts=3,
            label="research-retry",
        )
        try:
            sources = _extract_json(retry_resp.content).get("sources") or []
        except ValueError as exc:
            _log(f"二次总结仍不是合法 JSON（{exc}）")
            sources = []

    if not sources:
        # 程序化兜底：从工具消息文本里抽 URL 和首行标题
        _log("二次总结仍空，程序化抽取工具消息")
        import urllib.parse

        seen: set[str] = set()
        for m in messages:
            content = str(getattr(m, "content", ""))
            if getattr(m, "type", "") != "tool":
                continue
            for url in re.findall(r"https?://[^\s)>\]}\"']+", content)[:3]:
                if url in seen:
                    continue
                seen.add(url)
                parsed = urllib.parse.urlparse(url)
                domain = parsed.netloc
                # 名字按来源类型起：GitHub 用 owner/repo、arXiv 用论文号，
                # 否则用域名——全部叫 "api.github.com" 的参考资料没有价值
                m_gh = re.match(r"^/([^/]+/[^/]+?)(?:/|$)", parsed.path)
                m_ax = re.search(r"abs/(\d{4}\.\d{4,5})", url)
                if "github.com" in domain and m_gh:
                    name = f"GitHub {m_gh.group(1)}"
                elif m_ax:
                    name = f"arXiv {m_ax.group(1)}"
                else:
                    name = domain
                facts = [ln.strip() for ln in content.splitlines() if len(ln.strip()) > 30][:3]
                sources.append({"name": name, "url": url, "kind": "community", "facts": facts})
            if len(sources) >= 8:
                break

    # 合并并行预抓取来源（保留预抓取到的真实 README/HF 事实并按 URL 去重）
    if prefetched:
        merged: list[dict] = []
        seen_urls: set[str] = set()
        for item in list(prefetched) + list(sources):
            u = str(item.get("url") or "").strip()
            if not u or u.lower() in seen_urls:
                continue
            seen_urls.add(u.lower())
            merged.append(item)
        sources = merged

    # 参考来源兜底（2026-12-11）：不足 4 条时补真实检索，绝不编造 URL
    if len(sources) < 4:
        _title = str((RUN_CTX.get("bulk_topic") or {}).get("title") or state.get("topic") or "")[:80]
        _aid = str((RUN_CTX.get("bulk_topic") or {}).get("external_id") or "")
        _have = {str(s.get("url") or "") for s in sources}
        _extra: list[dict] = []
        if _title and "web_search" in RESEARCH_TOOLS_BY_NAME:
            try:
                _ws = await RESEARCH_TOOLS_BY_NAME["web_search"].ainvoke({"query": _title})
                for _u in re.findall(r"https?://[^\s)>\]}\"']+", str(_ws)):
                    if _u in _have or "localhost" in _u:
                        continue
                    _have.add(_u)
                    _extra.append({"name": _u.split("/")[2][:60], "url": _u, "kind": "community", "facts": ["全网技术检索补充来源"]})
                    if len(sources) + len(_extra) >= 4:
                        break
            except Exception as _exc:  # noqa: BLE001
                _log(f"补检索 web_search 失败: {str(_exc)[:80]}")
        if _title and len(sources) + len(_extra) < 4:
            try:
                _gh = await RESEARCH_TOOLS_BY_NAME["search_github"].ainvoke({"query": _title})
                for _u in re.findall(r"https://github\.com/[\w.\-]+/[\w.\-]+", str(_gh)):
                    if _u in _have:
                        continue
                    _have.add(_u)
                    _extra.append({"name": "GitHub " + _u.split("github.com/")[-1], "url": _u, "kind": "repo", "facts": ["同名或相关仓库（自动补检索）"]})
                    if len(sources) + len(_extra) >= 4:
                        break
            except Exception as _exc:  # noqa: BLE001
                _log(f"补检索 GitHub 失败: {str(_exc)[:80]}")
        if _aid and re.fullmatch(r"\d{4}\.\d{4,5}", _aid) and len(sources) + len(_extra) < 4:
            _hf = f"https://huggingface.co/papers/{_aid}"
            if _hf not in _have:
                try:
                    _txt = str(await RESEARCH_TOOLS_BY_NAME["fetch_url"].ainvoke({"url": _hf}))
                    if "失败" not in _txt[:30]:
                        _extra.append({"name": f"HuggingFace Papers {_aid}", "url": _hf, "kind": "paper", "facts": [ln.strip() for ln in _txt.splitlines() if len(ln.strip()) > 30][:3]})
                except Exception as _exc:  # noqa: BLE001
                    _log(f"补检索 HF 失败: {str(_exc)[:80]}")
        if _extra:
            sources = list(sources) + _extra[: max(0, 4 - len(sources))]
            _log(f"参考来源不足，补 {len(_extra)} 条真实检索结果")
    _log(f"检索完成: {len(sources)} 份资料")
    return {"sources": sources, "log": [f"检索完成: {len(sources)} 份资料"]}


# ---------------------------------------------------------------------------
# 节点 3：写作（初稿 / 修订稿共用）
# ---------------------------------------------------------------------------


async def write(state: PipelineState) -> dict:
    sources_block = (
        "\n".join(
            f"- [{s.get('kind', 'other')}] {s.get('name', '?')} ({s.get('url', '?')}):\n"
            + "\n".join(f"  · {f}" for f in (s.get("facts") or []))
            for s in state.get("sources") or []
        )
        or "（无检索资料——选题阶段的热点线索为唯一输入，写作时按社区观察标注）"
    )

    base = WRITER_SYSTEM_PROMPT.format(
        topic=state["topic"],
        direction=state["direction"],
        sources_block=sources_block,
        target_chars=int((state.get("plan") or {}).get("target_chars") or DEFAULT_TARGET_CHARS),
        topic_date=_now_bj().date().isoformat(),
        queue_slot=state.get("queue_slot", "pipeline"),
        generated_at=_now_bj().isoformat(),
    )

    # 修订判定看双池：审稿 revise（revision_round）或结构闸回修（structure_round）
    # 任一 >0 都走修订分支——结构闸回修时 revision_round 可能为 0，
    # 只看单池会走初稿分支丢掉修订指令（dry-run 教训）
    round_ = state.get("revision_round", 0) + state.get("structure_round", 0)
    if round_ > 0:
        # 回修指令优先级：mermaid 语法错误 > 审稿意见
        instruction = state.get("review_notes", "")
        if state.get("mermaid_errors"):
            instruction = MERMAID_FIX_INSTRUCTION.format(mermaid_errors="\n".join(state["mermaid_errors"]))
        base = (
            base
            + "\n\n# 本轮任务：修订\n"
            + REVISION_INSTRUCTION.format(review_notes=instruction, draft_md=state.get("draft_md", ""))
        )

    resp = await ainvoke_llm_guarded(
        _llm(temperature=0.7),
        [SystemMessage(content=base), HumanMessage(content="请输出完整文章。")],
        attempts=3,
        label="write",
    )
    draft = resp.content if isinstance(resp.content, str) else str(resp.content)
    draft = heal_markdown_artifacts(draft)
    _log(f"稿件产出: {_chinese_chars(_parse_frontmatter(draft)[1])} 汉字（第 {round_ + 1} 稿）")
    return {"draft_md": draft, "log": [f"写作产出第 {round_ + 1} 稿"]}


# ---------------------------------------------------------------------------
# 节点 4：结构校验（mermaid / 表格 / 字数三重程序闸——硬指标不靠审稿员自觉）
# ---------------------------------------------------------------------------


async def check_mermaid(state: PipelineState) -> dict:
    plan = state.get("plan") or {}
    bulk_topic = RUN_CTX.get("bulk_topic") or {}
    is_polish = bool(plan.get("_polish") or RUN_CTX.get("profile") == "polish" or state.get("mode") == "polish")
    soft_limit = MAX_POLISH_BODY_CHARS_SOFT if is_polish else MAX_BODY_CHARS_SOFT
    draft, errors, metrics = run_structural_quality_gates(
        state["draft_md"],
        plan=plan,
        bulk_topic=bulk_topic,
        max_body_chars_soft=soft_limit,
        max_title_chars=MAX_TITLE_CHARS,
    )
    if metrics["over_soft_limit"]:
        _log(f"字数 {metrics['chars']} 超过软上限 {soft_limit}，将交审稿节点扣分减脂")

    status = "通过" if not errors else f"失败 {len(errors)} 处"
    _log(
        f"结构与反Slop校验（图/mermaid {metrics['img_count']}+{metrics['mermaid_count']}>=1"
        f" / 表格 {metrics['table_count']}>=1 / 代码块 {metrics['code_count']}>=1"
        f" / 字数 {metrics['chars']}>={metrics['min_chars']} / 标题 {metrics['title_len']}<={MAX_TITLE_CHARS}）: {status}"
    )
    update: dict = {
        "draft_md": draft,
        "mermaid_errors": errors,
        "log": [f"结构校验 {status}（字数 {metrics['chars']}）"],
    }
    if errors:
        update["structure_round"] = state.get("structure_round", 0) + 1
    return update


def _route_after_mermaid(state: PipelineState) -> Literal["write", "review", "retry", "failed"]:
    errors = state.get("mermaid_errors")
    if not errors:
        return "review"
    if state.get("structure_round", 0) < MAX_STRUCTURE_ROUNDS:
        return "write"
    if not state.get("retry_used", False) and not state.get("rework_file"):
        return "retry"  # 二十一期 loop 闭环：超轮先自动回炉重跑一次（rework 模式除外）
    return "failed"  # 重试已用 / 回炉模式：真终态，落 failed 不发布


# ---------------------------------------------------------------------------
# 节点 5：审稿（revision_round 在此递增——每过一次审稿计一轮）
# ---------------------------------------------------------------------------


async def review(state: PipelineState) -> dict:
    from .writer import build_evidence_pack

    # 审稿调用统一走全局信号量守卫，防止与写作并发突破 <= 8 上限
    plan = state.get("plan") or {}
    is_bulk = (
        RUN_CTX.get("profile") in ("bulk", "curriculum", "polish")
        or state.get("mode") in ("bulk", "curriculum", "polish")
        or bool(plan.get("_bulk"))
        or bool(plan.get("blueprint"))
    )
    reviewer_prompt = BULK_REVIEWER_SYSTEM_PROMPT if is_bulk else REVIEWER_SYSTEM_PROMPT

    _, body_for_len = _parse_frontmatter(state.get("draft_md") or "")
    body_chars = _chinese_chars(body_for_len)

    # 传递动态蓝图、教学路线与【一手事实证据包】给审稿 Agent，终结盲审！
    ctx_parts: list[str] = []
    bp = str(plan.get("blueprint") or "").strip()
    sk = str(plan.get("series_key") or (RUN_CTX.get("bulk_topic") or {}).get("series_key") or "").strip()
    diff = str(plan.get("difficulty_level") or (RUN_CTX.get("bulk_topic") or {}).get("difficulty_level") or "").strip()
    if bp:
        ctx_parts.append(f"blueprint={bp}")
    if sk:
        ctx_parts.append(f"series_key={sk}")
    if diff:
        ctx_parts.append(f"difficulty_level={diff}")
    ctx_parts.append(f"body_cn_chars={body_chars}")

    evidence_pack = str(plan.get("_evidence_pack") or "").strip()
    if not evidence_pack:
        evidence_pack = build_evidence_pack(
            plan,
            str(plan.get("_paper_material") or ""),
            state.get("sources") or plan.get("_research_sources") or [],
            max_chars=8500,
        )

    is_polish = bool(plan.get("_polish") or RUN_CTX.get("profile") == "polish" or state.get("mode") == "polish")
    soft_limit = MAX_POLISH_BODY_CHARS_SOFT if is_polish else MAX_BODY_CHARS_SOFT
    payload_blocks: list[str] = [f"[审稿上下文: {', '.join(ctx_parts)}]"]
    audit_blocks, antislop_audit = build_review_audit_addendum(
        state["draft_md"],
        body_chars=body_chars,
        max_body_chars_soft=soft_limit,
        plan=plan,
        bulk_topic=RUN_CTX.get("bulk_topic"),
    )
    payload_blocks.extend(audit_blocks)
    if evidence_pack:
        payload_blocks.append(
            "【一手事实证据包（请逐条对照核验成稿中的实验数字、公式、表格与代码出处，发现编造立即扣分判 revise）】\n"
            + evidence_pack[:8500]
        )
    payload_blocks.append("【待审成稿】\n" + state["draft_md"])
    review_payload = "\n\n".join(payload_blocks)

    content: str = ""
    last_exc: Exception | None = None
    for attempt in range(4):
        try:
            resp = await ainvoke_llm_guarded(
                _llm(temperature=0),
                [
                    SystemMessage(content=reviewer_prompt),
                    HumanMessage(content=review_payload),
                ],
                attempts=1,
                label="review",
            )
            content = resp.content if isinstance(resp.content, str) else str(resp.content)
            if content.strip():
                break
            _log(f"审稿返回空内容（第 {attempt + 1}/4 次）——10s 后重试")
            await asyncio.sleep(10)
            continue
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            msg = str(exc)
            low = msg.lower()
            if ("429" in msg or "rate_limit" in low or "concurrency" in low or "timeout" in low) and attempt < 3:
                wait = min(60, 5 * (2 ** attempt))
                _log(f"审稿限流/超时（{msg[:50]}）——{wait}s 后重试")
                await asyncio.sleep(wait)
                continue
            break
    if not content or not content.strip():
        strikes = int(state.get("review_strikes", 0)) + 1
        _log(f"审稿调用失败（{last_exc or '空内容'}，第 {strikes} 次）——本轮不给结论，留待重试，不作废稿件")
        return {
            "review_verdict": "",
            "review_score": 0,
            "review_notes": "",
            "review_section_fixes": [],
            "revision_round": state.get("revision_round", 0),  # 不消耗审稿轮次
            "review_strikes": strikes,
            "log": [f"审稿服务不可用（第 {strikes} 次），本轮不给结论"],
        }
    try:
        result = _extract_json(content)
    except Exception as exc:  # noqa: BLE001
        _log(f"审稿 JSON 解析失败（{str(exc)[:80]}）——严格 JSON 重试一次")
        try:
            resp2 = await ainvoke_llm_guarded(
                _llm(temperature=0),
                [
                    SystemMessage(content=reviewer_prompt),
                    HumanMessage(
                        content=(
                            review_payload
                            + "\n\n【上一次输出不是合法 JSON，解析报错：" + str(exc)[:120] + "】"
                            + "\n请重新审稿并只输出一个单行合法 JSON 对象：notes 最多 6 条、每条 ≤120 字；"
                            + "字符串内不得出现裸换行或英文双引号（需要引号用「」）；前后不要任何解释文字。"
                        )
                    ),
                ],
                attempts=2,
                label="review-json-retry",
            )
            content2 = resp2.content if isinstance(resp2.content, str) else str(resp2.content)
            result = _extract_json(content2)
        except Exception as exc2:  # noqa: BLE001
            strikes = int(state.get("review_strikes", 0)) + 1
            _log(f"审稿 JSON 仍非法（{str(exc2)[:80]}，第 {strikes} 次）——本轮不给结论")
            return {
                "review_verdict": "",
                "review_score": 0,
                "review_notes": "",
                "review_section_fixes": [],
                "revision_round": state.get("revision_round", 0),
                "review_strikes": strikes,
                "log": [f"审稿 JSON 解析失败（第 {strikes} 次），本轮不给结论"],
            }
    verdict = result.get("verdict", "revise")
    score = int(result.get("score") or 0)
    notes = list(result.get("notes") or [])
    raw_fixes = result.get("section_fixes") or []
    section_fixes: list[dict] = []
    if isinstance(raw_fixes, list):
        for item in raw_fixes[:6]:
            if isinstance(item, dict) and (item.get("heading") or item.get("section_index") is not None):
                section_fixes.append({
                    "heading": str(item.get("heading") or "").strip(),
                    "issue": str(item.get("issue") or item.get("note") or "").strip(),
                    **({"section_index": item["section_index"]} if item.get("section_index") is not None else {}),
                })

    # 确定性质量门禁（Anti-Slop 2026 扣分与去八股指令 + 超长减脂 + 发布分数硬门槛）
    verdict, score, notes, section_fixes, _ = apply_review_quality_gates(
        verdict,
        score,
        notes,
        section_fixes,
        draft_md=state["draft_md"],
        body_chars=body_chars,
        min_score=int(_profile()["min_score"]),
        max_body_chars_soft=soft_limit,
        antislop_audit=antislop_audit,
    )

    _log(f"审稿({'v2' if is_bulk else 'regular'}): {verdict} score={score} tag={result.get('topic_tag', '?')} fixes={len(section_fixes)}")
    _log("审稿意见: " + " ／ ".join(str(n)[:150] for n in notes[:6])[:800])
    return {
        "review_verdict": verdict,
        "review_score": score,
        "review_notes": "\n".join(f"- {n}" for n in notes),
        "review_section_fixes": section_fixes,
        "topic_tag": result.get("topic_tag", "其他"),
        "revision_round": state.get("revision_round", 0) + 1,
        "review_strikes": 0,  # 审稿恢复可用，计数清零
        "log": [f"审稿 {verdict} {score}分: {'; '.join(notes)}"],
    }


def _route_after_review(
    state: PipelineState,
) -> Literal["write", "enqueue", "polish_queue", "retry", "failed", "review"]:
    """审稿后路由（v2 严格 >= 85 发布线，彻底取消 76 分兜底直发）。

    - verdict == "pass" 且分数达标 → enqueue/publish
    - verdict == ""（审稿服务不可用）→ 原地重试 review（最多 MAX_REVIEW_STRIKES 次）
    - revision_round < max_revision → 回 write/sections 局部或整篇修订
    - revision_round >= max_revision：
      - bulk / curriculum 档且 75 <= score < 85 → 转入 `polish_queue`（不发布，进入 `hotspot_rework_jobs`）
      - score < 75 或常规档 → 未重试过则 `retry` 清盘重跑，否则 `failed`
    """
    verdict = state.get("review_verdict", "revise")
    score = int(state.get("review_score") or 0)
    min_score = int(_profile()["min_score"])
    if verdict == "pass" and score >= min_score:
        return "enqueue"
    if not verdict:  # 审稿服务不可用：原地重试审稿，不动稿件
        if int(state.get("review_strikes", 0)) < MAX_REVIEW_STRIKES:
            return "review"
        return "failed"
    if state.get("revision_round", 0) < _profile()["max_revision"]:
        return "write"
    prof = RUN_CTX.get("profile")
    if prof in ("bulk", "curriculum"):
        if 75 <= score < min_score:
            _log(f"审稿满轮次仍为 {score} 分（75-{min_score - 1}），转入待精修池 polish_queue，不直接发布")
            return "polish_queue"
        if not state.get("retry_used", False) and not state.get("rework_file"):
            return "retry"
        return "failed"
    if prof == "polish":
        return "failed"
    if not state.get("retry_used", False) and not state.get("rework_file"):
        return "retry"
    return "failed"


async def polish_queue(state: PipelineState) -> dict:
    """终态节点：满轮次仍 75-84 分时拒绝带病发布，标记 `polish_pending=True` 交 worker 入精修队列。"""
    score = int(state.get("review_score") or 0)
    msg = f"审稿满轮次得分 {score}（未达 85 发布线），已转入待精修池（不直接发布）"
    _log(msg)
    return {
        "polish_pending": True,
        "failed_reason": "",
        "log": [msg],
    }


async def retry(state: PipelineState) -> dict:
    """二十一期 loop 闭环：超轮/超预算不清盘——清空本轮产物自动回选题重跑。"""
    _log(
        f"超轮自动回炉（结构 {state.get('structure_round', 0)}/{MAX_STRUCTURE_ROUNDS}，"
        f"审稿 {state.get('revision_round', 0)}/{_profile()['max_revision']}）——清盘重跑"
    )
    return {
        "topic": "",
        "direction": "",
        "primary_category": "其他",
        "sources": [],
        "draft_md": "",
        "mermaid_errors": [],
        "review_verdict": "",
        "review_score": 0,
        "review_notes": "",
        "review_section_fixes": [],
        "revision_round": 0,
        "structure_round": 0,
        "retry_used": True,
        "polish_pending": False,
        "plan": {},
        "section_results": [],
        "log": ["自动回炉：清盘重新选题"],
    }


async def failed(state: PipelineState) -> dict:
    """重试也救不回来才落盘 failed 目录，绝不带病发布。"""
    fm, _ = _parse_frontmatter(state.get("draft_md", ""))
    slug = str(fm.get("slug") or f"failed-{int(_now_bj().timestamp())}")
    failed_dir = QUEUE_ROOT / "failed" / _now_bj().date().isoformat()
    failed_dir.mkdir(parents=True, exist_ok=True)
    (failed_dir / f"{slug}.md").write_text(state.get("draft_md", ""), encoding="utf-8")
    (failed_dir / f"{slug}.error.txt").write_text(
        state.get("review_notes", "") + "\n\nmermaid: " + "\n".join(state.get("mermaid_errors") or []),
        encoding="utf-8",
    )
    retried = "（已自动重试一次）" if state.get("retry_used") else ""
    reason = f"超预算{retried}仍未达标，稿件留 {failed_dir / slug}.md 待人工"
    _log(reason)
    return {"failed_reason": reason, "log": [reason]}


# ---------------------------------------------------------------------------
# 节点 6：入队（沿用 openclaw 时代的 .md + .meta.json 双文件结构）
# ---------------------------------------------------------------------------


async def enqueue(state: PipelineState) -> dict:
    fm, body = _parse_frontmatter(state["draft_md"])
    slug = str(fm.get("slug") or f"draft-{int(_now_bj().timestamp())}")
    pending_dir = QUEUE_ROOT / "pending"
    pending_dir.mkdir(parents=True, exist_ok=True)
    md_path = pending_dir / f"{slug}.md"
    meta_path = pending_dir / f"{slug}.meta.json"
    md_path.write_text(state["draft_md"], encoding="utf-8")

    meta = {
        "title": fm.get("title"),
        "slug": slug,
        "summary": fm.get("summary"),
        "topic_date": fm.get("topic_date"),
        "primary_category": state.get("primary_category") or fm.get("primary_category"),
        "topic_tag": state.get("topic_tag"),
        "tags": fm.get("tags") or [],
        "queue_slot": fm.get("queue_slot", "pipeline"),
        "generated_at": fm.get("generated_at"),
        "word_count_estimate": _chinese_chars(body),
        "has_mermaid": not state.get("mermaid_errors"),
        "has_table": ("| ---" in state["draft_md"]) or ("|---" in state["draft_md"]),
        "publish_pending": not state.get("publish", False),
        "pipeline_state": "draft_ready",
        "queue_file": str(md_path),
        "queue_meta_file": str(meta_path),
        "sources": fm.get("sources") or state.get("sources") or [],
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    _log(f"已入队: {md_path.name}（{meta['word_count_estimate']} 汉字）")
    return {"log": [f"入队 {md_path.name}"]}


# ---------------------------------------------------------------------------
# 节点 7：发布（service 层直建，status=published）
# ---------------------------------------------------------------------------


def _compute_heat_score(review_score: int = 0, source_count: int = 0, bank_score: float = 0.0) -> float:
    """按审稿质量分 + 来源丰富度 + 选题先验分动态计算热度（55.0–98.0），替代一刀切 60.0。"""
    if review_score <= 0 and source_count <= 0 and bank_score <= 0:
        return 60.0
    r_part = max(60, min(100, review_score or 80)) * 0.65          # 39.0 ~ 65.0
    s_part = min(15.0, max(0, source_count) * 2.2)                  # 0.0 ~ 15.0
    b_part = min(18.0, max(0.0, bank_score) * 0.18)                 # 0.0 ~ 18.0
    return round(max(55.0, min(98.0, r_part + s_part + b_part)), 1)


def _collect_related_ids(plan: dict, bulk_topic: dict, draft_md: str, exclude_id: int | None = None) -> list[int]:
    """合并规划层/大纲里的 related_ids 与正文内链 `/hotspots/{id}`，去重保序。"""
    raw_ids: list[Any] = []
    for src in (plan.get("related_ids"), bulk_topic.get("related_ids")):
        if isinstance(src, list):
            raw_ids.extend(src)
    syl = bulk_topic.get("syllabus_json")
    if isinstance(syl, str) and syl.strip():
        try:
            syl = json.loads(syl)
        except Exception:
            syl = None
    if isinstance(syl, dict) and isinstance(syl.get("related_ids"), list):
        raw_ids.extend(syl["related_ids"])
    for m in re.finditer(r"/hotspots/(\d+)\b", str(draft_md or "")):
        raw_ids.append(int(m.group(1)))

    out: list[int] = []
    seen: set[int] = set()
    for val in raw_ids:
        try:
            iid = int(val)
        except (TypeError, ValueError):
            continue
        if iid <= 0 or (exclude_id is not None and iid == exclude_id) or iid in seen:
            continue
        seen.add(iid)
        out.append(iid)
    return out[:8]


async def _sync_hot_topic_tags(db: Any, topic_id: int, tag_names: list[str], *, replace: bool = False) -> list[str]:
    """自动创建/复用 Tag 并幂等写入 hot_topic_tags 关联表（根治 bulk 文章 0 标签缺陷）。"""
    cleaned_names: list[str] = []
    seen_low: set[str] = set()
    for raw in tag_names or []:
        nm = re.sub(r"\s+", " ", str(raw or "")).strip()[:50]
        if not nm or nm.lower() in seen_low:
            continue
        seen_low.add(nm.lower())
        cleaned_names.append(nm)
    if not cleaned_names:
        return []

    if replace:
        await db.execute(delete(HotTopicTag).where(HotTopicTag.topic_id == topic_id))

    existing_tag_ids = set(
        (await db.execute(select(HotTopicTag.tag_id).where(HotTopicTag.topic_id == topic_id))).scalars().all()
    )
    linked: list[str] = []
    for nm in cleaned_names[:5]:
        tag = (await db.execute(select(Tag).where(Tag.name == nm))).scalar_one_or_none()
        if tag is None:
            # 构造唯一 slug（避免非 ASCII 标签 slug 为空或撞唯一约束）
            raw_slug = re.sub(r"[^a-z0-9]+", "-", nm.lower()).strip("-")[:40]
            if not raw_slug:
                import hashlib

                raw_slug = "tag-" + hashlib.md5(nm.encode("utf-8")).hexdigest()[:10]
            slug_cand = raw_slug
            slug_exists = (await db.execute(select(Tag.id).where(Tag.slug == slug_cand))).scalar_one_or_none()
            if slug_exists is not None:
                import hashlib

                slug_cand = f"{raw_slug[:36]}-{hashlib.md5(nm.encode('utf-8')).hexdigest()[:6]}"
            tag = Tag(name=nm, slug=slug_cand)
            db.add(tag)
            await db.flush()
        if tag.id not in existing_tag_ids:
            db.add(HotTopicTag(topic_id=topic_id, tag_id=tag.id))
            existing_tag_ids.add(tag.id)
        linked.append(nm)
    return linked


def _collect_publish_sources(
    fm: dict,
    state: dict,
    plan: dict,
    draft_md: str,
    *,
    sanitize_fn: Any,
    validate_fn: Any,
    limit: int = 8,
) -> list[dict[str, str]]:
    """合并 frontmatter / state / plan 调研来源与正文参考资料段里的合法 HTTP(S) 信源，去重保序。"""
    candidates: list[dict[str, str]] = []
    for bucket in (
        fm.get("sources"),
        state.get("sources"),
        plan.get("_research_sources"),
    ):
        if not isinstance(bucket, list):
            continue
        for item in bucket:
            if isinstance(item, dict) and item.get("url"):
                candidates.append({
                    "name": str(item.get("name") or item.get("title") or "").strip(),
                    "url": str(item.get("url") or "").strip(),
                })

    # 兜底：仅当结构化来源（fm/state/plan）均为空时，提取正文 `## 参考资料` 中的合法 Markdown HTTP(S) 链接
    if not candidates and draft_md:
        ref_match = re.search(r"(?m)^##\s+参考资料[^\n]*\n([\s\S]*?)(?=^##\s+|\Z)", str(draft_md))
        if ref_match:
            for link_m in re.finditer(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", ref_match.group(1)):
                candidates.append({
                    "name": link_m.group(1).strip(),
                    "url": link_m.group(2).strip(),
                })

    deduped: list[dict[str, str]] = []
    seen_urls: set[str] = set()
    for item in candidates:
        raw_url = str(item.get("url") or "").strip()
        if not raw_url or not validate_fn(raw_url):
            continue
        clean_url = sanitize_fn(raw_url)
        if not clean_url or not validate_fn(clean_url):
            continue
        url_key = clean_url.lower()
        if url_key in seen_urls:
            continue
        seen_urls.add(url_key)
        deduped.append({
            "name": str(item.get("name") or clean_url).strip()[:100],
            "url": clean_url[:1000],
        })
        if len(deduped) >= limit:
            break
    return deduped


async def publish(state: PipelineState) -> dict:
    from .writer import (
        extract_key_points,
        extract_topic_tags,
        is_valid_reference_url,
        normalize_primary_category,
        sanitize_reference_url,
    )

    fm, body = _parse_frontmatter(state["draft_md"])
    plan = state.get("plan") or {}
    bulk_topic = RUN_CTX.get("bulk_topic") or {}
    target_id_raw = RUN_CTX.get("target_hotspot_id")
    target_id = int(target_id_raw) if target_id_raw else None

    title_final = str(fm.get("title") or state.get("topic") or "").strip()[:220]
    summary_final = str(fm.get("summary") or "").strip()[:2000]
    topic_tag_final = str(state.get("topic_tag") or plan.get("topic_tag") or "").strip()[:30] or None
    # 强制将 primary_category 归一化到 5 大标准值（AI模型/AI基础设施/AI应用/AI安全/AI产品）
    norm_category = normalize_primary_category(
        state.get("primary_category") or fm.get("primary_category") or plan.get("primary_category"),
        context_text=f"{title_final} {summary_final} {topic_tag_final or ''} {bulk_topic.get('topic_genre') or ''}",
    )
    key_points_list = extract_key_points(plan, body, summary_final)
    tag_names = extract_topic_tags(
        fm,
        plan,
        bulk_topic,
        title_final,
        summary_final,
        topic_tag_final or "",
    )

    series_key = str(plan.get("series_key") or bulk_topic.get("series_key") or fm.get("series_key") or "").strip() or None
    series_title = str(plan.get("series_title") or bulk_topic.get("series_title") or fm.get("series_title") or "").strip() or None
    lesson_order_raw = (
        plan.get("lesson_order")
        if plan.get("lesson_order") is not None
        else (bulk_topic.get("lesson_order") if bulk_topic.get("lesson_order") is not None else fm.get("lesson_order"))
    )
    lesson_order: int | None = None
    if lesson_order_raw is not None:
        try:
            lesson_order = int(lesson_order_raw)
        except (TypeError, ValueError):
            lesson_order = None
    difficulty_level = (
        str(plan.get("difficulty_level") or bulk_topic.get("difficulty_level") or fm.get("difficulty_level") or "").strip()
        or None
    )
    review_score_val = int(state.get("review_score") or 0) or None
    related_ids = _collect_related_ids(plan, bulk_topic, state["draft_md"], exclude_id=target_id)
    related_ids_json = json.dumps(related_ids, ensure_ascii=False) if related_ids else None
    valid_sources = _collect_publish_sources(
        fm,
        state,
        plan,
        state["draft_md"],
        sanitize_fn=sanitize_reference_url,
        validate_fn=is_valid_reference_url,
        limit=8,
    )
    computed_heat = _compute_heat_score(
        review_score=int(state.get("review_score") or 0),
        source_count=len(valid_sources),
        bank_score=float(bulk_topic.get("score") or 0.0),
    )

    try:
        async with async_session_maker() as db:
            # 课程讲次落库幂等：若同 (series_key, lesson_order) 已存在已发布记录，则原地择优复用而非重复插行
            if target_id is None and series_key and lesson_order is not None and lesson_order > 0:
                existing_lesson = (
                    await db.execute(
                        select(HotTopic)
                        .where(
                            HotTopic.status == "published",
                            HotTopic.series_key == series_key[:64],
                            HotTopic.lesson_order == lesson_order,
                        )
                        .order_by(func.coalesce(HotTopic.review_score, 0).desc(), HotTopic.id.desc())
                        .limit(1)
                    )
                ).scalar_one_or_none()
                if existing_lesson is not None:
                    new_score = int(review_score_val or 0)
                    old_score = int(existing_lesson.review_score or 0)
                    if new_score <= old_score:
                        _log(
                            f"课程讲次已存在且不低于新稿，复用 hot_topic id={existing_lesson.id} "
                            f"({series_key} L{lesson_order}, old={old_score}, new={new_score})"
                        )
                        return {
                            "hotspot_id": existing_lesson.id,
                            "log": [f"幂等复用已有课程 hot_topic#{existing_lesson.id}"],
                        }
                    target_id = int(existing_lesson.id)
                    _log(
                        f"课程讲次已存在但新稿更高分，改为原地升级 hot_topic id={target_id} "
                        f"({series_key} L{lesson_order}, {old_score}->{new_score})"
                    )

            if target_id is not None:
                # 原地精修 / 回炉更新：严格保留 id / slug / published_at / created_at
                topic = (await db.execute(select(HotTopic).where(HotTopic.id == target_id))).scalar_one_or_none()
                if topic is None:
                    raise ValueError(f"原地更新目标热点不存在: hot_topic#{target_id}")
                if title_final:
                    topic.title = title_final
                if summary_final:
                    topic.summary = summary_final
                topic.analysis_md = state["draft_md"]
                topic.heat_score = max(float(topic.heat_score or 0.0), computed_heat)
                topic.primary_category = norm_category[:50]
                if topic_tag_final:
                    topic.topic_tag = topic_tag_final
                existing_kp = dict(topic.key_points_json or {}) if isinstance(topic.key_points_json, dict) else {}
                if key_points_list:
                    existing_kp["points"] = key_points_list
                topic.key_points_json = existing_kp
                if series_key:
                    topic.series_key = series_key[:64]
                if series_title:
                    topic.series_title = series_title[:120]
                if lesson_order is not None:
                    topic.lesson_order = lesson_order
                if difficulty_level:
                    topic.difficulty_level = difficulty_level[:24]
                if related_ids_json:
                    topic.related_ids_json = related_ids_json
                if review_score_val is not None:
                    topic.review_score = review_score_val
                topic.updated_at = dt.datetime.now()

                await _sync_hot_topic_tags(db, topic.id, tag_names, replace=True)

                # 同步刷新垂直正文表（清掉旧 hash 确保 materialize_hotspot 重渲染 HTML/TOC）
                body_row = (
                    await db.execute(select(HotTopicBody).where(HotTopicBody.topic_id == topic.id))
                ).scalar_one_or_none()
                if body_row is not None:
                    body_row.analysis_md = state["draft_md"]
                    body_row.content_hash = None
                    body_row.updated_at = dt.datetime.now()

                if valid_sources:
                    await db.execute(delete(HotTopicSource).where(HotTopicSource.topic_id == topic.id))
                    for s in valid_sources:
                        url = str(s.get("url") or "")
                        db.add(
                            HotTopicSource(
                                topic_id=topic.id,
                                source_type="manual",
                                source_name=str(s.get("name") or url)[:100],
                                source_domain=url.split("/")[2][:120] if "://" in url else None,
                                source_url=url[:1000],
                                quality_score=1.0,
                            )
                        )
                    actual_source_count = len(valid_sources)
                else:
                    actual_source_count = int(
                        await db.scalar(
                            select(func.count(HotTopicSource.id)).where(HotTopicSource.topic_id == topic.id)
                        )
                        or 0
                    )
                if hasattr(topic, "source_count"):
                    topic.source_count = actual_source_count
                await db.commit()
                db.expire(topic, ["sources"])
                _log(
                    f"已原地更新 hot_topic id={topic.id}: {topic.title} "
                    f"(score={review_score_val}, sources={actual_source_count}, tags={tag_names})"
                )
            else:
                topic = HotTopic(
                    topic_date=dt.date.fromisoformat(str(fm.get("topic_date") or _now_bj().date())),
                    title=title_final or str(state["topic"])[:220],
                    slug=str(fm.get("slug") or f"pipeline-{int(_now_bj().timestamp())}")[:220],
                    summary=summary_final,
                    analysis_md=state["draft_md"],
                    key_points_json={"points": key_points_list} if key_points_list else {},
                    heat_score=computed_heat,
                    status="published",
                    primary_category=norm_category[:50],
                    topic_tag=topic_tag_final,
                    series_key=series_key[:64] if series_key else None,
                    series_title=series_title[:120] if series_title else None,
                    lesson_order=lesson_order,
                    difficulty_level=difficulty_level[:24] if difficulty_level else None,
                    related_ids_json=related_ids_json,
                    review_score=review_score_val,
                    published_at=(
                        min(
                            dt.datetime.fromisoformat(str(RUN_CTX.get("publish_at"))),
                            _now_bj().replace(tzinfo=None),
                        )
                        if RUN_CTX.get("publish_at")
                        else _now_bj().replace(tzinfo=None)
                    ),
                    created_by=1,  # 历史流水线同款：admin#1 名义发布
                )
                # 多 worker 并发时同一 slug 会撞唯一索引：落库前先查一次，重名加短后缀
                taken = (await db.execute(select(HotTopic.id).where(HotTopic.slug == topic.slug))).scalar_one_or_none()
                if taken:
                    topic.slug = f"{topic.slug[:205]}-{int(_now_bj().timestamp()) % 100000}"
                db.add(topic)
                await db.flush()
                await _sync_hot_topic_tags(db, topic.id, tag_names, replace=False)
                for s in valid_sources:
                    url = str(s.get("url") or "")
                    db.add(
                        HotTopicSource(
                            topic_id=topic.id,
                            source_type="manual",
                            source_name=str(s.get("name") or url)[:100],
                            source_domain=url.split("/")[2][:120] if "://" in url else None,
                            source_url=url[:1000],
                            quality_score=1.0,
                        )
                    )
                if hasattr(topic, "source_count"):
                    topic.source_count = len(valid_sources)
                await db.commit()
                db.expire(topic, ["sources"])
                _log(
                    f"已发布 hot_topic id={topic.id}: {topic.title} "
                    f"(score={review_score_val}, sources={len(valid_sources)}, cat={norm_category}, tags={tag_names})"
                )

            # 发布/更新即预渲染与静态物化（含同专栏全部前后章节 series_info 同步刷新 + 全局快照）
            sibling_ids: list[int] = []
            try:
                from .. import prerender_service

                await prerender_service.materialize_hotspot(db, topic.id, refresh_globals=True)
                if getattr(topic, "series_key", None):
                    sibling_ids = await prerender_service.get_series_sibling_ids(
                        db, topic.series_key, exclude_id=topic.id
                    )
            except ImportError:
                pass
            except Exception as mat_exc:  # noqa: BLE001
                _log(f"发布期预渲染/物化异常（不影响发布）: {mat_exc}")
            # 发布/更新即同步增量 SAG2 倒排索引（跨进程文件锁保护，失败不影响发布）
            try:
                from ..sag2.sync_hook import sync_sag2_document_now

                await asyncio.to_thread(sync_sag2_document_now, "hotspot", topic.id)
            except Exception as sag2_exc:  # noqa: BLE001
                _log(f"发布期 SAG2 增量索引同步异常（不影响发布）: {sag2_exc}")
            try:
                from .. import cache_purge

                if hasattr(cache_purge, "purge_hotspot"):
                    await cache_purge.purge_hotspot(topic.id, extra_topic_ids=sibling_ids)
                elif hasattr(cache_purge, "purge_paths"):
                    extra_paths: list[str] = []
                    for sid in sibling_ids:
                        extra_paths.extend([
                            f"/api/v1/hotspots/{sid}",
                            f"/content/hotspots/{sid}.json",
                            f"/hotspots/{sid}",
                        ])
                    await cache_purge.purge_paths(
                        [
                            f"/api/v1/hotspots/{topic.id}",
                            f"/content/hotspots/{topic.id}.json",
                            "/api/v1/hotspots",
                            "/api/v1/hotspots/paths",
                            "/api/v1/hotspots/meta",
                            "/data/home-bootstrap.json",
                            "/data/hotspots-meta.json",
                            *extra_paths,
                        ]
                    )
            except ImportError:
                pass
            except Exception as purge_exc:  # noqa: BLE001
                _log(f"发布期缓存刷新异常（不影响发布）: {purge_exc}")
            try:
                _archive_published_queue_files(str(fm.get("slug") or ""))
            except Exception as arc_exc:  # noqa: BLE001
                _log(f"归档 pending 存稿异常（不影响发布）: {arc_exc}")
            action = "原地更新成功" if target_id is not None else "发布成功"
            return {"hotspot_id": topic.id, "log": [f"{action} hot_topic#{topic.id}"]}
    except Exception as exc:  # noqa: BLE001
        reason = f"发布失败（数据库）: {exc}"
        _log(reason)
        return {"failed_reason": reason, "log": [reason]}


def _archive_published_queue_files(slug: str) -> None:
    """发布成功后把 pending 里的同 slug 存稿移走——治"pending 越积越多"。

    二十四期实测：enqueue 先写 pending/，publish 之后**没人清**，于是每发一篇
    就往 pending 留一份（10-21 积到 6 篇 / 12 个文件）。后果有二：
    1. pending 里的标题会被查重清单当成"写过"，把已发文章也算进撞题防线；
    2. 人工看 pending 分不清哪些是已发的、哪些是待发的。
    移走而不是删——留档可追溯，落在 archive/published/。
    """
    if not slug:
        return
    pending = QUEUE_ROOT / "pending"
    if not pending.exists():
        return
    dest = QUEUE_ROOT / "archive" / "published"
    moved = 0
    for ext in (".md", ".meta.json"):
        src = pending / f"{slug}{ext}"
        if not src.is_file():
            continue
        try:
            dest.mkdir(parents=True, exist_ok=True)
            src.replace(dest / src.name)
            moved += 1
        except OSError as exc:
            _log(f"清理 pending 存稿失败 {src.name}: {exc}")
    if moved:
        _log(f"已发布存稿移入 archive/published: {slug}（{moved} 个文件）")


def _route_after_enqueue(state: PipelineState) -> Literal["publish", Literal["__end__"]]:
    return "publish" if state.get("publish", False) else "__end__"


# ---------------------------------------------------------------------------
# 图装配
# ---------------------------------------------------------------------------


def _route_entry(state: PipelineState) -> Literal["pick_topic", "check_mermaid"]:
    """二十一期 rework 模式：拿存量稿直接进结构闸（闸→审→发短链）。

    闸过 → 审稿 → 发布；闸不过（如字数 5823<6000）→ write 修订分支带
    缺口指令扩写 → 回闸——存量稿回炉的标准动线。
    """
    if state.get("rework_file"):
        return "check_mermaid"
    return "pick_topic"


def build_graph():
    builder = StateGraph(PipelineState)
    builder.add_node("pick_topic", pick_topic)
    builder.add_node("research", research)
    builder.add_node("write", write)
    builder.add_node("check_mermaid", check_mermaid)
    builder.add_node("review", review)
    builder.add_node("polish_queue", polish_queue)
    builder.add_node("retry", retry)
    builder.add_node("failed", failed)
    builder.add_node("enqueue", enqueue)
    builder.add_node("publish", publish)

    builder.add_conditional_edges(START, _route_entry, {"pick_topic": "pick_topic", "check_mermaid": "check_mermaid"})
    builder.add_edge("pick_topic", "research")
    builder.add_edge("research", "write")
    builder.add_edge("write", "check_mermaid")
    builder.add_conditional_edges(
        "check_mermaid",
        _route_after_mermaid,
        {"write": "write", "review": "review", "retry": "retry", "failed": "failed"},
    )
    builder.add_conditional_edges(
        "review",
        _route_after_review,
        {
            "write": "write",
            "enqueue": "enqueue",
            "polish_queue": "polish_queue",
            "retry": "retry",
            "failed": "failed",
            "review": "review",
        },
    )
    builder.add_edge("polish_queue", END)
    builder.add_edge("retry", "pick_topic")
    builder.add_edge("failed", END)
    builder.add_conditional_edges("enqueue", _route_after_enqueue, {"publish": "publish", "__end__": END})
    builder.add_edge("publish", END)

    return builder.compile()


_graph = None


def get_graph():
    global _graph
    if _graph is None:
        _graph = build_graph()
    return _graph


async def run_pipeline(
    mode: str = "hot",
    track_slot: str = "1900",
    publish: bool = False,
    rework_file: str = "",
) -> dict:
    """一次完整流水线。返回最终 state（含 log / hotspot_id / failed_reason）。

    rework_file 非空 = 回炉模式：拿该文件（服务器/容器内绝对路径）做底稿，
    跳过选题/检索直进结构闸——闸过审稿即发布；闸不过自动扩写回修。
    """
    graph = get_graph()
    initial: PipelineState = {
        "mode": mode,
        "track_slot": track_slot,
        "queue_slot": "pipeline",
        "publish": publish,
        "rework_file": rework_file,
        "topic": "",
        "direction": "",
        "primary_category": "其他",
        "sources": [],
        "draft_md": "",
        "mermaid_errors": [],
        "review_verdict": "",
        "review_score": 0,
        "review_notes": "",
        "review_section_fixes": [],
        "topic_tag": "其他",
        "revision_round": 0,
        "structure_round": 0,
        "retry_used": False,
        "review_strikes": 0,
        "polish_pending": False,
        "hotspot_id": None,
        "failed_reason": "",
        "log": [],
    }

    # 回炉模式：读底稿进 state（topic/direction 从 frontmatter 提取）
    if rework_file:
        p = Path(rework_file)
        if not p.is_file():
            raise FileNotFoundError(f"回炉文件不存在: {rework_file}")
        initial["draft_md"] = p.read_text(encoding="utf-8")
        fm, _ = _parse_frontmatter(initial["draft_md"])
        initial["topic"] = str(fm.get("title") or p.stem)
        initial["direction"] = str(fm.get("summary") or "")[:300]
        _log(f"回炉模式: {p.name}（{initial['topic'][:40]}）")

    return await graph.ainvoke(initial)
