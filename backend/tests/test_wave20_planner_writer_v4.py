"""Wave 20 定时写稿 Agent（planner.py & writer.py）v4 硬核去八股与结构自洽进化综合单测。

覆盖：
1. `planner.ensure_blueprint_visual_and_code_quotas`：
   - 纯函数零输入污染、完整保留原有字段与私有元信息；
   - 缺图（Mermaid < 2）/ 缺表（Table < 2）/ 缺代码（Code < 1）蓝图的按章节语义精准补齐；
   - 已部分配置 `paper`/`mermaid`/`table` 时不覆写已有配图，仅补差额；
   - 已达标蓝图零冗余叠加与严格幂等性；
   - 自动挂载于 `_plan_once` 与 `normalize_structure` 出口；
   - 空章节 / 非字典 / 极小 2 节蓝图等边界容错。
2. `writer.sanitize_section_mermaid_blocks`：
   - 精准修复未加引号带圆括号/花括号/冒号/斜杠的矩形节点（含多组括号 `(FP16) Attention (MLA)`、同行多节点、`%%{init}` 前置注释）；
   - 跳过已加引号节点 `A["..."]`、纯 ASCII 节点、以及非矩形形状（`[(DB)]`/`[[Sub]]`/`([Stadium])`/`[/IO/]`/`(Round)`/`{Cond}`/`{{Hex}}`）；
   - 非 flowchart/graph 图型（`sequenceDiagram` / `classDiagram`）与普通代码块（`python` / `bash` / `~~~yaml`，含字符串内嵌 mermaid 文本）100% 原样保留；
   - 严格幂等性与 CRLF 保留；
   - `_write_one` 小节产出后自动零额外 LLM 调用自愈并通过 `validate_mermaid_blocks`。
3. `writer` v4 反八股硬核写作指令：
   - 系统提示词与 `_write_one` 用户指令包含禁止时代宏大叙事寒暄、首句直击技术痛点/数学定义/量化瓶颈、严格锚定原始证据包（禁编造假百分比）、Mermaid 节点强制双引号包裹；
   - `ensure_blueprint_visual_and_code_quotas` 产出的 `needs_code` / `code_deliverable` 端到端透传至 `_write_one` 提示词。
"""

from __future__ import annotations

import asyncio
import copy
import sys
from pathlib import Path
from types import SimpleNamespace

REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = REPO_ROOT / "backend"
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.services.hotspot_pipeline import planner, tools, writer  # noqa: E402


# ---------------------------------------------------------------------------
# 1. Blueprint Structural Quota Allocator (planner.py)
# ---------------------------------------------------------------------------


def _make_deficient_plan() -> dict:
    return {
        "title": "DeepSeek MLA 低秩注意力机制拆解",
        "slug": "deepseek-mla-kv-cache",
        "summary": "解析多头潜在注意力如何通过低秩联合压缩降低推理期 KV Cache 显存。",
        "goal": "讲清 MLA 的矩阵吸收推导、推理架构与显存带宽权衡。",
        "blueprint": "mechanism_anatomy",
        "target_chars": 4200,
        "primary_category": "AI基础设施",
        "topic_tag": "推理优化",
        "_paper_material": "raw-paper-evidence",
        "_evidence_pack": "evidence-pack-data",
        "sections": [
            {
                "heading": "问题背景与显存瓶颈",
                "purpose": "交代长上下文 decode 阶段的 HBM 带宽瓶颈",
                "target_chars": 500,
                "key_points": ["长上下文 KV Cache 随序列线性膨胀"],
                "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
            },
            {
                "heading": "MLA 整体系统架构与数据流设计",
                "purpose": "拆解低秩投影压缩与解耦 RoPE 架构数据流",
                "target_chars": 750,
                "key_points": ["联合键值压缩 latent 向量流转"],
                "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
            },
            {
                "heading": "矩阵吸收核心算法实现与算子细节",
                "purpose": "给出权重吸收后的推理内核算法实现步骤",
                "target_chars": 750,
                "key_points": ["吸收 W_UK 到 W_Q 避免解压完整 KV"],
                "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
            },
            {
                "heading": "推理调度状态机与核心机理剖析",
                "purpose": "梳理 Prefill 与 Decode 两阶段计算管道机理",
                "target_chars": 650,
                "key_points": ["Prefill 计算密集与 Decode 访存密集切换"],
                "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
            },
            {
                "heading": "消融实验与基准性能对比",
                "purpose": "对比 MHA、GQA 与 MLA 在长上下文评测中的精度与显存",
                "target_chars": 650,
                "key_points": ["对比 KV 显存压缩率与困惑度"],
                "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
            },
            {
                "heading": "工程权衡与部署代价分析",
                "purpose": "评估不同 batch size 下的显存与吞吐成本权衡",
                "target_chars": 500,
                "key_points": ["短上下文矩阵吸收的额外 FLOPs 代价"],
                "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
            },
            {
                "heading": "核心判断与工程边界",
                "purpose": "收束全文并给出选型适用边界",
                "target_chars": 400,
                "key_points": ["总结 MLA 的适用场景与失效边界"],
                "figure": {"kind": "none", "caption": "", "mermaid_draft": ""},
            },
        ],
    }


