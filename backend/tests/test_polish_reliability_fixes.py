"""Regression tests for the 5 root causes behind 2026-12-27..29 auto_polish_draft failures."""
from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

import pytest

from app.services.hotspot_pipeline import harness, prompts
from app.workers import hotspot_worker


def test_serializable_plan_never_truncates_invalid_json_and_preserves_evidence_pack():
    huge_plan = {
        "title": "Test Deep Dive",
        "slug": "test-deep-dive",
        "summary": "Summary text",
        "goal": "Goal text",
        "blueprint": "paper_deep_dive",
        "primary_category": "AI模型",
        "topic_tag": "研究论文",
        "series_key": "mech-interpretability",
        "series_title": "机制可解释性",
        "lesson_order": 4,
        "difficulty_level": "intermediate",
        "_bulk": True,
        "_evidence_pack": "实测表1：准确率 95.14%，延迟 12.3ms。" * 400,  # ~8400 chars
        "_paper_material": "RAW_HUGE_HTML" * 10000,
        "_bulk_topic": {
            "id": 999,
            "title": "SAE",
            "abstract": "A" * 5000,
            "syllabus_json": "S" * 5000,
            "series_key": "mech-interpretability",
            "lesson_order": 4,
        },
        "sections": [
            {
                "heading": f"Section {i}",
                "purpose": "Purpose " * 30,
                "target_chars": 900,
                "needs_code": True,
                "key_points": [f"kp-{j}-" + ("x" * 300) for j in range(10)],
            }
            for i in range(15)
        ],
        "_research_sources": [
            {
                "name": f"Source {i}",
                "url": f"https://arxiv.org/abs/2610.{10000 + i}",
                "kind": "paper",
                "facts": ["fact " * 200 for _ in range(8)],
                "raw_body": "RAW" * 5000,
            }
            for i in range(25)
        ],
    }

    raw = hotspot_worker._serializable_plan(huge_plan)
    assert len(raw) <= 24000
    parsed = json.loads(raw)  # Must NEVER raise JSONDecodeError
    assert parsed["series_key"] == "mech-interpretability"
    assert parsed["lesson_order"] == 4
    assert parsed["blueprint"] == "paper_deep_dive"
    assert "_paper_material" not in parsed
    assert "95.14%" in parsed.get("_evidence_pack", "")
    assert len(parsed["_bulk_topic"]["abstract"]) <= 1200


def test_detect_dropped_polish_images_breaks_dedup_deadlock_while_guarding_zero_images():
    orig_with_paper_and_svg = (
        "## 一\n\n"
        "![论文图1](/figures/2026-12/demo/fig1.webp)\n\n"
        "![重复条形图](/figures/2026-12/demo/chart-1.svg)\n"
    )
    # Dropping ALL images is ALWAYS blocked, even with allow_dedup=True
    no_imgs = "## 一\n\n没有图片。\n"
    assert any("删除了原稿全部合法配图" in e for e in harness.detect_dropped_polish_images(orig_with_paper_and_svg, no_imgs))
    assert any(
        "删除了原稿全部合法配图" in e
        for e in harness.detect_dropped_polish_images(orig_with_paper_and_svg, no_imgs, allow_dedup=True)
    )

    # Dropping an auto-generated .svg chart while keeping the real paper figure is allowed cleanly
    kept_paper_only = "## 一\n\n![论文图1](/figures/2026-12/demo/fig1.webp)\n"
    assert harness.detect_dropped_polish_images(orig_with_paper_and_svg, kept_paper_only) == []

    # Dropping a raster paper .webp without allow_dedup is still blocked (backward-compatible)
    kept_svg_only = "## 一\n\n![重复条形图](/figures/2026-12/demo/chart-1.svg)\n"
    assert any("丢失了原稿论文原图" in e for e in harness.detect_dropped_polish_images(orig_with_paper_and_svg, kept_svg_only))

    # When reviewer explicitly asks to dedup/drop a redundant/unverifiable figure (allow_dedup=True)
    # and >=1 valid image still remains, do not deadlock!
    assert harness.detect_dropped_polish_images(orig_with_paper_and_svg, kept_svg_only, allow_dedup=True) == []


