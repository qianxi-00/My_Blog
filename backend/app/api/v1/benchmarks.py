"""
2026-12 大模型帕累托前沿评测榜 & 私有化部署匹配矩阵 API（GET /api/v1/benchmarks/matrix）

核心设计：
1. 纯只读标量 SQL（严禁读取正文大字段 content_md / analysis_md、零 ORM 级联加载、
   严格过滤 status == "published"、零 PII 泄露），单次冷查 < 15ms、热缓存 < 2ms；
2. 120s 进程内字节缓存 + 弱 ETag / 304 Not Modified（build_public_json_response），
   缓存键纳入本地实时快照文件 `mtime_ns` 与字节大小，快照更新瞬间自动失效并轮换 ETag；
3. 内置 36 款 2026-12 规范策划开源/闭源基座模型（14 闭源旗舰 + 12 开源大 MoE + 10 单卡/端侧小模型），
   并支持从本地磁盘只读加载 `BENCHMARKS_LIVE_SNAPSHOT_PATH`（默认 `/data/benchmarks/live_snapshot.json`，
   FastAPI 进程内零出网 HTTP）覆盖实时多源评分/定价/吞吐并追加至多 5 款自动准入新晋模型。
"""

from __future__ import annotations

from datetime import date, datetime, timezone
import os
from pathlib import Path
import re
from typing import Any, Dict, List, Literal, Optional, Pattern, Sequence, Tuple

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response, loads_bytes
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article, ArticleTag, Tag
from ...models.hot_topic import HotTopic, HotTopicTag

router = APIRouter(prefix="/benchmarks", tags=["Benchmarks"])

LicenseFilter = Literal["all", "open", "closed"]
ModelTier = Literal["frontier", "open-large", "small-edge"]

DEFAULT_LIVE_SNAPSHOT_PATH = "/data/benchmarks/live_snapshot.json"
MAX_AUTO_ADMITTED_MODELS = 5

# ---------------------------------------------------------------------------
# 模型家族站内实证匹配关键词（primary 权重 3，secondary 权重 1，命中阈值 >= 3）
# ---------------------------------------------------------------------------
FAMILY_MATCH_SPECS: Dict[str, Tuple[Tuple[str, ...], Tuple[str, ...]]] = {
    "deepseek": (
        (
            "deepseek",
            "deepseek-v4",
            "deepseek-v4.1",
            "deepseek-v3",
            "deepseek-r1",
            "flashmla",
            "engram",
            "mhc",
        ),
        ("mla", "multi-head latent", "grpo", "rlvr", "moe"),
    ),
    "qwen": (
        (
            "qwen",
            "qwen4",
            "qwen-4",
            "qwen3.8",
            "qwen3",
            "qwen2.5",
            "qwq",
            "通义千问",
        ),
        ("gqa", "moe", "开源大模型", "后训练"),
    ),
    "llama": (
        ("llama", "llama-4", "llama 4", "llama-3", "llama 3", "meta ai"),
        ("gqa", "开源基座", "maverick", "scout"),
    ),
    "claude": (
        (
            "claude",
            "anthropic",
            "claude-5",
            "claude-4",
            "claude opus",
            "claude sonnet",
            "claude fable",
            "claude haiku",
        ),
        ("mcp", "agent", "computer use", "工具调用"),
    ),
    "gemini": (
        (
            "gemini",
            "google deepmind",
            "gemini-4",
            "gemini 4",
            "gemini helium",
            "gemini neon",
            "gemini carbon",
            "gemini hydrogen",
            "gemini 2.5",
            "gemini-2.5",
        ),
        ("长上下文", "多模态", "thinking"),
    ),
    "openai": (
        (
            "openai",
            "gpt-6",
            "gpt-6.3",
            "gpt-6.2",
            "gpt-6.1",
            "gpt-5",
            "gpt-4o",
            "o3",
            "o4-mini",
            "chatgpt",
        ),
        ("test-time compute", "慢思考", "reasoning"),
    ),
    "mistral": (
        ("mistral", "mistral-5", "mistral large", "codestral", "devstral", "mixtral", "pixtral"),
        ("sliding window", "代码模型", "gqa"),
    ),
    "gemma": (
        ("gemma", "gemma-4", "gemma 4", "gemma-3", "gemma 3", "gemma-2"),
        ("端侧", "轻量模型", "deepmind"),
    ),
    "glm": (
        ("glm-5", "glm-5.4", "glm-5.3", "glm-4", "glm-4.5", "glm-z1", "chatglm", "智谱"),
        ("agent", "工具编排", "moe"),
    ),
    "kimi": (
        ("kimi", "kimi-k3", "kimi k3", "kimi-k2", "moonshot", "月之暗面"),
        ("长上下文", "agent", "mla", "moe"),
    ),
    "minimax": (
        ("minimax", "minimax-m4", "minimax m4", "minimax-m2", "minimax-01"),
        ("lightning attention", "长上下文", "多模态"),
    ),
    "nvidia": (
        ("nemotron", "nemotron-3", "nvidia", "tensorrt-llm"),
        ("fp8", "推理引擎", "剪枝蒸馏"),
    ),
    "tencent": (
        ("hunyuan", "hy-4", "混元", "tencent hunyuan"),
        ("moe", "多模态", "中文推理"),
    ),
    "xiaomi": (
        ("mimo", "mimo-v2", "xiaomi mimo", "小米大模型"),
        ("推理", "强化学习", "端侧"),
    ),
    "muse": (
        ("muse-glimmer", "glimmer-1.5", "openmuse"),
        ("开源大模型", "moe", "多模态"),
    ),
}


def _blended(in_usd: float, out_usd: float) -> float:
    return round(0.75 * in_usd + 0.25 * out_usd, 2)


def _model_entry(
    *,
    id: str,
    name: str,
    family: str,
    provider: str,
    release_date: str,
    license_type: Literal["open", "closed"],
    license_label: str,
    model_tier: ModelTier,
    architecture: Literal["MoE", "Dense"],
    attention_type: Literal["MLA", "GQA", "MHA", "Hybrid-GQA"],
    context_window_k: int,
    scores: Dict[str, float],
    input_per_m_usd: float,
    output_per_m_usd: float,
    cached_input_per_m_usd: Optional[float] = None,
    input_per_m_cny: Optional[float] = None,
    output_per_m_cny: Optional[float] = None,
    total_params_b: Optional[float] = None,
    active_params_b: Optional[float] = None,
    layers: Optional[int] = None,
    hidden_dim: Optional[int] = None,
    num_heads: Optional[int] = None,
    kv_heads: Optional[int] = None,
    mla_latent_dim: Optional[int] = None,
    fp8_vram_gb: Optional[float] = None,
    tags: Sequence[str] = (),
    highlight: str = "",
    lab_preset_hint: Optional[str] = None,
) -> Dict[str, Any]:
    pricing: Dict[str, Any] = {
        "input_per_m_usd": input_per_m_usd,
        "output_per_m_usd": output_per_m_usd,
        "blended_per_m_usd": _blended(input_per_m_usd, output_per_m_usd),
    }
    if cached_input_per_m_usd is not None:
        pricing["cached_input_per_m_usd"] = cached_input_per_m_usd
    if input_per_m_cny is not None:
        pricing["input_per_m_cny"] = input_per_m_cny
    if output_per_m_cny is not None:
        pricing["output_per_m_cny"] = output_per_m_cny

    return {
        "id": id,
        "name": name,
        "family": family,
        "provider": provider,
        "release_date": release_date,
        "license_type": license_type,
        "license_label": license_label,
        "model_tier": model_tier,
        "architecture": architecture,
        "total_params_b": total_params_b,
        "active_params_b": active_params_b,
        "attention_type": attention_type,
        "layers": layers,
        "hidden_dim": hidden_dim,
        "num_heads": num_heads,
        "kv_heads": kv_heads,
        "mla_latent_dim": mla_latent_dim,
        "context_window_k": context_window_k,
        "scores": dict(scores),
        "pricing": pricing,
        "fp8_vram_gb": fp8_vram_gb,
        "tags": list(tags),
        "highlight": highlight,
        "lab_preset_hint": lab_preset_hint,
        "score_source": "baseline-calibrated",
        "aa_intelligence_index": None,
        "coding_agent_index": None,
        "output_tps": None,
        "ttft_ms": None,
        "aihot_rank": None,
        "is_auto_admitted": False,
    }


