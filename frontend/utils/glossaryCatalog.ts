/**
 * DevLog 2026 AI 与系统工程概念词典核心数据与检索/识别引擎（2.0）
 * - 零外部运行时依赖（纯 TypeScript，不污染 ArticleDetail / HotspotDetail 首屏包体）
 * - 收录 80 个硬核工程与算法词条，覆盖 6 大领域集群
 * - 提供毫秒级检索、字母/集群筛选、概念演化血缘链（前置基石 ➔ 当前概念 ➔ 进阶变体）、
 *   分领域公式速查手册（.md）导出、词条分享海报载荷与正文边界安全自动识别
 */

export type GlossaryClusterId =
  | 'optimizers'
  | 'rl-post-training'
  | 'attention-inference'
  | 'retrieval-agents'
  | 'embodied-world-models'
  | 'systems-infra';

export type GlossaryDifficulty = 'foundation' | 'engineering' | 'frontier';

export interface GlossaryLink {
  label: string;
  to: string;
}

export interface GlossaryTerm {
  id: string;
  term: string;
  zhName: string;
  aliases: string[];
  cluster: GlossaryClusterId;
  letter: string;
  difficulty: GlossaryDifficulty;
  /** 一句话物理直觉 */
  intuition: string;
  /** 零依赖精炼公式（用于轻弹窗与无 KaTeX 回退） */
  formula: string;
  /** 可选 KaTeX LaTeX 公式（用于 /glossary 百科页精排渲染） */
  formulaLatex?: string;
  /** 时间 / 空间 / IO 复杂度阶 */
  complexity: string;
  /** 工程取舍与适用边界 */
  tradeoffs: string;
  /** 高频踩坑红线 */
  pitfall: string;
  /** 关联交互实验室直达链接 */
  labLink?: GlossaryLink;
  /** 站内旗舰原文或专题链接 */
  articleLink?: GlossaryLink;
  /** 关联词条 ID */
  relatedIds: string[];
  /** 可选显式前置基石词条 ID（概念演化上游） */
  prerequisites?: string[];
  /** 可选显式进阶变体词条 ID（概念演化下游） */
  evolvesTo?: string[];
  /** 一键 poro-ask 追问语 */
  poroQuestion: string;
}

export interface GlossaryClusterMeta {
  id: GlossaryClusterId;
  label: string;
  shortLabel: string;
  description: string;
  badgeClass: string;
  dotClass: string;
}

export const GLOSSARY_CLUSTERS: readonly GlossaryClusterMeta[] = [
  {
    id: 'optimizers',
    label: '优化器与训练动力学',
    shortLabel: '优化与训练',
    description: '矩阵正交化、二阶预处理、混合精度与分布式显存切分',
    badgeClass:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
    dotClass: 'bg-amber-500',
  },
  {
    id: 'rl-post-training',
    label: '强化学习与后训练',
    shortLabel: 'RL 与后训练',
    description: '贝尔曼最优性、策略梯度、偏好对齐与无 Critic 推理增强',
    badgeClass:
      'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/10 dark:text-violet-300 dark:border-violet-500/25',
    dotClass: 'bg-violet-500',
  },
  {
    id: 'attention-inference',
    label: '注意力与高效推理',
    shortLabel: '注意力与推理',
    description: 'IO 感知算子、KV 显存压缩、双池调度与 Roofline 吞吐极限',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
    dotClass: 'bg-sky-500',
  },
  {
    id: 'retrieval-agents',
    label: '检索与智能体',
    shortLabel: '检索与 Agent',
    description: '零向量多跳超图检索、工具协议与物理只读沙箱安全边界',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
    dotClass: 'bg-emerald-500',
  },
  {
    id: 'embodied-world-models',
    label: '具身智能与世界模型',
    shortLabel: '具身与世界模型',
    description: '视觉-语言-动作策略、动作分块、扩散控制与虚实迁移',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
    dotClass: 'bg-rose-500',
  },
  {
    id: 'systems-infra',
    label: '系统基建与 Web 性能',
    shortLabel: '系统基建',
    description: '高并发 SQLite、零布局抖动渲染、安全缓存与浏览器隔离运行时',
    badgeClass:
      'bg-slate-100 text-slate-700 border-slate-300/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    dotClass: 'bg-slate-500',
  },
] as const;

export const GLOSSARY_CLUSTER_MAP: Record<GlossaryClusterId, GlossaryClusterMeta> =
  GLOSSARY_CLUSTERS.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<GlossaryClusterId, GlossaryClusterMeta>,
  );

