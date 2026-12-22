"""
2026 AI 技术雷达与范式演进编年史 API（GET /api/v1/radar/overview）

核心设计：
1. 纯只读标量 SQL（严禁读取正文大字段 content_md / analysis_md、零 ORM 级联加载、
   严格过滤 status == "published"、零 PII 泄露），单次冷查 < 15ms、热缓存 < 2ms；
2. 120s 进程内字节缓存 + 弱 ETag / 304 Not Modified（build_public_json_response）；
3. 为四大技术象限（architecture / inference / alignment / agents）共 36 个核心技术点
   （Blips）及五大范式演进脉络里程碑实时匹配站内代表性原创文章与高分热点精读计数、
   平均审稿分、近 30 日动量及直达链接，并输出按月聚合的领域研究热度趋势。
"""

from __future__ import annotations

from collections import Counter
from datetime import date, datetime, timedelta, timezone
import re
from typing import Any, Dict, List, Optional, Pattern, Sequence, Tuple

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article, ArticleTag, Tag
from ...models.hot_topic import HotTopic, HotTopicTag

router = APIRouter(prefix="/radar", tags=["Radar"])

# ---------------------------------------------------------------------------
# 四大技术象限与 36 个雷达技术点（Blips，每象限严格 9 项）匹配规则
# primary_keywords 命中权重 3，secondary_keywords 命中权重 1，阈值 >= 3
# ---------------------------------------------------------------------------

QUADRANT_IDS: Tuple[str, ...] = ("architecture", "inference", "alignment", "agents")
RING_IDS: Tuple[str, ...] = ("adopt", "trial", "assess", "hold")

