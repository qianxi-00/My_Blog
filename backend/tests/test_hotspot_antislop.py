"""Wave 2 Hotspot Pipeline Anti-Slop v3 comprehensive test suite.

Covers all 8 structural anti-slop fixes:
1. arXiv HTML / ar5iv body text, LaTeX formula, Markdown experiment table extraction & References skipping;
   tools.py:search_arxiv HTML parsing (avoiding export.arxiv.org 403); web_search DEEPSEEK_API_KEY fallback.
2. Tiered word-count budgets (2400..4800 paper/curriculum, 1800..3000 tool/dynamic, >7500 bloat penalty)
   and real non-mermaid code block gate.
3. Fake SVG blocking in bulk._normalize_svg_diagrams and harness._ensure_min_svg_images.
4. Anti-slop word-frequency hard circuit breakers, fabricated arithmetic ban, title gate (<=28, no clickbait, no double colons).
5. Truncation detection (unclosed code fence, unclosed $$, unfinished link, mid-sentence cutoff) & reference gate (no 来源待补).
6. First-hand evidence pack building and injection into review() (ending blind self-review) + rolling cross-section summaries.
7. Metadata normalization in publish(): 5 standard primary_category values, structured key_points_json, auto hot_topic_tags.
8. 30-day / 300-item dedupe window, bulk used_arxiv_ids_for_dedupe, bigram/Jaccard semantic title dedupe,
   harvest_topics GH_TOKEN/filtering/weighting, enqueue_jobs defaults (12/4), worker concurrency (2/3), verify_articles v3.
"""
from __future__ import annotations

import asyncio
import datetime as dt
import importlib.util
import os
import sqlite3
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.core.database import Base
from app.models.article import Tag
from app.models.hot_topic import HotTopic, HotTopicSource, HotTopicTag
from app.services.hotspot_pipeline import bulk, graph, harness, paper_tools, tools, web_search, writer
from app.workers import hotspot_worker


def _load_script(rel_path: str, name: str):
    spec = importlib.util.spec_from_file_location(name, str(REPO_ROOT / rel_path))
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# ---------------------------------------------------------------------------
# 1. Paper HTML extraction, arXiv search HTML parser, DeepSeek key fallback
# ---------------------------------------------------------------------------


