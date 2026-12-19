"""二十三期 harness：规划层——把"写一篇文章"拆成可执行的工程计划。

千禧的要求（原话）："先确认整体的工作目标、todolist，然后搜索资料确认
选题，确认标题，然后分章节，确认要写多少个章节，每个章节写什么，应该要搞
哪些配图，资料中哪些图片可以直接搬过来用，哪些是需要自己生成 mermaid，
然后再具体去实现每一个章节"。

这一层产出 Plan（纯数据，可落盘可复查），执行层照着它并行写章节：
- 目标确认（读者是谁/要解决什么问题/技术落点）
- todolist（研究/结构/写作/配图/回检的显式步骤）
- 章节大纲（数量由规划定，不是拍脑袋 8 段）
- 配图计划（每张图：论文原图搬 or 自己 mermaid，各有理由）
- 标题（≤28 字硬约束在 prompt 与闸里已经双保险）
"""

from __future__ import annotations

import asyncio
import re
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import tool

from .graph import _extract_json, _llm, _log, ainvoke_llm_guarded
from .paper_tools import fetch_paper as _fetch_paper_impl, search_papers, search_papers_multi


VALID_BLUEPRINTS: tuple[str, ...] = (
    "embodied_walkthrough",
    "beginner_tutorial",
    "framework_engineering",
    "mechanism_anatomy",
    "comparative_teardown",
)

BLUEPRINT_GUIDES: dict[str, dict[str, Any]] = {
    "embodied_walkthrough": {
        "label": "具身智能纯小白直觉与手算走查",
        "rhythm": "生活场景与问题直觉 → 核心物理/机器人概念大白话拆解 → 手算级具体数值与输入输出推演 → 系统架构与感知-规划-控制闭环 → 仿真与真机常见坑 → 实战自检与延伸阅读",
        "closing_heading": "实战自检与延伸阅读",
        "closing_purpose": "用 3 个自检问题检验理解、点明真机落地的核心边界，并自然衔接到下一讲与站内延伸案例",
    },
    "beginner_tutorial": {
        "label": "零门槛系统教学教程",
        "rhythm": "直觉动机与现实痛点 → 手算级具体样例推演（先算再讲公式） → 核心原理解构 → 工程实现与调参要点 → 常见误区与适用边界 → 本讲速查与下步延伸",
        "closing_heading": "本讲速查与实战延伸",
        "closing_purpose": "沉淀一张心智模型速查清单、交代新手最易踩的边界条件，并串联站内实战文章",
    },
    "framework_engineering": {
        "label": "工程框架与系统实现深剖",
        "rhythm": "工程痛点与架构全景 → 核心组件与协议/调度机制 → 真实请求/状态流实例走查 → 性能账本（吞吐/显存/延迟）与横向对比 → 生产踩坑与失效边界 → 工程落地清单",
        "closing_heading": "工程落地清单与取舍边界",
        "closing_purpose": "给出面向生产选型的可执行决策条件、关键监控指标与不适合硬套的场景",
    },
    "mechanism_anatomy": {
        "label": "前沿论文与底层机制解剖",
        "rhythm": "要破解的核心瓶颈 → 关键机制与设计动机 → 具体张量/数值实例走查 → 消融实验与跨源数据对比 → 工程代价与失效条件 → 核心判断与外推边界",
        "closing_heading": "核心判断与工程边界",
        "closing_purpose": "收束全文最值得记住的机制结论、明确哪些结论可迁移到工程实践以及外推红线",
    },
    "comparative_teardown": {
        "label": "多方案横向拆解与选型横评",
        "rhythm": "对比维度与评测口径 → 候选路线核心机制拆解 → 同一输入样例下的分步对照推演 → 多维实测数据与代价对比 → 各路线失效边界与隐藏成本 → 选型决策清单",
        "closing_heading": "选型决策清单与适用边界",
        "closing_purpose": "按业务约束给出清晰路线选择建议，标出评测口径差异与误用风险",
    },
}

_CLOSING_HEADING_RE = re.compile(
    r"结论|总结|展望|收束|边界|清单|延伸|思考|小结|自检|下讲|落地|取舍|决策|避坑|复盘|实践|速查"
)


def select_blueprint(topic: dict[str, Any]) -> str:
    """根据选题来源、教学路线、题材与摘要确定性选择动态叙事蓝图。"""
    if not isinstance(topic, dict):
        return "mechanism_anatomy"

    # 1) 显式指定优先（含 syllabus_json 内置 blueprint）
    explicit = str(topic.get("blueprint") or "").strip()
    if explicit in VALID_BLUEPRINTS:
        return explicit

    syllabus_raw = topic.get("syllabus_json")
    syllabus: dict[str, Any] = {}
    if isinstance(syllabus_raw, dict):
        syllabus = syllabus_raw
    elif isinstance(syllabus_raw, str) and syllabus_raw.strip():
        try:
            import json as _json

            parsed = _json.loads(syllabus_raw)
            if isinstance(parsed, dict):
                syllabus = parsed
        except Exception:
            syllabus = {}

    syl_bp = str(syllabus.get("blueprint") or "").strip()
    if syl_bp in VALID_BLUEPRINTS:
        return syl_bp

    series_key = str(topic.get("series_key") or syllabus.get("series_key") or "").strip().lower()
    difficulty = str(topic.get("difficulty_level") or syllabus.get("difficulty_level") or "").strip().lower()
    source = str(topic.get("source") or "").strip().lower()
    genre = str(topic.get("topic_genre") or syllabus.get("topic_genre") or "").strip()
    text_blob = " ".join(
        str(x or "")
        for x in (
            topic.get("title"),
            topic.get("abstract"),
            genre,
            series_key,
            syllabus.get("learning_goal"),
        )
    ).lower()

    # 2) 具身智能纯小白线或机器人/VLA 题材
    if series_key == "embodied-zero-to-vla" or "具身" in genre or re.search(
        r"\b(embodied|vla|humanoid|sim2real|mujoco|isaac|lerobot|manipulation|locomotion|diffusion policy|action chunking)\b|具身智能|机器人控制|机械臂",
        text_blob,
    ):
        return "embodied_walkthrough"

    # 3) 系统教学课 / 初学者轨道
    if source == "curriculum" or difficulty == "beginner" or bool(series_key):
        if any(k in series_key for k in ("agent", "inference")) and difficulty not in ("beginner", ""):
            return "framework_engineering"
        return "beginner_tutorial"

    # 4) 横向对比 / 评测基准 / 路线选型
    if re.search(
        r"\b(benchmark|survey|comparison|versus|vs\.?|leaderboard|ablation study)\b|横向对比|横评|选型|评测基准|对比分析",
        text_blob,
    ):
        return "comparative_teardown"

    # 5) Agent 工程 / 推理系统 / 开源框架
    if any(k in genre for k in ("Agent", "推理优化", "系统", "框架")) or re.search(
        r"\b(agent|harness|mcp|vllm|sglang|tensorrt|triton|cuda|kernel|serving|framework|runtime|sandbox|tool use|pagedattention|kv cache)\b|智能体框架|推理引擎|部署系统",
        text_blob,
    ):
        return "framework_engineering"

    return "mechanism_anatomy"


