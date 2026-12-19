"""Wave 17 Hotspot Pipeline SVG Infographic Engine (charts.py) test suite.

Covers:
1. Strict XML zero-breakage & control-char stripping & XSS/remote-font defense across all 6 SVG renderers.
2. A11y contract (`role="img"`, `<title>`, `<desc>`, safe academic font stack, 0 `<script>`).
3. CJK double-width + ASCII single-width visual width estimation & anti-overlap wrapping/clipping.
4. Real Markdown quantitative metric extraction (`extract_quantitative_metrics_from_markdown`)
   and publication-grade benchmark/delta SVG rendering (`render_quantitative_benchmark_svg`).
5. Wave 2 Anti-Fake-Chart iron rule: zero-number / single-number / date-or-code-only Markdown
   must NEVER fabricate placeholder or fake quantitative SVGs.
"""
from __future__ import annotations

import json
from pathlib import Path
import sys
import xml.etree.ElementTree as ET

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.hotspot_pipeline import charts, paper_tools  # noqa: E402


SVG_NS = "http://www.w3.org/2000/svg"


def _assert_publication_svg_contract(svg: str) -> ET.Element:
    """Assert strict XML well-formedness, A11y nodes, zero <script>, zero remote font/URL requests."""
    assert svg and "<svg" in svg and "</svg>" in svg
    root = ET.fromstring(svg)
    assert root.tag == f"{{{SVG_NS}}}svg"
    assert root.attrib.get("role") == "img"
    assert root.attrib.get("viewBox")
    assert root.attrib.get("aria-labelledby")

    font_family = root.attrib.get("font-family", "")
    assert "Inter" in font_family
    assert "PingFang SC" in font_family
    assert "Microsoft YaHei" in font_family
    assert "monospace" in font_family

    titles = [el for el in root.iter() if el.tag.rsplit("}", 1)[-1] == "title"]
    descs = [el for el in root.iter() if el.tag.rsplit("}", 1)[-1] == "desc"]
    assert len(titles) >= 1 and (titles[0].text or "").strip()
    assert len(descs) >= 1 and (descs[0].text or "").strip()

    for elem in root.iter():
        local_tag = elem.tag.rsplit("}", 1)[-1].lower()
        assert local_tag not in ("script", "foreignobject"), f"Forbidden SVG element: {local_tag}"
        if local_tag == "style" and elem.text:
            assert "http://" not in elem.text.lower()
            assert "https://" not in elem.text.lower()
            assert "@import" not in elem.text.lower()
        for attr_k, attr_v in elem.attrib.items():
            k_local = attr_k.rsplit("}", 1)[-1].lower()
            assert not k_local.startswith("on"), f"Forbidden event handler attr: {attr_k}"
            if k_local in ("href", "style"):
                assert "http://" not in str(attr_v).lower()
                assert "https://" not in str(attr_v).lower()
                assert "@import" not in str(attr_v).lower()

    assert charts._validate_svg_xml(svg) is True
    return root


# ---------------------------------------------------------------------------
# 1. XML Zero-Breakage, Special Chars, Control Chars, A11y & Security Guard
# ---------------------------------------------------------------------------


