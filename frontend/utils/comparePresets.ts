/**
 * AI 架构与论文横向对决矩阵引擎（/compare）预设数据与纯函数工具
 *
 * 覆盖 6 大 2026 巅峰技术路线一键对决 + 五维 SVG 雷达图几何 + Markdown 导出 +
 * 小魄罗深度选型裁决 Prompt 构造 + URL `?preset=` / `?ids=` 编解码。
 */

export type RadarAxisKey =
  | 'convergence'
  | 'memory'
  | 'simplicity'
  | 'scalability'
  | 'maturity';

export interface RadarAxisSpec {
  key: RadarAxisKey;
  label: string;
  shortLabel: string;
  description: string;
}

export const RADAR_AXES: ReadonlyArray<RadarAxisSpec> = [
  {
    key: 'convergence',
    label: '收敛效率',
    shortLabel: '收敛',
    description: '单位算力/样本下的收敛速度、精度与吞吐收益',
  },
  {
    key: 'memory',
    label: '显存友好度',
    shortLabel: '显存',
    description: '显存/存储占用控制、KV-Cache 或状态压缩能力',
  },
  {
    key: 'simplicity',
    label: '实现简洁度',
    shortLabel: '简洁',
    description: '代码复杂度、调参敏感度与落地调试成本',
  },
  {
    key: 'scalability',
    label: '扩展上限',
    shortLabel: '扩展',
    description: '超大规模参数、超长上下文或高并发集群下的天花板',
  },
  {
    key: 'maturity',
    label: '工程成熟度',
    shortLabel: '成熟',
    description: '开源框架支持、线上稳定性与生产验证深度',
  },
];

export type ArticleRadarAxisKey = 'depth' | 'math' | 'code' | 'visual' | 'evidence';

export const ARTICLE_RADAR_AXES: ReadonlyArray<{
  key: ArticleRadarAxisKey;
  label: string;
  shortLabel: string;
}> = [
  { key: 'depth', label: '内容深度', shortLabel: '深度' },
  { key: 'math', label: '公式推导', shortLabel: '公式' },
  { key: 'code', label: '工程代码', shortLabel: '代码' },
  { key: 'visual', label: '图表结构', shortLabel: '图表' },
  { key: 'evidence', label: '信源扎实', shortLabel: '信源' },
];

export type ComparePresetId =
  | 'optimizers'
  | 'rl-post-training'
  | 'attention-kv'
  | 'enterprise-retrieval'
  | 'inference-scheduling'
  | 'embodied-policy';

export interface CompareContender {
  id: string;
  name: string;
  shortName: string;
  badge: string;
  color: string;
  positioning: string;
  bestFor: string;
  avoidWhen: string;
  radar: Record<RadarAxisKey, number>;
}

export interface CompareDimensionRow {
  key: string;
  label: string;
  values: Record<string, string>;
  winnerIds?: string[];
}

export interface ComparePreset {
  id: ComparePresetId;
  title: string;
  shortTitle: string;
  category: string;
  tagline: string;
  verdict: string;
  searchKeywords: string[];
  labPresetId?: string;
  contenders: CompareContender[];
  dimensions: CompareDimensionRow[];
}

export interface CompareCatalogItem {
  uid: string;
  kind: 'article' | 'curriculum' | 'hotspot';
  id: number;
  title: string;
  summary: string;
  url: string;
  category: string;
  tags: string[];
  series_key?: string | null;
  series_title?: string | null;
  lesson_order?: number | null;
  difficulty_level?: string | null;
  review_score?: number | null;
  heat_score?: number | null;
  view_count?: number | null;
  word_count: number;
  read_time_minutes: number;
  published_at?: string | null;
}

export interface CompareMatrixSignals {
  has_math: boolean;
  formula_count: number;
  code_block_count: number;
  code_languages: Record<string, number>;
  mermaid_count: number;
  table_count: number;
  image_count: number;
  heading_count: number;
  outline_headings: string[];
}

export interface CompareMatrixMetrics {
  char_count: number;
  read_time_minutes: number;
  info_density_score: number;
  evidence_elements: number;
  review_score?: number | null;
  heat_score?: number | null;
  view_count?: number | null;
  like_count?: number | null;
}

export interface CompareMatrixReference {
  title: string;
  url: string;
  domain: string;
  source_name: string;
}

export interface CompareMatrixItem {
  uid: string;
  kind: 'article' | 'curriculum' | 'hotspot';
  id: number;
  title: string;
  url: string;
  category: string;
  tags: string[];
  series_key?: string | null;
  series_title?: string | null;
  lesson_order?: number | null;
  published_at?: string | null;
  summary: string;
  key_conclusions: string[];
  signals: CompareMatrixSignals;
  metrics: CompareMatrixMetrics;
  radar: Record<ArticleRadarAxisKey, number>;
  references: CompareMatrixReference[];
}

export interface CompareMatrixComparison {
  shared_tags: string[];
  unique_tags_by_uid: Record<string, string[]>;
  all_tags: string[];
  radar_scores_by_uid: Record<string, Record<ArticleRadarAxisKey, number>>;
}

export interface CompareMatrixPayload {
  items: CompareMatrixItem[];
  missing_ids: string[];
  comparison: CompareMatrixComparison;
  generated_at: string;
}

export const CONTENDER_PALETTE = ['#0ea5e9', '#8b5cf6', '#10b981', '#f59e0b'] as const;