def test_ensure_blueprint_quotas_semantic_allocation_purity_and_idempotency():
    original = _make_deficient_plan()
    snapshot = copy.deepcopy(original)

    enhanced = planner.ensure_blueprint_visual_and_code_quotas(original)

    # 1) 纯函数：不原地修改调用方传入的 dict / sections
    assert original == snapshot
    # 2) 完整保留所有原有字段与私有字段
    for key in ("title", "slug", "summary", "goal", "blueprint", "_paper_material", "_evidence_pack"):
        assert enhanced[key] == original[key]

    secs = enhanced["sections"]
    mermaid_secs = [s for s in secs if (s.get("figure") or {}).get("kind") == "mermaid"]
    table_secs = [s for s in secs if (s.get("figure") or {}).get("kind") == "table"]
    code_secs = [s for s in secs if s.get("needs_code") or s.get("code_deliverable")]

    assert len(mermaid_secs) == 2
    assert len(table_secs) == 2
    assert len(code_secs) == 1

    # 3) 语义精准匹配：架构/机理节拿 Mermaid，实验/权衡节拿 Table，方法实现节拿 Code
    mermaid_headings = {s["heading"] for s in mermaid_secs}
    assert "MLA 整体系统架构与数据流设计" in mermaid_headings
    assert "推理调度状态机与核心机理剖析" in mermaid_headings

    table_headings = {s["heading"] for s in table_secs}
    assert "消融实验与基准性能对比" in table_headings
    assert "工程权衡与部署代价分析" in table_headings

    assert code_secs[0]["heading"] == "矩阵吸收核心算法实现与算子细节"
    assert code_secs[0]["needs_code"] is True
    assert "```python" in code_secs[0]["code_deliverable"]

    # 每个补齐的节都带有明确的章节级交付物指令
    for s in mermaid_secs:
        assert "双引号" in s["figure"]["mermaid_draft"]
        assert any("Mermaid" in kp for kp in s["key_points"])
    for s in table_secs:
        assert any("表格" in kp for kp in s["key_points"])
    assert any("代码" in kp or "伪代码" in kp for kp in code_secs[0]["key_points"])

    # 开篇背景与末节收束保持轻量 none，不被滥塞图表
    assert secs[0]["figure"]["kind"] == "none"
    assert secs[-1]["figure"]["kind"] == "none"

    # 4) 严格幂等性：重复调用零变化、零冗余叠加
    second = planner.ensure_blueprint_visual_and_code_quotas(enhanced)
    assert second == enhanced


