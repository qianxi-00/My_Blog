"""Regression tests for:
1. Infinite `structure_round=0` loop + bulk title clamp (`harness.py`)
2. Curriculum phase1->phase2->phase3->phase4 ordering + 50/12 defaults (`enqueue_jobs.py`)
3. Idempotent polish handoff (`hotspot_worker.py`) & SQLite `busy_timeout=30000` (`database.py`)
4. Deduped curriculum lesson counts in `build_series_info` (`hot_topic_service.py`)
5. Phase 1-4 catalog integrity (20 tracks, 236 lessons, valid blueprints/genres)
"""
from __future__ import annotations

import asyncio
import importlib.util
import json
import sqlite3
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.hotspot_pipeline import curriculum_catalog, harness, planner  # noqa: E402
from app.services import hot_topic_service  # noqa: E402


def _load_script(rel_path: str, name: str):
    path = REPO_ROOT / rel_path
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_write_sections_node_preserves_structure_round():
    """write_sections_node must NOT reset structure_round back to 0 (prevents infinite check<->sections loop)."""
    fake_results = [{"heading": "节一", "md": "内容", "chars": 500}]
    fake_plan = {
        "_research_done": True,
        "_paper_material": "",
        "sections": [{"heading": "节一", "target_chars": 500}],
    }
    state = {
        "mode": "bulk",
        "plan": fake_plan,
        "section_results": [],
        "mermaid_errors": ["标题 30 字 > 28"],
        "structure_round": 2,
    }
    with patch.object(harness, "write_sections", new=AsyncMock(return_value=fake_results)):
        out = asyncio.run(harness.write_sections_node(state))
    assert "structure_round" not in out, "write_sections_node must not clobber structure_round"


def test_bulk_plan_node_clamps_long_title():
    """bulk plan_node must clamp titles > 28 chars via _coerce_plan so structural gate won't spin forever."""
    long_title = "这是一个故意超过二十八个汉字上限用于回归测试的长标题示例文本啊"
    assert len(long_title) > 28
    fake_plan = {
        "title": long_title,
        "slug": "genie-x-test",
        "goal": "测试目标",
        "summary": "测试摘要",
        "topic_tag": "开源生态",
        "primary_category": "AI基础设施",
        "sections": [{"heading": f"节{i}", "target_chars": 500} for i in range(4)],
    }
    token = harness.RUN_CTX.set_task_ctx({"bulk_topic": {"source": "github_radar", "title": "GenieX"}})
    try:
        with patch("app.services.hotspot_pipeline.bulk.plan_from_paper", new=AsyncMock(return_value=fake_plan)):
            out = asyncio.run(harness.plan_node({"mode": "bulk", "track_slot": ""}))
    finally:
        harness.RUN_CTX.reset_task_ctx(token)
    assert len(out["plan"]["title"]) <= 28
    assert out["structure_round"] == 0


def test_database_busy_timeout_30000():
    src = (BACKEND_ROOT / "app/core/database.py").read_text(encoding="utf-8")
    assert 'PRAGMA busy_timeout=30000' in src