export const COMPARE_PRESETS: ReadonlyArray<ComparePreset> = [
  {
    id: 'optimizers',
    title: '大模型优化器对决',
    shortTitle: '优化器',
    category: '预训练与优化',
    tagline: 'SGD Momentum vs AdamW vs Muon（Newton-Schulz 正交化）',
    verdict:
      '常规中小模型与 Embedding/LayerNorm 仍以 AdamW 兜底；2026 大规模 Transformer 隐藏层二维矩阵已普遍采用「Muon（隐藏层）+ AdamW（Embedding/Head）」混合配方，兼顾 1.3~1.8× 样本效率与状态显存减半。',
    searchKeywords: ['Muon', 'AdamW', '优化器', 'Newton-Schulz', '预训练', '梯度'],
    labPresetId: 'muon',
    contenders: [
      {
        id: 'sgd',
        name: 'SGD Momentum',
        shortName: 'SGD-M',
        badge: '经典一阶基线',
        color: '#0ea5e9',
        positioning: '仅维护一阶动量缓冲区，显存最省但在 Transformer 异质曲率下极难收敛。',
        bestFor: '视觉 CNN、极度显存受限的轻量微调或理论泛化基线对照。',
        avoidWhen: 'Transformer 大语言模型预训练、长尾词表梯度方差大的场景。',
        radar: { convergence: 48, memory: 96, simplicity: 96, scalability: 54, maturity: 95 },
      },
      {
        id: 'adamw',
        name: 'AdamW',
        shortName: 'AdamW',
        badge: '工业全能默认',
        color: '#8b5cf6',
        positioning: '解耦权重衰减的逐参数二阶自适应优化器，覆盖全部参数形态的稳健默认解。',
        bestFor: '全栈通用预训练/微调、Embedding/Bias/Norm 等 1D 与稀疏参数层。',
        avoidWhen: '千亿级稠密层追求极致计算效率且希望削减二阶矩状态显存时。',
        radar: { convergence: 78, memory: 58, simplicity: 88, scalability: 84, maturity: 99 },
      },
      {
        id: 'muon',
        name: 'Muon (Newton-Schulz)',
        shortName: 'Muon',
        badge: '2026 隐藏层新王',
        color: '#10b981',
        positioning: '通过 5 步 BF16 Newton-Schulz 迭代将 2D 动量矩阵正交化，拉平奇异值谱直击病态曲率。',
        bestFor: 'Transformer 2D 权重矩阵（QKV/FFN）大规模预训练，追求更高 Compute-Optimal 曲线。',
        avoidWhen: '直接套用于 1D 向量/Embedding 层，或单卡小批量无张量核加速环境。',
        radar: { convergence: 96, memory: 86, simplicity: 74, scalability: 94, maturity: 78 },
      },
    ],
    dimensions: [
      {
        key: 'mechanism',
        label: '核心数学更新',
        values: {
          sgd: 'v ← βv + g；θ ← θ − ηv（各向同性步长）',
          adamw: '逐元素一阶/二阶矩归一化 + 解耦 λθ 衰减',
          muon: 'M ← βM + G；U = NS₅(M) 近似 UVᵀ 正交极因子更新',
        },
        winnerIds: ['muon'],
      },
      {
        key: 'memory',
        label: '优化器状态显存',
        values: {
          sgd: '1× 参数状态（4 Bytes/param FP32 动量）',
          adamw: '2× 参数状态（m + v 共 8 Bytes/param FP32）',
          muon: '1× 动量状态（无需二阶矩 v，省 ~50% 状态显存）',
        },
        winnerIds: ['sgd', 'muon'],
      },
      {
        key: 'compute',
        label: '单步额外算力开销',
        values: {
          sgd: '几乎为零（仅向量 FMA）',
          adamw: '极低（逐元素 sqrt/div，受显存带宽限制）',
          muon: '约 1%~3% FLOPs（BF16 矩阵乘 NS 迭代，TensorCore 极快）',
        },
        winnerIds: ['sgd'],
      },
      {
        key: 'conditioning',
        label: '病态曲率与收敛速度',
        values: {
          sgd: '对梯度尺度差异极敏感，Transformer 易震荡或停滞',
          adamw: '对角预条件稳定收敛，但忽略矩阵维度耦合关系',
          muon: '谱归一化拉平奇异值，同等 Loss 可省 25%~40% Token',
        },
        winnerIds: ['muon'],
      },
      {
        key: 'distributed',
        label: '分布式切分适配',
        values: {
          sgd: '原生无缝适配 ZeRO / FSDP / Megatron',
          adamw: '全框架开箱即用，8-bit/4-bit 量化生态完备',
          muon: '需按完整 2D 矩阵聚合后再做 NS，配合 Moonlight/FSDP2 分片调度',
        },
        winnerIds: ['adamw'],
      },
      {
        key: 'stack',
        label: '2026 生产落地配方',
        values: {
          sgd: 'PyTorch 原生（多用于视觉与小模型）',
          adamw: 'PyTorch / DeepSpeed / Megatron 通用基座',
          muon: 'Kimi K2 / Moonlight 配方：Hidden 2D 用 Muon + 其余层用 AdamW',
        },
        winnerIds: ['muon', 'adamw'],
      },
    ],
  },
  {
    id: 'rl-post-training',
    title: '强化学习后训练范式',
    shortTitle: 'RL 后训练',
    category: '对齐与推理强化',
    tagline: 'PPO（Actor-Critic）vs DPO（离线偏好）vs GRPO（组内相对优势）',
    verdict:
      '有确定性验证器（代码单测/数学判题/工具回执）首选 GRPO 及其变体（省掉 Critic 50% 显存并激发长思维链）；仅有静态偏好标注数据用 DPO 快速冷启；极复杂开放域密集步级奖赏保留 PPO。',
    searchKeywords: ['GRPO', 'PPO', 'DPO', '强化学习', '后训练', 'RLHF', 'RLVR'],
    labPresetId: 'grpo',
    contenders: [
      {
        id: 'ppo',
        name: 'PPO (Actor-Critic)',
        shortName: 'PPO',
        badge: '经典在线底座',
        color: '#0ea5e9',
        positioning: '四模型在线强化学习（Actor/Critic/Ref/RM），通过 GAE 与 Clip 比率提供稳健优势估计。',
        bestFor: '开放域主观偏好对齐、需要密集 Token/Step 级价值函数指导的任务。',
        avoidWhen: '显存预算紧张或已有高置信可验证规则奖励（数学/代码）时。',
        radar: { convergence: 84, memory: 42, simplicity: 48, scalability: 78, maturity: 94 },
      },
      {
        id: 'dpo',
        name: 'DPO (离线偏好优化)',
        shortName: 'DPO',
        badge: '极简离线对齐',
        color: '#8b5cf6',
        positioning: '闭式消去奖励模型，直接在 (chosen, rejected) 离线偏好对上做似然比分类损失。',
        bestFor: '风格对齐、对话安全微调、中小团队快速迭代无在线采样基础设施。',
        avoidWhen: '推理链探索（CoT 自我纠错）、分布外泛化易发生奖励坍塌的场景。',
        radar: { convergence: 72, memory: 82, simplicity: 95, scalability: 68, maturity: 92 },
      },
      {
        id: 'grpo',
        name: 'GRPO (组内相对优势)',
        shortName: 'GRPO',
        badge: '推理模型标配',
        color: '#10b981',
        positioning: '彻底移除 Critic 模型，对同一 Prompt 采样 G 条轨迹，以组内标准化回报直接估算优势。',
        bestFor: 'RLVR（数学/编程/逻辑/Agent 沙盒验证），激发长推理与自我反思涌现。',
        avoidWhen: '单次 Rollout 耗时极长且 G 过小（<4）导致组内奖励方差过大或全 0/全 1。',
        radar: { convergence: 95, memory: 88, simplicity: 80, scalability: 96, maturity: 86 },
      },
    ],
    dimensions: [
      {
        key: 'models',
        label: '常驻模型数量与显存',
        values: {
          ppo: '4 模型（Actor + Critic + Ref + RM），显存占用最高',
          dpo: '2 模型（Policy + Ref），纯离线无需在线推理引擎',
          grpo: '2 模型（Actor + Ref，去掉 Critic 省 ~50% 训练显存）',
        },
        winnerIds: ['grpo', 'dpo'],
      },
      {
        key: 'advantage',
        label: '优势函数估算方式',
        values: {
          ppo: '独立 Critic 网络预测 V(s) + GAE 广义优势估计',
          dpo: '无显式优势，隐式奖励 r = β log(π/π_ref) 对比损失',
          grpo: '组内归一化 Aᵢ = (rᵢ − mean(r)) / (std(r) + ε)',
        },
        winnerIds: ['grpo'],
      },
      {
        key: 'exploration',
        label: '在线探索与推理涌现',
        values: {
          ppo: '强（在线采样，但受 Critic 冷启偏差与 RM Hacking 制约）',
          dpo: '弱（纯离线静态分布，难以涌现新解题路径）',
          grpo: '极强（配合可验证奖励持续放大高分 CoT 策略）',
        },
        winnerIds: ['grpo'],
      },
      {
        key: 'bottleneck',
        label: '系统吞吐核心瓶颈',
        values: {
          ppo: 'Critic 同步训练 + 多模型权重卸载调度复杂',
          dpo: '数据构建质量与离线偏好对覆盖度',
          grpo: '长尾 Rollout 推理生成耗时（高度依赖 vLLM/SGLang 异步采样）',
        },
        winnerIds: ['dpo'],
      },
      {
        key: 'stability',
        label: '长度偏置与坍塌风险',
        values: {
          ppo: '需精调 Clip ε、Value Loss 系数与 KL 惩罚',
          dpo: '易过拟合离线集，出现 Chosen/Rejected 概率双降',
          grpo: '需配合 Dr.GRPO / DAPO 消除组内全对全错梯度消失与长度偏置',
        },
        winnerIds: ['ppo', 'grpo'],
      },
      {
        key: 'ecosystem',
        label: '2026 主流工程框架',
        values: {
          ppo: 'OpenRLHF / veRL / NeMo-Aligner',
          dpo: 'TRL / LLaMA-Factory / Axolotl',
          grpo: 'DeepSeek-R1 范式 / veRL / OpenRLHF / TRL GRPOTrainer',
        },
        winnerIds: ['grpo'],
      },
    ],
  },
  {
    id: 'attention-kv',
    title: '注意力与 KV-Cache 压缩',
    shortTitle: '注意力/KV',
    category: '模型架构与内核',
    tagline: 'FlashAttention-2/3 vs GQA/MQA vs DeepSeek MLA（低秩联合压缩）',
    verdict:
      '三者并非完全互斥：FlashAttention-2/3 解决训练与 Prefill 的 SRAM/HBM IO 墙；GQA 是当前主流开源模型最稳的架构级压缩；DeepSeek MLA 通过低秩隐向量 + 矩阵吸收将长文本 KV-Cache 再压 93%+，是超长上下文高并发推理天花板。',
    searchKeywords: ['MLA', 'FlashAttention', 'GQA', 'KV-Cache', '注意力', 'RoPE'],
    labPresetId: 'flashattention',
    contenders: [
      {
        id: 'flashattn',
        name: 'FlashAttention-2/3',
        shortName: 'FlashAttn',
        badge: '算子级 IO 革命',
        color: '#0ea5e9',
        positioning: '精确注意力分块计算与 Online-Softmax，消除 O(N²) HBM 中间矩阵读写，零精度损失。',
        bestFor: '所有 Transformer 训练与 Prefill 阶段，与任意 KV 压缩结构正交叠加。',
        avoidWhen: '单靠它无法缩小 Decode 阶段显存常驻的 KV-Cache 容量。',
        radar: { convergence: 96, memory: 76, simplicity: 78, scalability: 90, maturity: 99 },
      },
      {
        id: 'gqa',
        name: 'GQA / MQA',
        shortName: 'GQA/MQA',
        badge: '开源架构主流',
        color: '#8b5cf6',
        positioning: '多个 Query 头共享同一组 Key/Value 投影头（如 64Q:8KV），线性削减 4×~8× KV 体积。',
        bestFor: '通用大模型架构选型，硬件内核、TP 张量并行与主流引擎 100% 原生支持。',
        avoidWhen: '超长 128K+ 上下文高并发下 8× 压缩仍捉襟见肘，且继续减头数会损精度。',
        radar: { convergence: 84, memory: 82, simplicity: 94, scalability: 84, maturity: 98 },
      },
      {
        id: 'mla',
        name: 'DeepSeek MLA',
        shortName: 'DeepSeek MLA',
        badge: '极致低秩压缩',
        color: '#10b981',
        positioning: '将 K/V 联合下投影到低维潜在向量 c_KV，仅缓存 c_KV + 解耦 RoPE，推理期矩阵吸收省解压开销。',
        bestFor: '超长上下文（128K+）+ 超高并发 Decode 集群，实现精度超 MHA 且显存低于 MQA。',
        avoidWhen: '极小模型或需复用旧版不支持矩阵吸收融合算子的私有推理内核。',
        radar: { convergence: 94, memory: 99, simplicity: 62, scalability: 98, maturity: 84 },
      },
    ],
    dimensions: [
      {
        key: 'level',
        label: '优化层级',
        values: {
          flashattn: 'GPU 内核/算子层（Tiling + Warp 流水 + FP8 异步）',
          gqa: '模型架构层（减少 KV Head 数量）',
          mla: '模型架构 + 推理代数融合层（低秩压缩 + 权重矩阵吸收）',
        },
        winnerIds: ['mla'],
      },
      {
        key: 'kv_ratio',
        label: '相对 MHA 的 KV-Cache 体积',
        values: {
          flashattn: '100%（不改变 KV-Cache 存储体积，优化计算中间态）',
          gqa: '12.5% ~ 25%（典型 8:1 或 4:1 分组比）',
          mla: '约 5% ~ 7%（仅存 d_c=512 + d_R=64，压缩超 93%）',
        },
        winnerIds: ['mla'],
      },
      {
        key: 'accuracy',
        label: '表达能力与精度表现',
        values: {
          flashattn: '严格数学等价（零近似，Online-Softmax 防溢出）',
          gqa: '略低于满血 MHA，极少 KV 头（MQA）时多步推理掉点',
          mla: '多头升维矩阵保留高秩表达，实测性能优于标准 MHA',
        },
        winnerIds: ['flashattn', 'mla'],
      },
      {
        key: 'rope',
        label: '位置编码（RoPE）兼容',
        values: {
          flashattn: '完全透明，兼容任意 RoPE / ALiBi',
          gqa: '原生兼容标准 RoPE，零改动',
          mla: '需引入 Decoupled RoPE（额外少量 k_R 维度）以维持矩阵吸收',
        },
        winnerIds: ['gqa', 'flashattn'],
      },
      {
        key: 'decode_arith',
        label: 'Decode 算术强度（Roofline）',
        values: {
          flashattn: 'FlashDecoding 并行切分 KV，仍受 HBM 带宽约束',
          gqa: '显著降低访存字节，提升 Batch 上限 4~8×',
          mla: '吸收后从 Memory-Bound 推向 Compute-Bound，大 Batch 吞吐翻倍',
        },
        winnerIds: ['mla'],
      },
      {
        key: 'adoption',
        label: '代表模型与算子生态',
        values: {
          flashattn: '几乎全部主流大模型（FA3 深度压榨 Hopper TMA/WGMMA）',
          gqa: 'Llama 3 / Qwen 2.5-3 / Mistral 全系列',
          mla: 'DeepSeek-V2/V3/R1 系列 + FlashMLA / SGLang / vLLM 原生支持',
        },
        winnerIds: ['flashattn', 'gqa', 'mla'],
      },
    ],
  },
  {
    id: 'enterprise-retrieval',
    title: '企业级检索引擎选型',
    shortTitle: '检索引擎',
    category: 'RAG 与知识检索',
    tagline: '稠密向量 RAG vs GraphRAG vs Agentic-SAG2（零向量 BM25 超图多跳）',
    verdict:
      '中小体量文档与强精确术语/代码/数字检索场景，Agentic-SAG2 零向量超图方案以零 Embedding 成本、单 SQLite 文件 <5ms 延迟和可审计多跳桥接吊打传统向量库；跨语种模糊语义泛化保留稠密向量混合；超大型离线全局摘要报告采用 GraphRAG。',
    searchKeywords: ['SAG2', 'RAG', 'GraphRAG', 'BM25', 'FTS5', '检索', '向量'],
    labPresetId: 'sag2',
    contenders: [
      {
        id: 'dense-rag',
        name: '稠密向量 RAG',
        shortName: '稠密向量 RAG',
        badge: '通用语义基线',
        color: '#0ea5e9',
        positioning: 'Embedding 模型切块向量化 + HNSW 近似近邻召回，擅长同义改写与跨语种语义匹配。',
        bestFor: '口语化客服问答、跨语言语义召回、海量非结构化语料初筛。',
        avoidWhen: '精确错误码/公式/版本号检索、多跳关联推理、低预算禁用外置向量库场景。',
        radar: { convergence: 76, memory: 60, simplicity: 84, scalability: 86, maturity: 96 },
      },
      {
        id: 'graphrag',
        name: 'GraphRAG',
        shortName: 'GraphRAG',
        badge: '全局实体摘要',
        color: '#8b5cf6',
        positioning: '离线用 LLM 抽实体关系三元组并做 Leiden 社区聚类与分层摘要，擅长宏观全局汇总。',
        bestFor: '法律/情报/年报等静态文档集的宏观跨篇综述与全局主题归纳。',
        avoidWhen: '高频增量更新语料（建索引 Token 费极高）、毫秒级实时在线检索。',
        radar: { convergence: 82, memory: 52, simplicity: 45, scalability: 72, maturity: 74 },
      },
      {
        id: 'sag2',
        name: 'Agentic-SAG2 (零向量超图)',
        shortName: 'Agentic-SAG2',
        badge: 'DevLog 生产实证',
        color: '#10b981',
        positioning: '基于 SQLite FTS5 BM25 + 共现词超图桥接 + 轻量决策器多跳检索，零向量库零 Embedding 成本。',
        bestFor: '技术文档库、博客/Wiki、代码与论文知识库，追求物理只读隔离与毫秒级精准溯源。',
        avoidWhen: '完全无词面重叠且不做查询改写的纯跨语种抽象隐喻检索。',
        radar: { convergence: 94, memory: 98, simplicity: 88, scalability: 90, maturity: 84 },
      },
    ],
    dimensions: [
      {
        key: 'index_cost',
        label: '建索引与增量更新成本',
        values: {
          'dense-rag': '中（需跑 Embedding API/GPU，改模型需全量重算）',
          graphrag: '极高（每文档多次 LLM 抽取 + 社区摘要，更新昂贵）',
          sag2: '极低（纯本地分词 + FTS5 增量写入，单篇 <10ms 零 API 费）',
        },
        winnerIds: ['sag2'],
      },
      {
        key: 'latency',
        label: '在线检索 P95 延迟',
        values: {
          'dense-rag': '30~120ms（含 Query Embedding 往返 + HNSW）',
          graphrag: '1.5~8s（多级社区 Map-Reduce 推理）',
          sag2: '2~15ms（纯内存/只读 SQLite FTS5，多跳总耗时极低）',
        },
        winnerIds: ['sag2'],
      },
      {
        key: 'exact_vs_semantic',
        label: '专有名词与多跳推理',
        values: {
          'dense-rag': '语义泛化好，但易漏精确型号/公式，单跳为主',
          graphrag: '全局脉络强，但细粒度原文精准定位弱且易失真',
          sag2: '精确词面 100% 命中 + 超图桥接词实现可控 2~3 跳推理',
        },
        winnerIds: ['sag2'],
      },
      {
        key: 'infra',
        label: '运维依赖与安全隔离',
        values: {
          'dense-rag': '需维护 Milvus/Qdrant/pgvector 及 Embedding 服务',
          graphrag: '需图数据库 + 离线调度流水线 + 高额 Token 预算',
          sag2: '单文件 sag2_corpus.db（DELETE 模式 + :ro 物理只读挂载）',
        },
        winnerIds: ['sag2'],
      },
      {
        key: 'auditability',
        label: '可解释性与引用溯源',
        values: {
          'dense-rag': '余弦相似度黑盒，难以解释为何漏召回',
          graphrag: '经过多层 LLM 改写摘要，易引入二次幻觉',
          sag2: 'BM25 命中词、桥接词与原始段落路径 100% 可审计',
        },
        winnerIds: ['sag2'],
      },
      {
        key: 'best_combo',
        label: '2026 最佳实践组合',
        values: {
          'dense-rag': 'BM25 + Dense + Cross-Encoder Rerank 三段式',
          graphrag: '离线静态知识年鉴 + 定期批处理更新',
          sag2: 'FTS5 BM25 + 超图多跳 + 轻量决策模型（本博客双端 AI 现役）',
        },
        winnerIds: ['sag2', 'dense-rag'],
      },
    ],
  },
  {
    id: 'inference-scheduling',
    title: '高并发推理调度架构',
    shortTitle: '推理调度',
    category: 'AI 基础设施',
    tagline: 'Continuous Batching vs Chunked Prefill（切片插队）vs PD 分离架构',
    verdict:
      '单节点部署必开 Continuous Batching + Chunked Prefill，可立即把长 Prompt 引起的 Decode P99 抖动压降 60%+；当并发规模达到多机集群且严格受限于 TTFT + TPOT 双 SLA 时，升级为 Prefill-Decode 物理分离架构。',
    searchKeywords: ['vLLM', 'SGLang', 'Chunked Prefill', 'PD分离', '推理', 'TTFT', 'TPOT'],
    labPresetId: 'chunked-prefill',
    contenders: [
      {
        id: 'cont-batch',
        name: 'Continuous Batching',
        shortName: '连续批处理',
        badge: '迭代级调度基石',
        color: '#0ea5e9',
        positioning: '在每个 Decode Token 步动态接纳新请求并释放已完成序列，配合 PagedAttention 消除静态填充浪费。',
        bestFor: '所有在线 LLM 推理服务的最低门槛配置，短 Prompt 常规问答极高效。',
        avoidWhen: '混合 8K~64K 超长输入时，整段 Prefill 会阻塞同批所有 Decode 产生严重卡顿。',
        radar: { convergence: 78, memory: 86, simplicity: 92, scalability: 76, maturity: 99 },
      },
      {
        id: 'chunked-prefill',
        name: 'Chunked Prefill (切片插队)',
        shortName: 'Chunked Prefill',
        badge: '单机 SLA 利器',
        color: '#8b5cf6',
        positioning: '将长 Prompt 切分为固定 Token 预算切片，与活跃 Decode 请求同批混合计算，平滑算力峰值。',
        bestFor: '单机/中小集群混合长短文本服务，无需额外互联硬件即可大幅压缩 P99 ITL 抖动。',
        avoidWhen: '极端高并发下 Prefill 与 Decode 仍共享同卡带宽，无法独立扩缩两种算力池。',
        radar: { convergence: 88, memory: 88, simplicity: 84, scalability: 86, maturity: 95 },
      },
      {
        id: 'pd-disagg',
        name: 'PD 分离架构 (Prefill/Decode)',
        shortName: 'PD 分离',
        badge: '超大规模终极解',
        color: '#10b981',
        positioning: '将算力密集的 Prefill 与访存密集的 Decode 拆至异构/独立节点池，经 RDMA/NVLink 传输 KV-Cache。',
        bestFor: '大规模生产推理集群（百卡以上）、严苛双 SLA（低 TTFT + 极稳 TPOT）与异构卡混部。',
        avoidWhen: '单机或无高速 RDMA/IB 网络环境，KV 跨机传输延迟反而超过计算收益。',
        radar: { convergence: 96, memory: 90, simplicity: 54, scalability: 99, maturity: 84 },
      },
    ],
    dimensions: [
      {
        key: 'interference',
        label: 'Prefill-Decode 干扰隔离',
        values: {
          'cont-batch': '无隔离，长 Prefill 直接冻结同卡 Decode（产生 200ms+ 尖刺）',
          'chunked-prefill': '时间片级软隔离，将单步延迟锁在 Token Budget 内',
          'pd-disagg': '物理硬件级彻底隔离，TTFT 与 TPOT 互不干扰',
        },
        winnerIds: ['pd-disagg'],
      },
      {
        key: 'goodput',
        label: 'SLA 有效吞吐（Goodput）',
        values: {
          'cont-batch': '短文本高，长文本混部时 P99 违约率骤增',
          'chunked-prefill': '单机 Goodput 提升 1.4~2.0×，计算/访存混排提效',
          'pd-disagg': '集群 Goodput 最高，可按流量比动态伸缩 P:D 节点配比',
        },
        winnerIds: ['pd-disagg', 'chunked-prefill'],
      },
      {
        key: 'network',
        label: '网络与互联要求',
        values: {
          'cont-batch': '无跨机 KV 传输需求，单卡/单机即用',
          'chunked-prefill': '无跨机 KV 传输需求，单机开箱即用',
          'pd-disagg': '强依赖 RDMA/InfiniBand/RoCEv2（配合 Mooncake/NIXL 零拷贝）',
        },
        winnerIds: ['cont-batch', 'chunked-prefill'],
      },
      {
        key: 'hardware',
        label: '异构硬件亲和度',
        values: {
          'cont-batch': '同构单池，算力与显存带宽利用率顾此失彼',
          'chunked-prefill': '通过混合 Batch 提高同构 GPU 张量核利用率',
          'pd-disagg': '极佳（高 FLOPs 卡跑 Prefill，大带宽/大显存卡跑 Decode）',
        },
        winnerIds: ['pd-disagg'],
      },
      {
        key: 'complexity',
        label: '调度与运维复杂度',
        values: {
          'cont-batch': '低（引擎默认能力）',
          'chunked-prefill': '中低（仅需调优 max_num_batched_tokens）',
          'pd-disagg': '高（需全局路由、KV 传输容错、P/D 弹性配比与背压控制）',
        },
        winnerIds: ['cont-batch'],
      },
      {
        key: 'engines',
        label: '2026 主流实现栈',
        values: {
          'cont-batch': 'vLLM / SGLang / TensorRT-LLM 默认基座',
          'chunked-prefill': 'vLLM V1（默认开启）/ SGLang / Sarathi-Serve',
          'pd-disagg': 'Mooncake / DistServe / SGLang PD / NVIDIA Dynamo',
        },
        winnerIds: ['chunked-prefill', 'pd-disagg'],
      },
    ],
  },
  {
    id: 'embodied-policy',
    title: '具身智能策略架构',
    shortTitle: '具身策略',
    category: '具身智能与机器人',
    tagline: 'ACT（Action Chunking）vs Diffusion Policy vs VLA（视觉-语言-动作大模型）',
    verdict:
      '固定工位精细双臂操作（50 条示教即上手）首选 ACT；存在多模态绕障/多解轨迹的灵巧操作选 Diffusion Policy；需要跨任务自然语言泛化与常识推理则必须上 VLA（并配合 Flow Matching 动作头兼顾高频控制）。',
    searchKeywords: ['具身智能', 'VLA', 'ACT', 'Diffusion Policy', '机器人', '控制', '世界模型'],
    labPresetId: 'gridworld-rl',
    contenders: [
      {
        id: 'act',
        name: 'ACT (Action Chunking)',
        shortName: 'ACT',
        badge: '少样本双臂之王',
        color: '#0ea5e9',
        positioning: 'CVAE + Transformer 一次预测未来 k 步动作块并做时间集成，极大幅度缓解复合误差。',
        bestFor: 'ALOHA 等双臂精细桌面操作、仅有 50~100 条遥操作示教的快速验证。',
        avoidWhen: '同一状态存在多种互斥绕行路径（均值回归易撞障碍）或需语言开放指令泛化。',
        radar: { convergence: 88, memory: 96, simplicity: 94, scalability: 62, maturity: 92 },
      },
      {
        id: 'diffusion-policy',
        name: 'Diffusion Policy',
        shortName: 'Diffusion Policy',
        badge: '多峰分布利器',
        color: '#8b5cf6',
        positioning: '将机器人动作序列建模为条件去噪扩散过程，天然表达多峰动作分布与高维连续控制。',
        bestFor: '推箱子/绕障/抓取姿态多解任务、对轨迹平滑度与多峰表达要求高的灵巧手操作。',
        avoidWhen: '百 Hz 超低延迟实时控制若不加 DDIM/Consistency/Flow 蒸馏会受去噪步数拖累。',
        radar: { convergence: 86, memory: 84, simplicity: 78, scalability: 76, maturity: 90 },
      },
      {
        id: 'vla',
        name: 'VLA (视觉-语言-动作大模型)',
        shortName: 'VLA',
        badge: '通用具身底座',
        color: '#10b981',
        positioning: '复用预训练 VLM 语义理解与世界常识，末端接离散 Action Token 或 Flow Matching 连续动作专家。',
        bestFor: '跨物体/跨场景自然语言泛化、长程多步骤开放指令与跨本体数据共训。',
        avoidWhen: '纯边缘低算力单片机部署或无大规模多任务数据仅做单一固定工位动作。',
        radar: { convergence: 82, memory: 48, simplicity: 56, scalability: 98, maturity: 76 },
      },
    ],
    dimensions: [
      {
        key: 'multimodal_action',
        label: '多峰动作分布建模',
        values: {
          act: '中（依赖 CVAE 隐变量 z，极端双峰仍可能发生平均化）',
          'diffusion-policy': '极强（原生采样多峰连续轨迹分布，不平均撞墙）',
          vla: '强（π0 / GR00T 等采用 VLM + Flow Matching 动作专家）',
        },
        winnerIds: ['diffusion-policy', 'vla'],
      },
      {
        key: 'data_efficiency',
        label: '示教数据需求',
        values: {
          act: '极低（单任务 50 条高质量示教即可达高成功率）',
          'diffusion-policy': '低~中（通常 100~300 条覆盖多峰分支）',
          vla: '高（预训练需十万~百万条跨本体轨迹，微调需百条级）',
        },
        winnerIds: ['act'],
      },
      {
        key: 'control_freq',
        label: '闭环推理频率（延迟）',
        values: {
          act: '极快（单次前向 <10ms，轻松跑满 50Hz 闭环）',
          'diffusion-policy': '中（10~16 步 DDIM 约 25~60ms，配合 Chunking 补足）',
          vla: '慢~中（3B~7B VLM 约 5~15Hz，常配异步快慢双系统）',
        },
        winnerIds: ['act'],
      },
      {
        key: 'generalization',
        label: '语言指令与零样本泛化',
        values: {
          act: '弱（单任务专用策略，换物体/光照需重采）',
          'diffusion-policy': '弱~中（视觉扰动鲁棒，但缺开放语义泛化）',
          vla: '极强（继承 VLM 语义常识，理解未见物体与组合指令）',
        },
        winnerIds: ['vla'],
      },
      {
        key: 'compute',
        label: '部署硬件门槛',
        values: {
          act: '极低（~80M 参数，消费级 GPU/Jetson 轻松实时）',
          'diffusion-policy': '低（~100M~300M，单张 RTX 4060/Orin 即可）',
          vla: '高（3B~7B+，需 Orin AGX / 桌面级 RTX 4090 或云边协同）',
        },
        winnerIds: ['act'],
      },
      {
        key: 'representatives',
        label: '2026 代表开源/工业路线',
        values: {
          act: 'ALOHA / LeRobot ACT 标准实现',
          'diffusion-policy': 'Diffusion Policy / DP3 (3D 点云) / LeRobot',
          vla: 'OpenVLA / π0 (Flow Matching) / Isaac GR00T / Helix 双系统',
        },
        winnerIds: ['vla'],
      },
    ],
  },
];