def test_polish_loop_passes_evidence_pack_and_returns_best_draft_on_retry():
    captured_prompts: list[str] = []

    class _FakeResp:
        def __init__(self, text: str):
            self.content = text

    sample_draft = (
        "---\n"
        "title: 示例精修测试稿件\n"
        "slug: demo-polish-test\n"
        "summary: 摘要内容\n"
        "primary_category: AI模型\n"
        "sources:\n"
        "- name: Paper A\n"
        "  url: https://arxiv.org/abs/2610.12345\n"
        "---\n\n"
        "## 正文\n\n"
        "![架构图](/figures/2026-12/demo/fig1.webp)\n\n"
        + ("测试正文内容与机制拆解。" * 120)
        + "\n\n## 参考资料\n\n- [Paper A](https://arxiv.org/abs/2610.12345)\n"
    )

    async def _fake_ainvoke(_llm_obj, messages, **_kwargs):
        captured_prompts.append(str(messages[-1].content))
        return _FakeResp(sample_draft)

    scores = iter([83, 81])

    async def _fake_review(_state):
        sc = next(scores)
        return {
            "review_score": sc,
            "review_verdict": "revise",
            "review_notes": f"- 第 {sc} 分审稿意见",
            "topic_tag": "研究论文",
        }

    async def _fake_check_mermaid(st):
        return {"draft_md": st["draft_md"], "mermaid_errors": []}

    plan = {
        "title": "示例精修测试稿件",
        "slug": "demo-polish-test",
        "_evidence_pack": "表1实测：Top-1=95.14%，Latency=12.3ms（唯一真相源）。",
    }

    with (
        patch.object(harness, "_prefetch_related_blog_refs", new=AsyncMock(return_value=None)),
        patch.object(harness, "ainvoke_llm_guarded", new=AsyncMock(side_effect=_fake_ainvoke)),
        patch.object(harness, "_llm", return_value=object()),
        patch.object(harness, "_ensure_min_svg_images", side_effect=lambda d, *a, **kw: (d, [])),
        patch.object(harness, "check_mermaid", new=AsyncMock(side_effect=_fake_check_mermaid)),
        patch.object(harness, "review", new=AsyncMock(side_effect=_fake_review)),
    ):
        res = asyncio.run(
            harness._polish_loop(
                draft_md=sample_draft,
                plan=plan,
                sources=[{"name": "Paper A", "url": "https://arxiv.org/abs/2610.12345"}] * 4,
                instruction="图1 与 Mermaid 重复，请去重并核对数据",
                target_hotspot_id=None,
                publish_at="2026-12-29 10:00:00",
                before_score=80,
                max_rounds=2,
            )
        )

    assert len(captured_prompts) == 2
    assert "Top-1=95.14%" in captured_prompts[0]
    assert "可只删重复项" in captured_prompts[0]
    # Keeps the best clean score (83 > 81) and returns best_draft_md + review_notes for retry carryover
    assert res["after_score"] == 83
    assert res["best_draft_md"]
    assert "83" in res["review_notes"]


def test_prompts_ban_meta_prose_and_calibrate_85_pass_band():
    assert "需回原文核对" in prompts.POLISH_SYSTEM_PROMPT
    assert "笔者推断" in prompts.POLISH_SYSTEM_PROMPT
    assert "严禁中途截断" in prompts.POLISH_SYSTEM_PROMPT
    assert "83-84" in prompts.BULK_REVIEWER_SYSTEM_PROMPT
    assert "85-88" in prompts.BULK_REVIEWER_SYSTEM_PROMPT
    assert prompts.GROK_DEFAULT_MAX_TOKENS >= 24576
    assert prompts.POLISH_MAX_TOKENS >= 32768