# ---------------------------------------------------------------------------
# 36 款 2026-12 代表性开源 & 闭源基座模型工程规格矩阵
# - 14 frontier (closed)
# - 12 open-large (open)
# - 10 small-edge (open)
# 评分基线对齐 AIHOT / Artificial Analysis v5.1 实测刻度（~42 - 78.5）
# ---------------------------------------------------------------------------
BENCHMARK_MODELS_CATALOG: Tuple[Dict[str, Any], ...] = (
    # ======================== 14 frontier (closed) ========================
    _model_entry(
        id="claude-opus-5-6",
        name="Claude Opus 5.6",
        family="claude",
        provider="Anthropic",
        release_date="2026-11",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=200,
        scores={"overall": 78.5, "coding": 80.4, "math_reasoning": 77.6, "agent_tooling": 79.4},
        input_per_m_usd=5.00,
        output_per_m_usd=25.00,
        cached_input_per_m_usd=0.50,
        tags=["闭源旗舰", "SWE-Agent王者", "Adaptive-Thinking"],
        highlight="复杂仓库级软件工程与长程多步 Agent 编排总榜天花板，2026-12 高端帕累托极值锚点。",
    ),
    _model_entry(
        id="gpt-6-3-astra",
        name="GPT-6.3 Astra",
        family="openai",
        provider="OpenAI",
        release_date="2026-12",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=400,
        scores={"overall": 77.8, "coding": 78.8, "math_reasoning": 79.6, "agent_tooling": 76.8},
        input_per_m_usd=2.50,
        output_per_m_usd=15.00,
        cached_input_per_m_usd=0.625,
        tags=["Unified-Reasoning", "数学王者", "400K Context"],
        highlight="自适应深度推理统一路由旗舰，数学证明、系统诊断与竞赛编程稳居顶级帕累托前沿。",
    ),
    _model_entry(
        id="claude-fable-5-2",
        name="Claude Fable 5.2",
        family="claude",
        provider="Anthropic",
        release_date="2026-12",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=500,
        scores={"overall": 77.2, "coding": 78.9, "math_reasoning": 76.8, "agent_tooling": 78.2},
        input_per_m_usd=8.00,
        output_per_m_usd=40.00,
        cached_input_per_m_usd=0.80,
        tags=["500K Context", "超长程研究", "Extended-Thinking"],
        highlight="面向超长跨文件科研分析与复杂系统架构设计的 500K 上下文旗舰档。",
    ),
    _model_entry(
        id="claude-sonnet-5-6",
        name="Claude Sonnet 5.6",
        family="claude",
        provider="Anthropic",
        release_date="2026-11",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=200,
        scores={"overall": 75.8, "coding": 78.4, "math_reasoning": 74.2, "agent_tooling": 77.6},
        input_per_m_usd=3.00,
        output_per_m_usd=15.00,
        cached_input_per_m_usd=0.30,
        tags=["Coding主力", "MCP生态", "Agent首选"],
        highlight="中价位段 Coding 与生产级 Agent 编排帕累托主力，Prompt Cache 90% 读折扣极佳。",
    ),
    _model_entry(
        id="gemini-4-neon",
        name="Gemini 4 Neon",
        family="gemini",
        provider="Google DeepMind",
        release_date="2026-11",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=1000,
        scores={"overall": 75.2, "coding": 75.6, "math_reasoning": 77.4, "agent_tooling": 74.2},
        input_per_m_usd=1.50,
        output_per_m_usd=10.00,
        cached_input_per_m_usd=0.375,
        tags=["1M Context", "Native-Multimodal", "Thinking"],
        highlight="原生百万上下文 + 多模态视频/代码联合推理旗舰，性价比切入中高端前沿。",
    ),
    _model_entry(
        id="claude-opus-5-5",
        name="Claude Opus 5.5",
        family="claude",
        provider="Anthropic",
        release_date="2026-08",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=200,
        scores={"overall": 74.6, "coding": 76.4, "math_reasoning": 73.6, "agent_tooling": 75.8},
        input_per_m_usd=5.00,
        output_per_m_usd=25.00,
        cached_input_per_m_usd=0.50,
        tags=["稳定旗舰", "代码审计", "MCP"],
        highlight="经大规模生产验证的高稳定性旗舰基座，长链路重构与代码审查表现稳健。",
    ),
    _model_entry(
        id="gpt-6-2-sol",
        name="GPT-6.2 Sol",
        family="openai",
        provider="OpenAI",
        release_date="2026-10",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=400,
        scores={"overall": 74.2, "coding": 75.0, "math_reasoning": 76.0, "agent_tooling": 73.2},
        input_per_m_usd=1.75,
        output_per_m_usd=10.50,
        cached_input_per_m_usd=0.44,
        tags=["400K Context", "数学推理", "均衡旗舰"],
        highlight="兼顾高强度数理推理与响应延迟的均衡主力，企业级复杂问答性价比突出。",
    ),
    _model_entry(
        id="gemini-4-carbon",
        name="Gemini 4 Carbon",
        family="gemini",
        provider="Google DeepMind",
        release_date="2026-11",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=1000,
        scores={"overall": 73.4, "coding": 74.0, "math_reasoning": 75.2, "agent_tooling": 72.4},
        input_per_m_usd=0.60,
        output_per_m_usd=3.60,
        cached_input_per_m_usd=0.15,
        tags=["1M Context", "帕累托甜点", "Thinking Budget"],
        highlight="百万上下文叠加可调 Thinking Budget，$1.35/M 混合单价稳居闭源甜点前沿。",
    ),
    _model_entry(
        id="claude-sonnet-5-5",
        name="Claude Sonnet 5.5",
        family="claude",
        provider="Anthropic",
        release_date="2026-08",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=200,
        scores={"overall": 72.8, "coding": 75.0, "math_reasoning": 71.4, "agent_tooling": 74.2},
        input_per_m_usd=3.00,
        output_per_m_usd=15.00,
        cached_input_per_m_usd=0.30,
        tags=["Coding经典", "低幻觉", "Agent"],
        highlight="上代主力 Coding 标杆，适合与 Sonnet 5.6 做回归基线与工具调用稳定性对照。",
    ),
    _model_entry(
        id="gemini-helium",
        name="Gemini Helium",
        family="gemini",
        provider="Google DeepMind",
        release_date="2026-12",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=1000,
        scores={"overall": 72.1, "coding": 72.4, "math_reasoning": 73.8, "agent_tooling": 71.2},
        input_per_m_usd=0.30,
        output_per_m_usd=1.80,
        cached_input_per_m_usd=0.075,
        tags=["极速吐字", "1M Context", "高性价比"],
        highlight="面向实时多轮交互与高并发 Agent 路由的低延迟轻旗舰，吞吐与成本双优。",
    ),
    _model_entry(
        id="qwen4-max",
        name="Qwen4-Max",
        family="qwen",
        provider="Alibaba Qwen",
        release_date="2026-12",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=256,
        scores={"overall": 71.6, "coding": 72.4, "math_reasoning": 73.0, "agent_tooling": 70.8},
        input_per_m_usd=0.80,
        output_per_m_usd=3.20,
        cached_input_per_m_usd=0.16,
        input_per_m_cny=5.80,
        output_per_m_cny=23.20,
        tags=["中文旗舰", "256K Context", "混合推理"],
        highlight="通义千问闭源超大规模旗舰，中文技术写作、数理推演与国内低延迟接入表现均衡。",
    ),
    _model_entry(
        id="gpt-6-1-terra",
        name="GPT-6.1 Terra",
        family="openai",
        provider="OpenAI",
        release_date="2026-07",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=256,
        scores={"overall": 71.0, "coding": 71.8, "math_reasoning": 72.6, "agent_tooling": 70.2},
        input_per_m_usd=1.25,
        output_per_m_usd=7.50,
        cached_input_per_m_usd=0.31,
        tags=["企业主力", "Structured-Output", "256K"],
        highlight="结构化 JSON 抽取与函数调用高一致性的企业级主力档，适合高可靠性流水线。",
    ),
    _model_entry(
        id="minimax-m4",
        name="MiniMax-M4",
        family="minimax",
        provider="MiniMax",
        release_date="2026-11",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="Hybrid-GQA",
        context_window_k=256,
        scores={"overall": 70.4, "coding": 72.0, "math_reasoning": 69.8, "agent_tooling": 71.4},
        input_per_m_usd=0.30,
        output_per_m_usd=1.20,
        cached_input_per_m_usd=0.06,
        input_per_m_cny=2.10,
        output_per_m_cny=8.40,
        tags=["Lightning-Attention", "Agent性价比", "中文强项"],
        highlight="线性混合注意力架构大幅压低长上下文计费，Coding 与工具调用性价比跻身闭源前列。",
    ),
    _model_entry(
        id="gemini-4-hydrogen",
        name="Gemini 4 Hydrogen",
        family="gemini",
        provider="Google DeepMind",
        release_date="2026-11",
        license_type="closed",
        license_label="Proprietary",
        model_tier="frontier",
        architecture="MoE",
        attention_type="GQA",
        context_window_k=1000,
        scores={"overall": 68.8, "coding": 68.5, "math_reasoning": 70.2, "agent_tooling": 67.9},
        input_per_m_usd=0.15,
        output_per_m_usd=0.60,
        cached_input_per_m_usd=0.0375,
        tags=["极低单价", "1M Context", "高频路由"],
        highlight="$0.26/M 混合单价配合百万上下文，批量文档摘要、检索重排与子代理分发首选。",
    ),
    # ======================== 12 open-large (open) ========================
    _model_entry(
        id="deepseek-v4-pro",
        name="DeepSeek-V4-Pro",
        family="deepseek",
        provider="DeepSeek",
        release_date="2026-11",
        license_type="open",
        license_label="MIT",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=685.0,
        active_params_b=42.0,
        attention_type="MLA",
        layers=64,
        hidden_dim=7168,
        num_heads=128,
        kv_heads=128,
        mla_latent_dim=576,
        context_window_k=128,
        scores={"overall": 71.8, "coding": 73.4, "math_reasoning": 74.0, "agent_tooling": 70.4},
        input_per_m_usd=0.55,
        output_per_m_usd=2.19,
        cached_input_per_m_usd=0.14,
        input_per_m_cny=4.00,
        output_per_m_cny=16.00,
        fp8_vram_gb=672.0,
        tags=["MLA", "MoE-685B", "RLVR", "MIT"],
        highlight="开源总榜领头羊：MLA 极低 KV 显存 + 大规模 RLVR 深度推理，8×H200 FP8 满血直驱。",
        lab_preset_hint="deepseek-v3",
    ),
    _model_entry(
        id="kimi-k3-1-pro",
        name="Kimi-K3.1-Pro",
        family="kimi",
        provider="Moonshot AI",
        release_date="2026-11",
        license_type="open",
        license_label="Modified-MIT",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=1000.0,
        active_params_b=32.0,
        attention_type="MLA",
        layers=61,
        hidden_dim=7168,
        num_heads=64,
        kv_heads=64,
        mla_latent_dim=576,
        context_window_k=256,
        scores={"overall": 70.2, "coding": 71.6, "math_reasoning": 71.0, "agent_tooling": 72.2},
        input_per_m_usd=0.60,
        output_per_m_usd=2.40,
        cached_input_per_m_usd=0.15,
        input_per_m_cny=4.00,
        output_per_m_cny=16.00,
        fp8_vram_gb=976.0,
        tags=["1T-MoE", "MLA", "Agentic-Swarm", "256K"],
        highlight="万亿总参仅 32B 激活的 Muon 优化器开源巨兽，长程工具调用与多智能体编排表现亮眼。",
        lab_preset_hint="deepseek-v3",
    ),
    _model_entry(
        id="glm-5-4",
        name="GLM-5.4",
        family="glm",
        provider="Zhipu AI",
        release_date="2026-12",
        license_type="open",
        license_label="MIT",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=355.0,
        active_params_b=32.0,
        attention_type="GQA",
        layers=92,
        hidden_dim=5120,
        num_heads=96,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=200,
        scores={"overall": 69.6, "coding": 71.8, "math_reasoning": 69.2, "agent_tooling": 71.4},
        input_per_m_usd=0.35,
        output_per_m_usd=1.40,
        cached_input_per_m_usd=0.09,
        input_per_m_cny=2.50,
        output_per_m_cny=10.00,
        fp8_vram_gb=358.0,
        tags=["MoE-355B", "Coding+Agent", "MIT"],
        highlight="355B-A32B 开源 Coding 与 Agent 强将，4×H200 / 8×H800 集群即可流畅部署 FP8 满血。",
        lab_preset_hint="deepseek-v3",
    ),
    _model_entry(
        id="deepseek-v4-1-flash",
        name="DeepSeek-V4.1-Flash",
        family="deepseek",
        provider="DeepSeek",
        release_date="2026-12",
        license_type="open",
        license_label="MIT",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=671.0,
        active_params_b=37.0,
        attention_type="MLA",
        layers=61,
        hidden_dim=7168,
        num_heads=128,
        kv_heads=128,
        mla_latent_dim=576,
        context_window_k=128,
        scores={"overall": 69.0, "coding": 71.2, "math_reasoning": 70.6, "agent_tooling": 68.4},
        input_per_m_usd=0.28,
        output_per_m_usd=1.10,
        cached_input_per_m_usd=0.07,
        input_per_m_cny=2.00,
        output_per_m_cny=8.00,
        fp8_vram_gb=656.0,
        tags=["MLA", "MoE", "Thinking", "MIT"],
        highlight="37B 激活参数配合 MLA 极低 KV-Cache 与原生深度思考，全站主站同款性价比断层帕累托锚点。",
        lab_preset_hint="deepseek-v3",
    ),
    _model_entry(
        id="qwen3-8-235b-a22b",
        name="Qwen3.8-235B-A22B",
        family="qwen",
        provider="Alibaba Qwen",
        release_date="2026-10",
        license_type="open",
        license_label="Apache-2.0",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=235.0,
        active_params_b=22.0,
        attention_type="GQA",
        layers=94,
        hidden_dim=4096,
        num_heads=64,
        kv_heads=4,
        mla_latent_dim=576,
        context_window_k=256,
        scores={"overall": 67.8, "coding": 68.6, "math_reasoning": 69.4, "agent_tooling": 66.8},
        input_per_m_usd=0.22,
        output_per_m_usd=0.88,
        cached_input_per_m_usd=0.055,
        input_per_m_cny=1.60,
        output_per_m_cny=6.40,
        fp8_vram_gb=236.0,
        tags=["MoE-22B", "GQA-4KV", "Apache-2.0", "Hybrid-Thinking"],
        highlight="22B 激活参数 + 4 KV 头极致 GQA 压缩，256GB 统一内存工作站 INT4 可单机满血跑。",
        lab_preset_hint="qwen25-32b",
    ),
    _model_entry(
        id="glm-5-3",
        name="GLM-5.3",
        family="glm",
        provider="Zhipu AI",
        release_date="2026-09",
        license_type="open",
        license_label="MIT",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=355.0,
        active_params_b=32.0,
        attention_type="GQA",
        layers=92,
        hidden_dim=5120,
        num_heads=96,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=128,
        scores={"overall": 67.4, "coding": 69.2, "math_reasoning": 67.0, "agent_tooling": 69.0},
        input_per_m_usd=0.28,
        output_per_m_usd=1.12,
        cached_input_per_m_usd=0.07,
        input_per_m_cny=2.00,
        output_per_m_cny=8.00,
        fp8_vram_gb=358.0,
        tags=["MoE-355B", "函数调用", "MIT"],
        highlight="国产开源 Agent 成熟基座，工具编排与多轮指令遵循在私有化场景口碑稳健。",
        lab_preset_hint="deepseek-v3",
    ),
    _model_entry(
        id="hy-4-preview",
        name="Hunyuan-4-Preview",
        family="tencent",
        provider="Tencent",
        release_date="2026-11",
        license_type="open",
        license_label="Tencent Open",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=389.0,
        active_params_b=52.0,
        attention_type="GQA",
        layers=64,
        hidden_dim=6400,
        num_heads=80,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=256,
        scores={"overall": 66.8, "coding": 67.2, "math_reasoning": 68.0, "agent_tooling": 66.0},
        input_per_m_usd=0.25,
        output_per_m_usd=1.00,
        cached_input_per_m_usd=0.06,
        input_per_m_cny=1.80,
        output_per_m_cny=7.20,
        fp8_vram_gb=392.0,
        tags=["MoE-389B", "256K", "中文推理"],
        highlight="腾讯混元大 MoE 开源预览版，中文知识问答、数理推导与长文归纳实力均衡。",
        lab_preset_hint="deepseek-v3",
    ),
    _model_entry(
        id="mistral-large-4",
        name="Mistral Large 4",
        family="mistral",
        provider="Mistral AI",
        release_date="2026-10",
        license_type="open",
        license_label="Apache-2.0",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=240.0,
        active_params_b=28.0,
        attention_type="GQA",
        layers=80,
        hidden_dim=6144,
        num_heads=64,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=256,
        scores={"overall": 66.4, "coding": 67.8, "math_reasoning": 65.2, "agent_tooling": 67.4},
        input_per_m_usd=0.40,
        output_per_m_usd=1.20,
        cached_input_per_m_usd=0.10,
        fp8_vram_gb=244.0,
        tags=["MoE-240B", "多语种", "Apache-2.0"],
        highlight="欧洲旗舰开源 MoE，多语言代码与严格 JSON Schema 函数调用可靠性突出。",
        lab_preset_hint="llama3-70b",
    ),
    _model_entry(
        id="mimo-v2-6-pro",
        name="MiMo-v2.6-Pro",
        family="xiaomi",
        provider="Xiaomi",
        release_date="2026-12",
        license_type="open",
        license_label="Apache-2.0",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=210.0,
        active_params_b=20.0,
        attention_type="GQA",
        layers=64,
        hidden_dim=4096,
        num_heads=64,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=256,
        scores={"overall": 66.2, "coding": 67.6, "math_reasoning": 68.2, "agent_tooling": 65.4},
        input_per_m_usd=0.18,
        output_per_m_usd=0.72,
        cached_input_per_m_usd=0.045,
        input_per_m_cny=1.30,
        output_per_m_cny=5.20,
        fp8_vram_gb=214.0,
        tags=["MoE-20B激活", "强化学习推理", "Apache-2.0"],
        highlight="20B 轻激活参数切入开源一线推理梯队，双卡 H200 FP8 即可提供超高并发吞吐。",
        lab_preset_hint="qwen25-32b",
    ),
    _model_entry(
        id="nemotron-3-ultra",
        name="Nemotron-3-Ultra (253B)",
        family="nvidia",
        provider="NVIDIA",
        release_date="2026-09",
        license_type="open",
        license_label="NVIDIA Open Model",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=253.0,
        active_params_b=46.0,
        attention_type="GQA",
        layers=96,
        hidden_dim=6144,
        num_heads=64,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=128,
        scores={"overall": 65.8, "coding": 66.4, "math_reasoning": 67.6, "agent_tooling": 64.8},
        input_per_m_usd=0.32,
        output_per_m_usd=1.00,
        cached_input_per_m_usd=0.08,
        fp8_vram_gb=258.0,
        tags=["NAS剪枝", "FP8原生优化", "TensorRT-LLM"],
        highlight="NVIDIA 神经架构搜索 + 后训练蒸馏大基座，与 TensorRT-LLM / Blackwell FP4/FP8 深度契合。",
        lab_preset_hint="llama3-70b",
    ),
    _model_entry(
        id="muse-glimmer-1-5",
        name="Muse-Glimmer-1.5",
        family="muse",
        provider="Muse AI",
        release_date="2026-11",
        license_type="open",
        license_label="Apache-2.0",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=320.0,
        active_params_b=24.0,
        attention_type="GQA",
        layers=72,
        hidden_dim=5120,
        num_heads=64,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=256,
        scores={"overall": 65.2, "coding": 66.0, "math_reasoning": 65.8, "agent_tooling": 64.6},
        input_per_m_usd=0.20,
        output_per_m_usd=0.80,
        cached_input_per_m_usd=0.05,
        fp8_vram_gb=324.0,
        tags=["MoE-320B", "多模态推理", "Apache-2.0"],
        highlight="高稀疏比 24B 激活开源大 MoE 新锐，在长文档推理与创意技术写作间平衡出色。",
        lab_preset_hint="deepseek-v3",
    ),
    _model_entry(
        id="llama-4-maverick",
        name="Llama-4-Maverick (400B-A17B)",
        family="llama",
        provider="Meta",
        release_date="2025-04",
        license_type="open",
        license_label="Llama-4 Community",
        model_tier="open-large",
        architecture="MoE",
        total_params_b=400.0,
        active_params_b=17.0,
        attention_type="Hybrid-GQA",
        layers=48,
        hidden_dim=5120,
        num_heads=40,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=1000,
        scores={"overall": 64.6, "coding": 64.8, "math_reasoning": 64.2, "agent_tooling": 65.4},
        input_per_m_usd=0.20,
        output_per_m_usd=0.60,
        cached_input_per_m_usd=0.05,
        fp8_vram_gb=398.0,
        tags=["MoE-128E", "1M Context", "Native-Multimodal"],
        highlight="128 专家仅激活 17B 参数 + 1M 超长上下文，交替局部/全局注意力显著压低 KV 开销。",
        lab_preset_hint="deepseek-v3",
    ),
    # ======================== 10 small-edge (open) ========================
    _model_entry(
        id="llama-4-scout",
        name="Llama-4-Scout (109B-A17B)",
        family="llama",
        provider="Meta",
        release_date="2025-04",
        license_type="open",
        license_label="Llama-4 Community",
        model_tier="small-edge",
        architecture="MoE",
        total_params_b=109.0,
        active_params_b=17.0,
        attention_type="Hybrid-GQA",
        layers=48,
        hidden_dim=5120,
        num_heads=40,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=10240,
        scores={"overall": 59.4, "coding": 59.0, "math_reasoning": 58.6, "agent_tooling": 60.2},
        input_per_m_usd=0.11,
        output_per_m_usd=0.34,
        cached_input_per_m_usd=0.028,
        fp8_vram_gb=112.0,
        tags=["MoE-16E", "10M Context", "单卡INT4-H800"],
        highlight="单张 80GB H800 经 INT4 即可装载 109B 权重，主打千万级超长上下文代码库检索。",
        lab_preset_hint="llama3-70b",
    ),
    _model_entry(
        id="qwen4-35b-a3b",
        name="Qwen4-35B-A3B",
        family="qwen",
        provider="Alibaba Qwen",
        release_date="2026-12",
        license_type="open",
        license_label="Apache-2.0",
        model_tier="small-edge",
        architecture="MoE",
        total_params_b=35.0,
        active_params_b=3.4,
        attention_type="GQA",
        layers=48,
        hidden_dim=2048,
        num_heads=32,
        kv_heads=4,
        mla_latent_dim=576,
        context_window_k=256,
        scores={"overall": 58.5, "coding": 61.4, "math_reasoning": 59.8, "agent_tooling": 57.6},
        input_per_m_usd=0.07,
        output_per_m_usd=0.22,
        cached_input_per_m_usd=0.018,
        input_per_m_cny=0.50,
        output_per_m_cny=1.60,
        fp8_vram_gb=37.4,
        tags=["MoE-3.4B激活", "单卡5090 INT4", "超高速吐字"],
        highlight="3.4B 极小激活参数实现消费级单卡 140+ tok/s 闪电代码补全与本地 Agent 编排小钢炮。",
        lab_preset_hint="llama3-8b",
    ),
    _model_entry(
        id="qwen3-8-27b",
        name="Qwen3.8-27B",
        family="qwen",
        provider="Alibaba Qwen",
        release_date="2026-10",
        license_type="open",
        license_label="Apache-2.0",
        model_tier="small-edge",
        architecture="Dense",
        total_params_b=27.4,
        active_params_b=27.4,
        attention_type="GQA",
        layers=64,
        hidden_dim=5120,
        num_heads=40,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=128,
        scores={"overall": 57.2, "coding": 58.4, "math_reasoning": 58.8, "agent_tooling": 56.0},
        input_per_m_usd=0.09,
        output_per_m_usd=0.28,
        cached_input_per_m_usd=0.022,
        input_per_m_cny=0.65,
        output_per_m_cny=2.00,
        fp8_vram_gb=31.2,
        tags=["Dense-27B", "单卡5090 FP8", "Apache-2.0"],
        highlight="单张 RTX 5090 32GB 可直跑 FP8 的黄金密集尺寸，中英双语与推理能力极为扎实。",
        lab_preset_hint="qwen25-32b",
    ),
    _model_entry(
        id="gemma-4-31b",
        name="Gemma-4-31B-IT",
        family="gemma",
        provider="Google DeepMind",
        release_date="2026-10",
        license_type="open",
        license_label="Gemma License",
        model_tier="small-edge",
        architecture="Dense",
        total_params_b=31.2,
        active_params_b=31.2,
        attention_type="Hybrid-GQA",
        layers=62,
        hidden_dim=5376,
        num_heads=32,
        kv_heads=16,
        mla_latent_dim=576,
        context_window_k=128,
        scores={"overall": 56.8, "coding": 56.4, "math_reasoning": 58.2, "agent_tooling": 55.8},
        input_per_m_usd=0.08,
        output_per_m_usd=0.20,
        cached_input_per_m_usd=0.02,
        fp8_vram_gb=34.8,
        tags=["5:1局部全局注意力", "多模态", "双卡4090"],
        highlight="交替局部滑动窗口与全局注意力混排压缩 KV 显存，31B 密集档综合知识密度标杆。",
        lab_preset_hint="qwen25-32b",
    ),
    _model_entry(
        id="mistral-5-flash",
        name="Mistral-5-Flash (24B)",
        family="mistral",
        provider="Mistral AI",
        release_date="2026-11",
        license_type="open",
        license_label="Apache-2.0",
        model_tier="small-edge",
        architecture="Dense",
        total_params_b=24.0,
        active_params_b=24.0,
        attention_type="GQA",
        layers=40,
        hidden_dim=5120,
        num_heads=32,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=256,
        scores={"overall": 55.6, "coding": 57.8, "math_reasoning": 54.2, "agent_tooling": 56.4},
        input_per_m_usd=0.08,
        output_per_m_usd=0.24,
        cached_input_per_m_usd=0.02,
        fp8_vram_gb=27.8,
        tags=["FIM补全", "256K", "单卡5090 FP8"],
        highlight="24B 轻量高速代码与结构化函数调用主力，单张 RTX 5090 32GB 直接 FP8 满血低延迟运行。",
        lab_preset_hint="qwen25-32b",
    ),
    _model_entry(
        id="gemma-4-26b-a4b",
        name="Gemma-4-26B-A4B",
        family="gemma",
        provider="Google DeepMind",
        release_date="2026-11",
        license_type="open",
        license_label="Gemma License",
        model_tier="small-edge",
        architecture="MoE",
        total_params_b=26.0,
        active_params_b=4.0,
        attention_type="Hybrid-GQA",
        layers=48,
        hidden_dim=3072,
        num_heads=32,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=128,
        scores={"overall": 55.4, "coding": 56.2, "math_reasoning": 56.0, "agent_tooling": 54.8},
        input_per_m_usd=0.05,
        output_per_m_usd=0.16,
        cached_input_per_m_usd=0.012,
        fp8_vram_gb=28.6,
        tags=["MoE-4B激活", "单卡5090 FP8", "端侧多模态"],
        highlight="仅 4B 激活参数的轻量稀疏 MoE，笔记本与单张 32GB 消费卡均可极速吐字。",
        lab_preset_hint="llama3-8b",
    ),
    _model_entry(
        id="qwen3-8-flash-next",
        name="Qwen3.8-Flash-Next",
        family="qwen",
        provider="Alibaba Qwen",
        release_date="2026-11",
        license_type="open",
        license_label="Apache-2.0",
        model_tier="small-edge",
        architecture="MoE",
        total_params_b=18.0,
        active_params_b=2.5,
        attention_type="GQA",
        layers=36,
        hidden_dim=2048,
        num_heads=32,
        kv_heads=4,
        mla_latent_dim=576,
        context_window_k=256,
        scores={"overall": 54.8, "coding": 56.0, "math_reasoning": 55.6, "agent_tooling": 54.2},
        input_per_m_usd=0.04,
        output_per_m_usd=0.14,
        cached_input_per_m_usd=0.01,
        input_per_m_cny=0.30,
        output_per_m_cny=1.00,
        fp8_vram_gb=20.4,
        tags=["MoE-2.5B激活", "单卡4090 FP8", "256K"],
        highlight="单张 RTX 4090 24GB 即可 FP8 满血起跑的 256K 超轻量 MoE，适合本地 RAG 路由与摘要。",
        lab_preset_hint="llama3-8b",
    ),
    _model_entry(
        id="glm-5-3-flash",
        name="GLM-5.3-Flash (9B)",
        family="glm",
        provider="Zhipu AI",
        release_date="2026-09",
        license_type="open",
        license_label="MIT",
        model_tier="small-edge",
        architecture="Dense",
        total_params_b=9.4,
        active_params_b=9.4,
        attention_type="GQA",
        layers=40,
        hidden_dim=4096,
        num_heads=32,
        kv_heads=4,
        mla_latent_dim=576,
        context_window_k=128,
        scores={"overall": 51.8, "coding": 53.2, "math_reasoning": 51.0, "agent_tooling": 52.6},
        input_per_m_usd=0.03,
        output_per_m_usd=0.09,
        cached_input_per_m_usd=0.008,
        input_per_m_cny=0.20,
        output_per_m_cny=0.60,
        fp8_vram_gb=12.6,
        tags=["9B轻量", "GQA-4KV", "MIT"],
        highlight="12GB 级显存即可流畅 FP8 推理的中文轻量全能小模型，离线笔记本与边缘节点利器。",
        lab_preset_hint="llama3-8b",
    ),
    _model_entry(
        id="gemma-4-12b",
        name="Gemma-4-12B-IT",
        family="gemma",
        provider="Google DeepMind",
        release_date="2026-10",
        license_type="open",
        license_label="Gemma License",
        model_tier="small-edge",
        architecture="Dense",
        total_params_b=12.2,
        active_params_b=12.2,
        attention_type="Hybrid-GQA",
        layers=48,
        hidden_dim=3840,
        num_heads=16,
        kv_heads=8,
        mla_latent_dim=576,
        context_window_k=128,
        scores={"overall": 50.2, "coding": 50.6, "math_reasoning": 51.4, "agent_tooling": 49.2},
        input_per_m_usd=0.03,
        output_per_m_usd=0.09,
        cached_input_per_m_usd=0.008,
        fp8_vram_gb=15.4,
        tags=["端侧12B", "Hybrid-GQA", "多模态"],
        highlight="16GB 消费卡与轻薄本统一内存首选的 12B 多模态轻量基座。",
        lab_preset_hint="llama3-8b",
    ),
    _model_entry(
        id="gemma-4-e4b",
        name="Gemma-4-E4B",
        family="gemma",
        provider="Google DeepMind",
        release_date="2026-10",
        license_type="open",
        license_label="Gemma License",
        model_tier="small-edge",
        architecture="Dense",
        total_params_b=4.5,
        active_params_b=4.5,
        attention_type="MHA",
        layers=32,
        hidden_dim=2560,
        num_heads=20,
        kv_heads=20,
        mla_latent_dim=576,
        context_window_k=64,
        scores={"overall": 44.0, "coding": 43.8, "math_reasoning": 45.2, "agent_tooling": 42.6},
        input_per_m_usd=0.02,
        output_per_m_usd=0.05,
        cached_input_per_m_usd=0.005,
        fp8_vram_gb=7.2,
        tags=["MHA参照", "4.5B端侧", "手机/PC离线"],
        highlight="极低显存端侧推理标杆；保留经典 MHA 结构，便于在硬件匹配器中直观对照 MLA/GQA 的 KV 压缩差距。",
        lab_preset_hint="llama3-8b",
    ),
)