def test_all_renderers_handle_xml_special_chars_control_chars_and_a11y():
    nasty = 'A < B & C > D "quoted" \'single\' \x00\x07\x0b\x0c\x1f\x7f\ufffe<script>alert(1)</script>'

    svg_flow = charts.render_architecture_flow_svg(
        {
            "title": f"长上下文稀疏注意力架构 {nasty}",
            "subtitle": "满足 O(N log N) < O(N^2) & 显存 <= 4GB",
            "stages": [
                {"name": "输入分块 & <Token> 编码", "detail": "处理 Q < K & V > 0\x00 的输入张量", "badge": "FP8 & <1ms", "data_out": "x∈R^(B×L)"},
                {"name": "动态稀疏路由 <Top-K>", "detail": '裁剪权重 < "0.01" 且保留 \'核心\' 块', "badge": "核心创新", "highlight": True, "data_out": "mask & idx"},
                {"name": "融合 Softmax 输出", "detail": "<script>evil()</script> 仅作为纯文本安全转义", "badge": "Triton"},
            ],
            "takeaway": "当 L >= 128K & batch > 1 时，延迟 < 18ms 且零精度崩塌",
        }
    )

    svg_example = charts.render_worked_example_svg(
        {
            "title": f"端到端数学不等式实例推演 {nasty}",
            "subtitle": "验证 α < 0.05 & β > 1e-4 的数值演化",
            "input_box": {"label": "输入 <Q, K, V>", "value": 'seq="128K" & threshold < 0.01\x00'},
            "steps": [
                {"title": "步骤 1：阈值过滤 (< τ)", "detail": "过滤 attention < 0.005 & 保留 Top-K", "data_out": "kept=16 < 64"},
                {"title": "步骤 2：误差检验", "detail": "max|O - Ô| < 1e-3 & <script>x</script>", "data_out": "Δ=0.0004"},
            ],
            "output_box": {"label": "输出 <O>", "value": "accuracy=89.4% & speedup > 2.7x"},
        }
    )

    svg_compare = charts.render_comparison_matrix_svg(
        {
            "title": f"基线 vs 新方案多维矩阵 {nasty}",
            "subtitle": "精度 >= 89% & 延迟 < 20ms",
            "metrics": [
                {"name": "准确率 (>85%)", "unit": "%"},
                {"name": "延迟 (<20ms)", "unit": "ms"},
                {"name": "开源协议 & 备注", "unit": ""},
            ],
            "items": [
                {"name": "Full Attention <Baseline>", "scores": [90.2, 42.5, "Apache-2.0 & CUDA"], "note": "O(N^2) > 显存上限"},
                {"name": "FlashSparse <Ours> & FP8", "scores": [89.4, 15.8, "MIT & Triton <v3>"], "note": "loss < 0.01\x07 稳定收敛", "highlight": True},
            ],
            "takeaway": "FlashSparse 延迟 < 16ms & 精度差 < 1%",
        }
    )

    svg_bar = charts.render_bar_chart(
        ["模型 <Name>", "RULER-128K (%) & <Acc>"],
        [
            ["Full Attention & FP16", "90.2%"],
            ["H2O <Baseline>", "81.5%"],
            ['FlashSparse "v2" <Ours>\x00', "89.4%"],
        ],
        1,
        f"RULER-128K 实测读数 {nasty}",
    )

    svg_outline = charts.render_outline(
        f"## 1. 背景与瓶颈 <O(N^2)>\n\n正文\n\n"
        f"## 2. 核心机制 & <Top-K> 路由\n\n正文\n\n"
        f"## 3. 实验读数 & 误差 < 0.01\x00\n\n正文\n"
    )
    assert svg_outline is not None

    svg_bench = charts.render_quantitative_benchmark_svg(
        {
            "title": f"定量对比 <Benchmark> {nasty}",
            "metric": "RULER-128K & <Acc>",
            "unit": "%",
            "higher_is_better": True,
            "items": [
                {"label": "Full Attention <FP16>", "value": 90.2},
                {"label": "H2O & Eviction", "value": 81.5},
                {"label": 'FlashSparse "Ours" <script>x</script>', "value": 89.4},
            ],
        }
    )

    for svg in (svg_flow, svg_example, svg_compare, svg_bar, svg_outline, svg_bench):
        _assert_publication_svg_contract(svg)
        assert "<script>" not in svg.lower()
        assert "\x00" not in svg
        assert "\x07" not in svg
        assert "\ufffe" not in svg


def test_validate_svg_xml_rejects_missing_a11y_script_and_remote_fonts():
    valid = charts.render_bar_chart(["方法", "分数"], [["A", 80], ["B", 92]], 1, "测试")
    assert charts._validate_svg_xml(valid) is True

    # Missing role="img"
    assert charts._validate_svg_xml(
        '<svg xmlns="http://www.w3.org/2000/svg"><title>T</title><desc>D</desc></svg>'
    ) is False
    # Missing <desc>
    assert charts._validate_svg_xml(
        '<svg xmlns="http://www.w3.org/2000/svg" role="img"><title>T</title></svg>'
    ) is False
    # Embedded <script>
    assert charts._validate_svg_xml(
        '<svg xmlns="http://www.w3.org/2000/svg" role="img"><title>T</title><desc>D</desc><script>alert(1)</script></svg>'
    ) is False
    # Event handler attribute
    assert charts._validate_svg_xml(
        '<svg xmlns="http://www.w3.org/2000/svg" role="img" onload="alert(1)"><title>T</title><desc>D</desc></svg>'
    ) is False
    # Remote font @import
    assert charts._validate_svg_xml(
        '<svg xmlns="http://www.w3.org/2000/svg" role="img"><title>T</title><desc>D</desc>'
        '<style>@import url(https://fonts.googleapis.com/css2?family=Inter);</style></svg>'
    ) is False