def test_ensure_blueprint_quotas_preserves_existing_figures_and_skips_when_already_met():
    # 部分满足：已有 1 张 paper 原图 + 1 张 mermaid + 1 张 table，缺 1 mermaid + 1 table + 1 code
    partial = {
        "title": "FlashSparse 测试",
        "sections": [
            {
                "heading": "论文主图总览",
                "purpose": "解读论文 Figure 1",
                "figure": {"kind": "paper", "source_url": "https://arxiv.org/html/2612.01234/x1.png", "caption": "原图"},
            },
            {
                "heading": "块路由架构设计",
                "purpose": "拆解动态块路由架构",
                "figure": {"kind": "mermaid", "caption": "已有架构图", "mermaid_draft": "flowchart TD; A-->B"},
            },
            {
                "heading": "在线 Top-K 调度机理",
                "purpose": "拆解稀疏调度流水线",
                "figure": {"kind": "none"},
            },
            {
                "heading": "Triton 融合算子实现",
                "purpose": "核心内核代码与伪代码实现",
                "figure": {"kind": "none"},
            },
            {
                "heading": "RULER-128K 基准测试",
                "purpose": "对比准确率",
                "figure": {"kind": "table", "caption": "已有基准表"},
            },
            {
                "heading": "显存与吞吐工程权衡",
                "purpose": "分析成本代价与延迟权衡",
                "figure": {"kind": "none"},
            },
        ],
    }

    out = planner.ensure_blueprint_visual_and_code_quotas(partial)
    secs = out["sections"]
    # 原有 paper / mermaid / table 完整保留不被覆写
    assert secs[0]["figure"]["kind"] == "paper"
    assert secs[0]["figure"]["source_url"] == "https://arxiv.org/html/2612.01234/x1.png"
    assert secs[1]["figure"]["mermaid_draft"] == "flowchart TD; A-->B"
    assert secs[4]["figure"]["caption"] == "已有基准表"

    # 精准只补 1 个 mermaid、1 个 table、1 个 code
    assert sum(1 for s in secs if s["figure"]["kind"] == "mermaid") == 2
    assert sum(1 for s in secs if s["figure"]["kind"] == "table") == 2
    assert sum(1 for s in secs if s.get("needs_code")) == 1
    assert secs[3]["needs_code"] is True
    assert secs[5]["figure"]["kind"] == "table"

    # 已达标蓝图：零改动、不冗余叠加
    already_full = {
        "title": "已达标蓝图",
        "sections": [
            {"heading": "架构 1", "key_points": ["要点A"], "figure": {"kind": "mermaid", "caption": "M1", "mermaid_draft": "flowchart LR\nA-->B"}},
            {"heading": "架构 2", "key_points": ["要点B"], "figure": {"kind": "mermaid", "caption": "M2", "mermaid_draft": "flowchart TD\nC-->D"}, "needs_code": True},
            {"heading": "实验 1", "key_points": ["要点C"], "figure": {"kind": "table", "caption": "T1"}},
            {"heading": "实验 2", "key_points": ["要点D"], "figure": {"kind": "table", "caption": "T2"}},
            {"heading": "总结", "key_points": ["要点E"], "figure": {"kind": "none"}},
        ],
    }
    unchanged = planner.ensure_blueprint_visual_and_code_quotas(already_full)
    assert unchanged == already_full


def test_ensure_blueprint_quotas_edge_cases_and_auto_exit_wiring(monkeypatch):
    # 边界输入容错
    assert planner.ensure_blueprint_visual_and_code_quotas({}) == {}
    assert planner.ensure_blueprint_visual_and_code_quotas({"sections": []}) == {"sections": []}
    # 极小 2 节蓝图也能均衡分配 1 Mermaid + 1 Table + 1 Code
    tiny = {
        "title": "极简测试",
        "sections": [
            {"heading": "系统架构与实现", "purpose": "拆解架构与核心算法实现", "figure": {"kind": "none"}},
            {"heading": "实验评测对比", "purpose": "对比延迟与吞吐指标", "figure": {"kind": "none"}},
        ],
    }
    tiny_out = planner.ensure_blueprint_visual_and_code_quotas(tiny)
    assert tiny_out["sections"][0]["figure"]["kind"] == "mermaid"
    assert tiny_out["sections"][1]["figure"]["kind"] == "table"
    assert any(s.get("needs_code") for s in tiny_out["sections"])

    # normalize_structure 出口自动调用配额分配器
    norm = planner.normalize_structure(_make_deficient_plan())
    assert sum(1 for s in norm["sections"] if (s.get("figure") or {}).get("kind") == "mermaid") >= 2
    assert sum(1 for s in norm["sections"] if (s.get("figure") or {}).get("kind") == "table") >= 2
    assert sum(1 for s in norm["sections"] if s.get("needs_code")) >= 1

    # _plan_once 出口自动调用配额分配器（完全 mock 外部论文搜索与 LLM）
    import json

    raw_plan = _make_deficient_plan()

    class _FakeLLM:
        def bind_tools(self, *args, **kwargs):
            return self

    async def _fake_guarded(llm, msgs, **kwargs):
        return SimpleNamespace(tool_calls=[], content=json.dumps(raw_plan, ensure_ascii=False))

    monkeypatch.setattr(planner, "search_papers_multi", lambda *a, **kw: ("2612.01234 MLA Paper", "mock"))
    monkeypatch.setattr(planner, "_llm", lambda temperature=0: _FakeLLM())
    monkeypatch.setattr(planner, "ainvoke_llm_guarded", _fake_guarded)

    planned = asyncio.run(
        planner._plan_once(
            query="mla kv cache",
            topic_hint="MLA",
            mode="hot",
            track_name="",
            recent_titles="",
        )
    )
    assert sum(1 for s in planned["sections"] if (s.get("figure") or {}).get("kind") == "mermaid") >= 2
    assert sum(1 for s in planned["sections"] if (s.get("figure") or {}).get("kind") == "table") >= 2
    assert sum(1 for s in planned["sections"] if s.get("needs_code")) >= 1