export function isComparePresetId(value: string | null | undefined): value is ComparePresetId {
  if (!value) return false;
  return COMPARE_PRESETS.some((p) => p.id === value);
}

export function getComparePreset(id: string | null | undefined): ComparePreset {
  const found = COMPARE_PRESETS.find((p) => p.id === id);
  return found ?? COMPARE_PRESETS[0];
}

/**
 * 解析 URL `?ids=a:142,a:141,h:1364`（严格白名单校验、去重、最多 4 项）
 */
export function parseCompareIdsParam(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const token of raw.split(',')) {
    const cleaned = token.trim().toLowerCase();
    if (!/^[ah]:[1-9]\d*$/.test(cleaned)) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= 4) break;
  }
  return out;
}

export function serializeCompareIdsParam(ids: ReadonlyArray<string>): string {
  return parseCompareIdsParam(ids.join(',')).join(',');
}

export interface RadarPoint {
  x: number;
  y: number;
  angle: number;
  value: number;
}

/**
 * 确定性 SVG 雷达多边形几何点计算（0-100 映射到半径，无 NaN/Infinity）
 */
export function computeRadarPolygonPoints(
  values: ReadonlyArray<number>,
  cx: number,
  cy: number,
  maxRadius: number,
): RadarPoint[] {
  const count = values.length;
  if (count < 3) return [];
  return values.map((rawVal, idx) => {
    const clamped = Number.isFinite(rawVal) ? Math.max(0, Math.min(100, rawVal)) : 0;
    const angle = -Math.PI / 2 + (idx * Math.PI * 2) / count;
    const r = (clamped / 100) * maxRadius;
    return {
      x: Number((cx + Math.cos(angle) * r).toFixed(2)),
      y: Number((cy + Math.sin(angle) * r).toFixed(2)),
      angle,
      value: clamped,
    };
  });
}

