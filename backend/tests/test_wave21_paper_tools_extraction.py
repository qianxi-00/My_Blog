"""Wave 21 unit tests for arXiv HTML table sanitization, official repo extraction, and web_search ranking."""
from __future__ import annotations

import asyncio
import os
import re
import sys
from pathlib import Path
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from bs4 import BeautifulSoup

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "backend"))

from app.services.hotspot_pipeline import paper_tools, web_search  # noqa: E402


def _count_unescaped_gfm_cells(line: str) -> int:
    """Count GFM table cells by splitting ONLY on unescaped `|` delimiters."""
    s = line.strip()
    assert s.startswith("|") and s.endswith("|"), f"Not a valid GFM row: {line!r}"
    inner = s[1:-1]
    parts = re.split(r"(?<!\\)(?:\\\\)*\|", inner)
    # Use exact parity parser so `\\|` is also caught if ever produced!
    cells: list[str] = []
    buf: list[str] = []
    i = 0
    while i < len(inner):
        if inner[i] == "\\":
            bs_start = i
            while i < len(inner) and inner[i] == "\\":
                i += 1
            bs_count = i - bs_start
            if i < len(inner) and inner[i] == "|":
                if bs_count % 2 == 1:
                    buf.append("\\" * bs_count + "|")
                else:
                    buf.append("\\" * bs_count)
                    cells.append("".join(buf))
                    buf = []
                i += 1
                continue
            buf.append("\\" * bs_count)
            continue
        if inner[i] == "|":
            cells.append("".join(buf))
            buf = []
            i += 1
            continue
        buf.append(inner[i])
        i += 1
    cells.append("".join(buf))
    assert len(cells) >= len(parts) or len(cells) >= 1
    return len(cells)


# ---------------------------------------------------------------------------
# 1. arXiv HTML table cell sanitizer & GFM table alignment
# ---------------------------------------------------------------------------


def test_sanitize_arxiv_table_cell_escapes_pipes_and_strips_latex_noise():
    raw = "P(y|x)\u200b + \\hspace{2mm} |w|\n\t + \\vspace*{-3pt} \\quad \\|v\\|_2\ufeff"
    cleaned = paper_tools.sanitize_arxiv_table_cell(raw)

    assert "\n" not in cleaned
    assert "\t" not in cleaned
    assert "\u200b" not in cleaned
    assert "\ufeff" not in cleaned
    assert "\\hspace" not in cleaned
    assert "\\vspace" not in cleaned
    assert "\\quad" not in cleaned
    assert r"P(y\|x)" in cleaned
    assert r"\|w\|" in cleaned
    # Already-escaped LaTeX norm `\|v\|_2` must stay single-escaped `\|`, NOT broken into `\\|`
    assert r"\|v\|_2" in cleaned
    assert r"\\|" not in cleaned


def test_sanitize_arxiv_table_cell_truncation_never_leaves_dangling_backslash():
    # Build a string whose 20th char lands right on the backslash before `|`
    raw = ("a" * 19) + "|rest"
    cleaned = paper_tools.sanitize_arxiv_table_cell(raw, max_len=20)
    assert cleaned == "a" * 19
    assert not cleaned.endswith("\\")


