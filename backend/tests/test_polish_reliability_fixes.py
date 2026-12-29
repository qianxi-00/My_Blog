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
    assert "83-84" in prompts.BULK_REVIEWER_SYSTEM_PROMPT
    assert "85-88" in prompts.BULK_REVIEWER_SYSTEM_PROMPT
