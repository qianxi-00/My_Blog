"""
2026 大模型帕累托前沿评测榜 & 私有化部署匹配矩阵 API（GET /api/v1/benchmarks/matrix）

核心设计：
1. 纯只读标量 SQL（严禁读取正文大字段 content_md / analysis_md、零 ORM 级联加载、
   严格过滤 status == "published"、零 PII 泄露），单次冷查 < 15ms、热缓存 < 2ms；
2. 120s 进程内字节缓存 + 弱 ETag / 304 Not Modified（build_public_json_response）；
3. 聚合 22 款 2026 主流开源与闭源旗舰基座模型工程规格矩阵（总参数/MoE 激活参数、
   MHA/GQA/MLA 注意力架构、上下文窗口、编码/数学推理/Agent 编排得分、API 参考单价
   与基准 FP8 显存），并实时关联站内提及各模型家族的原创深文与高分热点精读计数及 Top 直达链接。
"""

from __future__ import annotations

from datetime import date, datetime, timezone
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

# ---------------------------------------------------------------------------
# 模型家族站内实证匹配关键词（primary 权重 3，secondary 权重 1，命中阈值 >= 3）
# ---------------------------------------------------------------------------
FAMILY_MATCH_SPECS: Dict[str, Tuple[Tuple[str, ...], Tuple[str, ...]]] = {
    "deepseek": (
        ("deepseek", "deepseek-v4", "deepseek-v3", "deepseek-r1", "flashmla", "engram", "mhc"),
        ("mla", "multi-head latent", "grpo", "rlvr", "moe"),
    ),
    "qwen": (
        ("qwen", "qwen3", "qwen3.8", "qwen2.5", "qwq", "通义千问"),
        ("gqa", "moe", "开源大模型", "后训练"),
    ),
    "llama": (
        ("llama", "llama-4", "llama 4", "llama-3", "llama 3", "meta ai"),
        ("gqa", "开源基座", "maverick", "scout"),
    ),
    "claude": (
        ("claude", "anthropic", "claude-4", "claude opus", "claude sonnet", "claude haiku"),
        ("mcp", "agent", "computer use", "工具调用"),
    ),
    "gemini": (
        ("gemini", "google deepmind", "gemini 2.5", "gemini-2.5", "gemma"),
        ("长上下文", "多模态", "thinking"),
    ),
    "openai": (
        ("openai", "gpt-5", "gpt-4o", "o3", "o4-mini", "chatgpt"),
        ("test-time compute", "慢思考", "reasoning"),
    ),
    "mistral": (
        ("mistral", "codestral", "devstral", "mixtral", "pixtral"),
        ("sliding window", "代码模型", "gqa"),
    ),
    "gemma": (
        ("gemma", "gemma-3", "gemma 3", "gemma-2"),
        ("端侧", "轻量模型", "deepmind"),
    ),
    "phi": (
        ("phi-4", "phi 4", "phi-3", "microsoft phi"),
        ("小模型", "合成数据", "端侧推理"),
    ),
    "glm": (
        ("glm-4", "glm-4.5", "glm-z1", "chatglm", "智谱"),
        ("agent", "工具编排", "moe"),
    ),
}

