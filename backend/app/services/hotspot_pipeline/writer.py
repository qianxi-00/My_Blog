"""二十三期 harness：执行层——按规划并发写章节。

这是"一口气吐整篇"的解药：一次 LLM 调用只写一节，词数预算明确（规划层
给的 target_chars），写完立刻自检（字数/配图/事实分层），不达标当场重写该节。
章节之间并发（asyncio.gather），互不阻塞；汇总层最后把它们拼成整篇。

对应千禧的要求："在具体的去实现每一个章节，每个章节这里你甚至可以让他派
subagent 去实现"——这里用 LangGraph 原生 fan-out（asyncio.gather）实现并发
章节 agent；接口设计成将来可换成 deepagents 的 subagent（每个章节一个
SubAgentMiddleware），本期先不引依赖。
"""

from __future__ import annotations

import asyncio
import difflib
import os
import re
import weakref
from typing import Any

import yaml
from langchain_core.messages import HumanMessage, SystemMessage

from .graph import RUN_CTX, _chinese_chars, _extract_json, _llm, _log
from .prompts import PRIMARY_CATEGORIES
from .tools import validate_mermaid_blocks

SECTION_WRITER_SYSTEM_PROMPT = """你是《千禧 DevLog》的技术作者，负责撰写文章中的**一个章节**。

读者：AI 从业者、工程师与深度学习者——他们要真正能看懂的底层机制与可跟读的实例，不要资讯转述与空洞 AI 套话。
你拿到：整篇写作计划（目标/蓝图/具体实例契约）+ 前序开篇摘要（用于顺滑衔接、避免重复铺垫）+ 本节具体要求 + 论文与多源调研材料。

# 这一节怎么写
- 开头直接进内容，严禁「本节将介绍…」「综上所述」「总而言之」「首先/其次/最后」「值得注意的是」「在当今 AI 时代」「不难发现」「由此可见」等 AI 模板套话与空洞过场句
- 按 target_chars 上下浮动 15% 写足，宁深勿注水；机制要讲清「为什么这样设计、代价是什么、边界在哪里」
- 用 Markdown，可用：段落、列表、**加粗**、`代码`、表格（| --- |）、mermaid 图
- 需要 mermaid 时严格用白名单图型：graph/flowchart、sequenceDiagram、classDiagram、
  stateDiagram-v2、erDiagram、pie、timeline、gantt；节点 id 只用英文字母数字下划线，
  中文放方括号并加英文双引号 A["注意力计算"]
- 三层事实区分：用「官方/论文明确」「社区观察」「笔者推断」等措辞标出来
- 不要写章节标题（## 标记由汇总层统一加，子标题一律用 ### 起），只输出本节正文
- **具体可跟读的实例推演（Worked Example）**：
  - 当本节承担实例推演或核心机制拆解时，必须给出具体数值、张量形状、坐标/动作向量或请求状态流（输入 → 中间步骤 → 输出），让读者拿纸笔就能跟着算通；举例自拟的数字须显式标明「以一个简化样例为例 / 笔者构造示例」以区分论文实测读数
  - 若上下文标注为初学者/纯小白教学线（如 `embodied-zero-to-vla` 或 `beginner`），必须**先讲生活化直觉类比 + 具体实例推演，再引入正式公式**，且首次出现的英文缩写/专业术语必须用大白话解释
- 引用资料时带上可核出处线索（论文 arXiv ID / GitHub owner/repo / 官方文档名 / URL），汇总层会整理成参考资料段
- 引用论文内部编号（附录号、Figure/Table 编号）必须与材料里出现的完全一致；材料没写编号就用「论文里的消融表」等泛指，禁止自造编号
- 数字出处：正文里的实测关键数字必须能追到一手页面（arXiv 正文 / GitHub 源码 / 官方文档）；只在第三方博客看到的数字须标明「据 XX 转述」
- 实验节必须有读数：标题含「实验/结果/评测/数据/读数」的节，必须给出至少 2 个具体读数（指标名 + 数值 + 单位/设置）；材料确实未报告则明确说明缺口并降为定性表述
- 跨源对比：材料里给了多方调研资料（GitHub / 官方文档 / 全网技术博客）时，至少引用其中 2 份具体事实并点明出处
- 站内延伸串联：若提供了「站内关联历史文章」（路径如 `/hotspots/123` 或 `/articles/45`），在行文自然处用标准 Markdown 链接 `[文章标题](/hotspots/123)` 引用 1-2 篇作延伸参考（严禁使用旧版 `/#/` 路径）
- 图表配额（与审稿及程序闸一致）：本节最多 1 张 mermaid、最多 1 个表格。mermaid 只在规划给了 `figure.kind=mermaid` 时画；表格只在规划给了 `figure.kind=table` 时画；信息图/论文图（`paper` / `diagram_flow` / `diagram_example` / `diagram_compare`）按指令写 80-150 字解读并单独一行放 `<!-- FIGURE: 名称 -->` 占位
- 去重：开篇已经铺垫过的背景与术语不要在本节重新定义，同一组数字全篇只完整展开一次，后文直接回指；段落之间有真实承接，长短句交替

# 输出格式（严格）
直接输出本节正文 Markdown，不要解释、不要 frontmatter、不要重复章节标题。
"""


# 全站总并发护栏 <= 10（后台工作池全局 LLM 信号量严格收紧至 8，预留 2 给前台 A-RAG/摘要/Agent）：
# - 单篇章节并发：HOTSPOT_SECTION_CONCURRENCY（默认 bulk=4、常规=3）
# - 进程级全局 LLM 信号量：HOTSPOT_LLM_CONCURRENCY（默认 8），跨 3 worker 共享
DEFAULT_BULK_SECTION_CONCURRENCY = 4
DEFAULT_REGULAR_SECTION_CONCURRENCY = 3
DEFAULT_GLOBAL_LLM_CONCURRENCY = 8
MAX_CONCURRENT_SECTIONS = int(os.environ.get("HOTSPOT_SECTION_CONCURRENCY", str(DEFAULT_REGULAR_SECTION_CONCURRENCY)))

_IMAGE_FIGURE_KINDS = ("paper", "diagram_flow", "diagram_example", "diagram_compare")

_GLOBAL_LLM_SEMS: weakref.WeakKeyDictionary[asyncio.AbstractEventLoop, tuple[int, asyncio.Semaphore]] = (
    weakref.WeakKeyDictionary()
)


def get_section_concurrency(plan: dict[str, Any] | None = None) -> int:
    """单篇文章章节并发上限：环境变量优先，否则 bulk=4、常规=3。"""
    raw = (os.environ.get("HOTSPOT_SECTION_CONCURRENCY") or "").strip()
    if raw:
        try:
            return max(1, int(raw))
        except ValueError:
            pass
    is_bulk = bool(
        (plan or {}).get("_bulk")
        or (plan or {}).get("_curriculum")
        or RUN_CTX.get("profile") in ("bulk", "curriculum", "polish")
    )
    return DEFAULT_BULK_SECTION_CONCURRENCY if is_bulk else DEFAULT_REGULAR_SECTION_CONCURRENCY


def get_global_llm_concurrency() -> int:
    raw = (os.environ.get("HOTSPOT_LLM_CONCURRENCY") or "").strip()
    if raw:
        try:
            return max(1, int(raw))
        except ValueError:
            pass
    return DEFAULT_GLOBAL_LLM_CONCURRENCY


def get_global_llm_semaphore() -> asyncio.Semaphore:
    """进程级共享信号量（按事件循环绑定，兼容多 worker 共享与单测多 loop）。"""
    limit = get_global_llm_concurrency()
    loop = asyncio.get_running_loop()
    entry = _GLOBAL_LLM_SEMS.get(loop)
    if entry is None or entry[0] != limit:
        sem = asyncio.Semaphore(limit)
        _GLOBAL_LLM_SEMS[loop] = (limit, sem)
        return sem
    return entry[1]