export function pointsToSvgString(points: ReadonlyArray<{ x: number; y: number }>): string {
  return points.map((p) => `${p.x},${p.y}`).join(' ');
}

function escapeMdCell(raw: string): string {
  return String(raw || '')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ')
    .trim();
}

/**
 * 一键导出预设架构对决为干净的 GitHub-Flavored Markdown 选型对比表
 */
export function exportPresetToMarkdown(preset: ComparePreset): string {
  const headers = ['对比维度', ...preset.contenders.map((c) => c.name)];
  const sep = headers.map(() => '---');

  const rows: string[][] = [
    ['核心定位', ...preset.contenders.map((c) => c.positioning)],
    ['最佳适用场景', ...preset.contenders.map((c) => c.bestFor)],
    ['慎用边界', ...preset.contenders.map((c) => c.avoidWhen)],
    ...preset.dimensions.map((d) => [
      d.label,
      ...preset.contenders.map((c) => d.values[c.id] || '—'),
    ]),
  ];

  const radarHeaders = ['能力维度', ...preset.contenders.map((c) => c.shortName)];
  const radarRows = RADAR_AXES.map((axis) => [
    axis.label,
    ...preset.contenders.map((c) => `${c.radar[axis.key]}/100`),
  ]);

  const lines: string[] = [
    `# ${preset.title}（${preset.tagline}）`,
    '',
    `> **架构选型裁决**：${preset.verdict}`,
    '',
    '## 工程维度横向对比',
    '',
    `| ${headers.map(escapeMdCell).join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(escapeMdCell).join(' | ')} |`),
    '',
    '## 五维能力雷达评分',
    '',
    `| ${radarHeaders.map(escapeMdCell).join(' | ')} |`,
    `| ${radarHeaders.map(() => '---').join(' | ')} |`,
    ...radarRows.map((r) => `| ${r.map(escapeMdCell).join(' | ')} |`),
    '',
    `---`,
    `*导出自 DevLog 架构与论文横向对决引擎（/compare?preset=${preset.id}）*`,
  ];

  return lines.join('\n');
}

