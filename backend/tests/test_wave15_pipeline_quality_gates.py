"""Wave 15 热点写稿流水线 quality_gates 模块化与排版自愈综合单测。

覆盖：
1. 代码块（```python / ```mermaid / ```bash / ~~~）与 `<!-- FIGURE: ... -->` 占位符 100% 原样保留零误伤；
2. 未闭合块级公式 `$$` 确定性自愈（章节边界 / EOF / FIGURE 前 / 正文段落前 / 单行缺闭合）与幂等性；
3. GFM 管道表格表头与分隔行列数偏差 1 列自动对齐修复（缺 1 列 / 多 1 列 / 转义管道符 / 对齐标记保留）；
4. 假占位 URL 清理（example.com / arxiv.org/abs/0000.00000 / github.com/user/repo / curriculum://）；
5. 2026 Anti-Slop 八股套话、高频修饰词、口头禅复读与伪证据占位符（[TODO]/[插入数据]/TBD）精准检出与去八股指令生成，
   同时验证硬核技术长文 0 误杀通过；
6. `graph.check_mermaid` 与 `graph.review` 无缝集成（自动排版自愈 + 审稿扣分 + 翻盘 revise + 局部修订指令注入）。
"""

from __future__ import annotations

import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.hotspot_pipeline import graph, quality_gates  # noqa: E402


# ---------------------------------------------------------------------------
# 1. 代码块与 <!-- FIGURE --> 占位符零误伤
# ---------------------------------------------------------------------------


def test_heal_preserves_code_blocks_mermaid_and_figure_placeholders_verbatim():
    code_block = (
        "```python\n"
        "# TODO: keep fake urls and unclosed $$ inside code untouched\n"
        'DEMO_URL = "https://example.com/api/v1"\n'
        'FAKE_REPO = "https://github.com/user/repo"\n'
        'MATH_STR = "$$\\nL = x + y"\n'
        "TABLE_STR = '''\n"
        "| col1 | col2 | col3 |\n"
        "| --- | --- |\n"
        "| 1 | 2 | 3 |\n"
        "'''\n"
        "```\n"
    )
    mermaid_block = (
        "```mermaid\n"
        "flowchart LR\n"
        '  A["输入特征"] --> B["块稀疏路由"]\n'
        "```\n"
    )
    tilde_block = (
        "~~~bash\n"
        "curl -s https://example.com/healthz\n"
        "echo '$$' && echo 'curriculum://test'\n"
        "~~~\n"
    )
    doc = (
        "---\n"
        'title: "Triton 块稀疏注意力内核实现"\n'
        "slug: triton-block-sparse\n"
        "---\n\n"
        "## 架构总览\n\n"
        "<!-- FIGURE: fig1_arch_overview -->\n\n"
        f"{mermaid_block}\n"
        "## 核心内核代码\n\n"
        "<!-- FIGURE: fig2_latency_curve -->\n\n"
        f"{code_block}\n"
        f"{tilde_block}"
    )

    healed = quality_gates.heal_markdown_artifacts(doc)
    assert code_block in healed
    assert mermaid_block in healed
    assert tilde_block in healed
    assert "<!-- FIGURE: fig1_arch_overview -->" in healed
    assert "<!-- FIGURE: fig2_latency_curve -->" in healed
    # 幂等性
    assert quality_gates.heal_markdown_artifacts(healed) == healed


# ---------------------------------------------------------------------------
# 2. 未闭合块级公式 $$ 自愈
# ---------------------------------------------------------------------------