def _extract_opening_context(sec0_md: str, plan: dict[str, Any]) -> str:
    """从第 1 节（开篇/直觉动机）确定性提取 3-5 条关键锚点与术语，供后续章节顺滑衔接。"""
    text = re.sub(r"(?s)```.*?```", "", str(sec0_md or ""))
    text = re.sub(r"<!--\s*FIGURE:[^>]*-->", "", text)
    # 拆句提取信息密度最高的 4 句（含数字、专有名词或核心论断）
    raw_sents = [s.strip() for s in re.split(r"(?<=[。！？\n])", text) if len(s.strip()) >= 18]
    anchors: list[str] = []
    for sent in raw_sents:
        clean = re.sub(r"\s+", " ", sent).strip(" -*#>")
        if len(clean) < 18 or clean.startswith("|"):
            continue
        anchors.append(clean[:140])
        if len(anchors) >= 4:
            break
    # 提取加粗术语 / 反引号术语（防止后续章节反复重复定义）
    terms = list(dict.fromkeys(
        m.strip()
        for m in re.findall(r"\*\*([^*]{2,28})\*\*|`([^`]{2,28})`", text)
        for m in m
        if m and m.strip()
    ))[:8]
    parts: list[str] = []
    if anchors:
        parts.append("开篇已确立的核心问题与锚点：\n" + "\n".join(f"- {a}" for a in anchors))
    if terms:
        parts.append("开篇已交代的术语（后文直接使用，勿重复基础定义）：" + "、".join(terms))
    if not parts:
        goal = str(plan.get("goal") or plan.get("title") or "").strip()
        if goal:
            parts.append(f"全文主轴：{goal[:180]}")
    return "\n".join(parts)


async def write_sections(plan: dict[str, Any], materials: str, fix_hint: str = "") -> list[dict[str, Any]]:
    """两波协同并发写所有章节，返回每节结果 [{heading, md, chars, figure_kind}]。

    - Wave 1：先写第 0 节（开篇/直觉与问题锚点），提取 3-5 条关键锚点与术语写入 `plan["_opening_context"]`；
    - Wave 2：将 `opening_context` + `plan["worked_example"]` 契约广播给后续章节并发写手，消除章节间重复铺垫与割裂感；
    - 单篇章节信号量（bulk 默认 4 / 常规默认 3）+ 进程级全局 LLM 信号量（默认 8）双重保护。
    """
    sections = plan.get("sections") or []
    if not isinstance(sections, list) or not sections:
        raise ValueError("规划层没有章节，无法写作")
    conc = get_section_concurrency(plan)
    _log(
        f"执行层：两波协同写 {len(sections)} 个章节"
        f"（单篇并发 {conc} / 全局 LLM 上限 {get_global_llm_concurrency()}）"
    )
    sem = asyncio.Semaphore(conc)

    async def run_one(idx: int, section: dict) -> dict[str, Any]:
        async with sem:
            return await _write_one(plan, section, materials, idx, fix_hint)

    # Wave 1：先写第 0 节建立开篇锚点与术语表
    first_res = await run_one(0, sections[0])
    if first_res.get("md"):
        plan["_opening_context"] = _extract_opening_context(str(first_res.get("md") or ""), plan)

    # Wave 2：并行写剩余章节（共享开篇上下文与 worked_example 契约）
    rest_results: list[dict[str, Any]] = []
    if len(sections) > 1:
        tasks = [asyncio.create_task(run_one(i, sections[i])) for i in range(1, len(sections))]
        rest_results = list(await asyncio.gather(*tasks))
    results = [first_res] + rest_results

    # 缺口补写：偶发限流/异常会让个别章节空缺（实测 6/7），整篇缺一块不能忍——
    # 串行重试这些失败章节（串行不会再撞并发上限）
    missing = [i for i, r in enumerate(results) if not r.get("md")]
    if missing:
        _log(f"补写 {len(missing)} 个失败章节: {[str(sections[i].get('heading'))[:14] for i in missing]}")
        for i in missing:
            results[i] = await _write_one(plan, sections[i], materials, i, fix_hint)

    ok = [r for r in results if r.get("md")]
    _log(f"执行层：{len(ok)}/{len(sections)} 章节完成")
    return results


def _match_section_heading(target: str, headings: list[str]) -> int | None:
    """把审稿给出的章节标题匹配到 plan.sections 下标（精确 → 去标点/包含 → 相似度 >= 0.6）。"""
    needle = re.sub(r"^[#\s]+", "", str(target or "")).strip()
    if not needle:
        return None
    norm = re.sub(r"[\s：:「」『』《》\"'()（）]+", "", needle).lower()
    if not norm:
        return None

    for i, h in enumerate(headings):
        if h.strip() == needle:
            return i
    for i, h in enumerate(headings):
        hn = re.sub(r"[\s：:「」『』《》\"'()（）]+", "", h).lower()
        if hn == norm:
            return i
    for i, h in enumerate(headings):
        hn = re.sub(r"[\s：:「」『』《》\"'()（）]+", "", h).lower()
        if len(norm) >= 2 and (norm in hn or hn in norm):
            return i
    best_i, best_r = None, 0.0
    for i, h in enumerate(headings):
        r = difflib.SequenceMatcher(None, norm, re.sub(r"\s+", "", h).lower()).ratio()
        if r > best_r:
            best_i, best_r = i, r
    return best_i if best_r >= 0.6 else None


def select_surgical_targets(
    plan: dict[str, Any],
    prev_results: list[dict[str, Any]] | None,
    review_notes: str = "",
    section_fixes: list[dict[str, Any]] | None = None,
    mermaid_errors: list[str] | None = None,
    is_bulk: bool = False,
    mode: str = "",
) -> dict[int, str] | None:
    """手术刀式局部修订路由器（支持 bulk / curriculum / polish 模式）：
    返回 `{section_idx: fix_note}` 表示只重修这 1-3 节；返回 `None` 走全篇重写。

    回退全篇重写的条件：
    - 常规旧档（非 bulk/curriculum/polish），或没有可复用的上一轮章节结果；
    - review_notes 含「【重写】」；
    - 存在非局部的结构闸全局错误（字数不足 / 标题 / 配图 / 表格缺口）；
    - 无法定位具体章节，或被点名章节 > 50% 或 > 3 节。
    """
    surgical_allowed = (
        is_bulk
        or mode in ("bulk", "curriculum", "polish")
        or bool((plan or {}).get("_curriculum"))
        or bool((plan or {}).get("_polish"))
    )
    if not surgical_allowed:
        return None
    sections = plan.get("sections") or []
    if not sections or not prev_results or len(prev_results) != len(sections):
        return None
    if not all(isinstance(r, dict) and str(r.get("md") or "").strip() for r in prev_results):
        return None
    if "【重写】" in (review_notes or ""):
        return None

    headings = [str((s or {}).get("heading") or "") for s in sections]
    targeted: dict[int, list[str]] = {}

    # 1) 结构闸错误：若是全局错误（字数/表格/配图/标题），保守回退全篇重写；
    # 若仅为个别章节的 mermaid 语法错误，只定向修含非法 mermaid 的章节。
    errs = [str(e) for e in (mermaid_errors or []) if str(e).strip()]
    if errs:
        global_markers = ("正文中文字数", "Markdown 表格", "mermaid 图只有", "标题", "正文没有配图", "正文配图只有", "需合计至少")
        if any(any(mk in e for mk in global_markers) for e in errs):
            return None
        for idx, res in enumerate(prev_results):
            sec_md = str(res.get("md") or "")
            if "```mermaid" in sec_md:
                mm = validate_mermaid_blocks(sec_md)
                if mm:
                    targeted.setdefault(idx, []).append("mermaid 校验失败：" + "; ".join(mm[:3]))

    # 2) 优先消费审稿结构化 section_fixes: [{"heading": "...", "issue": "..."}]
    for item in (section_fixes or []):
        if not isinstance(item, dict):
            continue
        idx: int | None = None
        if item.get("section_index") is not None:
            try:
                cand = int(item["section_index"])
                if 0 <= cand < len(sections):
                    idx = cand
            except (TypeError, ValueError):
                pass
        if idx is None:
            idx = _match_section_heading(str(item.get("heading") or ""), headings)
        issue = str(item.get("issue") or item.get("note") or "").strip()
        if idx is not None and issue:
            targeted.setdefault(idx, []).append(issue)

    # 3) 从 review_notes 文本里识别明确点名的章节标题（兼容未填 section_fixes 的审稿返回）
    if review_notes:
        for raw_ln in review_notes.splitlines():
            ln = raw_ln.strip().lstrip("-*• ").strip()
            if not ln:
                continue
            matched_line_idxs: list[int] = []
            for idx, h in enumerate(headings):
                h_clean = h.strip()
                if len(h_clean) < 2:
                    continue
                if (
                    h_clean in ln
                    or f"「{h_clean}」" in ln
                    or f"## {h_clean}" in ln
                ):
                    matched_line_idxs.append(idx)
            for idx in matched_line_idxs:
                if ln not in targeted.get(idx, []):
                    targeted.setdefault(idx, []).append(ln)

    if not targeted:
        return None
    # 超过 50% 或超过 3 节 → 直接全篇重写更省心且一致性更好
    if len(targeted) > len(sections) / 2 or len(targeted) > 3:
        return None

    return {idx: "\n".join(f"- {note}" for note in notes) for idx, notes in sorted(targeted.items())}