# ---------------------------------------------------------------------------
# 2. Deterministic Section Mermaid Sanitizer (writer.py)
# ---------------------------------------------------------------------------


def test_sanitize_section_mermaid_blocks_fixes_parens_and_preserves_valid_syntax():
    section_md = (
        "正文中出现 A[Attention (MLA)] 这种普通文字绝对不能被改动。\n\n"
        "```mermaid\n"
        "flowchart TD\n"
        "    A[Attention (MLA)] --> B[KV Cache (O(N))]\n"
        "    B --> C[(FP16) Latent Proj (d_c)]\n"
        '    C --> D["Already Quoted (MLA)"]\n'
        "    D --> E[SimpleASCII]\n"
        "    E --> F[(PostgreSQL DB)]\n"
        "    F --> G[[Subroutine (v2)]]\n"
        "    G --> H([Stadium End])\n"
        "    H --> I[/Input Stream/]\n"
        "    I --> J{Converged?}\n"
        "    J -->|yes (99%)| K(Rounded Node)\n"
        "    K --> L[Next State x_{t+1}]\n"
        '    L --> M["Keep inner X[foo(bar)] safe"] --> N[Output (y)]\n'
        "```\n\n"
        "```python\n"
        "# Python 代码块必须 100% 原样不动，包括嵌套的 mermaid 字符串\n"
        "A = cache[compute_mla(x)]\n"
        'DOC = """\n'
        "```mermaid\n"
        "flowchart LR\n"
        "    P[Unchanged (InsidePython)] --> Q[AlsoUntouched (1)]\n"
        "```\n"
        '"""\n'
        "```\n\n"
        "```mermaid\n"
        "sequenceDiagram\n"
        "    participant U as Client (HTTP)\n"
        "    U->>S: request(payload)\n"
        "```\n"
    )

    cleaned = writer.sanitize_section_mermaid_blocks(section_md)

    # 1) 未加引号带圆括号/花括号的矩形节点全部精准加双引号
    assert 'A["Attention (MLA)"] --> B["KV Cache (O(N))"]' in cleaned
    assert 'B --> C["(FP16) Latent Proj (d_c)"]' in cleaned
    assert 'K --> L["Next State x_{t+1}"]' in cleaned
    assert 'M["Keep inner X[foo(bar)] safe"] --> N["Output (y)"]' in cleaned

    # 2) 已加引号节点、纯 ASCII 节点与全部非矩形语法保持原样
    assert 'C --> D["Already Quoted (MLA)"]' in cleaned
    assert "D --> E[SimpleASCII]" in cleaned
    assert "E --> F[(PostgreSQL DB)]" in cleaned
    assert "F --> G[[Subroutine (v2)]]" in cleaned
    assert "G --> H([Stadium End])" in cleaned
    assert "H --> I[/Input Stream/]" in cleaned
    assert "I --> J{Converged?}" in cleaned
    assert "J -->|yes (99%)| K(Rounded Node)" in cleaned

    # 3) 正文、Python 代码块（含字符串内嵌 mermaid）、sequenceDiagram 100% 原样保留
    assert "正文中出现 A[Attention (MLA)] 这种普通文字绝对不能被改动。" in cleaned
    assert "A = cache[compute_mla(x)]" in cleaned
    assert "P[Unchanged (InsidePython)] --> Q[AlsoUntouched (1)]" in cleaned
    assert "participant U as Client (HTTP)" in cleaned

    # 4) 清洗后的整段 Mermaid 通过 validate_mermaid_blocks 零报错（跳过 Python 块内示例）
    mm_only = cleaned.split("```python", 1)[0] + cleaned.split("```\n\n```mermaid\nsequenceDiagram", 1)[1]
    assert tools.validate_mermaid_blocks(mm_only) == []

    # 5) 带前置 %%{init}%% 注释指令的 flowchart 也能正确识别并清洗
    with_directive = (
        "```mermaid\n"
        "%%{init: {'theme': 'base'}}%%\n"
        "flowchart LR\n"
        "    A[Attention (MLA)] --> B[KV (FP8)]\n"
        "```\n"
    )
    cleaned_dir = writer.sanitize_section_mermaid_blocks(with_directive)
    assert 'A["Attention (MLA)"] --> B["KV (FP8)"]' in cleaned_dir

    # 6) 严格幂等性
    assert writer.sanitize_section_mermaid_blocks(cleaned) == cleaned