def test_heal_unclosed_block_math_across_boundaries_and_keeps_valid_math():
    doc = (
        "## 损失函数推导\n\n"
        "策略优化目标函数定义如下：\n"
        "$$\n"
        r"\mathcal{L}(\theta) = \mathbb{E}[r(x, y)] - \beta D_{\mathrm{KL}}(\pi_\theta \| \pi_{\mathrm{ref}})"
        "\n\n"
        "## 显存开销\n\n"
        "单行已闭合公式保持不变：$$E = mc^2$$\n\n"
        "标准多行闭合公式保持不变：\n\n"
        "$$\n"
        "y = Wx + b\n"
        "$$\n\n"
        "缺少闭合定界符且紧跟配图占位符：\n\n"
        "$$\n"
        r"\text{KV}_{\text{mem}} = 2 \cdot L \cdot H \cdot d \cdot S"
        "\n\n"
        "<!-- FIGURE: kv_mem_chart -->\n\n"
        "## 末尾未闭合公式\n\n"
        "$$\\tau_l = \\text{quantile}(S_l, 1 - \\rho)\n\n"
        "其中 $\\rho$ 表示每层保留的稀疏块比例，实验取 0.25 达到最优平衡。\n\n"
        "$$\n"
        "\\text{Speedup} = \\frac{T_{\\text{dense}}}{T_{\\text{sparse}}}"
    )

    healed = quality_gates.heal_markdown_artifacts(doc)

    # 所有非代码块区域的 $$ 必须成对闭合（偶数次）
    assert healed.count("$$") % 2 == 0
    # 章节标题与 FIGURE 占位符不能被吞进公式块，且完整保留
    assert "## 显存开销" in healed
    assert "<!-- FIGURE: kv_mem_chart -->" in healed
    assert "单行已闭合公式保持不变：$$E = mc^2$$" in healed
    assert "其中 $\\rho$ 表示每层保留的稀疏块比例" in healed
    # 首个公式在 ## 显存开销 之前已经闭合
    idx_sec2 = healed.index("## 显存开销")
    assert healed[:idx_sec2].count("$$") == 2
    # 第二个未闭合公式在 <!-- FIGURE: kv_mem_chart --> 之前已经闭合
    idx_fig = healed.index("<!-- FIGURE: kv_mem_chart -->")
    assert healed[:idx_fig].count("$$") % 2 == 0
    # 幂等性
    assert quality_gates.heal_markdown_artifacts(healed) == healed


# ---------------------------------------------------------------------------
# 3. GFM 管道表格分隔行列数偏差 1 列自动对齐修复
# ---------------------------------------------------------------------------


def test_heal_gfm_table_separator_column_mismatch_minus_one_and_plus_one():
    doc = (
        "## 基准测试对比\n\n"
        "| 方法 | RULER-128K | 显存 (GB) | 加速比 |\n"
        "| --- | :---: | ---: |\n"
        "| Full Attention | 90.2% | 16.8 | 1.0x |\n"
        "| FlashSparse | 89.4% | 4.0 | 2.7x |\n\n"
        "## 多出 1 列分隔符的表格\n\n"
        "| 配置 | 延迟 | 吞吐 |\n"
        "| :--- | --- | ---: | --- |\n"
        "| FP8 | 12ms | 4200 tok/s |\n\n"
        "## 含转义管道符的表头\n\n"
        r"| 指标 (P50\|P99) | 数值 | 备注 |" + "\n"
        "| --- | --- |\n"
        "| 延迟 | 8.2ms | H100 |\n\n"
        "## 正常表格保持原样\n\n"
        "| A | B |\n"
        "|:---|---:|\n"
        "| 1 | 2 |\n"
    )

    healed = quality_gates.heal_markdown_artifacts(doc)

    # 1) 4 列表头 + 3 列分隔行 -> 自动补齐第 4 列，同时保留原有对齐标记
    assert "| --- | :---: | ---: | --- |" in healed
    # 2) 3 列表头 + 4 列分隔行 -> 自动裁剪至 3 列
    assert "| :--- | --- | ---: |" in healed
    assert "| :--- | --- | ---: | --- |" not in healed
    # 3) 转义管道符不误拆列，3 列表头 + 2 列分隔行 -> 补齐至 3 列
    assert "| --- | --- | --- |" in healed
    # 4) 原本匹配的表格保持原样不改格式
    assert "|:---|---:|" in healed
    # 幂等性
    assert quality_gates.heal_markdown_artifacts(healed) == healed


# ---------------------------------------------------------------------------
# 4. 假占位 URL 剥离（example.com / 0000.00000 / user/repo / curriculum://）
# ---------------------------------------------------------------------------