def test_truncation_guard_and_reference_recovery_preserve_slimming_and_block_collapse():
    long_sec = "深入分析推理调度延迟与显存带宽瓶颈的关键工程参数与实测机制。" * 160  # ~4800 cn
    full_draft = (
        "---\n"
        "title: 推理引擎内存调度深析\n"
        "slug: inference-mem-sched\n"
        "summary: 摘要\n"
        "primary_category: AI基础设施\n"
        "---\n\n"
        f"## 核心机制\n\n{long_sec}\n\n"
        "## 参考资料\n\n- [ArXiv Paper](https://arxiv.org/abs/2610.55555)\n"
    )

    # 1) Severe truncation (561 cn / 3051 cn << 4800 cn) must be caught
    trunc_561 = "---\ntitle: 推理引擎内存调度深析\n---\n\n## 核心机制\n\n" + ("截断内容测试。" * 80)
    is_t, c_cn, p_cn = harness._is_truncated_polish_output(full_draft, trunc_561)
    assert is_t is True and c_cn < 700 and p_cn >= 4500

    trunc_3051 = "---\ntitle: 推理引擎内存调度深析\n---\n\n## 核心机制\n\n" + ("截断到一半的推理调度文本内容测试。" * 180)
    is_t2, _, _ = harness._is_truncated_polish_output(full_draft, trunc_3051)
    assert is_t2 is True

    # 2) Legitimate slimming of an oversized 10,000-char old draft down to ~5,100 chars must NOT false-trigger
    overlong_draft = "---\ntitle: 超长旧稿\n---\n\n## 核心机制\n\n" + ("超长车轱辘旧文内容需要精简压实。" * 650)
    slimmed_ok = "---\ntitle: 超长旧稿\n---\n\n## 核心机制\n\n" + ("精简压实后的高质量核心技术正文。" * 320)
    is_t3, _, _ = harness._is_truncated_polish_output(overlong_draft, slimmed_ok)
    assert is_t3 is False

    # 3) Tail reference recovery restores missing or empty `## 参考资料`
    no_refs = full_draft.split("## 参考资料")[0].strip()
    restored, flag = harness._restore_missing_references(no_refs, full_draft)
    assert flag is True and "https://arxiv.org/abs/2610.55555" in restored

    empty_refs = no_refs + "\n\n## 参考资料\n- "
    restored2, flag2 = harness._restore_missing_references(empty_refs, full_draft)
    assert flag2 is True and "https://arxiv.org/abs/2610.55555" in restored2

    # Already intact references stay untouched
    untouched, flag3 = harness._restore_missing_references(full_draft, full_draft)
    assert flag3 is False and untouched == full_draft