/**
 * 一键导出站内文章自由 PK 矩阵为 Markdown 对比表
 */
export function exportMatrixToMarkdown(
  items: ReadonlyArray<CompareMatrixItem>,
  comparison?: CompareMatrixComparison,
): string {
  if (items.length === 0) return '';
  const headers = ['对比维度', ...items.map((it) => `${it.title} (${it.uid})`)];
  const sep = headers.map(() => '---');

  const formatCodeLangs = (langs: Record<string, number>) => {
    const entries = Object.entries(langs);
    if (entries.length === 0) return '无代码块';
    return entries.map(([k, v]) => `${k}×${v}`).join(' / ');
  };

  const rows: string[][] = [
    ['分类与类型', ...items.map((it) => `${it.category} · ${it.kind === 'article' ? '原创' : it.kind === 'curriculum' ? '教学专栏' : 'AI 热点'}`)],
    ['核心定位/摘要', ...items.map((it) => it.summary || '—')],
    [
      '30s 核心结论',
      ...items.map((it) =>
        it.key_conclusions.length > 0
          ? it.key_conclusions.slice(0, 3).map((p, i) => `${i + 1}. ${p}`).join('；')
          : '—',
      ),
    ],
    [
      '公式与代码信号',
      ...items.map(
        (it) =>
          `公式 ${it.signals.formula_count} · 代码 ${it.signals.code_block_count}（${formatCodeLangs(it.signals.code_languages)}） · 表格 ${it.signals.table_count} · Mermaid ${it.signals.mermaid_count}`,
      ),
    ],
    [
      '阅读体量与密度',
      ...items.map(
        (it) =>
          `${it.metrics.char_count} 字 / 约 ${it.metrics.read_time_minutes} 分钟 · 密度 ${it.metrics.info_density_score}/100${it.metrics.review_score ? ` · 审稿 ${it.metrics.review_score}分` : ''}`,
      ),
    ],
    ['技术标签', ...items.map((it) => (it.tags.length > 0 ? it.tags.join(', ') : '—'))],
    [
      '一手参考信源',
      ...items.map((it) =>
        it.references.length > 0
          ? it.references.slice(0, 3).map((r) => `[${r.domain}](${r.url})`).join('、')
          : '站内原创推演',
      ),
    ],
  ];

  const idsParam = serializeCompareIdsParam(items.map((i) => i.uid));
  const lines: string[] = [
    `# 站内文章横向 PK 矩阵（${items.length} 篇）`,
    '',
    ...(comparison && comparison.shared_tags.length > 0
      ? [`> **共同技术交集标签**：${comparison.shared_tags.join(' / ')}`, '']
      : []),
    `| ${headers.map(escapeMdCell).join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(escapeMdCell).join(' | ')} |`),
    '',
    '---',
    `*导出自 DevLog 架构与论文横向对决引擎（/compare?ids=${idsParam}）*`,
  ];

  return lines.join('\n');
}