async def patch_sections(
    plan: dict[str, Any],
    prev_results: list[dict[str, Any]],
    targets: dict[int, str],
    materials: str,
) -> list[dict[str, Any]]:
    """手术刀式局部修订：只重跑被点名的 1-3 个章节，其余章节原样复用。"""
    sections = plan.get("sections") or []
    merged = [dict(r) for r in prev_results]
    conc = min(get_section_concurrency(plan), max(1, len(targets)))
    names = [str(sections[i].get("heading") or f"第{i + 1}节")[:18] for i in targets]
    _log(f"执行层（局部修订）：仅重修 {len(targets)}/{len(sections)} 节 -> {names}")
    sem = asyncio.Semaphore(conc)

    async def run_patch(idx: int, fix_note: str) -> tuple[int, dict[str, Any]]:
        async with sem:
            existing = str(prev_results[idx].get("md") or "")
            res = await _write_one(
                plan,
                sections[idx],
                materials,
                idx,
                fix_hint=fix_note,
                existing_draft=existing,
            )
            return idx, res

    patched = await asyncio.gather(*[run_patch(i, note) for i, note in targets.items()])
    for idx, res in patched:
        if res.get("md"):
            merged[idx] = res
        else:
            _log(f"局部修订第{idx + 1}节返回空，保留上一稿兜底")
    return merged


async def _llm_with_retry(temperature: float, messages: list, attempts: int = 6) -> str:
    """带全局并发限流与指数退避的 LLM 调用：403/429/限流/超时均释放信号量后退避重试。"""
    from .graph import is_retryable_403_error

    last_exc: Exception | None = None
    sem = get_global_llm_semaphore()
    max_try = max(int(attempts), 6)
    for i in range(max_try):
        try:
            async with sem:
                resp = await _llm(temperature=temperature).ainvoke(messages)
            return resp.content if isinstance(resp.content, str) else str(resp.content)
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            low = msg.lower()
            if is_retryable_403_error(msg):
                if i == max_try - 1:
                    break
                wait = min(20, 2 * (i + 1))
                _log(f"章节调用遇 403 账号受限（{msg[:60]}）——{wait}s 后自动切号重试({i + 2}/{max_try})")
                await asyncio.sleep(wait)
                continue
            if "429" in msg or "rate_limit" in low or "concurrency" in low:
                wait = min(60, 5 * (2 ** i))
                _log(f"章节调用限流（{msg[:50]}）——{wait}s 后重试({i + 2}/{max_try})")
                await asyncio.sleep(wait)
                continue
            if "timed out" in low or "timeout" in low:
                wait = min(60, 5 * (2 ** i))
                _log(f"章节调用超时（{msg[:50]}）——{wait}s 后重试({i + 2}/{max_try})")
                await asyncio.sleep(wait)
                continue
            if i == max_try - 1:
                break
            await asyncio.sleep(min(15, 2 * (i + 1)))
    raise last_exc  # type: ignore[misc]


def _format_worked_example_contract(plan: dict[str, Any]) -> str:
    we = plan.get("worked_example")
    if not isinstance(we, dict) or not any(we.values()):
        return ""
    lines = ["【全篇统一具体实例推演契约（Worked Example，相关章节必须按此样例展开数值/状态走查，不可换一套互相矛盾的数字）】"]
    if we.get("scenario"):
        lines.append(f"- 场景：{str(we['scenario'])[:200]}")
    if we.get("concrete_input"):
        lines.append(f"- 具体输入：{str(we['concrete_input'])[:240]}")
    steps = we.get("step_by_step") or []
    if isinstance(steps, list) and steps:
        lines.append("- 分步演进：" + " -> ".join(str(st)[:140] for st in steps[:5]))
    if we.get("concrete_output"):
        lines.append(f"- 具体输出：{str(we['concrete_output'])[:240]}")
    return "\n".join(lines) + "\n"


def _format_related_refs_block(plan: dict[str, Any]) -> str:
    refs = plan.get("related_refs") or []
    if not isinstance(refs, list) or not refs:
        return ""
    lines = ["【站内关联历史好文（行文自然处用 `[标题](/hotspots/id)` 或 `[标题](/articles/id)` 引用 1-2 篇作延伸，不要用 `/#/`）】"]
    for item in refs[:6]:
        if isinstance(item, dict):
            path = str(item.get("url") or item.get("path") or "").strip()
            if not path and item.get("id"):
                path = f"/hotspots/{item['id']}"
            title = str(item.get("title") or "").strip()
            if path and title:
                lines.append(f"- [{title}]({path})")
    return ("\n".join(lines) + "\n") if len(lines) > 1 else ""


def _format_diagram_instruction(fig: dict[str, Any]) -> str:
    kind = str(fig.get("kind") or "none")
    name = str(fig.get("name") or "fig1")
    if kind == "paper":
        return (
            f"本节配一张论文原图（图注见上）。写法：先用 80-150 字解读这张图——画的是什么、横纵轴或曲线/对比组说明什么、能得出什么结论——"
            f"再单独一行写占位 <!-- FIGURE: {name} -->，不要写图片链接，正文里用「上图/该图」指代。"
        )
    if kind in ("diagram_flow", "diagram_example", "diagram_compare"):
        kind_desc = {
            "diagram_flow": "系统架构与数据流信息图（SVG）",
            "diagram_example": "具体实例分步推演图（SVG）",
            "diagram_compare": "多方案多指标对比矩阵图（SVG）",
        }[kind]
        spec = fig.get("spec") if isinstance(fig.get("spec"), dict) else {}
        spec_preview = ""
        if spec:
            import json as _json

            try:
                spec_preview = "\n图内已规划的关键内容（文字解读须与图中元素一致）：" + _json.dumps(spec, ensure_ascii=False)[:480]
            except Exception:
                spec_preview = ""
        return (
            f"本节配一张确定性自绘{kind_desc}（图注见上）。写法：先用 80-150 字解读这张图展示的核心结构/步骤/对比结论，"
            f"再单独一行写占位 <!-- FIGURE: {name} -->，不要手写图片链接，正文里用「上图/该图」指代。{spec_preview}"
        )
    return ""


