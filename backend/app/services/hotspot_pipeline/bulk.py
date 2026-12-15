"""高产档与系统教学档规划层（v2）：同时支撑前沿深读（frontier）与一期教学路径（curriculum）。

- 前沿选题（arXiv / HF Daily / GitHub / AIHOT 技术流）：读一手全文 → Gate 0 价值筛除空壳 PR 稿 →
  按 5 套动态蓝图产出 6-8 节反八股计划 + Worked Example 契约 + 论文原图/多型 SVG 信息图；
- 教学选题（source='curriculum' + syllabus_json）：按一期教学大纲产出零门槛渐进教案（具身纯小白线
  强制生活类比 + 手算级推演先行）+ 2 张高可读性 SVG 信息图 + 站内历史好文串联。
"""
from __future__ import annotations

import asyncio
import difflib
import json
import re
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage

from .graph import _extract_json, _llm, _log, ainvoke_llm_guarded
from .paper_tools import clean_figure_caption, extract_paper_links, fetch_paper
from .planner import (
    BLUEPRINT_GUIDES,
    VALID_BLUEPRINTS,
    ensure_table_quota,
    normalize_structure,
    select_blueprint,
    trim_figures,
)
from .prompts import CURRICULUM_PLAN_PROMPT
from .writer import is_valid_reference_url

BULK_MIN_CHARS = 4800
BULK_TARGET_CHARS = 5800
BULK_MAX_MERMAID = 4

_SVG_KIND_ALIASES = {
    "diagram_flow": "diagram_flow",
    "architecture_flow": "diagram_flow",
    "flow": "diagram_flow",
    "diagram_example": "diagram_example",
    "worked_example": "diagram_example",
    "example": "diagram_example",
    "diagram_compare": "diagram_compare",
    "comparison_matrix": "diagram_compare",
    "compare": "diagram_compare",
}

BULK_PLAN_PROMPT = """你是《千禧 DevLog》v2 深度技术主编。根据给定一手技术资料与指定叙事蓝图，先完成【Gate 0 价值复核】，再产出可直接执行的反八股深度写作计划（JSON）。

# Gate 0 选题含金量门禁（仅对前沿选题生效）
- 若输入材料本质是：纯融资/估值新闻、产品发布公关稿、无机制说明的跑分口水战、或缺乏通用 AI 算法/系统创新的行业套壳水文，请直接输出：
  {"worth_writing": false, "skip_reason": "一句话说明为何是空壳选题"}
- 只有当材料包含可拆解的真实技术机制、架构设计、训练/推理算法、协议或可核验工程账本时，才输出 worth_writing=true 及完整写作计划。

# 硬约束（worth_writing=true 时全部遵守）
1. 标题 ≤ 26 个汉字，单句清晰，不要「主标题：副标题」两段式，不要堆修饰词。
2. slug 用小写 kebab-case（英文，≤44 字符），禁止 auto / placeholder。
3. **动态蓝图、破除八股**：
   - sections **6–8 节**，严格贴合给定 `blueprint` 的认知推进节奏自然命名标题，**严禁**套用「导语：这篇在回答什么」「风险与局限：...」「影响与意义：...」这类千篇一律的模板标题。
   - 各节 `target_chars` 加总必须在 **5200–6800** 汉字（硬底 >= 4800，首节可 450–700 字，其余每节 750–1100 字）。
4. **具体实例推演契约（Worked Example，必给）**：
   - 在顶层 `worked_example` 给出一个读者能拿纸笔跟着算的走查样例（`scenario`, `concrete_input`, `step_by_step` 数组, `concrete_output`），包含具体数字、张量维度或状态流。
5. **多型视觉配图（确保每篇 >= 2 张真实信息图 + >= 2 表 + >= 2 Mermaid）**：
   - 每节 `figure.kind` 先只填 `"mermaid"`、`"table"` 或 `"none"`（论文原图和自绘 SVG 由程序自动挂到 `none` 槽位）；
   - 至少 **2 节**为 `table`，至少 **2 节**为 `mermaid`（`mermaid_draft` 必须单行且节点标签不带双引号，写成 `flowchart LR; A[编码器] --> B[解码器]`），至少 **2 节**留为 `none` 供挂图片；
   - 若输入材料有候选原图，请在 `figure_captions` 给出前 2 张图的完整中文自述图注（≤45 字）；
   - 无论有无原图，都必须在 `svg_diagrams` 输出 **1–2 张**确定性自绘 SVG 信息图规格（`kind` 选 `diagram_flow` / `diagram_example` / `diagram_compare`）：
     - `diagram_flow`: `spec` 含 `title`, `subtitle`, `stages: [{name, detail, badge, highlight}]`（4-6 个阶段）, `takeaway`
     - `diagram_example`: `spec` 含 `title`, `subtitle`, `input_box: {label, value}`, `steps: [{title, detail, data_out}]`（3-5 步）, `output_box: {label, value}`
     - `diagram_compare`: `spec` 含 `title`, `subtitle`, `metrics: [...]`, `items: [{name, scores: [数字...], note}]`
6. 事实底线：材料没给的实测数字不要编；`primary_category` 只能是 `AI基础设施 | AI模型 | AI产品 | AI应用 | AI安全` 之一；`topic_tag` 从 `模型发布|推理与部署|多模态|Agent与工具|开源生态|行业与商业|研究论文|安全与对齐|编程实践|其他` 中选一个。

只输出合法 JSON（字符串内不要出现未转义英文双引号）：
{"worth_writing":true,"skip_reason":"","blueprint":"mechanism_anatomy","title":"...","slug":"...","summary":"120字内摘要","goal":"本文要破解的核心技术问题","primary_category":"AI模型","topic_tag":"研究论文","figure_captions":["图1中文图注","图2中文图注"],"worked_example":{"scenario":"...","concrete_input":"...","step_by_step":["步骤1...","步骤2...","步骤3..."],"concrete_output":"..."},"svg_diagrams":[{"name":"svg1","kind":"diagram_flow","caption":"核心机制数据流图","spec":{"title":"...","subtitle":"...","stages":[{"name":"阶段1","detail":"说明","badge":"输入","highlight":false}],"takeaway":"一句话总结"}},{"name":"svg2","kind":"diagram_example","caption":"具体样例分步推演","spec":{"title":"...","subtitle":"...","input_box":{"label":"输入","value":"..."},"steps":[{"title":"步骤1","detail":"...","data_out":"..."}],"output_box":{"label":"输出","value":"..."}}}],"related_ids":[],"sections":[{"heading":"自然贴合题材的章节标题","purpose":"...","target_chars":700,"key_points":["...","..."],"figure":{"kind":"none","caption":"","mermaid_draft":""}}]}"""