def test_arxiv_ltx_tabular_with_conditional_prob_and_abs_preserves_exact_columns():
    html = """
    <html>
    <body>
      <article class="ltx_document">
        <h1 class="ltx_title">Conditional Policy Distillation</h1>
        <div class="ltx_abstract">
          <p>Abstract: Code is available at https://github.com/acme-ml/cond-distill.</p>
        </div>
        <section class="ltx_section">
          <h2>3 Experiments</h2>
          <figure class="ltx_table">
            <figcaption>Table 1: Evaluation of conditional likelihood and weight norm bounds.</figcaption>
            <table class="ltx_tabular">
              <tr>
                <th>Method</th>
                <th>Objective <math alttext="-\\log P(y|x)">-log P(y|x)</math></th>
                <th>Regularizer <math alttext="|w| + \\|w\\|_2">|w|</math></th>
                <th>Acc (%)</th>
              </tr>
              <tr>
                <td>Baseline\n\u200b\\hspace{4pt}</td>
                <td>P(y|x) = 0.81</td>
                <td>|w| &lt; 1.2</td>
                <td>84.5</td>
              </tr>
              <tr>
                <td>CondDistill</td>
                <td><math alttext="P(y|x, z) = 0.93">0.93</math></td>
                <td><math alttext="|w| \\le 0.4">0.4</math></td>
                <td>91.7</td>
              </tr>
            </table>
          </figure>
        </section>
      </article>
    </body>
    </html>
    """
    ev = paper_tools.extract_paper_evidence_from_html(
        html,
        html_url="https://arxiv.org/html/2612.09999",
    )
    assert len(ev["tables"]) == 1
    md = ev["tables"][0]["markdown"]
    lines = [ln for ln in md.splitlines() if ln.strip()]
    assert len(lines) == 4  # header + separator + 2 data rows

    # Every row (header, separator, all data rows) must have EXACTLY 4 GFM columns
    col_counts = [_count_unescaped_gfm_cells(ln) for ln in lines]
    assert col_counts == [4, 4, 4, 4], f"Broken GFM columns: {col_counts}\n{md}"

    assert r"P(y\|x)" in md
    assert r"P(y\|x, z)" in md
    assert r"\|w\|" in md
    assert r"\\|" not in md
    assert "\\hspace" not in md
    assert "\u200b" not in md


def test_normalize_extracted_gfm_table_repairs_uneven_rows_and_math_pipes():
    messy = """
    | Method | Metric $P(A|B)$ | Norm $|w|$ |
    | --- | --- |
    | Model A \\hspace{3pt} | 0.82 | 1.1 | extra-note |
    |  | 0.91 |
    """
    fixed = paper_tools.normalize_extracted_gfm_table(messy)
    lines = [ln for ln in fixed.splitlines() if ln.strip()]
    assert len(lines) == 4
    col_counts = [_count_unescaped_gfm_cells(ln) for ln in lines]
    assert col_counts == [4, 4, 4, 4], f"Unexpected column counts: {col_counts}\n{fixed}"
    assert r"$P(A\|B)$" in lines[0]
    assert r"$\|w\|$" in lines[0]
    assert "Col4" in lines[0]
    assert "\\hspace" not in fixed


def test_html_table_to_markdown_direct_call_handles_unconverted_math_tags():
    soup = BeautifulSoup(
        """
        <table class="ltx_tabular">
          <tr><th>Model</th><th>Loss <math alttext="P(y|x)">P</math></th><th>Penalty</th></tr>
          <tr><td>Ours</td><td>0.12</td><td><math alttext="|x|">|x|</math></td></tr>
        </table>
        """,
        "html.parser",
    )
    md = paper_tools._html_table_to_markdown(soup.find("table"))
    lines = [ln for ln in md.splitlines() if ln.strip()]
    assert [_count_unescaped_gfm_cells(ln) for ln in lines] == [3, 3, 3]
    assert r"$P(y\|x)$" in lines[0]
    assert r"$\|x\|$" in lines[2]


# ---------------------------------------------------------------------------
# 2. Official GitHub / HuggingFace repository extraction
# ---------------------------------------------------------------------------