@tool
def fetch_paper(arxiv_id_or_url: str) -> str:
    """读一篇 arXiv 论文的 HTML 全文版，返回章节结构与候选配图清单。

    规划层用它读主锚论文：先看章节结构，再决定每节配什么图——论文原图（从
    返回的候选 source_url 里挑）还是自己画 mermaid。返回的 source_url 才是
    合法图片来源，不许编造。
    """
    return _fetch_paper_impl(arxiv_id_or_url)

PLANNER_SYSTEM_PROMPT = """你是《千禧 DevLog》的技术主编，负责在动笔前把一篇文章拆成可执行的写作计划。

读者画像：AI 从业者与深度学习者——他们要技术深度，不要资讯转述。
你的产物是一份 JSON 计划，会驱动后续多个写作 agent 并行执行，所以字段要具体、可执行。

# 输出 JSON 结构（严格，不要任何其他文字）
{
  "goal": "这篇文章要帮读者解决什么问题/理解什么机制（一句话，要具体，不能是'介绍X'这种空话）",
  "todolist": ["步骤1", "步骤2", ...],          // 5-9 条，每条是一个可验证的动作
  "title": "文章标题",                          // ≤28 字，见下方约束
  "slug": "kebab-case-english-slug",            // 从标题生成，全小写连字符
  "summary": "一段摘要（80-120 字）",
  "target_chars": 6000,                          // 本篇目标字数（中文），见下方"字数自定"
  "primary_category": "AI基础设施|AI模型|AI产品|AI应用|AI安全",
                                                 // 五选一，没有"其他"；算法/训练/论文→AI模型，推理/部署/系统→AI基础设施，评测/智能体→AI应用，开源/商业→AI产品，鲁棒/对齐/攻防→AI安全
  "topic_tag": "一个精准的标签（如 推理优化 / 训练技巧 / 安全）",
  "anchor_paper": {
    "arxiv_id": "2501.12345",                    // 主锚论文（必须有）
    "why": "为什么这篇论文值得作为主锚（一句话）"
  },
  "support_papers": ["2502.xxxxx", ...],        // 0-4 篇辅助论文 arXiv ID
  "sections": [                                  // 8-9 节，按阅读顺序（含导语与结论）
    {
      "heading": "章节标题（不含 ## 前缀）",
      "purpose": "这一节要讲清什么（一句话）",
      "target_chars": 900,                       // 本节目标字数（中文）
      "key_points": ["要点1", "要点2"],          // 2-5 条
      "figure": {
        "kind": "paper|mermaid|table|none",            // 搬论文原图 / 自己画 mermaid / Markdown 表格 / 无图
        "source_url": "论文图直链（kind=paper 时必填，来自 fetch_paper 的候选配图）",
        "caption": "图注",
        "mermaid_draft": "kind=mermaid 时给出图型与节点（如 flowchart TD: A[\"注意力计算\"] --> B[\"KV Cache\"]）"
      }
    }
  ]
}

# 硬约束
1. 标题 ≤28 字，禁止"主标题：副标题补充说明"式双段结构，禁止排比修饰堆砌
2. slug 全小写 kebab-case，禁 auto/占位符
3. **字数自定**：先评估这个选题能支撑多少**实打实**的技术内容，再定
   `target_chars`（6000-8500）与各节 target_chars（加总 = target_chars）。
   - 机制/架构/实验数据丰富的论文 → 6500-8000
   - 偏概念或材料较薄的论文 → 5500-6500
   - 宁可定准，也不要虚高：定了 8000 却只能写出 6000 会触发整篇回修
   - **硬底 4500**：无论怎么定，全篇加总不能低于 4500（程序会校验）
   - 各节 target_chars 加总必须等于全篇 target_chars（程序会核对）
4. 配图：每节最多 1 张图；**整篇至少 2 张 mermaid**；论文有可用候选图时**至少 1 节用 paper 原图**；全文图 3-5 张；**整篇至少 2 节 figure.kind=table**（对比/参数/口径这类内容必须做成 Markdown 表格，写成段落清单审稿会扣分）
5. figure.kind=paper 时 source_url 必须来自 fetch_paper 返回的真实候选图（不许编 URL）
6. 内容要能支撑"原理拆解 + 机制对比 + 工程含义"，纯资讯/发布动态不配做主题
7. 最后一节必须是独立的「结论」节（heading 用"结论：…"或"总结与展望"）——
   二十三期实测：三轮审稿全部因"缺少独立结论段落"扣分，必须规划时就定死
8. 结构硬性（四十三期审稿实测）：①「背景与问题」必须独立成节（为什么现在值得看）；
   ②「横向对比」必须独立成节（≥2 个来源并置，不是单篇复述）；
   ③「风险与局限」必须独立成节（失效条件/证据缺口）。这三类若并进导语或夹叙，
   审稿会判"读者按目录找不到"，直接必改
   ④「导语」必须独立成节、放在第一节、150-250 字（交代本文要回答什么、为什么现在值得读）；
   ⑤「影响与意义」必须独立成节，放在「风险与局限」之后、「结论」之前（讲清这套机制对工程与评测的实际影响）；
   章节总数 8-9 节（含导语与结论），别为凑结构把核心拆解压成 1 节
9. 图表预算：全文图 2-4 张、表格 2-3 个（合计 4-6 个，宁少勿多）——规划时就想清楚哪几节真有对比关系，
   其余节明确 figure.kind=none，别让每节都塞图表
   同一机制/流程/结论不重复画图，图与图、表与表内容不得重叠——审稿实测：8 张 mermaid 里 3 张互相重复，直接判超量必改
10. primary_category 必须与正文主题一致：多模态/表征/评测/推理类填「AI模型」，部署与推理优化填「AI基础设施」，
   产品形态填「AI产品」或「AI应用」；只有安全对齐/越狱/投毒主题才填「AI安全」——填错审稿按分类误导扣分

# 工作方法
1. 先看给你的论文全文材料（fetch_paper 输出：章节结构 + 候选配图）
2. 论文原图只在"确实是机制/架构/结果图"时搬（那是最有权威感的部分）
3. 论文没图或图不够表达的地方（自己的理解、跨论文对比、流程拆解）用 mermaid 画
4. 章节划分按"读者认知路径"来：背景 → 机制 → 细节 → 对比 → 工程 → 边界，
   不要机械套固定 8 段，节数由主题复杂度决定
"""