def test_enqueue_jobs_orders_phases_strictly_and_defaults_50_12(tmp_path: Path):
    """phase1 lessons must finish before phase2, phase2 before phase3, phase3 before phase4."""
    enq = _load_script("scripts/bulk/enqueue_jobs.py", "enq_phase_test")
    enq_src = (REPO_ROOT / "scripts/bulk/enqueue_jobs.py").read_text(encoding="utf-8")
    assert 'ap.add_argument("--quota", type=int, default=50)' in enq_src
    assert 'ap.add_argument("--curriculum-quota", type=int, default=12)' in enq_src

    db_path = tmp_path / "phase_order.db"
    con = sqlite3.connect(db_path)
    con.executescript(
        """
        CREATE TABLE hotspot_topic_bank (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT, external_id TEXT UNIQUE, title TEXT, abstract TEXT,
            topic_genre TEXT, score REAL, status TEXT,
            series_key TEXT, lesson_order INTEGER, syllabus_json TEXT, tech_depth_score INTEGER
        );
        CREATE TABLE hotspot_gen_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            topic_id INTEGER UNIQUE, status TEXT, attempts INTEGER, scheduled_at TEXT
        );
        """
    )
    samples = [
        ("ai-product-architecture", "phase4", 1),
        ("ai-safety-alignment", "phase3", 1),
        ("gpu-kernel-triton", "phase2", 1),
        ("gpu-kernel-triton", "phase2", 2),
        ("multimodal-world-models", "phase1", 10),
        ("rl-post-training", "phase1", 11),
    ]
    for skey, phase, order in samples:
        con.execute(
            """INSERT INTO hotspot_topic_bank
               (source, external_id, title, abstract, topic_genre, score, status, series_key, lesson_order, syllabus_json, tech_depth_score)
               VALUES ('curriculum', ?, ?, 'a'*100, '模型架构与基础设计', 95.0, 'pending', ?, ?, ?, 95)""",
            (f"curr:{skey}:{order:02d}", f"{skey} L{order}", skey, order, json.dumps({"phase": phase})),
        )
    con.commit()

    picked = enq._pick_curriculum_lessons(con, 10)
    con.close()
    assert [p["phase"] for p in picked] == ["phase1", "phase1", "phase2", "phase2", "phase3", "phase4"]
    p2_orders = [p["lesson_order"] for p in picked if p["series_key"] == "gpu-kernel-triton"]
    assert p2_orders == [1, 2]


def test_build_series_info_dedupes_duplicate_lesson_orders():
    """When DB contains duplicate rows for the same lesson_order, keep highest review_score once."""
    fake_rows = [
        SimpleNamespace(id=1242, title="新版 RoPE", slug="rope-v2", lesson_order=2, difficulty_level="intermediate", review_score=93),
        SimpleNamespace(id=1237, title="旧版 RoPE", slug="rope-v1", lesson_order=2, difficulty_level="intermediate", review_score=88),
        SimpleNamespace(id=1243, title="第三讲", slug="l3", lesson_order=3, difficulty_level="intermediate", review_score=90),
    ]
    fake_result = SimpleNamespace(all=lambda: fake_rows)
    fake_db = SimpleNamespace(execute=AsyncMock(return_value=fake_result))
    topic = SimpleNamespace(id=1242, series_key="llm-arch-inference", series_title=None, lesson_order=2)
    info = asyncio.run(hot_topic_service.build_series_info(fake_db, topic))
    assert info is not None
    assert info["published_count"] == 2
    assert [l["id"] for l in info["lessons"]] == [1242, 1243]
    assert info["next_lesson"]["id"] == 1243


def test_all_four_phases_catalog_metadata_valid():
    assert len(curriculum_catalog.CURRICULUM_TRACKS) == 20
    assert len(curriculum_catalog.ALL_LESSONS) == 236
    valid_bps = set(planner.VALID_BLUEPRINTS)
    valid_cats = {"AI模型", "AI基础设施", "AI应用", "AI安全", "AI产品"}
    valid_genres = {
        "Agent工程与框架",
        "模型架构与基础设计",
        "具身智能与世界模型",
        "推理优化与系统工程",
        "强化学习与后训练",
        "多模态与生成机制",
        "前沿AI框架与评测安全",
    }
    for lesson in curriculum_catalog.ALL_LESSONS:
        assert lesson["blueprint"] in valid_bps, f"Bad blueprint: {lesson['external_id']} {lesson['blueprint']}"
        assert lesson["primary_category"] in valid_cats, f"Bad cat: {lesson['external_id']}"
        assert lesson["topic_genre"] in valid_genres, f"Bad genre: {lesson['external_id']}"
        assert lesson["phase"] in ("phase1", "phase2", "phase3", "phase4")
        assert lesson["phase_label"] in ("一期", "二期", "三期", "四期")


def test_detect_reference_issues_accepts_numbered_lists():
    """Numbered reference lists (1. [Title](https://...)) must not trigger false missing-ref errors."""
    from app.services.hotspot_pipeline.writer import detect_reference_issues

    md_ok = (
        "## 正文\n\n内容。\n\n## 参考资料\n\n"
        "1. [DistServe Paper](https://arxiv.org/abs/2401.09670)\n"
        "2. [vLLM Docs](https://docs.vllm.ai/en/latest/)\n"
    )
    assert detect_reference_issues(md_ok) == []

    md_bad = (
        "## 正文\n\n内容。\n\n## 参考资料\n\n"
        "1. [Fake Local](curriculum://invalid-link)\n"
    )
    errs = detect_reference_issues(md_bad)
    assert any("无效链接" in e for e in errs)
    assert any("缺少有效 HTTP(S)" in e for e in errs)