/**
 * 构造发送给小魄罗（poro-ask）的深度架构裁决 Prompt
 */
export function buildPoroVerdictPrompt(
  mode: 'preset' | 'matrix',
  payload: { preset?: ComparePreset; items?: ReadonlyArray<CompareMatrixItem> },
): string {
  if (mode === 'preset' && payload.preset) {
    const names = payload.preset.contenders.map((c) => c.name).join(' vs ');
    return (
      `请作为资深 AI 系统架构师，针对「${payload.preset.title}」中的 ${names} 给出生产级选型边界裁决：\n` +
      `1. 在什么具体约束（算力/显存/数据规模/延迟 SLA）下必须切换路线？\n` +
      `2. 结合本站已有深度文章，指出最容易踩坑的 2 个工程细节；\n` +
      `3. 给出 2026 年中小团队与大规模集群两套推荐落地组合。`
    );
  }

  const items = payload.items || [];
  const listText = items
    .map((it, idx) => `${idx + 1}. 《${it.title}》（${it.uid}，${it.category}）`)
    .join('\n');
  return (
    `请结合站内语料，横向对比以下 ${items.length} 篇文章/技术路线的核心分歧、适用边界与阅读先后顺序：\n` +
    `${listText}\n` +
    `请用对比视角总结：它们的共同前提是什么、核心权衡点在哪里、生产落地应该如何取舍？`
  );
}