def test_polish_loop_recovers_from_truncation_via_surgical_section_patch():
    """Simulate deepseek-v4.1-flash:high truncating Round 1 to 600 chars:
    cur_draft MUST NOT be overwritten; Round 2 must switch to surgical section patch and publish cleanly."""
    llm_max_tokens_seen: list[int] = []
    labels_seen: list[str] = []

    class _FakeResp:
        def __init__(self, text: str):
            self.content = text

    sec1_body = "背景动机段落详细梳理了存量系统在长上下文吞吐与显存碎片上的工程瓶颈。" * 80  # ~2400 cn
    sec2_body = "核心架构章节拆解了双队列调度、页表复用以及跨卡通信重叠的实测机制。" * 85  # ~2550 cn
    orig_draft = (
        "---\n"
        "title: 页表复用与调度架构解析\n"
        "slug: paged-sched-demo\n"
        "summary: 摘要内容\n"
        "primary_category: AI基础设施\n"
        "sources:\n"
        "- name: Paper B\n"
        "  url: https://arxiv.org/abs/2610.77777\n"
        "---\n\n"
        f"## 背景动机\n\n![系统图](/figures/2026-12/demo/fig1.webp)\n\n{sec1_body}\n\n"
        f"## 核心架构\n\n{sec2_body}\n\n"
        "## 参考资料\n\n- [Paper B](https://arxiv.org/abs/2610.77777)\n"
    )

    def _fake_llm(temperature: float = 0.0, max_tokens: int = prompts.GROK_DEFAULT_MAX_TOKENS):
        llm_max_tokens_seen.append(max_tokens)
        return object()

    async def _fake_ainvoke(_llm_obj, _messages, **kwargs):
        lbl = str(kwargs.get("label") or "")
        labels_seen.append(lbl)
        if lbl == "polish-r1":
            # Catastrophic truncation (like real live log cn=561, http_refs=0)
            return _FakeResp("---\ntitle: 页表复用与调度架构解析\n---\n\n## 背景动机\n\n" + ("半截输出。" * 150))
        # Round 2 surgical patch returns clean revised section
        return _FakeResp(
            "## 核心架构\n\n"
            + ("手术刀精修后的核心架构章节严格对齐一手实测指标，消除套话并补齐实现细节。" * 75)
        )

    async def _fake_check_mermaid(st):
        return {"draft_md": st["draft_md"], "mermaid_errors": []}

    async def _fake_review(_st):
        return {
            "review_score": 89,
            "review_verdict": "pass",
            "review_notes": "- 达标",
            "review_section_fixes": [],
            "topic_tag": "推理与部署",
        }

    published_drafts: list[str] = []

    async def _fake_publish(st):
        published_drafts.append(str(st["draft_md"]))
        return {"hotspot_id": 9901, "failed_reason": ""}

    plan = {
        "title": "页表复用与调度架构解析",
        "slug": "paged-sched-demo",
        "_evidence_pack": "实测吞吐提升 1.42x，显存碎片率降至 3.8%。",
    }

    with (
        patch.object(harness, "_prefetch_related_blog_refs", new=AsyncMock(return_value=None)),
        patch.object(harness, "_llm", side_effect=_fake_llm),
        patch.object(harness, "ainvoke_llm_guarded", new=AsyncMock(side_effect=_fake_ainvoke)),
        patch.object(harness, "_ensure_min_svg_images", side_effect=lambda d, *a, **kw: (d, [])),
        patch.object(harness, "check_mermaid", new=AsyncMock(side_effect=_fake_check_mermaid)),
        patch.object(harness, "review", new=AsyncMock(side_effect=_fake_review)),
        patch.object(harness, "enqueue", new=AsyncMock(return_value={})),
        patch.object(harness, "publish", new=AsyncMock(side_effect=_fake_publish)),
    ):
        res = asyncio.run(
            harness._polish_loop(
                draft_md=orig_draft,
                plan=plan,
                sources=[{"name": "Paper B", "url": "https://arxiv.org/abs/2610.77777"}] * 4,
                instruction="请修订「核心架构」一节中的指标描述",
                target_hotspot_id=None,
                publish_at="2026-12-29 15:30:00",
                before_score=82,
                max_rounds=3,
            )
        )

    assert res["hotspot_id"] == 9901
    assert res["after_score"] == 89
    assert llm_max_tokens_seen[0] == prompts.POLISH_MAX_TOKENS
    assert any(lbl.startswith("polish-r2-sec") for lbl in labels_seen)
    assert published_drafts
    # Untouched section 1, original figure, and references MUST survive intact!
    assert "背景动机段落详细梳理" in published_drafts[0]
    assert "/figures/2026-12/demo/fig1.webp" in published_drafts[0]
    assert "https://arxiv.org/abs/2610.77777" in published_drafts[0]
    assert "手术刀精修后的核心架构章节" in published_drafts[0]


