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

from .graph import _extract_json, _llm, _log, ainvoke_llm_guarded, RUN_CTX
from .lock_and_queue import is_strict_reference_url, sanitize_reference_url_strict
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
from .writer import (
    build_evidence_pack,
    check_title_duplicate,
    is_authentic_svg_spec,
    is_valid_reference_url,
    normalize_primary_category,
    resolve_length_budget,
)

BULK_MIN_CHARS = 4500
BULK_TARGET_CHARS = 5400
TOOL_MIN_CHARS = 3600
TOOL_TARGET_CHARS = 4500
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

BULK_PLAN_PROMPT = """你是《千禧 DevLog》v3 反水文技术主编。根据给定一手技术资料（含正文、公式与实验表）与指定叙事蓝图，先完成【Gate 0 价值复核】，再产出精炼高密度的写作计划（JSON）。

# Gate 0 选题含金量门禁（仅对前沿选题生效）
- 若输入材料本质是：纯融资/估值新闻、产品发布公关稿、无机制说明的跑分口水战、或缺乏通用 AI 算法/系统创新的套壳水文，请直接输出：
  {"worth_writing": false, "skip_reason": "一句话说明为何是空壳选题"}
- 只有当材料包含可拆解的真实技术机制、架构设计、训练/推理算法、协议或可核验实验数据时，才输出 worth_writing=true 及完整写作计划。

# 硬约束（worth_writing=true 时全部遵守）
1. **标题卫生**：≤ 26 个汉字（硬上限 28 字），单句客观技术陈述；严禁反问句标题党（禁止 `?`/`？`），严禁双冒号冗余结构。
2. slug 用小写 kebab-case（英文，≤44 字符），禁止 auto / placeholder。
3. **动态蓝图、按体裁分层控字数（严禁注水凑字）**：
   - sections **4–7 节**，严格贴合给定 `blueprint` 自然命名标题，严禁套用老式八股标题；
   - **深度论文 / 教学专栏**：各节 `target_chars` 加总 **4800–6000** 汉字（硬底 >= 4500）；
   - **开源工具 / 框架 / 工程动态**：各节 `target_chars` 加总 **4500–5200** 汉字（硬底 >= 3600）；
   - 严禁虚高字数预算，超过 7500 字会被审稿扣分减脂。
4. **结构化硬核资产（宁缺毋滥，绝不造假）**：
   - 至少 **1 节** `figure.kind="table"`（必须是基于一手实验/基准/参数数据的真实对比表）；
   - 至少 **1 节** 真实架构/流程图（优先使用材料里的真实论文原图，或安排 1–2 节 `figure.kind="mermaid"`，`mermaid_draft` 单行且节点标签不带双引号）；
   - 至少 **1 节** 标记 `"needs_code": true`（要求产出真实代码、核心算法伪代码或配置块，语言如 `python`/`typescript`/`rust`/`bash`/`yaml`，不能全是 `mermaid`）；
   - `svg_diagrams` 为**可选项**：**仅当**一手材料提供了真实结构化步骤或实测对比指标时才输出 0–1 张；严禁把 `##` 章节标题或占位文案塞进 `svg_diagrams` 充数！
5. **事实底线**：严禁编造算术或假实验数字；`worked_example` 仅在有一手材料支撑时填写，没材料可留空对象 `{}`；`primary_category` 严格五选一：`AI模型 | AI基础设施 | AI应用 | AI安全 | AI产品`；`topic_tag` 从 `模型发布|推理与部署|多模态|Agent与工具|开源生态|行业与商业|研究论文|安全与对齐|编程实践|其他` 中选一个。

只输出合法 JSON（字符串内不要出现未转义英文双引号）：
{"worth_writing":true,"skip_reason":"","blueprint":"mechanism_anatomy","title":"...","slug":"...","summary":"120字内摘要","goal":"本文要破解的核心技术问题","primary_category":"AI模型","topic_tag":"研究论文","figure_captions":["图1中文图注"],"worked_example":{},"svg_diagrams":[],"related_ids":[],"sections":[{"heading":"自然贴合题材的章节标题","purpose":"...","target_chars":700,"needs_code":false,"key_points":["...","..."],"figure":{"kind":"none","caption":"","mermaid_draft":""}}]}"""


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

    if not url or not is_strict_reference_url(url, allow_internal=False):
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
    """仅保留基于一手材料或教学大纲的真实推演契约，彻底取消空话占位模板。"""
    if isinstance(raw, dict) and any(raw.values()):
        steps = raw.get("step_by_step")
        if isinstance(steps, str):
            steps = [s.strip() for s in re.split(r"[\n;；]+", steps) if s.strip()]
        elif not isinstance(steps, list):
            steps = []
        cleaned_steps = [_clean(x)[:160] for x in steps[:5] if _clean(x)]
        ci = _clean(raw.get("concrete_input"))[:240]
        co = _clean(raw.get("concrete_output"))[:240]
        if ci and cleaned_steps:
            return {
                "scenario": _clean(raw.get("scenario"))[:220] or fallback_title[:120],
                "concrete_input": ci,
                "step_by_step": cleaned_steps,
                "concrete_output": co,
            }
    if fallback_spec and len(fallback_spec.strip()) >= 16:
        return {"scenario": _clean(fallback_spec)[:220]}
    return {}