# ---------------------------------------------------------------------------
# 2. CJK/ASCII Visual Width Estimator & Anti-Overlap Layout
# ---------------------------------------------------------------------------


def test_cjk_ascii_visual_width_and_anti_overlap_wrapping():
    # CJK fullwidth characters must estimate strictly wider than ASCII letters of same char count
    w_cjk = charts.estimate_visual_width("深度学习", 12.0)
    w_ascii = charts.estimate_visual_width("deep", 12.0)
    assert w_cjk > w_ascii * 1.5

    # Long hyphenated English model name wraps cleanly within pixel budget without overflow
    long_model = "DeepSeek-V4.1-1214-Instruct-FP8-LongContext-SparseAttention"
    lines = charts.wrap_mixed_text(long_model, max_px=190.0, font_size=12.5, max_lines=2, bold=True)
    assert len(lines) == 2
    for ln in lines:
        assert charts.estimate_visual_width(ln, 12.5, bold=True) <= 205.0

    # Long Chinese title + tag pill in header must never collide horizontally
    long_cn_title = "面向超长上下文多智能体推理集群的块级动态稀疏注意力与分层显存压缩架构全景深度评测报告"
    svg_bench = charts.render_quantitative_benchmark_svg(
        {
            "title": long_cn_title,
            "metric": "RULER-128K 综合准确率",
            "unit": "%",
            "items": [
                {"label": "DeepSeek-V4.1-1214-Instruct-FP8（块稀疏全功能长上下文版本）", "value": 92.4},
                {"label": "Baseline-Dense-Transformer-70B-BF16-StandardAttention", "value": 84.1},
                {"label": "超长中文方案名称测试：多阶段分层驱逐量化推理引擎旗舰版", "value": 88.7},
            ],
        }
    )
    root = _assert_publication_svg_contract(svg_bench)

    # Check header title text never reaches the top-right pill rect
    rects = [el for el in root.iter() if el.tag.rsplit("}", 1)[-1] == "rect"]
    texts = [el for el in root.iter() if el.tag.rsplit("}", 1)[-1] == "text"]
    pill_rects = [r for r in rects if r.attrib.get("y") == "22" and r.attrib.get("height") == "24"]
    assert pill_rects, "Header tag pill must exist"
    pill_x = float(pill_rects[0].attrib["x"])
    header_title_el = next(t for t in texts if t.attrib.get("x") == "34" and t.attrib.get("y") == "39")
    rendered_title_w = charts.estimate_visual_width(header_title_el.text or "", 18.0, bold=True)
    assert 34.0 + rendered_title_w <= pill_x - 4.0

    # Verify long model names wrap into 2 <tspan> lines inside the left label column
    multiline_label_texts = [
        t for t in texts if float(t.attrib.get("x", "0")) <= 32.0 and len(list(t)) == 2
    ]
    assert len(multiline_label_texts) >= 2

    # Comparison matrix with ultra-long model names must also parse & wrap without crossing divider
    svg_cmp = charts.render_comparison_matrix_svg(
        {
            "title": long_cn_title,
            "metrics": [
                {"name": "RULER-128K 长上下文综合准确率", "unit": "%"},
                {"name": "首字输出延迟 TTFT", "unit": "ms"},
            ],
            "items": [
                {"name": long_model, "scores": [91.8, 14.2], "note": "支持 128K 零降级推理"},
                {"name": "超长中文对照基线模型全注意力版本", "scores": [85.3, 48.6], "note": "显存随序列线性膨胀"},
            ],
        }
    )
    _assert_publication_svg_contract(svg_cmp)


# ---------------------------------------------------------------------------
# 3. Real Markdown Quantitative Extraction & Benchmark SVG vs Anti-Fake Guard
# ---------------------------------------------------------------------------