def test_heal_strips_fake_placeholder_urls_while_preserving_real_links():
    doc = (
        "## 延伸阅读\n\n"
        "可参考 [示例站点](https://example.com/docs/intro) 与 [前置课程](curriculum://embodied-zero-to-vla/lesson-1)，"
        "以及 [官方论文](https://arxiv.org/abs/2612.01234) 和 [vLLM 仓库](https://github.com/vllm-project/vllm)。\n"
        "不要保留裸占位链接 https://example.com/fake-path 或 https://arxiv.org/abs/0000.00000 在正文中。\n"
        "行内代码中的示例 URL `https://example.com/mock` 应保持不变。\n\n"
        "## 参考资料\n\n"
        "- [FlashSparse 原论文](https://arxiv.org/abs/2612.01234)\n"
        "- [假论文占位](https://arxiv.org/abs/0000.00000)\n"
        "- [模板仓库](https://github.com/user/repo)\n"
        "- [示例网页](https://example.com/blog/test)\n"
        "- [课程内部协议](curriculum://agent-engineering/ch-03)\n"
        "- [vLLM 官方实现](https://github.com/vllm-project/vllm)\n"
    )

    healed = quality_gates.heal_markdown_artifacts(doc)

    # 假链接全部清理（正文中剥离 URL 保留锚文本，参考资料整条剔除）
    assert "https://example.com/docs/intro" not in healed
    assert "https://example.com/fake-path" not in healed
    assert "https://example.com/blog/test" not in healed
    assert "0000.00000" not in healed
    assert "github.com/user/repo" not in healed
    assert "curriculum://" not in healed
    assert "可参考 示例站点 与 前置课程" in healed
    # 真实论文与仓库链接、以及行内代码中的示例 URL 100% 保留
    assert "[官方论文](https://arxiv.org/abs/2612.01234)" in healed
    assert "[vLLM 仓库](https://github.com/vllm-project/vllm)" in healed
    assert "- [FlashSparse 原论文](https://arxiv.org/abs/2612.01234)" in healed
    assert "- [vLLM 官方实现](https://github.com/vllm-project/vllm)" in healed
    assert "`https://example.com/mock`" in healed


# ---------------------------------------------------------------------------
# 5. 2026 Anti-Slop 探测器：精准检出 + 硬核长文 0 误杀
# ---------------------------------------------------------------------------


def test_audit_antislop_detects_cliches_catchphrases_and_fake_placeholders():
    slop_doc = (
        "---\n"
        'title: "AI 推理架构分析"\n'
        "---\n\n"
        "## 引言\n\n"
        "在当今人工智能飞速发展的时代，让我们一起深入探索这一前沿框架。\n"
        "毋庸置疑，这套架构性能极佳；毋庸置疑，它将在业界广泛普及。\n\n"
        "## 成本与收益\n\n"
        "要看清核心账本，我们必须先拆解核心账本，再彻底算清楚这笔账，才能算清楚这笔账。\n"
        "在 128K 序列长度下的吞吐数据为 [插入数据]，具体延迟 [TODO]，P99 指标 TBD。\n\n"
        "## 结语\n\n"
        "总而言之，本文不仅展示了框架优势，也展望未来，我们有理由相信它必将引领新一轮变革。\n"
    )

    res = quality_gates.audit_antislop_signals(slop_doc)
    assert res["passed"] is False
    assert res["penalty"] >= 15
    assert isinstance(res["issues"], list) and len(res["issues"]) >= 4
    assert isinstance(res["revision_directives"], list) and len(res["revision_directives"]) >= 4

    joined_issues = "\n".join(res["issues"])
    joined_directives = "\n".join(res["revision_directives"])
    assert "在当今人工智能飞速发展的" in joined_issues
    assert "让我们一起深入探索" in joined_issues
    assert "总而言之，本文不仅" in joined_issues
    assert "毋庸置疑" in joined_issues
    assert "核心账本" in joined_issues
    assert "算清楚这笔账" in joined_issues
    assert "[插入数据]" in joined_issues or "[TODO]" in joined_issues
    assert "TBD" in joined_issues
    assert "删除八股开场句式" in joined_directives
    assert "消除复读口头禅" in joined_directives
    assert "彻底清理伪证据/占位标记" in joined_directives