def test_extract_paper_evidence_body_formulas_tables_and_skips_references():
    sample_html = """
    <html>
    <body>
      <article class="ltx_document">
        <h1 class="ltx_title ltx_title_document">FlashSparse: Block-Sparse Attention for Long Contexts</h1>
        <div class="ltx_abstract">
          <p>Abstract: We propose FlashSparse, reducing KV cache memory by 4.2x while retaining 99.1% accuracy on RULER-128K.</p>
        </div>
        <section class="ltx_section">
          <h2>1 Introduction</h2>
          <p>Long-context inference is bottlenecked by quadratic attention and linear KV cache growth across multi-turn agent workloads.</p>
        </section>
        <section class="ltx_section">
          <h2>2 Method</h2>
          <p>Given query <math alttext="Q \\in \\mathbb{R}^{N \\times d}">Q</math>, we route each block via dynamic threshold <math alttext="\\tau_l">tau</math>.</p>
          <table class="ltx_equation">
            <tr><td><math display="block" alttext="\\mathcal{L} = \\sum_t \\|O_t - \\hat{O}_t\\|_2^2 + \\lambda \\|M\\|_1">L=...</math></td></tr>
          </table>
          <p>Our Triton kernel fuses top-k block selection with online softmax, cutting HBM traffic by 68% at sequence length 128K.</p>
        </section>
        <section class="ltx_section">
          <h2>3 Experiments</h2>
          <p>On RULER-128K with Llama-3.1-8B, FlashSparse achieves 89.4% accuracy with 2.7x prefill speedup and 4.2x KV compression.</p>
          <figure class="ltx_table">
            <figcaption>Table 1: Accuracy and throughput comparison on RULER-128K.</figcaption>
            <table class="ltx_tabular">
              <tr><th>Method</th><th>RULER-128K (%)</th><th>KV Mem (GB)</th><th>Speedup</th></tr>
              <tr><td>Full Attention</td><td>90.2</td><td>16.8</td><td>1.0x</td></tr>
              <tr><td>H2O</td><td>81.5</td><td>4.2</td><td>1.8x</td></tr>
              <tr><td>FlashSparse</td><td>89.4</td><td>4.0</td><td>2.7x</td></tr>
            </table>
          </figure>
          <figure class="ltx_figure">
            <img src="x1.png" />
            <figcaption>Figure 1: Overall architecture overview of FlashSparse block routing pipeline.</figcaption>
          </figure>
        </section>
        <section class="ltx_section">
          <h2>4 Limitations</h2>
          <p>Very short sequences under 4K tokens see negligible speedup due to routing metadata overhead.</p>
        </section>
        <section class="ltx_section">
          <h2>References</h2>
          <p>Vaswani et al. Attention is All You Need. NeurIPS 2017. Should never leak into evidence pack.</p>
        </section>
        <p>Official code: https://github.com/acme-research/flashsparse</p>
      </article>
      <footer>
        <a href="https://github.com/brucemiller/LaTeXML">LaTeXML</a>
      </footer>
    </body>
    </html>
    """
    ev = paper_tools.extract_paper_evidence_from_html(
        sample_html,
        html_url="https://arxiv.org/html/2612.01234",
        max_chars=10000,
    )
    fmt = ev["formatted"]
    # Must contain actual body paragraphs, formulas, and Markdown experiment table
    assert "4.2x" in fmt
    assert "68%" in fmt
    assert "Triton kernel fuses top-k block selection" in fmt
    assert "\\mathcal{L} = \\sum_t" in fmt
    assert "| Method | RULER-128K (%) | KV Mem (GB) | Speedup |" in fmt
    assert "| FlashSparse | 89.4 | 4.0 | 2.7x |" in fmt
    assert "Very short sequences under 4K" in fmt
    # Must skip References noise and LaTeXML footer noise
    assert "Should never leak into evidence pack" not in fmt
    assert "brucemiller/LaTeXML" not in fmt
    assert "https://github.com/acme-research/flashsparse" in fmt
    # Candidate figure format stays compatible with bulk._parse_figures
    parsed_figs = bulk._parse_figures(fmt)
    assert len(parsed_figs) == 1
    assert parsed_figs[0]["url"].endswith("/x1.png")
    # Budget controlled near ~10,000 chars
    assert len(fmt) <= 11500


def test_tools_search_arxiv_parses_html_and_avoids_export_api():
    sample_search_html = """
    <ol class="breathe-horizontal">
      <li class="arxiv-result">
        <p class="list-title is-inline-block"><a href="https://arxiv.org/abs/2612.04321">arXiv:2612.04321</a></p>
        <p class="title is-5 mathjax">Sparse-GRPO: Verifiable Policy Optimization for Tool Agents</p>
        <p class="abstract mathjax">
          <span class="abstract-full">We introduce Sparse-GRPO with verifiable reward shaping and open-source code. △ Less</span>
        </p>
        <p class="is-size-7">Submitted 15 December, 2026; originally announced December 2026.</p>
      </li>
    </ol>
    """
    items = tools._parse_arxiv_search_html(sample_search_html, limit=6)
    assert len(items) == 1
    assert items[0]["id"] == "2612.04321"
    assert "Sparse-GRPO" in items[0]["title"]
    assert items[0]["url"] == "https://arxiv.org/abs/2612.04321"
    assert "△ Less" not in items[0]["summary"]

    # Ensure search_arxiv source code no longer hits http://export.arxiv.org/api/query
    tools_src = (REPO_ROOT / "backend/app/services/hotspot_pipeline/tools.py").read_text(encoding="utf-8")
    assert "http://export.arxiv.org/api/query" not in tools_src


def test_web_search_deepseek_key_fallback(monkeypatch):
    monkeypatch.delenv("DEEPSEEK_SEARCH_API_KEY", raising=False)
    monkeypatch.setenv("DEEPSEEK_API_KEY", "sk-fallback-demo-key")
    assert web_search._get_deepseek_key() == "sk-fallback-demo-key"

    monkeypatch.setenv("DEEPSEEK_SEARCH_API_KEY", "sk-primary-search-key")
    assert web_search._get_deepseek_key() == "sk-primary-search-key"