def _escape_ctrl_in_strings(text: str) -> str:
    """把 JSON 字符串字面量里的裸换行/制表符转义。

    模型写 mermaid_draft 时常直接换行（A --> B 折成多行），严格 JSON 会解析失败；
    _extract_json 的修复对「字符串内换行」无能为力，所以先就地转义。
    """
    out: list[str] = []
    in_str = False
    esc = False
    for ch in text:
        if in_str:
            if esc:
                out.append(ch)
                esc = False
                continue
            if ch == chr(92):
                out.append(ch)
                esc = True
                continue
            if ch == chr(34):
                in_str = False
                out.append(ch)
                continue
            if ch == chr(10):
                out.append(chr(92) + 'n')
                continue
            if ch == chr(13):
                out.append(chr(92) + 'r')
                continue
            if ch == chr(9):
                out.append(chr(92) + 't')
                continue
            out.append(ch)
            continue
        if ch == chr(34):
            in_str = True
        out.append(ch)
    return ''.join(out)


def _strip_mermaid_draft_fields(text: str) -> str:
    """确定性降级：清空 JSON 中的 mermaid_draft 字符串值并清理尾逗号。

    模型在 mermaid_draft 里写 A["中文"] --> B["中文"] 时未转义双引号，
    会让严格 JSON 解析崩溃；清空 mermaid_draft 即可无损保留其余所有章节计划，
    写作层会按章节 purpose/caption 自行画出合规 mermaid。
    """
    cleaned = re.sub(
        r'("mermaid_draft"\s*:\s*)"(?:.*?)"(?=\s*(?:\}|,\s*"[A-Za-z_][A-Za-z0-9_]*"\s*:))',
        r'\1""',
        text,
        flags=re.S,
    )
    # 兜底清理 JSON 尾逗号（如 },] 或 ",}）
    cleaned = re.sub(r",(\s*[}\]])", r"\1", cleaned)
    return cleaned