async def plan_article(
    topic_hint: str,
    mode: str,
    track_name: str,
    recent_titles: str,
    lesson_history: str = "",
    used_arxiv_ids: set[str] | None = None,
) -> dict[str, Any]:
    """规划层：检索论文 → 读全文 → 产出可执行写作计划。

    topic_hint: hot 模式=AIHOT 候选池提示；curriculum=知识线名
    used_arxiv_ids: 近 5 天已用过的锚点论文 ID（撞题硬约束）

    二十四期末：**换题重试**。实测 10-17~10-19 连续 4 天空窗——规划层
    连续崩在"工具循环超限"，一天 3 次 cron 全废。原因是死磕同一条线索：
    检索词固定、候选论文固定、模型读同样的论文、同样出不来计划。
    现在改成：单次规划失败 → **换检索词重新检索**再试（最多 3 条不同线索），
    而不是把同一个失败重复两遍就放弃。
    """
    queries = _candidate_queries(topic_hint, track_name)
    last_exc: Exception | None = None
    for qi, query in enumerate(queries):
        try:
            return await _plan_once(
                query=query,
                topic_hint=topic_hint,
                mode=mode,
                track_name=track_name,
                recent_titles=recent_titles,
                lesson_history=lesson_history,
                used_arxiv_ids=used_arxiv_ids,
            )
        except Exception as exc:
            last_exc = exc
            _log(f"规划失败（第 {qi + 1}/{len(queries)} 条线索，query={query!r}）: {exc}")
            if qi + 1 < len(queries):
                _log(f"换检索词重试: {queries[qi + 1]!r}")
                await asyncio.sleep(5)
    raise ValueError(f"规划层连续 {len(queries)} 条线索都失败: {last_exc}")


def _candidate_queries(topic_hint: str, track_name: str) -> list[str]:
    """产出若干条**不同**的检索词，供规划层失败后换题重试。

    关键：每条必须**真的不同**——同一个词换顺序不算数，死磕同一条线索
    只会把同样的失败重复一遍（这正是 10-17~10-19 空窗的机制）。
    """
    primary = _search_query(topic_hint, track_name)
    # 知识线：按"机制 / 系统 / 评测"三个切面各给一条（英文检索词，
    # 中文线索在 arXiv 上几乎搜不到东西）
    facets = {
        "注意力 / KV Cache / 推理加速线": [
            primary,
            "kv cache eviction policy long context serving",
            "attention sparsity approximation speculative decoding",
        ],
        "强化学习与决策基础线": [
            primary,
            "reinforcement learning policy gradient reward shaping",
            "decision making MDP planning exploration",
        ],
        "预训练 / 数据 / scaling law 线": [
            primary,
            "data curation pretraining mixture scaling law",
            "synthetic data language model training efficiency",
        ],
        "后训练 / 微调 / 对齐 / preference learning 线": [
            primary,
            "preference optimization alignment fine-tuning",
            "RLHF reward model process supervision",
        ],
        "模型结构 / MoE / 系统架构线": [
            primary,
            "mixture of experts routing model architecture",
            "transformer attention architecture efficiency",
        ],
    }
    if track_name and track_name in facets:
        out = list(facets[track_name])
    elif track_name:
        # 未知知识线：给两条，保证至少能换一次
        out = [primary, f"{primary} architecture"]
    else:
        # hot 模式：从 AIHOT 线索里换几个切面
        en = re.findall(r"[A-Za-z][A-Za-z0-9\-]{3,}", topic_hint)
        base = " ".join(dict.fromkeys(en[:2]))
        out = [
            primary,
            f"{base} mechanism" if base else primary,
            f"{base} benchmark evaluation" if base else primary,
        ]
    # 去重但保序——**必须真的不同**，重复的线索等于没换题
    seen: set[str] = set()
    uniq: list[str] = []
    for q in out:
        if q and q not in seen:
            seen.add(q)
            uniq.append(q)
    return uniq