# (id, quadrant, ring, primary_keywords, secondary_keywords)
BLIP_SPECS: Tuple[Tuple[str, str, str, Tuple[str, ...], Tuple[str, ...]], ...] = (
    # ① 架构与基座模型 (architecture)
    (
        "flash-attention",
        "architecture",
        "adopt",
        ("flashattention", "flash-attention", "flash attention", "fa3", "online softmax"),
        ("sram", "io-aware", "注意力内核", "分块注意力"),
    ),
    (
        "gqa-mla",
        "architecture",
        "adopt",
        ("mla", "multi-head latent", "gqa", "grouped-query", "低秩注意力", "低秩联合压缩"),
        ("kv-cache", "kv cache", "decoupled rope", "矩阵吸收"),
    ),
    (
        "sparse-moe",
        "architecture",
        "adopt",
        ("moe", "mixture of experts", "混合专家", "deepseek-v3", "deepseek-v4"),
        ("专家路由", "load balancing", "负载均衡", "sparse"),
    ),
    (
        "sparse-small-moe",
        "architecture",
        "adopt",
        ("qwen4-35b", "gemma-4", "gemma 4", "35b-a3b", "26b-a4b", "端侧稀疏小 moe", "稀疏小 moe", "小 moe"),
        ("sparse moe", "激活参数", "消费级单卡", "qwen4", "端侧 moe"),
    ),
    (
        "muon-optimizer",
        "architecture",
        "trial",
        ("muon", "newton-schulz", "牛顿-舒尔茨", "正交化优化器"),
        ("moonlight", "谱归一化", "optimizer", "优化器"),
    ),
    (
        "fp8-mixed-precision",
        "architecture",
        "trial",
        ("fp8", "fp4", "混合精度训练", "低精度训练"),
        ("quantization", "量化训练", "bfloat16", "微缩放", "mxfp"),
    ),
    (
        "test-time-lora",
        "architecture",
        "assess",
        ("test-time training", "test-time lora", "快权重", "fast weight", "titans", "engram"),
        ("ttt", "测试时训练", "神经记忆", "lora"),
    ),
    (
        "ssm-hybrid",
        "architecture",
        "assess",
        ("mamba", "状态空间模型", "线性注意力", "linear attention", "rwkv", "gated deltanet"),
        ("ssm", "hybrid attention", "长序列", "亚二次"),
    ),
    (
        "unpruned-prompt-stuffing",
        "architecture",
        "hold",
        ("lost in the middle", "长上下文", "context rot", "prompt 压缩", "提示词压缩"),
        ("long context", "上下文窗口", "context window", "attention sink"),
    ),
    # ② 推理与系统基础设施 (inference)
    (
        "continuous-batching-chunked-prefill",
        "inference",
        "adopt",
        ("continuous batching", "chunked prefill", "vllm", "pagedattention", "连续批处理", "分块预填充"),
        ("ttft", "tpot", "推理引擎", "调度"),
    ),
    (
        "sqlite-wal-fts5",
        "inference",
        "adopt",
        ("sqlite", "fts5", "bm25", "wal 模式", "倒排索引"),
        ("全文本检索", "单机数据库", "轻量索引"),
    ),
    (
        "speculative-decoding",
        "inference",
        "adopt",
        ("speculative decoding", "投机采样", "投机解码", "multi-token prediction", "mtp", "eagle"),
        ("medusa", "草稿模型", "decode 加速", "解码加速"),
    ),
    (
        "pd-disaggregation",
        "inference",
        "trial",
        ("pd分离", "prefill-decode", "disaggregated", "mooncake", "预填充解码分离"),
        ("kv传输", "rdma", "nvlink", "异构推理"),
    ),
    (
        "kv-cache-quant-prefix",
        "inference",
        "trial",
        ("radixattention", "sglang", "prefix caching", "前缀缓存", "kv-cache 压缩", "kv 量化"),
        ("kv-cache", "kv cache", "缓存复用"),
    ),
    (
        "triton-kernel-codegen",
        "inference",
        "trial",
        ("triton", "tilelang", "flashmla", "cuda 算子", "算子融合"),
        ("cuda", "kernel", "gpu 内核", "ptx"),
    ),
    (
        "nvfp4-microscaling",
        "inference",
        "trial",
        ("nvfp4", "mxfp4", "microscaling", "微缩放", "fp4 tensor core", "原生 fp4"),
        ("fp4", "blackwell", "b200", "低比特推理", "低精度推理"),
    ),
    (
        "edge-npu-gguf",
        "inference",
        "assess",
        ("bitnet", "1.58-bit", "gguf", "llama.cpp", "端侧推理", "on-device"),
        ("npu", "edge ai", "本地部署", "低比特"),
    ),
    (
        "dense-vector-db-bloat",
        "inference",
        "hold",
        ("向量数据库", "vector database", "稠密检索", "milvus", "qdrant", "faiss"),
        ("embedding", "向量库", "ann 检索", "hnsw"),
    ),
    # ③ 强化学习与后训练对齐 (alignment)
    (
        "grpo-rlvr",
        "alignment",
        "adopt",
        ("grpo", "rlvr", "deepseek-r1", "可验证奖励", "组内相对优势"),
        ("强化学习", "后训练", "post-training", "reasoning rl"),
    ),
    (
        "dpo-simpo",
        "alignment",
        "adopt",
        ("dpo", "simpo", "偏好对齐", "direct preference", "kto"),
        ("rlhf", "对齐", "preference", "偏好优化"),
    ),
    (
        "synthetic-distillation",
        "alignment",
        "adopt",
        ("思维链蒸馏", "distillation", "知识蒸馏", "合成数据", "synthetic data"),
        ("cot", "蒸馏", "reasoning trace", "数据飞轮"),
    ),
    (
        "reasoning-effort-tiers",
        "alignment",
        "adopt",
        ("reasoning effort", "reasoning_effort", "慢思考预算", "可调推理预算", "思考预算", "adaptive thinking"),
        ("gpt-6", "claude 5.6", "gemini 4", "thinking budget", "帕累托路由", "慢思考"),
    ),
    (
        "process-reward-models",
        "alignment",
        "trial",
        ("prm", "process reward", "过程奖励", "mcts", "best-of-n"),
        ("verifier", "验证器", "树搜索", "步级打分"),
    ),
    (
        "test-time-compute-scaling",
        "alignment",
        "trial",
        ("test-time compute", "test-time scaling", "推理时扩展", "测试时计算", "thinking budget"),
        ("o1", "o3", "慢思考", "深度思考"),
    ),
    (
        "critic-free-long-cot-rl",
        "alignment",
        "assess",
        ("dapo", "dr.grpo", "vapo", "reinforce++", "长思维链", "熵坍缩"),
        ("clip-higher", "critic-free", "无 critic", "长度归一化"),
    ),
    (
        "self-play-verifiable-env",
        "alignment",
        "assess",
        ("swe-bench", "agentic rl", "自博弈", "self-play", "代码沙箱 rl"),
        ("verifiable", "终端环境", "docker 沙箱", "多轮 rl"),
    ),
    (
        "unconstrained-rm-hacking",
        "alignment",
        "hold",
        ("reward hacking", "奖励黑客", "sycophancy", "谄媚", "奖励模型过优化"),
        ("reward model", "ppo", "kl 散度", "对齐税"),
    ),
    # ④ 智能体与具身多模态 (agents)
    (
        "mcp-tool-protocol",
        "agents",
        "adopt",
        ("mcp", "model context protocol", "只读沙箱", "function calling", "工具调用"),
        ("sandbox", "工具协议", "权限边界", "claude agent"),
    ),
    (
        "structured-agent-harness",
        "agents",
        "adopt",
        ("langgraph", "agent harness", "状态机", "工作流编排", "agentic workflow"),
        ("harness", "dag", "编排", "护栏", "guardrail"),
    ),
    (
        "agentic-sag2",
        "agents",
        "trial",
        ("sag2", "agentic-sag2", "超图检索", "hypergraph", "零向量"),
        ("graphrag", "agentic rag", "多跳检索", "rag"),
    ),
    (
        "vla-action-chunking",
        "agents",
        "trial",
        ("vla", "vision-language-action", "动作分块", "action chunk", "具身智能", "diffusion policy"),
        ("embodied", "机器人", "robot", "pi0", "灵巧操作"),
    ),
    (
        "computer-use-gui-agent",
        "agents",
        "trial",
        ("computer use", "computer-use", "gui agent", "osworld", "桌面智能体", "浏览器智能体"),
        ("browser use", "playwright", "无障碍树", "桌面操作"),
    ),
    (
        "autonomous-swe-agents",
        "agents",
        "trial",
        ("swe-agent", "swe agent", "terminal-bench", "coding agent", "worktree", "长程自治", "自治 swe"),
        ("swe-bench", "沙箱工作树", "软件工程自动化", "后台沙箱", "代码智能体"),
    ),
    (
        "diffusion-world-models",
        "agents",
        "assess",
        ("world model", "世界模型", "cosmos", "视频仿真", "物理世界模型"),
        ("diffusion", "video generation", "sora", "veo", "物理引擎"),
    ),
    (
        "native-omni-multimodal",
        "agents",
        "assess",
        ("omni", "原生多模态", "unified multimodal", "paddleocr", "多模态理解"),
        ("multimodal", "vlm", "vision-language", "asr", "ocr"),
    ),
    (
        "unconstrained-multi-agent-chat",
        "agents",
        "hold",
        ("multi-agent", "多智能体", "agent swarm", "多 agent", "角色扮演"),
        ("协作通信", "幻觉放大", "autogen", "crewai"),
    ),
)