# ---------------------------------------------------------------------------
# 2. Anti-Slop word-frequency circuit breakers, title gate, truncation, refs
# ---------------------------------------------------------------------------


def test_slop_word_frequency_hard_circuit_breakers_and_fabricated_arithmetic():
    body = (
        "这套方案构建了完整账本，成本账本和延迟账本都清晰可见。\n"
        "它形成了数据闭环、训练闭环和评估闭环，护城河效应护城河明显，全面赋能业务并赋能团队。\n"
        "值得一提的是，值得一提的是，这里由笔者构造了一组示例设定，非论文实测数据。\n"
        "```python\n# code comment 账本 账本 账本 闭环 闭环 闭环\nprint('ok')\n```\n"
    )
    issues = writer.detect_slop_issues(body)
    joined = "\n".join(issues)
    assert "「账本」3次(上限<=2)" in joined
    assert "「闭环」3次(上限<=2)" in joined
    assert "「护城河」2次(上限<=1)" in joined
    assert "「赋能」2次(上限<=1)" in joined
    assert "「值得一提的是」2次(上限<=1)" in joined
    assert "虚构推演算术" in joined

    # Clean prose within limits passes cleanly (even if code block repeats words)
    clean_body = (
        "模型通过动态块稀疏路由减少显存带宽压力，并在 RULER-128K 基准上测得 89.4% 准确率。\n"
        "单次提及成本账本与推理闭环属于正常表达。\n"
        "```python\n# 账本 账本 账本 账本\ndef route(q, k): return q @ k.T\n```\n"
    )
    assert writer.detect_slop_issues(clean_body) == []


def test_title_gate_length_clickbait_and_double_colon():
    assert writer.detect_title_issues("FlashSparse 块稀疏长上下文推理加速机制") == []

    # > 28 chars
    long_issues = writer.detect_title_issues("这是一段故意超过二十八个汉字的冗长标题用来验证长度硬门禁是否生效")
    assert any("> 上限 28" in x for x in long_issues)

    # Rhetorical question clickbait
    q_issues = writer.detect_title_issues("KV Cache 压缩真的能彻底替代全注意力吗？")
    assert any("反问句或标题党" in x for x in q_issues)

    # Double colons
    colon_issues = writer.detect_title_issues("FlashSparse：块稀疏架构：长上下文优化")
    assert any("双冒号" in x for x in colon_issues)


def test_truncation_detection_unclosed_fence_math_link_and_mid_sentence():
    unclosed_code = "## 实现\n\n如下代码所示。\n\n```python\ndef run():\n    return 1\n"
    assert any("未闭合的代码块" in x for x in writer.detect_truncation_issues(unclosed_code))

    unclosed_math = "## 公式\n\n目标函数定义如下。\n\n$$\nL = x + y\n"
    assert any("未闭合的块级公式" in x for x in writer.detect_truncation_issues(unclosed_math))

    broken_link = "## 链接\n\n详情见 [官方仓库](https://github.com/acme/repo\n"
    assert any("未闭合的 Markdown 链接" in x for x in writer.detect_truncation_issues(broken_link))

    mid_sentence = "## 实验分析\n\n通过引入块级稀疏路由后，模型在长上下文推理中的显存占用显著下降并\n\n## 参考资料\n\n- [论文](https://arxiv.org/abs/2612.01234)\n"
    assert any("半截句子截断" in x for x in writer.detect_truncation_issues(mid_sentence))

    clean_md = (
        "## 实验分析\n\n"
        "在 RULER-128K 基准测试中，该方法将显存占用从 16.8GB 压缩至 4.0GB。\n\n"
        "```python\ndef compress(kv):\n    return kv[:, ::4]\n```\n\n"
        "## 参考资料\n\n"
        "- [FlashSparse](https://arxiv.org/abs/2612.01234)\n"
    )
    assert writer.detect_truncation_issues(clean_md) == []