def test_extract_quantitative_metrics_from_markdown_experiment_table_and_render():
    md = (
        "---\n"
        "title: FlashSparse 长上下文推理实测\n"
        "topic_date: '2026-12-19'\n"
        "---\n\n"
        "## 核心机制\n\n"
        "```python\n"
        "# 代码块里的数字绝不能被误抽\n"
        "dummy_a = 99.9\n"
        "dummy_b = 12.3\n"
        "```\n\n"
        "## 实验与读数\n\n"
        "| 模型方案 | RULER-128K 准确率 (%) | 端到端延迟 | KV 显存 |\n"
        "| --- | --- | --- | --- |\n"
        "| **Full Attention** | 90.2% | 1.2s | 16.8 GB |\n"
        "| `H2O` | 81.5% | 620ms | 4.2 GB |\n"
        "| **FlashSparse (Ours)** | 89.4% | 440ms | 4.0 GB |\n\n"
        "## 参考资料\n\n"
        "- [FlashSparse](https://arxiv.org/abs/2612.01234)\n"
    )

    extracted = charts.extract_quantitative_metrics_from_markdown(md)
    assert extracted is not None
    assert extracted["source_kind"] == "table"
    assert extracted["anchor"] == "实验与读数"
    assert len(extracted["items"]) == 3
    labels = [it["label"] for it in extracted["items"]]
    assert "Full Attention" in labels
    assert "H2O" in labels
    assert "FlashSparse (Ours)" in labels

    svg = charts.render_quantitative_benchmark_svg(extracted)
    root = _assert_publication_svg_contract(svg)
    # Determinism check
    assert svg == charts.render_quantitative_benchmark_svg(extracted)
    # Direct Markdown passthrough also works deterministically
    assert svg == charts.render_quantitative_benchmark_svg(md)
    # Gridlines (dashed vertical lines) & winner star marker present
    dashed_lines = [
        el for el in root.iter()
        if el.tag.rsplit("}", 1)[-1] == "line" and el.attrib.get("stroke-dasharray")
    ]
    assert len(dashed_lines) >= 3
    assert "★ " in svg
    assert "FlashSparse (Ours)" in svg


def test_extract_mixed_time_units_and_signed_waterfall_delta():
    # Mixed s + ms in latency table normalizes cleanly and infers lower-is-better
    md_latency = (
        "## 推理延迟实测\n\n"
        "| 引擎 | 首字延迟 |\n"
        "| --- | --- |\n"
        "| vLLM-Base | 1.2s |\n"
        "| SGLang-Radix | 640ms |\n"
        "| FlashSparse-Triton | 420ms |\n"
    )
    ext = charts.extract_quantitative_metrics_from_markdown(md_latency)
    assert ext is not None
    assert ext["higher_is_better"] is False
    assert ext["unit"] == "ms"
    vals = {it["label"]: it["value"] for it in ext["items"]}
    assert vals["vLLM-Base"] == pytest.approx(1200.0)
    assert vals["SGLang-Radix"] == pytest.approx(640.0)
    assert vals["FlashSparse-Triton"] == pytest.approx(420.0)
    svg_lat = charts.render_quantitative_benchmark_svg(ext)
    _assert_publication_svg_contract(svg_lat)
    assert "越低越优" in svg_lat

    # Signed positive/negative delta waterfall SVG
    svg_delta = charts.render_quantitative_benchmark_svg(
        {
            "title": "消融模块相对基线精度增益",
            "metric": "MMLU 增益",
            "unit": "%",
            "higher_is_better": True,
            "items": [
                {"label": "静态剪枝", "value": -3.4},
                {"label": "动态块路由", "value": 4.2},
                {"label": "动态路由 + 融合 Softmax", "value": 7.8},
            ],
        }
    )
    _assert_publication_svg_contract(svg_delta)
    assert "增量瀑布" in svg_delta


def test_extract_quantitative_metrics_from_prose_without_table():
    md_prose = (
        "## 实测对比\n\n"
        "在 RULER-128K 长上下文评测中，核心方法对比如下：\n\n"
        "- Full Attention: 90.2%\n"
        "- H2O: 81.5%\n"
        "- FlashSparse: 89.4%\n"
    )
    ext = charts.extract_quantitative_metrics_from_markdown(md_prose)
    assert ext is not None
    assert ext["source_kind"] == "prose"
    assert ext["unit"] == "%"
    assert len(ext["items"]) == 3
    svg = charts.render_quantitative_benchmark_svg(ext)
    _assert_publication_svg_contract(svg)
    assert "90.2%" in svg
    assert "89.4%" in svg