# 五大范式演进脉络关键节点关键词映射（用于给前端演进河直连站内文章/热点）
MILESTONE_SPECS: Dict[str, Tuple[Tuple[str, ...], Tuple[str, ...]]] = {
    # Track 1: Optimizers
    "opt-sgd": (("sgd", "momentum", "随机梯度下降"), ("优化器", "梯度")),
    "opt-adamw": (("adamw", "adam", "权重衰减"), ("优化器", "二阶矩")),
    "opt-zero": (("zero", "fsdp", "8-bit adam", "deepspeed"), ("分布式训练", "显存优化")),
    "opt-muon": (("muon", "newton-schulz", "正交化优化器"), ("moonlight", "谱归一化")),
    # Track 2: RL & Alignment
    "rl-bellman": (("bellman", "贝尔曼", "td learning", "q-learning", "马尔可夫"), ("强化学习", "mdp")),
    "rl-ppo": (("ppo", "reinforce", "actor-critic", "策略梯度"), ("强化学习", "rlhf")),
    "rl-dpo": (("dpo", "simpo", "偏好对齐", "direct preference"), ("rlhf", "对齐")),
    "rl-grpo": (("grpo", "rlvr", "deepseek-r1", "dapo", "dr.grpo"), ("可验证奖励", "后训练")),
    # Track 3: Attention & Memory
    "attn-naive": (("transformer", "self-attention", "attention is all", "自注意力"), ("注意力机制", "rope")),
    "attn-flash": (("flashattention", "flash-attention", "flash attention", "fa3"), ("online softmax", "sram")),
    "attn-gqa": (("gqa", "mqa", "grouped-query", "kv-cache"), ("注意力", "显存")),
    "attn-mla": (("mla", "multi-head latent", "低秩注意力", "deepseek-v2", "deepseek-v3"), ("矩阵吸收", "kv-cache")),
    "attn-ttt": (("test-time", "engram", "titans", "快权重", "mamba"), ("记忆", "线性注意力")),
    # Track 4: Retrieval & Agents
    "ret-bm25": (("bm25", "fts5", "倒排索引", "词法检索"), ("sqlite", "搜索引擎")),
    "ret-dense": (("rag", "向量检索", "embedding", "稠密检索"), ("向量库", "召回")),
    "ret-graph": (("graphrag", "知识图谱", "knowledge graph", "图检索"), ("rag", "多跳")),
    "ret-sag2": (("sag2", "agentic-sag2", "超图检索", "零向量"), ("bm25", "mcp", "langgraph")),
    # Track 5: Inference & Embodied
    "inf-static": (("batching", "推理延迟", "roofline", "算术强度"), ("推理", "显存带宽")),
    "inf-paged": (("pagedattention", "continuous batching", "vllm", "连续批处理"), ("推理引擎", "吞吐")),
    "inf-pd": (("chunked prefill", "pd分离", "prefill-decode", "sglang", "mooncake"), ("speculative", "投机采样")),
    "inf-vla": (("vla", "具身智能", "action chunk", "embodied", "diffusion policy"), ("机器人", "robot")),
    "inf-world": (("world model", "世界模型", "物理仿真", "cosmos"), ("diffusion", "多模态")),
}