def test_sanitize_section_mermaid_blocks_preserves_crlf_and_non_mermaid_fences():
    crlf_md = (
        "~~~yaml\r\n"
        "expr: A[Tensor (FP8)]\r\n"
        "~~~\r\n\r\n"
        "```mermaid\r\n"
        "graph LR\r\n"
        "  X[Token Router (Top-2)] --> Y[Expert FFN (d_ff/2)]\r\n"
        "```\r\n"
    )
    cleaned = writer.sanitize_section_mermaid_blocks(crlf_md)
    assert "expr: A[Tensor (FP8)]\r\n" in cleaned
    assert '  X["Token Router (Top-2)"] --> Y["Expert FFN (d_ff/2)"]\r\n' in cleaned
    assert writer.sanitize_section_mermaid_blocks(cleaned) == cleaned


# ---------------------------------------------------------------------------
# 3. Writer v4 Prompts + Zero-Extra-LLM Auto-Sanitization in _write_one
# ---------------------------------------------------------------------------


def test_writer_v4_system_prompt_and_write_one_constraints_and_auto_sanitize(monkeypatch):
    # 1) 系统提示词包含全部三条 v4 硬核约束
    sys_prompt = writer.SECTION_WRITER_SYSTEM_PROMPT
    assert "严禁任何时代宏大叙事" in sys_prompt
    assert "首句必须直击技术痛点、数学定义或量化瓶颈" in sys_prompt
    assert "严格锚定【一手事实证据包】" in sys_prompt
    assert "复杂度" in sys_prompt and "假百分比" in sys_prompt
    assert 'id["Label (O(N))"]' in sys_prompt

    # 2) _write_one 用户提示词透传 v4 硬约束与 code_deliverable，并在产出后自动清洗 Mermaid（仅 1 次 LLM 调用）
    captured_msgs: list[list] = []

    async def _fake_llm_retry(temperature, messages, attempts=6):
        captured_msgs.append(messages)
        # 故意输出未加引号带圆括号与花括号的矩形节点，验证 _write_one 自动清洗后直接通过自检（不浪费第 2 次 LLM 重写！）
        prose = "在长上下文推理场景中，多头注意力缓存占用随层数与序列长度线性增长并直接限制显存带宽吞吐。" * 18
        return (
            f"{prose}\n\n"
            "```mermaid\n"
            "flowchart LR\n"
            "    A[Attention (MLA)] --> B[Latent Cache (d_c=512)]\n"
            "    B --> C[Output State x_{t+1}]\n"
            "```\n\n"
            "```python\n"
            "def project_latent(x, w_dkv):\n"
            "    return x @ w_dkv\n"
            "```\n"
        )

    monkeypatch.setattr(writer, "_llm_with_retry", _fake_llm_retry)

    plan = planner.ensure_blueprint_visual_and_code_quotas(_make_deficient_plan())
    # 选分配了 mermaid 的架构节与分配了 needs_code 的实现节分别验证
    mermaid_sec = next(s for s in plan["sections"] if s["figure"]["kind"] == "mermaid")
    code_sec = next(s for s in plan["sections"] if s.get("needs_code"))

    res_mm = asyncio.run(writer._write_one(plan, mermaid_sec, "evidence material", idx=1))
    assert len(captured_msgs) == 1, "Mermaid 自动清洗应直接通过自检，零额外 LLM 重写调用"
    assert 'A["Attention (MLA)"] --> B["Latent Cache (d_c=512)"]' in res_mm["md"]
    assert 'B --> C["Output State x_{t+1}"]' in res_mm["md"]
    assert "def project_latent(x, w_dkv):" in res_mm["md"]
    assert tools.validate_mermaid_blocks(res_mm["md"]) == []

    # 检查用户指令包含 v4 反八股约束
    human_mm = captured_msgs[0][1].content
    assert "禁止任何时代宏大叙事寒暄开场" in human_mm
    assert "严格锚定【一手事实证据包】" in human_mm
    assert 'id["Label (O(N))"]' in human_mm

    # 验证 code_deliverable 透传至 _write_one（即便 idx > 2 也触发代码要求）
    captured_msgs.clear()

    async def _fake_code_llm(temperature, messages, attempts=6):
        captured_msgs.append(messages)
        prose = "矩阵吸收将上投影权重预先合入查询投影，使推理期避免显式物化完整键值矩阵并显著降低显存访问。" * 18
        return f"{prose}\n\n```python\ndef absorb(wq, wuk):\n    return wq @ wuk.T\n```\n"

    monkeypatch.setattr(writer, "_llm_with_retry", _fake_code_llm)
    res_code = asyncio.run(writer._write_one(plan, code_sec, "evidence material", idx=4))
    assert len(captured_msgs) == 1
    assert code_sec["code_deliverable"] in captured_msgs[0][1].content
    assert "def absorb(wq, wuk):" in res_code["md"]