async def _plan_once(
    query: str,
    topic_hint: str,
    mode: str,
    track_name: str,
    recent_titles: str,
    lesson_history: str = "",
    used_arxiv_ids: set[str] | None = None,
) -> dict[str, Any]:
    """单条线索的完整规划（检索 → 读全文 → 出计划）。失败由上层换题重试。"""
    # 1) 论文检索（千禧拍板"检索主要要是论文"）：多源兜底
    papers, src_name = search_papers_multi(query, months_back=3, max_results=6)
    _log(f"规划层·论文检索: query={query!r} 源={src_name}")

    # 检索结果里剔掉已写过的论文——从源头减少模型撞题的机会
    if used_arxiv_ids:
        kept, dropped = [], []
        for line in papers.splitlines():
            m = re.search(r"(\d{4}\.\d{4,5})", line)
            if m and re.sub(r"v\d+$", "", m.group(1)) in used_arxiv_ids:
                dropped.append(m.group(1))
            else:
                kept.append(line)
        if dropped:
            _log(f"检索结果剔除已写过的论文: {dropped}")
            papers = "\n".join(kept) or "（本轮检索到的论文近 5 天都写过，请换检索词/等新论文）"

    # 2) 选题：让 LLM 从论文清单里锚定主论文 + 出计划（一次调用完成，减少 token）
    _log("规划层：生成写作计划（目标/todolist/章节/配图）…")
    human = f"""模式: {mode}
主题线索: {topic_hint}
{'知识线: ' + track_name if track_name else ''}

# 近 5 天已发布/在写的主题（严禁撞题——这是硬约束，不是参考）
{recent_titles}

{'已讲过的课（严禁重复）: ' + lesson_history if lesson_history else ''}

论文检索结果:
{papers}

请完成：1) 从上面的论文里锚定 1 篇主锚论文；2) 用 fetch_paper 工具读它的全文
（拿章节结构与候选配图）；3) 输出完整 JSON 计划。

【防撞题】上面的"近 5 天已发布"清单是硬红线：
- 同一篇论文（同一 arXiv ID）已经写过 → 必须换论文
- 不同论文但讲的是同一个机制/同一个技术点（如都讲 KV Cache 驻留策略）→ 必须换角度或换论文
- 标题措辞不同但读者读完会觉得"这不就是前两天那篇吗" → 判定为撞题，换选题
- 判不准时：宁可选一个明显不同的论文，也不要赌"这次角度不同"

注意 fetch_paper 需要你主动调用工具读全文——不要只凭摘要写计划。
读完论文后请务必在剩余轮次里输出 JSON 计划，不要一直读论文。"""

    llm = _llm(temperature=0).bind_tools([fetch_paper], tool_choice="auto")
    msgs: list = [SystemMessage(content=PLANNER_SYSTEM_PROMPT), HumanMessage(content=human)]
    paper_digest = ""
    plan: dict[str, Any] | None = None
    last_err = ""
    # 每轮预算 6 次模型调用：读主锚（1 次调用带工具）+ 最多 2 篇辅助论文，
    # 再留出轮次输出 JSON。二十三期实测：预算给 4 时，模型把 4 轮全花在
    # 读论文上，没有一轮用来吐 JSON → "工具循环超限"，整轮白跑（10-14
    # 09:20 的 hot 任务就是这么死的）。读论文是必要动作，预算必须留出发言轮。
    # 二十四期末：预算加到 8——写作是慢活，超时多留余量；超时不再立即放弃，
    # 而是记下来继续尝试（累计 3 次才判定这轮废了）。
    timed_out = 0
    for _round in range(2):
        for _ in range(8):
            try:
                resp = await ainvoke_llm_guarded(llm, msgs, attempts=1, label="planner")
            except Exception as exc:
                msg = str(exc)
                low = msg.lower()
                if "429" in msg or "rate_limit" in low or "concurrency" in low:
                    _log(f"规划层限流（{msg[:50]}）——15s 后重试")
                    await asyncio.sleep(15)
                    continue
                if "timed out" in low or "timeout" in low:
                    # 超时不立即放弃：写长文/读全文都可能慢，最多容忍 3 次
                    timed_out += 1
                    _log(f"规划层超时（{msg[:60]}）——已累积 {timed_out} 次，20s 后重试")
                    if timed_out >= 3:
                        last_err = f"连续超时 {timed_out} 次"
                        break
                    await asyncio.sleep(20)
                    continue
                raise
            msgs.append(resp)
            if not getattr(resp, "tool_calls", None):
                text = resp.content if isinstance(resp.content, str) else str(resp.content)
                try:
                    plan = _extract_json(text)
                except ValueError as exc:
                    last_err = str(exc)
                    _log(f"规划层 JSON 解析失败（第 {_round + 1} 轮）——重试")
                    # 让模型重来：明确告知上次输出坏了
                    msgs.append(
                        HumanMessage(content=f"上次输出不是合法 JSON（{exc}）。请只输出一个合法 JSON 对象，不要在字符串里用中文引号。")
                    )
                    break
                break
            for tc in resp.tool_calls:
                if tc["name"] == "fetch_paper":
                    out = _fetch_paper_impl(str(tc["args"].get("arxiv_id_or_url") or ""))
                    paper_digest += out[:6000] + "\n\n"
                else:
                    out = "（未知工具）"
                # **必须用 ToolMessage 回应工具调用**（带 tool_call_id）。
                # 二十四期实测的"工具循环超限"根因就在这里：之前错用 HumanMessage
                # 塞工具结果，模型收不到"我的工具调用已被应答"的信号，于是继续
                # 调工具——8 轮预算全耗在读论文上，一轮 JSON 都没吐过。
                # 换成 ToolMessage 后模型立刻进入"输出计划"状态。
                msgs.append(
                    ToolMessage(
                        content=f"[工具结果 {tc['name']}]\n{out[:6000]}",
                        tool_call_id=tc.get("id") or tc.get("tool_call_id") or "",
                        name=tc["name"],
                    )
                )
        if plan is not None:
            break
        # 整轮重来，清掉中间消息；但保留已读到的论文材料——重读是纯粹的浪费，
        # 而且模型很可能又去读同样的论文，再次把预算耗光
        msgs = msgs[:2]
        if paper_digest:
            msgs.append(HumanMessage(content=f"[已读论文材料，无需再读]\n{paper_digest[:8000]}"))
            msgs.append(HumanMessage(content="请基于以上材料直接输出完整 JSON 计划，不要再调用工具。"))

    if plan is None:
        raise ValueError(f"规划层未产出合法计划（{last_err or '工具循环超限'}）")

    plan["_paper_material"] = paper_digest
    plan = ensure_blueprint_visual_and_code_quotas(plan)
    return plan