def test_wave2_anti_fake_chart_guard_blocks_non_numeric_and_noise_markdown(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(charts, "_FIGURE_STAGE", tmp_path)
    monkeypatch.setattr(paper_tools, "_FIGURE_STAGE", tmp_path)

    # 1) Pure qualitative prose (0 numbers) -> must NEVER fabricate fake chart
    md_no_numbers = (
        "---\ntitle: 架构演进综述\n---\n\n"
        "## 背景与动机\n\n现代大模型推理系统面临内存墙与通信瓶颈。\n\n"
        "## 机制分析\n\n通过异构调度与流水线重叠降低空泡率。\n\n"
        "## 工程落地\n\n结合业务负载特征选择合适的并行切分策略。\n"
    )
    assert charts.extract_quantitative_metrics_from_markdown(md_no_numbers) is None
    assert charts.render_quantitative_benchmark_svg(md_no_numbers) == ""
    assert charts.stage_chart("no-num", md_no_numbers) is None

    # 2) Only years, versions, dates, code block numbers, and reference arXiv IDs -> must NOT extract
    md_noise_only = (
        "---\ntitle: 系统版本记录\ntopic_date: '2026-12-19'\n---\n\n"
        "## 版本演进\n\n"
        "自 2024 年发布 v1.0.0 至 2026 年发布 v2.3.1，项目历经 3 个里程碑。\n\n"
        "| 序号 | 发布年份 | 版本 |\n"
        "| --- | --- | --- |\n"
        "| 1 | 2024 | v1.0.0 |\n"
        "| 2 | 2025 | v2.0.0 |\n"
        "| 3 | 2026 | v2.3.1 |\n\n"
        "```python\n"
        "# 代码块里的百分比不应被当成正文实验对比\n"
        "model_a = '95.2%'\n"
        "model_b = '88.1%'\n"
        "```\n\n"
        "## 参考资料\n\n"
        "- [Paper A](https://arxiv.org/abs/2612.01234) 准确率 91.2%\n"
        "- [Paper B](https://arxiv.org/abs/2612.05678) 准确率 84.3%\n"
    )
    assert charts.extract_quantitative_metrics_from_markdown(md_noise_only) is None
    assert charts.render_quantitative_benchmark_svg(md_noise_only) == ""

    # 3) Single metric only (< 2 verifiable entries) -> must NOT fabricate a second bar
    md_single = (
        "## 实测\n\n"
        "- FlashSparse: 89.4%\n"
    )
    assert charts.extract_quantitative_metrics_from_markdown(md_single) is None
    assert charts.render_quantitative_benchmark_svg(md_single) == ""
    assert charts.render_quantitative_benchmark_svg([{"label": "OnlyOne", "value": 89.4}]) == ""
    assert charts.render_quantitative_benchmark_svg(None) == ""
    assert charts.stage_svg_diagram("slug", "bad-bench", "diagram_benchmark", {"items": [{"label": "A", "value": 1}]}, "cap") is None


def test_stage_svg_diagram_and_stage_chart_integration(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(charts, "_FIGURE_STAGE", tmp_path)
    monkeypatch.setattr(paper_tools, "_FIGURE_STAGE", tmp_path)

    spec = {
        "title": "RULER-128K 实测基准",
        "metric": "准确率",
        "unit": "%",
        "items": [
            {"label": "Full Attention", "value": 90.2},
            {"label": "FlashSparse", "value": 89.4},
        ],
    }
    manifest_raw = charts.stage_svg_diagram("bench-slug", "bench-1", "diagram_benchmark", spec, "RULER-128K 对比", anchor="实验与读数")
    assert manifest_raw is not None
    manifest = json.loads(manifest_raw)
    entry = manifest["staged"][0]
    assert entry["url"].startswith("/figures/")
    staged_svg = Path(entry["host_path"]).read_text(encoding="utf-8")
    _assert_publication_svg_contract(staged_svg)

    # stage_chart with prose quantitative metrics (no table) stages valid benchmark SVG
    md_prose = "## 性能对比\n\n- 基线引擎: 42.5ms\n- 新融合引擎: 15.8ms\n"
    chart_man = charts.stage_chart("prose-slug", md_prose)
    assert chart_man is not None
    chart_entry = json.loads(chart_man)["staged"][0]
    staged_prose_svg = Path(chart_entry["host_path"]).read_text(encoding="utf-8")
    _assert_publication_svg_contract(staged_prose_svg)