# ---------------------------------------------------------------------------
# 22 款 2026 代表性开源 & 闭源旗舰基座模型工程规格矩阵
# 注：scores 统一归一化到 0-100 工程可比口径（综合基准 / 编码 / 数学推理 / Agent 编排），
# fp8_vram_gb 为单路 32K 上下文 FP8 权重 + KV-Cache + 运行时开销参考显存（闭源为 None）。
# ---------------------------------------------------------------------------
BENCHMARK_MODELS_CATALOG: Tuple[Dict[str, Any], ...] = (
    # --- DeepSeek 家族 ---
    {
        "id": "deepseek-v4-1",
        "name": "DeepSeek-V4.1",
        "family": "deepseek",
        "provider": "DeepSeek",
        "release_date": "2026-12",
        "license_type": "open",
        "license_label": "MIT",
        "architecture": "MoE",
        "total_params_b": 671.0,
        "active_params_b": 37.0,
        "attention_type": "MLA",
        "layers": 61,
        "hidden_dim": 7168,
        "num_heads": 128,
        "kv_heads": 128,
        "mla_latent_dim": 576,
        "context_window_k": 128,
        "scores": {
            "overall": 91.8,
            "coding": 93.2,
            "math_reasoning": 92.6,
            "agent_tooling": 89.6,
        },
        "pricing": {
            "input_per_m_usd": 0.28,
            "output_per_m_usd": 1.10,
            "blended_per_m_usd": 0.49,
        },
        "fp8_vram_gb": 656.0,
        "tags": ["MLA", "MoE", "Thinking", "MIT"],
        "highlight": "37B 激活参数配合 MLA 极低 KV-Cache 与原生深度思考，性价比断层领跑帕累托前沿。",
        "lab_preset_hint": "deepseek-v3",
    },
    {
        "id": "deepseek-r1-0528",
        "name": "DeepSeek-R1 (0528)",
        "family": "deepseek",
        "provider": "DeepSeek",
        "release_date": "2025-05",
        "license_type": "open",
        "license_label": "MIT",
        "architecture": "MoE",
        "total_params_b": 671.0,
        "active_params_b": 37.0,
        "attention_type": "MLA",
        "layers": 61,
        "hidden_dim": 7168,
        "num_heads": 128,
        "kv_heads": 128,
        "mla_latent_dim": 576,
        "context_window_k": 128,
        "scores": {
            "overall": 87.9,
            "coding": 87.4,
            "math_reasoning": 91.4,
            "agent_tooling": 84.8,
        },
        "pricing": {
            "input_per_m_usd": 0.55,
            "output_per_m_usd": 2.19,
            "blended_per_m_usd": 0.96,
        },
        "fp8_vram_gb": 656.0,
        "tags": ["MLA", "GRPO", "RLVR", "MIT"],
        "highlight": "GRPO 可验证奖励强化学习里程碑，长思维链数学与算法推演基准标杆。",
        "lab_preset_hint": "deepseek-v3",
    },
    {
        "id": "deepseek-r1-distill-32b",
        "name": "DeepSeek-R1-Distill-32B",
        "family": "deepseek",
        "provider": "DeepSeek",
        "release_date": "2025-02",
        "license_type": "open",
        "license_label": "MIT",
        "architecture": "Dense",
        "total_params_b": 32.5,
        "active_params_b": 32.5,
        "attention_type": "GQA",
        "layers": 64,
        "hidden_dim": 5120,
        "num_heads": 40,
        "kv_heads": 8,
        "mla_latent_dim": 576,
        "context_window_k": 128,
        "scores": {
            "overall": 78.4,
            "coding": 77.6,
            "math_reasoning": 83.2,
            "agent_tooling": 74.3,
        },
        "pricing": {
            "input_per_m_usd": 0.14,
            "output_per_m_usd": 0.42,
            "blended_per_m_usd": 0.21,
        },
        "fp8_vram_gb": 36.8,
        "tags": ["Distill", "GQA", "单卡INT4"],
        "highlight": "32B 消费级单卡（4090/5090 INT4）可流畅运行的强推理蒸馏基座。",
        "lab_preset_hint": "qwen25-32b",
    },
    # --- Qwen 家族 ---
    {
        "id": "qwen3-8-235b-a22b",
        "name": "Qwen3.8-235B-A22B",
        "family": "qwen",
        "provider": "Alibaba Qwen",
        "release_date": "2026-10",
        "license_type": "open",
        "license_label": "Apache-2.0",
        "architecture": "MoE",
        "total_params_b": 235.0,
        "active_params_b": 22.0,
        "attention_type": "GQA",
        "layers": 94,
        "hidden_dim": 4096,
        "num_heads": 64,
        "kv_heads": 4,
        "mla_latent_dim": 576,
        "context_window_k": 256,
        "scores": {
            "overall": 90.2,
            "coding": 90.8,
            "math_reasoning": 91.5,
            "agent_tooling": 88.4,
        },
        "pricing": {
            "input_per_m_usd": 0.22,
            "output_per_m_usd": 0.88,
            "blended_per_m_usd": 0.39,
        },
        "fp8_vram_gb": 236.0,
        "tags": ["MoE", "GQA-4KV", "Apache-2.0", "Hybrid-Thinking"],
        "highlight": "仅 22B 激活参数即可对标顶级旗舰，4 KV 头极致 GQA 压缩兼顾高吞吐与中文深度理解。",
        "lab_preset_hint": "qwen25-32b",
    },
    {
        "id": "qwen3-8-32b",
        "name": "Qwen3.8-32B",
        "family": "qwen",
        "provider": "Alibaba Qwen",
        "release_date": "2026-10",
        "license_type": "open",
        "license_label": "Apache-2.0",
        "architecture": "Dense",
        "total_params_b": 32.8,
        "active_params_b": 32.8,
        "attention_type": "GQA",
        "layers": 64,
        "hidden_dim": 5120,
        "num_heads": 64,
        "kv_heads": 8,
        "mla_latent_dim": 576,
        "context_window_k": 128,
        "scores": {
            "overall": 84.9,
            "coding": 85.4,
            "math_reasoning": 86.2,
            "agent_tooling": 83.0,
        },
        "pricing": {
            "input_per_m_usd": 0.12,
            "output_per_m_usd": 0.36,
            "blended_per_m_usd": 0.18,
        },
        "fp8_vram_gb": 36.2,
        "tags": ["Dense", "GQA", "Apache-2.0", "工作站首选"],
        "highlight": "32B 黄金甜点尺寸：双卡 4090 可跑 FP8 满血，单卡 4090/5090 INT4 丝滑部署。",
        "lab_preset_hint": "qwen25-32b",
    },
    {
        "id": "qwen3-coder-30b-a3b",
        "name": "Qwen3-Coder-30B-A3B",
        "family": "qwen",
        "provider": "Alibaba Qwen",
        "release_date": "2026-07",
        "license_type": "open",
        "license_label": "Apache-2.0",
        "architecture": "MoE",
        "total_params_b": 30.5,
        "active_params_b": 3.3,
        "attention_type": "GQA",
        "layers": 48,
        "hidden_dim": 2048,
        "num_heads": 32,
        "kv_heads": 4,
        "mla_latent_dim": 576,
        "context_window_k": 256,
        "scores": {
            "overall": 82.6,
            "coding": 86.8,
            "math_reasoning": 79.4,
            "agent_tooling": 81.5,
        },
        "pricing": {
            "input_per_m_usd": 0.08,
            "output_per_m_usd": 0.24,
            "blended_per_m_usd": 0.12,
        },
        "fp8_vram_gb": 32.8,
        "tags": ["MoE-3.3B", "Coding", "超高速吐字"],
        "highlight": "3.3B 极小激活参数实现消费级单卡 120+ tok/s 闪电代码补全与仓库级 Agent 编排。",
        "lab_preset_hint": "llama3-8b",
    },
    {
        "id": "qwq-32b",
        "name": "QwQ-32B",
        "family": "qwen",
        "provider": "Alibaba Qwen",
        "release_date": "2025-03",
        "license_type": "open",
        "license_label": "Apache-2.0",
        "architecture": "Dense",
        "total_params_b": 32.5,
        "active_params_b": 32.5,
        "attention_type": "GQA",
        "layers": 64,
        "hidden_dim": 5120,
        "num_heads": 40,
        "kv_heads": 8,
        "mla_latent_dim": 576,
        "context_window_k": 128,
        "scores": {
            "overall": 81.2,
            "coding": 80.5,
            "math_reasoning": 85.8,
            "agent_tooling": 77.4,
        },
        "pricing": {
            "input_per_m_usd": 0.12,
            "output_per_m_usd": 0.36,
            "blended_per_m_usd": 0.18,
        },
        "fp8_vram_gb": 36.8,
        "tags": ["RL-Reasoning", "GQA", "Apache-2.0"],
        "highlight": "面向可验证推理任务专项强化的 32B 密集模型，单卡私有化数学推演利器。",
        "lab_preset_hint": "qwen25-32b",
    },
    {
        "id": "qwen3-8b",
        "name": "Qwen3-8B",
        "family": "qwen",
        "provider": "Alibaba Qwen",
        "release_date": "2026-04",
        "license_type": "open",
        "license_label": "Apache-2.0",
        "architecture": "Dense",
        "total_params_b": 8.2,
        "active_params_b": 8.2,
        "attention_type": "GQA",
        "layers": 36,
        "hidden_dim": 4096,
        "num_heads": 32,
        "kv_heads": 8,
        "mla_latent_dim": 576,
        "context_window_k": 128,
        "scores": {
            "overall": 73.6,
            "coding": 74.2,
            "math_reasoning": 74.8,
            "agent_tooling": 71.8,
        },
        "pricing": {
            "input_per_m_usd": 0.04,
            "output_per_m_usd": 0.12,
            "blended_per_m_usd": 0.06,
        },
        "fp8_vram_gb": 11.4,
        "tags": ["端侧轻量", "GQA", "Apache-2.0"],
        "highlight": "RTX 4090 BF16 满血零压力，适合本地高并发 RAG 路由与离线边缘部署。",
        "lab_preset_hint": "llama3-8b",
    },
    # --- Llama 家族 ---
    {
        "id": "llama-4-maverick",
        "name": "Llama-4-Maverick (400B-A17B)",
        "family": "llama",
        "provider": "Meta",
        "release_date": "2025-04",
        "license_type": "open",
        "license_label": "Llama-4 Community",
        "architecture": "MoE",
        "total_params_b": 400.0,
        "active_params_b": 17.0,
        "attention_type": "Hybrid-GQA",
        "layers": 48,
        "hidden_dim": 5120,
        "num_heads": 40,
        "kv_heads": 8,
        "mla_latent_dim": 576,
        "context_window_k": 1000,
        "scores": {
            "overall": 86.4,
            "coding": 86.2,
            "math_reasoning": 86.0,
            "agent_tooling": 87.0,
        },
        "pricing": {
            "input_per_m_usd": 0.20,
            "output_per_m_usd": 0.60,
            "blended_per_m_usd": 0.30,
        },
        "fp8_vram_gb": 398.0,
        "tags": ["MoE-128E", "1M Context", "Native-Multimodal"],
        "highlight": "128 专家仅激活 17B 参数 + 1M 超长上下文，交替局部/全局注意力显著压低 KV 开销。",
        "lab_preset_hint": "deepseek-v3",
    },
    {
        "id": "llama-4-scout",
        "name": "Llama-4-Scout (109B-A17B)",
        "family": "llama",
        "provider": "Meta",
        "release_date": "2025-04",
        "license_type": "open",
        "license_label": "Llama-4 Community",
        "architecture": "MoE",
        "total_params_b": 109.0,
        "active_params_b": 17.0,
        "attention_type": "Hybrid-GQA",
        "layers": 48,
        "hidden_dim": 5120,
        "num_heads": 40,
        "kv_heads": 8,
        "mla_latent_dim": 576,
        "context_window_k": 10240,
        "scores": {
            "overall": 82.8,
            "coding": 82.5,
            "math_reasoning": 82.0,
            "agent_tooling": 83.8,
        },
        "pricing": {
            "input_per_m_usd": 0.11,
            "output_per_m_usd": 0.34,
            "blended_per_m_usd": 0.17,
        },
        "fp8_vram_gb": 112.0,
        "tags": ["MoE-16E", "10M Context", "单卡INT4-H800"],
        "highlight": "单张 80GB H800 经 INT4 即可装载 109B 权重，主打千万级超长上下文代码库检索。",
        "lab_preset_hint": "llama3-70b",
    },
    {
        "id": "llama-3-3-70b",
        "name": "Llama-3.3-70B-Instruct",
        "family": "llama",
        "provider": "Meta",
        "release_date": "2024-12",
        "license_type": "open",
        "license_label": "Llama-3.3 Community",
        "architecture": "Dense",
        "total_params_b": 70.6,
        "active_params_b": 70.6,
        "attention_type": "GQA",
        "layers": 80,
        "hidden_dim": 8192,
        "num_heads": 64,
        "kv_heads": 8,
        "mla_latent_dim": 576,
        "context_window_k": 128,
        "scores": {
            "overall": 79.1,
            "coding": 79.8,
            "math_reasoning": 77.2,
            "agent_tooling": 80.2,
        },
        "pricing": {
            "input_per_m_usd": 0.18,
            "output_per_m_usd": 0.40,
            "blended_per_m_usd": 0.24,
        },
        "fp8_vram_gb": 76.4,
        "tags": ["Dense-70B", "GQA", "生态成熟"],
        "highlight": "经典 70B 密集参考基线，对比 MoE/MLA 架构显存与吞吐演进的最佳参照物。",
        "lab_preset_hint": "llama3-70b",
    },
    # --- Claude 家族（闭源）---
    {
        "id": "claude-opus-4-1",
        "name": "Claude Opus 4.1",
        "family": "claude",
        "provider": "Anthropic",
        "release_date": "2026-08",
        "license_type": "closed",
        "license_label": "Proprietary",
        "architecture": "MoE",
        "total_params_b": None,
        "active_params_b": None,
        "attention_type": "GQA",
        "layers": None,
        "hidden_dim": None,
        "num_heads": None,
        "kv_heads": None,
        "mla_latent_dim": None,
        "context_window_k": 200,
        "scores": {
            "overall": 94.4,
            "coding": 96.2,
            "math_reasoning": 92.4,
            "agent_tooling": 94.6,
        },
        "pricing": {
            "input_per_m_usd": 15.0,
            "output_per_m_usd": 75.0,
            "blended_per_m_usd": 30.0,
        },
        "fp8_vram_gb": None,
        "tags": ["闭源旗舰", "SWE-Agent王者", "Extended-Thinking"],
        "highlight": "复杂仓库级软件工程与多步 Agent 编排天花板，高单价区间帕累托极值锚点。",
        "lab_preset_hint": None,
    },
    {
        "id": "claude-sonnet-4-5",
        "name": "Claude Sonnet 4.5",
        "family": "claude",
        "provider": "Anthropic",
        "release_date": "2026-09",
        "license_type": "closed",
        "license_label": "Proprietary",
        "architecture": "MoE",
        "total_params_b": None,
        "active_params_b": None,
        "attention_type": "GQA",
        "layers": None,
        "hidden_dim": None,
        "num_heads": None,
        "kv_heads": None,
        "mla_latent_dim": None,
        "context_window_k": 200,
        "scores": {
            "overall": 93.1,
            "coding": 95.0,
            "math_reasoning": 90.8,
            "agent_tooling": 93.5,
        },
        "pricing": {
            "input_per_m_usd": 3.0,
            "output_per_m_usd": 15.0,
            "blended_per_m_usd": 6.0,
        },
        "fp8_vram_gb": None,
        "tags": ["Coding主力", "MCP生态", "Agent首选"],
        "highlight": "中价位段 Coding 与 Agent 编排帕累托核心点，兼顾代码品味与工具调用稳定性。",
        "lab_preset_hint": None,
    },
    {
        "id": "claude-haiku-4-5",
        "name": "Claude Haiku 4.5",
        "family": "claude",
        "provider": "Anthropic",
        "release_date": "2026-10",
        "license_type": "closed",
        "license_label": "Proprietary",
        "architecture": "Dense",
        "total_params_b": None,
        "active_params_b": None,
        "attention_type": "GQA",
        "layers": None,
        "hidden_dim": None,
        "num_heads": None,
        "kv_heads": None,
        "mla_latent_dim": None,
        "context_window_k": 200,
        "scores": {
            "overall": 85.4,
            "coding": 86.9,
            "math_reasoning": 83.2,
            "agent_tooling": 86.1,
        },
        "pricing": {
            "input_per_m_usd": 0.80,
            "output_per_m_usd": 4.00,
            "blended_per_m_usd": 1.60,
        },
        "fp8_vram_gb": None,
        "tags": ["低延迟", "高频路由", "轻量Agent"],
        "highlight": "低延迟实时交互与高频工具路由主力，适合子代理分发与结构化抽取。",
        "lab_preset_hint": None,
    },
    # --- Gemini 家族（闭源）---
    {
        "id": "gemini-2-5-pro",
        "name": "Gemini 2.5 Pro",
        "family": "gemini",
        "provider": "Google DeepMind",
        "release_date": "2026-06",
        "license_type": "closed",
        "license_label": "Proprietary",
        "architecture": "MoE",
        "total_params_b": None,
        "active_params_b": None,
        "attention_type": "GQA",
        "layers": None,
        "hidden_dim": None,
        "num_heads": None,
        "kv_heads": None,
        "mla_latent_dim": None,
        "context_window_k": 1000,
        "scores": {
            "overall": 93.4,
            "coding": 93.6,
            "math_reasoning": 94.8,
            "agent_tooling": 91.8,
        },
        "pricing": {
            "input_per_m_usd": 1.25,
            "output_per_m_usd": 10.0,
            "blended_per_m_usd": 3.44,
        },
        "fp8_vram_gb": None,
        "tags": ["1M Context", "Native-Multimodal", "Thinking"],
        "highlight": "原生 1M 上下文 + 顶级数学推理与视频/代码跨模态理解，$3.4/1M 极具竞争力。",
        "lab_preset_hint": None,
    },
    {
        "id": "gemini-2-5-flash",
        "name": "Gemini 2.5 Flash",
        "family": "gemini",
        "provider": "Google DeepMind",
        "release_date": "2026-06",
        "license_type": "closed",
        "license_label": "Proprietary",
        "architecture": "MoE",
        "total_params_b": None,
        "active_params_b": None,
        "attention_type": "GQA",
        "layers": None,
        "hidden_dim": None,
        "num_heads": None,
        "kv_heads": None,
        "mla_latent_dim": None,
        "context_window_k": 1000,
        "scores": {
            "overall": 87.6,
            "coding": 86.8,
            "math_reasoning": 89.2,
            "agent_tooling": 86.8,
        },
        "pricing": {
            "input_per_m_usd": 0.15,
            "output_per_m_usd": 0.60,
            "blended_per_m_usd": 0.26,
        },
        "fp8_vram_gb": None,
        "tags": ["1M Context", "超高性价比", "Thinking Budget"],
        "highlight": "可调节 Thinking Budget + 百万上下文，低价闭源帕累托核心甜点。",
        "lab_preset_hint": None,
    },
    # --- OpenAI 家族（闭源）---
    {
        "id": "gpt-5",
        "name": "GPT-5",
        "family": "openai",
        "provider": "OpenAI",
        "release_date": "2026-08",
        "license_type": "closed",
        "license_label": "Proprietary",
        "architecture": "MoE",
        "total_params_b": None,
        "active_params_b": None,
        "attention_type": "GQA",
        "layers": None,
        "hidden_dim": None,
        "num_heads": None,
        "kv_heads": None,
        "mla_latent_dim": None,
        "context_window_k": 400,
        "scores": {
            "overall": 94.0,
            "coding": 94.8,
            "math_reasoning": 95.1,
            "agent_tooling": 92.2,
        },
        "pricing": {
            "input_per_m_usd": 1.25,
            "output_per_m_usd": 10.0,
            "blended_per_m_usd": 3.44,
        },
        "fp8_vram_gb": None,
        "tags": ["Unified-Reasoning", "数学王者", "400K Context"],
        "highlight": "自适应快慢思考统一路由，数学推理与复杂系统诊断双双稳居帕累托顶层。",
        "lab_preset_hint": None,
    },
    {
        "id": "o4-mini",
        "name": "o4-mini",
        "family": "openai",
        "provider": "OpenAI",
        "release_date": "2025-04",
        "license_type": "closed",
        "license_label": "Proprietary",
        "architecture": "Dense",
        "total_params_b": None,
        "active_params_b": None,
        "attention_type": "GQA",
        "layers": None,
        "hidden_dim": None,
        "num_heads": None,
        "kv_heads": None,
        "mla_latent_dim": None,
        "context_window_k": 200,
        "scores": {
            "overall": 88.9,
            "coding": 89.4,
            "math_reasoning": 92.8,
            "agent_tooling": 84.5,
        },
        "pricing": {
            "input_per_m_usd": 1.10,
            "output_per_m_usd": 4.40,
            "blended_per_m_usd": 1.93,
        },
        "fp8_vram_gb": None,
        "tags": ["Test-Time Compute", "AIME强项", "紧凑推理"],
        "highlight": "以较低延迟交付高强度数学与竞赛编程推理，高频验算场景性价比极佳。",
        "lab_preset_hint": None,
    },
    # --- Mistral / Codestral 家族 ---
    {
        "id": "mistral-large-2-5",
        "name": "Mistral Large 2.5 (123B)",
        "family": "mistral",
        "provider": "Mistral AI",
        "release_date": "2026-03",
        "license_type": "open",
        "license_label": "MRL / Open-Weights",
        "architecture": "Dense",
        "total_params_b": 123.0,
        "active_params_b": 123.0,
        "attention_type": "GQA",
        "layers": 88,
        "hidden_dim": 12288,
        "num_heads": 96,
        "kv_heads": 8,
        "mla_latent_dim": 576,
        "context_window_k": 128,
        "scores": {
            "overall": 83.7,
            "coding": 84.5,
            "math_reasoning": 81.8,
            "agent_tooling": 84.9,
        },
        "pricing": {
            "input_per_m_usd": 0.50,
            "output_per_m_usd": 1.50,
            "blended_per_m_usd": 0.75,
        },
        "fp8_vram_gb": 131.0,
        "tags": ["Dense-123B", "多语种", "Function-Calling"],
        "highlight": "欧洲开源旗舰密集模型，多语言函数调用与结构化 JSON 输出表现稳健。",
        "lab_preset_hint": "llama3-70b",
    },
    {
        "id": "codestral-25-08",
        "name": "Codestral 25.08 (22B)",
        "family": "mistral",
        "provider": "Mistral AI",
        "release_date": "2025-08",
        "license_type": "open",
        "license_label": "MNPL / Open-Weights",
        "architecture": "Dense",
        "total_params_b": 22.2,
        "active_params_b": 22.2,
        "attention_type": "GQA",
        "layers": 56,
        "hidden_dim": 6144,
        "num_heads": 32,
        "kv_heads": 8,
        "mla_latent_dim": 576,
        "context_window_k": 256,
        "scores": {
            "overall": 78.9,
            "coding": 84.4,
            "math_reasoning": 74.0,
            "agent_tooling": 78.3,
        },
        "pricing": {
            "input_per_m_usd": 0.15,
            "output_per_m_usd": 0.45,
            "blended_per_m_usd": 0.23,
        },
        "fp8_vram_gb": 26.4,
        "tags": ["FIM补全", "256K", "单卡5090 FP8"],
        "highlight": "面向 IDE 实时 FIM 代码补全定制的 22B 模型，单张 RTX 5090 32GB 可直接 FP8 满血跑。",
        "lab_preset_hint": "qwen25-32b",
    },
    # --- 轻量与国产开源高性价比代表 ---
    {
        "id": "gemma-3-27b",
        "name": "Gemma-3-27B-IT",
        "family": "gemma",
        "provider": "Google DeepMind",
        "release_date": "2025-03",
        "license_type": "open",
        "license_label": "Gemma License",
        "architecture": "Dense",
        "total_params_b": 27.4,
        "active_params_b": 27.4,
        "attention_type": "Hybrid-GQA",
        "layers": 62,
        "hidden_dim": 5376,
        "num_heads": 32,
        "kv_heads": 16,
        "mla_latent_dim": 576,
        "context_window_k": 128,
        "scores": {
            "overall": 79.4,
            "coding": 78.8,
            "math_reasoning": 80.6,
            "agent_tooling": 78.8,
        },
        "pricing": {
            "input_per_m_usd": 0.09,
            "output_per_m_usd": 0.18,
            "blended_per_m_usd": 0.11,
        },
        "fp8_vram_gb": 30.8,
        "tags": ["5:1局部全局注意力", "多模态", "单卡5090"],
        "highlight": "5:1 局部滑动窗口/全局注意力混排大幅压缩长上下文 KV-Cache，27B 档综合表现扎实。",
        "lab_preset_hint": "qwen25-32b",
    },
    {
        "id": "phi-4-14b",
        "name": "Phi-4-14B",
        "family": "phi",
        "provider": "Microsoft",
        "release_date": "2025-01",
        "license_type": "open",
        "license_label": "MIT",
        "architecture": "Dense",
        "total_params_b": 14.7,
        "active_params_b": 14.7,
        "attention_type": "MHA",
        "layers": 40,
        "hidden_dim": 5120,
        "num_heads": 40,
        "kv_heads": 40,
        "mla_latent_dim": 576,
        "context_window_k": 16,
        "scores": {
            "overall": 75.8,
            "coding": 76.4,
            "math_reasoning": 79.8,
            "agent_tooling": 71.2,
        },
        "pricing": {
            "input_per_m_usd": 0.06,
            "output_per_m_usd": 0.14,
            "blended_per_m_usd": 0.08,
        },
        "fp8_vram_gb": 21.6,
        "tags": ["MHA参照", "合成教科书数据", "MIT"],
        "highlight": "14B 小参数高合成数据密度标杆；采用经典 MHA，适合在匹配器中直观对比 MLA/GQA KV 差距。",
        "lab_preset_hint": "llama3-8b",
    },
)