# 用于按月聚合的象限分类关键词（覆盖一至四期全部 20 条教学专栏 key）
_SERIES_TO_QUADRANT: Dict[str, str] = {
    # Phase 1 (5)
    "embodied-zero-to-vla": "agents",
    "agent-engineering": "agents",
    "llm-arch-inference": "inference",
    "rl-post-training": "alignment",
    "multimodal-world-models": "agents",
    # Phase 2-4: inference (3)
    "gpu-kernel-triton": "inference",
    "distributed-train-infra": "inference",
    "edge-ondevice-ai": "inference",
    # Phase 2-4: architecture (3)
    "pretrain-data-scaling": "architecture",
    "mech-interpretability": "architecture",
    "ai-for-science-math": "architecture",
    # Phase 2-4: alignment (3)
    "ai-safety-alignment": "alignment",
    "ml-eval-benchmarks": "alignment",
    "synthetic-env-rl-gym": "alignment",
    # Phase 2-4: agents (6)
    "rag-retrieval-systems": "agents",
    "coding-agent-systems": "agents",
    "multi-agent-simulation": "agents",
    "multimodal-app-engineering": "agents",
    "autonomous-swe-devops": "agents",
    "ai-product-architecture": "agents",
}

_QUADRANT_CLASSIFY_RULES: Tuple[Tuple[str, Tuple[str, ...]], ...] = (
    (
        "alignment",
        (
            "rl",
            "grpo",
            "dpo",
            "ppo",
            "rlhf",
            "rlvr",
            "dapo",
            "强化学习",
            "后训练",
            "对齐",
            "微调",
            "奖励",
            "蒸馏",
            "思维链",
            "推理扩展",
        ),
    ),
    (
        "inference",
        (
            "推理",
            "部署",
            "vllm",
            "sglang",
            "cuda",
            "triton",
            "kv-cache",
            "kv cache",
            "基础设施",
            "infra",
            "系统",
            "batching",
            "prefill",
            "sqlite",
            "优化引擎",
            "量化",
            "算子",
            "gpu",
        ),
    ),
    (
        "agents",
        (
            "agent",
            "智能体",
            "具身",
            "vla",
            "embodied",
            "robot",
            "机器人",
            "多模态",
            "multimodal",
            "世界模型",
            "world model",
            "rag",
            "sag2",
            "mcp",
            "langgraph",
            "gui",
            "应用",
            "工作流",
        ),
    ),
    (
        "architecture",
        (
            "架构",
            "模型",
            "transformer",
            "attention",
            "mla",
            "moe",
            "mamba",
            "ssm",
            "muon",
            "fp8",
            "预训练",
            "基座",
            "算法",
            "论文",
            "llm",
        ),
    ),
)