def test_audit_antislop_zero_false_positives_on_clean_hardcore_technical_article():
    clean_doc = (
        "---\n"
        'title: "FlashSparse 块稀疏长上下文推理内核解析"\n'
        "slug: flashsparse-kernel\n"
        "---\n\n"
        "## 显存带宽瓶颈定位\n\n"
        "在 128K 上下文推理场景下，Llama-3.1-8B 的 FP16 KV Cache 体积达到 16.8GB，decode 阶段严格受限于 HBM 带宽。\n"
        "为压低单步访存字节数，FlashSparse 按 64-token 块粒度统计注意力峰值，仅将 top-k 活跃块搬运至 SRAM。\n\n"
        "## Triton 融合算子与公式推导\n\n"
        "给定查询向量与块级摘要键向量，动态路由阈值定义为：\n\n"
        "$$\n"
        r"\tau_l = \text{quantile}\!\left(\max_{j \in B_m} \frac{q_i^\top k_j}{\sqrt{d}},\, 1 - \rho\right)"
        "\n$$\n\n"
        "核心伪代码实现如下（代码块注释内的占位符绝不触发正文误报）：\n\n"
        "```python\n"
        "# TODO: fuse fp8 dequant epilogue (TBD on Hopper WGMMA)\n"
        "# 在当今人工智能飞速发展的 核心账本 核心账本 算清楚这笔账 算清楚这笔账\n"
        "def select_active_blocks(q, k_summary, top_k=16):\n"
        "    scores = (q @ k_summary.transpose(-1, -2)) / (q.shape[-1] ** 0.5)\n"
        "    return scores.topk(top_k, dim=-1).indices\n"
        "```\n\n"
        "## RULER-128K 实测读数与边界\n\n"
        "| 方法 | RULER-128K (%) | KV 显存 (GB) | Prefill 加速比 |\n"
        "| --- | ---: | ---: | ---: |\n"
        "| Full Attention | 90.2 | 16.8 | 1.0x |\n"
        "| H2O | 81.5 | 4.2 | 1.8x |\n"
        "| FlashSparse | 89.4 | 4.0 | 2.7x |\n\n"
        "单次提及显存账本与推理闭环属于克制的工程表达；当输入序列低于 4K 时，块索引元数据开销会抵消稀疏收益，此时应回退稠密内核。\n\n"
        "## 参考资料\n\n"
        "- [FlashSparse Paper](https://arxiv.org/abs/2612.01234)\n"
        "- [vLLM Block Manager](https://github.com/vllm-project/vllm)\n"
    )

    res = quality_gates.audit_antislop_signals(clean_doc)
    assert res == {
        "passed": True,
        "penalty": 0,
        "issues": [],
        "revision_directives": [],
    }


# ---------------------------------------------------------------------------
# 6. graph.py 集成测试：check_mermaid 自动自愈 & review 反八股扣分与局部修订
# ---------------------------------------------------------------------------


def test_graph_check_mermaid_heals_math_table_and_fake_links_before_gating():
    prose = "块稀疏注意力通过分块索引降低高带宽显存访问延迟并保留长程依赖特征。" * 155
    # 故意包含 3 类可自愈瑕疵：未闭合 $$、表头 3 列但分隔行 2 列、参考资料混入假链接
    draft_with_fixable_defects = (
        "---\n"
        "title: 块稀疏注意力长上下文加速机制\n"
        "---\n\n"
        "## 核心机制\n\n"
        f"{prose}\n\n"
        "$$\n"
        "O = \\text{softmax}(QK^\\top / \\sqrt{d}) V\n\n"
        "## 实验对比\n\n"
        "| 方法 | 准确率 | 显存 |\n"
        "| --- | --- |\n"
        "| Full | 90.2% | 16.8GB |\n"
        "| Sparse | 89.4% | 4.0GB |\n\n"
        "```mermaid\n"
        "flowchart LR\n"
        '  A["输入序列"] --> B["块稀疏路由"]\n'
        "```\n\n"
        "```python\n"
        "def select_blocks(scores, k=16):\n"
        "    return scores.topk(k, dim=-1).indices\n"
        "```\n\n"
        "## 参考资料\n\n"
        "- [FlashSparse](https://arxiv.org/abs/2612.01234)\n"
        "- [假论文](https://arxiv.org/abs/0000.00000)\n"
        "- [示例](https://example.com/demo)\n"
    )

    res = asyncio.run(graph.check_mermaid({"draft_md": draft_with_fixable_defects, "plan": {"_bulk": True}}))
    assert res["mermaid_errors"] == []
    healed_out = res["draft_md"]
    assert healed_out.count("$$") == 2
    assert "| --- | --- | --- |" in healed_out
    assert "0000.00000" not in healed_out
    assert "example.com" not in healed_out
    assert "https://arxiv.org/abs/2612.01234" in healed_out


