"""Tests for Step 1 + Step 2 hotspot pipeline optimizations."""
from __future__ import annotations

import asyncio
import json
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "backend"))

from app.services.hotspot_pipeline.bulk import BULK_MAX_MERMAID, plan_from_paper
from app.services.hotspot_pipeline.graph import (
    BULK_PROFILE,
    RUN_CTX,
    _compute_heat_score,
    _route_after_review,
)
from app.services.hotspot_pipeline.paper_tools import (
    clean_figure_caption,
    extract_paper_links,
)
from app.services.hotspot_pipeline.prompts import BULK_REVIEWER_SYSTEM_PROMPT
from app.services.hotspot_pipeline.writer import renumber_markdown_tables


def test_bulk_surgical_revision_fires_once_before_fallback():
    assert BULK_PROFILE["min_score"] == 85
    assert BULK_PROFILE["max_revision"] == 3
    assert "fallback_score" not in BULK_PROFILE
    assert BULK_MAX_MERMAID >= 4
    assert "图片 + 真 Markdown 表格合计 >= 4" in BULK_REVIEWER_SYSTEM_PROMPT or "85 分" in BULK_REVIEWER_SYSTEM_PROMPT
    assert "最多 3 张" not in BULK_REVIEWER_SYSTEM_PROMPT or "不设「最多 3 张」" in BULK_REVIEWER_SYSTEM_PROMPT

    tok = RUN_CTX.set_task_ctx({"profile": "bulk"})
    try:
        # After 1st review (revision_round=1) with revise 78 -> must trigger surgical patch round
        r1 = _route_after_review({
            "review_verdict": "revise",
            "review_score": 78,
            "revision_round": 1,
            "review_strikes": 0,
            "retry_used": False,
            "rework_file": "",
        })
        assert r1 == "write"

        # After 3rd review (revision_round=3 == max_revision) with 78 (75-84) -> polish_queue, NOT direct enqueue!
        r3 = _route_after_review({
            "review_verdict": "revise",
            "review_score": 78,
            "revision_round": 3,
            "review_strikes": 0,
            "retry_used": False,
            "rework_file": "",
        })
        assert r3 == "polish_queue"
    finally:
        RUN_CTX.reset_task_ctx(tok)


def test_extract_paper_links_filters_latexml_and_footer_noise():
    html = """
    <main>
      <p>Code at https://github.com/acme-lab/fast-quant and weights at https://huggingface.co/acme-lab/fast-quant-7b.</p>
      <p>Bad mention https://github.com/brucemiller/LaTeXML and https://github.com/arXiv/html_feedback</p>
    </main>
    <footer>
      <a href="https://github.com/someone/footer-only-repo">footer</a>
      <a href="https://github.com/mathjax/MathJax">MathJax</a>
    </footer>
    """
    links = extract_paper_links(html, limit=6)
    assert links == [
        "https://github.com/acme-lab/fast-quant",
        "https://huggingface.co/acme-lab/fast-quant-7b",
    ]


def test_clean_figure_caption_prevents_midword_truncation_and_latex_noise():
    raw = (
        r"Figure 1: Overview of our two-stage pipeline \label{fig:arch} with $O(n \log n)$ complexity. "
        "It reduces latency across 29 benchmarks on the hardware platform (Stage 2, bottom), and improves the robustness significantly."
    )
    cleaned = clean_figure_caption(raw, max_len=110)
    assert "\\label" not in cleaned
    assert "$" not in cleaned
    assert not cleaned.endswith(("the", "the ro", ",", "("))
    assert len(cleaned) <= 112

    # Short fragment with dangling paren & trailing English article
    raw2 = "Figure 3: Architecture comparison across GPUs (Stage 2, bottom), for the"
    cleaned2 = clean_figure_caption(raw2, max_len=64)
    assert not cleaned2.endswith((",", "the", "for", "("))


def test_renumber_markdown_tables_handles_bold_and_subheading_variants():
    md = (
        "## 机制拆解\n\n"
        "**表 1：方法对比**\n\n"
        "| 方法 | 延迟 |\n| --- | --- |\n| A | 10ms |\n\n"
        "## 工程账\n\n"
        "### 表 1（成本拆分）\n\n"
        "| 方案 | 成本 |\n| --- | --- |\n| B | 2x |\n"
    )
    out = renumber_markdown_tables(md)
    assert "**表 1：方法对比**" in out
    assert "### 表 2（成本拆分）" in out