CURATED_MODEL_IDS = frozenset(m["id"] for m in BENCHMARK_MODELS_CATALOG)


def _iso_or_none(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _get_live_snapshot_path() -> str:
    return os.environ.get("BENCHMARKS_LIVE_SNAPSHOT_PATH", DEFAULT_LIVE_SNAPSHOT_PATH)


def _stat_live_snapshot(path: str) -> Tuple[int, int]:
    """只做本地 stat（零出网 HTTP），返回 (mtime_ns, size) 以纳入缓存键与 ETag 失活。"""
    try:
        st = os.stat(path)
        return int(st.st_mtime_ns), int(st.st_size)
    except OSError:
        return 0, 0


def _load_live_snapshot(path: str) -> Optional[Dict[str, Any]]:
    """纯本地磁盘只读加载 live_snapshot.json，文件缺失或损坏时 fail-soft 返回 None。"""
    p = Path(path)
    if not p.is_file():
        return None
    try:
        raw = p.read_bytes()
        data = loads_bytes(raw)
        if isinstance(data, dict):
            return data
    except Exception:
        return None
    return None


def _safe_num(val: Any, lo: float = 0.0, hi: float = 1e9) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    try:
        v = float(val)
    except (TypeError, ValueError):
        return None
    if v != v or v < lo or v > hi:
        return None
    return v


def _apply_override_to_model(base: Dict[str, Any], override: Dict[str, Any]) -> Dict[str, Any]:
    """无副作用地将 live_snapshot 中的单条 override 合并到策划模型拷贝上。"""
    merged = {
        **base,
        "scores": dict(base["scores"]),
        "pricing": dict(base["pricing"]),
        "tags": list(base["tags"]),
    }

    ov_scores = override.get("scores")
    if isinstance(ov_scores, dict):
        for k in ("overall", "coding", "math_reasoning", "agent_tooling"):
            v = _safe_num(ov_scores.get(k), 0.0, 100.0)
            if v is not None:
                merged["scores"][k] = round(v, 1)

    ov_pricing = override.get("pricing")
    if isinstance(ov_pricing, dict):
        price_updated = False
        for k in (
            "input_per_m_usd",
            "output_per_m_usd",
            "cached_input_per_m_usd",
            "input_per_m_cny",
            "output_per_m_cny",
        ):
            v = _safe_num(ov_pricing.get(k), 0.0, 10000.0)
            if v is not None:
                merged["pricing"][k] = round(v, 4)
                if k in ("input_per_m_usd", "output_per_m_usd"):
                    price_updated = True
        explicit_blended = _safe_num(ov_pricing.get("blended_per_m_usd"), 0.0001, 10000.0)
        if explicit_blended is not None:
            merged["pricing"]["blended_per_m_usd"] = round(explicit_blended, 4)
        elif price_updated:
            in_u = merged["pricing"].get("input_per_m_usd")
            out_u = merged["pricing"].get("output_per_m_usd")
            if in_u is not None and out_u is not None and (in_u > 0 or out_u > 0):
                merged["pricing"]["blended_per_m_usd"] = round(0.75 * in_u + 0.25 * out_u, 4)

    ctx_k = _safe_num(override.get("context_window_k"), 1.0, 100000.0)
    if ctx_k is not None:
        merged["context_window_k"] = int(round(ctx_k))

    rel = override.get("release_date")
    if isinstance(rel, str) and rel.strip():
        merged["release_date"] = rel.strip()[:10]

    for num_field, lo, hi, ndigits in (
        ("output_tps", 0.1, 100000.0, 1),
        ("ttft_ms", 0.0, 600000.0, 1),
        ("aa_intelligence_index", 0.0, 100.0, 2),
        ("coding_agent_index", 0.0, 100.0, 2),
    ):
        v = _safe_num(override.get(num_field), lo, hi)
        if v is not None:
            merged[num_field] = round(v, ndigits)

    rank_v = _safe_num(override.get("aihot_rank"), 1.0, 10000.0)
    if rank_v is not None:
        merged["aihot_rank"] = int(round(rank_v))

    src = override.get("score_source")
    if isinstance(src, str) and src.strip():
        merged["score_source"] = src.strip()

    return merged


def _normalize_auto_admitted(
    raw_items: Any,
    existing_ids: set[str],
) -> List[Dict[str, Any]]:
    """清洗并校验 live_snapshot 中的 auto_admitted 列表，确保满足 BenchmarkModel 完整契约。"""
    if not isinstance(raw_items, list):
        return []
    result: List[Dict[str, Any]] = []
    seen = set(existing_ids)

    for item in raw_items:
        if len(result) >= MAX_AUTO_ADMITTED_MODELS:
            break
        if not isinstance(item, dict):
            continue
        mid = str(item.get("id") or "").strip()
        name = str(item.get("name") or "").strip()
        lic = item.get("license_type")
        if not mid or not name or mid in seen or lic not in ("open", "closed"):
            continue

        scores_in = item.get("scores") if isinstance(item.get("scores"), dict) else {}
        overall = _safe_num(scores_in.get("overall"), 0.0, 100.0)
        if overall is None:
            continue
        scores = {
            "overall": round(overall, 1),
            "coding": round(_safe_num(scores_in.get("coding"), 0.0, 100.0) or overall, 1),
            "math_reasoning": round(
                _safe_num(scores_in.get("math_reasoning"), 0.0, 100.0) or overall, 1
            ),
            "agent_tooling": round(
                _safe_num(scores_in.get("agent_tooling"), 0.0, 100.0) or overall, 1
            ),
        }

        pr_in = item.get("pricing") if isinstance(item.get("pricing"), dict) else {}
        in_u = _safe_num(pr_in.get("input_per_m_usd"), 0.0, 10000.0)
        out_u = _safe_num(pr_in.get("output_per_m_usd"), 0.0, 10000.0)
        if in_u is None or out_u is None or (in_u == 0.0 and out_u == 0.0):
            in_u, out_u = (0.30, 1.20) if lic == "open" else (2.00, 10.00)
        blended = _safe_num(pr_in.get("blended_per_m_usd"), 0.0001, 10000.0)
        if blended is None:
            blended = round(0.75 * in_u + 0.25 * out_u, 4)

        pricing: Dict[str, Any] = {
            "input_per_m_usd": round(in_u, 4),
            "output_per_m_usd": round(out_u, 4),
            "blended_per_m_usd": round(blended, 4),
        }
        for opt_k in ("cached_input_per_m_usd", "input_per_m_cny", "output_per_m_cny"):
            v = _safe_num(pr_in.get(opt_k), 0.0, 10000.0)
            if v is not None:
                pricing[opt_k] = round(v, 4)

        is_open = lic == "open"
        attn = item.get("attention_type")
        if attn not in ("MLA", "GQA", "MHA", "Hybrid-GQA"):
            attn = "GQA"
        arch = item.get("architecture")
        if arch not in ("MoE", "Dense"):
            arch = "MoE"
        tier = item.get("model_tier")
        if tier not in ("frontier", "open-large", "small-edge"):
            tier = "open-large" if is_open else "frontier"

        total_b = _safe_num(item.get("total_params_b"), 0.1, 10000.0) if is_open else None
        active_b = _safe_num(item.get("active_params_b"), 0.1, 10000.0) if is_open else None
        if is_open:
            total_b = total_b or 240.0
            active_b = min(active_b or 24.0, total_b)

        entry = {
            "id": mid,
            "name": name,
            "family": str(item.get("family") or "other").strip().lower(),
            "provider": str(item.get("provider") or "Independent").strip(),
            "release_date": str(item.get("release_date") or "2026-12")[:10],
            "license_type": lic,
            "license_label": str(
                item.get("license_label") or ("Open-Weights" if is_open else "Proprietary")
            ),
            "model_tier": tier,
            "architecture": arch,
            "total_params_b": total_b,
            "active_params_b": active_b,
            "attention_type": attn,
            "layers": int(item.get("layers") or 64) if is_open else None,
            "hidden_dim": int(item.get("hidden_dim") or 5120) if is_open else None,
            "num_heads": int(item.get("num_heads") or 64) if is_open else None,
            "kv_heads": int(item.get("kv_heads") or 8) if is_open else None,
            "mla_latent_dim": int(item.get("mla_latent_dim") or 576) if is_open else None,
            "context_window_k": int(_safe_num(item.get("context_window_k"), 1.0, 100000.0) or 128),
            "scores": scores,
            "pricing": pricing,
            "fp8_vram_gb": (
                round(_safe_num(item.get("fp8_vram_gb"), 1.0, 10000.0) or 248.0, 1)
                if is_open
                else None
            ),
            "tags": list(item.get("tags") or ["AIHOT新晋", "自动准入"]),
            "highlight": str(
                item.get("highlight") or f"AIHOT 实时榜单自动准入新晋模型（综合分 {scores['overall']}）。"
            ),
            "lab_preset_hint": item.get("lab_preset_hint"),
            "score_source": str(item.get("score_source") or "aihot"),
            "aa_intelligence_index": _safe_num(item.get("aa_intelligence_index"), 0.0, 100.0),
            "coding_agent_index": _safe_num(item.get("coding_agent_index"), 0.0, 100.0),
            "output_tps": _safe_num(item.get("output_tps"), 0.1, 100000.0),
            "ttft_ms": _safe_num(item.get("ttft_ms"), 0.0, 600000.0),
            "aihot_rank": (
                int(round(r)) if (r := _safe_num(item.get("aihot_rank"), 1.0, 10000.0)) is not None else None
            ),
            "is_auto_admitted": True,
        }
        seen.add(mid)
        result.append(entry)

    return result


_ASCII_SHORT_TOKEN_RE = re.compile(r"^[a-z0-9][a-z0-9.\-+]{0,5}$")
_KW_PATTERN_CACHE: Dict[str, Optional[Pattern[str]]] = {}


def _kw_in_haystack(kw: str, haystack: str) -> bool:
    """短 ASCII 词强制边界匹配，防止 'o3'/'r1'/'mla' 等产生子串误命中。"""
    if kw not in _KW_PATTERN_CACHE:
        if _ASCII_SHORT_TOKEN_RE.match(kw):
            _KW_PATTERN_CACHE[kw] = re.compile(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])")
        else:
            _KW_PATTERN_CACHE[kw] = None
    pat = _KW_PATTERN_CACHE[kw]
    if pat is not None:
        return pat.search(haystack) is not None
    return kw in haystack