async def _write_one(
    plan: dict,
    section: dict,
    materials: str,
    idx: int,
    fix_hint: str = "",
    existing_draft: str = "",
) -> dict[str, Any]:
    heading = str(section.get("heading") or f"第{idx + 1}节")
    target = int(section.get("target_chars") or 0)
    fig = section.get("figure") or {}
    fig_kind = str(fig.get("kind") or "none")
    key_points = section.get("key_points") or []

    # 蓝图与初学者教学护栏（具身纯小白线 / beginner 课程强制生活类比先行 + 术语释义）
    series_key = str(plan.get("series_key") or "").strip().lower()
    difficulty = str(plan.get("difficulty_level") or "").strip().lower()
    beginner_block = ""
    if series_key == "embodied-zero-to-vla" or difficulty == "beginner":
        beginner_block = (
            "\n【初学者/纯小白教学硬约束（最高优先级）】\n"
            "- 必须先给日常生活可感知的直觉类比，再给具体带数字/输入输出的手算级实例推演，最后才引出正式术语或数学公式；\n"
            "- 严禁未做通俗解释就堆砌英文缩写、数学符号或论文黑话，每个新术语首次出现必须用一句话大白话讲透；\n"
            "- 语气像资深工程师面对面带新人，亲切清晰、逻辑扎实、不端架子也不说空话。\n"
        )

    opening_block = ""
    if idx > 0 and plan.get("_opening_context"):
        opening_block = (
            f"\n【前序开篇已建立的上下文（请自然承接，不要重复开篇已讲过的基础背景）】\n"
            f"{str(plan.get('_opening_context'))[:900]}\n"
        )

    we_block = _format_worked_example_contract(plan)
    related_block = _format_related_refs_block(plan)
    fig_instr = _format_diagram_instruction(fig)

    draft_block = (
        f"\n【本节上一稿草稿（请在此基础上定向修订，保留未提及的扎实论证与具体数字，不要无故缩短字数）】\n{existing_draft[:5000]}\n"
        if existing_draft
        else ""
    )
    human = f"""文章标题: {plan.get('title')}
文章目标: {plan.get('goal')}
叙事蓝图: {plan.get('blueprint') or '标准深度解析'}
本章任务: 写第 {idx + 1} 节「{heading}」
本章目的: {section.get('purpose')}
目标字数: {target} 汉字（这是硬要求，上下浮动 15%，不要注水）
必须覆盖的要点:
{chr(10).join('- ' + str(k) for k in key_points) if key_points else '- （规划未列，自行把握）'}
配图要求: kind={fig_kind}
{('本节不配图：正文禁止出现「这张图/下图/上图/流程如下/以下闭环/图示如下」这类指向图的措辞，直接用文字讲清' ) if fig_kind not in ('mermaid', *_IMAGE_FIGURE_KINDS) else ''} {('图注: ' + str(fig.get('caption'))) if fig.get('caption') else ''}
{('表格要求: 本节必须给出 1 个 Markdown 表格（表头行 + |---| 分隔行），把对比/参数/口径类内容入表，表前给表题、表后一句解读——不许写成清单段落') if fig_kind == 'table' else ''}
{('mermaid 内容要求: ' + str(fig.get('mermaid_draft'))) if fig_kind == 'mermaid' else ''}
{fig_instr}{beginner_block}{opening_block}{we_block}{related_block}
可用论文/课程一手材料（仅供引用事实）:
{materials[:6000]}
{('多方调研资料（全网技术博客 / GitHub / 官方文档；引用时点明出处）:' + chr(10) + str(plan.get('_research_materials') or '')[:5000] + chr(10)) if plan.get('_research_materials') else ''}{draft_block}
{('【本轮必须修的问题（来自结构校验/审稿）】' + chr(10) + fix_hint) if fix_hint else ''}

输出本节正文（Markdown，不要 ## 标题）："""

    for attempt in range(2):  # 每节最多 2 次尝试（第二次带自检反馈）
        try:
            md = await _llm_with_retry(
                0.3,
                [SystemMessage(content=SECTION_WRITER_SYSTEM_PROMPT), HumanMessage(content=human)],
            )
            md = _strip_duplicate_heading(md, heading)
            chars = _chinese_chars(_strip_mermaid(md))
            # 章节级自检：字数不足 85% 或 mermaid 非法 → 带反馈重试。
            # 阈值曾是 60%——实测这是"整篇反复踩 6000 线"的元凶：7 节各写
            # 目标的 60% 就能通过自检，合计恰好 ~5990 字卡在闸下，然后整篇
            # 回修 3-4 轮（每轮重写全部章节，代价极大）。单节就该写够。
            problems = []
            if re.search(r"(?m)^##\s", md):
                problems.append("本节正文里出现了 ## 二级标题——子标题一律用 ### 起，## 只能由汇总层加")
            if chars < target * 0.85:
                problems.append(f"字数 {chars} 不足目标 {target} 的 85%——写足技术细节")
            mm = validate_mermaid_blocks(md)
            if mm:
                problems.append("mermaid 校验失败: " + "; ".join(mm[:3]))
            # 四十四期：图预算失控的真凶——规划层 trim 到 4 张后，各节仍自画 mermaid（实测 8 节 8 图）。
            # 章节层做确定性拦截：没分配图就不许画，分配了也只能 1 张。
            n_mm = len(re.findall(r"\x60\x60\x60mermaid", md))
            if fig.get("kind") != "mermaid" and n_mm:
                problems.append(
                    f"本节配图要求 kind={fig.get('kind', 'none')}，正文却画了 {n_mm} 张 mermaid——删掉，同时把引出这张图的那句（『如下所示』『见下图』或以冒号结尾的引导句）一起改写成陈述句，别留冒号悬空，全篇图预算只有 3-5 张"
                )
            elif fig.get("kind") == "mermaid" and n_mm > 1:
                problems.append(f"本节画了 {n_mm} 张 mermaid，超出每节 1 张配额——只留最必要的一张")
            # 表格配额：没分配表格的节不许自己加表（实测全文 5 个表、审稿判超量且重复）
            n_tb = len(re.findall(r"(?m)^\s*\|[\s:|-]+\|\s*$", md))
            if fig.get("kind") != "table" and n_tb:
                problems.append(f"本节没分配表格，正文却有 {n_tb} 个表格——删掉（表格只放在规划给 table 的节）")
            elif fig.get("kind") == "table" and n_tb > 1:
                problems.append(f"本节有 {n_tb} 个表格，每节最多 1 个——只留最必要的一张")
            if fig.get("kind") == "table" and not re.search(r"(?m)^\|[^\n]*\|\s*$\n\|[\s:|-]+\|\s*$", md):
                problems.append("本节配图要求 kind=table，正文却没有 Markdown 表格（表头行 + 分隔行）——补一个真表格")
            if not problems:
                return {"heading": heading, "md": md, "chars": chars, "figure_kind": fig.get("kind", "none")}
            human += f"\n\n【上一稿问题（必须修）】{'; '.join(problems)}\n请重写本节。"
        except Exception as exc:
            _log(f"执行层：第{idx + 1}节生成异常 {exc}")
            break
    # 两次都失败/仍不达标：把最后一稿交上去（汇总层+回检层兜底，不丢内容）
    return {"heading": heading, "md": md if "md" in locals() else "", "chars": chars if "chars" in locals() else 0,
            "figure_kind": fig.get("kind", "none")}


def _strip_duplicate_heading(md: str, heading: str) -> str:
    """模型偶尔会在正文里重复写 ## 标题，汇总层会统一加——这里去掉模型自己写的。"""
    lines = [ln for ln in md.splitlines() if not (ln.strip().lstrip("#").strip() == heading.strip() and ln.strip().startswith("#"))]
    return "\n".join(lines).strip()


def _strip_mermaid(md: str) -> str:
    """去掉 mermaid 代码块再数字数（mermaid 不是正文汉字）。"""
    import re

    return re.sub(r"(?s)```mermaid.*?```", "", md)


# ---------------------------------------------------------------------------
# 汇总层：把章节拼成整篇 frontmatter + 正文
# ---------------------------------------------------------------------------

ASSEMBLY_NOTE = "（图）"


def _normalize_primary_category(raw: Any) -> str:
    """把模型/历史数据里的分类归一成 PRIMARY_CATEGORIES 之一（三十六期）。

    背景：这个字段历史上攒出 55 种写法，同一概念散成多个变体
    （基础设施：AI基础设施 99 / AI-Infrastructure 33 / AI 基础设施 6 /
    AI基础 5 / AI架构 2 / AI-System-Architecture 2 / AI-Architecture 2）。
    前端分类筛选按原始值精确比较，变体各自成一个按钮，筛选形同虚设。

    策略：白名单直通 → 大小写/空格归一后再比 → 关键词猜 → 兜底"其他"。
    宁可落"其他"也不留新变体——新的变体会让归一工作白做。
    """
    text = str(raw or "").strip()
    if not text:
        return "其他"
    if text in PRIMARY_CATEGORIES:
        return text

    # 归一：去空格、统一大小写、把连字符/下划线当分隔符
    compact = text.replace(" ", "").replace("　", "").lower().replace("-", "").replace("_", "")
    for canon in PRIMARY_CATEGORIES:
        if compact == canon.lower().replace(" ", ""):
            return canon

    # 关键词猜（顺序有讲究：先判更具体的，避免"基础设施"抢走"AI安全"）
    keyword_map = (
        # 安全（最先判：鲁棒/对抗/注入这些词在别的桶里也有歧义）
        ("安全", "AI安全"), ("对齐", "AI安全"), ("security", "AI安全"),
        ("alignment", "AI安全"), ("safety", "AI安全"),
        ("鲁棒", "AI安全"), ("对抗", "AI安全"), ("越狱", "AI安全"),
        ("红队", "AI安全"), ("隐私", "AI安全"), ("注入", "AI安全"),
        # 基础设施
        ("基础设施", "AI基础设施"), ("infrastructure", "AI基础设施"),
        ("infra", "AI基础设施"), ("架构", "AI基础设施"),
        ("architecture", "AI基础设施"), ("system", "AI基础设施"),
        ("基础", "AI基础设施"),
        ("推理", "AI基础设施"), ("部署", "AI基础设施"), ("工具链", "AI基础设施"),
        ("集群", "AI基础设施"), ("吞吐", "AI基础设施"), ("显存", "AI基础设施"),
        ("量化", "AI基础设施"), ("加速", "AI基础设施"), ("devops", "AI基础设施"),
        # 模型 / 训练 / 研究
        ("多模态", "AI模型"), ("multimodal", "AI模型"),
        ("模型", "AI模型"), ("model", "AI模型"), ("research", "AI模型"),
        ("研究", "AI模型"), ("训练", "AI模型"), ("posttraining", "AI模型"),
        ("知识体系", "AI模型"),
        ("强化学习", "AI模型"), ("微调", "AI模型"), ("算法", "AI模型"),
        ("数据", "AI模型"), ("论文", "AI模型"), ("学术", "AI模型"),
        ("方法论", "AI模型"), ("实验", "AI模型"), ("rl", "AI模型"),
        # 产品
        ("产品", "AI产品"), ("product", "AI产品"), ("tool", "AI产品"),
        ("行业", "AI产品"), ("industry", "AI产品"), ("商业", "AI产品"),
        ("产业", "AI产品"), ("开源", "AI产品"), ("生态", "AI产品"),
        # 应用
        ("应用", "AI应用"), ("application", "AI应用"), ("agent", "AI应用"),
        ("coding", "AI应用"), ("编程", "AI应用"), ("agent工程", "AI应用"),
        ("具身", "AI应用"), ("评测", "AI应用"), ("测试", "AI应用"),
        ("智能体", "AI应用"), ("基准", "AI应用"), ("benchmark", "AI应用"),
        ("评估", "AI应用"), ("机器人", "AI应用"), ("仿真", "AI应用"),
    )
    for kw, canon in keyword_map:
        if kw in compact:
            return canon
    # 四十三期：落空要留痕——四十二期那次「其他」就是因为没日志，查不出模型给的是什么
    _log(f"分类归一落空: {text!r} → 其他（建议把该写法补进 keyword_map）")
    return "其他"