def _search_query(topic_hint: str, track_name: str) -> str:
    """把中文/混合提示词转成 arXiv 友好的英文检索词（简单规则，不引额外依赖）。

    三十期修：原来的知识线映射表用的名字（"注意力与 KV Cache 机制"等）
    **和 KNOWLEDGE_TRACKS 里的真实名字对不上**，于是 m.get() 全部落空、
    直接 `return track_name`——把中文原样丢给 arXiv 检索。日志里
    `query='注意力 / KV Cache / 推理加速线'` 就是这么来的：中文词在 arXiv
    上几乎搜不到东西，检索质量因此大降（多源兜底也救不回来）。
    """
    # 知识线模式有现成英文关键词表（名字必须与 KNOWLEDGE_TRACKS 一致）
    if track_name:
        m = {
            "注意力 / KV Cache / 推理加速线": "attention mechanism kv cache long context inference",
            "强化学习与决策基础线": "reinforcement learning decision making policy gradient",
            "预训练 / 数据 / scaling law 线": "pretraining data curation scaling law",
            "后训练 / 微调 / 对齐 / preference learning 线": "preference optimization alignment fine-tuning RLHF",
            "模型结构 / MoE / 系统架构线": "mixture of experts transformer architecture model design",
        }
        return m.get(track_name, f"large language model {track_name}")
    # hot 模式：AIHOT 线索是**资讯标题**，里面混着机构名/产品名/泛词——
    # 三十四期实测 `query='Google Research'`（机构名！）召回一堆弱相关论文。
    # 这里过滤掉机构/产品/泛词，只留"研究主题"性质的词。
    import re as _re

    en = _re.findall(r"[A-Za-z][A-Za-z0-9\-]{3,}", topic_hint)
    # 机构名 / 产品名 / 泛词——不是研究主题，arXiv 上按它们检索召回极差
    stop = {
        # 机构与实验室
        "google", "research", "labs", "lab", "microsoft", "openai", "anthropic",
        "meta", "facebook", "nvidia", "amazon", "aws", "apple", "deepmind",
        "hugging", "face", "mistral", "cohere", "xai", "ibm", "intel", "amd",
        "bytedance", "alibaba", "tencent", "baidu", "huawei", "samsung",
        "sony", "nintendo", "netflix", "uber", "stripe", "shopify",
        # 产品名与模型名（arXiv 上不是检索主题）
        "claude", "chatgpt", "gpt", "gemini", "copilot", "cursor", "devin",
        "llama", "mistral", "qwen", "deepseek", "grok", "kimi", "doubao",
        "sora", "midjourney", "dall", "stable", "blackwell", "hopper",
        "tpu", "h100", "a100", "ascend", "cann", "kunlun",
        # 发布词与泛词
        "model", "models", "version", "update", "release", "launch", "introduces",
        "introducing", "announces", "announce", "unveils", "open", "opens",
        "source", "code", "available", "free", "new", "beta", "api", "sdk",
        "app", "apps", "platform", "tool", "tools", "product",
        "ai", "how", "why", "what", "the", "and", "for", "with", "from", "using",
        "via", "that", "this", "its", "are", "was", "has", "have", "can", "will",
        "their", "our", "we", "you", "your", "here", "about", "more", "best",
        "top", "guide", "tips", "2024", "2025", "2026",
    }
    # 模型名带版本号的情况（DeepSeek-V3 / Llama-4 / GPT-4o）：按**词根**过滤，
    # 否则 'DeepSeek-V3' 整串不在 stop 里（stop 存的是 'deepseek'）
    model_roots = ("deepseek", "llama", "gpt", "qwen", "gemini", "claude",
                   "grok", "kimi", "mistral", "chatglm", "ernie", "minimax")
    def _is_stop(w: str) -> bool:
        low = w.lower()
        if low in stop:
            return True
        # 去掉尾部版本号再比（-v3 / -4 / -4o / -v2-beta）
        stem = _re.sub(r"[-.]?(v?\d+(\.\d+)?|beta|alpha|preview|instruct|chat|base|pro|max|mini|ultra)+$", "", low)
        stem = stem.rstrip(".-")
        return bool(stem) and stem in model_roots

    kept = [w for w in dict.fromkeys(en) if not _is_stop(w)]
    if kept:
        return " ".join(kept[:4])
    # 全被过滤掉（线索只有机构名/产品名）→ 用"通用技术词"兜底，
    # 比拿 'Google Research' 去检索强得多
    return "large language model"

# ---------------------------------------------------------------------------
# 计划校验（程序闸：规划不可信就当场打回，不浪费执行层 token）
# ---------------------------------------------------------------------------


def validate_plan(plan: dict[str, Any], used_arxiv_ids: set[str] | None = None) -> list[str]:
    """校验规划产出，返回问题列表（空=可执行）。

    used_arxiv_ids: 近 5 天已用过的锚点论文 ID——同一篇论文写第二遍是
    最硬的撞题（措辞再怎么变，读者读的是同一篇论文），程序判得动就必须判。
    """
    errs: list[str] = []

    title = str(plan.get("title") or "").strip()
    if not title:
        errs.append("缺 title")
    elif len(title) > 28:
        errs.append(f"标题 {len(title)} 字 >28（规划层就要压住，别等写作层）")
    if not re_slug_ok(str(plan.get("slug") or "")):
        errs.append(f"slug 非法: {plan.get('slug')!r}（要 kebab-case，禁 auto）")

    secs = plan.get("sections") or []
    if not isinstance(secs, list) or len(secs) < 4:
        errs.append(f"章节数 {len(secs) if isinstance(secs, list) else 0} <4（内容不够拆）")
    elif len(secs) > 10:
        errs.append(f"章节数 {len(secs)} >10（拆太碎，读起来散）")

    total = 0
    mermaid_n = 0
    table_n = 0
    for i, s in enumerate(secs if isinstance(secs, list) else []):
        if not isinstance(s, dict):
            errs.append(f"第 {i + 1} 节不是对象")
            continue
        if not str(s.get("heading") or "").strip():
            errs.append(f"第 {i + 1} 节缺 heading")
        tc = int(s.get("target_chars") or 0)
        _hd = str(s.get("heading") or "")
        _min_tc = 120 if ("导语" in _hd or "引言" in _hd) else 500
        if tc < _min_tc:
            errs.append(f"第 {i + 1} 节 target_chars={tc} <500（太碎）")
        total += tc
        fig = s.get("figure") or {}
        kind = str(fig.get("kind") or "none")
        if kind == "table":
            table_n += 1
        if kind == "mermaid":
            mermaid_n += 1
        elif kind == "paper":
            if not str(fig.get("source_url") or "").startswith("http"):
                errs.append(f"第 {i + 1} 节 kind=paper 但 source_url 无效（不许编 URL）")
    if table_n < 1:
        errs.append(f"全篇 kind=table 的节只有 {table_n} 个，需至少 1 个（对比/参数/实验数据用 Markdown 表格）")

    if total < 2400:
        errs.append(f"全篇 target_chars 合计 {total} <2400（低于硬底会打回）")

    # 全篇目标 vs 各节加总：规划层自己声明的 target_chars 要与章节加总一致，
    # 否则字数闸按全篇目标判、写作层按章节目标写，两边对不上（二十四期加）
    declared = int(plan.get("target_chars") or 0)
    if declared and total and abs(declared - total) > max(600, declared * 0.15):
        errs.append(
            f"全篇 target_chars={declared} 与各节加总 {total} 不一致（差 {abs(declared - total)}）——请对齐"
        )

    # 结论节必检：二十三期实测三轮审稿全因"缺少独立结论段落"扣分
    if isinstance(secs, list) and secs:
        last_head = str((secs[-1] or {}).get("heading") or "")
        if not re.search(r"结论|总结|展望", last_head):
            errs.append(f"最后一节 {last_head[:20]!r} 不是结论节（需「结论/总结/展望」收尾）")
    if mermaid_n > 4:
        errs.append(f"mermaid 图 {mermaid_n} 张 >4（页面太碎）")

    anchor_id = str((plan.get("anchor_paper") or {}).get("arxiv_id") or "").strip()
    if not anchor_id:
        errs.append("缺 anchor_paper.arxiv_id（必须有主锚论文）")
    elif used_arxiv_ids:
        # 归一化：去掉版本号，只比主号
        norm = re.sub(r"v\d+$", "", anchor_id)
        if norm in used_arxiv_ids:
            errs.append(
                f"撞题：锚点论文 {anchor_id} 近 5 天已写过（同一篇论文不能写两遍，必须换论文）"
            )

    return errs