def test_polish_loop_uses_surgical_section_fixes_from_reviewer():
    """When Round 1 review returns structured `review_section_fixes`, Round 2 MUST surgically rewrite only that section."""
    labels_seen: list[str] = []

    class _FakeResp:
        def __init__(self, text: str):
            self.content = text

    orig_draft = (
        "---\n"
        "title: 稀疏注意力内核拆解\n"
        "slug: sparse-attn-demo\n"
        "summary: 摘要\n"
        "primary_category: AI模型\n"
        "sources:\n"
        "- name: Paper C\n"
        "  url: https://arxiv.org/abs/2610.88888\n"
        "---\n\n"
        "## 问题背景\n\n![图1](/figures/2026-12/demo/fig1.webp)\n\n"
        + ("问题背景原样保留内容用于验证未修改章节零损耗。" * 80)
        + "\n\n## 内核实现\n\n"
        + ("内核实现初稿内容等待审稿点名精修。" * 85)
        + "\n\n## 参考资料\n\n- [Paper C](https://arxiv.org/abs/2610.88888)\n"
    )

    async def _fake_ainvoke(_llm_obj, _messages, **kwargs):
        lbl = str(kwargs.get("label") or "")
        labels_seen.append(lbl)
        if lbl == "polish-r1":
            return _FakeResp(orig_draft)
        return _FakeResp("## 内核实现\n\n" + ("内核实现已完成精确局部重修并消除所有虚构数字。" * 85))

    rev_calls = iter([
        {
            "review_score": 83,
            "review_verdict": "revise",
            "review_notes": "- 内核实现一节需修正延迟指标",
            "review_section_fixes": [{"heading": "内核实现", "issue": "修正未核实延迟数字"}],
            "topic_tag": "推理与部署",
        },
        {
            "review_score": 88,
            "review_verdict": "pass",
            "review_notes": "- 已达标",
            "review_section_fixes": [],
            "topic_tag": "推理与部署",
        },
    ])

    async def _fake_review(_st):
        return next(rev_calls)

    async def _fake_check_mermaid(st):
        return {"draft_md": st["draft_md"], "mermaid_errors": []}

    published: list[str] = []

    async def _fake_publish(st):
        published.append(str(st["draft_md"]))
        return {"hotspot_id": 9902, "failed_reason": ""}

    with (
        patch.object(harness, "_prefetch_related_blog_refs", new=AsyncMock(return_value=None)),
        patch.object(harness, "_llm", return_value=object()),
        patch.object(harness, "ainvoke_llm_guarded", new=AsyncMock(side_effect=_fake_ainvoke)),
        patch.object(harness, "_ensure_min_svg_images", side_effect=lambda d, *a, **kw: (d, [])),
        patch.object(harness, "check_mermaid", new=AsyncMock(side_effect=_fake_check_mermaid)),
        patch.object(harness, "review", new=AsyncMock(side_effect=_fake_review)),
        patch.object(harness, "enqueue", new=AsyncMock(return_value={})),
        patch.object(harness, "publish", new=AsyncMock(side_effect=_fake_publish)),
    ):
        res = asyncio.run(
            harness._polish_loop(
                draft_md=orig_draft,
                plan={"title": "稀疏注意力内核拆解", "slug": "sparse-attn-demo", "_evidence_pack": "实测数据"},
                sources=[{"name": "Paper C", "url": "https://arxiv.org/abs/2610.88888"}] * 4,
                instruction="提升内容准确度",
                target_hotspot_id=None,
                publish_at="2026-12-29 15:30:00",
                before_score=80,
                max_rounds=3,
            )
        )

    assert res["hotspot_id"] == 9902
    assert labels_seen == ["polish-r1", "polish-r2-sec2"]
    assert "问题背景原样保留内容用于验证未修改章节零损耗" in published[0]
    assert "内核实现已完成精确局部重修并消除所有虚构数字" in published[0]


def test_closed_loop_domain_curriculum_disclosure_and_enum_slop_precision():
    from app.services.hotspot_pipeline import quality_gates, writer

    sdl_plan = {
        "title": "自动化闭环实验室 24 轮预算下的批量贝叶斯优化",
        "series_key": "ai-for-science-math",
        "_curriculum": True,
    }
    sdl_body = (
        "## 自动化闭环实验室的样本效率\n\n"
        "自动化闭环实验室通过闭环实验调度、闭环反馈采集与闭环约束更新完成 24 轮材料合成，"
        "本节 96 组配比推演为算例设定，非论文实测，用于演示最后一层代理方差更新与最后一个候选点选取。\n"
    )
    assert writer.detect_slop_issues(sdl_body, plan=sdl_plan, title=sdl_plan["title"]) == []
    assert quality_gates.audit_antislop_signals(sdl_body, plan=sdl_plan)["passed"] is True

    # On a non-closed-loop regular paper, 4x 闭环 and 非论文实测 MUST still be caught
    reg_plan = {"title": "稀疏注意力长上下文加速机制", "_bulk": True}
    reg_errs = writer.detect_slop_issues(sdl_body, plan=reg_plan, title=reg_plan["title"])
    assert any("「闭环」" in e for e in reg_errs)
    assert any("虚构推演算术" in e for e in reg_errs)

    # Normal technical phrases ("最后一层", "最后一个") must NOT trigger AI slop, while leading "最后，" x2 MUST trigger
    normal_last = "模型在最后一层输出隐藏状态，并取最后一个 token 的表征做线性投影。"
    assert writer.detect_slop_issues(normal_last) == []
    cliche_last = "最后，我们总结该架构的收益。\n最后，该方案也存在显存开销。"
    assert any("AI 套话" in e for e in writer.detect_slop_issues(cliche_last))