def test_extract_paper_code_repositories_precision_noise_and_punctuation():
    doc = """
    <html>
    <head><script>var s = "https://github.com/script-org/script-repo";</script></head>
    <body>
      <header><a href="https://github.com/nav-org/header-repo">Header</a></header>
      <main>
        <p>
          Paper mirror: https://arxiv.org/abs/2610.22588 and https://huggingface.co/papers/2610.22588.
          Official code is hosted at (https://github.com/deepseek-ai/DeepSeek-V3.git),
          duplicate casing https://github.com/DeepSeek-AI/DeepSeek-V3.
          Also see [https://github.com/vllm-project/vllm/tree/main].
          Checkpoints: https://huggingface.co/Qwen/Qwen2.5-7B-Instruct,
          dataset: https://huggingface.co/datasets/open-r1/OpenR1-Math-220k;
          interactive demo: https://huggingface.co/spaces/acme-ai/vla-demo).
        </p>
        <p>
          Noise to drop:
          https://github.com/login
          https://github.com/features/actions
          https://github.com/user/repo
          https://github.com/owner/repo
          https://github.com/your-org/your-repo
          https://github.com/brucemiller/LaTeXML
          https://github.com/arxiv/html_feedback
          https://huggingface.co/docs/transformers
          https://huggingface.co/login
          https://huggingface.co/user/model
          https://github.com/acme-ai/banner.png
        </p>
      </main>
      <footer>
        <a href="https://github.com/ar5iv/ar5iv">ar5iv</a>
        <a href="https://github.com/footer-org/footer-only">Footer</a>
      </footer>
    </body>
    </html>
    """
    repos = paper_tools.extract_paper_code_repositories(doc)
    assert repos == [
        "https://github.com/deepseek-ai/DeepSeek-V3",
        "https://github.com/vllm-project/vllm",
        "https://huggingface.co/Qwen/Qwen2.5-7B-Instruct",
        "https://huggingface.co/datasets/open-r1/OpenR1-Math-220k",
        "https://huggingface.co/spaces/acme-ai/vla-demo",
    ]
    # Backward compatibility: extract_paper_links still includes HF papers while dropping user/repo noise
    links = paper_tools.extract_paper_links(doc, limit=10)
    assert "https://huggingface.co/papers/2610.22588" in links
    assert "https://github.com/user/repo" not in links
    assert "https://github.com/brucemiller/LaTeXML" not in links


def test_extract_paper_evidence_mounts_code_repositories_in_payload_and_summary():
    html = """
    <html>
    <body>
      <article class="ltx_document">
        <h1 class="ltx_title">SparseAttn-v2</h1>
        <div class="ltx_abstract">
          <p>Abstract: We open-source code at https://github.com/flash-lab/sparse-attn-v2. and weights at https://huggingface.co/flash-lab/sparse-attn-7b).</p>
        </div>
        <section class="ltx_section">
          <h2>1 Introduction</h2>
          <p>Sparse attention significantly reduces KV cache memory while maintaining long-context recall across benchmarks.</p>
        </section>
      </article>
    </body>
    </html>
    """
    ev = paper_tools.extract_paper_evidence_from_html(html, html_url="https://arxiv.org/html/2612.05555")
    assert ev["code_repositories"] == [
        "https://github.com/flash-lab/sparse-attn-v2",
        "https://huggingface.co/flash-lab/sparse-attn-7b",
    ]
    assert "官方开源代码与模型仓库" in ev["formatted"]
    assert "https://github.com/flash-lab/sparse-attn-v2" in ev["formatted"]
    assert "https://huggingface.co/flash-lab/sparse-attn-7b" in ev["formatted"]


# ---------------------------------------------------------------------------
# 3. web_search URL normalization, dedup, authority ranking & hard whitelist guard
# ---------------------------------------------------------------------------