def test_resolve_rework_model_auto_reverts_after_cutoff_and_llm_uses_high_effort(monkeypatch):
    """Rework model routes until inclusive CST cutoff date, reverts on next day, and locks high effort."""
    import datetime as dt
    from app.core.config import settings
    from app.services.hotspot_pipeline import graph as g

    monkeypatch.setattr(settings, "PIPELINE_API_KEY", "test-key")
    monkeypatch.setattr(settings, "PIPELINE_MODEL", "group/blog-main")
    monkeypatch.setattr(settings, "PIPELINE_REWORK_MODEL", "group/blog-rework")
    monkeypatch.setattr(settings, "PIPELINE_REWORK_MODEL_UNTIL", "2026-12-26")
    monkeypatch.setattr(settings, "PIPELINE_REASONING_EFFORT", "high")

    cst = dt.timezone(dt.timedelta(hours=8))
    assert g.resolve_rework_model(dt.datetime(2026, 12, 24, 18, 0, tzinfo=cst)) == "group/blog-rework"
    assert g.resolve_rework_model(dt.datetime(2026, 12, 26, 23, 59, tzinfo=cst)) == "group/blog-rework"
    # Dec 27 00:00 CST automatically reverts to empty (falls back to PIPELINE_MODEL)
    assert g.resolve_rework_model(dt.datetime(2026, 12, 27, 0, 0, tzinfo=cst)) == ""

    llm_default = g._llm(temperature=0.2)
    assert llm_default.model_name == "group/blog-main"
    assert llm_default.reasoning_effort == "high"

    tok = g.RUN_CTX.set_task_ctx({"model_override": "group/blog-rework"})
    try:
        llm_rw = g._llm(temperature=0.35)
        assert llm_rw.model_name == "group/blog-rework"
        assert llm_rw.reasoning_effort == "high"
    finally:
        g.RUN_CTX.reset_task_ctx(tok)


def test_polish_length_budget_and_strip_thinking_blocks():
    """Polish mode raises minimum Chinese-char floor and postprocess_draft strips any <think> leakage."""
    from app.services.hotspot_pipeline.writer import (
        postprocess_draft,
        resolve_length_budget,
        strip_thinking_blocks,
    )

    assert resolve_length_budget({"_polish": True}, {}) == (4500, 4800, 6200)
    assert resolve_length_budget({"_polish": True, "content_tier": "tool"}, {}) == (3600, 4500, 5600)
    assert resolve_length_budget({}, {}) == (4500, 4800, 6000)

    leaked = (
        "<think>\nLet me analyze the review notes carefully before writing...\n</think>\n"
        "---\ntitle: 测试标题\nslug: test-slug\n---\n\n"
        "## 正文\n\n第一段正常内容。<reasoning>internal scratchpad</reasoning>第二段正常内容。\n"
    )
    cleaned = postprocess_draft(leaked)
    assert "<think>" not in cleaned
    assert "<reasoning>" not in cleaned
    assert "Let me analyze" not in cleaned
    assert "internal scratchpad" not in cleaned
    assert cleaned.startswith("---\ntitle: 测试标题")
    assert "第一段正常内容。第二段正常内容。" in cleaned
    assert strip_thinking_blocks("<thinking>unclosed scratch\n## 导语\n正文") == "## 导语\n正文"