def test_evidence_pack_prioritizes_abstract_clean_truncation_and_full_series_tag():
    from app.services.hotspot_pipeline import writer

    plan = {
        "title": "RAPID 极速 KV Cache 压缩解析",
        "series_title": "AI for Science 与形式化自动推理",
        "_bulk_topic": {
            "abstract": (
                "RAPID achieves near-full-cache accuracy across LongHealth and RULER 13 tasks "
                "on four models including GLM-4.7-Flash while compressing KV cache by 20x. "
                "Experimental benches combine parallel synthesis with inherently serial characterization."
            ),
        },
    }
    big_table = "| Method | Score |\n| --- | --- |\n" + ("| Baseline | 91.2 |\n" * 12)
    ev = writer.build_evidence_pack(plan, big_table, max_chars=8500)
    assert "LongHealth and RULER 13 tasks" in ev
    assert "GLM-4.7-Flash" in ev
    # Clean truncation must never cut mid-word
    cut = writer._clean_truncate("alpha beta gamma combine parallel synthesis", 21)
    assert not cut.endswith("comb")

    # Series title tag up to 28 chars stays intact (no more 20-char mid-phrase cut!)
    tags = writer.extract_topic_tags({}, plan, {}, title=plan["title"])
    assert "AI for Science 与形式化自动推理" in tags


def test_select_surgical_targets_pinpoints_slop_and_truncation_sections():
    from app.services.hotspot_pipeline import writer

    plan = {
        "_bulk": True,
        "sections": [
            {"heading": "背景动机"},
            {"heading": "核心机制"},
            {"heading": "工程代价"},
            {"heading": "边界与结论"},
        ],
    }
    prev_results = [
        {"md": "背景动机内容正常，没有触发词。"},
        {"md": "这里重复写了三次不只是：不只是快，不只是省显存，不只是易部署。"},
        {"md": "工程代价部分分析吞吐与带宽。"},
        {"md": "边界与结论段落清晰收束。"},
    ]
    targets = writer.select_surgical_targets(
        plan=plan,
        prev_results=prev_results,
        mermaid_errors=["触发反 Slop 词频硬熔断：「不只是」3次(上限<=2)——请删除空洞复用词"],
        is_bulk=True,
    )
    assert targets is not None
    assert list(targets.keys()) == [1]


def test_postprocess_dedupes_internal_links_and_fixes_heading_skips():
    from app.services.hotspot_pipeline import writer

    raw = (
        "---\n"
        "title: 容错存盘与内部链接去重测试\n"
        "---\n\n"
        "## 一、容错机制\n\n"
        "#### 直接跳级小节\n\n"
        "详见[历史文](/hotspots/497)、再看[历史文](/hotspots/497)、三次[历史文](/hotspots/497)、四次[历史文](/hotspots/497)。\n\n"
        "```python\n"
        "# #### 代码内注释不改\n"
        'url = "[保留](/hotspots/497)"\n'
        "```\n\n"
        "## 参考资料\n\n"
        "- [历史文参考](/hotspots/497)\n"
    )
    out = writer.postprocess_draft(raw)
    assert "### 直接跳级小节" in out
    assert "# #### 代码内注释不改" in out
    # Prose section keeps at most 2 clickable links to /hotspots/497; code block + refs stay untouched
    prose_part = out.split("```python")[0]
    assert prose_part.count("](/hotspots/497)") == 2
    assert "三次历史文、四次历史文" in prose_part
    assert "- [历史文参考](/hotspots/497)" in out


