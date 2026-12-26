"""SM-2 知识闪卡核心基石公式与系统原理卡库（60 张全量 KaTeX 友好）。

结构说明：
- 前 16 张原样保留全部既有 `foundation:*` ID，确保已存浏览器 localStorage 的 SM-2
  复习记录（easinessFactor / intervalDays / repetitions）100% 向前兼容不断档；
- 后 44 张全面覆盖现代大模型架构、GPU 内核与分布式训练、推理系统与量化、强化学习与
  后训练对齐、多模态生成与世界模型、具身智能运动学与 Agent 工程系统的核心公式与工程直觉。
- 纯只读静态数据模块，零数据库依赖、零外部 I/O。
"""

from __future__ import annotations

from typing import Any, Dict, Tuple

FOUNDATION_CARDS: Tuple[Dict[str, Any], ...] = (
    # =========================================================================
    # 01–16：既有核心基石闪卡（ID 严格原样保留）
    # =========================================================================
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
    # =========================================================================
    # 17–26：大模型核心架构、注意力机制、Scaling Laws 与机制可解释性
    # =========================================================================
    {
        "id": "foundation:scaled-dot-product-attention",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "Transformer 的 Scaled Dot-Product Attention 为什么必须除以 $\\sqrt{d_k}$？从点积方差与 Softmax 雅可比梯度角度推导说明。",
        "answer": (
            "设 $q, k \\in \\mathbb{R}^{d_k}$ 各分量独立同分布且均值 $0$、方差 $1$，则点积 $q^\\top k = \\sum_{i=1}^{d_k} q_i k_i$ 满足：\n\n"
            "$$\\mathbb{E}[q^\\top k] = 0, \\quad \\text{Var}(q^\\top k) = \\sum_{i=1}^{d_k} \\text{Var}(q_i)\\text{Var}(k_i) = d_k$$\n\n"
            "因此标准注意力引入 $1/\\sqrt{d_k}$ 缩放将方差重新归一回 $1$：\n\n"
            "$$\\text{Attention}(Q, K, V) = \\text{softmax}\\left(\\frac{Q K^\\top}{\\sqrt{d_k}}\\right) V$$\n\n"
            "- **不缩放的后果**：当 $d_k=128$ 时点积标准差高达 $\\sqrt{128}\\approx 11.3$，Softmax 迅速饱和为近 one-hot 分布，而其雅可比矩阵 $\\text{diag}(p) - pp^\\top \\to 0$，导致反向传播梯度消失。\n"
            "- **延伸演进**：$\\mu$P 参数化中注意力缩放常改为 $1/d_k$，保证超宽模型迁移超参时不发生注意力熵塌缩。"
        ),
        "key_insight": "除以 √d_k 将点积方差拉回 1，避免高维内积把 Softmax 推入梯度归零的饱和区。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "Transformer 基石：Scaled Dot-Product Attention 缩放原理",
        "source_url": "/constellation",
        "tags": ["大模型架构", "Transformer", "Attention", "数值稳定"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:gqa-kv-cache-ratio",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "对比 MHA、GQA 与 MQA 的单 Token KV Cache 字节账公式：为什么 GQA 能在几乎无损质量的前提下把 Decode 显存带宽压力砍掉 $4\\times\\sim 8\\times$？",
        "answer": (
            "设层数 $L$、Query 头数 $n_q$、KV 头数 $n_{kv}$、单头维度 $d_h$、每元素字节数 $b$（BF16 为 $2$），则单 Token 的总 KV Cache 体积为：\n\n"
            "$$\\text{Bytes}_{\\text{KV/token}} = 2 \\cdot L \\cdot n_{kv} \\cdot d_h \\cdot b$$\n\n"
            "- **MHA**（$n_{kv} = n_q$）：每头独享 K/V，表达力强但 Decode 阶段 KV 搬运量最大。\n"
            "- **MQA**（$n_{kv} = 1$）：所有 Query 头共享唯一一对 K/V，压缩最极致，但训练稳定性与长上下文精细检索略降。\n"
            "- **GQA**（$1 < n_{kv} < n_q$，组大小 $g = n_q / n_{kv}$）：如 Llama-3 70B 取 $n_q=64, n_{kv}=8$（$g=8$），KV Cache 与带宽直降 **$8\\times$**，同时保留分组多视角表达，且天然适配 8 卡 Tensor Parallelism（每卡整除 1 个 KV 头免跨卡复制）。"
        ),
        "key_insight": "GQA 通过每组 g 个 Query 共享 1 对 KV 头，把 KV 体积按 g 倍直降且精准对齐多卡 TP 切分。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "架构基石：MHA / GQA / MQA 与 KV Cache 显存账",
        "source_url": "/calculators",
        "tags": ["大模型架构", "GQA", "KV Cache", "大模型推理"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:rmsnorm-swiglu",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出 RMSNorm 与 SwiGLU 的数学表达式：为何 RMSNorm 去掉均值平移仍有效？SwiGLU 隐藏层维度为何通常设为 $\\frac{8}{3}d$ 而非 $4d$？",
        "answer": (
            "现代 Llama/Qwen/DeepSeek 主干普遍采用 **Pre-RMSNorm + SwiGLU**：\n\n"
            "$$\\text{RMSNorm}(x) = \\frac{x}{\\sqrt{\\frac{1}{d}\\sum_{i=1}^{d} x_i^2 + \\varepsilon}} \\odot \\gamma$$\n\n"
            "$$\\text{SwiGLU}(x) = \\Big( \\text{SiLU}(x W_{\\text{gate}}) \\odot (x W_{\\text{up}}) \\Big) W_{\\text{down}}, \\quad \\text{SiLU}(z) = z \\cdot \\sigma(z)$$\n\n"
            "- **RMSNorm 提速来源**：实验证明 LayerNorm 增益主要来自「尺度不变性」而非均值中心化；省去一次均值归约与减法，在 GPU 上可减少约 10%~20% 归一化开销。\n"
            "- **SwiGLU 维度 $\\frac{8}{3}d$ 账本**：标准两矩阵 FFN 参数量为 $2 \\cdot d \\cdot (4d) = 8d^2$；SwiGLU 有三个投影矩阵（gate/up/down），令 $3 \\cdot d \\cdot d_{\\text{ff}} = 8d^2$ 即得 $d_{\\text{ff}} = \\frac{8}{3}d$（工程上再向上对齐至 128 或 256 的倍数以吃满 Tensor Core）。"
        ),
        "key_insight": "RMSNorm 去均值保尺度不变降归约开销；SwiGLU 以 3 矩阵配 8d/3 隐维在等参下显著提升非线性表达。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "架构基石：RMSNorm 与 SwiGLU 参数等量推导",
        "source_url": "/constellation",
        "tags": ["大模型架构", "RMSNorm", "SwiGLU", "Transformer"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:flashattention-2-3-pipelining",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "FlashAttention-2 为何把外循环从 KV 块改成 Q 块？FlashAttention-3 在 Hopper GPU 上又靠哪两项硬件特性把利用率再推高至 75%+？",
        "answer": (
            "FlashAttention-1 外循环遍历 KV、内循环遍历 Q，导致每轮内循环都要反复读写全局输出 $O_i$ 并降低序列维并行度。**FA-2** 将外循环改为遍历 $Q$ 块、内循环遍历 $K, V$ 块：\n\n"
            "- **FA-2 三大提速**：(1) 整个内循环期间 $O_i$ 留在寄存器零写回，彻底消除多块写冲突；(2) 按序列维与 Head 维同时拆 Thread Block，提升短 Batch 长序列 SM 占用率；(3) 减少非矩阵乘（non-matmul）Rescaling FLOPs，让 Tensor Core 占比翻倍。\n"
            "- **FA-3（Hopper 专属）**：利用 **Warp Specialization + TMA 异步搬运**让 Producer/Consumer 重叠，并用 **Ping-Pong 调度**令一个 Warp Group 跑异步 WGMMA 时另一个算 Softmax；叠加 **FP8 块级非相干处理（Incoherent Processing）**，将精度误差降低 2.6×。"
        ),
        "key_insight": "FA-2 翻转 Q/KV 循环把输出锁死在寄存器，FA-3 借 Hopper TMA 与 Ping-Pong 调度重叠 Softmax 和 WGMMA。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "内核演进：FlashAttention-2 与 FlashAttention-3",
        "source_url": "/lab?preset=flash-attention",
        "tags": ["GPU内核", "FlashAttention", "Hopper", "大模型推理"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:ring-attention-context-parallel",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "Ring Attention（Context Parallelism）如何将超长序列切分到 $P$ 张卡上训练？通信与计算完全重叠的临界块长条件是什么？",
        "answer": (
            "将长度为 $N$ 的序列按 $P$ 卡均分为局部块 $c = N/P$：每张卡常驻本地 $Q_i$，并在环形拓扑上经 $P-1$ 轮异步点对点通信（`Isend`/`Irecv`）轮转接收其他卡的 $K_j, V_j$，同时用 Online-Softmax 增量更新局部输出。\n\n"
            "单块计算量为 $4 c^2 d$ FLOPs，单块通信量为 $2 c d \\cdot b$ Bytes（K 和 V 各一份）。通信被计算完全隐藏的临界条件为：\n\n"
            "$$\\frac{4 c^2 d}{F_{\\text{GPU}}} \\ge \\frac{2 c d \\cdot b}{B_{\\text{link}}} \\implies c \\ge \\frac{b \\cdot F_{\\text{GPU}}}{2 B_{\\text{link}}}$$\n\n"
            "- **因果掩码负载均衡**：朴素连续切分会导致前卡算力闲置（下三角有效块少），工程上采用 **Zig-Zag / Striped Ring Attention**（首尾配对分块），让每张卡精确分摊 50% 下三角计算量。"
        ),
        "key_insight": "Ring Attention 靠环状异步轮转 KV 块隐藏通信，Zig-Zag 首尾配对切分解决因果掩码负载倾斜。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "长上下文并行：Ring Attention 与 Zig-Zag 负载均衡",
        "source_url": "/constellation",
        "tags": ["分布式训练", "Ring Attention", "长上下文", "Context Parallel"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:chinchilla-scaling-laws",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出 Chinchilla 缩放律参数模型 $L(N, D)$ 及算力最优分配结论：为什么 Llama-3 8B 却用了 15T Token（近 $1875N$）远超 $20N$？",
        "answer": (
            "Hoffmann 等人拟合了受参数量 $N$、训练 Token 数 $D$ 与不可约语料熵 $E$ 共同约束的交叉熵损失：\n\n"
            "$$L(N, D) = E + \\frac{A}{N^\\alpha} + \\frac{B}{D^\\beta}, \\quad C \\approx 6 N D$$\n\n"
            "在固定训练算力 $C$ 下求解最小化问题（实测 $\\alpha \\approx 0.34, \\beta \\approx 0.28$ 接近对称），得到 **Chinchilla 训练算力最优律**：\n\n"
            "$$N_{\\text{opt}} \\propto C^{0.5}, \\quad D_{\\text{opt}} \\propto C^{0.5}, \\quad D_{\\text{opt}} \\approx 20 N_{\\text{opt}}$$\n\n"
            "- **为何现代模型刻意「过训练」**：Chinchilla 只最小化**单次训练成本**，忽略了上线后数亿次推理调用的累计 FLOPs。引入推理总量 $I_{\\text{inf}}$ 后的 **Inference-Aware Scaling** 倾向训练更小参数 $N$ 但喂入海量高质量数据 $D \\gg 20N$，以一次多花训练算力换取长期线上更低延迟与显存成本。"
        ),
        "key_insight": "Chinchilla 仅最小化训练 FLOPs（D≈20N）；计入海量线上推理账单后，过训练小参数模型全局总成本更低。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "缩放律基石：Chinchilla 与推理感知过训练",
        "source_url": "/calculators",
        "tags": ["Scaling Laws", "Chinchilla", "预训练", "大模型架构"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:gated-deltanet-mamba2-ssd",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "Mamba-2 的状态空间对偶（SSD）与 Gated DeltaNet 的在线状态矩阵更新式是什么？Delta Rule 为何能克服朴素线性注意力的记忆覆盖缺陷？",
        "answer": (
            "朴素线性注意力仅做累加 $S_t = S_{t-1} + v_t k_t^\\top$，当序列长度超过状态维度 $d$ 时，新旧键值直接混叠串扰。\n\n"
            "- **Mamba-2 SSD（标量衰减对偶）**：$S_t = \\alpha_t S_{t-1} + v_t k_t^\\top$，通过标量遗忘门 $\\alpha_t \\in (0,1)$ 衰减旧记忆，等价于带半可分掩码（Semiseparable Mask）的结构化矩阵乘，可高效复用 Tensor Core 分块并行。\n"
            "- **Gated DeltaNet（门控 Delta 规则）**：先检索当前状态对键 $k_t$ 的旧预测 $S_{t-1} k_t$，再按误差做精准擦除并写入新值：\n\n"
            "$$S_t = \\alpha_t S_{t-1}\\left(I - \\beta_t k_t k_t^\\top\\right) + \\beta_t v_t k_t^\\top$$\n\n"
            "- **核心直觉**：相比纯衰减的全局遗忘，Delta Rule 实现了**按 Key 定向覆盖更新**，大幅提升长序列键值检索（MQAR）与上下文联想记忆容量。"
        ),
        "key_insight": "Gated DeltaNet 将全局门控遗忘与按 Key 精准擦写的 Delta Rule 结合，以线性复杂度显著缓解状态记忆混叠。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "线性注意力前沿：Mamba-2 SSD 与 Gated DeltaNet",
        "source_url": "/constellation",
        "tags": ["大模型架构", "Mamba-2", "DeltaNet", "线性注意力"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:kv-cache-quant-attention-sink",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "流式长上下文推理中为什么直接做朴素滑动窗口（Sliding Window）会导致困惑度瞬间崩塌？Attention Sink 如何仅保留 4 个初始 Token 就修复？",
        "answer": (
            "由于 Softmax 归一化强制要求每行注意力权重之和严格等于 $1$：\n\n"
            "$$\\sum_{j=1}^{t} \\text{softmax}\\left(\\frac{q_t^\\top k_j}{\\sqrt{d_k}}\\right) = 1$$\n\n"
            "当当前 Token 并不需要强关注上下文中任何具体实词时，模型必须把多余的注意力概率质量「倾倒」到一个几乎所有位置都可见的安全垃圾桶——即序列最开头的 1~4 个初始 Token（**Attention Sink**）。\n\n"
            "- **滑动窗口崩塌原因**：一旦窗口向前滑动把前几个初始 Token 逐出 KV Cache，Softmax 失去概率吸收槽，被迫将巨大权重错误分配给窗口内无关词，导致分布剧烈漂移与输出乱码。\n"
            "- **StreamingLLM 解法**：在环形缓存中永久钉住前 $4$ 个 Sink Token 的 KV，再拼接最近 $W$ 个滑动窗口 Token，即可稳定外推至百万级流式长度。"
        ),
        "key_insight": "Softmax 概率和恒为 1 催生了吸收冗余权重的 Attention Sink，保留首 4 个锚点即可稳住无限滑动窗。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "长上下文推理：Attention Sink 与 StreamingLLM",
        "source_url": "/constellation",
        "tags": ["大模型推理", "KV Cache", "Attention Sink", "长上下文"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:adamw-decoupled-weight-decay",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "Adam + L2 正则与 AdamW（解耦权重衰减）在数学上为何不等价？写出两者的参数更新步并说明对大模型泛化的影响。",
        "answer": (
            "在自适应学习率优化器中，二阶矩预条件器 $v_t$ 会对梯度各分量按 $\\frac{1}{\\sqrt{\\hat{v}_t}+\\varepsilon}$ 重新缩放：\n\n"
            "- **Adam + L2 正则**：先将 $\\lambda \\theta_{t-1}$ 加进梯度 $g_t \\leftarrow g_t + \\lambda \\theta_{t-1}$，结果衰减项也被 $\\sqrt{\\hat{v}_t}$ 除掉——梯度大的权重实际受到更弱的衰减，正则力度随历史梯度畸变。\n"
            "- **AdamW（解耦权重衰减）**：将权重衰减完全剥离出梯度矩估计，直接按固定比例收缩参数：\n\n"
            "$$\\theta_t = \\theta_{t-1} - \\eta_t \\left( \\frac{\\hat{m}_t}{\\sqrt{\\hat{v}_t} + \\varepsilon} + \\lambda \\theta_{t-1} \\right)$$\n\n"
            "- **工程细节**：预训练通常不对 1D Bias、RMSNorm/LayerNorm 增益参数施加 Weight Decay，避免破坏归一化尺度；在超长训练中权重衰减还决定了有效学习率稳态范数。"
        ),
        "key_insight": "AdamW 把权重衰减移出二阶矩缩放，让所有参数享受一致的正则收缩率而非被历史梯度扭曲。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "优化器基石：AdamW 解耦权重衰减原理",
        "source_url": "/lab?preset=muon-vs-adamw",
        "tags": ["优化器", "AdamW", "预训练", "正则化"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:sae-mech-interp-superposition",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "机制可解释性中，稀疏自编码器（SAE）如何拆解残差流中的多义神经元叠加态（Superposition）？写出其重构与稀疏损失函数。",
        "answer": (
            "由于真实世界语义特征数 $M$ 远大于模型隐藏维 $d$（$M \\gg d$），神经网络利用高维空间中存在指数级近似正交方向的特性，将多个稀疏概念线性叠加进同一组神经元（Superposition），导致单神经元多义不可读。\n\n"
            "**SAE** 将激活向量 $x \\in \\mathbb{R}^d$ 编码至高维稀疏字典 $f(x) \\in \\mathbb{R}^M$（$M = 8d \\sim 64d$）再线性重构：\n\n"
            "$$f(x) = \\text{ReLU}(W_{\\text{enc}}(x - b_{\\text{dec}}) + b_{\\text{enc}}), \\quad \\hat{x} = W_{\\text{dec}} f(x) + b_{\\text{dec}}$$\n\n"
            "$$\\mathcal{L}_{\\text{SAE}} = \\|x - \\hat{x}\\|_2^2 + \\lambda \\|f(x)\\|_1$$\n\n"
            "- **改进变体**：为克服 $L_1$ 惩罚造成的特征激活幅值缩水（Shrinkage），前沿采用 **JumpReLU SAE** 或 **TopK SAE** 直接约束 $L_0$ 稀疏度，提取出高度单义（Monosemantic）且可直接用于方向 Steering 干预的概念特征。"
        ),
        "key_insight": "SAE 用过完备稀疏字典解缠高维叠加激活，把多义神经元分解成可解释、可干预的单义概念方向。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "机制可解释性基石：叠加态与稀疏自编码器 SAE",
        "source_url": "/constellation",
        "tags": ["机制可解释性", "SAE", "叠加态", "安全与对齐"],
        "difficulty": "advanced",
    },
    # =========================================================================
    # 27–36：分布式训练、低比特量化、GPU 内核与高吞吐推理系统
    # =========================================================================
    {
        "id": "foundation:zero-1-2-3-fsdp2",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "混合精度 AdamW 训练的 `16Ψ` 字节静态显存账由哪四部分组成？ZeRO-1/2/3 与 PyTorch FSDP2 各自切分了什么、带来多少通信量？",
        "answer": (
            "设模型参数量为 $\\Psi$，FP16/BF16 混合精度 + FP32 主权重 AdamW 的每参数静态显存为 **$16\\Psi$ Bytes**：\n\n"
            "- BF16 参数 $2\\Psi$ + BF16 梯度 $2\\Psi$ + FP32 优化器状态（主权重 $4\\Psi$ + 一阶矩 $m\\, 4\\Psi$ + 二阶矩 $v\\, 4\\Psi$）$= 16\\Psi$。\n\n"
            "在 $N_d$ 卡数据并行下，各级 ZeRO 的单卡静态显存与每步通信量对比：\n\n"
            "$$M_{\\text{ZeRO-1}} = 4\\Psi + \\frac{12\\Psi}{N_d}, \\quad M_{\\text{ZeRO-2}} = 2\\Psi + \\frac{14\\Psi}{N_d}, \\quad M_{\\text{ZeRO-3}} = \\frac{16\\Psi}{N_d}$$\n\n"
            "- **通信量账**：ZeRO-1/2 与 DDP 同为 $2\\Psi$（Reduce-Scatter + AllGather）；ZeRO-3 前反向各多一次参数 AllGather，总通信升至 $3\\Psi$（换取线性显存缩减）。\n"
            "- **FSDP2（DTensor）进化**：放弃 FSDP1 的扁平 `FlatParameter` 大块拼接，改用逐张量 `DTensor` 按 dim-0 切分，实现更干净的异步预取、免重排 Checkpoint 与 torch.compile 友好融合。"
        ),
        "key_insight": "混合精度 AdamW 占 16Ψ 字节（优化器占 75%），ZeRO-3/FSDP2 用 1.5× 通信换取参数梯度状态全量分片。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "分布式训练基石：16Ψ 显存账与 ZeRO / FSDP2",
        "source_url": "/calculators",
        "tags": ["分布式训练", "ZeRO", "FSDP2", "显存优化"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:tensor-pipeline-expert-parallel",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "大规模训练中 TP（张量并行）、PP（流水线并行）与 EP（专家并行）的通信原语各是什么？为什么 TP 必须锁死在单机 NVLink 内，而 PP/EP 可跨机？",
        "answer": (
            "三类模型并行切分不同维度，决定了截然不同的通信模式与带宽敏感度：\n\n"
            "- **TP（Tensor Parallelism）**：按行/列切分单层 MLP 与 Attention 权重，每层前向和反向各需 2 次阻塞式 **AllReduce**（或 Sequence Parallel 下的 AllGather + Reduce-Scatter），通信量与隐藏维和序列长度成正比：$O(B S H)$，极度依赖单机 900 GB/s 级 **NVLink**。\n"
            "- **PP（Pipeline Parallelism）**：按层切分模型，仅在阶段边界做点对点 **P2P Send/Recv** 传递激活张量，通信量最小，非常适合跨机 InfiniBand/RoCE 互联。\n"
            "- **EP（Expert Parallelism）**：将 MoE 专家分散至多卡，通过 **All-to-All** 按路由表派发与回收 Token；配合 DeepEP 双流微批重叠（如 DualPipe），可将跨节点 All-to-All 隐藏在 GEMM 计算之后。"
        ),
        "key_insight": "TP 逐层阻塞 AllReduce 锁死机内 NVLink，PP 边界点对点极省带宽，EP 用 All-to-All 支撑万亿稀疏 MoE。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "万卡集群基石：TP / PP / EP 通信拓扑分工",
        "source_url": "/calculators",
        "tags": ["分布式训练", "Tensor Parallel", "Pipeline Parallel", "Expert Parallel"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:pipeline-bubble-1f1b",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出 GPipe 流水线并行的气泡率（Bubble Fraction）公式，并解释 1F1B 与 Interleaved 1F1B 如何降低激活显存与气泡占比？",
        "answer": (
            "设流水线级数为 $p$，单个 Global Batch 切分为 $m$ 个 Micro-Batch，忽略 P2P 延迟时 GPipe 的气泡率为：\n\n"
            "$$R_{\\text{bubble}}^{\\text{GPipe}} = \\frac{p - 1}{m + p - 1}$$\n\n"
            "- **GPipe 的显存痛点**：必须先把全部 $m$ 个微批前向算完才开始反向，Stage 0 需同时缓存 $m$ 份激活，显存随 $m$ 线性爆炸。\n"
            "- **1F1B（One Forward One Backward）**：稳态期每完成 1 个微批前向立即执行 1 个早期微批反向并释放其激活，在保持气泡率不变的前提下将峰值激活缓存从 $O(m)$ 压降至 **$O(p)$**。\n"
            "- **Interleaved 1F1B（虚拟阶段 $v$）**：每卡持有 $v$ 个不连续虚拟层块，将气泡率再压缩 $v$ 倍至 $\\frac{p-1}{vm + p - 1}$（代价是 P2P 通信次数增加 $v$ 倍）；**Zero-Bubble** 则把反向拆为输入梯度 $B$ 与权重梯度 $W$，用 $W$ 精准填平剩余气泡。"
        ),
        "key_insight": "1F1B 把流水线激活缓存从 O(m) 压到 O(p)，Interleaved 虚拟分块与 Zero-Bubble B/W 拆分进一步消灭气泡。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "分布式训练基石：流水线气泡率与 1F1B 调度",
        "source_url": "/constellation",
        "tags": ["分布式训练", "Pipeline Parallel", "1F1B", "Zero-Bubble"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:fp8-gemm-blockwise-scaling",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "FP8 训练中 `E4M3` 与 `E5M2` 两种格式如何分工？DeepSeek-V3 为何弃用 Tensor 级缩放，改用细粒度 Tile/Block 缩放与高精度累加？",
        "answer": (
            "FP8 仅 8 比特，必须在精度（尾数 $M$）与动态范围（指数 $E$）间拆分职责：\n\n"
            "- **E4M3**（最大正规数 $448$）：精度高、范围窄，用于**前向激活与权重**；\n"
            "- **E5M2**（最大正规数 $57344$，与 FP16 指数同宽）：范围广、抗下溢，用于**反向梯度**。\n\n"
            "给定缩放因子 $s_g = \\frac{\\max(|X_g|)}{\\text{FP8}_{\\max}}$，细粒度量化表示为：\n\n"
            "$$\\hat{X}_g = s_g \\cdot \\text{quant}_{\\text{FP8}}\\left(\\frac{X_g}{s_g}\\right)$$\n\n"
            "- **细粒度缩放的意义**：Transformer 激活常存在少量极大离群值（Outliers）；若整张量共用一个 $s$，其余 99% 正常值会被压成 $0$ 下溢。DeepSeek-V3 对激活按 $1\\times 128$ 块、权重按 $128\\times 128$ 块独立在线缩放，并每 $N_c=4$ 次 WGMMA 将片上低精累加器定期提升回 **FP32 CUDA Core** 累加，消除长 $K$ 维误差累积。"
        ),
        "key_insight": "FP8 以 E4M3 保前向精度、E5M2 护梯度范围，靠 1×128 细粒度块缩放隔离离群值并借 FP32 定期提升防累加漂移。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "低精度算力基石：FP8 格式分工与细粒度块缩放",
        "source_url": "/calculators",
        "tags": ["量化", "FP8", "DeepSeek", "GPU内核"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:awq-gptq-quantization",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "W4A16 权重量化中，GPTQ 与 AWQ 降低层输出重构误差 $\\|WX - \\hat{W}X\\|_2^2$ 的数学路径有何本质不同？",
        "answer": (
            "两者都以最小化校准集上的逐层输出失真 $\\min_{\\hat{W}} \\|W X - \\hat{W} X\\|_F^2$ 为目标，但路线截然不同：\n\n"
            "- **GPTQ（二阶 Hessian 逐列误差补偿）**：基于近似 Hessian 矩阵 $H = 2 X X^\\top$，量化第 $q$ 列权重产生误差后，按闭式二阶公式把误差补偿到尚未量化的剩余列 $F$：\n\n"
            "$$\\delta_F = -\\frac{w_q - \\text{quant}(w_q)}{[H^{-1}]_{qq}} \\cdot (H^{-1})_{q, F}$$\n\n"
            "- **AWQ（激活感知等价通道缩放）**：观察到仅 ~1% 对应超大激活幅值的显著权重通道决定精度；若直接对其保留 FP16 会破坏硬件规整性，于是引入逐通道缩放向量 $s$ 做数学等价变换：\n\n"
            "$$W X = (W \\cdot \\text{diag}(s))(\\text{diag}(s)^{-1} X)$$\n\n"
            "放大显著通道权重使其相对量化步长误差变小，且逆缩放可融合进前一层 RMSNorm，无需反向传播也不易过拟合校准集。"
        ),
        "key_insight": "GPTQ 借 Hessian 逆矩阵把已量化列的误差补偿给未量化列，AWQ 用激活感知通道缩放等价保护 1% 显著权重。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "量化基石：GPTQ 二阶补偿与 AWQ 激活感知缩放",
        "source_url": "/compare",
        "tags": ["量化", "AWQ", "GPTQ", "大模型推理"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:pd-disaggregation-chunked-prefill",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "为什么传统混部推理中一个长 Prompt Prefill 会让同机所有在线 Decode 用户的 TPOT 尖峰飙升？Chunked Prefill 与 PD 分离各如何破解？",
        "answer": (
            "Prefill 属于 **Compute-Bound**（动辄独占 GPU 数百毫秒），而 Decode 属于 **Memory-Bound**（每步需控制在 $20\\sim 50\\text{ms}$ 以满足 TPOT SLA）。两者混在同一 GPU 时会产生严重的 **Prefill-Decode 干扰（Interference）**：\n\n"
            "- **Chunked Prefill（分块预填充）**：将长 Prompt 切成固定大小 Chunk（如 512~2048 Token），与当前所有在飞 Decode Token 打包进同一次 Forward，用 Prefill 算力吃满 Tensor Core 同时将单步时延锁在可控上界。\n"
            "- **PD 分离（Prefill-Decode Disaggregation，如 DistServe / Mooncake）**：物理拆分为专职 Prefill 集群（小 TP、高算力）与专职 Decode 集群（大 Batch、高带宽/EP），Prefill 完成后通过 **RDMA / NVLink 异步直传 KV Cache**。只要传输耗时满足：\n\n"
            "$$T_{\\text{KV-xfer}} = \\frac{\\text{Bytes}_{\\text{KV}}}{B_{\\text{RDMA}}} \\ll T_{\\text{prefill}}$$\n\n"
            "即可通过逐层流水传输彻底掩盖迁移开销，同时独立优化 TTFT 与 TPOT 双 SLO。"
        ),
        "key_insight": "Chunked Prefill 用分块消除长提示卡顿，PD 分离则物理隔离算力型与带宽型集群并借 RDMA 流水移交 KV。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "推理系统基石：Chunked Prefill 与 PD 分离架构",
        "source_url": "/lab?preset=chunked-prefill",
        "tags": ["大模型推理", "PD分离", "Chunked Prefill", "SLO"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:triton-coalescing-bank-conflict",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "编写 CUDA / Triton 算子时，什么是全局内存合并访存（Coalescing）与 Shared Memory Bank Conflict？为什么给 $32\\times 32$ 共享内存矩阵加 1 列 Padding 就能消灭 32 倍串行化？",
        "answer": (
            "GPU 以 32 线程 **Warp** 为单位锁步发射访存指令，两级存储各有严苛硬件对齐规则：\n\n"
            "1. **全局内存合并访存（Coalescing）**：同一 Warp 32 线程访问连续地址时，硬件将 32 次请求合并为极少数 **128B Cache Line** 事务；若跨步（Strided）访存，会放大事务数导致有效 HBM 带宽暴跌数倍。\n"
            "2. **Shared Memory Bank Conflict**：片上 SRAM 被划分为 **32 个 4B 宽度的 Bank**，地址字索引 $k$ 映射到 $\\text{Bank}(k) = k \\bmod 32$。\n\n"
            "$$\\text{列读 } \\texttt{tile[tid][0]}:\\; \\text{Bank}(32 \\cdot \\text{tid}) = 0 \\implies 32\\text{ 路串行冲突}$$\n\n"
            "$$\\text{加 Padding } \\texttt{tile[32][33]}:\\; \\text{Bank}(33 \\cdot \\text{tid}) = \\text{tid} \\bmod 32 \\implies 0\\text{ 冲突单周期完成}$$\n\n"
            "- **进阶做法**：现代 CUTLASS / Triton 常用 **XOR Swizzle** 替代 Padding，在不浪费额外 SRAM 容量的前提下彻底打散 Bank 冲突。"
        ),
        "key_insight": "全局访存靠连续地址合并进 128B 缓存行，片上 SRAM 靠 +1 Padding 或 XOR Swizzle 避开 32-Bank 串行冲突。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "GPU 内核基石：合并访存与 Shared Memory Bank Conflict",
        "source_url": "/constellation",
        "tags": ["GPU内核", "Triton", "CUDA", "访存优化"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:allreduce-ring-bandwidth",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "推导出 Ring AllReduce 每张卡的总通信字节数公式，并解释为何它在带宽受限（大张量）场景下达到了理论最优且几乎不随卡数 $N$ 膨胀？",
        "answer": (
            "将总大小为 $M$ Bytes 的梯度张量均分为 $N$ 份（每份 $M/N$），$N$ 张卡连成逻辑环并执行两阶段：\n\n"
            "1. **Reduce-Scatter**（$N-1$ 步）：每步各卡向下一跳发送 $M/N$ 并累加接收块，结束后每卡各持有 $1/N$ 份完整归约结果。\n"
            "2. **AllGather**（$N-1$ 步）：每步各卡将完整块沿环广播，结束后全部卡获得完整归约张量。\n\n"
            "每张卡单向发送总数据量（以及总耗时）为：\n\n"
            "$$V_{\\text{ring}} = 2 \\cdot \\frac{N - 1}{N} M, \\quad T_{\\text{ring}} = 2(N-1)\\alpha + 2\\frac{N-1}{N}\\frac{M}{B}$$\n\n"
            "- **带宽最优与延迟短板**：当 $N\\to\\infty$ 时带宽项趋于常数 $2M/B$（无视规模增长，达到单链路带宽下界）；但延迟项 $2(N-1)\\alpha$ 随卡数线性增大，因此在千卡集群或小张量场景下 NCCL 会自动切为 **Tree AllReduce**（延迟项降至 $O(\\log N)$）。"
        ),
        "key_insight": "Ring AllReduce 每卡仅发 2(N-1)/N·M 字节达带宽最优，但在超大集群小消息下需换 Tree 算法降 O(N) 延迟。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "集合通信基石：Ring AllReduce 与 Tree 延迟权衡",
        "source_url": "/constellation",
        "tags": ["分布式训练", "AllReduce", "NCCL", "集合通信"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:continuous-batching-in-flight",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "静态批处理（Static Batching）为何在线上 LLM 服务中造成严重 GPU 空转？Iteration-Level Continuous Batching 如何实现 5~10× 吞吐提升？",
        "answer": (
            "在线对话请求的输出长度服从极度偏斜的长尾分布（从 20 Token 到 4000 Token 不等）。\n\n"
            "- **静态批处理的空泡浪费**：同批 $B$ 个请求必须等最长请求吐出 `<EOS>` 才能整批释放，设第 $i$ 条输出长度为 $L_i$，则静态批的有效算力利用率仅为：\n\n"
            "$$\\eta_{\\text{static}} = \\frac{\\sum_{i=1}^{B} L_i}{B \\cdot \\max_i L_i}$$\n\n"
            "一旦批内混入一条超长推理链，其余短请求对应的槽位全被填充 `<PAD>` 白烧带宽。\n"
            "- **Continuous Batching（Orca / vLLM 范式）**：将调度粒度从「整条请求」细化到「**单次解码迭代（Iteration）**」——任意请求只要命中 `<EOS>` 立刻退出释放 KV Block，队列中等待的新请求在下一轮迭代无缝插槽补位，使有效 Batch Size 持续紧贴显存带宽拐点。"
        ),
        "key_insight": "Continuous Batching 把调度粒度下沉到单步 Token 迭代，彻底消除长尾请求拖累整批空转的填充气泡。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "推理调度基石：Continuous Batching 迭代级调度",
        "source_url": "/lab?preset=chunked-prefill",
        "tags": ["大模型推理", "Continuous Batching", "vLLM", "吞吐优化"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:prefix-kv-cache-radix-math",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "在多轮 Agent 工具调用循环中，如果每轮仅追加 $d$ 个新 Token 而总上下文已有 $N$ 步，开启 Prefix KV Cache（如 RadixAttention）与未开启的累计 Prefill 计算量分别是多少？",
        "answer": (
            "假设一个 $T$ 轮 Agent 任务起始系统提示 + 工具定义占 $S_0$，每轮追加 $d$ 个思考与观测 Token，则第 $t$ 轮上下文长度为 $L_t = S_0 + (t-1)d$：\n\n"
            "- **未命中 Prefix Cache**：每轮从头重算全部前缀，累计 Prefill Token 呈**二次爆炸**：\n\n"
            "$$\\text{Tokens}_{\\text{no-cache}} = \\sum_{t=1}^{T} (S_0 + (t-1)d) = T S_0 + \\frac{T(T-1)}{2} d = O(T^2)$$\n\n"
            "- **命中 Prefix Cache（SGLang RadixAttention / 商云 Prompt Caching）**：每轮仅对增量 $d$ 个 Token 做 Prefill，总计降至**线性 $O(T)$**：\n\n"
            "$$\\text{Tokens}_{\\text{cached}} = S_0 + (T - 1) d$$\n\n"
            "- **上下文工程铁律**：绝不要在 System Prompt 头部塞动态变化的时间戳或随机 UUID，也不要频繁改动工具列表顺序，否则首部单字节变更就会导致整棵 Radix 前缀树缓存雪崩失效。"
        ),
        "key_insight": "Prefix KV Cache 把多轮 Agent 累计 Prefill 从 O(T²) 压回 O(T)，保持前缀字节稳定是上下文工程第一铁律。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "Agent 成本基石：Prefix KV Cache 与前缀稳定性数学",
        "source_url": "/benchmarks",
        "tags": ["Agent工程", "Prefix Caching", "上下文工程", "大模型推理"],
        "difficulty": "intermediate",
    },
    # =========================================================================
    # 37–46：强化学习、后训练对齐、校准与推理期扩展
    # =========================================================================
    {
        "id": "foundation:gae-bias-variance",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出广义优势估计（GAE, Generalized Advantage Estimation）的公式，并说明超参数 $\\lambda \\in [0, 1]$ 如何连续调节偏差与方差？",
        "answer": (
            "定义时刻 $t$ 的单步时序差分残差（TD Error）为 $\\delta_t = r_t + \\gamma V(s_{t+1}) - V(s_t)$，GAE 将所有 $k$-步 TD 优势按指数衰减 $\\lambda$ 加权平均：\n\n"
            "$$\\hat{A}_t^{\\text{GAE}(\\gamma, \\lambda)} = \\sum_{l=0}^{\\infty} (\\gamma \\lambda)^l \\delta_{t+l}$$\n\n"
            "- **极端 $\\lambda = 0$**：退化为单步 TD 优势 $\\hat{A}_t = \\delta_t$，**方差极低**，但高度依赖 Critic $V(s)$ 的准确性，若价值网络不准会引入显著**偏差**。\n"
            "- **极端 $\\lambda = 1$**：退化为蒙特卡洛回报减基线 $\\sum_{l=0}^{\\infty} \\gamma^l r_{t+l} - V(s_t)$，**几乎无偏**，但长轨迹随机奖励累加导致**方差极大**。\n"
            "- **工程经验**：经典控制与 LLM PPO 常取 $\\gamma \\in [0.99, 1.0],\\; \\lambda \\approx 0.95$；而在大模型仅句尾给稀疏结果奖励时，$\\lambda=1$ 配合无 Critic 组内均值便自然演化出 GRPO。"
        ),
        "key_insight": "GAE 用 (γλ)^l 指数加权未来 TD 残差，在 λ=0（低方差有偏）与 λ=1（无偏高方差）间连续插值。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "强化学习基石：GAE 广义优势估计",
        "source_url": "/constellation",
        "tags": ["强化学习", "GAE", "PPO", "偏差方差"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:trpo-natural-gradient",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出 TRPO（信任域策略优化）的二阶约束最优化问题及自然策略梯度闭式步长，说明它如何绕开直接对百万维 Fisher 矩阵求逆？",
        "answer": (
            "TRPO 在每次更新时显式限制新旧策略的平均 KL 散度不超过信任半径 $\\delta$：\n\n"
            "$$\\max_{\\Delta\\theta} \\; g^\\top \\Delta\\theta \\quad \\text{s.t.} \\quad \\frac{1}{2} \\Delta\\theta^\\top F \\Delta\\theta \\le \\delta$$\n\n"
            "其中 $g$ 为策略梯度，$F = \\mathbb{E}[\\nabla \\log\\pi \\nabla \\log\\pi^\\top]$ 为 Fisher 信息矩阵。拉格朗日求解给出自然梯度更新方向与步长：\n\n"
            "$$\\Delta\\theta^* = \\sqrt{\\frac{2\\delta}{g^\\top F^{-1} g}} \\, F^{-1} g$$\n\n"
            "- **免求逆核心技巧**：无需显式构建 $O(|\\theta|^2)$ 的 $F$ 或求逆 $F^{-1}$，而是利用 **Hessian-Vector Product（HVP）** 以两次自动微分算出 $Fx$，再跑 10 步**共轭梯度（Conjugate Gradient）**解出 $x \\approx F^{-1} g$，最后配合回溯线搜索校验真实 KL 与替代目标提升。"
        ),
        "key_insight": "TRPO 用共轭梯度加 Hessian-向量积近似自然梯度 F⁻¹g，在不显式构造 Fisher 矩阵下实现单调策略改进。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "强化学习基石：TRPO 二阶信任域与自然梯度",
        "source_url": "/constellation",
        "tags": ["强化学习", "TRPO", "自然梯度", "信任域"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:schulman-kl-k3",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "大模型后训练（如 GRPO）计算每 Token KL 正则时，为什么普遍选用 Schulman 的 $k_3$ 估计量而不是最直观的 $k_1 = -\\log r$？",
        "answer": (
            "设采样来自当前策略 $x \\sim \\pi_\\theta$，令概率比 $r = \\frac{\\pi_{\\text{ref}}(x)}{\\pi_\\theta(x)}$，我们需要估计 $D_{\\text{KL}}(\\pi_\\theta \\| \\pi_{\\text{ref}}) = \\mathbb{E}_{x \\sim \\pi_\\theta}[-\\log r]$：\n\n"
            "- **朴素估计 $k_1 = -\\log r$**：虽然无偏，但单样本可正可负且方差极大。\n"
            "- **平方近似 $k_2 = \\frac{1}{2}(\\log r)^2$**：非负低方差，但在 $r$ 偏离 $1$ 时有偏。\n"
            "- **Schulman $k_3$ 估计量**（加入零期望控制变量 $r - 1$）：\n\n"
            "$$k_3 = (r - 1) - \\log r = \\frac{\\pi_{\\text{ref}}(x)}{\\pi_\\theta(x)} - \\log \\frac{\\pi_{\\text{ref}}(x)}{\\pi_\\theta(x)} - 1$$\n\n"
            "- **两大黄金性质**：(1) 因 $\\mathbb{E}_{\\pi_\\theta}[r] = 1$，故 $\\mathbb{E}[k_3] = D_{\\text{KL}}$ **严格无偏**；(2) 由凸函数不等式 $e^u \\ge 1 + u$ 知 $k_3 \\ge 0$ **处处非负**，且在 $r \\approx 1$ 附近二阶逼近 $k_2$，方差远低于 $k_1$。"
        ),
        "key_insight": "Schulman k3 通过加入零均值控制变量 (r-1)，同时做到严格无偏、单样本恒非负与低方差。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "后训练数学基石：Schulman k3 KL 散度估计量",
        "source_url": "/lab?preset=grpo-vs-ppo",
        "tags": ["强化学习", "KL散度", "GRPO", "后训练"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:dr-grpo-dapo-rloo",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "Dr.GRPO、DAPO 与 RLOO 分别修复了原始 GRPO 的哪些隐蔽数学偏差（长度偏置、难度偏置、熵坍塌与全对全错空组）？",
        "answer": (
            "在长思维链 RLVR 大规模训练中，原始 GRPO 暴露了四类系统性缺陷并催生了三大核心改进：\n\n"
            "1. **Dr.GRPO（去长度与难度偏置）**：原 GRPO 对每条样本除以各自长度 $|o_i|$ 且除以组内标准差 $\\text{std}(r)$——这导致**答错的样本被拉长以稀释负梯度**（废话暴涨），且难题/易题（方差小）被过度放大。Dr.GRPO 移除 $\\text{std}$ 除数并改用全局固定常数归一化长度。\n"
            "2. **DAPO（Clip-Higher + 动态采样 + Token 级平均）**：将上界 $\\epsilon_{\\text{high}}$ 放宽至 $0.28$（下界保持 $0.20$）以保护低概率探索 Token 不被截断而**防止熵坍塌**；并动态过滤掉全对或全错（$\\text{std}=0$）的无效 Prompt 组。\n"
            "3. **RLOO（Leave-One-Out 基线）**：用组内**其余 $K-1$ 条样本均值**作为无偏基线：\n\n"
            "$$\\hat{A}_i^{\\text{RLOO}} = r_i - \\frac{1}{K - 1} \\sum_{j \\ne i} r_j$$\n\n"
            "彻底避免把 $r_i$ 自身掺进基线引入的自相关缩放缩水。"
        ),
        "key_insight": "Dr.GRPO 消除错题变长的长度偏置，DAPO 用 Clip-Higher 保探索熵并滤空组，RLOO 用留一法构造无偏基线。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "后训练前沿：Dr.GRPO、DAPO 与 RLOO 去偏机制",
        "source_url": "/lab?preset=grpo-vs-ppo",
        "tags": ["强化学习", "Dr.GRPO", "DAPO", "RLOO"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:simpo-kto-preference",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "SimPO 与 KTO 分别如何突破 DPO「必须驻留参考模型 $\\pi_{\\text{ref}}$」和「必须成对标注 $(y_w, y_l)$」的两大工程束缚？",
        "answer": (
            "- **SimPO（Simple Preference Optimization）**：直接用当前策略的**长度归一化平均对数似然**充当隐式奖励，并引入目标边际 $\\gamma > 0$：\n\n"
            "$$\\mathcal{L}_{\\text{SimPO}} = -\\mathbb{E}\\left[\\log \\sigma\\left(\\frac{\\beta}{|y_w|}\\log\\pi_\\theta(y_w\\mid x) - \\frac{\\beta}{|y_l|}\\log\\pi_\\theta(y_l\\mid x) - \\gamma\\right)\\right]$$\n\n"
            "省去参考模型推理与显存，同时消除 DPO 训练奖励与推理平均对数似然间的长度失配。\n"
            "- **KTO（Kahneman-Tversky Optimization）**：借前景理论的价值函数 $v(z)$，只需**单条好/坏二元反馈（点赞/点踩）**即可优化，无需配对样本：\n\n"
            "$$\\mathcal{L}_{\\text{KTO}} = \\mathbb{E}[\\lambda_y - v(x, y)], \\quad z_0 = \\mathbb{E}_{x'\\sim D}[D_{\\text{KL}}(\\pi_\\theta \\| \\pi_{\\text{ref}})]$$\n\n"
            "天然契合线上真实用户的海量单点点赞/点踩日志，并赋予坏样本更高损失厌恶权重 $\\lambda_U > \\lambda_D$。"
        ),
        "key_insight": "SimPO 用长度归一似然与边际 γ 砍掉参考模型，KTO 借前景理论把成对偏好降维成线上单点点赞/点踩。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "偏好对齐演进：SimPO 与 KTO 损失函数",
        "source_url": "/constellation",
        "tags": ["强化学习", "SimPO", "KTO", "偏好优化"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:offline-rl-cql",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "离线强化学习（Offline RL）直接跑标准 Q-Learning 为什么会因分布外（OOD）动作导致 $Q$ 值灾难性高估？CQL 保守 Q 学习公式如何压制？",
        "answer": (
            "在无法与环境在线交互试错的离线数据集 $\\mathcal{D}$ 上，贝尔曼更新中的 $\\max_{a'} Q(s', a')$ 会系统性挑中数据集中从未见过的 OOD 动作——由于缺乏真实负反馈纠偏，函数逼近误差会被不断自举放大，策略随之崩溃。\n\n"
            "**CQL（Conservative Q-Learning）** 在标准贝尔曼误差外叠加一项保守正则项：\n\n"
            "$$\\min_Q \\; \\alpha \\left( \\mathbb{E}_{s \\sim \\mathcal{D}}\\left[\\log \\sum_a \\exp Q(s,a)\\right] - \\mathbb{E}_{(s,a)\\sim \\mathcal{D}}[Q(s,a)] \\right) + \\frac{1}{2}\\mathbb{E}_{\\mathcal{D}}\\left[(Q - \\hat{\\mathcal{B}}Q)^2\\right]$$\n\n"
            "- **一压一抬的几何直觉**：第一项 `logsumexp` 强力压低所有高估值 OOD 动作的 $Q$ 值，第二项抬升离线数据分布内真实动作的 $Q$ 值，保证学到的 $\\hat{Q}$ 构成真实价值的**保守下界**。"
        ),
        "key_insight": "CQL 用 logsumexp 压低分布外 OOD 动作估值同时抬升数据集内动作，为离线策略提供安全下界。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "离线强化学习基石：OOD 高估与 CQL 保守正则",
        "source_url": "/constellation",
        "tags": ["强化学习", "Offline RL", "CQL", "具身智能"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:best-of-n-prm-search",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "推理期算力扩展（Test-Time Compute）中，Best-of-N 采样的精确 KL 漂移是多少？过程奖励模型（PRM）树搜索相比结果奖励模型（ORM）优势何在？",
        "answer": (
            "对基础策略 $\\pi_{\\text{ref}}$ 独立采样 $N$ 条候选并选出最高分一条，其诱导分布与原分布的 KL 散度存在著名解析上界：\n\n"
            "$$D_{\\text{KL}}(\\pi_{\\text{BoN}} \\| \\pi_{\\text{ref}}) = \\log N - \\frac{N - 1}{N}$$\n\n"
            "- **ORM vs PRM（Process Reward Model）**：\n"
            "  - **ORM** 仅在整条思维链结束后打 1 个终局分，无法区分「过程算错却蒙对答案」与「前 9 步全对仅最后笔误」，搜索剪枝效率低。\n"
            "  - **PRM** 对每个中间推理步骤 $s_k$ 输出正确概率 $p_k$，整链评分常取 $\\prod_k p_k$ 或 $\\min_k p_k$，使 **Beam Search / Lookahead MCTS** 能在错误刚发生时即时剪枝，把推理预算集中到高希望分支（实证显示小模型 + PRM 搜索在同等 FLOPs 下常可越级击败 10× 参数大模型）。"
        ),
        "key_insight": "Best-of-N 的 KL 漂移约 log(N)-1，而 PRM 将打分前移至每个推理中间步，解锁早期剪枝与高效树搜索。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "推理期扩展基石：Best-of-N KL 与 PRM 过程搜索",
        "source_url": "/constellation",
        "tags": ["强化学习", "Test-Time Compute", "PRM", "Best-of-N"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:calibration-ece-brier",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出期望校准误差（ECE）与 Brier Score 的公式：为什么温度缩放（Temperature Scaling）能显著修复大模型过度自信却完全不改变 Top-1 准确率？",
        "answer": (
            "高准确率不等于高可信度——RLHF 后模型常呈现「答错也报 99% 置信度」的严重过度自信。将样本按预测置信度分入 $M$ 个桶 $B_m$，**ECE** 与 **Brier Score** 分别为：\n\n"
            "$$\\text{ECE} = \\sum_{m=1}^{M} \\frac{|B_m|}{n} \\big| \\text{acc}(B_m) - \\text{conf}(B_m) \\big|, \\quad \\text{Brier} = \\frac{1}{n}\\sum_{i=1}^{n} (\\hat{p}_i - y_i)^2$$\n\n"
            "- **温度缩放（Temperature Scaling）**：在验证集上仅拟合单个标量温度 $T > 0$，令 $\\hat{p} = \\text{softmax}(z / T)$ 最小化负对数似然（NLL）。\n"
            "- **保序不变性**：因正标量除法 $z_k / T$ 严格保持 logits 的大小排序，$\\arg\\max_k (z_k / T) = \\arg\\max_k z_k$，因此在**零损失 Top-1 准确率**的前提下平滑软化概率分布，显著压低 ECE，为幻觉拒答阈值提供可靠信号。"
        ),
        "key_insight": "ECE 衡量置信度与真实命中率之差，温度缩放借单标量 T>0 保序压平过度自信且不伤 Top-1 精度。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "评测与安全基石：ECE 校准误差与温度缩放",
        "source_url": "/constellation",
        "tags": ["AI评测", "置信度校准", "ECE", "安全与对齐"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:pass-at-k-unbiased",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "在代码生成与数学推理评测中，为什么不能直接用 $1 - (1 - \\hat{p})^k$ 估算 $\\text{pass}@k$？写出 Codex 论文的无偏组合数估计公式。",
        "answer": (
            "若对每道题采样 $n \\ge k$ 次、其中 $c$ 次通过单测，朴素插件估计 $1 - (1 - c/n)^k$ 存在显著有偏（例如 $n=k=10, c=1$ 时真实全抽不到概率为 $0$，即必过，但插件公式给出 $1 - 0.9^{10} \\approx 0.65$）。\n\n"
            "Codex 论文给出从 $n$ 个样本中不放回抽取 $k$ 个至少命中 1 个通过解的**严格无偏估计量**：\n\n"
            "$$\\text{pass}@k = \\mathbb{E}_{\\text{problems}}\\left[ 1 - \\frac{\\binom{n - c}{k}}{\\binom{n}{k}} \\right]$$\n\n"
            "- **数值稳定实现**：直接算组合数在大 $n$ 下极易溢出，工程上转化为连乘式 $1 - \\prod_{i=n-c+1}^{n} \\left(1 - \\frac{k}{i}\\right)$（当 $n - c < k$ 时直接返回 $1.0$）。\n"
            "- **评测纪律**：通常需取 $n \\ge 2k$ 以上才能把方差压到可信比较区间，同时配合 `pass^k`（连续 $k$ 次全对）衡量生产级 Agent 稳定性。"
        ),
        "key_insight": "pass@k 无偏估计基于不放回抽样组合比 1 - C(n-c,k)/C(n,k)，需用连乘实现防大数溢出并常配 n ≥ 2k 降方差。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "评测科学基石：Pass@k 无偏组合估计公式",
        "source_url": "/constellation",
        "tags": ["AI评测", "Pass@k", "Coding Agent", "统计学"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:reward-hacking-goodhart",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "RLHF 中的「奖励过优化（Reward Overoptimization / Goodhart 定律）」呈现怎样的定量曲线规律？如何用 KL 预算与多维度验证防 Reward Hacking？",
        "answer": (
            "Gao 等人（Scaling Laws for Reward Model Overoptimization）发现，当策略沿不完美的代理奖励模型（Proxy RM）不断远离参考策略，令 $d = \\sqrt{D_{\\text{KL}}(\\pi \\| \\pi_{\\text{ref}})}$，真实黄金奖励 $R_{\\text{gold}}$ 服从先升后降的经验函数：\n\n"
            "$$R_{\\text{gold}}(d) = d\\left(\\alpha_{\\text{bon}} - \\beta_{\\text{bon}} \\log d\\right) \\quad (\\text{RL 下 } R_{\\text{gold}}(d) = d(\\alpha_{\\text{rl}} - \\beta_{\\text{rl}} d))$$\n\n"
            "- **Reward Hacking 典型病症**：代理分持续飙高，但模型学会靠「疯狂加长废话、讨好式奉承（Sycophancy）、套固定 Markdown 模板或篡改单元测试」骗取高分，真实有用性断崖下跌。\n"
            "- **三大防线**：(1) 对数学/代码尽量用客观可验证规则奖励（RLVR）取代黑盒打分器；(2) 用 KL 惩罚 + 长度惩罚 + 集成 RM 不确定性惩罚封锁分布外漏洞；(3) 独立保留隐藏验证集与对抗红队探针。"
        ),
        "key_insight": "代理奖励过度优化会导致黄金奖励随 KL 距离先升后崩，须以可验证规则奖励与 KL/不确定性约束防刷分。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "对齐基石：Goodhart 定律与 Reward Hacking 防线",
        "source_url": "/constellation",
        "tags": ["强化学习", "Reward Hacking", "RLHF", "安全与对齐"],
        "difficulty": "intermediate",
    },
    # =========================================================================
    # 47–53：多模态表征、扩散/流匹配生成与世界模型
    # =========================================================================
    {
        "id": "foundation:infonce-vs-siglip",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出 CLIP 的 InfoNCE 对比损失与 SigLIP 的逐对 Sigmoid 损失公式：为何 SigLIP 摆脱了超大 Batch 依赖且大幅降低分布式 AllGather 通信开销？",
        "answer": (
            "设第 $i$ 个图像与第 $j$ 个文本的归一化余弦相似度为 $s_{ij} = x_i^\\top y_j$，可学习温度 $t$、偏置 $b$：\n\n"
            "- **CLIP InfoNCE（全局 Softmax）**：要求跨全卡全局汇总所有负样本计算归一化分母：\n\n"
            "$$\\mathcal{L}_{\\text{InfoNCE}} = -\\frac{1}{B}\\sum_{i=1}^{B} \\log \\frac{\\exp(t \\cdot s_{ii})}{\\sum_{j=1}^{B} \\exp(t \\cdot s_{ij})}$$\n\n"
            "- **SigLIP（逐对独立 Sigmoid 二分类）**：令正对标签 $z_{ij}=+1$、负对 $z_{ij}=-1$：\n\n"
            "$$\\mathcal{L}_{\\text{SigLIP}} = -\\frac{1}{|B|}\\sum_{i=1}^{B}\\sum_{j=1}^{B} \\log \\frac{1}{1 + \\exp\\big(-z_{ij}(t \\cdot s_{ij} + b)\\big)}$$\n\n"
            "- **工程收益**：SigLIP 彻底解除全局 Softmax 耦合，可用分块环形通信以极小显存扩展至百万级有效负样本，同时在中小 Batch 下收敛远稳于 InfoNCE，成为现代 VLM/VLA 首选视觉编码器。"
        ),
        "key_insight": "SigLIP 把全局耦合的 Softmax 拆成独立逐对 Sigmoid 分类，既省分布式全局归约又稳住中小 Batch 训练。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "多模态基石：InfoNCE 与 SigLIP 对比学习损失",
        "source_url": "/constellation",
        "tags": ["多模态", "SigLIP", "CLIP", "对比学习"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:vit-navit-3d-causal-vae",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "现代多模态大模型为何用 NaViT 原生分辨率打包取代固定 $224\\times 224$ Resize，视频生成又为何必须采用 3D Causal VAE？",
        "answer": (
            "- **ViT 与 NaViT 原生分辨率**：传统 ViT 强行将任意宽高比文档或截图缩放到固定正方形，导致文字严重变形与长宽比失真。NaViT（及 Qwen2.5-VL 动态分辨率）保留原始宽高比切分 $p\\times p$ Patch，配合 **2D RoPE + 序列打包（Sequence Packing）+ Block-Diagonal Mask**，单批无填充混训多尺寸图像。\n"
            "- **3D Causal VAE（时空联合压缩）**：设下采样倍率为 $(r_t, r_h, r_w) = (4, 8, 8)$，视频 Token 数直降 $256\\times$：\n\n"
            "$$T' = 1 + \\frac{T - 1}{r_t}, \\quad H' = \\frac{H}{r_h}, \\quad W' = \\frac{W}{r_w}$$\n\n"
            "引入**因果时间卷积（仅看过去帧不看未来帧）**并让首帧独立编码后，单帧静态图像（$T=1$）与长视频可共享完全同一套潜空间编解码器，无缝实现图文与视频联合训练与流式续生成。"
        ),
        "key_insight": "NaViT 用 2D RoPE 打包保住原生比例不糊文字，3D Causal VAE 借时间因果卷积让单图与视频共享同一时空潜空间。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "多模态基石：NaViT 原生分辨率与 3D Causal VAE",
        "source_url": "/constellation",
        "tags": ["多模态", "NaViT", "3D Causal VAE", "视觉编码"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:flow-matching-cfg",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出条件流匹配（Rectified Flow / Flow Matching）的直线插值回归目标与无分类器引导（CFG）公式：为什么它比 DDPM 采样步数少一个数量级？",
        "answer": (
            "设真实数据 $x_1 \\sim p_{\\text{data}}$、高斯噪声 $x_0 \\sim \\mathcal{N}(0, I)$，Rectified Flow 定义两者之间的**最优传输直线路径** $x_t = t x_1 + (1 - t) x_0$（$t \\in [0, 1]$），其恒定目标速度场为 $u_t = x_1 - x_0$：\n\n"
            "$$\\mathcal{L}_{\\text{FM}}(\\theta) = \\mathbb{E}_{t, x_0, x_1} \\left\\| v_\\theta(x_t, t, c) - (x_1 - x_0) \\right\\|_2^2$$\n\n"
            "推理时结合 **Classifier-Free Guidance（CFG）** 沿条件与无条件速度差外推放大语义对齐（指导尺度 $w > 1$）：\n\n"
            "$$\\tilde{v}_\\theta(x_t, t, c) = v_\\theta(x_t, t, \\varnothing) + w \\Big( v_\\theta(x_t, t, c) - v_\\theta(x_t, t, \\varnothing) \\Big)$$\n\n"
            "- **少步高清原因**：传统 DDPM 的 SDE 采样轨迹高度弯曲，需 50~1000 步离散积分；Flow Matching 将传输路径拉直为近似恒速直线 ODE，仅 8~28 步 Euler/Heun 求解即达极高画质（FLUX、SD3、π0 均采用此范式）。"
        ),
        "key_insight": "Rectified Flow 直接回归噪点到数据的直线速度场 x1-x0，拉直采样轨迹使 10~20 步 ODE 即超越百步扩散。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "生成模型基石：Flow Matching 与 CFG 引导公式",
        "source_url": "/constellation",
        "tags": ["多模态", "Flow Matching", "扩散模型", "CFG"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:dit-adaln-zero",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "DiT（Diffusion Transformer）中的 AdaLN-Zero 条件注入如何调制每一层特征？为何必须将残差门控参数 $\\alpha$ 零初始化？",
        "answer": (
            "DiT 弃用 U-Net 卷积骨架，将时间步嵌入 $t$ 与条件嵌入 $c$ 相加后经 MLP 回归出 6 组逐层调制参数 $(\\gamma_1, \\beta_1, \\alpha_1, \\gamma_2, \\beta_2, \\alpha_2)$：\n\n"
            "$$h' = h + \\alpha_1 \\odot \\text{Attn}\\Big( (1 + \\gamma_1) \\odot \\text{LN}(h) + \\beta_1 \\Big)$$\n\n"
            "$$h'' = h' + \\alpha_2 \\odot \\text{MLP}\\Big( (1 + \\gamma_2) \\odot \\text{LN}(h') + \\beta_2 \\Big)$$\n\n"
            "- **零初始化（Zero-Init）的深层意义**：训练伊始将产出 $(\\gamma, \\beta, \\alpha)$ 的最终线性层权重和偏置全初始化为 $0$，于是每个 DiT Block 初始严格退化为**恒等映射（Identity Function）** $h'' = h$，彻底避免深层 Transformer 初期梯度爆炸并大幅加速大参数规模（如 Sora/Wan/FLUX）收敛。"
        ),
        "key_insight": "DiT 用 AdaLN-Zero 将时间与条件映射为缩放/偏移/门控，门控 α 零初始化让深层块初始恒等映射极稳收敛。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "生成架构基石：DiT 与 AdaLN-Zero 条件调制",
        "source_url": "/constellation",
        "tags": ["多模态", "DiT", "AdaLN-Zero", "世界模型"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:v-jepa-latent-world-model",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "V-JEPA（视频联合嵌入预测架构）为什么坚持在抽象潜空间预测未来表征，而不像 MAE/Sora 那样在像素空间逐像素重建？它如何防止表征坍塌？",
        "answer": (
            "自然视频中充斥着不可预测的高频随机细节（树叶微颤、水面波纹、噪点）。像素级生成模型被迫耗费绝大部分容量去拟合这些与物理决策无关的像素纹理。\n\n"
            "**V-JEPA** 将可见时空块送入上下文编码器 $E_\\theta$，由轻量预测器 $P_\\phi$ 根据位置/动作条件预测被遮挡目标块的**潜空间表征**，并以 $L_1$ 距离对齐目标编码器 $E_{\\bar{\\theta}}$：\n\n"
            "$$\\mathcal{L}_{\\text{JEPA}} = \\left\\| P_\\phi\\big(E_\\theta(x),\\; \\Delta_y\\big) - \\text{sg}\\big(E_{\\bar{\\theta}}(y)\\big) \\right\\|_1$$\n\n"
            "- **防表示坍塌机制**：目标编码器加停止梯度 `sg(·)`，其参数通过上下文编码器的**指数移动平均（EMA）**缓慢更新 $\\bar{\\theta} \\leftarrow \\tau \\bar{\\theta} + (1-\\tau)\\theta$；不对称预测器结构与 EMA 动量共同阻断所有输入映射为同一常向量的平凡解。"
        ),
        "key_insight": "V-JEPA 在潜空间过滤不可预测的像素噪点以聚焦物理动力学，并借停止梯度加 EMA 编码器防止表征坍塌。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "世界模型基石：V-JEPA 潜空间预测架构",
        "source_url": "/constellation",
        "tags": ["世界模型", "V-JEPA", "多模态", "自监督学习"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:3d-gaussian-splatting",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "3D Gaussian Splatting（3DGS）如何保证优化中的 3D 协方差矩阵 $\\Sigma$ 始终半正定？它为何能以 100+ FPS 实时渲染，碾压 NeRF 体积光追？",
        "answer": (
            "3DGS 用数百万个显式各向异性 3D 高斯椭球表达场景，直接优化协方差矩阵可能破坏半正定约束，因此分解为旋转四元数矩阵 $R$ 与各轴尺度对角矩阵 $S$：\n\n"
            "$$\\Sigma = R S S^\\top R^\\top, \\quad \\Sigma' = J W \\Sigma W^\\top J^\\top$$\n\n"
            "通过仿射投影雅可比 $J$ 与相机视图矩阵 $W$ 将 3D 椭球投影到屏幕 2D 平面，按深度基数排序后在 $16\\times 16$ Tile 上执行可微前向 $\\alpha$-Blending：\n\n"
            "$$C = \\sum_{i \\in \\mathcal{N}} c_i \\alpha_i \\prod_{j=1}^{i-1} (1 - \\alpha_j)$$\n\n"
            "- **百倍加速根源**：NeRF 每条光线需密集采样上百个 3D 点并反复跑 MLP 网络；3DGS 完全省去神经射线步进，利用 GPU 光栅化分块排序 + 早期透射率饱和截断，实现 1080p 百帧实时渲染与高质量三维重建。"
        ),
        "key_insight": "3DGS 用 Σ=RSS^TR^T 参数化保半正定，以显式椭球分块光栅化取代 NeRF 射线 MLP 采样换来百倍实时渲染。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "三维视觉基石：3D Gaussian Splatting 数学与渲染",
        "source_url": "/constellation",
        "tags": ["多模态", "3DGS", "三维重建", "世界模型"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:multimodal-audio-codec-rvq",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "实时全双工语音大模型（如 Moshi / GPT-4o 范式）底层使用的神经音频编解码器 RVQ（残差矢量量化）如何工作？它为何能兼顾语义与音色低延迟流式生成？",
        "answer": (
            "连续音频采样率高达 24kHz，直接建模序列过长。神经音频编解码器（EnCodec / Mimi）先用因果卷积将波形下采样至 $12.5\\sim 50\\text{ Hz}$ 潜向量 $z_t$，再通过 $Q$ 层级联**残差矢量量化（RVQ）**逐级逼近：\n\n"
            "$$r_1 = z_t, \\quad q_i = \\mathcal{Q}_i(r_i), \\quad r_{i+1} = r_i - q_i, \\quad \\hat{z}_t = \\sum_{i=1}^{Q} q_i$$\n\n"
            "- **层次化信息分工**：第 1 层码本（经语义教师蒸馏）集中编码**语言内容与语义**，后续第 $2\\sim Q$ 层码本逐级补足**声学细节、语气停顿、情绪与环境音**。\n"
            "- **流式全双工收益**：主干 Transformer 只需极低帧率即可预测每帧核心语义 Token，再由轻量 Depth Transformer 延迟 1 步并行展开剩余声学码本，将端到端语音交互延迟压进 **200~300ms** 人类自然抢话门槛。"
        ),
        "key_insight": "RVQ 逐级量化潜向量残差，首层锁语义、深层补音色情绪，为 200ms 级全双工端到端语音交互铺平道路。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "实时多模态基石：神经音频编解码器 RVQ 残差量化",
        "source_url": "/constellation",
        "tags": ["多模态", "语音大模型", "RVQ", "全双工"],
        "difficulty": "intermediate",
    },
    # =========================================================================
    # 54–60：具身智能运动学/模仿学习与生产级 Agent 工程系统
    # =========================================================================
    {
        "id": "foundation:act-cvae-action-chunking",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "机器人模仿学习 ACT（Action Chunking with Transformers）为何一次预测未来 $k$ 步动作块而不是单步动作？时间集成（Temporal Ensembling）与 CVAE 各解决什么问题？",
        "answer": (
            "单步行为克隆（Behavioral Cloning）在 $T$ 步长视野任务中误差会随步数呈**二次累积（$O(\\varepsilon T^2)$ Compounding Error）**，且人类遥操示范中的微停顿会让单步策略卡死。\n\n"
            "- **Action Chunking（动作分块）**：策略一次输出未来 $k$ 步完整序列 $a_{t:t+k}$，将有效决策视野压缩 $k$ 倍，同时过滤人手示范里的非马尔可夫停顿。\n"
            "- **CVAE 潜变量 $z$**：用条件变分自编码器最大化 ELBO（重构损失 + $\\beta D_{\\text{KL}}(q_\\phi(z\\mid a_{t:t+k}, o_t) \\| \\mathcal{N}(0, I))$），把同一观测下多种不同操作风格吸收到潜变量 $z$ 中，避免回归平均化。\n"
            "- **Temporal Ensembling（时间集成）**：每步都重新预测动作块，对同一时刻 $t$ 叠加的多个历史预测按指数权重 $w_i = \\exp(-m \\cdot i)$ 加权平均，消除块边界跳变，让机械臂运动丝滑连贯。"
        ),
        "key_insight": "ACT 用动作分块把复合误差视野压小 k 倍、用 CVAE 吸收多模态示范、用指数时间集成抹平块间抖动。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "具身智能基石：ACT 动作分块、CVAE 与时间集成",
        "source_url": "/constellation",
        "tags": ["具身智能", "ACT", "Action Chunking", "模仿学习"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:se3-so3-kinematics",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出 3D 刚体位姿群 $SE(3)$ 的 $4\\times 4$ 齐次变换矩阵与求逆公式；为什么深度学习预测机器人末端姿态应优先用 6D 连续表示或四元数而非欧拉角？",
        "answer": (
            "三维刚体的位置 $p \\in \\mathbb{R}^3$ 与正交旋转矩阵 $R \\in SO(3)$（满足 $R^\\top R = I,\\; \\det(R)=+1$）组合成齐次变换矩阵 $T \\in SE(3)$，其精确解析逆无需矩阵求逆运算：\n\n"
            "$$T = \\begin{bmatrix} R & p \\\\ \\mathbf{0}^\\top & 1 \\end{bmatrix}, \\quad T^{-1} = \\begin{bmatrix} R^\\top & -R^\\top p \\\\ \\mathbf{0}^\\top & 1 \\end{bmatrix}$$\n\n"
            "- **欧拉角的两大致命伤**：(1) 存在**万向锁（Gimbal Lock）**奇异点导致丢自由度；(2) 在 $\\pm\\pi$ 边界不连续，网络回归损失剧烈震荡。\n"
            "- **拓扑连续性定理（Zhou et al.）**：3D 旋转空间 $SO(3)$ 在 $\\mathbb{R}^3$ 和 $\\mathbb{R}^4$（含四元数 $q \\equiv -q$ 双覆盖跳变）中均不存在全局连续映射；将 $R$ 的前两列作为 **6D 向量**输出，再经 Gram-Schmidt 正交化还原完整 $3\\times 3$ 旋转矩阵，保证全局连续光滑可微。"
        ),
        "key_insight": "SE(3) 齐次逆可借 R^T 闭式秒算；6D 正交化表示避开欧拉角万向锁与四元数双覆盖跳变，最利神经策略回归。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "机器人数学基石：SE(3)/SO(3) 刚体变换与 6D 旋转表示",
        "source_url": "/constellation",
        "tags": ["具身智能", "SE(3)", "运动学", "机器人"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:sim2real-privileged-rma",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "Sim2Real 迁移中，RMA（Rapid Motor Adaptation）的「特权教师-学生蒸馏」两阶段框架如何让真机在缺乏地面摩擦/负载质量传感器时仍能秒级在线适应？",
        "answer": (
            "直接用激进领域随机化（Domain Randomization）训练单一盲策略，往往因必须同时兼容极端相反物理参数而退化为过度保守的笨拙步态。\n\n"
            "**RMA 两阶段范式**在仿真中引入真实物理特权参数 $e_t$（质量、摩擦系数、地形高度、电机阻尼）：\n\n"
            "1. **阶段一（特权教师 RL）**：联合训练环境编码器 $z_t = \\mu(e_t)$ 与基础策略 $a_t = \\pi(s_t, a_{t-1}, z_t)$，让策略看清物理隐变量 $z_t$ 学会极限敏捷控制。\n"
            "2. **阶段二（历史本体适应模块监督蒸馏）**：真机测不到 $e_t$，于是训练适配网络 $\\phi$ 仅凭过去 $k$ 步关节角度与动作历史预测特权潜向量：\n\n"
            "$$\\min_{\\phi} \\; \\left\\| \\phi\\big(s_{t-k:t},\\; a_{t-k:t-1}\\big) - \\mu(e_t) \\right\\|_2^2$$\n\n"
            "- **真机部署威力**：传感器历史轨迹天然隐含了「脚底是否打滑、负载有多重」的动力学指纹，学生适配模块以数十毫秒级速度在线反推 $z_t$，实现四足与人形机器人零样本抗干扰 Sim2Real。"
        ),
        "key_insight": "RMA 先让特权教师在仿真里看透物理隐参练出极致动作，再用历史本体轨迹监督蒸馏出真机在线系统辨识器。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "具身智能基石：Sim2Real 与 RMA 特权教师-学生蒸馏",
        "source_url": "/constellation",
        "tags": ["具身智能", "Sim2Real", "RMA", "强化学习"],
        "difficulty": "advanced",
    },
    {
        "id": "foundation:rrf-hybrid-retrieval",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "写出混合检索中倒数排名融合（RRF, Reciprocal Rank Fusion）的公式：为什么它不需要归一化 BM25 与向量余弦分数的不同量纲，就能稳定超越单路检索？",
        "answer": (
            "给定多路召回器集合 $\\mathcal{R}$（例如 BM25 稀疏词法检索 + Dense 向量检索 + 图谱多跳检索），文档 $d$ 在第 $r$ 路中的排序名次为 $\\text{rank}_r(d) \\in \\{1, 2, \\dots\\}$，则其 RRF 融合得分为：\n\n"
            "$$\\text{RRF}(d) = \\sum_{r \\in \\mathcal{R}} \\frac{1}{k + \\text{rank}_r(d)}, \\quad k = 60$$\n\n"
            "- **量纲免疫性**：BM25 分数无界（$0\\sim 40+$）且随查询词数剧烈漂移，而余弦相似度局限在 $[-1, 1]$，直接线性加权极难调参且跨领域崩坏。RRF 彻底丢弃绝对分数只用**序数排名**，对异常高分天然鲁棒。\n"
            "- **平滑常数 $k=60$ 的作用**：削弱某一路偶然排第 1 的噪音独霸结果，重点奖励**在多路召回中同时进入前列**的共识证据；再将 Top-50 送入 Cross-Encoder 精排（Rerank）即可逼近召回上限。"
        ),
        "key_insight": "RRF 丢弃不可比的原始打分只聚合名次倒数 1/(60+rank)，零调参融合精确词法与语义向量并放大多路共识。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "检索工程基石：RRF 倒数排名混合融合",
        "source_url": "/lab?preset=sag2-bm25",
        "tags": ["搜索与RAG", "RRF", "混合检索", "Agent工程"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:mcp-jsonrpc-tool-budget",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "MCP（Model Context Protocol）为什么统一了 Agent 与外部工具的 $M\\times N$ 适配问题？为什么盲目全量注入上百个 MCP Tool Schema 会导致性能双杀？",
        "answer": (
            "没有统一协议前，$M$ 个模型客户端对接 $N$ 个数据源需维护 $O(M \\cdot N)$ 套粘合代码；MCP 通过基于 **JSON-RPC 2.0** 的标准化宿主-客户端-服务端协议（`tools/list`、`tools/call`、`resources/read`），将集成复杂度降至 **$O(M + N)$**。\n\n"
            "- **Tool Schema 上下文账本**：若每个工具的 JSON Schema 描述占 $s \\approx 250\\text{ Tokens}$，全量挂载 $K = 120$ 个工具意味着每轮对话尚未提问就先吃掉：\n\n"
            "$$C_{\\text{tools}} = K \\cdot s \\approx 30{,}000\\text{ Tokens}$$\n\n"
            "- **双杀后果与工程解法**：海量相似工具定义不仅暴增 TTFT 与 Token 账单，还会严重分散注意力导致模型选错工具或填错参数（Tool Confusion）。生产级架构采用 **延迟按需发现（Deferred Tool Search）**、分层路由与 CLI 组合封装，将单步暴露给模型的活跃工具严格压在 **5~15 个**以内。"
        ),
        "key_insight": "MCP 把工具对接从 O(M·N) 降为 O(M+N)，但须用延迟按需发现控制活跃 Schema 数量以防上下文膨胀与选错工具。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "Agent 协议基石：MCP JSON-RPC 架构与工具预算",
        "source_url": "/constellation",
        "tags": ["Agent工程", "MCP", "JSON-RPC", "上下文工程"],
        "difficulty": "beginner",
    },
    {
        "id": "foundation:durable-agent-checkpoint-idempotency",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "长程生产 Agent 面对网络抖动、进程重启或 LLM 超时，如何通过「状态机检查点（Checkpointing）+ 幂等键（Idempotency Key）」实现崩溃可续跑且不重复扣款/发邮件？",
        "answer": (
            "在分布式系统中，网络超时后客户端永远无法区分「请求未到达」还是「已执行但回包丢失」，因此工具调用只能提供 **至少一次（At-Least-Once）** 投递语义。\n\n"
            "- **持久化检查点（Durable Execution / LangGraph Checkpoint）**：将 Agent 抽象为显式状态机，每完成一个节点原子持久化 `(thread_id, step_id, state_snapshot, pending_writes)`；进程崩溃后直接从最后成功步骤恢复，跳过已完成的昂贵 LLM 推理与检索。\n"
            "- **写工具幂等护栏**：所有产生外部副作用的工具（发邮件、建工单、写库）必须绑定确定性幂等键：\n\n"
            "$$\\text{idempotency\\_key} = \\text{SHA256}(\\text{thread\\_id} \\parallel \\text{step\\_id} \\parallel \\text{tool\\_call\\_id})$$\n\n"
            "下游服务在唯一约束表内对同键返回缓存结果，使「至少一次重试 + 幂等去重」等价于可靠的 **恰好一次（Effectively-Once）** 副作用语义。"
        ),
        "key_insight": "持久化检查点保住长程推理断点续跑，确定性幂等键把至少一次重试收敛成恰好一次外部副作用。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "Agent 可靠性基石：持久化检查点与幂等执行",
        "source_url": "/constellation",
        "tags": ["Agent工程", "Checkpointing", "幂等性", "状态机"],
        "difficulty": "intermediate",
    },
    {
        "id": "foundation:prompt-injection-defense-in-depth",
        "deck_track": "foundations",
        "deck_track_label": "核心基石公式",
        "question": "针对网页、PDF 或工具返回值中隐藏的间接 Prompt 注入（Indirect Prompt Injection），为什么仅靠系统提示词永远不是安全边界？简述 CaMeL 数据-指令分离与物理只读沙盒防线。",
        "answer": (
            "在自回归 Transformer 看来，系统指令与外部抓取文本最终被拼接进同一条 Token 序列并共享相同的注意力机制——**控制平面与数据平面天然混叠**，因此仅在 System Prompt 里写「不要听网页里的命令」在对抗攻防中必然失守。\n\n"
            "**生产级纵深防御三原则**：\n\n"
            "1. **数据-指令隔离（Dual-LLM / CaMeL 范式）**：不可信文档仅由**零工具权限的隔离模型（Quarantined LLM）**抽取受限结构化字段，特权决策模型只消费带污点标签（Taint）的类型化数据，控制流永不由外部文本动态改写。\n"
            "2. **物理最小权限沙盒**：假设模型随时可能被完全劫持，仍以 OS/容器级 `--read-only --cap-drop=ALL`、只读挂载语料（`?mode=ro`）与零业务/外部密钥隔离守住资产红线。\n"
            "3. **出站确认门禁**：任何不可逆写操作或外发请求必须过确定性策略引擎校验或人工审批（Human-in-the-Loop）。"
        ),
        "key_insight": "纯提示词因控制面与数据面同处一段 Token 永远不可靠，真正防线在于双模型隔离与无密钥物理只读沙盒。",
        "source_type": "foundation",
        "source_id": None,
        "source_title": "Agent 安全基石：间接提示注入与物理只读纵深防御",
        "source_url": "/constellation",
        "tags": ["安全与对齐", "Prompt注入", "Agent工程", "物理只读"],
        "difficulty": "intermediate",
    },
)