def _iso_or_none(value: Any) -> Optional[str]:
    if value is None:
        return None
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    return str(value)


def _to_date(value: Any) -> Optional[date]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    s = str(value).strip()
    if len(s) >= 10:
        try:
            return date.fromisoformat(s[:10])
        except ValueError:
            return None
    return None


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


def _classify_quadrant(
    haystack: str,
    series_key: Optional[str] = None,
    primary_category: Optional[str] = None,
    topic_tag: Optional[str] = None,
) -> str:
    if series_key and series_key in _SERIES_TO_QUADRANT:
        return _SERIES_TO_QUADRANT[series_key]

    cat_text = f"{primary_category or ''} {topic_tag or ''}".lower()
    if "基础设施" in cat_text or "infra" in cat_text or "推理与部署" in cat_text:
        return "inference"
    if "强化" in cat_text or "训练与微调" in cat_text or "对齐" in cat_text:
        return "alignment"
    if "agent" in cat_text or "智能体" in cat_text or "具身" in cat_text or "多模态" in cat_text or "应用" in cat_text:
        return "agents"

    best_q = "architecture"
    best_hits = 0
    for q_id, kws in _QUADRANT_CLASSIFY_RULES:
        hits = sum(1 for kw in kws if _kw_in_haystack(kw, haystack))
        if hits > best_hits:
            best_hits = hits
            best_q = q_id
    return best_q


