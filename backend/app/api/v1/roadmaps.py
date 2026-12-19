"""
六大跨语料 AI 研究通关路线图 API（GET /api/v1/roadmaps/tracks）

核心设计：
1. 纯只读标量 SQL（严禁读取正文大字段 Article.content_md / HotTopic.analysis_md /
   ForumPost.content、零 ORM 级联加载、严格过滤已发布/公开可见状态、零 PII 泄露）；
2. 120s 进程内字节缓存 + 弱 ETag / 304 Not Modified（build_public_json_response）；
3. 首次将站内三大核心语料资产——57 篇原创深度长文（/articles）、56 讲系统教学专栏
   与高分前沿论文精读（/hotspots）、极客论坛深度思辨（/forum）以及交互实验（/lab）
   与间隔重复闪卡（/deck）——按知识先修依赖编织为 6 条旗舰通关技能树，每条路线划分
   4 个递进阶段：
   Stage 1 数学与直觉基石 -> Stage 2 核心算法拆解 -> Stage 3 系统扩展与前沿变体 -> Stage 4 动手实验与闪卡巩固。
"""

from __future__ import annotations

from datetime import date, datetime, timezone
import re
from typing import Any, Dict, List, Optional, Pattern, Sequence, Set, Tuple

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response, loads_bytes
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article, ArticleTag, Tag
from ...models.forum import ForumThread
from ...models.hot_topic import HotTopic, HotTopicTag
from ...services.hotspot_pipeline.curriculum_catalog import TRACKS_BY_KEY

router = APIRouter(prefix="/roadmaps", tags=["Roadmaps"])

# ---------------------------------------------------------------------------
# 关键词边界安全匹配器（与 radar.py 同源：短 ASCII 词必须匹配词边界，避免误命中）
# ---------------------------------------------------------------------------

_ASCII_SHORT_TOKEN_RE = re.compile(r"^[a-z0-9][a-z0-9.\-+]{0,4}$")
_KW_PATTERN_CACHE: Dict[str, Optional[Pattern[str]]] = {}


def _kw_in_haystack(kw: str, haystack: str) -> bool:
    if kw not in _KW_PATTERN_CACHE:
        if _ASCII_SHORT_TOKEN_RE.match(kw):
            _KW_PATTERN_CACHE[kw] = re.compile(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])")
        else:
            _KW_PATTERN_CACHE[kw] = None
    pat = _KW_PATTERN_CACHE[kw]
    if pat is not None:
        return pat.search(haystack) is not None
    return kw in haystack


def _score_haystack(
    haystack: str,
    primary_keywords: Sequence[str],
    secondary_keywords: Sequence[str] = (),
) -> int:
    score = 0
    for kw in primary_keywords:
        if _kw_in_haystack(kw, haystack):
            score += 3
    for kw in secondary_keywords:
        if _kw_in_haystack(kw, haystack):
            score += 1
    return score


def _prereq_rank(haystack: str, ordered_groups: Sequence[Tuple[str, ...]]) -> int:
    """按先修知识顺序返回最小命中的阶梯序号，让原创长文沿直觉->算法顺序排列。"""
    for idx, group in enumerate(ordered_groups):
        if any(_kw_in_haystack(kw, haystack) for kw in group):
            return idx
    return len(ordered_groups)