def _normalize_svg_diagrams(
    raw_diagrams: Any,
    plan: dict[str, Any],
    needed: int = 0,
) -> list[dict[str, Any]]:
    """严格校验规划层产出的 SVG 规格，彻底禁用把 ## 标题或占位文案画成假信息图充数的逻辑。"""
    secs = [s for s in (plan.get("sections") or []) if isinstance(s, dict)]
    sec_headings = [_clean(s.get("heading") or "") for s in secs if _clean(s.get("heading") or "")]
    out: list[dict[str, Any]] = []
    if isinstance(raw_diagrams, list):
        for i, item in enumerate(raw_diagrams):
            if not isinstance(item, dict):
                continue
            kind = _SVG_KIND_ALIASES.get(str(item.get("kind") or "").strip().lower(), "")
            spec = item.get("spec")
            if not kind or not is_authentic_svg_spec(kind, spec, section_headings=sec_headings):
                continue
            name = re.sub(r"[^a-zA-Z0-9_-]", "", str(item.get("name") or f"svg{i + 1}")) or f"svg{i + 1}"
            cap = clean_figure_caption(
                str(item.get("caption") or spec.get("title") or f"核心机制信息图 {i + 1}"),
                max_len=80,
            )
            out.append({"name": name, "kind": kind, "caption": cap, "spec": spec})
            if len(out) >= 2:
                break
    return out