async def _load_radar_overview_payload(db: AsyncSession, months: int = 12) -> Dict[str, Any]:
    """纯标量 SQL 构建 2026 AI 技术雷达全景与范式演进实证数据包（严禁读正文 blob）。"""
    today = datetime.now(timezone.utc).date()
    d30 = today - timedelta(days=30)
    d60 = today - timedelta(days=60)

    # 1. 全部已发布原创文章（仅标量元数据列，零正文读取）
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

    # 2. 全部已发布热点精读（仅标量元数据列，零 analysis_md 读取）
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
                HotTopic.topic_date.desc(),
                HotTopic.review_score.desc(),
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

    # 3. 预处理轻量文档索引 & 按月聚合 / 象限聚合 / 标签统计
    articles_idx: List[Dict[str, Any]] = []
    hotspots_idx: List[Dict[str, Any]] = []

    monthly_buckets: Dict[str, Dict[str, Any]] = {}
    quadrant_agg: Dict[str, Dict[str, Any]] = {
        q: {"doc_count": 0, "article_count": 0, "hotspot_count": 0, "recent_30d": 0, "score_sum": 0.0, "score_n": 0}
        for q in QUADRANT_IDS
    }
    tag_counter: Counter[str] = Counter()
    recent_30d_total = 0
    total_review_sum = 0.0
    total_review_n = 0

    def _ensure_month(ym: str) -> Dict[str, Any]:
        bucket = monthly_buckets.get(ym)
        if bucket is None:
            bucket = {
                "month": ym,
                "total": 0,
                "architecture": 0,
                "inference": 0,
                "alignment": 0,
                "agents": 0,
                "articles": 0,
                "hotspots": 0,
                "_score_sum": 0.0,
                "_score_n": 0,
            }
            monthly_buckets[ym] = bucket
        return bucket

    for r in art_rows:
        aid = int(r.id)
        tags = art_tags_map.get(aid, [])
        pub_dt = r.published_at or r.created_at
        d = _to_date(pub_dt)
        haystack = " ".join(
            [
                str(r.title or ""),
                str(r.summary or ""),
                str(r.category or ""),
                " ".join(tags),
            ]
        ).lower()
        q_id = _classify_quadrant(haystack, primary_category=r.category)
        qa = quadrant_agg[q_id]
        qa["doc_count"] += 1
        qa["article_count"] += 1
        if d is not None:
            if d >= d30:
                qa["recent_30d"] += 1
                recent_30d_total += 1
            ym = f"{d.year:04d}-{d.month:02d}"
            mb = _ensure_month(ym)
            mb["total"] += 1
            mb["articles"] += 1
            mb[q_id] += 1

        for t in tags:
            if t and len(t) <= 32:
                tag_counter[t] += 1

        articles_idx.append(
            {
                "id": aid,
                "title": r.title,
                "url": f"/articles/{aid}",
                "category": r.category or "原创专栏",
                "view_count": int(r.view_count or 0),
                "like_count": int(r.like_count or 0),
                "published_at": _iso_or_none(pub_dt),
                "date": d,
                "haystack": haystack,
            }
        )

    for r in hot_rows:
        hid = int(r.id)
        tags = hot_tags_map.get(hid, [])
        d = _to_date(r.topic_date or r.published_at)
        r_score = int(r.review_score) if r.review_score is not None else None
        h_score = float(r.heat_score or 0.0)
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
        q_id = _classify_quadrant(
            haystack,
            series_key=r.series_key,
            primary_category=r.primary_category,
            topic_tag=r.topic_tag,
        )
        qa = quadrant_agg[q_id]
        qa["doc_count"] += 1
        qa["hotspot_count"] += 1
        if r_score is not None:
            qa["score_sum"] += r_score
            qa["score_n"] += 1
            total_review_sum += r_score
            total_review_n += 1
        if d is not None:
            if d >= d30:
                qa["recent_30d"] += 1
                recent_30d_total += 1
            ym = f"{d.year:04d}-{d.month:02d}"
            mb = _ensure_month(ym)
            mb["total"] += 1
            mb["hotspots"] += 1
            mb[q_id] += 1
            if r_score is not None:
                mb["_score_sum"] += r_score
                mb["_score_n"] += 1

        if r.topic_tag and r.topic_tag != "未分类":
            tag_counter[str(r.topic_tag).strip()] += 1
        for t in tags:
            if t and len(t) <= 32:
                tag_counter[t] += 1

        hotspots_idx.append(
            {
                "id": hid,
                "title": r.title,
                "url": f"/hotspots/{hid}",
                "category": r.primary_category or "AI模型",
                "topic_tag": r.topic_tag,
                "series_key": r.series_key,
                "series_title": r.series_title,
                "review_score": r_score,
                "heat_score": round(h_score, 1),
                "topic_date": _iso_or_none(r.topic_date),
                "date": d,
                "haystack": haystack,
            }
        )

    # 4. 为 36 个雷达技术点匹配站内原创与高分热点精读
    blips_evidence: Dict[str, Dict[str, Any]] = {}
    ring_counts: Dict[str, int] = {r: 0 for r in RING_IDS}
    quadrant_blip_counts: Dict[str, int] = {q: 0 for q in QUADRANT_IDS}

    for blip_id, quadrant, ring, primary_kws, secondary_kws in BLIP_SPECS:
        ring_counts[ring] += 1
        quadrant_blip_counts[quadrant] += 1

        matched_arts: List[Tuple[int, int, Dict[str, Any]]] = []
        matched_hots: List[Tuple[int, int, float, Dict[str, Any]]] = []
        recent_30d = 0
        prev_30d = 0
        score_sum = 0.0
        score_n = 0

        for a in articles_idx:
            s = _score_haystack(a["haystack"], primary_kws, secondary_kws)
            if s >= 3:
                matched_arts.append((s, a["view_count"], a))
                d = a["date"]
                if d is not None:
                    if d >= d30:
                        recent_30d += 1
                    elif d >= d60:
                        prev_30d += 1

        for h in hotspots_idx:
            s = _score_haystack(h["haystack"], primary_kws, secondary_kws)
            if s >= 3:
                r_sc = h["review_score"]
                matched_hots.append((s, r_sc or 0, h["heat_score"], h))
                if r_sc is not None:
                    score_sum += r_sc
                    score_n += 1
                d = h["date"]
                if d is not None:
                    if d >= d30:
                        recent_30d += 1
                    elif d >= d60:
                        prev_30d += 1

        matched_arts.sort(key=lambda x: (x[0], x[1], x[2]["id"]), reverse=True)
        matched_hots.sort(key=lambda x: (x[0], x[1], x[2], x[3]["id"]), reverse=True)

        if prev_30d > 0:
            momentum_pct: Optional[float] = round(((recent_30d - prev_30d) / prev_30d) * 100.0, 1)
        elif recent_30d > 0:
            momentum_pct = 100.0
        else:
            momentum_pct = 0.0

        blips_evidence[blip_id] = {
            "id": blip_id,
            "quadrant": quadrant,
            "ring": ring,
            "matched_article_count": len(matched_arts),
            "matched_hotspot_count": len(matched_hots),
            "total_evidence_count": len(matched_arts) + len(matched_hots),
            "recent_30d_count": recent_30d,
            "prev_30d_count": prev_30d,
            "momentum_pct": momentum_pct,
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
                for _, _, a in matched_arts[:3]
            ],
            "top_hotspots": [
                {
                    "id": h["id"],
                    "title": h["title"],
                    "url": h["url"],
                    "category": h["category"],
                    "topic_tag": h["topic_tag"],
                    "series_title": h["series_title"],
                    "review_score": h["review_score"],
                    "heat_score": h["heat_score"],
                    "topic_date": h["topic_date"],
                }
                for _, _, _, h in matched_hots[:4]
            ],
        }

    # 5. 为五大范式演进脉络节点匹配代表性站内直达长文
    milestone_links: Dict[str, List[Dict[str, Any]]] = {}
    for ms_id, (p_kws, s_kws) in MILESTONE_SPECS.items():
        candidates: List[Tuple[int, int, Dict[str, Any]]] = []
        for a in articles_idx:
            s = _score_haystack(a["haystack"], p_kws, s_kws)
            if s >= 3:
                candidates.append(
                    (
                        s + 1,  # 原创长文略优先
                        a["view_count"],
                        {
                            "kind": "article",
                            "id": a["id"],
                            "title": a["title"],
                            "url": a["url"],
                            "badge": "原创",
                            "review_score": None,
                        },
                    )
                )
        for h in hotspots_idx:
            s = _score_haystack(h["haystack"], p_kws, s_kws)
            if s >= 3:
                candidates.append(
                    (
                        s,
                        int((h["review_score"] or 0) * 10 + h["heat_score"]),
                        {
                            "kind": "hotspot",
                            "id": h["id"],
                            "title": h["title"],
                            "url": h["url"],
                            "badge": "专栏" if h["series_key"] else "精读",
                            "review_score": h["review_score"],
                        },
                    )
                )
        candidates.sort(key=lambda x: (x[0], x[1], x[2]["id"]), reverse=True)
        milestone_links[ms_id] = [item for _, _, item in candidates[:2]]

    # 6. 按月聚合趋势（按月份正序取最近 N 个有数据的月份）
    sorted_months = sorted(monthly_buckets.keys())[-months:]
    monthly_trends: List[Dict[str, Any]] = []
    for ym in sorted_months:
        b = monthly_buckets[ym]
        avg_sc = round(b["_score_sum"] / b["_score_n"], 1) if b["_score_n"] > 0 else None
        monthly_trends.append(
            {
                "month": b["month"],
                "total": b["total"],
                "architecture": b["architecture"],
                "inference": b["inference"],
                "alignment": b["alignment"],
                "agents": b["agents"],
                "articles": b["articles"],
                "hotspots": b["hotspots"],
                "avg_review_score": avg_sc,
            }
        )

    quadrant_stats: Dict[str, Dict[str, Any]] = {}
    for q in QUADRANT_IDS:
        qa = quadrant_agg[q]
        quadrant_stats[q] = {
            "doc_count": qa["doc_count"],
            "article_count": qa["article_count"],
            "hotspot_count": qa["hotspot_count"],
            "recent_30d": qa["recent_30d"],
            "blip_count": quadrant_blip_counts[q],
            "avg_review_score": round(qa["score_sum"] / qa["score_n"], 1) if qa["score_n"] > 0 else None,
        }

    top_tags = [{"name": name, "count": count} for name, count in tag_counter.most_common(16)]

    return {
        "summary": {
            "total_blips": len(BLIP_SPECS),
            "total_articles": len(articles_idx),
            "total_hotspots": len(hotspots_idx),
            "recent_30d_total": recent_30d_total,
            "avg_review_score": round(total_review_sum / total_review_n, 1) if total_review_n > 0 else None,
            "ring_counts": ring_counts,
            "quadrant_stats": quadrant_stats,
        },
        "blips": blips_evidence,
        "monthly_trends": monthly_trends,
        "milestone_links": milestone_links,
        "top_tags": top_tags,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


RADAR_PUBLIC_MAX_AGE = 120
RADAR_PUBLIC_S_MAXAGE = 300
RADAR_PUBLIC_SWR = 600
RADAR_CACHE_TTL = 120


@router.get("/overview")
async def get_radar_overview(
    request: Request,
    months: int = Query(12, ge=3, le=24, description="按月聚合趋势窗口（3~24 个月）"),
    db: AsyncSession = Depends(get_db),
):
    """获取 2026 AI 技术雷达全景、36 技术点站内实证关联与按月研究热度趋势（LocalVersionedBytesCache + Weak ETag 304）。"""
    cache_key = f"radar:v1:overview:m{months}"
    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return build_public_json_response(
            request,
            hit[0],
            hit[1],
            max_age=RADAR_PUBLIC_MAX_AGE,
            s_maxage=RADAR_PUBLIC_S_MAXAGE,
            swr=RADAR_PUBLIC_SWR,
        )

    payload = await _load_radar_overview_payload(db, months=months)
    raw_bytes, etag = await cache_set_bytes(cache_key, payload, ttl=RADAR_CACHE_TTL)
    return build_public_json_response(
        request,
        raw_bytes,
        etag,
        max_age=RADAR_PUBLIC_MAX_AGE,
        s_maxage=RADAR_PUBLIC_S_MAXAGE,
        swr=RADAR_PUBLIC_SWR,
    )