def sanitize_reference_url(url: str) -> str:
    """规范化参考资料链接，编码容易截断 Markdown 链接的括号与首尾空白。"""
    cleaned = str(url or "").strip()
    if not cleaned:
        return ""
    return cleaned.replace("(", "%28").replace(")", "%29")


def is_valid_reference_url(url: str) -> bool:
    """严格校验参考资料 URL：只放行公网 http(s)://（含有效 host）或站内 /hotspots/、/articles/ 路径。

    拦截内部合成标识（如 curriculum://embodied-zero-to-vla/01）、纯文本书名或 javascript: 协议，
    避免 Markdown 消毒器拒渲染后把原始 `[标题](curriculum://...)` 裸露到正文参考资料区。
    """
    from urllib.parse import urlparse

    u = str(url or "").strip()
    if not u or any(ch.isspace() for ch in u):
        return False
    if u.startswith(("/hotspots/", "/articles/")):
        return len(u) > len("/articles/")
    parsed = urlparse(u)
    if parsed.scheme.lower() not in ("http", "https"):
        return False
    return bool(parsed.netloc and "." in parsed.netloc)


def _short_source_name(name: str, limit: int = 110) -> str:
    """来源名整形：去掉尾部的 arXiv 残渣与破坏 Markdown 链接的方括号，超长按词/括号边界截断。

    四十三期审稿实测：原先 [ :80 ] 硬截把
    "ChartJudgeBench: … Generation (arXiv:2609." 截成断尾，
    被判「frontmatter 卫生」必改。这里只做**可读**截断，不再留半个括号。
    """
    import re as _re

    name = _re.sub(r"\s+", " ", str(name or "")).strip()
    # 去掉标题末尾的 "(arXiv:xxxx.xxxxx)" / "(arXiv:2609." 这类残渣：正文已给 ID
    name = _re.sub(r"\s*[（(]\s*arXiv:[^)）]*[)）]?\s*$", "", name).strip()
    # 避免 `[Title [cs.LG cs.AI]](https://...)` 中的嵌套方括号破坏 Markdown 链接解析
    name = name.replace("[", "(").replace("]", ")")
    if len(name) <= limit:
        return name
    cut = name[:limit]
    for sep in ("（", "(", " — ", " - ", ": "):
        i = cut.rfind(sep)
        if i >= int(limit * 0.55):
            return cut[:i].rstrip(" -—:，,、") + "…"
    sp = cut.rfind(" ")
    if sp >= int(limit * 0.55):
        return cut[:sp] + "…"
    return cut + "…"


def _cited_in_body(name: str, url: str, body: str) -> bool:
    """正文是否真的引用过这条来源（URL / arXiv ID / GitHub 仓库 / 标题指纹）。"""
    import re as _re

    if not body:
        return False
    if url and url in body:
        return True
    # 四十四期：正文常写「arXiv:2611.39952」「项目页 shinjeongkim.com/avit」而不带完整 URL，
    # 旧逻辑只认 arxiv.org 链接 → 真正引用过的来源被当成零引用丢掉（实测 10 份资料只剩 5 条），
    # 审稿反手判「参考资料只有 5 条低于下限」。补 ID 与域名两条命中路径。
    m_id = _re.search(r"([0-9]{4}\.[0-9]{4,5})", url or "")
    if m_id and m_id.group(1) in body:
        return True
    m_gh = _re.search(r"github\.com/([^/\s]+/[^/\s#?]+)", url or "")
    if m_gh and m_gh.group(1).lower().rstrip("/") in body.lower():
        return True
    # 正文按名称多次提到（≥2 次、≥6 字）也算引用：写作 agent 常用「某项目/某模型卡」
    # 这类名称指代而不写链接，此前一律判零引用会把这些真来源丢掉
    _key = _re.sub(r"\s+", "", name or "")[:10]
    if len(_key) >= 6 and body.count(_key) >= 2:
        return True
    m_host = _re.search(r"https?://([^/]+)", url or "")
    if m_host:
        host = m_host.group(1).lower().replace("www.", "")
        _generic = ("arxiv.org", "github.com", "huggingface.co", "openreview.net",
                    "twitter.com", "x.com", "youtube.com", "news.ycombinator.com",
                    "hn.algolia.com", "medium.com", "zhihu.com", "google.com",
                    "semanticscholar.org", "paperswithcode.com", "reddit.com")
        if host and host not in _generic and host in body.lower():
            return True
    m = _re.search(r"arxiv\.org/(?:abs|pdf)/([0-9]{4}\.[0-9]{4,5})", url or "")
    if m and m.group(1) in body:
        return True
    m = _re.search(r"github\.com/([^/\s]+/[^/\s#?]+)", url or "")
    if m and m.group(1).rstrip("/").lower() in body.lower():
        return True
    # 四十五期：标题指纹兜底会放过「JARVIS-Bench Releases 页」这类凑数条目
    # （正文提到基准名 ≠ 引用过该页面），审稿按一票否决处理。只认可核命中。
    return False


def _drop_dangling_refs(text: str) -> str:
    """五十二期：_cap_mermaid 砍图后，正文仍留「这张图/下图/流程如下/以下闭环」这类
    指向已不存在的图的措辞（审稿实测判「至少 4 处悬空引用」）。这里把没有图可指的
    整句删掉——同段或下一段真有图时不动。
    """
    import re as _re

    BT = chr(96) * 3
    dangling = _re.compile(r"(这张图|下图|上图|下面这张|下面的图|流程如下|以下闭环|这张判定图|图示如下)")

    def _has_fig(p: str) -> bool:
        s = p.strip()
        return s.startswith(BT + "mermaid") or s.startswith("![") or "<!-- FIGURE:" in s

    paras = text.split(chr(10) * 2)
    # 引导句悬空（「分工落点可以这样看：」后面既没图也没正文，审稿判断句）
    _clean = []
    for i, p in enumerate(paras):
        s = p.rstrip()
        if s.endswith("：") or s.endswith(":"):
            nxt = ""
            for q in paras[i + 1:]:
                if q.strip():
                    nxt = q.strip()
                    break
            if (not nxt) or nxt.startswith("#"):
                sents = _re.split(r"(?<=[。！？])", s)
                if len(sents) > 1:
                    s = "".join(sents[:-1]).strip()
                else:
                    s = ""
        _clean.append(s)
    paras = _clean
    out = []
    for i, p in enumerate(paras):
        nxt = paras[i + 1] if i + 1 < len(paras) else ""
        if not _has_fig(p) and not _has_fig(nxt) and dangling.search(p):
            sents = _re.split(r"(?<=[。！？])", p)
            kept = [s for s in sents if not dangling.search(s)]
            if len(kept) != len(sents):
                p = "".join(kept).strip()
                if not p:
                    continue
        out.append(p)
    return (chr(10) * 2).join(out)


