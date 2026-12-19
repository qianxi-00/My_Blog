"""
Wave 5 间隔重复（SM-2 SRS）AI 知识闪卡纯只读提炼 API。

核心设计：
1. 100% 物理只读、零写库膨胀：所有复习进度与自建闪卡均存浏览器 localStorage，
   后端仅通过纯标量 SQL 动态提炼高价值问答闪卡，配合 120s 进程内预序列化字节缓存 + ETag。
2. 三大知识源融合：
   - 源 ①：已发布原创文章（Article.status == 'published'）中**已采纳**的 `ai_intro`
     （严格遵守 ai_intro_adopted == True 红线，绝不泄出未采纳草稿）及核心摘要；
   - 源 ②：5 条 AI 教学专栏（56 讲）的已发布 HotTopic（标题 + key_points_json.points + summary），
     未发布讲次自动由 curriculum_catalog 纯只读大纲兜底补全，保证 56 讲体系完整；
   - 源 ③：内置 16 张核心公式/原理基石闪卡（含标准 LaTeX 公式与工程直觉）。
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import hashlib
import json
from typing import Any, Dict, List, Optional, Set, Tuple

from fastapi import APIRouter, Depends, Query, Request, Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.cache import build_public_json_response, loads_bytes, local_cache
from ...core.database import get_db
from ...core.redis import cache_get_bytes, cache_set_bytes
from ...models.article import Article, ArticleTag, Tag
from ...models.hot_topic import HotTopic
from ...services.hotspot_pipeline.curriculum_catalog import CURRICULUM_TRACKS

router = APIRouter(prefix="/deck", tags=["Deck"])

_CST = timezone(timedelta(hours=8))
DECK_PUBLIC_MAX_AGE = 120
DECK_PUBLIC_S_MAXAGE = 300
DECK_PUBLIC_SWR = 600
_DECK_CACHE_KEY = "deck:cards:v1:all"
_DECK_CACHE_TTL = DECK_PUBLIC_MAX_AGE

_TRACK_SHORT_LABELS: Dict[str, str] = {
    "foundations": "核心基石公式",
    "originals": "原创深度精读",
    "embodied-zero-to-vla": "具身智能从零入门",
    "agent-engineering": "Agent 工程架构",
    "llm-arch-inference": "大模型架构与推理",
    "rl-post-training": "强化学习与后训练",
    "multimodal-world-models": "多模态与世界模型",
}


def _build_public_deck_response(
    request: Request,
    payload_bytes: bytes,
    etag: str,
) -> Response:
    """统一输出知识闪卡公开字节缓存响应（Cache-Control + Weak ETag + 304 Not Modified）。"""
    return build_public_json_response(
        request,
        payload_bytes,
        etag,
        max_age=DECK_PUBLIC_MAX_AGE,
        s_maxage=DECK_PUBLIC_S_MAXAGE,
        swr=DECK_PUBLIC_SWR,
    )


def invalidate_deck_cache() -> None:
    """主动清理本进程内所有全量与筛选分桶知识闪卡字节缓存。"""
    local_cache.delete_pattern("deck:*")


def _canonicalize_deck_track(raw: Optional[str]) -> str:
    """规范化卡组 track 筛选参数，使等价别名（rl / RL / 强化学习）共享同一缓存桶。"""
    cleaned = (raw or "").strip()
    if not cleaned:
        return ""
    low = cleaned.lower()
    if low in ("rl", "强化学习"):
        return "rl"
    if low in _TRACK_SHORT_LABELS:
        return low
    return cleaned


def _build_deck_cards_cache_key(
    *,
    track: str,
    source_type: str,
    limit: Optional[int],
) -> str:
    if not track and not source_type and limit is None:
        return _DECK_CACHE_KEY
    raw = f"track={track}|source={source_type}|limit={limit if limit is not None else ''}"
    digest = hashlib.blake2b(raw.encode("utf-8"), digest_size=10).hexdigest()
    return f"deck:cards:v1:q:{digest}"


async def _get_or_load_all_deck_payload(db: AsyncSession) -> Dict[str, Any]:
    """优先复用 LocalVersionedBytesCache 中的全量闪卡快照，避免筛选分桶冷加载重复扫库。"""
    hit = await cache_get_bytes(_DECK_CACHE_KEY)
    if hit is not None:
        try:
            parsed = loads_bytes(hit[0])
            if isinstance(parsed, dict) and isinstance(parsed.get("cards"), list):
                return parsed
        except Exception:
            pass
    payload = await build_deck_cards_payload(db)
    await cache_set_bytes(_DECK_CACHE_KEY, payload, ttl=_DECK_CACHE_TTL)
    return payload


# ============================================================================
# 源 ③：内置 16 张精选核心公式 / 原理基石闪卡（全量 KaTeX 友好）
# ============================================================================

FOUNDATION_CARDS: Tuple[Dict[str, Any], ...] = (
    {
        "id": "foundation:bellman-optimality",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出状态价值函数与动作价值函数的贝尔曼最优方程（Bellman Optimality Equation），并说明其动态规划收敛的核心条件？",
        "answer": (
            "贝尔曼最优方程将长期最优回报递归拆解为「即时奖励 + 折扣后的最优后继状态价值」：\n\n"
            "$$V^*(s) = \\max_{a \\in \\mathcal{A}} \\left[ R(s,a) + \\gamma \\sum_{s' \\in \\mathcal{S}} P(s' \\mid s, a) V^*(s') \\right]$$\n\n"
            "$$Q^*(s,a) = R(s,a) + \\gamma \\sum_{s' \\in \\mathcal{S}} P(s' \\mid s, a) \\max_{a'} Q^*(s', a')$$\n\n"
            "- **收敛条件**：当折扣因子 $0 \\le \\gamma < 1$ 时，贝尔曼最优算子 $\\mathcal{T}^*$ 在无穷范数下是 $\\gamma$-压缩映射（Contraction Mapping），由 Banach 不动点定理保证价值迭代从任意初值出发都唯一收敛到 $V^*$。\n"
            "- **工程意义**：这是 Q-Learning、DQN、Actor-Critic 与现代大模型 RLHF Value Head 的共同数学根基。"
        ),
        "key_insight": "贝尔曼最优算子在 γ < 1 时构成压缩映射，把指数级轨迹搜索塌缩成局部一步自举更新。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "强化学习基石：贝尔曼最优方程与价值迭代",
        "source_url": "/lab?preset=gridworld-rl",
        "tags": ["强化学习", "贝尔曼方程", "动态规划", "MDP"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:policy-gradient",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "策略梯度定理（Policy Gradient Theorem）如何绕开不可微的环境转移概率 $P(s'\\mid s,a)$？为什么通常要减去基线（Baseline）？",
        "answer": (
            "利用对数导数技巧（Log-Derivative Trick）$\\nabla_\\theta \\pi_\\theta = \\pi_\\theta \\nabla_\\theta \\log \\pi_\\theta$，环境动态项在求导时被完整消去：\n\n"
            "$$\\nabla_\\theta J(\\theta) = \\mathbb{E}_{\\tau \\sim \\pi_\\theta}\\left[ \\sum_{t=0}^{T} \\nabla_\\theta \\log \\pi_\\theta(a_t \\mid s_t) \\, A^{\\pi_\\theta}(s_t, a_t) \\right]$$\n\n"
            "- **绕开环境梯度**：无需对未知转移核 $P(s'\\mid s,a)$ 求导，只需从真实交互轨迹采样并按优势 $A_t$ 加权放大/抑制动作的对数似然。\n"
            "- **引入基线 $b(s_t)$**：因 $\\mathbb{E}_{a \\sim \\pi_\\theta}[\\nabla_\\theta \\log \\pi_\\theta(a\\mid s) \\cdot b(s)] = 0$，减去仅依赖状态的基线（如价值函数 $V(s_t)$）**完全不引入偏差**，但能大幅压低蒙特卡洛梯度估计方差。"
        ),
        "key_insight": "Log-Derivative 技巧让梯度与环境转移解耦，状态基线 b(s) 零偏差压低策略梯度方差。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "强化学习基石：策略梯度定理与优势函数",
        "source_url": "/constellation",
        "tags": ["强化学习", "策略梯度", "REINFORCE", "后训练"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:ppo-clip",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "PPO 的 Clipped Surrogate Objective 数学形式是什么？`min` 与 `clip` 联合起来究竟在防什么失控？",
        "answer": (
            "令新旧策略的重要性采样比率 $r_t(\\theta) = \\frac{\\pi_\\theta(a_t \\mid s_t)}{\\pi_{\\theta_{\\text{old}}}(a_t \\mid s_t)}$，PPO-Clip 目标函数为：\n\n"
            "$$L^{\\text{CLIP}}(\\theta) = \\mathbb{E}_t\\left[ \\min\\Big( r_t(\\theta) \\hat{A}_t,\\; \\text{clip}(r_t(\\theta), 1-\\epsilon, 1+\\epsilon) \\hat{A}_t \\Big) \\right]$$\n\n"
            "- **当 $\\hat{A}_t > 0$（好动作）**：比率 $r_t$ 超过 $1+\\epsilon$ 后收益被截断为平台，梯度归零，防止单批样本把策略拉得过远。\n"
            "- **当 $\\hat{A}_t < 0$（坏动作）**：比率 $r_t$ 低于 $1-\\epsilon$ 后截断，避免过度惩罚导致策略熵崩塌。\n"
            "- **取 `min` 的精髓**：只对「让目标过于乐观」的方向截断；若更新反而变差（越界回退），保留无截断项让梯度把它拉回信任域。"
        ),
        "key_insight": "PPO-Clip 用一阶截断下界近似 TRPO 二阶信任域，避免单步过激更新引发策略崩塌。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "强化学习基石：PPO Clipped Surrogate 目标",
        "source_url": "/lab?preset=grpo-vs-ppo",
        "tags": ["强化学习", "PPO", "RLHF", "信任域"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:grpo-group-norm",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "GRPO（Group Relative Policy Optimization）如何彻底省掉 PPO 中的 Critic 价值网络？组内优势怎么算？",
        "answer": (
            "对同一个提示词 $q$，用旧策略一次采样一组 $G$ 条回答 $\\{o_1, \\dots, o_G\\}$，拿到标量奖励 $\\{r_1, \\dots, r_G\\}$ 后直接做**组内标准化**作为相对优势：\n\n"
            "$$\\hat{A}_i = \\frac{r_i - \\text{mean}(\\{r_1, \\dots, r_G\\})}{\\text{std}(\\{r_1, \\dots, r_G\\}) + \\varepsilon}$$\n\n"
            "随后将 $\\hat{A}_i$ 赋给该轨迹的每个 Token，配合 PPO Clip 与显式 KL 正则项 $D_{\\text{KL}}(\\pi_\\theta \\| \\pi_{\\text{ref}})$ 优化。\n\n"
            "- **核心收益**：省去与 Policy 同规模的 Critic 模型，显存与训练算力直降近 **50%**，且天然适配数学/代码可验证结果奖励（RLVR）。\n"
            "- **注意点**：当组内所有样本全对或全错时 $\\text{std}=0$，该组梯度消失（Dr.GRPO / DAPO 对此引入动态采样与长度去偏改进）。"
        ),
        "key_insight": "GRPO 用同 Prompt 组内采样均值替代 Critic 网络，砍掉一半显存同时引爆推理模型 RLVR。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "后训练基石：GRPO 组内相对归一化",
        "source_url": "/lab?preset=grpo-vs-ppo",
        "tags": ["强化学习", "GRPO", "DeepSeek-R1", "RLVR"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:dpo-objective",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "DPO（Direct Preference Optimization）如何把 RLHF 两阶段训练闭式化简成纯偏好分类损失？隐式奖励是什么？",
        "answer": (
            "从 KL 约束下的 RLHF 最优策略闭式解 $\\pi^*(y\\mid x) \\propto \\pi_{\\text{ref}}(y\\mid x)\\exp(\\frac{1}{\\beta}r(x,y))$ 反解出隐式奖励：\n\n"
            "$$r(x,y) = \\beta \\log \\frac{\\pi_\\theta(y\\mid x)}{\\pi_{\\text{ref}}(y\\mid x)} + \\beta \\log Z(x)$$\n\n"
            "代入 Bradley-Terry 偏好模型后，难以计算的配分函数 $Z(x)$ 在 $y_w$ 与 $y_l$ 作差时精确消掉：\n\n"
            "$$\\mathcal{L}_{\\text{DPO}}(\\theta) = -\\mathbb{E}\\left[ \\log \\sigma\\left( \\beta \\log \\frac{\\pi_\\theta(y_w\\mid x)}{\\pi_{\\text{ref}}(y_w\\mid x)} - \\beta \\log \\frac{\\pi_\\theta(y_l\\mid x)}{\\pi_{\\text{ref}}(y_l\\mid x)} \\right) \\right]$$\n\n"
            "- **工程取舍**：无需单独训练 Reward Model 与在线采样，极其稳定；但属于离线优化，易出现 $y_w$ 与 $y_l$ 似然同时下降的分布偏移风险。"
        ),
        "key_insight": "DPO 用策略与参考模型的对数概率比充当隐式奖励，让配分函数 Z(x) 在偏好对差值中精确抵消。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "后训练基石：DPO 直接偏好优化",
        "source_url": "/constellation",
        "tags": ["强化学习", "DPO", "对齐", "偏好优化"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:muon-newton-schulz",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "Muon 优化器为何用 Newton-Schulz 迭代对 2D 权重动量矩阵做正交化？它的核心更新公式是什么？",
        "answer": (
            "对线性层 2D 参数矩阵的动量 $G_t \\in \\mathbb{R}^{m\\times n}$，Muon 希望将更新方向映射到最近的半正交矩阵 $\\text{msign}(G_t) = UV^\\top$（将所有非零奇异值拉齐为 1），避免病态梯度被少数主奇异方向垄断。\n\n"
            "为避免 GPU 上昂贵的完整 SVD，Muon 在 BF16 下跑 5 步五次多项式 **Newton-Schulz 迭代**（先按 Frobenius 范数归一化 $X_0 = G_t / \\|G_t\\|_F$）：\n\n"
            "$$X_{k+1} = a X_k + b (X_k X_k^\\top) X_k + c (X_k X_k^\\top)^2 X_k$$\n\n"
            "其中典型优化系数为 $a=3.4445,\\; b=-4.7750,\\; c=2.0315$。\n\n"
            "- **适用边界**：仅作用于隐藏层 2D 权重矩阵；Embedding、LM Head 与 1D LayerNorm 参数仍交由 AdamW 处理。"
        ),
        "key_insight": "Newton-Schulz 用纯矩阵乘法在 BF16 下近似极分解 UV^T，拉平梯度奇异值谱以加速病态优化。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "优化器前沿：Muon 与 Newton-Schulz 正交化",
        "source_url": "/lab?preset=muon-vs-adamw",
        "tags": ["优化器", "Muon", "Newton-Schulz", "大模型训练"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:flashattention-online-softmax",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "FlashAttention 如何做到不把 $N\\times N$ 注意力矩阵写回 HBM，却与标准 Softmax 数值完全等价？写出 Online-Softmax 递推式。",
        "answer": (
            "FlashAttention 将 $Q, K, V$ 切块载入高速片上 SRAM，逐块维护当前最大值 $m_i$、归一化分母 $l_i$ 与输出累加器 $O_i$：\n\n"
            "$$m_{\\text{new}} = \\max(m_{\\text{old}},\\; \\tilde{m}), \\quad l_{\\text{new}} = e^{m_{\\text{old}} - m_{\\text{new}}} l_{\\text{old}} + e^{\\tilde{m} - m_{\\text{new}}} \\tilde{l}$$\n\n"
            "$$O_{\\text{new}} = \\frac{l_{\\text{old}} e^{m_{\\text{old}} - m_{\\text{new}}} O_{\\text{old}} + e^{\\tilde{m} - m_{\\text{new}}} \\tilde{P} V_j}{l_{\\text{new}}}$$\n\n"
            "- **关键收益**：彻底消除 $O(N^2)$ 的 HBM 显存占用与反复读写（降至 $O(N)$），以少量重计算换取 2~4× 端到端提速。\n"
            "- **数值安全**：所有指数项始终以 $m_{\\text{new}}$ 为基准平移，确保指数字段 $\\le 0$，杜绝 FP16/BF16 上溢。"
        ),
        "key_insight": "Online-Softmax 通过动态缩放因子 exp(m_old - m_new) 增量修正历史分母，把 O(N²) HBM 访存压进片上 SRAM。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "推理系统基石：FlashAttention Online-Softmax",
        "source_url": "/lab?preset=flash-attention",
        "tags": ["大模型推理", "FlashAttention", "GPU", "SRAM"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:deepseek-mla-absorption",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "DeepSeek MLA（Multi-Head Latent Attention）如何将 KV Cache 压缩 90% 以上？推理期的「矩阵吸收（Matrix Absorption）」怎么成立？",
        "answer": (
            "MLA 不直接缓存庞大的多头 $K, V$，而是把隐藏状态 $h_t$ 联合投影为一个极低维潜向量 $c_t^{KV} = W^{DKV} h_t$（如仅 512 维，再拼接 64 维解耦 RoPE 键 $k_t^R$）：\n\n"
            "$$q_t^\\top k_j = (W^{UQ} c_t^Q)^\\top (W^{UK} c_j^{KV}) = (c_t^Q)^\\top \\underbrace{\\left((W^{UQ})^\\top W^{UK}\\right)}_{W_{\\text{absorbed}}} c_j^{KV}$$\n\n"
            "- **矩阵吸收技巧**：利用矩阵乘法结合律，推理期将 $W^{UK}$ 提前吸收到 Query 侧投影矩阵中，并将 $W^{UV}$ 吸收到输出投影 $W^O$ 中。\n"
            "- **工程效果**：Decode 阶段**无需把潜向量 $c_j^{KV}$ 显式解压成全尺寸 $K, V$**，KV Cache 体积缩至标准 MHA 的约 **6%~7%**，突破 Decode 显存带宽墙。"
        ),
        "key_insight": "MLA 只缓存低秩潜向量 c_KV，并用矩阵结合律把升维权重吸收进 Q/O 投影，解码期免解压直算注意力。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "架构基石：DeepSeek MLA 低秩压缩与矩阵吸收",
        "source_url": "/lab?preset=llm-inference-calc",
        "tags": ["大模型架构", "MLA", "DeepSeek", "KV Cache"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:bm25-saturation",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出 Okapi BM25 的评分公式，并解释两个核心超参数 $k_1$（词频饱和度）和 $b$（文档长度归一化）的物理作用？",
        "answer": (
            "对于查询 $Q$ 与文档 $D$（长度为 $|D|$，语料平均长度为 $\\text{avgdl}$），BM25 相关性得分为：\n\n"
            "$$\\text{BM25}(D, Q) = \\sum_{t \\in Q} \\text{IDF}(t) \\cdot \\frac{f(t, D) \\cdot (k_1 + 1)}{f(t, D) + k_1 \\cdot \\left(1 - b + b \\cdot \\frac{|D|}{\\text{avgdl}}\\right)}$$\n\n"
            "- **$k_1$（通常取 1.2 ~ 2.0）**：控制词频饱和速度。词频 $f(t,D)$ 增大时分数趋近于渐近上限 $k_1+1$，防止堆砌关键词刷分。\n"
            "- **$b \\in [0, 1]$（通常取 0.75）**：控制长度惩罚强度。$b=0$ 完全忽略文档长度；$b=1$ 按文档相对平均长度线性归一化，避免长文章因词多天然占优。\n"
            "- **在 SAG2 中的地位**：配合 SQLite FTS5 与多跳桥接词扩展，零向量依赖即可达到极高精确术语召回率。"
        ),
        "key_insight": "BM25 用 k1 抑制词频线性爆炸、用 b 消除长文天然偏置，是零向量高精术语检索的黄金基线。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "检索基石：Okapi BM25 与 Agentic-SAG2",
        "source_url": "/lab?preset=sag2-bm25",
        "tags": ["搜索与RAG", "BM25", "SAG2", "FTS5"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:roofline-prefill-decode",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "如何用 Roofline 模型解释大模型推理中「Prefill 受算力限制（Compute-Bound）」而「Decode 受显存带宽限制（Memory-Bound）」？",
        "answer": (
            "Roofline 模型的硬件拐点（Ridge Point）定义为峰值算力与显存带宽之比：\n\n"
            "$$I_{\\text{ridge}} = \\frac{\\text{Peak FLOPs/s}}{\\text{Memory Bandwidth (Bytes/s)}}$$\n\n"
            "例如 H100 FP16 拐点约 $989\\text{ TFLOPS} / 3.35\\text{ TB/s} \\approx 295\\text{ FLOPs/Byte}$。\n\n"
            "- **Prefill 阶段**：整段 Prompt 组成矩阵×矩阵乘法（GEMM），批量 Token 复用一次权重加载，算术强度 $I \\gg I_{\\text{ridge}}$，吃满 Tensor Core。\n"
            "- **Decode 阶段（batch=1）**：每生成一个 Token 都需把整个权重矩阵从 HBM 完整搬运一次，FP16 算术强度仅 $I \\approx 1\\text{ FLOP/Byte} \\ll I_{\\text{ridge}}$，99% 算力空转等待访存。\n"
            "- **系统启示**：Continuous Batching、Chunked Prefill、PD 分离与 FP8/INT4 量化本质都是在提升 Decode 算术强度或减少搬运字节数。"
        ),
        "key_insight": "Decode 单请求算术强度远低于 GPU Roofline 拐点，所有推理加速都在减少 HBM 搬运或增大有效 Batch。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "推理系统基石：Roofline 算力墙与带宽墙",
        "source_url": "/lab?preset=llm-inference-calc",
        "tags": ["大模型推理", "Roofline", "GPU", "性能分析"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:rope-yarn",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "RoPE（旋转位置编码）为何能让注意力点积仅依赖相对位置 $(m-n)$？YaRN 为什么对高低频维度采用不同缩放策略？",
        "answer": (
            "RoPE 将每对相邻维度视为复数 $q \\in \\mathbb{C}$，在位置 $m$ 乘以单位复旋转因子 $e^{i m \\theta_k}$，则位置 $m$ 与 $n$ 的内积满足：\n\n"
            "$$\\langle R_m q,\\; R_n k \\rangle = \\text{Re}\\left( (q e^{i m \\theta_k}) (k e^{i n \\theta_k})^* \\right) = \\text{Re}\\left( q k^* e^{i (m - n) \\theta_k} \\right)$$\n\n"
            "- **相对位置不变性**：绝对位置 $m, n$ 经复共轭相乘后仅剩相对距离 $m-n$。\n"
            "- **YaRN 分频外推直觉**：高频维度（大 $\\theta_k$）周期极短，负责区分相邻几个 Token 的局部语法，若强行线性拉伸会糊掉局部辨识力；低频维度周期远大于训练长度，负责全局相对远近。因此 YaRN 对高频保持原速、对低频按扩展比 $s$ 缩放，中间频段平滑过渡。"
        ),
        "key_insight": "RoPE 借复数旋转把绝对位置编码成相对相位差，YaRN 分频缩放做到“高频保局部、低频扩全局”。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "架构基石：RoPE 旋转位置编码与 YaRN 长上下文",
        "source_url": "/constellation",
        "tags": ["大模型架构", "RoPE", "YaRN", "长上下文"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:paged-attention",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "vLLM 的 PagedAttention 借鉴操作系统的什么机制解决了 KV Cache 显存浪费？为什么还能零拷贝支持 Prefix Caching？",
        "answer": (
            "传统推理框架必须为每个请求按 `max_seq_len` 预先分配**连续大块显存**，导致内部碎片、预留浪费与外部碎片高达 **60%~80%**。\n\n"
            "- **虚拟内存分页机制**：PagedAttention 将 KV Cache 切分为固定大小的 KV Block（如每块 16 个 Token），逻辑上连续的序列通过 **Block Table（页表）** 映射到物理显存中任意离散的 Block，按需动态分配，显存浪费压降至 **< 4%**。\n"
            "- **零拷贝共享（Copy-on-Write / Prefix Caching）**：多个请求的公共系统提示词或 Beam Search 分支，只需在各自的 Block Table 中指向相同的物理 Block ID 并维护引用计数，彻底避免重复存储与重复 Prefill 计算。"
        ),
        "key_insight": "PagedAttention 用逻辑页表解耦物理显存连续性，同时顺带解锁了零拷贝前缀共享与 Beam Search 复用。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "推理系统基石：PagedAttention 与 Prefix Caching",
        "source_url": "/lab?preset=chunked-prefill",
        "tags": ["大模型推理", "vLLM", "PagedAttention", "KV Cache"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:speculative-decoding",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "投机采样（Speculative Decoding）为什么在用小模型草拟 $K$ 个 Token 后，仍能保证输出分布与目标大模型 **100% 数学无损等价**？",
        "answer": (
            "设草稿模型分布为 $q(x)$，目标大模型分布为 $p(x)$。大模型对 $K$ 个草稿 Token 做一次并行前向验证，对每个位置执行拒绝采样：\n\n"
            "1. 以概率 $\\alpha(x) = \\min\\left(1,\\; \\frac{p(x)}{q(x)}\\right)$ **接受**草稿 Token $x$；\n"
            "2. 若在某位置拒绝，则从残差归一化分布 $p'(x) = \\text{norm}(\\max(0,\\; p(x) - q(x)))$ 重新采样一个修正 Token 并丢弃其后草稿。\n\n"
            "由此可严格验证总采样概率：\n"
            "$$P(x) = q(x)\\min\\left(1, \\frac{p(x)}{q(x)}\\right) + \\left(1 - \\sum_{x'} \\min(q(x'), p(x'))\\right) \\frac{\\max(0, p(x) - q(x))}{\\sum_{x'} \\max(0, p(x') - q(x'))} = p(x)$$\n\n"
            "- **加速根源**：Decode 阶段验证 $K$ 个 Token 与生成 1 个 Token 的 HBM 权重搬运量相同，把空转的 Tensor Core 算力变现为吞吐加速。"
        ),
        "key_insight": "拒绝采样加残差分布补偿严格保持输出分布等于 p(x)，用大模型一次验证并行吞下多个草稿 Token。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "推理系统基石：投机采样无损等价定理",
        "source_url": "/constellation",
        "tags": ["大模型推理", "Speculative Decoding", "采样算法"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:moe-aux-loss-free",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "DeepSeek-V3 的无辅助损失负载均衡（Auxiliary-Loss-Free Load Balancing）如何解决传统 MoE 辅助损失与主任务语言建模互相打架的问题？",
        "answer": (
            "传统 MoE 在总损失中加入 $\\alpha \\mathcal{L}_{\\text{balance}}$ 惩罚专家负载不均，但这会直接给路由梯度掺入与语言建模无关的干扰信号——$\\alpha$ 太大掉模型精度，太小则出现路由坍塌（Routing Collapse）。\n\n"
            "- **无辅助损失做法**：为每个专家 $i$ 引入一个不参与反向传播的动态偏置项 $b_i$，仅在 Top-$K$ 路由选择时生效：\n\n"
            "$$g'_i = \\begin{cases} s_{i,t}, & s_{i,t} + b_i \\in \\text{TopK}(\\{s_{j,t} + b_j\\}, K) \\\\ 0, & \\text{otherwise} \\end{cases}$$\n\n"
            "- **闭环调节**：每步统计各专家负载，过载专家调低 $b_i \\leftarrow b_i - \\gamma$，欠载专家调高 $b_i \\leftarrow b_i + \\gamma$；而最终加权求和仍使用原始门控分数 $s_{i,t}$，彻底避免梯度污染。"
        ),
        "key_insight": "用不反传的动态路由偏置 b_i 调节专家负载，既消除路由坍塌又不干扰语言建模主梯度。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "架构基石：MoE 无辅助损失负载均衡",
        "source_url": "/constellation",
        "tags": ["大模型架构", "MoE", "DeepSeek", "路由均衡"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:diffusion-policy-multimodal",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "在机器人模仿学习中，为什么直接用 MSE 回归预测连续动作会「撞墙」，而 Diffusion Policy / Flow Matching 能解决这个问题？",
        "answer": (
            "当面对障碍物时，人类示范集往往包含**多峰分布（Multimodal Distribution）**：50% 从左侧绕过（$y = +0.15\\text{m}$），50% 从右侧绕过（$y = -0.15\\text{m}$）。\n\n"
            "- **MSE 回归的致命缺陷**：均方误差的贝叶斯最优预测是条件期望 $\\mathbb{E}[a \\mid o] = 0.5(+0.15) + 0.5(-0.15) = 0.0\\text{m}$——把两条合理轨迹平均成「直直撞向障碍物」的灾难动作。\n"
            "- **生成式策略解法**：Diffusion Policy 从高斯噪声经多步迭代去噪（或 Flow Matching 沿速度场 $v_\\theta(a_t, t, o)$ 直线 ODE 积分）采样出单一清晰模态的完整动作块（Action Chunk），天然保留多峰分布与高频平滑性。"
        ),
        "key_insight": "MSE 回归对多峰示范取条件期望会导致平均态失效，扩散与流匹配直接从真实多峰分布采样单个可行轨迹。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "具身智能基石：多峰动作分布与 Diffusion Policy",
        "source_url": "/constellation",
        "tags": ["具身智能", "Diffusion Policy", "Flow Matching", "VLA"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:sag2-multihop",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "Agentic-SAG2（arXiv:2610.22588v2）如何在完全不依赖 Embedding 向量数据库的情况下，解决传统关键词检索的「词汇鸿沟」与多跳推理问题？",
        "answer": (
            "SAG2 将语料组织为「文档-段落-实体/术语」超图，并用轻量确定性检索替代昂贵向量库：\n\n"
            "1. **Hop-1 精确锚定**：基于 SQLite FTS5 + BM25 IDF 召回高信噪比种子段落，保住专有名词、版本号与数学符号的 100% 精确匹配。\n"
            "2. **共现桥接词扩展（Bridge Terms）**：从 Hop-1 命中的超边中按高 IDF 权重提取隐含关联术语（例如由「MLA」自动桥接到「矩阵吸收」「c_KV」「Roofline」）。\n"
            "3. **Hop-2 跨文档聚合**：携带桥接词执行第二跳联合检索与段落精读，由只读 Agent 综合多篇证据输出带引用的结论。\n\n"
            "- **工程优势**：整库仅单文件只读 SQLite（`?mode=ro`），零 GPU Embedding 开销、零索引漂移、毫秒级响应。"
        ),
        "key_insight": "SAG2 用 FTS5/BM25 精准锚定 + 超图高 IDF 桥接词多跳扩展，以极简只读架构打破向量库依赖。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "检索架构基石：Agentic-SAG2 零向量多跳超图检索",
        "source_url": "/lab?preset=sag2-bm25",
        "tags": ["搜索与RAG", "SAG2", "Agent", "多跳检索"],
        "difficulty": "intermediate",
    },
)


def _clean_text(value: Any, max_len: int = 600) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    if len(text) > max_len:
        return text[: max_len - 1].rstrip() + "…"
    return text


def _first_sentence(text: str, max_len: int = 120) -> str:
    cleaned = " ".join((text or "").split())
    if not cleaned:
        return ""
    for sep in ("。", "！", "？", "\n", ". "):
        idx = cleaned.find(sep)
        if 12 <= idx <= max_len:
            return cleaned[: idx + (0 if sep == "\n" else 1)].strip()
    return _clean_text(cleaned, max_len)


def _extract_key_points(raw: Any, limit: int = 5) -> List[str]:
    """安全提取 HotTopic.key_points_json.points 为简洁字符串列表。"""
    if raw is None:
        return []
    obj = raw
    if isinstance(raw, str):
        try:
            obj = json.loads(raw)
        except Exception:
            text = raw.strip()
            return [text[:200]] if text else []

    candidates: List[Any] = []
    if isinstance(obj, list):
        candidates = obj
    elif isinstance(obj, dict):
        for key in ("points", "key_points", "items", "highlights", "takeaways"):
            val = obj.get(key)
            if isinstance(val, list):
                candidates = val
                break

    result: List[str] = []
    seen: Set[str] = set()
    for item in candidates:
        if isinstance(item, dict):
            text = str(item.get("text") or item.get("title") or item.get("point") or "").strip()
        elif isinstance(item, (str, int, float)):
            text = str(item).strip()
        else:
            continue
        if text and text not in seen:
            seen.add(text)
            result.append(_clean_text(text, 220))
            if len(result) >= limit:
                break
    return result


def _parse_adopted_ai_intro(raw: Optional[str]) -> Tuple[str, List[str]]:
    """解析已采纳的 Article.ai_intro JSON，提取 summary 与 questions。"""
    if not raw:
        return "", []
    try:
        parsed = json.loads(raw)
    except Exception:
        return "", []
    if not isinstance(parsed, dict):
        return "", []

    summary = _clean_text(parsed.get("summary") or "", 600)
    raw_qs = parsed.get("questions")
    questions: List[str] = []
    if isinstance(raw_qs, list):
        seen: Set[str] = set()
        for q in raw_qs:
            if isinstance(q, dict):
                q_text = str(q.get("question") or q.get("text") or "").strip()
            elif isinstance(q, str):
                q_text = q.strip()
            else:
                continue
            if len(q_text) >= 6 and q_text not in seen:
                seen.add(q_text)
                questions.append(_clean_text(q_text, 200))
                if len(questions) >= 2:
                    break
    return summary, questions


async def build_deck_cards_payload(db: AsyncSession) -> Dict[str, Any]:
    """纯标量只读 SQL 提炼全站知识闪卡（原创文章 + 56 讲教学专栏 + 16 张基石公式卡）。"""
    cards: List[Dict[str, Any]] = []

    # 1. 内置 16 张精选核心公式/原理基石卡
    for card in FOUNDATION_CARDS:
        cards.append(dict(card))

    # 2. 原创文章（纯标量列，零 selectin 级联；严守 ai_intro_adopted 红线）
    art_rows = (
        await db.execute(
            select(
                Article.id,
                Article.slug,
                Article.title,
                Article.summary,
                Article.category,
                Article.ai_intro,
                Article.ai_intro_adopted,
            )
            .where(Article.status == "published")
            .order_by(
                Article.ai_intro_adopted.desc(),
                Article.is_pinned.desc(),
                Article.like_count.desc(),
                Article.id.desc(),
            )
            .limit(60)
        )
    ).all()

    art_ids = [int(r.id) for r in art_rows]
    art_tags_map: Dict[int, List[str]] = {}
    if art_ids:
        tag_rows = (
            await db.execute(
                select(ArticleTag.article_id, Tag.name)
                .join(Tag, Tag.id == ArticleTag.tag_id)
                .where(ArticleTag.article_id.in_(art_ids))
            )
        ).all()
        for aid, tname in tag_rows:
            cleaned = (tname or "").strip()
            if cleaned:
                bucket = art_tags_map.setdefault(int(aid), [])
                if cleaned not in bucket and len(bucket) < 4:
                    bucket.append(cleaned)

    article_card_count = 0
    for row in art_rows:
        aid = int(row.id)
        title = _clean_text(row.title, 160)
        if not title:
            continue
        slug = (row.slug or "").strip()
        source_url = f"/articles/{slug or aid}"
        summary_fallback = _clean_text(row.summary or "", 520)

        tags = list(art_tags_map.get(aid, []))
        cat = (row.category or "").strip()
        if cat and cat not in tags and len(tags) < 4:
            tags.append(cat)
        if not tags:
            tags = ["原创精读"]

        # 安全红线：未采纳的 ai_intro 绝不可读取或泄出
        adopted = bool(row.ai_intro_adopted)
        intro_summary, intro_questions = _parse_adopted_ai_intro(row.ai_intro) if adopted else ("", [])
        answer_core = intro_summary or summary_fallback
        if not answer_core:
            continue

        if intro_questions:
            for q_idx, q_text in enumerate(intro_questions, start=1):
                cards.append(
                    {
                        "id": f"article:{aid}:q{q_idx}",
                        "deck_track": "originals",
                        "deck_track_label": _TRACK_SHORT_LABELS["originals"],
                        "question": f"{q_text}",
                        "answer": (
                            f"**源自原创深度长文《{title}》**\n\n"
                            f"{answer_core}\n\n"
                            f"- 建议结合原文推导细节与工程代码上下文进一步核对边界条件。"
                        ),
                        "key_insight": _first_sentence(answer_core) or f"重温《{title}》核心设计取舍。",
                        "source_type": "article",
                        "source_id": aid,
                        "source_title": title,
                        "source_url": source_url,
                        "tags": tags,
                        "difficulty": "intermediate",
                    }
                )
                article_card_count += 1
        else:
            cards.append(
                {
                    "id": f"article:{aid}:summary",
                    "deck_track": "originals",
                    "deck_track_label": _TRACK_SHORT_LABELS["originals"],
                    "question": f"在《{title}》中，作者解决的核心问题、关键架构思路与工程结论是什么？",
                    "answer": answer_core,
                    "key_insight": _first_sentence(answer_core) or f"回顾《{title}》的核心技术结论。",
                    "source_type": "article",
                    "source_id": aid,
                    "source_title": title,
                    "source_url": source_url,
                    "tags": tags,
                    "difficulty": "intermediate",
                }
            )
            article_card_count += 1

    # 3. 五大 AI 教学专栏（56 讲）：优先融合已发布 HotTopic 的 key_points_json.points + summary
    curr_rows = (
        await db.execute(
            select(
                HotTopic.id,
                HotTopic.slug,
                HotTopic.title,
                HotTopic.summary,
                HotTopic.series_key,
                HotTopic.series_title,
                HotTopic.lesson_order,
                HotTopic.difficulty_level,
                HotTopic.topic_tag,
                HotTopic.key_points_json,
            )
            .where(
                HotTopic.status == "published",
                HotTopic.series_key.is_not(None),
                HotTopic.series_key != "",
            )
            .order_by(
                HotTopic.series_key.asc(),
                func.coalesce(HotTopic.lesson_order, 999).asc(),
                HotTopic.id.asc(),
            )
        )
    ).all()

    published_by_slot: Dict[Tuple[str, int], Any] = {}
    extra_published: List[Any] = []
    for row in curr_rows:
        s_key = (row.series_key or "").strip()
        order = int(row.lesson_order) if row.lesson_order is not None else 0
        if s_key and order > 0 and (s_key, order) not in published_by_slot:
            published_by_slot[(s_key, order)] = row
        else:
            extra_published.append(row)

    curriculum_card_count = 0
    seen_curr_ids: Set[str] = set()

    for track in CURRICULUM_TRACKS:
        s_key = str(track["series_key"])
        track_label = _TRACK_SHORT_LABELS.get(s_key, str(track["series_title"]))
        default_tag = str(track.get("topic_tag") or "").strip()

        for lesson in track.get("lessons", []):
            order = int(lesson["lesson_order"])
            card_id = f"curriculum:{s_key}:l{order:02d}"
            seen_curr_ids.add(card_id)

            pub = published_by_slot.get((s_key, order))
            if pub is not None:
                hid = int(pub.id)
                l_title = _clean_text(pub.title or lesson["title"], 160)
                points = _extract_key_points(pub.key_points_json, limit=5)
                pub_summary = _clean_text(pub.summary or "", 420)
                diff = (pub.difficulty_level or lesson.get("difficulty_level") or "intermediate").strip()
                t_tag = (pub.topic_tag or default_tag).strip()

                answer_parts: List[str] = []
                if pub_summary:
                    answer_parts.append(pub_summary)
                if points:
                    answer_parts.append("**核心要点：**\n" + "\n".join(f"- {pt}" for pt in points))
                elif lesson.get("worked_example_spec"):
                    answer_parts.append(f"**推演实例：** {_clean_text(lesson['worked_example_spec'], 320)}")

                answer_md = "\n\n".join(answer_parts) or _clean_text(lesson["learning_goal"], 360)
                insight = (
                    points[0]
                    if points
                    else _first_sentence(pub_summary or lesson["learning_goal"])
                )
                tags = [t for t in (track_label, t_tag, f"第{order}讲") if t]
                if s_key == "rl-post-training" and "强化学习" not in tags:
                    tags.append("强化学习")

                cards.append(
                    {
                        "id": card_id,
                        "deck_track": s_key,
                        "deck_track_label": track_label,
                        "question": f"【{track_label} · 第 {order} 讲】{l_title}——核心原理与关键工程要点是什么？",
                        "answer": answer_md,
                        "key_insight": _clean_text(insight, 160),
                        "source_type": "curriculum",
                        "source_id": hid,
                        "source_title": l_title,
                        "source_url": f"/hotspots/{hid}",
                        "tags": tags[:4],
                        "difficulty": diff if diff in ("beginner", "intermediate", "advanced") else "intermediate",
                    }
                )
            else:
                # 兜底使用只读教学大纲，保证 5 条路径 56 讲体系完整可学
                l_title = _clean_text(lesson["title"], 160)
                goal = _clean_text(lesson.get("learning_goal") or "", 360)
                example = _clean_text(lesson.get("worked_example_spec") or "", 360)
                diff = str(lesson.get("difficulty_level") or "intermediate").strip()

                answer_parts = [f"**学习目标：** {goal}"] if goal else []
                if example:
                    answer_parts.append(f"**手算/推演走查：** {example}")
                tags = [t for t in (track_label, default_tag, f"第{order}讲") if t]
                if s_key == "rl-post-training" and "强化学习" not in tags:
                    tags.append("强化学习")

                cards.append(
                    {
                        "id": card_id,
                        "deck_track": s_key,
                        "deck_track_label": track_label,
                        "question": f"【{track_label} · 第 {order} 讲】{l_title}——核心原理与推演过程是什么？",
                        "answer": "\n\n".join(answer_parts) or l_title,
                        "key_insight": _first_sentence(goal) or l_title,
                        "source_type": "curriculum",
                        "source_id": None,
                        "source_title": l_title,
                        "source_url": "/constellation",
                        "tags": tags[:4],
                        "difficulty": diff if diff in ("beginner", "intermediate", "advanced") else "intermediate",
                    }
                )
            curriculum_card_count += 1

    # 补充任何不在预定义 56 讲槽位中的已发布专栏 HotTopic
    for pub in extra_published:
        hid = int(pub.id)
        s_key = (pub.series_key or "curriculum-extra").strip()
        card_id = f"curriculum:{s_key}:h{hid}"
        if card_id in seen_curr_ids:
            continue
        seen_curr_ids.add(card_id)
        l_title = _clean_text(pub.title, 160)
        points = _extract_key_points(pub.key_points_json, limit=5)
        pub_summary = _clean_text(pub.summary or "", 420)
        if not points and not pub_summary:
            continue
        track_label = _TRACK_SHORT_LABELS.get(s_key, _clean_text(pub.series_title or s_key, 40))
        answer_parts = []
        if pub_summary:
            answer_parts.append(pub_summary)
        if points:
            answer_parts.append("**核心要点：**\n" + "\n".join(f"- {pt}" for pt in points))
        tags = [t for t in (track_label, (pub.topic_tag or "").strip()) if t]
        cards.append(
            {
                "id": card_id,
                "deck_track": s_key,
                "deck_track_label": track_label,
                "question": f"【{track_label}】{l_title}——核心技术结论与要点是什么？",
                "answer": "\n\n".join(answer_parts),
                "key_insight": _clean_text(points[0] if points else _first_sentence(pub_summary), 160),
                "source_type": "curriculum",
                "source_id": hid,
                "source_title": l_title,
                "source_url": f"/hotspots/{hid}",
                "tags": tags[:4],
                "difficulty": "intermediate",
            }
        )
        curriculum_card_count += 1

    # 汇总各卡组计数
    track_counts: Dict[str, int] = {}
    for c in cards:
        k = str(c["deck_track"])
        track_counts[k] = track_counts.get(k, 0) + 1

    track_order = [
        "foundations",
        "originals",
        "embodied-zero-to-vla",
        "agent-engineering",
        "llm-arch-inference",
        "rl-post-training",
        "multimodal-world-models",
    ]
    tracks = []
    for k in track_order:
        if k in track_counts:
            tracks.append(
                {
                    "key": k,
                    "label": _TRACK_SHORT_LABELS.get(k, k),
                    "count": track_counts[k],
                }
            )
    for k, cnt in track_counts.items():
        if k not in track_order:
            tracks.append({"key": k, "label": _TRACK_SHORT_LABELS.get(k, k), "count": cnt})

    return {
        "cards": cards,
        "tracks": tracks,
        "stats": {
            "total": len(cards),
            "foundations": len(FOUNDATION_CARDS),
            "articles": article_card_count,
            "curriculum": curriculum_card_count,
        },
        "generated_at": datetime.now(_CST).isoformat(),
    }


@router.get("/cards")
async def get_deck_cards(
    request: Request,
    track: Optional[str] = Query(default=None, max_length=64, description="按卡组 track 筛选"),
    source_type: Optional[str] = Query(default=None, max_length=32, description="按来源类型筛选: foundation/article/curriculum"),
    limit: Optional[int] = Query(default=None, ge=1, le=300, description="最多返回卡片数"),
    db: AsyncSession = Depends(get_db),
):
    """纯只读动态提炼全站 SM-2 间隔重复知识闪卡（LocalVersionedBytesCache + Weak ETag/304，全量与筛选分桶均零 DB/零重复序列化直出）。"""
    clean_track = _canonicalize_deck_track(track)
    clean_source = (source_type or "").strip().lower()
    is_unfiltered = not clean_track and not clean_source and limit is None
    cache_key = _build_deck_cards_cache_key(
        track=clean_track,
        source_type=clean_source,
        limit=limit,
    )

    hit = await cache_get_bytes(cache_key)
    if hit is not None:
        return _build_public_deck_response(request, hit[0], hit[1])

    if is_unfiltered:
        payload = await build_deck_cards_payload(db)
        raw_bytes, etag = await cache_set_bytes(_DECK_CACHE_KEY, payload, ttl=_DECK_CACHE_TTL)
        return _build_public_deck_response(request, raw_bytes, etag)

    payload = await _get_or_load_all_deck_payload(db)
    filtered_cards = payload["cards"]
    if clean_track:
        if clean_track == "rl":
            filtered_cards = [
                c
                for c in filtered_cards
                if c.get("deck_track") == "rl-post-training"
                or "强化学习" in (c.get("tags") or [])
            ]
        else:
            filtered_cards = [c for c in filtered_cards if c.get("deck_track") == clean_track]
    if clean_source:
        filtered_cards = [c for c in filtered_cards if c.get("source_type") == clean_source]
    if limit is not None:
        filtered_cards = filtered_cards[:limit]

    filtered_payload = {
        "cards": filtered_cards,
        "tracks": payload["tracks"],
        "stats": {
            **payload["stats"],
            "returned": len(filtered_cards),
        },
        "generated_at": payload["generated_at"],
    }
    raw_bytes, etag = await cache_set_bytes(cache_key, filtered_payload, ttl=_DECK_CACHE_TTL)
    return _build_public_deck_response(request, raw_bytes, etag)