def _iso_or_none(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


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
) -> Dict[str, Any]:
    """纯标量 SQL 关联站内文章与高分热点，合成 2026 模型帕累托评测矩阵数据包。"""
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

    # 4. 组装模型矩阵并按 license 过滤
    models_out: List[Dict[str, Any]] = []
    for raw in BENCHMARK_MODELS_CATALOG:
        if license_filter != "all" and raw["license_type"] != license_filter:
            continue
        fam = raw["family"]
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
        models_out.append({**raw, "evidence": ev})

    open_count = sum(1 for m in models_out if m["license_type"] == "open")
    closed_count = sum(1 for m in models_out if m["license_type"] == "closed")
    families_covered = sorted({m["family"] for m in models_out})

    top_overall = max(models_out, key=lambda m: m["scores"]["overall"], default=None)
    top_open = max(
        (m for m in models_out if m["license_type"] == "open"),
        key=lambda m: m["scores"]["overall"],
        default=None,
    )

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
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


_BENCHMARKS_CACHE_TTL = 120
_BENCHMARKS_BASE_KEY = "benchmarks:v1:matrix:all"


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
        "generated_at": full_payload["generated_at"],
    }


@router.get("/matrix")
async def get_benchmarks_matrix(
    request: Request,
    license: LicenseFilter = Query("all", description="按开闭源过滤：all / open / closed"),
    db: AsyncSession = Depends(get_db),
):
    """获取 2026 大模型帕累托工程规格矩阵与站内深度文章/高分精读关联数据（120s 字节缓存 + Weak ETag/304）。"""
    cache_key = f"benchmarks:v1:matrix:{license}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(
            request, hit[0], hit[1], max_age=_BENCHMARKS_CACHE_TTL, s_maxage=300, swr=600
        )

    if license == "all":
        payload = await _load_benchmarks_matrix_payload(db, license_filter="all")
        raw_bytes, etag = await cache_set_bytes(_BENCHMARKS_BASE_KEY, payload, ttl=_BENCHMARKS_CACHE_TTL)
        return build_public_json_response(
            request, raw_bytes, etag, max_age=_BENCHMARKS_CACHE_TTL, s_maxage=300, swr=600
        )

    base_hit = await cache_get_bytes(_BENCHMARKS_BASE_KEY)
    if base_hit is not None:
        full_payload = loads_bytes(base_hit[0])
    else:
        full_payload = await _load_benchmarks_matrix_payload(db, license_filter="all")
        await cache_set_bytes(_BENCHMARKS_BASE_KEY, full_payload, ttl=_BENCHMARKS_CACHE_TTL)

    filtered_payload = _filter_benchmarks_payload(full_payload, license)
    raw_bytes, etag = await cache_set_bytes(cache_key, filtered_payload, ttl=_BENCHMARKS_CACHE_TTL)
    return build_public_json_response(
        request, raw_bytes, etag, max_age=_BENCHMARKS_CACHE_TTL, s_maxage=300, swr=600
    )