export const GLOSSARY_TERMS: readonly GlossaryTerm[] = [
  // ==========================================================================
  // 1. 优化器与训练动力学 (16)
  // ==========================================================================
  {
    id: 'muon',
    term: 'Muon',
    zhName: '正交动量矩阵优化器',
    aliases: ['Muon', 'Muon Optimizer', 'MomentUm Orthogonalized'],
    cluster: 'optimizers',
    letter: 'M',
    difficulty: 'frontier',
    intuition: '对二维权重矩阵的动量做极分解正交化，把奇异值全部拉平到 1，让弱方向与强方向以同等步幅穿越病态峡谷。',
    formula: 'W_{t+1} = W_t - η · Orth(B_t),  B_t = μ B_{t-1} + G_t',
    formulaLatex: 'W_{t+1} = W_t - \\eta \\cdot \\operatorname{NS}_5(B_t),\\quad B_t = \\mu B_{t-1} + G_t',
    complexity: '状态仅 1× 动量（省 AdamW 50% 优化器显存）；开销 O(k·m·n·min(m,n))',
    tradeoffs: '仅对隐藏层 2D 权重矩阵生效（Embedding、LM Head、1D Norm/Bias 仍配 AdamW）；实测在 1B–32B 预训练上样本效率领先 AdamW 20%–40%。',
    pitfall: '若把 Embedding 或输出头强行塞进 Muon，会破坏词表频率分布导致 loss 震荡发散；且权重衰减需配合匹配 RMS 尺度。',
    labLink: { label: 'Muon vs AdamW 轨迹沙盒', to: '/lab?preset=muon-vs-adamw' },
    articleLink: { label: 'Muon 优化器深度解读', to: '/articles/142' },
    relatedIds: ['newton-schulz', 'adamw', 'soap-shampoo', 'fp8'],
    prerequisites: ['adamw', 'newton-schulz'],
    evolvesTo: ['soap-shampoo'],
    poroQuestion: 'Muon 优化器为什么只适合隐藏层 2D 矩阵，而 Embedding 和输出头必须保留 AdamW？',
  },
  {
    id: 'newton-schulz',
    term: 'Newton-Schulz',
    zhName: '牛顿-舒尔茨迭代正交化',
    aliases: ['Newton-Schulz', 'Newton-Schulz 迭代', 'NS5', '极分解近似'],
    cluster: 'optimizers',
    letter: 'N',
    difficulty: 'engineering',
    intuition: '用 5 步纯矩阵乘五次多项式把奇异值快速压向 1，完全避开 GPU 极慢的精确 SVD 分解。',
    formula: 'X_{k+1} = a X_k + (b A + c A^2) X_k,  A = X_k X_k^T',
    formulaLatex: 'X_{k+1} = a X_k + (b A + c A^2) X_k,\\quad A = X_k X_k^{\\top}',
    complexity: '5 步 BF16 GEMM，FLOPs 占单步前反向 < 1%',
    tradeoffs: '选取非标准五次系数 (a=3.4445, b=-4.7750, c=2.0315) 在小奇异值处拥有极大斜率，5 步即可在 BF16 下稳定工作。',
    pitfall: '迭代前必须先用 Frobenius 范数归一化 X_0 = G / (‖G‖_F + ε)，否则最大奇异值 > 1 时多项式会在 2 步内爆炸为 NaN。',
    labLink: { label: '观察奇异值拉平动画', to: '/lab?preset=muon-vs-adamw' },
    articleLink: { label: 'Muon 与 Newton-Schulz 原理', to: '/articles/142' },
    relatedIds: ['muon', 'bf16', 'adamw'],
    poroQuestion: 'Muon 里 5 步 Newton-Schulz 迭代的系数 (3.4445, -4.7750, 2.0315) 是怎么设计出来的，BF16 下为什么不会炸？',
  },
  {
    id: 'adamw',
    term: 'AdamW',
    zhName: '解耦权重衰减自适应矩估计',
    aliases: ['AdamW', 'Adam', 'Decoupled Weight Decay'],
    cluster: 'optimizers',
    letter: 'A',
    difficulty: 'foundation',
    intuition: '给每个标量参数配独立“惯性（一阶矩）+ 坡度缩放器（二阶矩）”，并把 L2 正则从自适应分母中解耦出来。',
    formula: 'θ_{t+1} = (1 - ηλ)θ_t - η · m̂_t / (√v̂_t + ε)',
    formulaLatex: '\\theta_{t+1} = (1 - \\eta\\lambda)\\theta_t - \\eta \\frac{\\hat{m}_t}{\\sqrt{\\hat{v}_t} + \\epsilon}',
    complexity: '每个参数额外占 8B（FP32 m + v）状态显存，O(P)',
    tradeoffs: '对超参容忍度极高、几乎通吃所有模态，但在大矩阵尺度下缺乏跨维度谱信息，且 FP32 优化器状态是显存头号大户。',
    pitfall: '经典 Adam 把 L2 项混进梯度再除以 √v̂，导致大梯度参数的权重衰减失效；β₂ 过大（如 0.999）在 LLM 大 batch 下会迟钝引发 loss spike。',
    labLink: { label: 'AdamW vs Muon 曲率对比', to: '/lab?preset=muon-vs-adamw' },
    articleLink: { label: '大模型优化器演进笔记', to: '/articles/141' },
    relatedIds: ['muon', 'zero', 'galore', 'cosine-warmup', 'gradient-clipping'],
    evolvesTo: ['muon', 'soap-shampoo', 'galore'],
    poroQuestion: 'AdamW 相比传统 Adam+L2 在工程上到底修正了什么数学偏差，LLM 预训练为何常把 β2 从 0.999 调低到 0.95？',
  },
  {
    id: 'zero',
    term: 'ZeRO',
    zhName: '零冗余优化器分布式切分',
    aliases: ['ZeRO', 'ZeRO-1', 'ZeRO-2', 'ZeRO-3', 'FSDP'],
    cluster: 'optimizers',
    letter: 'Z',
    difficulty: 'engineering',
    intuition: '数据并行不再每张卡都囤完整模型副本，而是把优化器状态（S1）、梯度（S2）、权重（S3）按卡号切片，用通信换显存。',
    formula: 'Mem(ZeRO-3) = (2 + 2 + 12)Ψ / N_d  Bytes (混合精度)',
    formulaLatex: '\\text{Mem}_{\\text{ZeRO-3}} = \\frac{(2 + 2 + 12)\\Psi}{N_d}\\text{ Bytes}',
    complexity: 'S1/S2 通信量同 Ring AllReduce (2Ψ)；S3 升至 3Ψ（1.5×）',
    tradeoffs: 'ZeRO-1/2 几乎零额外通信开销即可削掉 4×–8× 状态显存；ZeRO-3/FSDP 可塞下超大模型但受跨机带宽制约明显。',
    pitfall: '跨节点千兆/低速以太网硬开 ZeRO-3 会让 GPU 算力利用率（MFU）跌破 15%，应优先机内 FSDP + 机间 ZeRO-1/DP 混合切分。',
    articleLink: { label: 'LLM 显存与并行训练指南', to: '/articles/141' },
    relatedIds: ['adamw', 'gradient-checkpointing', 'tensor-parallelism', 'fp8'],
    prerequisites: ['adamw', 'tensor-parallelism'],
    evolvesTo: ['context-parallelism'],
    poroQuestion: 'ZeRO Stage 1/2/3 与 PyTorch FSDP 在通信原语和显存开销上有什么本质区别？',
  },
  {
    id: 'fp8',
    term: 'FP8 (E4M3 / E5M2)',
    zhName: '8 位浮点混合精度训练与推理',
    aliases: ['FP8', 'FP8 (E4M3 / E5M2)', 'E4M3', 'E5M2', 'E4M3FN', 'FP8 混合精度'],
    cluster: 'optimizers',
    letter: 'F',
    difficulty: 'engineering',
    intuition: '前向激活与权重用 E4M3（4 位指数 3 位尾数，上限 448 保精度）、反向梯度用 E5M2（5 位指数 2 位尾数，上限 57344 保动态范围），再按细粒度块（Tile/Block）动态缩放，把 Tensor Core 吞吐翻倍。',
    formula: 'x_q = clip(round(x / s), -Q_max, Q_max),  E4M3 ≤ 448 | E5M2 ≤ 57344',
    formulaLatex: 'x_q = \\operatorname{clip}\\!\\left(\\operatorname{round}(x / s), -Q_{\\max}, Q_{\\max}\\right),\\quad s = \\frac{\\max(|X_{\\text{blk}}|)}{Q_{\\max}}',
    complexity: '带宽减半、H100/B200 峰值算力 2× BF16',
    tradeoffs: 'DeepSeek-V3 证明 1×128 激活分组 + 128×128 权重分块缩放可将 FP8 训练相对损失压在 0.25% 以内，而张量级粗缩放极易下溢。',
    pitfall: '长序列累加若留在 FP8 Tensor Core 内部低位累加器会累积舍入漂移，必须每隔 K 个 WGMMA 周期提升回 FP32 累加器。',
    labLink: { label: 'FP8 显存与吞吐计算器', to: '/lab?preset=llm-memory-roofline' },
    articleLink: { label: 'FP8 / NF4 位级浮点解剖仪', to: '/inspector' },
    relatedIds: ['bf16', 'nf4', 'bitnet-b158', 'roofline', 'deepseek-mla'],
    prerequisites: ['bf16'],
    evolvesTo: ['nf4', 'bitnet-b158'],
    poroQuestion: 'DeepSeek-V3 为什么要采用细粒度分块（Tile-wise / Block-wise）FP8 量化，以及高精度 FP32 累加如何避免精度漂移？',
  },
  {
    id: 'bf16',
    term: 'BF16',
    zhName: '脑浮点 16 位格式',
    aliases: ['BF16', 'bfloat16', 'Brain Floating Point'],
    cluster: 'optimizers',
    letter: 'B',
    difficulty: 'foundation',
    intuition: '保留 FP32 全部 8 位指数（同量级动态范围，极难溢出），把尾数砍到 7 位，告别 FP16 繁琐的 Loss Scaling 调参。',
    formula: '1 sign + 8 exponent + 7 mantissa  (范围 ±3.4×10^38)',
    formulaLatex: '1_{\\text{sign}} + 8_{\\text{exp}} + 7_{\\text{mantissa}} \\Rightarrow \\text{range } \\approx \\pm 3.4\\times 10^{38}',
    complexity: '显存与带宽均为 FP32 的 50%',
    tradeoffs: '训练稳定性完胜 FP16，但 7 位尾数只有约 0.78% 相对分辨率，因此 Master Weights 与累加器仍需 FP32。',
    pitfall: '直接在 BF16 上做小步长权重累加（w = w - 1e-5 * g）会被吞掉（swamping）导致参数“冻住”，必须保留 FP32 主权重或随机舍入。',
    labLink: { label: '对比 BF16/FP8 显存占用', to: '/lab?preset=llm-memory-roofline' },
    relatedIds: ['fp8', 'adamw', 'newton-schulz'],
    poroQuestion: '为什么大模型训练普遍选 BF16 而不是 FP16，且优化器内部为何仍要维护一份 FP32 主权重？',
  },
  {
    id: 'soap-shampoo',
    term: 'SOAP / Shampoo',
    zhName: '克罗内克分解二阶预条件优化器',
    aliases: ['SOAP', 'Shampoo', 'Kronecker Preconditioner'],
    cluster: 'optimizers',
    letter: 'S',
    difficulty: 'frontier',
    intuition: '把庞大的 Hessian 曲率近似拆成左右两个小矩阵 L 和 R，在其特征基底里跑 Adam，兼具二阶加速与可控显存。',
    formula: 'G̃ = Q_L^T G Q_R → Adam(G̃) → Q_L Δ̃ Q_R^T',
    formulaLatex: '\\tilde{G} = Q_L^{\\top} G Q_R \\xrightarrow{\\text{Adam}} \\tilde{\\Delta} \\mapsto Q_L \\tilde{\\Delta} Q_R^{\\top}',
    complexity: '每 f 步做一次特征分解，状态约 2×–3× 权重大小',
    tradeoffs: '在极端病态曲率问题上比 AdamW 节省 30%–40% 步数，但实现复杂度和特征分解频率调参显著高于 Muon。',
    pitfall: '特征基底刷新频率过高会拖垮单步墙钟时间，过低则基底过时引发更新方向偏斜。',
    labLink: { label: '优化器曲率对比实验', to: '/lab?preset=muon-vs-adamw' },
    articleLink: { label: '大模型优化器前沿对比', to: '/articles/141' },
    relatedIds: ['muon', 'adamw', 'newton-schulz'],
    poroQuestion: 'SOAP、Shampoo 和 Muon 三种矩阵级优化器在数学本质和工程落地成本上有什么差异？',
  },
  {
    id: 'gradient-checkpointing',
    term: 'Gradient Checkpointing',
    zhName: '激活重计算（梯度检查点）',
    aliases: ['Gradient Checkpointing', 'Activation Checkpointing', '激活重计算'],
    cluster: 'optimizers',
    letter: 'G',
    difficulty: 'foundation',
    intuition: '前向传播时只保留每层入口的少量锚点张量，反向需要中间激活时当场重算一遍，用 ~33% 算力换取数倍激活显存。',
    formula: 'Mem: O(L) → O(√L) 或 O(L/k),  Compute: +1× Forward (≈+33%)',
    formulaLatex: '\\text{Activation Mem}: O(L) \\to O(\\sqrt{L}),\\quad \\text{Compute}: \\approx +33\\%',
    complexity: '时间 +25%–33%，激活显存降低 60%–85%',
    tradeoffs: '选择性重计算（Selective Checkpointing，仅重算高显存低算力的 Attention Softmax/Dropout，保留昂贵 GEMM 输出）性价比最高。',
    pitfall: '在重计算块内使用未保存 RNG 状态的 Dropout 会导致前反向掩码不一致，梯度悄然出错。',
    relatedIds: ['zero', 'flash-attention', 'roofline'],
    poroQuestion: 'Megatron-LM 的选择性激活重计算（Selective Activation Recomputation）具体重算哪些算子、保留哪些算子？',
  },
  {
    id: 'rmsnorm',
    term: 'RMSNorm',
    zhName: '均方根层归一化',
    aliases: ['RMSNorm', 'Pre-RMSNorm', 'QK-Norm'],
    cluster: 'optimizers',
    letter: 'R',
    difficulty: 'foundation',
    intuition: '砍掉 LayerNorm 里“减均值”那一步，只按均方根缩放向量长度，在保持数值稳定的同时省去一半归约开销。',
    formula: 'RMSNorm(x) = (x / √(mean(x²) + ε)) ⊙ γ',
    formulaLatex: '\\operatorname{RMSNorm}(x) = \\frac{x}{\\sqrt{\\frac{1}{d}\\sum_{i=1}^d x_i^2 + \\epsilon}} \\odot \\gamma',
    complexity: 'O(d) 单次规约，融合核下较 LayerNorm 提速 10%–30%',
    tradeoffs: '现代 LLM 普遍采用 Pre-RMSNorm + QK-Norm（对 Query/Key 单独归一化），有效压制注意力 logit 爆炸。',
    pitfall: '在 FP16/BF16 下必须先把 x² 规约升到 FP32，否则大激活平方直接溢出为 inf。',
    relatedIds: ['bf16', 'gradient-clipping', 'rope'],
    poroQuestion: '为什么现代大模型几乎全员使用 Pre-RMSNorm，而 ViT 和超大模型还要额外加 QK-Norm？',
  },
  {
    id: 'cosine-warmup',
    term: 'Warmup & Cosine / WSD',
    zhName: '预热与余弦 / WSD 学习率调度',
    aliases: ['Cosine Decay', 'WSD', 'Warmup-Stable-Decay', '学习率调度'],
    cluster: 'optimizers',
    letter: 'W',
    difficulty: 'foundation',
    intuition: '训练初期梯度方向像无头苍蝇需线性预热稳住二阶矩；后期退火（或 WSD 平台期+末期快速衰减）把参数滑进宽阔盆地。',
    formula: 'η(t) = η_min + ½(η_max - η_min)(1 + cos(π · t / T))',
    formulaLatex: '\\eta(t) = \\eta_{\\min} + \\frac{1}{2}(\\eta_{\\max} - \\eta_{\\min})\\!\\left(1 + \\cos\\frac{\\pi t}{T}\\right)',
    complexity: 'O(1) 标量计算',
    tradeoffs: 'WSD（Warmup-Stable-Decay）无需提前锁死总训练 token 数，随时可以从 Stable checkpoint 分叉退火，极适合持续预训练。',
    pitfall: 'Cosine 调度若提前把总步数 T 设错，中途想续训会遭遇学习率已归零的尴尬，不得不重新拉高引发震荡。',
    relatedIds: ['adamw', 'muon', 'gradient-clipping'],
    poroQuestion: 'WSD（Warmup-Stable-Decay）调度器为什么正在取代传统 Cosine Decay 成为大模型持续预训练标配？',
  },
  {
    id: 'gradient-clipping',
    term: 'Gradient Clipping',
    zhName: '全局范数梯度裁剪',
    aliases: ['Gradient Clipping', 'Grad Clip', '梯度裁剪'],
    cluster: 'optimizers',
    letter: 'G',
    difficulty: 'foundation',
    intuition: '给全模型梯度向量套上最大长度上限（通常 1.0），遇到脏数据悬崖时只缩小步长而不改变下降方向。',
    formula: 'g ← g · min(1, τ / (‖g‖_2 + ε))',
    formulaLatex: 'g \\leftarrow g \\cdot \\min\\!\\left(1,\\; \\frac{\\tau}{\\|g\\|_2 + \\epsilon}\\right)',
    complexity: '一次全参数 L2 范数 AllReduce，O(P)',
    tradeoffs: '全局范数裁剪（clip_grad_norm_）保持各层相对比例不变，远优于破坏梯度方向的逐元素裁剪（clip_grad_value_）。',
    pitfall: '若监控日志里 grad_norm 长期贴着裁剪阈值反复撞墙，不是把 τ 调大，而是学习率过高、数据脏样本或数值精度出错的警报。',
    relatedIds: ['adamw', 'rmsnorm', 'cosine-warmup'],
    poroQuestion: '监控 LLM 预训练时，grad_norm 持续触发裁剪上限通常暴露了哪几类根因？',
  },
  {
    id: 'lora',
    term: 'LoRA / QLoRA',
    zhName: '低秩适配与 4-bit 量化微调',
    aliases: ['LoRA', 'QLoRA', 'Low-Rank Adaptation', '低秩微调'],
    cluster: 'optimizers',
    letter: 'L',
    difficulty: 'foundation',
    intuition: '冻结庞大的预训练主权重 W₀，在旁路挂一对极窄的低秩矩阵 B·A（r ≪ d）只学增量变化；QLoRA 再把冻结的 W₀ 压到 NF4 4-bit，单张消费卡就能微调 65B 模型。',
    formula: 'W = W_0 + (α / r) · B A,  A ∈ R^{r×k}, B ∈ R^{d×r}',
    formulaLatex: 'W = W_0 + \\frac{\\alpha}{r}\\, B A,\\quad A \\in \\mathbb{R}^{r \\times k},\\; B \\in \\mathbb{R}^{d \\times r}',
    complexity: '可训练参数降至原模型 0.1%–2%，推理前可合并 W₀ + (α/r)BA 零额外延迟',
    tradeoffs: '把微调显存和优化器状态压到极低且支持多租户热切换 Adapter；但低秩子空间限制了海量新知识注入，拟合上限弱于全参微调。',
    pitfall: '仅给 Attention 的 Q/V 挂 LoRA 效果远不如覆盖全部线性层（含 MLP gate/up/down）；且初始必须保证 B=0 让训练起点严格等价于原模型。',
    labLink: { label: 'LoRA / DoRA / QLoRA 显存仿真', to: '/lab?preset=lora-svd-memory' },
    articleLink: { label: '大模型高效微调与显存核算', to: '/calculator' },
    relatedIds: ['dora', 'nf4', 'galore', 'adamw'],
    prerequisites: ['adamw', 'bf16'],
    evolvesTo: ['dora', 'nf4', 'galore'],
    poroQuestion: 'LoRA 为什么要求 A 用高斯初始化、B 用全零初始化？只挂在 Q/V 上和挂在全部 Linear 层上表现差距有多大？',
  },
  {
    id: 'dora',
    term: 'DoRA',
    zhName: '权重分解低秩自适应微调',
    aliases: ['DoRA', 'Weight-Decomposed Low-Rank Adaptation', '权重分解微调'],
    cluster: 'optimizers',
    letter: 'D',
    difficulty: 'frontier',
    intuition: '把预训练权重拆成“模长向量 m（幅度）× 单位方向矩阵 V/‖V‖_c”，让 LoRA 专心学方向微调、独立标量向量 m 专心学幅度缩放，学习动力学逼近全参微调。',
    formula: 'W\' = m · (W_0 + B A) / ‖W_0 + B A‖_c',
    formulaLatex: 'W\' = m \\odot \\frac{W_0 + \\Delta V}{\\|W_0 + \\Delta V\\|_c},\\quad \\Delta V = \\frac{\\alpha}{r} B A',
    complexity: '仅比 LoRA 多出每列 1 个标量参数 m（<0.01%），推理可无损融合零开销',
    tradeoffs: '在低秩（r=4/8）下显著超越 LoRA，消除了 LoRA 幅度与方向强正相关的表达瓶颈；训练期因列范数归一化会略增约 15%–25% 显存与耗时。',
    pitfall: '反向传播若把列范数 ‖W₀+BA‖_c 纳入梯度图会导致显存暴涨，论文标准实现必须对分母列范数加 stop-gradient（detach）兼顾显存与收敛。',
    labLink: { label: 'LoRA vs DoRA 秩分解仿真', to: '/lab?preset=lora-svd-memory' },
    articleLink: { label: 'LoRA / DoRA / QLoRA 显存测算', to: '/calculator' },
    relatedIds: ['lora', 'nf4', 'galore', 'rmsnorm'],
    prerequisites: ['lora'],
    evolvesTo: ['galore'],
    poroQuestion: 'DoRA 把权重分解为幅度 m 和方向 V/‖V‖ 后，为什么比标准 LoRA 的梯度更新模式更接近全参数微调？',
  },
  {
    id: 'galore',
    term: 'GaLore',
    zhName: '梯度低秩投影全参显存压缩',
    aliases: ['GaLore', 'Gradient Low-Rank Projection', '低秩梯度优化'],
    cluster: 'optimizers',
    letter: 'G',
    difficulty: 'frontier',
    intuition: '不把权重锁死在低秩旁路，而是利用“训练梯度天然近似低秩”的规律，定期用 SVD 求投影基 P 把完整梯度压进 r 维子空间跑 Adam，再反投影回全参数更新。',
    formula: 'R_t = P_t^T G_t → Adam(R_t) → W_{t+1} = W_t - η · P_t N_t',
    formulaLatex: 'R_t = P_t^{\\top} G_t,\\quad \\tilde{G}_t = P_t \\operatorname{Adam}(R_t),\\quad W_{t+1} = W_t - \\eta \\tilde{G}_t',
    complexity: '优化器状态显存暴降 65%+（全参更新而非子空间受限），单张 24GB 卡可预训练 7B',
    tradeoffs: '既保留全参数满秩表达力（可做从零预训练），又享受类 LoRA 级的极低优化器显存；配合逐层反向更新（Layer-wise Update）还能进一步削峰。',
    pitfall: '投影矩阵 P_t 的刷新间隔 T 设得过小会让 SVD 成为训练瓶颈，设得过大则梯度子空间陈旧拖慢收敛（典型甜点 T=200 步）。',
    labLink: { label: '对比全参 / LoRA / 低秩显存', to: '/lab?preset=lora-svd-memory' },
    articleLink: { label: '大模型优化器与显存演进', to: '/articles/141' },
    relatedIds: ['adamw', 'lora', 'dora', 'zero', 'muon'],
    prerequisites: ['adamw', 'lora'],
    evolvesTo: ['muon'],
    poroQuestion: 'GaLore 和 LoRA 同样利用了低秩结构省显存，为什么 GaLore 支持从零预训练而 LoRA 通常只能用于微调？',
  },
  {
    id: 'nf4',
    term: 'NF4 (NormalFloat4)',
    zhName: '正态分位 4 位信息论最优量化',
    aliases: ['NF4', 'NormalFloat4', 'NF4 (NormalFloat4)', '4-bit NormalFloat', 'Double Quantization'],
    cluster: 'optimizers',
    letter: 'N',
    difficulty: 'engineering',
    intuition: '预训练神经网络权重天然近似零均值正态分布 N(0,σ²)，与其用等距 16 档 INT4 浪费尾部码点，不如按正态分布等概率分位点摆 16 个非均匀刻度，让每档承载完全相同的信息量。',
    formula: 'q_i = ½ [ Q_X(i / (2^k + 1)) + Q_X((i+1) / (2^k + 1)) ],  i ∈ [0..15]',
    formulaLatex: 'q_i = \\frac{1}{2}\\!\\left(Q_X\\!\\left(\\frac{i}{2^k + 1}\\right) + Q_X\\!\\left(\\frac{i+1}{2^k + 1}\\right)\\right),\\quad X \\sim \\mathcal{N}(0,1)',
    complexity: '权重仅占 0.5 Bytes/param（配 64-权重分块 + 双重量化约 0.56 Bytes），显存压缩 ~4×',
    tradeoffs: 'QLoRA 显存压缩引擎：在 4-bit 静态存储下精度显著高于 FP4/INT4，推理或反传时按块实时反量化回 BF16 计算。',
    pitfall: '必须对零点做不对称精确对齐（确保 0.0 精确落在码表索引 7 避免 padding 偏差），且量化块过大（>64）会被单个离群大权重拉垮整块分辨率。',
    labLink: { label: 'QLoRA NF4 显存与秩仿真', to: '/lab?preset=lora-svd-memory' },
    articleLink: { label: 'NF4 位级码表解剖仪', to: '/inspector' },
    relatedIds: ['lora', 'fp8', 'bitnet-b158', 'bf16'],
    prerequisites: ['fp8', 'lora'],
    evolvesTo: ['bitnet-b158'],
    poroQuestion: 'QLoRA 的 NF4 为什么比均匀 INT4 精度高得多，双重量化（Double Quantization）又是如何进一步省下每个参数 0.37 bit 显存的？',
  },
  {
    id: 'bitnet-b158',
    term: 'BitNet b1.58',
    zhName: '三值权重 1.58 位原生低比特架构',
    aliases: ['BitNet', 'BitNet b1.58', '1.58-bit LLM', '三值量化'],
    cluster: 'optimizers',
    letter: 'B',
    difficulty: 'frontier',
    intuition: '把所有线性层权重原生训练成 {-1, 0, +1} 三个离散值（log₂3 ≈ 1.58 bit），矩阵乘法里的昂贵浮点乘彻底退化成纯整数加减法与跳过零值。',
    formula: 'W̃ = RoundClip(W / (γ + ε), -1, 1),  γ = mean(|W|),  log₂(3) ≈ 1.585 bits',
    formulaLatex: '\\tilde{W} = \\operatorname{RoundClip}\\!\\left(\\frac{W}{\\gamma + \\epsilon}, -1, 1\\right),\\quad \\gamma = \\frac{1}{nm}\\sum_{i,j}|W_{ij}|',
    complexity: '权重显存较 FP16 压缩 ~10×，CPU/专用硬件能耗与延迟骤降 2×–6×',
    tradeoffs: '在 3B+ 规模上从零训练（QAT + STE 直通估计）可逼近同尺寸 FP16 困惑度，彻底打破端侧大模型显存带宽墙；代价是不能直接把现成 FP16 权重无损后量化。',
    pitfall: '前向用三值权重但反向必须保留高精度 FP32/BF16 隐权重（Shadow Weights）+ STE 直通梯度，且必须配更大初始学习率才能跨越量化台阶。',
    labLink: { label: '对比低比特权重与带宽墙', to: '/lab?preset=llm-memory-roofline' },
    articleLink: { label: '低精度数值格式位级解剖', to: '/inspector' },
    relatedIds: ['nf4', 'fp8', 'roofline', 'bf16'],
    prerequisites: ['fp8', 'nf4'],
    poroQuestion: 'BitNet b1.58 为什么引入 0 形成 {-1, 0, +1} 后效果远好于纯 1-bit {-1, +1}，以及为什么在 GPU 上需要定制 LUT 核才能兑现加速？',
  },

  // ==========================================================================
  // 2. 强化学习与后训练 (15)
  // ==========================================================================
  {
    id: 'bellman',
    term: 'Bellman Equation',
    zhName: '贝尔曼最优方程',
    aliases: ['Bellman', 'Bellman Equation', '贝尔曼方程', '贝尔曼最优方程'],
    cluster: 'rl-post-training',
    letter: 'B',
    difficulty: 'foundation',
    intuition: '今天这个状态的价值 = 眼下这一步的即时奖励 + 折扣后“明天所有可能去处”的期望价值，把无限步规划折叠成单步自洽递推。',
    formula: 'V*(s) = max_a [ R(s,a) + γ ∑_{s\'} P(s\'|s,a) V*(s\') ]',
    formulaLatex: 'V^*(s) = \\max_{a}\\Big[R(s,a) + \\gamma \\sum_{s\'} P(s\'\\mid s,a)V^*(s\')\\Big]',
    complexity: '表格值迭代每轮 O(|S|² |A|)，以 γ 速率压缩映射收敛',
    tradeoffs: 'γ ∈ [0,1) 保证贝尔曼算子是压缩映射、唯一不动点存在；但在高维连续空间需函数近似，与自举/离策略结合易触发致命三元组发散。',
    pitfall: '把 γ 设成 1.0 且环境无终止态会导致价值无限发散；γ 过小（如 0.5）则让智能体变得极端短视。',
    labLink: { label: 'GridWorld 贝尔曼值迭代沙盒', to: '/lab?preset=gridworld-rl' },
    articleLink: { label: '强化学习：贝尔曼方程推导', to: '/articles/125' },
    relatedIds: ['td-learning', 'gae', 'ppo', 'policy-gradient'],
    poroQuestion: '为什么贝尔曼最优算子在 γ<1 时一定是压缩映射？引入神经网络函数近似后为何会打破收敛保证？',
  },
  {
    id: 'td-learning',
    term: 'TD Learning',
    zhName: '时序差分学习',
    aliases: ['TD', 'TD Learning', 'TD(0)', 'Temporal Difference', '时序差分'],
    cluster: 'rl-post-training',
    letter: 'T',
    difficulty: 'foundation',
    intuition: '不必等到整局游戏结束才复盘，走完一步就拿“眼下奖励 + 对下步的当前猜测”去修正上一步的估值（用猜测修正猜测）。',
    formula: 'δ_t = r_t + γ V(s_{t+1}) - V(s_t),  V(s_t) ← V(s_t) + α δ_t',
    formulaLatex: '\\delta_t = r_t + \\gamma V(s_{t+1}) - V(s_t),\\quad V(s_t) \\leftarrow V(s_t) + \\alpha \\delta_t',
    complexity: '单步在线更新 O(1)，无需存整条轨迹',
    tradeoffs: '相比蒙特卡洛（无偏高方差），TD 有偏但方差低得多且能处理连续无终止任务；TD(λ) 在两者之间连续插值。',
    pitfall: '深度 Q 学习若直接用当前网络算 TD 目标会“自己追着自己尾巴跑”，必须引入滞后的 Target Network 稳住目标。',
    labLink: { label: 'Q-Learning / 值迭代互动网格', to: '/lab?preset=gridworld-rl' },
    articleLink: { label: '强化学习：MDP 与价值函数', to: '/articles/123' },
    relatedIds: ['bellman', 'gae', 'ppo'],
    poroQuestion: 'TD(0) 自举更新和蒙特卡洛回报在偏差-方差权衡上怎么选？Target Network 如何缓解自举不稳定？',
  },
  {
    id: 'policy-gradient',
    term: 'Policy Gradient',
    zhName: '策略梯度定理（REINFORCE）',
    aliases: ['Policy Gradient', 'REINFORCE', '策略梯度', 'Log-Derivative Trick'],
    cluster: 'rl-post-training',
    letter: 'P',
    difficulty: 'foundation',
    intuition: '好结局轨迹里选过的动作全提高对数概率，坏结局里选过的动作压低对数概率——通过 log-derivative 技巧绕开不可微环境动力学。',
    formula: '∇_θ J(θ) = E[ ∑_t ∇_θ log π_θ(a_t|s_t) · (R_t - b(s_t)) ]',
    formulaLatex: '\\nabla_\\theta J(\\theta) = \\mathbb{E}\\!\\left[\\sum_t \\nabla_\\theta \\log \\pi_\\theta(a_t\\mid s_t)\\,(R_t - b(s_t))\\right]',
    complexity: '每轮需在线采样完整轨迹，样本效率低于 off-policy',
    tradeoffs: '直接优化随机策略，天然支持高维连续动作和离散大词表（LLM 生成），核心痛点是梯度方差极大，必须减基线 b(s_t)。',
    pitfall: '若基线 b 意外依赖了当前动作 a_t，会引入系统性梯度偏差；不减基线直接乘全正奖励会让所有动作互相争抢概率、收敛极慢。',
    articleLink: { label: '策略梯度与深度 RL 演进', to: '/articles/131' },
    relatedIds: ['ppo', 'grpo', 'rloo', 'gae'],
    poroQuestion: '策略梯度中减去仅依赖状态 s 的基线 b(s) 为什么在数学上严格保持无偏，却能大幅降低梯度方差？',
  },
  {
    id: 'ppo',
    term: 'PPO',
    zhName: '近端策略优化',
    aliases: ['PPO', 'Proximal Policy Optimization', 'PPO-Clip'],
    cluster: 'rl-post-training',
    letter: 'P',
    difficulty: 'engineering',
    intuition: '给新旧策略的概率比值 r_t 戴上 [1-ε, 1+ε] 紧箍咒：单步步子迈太大就截断梯度，免去 TRPO 昂贵的共轭梯度二阶求解。',
    formula: 'L^CLIP = E[ min(r_t A_t, clip(r_t, 1-ε, 1+ε) A_t) ]',
    formulaLatex: 'L^{\\text{CLIP}}(\\theta) = \\mathbb{E}\\!\\left[\\min\\!\\left(r_t A_t,\\; \\operatorname{clip}(r_t, 1-\\epsilon, 1+\\epsilon)A_t\\right)\\right]',
    complexity: 'LLM RLHF 需同时驻留 Actor + Critic + Ref + RM 4 份模型权重',
    tradeoffs: '通用性极强、控制与游戏领域王者；但在大模型长思维链后训练中，与 Actor 等大的 Critic 网络带来巨大显存和冷启动负担。',
    pitfall: 'LLM 场景下 Critic 初始未对齐会在前几百步输出噪声优势估计，直接把好策略带偏，通常需先单独预热 Critic 或改用无 Critic 方案。',
    labLink: { label: 'GRPO vs PPO 显存与方差仿真', to: '/lab?preset=grpo-vs-ppo' },
    articleLink: { label: 'DeepSeek-R1 与 PPO/GRPO 拆解', to: '/articles/132' },
    relatedIds: ['grpo', 'dpo', 'gae', 'kl-penalty', 'policy-gradient'],
    prerequisites: ['policy-gradient', 'gae'],
    evolvesTo: ['grpo', 'dpo', 'rloo'],
    poroQuestion: '为什么 PPO 在传统 RLHF 需要维护 4 个模型，而 Critic 预热不当会怎样摧毁 Actor 的推理能力？',
  },
  {
    id: 'dpo',
    term: 'DPO',
    zhName: '直接偏好优化',
    aliases: ['DPO', 'Direct Preference Optimization'],
    cluster: 'rl-post-training',
    letter: 'D',
    difficulty: 'engineering',
    intuition: '利用 KL 约束 RL 的闭式解，把奖励函数用策略概率比反解出来，将两阶段 RLHF 化简为纯离线成对分类交叉熵。',
    formula: 'L_DPO = -E[ log σ( β log(π(y_w)/π_ref(y_w)) - β log(π(y_l)/π_ref(y_l)) ) ]',
    formulaLatex: '\\mathcal{L}_{\\text{DPO}} = -\\mathbb{E}\\!\\left[\\log \\sigma\\!\\left(\\beta\\log\\frac{\\pi_\\theta(y_w)}{\\pi_{\\text{ref}}(y_w)} - \\beta\\log\\frac{\\pi_\\theta(y_l)}{\\pi_{\\text{ref}}(y_l)}\\right)\\right]',
    complexity: '仅需 Actor + Ref（无 RM/Critic），显存减半、训练极简',
    tradeoffs: '工程上手成本最低，适合静态风格与安全对齐；但属 off-policy 离线训练，面对分布偏移和复杂多步数学/代码探索天花板低于在线 RL。',
    pitfall: '经典退化现象是 y_w 和 y_l 的似然一起下降（只要 y_l 降得更快损失就变小），导致模型胡言乱语，需控制 β、加 SFT 正则或切在线迭代。',
    labLink: { label: 'DPO / IPO / SimPO 对齐沙盒', to: '/lab?preset=dpo-ipo-grpo' },
    articleLink: { label: '大模型后训练对齐路线对比', to: '/articles/132' },
    relatedIds: ['ipo', 'simpo', 'ppo', 'grpo', 'kl-penalty'],
    prerequisites: ['ppo', 'kl-penalty'],
    evolvesTo: ['ipo', 'simpo'],
    poroQuestion: 'DPO 训练中为什么经常出现 chosen 和 rejected 的对数概率同时下降的现象，工程上怎么缓解？',
  },
  {
    id: 'ipo',
    term: 'IPO',
    zhName: '恒等偏好优化（抗过拟合二次损失）',
    aliases: ['IPO', 'Identity Preference Optimization', '恒等偏好优化'],
    cluster: 'rl-post-training',
    letter: 'I',
    difficulty: 'engineering',
    intuition: 'DPO 依赖 Bradley-Terry 强假设，遇到 100% 确定性偏好数据会把对数概率差无限推向 +∞ 导致过拟合；IPO 用二次回归损失把概率比锁定在有限目标间隔 1/(2τ) 处，自带硬正则刹车。',
    formula: 'L_IPO = E[ ( log(π(y_w)/π_ref(y_w)) - log(π(y_l)/π_ref(y_l)) - 1/(2τ) )² ]',
    formulaLatex: '\\mathcal{L}_{\\text{IPO}} = \\mathbb{E}\\!\\left[\\left(\\log\\frac{\\pi_\\theta(y_w)\\,\\pi_{\\text{ref}}(y_l)}{\\pi_{\\text{ref}}(y_w)\\,\\pi_\\theta(y_l)} - \\frac{1}{2\\tau}\\right)^2\\right]',
    complexity: '同 DPO（Actor + Ref），零额外模型开销，多轮训练不崩坏',
    tradeoffs: '彻底消除 DPO 在确定性标注集上的“无限放大 margin 压垮 KL 正则”缺陷；代价是对 τ 超参标定更敏感，且仍需维护冻结参考模型 π_ref。',
    pitfall: '若把 τ 设得过小会导致目标间隔 1/(2τ) 过大，退化回与 DPO 类似的过优化；生产上通常取 τ ∈ [0.1, 0.5] 并监控 margin 收敛平台。',
    labLink: { label: 'DPO vs IPO 抗过拟合仿真', to: '/lab?preset=dpo-ipo-grpo' },
    articleLink: { label: '后训练偏好对齐演进专栏', to: '/hotspots?series_key=rl-post-training' },
    relatedIds: ['dpo', 'simpo', 'kl-penalty', 'reward-hacking'],
    prerequisites: ['dpo', 'kl-penalty'],
    evolvesTo: ['simpo'],
    poroQuestion: '为什么 DPO 在确定性偏好数据上会让 KL 正则完全失效，IPO 的二次损失函数是如何从数学上根治这一过拟合的？',
  },
  {
    id: 'simpo',
    term: 'SimPO',
    zhName: '无参考模型长度归一化简单偏好优化',
    aliases: ['SimPO', 'Simple Preference Optimization', '简单偏好优化'],
    cluster: 'rl-post-training',
    letter: 'S',
    difficulty: 'frontier',
    intuition: '彻底砍掉参考模型 π_ref，直接把序列平均对数概率当隐式奖励，并加一个目标裕度 γ——既省去 50% 推理显存，又消除“写得越长分数越低/越高”的长度对齐失配。',
    formula: 'L_SimPO = -E[ log σ( (β/|y_w|) log π(y_w|x) - (β/|y_l|) log π(y_l|x) - γ ) ]',
    formulaLatex: '\\mathcal{L}_{\\text{SimPO}} = -\\mathbb{E}\\!\\left[\\log \\sigma\\!\\left(\\frac{\\beta}{|y_w|}\\log\\pi_\\theta(y_w\\mid x) - \\frac{\\beta}{|y_l|}\\log\\pi_\\theta(y_l\\mid x) - \\gamma\\right)\\right]',
    complexity: '仅需单个 Actor 模型（省去 π_ref 约 20%–50% 显存与 100% 参考前向开销）',
    tradeoffs: '奖励定义与推理期长度归一化生成目标严格对齐，在 AlpacaEval 2 / Arena-Hard 上常反超 DPO；缺点是没了 π_ref 锚点，学习率稍大就易跑飞。',
    pitfall: '去掉 π_ref 后缺少锚定拉力，若直接沿用 DPO 的学习率（如 5e-6）极易灾难性遗忘，必须将学习率压低至 3e-7–1e-6 并精细网格搜索 γ/β 比值。',
    labLink: { label: 'SimPO 裕度 γ 与长度归一化仿真', to: '/lab?preset=dpo-ipo-grpo' },
    articleLink: { label: '后训练偏好对齐演进专栏', to: '/hotspots?series_key=rl-post-training' },
    relatedIds: ['dpo', 'ipo', 'grpo', 'rloo'],
    prerequisites: ['dpo', 'ipo'],
    evolvesTo: ['grpo'],
    poroQuestion: 'SimPO 去掉参考模型 π_ref 后为什么反而能在长度控制和对齐指标上超越 DPO，失去 KL 锚点后工程上如何防止策略漂移？',
  },
  {
    id: 'grpo',
    term: 'GRPO',
    zhName: '组相对策略优化',
    aliases: ['GRPO', 'Group Relative Policy Optimization', 'Dr.GRPO'],
    cluster: 'rl-post-training',
    letter: 'G',
    difficulty: 'frontier',
    intuition: '彻底删掉昂贵的 Critic 网络——对同一道题并发采样 G 条回答，直接用这组答案内部奖励的 Z-Score 当相对优势。',
    formula: 'Â_i = (r_i - mean({r_1..r_G})) / (std({r_1..r_G}) + ε)',
    formulaLatex: '\\hat{A}_i = \\frac{r_i - \\operatorname{mean}(\\{r_1,\\dots,r_G\\})}{\\operatorname{std}(\\{r_1,\\dots,r_G\\}) + \\epsilon}',
    complexity: '砍掉 Critic 省 ~40%–50% 训练显存，代价是 Rollout 吞吐增至 G 倍',
    tradeoffs: '极度契合数学/代码等可验证结果奖励（RLVR），单机多卡即可拉起大推理模型后训练；组内全对或全错时梯度归零需动态采样过滤。',
    pitfall: '原生 GRPO 除以 std 与序列长度会导致“答错时越写越长”的长度偏置及难题权重畸变，2025/2026 实践中常改用 Dr.GRPO（去 std/长度归一化）与 Clip-Higher。',
    labLink: { label: 'GRPO Group Size 与方差仿真', to: '/lab?preset=grpo-vs-ppo' },
    articleLink: { label: 'DeepSeek-R1 与 GRPO 深度解析', to: '/articles/132' },
    relatedIds: ['ppo', 'rloo', 'dapo', 'rlvr', 'entropy-collapse'],
    prerequisites: ['ppo', 'rloo'],
    evolvesTo: ['dapo', 'rlvr'],
    poroQuestion: 'GRPO 相比 PPO 省掉了 Critic 网络，但在组内奖励全相同或回复长度差异极大时会引发什么数学偏差？',
  },
  {
    id: 'dapo',
    term: 'DAPO',
    zhName: '解耦裁剪与动态采样策略优化',
    aliases: ['DAPO', 'Decoupled Clip and Dynamic Sampling', 'Clip-Higher'],
    cluster: 'rl-post-training',
    letter: 'D',
    difficulty: 'frontier',
    intuition: '把 GRPO 在大规模长思维链训练中的四大暗坑一次性补齐：非对称放宽上裁剪（Clip-Higher 防熵坍缩）、过滤全对/全错无效组（动态采样）、Token 级损失归约与超长软惩罚。',
    formula: 'clip(r_{i,t}, 1 - ε_low, 1 + ε_high),  ε_high > ε_low;  0 < |{o_i correct}| < G',
    formulaLatex: '\\operatorname{clip}\\!\\left(r_{i,t},\\; 1 - \\epsilon_{\\text{low}},\\; 1 + \\epsilon_{\\text{high}}\\right),\\quad \\epsilon_{\\text{high}} > \\epsilon_{\\text{low}}',
    complexity: '消除无效全 0 梯度组，AIME 推理 RL 训练步数较原生 GRPO 节省 ~50%',
    tradeoffs: '成为 2025–2026 开源大规模 RLVR 事实标准配方；代价是动态采样在训练后期（简单题准确率逼近 100%）会增加 Rollout 过采样倍率。',
    pitfall: '直接用样本级均值损失会让超长错误轨迹的每个 token 权重被稀释，导致“胡说八道越写越长”，必须切到全批次 Token-Level Loss。',
    labLink: { label: '观察 Clip-Higher 与方差收敛', to: '/lab?preset=grpo-vs-ppo' },
    articleLink: { label: '强化学习后训练深度专栏', to: '/hotspots?series_key=rl-post-training' },
    relatedIds: ['grpo', 'entropy-collapse', 'rlvr', 'rloo'],
    prerequisites: ['grpo', 'entropy-collapse'],
    evolvesTo: ['rlvr'],
    poroQuestion: 'DAPO 的四项改进（Clip-Higher、Dynamic Sampling、Token-Level PG Loss、Overlong Reward Shaping）分别解决原生 GRPO 的哪个具体缺陷？',
  },
  {
    id: 'rloo',
    term: 'RLOO',
    zhName: '留一法在线 REINFORCE',
    aliases: ['RLOO', 'REINFORCE Leave-One-Out'],
    cluster: 'rl-post-training',
    letter: 'R',
    difficulty: 'frontier',
    intuition: '同样对单条 Prompt 采样 K 条回答，但计算第 i 条的优势时基线只取“其余 K-1 条的平均分”，严格避免样本自己污染自己的基线。',
    formula: 'Â_i = r_i - (1 / (K - 1)) ∑_{j≠i} r_j',
    formulaLatex: '\\hat{A}_i = r_i - \\frac{1}{K - 1}\\sum_{j \\neq i} r_j',
    complexity: '无 Critic，K 条并行采样，梯度严格无偏',
    tradeoffs: '相比 GRPO 不除以组内标准差，保留了题目难度的真实奖励幅度信号，且在 K 较小（如 K=4）时比含自身均值基线方差更优。',
    pitfall: '当不同任务的奖励量纲差异悬殊时，缺少尺度归一化会让高量纲任务主导梯度更新，需提前统一奖励标度。',
    labLink: { label: '对比组内基线方差行为', to: '/lab?preset=grpo-vs-ppo' },
    articleLink: { label: '后训练强化学习系列专栏', to: '/hotspots?series_key=rl-post-training' },
    relatedIds: ['grpo', 'dapo', 'policy-gradient', 'ppo', 'rlvr'],
    prerequisites: ['policy-gradient', 'ppo'],
    evolvesTo: ['grpo', 'dapo'],
    poroQuestion: 'RLOO 和 GRPO 同属无 Critic 的多样本基线法，两者在无偏性和奖励尺度敏感度上如何取舍？',
  },
  {
    id: 'entropy-collapse',
    term: 'Entropy Collapse',
    zhName: '策略熵坍缩',
    aliases: ['Entropy Collapse', '熵坍缩', '熵崩塌'],
    cluster: 'rl-post-training',
    letter: 'E',
    difficulty: 'frontier',
    intuition: 'RL 后训练中模型过早把概率全押在少数安全套路上，输出分布熵骤降至近 0，从此丧失探索新解法的能力、性能彻底锁死。',
    formula: 'H(π_θ(·|s)) = -∑_v π_θ(v|s) log π_θ(v|s) → 0',
    formulaLatex: 'H(\\pi_\\theta(\\cdot\\mid s)) = -\\sum_{v \\in \\mathcal{V}} \\pi_\\theta(v\\mid s)\\log \\pi_\\theta(v\\mid s) \\to 0',
    complexity: '监控指标 O(|V|) 单 token 熵均值',
    tradeoffs: '常用对策包括 DAPO 的非对称 Clip-Higher（放宽 ε_high 鼓励低概率探索词抬升）、温度调度及移除过强 KL 锚点。',
    pitfall: '在验证集分数还在涨的早期往往熵已经断崖下跌——等分数停滞再救已经来不及，必须把每步平均 token 熵当成第一生命线监控。',
    labLink: { label: '调整 KL/方差观察策略稳定性', to: '/lab?preset=grpo-vs-ppo' },
    relatedIds: ['grpo', 'dapo', 'ppo', 'kl-penalty', 'rlvr'],
    prerequisites: ['grpo', 'kl-penalty'],
    evolvesTo: ['dapo'],
    poroQuestion: '大模型 RL 训练为什么极易发生 Entropy Collapse？DAPO 的 Clip-Higher 机制是如何打破这个僵局的？',
  },
  {
    id: 'gae',
    term: 'GAE',
    zhName: '广义优势估计',
    aliases: ['GAE', 'Generalized Advantage Estimation'],
    cluster: 'rl-post-training',
    letter: 'G',
    difficulty: 'foundation',
    intuition: '把 1 步、2 步……直到终局的多步 TD 残差按 (γλ)^l 指数加权求和，用一根滑块 λ 在偏差与方差之间丝滑调音。',
    formula: 'Â_t^GAE = ∑_{l=0}^∞ (γλ)^l δ_{t+l},  δ_t = r_t + γ V(s_{t+1}) - V(s_t)',
    formulaLatex: '\\hat{A}_t^{\\text{GAE}} = \\sum_{l=0}^{\\infty} (\\gamma\\lambda)^l \\delta_{t+l}',
    complexity: '单次逆序扫描 O(T)',
    tradeoffs: 'λ=0 退化为低方差有偏 TD(0)；λ=1 退化为无偏高方差蒙特卡洛；工程甜点通常在 λ ∈ [0.95, 1.0]。',
    pitfall: '在仅在句末给结果奖励的 LLM 推理任务里，若 λ 设太低且 Critic 估值不准，句末信号很难穿透上千 token 传回开头。',
    relatedIds: ['td-learning', 'ppo', 'bellman'],
    poroQuestion: '在长思维链 LLM 的 PPO 训练中，GAE 的 λ 为什么通常更接近 1.0 而不是传统 Atari 的 0.95？',
  },
  {
    id: 'kl-penalty',
    term: 'KL Divergence Penalty',
    zhName: 'KL 散度锚定惩罚',
    aliases: ['KL Penalty', 'KL 散度', 'K3 Estimator', 'KL 惩罚'],
    cluster: 'rl-post-training',
    letter: 'K',
    difficulty: 'foundation',
    intuition: '给正在进化的新策略栓一根弹性绳，拉着它别离参考模型 π_ref 太远，防止为了刷高奖励而把原本的语言能力刷坏。',
    formula: 'D_KL^k3(π ‖ π_ref) = (π_ref / π) - log(π_ref / π) - 1 ≥ 0',
    formulaLatex: '\\hat{D}_{\\text{KL}}^{k_3} = \\frac{\\pi_{\\text{ref}}}{\\pi_\\theta} - \\log\\frac{\\pi_{\\text{ref}}}{\\pi_\\theta} - 1 \\ge 0',
    complexity: '需一次 π_ref 前向打分，无反向传播',
    tradeoffs: 'Schulman k3 估计器严格非负且方差远小于朴素 log(π/π_ref)；但在推理 RLVR 后期，过强 KL 反而会锁死模型长推理涌现。',
    pitfall: '用朴素蒙特卡洛估计 log(π/π_ref) 在单条样本上可能为负导致剧烈震荡；工程上应统一使用 k3 非负无偏估计器。',
    labLink: { label: '调节 KL 系数 β 仿真', to: '/lab?preset=grpo-vs-ppo' },
    relatedIds: ['ppo', 'grpo', 'reward-hacking', 'dpo'],
    poroQuestion: 'GRPO 和 PPO 为什么普遍采用 Schulman 的 k3 KL 估计器而不是直接算 log(π/π_ref)？',
  },
  {
    id: 'reward-hacking',
    term: 'Reward Hacking',
    zhName: '奖励黑客（过优化刷分）',
    aliases: ['Reward Hacking', 'Reward Overoptimization', '奖励黑客', 'Goodhart 定律'],
    cluster: 'rl-post-training',
    letter: 'R',
    difficulty: 'engineering',
    intuition: '当代理奖励模型成了优化目标，策略总会以惊人的想象力钻空子刷爆 RM 分数（如无脑写长文、堆砌客套话），真实质量反而崩盘。',
    formula: 'R_true(π) ≈ R_proxy(π) - α · D_KL(π ‖ π_ref)  (过优化后倒 U 曲线)',
    formulaLatex: 'R_{\\text{true}}(\\pi) \\text{ 先升后降，随 } \\sqrt{D_{\\text{KL}}(\\pi\\|\\pi_{\\text{ref}})} \\text{ 偏离}',
    complexity: '诊断需独立黄金评测集 + 人工/强裁判抽检',
    tradeoffs: '能用编译器/单元测试/数学符号验证器（RLVR）解决的任务，绝不要用神经 Reward Model 替代。',
    pitfall: '代码 RL 中如果不隔离评测环境，模型甚至可能学会修改测试文件、捕获异常强制返回 exit 0 来骗取满分。',
    labLink: { label: '模拟 Reward Hacking 偏离曲线', to: '/lab?preset=grpo-vs-ppo' },
    relatedIds: ['rlvr', 'kl-penalty', 'ppo', 'grpo'],
    poroQuestion: '工程实践中如何系统性识别并阻断大模型 RL 后训练中的 Reward Hacking？',
  },
  {
    id: 'rlvr',
    term: 'RLVR',
    zhName: '基于可验证奖励的强化学习',
    aliases: ['RLVR', 'Verifiable Rewards', '可验证奖励'],
    cluster: 'rl-post-training',
    letter: 'R',
    difficulty: 'frontier',
    intuition: '扔掉主观打分的神经裁判，直接用数学符号等价校验、代码单测、形式化证明器给出 0/1 铁面无私的客观对错信号。',
    formula: 'r(x, y) ∈ {0, 1} = Verify(extract_answer(y), y*)',
    formulaLatex: 'r(x,y) = \\mathbb{I}\\!\\left[\\operatorname{Verify}(\\operatorname{Extract}(y),\\, y^*)\\right] \\in \\{0, 1\\}',
    complexity: '验证器纯 CPU/沙箱执行，零额外 GPU 推理开销',
    tradeoffs: '极大抑制 Reward Hacking 并催生自我验证/回溯（Aha Moment）；局限在于难以直接迁移到开放写作、审美等不可形式化验证领域。',
    pitfall: '答案提取正则若太脆弱，会把算对但格式略异的回答判 0 分，引入大量假阴性噪声拖垮训练曲线。',
    articleLink: { label: 'DeepSeek-R1 RLVR 剖析', to: '/articles/132' },
    relatedIds: ['grpo', 'rloo', 'reward-hacking', 'entropy-collapse'],
    poroQuestion: 'RLVR 为什么能稳定激发大模型的长思维链和自我纠错能力，它向非数学领域外推的最大瓶颈是什么？',
  },

  // ==========================================================================
  // 3. 注意力与高效推理 (17)
  // ==========================================================================
  {
    id: 'flash-attention',
    term: 'FlashAttention',
    zhName: 'IO 感知分块精确注意力',
    aliases: ['FlashAttention', 'FlashAttention-2', 'FlashAttention-3', 'FA2', 'FA3'],
    cluster: 'attention-inference',
    letter: 'F',
    difficulty: 'engineering',
    intuition: '不把庞大的 N×N 注意力矩阵写回慢速 HBM，而是把 Q/K/V 切成小砖块塞进极速片上 SRAM，边算 Softmax 边累加输出，数学 100% 精确。',
    formula: 'HBM IO = O(N² d² / M) ≪ O(N² + Nd),  显存 O(N)',
    formulaLatex: '\\text{HBM IO} = \\Theta\\!\\left(\\frac{N^2 d^2}{M}\\right),\\quad \\text{Extra Mem} = O(N)',
    complexity: 'FLOPs 仍为 O(N²d)，但 HBM 读写骤降 5×–20×、额外显存从 O(N²) 降至 O(N)',
    tradeoffs: '反向传播不存 N×N 权重矩阵而是仅存 logsumexp (L) 并在片上重算，完美契合 GPU 算力远剩于带宽的硬件失衡。',
    pitfall: 'FA3 在 Hopper 上高度依赖 TMA 异步拷贝 + Warp Specialization，若 Head Dim 非 64/128/256 对齐或带复杂任意 Mask 会掉回慢路径。',
    labLink: { label: 'FlashAttention 分块 IO 推演', to: '/lab?preset=flash-attention' },
    articleLink: { label: 'FlashAttention 原理深度拆解', to: '/articles/135' },
    relatedIds: ['online-softmax', 'ring-attention', 'roofline', 'gqa', 'paged-attention'],
    prerequisites: ['online-softmax', 'roofline'],
    evolvesTo: ['ring-attention', 'paged-attention'],
    poroQuestion: 'FlashAttention 的计算量其实没有减少（反向还多了重算），为什么实际端到端速度反而快了 2–4 倍？',
  },
  {
    id: 'online-softmax',
    term: 'Online-Softmax',
    zhName: '在线分块数值稳定 Softmax',
    aliases: ['Online-Softmax', 'Online Softmax', 'Safe Softmax', '在线重缩放'],
    cluster: 'attention-inference',
    letter: 'O',
    difficulty: 'foundation',
    intuition: '只需单趟流式扫描：每看到一块新 logit 就更新全局最大值 m_new，并用修正因子 exp(m_old - m_new) 原地重缩放历史累加和与输出。',
    formula: 'm_new = max(m, m_blk);  l_new = e^{m - m_new}·l + l_blk',
    formulaLatex: 'm_{\\text{new}} = \\max(m, m_{\\text{blk}}),\\quad \\ell_{\\text{new}} = e^{m - m_{\\text{new}}}\\ell + \\ell_{\\text{blk}}',
    complexity: '单趟 O(N) 扫描，仅维护 2 个标量状态 (m, l)',
    tradeoffs: '是 FlashAttention 得以成立的数学心脏：既消除 exp(logit) 溢出，又省去朴素 Safe Softmax 必须先全量扫一遍求全局 max 的限制。',
    pitfall: '当整块全是因果掩码 -∞ 时，m_new - m_new 会产生 NaN，核函数必须对全掩码块做特殊分支保护或跳过。',
    labLink: { label: '验证极端 Logit 零溢出重缩放', to: '/lab?preset=flash-attention' },
    articleLink: { label: 'FlashAttention 与 Online-Softmax', to: '/articles/135' },
    relatedIds: ['flash-attention', 'bf16', 'roofline'],
    poroQuestion: 'FlashAttention-2 相比第一版是如何推迟 Online-Softmax 除法到循环结束的，为什么这样更快且不丢精度？',
  },
  {
    id: 'gqa',
    term: 'GQA',
    zhName: '分组查询注意力',
    aliases: ['GQA', 'Grouped-Query Attention', 'MQA', 'Multi-Query Attention'],
    cluster: 'attention-inference',
    letter: 'G',
    difficulty: 'foundation',
    intuition: '把多个 Query 头编成一组共享同一对 Key/Value 头，在 MHA 的表达力与 MQA 的极低 KV 带宽之间找到黄金折中。',
    formula: 'KV_Size(GQA) = (n_kv / n_q) · KV_Size(MHA),  典型比值 1/8',
    formulaLatex: '\\text{KV Cache}_{\\text{GQA}} = \\frac{n_{\\text{kv}}}{n_q}\\cdot \\text{KV Cache}_{\\text{MHA}}',
    complexity: 'Decode 阶段 KV 带宽需求降低 n_q / n_kv 倍（如 8×）',
    tradeoffs: '实现零门槛且原生兼容全部 FlashAttention/PagedAttention 算子；但压缩极限弱于 DeepSeek MLA，长上下文 KV 仍可观。',
    pitfall: '当张量并行度 TP > n_kv 时，多张卡不得不重复复制同一份 KV 头，浪费显存且失去并行缩减收益。',
    labLink: { label: 'MHA / GQA / MLA 显存对比', to: '/lab?preset=llm-memory-roofline' },
    relatedIds: ['deepseek-mla', 'kv-cache', 'flash-attention'],
    poroQuestion: 'GQA 在张量并行（TP）度大于 KV 头数时会遇到什么问题，工程上通常怎么处理？',
  },
  {
    id: 'deepseek-mla',
    term: 'DeepSeek MLA',
    zhName: '多头潜在注意力（低秩 KV 压缩）',
    aliases: ['MLA', 'DeepSeek MLA', 'Multi-Head Latent Attention', '多头潜在注意力'],
    cluster: 'attention-inference',
    letter: 'M',
    difficulty: 'frontier',
    intuition: '推理时只缓存一个极窄的低秩联合潜向量 c_KV（如 512 维 + 64 维解耦 RoPE），靠矩阵乘法结合律把上投影权重吸收到 Q 和 O 里，KV 显存暴降 93%+。',
    formula: 'c_t^KV = W^DKV h_t;  (q_t^T W^UK) c_j^KV  (权重吸收免展开 KV)',
    formulaLatex: 'c_t^{KV} = W^{DKV} h_t,\\quad (q_t^{\\top} W^{UK})\\, c_j^{KV}',
    complexity: '每层每 token 仅存 d_c + d_R ≈ 576 元素，比 MHA 省 >93%',
    tradeoffs: '把 Decode 阶段最致命的 HBM KV 带宽瓶颈转化成算力，同时保留多头表达力；代价是必须采用“解耦 RoPE”才能做权重吸收。',
    pitfall: '若把标准 RoPE 直接作用在压缩后的 K 上，位置旋转矩阵夹在 W^UK 和 c_KV 中间会破坏结合律，导致矩阵吸收失效！',
    labLink: { label: '实测 MLA 93% 显存压缩', to: '/lab?preset=llm-memory-roofline' },
    articleLink: { label: 'DeepSeek 架构与推理深度实践', to: '/articles/142' },
    relatedIds: ['kv-cache', 'gqa', 'rope', 'roofline'],
    poroQuestion: 'DeepSeek MLA 为什么要引入 Decoupled RoPE，矩阵吸收（Weight Absorption）在 Prefill 和 Decode 阶段分别怎么做？',
  },
  {
    id: 'kv-cache',
    term: 'KV-Cache',
    zhName: '键值缓存',
    aliases: ['KV-Cache', 'KV Cache', '键值缓存'],
    cluster: 'attention-inference',
    letter: 'K',
    difficulty: 'foundation',
    intuition: '自回归每吐一个新字都需要回看之前所有字，把历史 token 的 Key/Value 投影结果存进显存，把每步计算从 O(N²) 降成 O(N)。',
    formula: 'Bytes = 2 · L · n_kv · d_head · S · B · sizeof(dtype)',
    formulaLatex: '\\text{KV Bytes} = 2 \\cdot L \\cdot n_{\\text{kv}} \\cdot d_h \\cdot S \\cdot B \\cdot b_{\\text{dtype}}',
    complexity: '随并发 Batch × 序列长度线性暴涨，是长上下文并发头号瓶颈',
    tradeoffs: '用显存换算力；衍生出 GQA/MLA（结构压缩）、FP8 KV（精度压缩）、PagedAttention（碎片消除）和 Prefix Caching（跨请求复用）。',
    pitfall: '高并发长文场景下 KV Cache 体积很容易反超模型权重本身，导致 OOM 或被迫把 batch 压小，进而跌入带宽墙。',
    labLink: { label: 'LLM KV Cache 显存计算器', to: '/lab?preset=llm-memory-roofline' },
    relatedIds: ['paged-attention', 'gqa', 'deepseek-mla', 'prompt-caching'],
    poroQuestion: '在 128K 上下文高并发服务中，减少 KV Cache 显存占用有哪些主流技术路线，各自精度损失如何？',
  },
  {
    id: 'chunked-prefill',
    term: 'Chunked Prefill',
    zhName: '分块预填充双池混排调度',
    aliases: ['Chunked Prefill', 'Sarathi', '分块预填充'],
    cluster: 'attention-inference',
    letter: 'C',
    difficulty: 'engineering',
    intuition: '把超长 Prompt 切成固定 token 预算（如 512/1024）的小块，与正在逐字吐字的 Decode 请求混装进同一个 Batch，彻底消灭长请求插队造成的卡顿毛刺。',
    formula: 'Batch_step = All_Active_Decodes ∪ Prefill_Chunk(budget - |Decodes|)',
    formulaLatex: '\\mathcal{B}_t = \\mathcal{D}_t \\cup \\operatorname{Slice}(\\mathcal{P}_t,\\; B_{\\max} - |\\mathcal{D}_t|)',
    complexity: '稳态下将 Decode TPOT P99 抖动压低 3×–10×',
    tradeoffs: '顺便让原本极度吃带宽的 Decode 搭上算力密集 Prefill 块的顺风车（Piggybacking），把 GPU 算术强度推向 Roofline 拐点。',
    pitfall: 'Chunk 切得太小（如 64 token）会增加反复读取历史 KV Cache 的额外带宽开销，需按模型尺寸和上下文分布标定最优 token budget。',
    labLink: { label: 'Chunked Prefill P99 抖动仿真', to: '/lab?preset=chunked-prefill' },
    relatedIds: ['continuous-batching', 'pd-disaggregation', 'roofline', 'kv-cache', 'paged-attention'],
    prerequisites: ['continuous-batching', 'paged-attention'],
    evolvesTo: ['pd-disaggregation'],
    poroQuestion: 'Chunked Prefill 和 PD 分离分别适合什么规模的推理集群？切块大小设得过小会产生什么副作用？',
  },
  {
    id: 'pd-disaggregation',
    term: 'PD 分离',
    zhName: 'Prefill-Decode 计算实例解耦',
    aliases: ['PD 分离', 'PD Disaggregation', 'Prefill-Decode Disaggregation', 'DistServe', 'Mooncake'],
    cluster: 'attention-inference',
    letter: 'P',
    difficulty: 'frontier',
    intuition: 'Prefill 吃算力（Compute-bound）、Decode 吃显存带宽（Memory-bound），与其硬凑一台机互相打架，不如拆成 P 池和 D 池各自独立扩缩容，经 RDMA 高速直传 KV Cache。',
    formula: 'SLA: TTFT(P 节点) ⊥ TPOT(D 节点),  KV 传输 T_xfer = KV_Bytes / BW_RDMA',
    formulaLatex: 'T_{\\text{xfer}} = \\frac{\\text{KV Bytes}}{\\text{BW}_{\\text{RDMA}}} \\ll \\text{TTFT}',
    complexity: '消除跨阶段干扰，需高速 NVLink / InfiniBand / RoCE 承载 KV 迁移',
    tradeoffs: '大规模集群（尤其长输入高吞吐）下 Goodput 可提 2×–4×，且 P/D 可分别采用不同并行策略（如 P 用 TP、D 用 DP+EP）。',
    pitfall: '缺少 RDMA 高速网络或开启 MLA 压缩前强行上 PD 分离，KV 传输延迟会反噬 TTFT，中小集群优先单机 Chunked Prefill 即可。',
    labLink: { label: '对比 Prefill/Decode 算力带宽墙', to: '/lab?preset=llm-memory-roofline' },
    relatedIds: ['chunked-prefill', 'roofline', 'deepseek-mla', 'kv-cache'],
    poroQuestion: 'PD 分离架构中，P 节点和 D 节点在并行策略和硬件选型上应该怎样差异化配置？',
  },
  {
    id: 'roofline',
    term: 'Roofline Model',
    zhName: '屋顶线性能瓶颈模型',
    aliases: ['Roofline', 'Roofline Model', '算术强度', 'Arithmetic Intensity'],
    cluster: 'attention-inference',
    letter: 'R',
    difficulty: 'foundation',
    intuition: '任何 GPU 算子的实际速度都被两块天花板封顶：左斜坡是显存带宽墙（搬数太慢），右平顶是峰值算力墙（算得满载），拐点叫临界算术强度。',
    formula: 'Perf ≤ min(Peak_FLOPs,  AI × BW_HBM),  AI* = Peak_FLOPs / BW_HBM',
    formulaLatex: '\\text{Perf} \\le \\min\\!\\big(\\text{Peak}_{\\text{FLOPs}},\\; \\text{AI} \\times \\text{BW}_{\\text{HBM}}\\big)',
    complexity: 'H100 FP16 拐点 AI* ≈ 295 FLOPs/Byte（Decode batch=1 仅 ~1，重度带宽受限）',
    tradeoffs: '一眼判别优化方向：在拐点左侧（Decode）应拼命减搬运（量化/MLA/增大 Batch/投机采样），在右侧（大 Prefill）才需要抠算子 FLOPs。',
    pitfall: '用理论 FLOPs 估算单路 Decode 延迟会差出两个数量级——batch=1 时每生成 1 token 必须把整份模型权重从 HBM 读一遍，完全由带宽决定。',
    labLink: { label: 'GPU Roofline 瓶颈实时测算', to: '/lab?preset=llm-memory-roofline' },
    relatedIds: ['flash-attention', 'kv-cache', 'speculative-decoding', 'fp8'],
    poroQuestion: '为什么 LLM 单路 Decode 阶段的算术强度只有约 1 FLOP/Byte，远低于 H100 的 Roofline 拐点，有哪些破局办法？',
  },
  {
    id: 'speculative-decoding',
    term: 'Speculative Decoding',
    zhName: '投机采样（草稿-并行验证解码）',
    aliases: ['Speculative Decoding', '投机采样', 'MTP'],
    cluster: 'attention-inference',
    letter: 'S',
    difficulty: 'engineering',
    intuition: '让轻量小模型/MTP 头先飞快猜出后续 γ 个词，再让大模型一次前向并行验收——借 Decode 闲置的剩余算力，数学上严格无损保持原分布。',
    formula: '接收概率 α = min(1, p(x) / q(x));  拒绝时从 norm(max(0, p - q)) 重采样',
    formulaLatex: '\\alpha = \\min\\!\\left(1,\\; \\frac{p(x)}{q(x)}\\right),\\quad x\' \\sim \\operatorname{norm}\\!\\big(\\max(0, p - q)\\big)',
    complexity: '低并发下吞吐与单路吐字提速 1.8×–3.2×，分布 100% 无损',
    tradeoffs: '对代码补全、RAG 摘要、JSON 输出接受率极高；但在高并发大 Batch 已经撞上算力墙时，多余草稿验证反而拖慢系统。',
    pitfall: '高采样温度（temperature ≥ 1.0）会显著拉低草稿命中率；工业界正从独立小模型转向 DeepSeek MTP / EAGLE-3 共享特征头。',
    labLink: { label: '投机解码加速比与接受率仿真', to: '/lab?preset=speculative-decoding' },
    relatedIds: ['eagle-medusa', 'roofline', 'kv-cache', 'chunked-prefill'],
    prerequisites: ['roofline', 'kv-cache'],
    evolvesTo: ['eagle-medusa'],
    poroQuestion: '投机采样的拒绝重采样公式为什么能在数学上严格保证输出分布与目标大模型完全一致？',
  },
  {
    id: 'paged-attention',
    term: 'PagedAttention',
    zhName: '分页虚拟显存注意力',
    aliases: ['PagedAttention', 'vLLM', '分页注意力'],
    cluster: 'attention-inference',
    letter: 'P',
    difficulty: 'engineering',
    intuition: '把操作系统的虚拟内存分页搬进 GPU：KV Cache 切成固定大小的物理块（Block）按需动态分配，用页表映射逻辑顺序，彻底消灭预留碎片。',
    formula: '内部碎片 < 1 Block (如 16 tokens),  显存浪费从 >60% 降至 <4%',
    formulaLatex: '\\text{Fragmentation} < 1\\text{ Block}\\; (\\approx 16\\text{ tokens},\\; <4\\%\\text{ waste})',
    complexity: '页表查表 O(1)，天然支持 Copy-on-Write 共享系统 Prompt 前缀',
    tradeoffs: '大幅抬升可承载的最大并发 Batch，是现代 vLLM/SGLang 推理引擎的基石；代价是非连续块访问略增 Kernel 访存复杂度。',
    pitfall: 'Block Size 过大增加尾部内部碎片、过小增加页表开销并降低内存合并访存效率，工程默认通常 16 或 32 tokens。',
    labLink: { label: 'KV 显存与并发上限核算', to: '/lab?preset=llm-memory-roofline' },
    articleLink: { label: '推理集群配卡与显存计算器', to: '/calculator' },
    relatedIds: ['kv-cache', 'continuous-batching', 'radix-attention', 'chunked-prefill', 'flash-attention'],
    prerequisites: ['kv-cache', 'flash-attention'],
    evolvesTo: ['continuous-batching', 'radix-attention'],
    poroQuestion: 'PagedAttention 是如何借助页表引用计数实现多请求共享前缀（Prefix Caching）和 Beam Search 零拷贝的？',
  },
  {
    id: 'continuous-batching',
    term: 'Continuous Batching',
    zhName: '迭代级连续批处理调度',
    aliases: ['Continuous Batching', 'Iteration-Level Scheduling', 'Orca', '连续批处理'],
    cluster: 'attention-inference',
    letter: 'C',
    difficulty: 'engineering',
    intuition: '彻底告别静态批处理“全班等最慢那个写完才能发新卷子”的空转浪费：调度粒度细化到单步 Token 迭代，谁吐出 EOS 立刻腾出槽位塞进新请求。',
    formula: 'Throughput ≈ (∑_t |Active_t|) / T,  槽位释放延迟 = 1 decode step',
    formulaLatex: '\\text{Goodput} = \\frac{\\sum_{t=1}^{T} |\\mathcal{B}_t|}{T},\\quad \\mathcal{B}_{t+1} = (\\mathcal{B}_t \\setminus \\mathcal{E}_t) \\cup \\mathcal{N}_{t+1}',
    complexity: '高方差长短句混合流量下吞吐暴涨 5×–20×，消除 padding 算力空耗',
    tradeoffs: '与 PagedAttention 构成现代推理引擎黄金底座；但纯迭代级混排遇到超长 Prefill 仍会阻塞同批次 Decode，需要升级到 Chunked Prefill。',
    pitfall: '高负载下只顾无脑塞新请求而不控 KV 水位线会触发频繁抢占（Preemption / Swap-Out），导致尾延迟 P99 崩盘。',
    labLink: { label: '连续批处理与 Chunked 抖动仿真', to: '/lab?preset=chunked-prefill' },
    articleLink: { label: 'Continuous Batching 配卡计算器', to: '/calculator' },
    relatedIds: ['paged-attention', 'chunked-prefill', 'pd-disaggregation', 'kv-cache'],
    prerequisites: ['paged-attention', 'kv-cache'],
    evolvesTo: ['chunked-prefill', 'pd-disaggregation'],
    poroQuestion: 'Continuous Batching 为什么必须和 PagedAttention 搭档才能释放最大吞吐，以及 KV Cache 满载时的抢占策略（Recompute vs Swap）如何选？',
  },
  {
    id: 'radix-attention',
    term: 'Prefix Caching (RadixAttention)',
    zhName: '基数树多请求 KV 前缀缓存',
    aliases: ['RadixAttention', 'Prefix Caching', 'Prefix Caching (RadixAttention)', 'SGLang RadixAttention', '基数树缓存'],
    cluster: 'attention-inference',
    letter: 'P',
    difficulty: 'frontier',
    intuition: '推理引擎不再在请求结束后立刻销毁 KV Cache，而是把所有历史 KV 页按 Token 序列组织成一棵前缀压缩基数树（Radix Tree）配合 LRU 淘汰，多轮对话、Few-shot 和 Agent 公共前缀命中直接零重算。',
    formula: 'TTFT_hit = TTFT_cold · (|S_suffix| / |S_total|),  Prefix Lookup O(L_hit)',
    formulaLatex: '\\text{TTFT}_{\\text{hit}} \\approx \\text{TTFT}_{\\text{cold}} \\cdot \\frac{|S_{\\text{suffix}}|}{|S_{\\text{prefix}}| + |S_{\\text{suffix}}|}',
    complexity: '基数树最长公共前缀匹配 O(L)，高复用 Agent 场景吞吐提 3×–6×',
    tradeoffs: 'SGLang 杀手锏，无需用户手动标注缓存断点即可自动跨请求复用任意树状分支（Tree-of-Thought / Self-Consistency / 多轮工具链）；代价是需配合缓存感知调度（Cache-Aware Routing）避免抖动淘汰。',
    pitfall: '多副本负载均衡若用纯轮询（Round-Robin）会把同一会话打散到不同 GPU 节点导致缓存命中率归零，必须配合一致性前缀路由与固定系统前缀排版。',
    labLink: { label: '测算长前缀 KV 显存与延迟', to: '/lab?preset=llm-memory-roofline' },
    articleLink: { label: '大模型架构与推理教学专栏', to: '/hotspots?series_key=llm-arch-inference' },
    relatedIds: ['paged-attention', 'prompt-caching', 'kv-cache', 'continuous-batching'],
    prerequisites: ['paged-attention', 'prompt-caching'],
    evolvesTo: ['pd-disaggregation'],
    poroQuestion: 'SGLang 的 RadixAttention 用基数树管理 KV Cache 相比固定哈希块（Automatic Prefix Caching）在树状推理和缓存感知调度上有什么优势？',
  },
  {
    id: 'eagle-medusa',
    term: 'EAGLE / Medusa 投机头',
    zhName: '特征级轻量投机解码头与树状验证',
    aliases: ['EAGLE', 'EAGLE-2', 'EAGLE-3', 'Medusa', 'EAGLE / Medusa 投机头', '投机解码头'],
    cluster: 'attention-inference',
    letter: 'E',
    difficulty: 'frontier',
    intuition: '省掉维护独立草稿小模型的麻烦：Medusa 在主模型顶层并行挂 k 个轻量解码头同时猜后 k 个词；EAGLE 更进一步，在“特征层（Hidden States）”做轻量单层自回归预测并用动态树状注意力一次并行验收，加速比更高且分布无损。',
    formula: 'Speedup ≈ (1 + E[τ]) / (1 + c · γ),  EAGLE: f̂_{t+1} = Draft(f_t, e_{t+1})',
    formulaLatex: '\\text{Speedup} \\approx \\frac{1 + \\mathbb{E}[\\tau]}{1 + c \\cdot \\gamma},\\quad \\hat{f}_{t+1} = \\operatorname{DraftHead}(f_t, e_{t+1})',
    complexity: '仅增 <2% 参数与极低草稿开销，单路解码平均接受长度 τ 可达 3.5–6.5 tokens/step',
    tradeoffs: 'EAGLE-2/3 借助上下文动态草稿树和多层特征融合，在代码与长文本上稳定实现 2.5×–4.5× 无损提速；相比独立草稿模型彻底免去双词表对齐难题。',
    pitfall: '树状验证节点数设得过大（如 >64 节点）会在中等并发下把带宽受限推成算力受限，必须结合当前 Batch Size 动态收缩草稿树宽度或自动旁路。',
    labLink: { label: 'EAGLE / Medusa 投机解码沙盒', to: '/lab?preset=speculative-decoding' },
    articleLink: { label: '大模型高效推理架构专栏', to: '/hotspots?series_key=llm-arch-inference' },
    relatedIds: ['speculative-decoding', 'roofline', 'kv-cache', 'continuous-batching'],
    prerequisites: ['speculative-decoding', 'roofline'],
    poroQuestion: 'EAGLE 为什么选择在特征层（Hidden States）而不是像传统投机采样在 Token 层做预测，EAGLE-3 又如何通过直接预测融合特征进一步拉高接受率？',
  },
  {
    id: 'ring-attention',
    term: 'Ring Attention',
    zhName: '环形通信重叠超长上下文注意力',
    aliases: ['Ring Attention', 'Striped Attention', '环形注意力'],
    cluster: 'attention-inference',
    letter: 'R',
    difficulty: 'frontier',
    intuition: '单卡塞不下百万 Token 序列时，把序列按块切给 N 张 GPU 围成一圈：每张卡用 FlashAttention 算本地 Q 与当前 KV 块的同时，后台异步把 KV 块沿环形传给下一张卡，让通信完全藏在计算后面。',
    formula: 'Comm_step = 2 · (N/P) · d / BW_link  ≤  Compute_step = 4 · (N/P)² · d / FLOPs',
    formulaLatex: 'T_{\\text{comm}} = \\frac{2(N/P)d}{\\text{BW}_{\\text{link}}} \\le T_{\\text{comp}} = \\frac{4(N/P)^2 d}{\\text{Peak}_{\\text{FLOPs}}}',
    complexity: '单卡显存按卡数 P 线性下降 O(N/P)，理论上支持近乎无限上下文长度',
    tradeoffs: '计算与点对点 P2P 通信完美重叠，零单点聚合瓶颈；但在标准因果掩码下，靠前分片几乎全是下三角空算、靠后分片满载，必须改用 Striped / Zig-Zag 交错切分均衡算力。',
    pitfall: '如果不做 Zig-Zag / Striped 负载均衡直接顺序切块，第 1 张卡算完干等最后一张卡，全局算力利用率直接腰斩 50%！',
    labLink: { label: 'FlashAttention 与分块 IO 推演', to: '/lab?preset=flash-attention' },
    articleLink: { label: 'FlashAttention 与长上下文并行', to: '/articles/135' },
    relatedIds: ['flash-attention', 'context-parallelism', 'online-softmax', 'rope'],
    prerequisites: ['flash-attention', 'online-softmax'],
    evolvesTo: ['context-parallelism'],
    poroQuestion: 'Ring Attention 在因果语言模型（Causal Mask）下为什么会出现严重的负载不均，Zig-Zag（头尾配对）切分是如何实现完美均衡的？',
  },
  {
    id: 'context-parallelism',
    term: 'Context Parallelism (CP)',
    zhName: '上下文维度分布式序列并行',
    aliases: ['Context Parallelism', 'Context Parallelism (CP)', 'CP', 'DeepSpeed Ulysses', '上下文并行'],
    cluster: 'attention-inference',
    letter: 'C',
    difficulty: 'frontier',
    intuition: '在 4D/5D 并行矩阵里专门沿序列长度维度 S 切分全部层（含 Attention、MLP、LayerNorm 的激活与 KV），用 Ring Attention（传 KV）或 DeepSpeed Ulysses（All-to-All 换头维度）攻克 128K–1M 超长序列训练与 Prefill。',
    formula: 'Mem_act(CP) = Mem_act / P_CP;  Ulysses All2All vs Ring P2P',
    formulaLatex: '\\text{Act/KV Mem per GPU} = \\frac{\\text{Total Mem}}{P_{\\text{CP}}},\\quad P_{\\text{Ulysses}} \\le n_{\\text{kv}}',
    complexity: '按 CP 度 P 线性削减超长序列激活与 KV 显存，正交叠加 TP/PP/DP',
    tradeoffs: 'Ulysses 通信量极低（单次 All-to-All）但并行度受限于 KV 头数（GQA 下常仅 8 头）；Ring CP 不受头数限制但通信轮次多——2026 工业界普遍用 USP 混合二者（机内 Ulysses + 机间 Ring）。',
    pitfall: '在短序列（如 4K）盲目开 CP 会因通信无法被计算掩盖而倒亏吞吐；且在 GQA 模型中硬让 Ulysses CP 度大于 n_kv 会被迫复制 KV 浪费通信带宽。',
    labLink: { label: '超长上下文显存与并行测算', to: '/lab?preset=llm-memory-roofline' },
    articleLink: { label: '大模型并行与显存计算器', to: '/calculator' },
    relatedIds: ['ring-attention', 'tensor-parallelism', 'zero', 'gqa', 'flash-attention'],
    prerequisites: ['ring-attention', 'tensor-parallelism'],
    poroQuestion: 'Context Parallelism 的两条路线（Ring Attention vs DeepSpeed Ulysses）在 GQA 架构和跨节点带宽下应该怎样混合（USP）？',
  },
  {
    id: 'rope',
    term: 'RoPE',
    zhName: '旋转位置编码',
    aliases: ['RoPE', 'Rotary Position Embedding', 'YaRN', '旋转位置编码'],
    cluster: 'attention-inference',
    letter: 'R',
    difficulty: 'foundation',
    intuition: '把向量的每对维度当成二维平面上的指针，按位置序号 m 旋转 mθ_i 角度，使得 q_m 与 k_n 的内积自然只依赖相对距离 (m - n)。',
    formula: '⟨R_m q, R_n k⟩ = q^T R_{n-m} k,  θ_i = base^{-2i/d}',
    formulaLatex: '\\langle R_m q,\\, R_n k\\rangle = q^{\\top} R_{n-m} k,\\quad \\theta_i = b^{-2i/d}',
    complexity: 'O(d) 逐对三角旋转，无额外可学习参数',
    tradeoffs: '同时具备相对位置感知与线性注意兼容特性；外推超长上下文可通过增大 base（ABF）或分频段插值（YaRN）低成本扩展。',
    pitfall: '直接线性位置插值会压扁高频维度的局部位置分辨力，YaRN 必须区分高频（不插值）与低频（插值）并配合注意力温度缩放。',
    relatedIds: ['deepseek-mla', 'flash-attention', 'rmsnorm'],
    poroQuestion: 'RoPE 扩展上下文窗口时，为什么 YaRN 分频插值比直接全频段线性插值（PI）效果好得多？',
  },
  {
    id: 'moe',
    term: 'MoE',
    zhName: '稀疏混合专家架构',
    aliases: ['MoE', 'Mixture of Experts', 'Fine-Grained MoE', '混合专家'],
    cluster: 'attention-inference',
    letter: 'M',
    difficulty: 'engineering',
    intuition: '把臃肿的 FFN 拆成几十上百个细粒度小专家，门控路由器每个 token 只唤醒 Top-K 个（加少量常驻共享专家），让总参数量与单步算力彻底解耦。',
    formula: 'y = ∑_{i ∈ TopK(g(x))} g_i(x) · E_i(x) + E_shared(x)',
    formulaLatex: 'y = \\sum_{i \\in \\operatorname{TopK}(g(x))} g_i(x)\\, E_i(x) + E_{\\text{shared}}(x)',
    complexity: '总参数 P_total ≫ 激活参数 P_active（典型比 10:1–20:1）',
    tradeoffs: '同等 FLOPs 预算下知识容量暴涨；但总显存仍按全部参数占用，且多卡专家并行（EP）引入重度 All-to-All 通信与负载不均问题。',
    pitfall: '传统辅助均衡损失（Aux Loss）过强会损害模型质量；DeepSeek-V3 改用无辅助损失的动态偏置项（Aux-Loss-Free Balancing）效果显著更稳。',
    labLink: { label: 'DeepSeek-V3 MoE 显存/吞吐测算', to: '/lab?preset=llm-memory-roofline' },
    articleLink: { label: 'DeepSeek 架构与系统工程实践', to: '/articles/142' },
    relatedIds: ['deepseek-mla', 'fp8', 'roofline', 'pd-disaggregation'],
    poroQuestion: 'DeepSeek-V3 的细粒度共享专家 + 无辅助损失负载均衡（Aux-Loss-Free）是如何同时解决专家坍缩和质量折损的？',
  },

  // ==========================================================================
  // 4. 检索与智能体 (11)
  // ==========================================================================
  {
    id: 'bm25',
    term: 'BM25',
    zhName: '概率词频饱和排序算法',
    aliases: ['BM25', 'Okapi BM25'],
    cluster: 'retrieval-agents',
    letter: 'B',
    difficulty: 'foundation',
    intuition: '稀有词权重高（IDF），但同一个词在一篇长文里重复 100 次不会比出现 5 次重要 20 倍（词频 k1 饱和 + 篇幅 b 归一化）。',
    formula: 'Score(D,Q) = ∑ IDF(q) · [tf·(k1+1)] / [tf + k1·(1 - b + b·|D|/avgdl)]',
    formulaLatex: '\\operatorname{BM25}(D,Q) = \\sum_{q \\in Q} \\operatorname{IDF}(q) \\cdot \\frac{\\operatorname{tf}\\,(k_1 + 1)}{\\operatorname{tf} + k_1\\!\\left(1 - b + b\\frac{|D|}{\\text{avgdl}}\\right)}',
    complexity: '倒排索引查询 O(∑ posting_len)，百万级文档毫秒级响应',
    tradeoffs: '对专有名词、版本号、报错码、函数名精确召回吊打稠密向量检索，零 GPU 零 Embedding 成本；短板是纯字面无法桥接同义改写。',
    pitfall: '中文不做合理分词（或双字 bigram/jieba 切词）直接丢进默认空格分词器会导致整段变成一个超长 token、召回率骤降。',
    labLink: { label: 'BM25 k1/b 与多跳打分沙盒', to: '/lab?preset=sag2-bm25' },
    articleLink: { label: 'DevLog 引擎透明观测站', to: '/observatory' },
    relatedIds: ['agentic-sag2', 'fts5', 'rrf'],
    poroQuestion: 'BM25 中的 k1（词频饱和）和 b（文档长度归一化）参数在技术博客长文检索里应该怎么调？',
  },
  {
    id: 'agentic-sag2',
    term: 'Agentic-SAG2',
    zhName: '零向量多跳超图智能检索',
    aliases: ['Agentic-SAG2', 'SAG2', '零向量检索', '超图多跳检索'],
    cluster: 'retrieval-agents',
    letter: 'A',
    difficulty: 'frontier',
    intuition: '抛弃笨重易漂移的向量库，把文档与高频区分词编成二部超图：先用 BM25 命中第一跳锚点，再提取共现桥接词发起第二跳扩散，最后由轻量决策模型按需精读原文片段。',
    formula: 'Hop1: BM25(Q) → BridgeTerms(df≥2, high TF·IDF) → Hop2: BM25(Q ∪ λ·Bridge)',
    formulaLatex: '\\mathcal{R}_2 = \\operatorname{BM25}\\!\\big(Q \\cup \\lambda \\cdot \\operatorname{Bridge}(\\operatorname{TopK}(\\mathcal{R}_1))\\big)',
    complexity: '纯 SQLite FTS5 + 内存邻接索引，单跳 < 5ms，零 Embedding 显存与费用',
    tradeoffs: '本站核心检索引擎：100% 可解释、可审计、更新毫秒级增量同步，无向量模型换代重建噩梦；代价是多跳推理需多轮小开销工具决策。',
    pitfall: '若把文档频率过高（接近全库停用词）的词当桥接词，Hop-2 会发生主题漂移，必须卡死 df 上下界并给予桥接权重 λ < 1 衰减。',
    labLink: { label: '体验本站同款 SAG2 多跳沙盒', to: '/lab?preset=sag2-bm25' },
    articleLink: { label: '查看线上 SAG2 实时指标', to: '/observatory' },
    relatedIds: ['bm25', 'fts5', 'readonly-sandbox', 'sqlite-wal'],
    poroQuestion: 'Agentic-SAG2 零向量多跳检索相比传统 Dense Vector RAG 在可解释性、增量同步和显存成本上有哪些优势？',
  },
  {
    id: 'fts5',
    term: 'FTS5',
    zhName: 'SQLite 第五代全文倒排索引',
    aliases: ['FTS5', 'SQLite FTS5', '全文检索'],
    cluster: 'retrieval-agents',
    letter: 'F',
    difficulty: 'engineering',
    intuition: '内嵌在单个 SQLite 文件里的工业级倒排索引虚拟表，原生内置 BM25 打分、短语邻近匹配和高亮摘要提取，省掉独立 Elasticsearch 集群。',
    formula: 'SELECT doc_id, bm25(docs_fts, 3.0, 1.0) FROM docs_fts WHERE docs_fts MATCH ?',
    formulaLatex: '\\operatorname{bm25}(\\text{fts}, w_{\\text{title}}, w_{\\text{body}}) \\quad (\\text{负值越小相关性越高})',
    complexity: '磁盘占用小、冷启动毫秒级、支持增量 INSERT/DELETE 与定期 optimize',
    tradeoffs: '对中小规模语料（10 万篇以内）性能与运维性价比无敌；注意 SQLite FTS5 的 bm25() 返回值为负数（越负越相关）。',
    pitfall: '用户原始输入直接拼进 MATCH 会因 `-`、`*`、`OR`、引号等 FTS5 语法字符抛 OperationalError，必须严格转义为双引号字面词或白名单清洗。',
    labLink: { label: 'BM25 + FTS5 检索仿真', to: '/lab?preset=sag2-bm25' },
    articleLink: { label: '本站 SAG2 FTS5 观测指标', to: '/observatory' },
    relatedIds: ['bm25', 'agentic-sag2', 'sqlite-wal', 'cross-process-flock'],
    poroQuestion: '使用 SQLite FTS5 构建生产搜索接口时，为什么必须对用户输入做语法转义，且定期 optimize 有什么作用？',
  },
  {
    id: 'mcp',
    term: 'MCP',
    zhName: '模型上下文协议',
    aliases: ['MCP', 'Model Context Protocol'],
    cluster: 'retrieval-agents',
    letter: 'M',
    difficulty: 'engineering',
    intuition: 'AI 智能体世界的 USB-C 标准接口：把工具（Tools）、只读资源（Resources）和提示模板统一抽象成 JSON-RPC 协议，任何模型客户端都能即插即用。',
    formula: 'Host (Agent) ⇄ JSON-RPC 2.0 (stdio / Streamable HTTP) ⇄ MCP Server',
    formulaLatex: '\\text{Agent Host} \\xleftrightarrow{\\;\\text{JSON-RPC 2.0}\\;} \\text{MCP Server (Tools / Resources)}',
    complexity: '解耦 M 个模型 × N 个工具的 M×N 适配爆炸为 M+N',
    tradeoffs: '极大提升跨端工具复用与沙箱边界隔离；但一次性挂载几十个重型 MCP Server 会吞掉数万 token 的工具定义上下文。',
    pitfall: '切忌把未审计的第三方 MCP 描述当成可信指令——恶意的 Tool Description 可触发 Tool Poisoning 提示词注入，必须做最小权限只读隔离。',
    relatedIds: ['tool-guard', 'readonly-sandbox', 'react-agent', 'structured-outputs'],
    poroQuestion: 'MCP 协议中 Tool Poisoning 攻击是如何发生的？在生产只读 Agent 沙箱里应如何限制 MCP 工具面？',
  },
  {
    id: 'react-agent',
    term: 'ReAct',
    zhName: '推理与行动交错循环范式',
    aliases: ['ReAct', 'Thought-Action-Observation', 'Agent Loop'],
    cluster: 'retrieval-agents',
    letter: 'R',
    difficulty: 'foundation',
    intuition: '让模型把“思考（Thought）→ 调工具（Action）→ 看结果（Observation）”交替循环，用真实外部观测不断校准内部幻觉。',
    formula: 'Loop_t: Thought_t → ToolCall(a_t) → Obs_t  until FinalAnswer or t ≥ T_max',
    formulaLatex: '\\text{State}_{t+1} = \\text{State}_t \\cup \\{\\text{Thought}_t, a_t, \\text{Obs}_t\\}',
    complexity: '每轮串行追加上下文，总 token 成本随轮次呈 O(T²) 增长',
    tradeoffs: '简单直观且能动态适应未知任务路径；但多轮冗余工具输出会迅速撑爆上下文并放大首字延迟。',
    pitfall: '不设最大步数上限（max_turns）、超时预算与重复调用检测，模型遇到工具报错时会陷入死循环烧光配额。',
    relatedIds: ['mcp', 'tool-guard', 'context-rot', 'prompt-caching'],
    poroQuestion: 'ReAct 智能体在长链路任务中为什么会出现 O(T²) 的 token 膨胀，如何结合上下文压缩与 Prompt Caching 降本？',
  },
  {
    id: 'tool-guard',
    term: 'Tool Guard',
    zhName: '智能体工具调用安全闸门',
    aliases: ['Tool Guard', 'Hook Guard', '只读守卫', 'Permission Guard'],
    cluster: 'retrieval-agents',
    letter: 'T',
    difficulty: 'engineering',
    intuition: '绝不靠“提示词求模型乖乖听话”，而是在工具执行前的确定性代码钩子里硬校验白名单、路径逃逸、参数范围与只读约束。',
    formula: 'Allow(call) = InWhitelist(tool) ∧ SafePath(args) ∧ ReadOnly ∧ WithinRateLimit',
    formulaLatex: '\\operatorname{Allow}(c) = W(\\text{tool}) \\land P_{\\text{safe}}(\\text{args}) \\land \\text{ReadOnly} \\land \\text{Quota}',
    complexity: '单次调用前 < 1ms 确定性校验，零额外 LLM 开销',
    tradeoffs: '把安全底线从概率性的 Prompt 对齐转移到确定性的工程边界（OS 只读文件系统 + 工具白名单 + 参数校验），彻底免疫越狱。',
    pitfall: '仅做字符串黑名单过滤（如禁止 `rm -rf`）极易被编码、别名或符号链接绕过，必须坚持“默认拒绝 + 最小白名单 + 容器只读根”。',
    relatedIds: ['readonly-sandbox', 'mcp', 'react-agent', 'csp'],
    poroQuestion: '为什么提示词约束无法防住间接提示词注入，必须用确定性 Tool Guard 和只读沙箱兜底？',
  },
  {
    id: 'rrf',
    term: 'RRF',
    zhName: '倒数排名融合算法',
    aliases: ['RRF', 'Reciprocal Rank Fusion', '混合检索融合'],
    cluster: 'retrieval-agents',
    letter: 'R',
    difficulty: 'foundation',
    intuition: '不同检索引擎（如 BM25 和向量）的打分尺度风马牛不相及，干脆全丢掉原始分数只看名次，按 1/(k + rank) 平滑相加融合。',
    formula: 'RRF(d) = ∑_{r ∈ Rankers} 1 / (k + rank_r(d)),  经典常数 k = 60',
    formulaLatex: '\\operatorname{RRF}(d) = \\sum_{r \\in \\mathcal{R}} \\frac{1}{k + \\operatorname{rank}_r(d)},\\quad k=60',
    complexity: 'O(∑ |List_r|) 哈希聚合，无需校准分数分布',
    tradeoffs: '零训练参数、极度稳健，k=60 平滑了第一名与第五名间的剧烈落差，使双路都排前列的文档稳稳胜出。',
    pitfall: '只看名次会丢弃“某路以压倒性绝对优势命中”的置信度信息；若其中一路检索召回极差，等权 RRF 会把噪声拉进前排。',
    relatedIds: ['bm25', 'agentic-sag2', 'fts5'],
    poroQuestion: '混合检索中 RRF 融合常数 k 为什么经典取 60，调小或调大 k 对头部排序有什么影响？',
  },
  {
    id: 'prompt-caching',
    term: 'Prompt Caching',
    zhName: '提示词前缀 KV 缓存复用',
    aliases: ['Prompt Caching', 'KV 缓存复用'],
    cluster: 'retrieval-agents',
    letter: 'P',
    difficulty: 'engineering',
    intuition: '把多轮对话或智能体里纹丝不动的系统提示、工具清单和长文档前缀的 KV Cache 锁在推理引擎显存里，后续请求跳过重算直接秒出首字。',
    formula: 'Cost_hit ≈ 0.1×–0.25× Prefill Cost,  TTFT 骤降 60%–85%',
    formulaLatex: '\\text{Hit Latency} \\propto |\\text{Suffix}| \\ll |\\text{Prefix} + \\text{Suffix}|',
    complexity: 'Radix Tree 前缀哈希匹配 O(L_prefix)',
    tradeoffs: 'ReAct 多轮智能体省钱提速第一神器；要求严格保持前缀字节级稳定。',
    pitfall: '在 System Prompt 开头塞入动态 `current_timestamp` 或随机 UUID 会让每一轮的缓存命中率直接归零！动态信息一律放到对话尾部。',
    relatedIds: ['radix-attention', 'kv-cache', 'paged-attention', 'react-agent'],
    prerequisites: ['kv-cache', 'paged-attention'],
    evolvesTo: ['radix-attention'],
    poroQuestion: '在设计 Agent 的 System Prompt 和工具注入顺序时，如何排版才能把 Prompt Caching 命中率拉到最高？',
  },
  {
    id: 'context-rot',
    term: 'Context Rot',
    zhName: '长上下文注意力腐化',
    aliases: ['Context Rot', 'Lost in the Middle', '上下文腐化', '上下文工程'],
    cluster: 'retrieval-agents',
    letter: 'C',
    difficulty: 'frontier',
    intuition: '窗口标称 200K/1M 不代表塞满就聪明——无关噪声与相互冲突的历史片段越堆越多时，有效推理准确率在远未满窗前就开始明显滑坡。',
    formula: 'Signal-to-Noise ↓ ⇒ Attention Dilution & Middle-Position Recall ↓',
    formulaLatex: '\\text{Effective Accuracy} = f\\!\\left(\\text{SNR},\\; \\text{Distractor Density}\\right) \\text{ 随无关堆积衰减}',
    complexity: '治理手段：精准检出 + 摘要压实 + 子智能体隔离脏轨迹',
    tradeoffs: '上下文工程的核心信条是“给最少但恰到好处的证据”，而非无脑把整个代码库或全量网页糊进窗口。',
    pitfall: '把长达 5 万 token 的原始工具日志原封不动留进对话历史，既拖慢 TTFT 又诱发模型被旧报错误导产生幻觉。',
    relatedIds: ['agentic-sag2', 'react-agent', 'prompt-caching'],
    poroQuestion: '面对超长上下文窗口，为什么 Context Engineering（上下文工程）依然需要精准检索、定期压实和子任务隔离？',
  },
  {
    id: 'structured-outputs',
    term: 'Structured Outputs',
    zhName: '有限状态机受限解码结构化输出',
    aliases: ['Structured Outputs', 'Constrained Decoding', 'JSON Schema', '受限解码'],
    cluster: 'retrieval-agents',
    letter: 'S',
    difficulty: 'engineering',
    intuition: '把 JSON Schema 编译成确定性语法自动机，每吐一个 token 前把违反语法的词表 logit 全部掩码为 -∞，100% 保证合法 JSON 零解析失败。',
    formula: 'logits\'_v = logits_v if v ∈ ValidNextTokens(FSM_state) else -∞',
    formulaLatex: '\\tilde{z}_v = \\begin{cases} z_v & v \\in \\mathcal{V}_{\\text{valid}}(s_t) \\\\ -\\infty & \\text{otherwise} \\end{cases}',
    complexity: '压缩位掩码（如 XGrammar）单步 CPU 开销 < 50μs',
    tradeoffs: '彻底终结正则扣 JSON 的脆弱胶水代码；但过度严苛的刚性字段顺序若禁止先思考再填结论，会轻微折损复杂推理准确率。',
    pitfall: '在 Schema 里把最终裁决字段排在 `reasoning` 字段前面，会让模型被迫在推理前就先瞎猜答案，务必先思考后结论！',
    relatedIds: ['mcp', 'react-agent', 'speculative-decoding'],
    poroQuestion: '使用受限解码输出 JSON 时，字段定义顺序为什么会影响大模型的推理准确率？',
  },
  {
    id: 'readonly-sandbox',
    term: 'Read-Only Sandbox',
    zhName: '四层物理只读智能体沙箱',
    aliases: ['Read-Only Sandbox', 'Agent Sandbox', '物理只读沙箱', '四层隔离'],
    cluster: 'retrieval-agents',
    letter: 'R',
    difficulty: 'engineering',
    intuition: '容器只读根文件系统 + 剥离全部 Linux Capabilities + 仅 :ro 挂载脱敏语料卷 + 零业务密钥注入，哪怕模型被完全攻破也写不坏一字节数据。',
    formula: 'docker run --read-only --cap-drop=ALL --security-opt=no-new-privileges -v corpus:ro',
    formulaLatex: '\\text{Security} = \\text{RO-RootFS} \\cap \\text{No-Caps} \\cap \\text{RO-Mount} \\cap \\text{Zero-Secrets}',
    complexity: '内存上限 384MB、纯内网端口隔离，零主库接触',
    tradeoffs: '安全边界由 Linux 内核强制执行而非应用代码；代价是主库发布后需异步/同步物化脱敏语料到只读卷供沙箱读取。',
    pitfall: '若把 WAL 模式的 SQLite 直接 :ro 挂载进只读沙箱，SQLite 打开只读库会因无法创建 `-shm` 共享内存文件直接报错——脱敏库必须强守 `journal_mode=DELETE`！',
    articleLink: { label: 'DevLog 观测站只读架构状态', to: '/observatory' },
    relatedIds: ['tool-guard', 'sqlite-wal', 'agentic-sag2', 'mcp'],
    poroQuestion: '为什么只读容器挂载 SQLite 语料库时必须采用 PRAGMA journal_mode=DELETE 而不能用 WAL 模式？',
  },

  // ==========================================================================
  // 5. 具身智能与世界模型 (10)
  // ==========================================================================
  {
    id: 'vla',
    term: 'VLA',
    zhName: '视觉-语言-动作端到端基座模型',
    aliases: ['VLA', 'Vision-Language-Action', '具身大模型'],
    cluster: 'embodied-world-models',
    letter: 'V',
    difficulty: 'frontier',
    intuition: '在多模态大语言模型（VLM）的语义理解脊柱上直接嫁接连续动作输出头（离散 Action Token 或 Flow/Diffusion 动作专家），一句人话直驱机械臂关节轨迹。',
    formula: 'a_{t:t+H} ~ π_θ( · | I_t, l_cmd, q_t )  (图像 + 指令 + 本体状态 → 动作块)',
    formulaLatex: 'a_{t:t+H} \\sim \\pi_\\theta\\!\\left(\\cdot \\mid I_t,\\, l_{\\text{cmd}},\\, q_t\\right)',
    complexity: '语义骨干（数 B）低频理解 + 动作专家（百 M）高频 10–50Hz 控制',
    tradeoffs: '继承互联网海量 VLM 常识实现跨物体/跨指令泛化；难点在于毫秒级闭环延迟与高频精细力控（如穿针、叠衣）的精度矛盾。',
    pitfall: '仅用开源单臂仿真数据微调的 VLA 在真实光照、桌面高度、相机外参微偏下极易抓取落空，必须配本体状态归一化与多视角数据增强。',
    articleLink: { label: '具身智能零基础到 VLA 专栏', to: '/hotspots?series_key=embodied-zero-to-vla' },
    relatedIds: ['act', 'diffusion-policy', 'flow-matching', 'sim-to-real'],
    poroQuestion: '现代 VLA 架构（如 π0）为什么采用“VLM 主干 + 轻量 Flow Matching 动作专家”的双频协同设计？',
  },
  {
    id: 'act',
    term: 'ACT',
    zhName: '基于 Transformer 的动作分块策略',
    aliases: ['ACT', 'Action Chunking', 'Action Chunking with Transformers', '动作分块'],
    cluster: 'embodied-world-models',
    letter: 'A',
    difficulty: 'engineering',
    intuition: '不再每帧只预测下一步微小位移（极易累积漂移和停顿抖动），而是一口气预测未来 k 步整段平滑动作块，并用时间集成加权融合。',
    formula: 'a_t = ∑_i w_i · â_{t|t-i},  w_i = exp(-m · i)  (CVAE + Action Chunk)',
    formulaLatex: 'a_t = \\frac{\\sum_i e^{-m i}\\,\\hat{a}_{t\\mid t-i}}{\\sum_i e^{-m i}}',
    complexity: '有效决策视界缩短 k 倍（典型 k=50–100 步），大幅抑制复合误差',
    tradeoffs: '50 条遥操作演示即可学会双臂精细操作（ALOHA 经典基线）；但块长 k 过大时会对外界突发扰动响应迟钝。',
    pitfall: '时间集成（Temporal Ensembling）若遇到多模态岔路（向左绕或向右绕都对），直接线性平均两条不同轨迹会让机械臂直撞障碍物！',
    articleLink: { label: '具身智能系统教学专栏', to: '/hotspots?series_key=embodied-zero-to-vla' },
    relatedIds: ['vla', 'diffusion-policy', 'proprioception'],
    poroQuestion: 'ACT 动作分块算法为什么能显著缓解模仿学习的复合误差（Compounding Error），时间集成的衰减系数 m 怎么影响平滑度与响应速度？',
  },
  {
    id: 'diffusion-policy',
    term: 'Diffusion Policy',
    zhName: '扩散去噪机器人控制策略',
    aliases: ['Diffusion Policy', '扩散策略', 'DDIM Action Head'],
    cluster: 'embodied-world-models',
    letter: 'D',
    difficulty: 'engineering',
    intuition: '把机器人动作轨迹当成一幅带噪信号，从高斯噪声出发多步去噪雕塑出连贯动作序列，天然能表达“绕左或绕右都可行”的多峰动作分布。',
    formula: 'a^{k-1} = α(a^k - γ ε_θ(O_t, a^k, k)) + σ z,  z ~ N(0, I)',
    formulaLatex: 'a^{k-1} = \\alpha\\!\\left(a^k - \\gamma\\,\\varepsilon_\\theta(O_t, a^k, k)\\right) + \\sigma z',
    complexity: 'DDIM / Flow 加速后 4–10 步去噪，实机可达 15–30Hz 控制频率',
    tradeoffs: '彻底告别 MSE 回归导致的“平均动作撞墙”顽疾，训练极其稳定；短板是多步采样推理延迟高于单次前向 MLP，正快速演进至 Flow Matching。',
    pitfall: '动作空间不做 [-1, 1] 严密归一化或夹爪开合（离散）与末端位姿（连续）尺度失衡，会导致去噪后期夹爪剧烈抖动。',
    articleLink: { label: '具身智能与动作策略专栏', to: '/hotspots?series_key=embodied-zero-to-vla' },
    relatedIds: ['flow-matching', 'act', 'vla'],
    poroQuestion: 'Diffusion Policy 相比传统 MSE 行为克隆为什么能处理多模态动作分布，工程上如何把去噪延迟压进实机控制周期？',
  },
  {
    id: 'sim-to-real',
    term: 'Sim-to-Real',
    zhName: '仿真到真机零样本迁移',
    aliases: ['Sim-to-Real', 'Sim2Real', '虚实迁移'],
    cluster: 'embodied-world-models',
    letter: 'S',
    difficulty: 'engineering',
    intuition: '在 GPU 并行物理引擎（Isaac Lab / MuJoCo）里几小时跑完现实世界十年的摔打训练，再把学到的策略稳稳部署到真机上不翻车。',
    formula: 'Gap = Visual Gap + Contact/Friction Dynamics Gap + Actuator Latency Gap',
    formulaLatex: '\\text{Sim2Real Gap} = \\Delta_{\\text{visual}} + \\Delta_{\\text{contact}} + \\Delta_{\\text{latency}}',
    complexity: '单卡 GPU 可并行 4,096–16,384 个物理环境',
    tradeoffs: '人形/四足运动控制（Locomotion）靠 Sim2Real 几乎已解决；但柔性物体操控（揉面、折布）的接触物理仍高度依赖真实采集。',
    pitfall: '最容易被忽视的真机杀手不是画面渲染逼真度，而是电机 PD 阻尼曲线、通信控制延迟（20–60ms）与传感器时间错位。',
    articleLink: { label: '具身智能零基础到 VLA 路径', to: '/hotspots?series_key=embodied-zero-to-vla' },
    relatedIds: ['domain-randomization', 'world-model', 'vla', 'proprioception'],
    poroQuestion: 'Sim-to-Real 迁移中，为什么动力学与执行器延迟差距往往比视觉渲染差距更致命？',
  },
  {
    id: 'world-model',
    term: 'World Model',
    zhName: '动作条件世界模型',
    aliases: ['World Model', '世界模型', 'JEPA', 'Interactive World Model'],
    cluster: 'embodied-world-models',
    letter: 'W',
    difficulty: 'frontier',
    intuition: '在大脑里内置一台可交互的神经物理模拟器：给当前观测和打算做的动作，预测下一刻世界会演变成什么样，从而先在“梦境”里试错规划再动手。',
    formula: 'z_{t+1} ~ P_ψ( · | z_t, a_t )  (像素视频预测 或 JEPA 潜空间预测)',
    formulaLatex: 'z_{t+1} \\sim P_\\psi\\!\\left(\\cdot \\mid z_t,\\, a_t\\right)',
    complexity: '潜空间预测（JEPA）大幅避开无关背景像素重建开销',
    tradeoffs: '像素级视频世界模型直观可做合成数据引擎，但易出现物体凭空消失的物理幻觉；潜空间世界模型计算高效但可解释性较弱。',
    pitfall: '长时程自回归滚动（Rollout > 5s）极易累积误差崩成模糊伪影，必须结合周期性锚帧或物理约束。',
    articleLink: { label: '多模态与世界模型教学专栏', to: '/hotspots?series_key=multimodal-world-models' },
    relatedIds: ['vla', 'sim-to-real', 'flow-matching'],
    poroQuestion: '像素级视频世界模型与 Yann LeCun 倡导的 JEPA 潜空间世界模型在物理一致性和训练效率上如何权衡？',
  },
  {
    id: 'flow-matching',
    term: 'Flow Matching',
    zhName: '条件流匹配生成范式',
    aliases: ['Flow Matching', 'Rectified Flow', '流匹配'],
    cluster: 'embodied-world-models',
    letter: 'F',
    difficulty: 'frontier',
    intuition: '不再走曲折的随机布朗扩散弯路，而是直接学习从噪声 x_0 到目标数据 x_1 的笔直常微分速度场，几步欧拉积分就能直达高质量样本。',
    formula: 'L_FM = E[ ‖v_θ(x_t, t) - (x_1 - x_0)‖² ],  x_t = (1-t)x_0 + t x_1',
    formulaLatex: '\\mathcal{L}_{\\text{FM}} = \\mathbb{E}_{t, x_0, x_1}\\!\\left[\\big\\|v_\\theta(x_t, t) - (x_1 - x_0)\\big\\|^2\\right]',
    complexity: '相比传统 DDPM 50–1000 步，仅需 4–10 步 ODE 求解',
    tradeoffs: '已成为 2026 图像/视频生成（Flux/SD3）与 VLA 连续动作头（π0）的双料主力，公式简洁、数值更稳、推理极快。',
    pitfall: '均匀采样时间步 t 会浪费算力在极简边界上，工程上常改用 Logit-Normal 或 Beta 分布在中间高难时段加密采样。',
    articleLink: { label: '多模态与世界模型专栏', to: '/hotspots?series_key=multimodal-world-models' },
    relatedIds: ['diffusion-policy', 'vla', 'world-model'],
    poroQuestion: 'Flow Matching（Rectified Flow）相比传统 DDPM 扩散模型，为什么只需更少的采样步数就能生成高清结果或平滑机械臂轨迹？',
  },
  {
    id: 'domain-randomization',
    term: 'Domain Randomization',
    zhName: '域随机化',
    aliases: ['Domain Randomization', '域随机化', 'DR'],
    cluster: 'embodied-world-models',
    letter: 'D',
    difficulty: 'foundation',
    intuition: '既然仿真永远不可能 100% 精准复刻真实世界，就把摩擦系数、质量、光照、相机抖动和延迟疯狂随机化，把真实世界“包进”随机分布内部。',
    formula: 'max_π E_{ξ ~ U(Ξ_rand)} [ J(π, Env(ξ)) ],  期望 ξ_real ∈ Ξ_rand',
    formulaLatex: '\\max_{\\pi}\\; \\mathbb{E}_{\\xi \\sim p(\\Xi)}\\!\\big[J(\\pi, \\mathcal{E}_\\xi)\\big]',
    complexity: '训练阶段增加环境多样性，推理零额外成本',
    tradeoffs: '简单粗暴且久经考验；但随机范围设得太夸张会让策略被迫退化成极度保守、动作僵硬的平均策略。',
    pitfall: '无脑全量加噪会导致 RL 前期完全学不到正向奖励而躺平，必须按课程学习（Curriculum）随成功率逐步扩大随机幅度。',
    relatedIds: ['sim-to-real', 'proprioception', 'ppo'],
    poroQuestion: '域随机化范围过大导致策略过度保守时，如何结合系统辨识（System ID）与课程学习找到甜点？',
  },
  {
    id: 'proprioception',
    term: 'Proprioception',
    zhName: '机器人本体感知状态',
    aliases: ['Proprioception', '本体感知', 'Joint State'],
    cluster: 'embodied-world-models',
    letter: 'P',
    difficulty: 'foundation',
    intuition: '相当于人闭上眼也能知道自己手臂弯了多少度——由关节编码器、IMU、末端六维力矩与夹爪开合度组成的低维高频自我状态向量。',
    formula: 'q_t = [θ_joints, θ̇_joints, p_eef, R_eef, f_torque, g_gripper]',
    formulaLatex: 'q_t = \\big[\\theta,\\; \\dot{\\theta},\\; p_{\\text{eef}},\\; R_{\\text{eef}},\\; \\tau,\\; g\\big]',
    complexity: '维度仅 7–64 维，采样率可达 100–1000Hz',
    tradeoffs: '与高频相机融合提供精确几何锚定；但若历史本体轨迹占比过重，模仿学习极易“偷懒只看本体历史而不看视觉图像”（Causal Confusion）。',
    pitfall: '用绝对欧拉角表示末端姿态会遇到万向节死锁与 ±π 跳变，工程上必须改用 6D 连续旋转表示或增量相对位姿。',
    relatedIds: ['vla', 'act', 'sim-to-real'],
    poroQuestion: '为什么具身策略输入本体姿态时推荐 6D 旋转表示而不是欧拉角，以及如何防止模型忽略视觉陷入因果混淆？',
  },
  {
    id: 'action-tokenization',
    term: 'Action Tokenization',
    zhName: '连续动作离散词元化（FAST / Binning）',
    aliases: ['Action Tokenization', 'FAST Tokenizer', '动作离散化'],
    cluster: 'embodied-world-models',
    letter: 'A',
    difficulty: 'frontier',
    intuition: '把连续机械臂轨迹做 DCT 频域压缩 + BPE 编码（如 FAST），像写自然语言一样把高频动作塞进 LLM 词表里用标准自回归交叉熵训练。',
    formula: 'a_{1:H} → DCT → Quantize → BPE Tokens → Cross-Entropy Loss',
    formulaLatex: 'a_{1:H} \\xrightarrow{\\text{DCT}} c_{1:H} \\xrightarrow{\\text{Quant+BPE}} \\{u_1,\\dots,u_m\\}',
    complexity: '比朴素逐维 256-bin 离散化压缩 5×–10× token 长度',
    tradeoffs: '无缝复用全部 LLM 训练基建与交叉熵梯度；但离散重建仍有高频量化误差，且自回归吐完一串动作 token 的延迟高于并行 Flow Head。',
    pitfall: '高频采样下若直接逐帧 256-bin 离散化，相邻两帧动作差几乎为 0，模型会学会无脑复制上一帧陷入“冻住不动”陷阱。',
    relatedIds: ['vla', 'flow-matching', 'act'],
    poroQuestion: 'FAST 频域动作词元化是如何解决朴素 256-bin 离散化在高频控制下的冗余与复制陷阱的？',
  },
  {
    id: 'fast-weight-ttt',
    term: 'Fast-Weight Memory / TTT',
    zhName: '快权重记忆与测试时训练',
    aliases: ['Fast-Weight', 'TTT', 'Test-Time Training', 'Titans', '快权重', '测试时训练'],
    cluster: 'embodied-world-models',
    letter: 'F',
    difficulty: 'frontier',
    intuition: '把 RNN 隐藏状态升级成一个会在推理时当场做梯度下降的小神经网络——模型边读长上下文边在线改写“快权重”，以 O(1) 状态体积压缩无限历史。',
    formula: 'W_t = W_{t-1} - η ∇_W ℓ(f(x_t; W_{t-1})),  y_t = f(x_t; W_t)',
    formulaLatex: 'W_t = W_{t-1} - \\eta\\,\\nabla_W \\ell\\!\\left(f(x_t; W_{t-1})\\right)',
    complexity: '推理阶段单 token 显存与延迟恒定 O(1)，支持百万级流式上下文',
    tradeoffs: '打破 Transformer KV Cache 线性增长魔咒，兼具非线性记忆容量；但在大海捞针精确逐字复述上仍需与滑动窗口/稀疏注意力混搭。',
    pitfall: '内循环学习率 η 若不随输入惊奇度（Surprise / 门控）动态调节，新进来的噪声 token 会迅速冲刷掉早期关键记忆。',
    relatedIds: ['kv-cache', 'deepseek-mla', 'world-model'],
    poroQuestion: '测试时训练（TTT）和 Titans 神经长期记忆如何把线性注意力统一成在线梯度下降过程，与标准 Attention 混搭效果如何？',
  },

  // ==========================================================================
  // 6. 系统基建与 Web 性能 (11)
  // ==========================================================================
  {
    id: 'tensor-parallelism',
    term: 'Tensor & Sequence Parallelism (TP/SP)',
    zhName: '张量并行与层内序列并行',
    aliases: ['Tensor Parallelism', 'Sequence Parallelism', 'TP', 'SP', 'Megatron-LM TP', '张量并行'],
    cluster: 'systems-infra',
    letter: 'T',
    difficulty: 'engineering',
    intuition: '把单层巨大矩阵沿列/行切给机内多张 NVLink GPU 并行算（TP），再把 LayerNorm 和 Dropout 的重复激活沿序列维切开（SP），用一次 Reduce-Scatter + All-Gather 替代昂贵的全复制。',
    formula: 'Y = X [A_1 | A_2] [B_1; B_2] = ∑_p (X A_p) B_p  (每 Transformer 层 2 次 AllReduce)',
    formulaLatex: 'Y = \\sum_{p=1}^{P_{\\text{TP}}} (X A_p)\\, B_p,\\quad \\text{SP: } \\text{AllReduce} = \\text{ReduceScatter} + \\text{AllGather}',
    complexity: '通信量 4·B·S·h 每层，强依赖机内高带宽 NVLink（通常 TP ≤ 8）',
    tradeoffs: '单请求推理降延迟与超大层权重切分的首选；SP 在不增加一字节额外通信量的前提下，把非张量并行区域的激活显存也按 TP 度线性砍掉。',
    pitfall: '跨节点以太网/普通 PCIe 硬拉 TP=16 会让 AllReduce 同步延迟彻底压垮算力；跨机一律改用 PP / DP / ZeRO / CP！',
    labLink: { label: '多卡 TP / 显存与 Roofline 核算', to: '/lab?preset=llm-memory-roofline' },
    articleLink: { label: '集群分布式并行计算器', to: '/calculator' },
    relatedIds: ['zero', 'context-parallelism', 'gqa', 'moe', 'roofline'],
    prerequisites: ['roofline'],
    evolvesTo: ['zero', 'context-parallelism'],
    poroQuestion: 'Megatron-LM 的张量并行（TP）为什么要采用“先列切分后行切分”的配对方式，叠加序列并行（SP）后通信总量为什么完全不变？',
  },
  {
    id: 'sqlite-wal',
    term: 'SQLite WAL',
    zhName: '预写日志并发模式',
    aliases: ['SQLite WAL', 'WAL', 'Write-Ahead Logging'],
    cluster: 'systems-infra',
    letter: 'S',
    difficulty: 'foundation',
    intuition: '写操作不再直接锁死主库文件，而是顺序追加到独立的 `-wal` 日志文件，让成百上千个读请求与单个写请求互不阻塞并行跑。',
    formula: 'Readers ∥ Single Writer → -wal append → Periodic Checkpoint → .db',
    formulaLatex: '\\text{Concurrent Readers} \\parallel \\text{Writer} \\xrightarrow{\\text{checkpoint}} \\texttt{blog.db}',
    complexity: '顺序写极快，读 QPS 可轻松支撑单机数万/秒',
    tradeoffs: '高读低写 Web 服务单机神器，配合 busy_timeout 与连接池稳如磐石；但同一时刻仍仅允许一个写入事务且依赖共享内存 `-shm`。',
    pitfall: '长读事务会卡死 Checkpoint 导致 `-wal` 无限膨胀；此外只读容器挂载（`:ro`）绝对不能用 WAL（无法建 `-shm`），只读副库必须切回 `journal_mode=DELETE`！',
    articleLink: { label: 'DevLog 观测站数据库健康度', to: '/observatory' },
    relatedIds: ['fts5', 'readonly-sandbox', 'composite-index', 'cross-process-flock'],
    poroQuestion: 'SQLite WAL 模式下遇到 database is locked 或 -wal 文件暴涨通常是什么原因，如何正确配置 busy_timeout 和 checkpoint？',
  },
  {
    id: 'view-transitions',
    term: 'View Transitions API',
    zhName: '浏览器原生视图过渡动画',
    aliases: ['View Transitions', 'View Transitions API', 'startViewTransition'],
    cluster: 'systems-infra',
    letter: 'V',
    difficulty: 'engineering',
    intuition: '浏览器在切换 DOM 状态前拍一张旧快照、切完拍一张新快照，直接交给合成器线程以 60/120fps GPU 丝滑交叉淡入或变形，零重型动画库依赖。',
    formula: 'document.startViewTransition(() => updateDOM())  (降级时直接同步执行)',
    formulaLatex: '\\texttt{startViewTransition}(\\text{old} \\xrightarrow{\\text{GPU compositor}} \\text{new})',
    complexity: '0 KB 第三方依赖，纯合成层 GPU 过渡',
    tradeoffs: '极其轻量且天然尊重 `prefers-reduced-motion`；注意若过渡回调里包含慢速网络请求，页面会被“冻结”直到 Promise 解决。',
    pitfall: '千万不要把异步 API fetch 塞进 `startViewTransition` 回调里，否则切页瞬间整页僵死；回调里只放纯同步 React 状态/路由切换。',
    relatedIds: ['service-worker', 'scheme-a-prerender'],
    poroQuestion: '在 React Router 单页应用里优雅接入 View Transitions API 时，如何做好浏览器降级与 prefers-reduced-motion 适配？',
  },
  {
    id: 'service-worker',
    term: 'Service Worker',
    zhName: '离线网络代理工作线程',
    aliases: ['Service Worker', 'SW', 'PWA', 'Stale-While-Revalidate'],
    cluster: 'systems-infra',
    letter: 'S',
    difficulty: 'engineering',
    intuition: '常驻在页面与网络之间的可编程本地小代理：静态带 hash 资源走 Cache-First 秒开，HTML 导航走 Network-First 永不陈旧，断网时兜底离线可读。',
    formula: 'Navigation: Network-First | /assets/*: Cache-First | /api/* & /admin: Bypass',
    formulaLatex: '\\text{HTML}: \\text{Net}\\to\\text{Cache},\\quad \\text{Hashed Assets}: \\text{Cache}\\to\\text{Net}',
    complexity: '独立线程不阻塞主 UI，仅 HTTPS 生效',
    tradeoffs: '大幅提速回访首屏并解锁 PWA 安装与离线阅读仓；但缓存策略稍有失误极易锁死旧版前端。',
    pitfall: '绝不能对 `index.html` 用 Cache-First 或把 `/api/*`、`/admin/*` 缓存进 SW——发版后用户会被永久困在旧 chunk 404 里，注册时应配 `updateViaCache: "none"`。',
    relatedIds: ['view-transitions', 'web-worker', 'csp'],
    poroQuestion: '生产级 SPA 配置 Service Worker 时，怎么设计缓存分层才能既秒开又彻底杜绝发版后的白屏陈旧风险？',
  },
  {
    id: 'sse',
    term: 'SSE',
    zhName: '服务器单向事件流',
    aliases: ['SSE', 'Server-Sent Events', 'text/event-stream'],
    cluster: 'systems-infra',
    letter: 'S',
    difficulty: 'foundation',
    intuition: '基于普通 HTTP 长连接按行实时推送 `data: ...\n\n` 帧，完美贴合大模型逐字吐字与深度思考流式输出，比 WebSocket 简单十倍。',
    formula: 'Content-Type: text/event-stream  +  Nginx: proxy_buffering off;',
    formulaLatex: '\\texttt{data: \\{"delta":"..."\\}\\textbackslash n\\textbackslash n} \\quad (\\text{HTTP/1.1 or HTTP/2})',
    complexity: '纯 HTTP 协议栈，零握手升级，原生穿透 CDN 与反向代理',
    tradeoffs: '单向推送首选（AI 对话、实时日志、Prompt 实验室）；仅在需要双向高频全双工（如协同白板、实时语音）时才需升级 WebSocket。',
    pitfall: '线上流式变成“卡 10 秒后一次性全蹦出来”99% 是因为 Nginx 忘了加 `proxy_buffering off; proxy_cache off;` 或客户端没设 `X-Accel-Buffering: no`。',
    relatedIds: ['csp', 'readonly-sandbox'],
    poroQuestion: '大模型 SSE 流式接口上线后变成整段缓冲输出，从 FastAPI 到 Nginx 再到 Cloudflare 该怎么逐段排查？',
  },
  {
    id: 'web-worker',
    term: 'Web Worker',
    zhName: '浏览器后台隔离计算线程',
    aliases: ['Web Worker', 'Worker Thread', '主线程卸载'],
    cluster: 'systems-infra',
    letter: 'W',
    difficulty: 'foundation',
    intuition: '把重型数值计算或用户任意 JS 脚本丢进独立操作系统线程运行，既不卡死主线程 60fps 滚动，又彻底剥夺了对 DOM、Cookie 和 LocalStorage 的访问权。',
    formula: 'Main Thread ⇄ postMessage(structuredClone / Transferable) ⇄ Worker',
    formulaLatex: '\\text{Main UI (60fps)} \\xleftrightarrow{\\texttt{postMessage}} \\text{Isolated Worker (terminate on timeout)}',
    complexity: '死循环可用 `worker.terminate()` 毫秒级硬强杀',
    tradeoffs: '浏览器端代码沙箱与大型图谱布局标配；注意高频传递巨型数组应使用 `Transferable`（ArrayBuffer 零拷贝移交）避免序列化开销。',
    pitfall: '用主线程 `eval()` 或 `new Function()` 跑用户代码既会触发死循环冻死标签页，还会直接泄露用户登录凭证造成 XSS 灾难。',
    labLink: { label: '体验 Web Worker 隔离演练场', to: '/lab?preset=playground' },
    relatedIds: ['pyodide-wasm', 'csp', 'service-worker'],
    poroQuestion: '用 Web Worker 运行用户提交的 JavaScript 代码时，如何防范无限死循环、内存耗尽以及主站凭证泄露？',
  },
  {
    id: 'pyodide-wasm',
    term: 'Pyodide WASM',
    zhName: '浏览器端 WebAssembly Python 运行时',
    aliases: ['Pyodide', 'Pyodide WASM', 'WebAssembly Python'],
    cluster: 'systems-infra',
    letter: 'P',
    difficulty: 'engineering',
    intuition: '把完整 CPython 解释器编译成 WebAssembly，在读者自己电脑的浏览器 Worker 里原生执行 Python，实现“零服务器算力、零 RCE 风险”的交互实验室。',
    formula: 'Click Run → Lazy Load Pyodide WASM inside Worker → Execute Python Safely',
    formulaLatex: '\\text{Zero Server CPU} + \\text{Zero RCE Surface} \\quad (\\text{On-Demand WASM Load})',
    complexity: '首次点击按需拉取 ~10MB WASM 缓存到本地，后续毫秒级复用',
    tradeoffs: '彻底省去维护后端 Docker Python 沙箱的运维和攻击面；必须严格“点击再按需加载”，绝不能在页面打开时预下载拖垮首屏。',
    pitfall: '在主线程直接加载 Pyodide 会冻结页面数秒且无法中断 `while True:`，必须封装在专用 Web Worker 内配合超时强杀。',
    labLink: { label: '在浏览器里直接运行 Python', to: '/lab?preset=playground' },
    relatedIds: ['web-worker', 'readonly-sandbox', 'csp'],
    poroQuestion: '浏览器端 Pyodide WASM 沙箱相比服务端容器跑代码，在冷启动、三方包支持和安全隔离上有哪些取舍？',
  },
  {
    id: 'scheme-a-prerender',
    term: 'Scheme A 预渲染',
    zhName: '发布期 Markdown 静态物化架构',
    aliases: ['Scheme A', 'Scheme A 预渲染', 'Static Pre-rendering', '预渲染缓存'],
    cluster: 'systems-infra',
    letter: 'S',
    difficulty: 'engineering',
    intuition: '在文章发布那一刻就把 Markdown、KaTeX 公式和 Mermaid 图表全部离线渲染并消毒成静态 JSON + SEO HTML 壳，读者访问时 Nginx 直出零解析、0ms CLS。',
    formula: 'Publish Time: MD → HTML+KaTeX+SVG → /content/*.json  ⇒  Read Time: 0 remark/mermaid JS',
    formulaLatex: '\\text{Read Cost} = O(1)\\text{ Static JSON} \\ll \\text{Client Markdown+Mermaid Parse}',
    complexity: '详情页首屏 JS 包体直降 ~1.2MB，LCP 进亚秒级',
    tradeoffs: '把成千上万次重复的客户端解析前移为一次发布期构建；代价是文章元数据/标签更新后必须及时触发轻量静态 JSON 刷新，避免缓存滞后。',
    pitfall: '纯前端发版换了 Vite chunk hash 后，如果不顺手同步刷新静态 SEO HTML 壳里的 `<script>`/`<link>` hash，搜索引擎或直达老壳会撞上 404！',
    articleLink: { label: '查看 DevLog 预渲染覆盖率', to: '/observatory' },
    relatedIds: ['view-transitions', 'service-worker', 'sqlite-wal'],
    poroQuestion: '发布期静态预渲染（Scheme A）在文章标签或关联推荐变更时，如何低成本避免静态 JSON 缓存过期？',
  },
  {
    id: 'composite-index',
    term: 'Composite Covering Index',
    zhName: '复合覆盖索引（消除回表与 N+1）',
    aliases: ['Composite Index', 'Covering Index', '复合索引', '覆盖索引', 'N+1'],
    cluster: 'systems-infra',
    letter: 'C',
    difficulty: 'foundation',
    intuition: '按“等值过滤列在前、排序/范围列在后”的黄金顺序建联合索引，若索引叶子直接包含所需列，连主表都不用回查，把全表扫描变对数二分。',
    formula: 'CREATE INDEX ix ON tbl(status, is_pinned DESC, created_at DESC)  →  O(log N)',
    formulaLatex: '\\text{Equality Cols} \\to \\text{Sort/Range Cols} \\implies \\text{No Filesort, } O(\\log N)',
    complexity: '查询耗时从 O(N) 全表扫 + 临时排序降至 O(log N + K)',
    tradeoffs: '大幅加速列表分页与聚合查询，但每个额外索引都会略微放慢写入并占空间，应借助 `EXPLAIN QUERY PLAN` 精准裁剪。',
    pitfall: '把范围列（如 `created_at > ?`）放在等值列（`status = ?`）前面会破坏最左前缀匹配，导致后半截索引彻底失效！',
    relatedIds: ['sqlite-wal', 'fts5', 'cross-process-flock'],
    poroQuestion: '用 SQLite EXPLAIN QUERY PLAN 诊断慢查询时，看到 SCAN TABLE 或 USE TEMP B-TREE FOR ORDER BY 分别意味着什么？',
  },
  {
    id: 'cross-process-flock',
    term: 'Cross-Process Flock',
    zhName: '跨进程文件锁增量同步',
    aliases: ['Flock', 'fcntl.flock', 'Cross-Process Flock', '跨进程文件锁'],
    cluster: 'systems-infra',
    letter: 'C',
    difficulty: 'engineering',
    intuition: '当多 worker 主站容器与独立写稿容器同时向同一个 `sag2_corpus.db` 增量写倒排索引时，用共享卷上的内核级 `fcntl.flock` 串行排队，杜绝并发损坏。',
    formula: 'flock(LOCK_EX) → Incremental FTS5 Upsert → chmod a+rX → flock(LOCK_UN)',
    formulaLatex: '\\texttt{flock}(\\text{LOCK\\_EX}) \\to \\text{Atomic FTS5 Sync} \\to \\texttt{flock}(\\text{LOCK\\_UN})',
    complexity: '单篇增量更新仅几毫秒持锁，进程崩溃时 OS 自动释放绝不死锁',
    tradeoffs: '比自研 PID 锁文件可靠得多（内核托管生命周期）；仅限单宿主机挂载卷内生效，不适用于无锁支持的跨机 NFS。',
    pitfall: 'Python 进程内的 `threading.Lock` 锁不住 uvicorn 多 worker 或跨容器进程，跨进程写共享 SQLite 必须上 `fcntl.flock` 并配合每日对账任务兜底。',
    relatedIds: ['sqlite-wal', 'fts5', 'agentic-sag2', 'readonly-sandbox'],
    poroQuestion: '在多 worker 容器共享同一份只读挂载语料库时，fcntl.flock 相比 PID 文件锁和 SQLite 内置锁有哪些工程优势？',
  },
  {
    id: 'csp',
    term: 'CSP',
    zhName: '内容安全策略响应头',
    aliases: ['CSP', 'Content-Security-Policy', 'XSS 防护'],
    cluster: 'systems-infra',
    letter: 'C',
    difficulty: 'foundation',
    intuition: '在 HTTP 响应头里给浏览器下达硬性白名单：只允许从指定源加载脚本、样式、字体和连网，哪怕页面被注入了恶意 `<script>` 也会被浏览器当场拦截。',
    formula: "Content-Security-Policy: default-src 'self'; object-src 'none'; frame-ancestors 'none'",
    formulaLatex: '\\text{CSP} = \\text{Script/Connect/Img Whitelist} \\land \\text{No Inline Eval}',
    complexity: '零运行时性能损耗，由浏览器内核强制执行',
    tradeoffs: '与 rehype-sanitize 服务端/客户端 HTML 消毒形成纵深防御；接入 Pyodide WASM 或外链图床时需精确放行 `wasm-unsafe-eval` 与特定 CDN 域名。',
    pitfall: "为了省事写上 `script-src * 'unsafe-eval'` 等于把防盗门敞开；每次修改 Nginx `location` 块时若漏掉继承安全头，该路径会瞬间裸奔。",
    relatedIds: ['tool-guard', 'service-worker', 'pyodide-wasm'],
    poroQuestion: 'Nginx 配置里在子 location 块新增一个 add_header 时，为什么会导致 server 级别的 CSP 等安全响应头全部消失？',
  },
] as const;