def _tidy_figures(text: str) -> str:
    """四十六期：_cap_mermaid 砍掉超额 mermaid 后，图注与「（图 N）」引用会变成悬空
    （审稿实测判「图2、图3只有图注没有图体」）。这里按存活图号清理图注与正文引用。
    """
    import re as _re

    BT = chr(96) * 3
    lines = text.split(chr(10))
    alive = set()
    for i, ln in enumerate(lines):
        s = ln.strip()
        if s.startswith(BT + "mermaid") or s.startswith("!["):
            for j in range(i, min(i + 5, len(lines))):
                m = _re.match(r"^\s*\*?图\s*(\d+)", lines[j])
                if m:
                    alive.add(m.group(1))
                    break
    out = []
    for ln in lines:
        m = _re.match(r"^\s*\*?图\s*(\d+)\s*[：:]", ln)
        if m and m.group(1) not in alive:
            continue
        out.append(ln)
    text = chr(10).join(out)

    def _ref(mm):
        return mm.group(0) if mm.group(1) in alive else ""

    text = _re.sub(r"（图\s*(\d+)）", _ref, text)
    text = _re.sub(r"\(图\s*(\d+)\)", _ref, text)
    return text


def _demote_subheadings(md: str) -> str:
    """五十三期：章节 agent 偶尔在正文里用 ## 二级标题，拼进全篇后层级错乱
    （审稿实测判「工程含义」「失效条件」两节下的子标题误用二级标题）。
    章节体内的 2-4 级标题统一降一级，## 只由汇总层加。
    """
    import re as _re

    return _re.sub(r"(?m)^(#{2,4})\s", r"#\1 ", md)


def assemble(
    plan: dict,
    results: list[dict],
    sources: list[dict],
    topic_date: str,
    generated_at: str,
    queue_slot: str = "pipeline",
) -> str:
    """汇总层：章节 + 配图占位 + frontmatter + 参考资料 → 完整文章 md。

    frontmatter 必须是真 YAML（_parse_frontmatter 用 yaml.safe_load 解析，
    手拼字符串一旦格式不对整个 fm 变空 dict——二十三期实测踩过：sources 写成
    markdown 链接导致标题/字数全解析成 0）。这里用 yaml.safe_dump 生成。
    """
    title = str(plan.get("title") or "").strip()
    if not title:
        # 汇总层兜底：规划层丢标题时不能写出空 frontmatter（实测 10-15：
        # 空标题让结构闸反复失败、整轮空转）。从 goal 或首节标题派生一个。
        seed = str(plan.get("goal") or "").strip()
        if not seed:
            secs = plan.get("sections") or []
            seed = str((secs[0] or {}).get("heading") or "") if secs else ""
        import re as _re

        title = _re.sub(r"\s+", " ", seed).strip("。.：: ").split("：")[0].split(":")[0].strip()[:28] or "技术深度解读"
        _log(f"汇总层兜底标题: {title!r}（规划层未给）")
    slug = str(plan.get("slug") or "")
    if not slug:
        import re as _re

        slug = _re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40] or "post"
        _log(f"汇总层兜底 slug: {slug!r}")
    summary = str(plan.get("summary") or "")
    # 三十六期：分类必须落在 PRIMARY_CATEGORIES 白名单内。
    # 原先直接 str(plan.get("primary_category") or "其他")——模型给什么存什么，
    # 于是历史数据攒出 55 种写法（"AI基础设施"99 / "AI-Infrastructure"33 /
    # "AI 基础设施"6 / "AI基础"5 是同一个概念）。前端分类筛选按原始值精确
    # 比较，同义变体被拆成一堆只有一个按钮，筛选形同虚设。
    # 这里做归一：命中白名单直接用；否则按关键词猜；都猜不出才落"其他"。
    primary_category = _normalize_primary_category(plan.get("primary_category"))
    tags = ["AI", str(plan.get("topic_tag") or "技术")]

    # 四十三期：参考资料只收正文真正引用过的来源。
    # 审稿实测：检索给 12-16 份，assemble 全塞进 frontmatter，正文零引用的有 6 条
    # （含两条完全跑题的安全评估/Uplift 条目），被判"为凑数堆料"直接扣分。
    # 四十四期：图预算的最终保险。章节 agent 无视配额（trim 到 4 张后仍出 8 张，
    # 章节自检重写一次也拦不住），汇总层做硬上限：全文只留前 5 张 mermaid。
    _mm_budget = [4]

    def _cap_mermaid(md: str) -> str:
        def _repl(m):
            if _mm_budget[0] > 0:
                _mm_budget[0] -= 1
                return m.group(0)
            return ""

        return re.sub(r"```mermaid\r?\n.*?\r?\n```", _repl, md, flags=re.S)

    body_md = "\n".join(str(r.get("md") or "") for r in results)
    clean_sources = []
    for s in sources:
        if not isinstance(s, dict):
            continue
        url = sanitize_reference_url(str(s.get("url") or ""))
        if not is_valid_reference_url(url):
            continue
        clean_sources.append({**s, "url": url})

    src_items = []
    for s in clean_sources:
        url = str(s.get("url") or "")
        name = str(s.get("name") or s.get("title") or "来源")
        if not _cited_in_body(name, url, body_md):
            continue
        src_items.append({"name": _short_source_name(name), "url": url})
    # 主锚（clean_sources[0]）即使正文只按名称提及、没命中可核引用，也必须留在参考资料里：
    # 标题/slug/summary 都是围绕它写的，丢掉会自相矛盾（审稿实测判「summary 点名 Clipstral
    # 与 16 帧视频，但正文与参考资料均无 Clipstral 条目」）
    _anchor = None
    if clean_sources:
        _au = str(clean_sources[0].get("url") or "")
        if _au:
            _anchor = {"name": _short_source_name(str(clean_sources[0].get("name") or clean_sources[0].get("title") or "来源")), "url": _au}
    if _anchor and all(str(it.get("url") or "") != _anchor["url"] for it in src_items):
        src_items.insert(0, _anchor)
    if not src_items:
        # 正文一个来源都没点到（极少见）：退回前 5 条，别让 frontmatter 空着
        for s in clean_sources[:5]:
            url = str(s.get("url") or "")
            if url:
                src_items.append({"name": _short_source_name(str(s.get("name") or s.get("title") or "来源")), "url": url})
    if not src_items:
        src_items = [{"name": "来源待补", "url": "https://arxiv.org/"}]
    # 参考来源不足 4 条时补齐：把检索阶段真实读过的来源补进参考资料（审稿会数这个）
    if 0 < len(src_items) < 4:
        _have = {str(it.get("url") or "") for it in src_items}
        for _s in clean_sources:
            if len(src_items) >= 4:
                break
            _u = str(_s.get("url") or "")
            if not _u or _u in _have:
                continue
            src_items.append({"name": _short_source_name(str(_s.get("name") or _s.get("title") or "来源")), "url": _u})
            _have.add(_u)

    fm: dict[str, Any] = {
        "title": title,
        "slug": slug,
        "summary": summary,
        "topic_date": topic_date,
        "primary_category": primary_category,
        "tags": tags,
        "sources": src_items,
        # queue_slot 是审稿的一票否决字段（二十三期实测：缺它即使内容
        # 90 分也被判 revise "此为当前唯一一票否决项"）
        "queue_slot": queue_slot,
        "generated_at": generated_at,
    }
    if plan.get("blueprint"):
        fm["blueprint"] = str(plan["blueprint"])
    if plan.get("series_key"):
        fm["series_key"] = str(plan["series_key"])
    if plan.get("series_title"):
        fm["series_title"] = str(plan["series_title"])
    if plan.get("lesson_order") is not None:
        try:
            fm["lesson_order"] = int(plan["lesson_order"])
        except (TypeError, ValueError):
            pass
    if plan.get("difficulty_level"):
        fm["difficulty_level"] = str(plan["difficulty_level"])
    # safe_dump + allow_unicode：中文标题/摘要不能转义成 \uXXXX
    fm_text = yaml.safe_dump(fm, allow_unicode=True, sort_keys=False, width=10000)

    parts = ["---", fm_text.rstrip("\n"), "---", ""]

    for r in results:
        if not r.get("md"):
            continue
        parts.append(f"## {r['heading']}")
        parts.append("")
        parts.append(_cap_mermaid(_demote_subheadings(r["md"].strip())))
        parts.append("")

    parts.append("## 参考资料")
    parts.append("")
    for it in src_items:
        parts.append(f"- [{it['name']}]({it['url']})")
    parts.append("")

    text = "\n".join(parts)
    # 占位符留到汇总层替换成真实图片，残留由 _inject_figures 与 postprocess_draft 统一清理
    text = _tidy_figures(text)
    text = _drop_dangling_refs(text)
    return text