def test_graph_review_applies_antislop_penalty_and_directives(monkeypatch):
    captured_payloads: list[str] = []

    async def fake_guarded(llm, messages, **kw):
        captured_payloads.append(messages[1].content)
        # 即使 LLM 审稿员误给了 92 分 pass，确定性 Anti-Slop 门禁也必须扣分并翻盘为 revise
        return SimpleNamespace(
            content='{"verdict": "pass", "score": 92, "topic_tag": "推理与部署", "notes": ["结构完整"], "section_fixes": [], "summary": "ok"}'
        )

    monkeypatch.setattr(graph, "ainvoke_llm_guarded", fake_guarded)
    monkeypatch.setattr(graph, "_llm", lambda temperature=0: object())

    slop_draft = (
        "---\n"
        "title: 块稀疏注意力机制\n"
        "---\n\n"
        "## 导语\n\n"
        "在当今人工智能飞速发展的今天，让我们一起深入探索稀疏路由架构。\n\n"
        "## 成本剖析\n\n"
        "核心账本需要细算，核心账本决定了收益；此处延迟指标为 [插入数据]，吞吐待测 TBD。\n"
    )

    tok = graph.RUN_CTX.set_task_ctx({"profile": "bulk"})
    try:
        out = asyncio.run(
            graph.review({"mode": "bulk", "draft_md": slop_draft, "plan": {"_bulk": True}, "revision_round": 0})
        )
    finally:
        graph.RUN_CTX.reset_task_ctx(tok)

    assert captured_payloads
    assert "确定性反八股与伪证据审计预警" in captured_payloads[0]
    assert out["review_verdict"] == "revise"
    assert out["review_score"] < 92
    assert "反八股门禁" in out["review_notes"]
    assert "去八股指令" in out["review_notes"]
    # 精准定位到具体八股章节，支持下游手术刀局部修订
    fix_headings = [f["heading"] for f in out["review_section_fixes"]]
    assert "导语" in fix_headings
    assert "成本剖析" in fix_headings


def test_graph_review_passes_clean_article_without_false_penalty(monkeypatch):
    async def fake_guarded(llm, messages, **kw):
        return SimpleNamespace(
            content='{"verdict": "pass", "score": 91, "topic_tag": "推理与部署", "notes": ["证据扎实"], "section_fixes": [], "summary": "ok"}'
        )

    monkeypatch.setattr(graph, "ainvoke_llm_guarded", fake_guarded)
    monkeypatch.setattr(graph, "_llm", lambda temperature=0: object())

    clean_draft = (
        "---\n"
        "title: FlashSparse 块稀疏内核解析\n"
        "---\n\n"
        "## 核心机制\n\n"
        "通过 64-token 块粒度在线路由将 HBM 流量压低 68%，在 RULER-128K 上保持 89.4% 精度。\n"
    )
    tok = graph.RUN_CTX.set_task_ctx({"profile": "bulk"})
    try:
        out = asyncio.run(
            graph.review({"mode": "bulk", "draft_md": clean_draft, "plan": {"_bulk": True}, "revision_round": 0})
        )
    finally:
        graph.RUN_CTX.reset_task_ctx(tok)

    assert out["review_verdict"] == "pass"
    assert out["review_score"] == 91
    assert "反八股门禁" not in out["review_notes"]