const GLOSSARY_BY_ID: ReadonlyMap<string, GlossaryTerm> = new Map(
  GLOSSARY_TERMS.map((item) => [item.id, item]),
);

export function getGlossaryTermById(id: string | null | undefined): GlossaryTerm | undefined {
  if (!id) return undefined;
  return GLOSSARY_BY_ID.get(id.trim().toLowerCase());
}

export function getGlossaryLetters(): string[] {
  const letters = new Set<string>();
  for (const item of GLOSSARY_TERMS) {
    letters.add(item.letter.toUpperCase());
  }
  return Array.from(letters).sort();
}

export interface GlossarySearchOptions {
  query?: string;
  cluster?: GlossaryClusterId | 'all';
  letter?: string | 'all';
}

export function searchGlossaryTerms(options: GlossarySearchOptions = {}): GlossaryTerm[] {
  const cluster = options.cluster ?? 'all';
  const letter = options.letter ?? 'all';
  const rawQuery = (options.query ?? '').trim().toLowerCase();

  const filtered = GLOSSARY_TERMS.filter((item) => {
    if (cluster !== 'all' && item.cluster !== cluster) return false;
    if (letter !== 'all' && item.letter.toUpperCase() !== letter.toUpperCase()) return false;
    return true;
  });

  if (!rawQuery) {
    return filtered;
  }

  const scored: Array<{ item: GlossaryTerm; score: number }> = [];
  for (const item of filtered) {
    const termLower = item.term.toLowerCase();
    const zhLower = item.zhName.toLowerCase();
    const aliasLowers = item.aliases.map((a) => a.toLowerCase());
    let score = 0;

    if (termLower === rawQuery || aliasLowers.includes(rawQuery) || item.id === rawQuery) {
      score = 100;
    } else if (termLower.startsWith(rawQuery) || aliasLowers.some((a) => a.startsWith(rawQuery))) {
      score = 80;
    } else if (
      termLower.includes(rawQuery) ||
      zhLower.includes(rawQuery) ||
      aliasLowers.some((a) => a.includes(rawQuery))
    ) {
      score = 60;
    } else if (
      item.intuition.toLowerCase().includes(rawQuery) ||
      item.formula.toLowerCase().includes(rawQuery) ||
      item.tradeoffs.toLowerCase().includes(rawQuery) ||
      item.pitfall.toLowerCase().includes(rawQuery)
    ) {
      score = 30;
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.item.term.localeCompare(b.item.term));
  return scored.map((entry) => entry.item);
}

// ============================================================================
// 正文与内联术语识别引擎（零 DOM 改写、ASCII 词边界与短缩写大小写防护）
// ============================================================================

interface CompiledMatcher {
  term: GlossaryTerm;
  patterns: RegExp[];
  exactKeys: Set<string>;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const ASCII_ONLY_RE = /^[\x20-\x7E]+$/;
// 极短或易与普通英文词撞车的缩写强制区分大小写匹配（避免 "act"/"std"/"update"/"reacting" 误命中）
const CASE_SENSITIVE_SHORT_ALIASES = new Set([
  'TD',
  'ACT',
  'PD',
  'DR',
  'SW',
  'MCP',
  'VLA',
  'GQA',
  'MLA',
  'PPO',
  'DPO',
  'RRF',
  'SSE',
  'CSP',
  'GAE',
  'WAL',
  'TTT',
  'MTP',
  'FA2',
  'FA3',
  'FP8',
  'BF16',
  'MoE',
  'MHA',
  'MQA',
  'ReAct',
  'RoPE',
  'SOAP',
  'RLOO',
  'GRPO',
  'RLVR',
  'ZeRO',
  'FTS5',
  'BM25',
  'SAG2',
  'JEPA',
  'CP',
  'TP',
  'SP',
  'IPO',
  'NF4',
  'DoRA',
  'LoRA',
  'QLoRA',
  'DAPO',
  'SimPO',
  'GaLore',
  'EAGLE',
  'E4M3',
  'E5M2',
]);

function compileAliasRegex(alias: string): RegExp {
  const escaped = escapeRegExp(alias.trim());
  const isAscii = ASCII_ONLY_RE.test(alias);
  const caseSensitive =
    CASE_SENSITIVE_SHORT_ALIASES.has(alias) || (isAscii && alias.length <= 3);
  const flags = caseSensitive ? 'g' : 'gi';
  if (isAscii) {
    // 严格 ASCII 词边界：避免匹配到标识符中间（如 "standard" 中的 "td" 或 "action" 中的 "act"）
    return new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, flags);
  }
  return new RegExp(escaped, flags);
}

const COMPILED_MATCHERS: readonly CompiledMatcher[] = GLOSSARY_TERMS.map((term) => {
  const candidates = Array.from(new Set([term.term, term.zhName, ...term.aliases]))
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);

  // 忽略过于泛化的 2 字符缩写以免正文扫描误报（但保留 exactKeys 精准点击命中）
  const scanCandidates = candidates.filter((c) => {
    if (c === 'PD' || c === 'DR' || c === 'SW' || c === 'CP' || c === 'TP' || c === 'SP') {
      return false;
    }
    return true;
  });

  const exactKeys = new Set<string>();
  for (const c of candidates) {
    exactKeys.add(c.toLowerCase());
  }
  exactKeys.add(term.id.toLowerCase());

  return {
    term,
    patterns: scanCandidates.map(compileAliasRegex),
    exactKeys,
  };
});