def test_reference_gate_and_assemble_never_emits_placeholder_source():
    draft_with_placeholder = (
        "---\ntitle: 测试文章\n---\n\n## 正文\n\n内容完整。\n\n## 参考资料\n\n- [来源待补](https://arxiv.org/)\n"
    )
    ref_issues = writer.detect_reference_issues(draft_with_placeholder)
    assert any("来源待补" in x for x in ref_issues)

    # assemble() must never emit 来源待补 even when sources list is empty
    assembled = writer.assemble(
        plan={"title": "稀疏注意力实现", "slug": "sparse-attn", "primary_category": "AI模型"},
        results=[{"heading": "核心机制", "md": "该算法通过块级稀疏索引降低带宽占用。"}],
        sources=[],
        topic_date="2026-12-19",
        generated_at="2026-12-19T10:00:00",
    )
    assert "来源待补" not in assembled


# ---------------------------------------------------------------------------
# 3. Tiered length, real code block gate, and fake SVG blocking
# ---------------------------------------------------------------------------


def test_tiered_length_budget_and_check_mermaid_requires_real_code_block():
    assert writer.resolve_length_budget({"_bulk": True}, {"source": "arxiv_list", "external_id": "2612.01234"}) == (2400, 3600, 4800)
    assert writer.resolve_length_budget({"_curriculum": True}, {"source": "curriculum"}) == (2400, 3600, 4800)
    assert writer.resolve_length_budget({"_bulk": True}, {"source": "github_radar", "external_id": "gh:org/repo"}) == (1800, 1800, 3000)
    assert writer.resolve_length_budget({"_bulk": True}, {"source": "aihot", "external_id": "aihot:123"}) == (1800, 1800, 3000)

    prose = "块稀疏注意力通过分块索引降低高带宽显存访问延迟并保留长程依赖特征。" * 100  # ~3200 CN chars
    table_md = "| 方法 | 准确率 | 显存 |\n| --- | --- | --- |\n| Full | 90.2% | 16.8GB |\n| Sparse | 89.4% | 4.0GB |\n"
    mermaid_md = "```mermaid\nflowchart LR\n  A[\"输入序列\"] --> B[\"块稀疏路由\"]\n```\n"
    py_code = "```python\ndef select_blocks(scores, k=16):\n    return scores.topk(k, dim=-1).indices\n```\n"
    refs = "## 参考资料\n\n- [FlashSparse](https://arxiv.org/abs/2612.01234)\n"

    # Only mermaid, NO real code block -> FAIL
    no_code_draft = (
        "---\ntitle: 块稀疏注意力长上下文加速机制\n---\n\n"
        f"## 核心机制\n\n{prose}\n\n{table_md}\n\n{mermaid_md}\n\n{refs}"
    )
    res_no_code = asyncio.run(graph.check_mermaid({"draft_md": no_code_draft, "plan": {"_bulk": True}}))
    assert any("真实代码/伪代码/配置块" in e for e in res_no_code["mermaid_errors"])

    # With 1 mermaid + 1 table + 1 python code block + ~3200 chars -> PASS (no forced 2 imgs / 2 tables / 4800 chars!)
    good_draft = (
        "---\ntitle: 块稀疏注意力长上下文加速机制\n---\n\n"
        f"## 核心机制\n\n{prose}\n\n{table_md}\n\n{mermaid_md}\n\n{py_code}\n\n{refs}"
    )
    res_good = asyncio.run(graph.check_mermaid({"draft_md": good_draft, "plan": {"_bulk": True}}))
    assert res_good["mermaid_errors"] == []