def re_slug_ok(slug: str) -> bool:
    import re as _re

    return bool(_re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", slug or ""))

def trim_figures(plan: dict[str, Any], max_mermaid: int = 4) -> dict[str, Any]:
    """四十四期：规划层常无视「全文图 3-5 张」，每节都塞 mermaid（实测 8 节 8 图）。

    validate_plan 只把 mermaid>4 记成 errs，而 errs 修一次不成就放行——写作层又按
    「本节最多 1 张」照画，最终稿 8 张图被审稿连判「超量且互相重复」。这里做确定性
    裁剪：按章节顺序保留前 max_mermaid 张 mermaid，其余置 none（paper 原图不参与）。
    """
    secs = plan.get("sections") or []
    if not isinstance(secs, list):
        return plan
    kept = 0
    for s in secs:
        if not isinstance(s, dict):
            continue
        fig = s.get("figure") or {}
        if str(fig.get("kind") or "none") == "mermaid":
            if kept < max_mermaid:
                kept += 1
            else:
                s["figure"] = {"kind": "none", "caption": "", "mermaid_draft": ""}
    return plan



_MERMAID_SEMANTIC_KWS: tuple[str, ...] = (
    "架构", "机理", "机制", "原理", "流程", "数据流", "管道", "流水线", "拓扑",
    "调度", "路由", "状态", "闭环", "组件", "模块", "链路", "系统", "设计",
    "核心", "感知", "规划", "控制", "框架", "模型",
    "architecture", "mechanism", "pipeline", "dataflow", "flow", "routing",
    "topology", "system", "design", "overview", "framework",
)

_TABLE_SEMANTIC_KWS: tuple[str, ...] = (
    "实验", "评测", "消融", "对比", "横评", "横向", "权衡", "代价", "成本",
    "性能", "吞吐", "延迟", "显存", "参数", "口径", "基准", "选型", "指标",
    "边界", "局限", "风险", "取舍",
    "benchmark", "ablation", "comparison", "eval", "tradeoff", "latency",
    "memory", "throughput", "metric",
)

_CODE_SEMANTIC_KWS: tuple[str, ...] = (
    "实现", "算法", "方法", "算子", "内核", "代码", "伪代码", "工程", "部署",
    "配置", "调参", "推演", "走查", "编码", "路由", "调度", "训练", "推理",
    "implementation", "algorithm", "method", "kernel", "triton", "cuda",
    "code", "config", "deployment", "walkthrough",
)

_INTRO_CLOSING_KWS: tuple[str, ...] = (
    "导语", "引言", "背景", "结论", "总结", "展望", "速查", "自检", "延伸", "参考资料", "核心判断", "工程边界",
)

_CODE_DELIVERABLE_RE = re.compile(
    r"代码块|伪代码|配置块|核心代码|算法代码|可运行代码|code\s*block|pseudocode",
    re.I,
)


def _count_kw_hits(text: str, keywords: tuple[str, ...]) -> int:
    low = text.lower()
    return sum(1 for kw in keywords if kw in low)


def _section_has_code_slot(section: dict[str, Any]) -> bool:
    if bool(section.get("needs_code")):
        return True
    if str(section.get("code_deliverable") or "").strip():
        return True
    kps = section.get("key_points")
    if isinstance(kps, list):
        for kp in kps:
            if _CODE_DELIVERABLE_RE.search(str(kp or "")):
                return True
    return False


def ensure_blueprint_visual_and_code_quotas(plan: dict[str, Any]) -> dict[str, Any]:
    """蓝图结构配额强制分配器（纯函数、保留全部字段、严格幂等）。

    在规划产物出口自动审查 `sections` 列表：
    - 全篇 Mermaid 架构/数据流图槽位不足 2 处 → 按架构/机理语义补齐；
    - 全篇对比/消融 GFM 表格槽位不足 2 处 → 按实验/评测/工程权衡语义补齐；
    - 全篇工程实现/伪代码块槽位不足 1 处 → 按方法/算法/工程实现语义补齐。
    已达标的维度不冗余叠加，绝不覆盖已有 paper/diagram/mermaid/table 配图。
    """
    if not isinstance(plan, dict):
        return plan

    out: dict[str, Any] = dict(plan)
    raw_secs = plan.get("sections")
    if not isinstance(raw_secs, list) or not raw_secs:
        return out

    secs: list[Any] = []
    for item in raw_secs:
        if isinstance(item, dict):
            sec_copy = dict(item)
            if isinstance(item.get("figure"), dict):
                sec_copy["figure"] = dict(item["figure"])
            if isinstance(item.get("key_points"), list):
                sec_copy["key_points"] = list(item["key_points"])
            secs.append(sec_copy)
        else:
            secs.append(item)
    out["sections"] = secs

    dict_indices = [i for i, s in enumerate(secs) if isinstance(s, dict)]
    if not dict_indices:
        return out

    def _fig_kind(idx: int) -> str:
        fig = secs[idx].get("figure")
        return str((fig if isinstance(fig, dict) else {}).get("kind") or "none").strip().lower()

    def _sec_text(idx: int) -> str:
        s = secs[idx]
        return f"{s.get('heading') or ''} {s.get('purpose') or ''}"

    def _is_intro_or_closing(idx: int) -> bool:
        hd = str(secs[idx].get("heading") or "").strip()
        return any(k in hd for k in _INTRO_CLOSING_KWS)

    def _append_deliverable_kp(sec: dict[str, Any], directive: str, check_re: str) -> None:
        kps = sec.get("key_points")
        if not isinstance(kps, list):
            kps = []
        if not any(re.search(check_re, str(x or ""), re.I) for x in kps):
            kps.append(directive)
        sec["key_points"] = kps

    def _assign_mermaid(idx: int) -> None:
        sec = secs[idx]
        short_h = str(sec.get("heading") or f"第{idx + 1}节").strip()[:24]
        sec["figure"] = {
            "kind": "mermaid",
            "caption": f"{short_h}架构与数据流图",
            "mermaid_draft": (
                f'flowchart TD: 围绕「{short_h}」绘制核心组件与数据流转，'
                '节点标签含括号/冒号/斜杠/数学符号时必须用双引号包裹如 A["Label (O(N))"]'
            ),
        }
        _append_deliverable_kp(
            sec,
            "交付 1 张 Mermaid 架构/数据流图（节点含括号或符号时强制双引号包裹，厘清核心组件与张量/状态流向）",
            r"mermaid|架构图|数据流图|流程图",
        )

    def _assign_table(idx: int) -> None:
        sec = secs[idx]
        short_h = str(sec.get("heading") or f"第{idx + 1}节").strip()[:24]
        sec["figure"] = {
            "kind": "table",
            "caption": f"{short_h}定量对比与消融表",
            "mermaid_draft": "",
        }
        _append_deliverable_kp(
            sec,
            "交付 1 张 GFM 定量对比/消融表格（严格锚定原始证据包指标，列出基线、核心指标与工程代价）",
            r"表格|对比表|消融表|gfm",
        )

    def _assign_code(idx: int) -> None:
        sec = secs[idx]
        short_h = str(sec.get("heading") or f"第{idx + 1}节").strip()[:24]
        sec["needs_code"] = True
        if not str(sec.get("code_deliverable") or "").strip():
            sec["code_deliverable"] = (
                f"围绕「{short_h}」给出 1 段精炼的核心算法代码、伪代码或工程配置块"
                "（带清晰语言标识如 ```python / ```yaml / ```bash，禁止空壳占位）"
            )
        _append_deliverable_kp(
            sec,
            "交付 1 段核心算法代码/伪代码或工程配置块（标注语言类型，聚焦关键数据结构、核心循环或生产配置）",
            r"代码块|伪代码|配置块|算法代码|核心代码|code\s*block|pseudocode",
        )

    def _pick_none_slot(kind: str) -> int | None:
        free = [i for i in dict_indices if _fig_kind(i) in ("", "none")]
        if not free:
            return None
        if kind == "mermaid":
            free.sort(
                key=lambda i: (
                    1 if _is_intro_or_closing(i) else 0,
                    -(_count_kw_hits(_sec_text(i), _MERMAID_SEMANTIC_KWS) * 2 - _count_kw_hits(_sec_text(i), _TABLE_SEMANTIC_KWS)),
                    -_count_kw_hits(_sec_text(i), _MERMAID_SEMANTIC_KWS),
                    i,
                )
            )
        else:
            free.sort(
                key=lambda i: (
                    1 if _is_intro_or_closing(i) else 0,
                    -(_count_kw_hits(_sec_text(i), _TABLE_SEMANTIC_KWS) * 2 - _count_kw_hits(_sec_text(i), _MERMAID_SEMANTIC_KWS)),
                    -_count_kw_hits(_sec_text(i), _TABLE_SEMANTIC_KWS),
                    i,
                )
            )
        return free[0]

    # 1) 交替按语义补齐 Mermaid (>=2) 与 GFM 表格 (>=2)，避免某一维度抢占另一维度最匹配的章节
    need_mermaid = max(0, 2 - sum(1 for i in dict_indices if _fig_kind(i) == "mermaid"))
    need_table = max(0, 2 - sum(1 for i in dict_indices if _fig_kind(i) == "table"))
    while need_mermaid > 0 or need_table > 0:
        progressed = False
        if need_mermaid > 0:
            slot = _pick_none_slot("mermaid")
            if slot is not None:
                _assign_mermaid(slot)
                need_mermaid -= 1
                progressed = True
        if need_table > 0:
            slot = _pick_none_slot("table")
            if slot is not None:
                _assign_table(slot)
                need_table -= 1
                progressed = True
        if not progressed:
            break

    # 2) 补齐工程实现/伪代码块槽位 (>=1)，与 figure.kind 正交，优先分配给方法/算法/实现节
    have_code = sum(1 for i in dict_indices if _section_has_code_slot(secs[i]))
    if have_code < 1:
        code_cands = list(dict_indices)
        code_cands.sort(
            key=lambda i: (
                1 if _is_intro_or_closing(i) else 0,
                1 if _fig_kind(i) == "table" else 0,
                -(_count_kw_hits(_sec_text(i), _CODE_SEMANTIC_KWS) * 2 + _count_kw_hits(_sec_text(i), _MERMAID_SEMANTIC_KWS)),
                -_count_kw_hits(_sec_text(i), _CODE_SEMANTIC_KWS),
                i,
            )
        )
        _assign_code(code_cands[0])

    return out


def ensure_table_quota(plan: dict[str, Any], minimum: int = 1) -> dict[str, Any]:
    """四十四期：规划层常只给 1 个（甚至 0 个）table 节，结构闸却要求 ≥2 个真表格。

    章节 agent 没被分配 table 就不会自己加，于是每次都在闸上白重写一轮（实测 表格 0/1 失败）。
    这里确定性补齐：优先挑「横向对比/参数/口径/评测/选型」这类天然适合入表的节，不够再按顺序补。
    """
    secs = plan.get("sections") or []
    if not isinstance(secs, list):
        return plan
    have = sum(1 for s in secs if isinstance(s, dict) and str((s.get("figure") or {}).get("kind") or "none") == "table")
    if have >= minimum:
        return plan
    prefer = ("横向对比", "对比", "参数", "口径", "评测", "选型")
    cands = [s for s in secs if isinstance(s, dict) and str((s.get("figure") or {}).get("kind") or "none") == "none"]
    cands.sort(key=lambda s: 0 if any(k in str(s.get("heading") or "") for k in prefer) else 1)
    for s in cands:
        if have >= minimum:
            break
        s["figure"] = {"kind": "table", "caption": str(s.get("heading") or "对比"), "mermaid_draft": ""}
        have += 1
    return plan

def normalize_structure(plan: dict[str, Any]) -> dict[str, Any]:
    """结构规整（蓝图感知）：

    - 当 `plan.get("blueprint")` 已设置（v2 动态叙事蓝图：`embodied_walkthrough` /
      `beginner_tutorial` / `framework_engineering` / `mechanism_anatomy` /
      `comparative_teardown`）时，仅做重名章节去重与首尾闭合兜底，**绝不强插**
      「导语：这篇在回答什么」「风险与局限」「影响与意义」等老式八股标题。
    - 当 `blueprint` 缺失（兼容旧版 regular 模式与历史单测）时，保留既有补齐逻辑。
    """
    secs = plan.get("sections") or []
    if not isinstance(secs, list) or not secs:
        return plan
    # 去重：规划层偶发给出同名章节（实测「实验口径与复现要点」连续出现两次，
    # 写作层两节都写 → 审稿判「整节连续出现两次、内容大面积重叠」）。
    # 同名（冒号前标题相同）的后续节直接丢弃，字数预算并入保留的那节。
    _seen: dict[str, dict] = {}
    _dedup = []
    for _s in secs:
        if not isinstance(_s, dict):
            continue
        _h = str(_s.get("heading") or "").strip()
        _k = _h.split("：", 1)[0].split(":", 1)[0].strip()
        if _k and _k in _seen:
            try:
                _seen[_k]["target_chars"] = int(_seen[_k].get("target_chars") or 0) + int(_s.get("target_chars") or 0)
            except Exception:
                pass
            continue
        if _k:
            _seen[_k] = _s
        _dedup.append(_s)
    if len(_dedup) != len(secs):
        secs = _dedup
        plan["sections"] = secs
    if not secs:
        return plan

    blueprint = str(plan.get("blueprint") or "").strip()
    if blueprint:
        # 动态蓝图模式：只保证首节有干净标题 + 末节有收束/实践/边界闭合，不插老式八股
        if not str((secs[0] or {}).get("heading") or "").strip():
            secs[0]["heading"] = "从一个具体问题出发"
        last_head = str((secs[-1] or {}).get("heading") or "").strip()
        if not _CLOSING_HEADING_RE.search(last_head):
            guide = BLUEPRINT_GUIDES.get(blueprint) or BLUEPRINT_GUIDES["mechanism_anatomy"]
            secs.append({
                "heading": guide["closing_heading"],
                "purpose": guide["closing_purpose"],
                "target_chars": 600,
                "key_points": [
                    "沉淀本篇最值得带走的核心心智模型或工程判断",
                    "指出适用边界、常见失效条件或新手易踩的误区",
                    "自然衔接延伸阅读或下一讲主题",
                ],
                "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
            })
        plan["sections"] = secs
        return ensure_blueprint_visual_and_code_quotas(plan)

    # 兼容旧版 regular 模式（无 blueprint 字段）
    heads = [str((s or {}).get("heading") or "") for s in secs]

    _last_head = heads[-1].split("：", 1)[0].strip()
    if not any(k in _last_head for k in ("结论", "总结", "展望")):
        # 四十五期：末节是「风险与局限」时不再改名（会把风险节讲成结论），补一节真结论
        secs.append({
            "heading": "结论：这套结论怎么用、边界在哪",
            "purpose": "收束全文：给出可直接执行的动作、判断条件与不该外推的部分",
            "target_chars": 500,
            "key_points": [
                "一句话结论：最值得记住的判断",
                "按场景给动作：什么情况下该采用/该回避",
                "边界：哪些结论不能外推到别的模型或数据集",
            ],
            "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
        })

    if not ("导语" in heads[0] or "引言" in heads[0]):
        secs.insert(0, {
            "heading": "导语：这篇在回答什么",
            "purpose": "用 200 字交代本文要回答的问题、为什么现在值得读，并给出全文可核的关键数字",
            "target_chars": 220,
            "key_points": [
                "本文要回答的核心问题：" + str(plan.get("goal") or plan.get("title") or ""),
                "为什么现在值得读（时间点/争议点/工程痛点）",
                "一句话给出本文的核心判断",
            ],
            "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
        })

    # 四十五期：审稿反复判「缺独立风险与局限」——规划层把它并进结论或边界段。
    # 这里在「影响与意义/结论」之前补一节独立的风险与局限（确定性地补，不靠 prompt）。
    if not any(("风险与局限" in h) or h.strip().startswith("风险") for h in heads):
        _risk_at = len(secs) - 1
        for _i, _s in enumerate(secs):
            _h = str((_s or {}).get("heading") or "")
            if ("影响与意义" in _h) or _h.strip().startswith("影响") or ("结论" in _h) or ("总结" in _h):
                _risk_at = _i
                break
        secs.insert(_risk_at, {
            "heading": "风险与局限：什么条件下这套结论会失效",
            "purpose": "把失效条件、证据缺口、不能外推的部分集中成节，给读者判断依据",
            "target_chars": 600,
            "key_points": ["失效条件（数据规模/模型族/任务类型）", "证据缺口：哪些结论只有间接证据", "工程落地时的额外风险与代价"],
            "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
        })
    # 只认独立成节的"影响与意义/影响"（旧判断用子串，"风险、局限与影响：…"这种
    # 复合标题会把插入逻辑骗过去，审稿仍判缺节）
    if not any(("影响与意义" in h) or h.strip().startswith("影响") for h in heads):
        secs.insert(len(secs) - 1, {
            "heading": "影响与意义：这套机制改变了什么",
            "purpose": "讲清对工程实践、评测口径、后续研究的实际影响，落到可执行动作",
            "target_chars": 700,
            "key_points": [
                "工程上该改什么（选型/参数/流程）",
                "评测口径要警惕什么偏差",
                "哪些结论可以迁移、哪些不能",
            ],
            "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
        })
    return ensure_blueprint_visual_and_code_quotas(plan)