def test_deduplicate_and_rank_search_hits_strips_utm_drops_placeholders_and_ranks_authority():
    original_hits = [
        {
            "title": "Dead placeholder",
            "url": "https://example.com/fake-benchmark",
            "snippet": "should be dropped",
        },
        {
            "title": "Localhost leak",
            "url": "http://localhost:8000/internal",
            "snippet": "should be dropped",
        },
        {
            "title": "Subdomain placeholder",
            "url": "https://docs.example.org/foo",
            "snippet": "should be dropped",
        },
        {
            "title": "Non-HTTP link",
            "url": "curriculum://track/1",
            "snippet": "should be dropped",
        },
        {
            "title": "Random Tech Blog A",
            "url": "https://random-tech-digest.io/post/flash-attn/?utm_source=twitter&utm_medium=social",
            "snippet": "Short summary",
        },
        {
            "title": "NVIDIA Official Blog",
            "url": "https://developer.nvidia.com/blog/fp8-training/?utm_campaign=launch#sec1",
            "snippet": "Official FP8 guide",
        },
        {
            "title": "arXiv Paper (HTTP + UTM)",
            "url": "http://www.arxiv.org/abs/2610.22588/?utm_source=hn&fbclid=abc123",
            "snippet": "Short",
        },
        {
            "title": "arXiv Paper (HTTPS duplicate with richer snippet)",
            "url": "https://arxiv.org/abs/2610.22588#abstract",
            "snippet": "Agentic-SAG2 zero-vector multi-hop hypergraph retrieval paper with full benchmarks.",
        },
        {
            "title": "GitHub Repo with semantic query",
            "url": "https://github.com/vllm-project/vllm/?tab=readme&utm_source=newsletter",
            "snippet": "High-throughput LLM serving engine",
        },
        {
            "title": "HuggingFace Model",
            "url": "https://huggingface.co/deepseek-ai/DeepSeek-V3/",
            "snippet": "Open weights release",
        },
        {
            "title": "Random Tech Blog A duplicate",
            "url": "https://www.random-tech-digest.io/post/flash-attn",
            "snippet": "Short summary",
        },
    ]
    snapshot_urls = [h["url"] for h in original_hits]

    ranked = web_search.deduplicate_and_rank_search_hits(original_hits)

    # Pure function: caller input must not be mutated
    assert [h["url"] for h in original_hits] == snapshot_urls

    urls = [h["url"] for h in ranked]
    assert len(urls) == 5

    # Dead placeholder & non-http domains completely removed
    assert not any("example.com" in u or "example.org" in u or "localhost" in u or "curriculum://" in u for u in urls)

    # Tier 1 (arxiv / github / huggingface) strictly before Tier 2 (official NVIDIA blog) before Tier 3 (general web)
    assert urls[:3] == [
        "https://arxiv.org/abs/2610.22588",
        "https://github.com/vllm-project/vllm?tab=readme",
        "https://huggingface.co/deepseek-ai/DeepSeek-V3",
    ]
    assert urls[3] == "https://developer.nvidia.com/blog/fp8-training"
    assert urls[4] == "https://random-tech-digest.io/post/flash-attn"

    # Merged arXiv duplicate upgraded to https + kept richer snippet
    assert "Agentic-SAG2" in ranked[0]["snippet"]


def test_search_web_integrates_dedup_ranking_and_preserves_deepseek_whitelist_guard(monkeypatch):
    web_search.reset_search_state()
    http_calls: list[str] = []

    class FakeResp:
        def __init__(self, status_code: int, body: dict[str, Any]):
            self.status_code = status_code
            self._body = body

        def json(self) -> dict[str, Any]:
            return self._body

    class FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url: str, json: dict[str, Any] | None = None, headers: dict[str, str] | None = None):
            http_calls.append(url)
            return FakeResp(
                200,
                {
                    "code": 0,
                    "data": {
                        "results": [
                            {"title": "Fake", "url": "https://example.com/spam", "snippet": "spam"},
                            {"title": "Blog", "url": "https://someblog.dev/a/?utm_source=x", "snippet": "blog"},
                            {"title": "Paper", "url": "https://arxiv.org/abs/2612.00001/?utm_medium=y", "snippet": "paper"},
                            {"title": "Paper dup", "url": "https://arxiv.org/abs/2612.00001", "snippet": "paper full"},
                        ]
                    },
                },
            )

    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)

    async def _run():
        env = {
            "ANYSEARCH_API_KEYS": "dummy-wave21-key",
            "ANYSEARCH_API_BASE": "https://anysearch.test",
            "DEEPSEEK_SEARCH_API_KEY": "dummy-ds-wave21-key",
            "DEEPSEEK_SEARCH_API_BASE": "https://deepseek.test",
        }
        with patch.dict(os.environ, env, clear=False):
            hits = await web_search.search_web("sparse attention kv cache", max_results=6)
            assert [h["url"] for h in hits] == [
                "https://arxiv.org/abs/2612.00001",
                "https://someblog.dev/a",
            ]

            # Hard whitelist guard MUST remain intact and block every LLM/model endpoint with zero HTTP calls
            assert web_search._ALLOWED_DEEPSEEK_PATHS == frozenset({"/v1/tools/search", "/v1/tools/fetch"})
            before = len(http_calls)
            for forbidden in ("/v1/chat/completions", "/v1/completions", "/v1/models", "/v1/responses"):
                with pytest.raises(AssertionError, match="Blocked disallowed DeepSeek path"):
                    await web_search._deepseek_tool_post(forbidden, {"model": "deepseek-chat", "messages": []})
            assert len(http_calls) == before

    asyncio.run(_run())
    web_search.reset_search_state()