def test_fake_svg_fabrication_is_blocked_in_bulk_and_harness():
    plan = {
        "title": "稀疏路由机制",
        "goal": "分析块级稀疏路由开销",
        "sections": [
            {"heading": "问题背景与瓶颈", "purpose": "解释显存瓶颈"},
            {"heading": "块级稀疏路由", "purpose": "拆解路由算子"},
            {"heading": "实验数据对比", "purpose": "对比吞吐与精度"},
            {"heading": "工程落地边界", "purpose": "总结适用条件"},
        ],
    }

    # 1) Empty raw_diagrams -> must NOT synthesize fake flow from ## headings or placeholder example!
    assert bulk._normalize_svg_diagrams([], plan, needed=2) == []

    # 2) Fake diagram_flow copying ## headings -> rejected
    fake_heading_flow = [{
        "name": "svg1",
        "kind": "diagram_flow",
        "caption": "流程",
        "spec": {
            "title": "架构",
            "stages": [
                {"name": "问题背景与瓶颈", "detail": "第 1 环节核心推演"},
                {"name": "块级稀疏路由", "detail": "第 2 环节核心推演"},
                {"name": "实验数据对比", "detail": "第 3 环节核心推演"},
            ],
        },
    }]
    assert bulk._normalize_svg_diagrams(fake_heading_flow, plan, needed=2) == []

    # 3) Fake diagram_example with placeholder text -> rejected
    fake_placeholder_example = [{
        "name": "svg2",
        "kind": "diagram_example",
        "caption": "样例",
        "spec": {
            "title": "推演",
            "input_box": {"label": "输入", "value": "样例输入数据"},
            "steps": [
                {"title": "步骤1", "detail": "原始输入转为结构化表征", "data_out": "中间状态 #1"},
                {"title": "步骤2", "detail": "执行关键计算", "data_out": "中间状态 #2"},
            ],
            "output_box": {"label": "输出", "value": "可验证输出结果"},
        },
    }]
    assert bulk._normalize_svg_diagrams(fake_placeholder_example, plan, needed=2) == []

    # 4) Authentic structured comparison spec -> accepted
    real_compare = [{
        "name": "svg_real",
        "kind": "diagram_compare",
        "caption": "RULER-128K 精度与显存对比",
        "spec": {
            "title": "RULER-128K 实测对比",
            "metrics": ["准确率(%)", "显存(GB)"],
            "items": [
                {"name": "Full Attention", "scores": [90.2, 16.8]},
                {"name": "FlashSparse", "scores": [89.4, 4.0]},
            ],
        },
    }]
    valid_svgs = bulk._normalize_svg_diagrams(real_compare, plan, needed=0)
    assert len(valid_svgs) == 1
    assert valid_svgs[0]["name"] == "svg_real"

    # 5) harness._ensure_min_svg_images must NEVER synthesize fake heading/placeholder SVG when no numeric table exists
    draft_no_numeric_table = (
        "---\ntitle: 稀疏路由机制\n---\n\n"
        "## 问题背景与瓶颈\n\n一段文字说明。\n\n"
        "## 块级稀疏路由\n\n一段文字说明。\n\n"
        "## 工程落地边界\n\n一段文字说明。\n"
    )
    out_draft, extra = harness._ensure_min_svg_images(draft_no_numeric_table, "demo-slug", plan, min_imgs=2)
    assert extra == []
    assert "![" not in out_draft


# ---------------------------------------------------------------------------
# 4. First-hand evidence pack in review() & over-length >7500 deduction
# ---------------------------------------------------------------------------


def test_review_receives_evidence_pack_and_penalizes_over_7500_chars(monkeypatch):
    captured_messages = []

    async def fake_guarded(llm, messages, **kw):
        captured_messages.append(messages)
        return SimpleNamespace(
            content='{"verdict": "pass", "score": 90, "topic_tag": "推理与部署", "notes": ["细节扎实"], "section_fixes": [], "summary": "ok"}'
        )

    monkeypatch.setattr(graph, "ainvoke_llm_guarded", fake_guarded)
    monkeypatch.setattr(graph, "_llm", lambda temperature=0: object())

    bloat_body = "长上下文稀疏注意力通过动态块级路由降低显存带宽开销并维持精度。" * 270  # > 8000 CN chars
    draft = f"---\ntitle: 块稀疏注意力机制\n---\n\n## 核心机制\n\n{bloat_body}\n"
    plan = {
        "_bulk": True,
        "_evidence_pack": "主锚一手来源：https://arxiv.org/abs/2612.01234\n【一手实验对比表】\n| Method | RULER |\n| --- | --- |\n| FlashSparse | 89.4 |",
    }

    tok = graph.RUN_CTX.set_task_ctx({"profile": "bulk"})
    try:
        out = asyncio.run(graph.review({"mode": "bulk", "draft_md": draft, "plan": plan, "revision_round": 0}))
    finally:
        graph.RUN_CTX.reset_task_ctx(tok)

    # Reviewer received first-hand evidence pack (no longer blind review!)
    assert captured_messages
    human_payload = captured_messages[0][1].content
    assert "一手事实证据包" in human_payload
    assert "89.4" in human_payload
    assert "超长减脂提醒" in human_payload
    # Deterministic >7500 penalty forces revise and caps score <= 82
    assert out["review_verdict"] == "revise"
    assert out["review_score"] <= 82
    assert "超长减脂" in out["review_notes"]