def test_polish_loop_surgically_fixes_frontmatter_summary_and_grants_near_pass_closing_round():
    labels_seen: list[str] = []

    class _FakeResp:
        def __init__(self, text: str):
            self.content = text

    orig_draft = (
        "---\n"
        "title: RAPID 长上下文 KV 压缩拆解\n"
        "slug: rapid-kv-demo\n"
        "summary: 四模型上 LongHealth 与 RULER 质量接近全缓存的 KV 压缩方案。\n"
        "primary_category: AI基础设施\n"
        "sources:\n"
        "- name: RAPID Paper\n"
        "  url: https://arxiv.org/abs/2612.32443\n"
        "---\n\n"
        "## 背景痛点\n\n![系统图](/figures/2026-12/demo/fig1.webp)\n\n"
        + ("长上下文推理中的显存带宽瓶颈分析与实测对照内容。" * 95)
        + "\n\n## 核心组件\n\n"
        + ("变秩潜空间与跨层比特分配机制拆解与代码实现细节。" * 95)
        + "\n\n## 参考资料\n\n- [RAPID Paper](https://arxiv.org/abs/2612.32443)\n"
    )

    async def _fake_ainvoke(_llm_obj, _messages, **kwargs):
        lbl = str(kwargs.get("label") or "")
        labels_seen.append(lbl)
        if lbl == "polish-r1":
            return _FakeResp(orig_draft)
        if lbl.endswith("-summary"):
            return _FakeResp("解析 RAPID 通过变秩潜空间与跨层比特分配实现 20x KV 缓存压缩的核心机制与 GPT-OSS-120B 实测表现。")
        return _FakeResp("## 核心组件\n\n" + ("修订后的核心组件章节完整对齐一手证据包并消除重复段落。" * 95))

    rev_calls = iter([
        {
            "review_score": 82,
            "review_verdict": "revise",
            "review_notes": "- frontmatter summary 写四模型上 LongHealth 在证据包无出处，须改写摘要\n- 核心组件一节需去重",
            "review_section_fixes": [{"heading": "核心组件", "issue": "去重机制说明"}],
            "topic_tag": "推理与部署",
        },
        {
            "review_score": 88,
            "review_verdict": "pass",
            "review_notes": "- 摘要与正文完全一致，达标",
            "review_section_fixes": [],
            "topic_tag": "推理与部署",
        },
    ])

    async def _fake_review(_st):
        return next(rev_calls)

    async def _fake_check_mermaid(st):
        return {"draft_md": st["draft_md"], "mermaid_errors": []}

    published: list[str] = []

    async def _fake_publish(st):
        published.append(str(st["draft_md"]))
        return {"hotspot_id": 9903, "failed_reason": ""}

    # max_rounds=1: Round 1 hits 82 with errs=0 & 1 section_fix -> bonus round 2 fires surgical summary + section fix -> 88 PASS!
    with (
        patch.object(harness, "_prefetch_related_blog_refs", new=AsyncMock(return_value=None)),
        patch.object(harness, "_llm", return_value=object()),
        patch.object(harness, "ainvoke_llm_guarded", new=AsyncMock(side_effect=_fake_ainvoke)),
        patch.object(harness, "_ensure_min_svg_images", side_effect=lambda d, *a, **kw: (d, [])),
        patch.object(harness, "check_mermaid", new=AsyncMock(side_effect=_fake_check_mermaid)),
        patch.object(harness, "review", new=AsyncMock(side_effect=_fake_review)),
        patch.object(harness, "enqueue", new=AsyncMock(return_value={})),
        patch.object(harness, "publish", new=AsyncMock(side_effect=_fake_publish)),
    ):
        res = asyncio.run(
            harness._polish_loop(
                draft_md=orig_draft,
                plan={"title": "RAPID 长上下文 KV 压缩拆解", "slug": "rapid-kv-demo", "_evidence_pack": "GPT-OSS-120B 20x 压缩实测表"},
                sources=[{"name": "RAPID Paper", "url": "https://arxiv.org/abs/2612.32443"}] * 4,
                instruction="对齐证据包",
                target_hotspot_id=None,
                publish_at="2026-12-29 17:30:00",
                before_score=79,
                max_rounds=1,
            )
        )

    assert res["hotspot_id"] == 9903
    assert "polish-r2-summary" in labels_seen
    assert "polish-r2-sec2" in labels_seen
    assert "GPT-OSS-120B 实测表现" in published[0]
    assert "LongHealth" not in published[0]
