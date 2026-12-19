"""Prompt Lab / Prompt Optimize / Paper Critic 四棱镜只读流式实验室服务。

设计约束（安全红线）：
1. 本模块 100% 物理只读：严禁执行任何数据库写入/删除/提交操作；
2. Paper Critic 仅允许读取站内已发布（status == "published"）文章与热点正文，严禁抓取任意外部 URL；
3. 统一通过 Magpie OpenAI 兼容端点输出 SSE（`meta` / `reasoning` / `text` / `usage` / `done` / `error`），
   允许调用方注入 `endpoints_resolver` 以便单测零耦合 mock。
"""

from __future__ import annotations

import json
import logging
import re
from typing import Any, Awaitable, Callable, Optional

from fastapi import HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models.article import Article, ArticleBody
from ..models.hot_topic import HotTopic, HotTopicBody
from ..schemas.chat import PaperCriticStreamRequest
from .chat_media_service import estimate_tokens
from .llm_router import resolve_model_endpoints

logger = logging.getLogger(__name__)

PAPER_CRITIC_MAX_CHARS = 12000

PROMPT_OPTIMIZE_GOAL_GUIDES: dict[str, str] = {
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

PROMPT_OPTIMIZE_SYSTEM_PROMPT = """你是一名资深 Prompt Engineer（提示词架构师），擅长诊断、重构与工程化打磨高质量大模型提示词。

请严格按以下中文 Markdown 结构输出（不要输出多余寒暄）：

### 诊断要点
- 用 3~5 条简明要点指出原始 Prompt 的具体问题（如目标模糊、缺少约束、输出格式未定、变量未抽离等）。

### 优化后 Prompt 模板
```markdown
（在此给出可直接复制使用的完整优化后 Prompt，将可替换的用户参数统一用 【变量名】 标出）
```

### 推荐变量位
- 逐条列出模板中的每个 `【变量名】`，说明其含义与填写示例。"""

PAPER_CRITIC_LENS_META: dict[str, dict[str, str]] = {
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


def format_sse(event_type: str, data: dict[str, Any]) -> str:
    """将事件名与载荷序列化为标准 SSE 帧。"""
    return f"event: {event_type}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def apply_prompt_variables(template: str, variables: dict[str, str]) -> str:
    """将模板中的 【变量】 / {{变量}} / [变量] / {变量} 替换为实际值（跳过 Markdown 链接 [text](url)）。"""
    rendered = template
    for raw_key, raw_val in (variables or {}).items():
        key = str(raw_key or "").strip()
        if not key or raw_val is None:
            continue
        val = str(raw_val)
        if not val:
            continue
        escaped = re.escape(key)
        rendered = rendered.replace(f"【{key}】", val)
        rendered = re.sub(r"\{\{\s*" + escaped + r"\s*\}\}", lambda _m, v=val: v, rendered)
        rendered = re.sub(r"\[" + escaped + r"\](?!\()", lambda _m, v=val: v, rendered)
        rendered = re.sub(r"(?<!\{)\{" + escaped + r"\}(?!\})", lambda _m, v=val: v, rendered)
    return rendered


def extract_stream_chunk_parts(chunk: Any) -> tuple[str, str, Optional[dict[str, int]]]:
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


def build_prompt_lab_messages(
    prompt: str,
    variables: dict[str, str],
    input_text: Optional[str] = None,
) -> list[dict[str, str]]:
    """构造 Prompt Lab 流式试跑消息列表。"""
    rendered_prompt = apply_prompt_variables(prompt, variables)
    full_prompt = rendered_prompt
    if input_text and input_text.strip():
        full_prompt = f"{rendered_prompt}\n\n输入内容：\n{input_text.strip()}"
    return [{"role": "user", "content": full_prompt}]


def build_prompt_optimize_messages(
    prompt: str,
    goal: str,
    context: Optional[str] = None,
) -> list[dict[str, str]]:
    """构造 AI 提示词优化师流式改写消息列表。"""
    goal_guide = PROMPT_OPTIMIZE_GOAL_GUIDES.get(goal, PROMPT_OPTIMIZE_GOAL_GUIDES["structured"])
    user_parts = [
        f"【优化方向】{goal}",
        goal_guide,
        "",
        "【原始 Prompt】",
        prompt.strip(),
    ]
    if context and context.strip():
        user_parts.extend(["", "【补充使用场景与约束】", context.strip()])

    return [
        {"role": "system", "content": PROMPT_OPTIMIZE_SYSTEM_PROMPT},
        {"role": "user", "content": "\n".join(user_parts)},
    ]


async def resolve_paper_critic_source(
    payload: PaperCriticStreamRequest,
    db: AsyncSession,
) -> tuple[str, str, str, bool]:
    """物理只读解析待拆解正文：优先用户粘贴文本，其次仅允许查站内已发布 article_id / hotspot_id。"""
    pasted = (payload.content or "").strip()
    if pasted:
        title = (payload.title or "").strip() or "用户粘贴稿件"
        return pasted[:PAPER_CRITIC_MAX_CHARS], title, "paste", len(pasted) > PAPER_CRITIC_MAX_CHARS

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

        truncated = len(raw_text) > PAPER_CRITIC_MAX_CHARS
        title = (payload.title or "").strip() or (article.title or f"文章 #{article.id}")
        return raw_text[:PAPER_CRITIC_MAX_CHARS], title, "article", truncated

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

        truncated = len(raw_text) > PAPER_CRITIC_MAX_CHARS
        title = (payload.title or "").strip() or (topic.title or f"热点 #{topic.id}")
        return raw_text[:PAPER_CRITIC_MAX_CHARS], title, "hotspot", truncated

    raise HTTPException(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        detail="请粘贴正文或选择站内已发布文章/热点",
    )


def build_paper_critic_payload(
    *,
    lens: str,
    source_text: str,
    source_title: str,
    source_type: str,
    truncated: bool,
) -> tuple[list[dict[str, str]], dict[str, Any]]:
    """构造 Paper Critic 四棱镜系统/用户消息与只读 meta 事件载荷。"""
    lens_cfg = PAPER_CRITIC_LENS_META[lens]
    user_content = "\n".join([
        f"【审视透镜】{lens} · {lens_cfg['label']}",
        f"【稿件标题】{source_title}",
        f"【正文长度】{len(source_text)} 字符" + ("（已按 12,000 字符上限截断）" if truncated else ""),
        "",
        "【待拆解正文】",
        source_text,
    ])
    messages = [
        {"role": "system", "content": lens_cfg["system"]},
        {"role": "user", "content": user_content},
    ]
    meta_payload = {
        "lens": lens,
        "lens_label": lens_cfg["label"],
        "source_type": source_type,
        "source_title": source_title,
        "char_count": len(source_text),
        "truncated": truncated,
        "readonly": True,
    }
    return messages, meta_payload


def stream_magpie_sse(
    *,
    messages: list[dict[str, str]],
    enable_thinking: bool,
    temperature: float,
    max_tokens: int,
    operation_label: str,
    endpoints_resolver: Callable[[], list[Any]] = resolve_model_endpoints,
    on_complete: Optional[Callable[[], Awaitable[None]]] = None,
    meta_payload: Optional[dict[str, Any]] = None,
) -> StreamingResponse:
    """统一走 Magpie OpenAI 兼容端点的纯只读 SSE 流式代理。"""

    async def generate():
        if meta_payload is not None:
            yield format_sse("meta", meta_payload)

        endpoints = endpoints_resolver()
        if not endpoints:
            yield format_sse("error", {"message": "当前未配置可用的 AI 模型网关，请稍后再试"})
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
                    r_delta, t_delta, u_dict = extract_stream_chunk_parts(chunk)
                    if u_dict is not None:
                        real_usage = u_dict
                    if r_delta:
                        emitted_any = True
                        reasoning_chunks.append(r_delta)
                        yield format_sse("reasoning", {"content": r_delta})
                    if t_delta:
                        emitted_any = True
                        text_chunks.append(t_delta)
                        yield format_sse("text", {"content": t_delta})
                break
            except Exception as exc:  # noqa: BLE001
                last_error = exc
                logger.warning("%s endpoint %s failed: %s", operation_label, ep.ref, exc)
                if emitted_any:
                    yield format_sse("error", {"message": f"流式生成中断：{str(exc)[:180]}"})
                    return
                continue
        else:
            err_msg = str(last_error)[:180] if last_error else "所有模型端点均不可用"
            yield format_sse("error", {"message": f"AI 服务暂时不可用：{err_msg}"})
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

        if on_complete is not None:
            try:
                await on_complete()
            except Exception:
                logger.warning("%s on_complete 失败（不影响流输出）", operation_label, exc_info=True)

        yield format_sse("usage", usage_payload)
        yield format_sse("done", {"ok": True, "model": used_model})

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