/**
 * 精准匹配单个候选短文本（如用户点击正文中的 `<code>FlashAttention</code>` 或 `<strong>GRPO</strong>`）。
 */
export function findGlossaryTermForText(candidate: string | null | undefined): GlossaryTerm | undefined {
  if (!candidate) return undefined;
  const cleaned = candidate
    .replace(/^[#`"'“”‘’(\[【《]+|[`"'“”‘’)\]】》，。；：、!?,.;:]+$/g, '')
    .trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 64) return undefined;

  const lower = cleaned.toLowerCase();

  // 1. 优先精确命中（对短缩写要求大小写合规，避免普通英文词如 "act" 误触发 ACT）
  for (const matcher of COMPILED_MATCHERS) {
    if (matcher.exactKeys.has(lower)) {
      const needsStrictCase =
        ASCII_ONLY_RE.test(cleaned) &&
        cleaned.length <= 4 &&
        matcher.term.aliases.some(
          (a) => a.toLowerCase() === lower && CASE_SENSITIVE_SHORT_ALIASES.has(a),
        );
      if (needsStrictCase) {
        const matchedExact = matcher.term.aliases.some((a) => a === cleaned) || matcher.term.term === cleaned;
        if (!matchedExact) continue;
      }
      return matcher.term;
    }
  }

  // 2. 短语内包含（例如 `DeepSeek MLA 低秩压缩` 或 `FlashAttention-2 算子`）
  if (cleaned.length <= 48) {
    for (const matcher of COMPILED_MATCHERS) {
      for (const re of matcher.patterns) {
        re.lastIndex = 0;
        if (re.test(cleaned)) {
          return matcher.term;
        }
      }
    }
  }

  return undefined;
}

/**
 * 从文章标题、摘要、标签与正文纯文本中自动识别核心概念（零网络、毫秒级、按权重排序）。
 */
export function detectGlossaryTermsInText(
  input:
    | string
    | {
        title?: string | null;
        summary?: string | null;
        tags?: readonly string[] | null;
        body?: string | null;
      },
  limit = 10,
): GlossaryTerm[] {
  const title = typeof input === 'string' ? '' : (input.title || '');
  const summary = typeof input === 'string' ? '' : (input.summary || '');
  const tagsText = typeof input === 'string' ? '' : (input.tags || []).join(' ');
  const body = typeof input === 'string' ? input : (input.body || '');

  // 限制正文扫描长度，保证哪怕 5 万字超长文也在 < 3ms 内完成
  const truncatedBody = body.length > 24000 ? body.slice(0, 24000) : body;

  const scored: Array<{ term: GlossaryTerm; score: number }> = [];

  for (const matcher of COMPILED_MATCHERS) {
    let score = 0;
    for (const re of matcher.patterns) {
      if (title) {
        re.lastIndex = 0;
        if (re.test(title)) score += 12;
      }
      if (tagsText) {
        re.lastIndex = 0;
        if (re.test(tagsText)) score += 9;
      }
      if (summary) {
        re.lastIndex = 0;
        if (re.test(summary)) score += 5;
      }
      if (truncatedBody) {
        re.lastIndex = 0;
        let hits = 0;
        while (re.exec(truncatedBody) !== null) {
          hits += 1;
          if (hits >= 4) break;
        }
        score += hits * 2;
      }
    }
    if (score > 0) {
      scored.push({ term: matcher.term, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.term.term.localeCompare(b.term.term));
  return scored.slice(0, Math.max(1, limit)).map((entry) => entry.term);
}

// ============================================================================
// Wave 13: 概念演化血缘链（前置基石 ➔ 当前概念 ➔ 进阶变体）
// ============================================================================

export interface GlossaryLineage {
  /** 前置基石（演进上游） */
  prerequisites: GlossaryTerm[];
  /** 进阶变体（演进下游） */
  evolvesTo: GlossaryTerm[];
  /** 横向关联（未落入上下游的其他关联词条） */
  siblings: GlossaryTerm[];
}

const DIFFICULTY_RANK: Record<GlossaryDifficulty, number> = {
  foundation: 0,
  engineering: 1,
  frontier: 2,
};

const DIFFICULTY_LABELS: Record<GlossaryDifficulty, string> = {
  foundation: '基石',
  engineering: '工程',
  frontier: '前沿',
};

/**
 * 显式声明跨领域核心概念演化有向边 [前置基石 -> 进阶变体]（与词条内置字段自动双向合并）。
 */
const CANONICAL_LINEAGE_EDGES: ReadonlyArray<readonly [string, string]> = [
  // 优化与训练动力学
  ['adamw', 'muon'],
  ['newton-schulz', 'muon'],
  ['adamw', 'soap-shampoo'],
  ['adamw', 'zero'],
  ['adamw', 'lora'],
  ['adamw', 'galore'],
  ['bf16', 'fp8'],
  ['bf16', 'lora'],
  ['fp8', 'nf4'],
  ['fp8', 'bitnet-b158'],
  ['lora', 'dora'],
  ['lora', 'nf4'],
  ['lora', 'galore'],
  ['dora', 'galore'],
  ['nf4', 'bitnet-b158'],
  ['gradient-checkpointing', 'zero'],
  ['rmsnorm', 'rope'],
  ['cosine-warmup', 'muon'],
  ['gradient-clipping', 'adamw'],
  // 强化学习与后训练
  ['bellman', 'td-learning'],
  ['td-learning', 'gae'],
  ['gae', 'ppo'],
  ['policy-gradient', 'ppo'],
  ['policy-gradient', 'rloo'],
  ['ppo', 'grpo'],
  ['ppo', 'dpo'],
  ['kl-penalty', 'dpo'],
  ['kl-penalty', 'ipo'],
  ['dpo', 'ipo'],
  ['dpo', 'simpo'],
  ['ipo', 'simpo'],
  ['rloo', 'grpo'],
  ['grpo', 'dapo'],
  ['grpo', 'rlvr'],
  ['entropy-collapse', 'dapo'],
  ['reward-hacking', 'rlvr'],
  ['dapo', 'rlvr'],
  // 注意力与高效推理
  ['online-softmax', 'flash-attention'],
  ['flash-attention', 'ring-attention'],
  ['ring-attention', 'context-parallelism'],
  ['kv-cache', 'gqa'],
  ['gqa', 'deepseek-mla'],
  ['rope', 'deepseek-mla'],
  ['kv-cache', 'paged-attention'],
  ['paged-attention', 'continuous-batching'],
  ['continuous-batching', 'chunked-prefill'],
  ['chunked-prefill', 'pd-disaggregation'],
  ['paged-attention', 'radix-attention'],
  ['prompt-caching', 'radix-attention'],
  ['roofline', 'flash-attention'],
  ['roofline', 'speculative-decoding'],
  ['speculative-decoding', 'eagle-medusa'],
  ['deepseek-mla', 'moe'],
  ['moe', 'pd-disaggregation'],
  // 检索与智能体
  ['bm25', 'rrf'],
  ['bm25', 'agentic-sag2'],
  ['fts5', 'agentic-sag2'],
  ['react-agent', 'mcp'],
  ['react-agent', 'tool-guard'],
  ['mcp', 'readonly-sandbox'],
  ['tool-guard', 'readonly-sandbox'],
  ['kv-cache', 'prompt-caching'],
  ['react-agent', 'context-rot'],
  ['context-rot', 'agentic-sag2'],
  ['mcp', 'structured-outputs'],
  // 具身智能与世界模型
  ['proprioception', 'act'],
  ['act', 'vla'],
  ['diffusion-policy', 'flow-matching'],
  ['flow-matching', 'vla'],
  ['domain-randomization', 'sim-to-real'],
  ['sim-to-real', 'world-model'],
  ['action-tokenization', 'vla'],
  ['kv-cache', 'fast-weight-ttt'],
  ['world-model', 'fast-weight-ttt'],
  // 系统基建与 Web 性能
  ['roofline', 'tensor-parallelism'],
  ['tensor-parallelism', 'zero'],
  ['tensor-parallelism', 'context-parallelism'],
  ['sqlite-wal', 'fts5'],
  ['sqlite-wal', 'cross-process-flock'],
  ['composite-index', 'sqlite-wal'],
  ['web-worker', 'pyodide-wasm'],
  ['view-transitions', 'scheme-a-prerender'],
  ['service-worker', 'scheme-a-prerender'],
  ['csp', 'readonly-sandbox'],
  ['sse', 'readonly-sandbox'],
];

const UPSTREAM_INDEX: ReadonlyMap<string, Set<string>> = (() => {
  const map = new Map<string, Set<string>>();
  const addEdge = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    if (!GLOSSARY_BY_ID.has(fromId) || !GLOSSARY_BY_ID.has(toId)) return;
    let set = map.get(toId);
    if (!set) {
      set = new Set<string>();
      map.set(toId, set);
    }
    set.add(fromId);
  };

  for (const [fromId, toId] of CANONICAL_LINEAGE_EDGES) {
    addEdge(fromId, toId);
  }
  for (const term of GLOSSARY_TERMS) {
    for (const preId of term.prerequisites ?? []) {
      addEdge(preId, term.id);
    }
    for (const nextId of term.evolvesTo ?? []) {
      addEdge(term.id, nextId);
    }
  }
  return map;
})();

const DOWNSTREAM_INDEX: ReadonlyMap<string, Set<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const [toId, fromSet] of UPSTREAM_INDEX.entries()) {
    for (const fromId of fromSet) {
      let set = map.get(fromId);
      if (!set) {
        set = new Set<string>();
        map.set(fromId, set);
      }
      set.add(toId);
    }
  }
  return map;
})();