def test_dynamic_heat_score_differentiates_quality():
    low = _compute_heat_score(review_score=76, source_count=2, bank_score=40)
    high = _compute_heat_score(review_score=92, source_count=7, bank_score=95)
    assert 55.0 <= low < high <= 98.0
    assert high - low >= 15.0


def test_plan_from_paper_fast_skips_empty_stub(monkeypatch):
    monkeypatch.setattr(
        "app.services.hotspot_pipeline.bulk.fetch_paper",
        lambda aid: "论文抓取失败: HTTP 404",
    )
    with pytest.raises(RuntimeError, match="空壳选题"):
        asyncio.run(
            plan_from_paper(
                {"source": "arxiv_list", "external_id": "2612.99999", "title": "Empty Stub", "abstract": "Too short."}
            )
        )


def test_harvest_and_enqueue_multi_source_and_genre_balance(tmp_path: Path):
    db_path = tmp_path / "test_blog.db"
    feed_path = tmp_path / "ai-feed.json"
    feed_path.write_text(
        json.dumps(
            {
                "selected": [
                    {
                        "id": "item-1",
                        "title": "DeepSeek 发布开源推理引擎 v2，吞吐提升 2.4 倍",
                        "summary": "官方发布全新 FP8 推理引擎并开源内核实现，单卡延迟显著下降，支持长上下文部署。",
                        "reason": "提供完整工程基准与开源实现，值得深度拆解。",
                        "category": "product",
                        "score": 86,
                        "links": {"original": "https://example.org/deepseek-engine-v2"},
                        "source": {"name": "Official Blog"},
                        "publishedAt": "2026-12-11T01:00:00Z",
                    },
                    {
                        "id": "item-skip-wx",
                        "title": "公众号转载文章应被跳过",
                        "summary": "这是一条很长的公众号摘要内容用来验证域名过滤规则是否正常工作。",
                        "category": "product",
                        "score": 90,
                        "links": {"original": "https://mp.weixin.qq.com/s/abc"},
                    },
                ]
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )

    con = sqlite3.connect(db_path)
    con.execute("CREATE TABLE hot_topics (id INTEGER PRIMARY KEY, slug TEXT)")
    con.execute("CREATE TABLE hot_topic_sources (id INTEGER PRIMARY KEY, source_url TEXT)")
    con.execute(
        """CREATE TABLE hotspot_gen_jobs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            topic_id INTEGER NOT NULL UNIQUE,
            status VARCHAR(12) NOT NULL DEFAULT 'pending',
            attempts INTEGER NOT NULL DEFAULT 0,
            worker VARCHAR(32),
            scheduled_at DATETIME NOT NULL,
            started_at DATETIME,
            finished_at DATETIME,
            hotspot_id INTEGER,
            error TEXT
        )"""
    )
    con.commit()
    con.close()

    env = {"BLOG_DB_PATH": str(db_path), "PATH": "/usr/bin:/bin:/usr/local/bin"}
    res = subprocess.run(
        [
            sys.executable,
            str(REPO_ROOT / "scripts/bulk/harvest_topics.py"),
            "--sources",
            "aihot",
            "--aihot-feed",
            str(feed_path),
        ],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "aihot_feed scanned=2 new=1" in res.stdout

    # Also test genre classification directly
    sys.path.insert(0, str(REPO_ROOT / "scripts/bulk"))
    import harvest_topics as ht

    g_arch, _ = ht.classify("Muon Optimizer and Tokenizer Scaling Laws for Mid-Training")
    assert g_arch == "模型架构与基础设计"
    g_sys, _ = ht.classify("GPU Memory Compression and KV-Cache Quantization for Fast Serving")
    assert g_sys == "推理优化与系统工程"

    # Test enqueue_jobs --date handling
    res2 = subprocess.run(
        [
            sys.executable,
            str(REPO_ROOT / "scripts/bulk/enqueue_jobs.py"),
            "--quota",
            "5",
            "--date",
            "2026-12-12",
            "--start",
            "08:00",
            "--end",
            "22:00",
        ],
        env=env,
        capture_output=True,
        text=True,
        check=True,
    )
    assert "2026-12-12 入队 1 条" in res2.stdout
    con = sqlite3.connect(db_path)
    sched = con.execute("SELECT scheduled_at FROM hotspot_gen_jobs").fetchone()[0]
    con.close()
    assert sched.startswith("2026-12-12 08:00:00")