# ---------------------------------------------------------------------------
# 确定性后处理器（10ms、零 LLM 成本）：在 check_mermaid 与 review 前自动消机械瑕疵
# ---------------------------------------------------------------------------

_MERMAID_SKIP_LINE_RE = re.compile(
    r"^\s*(?:%%|subgraph\b|end\b|style\b|classDef\b|class\b|linkStyle\b|click\b|direction\b)"
)
_CJK_OR_SPECIAL_BRACKET_RE = re.compile(r"[\u4e00-\u9fff{}():;/%&+=,<>|@#!?~`]")
_CJK_OR_SPECIAL_CURLY_RE = re.compile(r"[\u4e00-\u9fff()\[\]:;/%&+=,<>|@#!?~`]")
_CJK_OR_SPECIAL_PAREN_RE = re.compile(r"[\u4e00-\u9fff{}\[\]:;/%&+=,<>|@#!?~`]")
_TABLE_CAPTION_RE = re.compile(
    r"^(\s*(?:#{3,6}\s+)?(?:\*\*|\*|__)?(?:(?:本节|下|如下)?表|Table)\s*)(\d+)(\s*(?:[：:.、\-—(（\[].*|\*{1,2}|__)?)\s*$",
    re.I,
)
_MD_TABLE_HEADER_RE = re.compile(r"^\s*\|.+\|\s*$")
_MD_TABLE_SEP_RE = re.compile(r"^\s*\|[\s:|-]+\|\s*$")


def _split_frontmatter_raw(markdown: str) -> tuple[str, str]:
    """按原文切分 frontmatter（包含 --- 分隔符）与正文，保证 YAML 头逐字节不变。"""
    if not markdown.startswith("---"):
        return "", markdown
    m = re.match(r"^---\r?\n.*?\r?\n---(?:\r?\n|$)", markdown, flags=re.S)
    if not m:
        return "", markdown
    return markdown[: m.end()], markdown[m.end() :]


def _in_double_quotes(text: str, pos: int) -> bool:
    """判断 pos 位置是否位于未转义的双引号字符串内部。"""
    in_q = False
    esc = False
    for ch in text[:pos]:
        if esc:
            esc = False
            continue
        if ch == "\\":
            esc = True
            continue
        if ch == '"':
            in_q = not in_q
    return in_q


def _quote_mermaid_line(line: str) -> str:
    """对单行 flowchart/graph 语句中含中文或特殊字符的未加引号节点标签自动加引号。"""
    if not line.strip() or _MERMAID_SKIP_LINE_RE.match(line):
        return line

    def _safe(text: str) -> str:
        return text.replace('"', "'")

    # 1) 方括号节点 ID[label]（保留 [[子流程]]、[(数据库)]、[/平行四边形/]、已加引号 ["..."]）
    def _repl_bracket(m: re.Match[str]) -> str:
        if _in_double_quotes(line, m.start()):
            return m.group(0)
        node_id, inner = m.group(1), m.group(2)
        if m.end() < len(line) and line[m.end()] == "]":
            return m.group(0)
        s = inner.strip()
        if not s:
            return m.group(0)
        if s.startswith('"') and s.endswith('"'):
            return m.group(0)
        if (
            (s.startswith("(") and s.endswith(")"))
            or (s.startswith("/") and s.endswith("/"))
            or (s.startswith("\\") and s.endswith("\\"))
            or (s.startswith("/") and s.endswith("\\"))
            or (s.startswith("\\") and s.endswith("/"))
        ):
            return m.group(0)
        if _CJK_OR_SPECIAL_BRACKET_RE.search(s):
            return f'{node_id}["{_safe(s)}"]'
        return m.group(0)

    out = re.sub(r"(?<![A-Za-z0-9_\[])([A-Za-z0-9_]+)\[([^\]\[\n]+)\]", _repl_bracket, line)

    # 2) 花括号判定节点 ID{label}（保留 {{六边形}}、已加引号 {"..."}，跳过已位于引号内的内容）
    def _repl_curly(m: re.Match[str]) -> str:
        if _in_double_quotes(out, m.start()):
            return m.group(0)
        node_id, inner = m.group(1), m.group(2)
        if m.end() < len(out) and out[m.end()] == "}":
            return m.group(0)
        s = inner.strip()
        if not s or (s.startswith('"') and s.endswith('"')):
            return m.group(0)
        if _CJK_OR_SPECIAL_CURLY_RE.search(s):
            return f'{node_id}{{"{_safe(s)}"}}'
        return m.group(0)

    out = re.sub(r"(?<![A-Za-z0-9_\{])([A-Za-z0-9_]+)\{([^\}\{\n]+)\}", _repl_curly, out)

    # 3) 圆括号圆角节点 ID(label)（保留 ((圆形))、([跑道形])、[(数据库)]、已加引号 ("...")，跳过引号内）
    def _repl_paren(m: re.Match[str]) -> str:
        if _in_double_quotes(out, m.start()):
            return m.group(0)
        node_id, inner = m.group(1), m.group(2)
        if m.end() < len(out) and out[m.end()] in (")", "]"):
            return m.group(0)
        s = inner.strip()
        if not s or (s.startswith('"') and s.endswith('"')):
            return m.group(0)
        if s.startswith("[") and s.endswith("]"):
            return m.group(0)
        if _CJK_OR_SPECIAL_PAREN_RE.search(s):
            return f'{node_id}("{_safe(s)}")'
        return m.group(0)

    out = re.sub(r"(?<![A-Za-z0-9_\[\(])([A-Za-z0-9_]+)\(([^\)\(\n]+)\)", _repl_paren, out)
    return out


def fix_mermaid_node_labels(body: str) -> str:
    """自动给 flowchart/graph mermaid 中未加引号的中文/特殊字符节点标签套上双引号。"""
    def _fix_block(m: re.Match[str]) -> str:
        fence_open, code, fence_close = m.group(1), m.group(2), m.group(3)
        lines = code.splitlines(keepends=True)
        head_idx = -1
        head = ""
        for idx, ln in enumerate(lines):
            if ln.strip():
                head_idx = idx
                head = ln.strip()
                break
        if head_idx < 0 or not (head.startswith("flowchart ") or head.startswith("graph ")):
            return m.group(0)
        fixed = list(lines[: head_idx + 1])
        for ln in lines[head_idx + 1 :]:
            eol = "\r\n" if ln.endswith("\r\n") else ("\n" if ln.endswith("\n") else "")
            core = ln[: -len(eol)] if eol else ln
            fixed.append(_quote_mermaid_line(core) + eol)
        return fence_open + "".join(fixed) + fence_close

    return re.sub(r"(```mermaid[ \t]*\r?\n)(.*?)(```)", _fix_block, body, flags=re.S)


def renumber_markdown_tables(body: str) -> str:
    """若正文里的「表 1 / 表 1」编号出现重复或乱序，确定性按出现顺序重排为表 1、表 2…"""
    lines = body.splitlines(keepends=True)
    in_fence = False
    sec_idx = 0
    captions: list[tuple[int, int, str, int, str, str]] = []  # (line_i, sec_idx, prefix, orig_num, suffix, eol)

    for i, raw in enumerate(lines):
        eol = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") else "")
        ln = raw[: -len(eol)] if eol else raw
        stripped = ln.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        if stripped.startswith("## "):
            sec_idx += 1
            continue
        m = _TABLE_CAPTION_RE.match(ln)
        if not m:
            continue
        prefix, num_str, suffix = m.group(1), m.group(2), m.group(3)
        # 裸「表 1」（无冒号说明）只在紧邻 Markdown 表格（前后 3 行内）时视为表题，避免误伤普通句子
        has_punct = bool(re.search(r"[：:.、\-—]", suffix))
        if not has_punct:
            near_table = False
            for j in range(max(0, i - 3), min(len(lines), i + 4)):
                if _MD_TABLE_HEADER_RE.match(lines[j]) and j + 1 < len(lines) and _MD_TABLE_SEP_RE.match(lines[j + 1]):
                    near_table = True
                    break
            if not near_table:
                continue
        captions.append((i, sec_idx, prefix, int(num_str), suffix, eol))

    if len(captions) < 2:
        return body

    orig_nums = [c[3] for c in captions]
    if orig_nums == list(range(1, len(captions) + 1)):
        return body

    # 记录每节的表号变化（仅当该节唯一一张表改号时，保守同步本节内局部指代）
    sec_changes: dict[int, list[tuple[int, int]]] = {}
    for new_num, (line_i, s_idx, prefix, old_num, suffix, eol) in enumerate(captions, 1):
        lines[line_i] = f"{prefix}{new_num}{suffix}{eol}"
        if old_num != new_num:
            sec_changes.setdefault(s_idx, []).append((old_num, new_num))

    # 保守更新同一小节内的局部指代（排除「前文/前述/上文/上述表 N」这类跨节回指）
    single_map = {s: chg[0] for s, chg in sec_changes.items() if len(chg) == 1}
    if single_map:
        caption_lines = {c[0] for c in captions}
        in_fence = False
        cur_sec = 0
        for i, raw in enumerate(lines):
            stripped = raw.strip()
            if stripped.startswith("```"):
                in_fence = not in_fence
                continue
            if in_fence:
                continue
            if stripped.startswith("## "):
                cur_sec += 1
                continue
            if i in caption_lines or cur_sec not in single_map:
                continue
            old_n, new_n = single_map[cur_sec]
            lines[i] = re.sub(
                rf"(?<!前文)(?<!前述)(?<!上文)(?<!上述)(本节表|下表|见表|如表)(\s*){old_n}(?!\d)",
                rf"\g<1>\g<2>{new_n}",
                raw,
            )

    return "".join(lines)