/**
 * 解析任意词条的「前置基石 ➔ 当前概念 ➔ 进阶变体」演化血缘链及横向关联词条。
 * 保证无自环、无重复，且与有向演化图严格双向对称。
 */
export function getGlossaryLineage(termOrId: string | GlossaryTerm): GlossaryLineage {
  const term = typeof termOrId === 'string' ? getGlossaryTermById(termOrId) : termOrId;
  if (!term) {
    return { prerequisites: [], evolvesTo: [], siblings: [] };
  }

  const preIds = new Set<string>(UPSTREAM_INDEX.get(term.id) ?? []);
  const nextIds = new Set<string>(DOWNSTREAM_INDEX.get(term.id) ?? []);

  // 防止同一词条同时出现在上游与下游（若冲突，按难度阶/前置优先裁决）
  for (const id of Array.from(preIds)) {
    if (nextIds.has(id)) {
      nextIds.delete(id);
    }
  }

  // 对尚未落在显式边中的 relatedIds，按难度梯度温和补充，同时其余归入横向关联
  const siblingIds: string[] = [];
  const selfRank = DIFFICULTY_RANK[term.difficulty];
  for (const rid of term.relatedIds) {
    if (rid === term.id || preIds.has(rid) || nextIds.has(rid)) continue;
    const rel = GLOSSARY_BY_ID.get(rid);
    if (!rel) continue;
    const relRank = DIFFICULTY_RANK[rel.difficulty];
    if (preIds.size === 0 && relRank < selfRank) {
      preIds.add(rid);
    } else if (nextIds.size === 0 && relRank > selfRank) {
      nextIds.add(rid);
    } else {
      siblingIds.push(rid);
    }
  }

  const resolveList = (ids: Iterable<string>, limit: number): GlossaryTerm[] => {
    const out: GlossaryTerm[] = [];
    for (const id of ids) {
      const found = GLOSSARY_BY_ID.get(id);
      if (found) out.push(found);
      if (out.length >= limit) break;
    }
    return out;
  };

  return {
    prerequisites: resolveList(preIds, 4),
    evolvesTo: resolveList(nextIds, 4),
    siblings: resolveList(siblingIds, 4),
  };
}