def test_write_sections_injects_prior_summaries_and_evidence_pack(monkeypatch):
    seen_prompts: list[tuple[int, str]] = []

    async def fake_llm_retry(temperature, messages, attempts=6):
        human = messages[1].content
        m_idx = None
        for i in range(1, 5):
            if f"写第 {i} 节" in human:
                m_idx = i
                break
        seen_prompts.append((m_idx or 0, human))
        return (
            f"这是第 {m_idx} 节围绕独特案例 Case-{m_idx} 的深入机制分析，包含具体公式与实验对比结论。"
            * 10
        )

    monkeypatch.setattr(writer, "_llm_with_retry", fake_llm_retry)

    plan = {
        "title": "跨节去重测试",
        "goal": "验证滚动波次摘要透传",
        "_bulk": True,
        "_evidence_pack": "一手指标：RULER-128K 达到 89.4%，显存 4.0GB。",
        "sections": [
            {"heading": "问题定义", "purpose": "交代瓶颈", "target_chars": 250, "figure": {"kind": "none"}},
            {"heading": "核心路由", "purpose": "拆解路由", "target_chars": 250, "figure": {"kind": "none"}},
            {"heading": "算子实现", "purpose": "内核融合", "target_chars": 250, "figure": {"kind": "none"}},
            {"heading": "实验结论", "purpose": "对比数据", "target_chars": 250, "figure": {"kind": "none"}},
        ],
    }
    res = asyncio.run(writer.write_sections(plan, "paper material"))
    assert len(res) == 4
    by_idx = {idx: p for idx, p in seen_prompts}
    # Every section receives the first-hand evidence pack
    assert "一手事实证据包" in by_idx[1]
    assert "89.4%" in by_idx[2]
    # Later wave (section 4) receives prior sections' summaries (sections 1, 2, 3) to prevent repetition
    assert "前序章节核心论点与已用案例" in by_idx[4]
    assert "Case-1" in by_idx[4]
    assert "Case-2" in by_idx[4] or "Case-3" in by_idx[4]


# ---------------------------------------------------------------------------
# 5. Category normalization, key_points_json, and hot_topic_tags persistence
# ---------------------------------------------------------------------------


def test_category_normalization_strictly_five_standards():
    standards = set(writer.STANDARD_PRIMARY_CATEGORIES)
    assert standards == {"AI模型", "AI基础设施", "AI应用", "AI安全", "AI产品"}
    for raw, ctx, expected in [
        ("AI-Infrastructure", "", "AI基础设施"),
        ("vllm 推理加速", "", "AI基础设施"),
        ("其他", "多智能体 MCP 编排框架", "AI应用"),
        ("未知乱填分类", "红队越狱攻防评测", "AI安全"),
        ("", "全新开源商业产品发布", "AI产品"),
        ("其他", "完全无关键词的文本", "AI模型"),
    ]:
        got = writer.normalize_primary_category(raw, context_text=ctx)
        assert got in standards
        assert got == expected