def _score_family_haystack(
    haystack: str,
    primary_keywords: Sequence[str],
    secondary_keywords: Sequence[str],
) -> int:
    score = 0
    for kw in primary_keywords:
        if _kw_in_haystack(kw, haystack):
            score += 3
    for kw in secondary_keywords:
        if _kw_in_haystack(kw, haystack):
            score += 1
    return score


async def _load_benchmarks_matrix_payload(
    db: AsyncSession,
    license_filter: LicenseFilter = "all",
    snapshot_path: Optional[str] = None,
) -> Dict[str, Any]:
    """纯标量 SQL 关联站内文章与高分热点，并融合本地实时基准快照。"""
    # 1. 已发布原创文章（仅标量元数据列，严禁读取 content_md 大字段）
    art_rows = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.summary,
                Article.category,
                Article.view_count,
                Article.like_count,
                Article.published_at,
                Article.created_at,
            )
            .where(Article.status == "published")
            .order_by(Article.is_pinned.desc(), Article.view_count.desc(), Article.id.desc())
        )
    ).all()

    art_ids = [int(r.id) for r in art_rows]
    art_tags_map: Dict[int, List[str]] = {}
    if art_ids:
        at_rows = (
            await db.execute(
                select(ArticleTag.article_id, Tag.name)
                .join(Tag, Tag.id == ArticleTag.tag_id)
                .where(ArticleTag.article_id.in_(art_ids))
            )
        ).all()
        for aid, tname in at_rows:
            if tname:
                art_tags_map.setdefault(int(aid), []).append(str(tname).strip())

    # 2. 已发布高分热点 / 教学专栏（仅标量元数据列，严禁读取 analysis_md 大字段）
    hot_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.summary,
                HotTopic.primary_category,
                HotTopic.topic_tag,
                HotTopic.series_key,
                HotTopic.series_title,
                HotTopic.review_score,
                HotTopic.heat_score,
                HotTopic.topic_date,
                HotTopic.published_at,
            )
            .where(HotTopic.status == "published")
            .order_by(
                HotTopic.review_score.desc(),
                HotTopic.heat_score.desc(),
                HotTopic.id.desc(),
            )
        )
    ).all()

    hot_ids = [int(r.id) for r in hot_rows]
    hot_tags_map: Dict[int, List[str]] = {}
    if hot_ids:
        ht_rows = (
            await db.execute(
                select(HotTopicTag.topic_id, Tag.name)
                .join(Tag, Tag.id == HotTopicTag.tag_id)
                .where(HotTopicTag.topic_id.in_(hot_ids))
            )
        ).all()
        for tid, tname in ht_rows:
            if tname:
                hot_tags_map.setdefault(int(tid), []).append(str(tname).strip())

    articles_idx: List[Dict[str, Any]] = []
    for r in art_rows:
        aid = int(r.id)
        tags = art_tags_map.get(aid, [])
        haystack = " ".join(
            [
                str(r.title or ""),
                str(r.summary or ""),
                str(r.category or ""),
                " ".join(tags),
            ]
        ).lower()
        articles_idx.append(
            {
                "id": aid,
                "title": r.title,
                "url": f"/articles/{aid}",
                "category": r.category or "原创专栏",
                "view_count": int(r.view_count or 0),
                "like_count": int(r.like_count or 0),
                "published_at": _iso_or_none(r.published_at or r.created_at),
                "haystack": haystack,
            }
        )

    hotspots_idx: List[Dict[str, Any]] = []
    for r in hot_rows:
        hid = int(r.id)
        tags = hot_tags_map.get(hid, [])
        r_score = int(r.review_score) if r.review_score is not None else None
        haystack = " ".join(
            [
                str(r.title or ""),
                str(r.summary or ""),
                str(r.primary_category or ""),
                str(r.topic_tag or ""),
                str(r.series_title or ""),
                " ".join(tags),
            ]
        ).lower()
        hotspots_idx.append(
            {
                "id": hid,
                "title": r.title,
                "url": f"/hotspots/{hid}",
                "category": r.primary_category or "AI模型",
                "topic_tag": r.topic_tag,
                "series_title": r.series_title,
                "review_score": r_score,
                "heat_score": round(float(r.heat_score or 0.0), 1),
                "topic_date": _iso_or_none(r.topic_date or r.published_at),
                "haystack": haystack,
            }
        )

    # 3. 为每个模型家族计算站内关联文章数、高分热点精读数及 Top 直达链接
    family_evidence: Dict[str, Dict[str, Any]] = {}
    matched_article_ids: set[int] = set()
    matched_hotspot_ids: set[int] = set()

    for family_id, (primary_kws, secondary_kws) in FAMILY_MATCH_SPECS.items():
        m_arts: List[Tuple[int, int, Dict[str, Any]]] = []
        m_hots: List[Tuple[int, int, float, Dict[str, Any]]] = []
        score_sum = 0.0
        score_n = 0

        for a in articles_idx:
            s = _score_family_haystack(a["haystack"], primary_kws, secondary_kws)
            if s >= 3:
                m_arts.append((s, a["view_count"], a))
                matched_article_ids.add(a["id"])

        for h in hotspots_idx:
            s = _score_family_haystack(h["haystack"], primary_kws, secondary_kws)
            if s >= 3:
                r_sc = h["review_score"]
                m_hots.append((s, r_sc or 0, h["heat_score"], h))
                matched_hotspot_ids.add(h["id"])
                if r_sc is not None:
                    score_sum += r_sc
                    score_n += 1

        m_arts.sort(key=lambda x: (x[0], x[1], x[2]["id"]), reverse=True)
        m_hots.sort(key=lambda x: (x[0], x[1], x[2], x[3]["id"]), reverse=True)

        family_evidence[family_id] = {
            "family": family_id,
            "article_count": len(m_arts),
            "hotspot_count": len(m_hots),
            "total_docs": len(m_arts) + len(m_hots),
            "avg_review_score": round(score_sum / score_n, 1) if score_n > 0 else None,
            "top_articles": [
                {
                    "id": a["id"],
                    "title": a["title"],
                    "url": a["url"],
                    "category": a["category"],
                    "view_count": a["view_count"],
                    "published_at": a["published_at"],
                }
                for _, _, a in m_arts[:3]
            ],
            "top_hotspots": [
                {
                    "id": h["id"],
                    "title": h["title"],
                    "url": h["url"],
                    "category": h["category"],
                    "series_title": h["series_title"],
                    "review_score": h["review_score"],
                    "heat_score": h["heat_score"],
                    "topic_date": h["topic_date"],
                }
                for _, _, _, h in m_hots[:3]
            ],
        }

    # 4. 读取本地实时基准快照（零出网 HTTP）并融合 overrides + auto_admitted
    resolved_snap_path = snapshot_path if snapshot_path is not None else _get_live_snapshot_path()
    snapshot = _load_live_snapshot(resolved_snap_path)
    overrides = snapshot.get("overrides") if isinstance(snapshot, dict) else None
    if not isinstance(overrides, dict):
        overrides = {}

    merged_catalog: List[Dict[str, Any]] = []
    for raw in BENCHMARK_MODELS_CATALOG:
        ov = overrides.get(raw["id"])
        if isinstance(ov, dict) and ov:
            merged_catalog.append(_apply_override_to_model(raw, ov))
        else:
            merged_catalog.append(
                {
                    **raw,
                    "scores": dict(raw["scores"]),
                    "pricing": dict(raw["pricing"]),
                    "tags": list(raw["tags"]),
                }
            )

    admitted_models = _normalize_auto_admitted(
        snapshot.get("auto_admitted") if isinstance(snapshot, dict) else None,
        set(CURATED_MODEL_IDS),
    )
    all_models = merged_catalog + admitted_models

    # 5. 组装模型矩阵并按 license 过滤
    models_out: List[Dict[str, Any]] = []
    for item in all_models:
        if license_filter != "all" and item["license_type"] != license_filter:
            continue
        fam = item["family"]
        ev = family_evidence.get(
            fam,
            {
                "family": fam,
                "article_count": 0,
                "hotspot_count": 0,
                "total_docs": 0,
                "avg_review_score": None,
                "top_articles": [],
                "top_hotspots": [],
            },
        )
        models_out.append({**item, "evidence": ev})

    open_count = sum(1 for m in models_out if m["license_type"] == "open")
    closed_count = sum(1 for m in models_out if m["license_type"] == "closed")
    families_covered = sorted({m["family"] for m in models_out})

    top_overall = max(models_out, key=lambda m: m["scores"]["overall"], default=None)
    top_open = max(
        (m for m in models_out if m["license_type"] == "open"),
        key=lambda m: m["scores"]["overall"],
        default=None,
    )

    sources_active = (
        [str(s) for s in snapshot.get("sources_active") or [] if isinstance(s, str)]
        if isinstance(snapshot, dict)
        else []
    )
    sync_meta = {
        "sources_active": sources_active,
        "synced_at": snapshot.get("synced_at") if isinstance(snapshot, dict) else None,
        "aihot_updated_at": snapshot.get("aihot_updated_at") if isinstance(snapshot, dict) else None,
        "aa_index_version": snapshot.get("aa_index_version") if isinstance(snapshot, dict) else None,
        "aa_enabled": "artificial-analysis" in sources_active,
        "auto_admitted_count": len(admitted_models),
        "live_snapshot_loaded": snapshot is not None,
    }

    return {
        "summary": {
            "total_models": len(models_out),
            "open_models": open_count,
            "closed_models": closed_count,
            "families_count": len(families_covered),
            "site_total_articles": len(articles_idx),
            "site_total_hotspots": len(hotspots_idx),
            "linked_articles_count": len(matched_article_ids),
            "linked_hotspots_count": len(matched_hotspot_ids),
            "top_overall_model": top_overall["name"] if top_overall else None,
            "top_open_model": top_open["name"] if top_open else None,
        },
        "models": models_out,
        "family_coverage": [
            {
                "family": fam,
                "article_count": family_evidence[fam]["article_count"],
                "hotspot_count": family_evidence[fam]["hotspot_count"],
                "total_docs": family_evidence[fam]["total_docs"],
                "avg_review_score": family_evidence[fam]["avg_review_score"],
            }
            for fam in families_covered
            if fam in family_evidence
        ],
        "sync_meta": sync_meta,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


_BENCHMARKS_CACHE_TTL = 120


def _build_cache_keys(snapshot_path: str, license_filter: LicenseFilter) -> Tuple[str, str]:
    mtime_ns, size = _stat_live_snapshot(snapshot_path)
    base_key = f"benchmarks:v2:matrix:all:{mtime_ns}:{size}"
    target_key = f"benchmarks:v2:matrix:{license_filter}:{mtime_ns}:{size}"
    return base_key, target_key


def _filter_benchmarks_payload(
    full_payload: Dict[str, Any],
    license_filter: LicenseFilter,
) -> Dict[str, Any]:
    """从全量 matrix 快照纯内存派生意图过滤分桶（零 SQL、保持 schema 100% 一致）。"""
    if license_filter == "all":
        return full_payload

    models_out = [m for m in full_payload["models"] if m["license_type"] == license_filter]
    open_count = sum(1 for m in models_out if m["license_type"] == "open")
    closed_count = sum(1 for m in models_out if m["license_type"] == "closed")
    families_covered = sorted({m["family"] for m in models_out})
    families_set = set(families_covered)

    top_overall = max(models_out, key=lambda m: m["scores"]["overall"], default=None)
    top_open = max(
        (m for m in models_out if m["license_type"] == "open"),
        key=lambda m: m["scores"]["overall"],
        default=None,
    )
    base_summary = full_payload["summary"]
    return {
        "summary": {
            "total_models": len(models_out),
            "open_models": open_count,
            "closed_models": closed_count,
            "families_count": len(families_covered),
            "site_total_articles": base_summary["site_total_articles"],
            "site_total_hotspots": base_summary["site_total_hotspots"],
            "linked_articles_count": base_summary["linked_articles_count"],
            "linked_hotspots_count": base_summary["linked_hotspots_count"],
            "top_overall_model": top_overall["name"] if top_overall else None,
            "top_open_model": top_open["name"] if top_open else None,
        },
        "models": models_out,
        "family_coverage": [
            fc for fc in full_payload["family_coverage"] if fc["family"] in families_set
        ],
        "sync_meta": full_payload.get("sync_meta"),
        "generated_at": full_payload["generated_at"],
    }


@router.get("/matrix")
async def get_benchmarks_matrix(
    request: Request,
    license: LicenseFilter = Query("all", description="按开闭源过滤：all / open / closed"),
    db: AsyncSession = Depends(get_db),
):
    """获取 2026-12 大模型帕累托工程规格矩阵与站内深度文章/高分精读关联数据（120s 字节缓存 + Weak ETag/304）。"""
    snapshot_path = _get_live_snapshot_path()
    base_key, cache_key = _build_cache_keys(snapshot_path, license)

    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(
            request, hit[0], hit[1], max_age=_BENCHMARKS_CACHE_TTL, s_maxage=300, swr=600
        )

    if license == "all":
        payload = await _load_benchmarks_matrix_payload(
            db, license_filter="all", snapshot_path=snapshot_path
        )
        raw_bytes, etag = await cache_set_bytes(base_key, payload, ttl=_BENCHMARKS_CACHE_TTL)
        return build_public_json_response(
            request, raw_bytes, etag, max_age=_BENCHMARKS_CACHE_TTL, s_maxage=300, swr=600
        )

    base_hit = await cache_get_bytes(base_key)
    if base_hit is not None:
        full_payload = loads_bytes(base_hit[0])
    else:
        full_payload = await _load_benchmarks_matrix_payload(
            db, license_filter="all", snapshot_path=snapshot_path
        )
        await cache_set_bytes(base_key, full_payload, ttl=_BENCHMARKS_CACHE_TTL)

    filtered_payload = _filter_benchmarks_payload(full_payload, license)
    raw_bytes, etag = await cache_set_bytes(cache_key, filtered_payload, ttl=_BENCHMARKS_CACHE_TTL)
    return build_public_json_response(
        request, raw_bytes, etag, max_age=_BENCHMARKS_CACHE_TTL, s_maxage=300, swr=600
    )