def parse_plan_json_with_fallback(raw: str) -> tuple[dict[str, Any], bool]:
    """解析计划 JSON：优先直接解析，失败时剥离 mermaid_draft 字段再解析。

    返回 (plan_dict, used_mermaid_strip_fallback)。
    """
    try:
        return _extract_json(_escape_ctrl_in_strings(raw)), False
    except Exception:
        stripped = _strip_mermaid_draft_fields(raw)
        return _extract_json(_escape_ctrl_in_strings(stripped)), True


FIG_RE = re.compile(r"^- \[score=(\d+)\] (\S+)\s*$\n\s*图注: (.+)$", re.M)


def _parse_figures(material: str) -> list[dict]:
    """从 fetch_paper 的「候选配图」清单里取可用原图（栅格图优先于 svg）。"""
    out = []
    for m in FIG_RE.finditer(material):
        score, url, cap = int(m.group(1)), m.group(2).strip(), clean_figure_caption(m.group(3), max_len=160)
        raster = url.lower().endswith((".png", ".jpg", ".jpeg", ".webp"))
        out.append({"score": score + (3 if raster else 0), "url": url, "caption": cap})
    out.sort(key=lambda x: -x["score"])
    return out


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()


def _parse_syllabus(topic: dict[str, Any]) -> dict[str, Any]:
    """解析 curriculum 选题的 syllabus_json（或按 external_id 查 curriculum_catalog 兜底）。"""
    raw = topic.get("syllabus_json")
    syl: dict[str, Any] = {}
    if isinstance(raw, dict):
        syl = dict(raw)
    elif isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                syl = parsed
        except Exception:
            syl = {}

    ext_id = str(topic.get("external_id") or "").strip()
    if ext_id and (not syl or not syl.get("learning_goal")):
        try:
            from .curriculum_catalog import get_lesson_by_external_id

            cat = get_lesson_by_external_id(ext_id)
            if isinstance(cat, dict):
                merged = dict(cat)
                merged.update({k: v for k, v in syl.items() if v not in (None, "", [], {})})
                syl = merged
        except Exception:
            pass
    return syl


def _fetch_web_article(url: str) -> str:
    """抓取非 arXiv 选题（如 AIHOT 技术流/开源框架/官方博客）的一手原文页面要点与内嵌链接。"""
    import html as _html
    import httpx

    if not url or not url.startswith(("http://", "https://")):
        return ""
    try:
        r = httpx.get(
            url,
            headers={"User-Agent": "qianxi-blog-hotspot-pipeline/1.0"},
            timeout=httpx.Timeout(15.0, connect=6.0),
            follow_redirects=True,
        )
        if r.status_code != 200 or not r.text:
            return ""
        doc = r.text
        links = extract_paper_links(doc, limit=6)
        body = re.sub(r"(?is)<(script|style|nav|footer|header|noscript)[^>]*>.*?</\1>", " ", doc)
        body = re.sub(r"(?s)<[^>]+>", "\n", body)
        body = _html.unescape(body)
        lines = [re.sub(r"\s+", " ", ln).strip() for ln in body.splitlines()]
        kept = [ln for ln in lines if len(ln) >= 24][:120]
        text = "\n".join(kept)[:8500]
        if links:
            text += "\n\n## 原文内嵌链接（代码/模型/论文）\n" + "\n".join(f"- {u}" for u in links)
        return text
    except Exception as exc:  # noqa: BLE001
        _log(f"[bulk] fetch_web 失败 {url[:60]}: {str(exc)[:100]}")
        return ""


def _normalize_worked_example(raw: Any, fallback_title: str, fallback_spec: str = "") -> dict[str, Any]:
    if isinstance(raw, dict) and any(raw.values()):
        steps = raw.get("step_by_step")
        if isinstance(steps, str):
            steps = [s.strip() for s in re.split(r"[\n;；]+", steps) if s.strip()]
        elif not isinstance(steps, list):
            steps = []
        return {
            "scenario": _clean(raw.get("scenario"))[:220] or fallback_title[:120],
            "concrete_input": _clean(raw.get("concrete_input"))[:240],
            "step_by_step": [_clean(x)[:160] for x in steps[:5] if _clean(x)],
            "concrete_output": _clean(raw.get("concrete_output"))[:240],
        }
    return {
        "scenario": fallback_spec[:220] if fallback_spec else f"围绕「{fallback_title[:60]}」构造可手算的最小实例",
        "concrete_input": "给定具体输入维度/参数样本（由写作层按材料补全真实数值）",
        "step_by_step": [
            "步骤 1：将输入编码为内部表征并明确维度变化",
            "步骤 2：执行核心机制计算并记录中间读数",
            "步骤 3：校验输出并对比基线方案的开销差异",
        ],
        "concrete_output": "得到可复现的输出结果与量化收益",
    }