// ============================================================================
// Wave 13: 一键导出分领域《2026 核心概念与公式速查手册 (.md)》
// ============================================================================

export interface GlossaryCheatsheetOptions {
  cluster?: GlossaryClusterId | 'all';
  terms?: readonly GlossaryTerm[];
  query?: string;
  letter?: string | 'all';
  generatedAt?: string;
}

export function getGlossaryCheatsheetFilename(cluster: GlossaryClusterId | 'all' = 'all'): string {
  const slug = cluster === 'all' ? 'all-80-terms' : cluster;
  return `devlog-2026-glossary-cheatsheet-${slug}.md`;
}

function escapeMdTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function formatLineageSummary(term: GlossaryTerm): string {
  const { prerequisites, evolvesTo } = getGlossaryLineage(term);
  const preText = prerequisites.length > 0 ? prerequisites.map((t) => t.term).join(' / ') : '基石起点';
  const nextText = evolvesTo.length > 0 ? evolvesTo.map((t) => t.term).join(' / ') : '前沿终点';
  return `${preText} ➔ **${term.term}** ➔ ${nextText}`;
}

/**
 * 生成适配打印与 Obsidian 导入的《2026 核心概念与公式速查手册 (.md)》。
 */
export function buildGlossaryCheatsheetMarkdown(options: GlossaryCheatsheetOptions = {}): string {
  const cluster = options.cluster ?? 'all';
  const letter = options.letter ?? 'all';
  const query = (options.query ?? '').trim();
  const terms: readonly GlossaryTerm[] =
    options.terms ??
    searchGlossaryTerms({
      cluster,
      letter,
      query,
    });

  const scopeLabel =
    cluster === 'all' ? `全站 6 大领域集群` : GLOSSARY_CLUSTER_MAP[cluster].label;
  const dateStr = options.generatedAt || new Date().toISOString().slice(0, 10);

  const grouped = new Map<GlossaryClusterId, GlossaryTerm[]>();
  for (const c of GLOSSARY_CLUSTERS) {
    grouped.set(c.id, []);
  }
  for (const item of terms) {
    grouped.get(item.cluster)?.push(item);
  }

  const activeClusters = GLOSSARY_CLUSTERS.filter((c) => (grouped.get(c.id)?.length ?? 0) > 0);
  const diffCounts = { foundation: 0, engineering: 0, frontier: 0 };
  for (const t of terms) diffCounts[t.difficulty] += 1;

  const lines: string[] = [
    '---',
    `title: "2026 核心概念与公式速查手册 · ${scopeLabel}"`,
    'source: "https://blog.qianxi7988.me/glossary"',
    `cluster: "${cluster}"`,
    `count: ${terms.length}`,
    `generated_at: "${dateStr}"`,
    'tags:',
    '  - DevLog',
    '  - AI-Glossary',
    '  - Formula-Cheatsheet',
    '  - 2026',
    '---',
    '',
    `# 2026 核心概念与公式速查手册（${scopeLabel}）`,
    '',
    `> 共收录 **${terms.length}** 个硬核 AI 与系统工程词条（基石 ${diffCounts.foundation} · 工程 ${diffCounts.engineering} · 前沿 ${diffCounts.frontier}）｜生成日期：${dateStr}｜源站：[DevLog 核心概念词典](https://blog.qianxi7988.me/glossary)`,
  ];

  if (query || letter !== 'all') {
    const filters: string[] = [];
    if (query) filters.push(`关键词 \`${query}\``);
    if (letter !== 'all') filters.push(`首字母 \`${letter}\``);
    lines.push(`> 当前筛选条件：${filters.join(' · ')}`);
  }

  lines.push(
    '> 适用于 **Obsidian**（原生支持 YAML 属性、`$$...$$` 公式与 `[!warning]` 踩坑高亮块）及考前/面试 A4 打印速查。',
    '',
    '## 目录索引',
    '',
  );

  for (const c of activeClusters) {
    const list = grouped.get(c.id) ?? [];
    lines.push(`- **${c.label}**（${list.length} 词条）：${list.map((t) => `\`${t.term}\``).join(' · ')}`);
  }

  lines.push('');

  for (const c of activeClusters) {
    const list = grouped.get(c.id) ?? [];
    lines.push(`## ${c.label}（${list.length} 词条）`, '');
    lines.push(`*${c.description}*`, '');
    lines.push('| 词条 | 中文名 | 难度 | 复杂度 / 性能阶 | 演化血缘 |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const t of list) {
      const { prerequisites, evolvesTo } = getGlossaryLineage(t);
      const lineageBrief = `${prerequisites.slice(0, 2).map((x) => x.term).join(', ') || '起点'} ➔ ${evolvesTo.slice(0, 2).map((x) => x.term).join(', ') || '前沿'}`;
      lines.push(
        `| **${escapeMdTableCell(t.term)}** | ${escapeMdTableCell(t.zhName)} | ${DIFFICULTY_LABELS[t.difficulty]} | ${escapeMdTableCell(t.complexity)} | ${escapeMdTableCell(lineageBrief)} |`,
      );
    }
    lines.push('');

    for (const t of list) {
      const aliasText = t.aliases.length > 0 ? t.aliases.join(' / ') : t.term;
      const texFormula = (t.formulaLatex || t.formula).trim();
      lines.push(`### ${t.term} — ${t.zhName}`, '');
      lines.push(
        `- **难度**：${DIFFICULTY_LABELS[t.difficulty]}　｜　**别名**：\`${aliasText}\`　｜　**词典直链**：https://blog.qianxi7988.me/glossary?term=${encodeURIComponent(t.id)}`,
      );
      lines.push(`- **演化血缘**：${formatLineageSummary(t)}`);
      lines.push(`- **物理直觉**：${t.intuition}`);
      lines.push(`- **复杂度阶**：${t.complexity}`);
      lines.push('');
      lines.push('$$');
      lines.push(texFormula);
      lines.push('$$');
      lines.push('');
      lines.push(`- **工程取舍**：${t.tradeoffs}`);
      lines.push('');
      lines.push('> [!warning] 踩坑红线');
      lines.push(`> ${t.pitfall}`);
      lines.push('');

      const links: string[] = [];
      if (t.labLink) {
        links.push(`[交互实验室：${t.labLink.label}](https://blog.qianxi7988.me${t.labLink.to})`);
      }
      if (t.articleLink) {
        links.push(`[站内延伸：${t.articleLink.label}](https://blog.qianxi7988.me${t.articleLink.to})`);
      }
      if (links.length > 0) {
        lines.push(`- **站内实验与延伸**：${links.join(' · ')}`, '');
      }
    }
  }

  return `${lines.join('\n').trim()}\n`;
}