def test_publish_persists_standard_category_key_points_and_tags(tmp_path: Path, monkeypatch):
    db_file = tmp_path / "publish_test.db"

    async def _run():
        engine = create_async_engine(f"sqlite+aiosqlite:///{db_file}")
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        maker = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
        monkeypatch.setattr(graph, "async_session_maker", maker)
        monkeypatch.setattr(graph, "QUEUE_ROOT", tmp_path / "queue")

        draft = (
            "---\n"
            "title: FlashSparse 块稀疏长上下文推理\n"
            "slug: flashsparse-kv-cache\n"
            "summary: 块稀疏注意力与 Triton 融合算子将长上下文 KV Cache 显存压缩 4.2 倍。\n"
            "topic_date: '2026-12-19'\n"
            "primary_category: 其他\n"
            "tags: [KV Cache, 推理优化]\n"
            "sources:\n"
            "  - name: FlashSparse Paper\n"
            "    url: https://arxiv.org/abs/2612.01234\n"
            "---\n\n"
            "## 显存瓶颈定位\n\n长上下文推理的显存瓶颈主要来自 KV Cache 随序列长度线性增长。\n\n"
            "## 块级稀疏路由机制\n\n通过在线统计块级注意力权重并裁剪低分块，将 HBM 流量降低 68%。\n\n"
            "## RULER-128K 实测对比\n\n在 128K 长度下达到 89.4% 精度并实现 2.7 倍吞吐加速。\n"
        )
        plan = {
            "sections": [
                {"heading": "显存瓶颈定位", "purpose": "定位 128K 推理中 KV Cache 显存增长瓶颈", "key_points": ["长上下文 KV Cache 显存占主导"]},
                {"heading": "块级稀疏路由机制", "purpose": "拆解 Triton 融合块稀疏选择算子设计", "key_points": ["融合 top-k 路由减少 68% HBM 读写"]},
                {"heading": "RULER-128K 实测对比", "purpose": "对比 Full Attention 与 H2O 的精度和显存", "key_points": ["4.2x 显存压缩下保留 89.4% 精度"]},
            ]
        }

        tok = graph.RUN_CTX.set_task_ctx({"profile": "bulk", "bulk_topic": {"topic_genre": "推理优化与系统工程"}})
        try:
            res = await graph.publish({
                "topic": "FlashSparse",
                "primary_category": "其他",
                "topic_tag": "推理与部署",
                "draft_md": draft,
                "review_score": 91,
                "plan": plan,
                "sources": [],
            })
        finally:
            graph.RUN_CTX.reset_task_ctx(tok)

        hid = res.get("hotspot_id")
        assert hid is not None

        async with maker() as db:
            topic = (await db.execute(select(HotTopic).where(HotTopic.id == hid))).scalar_one()
            assert topic.primary_category in writer.STANDARD_PRIMARY_CATEGORIES
            assert topic.primary_category == "AI基础设施"
            assert isinstance(topic.key_points_json, dict)
            pts = topic.key_points_json.get("points") or []
            assert 3 <= len(pts) <= 5
            tag_rows = (
                await db.execute(
                    select(Tag.name)
                    .join(HotTopicTag, HotTopicTag.tag_id == Tag.id)
                    .where(HotTopicTag.topic_id == hid)
                )
            ).scalars().all()
            assert len(tag_rows) >= 2
            assert "KV Cache" in tag_rows
            assert "推理优化" in tag_rows

        await engine.dispose()

    asyncio.run(_run())


# ---------------------------------------------------------------------------
# 6. Full 30-day / 300-item dedupe window, semantic title overlap, scripts/worker
# ---------------------------------------------------------------------------


def test_dedupe_30d_300_window_and_semantic_title_overlap(tmp_path: Path, monkeypatch):
    # Verify default signature of recent_titles_for_dedupe and used_arxiv_ids_for_dedupe
    import inspect

    sig_titles = inspect.signature(graph.recent_titles_for_dedupe)
    assert sig_titles.parameters["days"].default == 30
    assert sig_titles.parameters["limit"].default == 300
    sig_arxiv = inspect.signature(graph.used_arxiv_ids_for_dedupe)
    assert sig_arxiv.parameters["days"].default == 30

    # Verify bulk.py no longer truncates recent_titles[:2000]
    bulk_src = (REPO_ROOT / "backend/app/services/hotspot_pipeline/bulk.py").read_text(encoding="utf-8")
    assert "recent_titles[:2000]" not in bulk_src

    # Verify bulk mode blocks already-used arXiv ID via RUN_CTX["used_arxiv_ids"]
    tok = graph.RUN_CTX.set_task_ctx({"used_arxiv_ids": {"2612.01234"}})
    try:
        with pytest.raises(RuntimeError, match="近 30 天已发布"):
            asyncio.run(
                bulk.plan_from_paper(
                    {"source": "arxiv_list", "external_id": "2612.01234", "title": "Dup Paper", "abstract": "A" * 300}
                )
            )
    finally:
        graph.RUN_CTX.reset_task_ctx(tok)

    # Verify semantic bigram/Jaccard title overlap catches rephrased duplicate topics
    existing = [
        "- [12-15] 推理集群中的 KV Cache 分层驱逐与显存压缩策略",
        "- [12-14] 具身智能机械臂动作分块控制入门",
    ]
    is_dup, score, hit = writer.check_title_duplicate("长上下文 KV Cache 显存压缩与分层驱逐方法", existing)
    assert is_dup is True
    assert score >= 0.50
    assert "KV Cache" in hit

    is_dup2, _, _ = writer.check_title_duplicate("MoE 专家并行跨节点通信拓扑设计", existing)
    assert is_dup2 is False