def _iso_or_none(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _estimate_lesson_minutes(difficulty: Optional[str]) -> int:
    if difficulty == "beginner":
        return 18
    if difficulty == "advanced":
        return 25
    return 22


def _estimate_article_minutes(read_time: Optional[int]) -> int:
    if read_time is not None and read_time > 0:
        return max(5, min(60, int(read_time)))
    return 15


# ---------------------------------------------------------------------------
# 六大旗舰跨语料通关路线图规格（纯只读声明式编排）
# ---------------------------------------------------------------------------

ROADMAP_TRACK_SPECS: Tuple[Dict[str, Any], ...] = (
    # ① 强化学习与大模型后训练通关
    {
        "id": "rl-post-training-mastery",
        "code": "LINE 01",
        "title": "强化学习与大模型后训练通关",
        "subtitle": "从马尔可夫与贝尔曼方程出发，贯通策略梯度、Actor-Critic、PPO→GRPO 与 RLVR 推理涌现",
        "description": "首次将站内 11 篇原创强化学习数学推导长文与 11 讲「强化学习与大模型后训练决策」专栏按先修依赖无缝拼装，再配合 GridWorld / GRPO 交互实验，实现从经典控制到推理大模型后训练的一站式通关。",
        "icon": "Target",
        "accent": "violet",
        "difficulty": "入门 → 硬核",
        "badge": {
            "id": "badge-rl-master",
            "title": "策略大师 · RLVR 领航员",
            "icon": "Trophy",
            "description": "贯通 Bellman 最优性、PPO 裁剪护栏与 GRPO 可验证奖励强化学习闭环",
        },
        "series_keys": ("rl-post-training",),
        "stages": (
            {
                "stage_number": 1,
                "stage_key": "foundations",
                "title": "Stage 1 · 数学与直觉基石",
                "subtitle": "MDP 五元组、贝尔曼方程、蒙特卡洛（MC）与时序差分（TD）价值估计",
                "article_primary": (
                    "马尔可夫",
                    "mdp",
                    "贝尔曼",
                    "bellman",
                    "蒙特卡洛",
                    "monte carlo",
                    "时序差分",
                    "td",
                    "价值迭代",
                    "q-learning",
                    "sarsa",
                    "动态规划",
                ),
                "article_secondary": ("强化学习", "rl", "状态价值", "动作价值", "折扣回报"),
                "article_order": (
                    ("马尔可夫", "mdp"),
                    ("贝尔曼", "bellman", "动态规划", "价值迭代"),
                    ("蒙特卡洛", "monte carlo"),
                    ("时序差分", "td", "q-learning", "sarsa"),
                ),
                "article_limit": 8,
                "curriculum": (("rl-post-training", (1, 2)),),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 2,
                "stage_key": "algorithms",
                "title": "Stage 2 · 核心算法拆解",
                "subtitle": "策略梯度（REINFORCE）、Actor-Critic / GAE、PPO 裁剪目标到 DPO 与 GRPO 组内相对优势",
                "article_primary": (
                    "策略梯度",
                    "policy gradient",
                    "reinforce",
                    "actor-critic",
                    "gae",
                    "ppo",
                    "grpo",
                    "dpo",
                    "simpo",
                    "rlhf",
                    "rloo",
                    "后训练",
                ),
                "article_secondary": ("强化学习", "rl", "优势函数", "kl", "偏好优化", "奖励模型"),
                "article_order": (
                    ("策略梯度", "policy gradient", "reinforce"),
                    ("actor-critic", "gae"),
                    ("ppo", "rlhf"),
                    ("dpo", "simpo"),
                    ("grpo", "rloo", "后训练"),
                ),
                "article_limit": 10,
                "curriculum": (("rl-post-training", (3, 4, 5, 6, 7, 8)),),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 3,
                "stage_key": "systems",
                "title": "Stage 3 · 系统扩展与前沿变体",
                "subtitle": "RLVR 可验证奖励、PRM 过程监督树搜索、DAPO / Dr.GRPO 与 Test-Time Compute Scaling",
                "article_primary": ("rlvr", "dapo", "dr.grpo", "prm", "test-time", "推理涌现", "deepseek-r1"),
                "article_secondary": ("强化学习", "后训练", "思维链"),
                "article_order": (("rlvr", "deepseek-r1"), ("dapo", "dr.grpo"), ("prm", "test-time")),
                "article_limit": 4,
                "curriculum": (("rl-post-training", (9, 10, 11)),),
                "hotspot_primary": (
                    "grpo",
                    "rlvr",
                    "dapo",
                    "dr.grpo",
                    "prm",
                    "test-time scaling",
                    "test-time compute",
                    "deepseek-r1",
                    "可验证奖励",
                ),
                "hotspot_secondary": ("强化学习", "后训练", "推理", "长思维链"),
                "hotspot_limit": 4,
            },
            {
                "stage_number": 4,
                "stage_key": "practice",
                "title": "Stage 4 · 动手实验与闪卡巩固",
                "subtitle": "在浏览器端亲手推演 GridWorld 价值收敛与 GRPO/PPO 梯度方差，再用 SRS 闪卡锁死公式记忆",
                "labs": (
                    {
                        "node_id": "lab:gridworld-rl",
                        "title": "GridWorld 贝尔曼价值迭代 & TD/Q-Learning 交互实验",
                        "summary": "可视化网格世界里手调折扣因子 γ 与学习率 α，观察最优价值表与贪心策略逐轮收敛。",
                        "url": "/lab?preset=gridworld-rl",
                        "estimated_minutes": 20,
                        "badge": "交互实验",
                        "difficulty_level": "beginner",
                    },
                    {
                        "node_id": "lab:grpo-vs-ppo",
                        "title": "GRPO 无 Critic 组内相对优势 vs PPO 方差/KL 仿真实验",
                        "summary": "实测组大小 G、奖励噪声、KL 系数 β 与长度偏置如何影响收敛曲线与 Critic 显存节省。",
                        "url": "/lab?preset=grpo-vs-ppo",
                        "estimated_minutes": 20,
                        "badge": "交互实验",
                        "difficulty_level": "intermediate",
                    },
                ),
                "decks": (
                    {
                        "node_id": "deck:rl-post-training",
                        "title": "SRS 闪卡巩固 · 强化学习与后训练公式卡组",
                        "summary": "用间隔重复算法（SM-2）高频复盘 Bellman、策略梯度、PPO Clip、DPO 与 GRPO 核心方程。",
                        "url": "/deck",
                        "estimated_minutes": 15,
                        "badge": "闪卡巩固",
                        "difficulty_level": "intermediate",
                    },
                ),
                "forum_primary": ("grpo", "ppo", "rlvr", "强化学习", "后训练"),
                "forum_secondary": ("对齐", "奖励"),
                "forum_limit": 1,
            },
        ),
    },
    # ② 现代优化器与分布式训练系统
    {
        "id": "optimizers-distributed-systems",
        "code": "LINE 02",
        "title": "现代优化器与分布式训练系统",
        "subtitle": "从随机近似与 SGD 理论出发，一路打通 ZeRO 显存切分、Muon 正交化与大规模集群并行",
        "description": "串联随机近似/SGD、AdamW、ZeRO-1/2/3 与 Muon Newton-Schulz 矩阵正交化等原创硬核长文，结合低比特混合精度与 TP/PP/DP/EP 集群通信专栏，构建现代大模型预训练优化的完整知识树。",
        "icon": "Zap",
        "accent": "amber",
        "difficulty": "进阶 → 硬核",
        "badge": {
            "id": "badge-opt-architect",
            "title": "二阶加速者 · 训练系统架构师",
            "icon": "Award",
            "description": "掌握随机近似收敛、Muon 正交化动力学与 ZeRO/多维并行显存通信账",
        },
        "series_keys": ("llm-arch-inference",),
        "stages": (
            {
                "stage_number": 1,
                "stage_key": "foundations",
                "title": "Stage 1 · 数学与直觉基石",
                "subtitle": "随机近似理论（Robbins-Monro）、SGD、动量与自适应二阶矩（Adam / AdamW）",
                "article_primary": (
                    "随机近似",
                    "robbins-monro",
                    "sgd",
                    "随机梯度下降",
                    "梯度下降",
                    "动量",
                    "adamw",
                    "adam",
                    "数值优化",
                    "优化器",
                ),
                "article_secondary": ("收敛", "学习率", "权重衰减", "二阶矩"),
                "article_order": (
                    ("随机近似", "robbins-monro"),
                    ("sgd", "随机梯度下降", "动量"),
                    ("adam", "adamw", "优化器"),
                ),
                "article_limit": 8,
                "curriculum": (),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 2,
                "stage_key": "algorithms",
                "title": "Stage 2 · 核心算法拆解",
                "subtitle": "从 SGD 到 Muon：Newton-Schulz 五次正交化迭代、谱归一化与 ZeRO 冗余消除切分",
                "article_primary": (
                    "muon",
                    "newton-schulz",
                    "牛顿-舒尔茨",
                    "正交化",
                    "zero",
                    "deepspeed",
                    "fsdp",
                    "moonlight",
                    "分布式训练",
                ),
                "article_secondary": ("优化器", "显存优化", "谱范数", "通信"),
                "article_order": (
                    ("zero", "deepspeed", "fsdp"),
                    ("从 sgd 到 muon", "sgd 到 muon"),
                    ("muon", "newton-schulz", "moonlight"),
                ),
                "article_limit": 8,
                "curriculum": (),
                "hotspot_primary": ("muon", "newton-schulz", "zero", "fsdp", "deepspeed"),
                "hotspot_secondary": ("优化器", "显存", "正交化"),
                "hotspot_limit": 3,
            },
            {
                "stage_number": 3,
                "stage_key": "systems",
                "title": "Stage 3 · 系统扩展与前沿变体",
                "subtitle": "FP8 混合精度缩放、四维集群并行拓扑（TP/PP/DP/EP）与 DualPipe 通信计算重叠",
                "article_primary": ("fp8", "混合精度", "megatron", "dualpipe", "集群", "并行训练", "all-to-all"),
                "article_secondary": ("分布式", "nvlink", "训练系统"),
                "article_order": (("fp8", "混合精度"), ("megatron", "并行", "dualpipe")),
                "article_limit": 4,
                "curriculum": (("llm-arch-inference", (10, 11)),),
                "hotspot_primary": (
                    "muon",
                    "分布式训练",
                    "fp8",
                    "dualpipe",
                    "megatron",
                    "fsdp",
                    "zero",
                    "并行拓扑",
                    "混合精度训练",
                ),
                "hotspot_secondary": ("训练", "通信重叠", "显存", "优化器"),
                "hotspot_limit": 5,
            },
            {
                "stage_number": 4,
                "stage_key": "practice",
                "title": "Stage 4 · 动手实验与闪卡巩固",
                "subtitle": "在病态曲率地形上亲测 Muon Newton-Schulz vs AdamW 收敛轨迹，并核验多卡显存账本",
                "labs": (
                    {
                        "node_id": "lab:muon-vs-adamw",
                        "title": "Muon Newton-Schulz 正交化 vs AdamW 轨迹对比实验",
                        "summary": "拖动条件数 κ、NS 迭代步数与学习率，实时观察奇异值谱均衡与收敛速度优势。",
                        "url": "/lab?preset=muon-vs-adamw",
                        "estimated_minutes": 20,
                        "badge": "交互实验",
                        "difficulty_level": "intermediate",
                    },
                    {
                        "node_id": "lab:llm-memory-roofline-opt",
                        "title": "大模型显存与算力 Roofline 工程计算器",
                        "summary": "对比 FP16 / FP8 / INT4 权重与多卡并行显存占用，建立精确的硬件瓶颈直觉。",
                        "url": "/lab?preset=llm-memory-roofline",
                        "estimated_minutes": 18,
                        "badge": "交互实验",
                        "difficulty_level": "intermediate",
                    },
                ),
                "decks": (
                    {
                        "node_id": "deck:optimizers-foundations",
                        "title": "SRS 闪卡巩固 · 优化器与并行系统核心公式",
                        "summary": "巩固 Newton-Schulz 五次多项式迭代、Roofline 拐点与 FP8 块缩放误差控制要点。",
                        "url": "/deck",
                        "estimated_minutes": 15,
                        "badge": "闪卡巩固",
                        "difficulty_level": "intermediate",
                    },
                ),
                "forum_primary": ("muon", "adamw", "zero", "分布式", "优化器"),
                "forum_secondary": ("训练", "显存"),
                "forum_limit": 1,
            },
        ),
    },
    # ③ 注意力机制演进与高吞吐推理引擎
    {
        "id": "attention-inference-engine",
        "code": "LINE 03",
        "title": "注意力机制演进与高吞吐推理引擎",
        "subtitle": "融合 FlashAttention、DeepSeek mHC/Engram/MLA/V4.1 与 11 讲架构推理专栏",
        "description": "打通算法架构与底层系统优化的两张皮：从 Roofline 带宽墙与 FlashAttention Online-Softmax 起步，深入 DeepSeek MLA / mHC / Engram / V4.1 与 Qwen3.8 架构演进，最终落地 PagedAttention、PD 分离与投机采样。",
        "icon": "Cpu",
        "accent": "sky",
        "difficulty": "入门 → 硬核",
        "badge": {
            "id": "badge-inference-kernel",
            "title": "显存破壁者 · 推理引擎专家",
            "icon": "Cpu",
            "description": "打通 IO-Aware 注意力内核、低秩键值压缩与高吞吐在线推理调度栈",
        },
        "series_keys": ("llm-arch-inference",),
        "stages": (
            {
                "stage_number": 1,
                "stage_key": "foundations",
                "title": "Stage 1 · 数学与直觉基石",
                "subtitle": "Prefill 算力墙 vs Decode 带宽墙、RoPE 旋转位置编码与 FlashAttention IO 感知分块",
                "article_primary": (
                    "flashattention",
                    "flash-attention",
                    "flash attention",
                    "online softmax",
                    "online-softmax",
                    "rope",
                    "transformer",
                    "注意力",
                    "roofline",
                ),
                "article_secondary": ("sram", "hbm", "kv cache", "kv-cache", "位置编码"),
                "article_order": (
                    ("transformer", "roofline"),
                    ("rope", "位置编码"),
                    ("flashattention", "flash attention", "online softmax"),
                ),
                "article_limit": 6,
                "curriculum": (("llm-arch-inference", (1, 2)),),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 2,
                "stage_key": "algorithms",
                "title": "Stage 2 · 核心算法拆解",
                "subtitle": "MHA→GQA→DeepSeek MLA 低秩吸收、mHC / Engram / V4.1 / Qwen3.8 前沿架构与 MoE / Mamba 混合",
                "article_primary": (
                    "deepseek",
                    "mla",
                    "mhc",
                    "engram",
                    "v4.1",
                    "v4",
                    "qwen3.8",
                    "qwen",
                    "moe",
                    "gqa",
                    "稀疏注意力",
                    "线性注意力",
                    "mamba",
                ),
                "article_secondary": ("低秩", "矩阵吸收", "混合专家", "架构", "长上下文"),
                "article_order": (
                    ("gqa", "mla", "低秩"),
                    ("mhc", "engram"),
                    ("deepseek", "v4", "v4.1", "qwen3.8", "qwen"),
                    ("moe", "mamba", "稀疏注意力"),
                ),
                "article_limit": 10,
                "curriculum": (("llm-arch-inference", (3, 4, 5, 6)),),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 3,
                "stage_key": "systems",
                "title": "Stage 3 · 系统扩展与前沿变体",
                "subtitle": "PagedAttention / RadixAttention、Chunked Prefill & PD 分离调度、EAGLE / MTP 投机采样",
                "article_primary": (
                    "vllm",
                    "sglang",
                    "pagedattention",
                    "chunked prefill",
                    "pd分离",
                    "投机采样",
                    "mtp",
                    "triton",
                ),
                "article_secondary": ("推理引擎", "吞吐", "ttft", "tpot"),
                "article_order": (("vllm", "pagedattention"), ("chunked prefill", "pd分离"), ("投机采样", "mtp")),
                "article_limit": 4,
                "curriculum": (("llm-arch-inference", (7, 8, 9)),),
                "hotspot_primary": (
                    "mla",
                    "flashattention",
                    "pagedattention",
                    "chunked prefill",
                    "pd分离",
                    "speculative decoding",
                    "投机采样",
                    "deepseek-v4",
                    "sglang",
                    "vllm",
                ),
                "hotspot_secondary": ("推理", "kv cache", "kv-cache", "架构"),
                "hotspot_limit": 4,
            },
            {
                "stage_number": 4,
                "stage_key": "practice",
                "title": "Stage 4 · 动手实验与闪卡巩固",
                "subtitle": "实测 Online-Softmax 数值防溢出、DeepSeek MLA KV 压缩比与 Chunked Prefill P99 抖动消除",
                "labs": (
                    {
                        "node_id": "lab:flash-attention",
                        "title": "FlashAttention 分块 Online-Softmax 数值稳定性实验",
                        "summary": "调节序列长度与 SRAM 容量，亲眼验证分块重缩放如何与全局精确 Softmax 保持零误差并省下数倍 HBM 读写。",
                        "url": "/lab?preset=flash-attention",
                        "estimated_minutes": 20,
                        "badge": "交互实验",
                        "difficulty_level": "intermediate",
                    },
                    {
                        "node_id": "lab:llm-memory-roofline",
                        "title": "MHA vs GQA vs DeepSeek MLA 显存与吞吐计算器",
                        "summary": "以 Llama-3 70B / DeepSeek-V3 671B 为例对比 MLA 90%+ KV Cache 压缩收益与最小 GPU 卡数。",
                        "url": "/lab?preset=llm-memory-roofline",
                        "estimated_minutes": 20,
                        "badge": "交互实验",
                        "difficulty_level": "intermediate",
                    },
                    {
                        "node_id": "lab:chunked-prefill",
                        "title": "Chunked Prefill 切片插队 TTFT / P99 吐字抖动仿真",
                        "summary": "调优 chunkSize 与并发 Decode 数量，直观观察长 Prompt 阻塞尖峰如何被抹平。",
                        "url": "/lab?preset=chunked-prefill",
                        "estimated_minutes": 18,
                        "badge": "交互实验",
                        "difficulty_level": "advanced",
                    },
                ),
                "decks": (
                    {
                        "node_id": "deck:llm-arch-inference",
                        "title": "SRS 闪卡巩固 · 现代大模型架构与推理引擎卡组",
                        "summary": "高频复习 MLA 矩阵吸收、PagedAttention 页表映射与投机采样拒绝接受条件。",
                        "url": "/deck",
                        "estimated_minutes": 15,
                        "badge": "闪卡巩固",
                        "difficulty_level": "intermediate",
                    },
                ),
                "forum_primary": ("mla", "flashattention", "vllm", "sglang", "推理", "deepseek"),
                "forum_secondary": ("注意力", "显存"),
                "forum_limit": 1,
            },
        ),
    },
    # ④ 多模态表征学习与物理世界模型
    {
        "id": "multimodal-world-models-path",
        "code": "LINE 04",
        "title": "多模态表征学习与物理世界模型",
        "subtitle": "融合原创 ViT / CLIP / BLIP-2 / BEiT-3 经典脉络与 10 讲多模态生成及物理世界模型专栏",
        "description": "从视觉 Transformer 切 Patch 与对比学习对齐出发，串联 BLIP-2 Q-Former、BEiT-3 统一骨干、AnyRes 动态高分与视觉 Token 压缩，再跃迁至 Flow Matching、DiT、因果 3D VAE 与交互式物理世界模型（JEPA / Cosmos）。",
        "icon": "Eye",
        "accent": "emerald",
        "difficulty": "入门 → 硬核",
        "badge": {
            "id": "badge-multimodal-visionary",
            "title": "跨模态织梦师 · 世界模型探索者",
            "icon": "Sparkles",
            "description": "贯通视觉表征对齐、原生多模态理解生成与时空物理世界仿真架构",
        },
        "series_keys": ("multimodal-world-models",),
        "stages": (
            {
                "stage_number": 1,
                "stage_key": "foundations",
                "title": "Stage 1 · 数学与直觉基石",
                "subtitle": "ViT 图像切 Patch 张量推演、CLIP / SigLIP 跨模态对齐矩阵、BLIP-2 与 BEiT-3 经典表征",
                "article_primary": (
                    "vit",
                    "vision transformer",
                    "clip",
                    "siglip",
                    "blip-2",
                    "blip2",
                    "blip",
                    "beit-3",
                    "beit3",
                    "beit",
                ),
                "article_secondary": ("多模态", "视觉", "对比学习", "图文对齐", "表征学习"),
                "article_order": (
                    ("vit", "vision transformer"),
                    ("clip", "siglip"),
                    ("blip-2", "blip2", "blip"),
                    ("beit-3", "beit3", "beit"),
                ),
                "article_limit": 8,
                "curriculum": (("multimodal-world-models", (1, 2)),),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 2,
                "stage_key": "algorithms",
                "title": "Stage 2 · 核心算法拆解",
                "subtitle": "AnyRes 动态高分、视觉 Token 压缩、原生 Omni 早期融合、Flow Matching 与 DiT / MMDiT",
                "article_primary": (
                    "vlm",
                    "anyres",
                    "omni",
                    "扩散",
                    "diffusion",
                    "flow matching",
                    "dit",
                    "mmdit",
                    "多模态",
                    "paddleocr",
                ),
                "article_secondary": ("图文", "视觉语言", "图像生成", "token 压缩"),
                "article_order": (
                    ("vlm", "anyres", "paddleocr"),
                    ("omni", "多模态"),
                    ("diffusion", "扩散", "flow matching", "dit"),
                ),
                "article_limit": 6,
                "curriculum": (("multimodal-world-models", (3, 4, 5, 6, 7)),),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 3,
                "stage_key": "systems",
                "title": "Stage 3 · 系统扩展与前沿变体",
                "subtitle": "因果 3D VAE 时空压缩、AR+扩散统一理解生成混合范式与交互式物理世界模型（V-JEPA / Genie / Cosmos）",
                "article_primary": ("世界模型", "world model", "jepa", "3d vae", "视频生成", "统一多模态"),
                "article_secondary": ("多模态", "时空", "物理仿真"),
                "article_order": (("3d vae", "视频生成"), ("统一多模态",), ("世界模型", "world model", "jepa")),
                "article_limit": 4,
                "curriculum": (("multimodal-world-models", (8, 9, 10)),),
                "hotspot_primary": (
                    "world model",
                    "世界模型",
                    "v-jepa",
                    "jepa",
                    "3d vae",
                    "mmdit",
                    "flow matching",
                    "统一多模态",
                    "原生多模态",
                    "cosmos",
                ),
                "hotspot_secondary": ("多模态", "视频生成", "dit", "vlm"),
                "hotspot_limit": 4,
            },
            {
                "stage_number": 4,
                "stage_key": "practice",
                "title": "Stage 4 · 动手实验与闪卡巩固",
                "subtitle": "通过交互对比矩阵与张量代码沙盒验证跨模态维度流，并用闪卡巩固视觉生成与世界模型核心原理",
                "labs": (
                    {
                        "node_id": "lab:playground-multimodal",
                        "title": "浏览器端张量与跨模态余弦相似度沙盒",
                        "summary": "在零配置 Python / JS 沙盒中亲手运行 ViT Patch 切分与 CLIP 对比矩阵数值实验。",
                        "url": "/lab?preset=playground",
                        "estimated_minutes": 18,
                        "badge": "代码沙盒",
                        "difficulty_level": "beginner",
                    },
                    {
                        "node_id": "compare:multimodal-paradigms",
                        "title": "AI 架构对决矩阵 · 多模态与视觉生成路线横向拆解",
                        "summary": "结构化对比早期融合 vs 外挂编码器、像素级视频世界模型 vs 隐空间 JEPA 的工程权衡。",
                        "url": "/compare",
                        "estimated_minutes": 15,
                        "badge": "路线对决",
                        "difficulty_level": "intermediate",
                    },
                ),
                "decks": (
                    {
                        "node_id": "deck:multimodal-world-models",
                        "title": "SRS 闪卡巩固 · 多模态理解与物理世界模型卡组",
                        "summary": "高效复习 SigLIP 逐对损失、AnyRes 2D-RoPE、Flow Matching 直线速度场与 V-JEPA 架构。",
                        "url": "/deck",
                        "estimated_minutes": 15,
                        "badge": "闪卡巩固",
                        "difficulty_level": "intermediate",
                    },
                ),
                "forum_primary": ("多模态", "世界模型", "world model", "vit", "clip", "扩散"),
                "forum_secondary": ("视觉", "生成"),
                "forum_limit": 1,
            },
        ),
    },
    # ⑤ 生产级 Agent 工程与零向量超图检索
    {
        "id": "production-agent-sag2",
        "code": "LINE 05",
        "title": "生产级 Agent 工程与零向量超图检索",
        "subtitle": "融合 12 讲 Agent 工程专栏、Agentic-SAG2 零向量超图检索设计与 BM25 交互沙盒",
        "description": "破除“Agent 只是套壳 Prompt”的幻觉：从 ReAct 有限状态机、Tool Calling、MCP 协议与上下文防腐烂起步，深入分层记忆、动态 DAG、四层物理只读沙盒、Agentic-SAG2 超图多跳检索与 7×24 生产可观测账本。",
        "icon": "Workflow",
        "accent": "indigo",
        "difficulty": "入门 → 硬核",
        "badge": {
            "id": "badge-agent-sag2",
            "title": "系统编排师 · SAG2 架构专家",
            "icon": "Workflow",
            "description": "掌握确定性 Agentic Harness、只读安全沙箱与零向量超图多跳检索全栈工程",
        },
        "series_keys": ("agent-engineering",),
        "stages": (
            {
                "stage_number": 1,
                "stage_key": "foundations",
                "title": "Stage 1 · 数学与直觉基石",
                "subtitle": "ReAct 状态机、Tool Calling Schema 约束、MCP 协议与 Context Engineering 防腐烂",
                "article_primary": (
                    "agent",
                    "react",
                    "mcp",
                    "tool calling",
                    "function calling",
                    "context engineering",
                    "上下文工程",
                    "bm25",
                    "fts5",
                ),
                "article_secondary": ("智能体", "工具调用", "检索", "提示词"),
                "article_order": (
                    ("react", "agent"),
                    ("tool calling", "function calling", "mcp"),
                    ("context engineering", "上下文", "bm25", "fts5"),
                ),
                "article_limit": 5,
                "curriculum": (("agent-engineering", (1, 2, 3, 4)),),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 2,
                "stage_key": "algorithms",
                "title": "Stage 2 · 核心算法拆解",
                "subtitle": "三层记忆读写、Plan-and-Execute / LangGraph DAG、Multi-Agent 隔离、代码沙盒与 Agentic-SAG2 超图",
                "article_primary": (
                    "sag2",
                    "agentic-sag2",
                    "超图",
                    "hypergraph",
                    "langgraph",
                    "multi-agent",
                    "沙箱",
                    "沙盒",
                    "graphrag",
                ),
                "article_secondary": ("零向量", "多跳检索", "编排", "记忆", "安全隔离"),
                "article_order": (
                    ("记忆", "langgraph"),
                    ("multi-agent", "沙箱", "沙盒"),
                    ("sag2", "agentic-sag2", "超图", "hypergraph"),
                ),
                "article_limit": 6,
                "curriculum": (("agent-engineering", (5, 6, 7, 8)),),
                "hotspot_primary": ("sag2", "agentic-sag2", "超图检索", "hypergraph", "零向量"),
                "hotspot_secondary": ("bm25", "fts5", "mcp", "rag"),
                "hotspot_limit": 2,
            },
            {
                "stage_number": 3,
                "stage_key": "systems",
                "title": "Stage 3 · 系统扩展与前沿变体",
                "subtitle": "Agentic Harness 确定性闸门、Checkpoint 持久化恢复、Trajectory 轨迹评测与生产可观测成本账",
                "article_primary": ("harness", "trajectory", "swe-bench", "可观测", "checkpoint", "devlog"),
                "article_secondary": ("agent", "评测", "限流", "沙盒"),
                "article_order": (("harness",), ("checkpoint",), ("trajectory", "swe-bench"), ("可观测", "devlog")),
                "article_limit": 4,
                "curriculum": (("agent-engineering", (9, 10, 11, 12)),),
                "hotspot_primary": (
                    "agentic-sag2",
                    "sag2",
                    "agent harness",
                    "langgraph",
                    "mcp",
                    "swe-bench",
                    "只读沙箱",
                    "fts5",
                ),
                "hotspot_secondary": ("agent", "智能体", "多跳检索", "编排"),
                "hotspot_limit": 4,
            },
            {
                "stage_number": 4,
                "stage_key": "practice",
                "title": "Stage 4 · 动手实验与闪卡巩固",
                "subtitle": "亲手调节 Okapi BM25 参数并体验零向量超图检索召回，再完成 Agent 工程核心闪卡自测",
                "labs": (
                    {
                        "node_id": "lab:sag2-bm25",
                        "title": "Agentic-SAG2 Okapi BM25 零向量多跳检索沙盒",
                        "summary": "实时调节词频饱和度 k1 与长度归一化 b，对比站内真实语料倒排打分与超图扩展效果。",
                        "url": "/lab?preset=sag2-bm25",
                        "estimated_minutes": 20,
                        "badge": "交互实验",
                        "difficulty_level": "intermediate",
                    },
                    {
                        "node_id": "lab:playground-agent",
                        "title": "代码执行沙盒 · Tool Schema 与状态机演练",
                        "summary": "在隔离 Worker 沙盒中快速编写与验证 JSON Schema 约束和幂等重试逻辑。",
                        "url": "/lab?preset=playground",
                        "estimated_minutes": 15,
                        "badge": "代码沙盒",
                        "difficulty_level": "beginner",
                    },
                ),
                "decks": (
                    {
                        "node_id": "deck:agent-engineering",
                        "title": "SRS 闪卡巩固 · 生产级 Agent 工程与 SAG2 卡组",
                        "summary": "巩固 Okapi BM25、MCP 三大原语、Agentic Harness 护栏与只读沙箱安全边界。",
                        "url": "/deck",
                        "estimated_minutes": 15,
                        "badge": "闪卡巩固",
                        "difficulty_level": "intermediate",
                    },
                ),
                "forum_primary": ("agent", "sag2", "mcp", "rag", "智能体", "沙箱"),
                "forum_secondary": ("检索", "工作流"),
                "forum_limit": 1,
            },
        ),
    },
    # ⑥ 具身智能与机器人学习从零到 VLA
    {
        "id": "embodied-zero-to-vla-path",
        "code": "LINE 06",
        "title": "具身智能与机器人学习从零到 VLA",
        "subtitle": "融合 12 讲零基础具身专栏、VLA 前沿精读与极客论坛 VLA 路线思辨",
        "description": "专为零机器人背景的 AI 工程师打造的物理世界通关线：从端水杯生活类比、6-DoF 与 3D 坐标变换起步，逐步拆解 ACT、Diffusion Policy、GPU 4096 并行仿真、Sim2Real、OpenVLA / π0 快慢脑分层控制与 LeRobot 开源实战。",
        "icon": "Bot",
        "accent": "rose",
        "difficulty": "零基础 → 实战",
        "badge": {
            "id": "badge-embodied-vla",
            "title": "具身领航员 · VLA 系统工程师",
            "icon": "Bot",
            "description": "跨越物理控制与多模态大脑鸿沟，掌握从模仿学习到双系统 VLA 的完整工程闭环",
        },
        "series_keys": ("embodied-zero-to-vla",),
        "stages": (
            {
                "stage_number": 1,
                "stage_key": "foundations",
                "title": "Stage 1 · 数学与直觉基石",
                "subtitle": "感知-规划-控制闭环、RGB-D 与 6-DoF 自由度、3D 坐标变换（FK/IK）与 Action Chunking",
                "article_primary": ("具身", "机器人", "embodied", "6-dof", "运动学", "action chunking"),
                "article_secondary": ("控制", "物理世界", "传感器"),
                "article_order": (("具身", "embodied"), ("6-dof", "运动学"), ("action chunking", "控制")),
                "article_limit": 4,
                "curriculum": (("embodied-zero-to-vla", (1, 2, 3, 4)),),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 2,
                "stage_key": "algorithms",
                "title": "Stage 2 · 核心算法拆解",
                "subtitle": "行为克隆与 ACT Transformer、Diffusion Policy 多峰动作分布、GPU 并行仿真与 Sim2Real",
                "article_primary": (
                    "模仿学习",
                    "diffusion policy",
                    "sim2real",
                    "aloha",
                    "act",
                    "isaac",
                    "mujoco",
                ),
                "article_secondary": ("具身", "机器人", "仿真", "策略"),
                "article_order": (("模仿学习", "aloha", "act"), ("diffusion policy",), ("isaac", "mujoco", "sim2real")),
                "article_limit": 4,
                "curriculum": (("embodied-zero-to-vla", (5, 6, 7, 8)),),
                "hotspot_primary": (),
                "hotspot_secondary": (),
                "hotspot_limit": 0,
            },
            {
                "stage_number": 3,
                "stage_key": "systems",
                "title": "Stage 3 · 系统扩展与前沿变体",
                "subtitle": "RT-2 / OpenVLA 动作 Token 化、π0 快慢脑分层控制、动作条件世界模型与 LeRobot 安全护栏",
                "article_primary": ("vla", "openvla", "pi0", "π0", "lerobot", "快慢脑", "具身智能"),
                "article_secondary": ("机器人", "世界模型", "动作分块"),
                "article_order": (("vla", "openvla"), ("pi0", "π0", "快慢脑"), ("lerobot",)),
                "article_limit": 4,
                "curriculum": (("embodied-zero-to-vla", (9, 10, 11, 12)),),
                "hotspot_primary": (
                    "vla",
                    "openvla",
                    "pi0",
                    "π0",
                    "具身智能",
                    "diffusion policy",
                    "sim2real",
                    "lerobot",
                    "action chunk",
                ),
                "hotspot_secondary": ("机器人", "embodied", "灵巧操作", "物理世界"),
                "hotspot_limit": 4,
            },
            {
                "stage_number": 4,
                "stage_key": "practice",
                "title": "Stage 4 · 动手实验、路线思辨与闪卡巩固",
                "subtitle": "参与社区 VLA 技术路线思辨，结合强化学习闭环实验与具身智能闪卡巩固全链路直觉",
                "labs": (
                    {
                        "node_id": "lab:gridworld-embodied",
                        "title": "策略闭环控制与价值规划交互实验",
                        "summary": "借 GridWorld 状态-动作-反馈闭环，直观理解机器人序列决策中的稀疏奖励与轨迹规划权衡。",
                        "url": "/lab?preset=gridworld-rl",
                        "estimated_minutes": 18,
                        "badge": "交互实验",
                        "difficulty_level": "beginner",
                    },
                ),
                "decks": (
                    {
                        "node_id": "deck:embodied-zero-to-vla",
                        "title": "SRS 闪卡巩固 · 具身智能从零到 VLA 完整卡组",
                        "summary": "复盘 6-DoF 坐标变换、ACT 块级纠偏、Diffusion Policy 多峰采样与 π0 快慢脑核心考点。",
                        "url": "/deck",
                        "estimated_minutes": 15,
                        "badge": "闪卡巩固",
                        "difficulty_level": "beginner",
                    },
                ),
                "forum_primary": ("vla", "具身", "机器人", "sim2real", "lerobot", "embodied", "diffusion policy"),
                "forum_secondary": ("动作", "控制", "世界模型"),
                "forum_limit": 3,
                "forum_fallback": {
                    "node_id": "forum:vla-route-debate",
                    "title": "极客论坛 · VLA 端到端 vs 快慢脑分层控制路线思辨",
                    "summary": "前往极客论坛参与讨论：离散自回归 VLA、Flow Matching Action Expert 与物理世界模型谁将主导通用机器人？",
                    "url": "/forum",
                    "estimated_minutes": 10,
                    "badge": "路线思辨",
                    "difficulty_level": "intermediate",
                },
            },
        ),
    },
)


async def _load_roadmaps_payload(db: AsyncSession) -> Dict[str, Any]:
    """纯标量只读 SQL 合成六大跨语料通关路线图（严禁读取正文大字段，零 PII）。"""

    # 1. 已发布原创文章（纯标量元数据列，严禁读 content_md / content_html）
    art_rows = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.summary,
                Article.category,
                Article.read_time_minutes,
                Article.view_count,
                Article.like_count,
                Article.is_pinned,
                Article.published_at,
                Article.created_at,
            )
            .where(Article.status == "published")
            .order_by(Article.is_pinned.desc(), Article.published_at.desc(), Article.id.desc())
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
                "title": str(r.title or "").strip(),
                "summary": str(r.summary or "").strip(),
                "category": r.category or "原创长文",
                "tags": tags[:4],
                "url": f"/articles/{aid}",
                "read_time_minutes": _estimate_article_minutes(r.read_time_minutes),
                "view_count": int(r.view_count or 0),
                "like_count": int(r.like_count or 0),
                "published_at": _iso_or_none(r.published_at or r.created_at),
                "haystack": haystack,
            }
        )

    # 2. 已发布热点精读与 56 讲教学专栏（纯标量元数据列，严禁读 analysis_md）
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
                HotTopic.lesson_order,
                HotTopic.difficulty_level,
                HotTopic.review_score,
                HotTopic.heat_score,
                HotTopic.topic_date,
                HotTopic.published_at,
            )
            .where(HotTopic.status == "published")
            .order_by(
                HotTopic.review_score.desc(),
                HotTopic.heat_score.desc(),
                HotTopic.topic_date.desc(),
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

    # 教学专栏已发布映射：(series_key, lesson_order) -> row dict
    published_curriculum_map: Dict[Tuple[str, int], Dict[str, Any]] = {}
    non_curriculum_hotspots: List[Dict[str, Any]] = []

    for r in hot_rows:
        hid = int(r.id)
        tags = hot_tags_map.get(hid, [])
        r_score = int(r.review_score) if r.review_score is not None else None
        h_score = round(float(r.heat_score or 0.0), 1)
        item = {
            "id": hid,
            "title": str(r.title or "").strip(),
            "summary": str(r.summary or "").strip(),
            "category": r.primary_category or "AI前沿",
            "topic_tag": r.topic_tag,
            "tags": tags[:4],
            "series_key": r.series_key,
            "series_title": r.series_title,
            "lesson_order": int(r.lesson_order) if r.lesson_order is not None else None,
            "difficulty_level": r.difficulty_level,
            "review_score": r_score,
            "heat_score": h_score,
            "url": f"/hotspots/{hid}",
            "published_at": _iso_or_none(r.published_at or r.topic_date),
            "haystack": " ".join(
                [
                    str(r.title or ""),
                    str(r.summary or ""),
                    str(r.primary_category or ""),
                    str(r.topic_tag or ""),
                    str(r.series_title or ""),
                    " ".join(tags),
                ]
            ).lower(),
        }
        if item["series_key"] and item["lesson_order"] is not None:
            key = (str(item["series_key"]), int(item["lesson_order"]))
            # 若同一讲有多条记录，保留审稿分/ID 最高的一条
            prev = published_curriculum_map.get(key)
            if prev is None or (item["review_score"] or 0) > (prev["review_score"] or 0):
                published_curriculum_map[key] = item
        else:
            non_curriculum_hotspots.append(item)

    # 3. 公开可见论坛主题（纯标量元数据列，严格零 email/ip/ua/post content）
    forum_rows = (
        await db.execute(
            select(
                ForumThread.id,
                ForumThread.title,
                ForumThread.thread_kind,
                ForumThread.ref_title,
                ForumThread.reply_count,
                ForumThread.view_count,
                ForumThread.like_count,
                ForumThread.is_featured,
                ForumThread.is_solved,
                ForumThread.created_at,
            )
            .where(ForumThread.status == "approved", ForumThread.is_hidden.is_(False))
            .order_by(
                ForumThread.is_featured.desc(),
                ForumThread.reply_count.desc(),
                ForumThread.like_count.desc(),
                ForumThread.id.desc(),
            )
            .limit(120)
        )
    ).all()

    forums_idx: List[Dict[str, Any]] = []
    for r in forum_rows:
        fid = int(r.id)
        forums_idx.append(
            {
                "id": fid,
                "title": str(r.title or "").strip(),
                "thread_kind": r.thread_kind or "discussion",
                "reply_count": int(r.reply_count or 0),
                "view_count": int(r.view_count or 0),
                "like_count": int(r.like_count or 0),
                "is_featured": bool(r.is_featured),
                "is_solved": bool(r.is_solved),
                "url": f"/forum/{fid}",
                "published_at": _iso_or_none(r.created_at),
                "haystack": f"{r.title or ''} {r.ref_title or ''} {r.thread_kind or ''}".lower(),
            }
        )

    # 4. 组装六大旗舰跨语料技能树
    tracks_payload: List[Dict[str, Any]] = []
    global_article_ids: Set[int] = set()
    global_curriculum_keys: Set[str] = set()
    global_hotspot_ids: Set[int] = set()
    global_forum_ids: Set[int] = set()

    for spec in ROADMAP_TRACK_SPECS:
        used_art_ids: Set[int] = set()
        used_hot_ids: Set[int] = set()
        used_forum_ids: Set[int] = set()

        # 预分配：将每篇原创长文归入本路线内相关度最高的阶段（避免“从 SGD 到 Muon”这类跨阶段标题被 Stage 1 抢占）
        stage_article_buckets: Dict[int, List[Tuple[int, int, int, Dict[str, Any]]]] = {
            int(st["stage_number"]): [] for st in spec["stages"]
        }
        for a in articles_idx:
            best_stage_num: Optional[int] = None
            best_score = 0
            best_order_groups: Sequence[Tuple[str, ...]] = ()
            for st in spec["stages"]:
                art_primary: Sequence[str] = st.get("article_primary", ())
                art_limit: int = int(st.get("article_limit", 0))
                if not art_primary or art_limit <= 0:
                    continue
                art_secondary: Sequence[str] = st.get("article_secondary", ())
                score = _score_haystack(a["haystack"], art_primary, art_secondary)
                if score >= 3 and score > best_score:
                    best_score = score
                    best_stage_num = int(st["stage_number"])
                    best_order_groups = st.get("article_order", ())
            if best_stage_num is not None:
                p_rank = _prereq_rank(a["haystack"], best_order_groups) if best_order_groups else 0
                stage_article_buckets[best_stage_num].append((p_rank, -best_score, -a["view_count"], a))

        stages_payload: List[Dict[str, Any]] = []
        track_article_count = 0
        track_curriculum_count = 0
        track_curriculum_published = 0
        track_hotspot_count = 0
        track_lab_count = 0
        track_forum_count = 0
        track_total_minutes = 0
        track_node_count = 0

        for stage_spec in spec["stages"]:
            stage_nodes: List[Dict[str, Any]] = []

            # 4a. 匹配原创深度长文（按最佳阶段归属 + 先修顺序 + 相关度排序）
            art_limit: int = int(stage_spec.get("article_limit", 0))
            matched_arts = stage_article_buckets.get(int(stage_spec["stage_number"]), [])
            if matched_arts and art_limit > 0:
                matched_arts.sort(key=lambda x: (x[0], x[1], x[2], x[3]["id"]))
                for _, _, _, a in matched_arts[:art_limit]:
                    if a["id"] in used_art_ids:
                        continue
                    used_art_ids.add(a["id"])
                    global_article_ids.add(a["id"])
                    track_article_count += 1
                    est_min = a["read_time_minutes"]
                    track_total_minutes += est_min
                    stage_nodes.append(
                        {
                            "node_id": f"article:{a['id']}",
                            "kind": "article",
                            "entity_id": a["id"],
                            "title": a["title"],
                            "summary": a["summary"] or f"原创深度长文 · {a['category']}",
                            "url": a["url"],
                            "badge": "原创长文",
                            "category": a["category"],
                            "tags": a["tags"],
                            "published": True,
                            "estimated_minutes": est_min,
                            "difficulty_level": "intermediate",
                            "view_count": a["view_count"],
                            "like_count": a["like_count"],
                            "review_score": None,
                            "series_key": None,
                            "lesson_order": None,
                            "progress_key": f"article:{a['id']}",
                            "published_at": a["published_at"],
                        }
                    )

            # 4b. 挂载 56 讲结构化教学专栏（优先绑定已发布 HotTopic，未发布由大纲兜底）
            for series_key, lesson_orders in stage_spec.get("curriculum", ()):
                track_meta = TRACKS_BY_KEY.get(series_key)
                if not track_meta:
                    continue
                lessons_by_order = {int(l["lesson_order"]): l for l in track_meta.get("lessons", [])}
                for order in lesson_orders:
                    lesson_meta = lessons_by_order.get(int(order))
                    if not lesson_meta:
                        continue
                    live = published_curriculum_map.get((series_key, int(order)))
                    progress_key = f"{series_key}:{int(order)}"
                    global_curriculum_keys.add(progress_key)
                    track_curriculum_count += 1
                    if live is not None:
                        track_curriculum_published += 1
                    diff = (live or {}).get("difficulty_level") or lesson_meta.get("difficulty_level") or "intermediate"
                    est_min = _estimate_lesson_minutes(diff)
                    track_total_minutes += est_min
                    stage_nodes.append(
                        {
                            "node_id": f"curriculum:{progress_key}",
                            "kind": "curriculum",
                            "entity_id": live["id"] if live else None,
                            "title": live["title"] if live else lesson_meta["title"],
                            "summary": (live["summary"] if live and live["summary"] else lesson_meta["learning_goal"]),
                            "url": live["url"] if live else f"/constellation?view=curriculum&track={series_key}",
                            "badge": f"专栏第 {int(order)} 讲",
                            "category": track_meta["series_title"],
                            "tags": live["tags"] if live else [track_meta["topic_tag"]],
                            "published": live is not None,
                            "estimated_minutes": est_min,
                            "difficulty_level": diff,
                            "view_count": None,
                            "like_count": None,
                            "review_score": live["review_score"] if live else None,
                            "series_key": series_key,
                            "lesson_order": int(order),
                            "progress_key": progress_key,
                            "published_at": live["published_at"] if live else None,
                        }
                    )

            # 4c. 匹配高分前沿热点精读（非专栏论文）
            hot_primary: Sequence[str] = stage_spec.get("hotspot_primary", ())
            hot_secondary: Sequence[str] = stage_spec.get("hotspot_secondary", ())
            hot_limit: int = int(stage_spec.get("hotspot_limit", 0))
            if hot_primary and hot_limit > 0:
                matched_hots: List[Tuple[int, int, float, Dict[str, Any]]] = []
                for h in non_curriculum_hotspots:
                    if h["id"] in used_hot_ids:
                        continue
                    score = _score_haystack(h["haystack"], hot_primary, hot_secondary)
                    if score >= 3:
                        matched_hots.append((score, h["review_score"] or 0, h["heat_score"], h))
                matched_hots.sort(key=lambda x: (x[0], x[1], x[2], x[3]["id"]), reverse=True)
                for _, _, _, h in matched_hots[:hot_limit]:
                    used_hot_ids.add(h["id"])
                    global_hotspot_ids.add(h["id"])
                    track_hotspot_count += 1
                    est_min = 15
                    track_total_minutes += est_min
                    stage_nodes.append(
                        {
                            "node_id": f"hotspot:{h['id']}",
                            "kind": "hotspot",
                            "entity_id": h["id"],
                            "title": h["title"],
                            "summary": h["summary"] or f"AI 前沿论文精读 · {h['category']}",
                            "url": h["url"],
                            "badge": f"前沿精读 {h['review_score']}分" if h["review_score"] else "前沿精读",
                            "category": h["category"],
                            "tags": h["tags"],
                            "published": True,
                            "estimated_minutes": est_min,
                            "difficulty_level": "advanced" if (h["review_score"] or 0) >= 90 else "intermediate",
                            "view_count": None,
                            "like_count": None,
                            "review_score": h["review_score"],
                            "series_key": None,
                            "lesson_order": None,
                            "progress_key": f"hotspot:{h['id']}",
                            "published_at": h["published_at"],
                        }
                    )

            # 4d. Stage 4 交互实验节点（/lab / /compare）
            for lab_spec in stage_spec.get("labs", ()):
                track_lab_count += 1
                est_min = int(lab_spec.get("estimated_minutes", 20))
                track_total_minutes += est_min
                stage_nodes.append(
                    {
                        "node_id": lab_spec["node_id"],
                        "kind": "lab",
                        "entity_id": None,
                        "title": lab_spec["title"],
                        "summary": lab_spec["summary"],
                        "url": lab_spec["url"],
                        "badge": lab_spec.get("badge", "交互实验"),
                        "category": "算法交互实验室",
                        "tags": ["动手实验"],
                        "published": True,
                        "estimated_minutes": est_min,
                        "difficulty_level": lab_spec.get("difficulty_level", "intermediate"),
                        "view_count": None,
                        "like_count": None,
                        "review_score": None,
                        "series_key": None,
                        "lesson_order": None,
                        "progress_key": lab_spec["node_id"],
                        "published_at": None,
                    }
                )

            # 4e. Stage 4 SRS 闪卡节点（/deck）
            for deck_spec in stage_spec.get("decks", ()):
                track_lab_count += 1
                est_min = int(deck_spec.get("estimated_minutes", 15))
                track_total_minutes += est_min
                stage_nodes.append(
                    {
                        "node_id": deck_spec["node_id"],
                        "kind": "deck",
                        "entity_id": None,
                        "title": deck_spec["title"],
                        "summary": deck_spec["summary"],
                        "url": deck_spec["url"],
                        "badge": deck_spec.get("badge", "闪卡巩固"),
                        "category": "间隔重复闪卡",
                        "tags": ["SRS 闪卡"],
                        "published": True,
                        "estimated_minutes": est_min,
                        "difficulty_level": deck_spec.get("difficulty_level", "intermediate"),
                        "view_count": None,
                        "like_count": None,
                        "review_score": None,
                        "series_key": None,
                        "lesson_order": None,
                        "progress_key": deck_spec["node_id"],
                        "published_at": None,
                    }
                )

            # 4f. 极客论坛思辨节点（公开讨论，零 PII）
            forum_primary: Sequence[str] = stage_spec.get("forum_primary", ())
            forum_secondary: Sequence[str] = stage_spec.get("forum_secondary", ())
            forum_limit: int = int(stage_spec.get("forum_limit", 0))
            matched_forum_count = 0
            if forum_primary and forum_limit > 0:
                matched_forums: List[Tuple[int, int, int, Dict[str, Any]]] = []
                for f in forums_idx:
                    if f["id"] in used_forum_ids:
                        continue
                    score = _score_haystack(f["haystack"], forum_primary, forum_secondary)
                    if score >= 3:
                        matched_forums.append((score, int(f["is_featured"]), f["reply_count"] + f["like_count"], f))
                matched_forums.sort(key=lambda x: (x[0], x[1], x[2], x[3]["id"]), reverse=True)
                for _, _, _, f in matched_forums[:forum_limit]:
                    used_forum_ids.add(f["id"])
                    global_forum_ids.add(f["id"])
                    matched_forum_count += 1
                    track_forum_count += 1
                    est_min = 10
                    track_total_minutes += est_min
                    stage_nodes.append(
                        {
                            "node_id": f"forum:{f['id']}",
                            "kind": "forum",
                            "entity_id": f["id"],
                            "title": f["title"],
                            "summary": f"极客论坛深度讨论 · {f['reply_count']} 条回复 · {f['like_count']} 赞",
                            "url": f["url"],
                            "badge": "路线思辨",
                            "category": "极客论坛",
                            "tags": ["社区讨论"],
                            "published": True,
                            "estimated_minutes": est_min,
                            "difficulty_level": "intermediate",
                            "view_count": f["view_count"],
                            "like_count": f["like_count"],
                            "review_score": None,
                            "series_key": None,
                            "lesson_order": None,
                            "progress_key": f"forum:{f['id']}",
                            "published_at": f["published_at"],
                        }
                    )

            forum_fallback = stage_spec.get("forum_fallback")
            if matched_forum_count == 0 and forum_fallback is not None:
                track_forum_count += 1
                est_min = int(forum_fallback.get("estimated_minutes", 10))
                track_total_minutes += est_min
                stage_nodes.append(
                    {
                        "node_id": forum_fallback["node_id"],
                        "kind": "forum",
                        "entity_id": None,
                        "title": forum_fallback["title"],
                        "summary": forum_fallback["summary"],
                        "url": forum_fallback["url"],
                        "badge": forum_fallback.get("badge", "路线思辨"),
                        "category": "极客论坛",
                        "tags": ["社区讨论"],
                        "published": True,
                        "estimated_minutes": est_min,
                        "difficulty_level": forum_fallback.get("difficulty_level", "intermediate"),
                        "view_count": None,
                        "like_count": None,
                        "review_score": None,
                        "series_key": None,
                        "lesson_order": None,
                        "progress_key": forum_fallback["node_id"],
                        "published_at": None,
                    }
                )

            track_node_count += len(stage_nodes)
            stages_payload.append(
                {
                    "stage_id": f"{spec['id']}:stage-{stage_spec['stage_number']}",
                    "stage_number": stage_spec["stage_number"],
                    "stage_key": stage_spec["stage_key"],
                    "title": stage_spec["title"],
                    "subtitle": stage_spec["subtitle"],
                    "node_count": len(stage_nodes),
                    "estimated_minutes": sum(int(n["estimated_minutes"]) for n in stage_nodes),
                    "nodes": stage_nodes,
                }
            )

        tracks_payload.append(
            {
                "id": spec["id"],
                "code": spec["code"],
                "title": spec["title"],
                "subtitle": spec["subtitle"],
                "description": spec["description"],
                "icon": spec["icon"],
                "accent": spec["accent"],
                "difficulty": spec["difficulty"],
                "badge": spec["badge"],
                "series_keys": list(spec["series_keys"]),
                "stats": {
                    "total_nodes": track_node_count,
                    "article_count": track_article_count,
                    "curriculum_count": track_curriculum_count,
                    "curriculum_published": track_curriculum_published,
                    "hotspot_count": track_hotspot_count,
                    "lab_count": track_lab_count,
                    "forum_count": track_forum_count,
                    "estimated_minutes": track_total_minutes,
                    "estimated_hours": round(track_total_minutes / 60.0, 1),
                },
                "stages": stages_payload,
            }
        )

    total_nodes_all = sum(t["stats"]["total_nodes"] for t in tracks_payload)
    total_minutes_all = sum(t["stats"]["estimated_minutes"] for t in tracks_payload)

    return {
        "summary": {
            "total_tracks": len(tracks_payload),
            "total_nodes": total_nodes_all,
            "total_articles_in_corpus": len(articles_idx),
            "fused_article_count": len(global_article_ids),
            "fused_curriculum_count": len(global_curriculum_keys),
            "published_curriculum_count": len(published_curriculum_map),
            "fused_hotspot_count": len(global_hotspot_ids),
            "fused_forum_count": len(global_forum_ids),
            "total_hotspots_in_corpus": len(hot_rows),
            "total_estimated_hours": round(total_minutes_all / 60.0, 1),
        },
        "tracks": tracks_payload,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


_ROADMAPS_CACHE_TTL = 120
_ROADMAPS_TRACKS_KEY = "roadmaps:v1:tracks"
_VALID_TRACK_IDS = frozenset(s["id"] for s in ROADMAP_TRACK_SPECS)


@router.get("/tracks")
async def get_roadmap_tracks(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """获取六大跨语料 AI 研究通关路线图（57 原创深文 × 56 讲教学专栏 × 实验室/闪卡/论坛，120s 字节缓存 + Weak ETag/304）。"""
    hit = await cache_get_bytes(_ROADMAPS_TRACKS_KEY)
    if hit is not None:
        return build_public_json_response(
            request, hit[0], hit[1], max_age=_ROADMAPS_CACHE_TTL, s_maxage=300, swr=600
        )

    payload = await _load_roadmaps_payload(db)
    raw_bytes, etag = await cache_set_bytes(_ROADMAPS_TRACKS_KEY, payload, ttl=_ROADMAPS_CACHE_TTL)
    return build_public_json_response(
        request, raw_bytes, etag, max_age=_ROADMAPS_CACHE_TTL, s_maxage=300, swr=600
    )


@router.get("/tracks/{track_id}")
async def get_roadmap_track_detail(
    track_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """按路线图 ID 获取单条旗舰通关路线图（复用全量快照与 120s 字节缓存 + Weak ETag/304）。"""
    if track_id not in _VALID_TRACK_IDS:
        raise HTTPException(status_code=404, detail="未找到对应的研究路线图")

    cache_key = f"roadmaps:v1:track:{track_id}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(
            request, hit[0], hit[1], max_age=_ROADMAPS_CACHE_TTL, s_maxage=300, swr=600
        )

    base_hit = await cache_get_bytes(_ROADMAPS_TRACKS_KEY)
    if base_hit is not None:
        full_payload = loads_bytes(base_hit[0])
    else:
        full_payload = await _load_roadmaps_payload(db)
        await cache_set_bytes(_ROADMAPS_TRACKS_KEY, full_payload, ttl=_ROADMAPS_CACHE_TTL)

    track = next((t for t in full_payload["tracks"] if t["id"] == track_id), None)
    if track is None:
        raise HTTPException(status_code=404, detail="未找到对应的研究路线图")

    single_payload = {
        "track": track,
        "summary": full_payload["summary"],
        "generated_at": full_payload["generated_at"],
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, single_payload, ttl=_ROADMAPS_CACHE_TTL)
    return build_public_json_response(
        request, raw_bytes, etag, max_age=_ROADMAPS_CACHE_TTL, s_maxage=300, swr=600
    )