def test_postprocess_strips_redundant_body_h1_and_polish_enforces_6200_soft_cap(monkeypatch):
    """postprocess_draft strips duplicate leading body # H1; polish review enforces 6200 soft char cap."""
    from types import SimpleNamespace
    from app.services.hotspot_pipeline import graph as g
    from app.services.hotspot_pipeline.writer import postprocess_draft

    dup_h1 = (
        "---\n"
        "title: 终端成为 AI 编程 Agent 的控制平面\n"
        "slug: terminal-agent\n"
        "---\n\n"
        "# 终端成为 AI 编程 Agent 的控制平面\n\n"
        "## 一、核心运行时\n\n"
        "正文内容保留。\n\n"
        "```python\n"
        "# code comment must remain intact\n"
        "print('ok')\n"
        "```\n"
    )
    cleaned = postprocess_draft(dup_h1)
    assert "\n# 终端成为 AI 编程 Agent 的控制平面" not in cleaned
    assert "## 一、核心运行时" in cleaned
    assert "# code comment must remain intact" in cleaned
    assert postprocess_draft(cleaned) == cleaned

    # Polish mode soft cap is 7500 (blocks 7800-char bloat even when LLM returns 91 pass, while warning not to cut below 4500)
    async def fake_guarded(llm, messages, **kw):
        return SimpleNamespace(
            content='{"verdict": "pass", "score": 91, "topic_tag": "研究论文", "notes": ["ok"], "section_fixes": [], "summary": "ok"}'
        )

    monkeypatch.setattr(g, "ainvoke_llm_guarded", fake_guarded)
    monkeypatch.setattr(g, "_llm", lambda temperature=0: object())

    bloated_body = "块稀疏注意力通过分块索引降低高带宽显存访问延迟并保留长程特征。" * 255  # ~7905 CN chars
    bloated = f"---\ntitle: 稀疏注意力机制\n---\n\n## 核心机制\n\n{bloated_body}\n"
    tok = g.RUN_CTX.set_task_ctx({"profile": "polish"})
    try:
        out = asyncio.run(
            g.review({"mode": "polish", "draft_md": bloated, "plan": {"_polish": True}, "revision_round": 0})
        )
    finally:
        g.RUN_CTX.reset_task_ctx(tok)
    assert out["review_verdict"] == "revise"
    assert out["review_score"] <= 82
    assert "7500" in out["review_notes"]
    assert "4500" in out["review_notes"]

    # Stale slimming instructions are cleared once a polish round cuts below floor
    from app.services.hotspot_pipeline.harness import _strip_stale_slimming_notes

    mixed_notes = (
        "- 【超长减脂】正文 8274 字超过 6200 字上限，存在冗余注水\n"
        "- 当前正文中文字数 8274 > 7500（严重超长注水）\n"
        "- 全文缺少真实代码块，请补充机制伪代码\n"
    )
    cleaned_notes = _strip_stale_slimming_notes(mixed_notes)
    assert "超长减脂" not in cleaned_notes
    assert "严重超长注水" not in cleaned_notes
    assert "全文缺少真实代码块" in cleaned_notes


def test_mandatory_references_section_and_polish_image_preservation():
    """detect_reference_issues requires ## 参考资料; detect_dropped_polish_images blocks dropping original figures."""
    from app.services.hotspot_pipeline.harness import detect_dropped_polish_images
    from app.services.hotspot_pipeline.writer import detect_reference_issues

    no_ref_md = "---\ntitle: 测试\n---\n\n## 正文\n\n内容。\n"
    assert any("缺少「## 参考资料」" in e for e in detect_reference_issues(no_ref_md))

    orig_md = (
        "## 正文\n\n"
        "![论文图1](/figures/2026-12/demo/fig1.webp)\n\n"
        "![架构图](https://raw.githubusercontent.com/qianxi-00/My_image/main/image/demo.png)\n"
    )
    dropped_all = "## 正文\n\n只有文字和 mermaid，没有图片。\n"
    assert any("删除了原稿全部合法配图" in e for e in detect_dropped_polish_images(orig_md, dropped_all))

    dropped_paper = "## 正文\n\n![架构图](https://raw.githubusercontent.com/qianxi-00/My_image/main/image/demo.png)\n"
    assert any("丢失了原稿论文原图" in e for e in detect_dropped_polish_images(orig_md, dropped_paper))

    kept_both = (
        "## 正文\n\n"
        "![论文图1](/figures/2026-12/demo/fig1.webp)\n"
        "![架构图](https://raw.githubusercontent.com/qianxi-00/My_image/main/image/demo.png)\n"
    )
    assert detect_dropped_polish_images(orig_md, kept_both) == []
