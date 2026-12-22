"""
数字技术专著与体系化专栏书架 API（GET /api/v1/collections/bookshelf）

核心设计：
1. 纯只读标量 SQL（严禁读取正文大字段 Article.content_md / HotTopic.analysis_md，
   仅以 SQL func.length 计算真实字数、零 ORM 关系级联、严格过滤 status == 'published'、零 PII）；
2. 120s 进程内字节缓存 + 弱 ETag / 304 Not Modified（build_public_json_response）；
3. 自动将站内高密度原创长文系列与一至四期 20 条 AI 前沿教学专栏（共 236 讲）整编为动态数字技术专著书架：
   - 4 部站长原创硬核专著（VOL. 01~04，每篇原创归属唯一专著无重复）
   - 一期 5 部系统化 AI 前沿教学专栏常驻书架（VOL. 05~09，按 lesson_index 严格升序）
   - 二至四期 15 条教学专栏：已发布讲次 > 0 时自动上架至主书架（VOL. 10+），暂未发布讲次的专栏归入 `upcoming_monographs` 筹备预告书单。
"""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime, timezone
import json
import math
import re
from typing import Any, Dict, List, Optional, Pattern, Sequence, Set, Tuple

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response, loads_bytes, local_cache
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article, ArticleBody, ArticleTag, Tag
from ...models.hot_topic import HotTopic, HotTopicBody, HotTopicTag
from ...services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS, TRACKS_BY_KEY

router = APIRouter(prefix="/collections", tags=["Collections"])

# 公开书架与大纲字节缓存策略（复用 LocalVersionedBytesCache，SQLite PRAGMA data_version 跨进程写自动失效）
# 保持 max-age=120 兼容 Wave 8 / Wave 11 既有公开缓存契约，s-maxage=300 / swr=600 对齐全站 CDN 策略
COLLECTIONS_PUBLIC_MAX_AGE = 120
COLLECTIONS_PUBLIC_S_MAXAGE = 300
COLLECTIONS_PUBLIC_SWR = 600
COLLECTIONS_CACHE_TTL = 120
COLLECTIONS_BOOKSHELF_CACHE_KEY = "collections:v1:bookshelf"


def _build_public_collections_response(
    request: Request,
    payload_bytes: bytes,
    etag: str,
) -> Response:
    """统一输出专著书架与教学大纲的公开缓存响应（Cache-Control + Weak ETag + 304 Not Modified）。"""
    return build_public_json_response(
        request,
        payload_bytes,
        etag,
        max_age=COLLECTIONS_PUBLIC_MAX_AGE,
        s_maxage=COLLECTIONS_PUBLIC_S_MAXAGE,
        swr=COLLECTIONS_PUBLIC_SWR,
    )


def invalidate_collections_cache() -> None:
    """主动清理本进程内所有专著书架、单册详情与教学大纲字节缓存。"""
    local_cache.delete_pattern("collections:*")


async def _get_or_load_bookshelf_payload(db: AsyncSession) -> Dict[str, Any]:
    """优先复用 LocalVersionedBytesCache 中的书架快照，避免单册/大纲冷加载重复扫库。"""
    hit = await cache_get_bytes(COLLECTIONS_BOOKSHELF_CACHE_KEY)
    if hit is not None:
        try:
            parsed = loads_bytes(hit[0])
            if isinstance(parsed, dict) and isinstance(parsed.get("monographs"), list):
                return parsed
        except Exception:
            pass
    payload = await _load_bookshelf_payload(db)
    await cache_set_bytes(COLLECTIONS_BOOKSHELF_CACHE_KEY, payload, ttl=COLLECTIONS_CACHE_TTL)
    return payload

# ---------------------------------------------------------------------------
# 边界安全关键词匹配器（短 ASCII 词必须匹配词边界，避免 URL/Template 误命中 rl/mla）
# ---------------------------------------------------------------------------

_ASCII_SHORT_TOKEN_RE = re.compile(r"^[a-z0-9][a-z0-9.\-+]{0,4}$")
_KW_PATTERN_CACHE: Dict[str, Optional[Pattern[str]]] = {}
_CHAPTER_NUM_RE = re.compile(
    r"(?:【[^】]+】\s*(?:第\s*)?(\d{1,2})\b|第\s*(\d{1,2})\s*[章讲节篇课]|(?:^|[\s\-—:：])(\d{1,2})\s*[.、]\s*)"
)


def _kw_in_text(kw: str, text_lower: str) -> bool:
    if kw not in _KW_PATTERN_CACHE:
        if _ASCII_SHORT_TOKEN_RE.match(kw):
            _KW_PATTERN_CACHE[kw] = re.compile(rf"(?<![a-z0-9]){re.escape(kw)}(?![a-z0-9])")
        else:
            _KW_PATTERN_CACHE[kw] = None
    pat = _KW_PATTERN_CACHE[kw]
    if pat is not None:
        return pat.search(text_lower) is not None
    return kw in text_lower


def _score_text(text_lower: str, primary: Sequence[str], secondary: Sequence[str] = ()) -> int:
    score = 0
    for kw in primary:
        if _kw_in_text(kw, text_lower):
            score += 3
    for kw in secondary:
        if _kw_in_text(kw, text_lower):
            score += 1
    return score


def _extract_title_chapter_num(title: str) -> Optional[int]:
    m = _CHAPTER_NUM_RE.search(title or "")
    if not m:
        return None
    for grp in m.groups():
        if grp and grp.isdigit():
            val = int(grp)
            if 1 <= val <= 99:
                return val
    return None


def _concept_order_rank(
    title_lower: str,
    summary_lower: str,
    ordered_groups: Sequence[Tuple[str, ...]],
) -> int:
    """按标题命中的最高目标概念阶梯排序（使“从 SGD 到 Muon”排在 Muon 阶梯而非 SGD），未命中再回退摘要。"""
    best = -1
    for idx, group in enumerate(ordered_groups):
        if any(_kw_in_text(kw, title_lower) for kw in group):
            best = idx
    if best >= 0:
        return best
    for idx, group in enumerate(ordered_groups):
        if any(_kw_in_text(kw, summary_lower) for kw in group):
            best = idx
    return best if best >= 0 else len(ordered_groups)