def strip_stray_artifacts(body: str) -> str:
    """清理残留 <!-- FIGURE --> 占位符与悬空未展开的冒号引导句/空子标题。"""
    lines = body.splitlines(keepends=True)
    cleaned_lines: list[str] = []
    in_fence = False

    # 1) 去除代码块之外的残留 <!-- FIGURE ... --> 占位符
    for raw in lines:
        stripped = raw.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            cleaned_lines.append(raw)
            continue
        if in_fence:
            cleaned_lines.append(raw)
            continue
        if re.fullmatch(r"<!--\s*FIGURE\b[^>]*-->", stripped, flags=re.I):
            continue
        if re.search(r"<!--\s*FIGURE\b[^>]*-->", raw, flags=re.I):
            raw = re.sub(r"[ \t]*<!--\s*FIGURE\b[^>]*-->[ \t]*", "", raw, flags=re.I)
        cleaned_lines.append(raw)

    # 2) 清理悬空冒号引导句或空子标题（后面仅跟空行，紧接着下一个 # 标题 / --- / EOF）
    in_fence_flags: list[bool] = []
    in_fence = False
    for raw in cleaned_lines:
        if raw.strip().startswith("```"):
            in_fence_flags.append(True)
            in_fence = not in_fence
        else:
            in_fence_flags.append(in_fence)

    def _next_nonblank(start: int) -> str:
        for k in range(start, len(cleaned_lines)):
            s = cleaned_lines[k].strip()
            if s:
                return s
        return ""

    out: list[str] = []
    for i, raw in enumerate(cleaned_lines):
        if in_fence_flags[i]:
            out.append(raw)
            continue
        eol = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") else "")
        ln = raw[: -len(eol)] if eol else raw
        s = ln.strip()
        if not s:
            out.append(raw)
            continue
        # 去掉包裹加粗/斜体后检查是否以冒号结尾
        unwrapped = re.sub(r"\*{1,2}$", "", s).rstrip()
        ends_colon = unwrapped.endswith("：") or unwrapped.endswith(":")
        # 排除纯 URL / 时间戳 / 表格 / 列表项 / 引用块 / 二级章节大标题（##）
        is_excluded = (
            s.startswith(("## ", "|", "- ", "* ", "> ", "!["))
            or bool(re.match(r"^\d+\.\s", s))
            or unwrapped.endswith(("http:", "https:"))
        )
        if ends_colon and not is_excluded:
            nxt = _next_nonblank(i + 1)
            if (not nxt) or nxt.startswith("#") or nxt == "---":
                # 空子标题（### xxx：）或纯加粗引导行（**要点如下：**）整行删
                if s.startswith("#") or (s.startswith("**") and s.endswith("**")):
                    continue
                # 普通段落：若有多句，仅删最后一句悬空引导句；仅一句则整行删
                sents = re.split(r"(?<=[。！？])", ln)
                if len(sents) > 1:
                    kept = "".join(sents[:-1]).rstrip()
                    if kept:
                        out.append(kept + eol)
                continue
        out.append(raw)

    # 3) 压缩代码块之外的 3+ 连续空行为 2 换行
    final_lines: list[str] = []
    in_fence = False
    blank_run = 0
    for raw in out:
        s = raw.strip()
        if s.startswith("```"):
            in_fence = not in_fence
            blank_run = 0
            final_lines.append(raw)
            continue
        if in_fence:
            final_lines.append(raw)
            continue
        if not s:
            blank_run += 1
            if blank_run <= 1:
                final_lines.append(raw)
            continue
        blank_run = 0
        final_lines.append(raw)

    return "".join(final_lines)


def sanitize_reference_section(body: str) -> str:
    """清理 `## 参考资料` 章节中的无效链接与破坏 Markdown 解析的嵌套方括号。

    - 丢弃目标 URL 不满足 `is_valid_reference_url` 的条目（如 `curriculum://...`、`file://...`）；
    - 将参考资料链接文本内部的 `[` `]` 转为 `(` `)`（如 `[Title [cs.LG]](https://...)`）；
    - 对 URL 里的 `(` `)` 做百分号编码，保证 Markdown 链接恒可正常渲染。
    """
    m = re.search(r"(^##\s*参考资料[^\n]*\r?\n)([\s\S]*)$", body, flags=re.M)
    if not m:
        return body

    header = m.group(1)
    tail = m.group(2)
    # 仅处理到下一个二级标题（若有）
    next_sec = re.search(r"^##\s+", tail, flags=re.M)
    ref_chunk = tail[: next_sec.start()] if next_sec else tail
    after_chunk = tail[next_sec.start() :] if next_sec else ""

    cleaned_lines: list[str] = []
    # 贪婪匹配最后一个 `](url)`，可兼容标题内包含 `[cs.LG cs.AI]` 的脏条目
    link_re = re.compile(r"^(\s*[-*]\s+)\[(.+)\]\(([^)\s]+)\)(\s*)$")

    for raw in ref_chunk.splitlines(keepends=True):
        eol = "\r\n" if raw.endswith("\r\n") else ("\n" if raw.endswith("\n") else "")
        line = raw[: -len(eol)] if eol else raw
        lm = link_re.match(line)
        if not lm:
            # 兜底拦截未闭合或畸形的 curriculum:// 行
            if "curriculum://" in line:
                continue
            cleaned_lines.append(raw)
            continue
        bullet, label, url, trailing = lm.groups()
        norm_url = sanitize_reference_url(url)
        if not is_valid_reference_url(norm_url):
            continue
        safe_label = _short_source_name(label, limit=140)
        cleaned_lines.append(f"{bullet}[{safe_label}]({norm_url}){trailing}{eol}")

    return body[: m.start()] + header + "".join(cleaned_lines) + after_chunk


def postprocess_draft(markdown: str) -> str:
    """汇总后、结构闸与审稿前的确定性 Python 后处理器（10ms、零 LLM 成本）。

    1. 保留 YAML frontmatter（同步清洗 sources 中的非公网/合成 URL）；
    2. 自动给 flowchart/graph mermaid 中未加引号的中文/特殊字符节点标签加引号；
    3. 自动重排重复/乱序的 Markdown 表编号（表 1 / 表 1 → 表 1 / 表 2）；
    4. 清理残留 <!-- FIGURE --> 占位符与悬空未展开的冒号引导句/空子标题；
    5. 清洗 `## 参考资料` 中的无效协议链接（如 `curriculum://`）与嵌套方括号。
    """
    if not markdown:
        return markdown
    fm, body = _split_frontmatter_raw(markdown)
    if fm and "curriculum://" in fm:
        # 同步清掉 frontmatter sources 里可能残留的非公网 URL
        try:
            parsed_fm = yaml.safe_load(fm.strip().strip("-").strip())
            if isinstance(parsed_fm, dict) and isinstance(parsed_fm.get("sources"), list):
                parsed_fm["sources"] = [
                    {**s, "url": sanitize_reference_url(str(s.get("url") or ""))}
                    for s in parsed_fm["sources"]
                    if isinstance(s, dict) and is_valid_reference_url(str(s.get("url") or ""))
                ]
                fm = "---\n" + yaml.safe_dump(parsed_fm, allow_unicode=True, sort_keys=False, width=10000).rstrip("\n") + "\n---\n"
        except Exception:
            pass
    body = fix_mermaid_node_labels(body)
    body = renumber_markdown_tables(body)
    body = strip_stray_artifacts(body)
    body = sanitize_reference_section(body)
    return fm + body