def _normalize_svg_diagrams(
    raw_diagrams: Any,
    plan: dict[str, Any],
    needed: int,
) -> list[dict[str, Any]]:
    """校验并补足确定性 SVG 信息图规格，确保 `paper + svg >= 2`。"""
    out: list[dict[str, Any]] = []
    if isinstance(raw_diagrams, list):
        for i, item in enumerate(raw_diagrams):
            if not isinstance(item, dict):
                continue
            kind = _SVG_KIND_ALIASES.get(str(item.get("kind") or "").strip().lower(), "")
            spec = item.get("spec")
            if not kind or not isinstance(spec, dict) or not spec:
                continue
            name = re.sub(r"[^a-zA-Z0-9_-]", "", str(item.get("name") or f"svg{i + 1}")) or f"svg{i + 1}"
            cap = clean_figure_caption(
                str(item.get("caption") or spec.get("title") or f"核心机制信息图 {i + 1}"),
                max_len=80,
            )
            out.append({"name": name, "kind": kind, "caption": cap, "spec": spec})
            if len(out) >= 2:
                break

    # 若规划层未给出足够 SVG 规格，确定性从 worked_example 与章节大纲合成高可读性规格
    title = _clean(plan.get("title") or "核心机制解析")[:32]
    existing_kinds = {d["kind"] for d in out}
    if len(out) < needed and "diagram_flow" not in existing_kinds:
        secs = [s for s in (plan.get("sections") or []) if isinstance(s, dict)]
        stages = []
        for idx_s, s in enumerate(secs[:5]):
            stages.append({
                "name": _clean(s.get("heading") or f"阶段 {idx_s + 1}")[:18],
                "detail": _clean(s.get("purpose") or (s.get("key_points") or [""])[0])[:44],
                "badge": f"Step {idx_s + 1}",
                "highlight": idx_s in (1, 2),
            })
        if len(stages) >= 3:
            out.append({
                "name": f"svg{len(out) + 1}",
                "kind": "diagram_flow",
                "caption": f"{title}：核心链路与机制流转（自绘架构图）",
                "spec": {
                    "title": f"{title} 核心流程",
                    "subtitle": _clean(plan.get("goal") or "关键模块与数据流转")[:48],
                    "stages": stages,
                    "takeaway": _clean(plan.get("summary") or "按认知顺序贯通原理与工程落地")[:64],
                },
            })
            existing_kinds.add("diagram_flow")

    if len(out) < needed and "diagram_example" not in existing_kinds:
        we = plan.get("worked_example") or {}
        steps_raw = we.get("step_by_step") or []
        steps = []
        for idx_st, st in enumerate(steps_raw[:4]):
            steps.append({
                "title": f"步骤 {idx_st + 1}",
                "detail": _clean(st)[:48],
                "data_out": f"中间状态 #{idx_st + 1}",
            })
        if not steps:
            steps = [
                {"title": "步骤 1：输入表征", "detail": "原始输入转为结构化张量/状态", "data_out": "表征向量"},
                {"title": "步骤 2：核心计算", "detail": "执行关键路由/注意力/策略更新", "data_out": "候选动作/分布"},
                {"title": "步骤 3：输出校验", "detail": "约束解码或物理边界检查", "data_out": "最终输出"},
            ]
        out.append({
            "name": f"svg{len(out) + 1}",
            "kind": "diagram_example",
            "caption": f"{title}：具体实例分步推演图（自绘信息图）",
            "spec": {
                "title": "具体实例分步推演",
                "subtitle": _clean(we.get("scenario") or title)[:48],
                "input_box": {
                    "label": "具体输入",
                    "value": _clean(we.get("concrete_input") or "样例输入数据")[:60],
                },
                "steps": steps,
                "output_box": {
                    "label": "具体输出",
                    "value": _clean(we.get("concrete_output") or "可验证输出结果")[:60],
                },
            },
        })

    return out[:max(2, needed)]