def _iso_or_none(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _estimate_word_count(char_len: Optional[int], read_time_minutes: Optional[int] = None) -> int:
    raw = int(char_len or 0)
    if raw > 0:
        return raw
    if read_time_minutes is not None and int(read_time_minutes) > 0:
        return int(read_time_minutes) * 450
    return 0


def _estimate_read_minutes(word_count: int, explicit_minutes: Optional[int] = None) -> int:
    if explicit_minutes is not None and int(explicit_minutes) > 0:
        return max(3, min(60, int(explicit_minutes)))
    if word_count <= 0:
        return 12
    return max(3, min(60, int(math.ceil(word_count / 450.0))))


def _format_words_label(total_words: int) -> str:
    safe = max(0, int(total_words))
    if safe >= 10000:
        return f"{safe / 10000.0:.1f} 万字"
    return f"{safe:,} 字"


def _sort_ts(value: Optional[str]) -> str:
    # 缺失时间排在最后，保持升序稳定
    return value or "9999-12-31T23:59:59"


# ---------------------------------------------------------------------------
# 4 部站长原创硬核专著规格 + 一至四期 20 部 AI 系统教学专栏视觉元数据
# ---------------------------------------------------------------------------

ORIGINAL_MONOGRAPH_SPECS: Tuple[Dict[str, Any], ...] = (
    {
        "id": "monograph-rl-foundations",
        "volume_number": 1,
        "volume_code": "VOL. 01",
        "edition_code": "DEVLOG PRESS · MONOGRAPH I",
        "kind": "original",
        "title": "强化学习数学基石与大模型后训练",
        "english_title": "Mathematical Foundations of Reinforcement Learning & LLM Post-Training",
        "subtitle": "从马尔可夫决策、贝尔曼方程、蒙特卡洛、TD 与 Actor-Critic 到 PPO→GRPO 及 DPO 完整推导",
        "description": "完整收录站长手推强化学习核心系列：沿 MDP、贝尔曼最优方程、MC/TD 采样、值函数近似、策略梯度定理、Actor-Critic 逐章递进，直抵现代推理大模型的 PPO、DPO 与 GRPO 后训练演进。",
        "discipline": "Reinforcement Learning",
        "accent": "violet",
        "cover_motif": "lattice",
        "difficulty": "入门 → 硬核",
        "deck_track": "rl-combo",
        "roadmap_id": "rl-post-training-mastery",
        "prefix_triggers": ("【强化学习】", "[强化学习]"),
        "primary_keywords": (
            "强化学习",
            "马尔可夫",
            "mdp",
            "贝尔曼",
            "bellman",
            "蒙特卡洛",
            "monte carlo",
            "时序差分",
            "td",
            "值函数近似",
            "值函数",
            "dqn",
            "q-learning",
            "sarsa",
            "策略梯度",
            "policy gradient",
            "reinforce",
            "actor-critic",
            "gae",
            "trpo",
            "ppo",
            "grpo",
            "dpo",
            "simpo",
            "rlhf",
            "rlvr",
            "dapo",
            "rloo",
            "后训练",
        ),
        "secondary_keywords": ("折扣回报", "优势函数", "奖励模型", "偏好优化", "策略迭代", "价值迭代", "动态规划"),
        "chapter_order": (
            ("马尔可夫", "mdp", "基本概念", "基础"),
            ("贝尔曼", "bellman", "动态规划", "价值迭代", "策略迭代"),
            ("蒙特卡洛", "monte carlo"),
            ("时序差分", "td", "q-learning", "sarsa"),
            ("值函数近似", "值函数", "dqn", "函数近似"),
            ("策略梯度", "policy gradient", "reinforce"),
            ("actor-critic", "gae", "a2c", "a3c"),
            ("trpo", "ppo", "rlhf"),
            ("dpo", "simpo", "偏好优化"),
            ("grpo", "rlvr", "dapo", "rloo", "后训练"),
        ),
    },
    {
        "id": "monograph-llm-deepseek-arch",
        "volume_number": 2,
        "volume_code": "VOL. 02",
        "edition_code": "DEVLOG PRESS · MONOGRAPH II",
        "kind": "original",
        "title": "现代大模型架构与 DeepSeek 系统精读",
        "english_title": "Modern LLM Architecture & DeepSeek Systems Anatomy",
        "subtitle": "FlashAttention IO 感知内核、DeepSeek mHC / Engram / MLA / V4 / V4.1-Flash / R1 与 Qwen3.8 拆解",
        "description": "聚焦前沿大模型骨干架构与高吞吐推理系统的一手论文拆解：从 FlashAttention Online-Softmax 与 RoPE 出发，深入剖析 DeepSeek MLA、mHC、Engram、V4/V4.1-Flash、R1 以及 Qwen3.8 等里程碑架构。",
        "discipline": "LLM Systems & Architecture",
        "accent": "sky",
        "cover_motif": "layers",
        "difficulty": "进阶 → 硬核",
        "deck_track": "llm-arch-inference",
        "roadmap_id": "attention-inference-engine",
        "prefix_triggers": ("【大模型架构】", "【DeepSeek】", "【论文精读】"),
        "primary_keywords": (
            "deepseek",
            "flashattention",
            "flash attention",
            "flash-attention",
            "online softmax",
            "online-softmax",
            "mhc",
            "engram",
            "mla",
            "v4.1",
            "v4",
            "deepseek-r1",
            "qwen3.8",
            "qwen",
            "moe",
            "gqa",
            "rope",
            "transformer",
            "注意力机制",
            "稀疏注意力",
            "线性注意力",
            "pagedattention",
            "vllm",
            "sglang",
            "kv cache",
            "kv-cache",
            "投机采样",
            "mtp",
            "mamba",
        ),
        "secondary_keywords": ("低秩", "矩阵吸收", "混合专家", "推理引擎", "长上下文", "sram", "hbm", "大模型架构"),
        "chapter_order": (
            ("transformer", "rope", "注意力机制"),
            ("flashattention", "flash attention", "flash-attention", "online softmax"),
            ("gqa", "mla", "moe", "稀疏注意力", "线性注意力"),
            ("deepseek-r1", "r1", "mhc", "engram"),
            ("v4.1", "v4", "deepseek", "qwen3.8", "qwen"),
            ("vllm", "sglang", "pagedattention", "投机采样", "mamba"),
        ),
    },
    {
        "id": "monograph-stochastic-optimization",
        "volume_number": 3,
        "volume_code": "VOL. 03",
        "edition_code": "DEVLOG PRESS · MONOGRAPH III",
        "kind": "original",
        "title": "随机优化动力学：从 SGD、ZeRO 到 Muon",
        "english_title": "Stochastic Optimization Dynamics: From SGD & ZeRO to Muon",
        "subtitle": "随机近似与 Robbins-Monro、SGD 动量、ZeRO 显存冗余消除与 Muon 正交化优化器",
        "description": "贯通深度学习优化数学理论与大规模训练显存工程：从随机近似收敛与 SGD 动力学起步，拆解 ZeRO 分布式状态切分，并推演从 SGD 到 Muon 的 Newton-Schulz 矩阵正交化动量跃迁。",
        "discipline": "Optimization & Training Systems",
        "accent": "amber",
        "cover_motif": "orbit",
        "difficulty": "进阶 → 硬核",
        "deck_track": "foundations",
        "roadmap_id": "optimizers-distributed-systems",
        "prefix_triggers": ("【优化器】", "【数值优化】"),
        "primary_keywords": (
            "随机近似",
            "robbins-monro",
            "sgd",
            "随机梯度下降",
            "梯度下降",
            "优化器",
            "optimizer",
            "muon",
            "newton-schulz",
            "牛顿-舒尔茨",
            "正交化",
            "zero",
            "deepspeed",
            "fsdp",
            "显存优化",
            "adamw",
            "adam",
            "moonlight",
            "数值优化",
            "混合精度",
            "fp8",
            "分布式训练",
            "megatron",
            "dualpipe",
        ),
        "secondary_keywords": ("动量", "谱范数", "学习率", "权重衰减", "收敛", "二阶矩", "条件数"),
        "chapter_order": (
            ("随机近似", "robbins-monro"),
            ("sgd", "随机梯度下降", "梯度下降", "adam", "adamw"),
            ("zero", "deepspeed", "fsdp", "显存优化", "分布式训练", "fp8"),
            ("从 sgd 到 muon", "sgd 到 muon", "sgd到muon"),
            ("muon", "newton-schulz", "牛顿-舒尔茨", "正交化", "moonlight"),
        ),
    },
    {
        "id": "monograph-multimodal-engineering",
        "volume_number": 4,
        "volume_code": "VOL. 04",
        "edition_code": "DEVLOG PRESS · MONOGRAPH IV",
        "kind": "original",
        "title": "多模态视觉-语言表征演进",
        "english_title": "Multimodal Vision-Language Representation & Engineering Compendium",
        "subtitle": "ViT、CLIP、BLIP-2、BEiT-3 经典论文脉络与站内工程架构笔记合辑",
        "description": "串联视觉 Transformer 与图文跨模态表征的核心里程碑（ViT → CLIP → BLIP-2 → BEiT-3），并收录站长在多模态、Agentic-SAG2 零向量检索与全栈系统工程中的原创深度实践合辑。",
        "discipline": "Multimodal & Systems Craft",
        "accent": "emerald",
        "cover_motif": "prism",
        "difficulty": "入门 → 进阶",
        "deck_track": "multimodal-world-models",
        "roadmap_id": "multimodal-world-models-path",
        "prefix_triggers": ("【多模态】", "【视觉语言】"),
        "primary_keywords": (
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
            "多模态",
            "视觉语言",
            "视觉-语言",
            "图文对齐",
            "vlm",
            "扩散",
            "diffusion",
            "flow matching",
            "dit",
            "世界模型",
            "paddleocr",
        ),
        "secondary_keywords": ("表征", "视觉", "对比学习", "编码器", "patch", "跨模态"),
        "chapter_order": (
            ("vit", "vision transformer"),
            ("clip", "siglip"),
            ("blip-2", "blip2", "blip"),
            ("beit-3", "beit3", "beit"),
            ("多模态", "视觉", "vlm", "扩散", "flow matching", "dit", "世界模型"),
        ),
    },
)

CURRICULUM_BOOK_META: Dict[str, Dict[str, Any]] = {
    # -------------------- 一期（Phase 1 · 常驻 VOL. 05~09） --------------------
    "embodied-zero-to-vla": {
        "id": "curriculum-embodied-zero-to-vla",
        "phase": "phase1",
        "phase_label": "一期",
        "volume_number": 5,
        "volume_code": "VOL. 05",
        "edition_code": "CURRICULUM SERIES · TRACK I",
        "english_title": "Embodied Intelligence & Robotics: Zero to VLA",
        "discipline": "Embodied AI & VLA",
        "accent": "rose",
        "cover_motif": "rings",
        "difficulty": "零基础 → 进阶",
        "deck_track": "embodied-zero-to-vla",
        "roadmap_id": "embodied-zero-to-vla-path",
    },
    "agent-engineering": {
        "id": "curriculum-agent-engineering",
        "phase": "phase1",
        "phase_label": "一期",
        "volume_number": 6,
        "volume_code": "VOL. 06",
        "edition_code": "CURRICULUM SERIES · TRACK II",
        "english_title": "Production AI Agent Engineering & Harness Architecture",
        "discipline": "Agent Engineering",
        "accent": "indigo",
        "cover_motif": "graph",
        "difficulty": "入门 → 硬核",
        "deck_track": "agent-engineering",
        "roadmap_id": "production-agent-sag2",
    },
    "llm-arch-inference": {
        "id": "curriculum-llm-arch-inference",
        "phase": "phase1",
        "phase_label": "一期",
        "volume_number": 7,
        "volume_code": "VOL. 07",
        "edition_code": "CURRICULUM SERIES · TRACK III",
        "english_title": "LLM Architecture & High-Throughput Inference Systems",
        "discipline": "Inference Systems",
        "accent": "cyan",
        "cover_motif": "matrix",
        "difficulty": "入门 → 硬核",
        "deck_track": "llm-arch-inference",
        "roadmap_id": "attention-inference-engine",
    },
    "rl-post-training": {
        "id": "curriculum-rl-post-training",
        "phase": "phase1",
        "phase_label": "一期",
        "volume_number": 8,
        "volume_code": "VOL. 08",
        "edition_code": "CURRICULUM SERIES · TRACK IV",
        "english_title": "Reinforcement Learning & Reasoning Post-Training",
        "discipline": "RL & Post-Training",
        "accent": "purple",
        "cover_motif": "wave",
        "difficulty": "入门 → 硬核",
        "deck_track": "rl-post-training",
        "roadmap_id": "rl-post-training-mastery",
    },
    "multimodal-world-models": {
        "id": "curriculum-multimodal-world-models",
        "phase": "phase1",
        "phase_label": "一期",
        "volume_number": 9,
        "volume_code": "VOL. 09",
        "edition_code": "CURRICULUM SERIES · TRACK V",
        "english_title": "Multimodal Alignment, Generation & Physical World Models",
        "discipline": "World Models & VLM",
        "accent": "teal",
        "cover_motif": "prism",
        "difficulty": "入门 → 硬核",
        "deck_track": "multimodal-world-models",
        "roadmap_id": "multimodal-world-models-path",
    },
    # -------------------- 二期（Phase 2 · 60 讲） --------------------
    "gpu-kernel-triton": {
        "id": "curriculum-gpu-kernel-triton",
        "phase": "phase2",
        "phase_label": "二期",
        "edition_code": "CURRICULUM SERIES · PHASE II · TRACK VI",
        "english_title": "GPU Architecture & Triton/CUDA Kernel Engineering",
        "discipline": "GPU Kernels & Systems",
        "accent": "cyan",
        "cover_motif": "matrix",
        "difficulty": "进阶 → 硬核",
        "deck_track": "gpu-kernel-triton",
        "roadmap_id": "attention-inference-engine",
    },
    "pretrain-data-scaling": {
        "id": "curriculum-pretrain-data-scaling",
        "phase": "phase2",
        "phase_label": "二期",
        "edition_code": "CURRICULUM SERIES · PHASE II · TRACK VII",
        "english_title": "Pre-Training Data Engineering & Scaling Laws",
        "discipline": "Data & Scaling Laws",
        "accent": "amber",
        "cover_motif": "orbit",
        "difficulty": "入门 → 硬核",
        "deck_track": "pretrain-data-scaling",
        "roadmap_id": "optimizers-distributed-systems",
    },
    "rag-retrieval-systems": {
        "id": "curriculum-rag-retrieval-systems",
        "phase": "phase2",
        "phase_label": "二期",
        "edition_code": "CURRICULUM SERIES · PHASE II · TRACK VIII",
        "english_title": "Modern RAG, Hybrid Retrieval & Knowledge Graphs",
        "discipline": "Retrieval & Knowledge Graphs",
        "accent": "indigo",
        "cover_motif": "graph",
        "difficulty": "入门 → 硬核",
        "deck_track": "rag-retrieval-systems",
        "roadmap_id": "production-agent-sag2",
    },
    "coding-agent-systems": {
        "id": "curriculum-coding-agent-systems",
        "phase": "phase2",
        "phase_label": "二期",
        "edition_code": "CURRICULUM SERIES · PHASE II · TRACK IX",
        "english_title": "Coding Agents & Autonomous Software Engineering",
        "discipline": "Coding Agents & SWE",
        "accent": "sky",
        "cover_motif": "layers",
        "difficulty": "进阶 → 硬核",
        "deck_track": "coding-agent-systems",
        "roadmap_id": "production-agent-sag2",
    },
    "ml-eval-benchmarks": {
        "id": "curriculum-ml-eval-benchmarks",
        "phase": "phase2",
        "phase_label": "二期",
        "edition_code": "CURRICULUM SERIES · PHASE II · TRACK X",
        "english_title": "AI Evaluation Science, Benchmarks & Anti-Contamination",
        "discipline": "Eval & Benchmarks",
        "accent": "emerald",
        "cover_motif": "lattice",
        "difficulty": "入门 → 硬核",
        "deck_track": "ml-eval-benchmarks",
        "roadmap_id": None,
    },
    # -------------------- 三期（Phase 3 · 60 讲） --------------------
    "ai-safety-alignment": {
        "id": "curriculum-ai-safety-alignment",
        "phase": "phase3",
        "phase_label": "三期",
        "edition_code": "CURRICULUM SERIES · PHASE III · TRACK XI",
        "english_title": "AI Safety, Red-Teaming & Alignment Engineering",
        "discipline": "AI Safety & Alignment",
        "accent": "rose",
        "cover_motif": "rings",
        "difficulty": "进阶 → 硬核",
        "deck_track": "ai-safety-alignment",
        "roadmap_id": "rl-post-training-mastery",
    },
    "mech-interpretability": {
        "id": "curriculum-mech-interpretability",
        "phase": "phase3",
        "phase_label": "三期",
        "edition_code": "CURRICULUM SERIES · PHASE III · TRACK XII",
        "english_title": "Mechanistic Interpretability & Neural Circuits",
        "discipline": "Mechanistic Interpretability",
        "accent": "violet",
        "cover_motif": "prism",
        "difficulty": "进阶 → 硬核",
        "deck_track": "mech-interpretability",
        "roadmap_id": None,
    },
    "ai-for-science-math": {
        "id": "curriculum-ai-for-science-math",
        "phase": "phase3",
        "phase_label": "三期",
        "edition_code": "CURRICULUM SERIES · PHASE III · TRACK XIII",
        "english_title": "AI for Science & Formal Automated Reasoning",
        "discipline": "AI for Science & Math",
        "accent": "teal",
        "cover_motif": "wave",
        "difficulty": "进阶 → 硬核",
        "deck_track": "ai-for-science-math",
        "roadmap_id": None,
    },
    "distributed-train-infra": {
        "id": "curriculum-distributed-train-infra",
        "phase": "phase3",
        "phase_label": "三期",
        "edition_code": "CURRICULUM SERIES · PHASE III · TRACK XIV",
        "english_title": "Large-Scale Cluster Training & Distributed Systems",
        "discipline": "Distributed Training Infra",
        "accent": "sky",
        "cover_motif": "matrix",
        "difficulty": "进阶 → 硬核",
        "deck_track": "distributed-train-infra",
        "roadmap_id": "optimizers-distributed-systems",
    },
    "multi-agent-simulation": {
        "id": "curriculum-multi-agent-simulation",
        "phase": "phase3",
        "phase_label": "三期",
        "edition_code": "CURRICULUM SERIES · PHASE III · TRACK XV",
        "english_title": "Multi-Agent Systems, Game Theory & Social Simulation",
        "discipline": "Multi-Agent & Simulation",
        "accent": "purple",
        "cover_motif": "graph",
        "difficulty": "进阶 → 硬核",
        "deck_track": "multi-agent-simulation",
        "roadmap_id": "production-agent-sag2",
    },
    # -------------------- 四期（Phase 4 · 60 讲） --------------------
    "edge-ondevice-ai": {
        "id": "curriculum-edge-ondevice-ai",
        "phase": "phase4",
        "phase_label": "四期",
        "edition_code": "CURRICULUM SERIES · PHASE IV · TRACK XVI",
        "english_title": "Edge & On-Device AI Deployment: Mobile, PC & WebGPU",
        "discipline": "Edge & On-Device AI",
        "accent": "cyan",
        "cover_motif": "layers",
        "difficulty": "进阶 → 硬核",
        "deck_track": "edge-ondevice-ai",
        "roadmap_id": "attention-inference-engine",
    },
    "multimodal-app-engineering": {
        "id": "curriculum-multimodal-app-engineering",
        "phase": "phase4",
        "phase_label": "四期",
        "edition_code": "CURRICULUM SERIES · PHASE IV · TRACK XVII",
        "english_title": "Real-Time Multimodal & Audio-Video App Engineering",
        "discipline": "Real-Time Multimodal",
        "accent": "teal",
        "cover_motif": "wave",
        "difficulty": "进阶 → 硬核",
        "deck_track": "multimodal-app-engineering",
        "roadmap_id": "multimodal-world-models-path",
    },
    "autonomous-swe-devops": {
        "id": "curriculum-autonomous-swe-devops",
        "phase": "phase4",
        "phase_label": "四期",
        "edition_code": "CURRICULUM SERIES · PHASE IV · TRACK XVIII",
        "english_title": "AI-Native SRE, AIOps & Autonomous Operations",
        "discipline": "AIOps & Autonomous SRE",
        "accent": "indigo",
        "cover_motif": "orbit",
        "difficulty": "进阶 → 硬核",
        "deck_track": "autonomous-swe-devops",
        "roadmap_id": "production-agent-sag2",
    },
    "synthetic-env-rl-gym": {
        "id": "curriculum-synthetic-env-rl-gym",
        "phase": "phase4",
        "phase_label": "四期",
        "edition_code": "CURRICULUM SERIES · PHASE IV · TRACK XIX",
        "english_title": "Verifiable Environment Factories & RL Training Gyms",
        "discipline": "Verifiable RL Gyms",
        "accent": "purple",
        "cover_motif": "lattice",
        "difficulty": "进阶 → 硬核",
        "deck_track": "synthetic-env-rl-gym",
        "roadmap_id": "rl-post-training-mastery",
    },
    "ai-product-architecture": {
        "id": "curriculum-ai-product-architecture",
        "phase": "phase4",
        "phase_label": "四期",
        "edition_code": "CURRICULUM SERIES · PHASE IV · TRACK XX",
        "english_title": "AI-Native Product Architecture & Commercial Systems",
        "discipline": "AI Product Architecture",
        "accent": "amber",
        "cover_motif": "prism",
        "difficulty": "入门 → 硬核",
        "deck_track": "ai-product-architecture",
        "roadmap_id": None,
    },
}

ALL_MONOGRAPH_IDS = frozenset(
    [s["id"] for s in ORIGINAL_MONOGRAPH_SPECS]
    + [CURRICULUM_BOOK_META[t["series_key"]]["id"] for t in CURRICULUM_TRACKS if t["series_key"] in CURRICULUM_BOOK_META]
)


def _classify_original_article(article: Dict[str, Any]) -> str:
    """将单篇已发布原创长文归入唯一的原创专著（零重复）。"""
    title_raw = article["title"]
    title_lower = title_raw.lower()
    meta_lower = article["meta_haystack"]

    # 1. 显式标题前缀优先（例如【强化学习】全系列直接入 VOL. 01）
    for spec in ORIGINAL_MONOGRAPH_SPECS:
        for prefix in spec.get("prefix_triggers", ()):
            if prefix.lower() in title_lower:
                return spec["id"]

    # 2. 按标题高权重(3x) + 摘要/分类/标签低权重(1x) 打分
    best_id: Optional[str] = None
    best_score = 0
    for spec in ORIGINAL_MONOGRAPH_SPECS:
        title_score = _score_text(title_lower, spec["primary_keywords"], spec["secondary_keywords"]) * 3
        meta_score = _score_text(meta_lower, spec["primary_keywords"], spec["secondary_keywords"])
        total = title_score + meta_score
        if total > best_score:
            best_score = total
            best_id = spec["id"]

    # 达到有效命中阈值归入对应专著；其余工程长文稳妥收录进 VOL. 04 工程合辑
    if best_id is not None and best_score >= 3:
        return best_id
    return "monograph-multimodal-engineering"


def _sort_original_chapters(
    spec: Dict[str, Any],
    items: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """按标题章号 -> 知识先修阶梯 -> 发布时间升序排列原创专著章节。"""
    order_groups: Sequence[Tuple[str, ...]] = spec.get("chapter_order", ())

    def _key(item: Dict[str, Any]) -> Tuple[int, int, int, str, int]:
        title = item["title"]
        explicit_num = _extract_title_chapter_num(title)
        c_rank = _concept_order_rank(title.lower(), item["summary"].lower(), order_groups)

        # VOL. 04 中经典多模态核心论文优先于普通工程合辑
        if spec["id"] == "monograph-multimodal-engineering":
            is_core_mm = 0 if c_rank < len(order_groups) else 1
            return (is_core_mm, c_rank, explicit_num if explicit_num is not None else 999, _sort_ts(item["published_at"]), item["id"])

        # 若标题显式带章节序号（如【强化学习】1、第2章），优先按序号排列；否则按先修概念阶梯 + 时间升序
        if explicit_num is not None:
            return (0, explicit_num, c_rank, _sort_ts(item["published_at"]), item["id"])
        return (1, c_rank, 999, _sort_ts(item["published_at"]), item["id"])

    return sorted(items, key=_key)


async def _load_bookshelf_payload(db: AsyncSession) -> Dict[str, Any]:
    """纯标量只读 SQL 聚合 9 部数字技术专著（4 原创专著 + 5 AI 教学专栏，零正文大字段、零 PII）。"""

    # 1. 已发布原创文章（纯标量元数据 + SQL 侧正文长度计算，严禁读取 content_md 文本）
    art_len_main = func.length(func.coalesce(Article.content_md, ""))
    art_len_body = func.length(func.coalesce(ArticleBody.content_md, ""))
    art_char_len = case((art_len_body > art_len_main, art_len_body), else_=art_len_main).label("char_len")

    art_rows = (
        await db.execute(
            select(
                Article.id,
                Article.title,
                Article.slug,
                Article.summary,
                Article.category,
                Article.read_time_minutes,
                Article.view_count,
                Article.like_count,
                Article.published_at,
                Article.created_at,
                art_char_len,
            )
            .outerjoin(ArticleBody, ArticleBody.article_id == Article.id)
            .where(Article.status == "published")
            .order_by(Article.published_at.asc(), Article.id.asc())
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

    # 归册到 4 部原创专著
    original_buckets: Dict[str, List[Dict[str, Any]]] = {s["id"]: [] for s in ORIGINAL_MONOGRAPH_SPECS}
    for r in art_rows:
        aid = int(r.id)
        tags = art_tags_map.get(aid, [])
        word_count = _estimate_word_count(r.char_len, r.read_time_minutes)
        read_minutes = _estimate_read_minutes(word_count, r.read_time_minutes)
        title = str(r.title or "").strip()
        summary = str(r.summary or "").strip()
        category = str(r.category or "原创长文").strip()
        published_iso = _iso_or_none(r.published_at or r.created_at)

        item = {
            "id": aid,
            "title": title,
            "slug": r.slug,
            "summary": summary or f"原创技术深度长文 · {category}",
            "category": category,
            "tags": tags[:4],
            "url": f"/articles/{aid}",
            "word_count": word_count,
            "read_time_minutes": read_minutes,
            "view_count": int(r.view_count or 0),
            "like_count": int(r.like_count or 0),
            "published_at": published_iso,
            "meta_haystack": f"{summary} {category} {' '.join(tags)}".lower(),
        }
        target_id = _classify_original_article(item)
        original_buckets[target_id].append(item)

    # 2. 已发布 AI 教学专栏（纯标量元数据 + SQL 侧正文长度计算，严格 status == 'published'）
    curriculum_keys = [t["series_key"] for t in CURRICULUM_TRACKS]
    hot_len_main = func.length(func.coalesce(HotTopic.analysis_md, ""))
    hot_len_body = func.length(func.coalesce(HotTopicBody.analysis_md, ""))
    hot_char_len = case((hot_len_body > hot_len_main, hot_len_body), else_=hot_len_main).label("char_len")

    hot_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.title,
                HotTopic.slug,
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
                hot_char_len,
            )
            .outerjoin(HotTopicBody, HotTopicBody.topic_id == HotTopic.id)
            .where(
                HotTopic.status == "published",
                HotTopic.series_key.in_(curriculum_keys),
            )
            .order_by(HotTopic.lesson_order.asc(), HotTopic.review_score.desc(), HotTopic.id.desc())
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

    # 每个专栏按 lesson_index 去重（同讲多条时保留 review_score/id 最高的一条）
    curriculum_by_series: Dict[str, Dict[int, Dict[str, Any]]] = {k: {} for k in curriculum_keys}
    curriculum_unindexed: Dict[str, List[Dict[str, Any]]] = {k: [] for k in curriculum_keys}

    for r in hot_rows:
        s_key = str(r.series_key or "").strip()
        if s_key not in curriculum_by_series:
            continue
        hid = int(r.id)
        tags = hot_tags_map.get(hid, [])
        word_count = _estimate_word_count(r.char_len)
        read_minutes = _estimate_read_minutes(word_count)
        r_score = int(r.review_score) if r.review_score is not None else None
        lesson_idx = int(r.lesson_order) if r.lesson_order is not None and int(r.lesson_order) > 0 else None

        row_dict = {
            "id": hid,
            "title": str(r.title or "").strip(),
            "slug": r.slug,
            "summary": str(r.summary or "").strip(),
            "category": str(r.primary_category or "AI前沿").strip(),
            "topic_tag": r.topic_tag,
            "tags": tags[:4],
            "url": f"/hotspots/{hid}",
            "word_count": word_count,
            "read_time_minutes": read_minutes,
            "difficulty_level": r.difficulty_level or "intermediate",
            "review_score": r_score,
            "series_key": s_key,
            "lesson_index": lesson_idx,
            "published_at": _iso_or_none(r.published_at or r.topic_date),
        }

        if lesson_idx is not None:
            prev = curriculum_by_series[s_key].get(lesson_idx)
            if prev is None or (row_dict["review_score"] or 0) > (prev["review_score"] or 0) or (
                (row_dict["review_score"] or 0) == (prev["review_score"] or 0) and row_dict["id"] > prev["id"]
            ):
                curriculum_by_series[s_key][lesson_idx] = row_dict
        else:
            curriculum_unindexed[s_key].append(row_dict)

    # 3. 拼装动态数字技术专著书架（4 原创 + 一期常驻 5 专栏 + 二~四期已发布自动上架 + 筹备预告书单）
    monographs: List[Dict[str, Any]] = []
    upcoming_monographs: List[Dict[str, Any]] = []

    # 3a. 4 部站长原创硬核专著
    for spec in ORIGINAL_MONOGRAPH_SPECS:
        sorted_items = _sort_original_chapters(spec, original_buckets[spec["id"]])
        chapters: List[Dict[str, Any]] = []
        for idx, item in enumerate(sorted_items, start=1):
            chapters.append(
                {
                    "chapter_id": f"article:{item['id']}",
                    "entity_id": item["id"],
                    "kind": "article",
                    "chapter_number": idx,
                    "lesson_index": idx,
                    "title": item["title"],
                    "slug": item["slug"],
                    "summary": item["summary"],
                    "url": item["url"],
                    "category": item["category"],
                    "tags": item["tags"],
                    "word_count": item["word_count"],
                    "read_time_minutes": item["read_time_minutes"],
                    "difficulty_level": "intermediate",
                    "review_score": None,
                    "view_count": item["view_count"],
                    "like_count": item["like_count"],
                    "series_key": None,
                    "progress_key": f"article:{item['id']}",
                    "published_at": item["published_at"],
                }
            )

        total_words = sum(c["word_count"] for c in chapters)
        total_minutes = sum(c["read_time_minutes"] for c in chapters)
        monographs.append(
            {
                "id": spec["id"],
                "volume_number": spec["volume_number"],
                "volume_code": spec["volume_code"],
                "edition_code": spec["edition_code"],
                "kind": "original",
                "series_key": None,
                "title": spec["title"],
                "english_title": spec["english_title"],
                "subtitle": spec["subtitle"],
                "description": spec["description"],
                "discipline": spec["discipline"],
                "accent": spec["accent"],
                "cover_motif": spec["cover_motif"],
                "difficulty": spec["difficulty"],
                "deck_track": spec["deck_track"],
                "roadmap_id": spec["roadmap_id"],
                "chapter_count": len(chapters),
                "planned_chapters": len(chapters),
                "total_words": total_words,
                "total_words_label": _format_words_label(total_words),
                "total_read_minutes": total_minutes,
                "total_estimated_hours": round(total_minutes / 60.0, 1),
                "avg_review_score": None,
                "chapters": chapters,
            }
        )

    # 3b. 一至四期 20 部系统化 AI 前沿教学专栏（一期常驻 VOL. 05~09；二~四期已发布 > 0 自动入主书架 VOL. 10+，未发布入 upcoming_monographs）
    next_dynamic_vol = 10
    upcoming_seq = 0
    for track in CURRICULUM_TRACKS:
        s_key = track["series_key"]
        meta = CURRICULUM_BOOK_META.get(s_key)
        if not meta:
            continue
        track_ref = TRACKS_BY_KEY[s_key]
        phase = str(track.get("phase") or meta.get("phase") or "phase1")
        phase_label = str(track.get("phase_label") or meta.get("phase_label") or "一期")
        lesson_goals = {int(l["lesson_order"]): l["learning_goal"] for l in track_ref.get("lessons", [])}
        lesson_diffs = {int(l["lesson_order"]): l["difficulty_level"] for l in track_ref.get("lessons", [])}

        indexed_map = curriculum_by_series.get(s_key, {})
        ordered_lessons = [indexed_map[k] for k in sorted(indexed_map.keys())]
        extra_lessons = sorted(
            curriculum_unindexed.get(s_key, []),
            key=lambda x: (_sort_ts(x["published_at"]), x["id"]),
        )
        all_published_lessons = ordered_lessons + extra_lessons

        chapters = []
        scores: List[int] = []
        for idx, item in enumerate(all_published_lessons, start=1):
            l_idx = item["lesson_index"] if item["lesson_index"] is not None else idx
            if item["review_score"] is not None:
                scores.append(item["review_score"])
            chapters.append(
                {
                    "chapter_id": f"hotspot:{item['id']}",
                    "entity_id": item["id"],
                    "kind": "hotspot",
                    "chapter_number": idx,
                    "lesson_index": l_idx,
                    "title": item["title"],
                    "slug": item["slug"],
                    "summary": item["summary"] or lesson_goals.get(l_idx) or f"{track['series_title']} · 第 {l_idx} 讲",
                    "url": item["url"],
                    "category": item["category"],
                    "tags": item["tags"] or [track["topic_tag"]],
                    "word_count": item["word_count"],
                    "read_time_minutes": item["read_time_minutes"],
                    "difficulty_level": item["difficulty_level"] or lesson_diffs.get(l_idx, "intermediate"),
                    "review_score": item["review_score"],
                    "view_count": None,
                    "like_count": None,
                    "series_key": s_key,
                    "progress_key": f"{s_key}:{l_idx}",
                    "published_at": item["published_at"],
                }
            )

        total_words = sum(c["word_count"] for c in chapters)
        total_minutes = sum(c["read_time_minutes"] for c in chapters)

        is_phase1 = phase == "phase1"
        if is_phase1:
            vol_num = int(meta["volume_number"])
            vol_code = str(meta["volume_code"])
        elif len(chapters) > 0:
            vol_num = next_dynamic_vol
            vol_code = f"VOL. {vol_num:02d}"
            next_dynamic_vol += 1
        else:
            upcoming_seq += 1
            vol_num = 100 + upcoming_seq
            vol_code = f"PLAN · {phase_label}"

        book_payload = {
            "id": meta["id"],
            "volume_number": vol_num,
            "volume_code": vol_code,
            "edition_code": meta["edition_code"],
            "kind": "curriculum",
            "phase": phase,
            "phase_label": phase_label,
            "series_key": s_key,
            "title": track["series_title"],
            "english_title": meta["english_title"],
            "subtitle": track["subtitle"],
            "description": track["description"],
            "discipline": meta["discipline"],
            "accent": meta["accent"],
            "cover_motif": meta["cover_motif"],
            "difficulty": meta["difficulty"],
            "deck_track": meta["deck_track"],
            "roadmap_id": meta["roadmap_id"],
            "chapter_count": len(chapters),
            "planned_chapters": int(track["total_lessons"]),
            "total_words": total_words,
            "total_words_label": _format_words_label(total_words),
            "total_read_minutes": total_minutes,
            "total_estimated_hours": round(total_minutes / 60.0, 1),
            "avg_review_score": round(sum(scores) / len(scores), 1) if scores else None,
            "chapters": chapters,
        }

        if is_phase1 or len(chapters) > 0:
            monographs.append(book_payload)
        else:
            upcoming_monographs.append(book_payload)

    monographs.sort(key=lambda m: int(m["volume_number"]))

    total_chapters = sum(int(m["chapter_count"]) for m in monographs)
    total_words_all = sum(int(m["total_words"]) for m in monographs)
    total_minutes_all = sum(int(m["total_read_minutes"]) for m in monographs)
    planned_curriculum_total = sum(int(t["total_lessons"]) for t in CURRICULUM_TRACKS)
    published_curriculum_total = sum(
        int(m["chapter_count"]) for m in monographs if m["kind"] == "curriculum"
    )
    original_articles_total = sum(
        int(m["chapter_count"]) for m in monographs if m["kind"] == "original"
    )

    return {
        "summary": {
            "total_monographs": len(monographs),
            "original_monographs": sum(1 for m in monographs if m["kind"] == "original"),
            "curriculum_monographs": sum(1 for m in monographs if m["kind"] == "curriculum"),
            "total_curriculum_tracks": len(CURRICULUM_TRACKS),
            "total_planned_lessons": planned_curriculum_total,
            "upcoming_count": len(upcoming_monographs),
            "total_chapters": total_chapters,
            "original_chapter_count": original_articles_total,
            "curriculum_published_count": published_curriculum_total,
            "curriculum_planned_count": planned_curriculum_total,
            "total_words": total_words_all,
            "total_words_label": _format_words_label(total_words_all),
            "total_read_minutes": total_minutes_all,
            "total_estimated_hours": round(total_minutes_all / 60.0, 1),
        },
        "monographs": monographs,
        "upcoming_monographs": upcoming_monographs,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/bookshelf")
async def get_collections_bookshelf(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """获取 9 部数字技术专著与 AI 体系化专栏书架（纯标量只读 SQL，LocalVersionedBytesCache + Weak ETag/304）。"""
    hit = await cache_get_bytes(COLLECTIONS_BOOKSHELF_CACHE_KEY)
    if hit is not None:
        return _build_public_collections_response(request, hit[0], hit[1])

    payload = await _load_bookshelf_payload(db)
    raw_bytes, etag = await cache_set_bytes(
        COLLECTIONS_BOOKSHELF_CACHE_KEY,
        payload,
        ttl=COLLECTIONS_CACHE_TTL,
    )
    return _build_public_collections_response(request, raw_bytes, etag)


@router.get("/bookshelf/{monograph_id}")
async def get_monograph_detail(
    monograph_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """按专著 ID 获取单部数字专著详情与完整目录（LocalVersionedBytesCache + Weak ETag/304，404 不缓存）。"""
    if monograph_id not in ALL_MONOGRAPH_IDS:
        raise HTTPException(status_code=404, detail="未找到对应的数字专著")

    cache_key = f"collections:v1:monograph:{monograph_id}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return _build_public_collections_response(request, hit[0], hit[1])

    full_payload = await _get_or_load_bookshelf_payload(db)
    all_books = list(full_payload.get("monographs") or []) + list(full_payload.get("upcoming_monographs") or [])
    monograph = next((m for m in all_books if m["id"] == monograph_id), None)
    if monograph is None:
        raise HTTPException(status_code=404, detail="未找到对应的数字专著")

    single_payload = {
        "monograph": monograph,
        "summary": full_payload["summary"],
        "generated_at": full_payload["generated_at"],
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, single_payload, ttl=COLLECTIONS_CACHE_TTL)
    return _build_public_collections_response(request, raw_bytes, etag)


# ---------------------------------------------------------------------------
# Wave 11: 全书精华教学大纲（Executive Syllabus：30s 核心结论 + 费曼自测思考题）
# ---------------------------------------------------------------------------

_WHITESPACE_RE = re.compile(r"\s+")
_LEADING_BULLET_RE = re.compile(r"^(?:[-*•·]+|\d+[.)、])\s*")
_TITLE_PREFIX_RE = re.compile(
    r"^(?:【[^】]+】\s*(?:第?\s*\d{1,2}\s*[章讲节篇课.、:：\-\s]*)?|第\s*\d{1,2}\s*[章讲节篇课]\s*[:：\-—\s]*)"
)


def _clean_syllabus_text(value: Any, max_len: int = 280) -> str:
    """清理空白、Markdown 粗体/列表符并安全截断。"""
    text = str(value or "").replace("**", "").replace("__", "").strip()
    text = _WHITESPACE_RE.sub(" ", text)
    text = _LEADING_BULLET_RE.sub("", text).strip()
    if not text:
        return ""
    if len(text) <= max_len:
        return text
    return text[: max_len - 1].rstrip("，,、;；:： ") + "…"


def _strip_chapter_prefix(title: str) -> str:
    cleaned = _TITLE_PREFIX_RE.sub("", str(title or "").strip()).strip()
    return cleaned or str(title or "").strip()


def _split_executive_insights(summary: str, limit: int = 4) -> List[str]:
    """将一段 30s 导读摘要拆解为高密度可执行要点。"""
    cleaned = _clean_syllabus_text(summary, 600)
    if not cleaned:
        return []
    parts = [p.strip() for p in re.split(r"[。；;\n]+", cleaned) if p.strip()]
    insights: List[str] = []
    seen: Set[str] = set()
    for part in parts:
        item = _clean_syllabus_text(part, 220)
        if len(item) >= 8 and item not in seen:
            seen.add(item)
            insights.append(item)
            if len(insights) >= limit:
                break
    if not insights:
        insights.append(_clean_syllabus_text(cleaned, 220))
    return insights


def _parse_adopted_ai_intro(raw: Optional[str], adopted: bool) -> Tuple[str, List[str]]:
    """严格遵循红线：仅当 ai_intro_adopted=True 时解析 Article.ai_intro，未采纳绝不泄出。"""
    if not adopted or not raw:
        return "", []
    try:
        parsed = json.loads(raw)
    except Exception:
        return "", []
    if not isinstance(parsed, dict):
        return "", []

    intro_summary = _clean_syllabus_text(parsed.get("summary") or "", 600)
    raw_qs = parsed.get("questions")
    questions: List[str] = []
    if isinstance(raw_qs, list):
        seen: Set[str] = set()
        for q in raw_qs:
            if isinstance(q, dict):
                q_text = _clean_syllabus_text(q.get("question") or q.get("text") or "", 200)
            elif isinstance(q, str):
                q_text = _clean_syllabus_text(q, 200)
            else:
                continue
            if len(q_text) >= 6 and q_text not in seen:
                seen.add(q_text)
                questions.append(q_text)
                if len(questions) >= 4:
                    break
    return intro_summary, questions


def _extract_curriculum_key_points(
    raw: Any,
    *,
    points_limit: int = 5,
    questions_limit: int = 4,
) -> Tuple[List[str], List[str], List[str]]:
    """安全提取 HotTopic.key_points_json 中的 points、显式 questions 与补充标签（忽略内部流水线键）。"""
    if raw is None:
        return [], [], []
    obj = raw
    if isinstance(raw, str):
        try:
            obj = json.loads(raw)
        except Exception:
            text = _clean_syllabus_text(raw, 220)
            return ([text] if text else []), [], []

    point_candidates: List[Any] = []
    question_candidates: List[Any] = []
    tag_candidates: List[Any] = []

    if isinstance(obj, list):
        point_candidates = obj
    elif isinstance(obj, dict):
        for key in ("points", "key_points", "items", "highlights", "takeaways"):
            val = obj.get(key)
            if isinstance(val, list):
                point_candidates = val
                break
        for q_key in ("feynman_questions", "questions"):
            q_val = obj.get(q_key)
            if isinstance(q_val, list):
                question_candidates = q_val
                break
        for t_key in ("tags", "keywords"):
            t_val = obj.get(t_key)
            if isinstance(t_val, list):
                tag_candidates.extend(t_val)

    points: List[str] = []
    seen_pts: Set[str] = set()
    for item in point_candidates:
        if isinstance(item, dict):
            text = _clean_syllabus_text(
                item.get("text") or item.get("title") or item.get("point") or "", 240
            )
        elif isinstance(item, (str, int, float)):
            text = _clean_syllabus_text(item, 240)
        else:
            continue
        if len(text) >= 4 and text not in seen_pts:
            seen_pts.add(text)
            points.append(text)
            if len(points) >= points_limit:
                break

    questions: List[str] = []
    seen_qs: Set[str] = set()
    for item in question_candidates:
        if isinstance(item, dict):
            q_text = _clean_syllabus_text(item.get("question") or item.get("text") or "", 200)
        elif isinstance(item, str):
            q_text = _clean_syllabus_text(item, 200)
        else:
            continue
        if len(q_text) >= 6 and q_text not in seen_qs:
            seen_qs.add(q_text)
            questions.append(q_text)
            if len(questions) >= questions_limit:
                break

    extra_tags: List[str] = []
    seen_tags: Set[str] = set()
    for item in tag_candidates:
        if not isinstance(item, str):
            continue
        tag = _clean_syllabus_text(item, 28)
        if tag and len(tag) <= 28 and tag.lower() not in seen_tags:
            seen_tags.add(tag.lower())
            extra_tags.append(tag)
            if len(extra_tags) >= 4:
                break

    return points, questions, extra_tags


def _normalize_syllabus_tags(
    raw_tags: Sequence[str],
    *,
    fallback_category: Optional[str] = None,
    limit: int = 5,
) -> List[str]:
    result: List[str] = []
    seen: Set[str] = set()
    for raw in raw_tags:
        t = _clean_syllabus_text(raw, 28)
        if not t or len(t) > 28:
            continue
        low = t.lower()
        if low not in seen:
            seen.add(low)
            result.append(t)
            if len(result) >= limit:
                return result
    if not result and fallback_category:
        fb = _clean_syllabus_text(fallback_category, 28)
        if fb:
            result.append(fb)
    return result


def _extract_focus_phrase(insight: str, max_len: int = 44) -> str:
    """从一条核心要点中提炼紧凑概念锚点，用于构造自然流畅的费曼叩问。"""
    cleaned = _clean_syllabus_text(insight, 120)
    if not cleaned:
        return ""
    for sep in ("：", ":", "——", "—"):
        idx = cleaned.find(sep)
        if 4 <= idx <= max_len:
            return cleaned[:idx].strip()
    for sep in ("，", ",", "；", ";", "。"):
        idx = cleaned.find(sep)
        if 6 <= idx <= max_len:
            return cleaned[:idx].strip()
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 1].rstrip("，,、 ") + "…"


def _synthesize_feynman_questions(
    *,
    title: str,
    insights: Sequence[str],
    tags: Sequence[str],
    learning_goal: Optional[str] = None,
    limit: int = 3,
) -> List[str]:
    """当章节尚未显式配置费曼思考题时，基于核心要点、标题与技术标签生成高价值自测叩问。"""
    core_title = _strip_chapter_prefix(title)
    short_title = core_title if len(core_title) <= 36 else core_title[:35] + "…"
    focuses: List[str] = []
    seen_focus: Set[str] = set()
    for ins in insights:
        phrase = _extract_focus_phrase(ins)
        if phrase and phrase.lower() not in seen_focus:
            seen_focus.add(phrase.lower())
            focuses.append(phrase)

    questions: List[str] = []
    if focuses:
        questions.append(
            f"不看原文推导，你能否用通俗直觉与核心公式向初学者讲清「{focuses[0]}」的底层机制与成立前提？"
        )
    elif learning_goal:
        goal_focus = _extract_focus_phrase(learning_goal, 48)
        questions.append(
            f"合上讲义后，你能否围绕「{goal_focus}」手算或口述一个完整闭环来验证自己真正理解了本章？"
        )
    else:
        questions.append(
            f"不看原文，你能否用自己的话在 3 分钟内讲清「{short_title}」试图解决的核心问题与关键推导？"
        )

    if len(focuses) >= 2:
        questions.append(
            f"在「{short_title}」中，「{focuses[1]}」解决了什么关键瓶颈？若移除这一设计会出现什么失效模式？"
        )
    elif len(tags) >= 2:
        tag_pair = " / ".join(tags[:3])
        questions.append(
            f"请对比说明本章核心概念（{tag_pair}）之间的演进关系、取舍权衡与工程适用边界。"
        )
    else:
        questions.append(
            f"若将「{short_title}」迁移到真实工程或极端边界条件下，最容易踩坑的假设是什么？该如何验证？"
        )

    if len(focuses) >= 3 and limit >= 3:
        questions.append(
            f"结合实战场景，当围绕「{focuses[2]}」做系统选型或调参时，你会如何量化评估其收益与代价？"
        )

    return questions[:limit]


async def _load_monograph_syllabus_payload(
    db: AsyncSession,
    monograph_id: str,
) -> Optional[Dict[str, Any]]:
    """纯标量只读 SQL 聚合单部专著全书精华教学大纲（Executive Syllabus，零正文大字段、零 PII）。"""
    full_payload = await _get_or_load_bookshelf_payload(db)
    all_books = list(full_payload.get("monographs") or []) + list(full_payload.get("upcoming_monographs") or [])
    monograph = next((m for m in all_books if m["id"] == monograph_id), None)
    if monograph is None:
        return None

    raw_chapters: List[Dict[str, Any]] = list(monograph.get("chapters") or [])
    entity_ids = [int(ch["entity_id"]) for ch in raw_chapters]

    article_intro_map: Dict[int, Tuple[Optional[str], bool]] = {}
    hotspot_kp_map: Dict[int, Any] = {}
    lesson_goals_map: Dict[int, str] = {}

    if monograph["kind"] == "original" and entity_ids:
        # 纯标量列投影：严禁读取 Article.content_md / content_html / toc_html，严格 published-only
        a_rows = (
            await db.execute(
                select(Article.id, Article.ai_intro, Article.ai_intro_adopted).where(
                    Article.id.in_(entity_ids),
                    Article.status == "published",
                )
            )
        ).all()
        for aid, ai_intro, adopted in a_rows:
            article_intro_map[int(aid)] = (ai_intro, bool(adopted))

    elif monograph["kind"] == "curriculum":
        s_key = monograph.get("series_key")
        if s_key and s_key in TRACKS_BY_KEY:
            for lesson in TRACKS_BY_KEY[s_key].get("lessons", []):
                lesson_goals_map[int(lesson["lesson_order"])] = str(lesson.get("learning_goal") or "").strip()

        if entity_ids:
            # 纯标量列投影：严禁读取 HotTopic.analysis_md，严格 published-only
            h_rows = (
                await db.execute(
                    select(HotTopic.id, HotTopic.key_points_json).where(
                        HotTopic.id.in_(entity_ids),
                        HotTopic.status == "published",
                    )
                )
            ).all()
            for hid, kp_json in h_rows:
                hotspot_kp_map[int(hid)] = kp_json

    syllabus_chapters: List[Dict[str, Any]] = []
    tag_counter: Counter[str] = Counter()
    tag_canonical: Dict[str, str] = {}
    enriched_chapters = 0
    total_insights = 0
    total_feynman_questions = 0

    for ch in raw_chapters:
        eid = int(ch["entity_id"])
        base_summary = _clean_syllabus_text(ch.get("summary") or "", 420)
        raw_tags = list(ch.get("tags") or [])
        learning_goal: Optional[str] = None

        if ch["kind"] == "article":
            ai_intro_raw, adopted = article_intro_map.get(eid, (None, False))
            adopted_summary, adopted_questions = _parse_adopted_ai_intro(ai_intro_raw, adopted)

            if adopted_summary:
                executive_summary = adopted_summary
                key_insights = _split_executive_insights(adopted_summary, limit=4)
                intro_source = "ai_intro"
            else:
                executive_summary = base_summary or f"原创技术深度长文 · {ch['category']}"
                key_insights = _split_executive_insights(executive_summary, limit=3)
                intro_source = "summary"

            norm_tags = _normalize_syllabus_tags(raw_tags, fallback_category=ch.get("category"))
            if adopted_questions:
                feynman_questions = adopted_questions
                questions_source = "ai_intro"
            else:
                feynman_questions = _synthesize_feynman_questions(
                    title=ch["title"],
                    insights=key_insights,
                    tags=norm_tags,
                    limit=2,
                )
                questions_source = "generated"

            if intro_source == "ai_intro" or questions_source == "ai_intro":
                enriched_chapters += 1

        else:
            lesson_idx = int(ch.get("lesson_index") or ch.get("chapter_number") or 0)
            learning_goal = lesson_goals_map.get(lesson_idx) or None
            kp_points, kp_questions, kp_tags = _extract_curriculum_key_points(
                hotspot_kp_map.get(eid), points_limit=5, questions_limit=4
            )
            norm_tags = _normalize_syllabus_tags(
                raw_tags + kp_tags,
                fallback_category=ch.get("category"),
            )

            if kp_points:
                executive_summary = base_summary or kp_points[0]
                key_insights = kp_points
                intro_source = "key_points"
                enriched_chapters += 1
            else:
                executive_summary = base_summary or learning_goal or f"{monograph['title']} · 第 {lesson_idx} 讲"
                key_insights = _split_executive_insights(executive_summary, limit=3)
                intro_source = "summary"

            if kp_questions:
                feynman_questions = kp_questions
                questions_source = "key_points"
            else:
                feynman_questions = _synthesize_feynman_questions(
                    title=ch["title"],
                    insights=key_insights,
                    tags=norm_tags,
                    learning_goal=learning_goal,
                    limit=3 if len(key_insights) >= 3 else 2,
                )
                questions_source = "generated"

        for tag in norm_tags:
            low = tag.lower()
            tag_counter[low] += 1
            tag_canonical.setdefault(low, tag)

        total_insights += len(key_insights)
        total_feynman_questions += len(feynman_questions)

        syllabus_chapters.append(
            {
                "chapter_id": ch["chapter_id"],
                "entity_id": eid,
                "kind": ch["kind"],
                "chapter_number": ch["chapter_number"],
                "lesson_index": ch["lesson_index"],
                "title": ch["title"],
                "slug": ch.get("slug"),
                "url": ch["url"],
                "category": ch["category"],
                "tags": norm_tags,
                "word_count": ch["word_count"],
                "word_count_label": _format_words_label(ch["word_count"]),
                "read_time_minutes": ch["read_time_minutes"],
                "difficulty_level": ch["difficulty_level"],
                "review_score": ch.get("review_score"),
                "series_key": ch.get("series_key"),
                "progress_key": ch["progress_key"],
                "published_at": ch.get("published_at"),
                "executive_summary": executive_summary,
                "key_insights": key_insights,
                "feynman_questions": feynman_questions,
                "intro_source": intro_source,
                "questions_source": questions_source,
                "learning_goal": learning_goal,
            }
        )

    top_tags = [tag_canonical[low] for low, _ in tag_counter.most_common(10)]
    monograph_meta = {k: v for k, v in monograph.items() if k != "chapters"}

    return {
        "monograph": monograph_meta,
        "syllabus_stats": {
            "chapter_count": len(syllabus_chapters),
            "planned_chapters": int(monograph["planned_chapters"]),
            "total_words": int(monograph["total_words"]),
            "total_words_label": monograph["total_words_label"],
            "total_read_minutes": int(monograph["total_read_minutes"]),
            "total_estimated_hours": float(monograph["total_estimated_hours"]),
            "enriched_chapters": enriched_chapters,
            "total_insights": total_insights,
            "total_feynman_questions": total_feynman_questions,
            "top_tags": top_tags,
        },
        "chapters": syllabus_chapters,
        "generated_at": full_payload["generated_at"],
    }


@router.get("/bookshelf/{monograph_id}/syllabus")
async def get_monograph_syllabus(
    monograph_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """获取单部数字专著的全书精华教学大纲（Executive Syllabus，LocalVersionedBytesCache + Weak ETag/304，404 不缓存）。"""
    if monograph_id not in ALL_MONOGRAPH_IDS:
        raise HTTPException(status_code=404, detail="未找到对应的数字专著")

    cache_key = f"collections:v1:syllabus:{monograph_id}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return _build_public_collections_response(request, hit[0], hit[1])

    payload = await _load_monograph_syllabus_payload(db, monograph_id)
    if payload is None:
        raise HTTPException(status_code=404, detail="未找到对应的数字专著")

    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=COLLECTIONS_CACHE_TTL)
    return _build_public_collections_response(request, raw_bytes, etag)