# ---------------------------------------------------------------------------
# 7. LaTeX 定界符规范化（\(...\) / \[...\] -> $...$ / $$...$$）与对立排比套话熔断
# ---------------------------------------------------------------------------


def test_heal_normalizes_paren_and_bracket_latex_without_breaking_links_or_code():
    doc = (
        "---\n"
        'title: "嵌入模型对比损失"\n'
        "---\n\n"
        "## 损失推导\n\n"
        "以 \\(S_b\\) 表示第 \\(b\\) 个基准得分，均值定义为：\n\n"
        "\\[\n"
        "\\bar S_5 = \\frac{1}{5}\\sum_{b=1}^{5} S_b\n"
        "\\]\n\n"
        "单行独立公式也可自动归一化：\n\n"
        "\\[\\tilde z_{(d)} = \\frac{z_{1:d}}{\\|z_{1:d}\\|_2}\\]\n\n"
        "行内代码 `\\(x+y\\)` 和围栏代码必须原样保留：\n\n"
        "```python\n"
        'expr = r"\\(a+b\\) and \\[c=d\\]"\n'
        "```\n\n"
        "## 参考资料\n\n"
        "- [MLA \\[Deep Dive\\] 推理内存带宽剖析](https://blog.qianxi7988.me/articles/101)\n"
    )

    healed = quality_gates.heal_markdown_artifacts(doc)
    assert "以 $S_b$ 表示第 $b$ 个基准得分" in healed
    assert "$$\n\\bar S_5 = \\frac{1}{5}\\sum_{b=1}^{5} S_b\n$$" in healed
    assert "$$\n\\tilde z_{(d)} = \\frac{z_{1:d}}{\\|z_{1:d}\\|_2}\n$$" in healed
    # 行内代码、围栏代码块与参考资料中的转义方括号必须 100% 保持原样
    assert "`\\(x+y\\)`" in healed
    assert 'expr = r"\\(a+b\\) and \\[c=d\\]"' in healed
    assert "[MLA \\[Deep Dive\\] 推理内存带宽剖析](https://blog.qianxi7988.me/articles/101)" in healed
    # 严格幂等
    assert quality_gates.heal_markdown_artifacts(healed) == healed


def test_contrast_cliche_limit_in_audit_and_detect_slop():
    from app.services.hotspot_pipeline import writer

    within_limit = (
        "## 一、显存带宽瓶颈\n\n"
        "瓶颈不是算力不足，而是显存带宽受限。\n"
        "改进不是堆参数，而是改写分块调度。\n"
        "关键并非扩大批量，而是压缩键值缓存。\n"
    )
    assert writer.detect_slop_issues(within_limit) == []
    assert quality_gates.audit_antislop_signals(within_limit)["passed"] is True

    over_limit_and_h2 = (
        "## 一、CI/CD 吸引 Agent，不是因为它更炫，而是因为它更有结构\n\n"
        "重点不是发布按钮，而是合并前检查。\n"
        "瓶颈不是模型分数，而是测试环境隔离。\n"
        "目标并非替代工程师，而是接管重复回归。\n"
        "与其说是聊天助手，不如说是异步执行器。\n"
    )
    slop_errs = writer.detect_slop_issues(over_limit_and_h2)
    assert any("对立排比" in e or "不是/并非" in e for e in slop_errs)
    assert any("二级标题" in e for e in slop_errs)

    audit = quality_gates.audit_antislop_signals(over_limit_and_h2)
    assert audit["passed"] is False
    assert audit["penalty"] >= 9
    assert any("对立排比套话堆砌" in i for i in audit["issues"])
    assert any("二级标题含对立排比套话" in i for i in audit["issues"])

    meta_leak = "## 核心机制\n\n本次精修在原稿基础上补充了量化推导，按审稿意见删掉了重复段。\n"
    assert any("元话术" in e for e in writer.detect_slop_issues(meta_leak))
    meta_audit = quality_gates.audit_antislop_signals(meta_leak)
    assert meta_audit["passed"] is False
    assert any("元话术" in i for i in meta_audit["issues"])