def _ensure_min_target_chars(plan: dict[str, Any]) -> None:
    """若规划层给的章节字数合计低于 BULK_MIN_CHARS，按比例上调至 BULK_TARGET_CHARS。"""
    secs = [s for s in (plan.get("sections") or []) if isinstance(s, dict)]
    if not secs:
        return
    total = sum(max(0, int(s.get("target_chars") or 0)) for s in secs)
    if total < BULK_MIN_CHARS:
        scale = BULK_TARGET_CHARS / max(total, 1)
        for idx, s in enumerate(secs):
            base = int(s.get("target_chars") or (550 if idx == 0 else 800))
            min_floor = 450 if idx == 0 else 720
            s["target_chars"] = max(min_floor, int(round(base * scale / 50.0) * 50))
        total = sum(int(s.get("target_chars") or 0) for s in secs)
    plan["target_chars"] = int(total or BULK_TARGET_CHARS)


def _attach_visuals(plan: dict[str, Any], material: str, is_curriculum: bool) -> None:
    """把论文原图（最多 2 张）+ 自绘 SVG 信息图（1-2 张）挂到章节上，确保每篇 >= 2 张真实图片。"""
    zh_caps = [
        clean_figure_caption(str(c), max_len=90)
        for c in (plan.get("figure_captions") or [])
        if str(c or "").strip()
    ]
    figs = [] if is_curriculum else _parse_figures(material)

    secs = plan.get("sections") or []
    none_slots = [i for i, s in enumerate(secs) if isinstance(s, dict) and str((s.get("figure") or {}).get("kind") or "none") == "none"]
    # 优先把图片挂在正文中间章节（避开最后收束节，若 slot 紧张则全放开）
    if len(none_slots) > 2 and none_slots[-1] == len(secs) - 1:
        none_slots = none_slots[:-1] + [none_slots[-1]]

    placed_paper = 0
    used_slots: set[int] = set()
    for k, idx in enumerate(none_slots[:2]):
        if k >= len(figs):
            break
        cap_final = zh_caps[k] if k < len(zh_caps) and len(zh_caps[k]) >= 6 else figs[k]["caption"]
        secs[idx]["figure"] = {
            "kind": "paper",
            "source_url": figs[k]["url"],
            "caption": cap_final,
            "name": f"fig{k + 1}",
        }
        used_slots.add(idx)
        placed_paper += 1
    plan["_figures"] = figs[:placed_paper]

    # 确保至少 2 张信息图：论文有 2 图则再挂 1 张 SVG（如空间够），有 1 图则挂 1 张 SVG，0 图则挂 2 张 SVG
    svg_needed = max(1, 2 - placed_paper) if placed_paper < 2 else 1
    svg_list = _normalize_svg_diagrams(plan.get("svg_diagrams"), plan, needed=svg_needed)
    remaining_slots = [i for i in none_slots if i not in used_slots]

    placed_svgs: list[dict[str, Any]] = []
    unattached_svgs: list[dict[str, Any]] = []
    for k, svg_item in enumerate(svg_list):
        if placed_paper + len(placed_svgs) >= 3:
            break
        if k < len(remaining_slots):
            idx = remaining_slots[k]
            secs[idx]["figure"] = {
                "kind": svg_item["kind"],
                "name": svg_item["name"],
                "caption": svg_item["caption"],
                "spec": svg_item["spec"],
            }
            used_slots.add(idx)
            placed_svgs.append(svg_item)
        else:
            unattached_svgs.append(svg_item)

    plan["svg_diagrams"] = svg_list
    if unattached_svgs:
        plan["_svg_diagrams_extra"] = unattached_svgs
    if placed_paper + len(placed_svgs) + len(unattached_svgs) < 2:
        plan["_chart_fallback"] = True
    _log(f"[bulk] 视觉规划完成：论文原图 {placed_paper} 张 + 自绘 SVG {len(placed_svgs)} 张（额外备选 {len(unattached_svgs)}）")