def _ensure_min_target_chars(plan: dict[str, Any], topic: dict[str, Any] | None = None) -> None:
    """按体裁分层规整章节字数预算（深度论文/专栏 2400..4800，工具/动态 1800..3000），杜绝注水虚高。"""
    secs = [s for s in (plan.get("sections") or []) if isinstance(s, dict)]
    if not secs:
        return
    min_chars, target_low, target_high = resolve_length_budget(plan, topic)
    default_target = int((target_low + target_high) // 2)
    total = sum(max(0, int(s.get("target_chars") or 0)) for s in secs)
    if total < min_chars:
        scale = target_low / max(total, 1)
        for idx, s in enumerate(secs):
            base = int(s.get("target_chars") or (380 if idx == 0 else 600))
            floor = 300 if idx == 0 else 450
            s["target_chars"] = max(floor, int(round(base * scale / 50.0) * 50))
        total = sum(int(s.get("target_chars") or 0) for s in secs)
    elif total > target_high:
        scale = target_high / max(total, 1)
        for idx, s in enumerate(secs):
            base = int(s.get("target_chars") or 600)
            floor = 250 if idx == 0 else 350
            s["target_chars"] = max(floor, int(round(base * scale / 50.0) * 50))
        total = sum(int(s.get("target_chars") or 0) for s in secs)
    plan["target_chars"] = int(total or default_target)


def _attach_visuals(plan: dict[str, Any], material: str, is_curriculum: bool) -> None:
    """挂载真实论文原图与已通过真实性校验的 SVG 信息图；宁缺毋滥，绝不造假凑图。"""
    zh_caps = [
        clean_figure_caption(str(c), max_len=90)
        for c in (plan.get("figure_captions") or [])
        if str(c or "").strip()
    ]
    figs = [] if is_curriculum else _parse_figures(material)

    secs = plan.get("sections") or []
    none_slots = [i for i, s in enumerate(secs) if isinstance(s, dict) and str((s.get("figure") or {}).get("kind") or "none") == "none"]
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

    # 仅挂载真实有效的 SVG 规格（绝不为凑数合成假图）
    svg_list = _normalize_svg_diagrams(plan.get("svg_diagrams"), plan, needed=0)
    remaining_slots = [i for i in none_slots if i not in used_slots]

    placed_svgs: list[dict[str, Any]] = []
    unattached_svgs: list[dict[str, Any]] = []
    for k, svg_item in enumerate(svg_list):
        if placed_paper + len(placed_svgs) >= 2:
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

    # 若全篇既无原图也无有效 SVG 且无 mermaid，优先给一个结构章节分配 mermaid 架构图
    has_mermaid = any(isinstance(s, dict) and str((s.get("figure") or {}).get("kind") or "") == "mermaid" for s in secs)
    if placed_paper == 0 and not placed_svgs and not has_mermaid:
        for i in remaining_slots:
            secs[i]["figure"] = {"kind": "mermaid", "caption": str(secs[i].get("heading") or "核心架构流程"), "mermaid_draft": ""}
            break

    # 确保至少 1 节标记 needs_code=True，保证工程/论文文含真实代码/伪代码/配置块
    if secs and not any(isinstance(s, dict) and s.get("needs_code") for s in secs):
        code_idx = min(1, len(secs) - 1)
        if isinstance(secs[code_idx], dict):
            secs[code_idx]["needs_code"] = True

    _log(f"[bulk] 视觉规划完成：论文原图 {placed_paper} 张 + 真实校验 SVG {len(placed_svgs)} 张")


async def plan_from_paper(topic: dict[str, Any], recent_titles: str = "") -> dict[str, Any]:
    """给定 bank 里的选题（frontier 前沿 / curriculum 教学课），读一手全文并产出 v2 写作计划。"""
    source = str(topic.get("source") or "arxiv_list").strip().lower()
    raw_ext = str(topic.get("external_id") or "").strip()
    is_curriculum = source == "curriculum" or raw_ext.startswith("curr:") or bool(topic.get("series_key"))
    is_arxiv = (not is_curriculum) and bool(re.fullmatch(r"\d{4}\.\d{4,5}(?:v\d+)?", raw_ext))
    aid = raw_ext if is_arxiv else ""
    if aid:
        used_ids = RUN_CTX.get("used_arxiv_ids") or set()
        norm_aid = re.sub(r"v\d+$", "", aid)
        if norm_aid in used_ids:
            raise RuntimeError(f"空壳选题: 论文 {norm_aid} 近 30 天已发布，跳过重复选题")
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

    # 完整 30 天 / 300 篇查重窗口（移除旧版 [:2000] 截断）：提取全部标题行给规划层与语义查重
    _recent_title_lines: list[str] = []
    for raw_ln in (recent_titles or "").splitlines():
        s = raw_ln.strip()
        if not s or s.startswith("摘要:"):
            continue
        _recent_title_lines.append(s)

    dedupe = (
        f"近 30 天已发布/在写的全部标题（共 {len(_recent_title_lines)} 篇，严禁撞题——既不能重复相同论文/机制，"
        "措辞与核心关键词也不能高度重叠，撞题请换切入角度重写标题）：\n"
        + "\n".join(_recent_title_lines) + "\n\n"
    ) if _recent_title_lines else ""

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
    plan["primary_category"] = normalize_primary_category(
        plan.get("primary_category") or syllabus.get("primary_category") or ("AI产品" if source == "aihot" else "AI模型"),
        context_text=f"{plan.get('title') or title} {plan.get('summary') or abstract}",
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
            plan["related_refs"] = [
                ref
                for ref in syllabus["related_refs"]
                if isinstance(ref, dict)
                and (
                    not (ref.get("url") or ref.get("path"))
                    or is_strict_reference_url(str(ref.get("url") or ref.get("path") or ""))
                )
            ]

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

    # 标题撞车硬拦截（双轨：SequenceMatcher >= 0.75 OR 关键词 bigram/Jaccard >= 0.50）
    if _recent_title_lines:
        _t0 = str(plan.get("title") or "")
        _is_dup, _dup_score, _dup_hit = check_title_duplicate(_t0, _recent_title_lines)
        if _is_dup:
            try:
                _r2 = await ainvoke_llm_guarded(
                    _llm(temperature=0.7),
                    [
                        HumanMessage(content=(
                            "原标题：" + _t0 + "\n与近 30 天已发布标题「" + str(_dup_hit)[:40] + "」高度重叠（相似度 %.2f）。" % _dup_score
                            + "只输出一个新标题：不超过 24 字，中文客观陈述句，不要问号、不要双冒号、不要序号和引号，具体到本文独特方法或实验结论。"
                        )),
                    ],
                    attempts=2,
                    label="bulk-dedupe-title",
                )
                _nt = str(_r2.content if isinstance(_r2.content, str) else _r2.content).strip().strip(chr(34)).splitlines()[0].strip()
                if _nt and len(_nt) <= 28 and _nt != _t0:
                    _log("[bulk] 标题撞车（%.2f）已改：%s → %s" % (_dup_score, _t0[:18], _nt[:18]))
                    plan["title"] = _nt
            except Exception as _exc:  # noqa: BLE001
                _log("[bulk] 改标题失败: " + str(_exc)[:80])

    secs = plan.get("sections") or []
    if not isinstance(secs, list) or len(secs) < 4:
        raise RuntimeError(f"[bulk] 计划章节数异常: {len(secs) if isinstance(secs, list) else type(secs)}; keys={list(plan.keys())}; head={content[:300]}")
    plan["sections"] = secs

    # Worked Example 契约规范化（无真实材料则留空，不再造假占位模板）
    plan["worked_example"] = _normalize_worked_example(
        plan.get("worked_example"),
        fallback_title=str(plan.get("title") or title),
        fallback_spec=str(syllabus.get("worked_example_spec") or ""),
    )

    plan["_paper_material"] = material
    plan["_paper_arxiv_id"] = aid
    if topic_url and not aid and is_strict_reference_url(topic_url):
        plan["_anchor_url"] = sanitize_reference_url_strict(topic_url)
        plan["_anchor_name"] = title[:80]
    plan["_bulk"] = True
    plan["content_tier"] = "curriculum" if is_curriculum else ("tool" if source in ("aihot", "github_radar") else "paper")

    # 构建结构化一手事实证据包（供分节写作与审稿共享，终结盲写盲审）
    plan["_evidence_pack"] = build_evidence_pack(plan, material)

    # 结构与图表规整（蓝图感知，绝不强插八股标题，表格底线降为 1 杜绝凑表）
    plan = trim_figures(plan, max_mermaid=BULK_MAX_MERMAID)
    plan = normalize_structure(plan)
    plan = ensure_table_quota(plan, minimum=1)
    _ensure_min_target_chars(plan, topic=topic)
    _attach_visuals(plan, material, is_curriculum=is_curriculum)
    return plan