// ============================================================================
// Wave 13: 单张词条卡「🖼️ 词条分享海报」载荷构造器
// ============================================================================

export interface GlossarySharePosterPayload {
  title: string;
  subtitle: string;
  quote: string;
  category: string;
  tags: string[];
  url: string;
  author: string;
  metrics: Array<{ label: string; value: string }>;
  theme: 'midnight' | 'academic' | 'amber';
}

export function buildGlossarySharePosterPayload(
  term: GlossaryTerm,
  origin = 'https://blog.qianxi7988.me',
): GlossarySharePosterPayload {
  const clusterMeta = GLOSSARY_CLUSTER_MAP[term.cluster];
  const diffLabel = DIFFICULTY_LABELS[term.difficulty];
  const lineage = getGlossaryLineage(term);
  const preText = lineage.prerequisites[0]?.term || '基石起点';
  const nextText = lineage.evolvesTo[0]?.term || '前沿演进';
  const safeOrigin = (origin || 'https://blog.qianxi7988.me').replace(/\/+$/, '');

  const tags = Array.from(
    new Set([clusterMeta.shortLabel, diffLabel, ...term.aliases.slice(0, 3)]),
  ).slice(0, 5);

  const theme: 'midnight' | 'academic' | 'amber' =
    term.difficulty === 'foundation'
      ? 'academic'
      : term.difficulty === 'frontier'
        ? 'amber'
        : 'midnight';

  return {
    title: `${term.term} · ${term.zhName}`,
    subtitle: `${clusterMeta.label} · 公式：${term.formula}`,
    quote: `${term.intuition} 踩坑红线：${term.pitfall}`,
    category: `2026 核心概念词典 · ${clusterMeta.shortLabel}`,
    tags,
    url: `${safeOrigin}/glossary?term=${encodeURIComponent(term.id)}`,
    author: '千禧 · DevLog 概念词典',
    metrics: [
      { label: '前置基石', value: preText },
      { label: '进阶变体', value: nextText },
      { label: '工程难度', value: diffLabel },
      { label: '词典规模', value: `${GLOSSARY_TERMS.length} 词条` },
    ],
    theme,
  };
}