async def plan_from_paper(topic: dict[str, Any], recent_titles: str = "") -> dict[str, Any]:
    """给定 bank 里的选题（frontier 前沿 / curriculum 教学课），读一手全文并产出 v2 写作计划。"""
    source = str(topic.get("source") or "arxiv_list").strip().lower()
    raw_ext = str(topic.get("external_id") or "").strip()
    is_curriculum = source == "curriculum" or raw_ext.startswith("curr:") or bool(topic.get("series_key"))
    is_arxiv = (not is_curriculum) and bool(re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", raw_ext))
    aid = raw_ext if is_arxiv else ""
    topic_url = str(topic.get("url") or "").strip()
    title = _clean(topic.get("title"))
    abstract = _clean(topic.get("abstract"))[:2500]
    syllabus = _parse_syllabus(topic) if is_curriculum else {}
    chosen_blueprint = select_blueprint({**topic, **({"syllabus_json": syllabus} if syllabus else {})})
    bp_guide = BLUEPRINT_GUIDES.get(chosen_blueprint) or BLUEPRINT_GUIDES["mechanism_anatomy"]

    material = ""
    if is_curriculum:
        # 教学课：以结构化课程大纲、实例推演规格与站内关联旧文为规划主输入
        syl_lines = [
            f"所属专栏：{syllabus.get('series_title') or topic.get('series_key') or 'AI 系统教学'} ({syllabus.get('series_key') or topic.get('series_key') or ''})",
            f"讲次：第 {syllabus.get('lesson_order') or topic.get('lesson_order') or 1} 讲",
            f"难度级别：{syllabus.get('difficulty_level') or topic.get('difficulty_level') or 'beginner'}",
            f"本讲标题：{syllabus.get('title') or title}",
            f"教学目标：{syllabus.get('learning_goal') or abstract}",
            f"推荐实例推演：{syllabus.get('worked_example_spec') or ''}",
            f"推荐可视化方向：{syllabus.get('visual_spec_hint') or ''}",
            f"推荐检索关键词：{', '.join(syllabus.get('search_queries') or [])}",
        ]
        if syllabus.get("related_refs"):
            syl_lines.append("站内关联历史好文：")
            for ref in (syllabus.get("related_refs") or [])[:6]:
                if isinstance(ref, dict) and ref.get("title"):
                    path = ref.get("url") or ref.get("path") or (f"/hotspots/{ref['id']}" if ref.get("id") else "")
                    syl_lines.append(f"- [{ref['title']}]({path})")
        material = "\n".join(ln for ln in syl_lines if ln.strip())
    elif aid:
        try:
            material = await asyncio.to_thread(fetch_paper, aid)
        except Exception as exc:  # noqa: BLE001
            _log(f"[bulk] fetch_paper 失败 {aid}: {str(exc)[:120]}")
    elif topic_url:
        material = await asyncio.to_thread(_fetch_web_article, topic_url)
        if len(material) < 220:
            # SPA/反爬页自动降级到双擎正文抽取（AnySearch /v1/extract -> DeepSeek /v1/tools/fetch）
            try:
                from .web_search import extract_url_content

                extracted = await extract_url_content(topic_url)
                if extracted and len(extracted) > len(material):
                    material = extracted[:10000]
            except Exception as exc:  # noqa: BLE001
                _log(f"[bulk] extract_url_content 降级失败 {topic_url[:60]}: {str(exc)[:80]}")

    material = str(material or "")[:12000]
    if not is_curriculum:
        # 空壳选题快速熔断：既未抓到有效全文（或仅返回失败/无HTML提示），又缺足够摘要 → 1 秒跳过
        no_fulltext = (
            not material
            or material.startswith(("论文抓取失败", "不是有效的 arXiv", "[无HTML版"))
            or len(material) < 220
        )
        if no_fulltext and len(abstract) < 150:
            raise RuntimeError(f"空壳选题（无有效全文且摘要仅 {len(abstract)} 字，快速跳过）: {raw_ext} {title[:40]}")
        if not material:
            material = f"（未取到全文，仅有摘要）{abstract}"

    dedupe = (
        "近 5 天已发布/在写的标题（不许撞题：不只是不能重复，措辞也要明显不同，"
        "与其中任一条的字面相似度要低于 0.75；撞了就换一个切入角度重写标题）：\n"
        + recent_titles[:2000] + "\n\n"
    ) if recent_titles else ""

    extra_instruction = _clean(topic.get("extra_instruction"))
    extra_block = f"\n【人工附加要求（优先落实）】\n{extra_instruction[:600]}\n\n" if extra_instruction else ""

    blueprint_block = (
        f"指定叙事蓝图: {chosen_blueprint}（{bp_guide['label']}）\n"
        f"建议章节推进节奏（请按内容自然起标题，切勿生搬硬套老式八股标题）：{bp_guide['rhythm']}\n\n"
    )

    if is_curriculum:
        sys_prompt = CURRICULUM_PLAN_PROMPT
        human = (
            blueprint_block
            + dedupe
            + f"【一期教学课大纲】\n{material}\n\n"
            + extra_block
            + "请严格按教学设计硬约束产出完整 JSON 计划。"
        )
    else:
        sys_prompt = BULK_PLAN_PROMPT
        src_header = (
            f"论文 arXiv ID: {aid}\n标题: {title}\n摘要: {abstract}\n\n"
            if aid
            else f"一手来源 ({source}): {topic_url or raw_ext}\n标题: {title}\n摘要与要点: {abstract}\n\n"
        )
        human = (
            src_header
            + blueprint_block
            + dedupe
            + f"一手全文材料（节选，供你先做 Gate 0 含金量复核，再规划章节、实例推演与配图）：\n{material[:9000]}\n\n"
            + extra_block
            + "请按硬约束产出写作计划 JSON。"
        )

    resp = await ainvoke_llm_guarded(
        _llm(temperature=0.2),
        [SystemMessage(content=sys_prompt), HumanMessage(content=human)],
        attempts=4,
        label="bulk-plan",
    )
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    try:
        plan = _extract_json(_escape_ctrl_in_strings(content))
    except Exception as exc_first:  # noqa: BLE001
        _log(f"[bulk] 计划 JSON 解析失败，重问一次: {str(exc_first)[:80]}")
        content2 = ""
        try:
            resp2 = await ainvoke_llm_guarded(
                _llm(temperature=0.0),
                [
                    SystemMessage(content=sys_prompt),
                    HumanMessage(content=human),
                    HumanMessage(
                        content=(
                            "你上一次的输出不是合法 JSON：" + str(exc_first)[:120] + "。"
                            "请重新只输出 JSON，任何字符串内不得出现未转义的双引号；"
                            "mermaid_draft 用 A[节点] --> B[节点] 这种不带引号的写法。"
                        )
                    ),
                ],
                attempts=3,
                label="bulk-plan-retry",
            )
            content2 = resp2.content if isinstance(resp2.content, str) else str(resp2.content)
            plan = _extract_json(_escape_ctrl_in_strings(content2))
        except Exception as exc_second:  # noqa: BLE001
            plan = None  # type: ignore[assignment]
            for label, candidate in (("第2稿", content2), ("第1稿", content)):
                if not candidate:
                    continue
                try:
                    plan, _ = parse_plan_json_with_fallback(candidate)
                    _log(f"[bulk] 计划 JSON 第 3 层降级成功（剥离 {label} mermaid_draft）")
                    break
                except Exception:
                    continue
            if not isinstance(plan, dict):
                raise RuntimeError(f"[bulk] 计划 JSON 解析失败: {str(exc_second)[:160]}") from exc_second

    # Gate 0 价值与反水文拦截（仅对 frontier 生效，worker 会跳过并自动递补同槽位候补题）
    if (not is_curriculum) and plan.get("worth_writing") is False:
        reason = _clean(plan.get("skip_reason") or "缺乏可拆解的实质技术机制")
        raise RuntimeError(f"空壳选题: {reason}")

    # 蓝图字段归一化
    bp = str(plan.get("blueprint") or "").strip()
    plan["blueprint"] = bp if bp in VALID_BLUEPRINTS else chosen_blueprint

    plan.setdefault("title", (syllabus.get("title") or title)[:26])
    default_slug = re.sub(r"[^a-z0-9]+", "-", str(plan.get("title") or title).lower())[:40].strip("-")
    if not default_slug:
        default_slug = f"topic-{re.sub(r'[^a-z0-9]+', '-', raw_ext.lower()).strip('-')[:24] or 'post'}"
    plan.setdefault("slug", default_slug)
    plan.setdefault("summary", (syllabus.get("learning_goal") or abstract)[:200])
    plan.setdefault("goal", syllabus.get("learning_goal") or title)
    plan.setdefault(
        "primary_category",
        syllabus.get("primary_category") or ("AI产品" if source == "aihot" else "AI模型"),
    )
    plan.setdefault("topic_tag", syllabus.get("topic_tag") or ("开源生态" if source == "aihot" else "研究论文"))

    # 教学路径元数据透传
    if is_curriculum:
        plan["_curriculum"] = True
        plan["series_key"] = str(syllabus.get("series_key") or topic.get("series_key") or "").strip()
        plan["series_title"] = str(syllabus.get("series_title") or "").strip()
        if syllabus.get("lesson_order") is not None or topic.get("lesson_order") is not None:
            plan["lesson_order"] = int(
                syllabus.get("lesson_order") if syllabus.get("lesson_order") is not None else topic.get("lesson_order")
            )
        plan["difficulty_level"] = str(syllabus.get("difficulty_level") or topic.get("difficulty_level") or "beginner").strip()
        if syllabus.get("search_queries"):
            plan["_search_queries"] = list(syllabus["search_queries"])
        if syllabus.get("related_refs"):
            plan["related_refs"] = list(syllabus["related_refs"])

    # 合并 related_ids（syllabus + planner 输出）
    merged_rel_ids: list[int] = []
    for src_ids in (syllabus.get("related_ids"), plan.get("related_ids"), topic.get("related_ids")):
        if isinstance(src_ids, list):
            for x in src_ids:
                try:
                    ix = int(x)
                    if ix > 0 and ix not in merged_rel_ids:
                        merged_rel_ids.append(ix)
                except (TypeError, ValueError):
                    continue
    plan["related_ids"] = merged_rel_ids[:8]

    # 标题撞车硬拦截（相似度 >= 0.75 重写；经全局信号量调用）
    _recent = [t.strip() for t in (recent_titles or "").splitlines() if t.strip()]
    if _recent:
        _t0 = str(plan.get("title") or "")
        _worst = max(((difflib.SequenceMatcher(None, _t0, rt).ratio(), rt) for rt in _recent), default=(0.0, ""))
        if _worst[0] >= 0.75:
            try:
                _r2 = await ainvoke_llm_guarded(
                    _llm(temperature=0.7),
                    [
                        HumanMessage(content=(
                            "原标题：" + _t0 + "\n与已发布标题「" + str(_worst[1])[:40] + "」太像（相似度 %.2f）。" % _worst[0]
                            + "只输出一个新标题：不超过 22 字，中文，具体到方法或结论，不要序号、不要书名号、不要引号。"
                        )),
                    ],
                    attempts=2,
                    label="bulk-dedupe-title",
                )
                _nt = str(_r2.content if isinstance(_r2.content, str) else _r2.content).strip().strip(chr(34)).splitlines()[0].strip()
                if _nt and len(_nt) <= 40 and _nt != _t0:
                    _log("[bulk] 标题撞车（%.2f）已改：%s → %s" % (_worst[0], _t0[:18], _nt[:18]))
                    plan["title"] = _nt
            except Exception as _exc:  # noqa: BLE001
                _log("[bulk] 改标题失败: " + str(_exc)[:80])

    secs = plan.get("sections") or []
    if not isinstance(secs, list) or len(secs) < 4:
        raise RuntimeError(f"[bulk] 计划章节数异常: {len(secs) if isinstance(secs, list) else type(secs)}; keys={list(plan.keys())}; head={content[:300]}")
    plan["sections"] = secs

    # Worked Example 契约规范化
    plan["worked_example"] = _normalize_worked_example(
        plan.get("worked_example"),
        fallback_title=str(plan.get("title") or title),
        fallback_spec=str(syllabus.get("worked_example_spec") or ""),
    )

    plan["_paper_material"] = material
    plan["_paper_arxiv_id"] = aid
    if topic_url and not aid and is_valid_reference_url(topic_url):
        plan["_anchor_url"] = topic_url
        plan["_anchor_name"] = title[:80]
    plan["_bulk"] = True

    # 结构与图表规整（蓝图感知，绝不强插八股标题）
    plan = trim_figures(plan, max_mermaid=BULK_MAX_MERMAID)
    plan = normalize_structure(plan)
    plan = ensure_table_quota(plan, minimum=2)
    _ensure_min_target_chars(plan)
    _attach_visuals(plan, material, is_curriculum=is_curriculum)
    return plan