def test_harvest_enqueue_worker_and_verify_v3_tuning(tmp_path: Path, monkeypatch):
    # 1) harvest_topics: GH_TOKEN fallback, single-generic-keyword filtering, quality bonus
    ht = _load_script("scripts/bulk/harvest_topics.py", "harvest_topics_v3")
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    monkeypatch.setenv("GH_TOKEN", "ghp_test_token_only")
    assert ht.resolve_github_token() == "ghp_test_token_only"

    # Single bare generic keyword ("architecture") is filtered as low-signal preprint
    _, hits_weak = ht.classify("A Simple Architecture for Small Datasets")
    assert hits_weak == 1
    assert ht.is_low_signal_single_hit("A Simple Architecture for Small Datasets", hits_weak) is True

    # Specific high-signal keyword or multi-keyword combination passes
    _, hits_strong = ht.classify("FlashSparse: KV Cache Quantization with PagedAttention")
    assert hits_strong >= 2
    assert ht.is_low_signal_single_hit("FlashSparse: KV Cache Quantization with PagedAttention", hits_strong) is False

    # Open-source code + benchmark + HF upvotes bonus
    b_low, d_low = ht.compute_quality_bonus("Simple Note", "No code mentioned.")
    b_high, d_high = ht.compute_quality_bonus(
        "FlashSparse",
        "Ablation and benchmark show 2.7x speedup. Code is available at https://github.com/acme/flashsparse",
        github_repo="https://github.com/acme/flashsparse",
        hf_upvotes=60,
    )
    assert b_high > b_low + 20.0
    assert d_high > d_low + 15

    # 2) enqueue_jobs defaults: quota=50, curriculum-quota=12
    enq_src = (REPO_ROOT / "scripts/bulk/enqueue_jobs.py").read_text(encoding="utf-8")
    assert 'ap.add_argument("--quota", type=int, default=50)' in enq_src
    assert 'ap.add_argument("--curriculum-quota", type=int, default=12)' in enq_src

    # 3) Worker & section concurrency defaults lowered to 2 / 3
    with patch.dict(os.environ, {}, clear=False):
        os.environ.pop("HOTSPOT_SECTION_CONCURRENCY", None)
        assert writer.DEFAULT_BULK_SECTION_CONCURRENCY == 3
        assert writer.get_section_concurrency({"_bulk": True}) == 3
    worker_src = (REPO_ROOT / "backend/app/workers/hotspot_worker.py").read_text(encoding="utf-8")
    assert 'os.environ.get("HOTSPOT_WORKERS", "2")' in worker_src
    assert hotspot_worker.WORKERS == 2

    # 4) verify_articles v3 checks: accepts mermaid+table without fake SVG, rejects slop & unclosed fence & 来源待补
    va = _load_script("scripts/bulk/verify_articles.py", "verify_articles_v3")
    good_mermaid_only = (
        "## 架构\n\n"
        "```mermaid\nflowchart LR\n  A[\"输入\"] --> B[\"输出\"]\n```\n\n"
        "| 方法 | 延迟 |\n| --- | --- |\n| A | 10ms |\n"
    )
    assert va.verify_rows([(1, "精炼文章", good_mermaid_only)], nginx_origin="") == []

    slop_and_broken = (
        "## 架构\n\n账本账本账本，闭环闭环闭环。\n\n"
        "```python\ndef broken():\n"
        "\n## 参考资料\n- [来源待补](https://arxiv.org/)\n"
    )
    issues = va.verify_rows([(2, "坏文章", slop_and_broken)], nginx_origin="")
    joined = "\n".join(issues)
    assert "反Slop词频熔断" in joined
    assert "未闭合代码块" in joined
    assert "来源待补" in joined
