/**
 * 2026 AI 技术雷达与范式演进编年史（/radar）核心数据、极坐标几何与纯函数工具
 *
 * 100% 零外部依赖纯 TypeScript：
 * - 四大象限 × 四环（ADOPT / TRIAL / ASSESS / HOLD）共 36 个核心技术点（Blips，每象限 9 项）
 * - 五大核心范式演进脉络（Paradigm Evolution River）
 * - 确定性防重叠极坐标分布算法 + 单象限平滑缩放 viewBox 计算 + poro-ask 提示词构造
 */

import type { ComparePresetId } from './comparePresets';
import type { LabPresetId } from './labPresets';

export type RadarQuadrantId = 'architecture' | 'inference' | 'alignment' | 'agents';
export type RadarRingId = 'adopt' | 'trial' | 'assess' | 'hold';
export type RadarBlipStatus = 'stable' | 'new' | 'moved-in' | 'moved-out';
export type RadarViewMode = 'radar' | 'river';

export interface RadarQuadrantSpec {
  id: RadarQuadrantId;
  title: string;
  shortTitle: string;
  english: string;
  description: string;
  color: string;
  lightBg: string;
  /** SVG 极坐标角度区间（度，0° 向右，90° 向下，-90° 向上） */
  startDeg: number;
  endDeg: number;
  /** 四象限角落标签锚点（相对中心符号） */
  cornerX: -1 | 1;
  cornerY: -1 | 1;
}

export interface RadarRingSpec {
  id: RadarRingId;
  code: 'ADOPT' | 'TRIAL' | 'ASSESS' | 'HOLD';
  label: string;
  shortLabel: string;
  description: string;
  /** 占最大半径比例 [innerRatio, outerRatio] */
  innerRatio: number;
  outerRatio: number;
  color: string;
  badgeClass: string;
}

export interface RadarBlipStatic {
  id: string;
  index: number;
  name: string;
  shortName: string;
  quadrant: RadarQuadrantId;
  ring: RadarRingId;
  status: RadarBlipStatus;
  isNew?: boolean;
  oneLiner: string;
  coreGain: string;
  hiddenCost: string;
  verdict: string;
  tags: string[];
  searchQuery: string;
  comparePresetId?: ComparePresetId;
  labPresetId?: LabPresetId;
}

export interface RadarLinkedArticle {
  id: number;
  title: string;
  url: string;
  category: string;
  view_count: number;
  published_at?: string | null;
}

export interface RadarLinkedHotspot {
  id: number;
  title: string;
  url: string;
  category: string;
  topic_tag?: string | null;
  series_title?: string | null;
  review_score?: number | null;
  heat_score?: number | null;
  topic_date?: string | null;
}

export interface RadarBlipLiveEvidence {
  id: string;
  quadrant: RadarQuadrantId;
  ring: RadarRingId;
  matched_article_count: number;
  matched_hotspot_count: number;
  total_evidence_count: number;
  recent_30d_count: number;
  prev_30d_count: number;
  momentum_pct?: number | null;
  avg_review_score?: number | null;
  top_articles: RadarLinkedArticle[];
  top_hotspots: RadarLinkedHotspot[];
}

export interface RadarMilestoneLink {
  kind: 'article' | 'hotspot';
  id: number;
  title: string;
  url: string;
  badge: string;
  review_score?: number | null;
}

export interface MonthlyTrendPoint {
  month: string;
  total: number;
  architecture: number;
  inference: number;
  alignment: number;
  agents: number;
  articles: number;
  hotspots: number;
  avg_review_score?: number | null;
}

export interface RadarQuadrantStat {
  doc_count: number;
  article_count: number;
  hotspot_count: number;
  recent_30d: number;
  blip_count: number;
  avg_review_score?: number | null;
}

export interface RadarOverviewPayload {
  summary: {
    total_blips: number;
    total_articles: number;
    total_hotspots: number;
    recent_30d_total: number;
    avg_review_score?: number | null;
    ring_counts: Record<RadarRingId, number>;
    quadrant_stats: Record<RadarQuadrantId, RadarQuadrantStat>;
  };
  blips: Record<string, RadarBlipLiveEvidence>;
  monthly_trends: MonthlyTrendPoint[];
  milestone_links: Record<string, RadarMilestoneLink[]>;
  top_tags: Array<{ name: string; count: number }>;
  generated_at: string;
}

export interface RadarBlipMerged extends RadarBlipStatic {
  live: RadarBlipLiveEvidence;
}

export interface BlipPosition {
  id: string;
  x: number;
  y: number;
  radius: number;
  angleDeg: number;
}

export interface EvolutionMilestone {
  id: string;
  year: string;
  title: string;
  subtitle: string;
  bottleneckSolved: string;
  breakthrough: string;
  keyMetric: string;
  searchQuery: string;
  relatedBlipId?: string;
}

export interface EvolutionTrack {
  id: string;
  title: string;
  shortTitle: string;
  quadrant: RadarQuadrantId;
  color: string;
  summary: string;
  comparePresetId?: ComparePresetId;
  labPresetId?: LabPresetId;
  milestones: EvolutionMilestone[];
}

// ============================================================================
// 四大技术象限与四环定义（ThoughtWorks 极坐标布局）
// Top-Left: architecture | Top-Right: inference
// Bottom-Left: alignment | Bottom-Right: agents
// ============================================================================

export const RADAR_QUADRANTS: ReadonlyArray<RadarQuadrantSpec> = [
  {
    id: 'architecture',
    title: '架构与基座模型',
    shortTitle: '架构与基座',
    english: 'Architecture & Foundation',
    description: '注意力内核、低秩压缩、稀疏专家、二阶/正交优化与长记忆主干',
    color: '#8b5cf6',
    lightBg: 'rgba(139, 92, 246, 0.08)',
    startDeg: -180,
    endDeg: -90,
    cornerX: -1,
    cornerY: -1,
  },
  {
    id: 'inference',
    title: '推理与系统基础设施',
    shortTitle: '推理与系统',
    english: 'Inference & Systems Infra',
    description: '高并发调度、PD 分离、KV 前缀复用、轻量级本地引擎与算子融合',
    color: '#0ea5e9',
    lightBg: 'rgba(14, 165, 233, 0.08)',
    startDeg: -90,
    endDeg: 0,
    cornerX: 1,
    cornerY: -1,
  },
  {
    id: 'alignment',
    title: '强化学习与后训练对齐',
    shortTitle: 'RL 与后训练',
    english: 'RL & Post-Training',
    description: '可验证奖励 RLVR、组内相对优势、过程验证与测试时计算扩展',
    color: '#10b981',
    lightBg: 'rgba(16, 185, 129, 0.08)',
    startDeg: 90,
    endDeg: 180,
    cornerX: -1,
    cornerY: 1,
  },
  {
    id: 'agents',
    title: '智能体与具身多模态',
    shortTitle: '智能体与具身',
    english: 'Agents & Embodied AI',
    description: '只读工具协议、零向量超图检索、状态机 Harness、VLA 与世界模型',
    color: '#f59e0b',
    lightBg: 'rgba(245, 158, 11, 0.08)',
    startDeg: 0,
    endDeg: 90,
    cornerX: 1,
    cornerY: 1,
  },
];

export const RADAR_RINGS: ReadonlyArray<RadarRingSpec> = [
  {
    id: 'adopt',
    code: 'ADOPT',
    label: 'ADOPT 主力采纳',
    shortLabel: '主力采纳',
    description: '经过大规模生产验证，收益显著大于维护成本，默认首选方案。',
    innerRatio: 0.08,
    outerRatio: 0.36,
    color: '#10b981',
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/70',
  },
  {
    id: 'trial',
    code: 'TRIAL',
    label: 'TRIAL 工程试水',
    shortLabel: '工程试水',
    description: '已在标杆项目跑通闭环，建议在可控业务线灰度落地并沉淀指标。',
    innerRatio: 0.36,
    outerRatio: 0.62,
    color: '#0ea5e9',
    badgeClass:
      'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/70',
  },
  {
    id: 'assess',
    code: 'ASSESS',
    label: 'ASSESS 前沿跟进',
    shortLabel: '前沿跟进',
    description: '方向具备范式突破潜力但工具链尚在演进，适合原型验证与论文跟进。',
    innerRatio: 0.62,
    outerRatio: 0.84,
    color: '#8b5cf6',
    badgeClass:
      'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/70',
  },
  {
    id: 'hold',
    code: 'HOLD',
    label: 'HOLD 谨慎避坑',
    shortLabel: '谨慎避坑',
    description: '投入产出比失衡或存在架构反模式，新项目应规避并逐步迁移存量。',
    innerRatio: 0.84,
    outerRatio: 1.0,
    color: '#f43f5e',
    badgeClass:
      'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/70',
  },
];

export const QUADRANT_MAP: Record<RadarQuadrantId, RadarQuadrantSpec> = RADAR_QUADRANTS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<RadarQuadrantId, RadarQuadrantSpec>,
);

export const RING_MAP: Record<RadarRingId, RadarRingSpec> = RADAR_RINGS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<RadarRingId, RadarRingSpec>,
);

// ============================================================================
// 36 个核心技术雷达点（每象限严格 9 项，与后端 BLIP_SPECS 严格一一对应）
// ============================================================================

export const RADAR_BLIPS: ReadonlyArray<RadarBlipStatic> = [
  // ① 架构与基座模型 (1~9)
  {
    id: 'flash-attention',
    index: 1,
    name: 'FlashAttention-2/3',
    shortName: 'FlashAttention',
    quadrant: 'architecture',
    ring: 'adopt',
    status: 'stable',
    oneLiner: 'SRAM 分块计算与 Online-Softmax 消除 HBM 二次读写，现代 Transformer 训练与推理的物理基座。',
    coreGain: '显存从 O(N²) 降至 O(N)，长序列训练与 Prefill 速度提升 2x~4x，且保持数学精确无损。',
    hiddenCost: '对非标准 Attention Mask、变长自定义偏置或跨代 GPU 架构（Ampere/Hopper/Blackwell）需维护不同内核变体。',
    verdict: '所有训练与推理栈默认必选；优先通过 PyTorch SDPA / FlashInfer / FA3 稳定接口接入，避免重复手写 CUDA。',
    tags: ['FlashAttention', 'SRAM', 'Online-Softmax', 'Kernel'],
    searchQuery: 'FlashAttention',
    comparePresetId: 'attention-kv',
    labPresetId: 'flash-attention',
  },
  {
    id: 'gqa-mla',
    index: 2,
    name: 'GQA / DeepSeek MLA 低秩注意力',
    shortName: 'GQA / MLA',
    quadrant: 'architecture',
    ring: 'adopt',
    status: 'moved-in',
    oneLiner: '通过分组 KV 共享与低秩潜向量压缩（配合 Decoupled RoPE + 权重吸收），把 KV-Cache 压缩 80%~93%。',
    coreGain: '同等显存支持 5x~12x 并发长上下文批次，Decode 阶段显存带宽压力显著缓解。',
    hiddenCost: 'MLA 矩阵吸收在 Prefill 与 Decode 需分别设计算子路径，小模型直接迁移存量权重需额外微调适配。',
    verdict: '自研或选型 7B+ 基座模型时默认淘汰 MHA：中小规模用 GQA，长上下文与高并发吞吐优先选 MLA 家族。',
    tags: ['MLA', 'GQA', 'KV-Cache', 'Decoupled RoPE'],
    searchQuery: 'MLA KV-Cache',
    comparePresetId: 'attention-kv',
    labPresetId: 'llm-memory-roofline',
  },
  {
    id: 'sparse-moe',
    index: 3,
    name: '细粒度稀疏 MoE + 无辅助损失路由',
    shortName: '稀疏 MoE',
    quadrant: 'architecture',
    ring: 'adopt',
    status: 'stable',
    oneLiner: '共享专家叠加细粒度 Top-K 稀疏激活，以 1/10 激活参数撬动万亿级知识容量。',
    coreGain: '推理 FLOPs 降低 4x~8x，无辅助损失动态偏置彻底缓解专家坍缩与梯度干扰。',
    hiddenCost: '总显存占用仍由全量参数决定，跨节点 Expert Parallelism 对 NVLink / RDMA All-to-All 通信极其敏感。',
    verdict: '云端多机部署首选范式；若受限于单卡 24G 显存环境，则优先选择稠密 7B–14B 模型而非强塞 MoE。',
    tags: ['MoE', 'DeepSeek-V3', '稀疏激活', 'All-to-All'],
    searchQuery: 'MoE 混合专家',
    comparePresetId: 'attention-kv',
    labPresetId: 'llm-memory-roofline',
  },
  {
    id: 'sparse-small-moe',
    index: 4,
    name: '端侧稀疏小 MoE（35B-A3B / 26B-A4B）',
    shortName: '端侧稀疏小 MoE',
    quadrant: 'architecture',
    ring: 'adopt',
    status: 'new',
    isNew: true,
    oneLiner: '以 Qwen4-35B-A3B / Gemma-4-26B-A4B 为代表，仅 3B~4B 激活参数即可在消费级单卡跑出 30B 级知识与代码能力。',
    coreGain: '在 RTX 4090 / 5090 或 32GB 统一内存笔记本上达成 80~150 tok/s 丝滑解码，同等速度下质量全面碾压 7B~14B 稠密模型。',
    hiddenCost: '全量权重仍需约 16~22GB（INT4/FP4）常驻内存，多并发场景下专家路由负载均衡与显存带宽调度仍需细调。',
    verdict: '2026 下半年本地开发助手、私有化单卡部署与边缘 Agent 的默认首选基座，直接替代传统中等稠密模型。',
    tags: ['Qwen4-35B-A3B', 'Gemma-4-26B-A4B', '端侧 MoE', '消费级单卡'],
    searchQuery: '稀疏小 MoE Qwen4 Gemma-4',
    comparePresetId: 'attention-kv',
    labPresetId: 'llm-memory-roofline',
  },
  {
    id: 'muon-optimizer',
    index: 5,
    name: 'Muon 正交化优化器',
    shortName: 'Muon 优化器',
    quadrant: 'architecture',
    ring: 'trial',
    status: 'new',
    oneLiner: '对二维隐藏层权重梯度执行 5 步 Newton-Schulz 矩阵正交化，免除二阶矩缓存并加速病态曲率收敛。',
    coreGain: '相比 AdamW 收敛算力效率提升 1.4x~2x，二维矩阵参数优化器状态显存直降 50%。',
    hiddenCost: '需按参数维度混合配置（Embedding/LM Head/LayerNorm 仍用 AdamW），学习率与 Weight Decay 尺度迁移需重新标定。',
    verdict: '预训练与大规模续训强烈建议灰度试水；小规模 LoRA 微调场景收益不如直接调好数据质量。',
    tags: ['Muon', 'Newton-Schulz', '优化器', 'Moonlight'],
    searchQuery: 'Muon 优化器',
    comparePresetId: 'optimizers',
    labPresetId: 'muon-vs-adamw',
  },
  {
    id: 'fp8-mixed-precision',
    index: 6,
    name: 'FP8 细粒度混合精度训练',
    shortName: 'FP8 混合精度',
    quadrant: 'architecture',
    ring: 'trial',
    status: 'moved-in',
    oneLiner: '基于 Tile/Block 细粒度缩放因子与高精度主权重累加，在 Hopper/Blackwell 释放近 2 倍算力吞吐。',
    coreGain: '大矩阵 GEMM 吞吐提升 1.5x~1.8x，同时显著降低激活与通信带宽开销。',
    hiddenCost: '对异常激活值（Outliers）敏感，Loss Spike 排查成本高；在非原生 FP8 硬件上反而得不偿失。',
    verdict: '拥有 H100/H200/B200 集群且训练超 100B Token 时果断试水；消费卡或短周期微调坚持 BF16 即可。',
    tags: ['FP8', '混合精度', '量化训练', 'Tile Scaling'],
    searchQuery: 'FP8 混合精度',
    comparePresetId: 'optimizers',
    labPresetId: 'llm-memory-roofline',
  },
  {
    id: 'test-time-lora',
    index: 7,
    name: 'Test-Time LoRA / 快权重记忆',
    shortName: '快权重记忆',
    quadrant: 'architecture',
    ring: 'assess',
    status: 'new',
    oneLiner: '在推理期通过轻量梯度步或查表模块（TTT / Titans / Engram）动态写入长程情境记忆。',
    coreGain: '突破静态 KV-Cache 的容量天花板，让模型在百万 Token 任务中持续吸收新规则而不重训主干。',
    hiddenCost: '推理期状态变更破坏无状态服务假设，多租户并发下的权重隔离、回滚与延迟抖动仍是工程难题。',
    verdict: '持续跟踪学术与原型进展，2026 年适合科研与单用户长会话沙箱验证，暂不建议进入高并发核心链路。',
    tags: ['Test-Time LoRA', 'TTT', '快权重', 'Engram'],
    searchQuery: '快权重 记忆',
    comparePresetId: 'attention-kv',
  },
  {
    id: 'ssm-hybrid',
    index: 8,
    name: '线性注意力 / Mamba 混合架构',
    shortName: 'SSM 混合架构',
    quadrant: 'architecture',
    ring: 'assess',
    status: 'stable',
    oneLiner: '将状态空间模型 / 门控线性注意力与少量全注意力层交替堆叠，兼顾 O(N) 复杂度与精确检索。',
    coreGain: '百万上下文 Decode 保持恒定显存，超长文档/基因组/音频流吞吐远超纯 Transformer。',
    hiddenCost: '纯线性状态对精确拷贝（Needle-in-a-Haystack）存在先天损耗，开源推理引擎对混合层的优化远不如标准 Transformer 成熟。',
    verdict: '长音频、代码库全量扫描等超长流场景值得评估；通用对话与强推理任务仍以 MLA/GQA Transformer 为主。',
    tags: ['Mamba', 'SSM', '线性注意力', 'Hybrid'],
    searchQuery: 'Mamba 线性注意力',
    comparePresetId: 'attention-kv',
  },
  {
    id: 'unpruned-prompt-stuffing',
    index: 9,
    name: '高成本未剪枝超长 Prompt 拼接',
    shortName: '未剪枝超长 Prompt',
    quadrant: 'architecture',
    ring: 'hold',
    status: 'moved-out',
    oneLiner: '把原始网页、整库代码与无筛选历史对话一股脑塞入 100K+ 上下文窗口的“懒人暴力法”。',
    coreGain: '短期内看似省去检索与上下文工程开发量。',
    hiddenCost: 'TTFT 飙升、Token 费用指数级失控，且噪声稀释注意力导致 Lost-in-the-Middle 与指令漂移。',
    verdict: '明确避坑！生产系统必须建立“先精准检索/摘要剪枝 + 前缀缓存复用 + 结构化上下文预算”的硬防线。',
    tags: ['Context Rot', '长上下文反模式', 'Prompt 压缩'],
    searchQuery: '长上下文 注意力衰减',
    comparePresetId: 'enterprise-retrieval',
  },

  // ② 推理与系统基础设施 (10~18)
  {
    id: 'continuous-batching-chunked-prefill',
    index: 10,
    name: 'Continuous Batching + Chunked Prefill',
    shortName: '连续批处理 + 分块预填充',
    quadrant: 'inference',
    ring: 'adopt',
    status: 'stable',
    oneLiner: '迭代级动态拼批叠加长 Prompt 切块与 Decode 混排，彻底消除长尾请求引发的队头阻塞。',
    coreGain: '同等 GPU 下吞吐提升 3x~8x，P99 TPOT 抖动压低 60% 以上，算力与显存利用率双达标。',
    hiddenCost: 'Chunk 大小需按业务输入输出长度分布调优，过小会抬升内核启动开销，过大则重新拖慢首字延迟。',
    verdict: '线上自建 LLM 推理服务绝对必选项，直接采用 vLLM / SGLang 默认开启 Chunked Prefill。',
    tags: ['Continuous Batching', 'Chunked Prefill', 'vLLM', 'SGLang'],
    searchQuery: 'Chunked Prefill vLLM',
    comparePresetId: 'inference-scheduling',
    labPresetId: 'chunked-prefill',
  },
  {
    id: 'sqlite-wal-fts5',
    index: 11,
    name: 'SQLite WAL + FTS5 轻量级引擎',
    shortName: 'SQLite WAL+FTS5',
    quadrant: 'inference',
    ring: 'adopt',
    status: 'stable',
    oneLiner: '单文件零运维关系存储叠加 WAL 读写并发与原生 BM25 词法倒排，支撑中小规模知识库毫秒级检索。',
    coreGain: '内存占用 <50MB、零独立数据库容器开销、文件级热备与只读沙箱物理隔离（DELETE 模式）极简可靠。',
    hiddenCost: '单写者锁决定了高并发写吞吐存在上限，且只读挂载卷场景必须关闭 WAL 退回 DELETE 模式防锁文件报错。',
    verdict: '单机博客、企业内部知识检索与边缘 AI 服务首选；在真正遇到写入瓶颈前，勿过早引入重型分布式集群。',
    tags: ['SQLite', 'WAL', 'FTS5', 'BM25'],
    searchQuery: 'SQLite FTS5 BM25',
    comparePresetId: 'enterprise-retrieval',
    labPresetId: 'sag2-bm25',
  },
  {
    id: 'speculative-decoding',
    index: 12,
    name: '投机采样与 MTP 多 Token 预测',
    shortName: '投机采样 / MTP',
    quadrant: 'inference',
    ring: 'adopt',
    status: 'moved-in',
    oneLiner: '用轻量草稿模型或原生 MTP 预测头一次生成多步候选，再由主模型单次前向无损并行验真。',
    coreGain: '代码生成、结构化 JSON 与摘要场景解码提速 1.8x~2.8x，输出分布数学等价零降质。',
    hiddenCost: '高 Batch Size 算力受限区收益迅速收窄；自研草稿头需要与目标主模型词表严格对齐。',
    verdict: '低并发、对首字与流式速度敏感的交互助手（如 Coding Copilot）必开；离线大批量批处理可关闭。',
    tags: ['Speculative Decoding', 'MTP', 'EAGLE', 'Decode'],
    searchQuery: '投机采样 MTP',
    comparePresetId: 'inference-scheduling',
    labPresetId: 'llm-memory-roofline',
  },
  {
    id: 'pd-disaggregation',
    index: 13,
    name: 'Prefill-Decode 分离部署',
    shortName: 'PD 分离架构',
    quadrant: 'inference',
    ring: 'trial',
    status: 'new',
    oneLiner: '将算力密集的 Prefill 节点与带宽密集的 Decode 节点解耦池化，通过高速互联传输 KV-Cache。',
    coreGain: '彻底隔离长输入对在线流式解码的干扰，允许异构卡型按 TTFT/TPOT 双 SLO 独立扩缩容。',
    hiddenCost: '强依赖 RDMA/InfiniBand 网络与 Mooncake 类 KV 传输调度层，单机或小规模集群引入徒增架构复杂度。',
    verdict: '日活高并发、长上下文占比高且拥有多机高速互联的团队值得试水；中小团队用 Chunked Prefill 更划算。',
    tags: ['PD分离', 'Mooncake', 'RDMA', 'KV传输'],
    searchQuery: 'Prefill Decode 分离',
    comparePresetId: 'inference-scheduling',
    labPresetId: 'chunked-prefill',
  },
  {
    id: 'kv-cache-quant-prefix',
    index: 14,
    name: 'RadixAttention 前缀复用与 KV 量化',
    shortName: '前缀复用 + KV量化',
    quadrant: 'inference',
    ring: 'trial',
    status: 'moved-in',
    oneLiner: '用基数树跨请求共享公共系统提示词与多轮历史 KV，叠加 FP8/INT8 缓存量化释放并发容量。',
    coreGain: '多轮 Agent 与长 System Prompt 场景 TTFT 降低 50%~85%，KV 显存占用直接腰斩。',
    hiddenCost: '高度随机的一次性 Prompt 命中率低；低比特 KV 量化在极长数学推理链路需严格做精度回归。',
    verdict: 'Prompt 模板固定或 Agent 多轮工具调用场景强烈建议试水，收益立竿见影。',
    tags: ['RadixAttention', 'Prefix Cache', 'SGLang', 'KV量化'],
    searchQuery: 'SGLang RadixAttention KV',
    comparePresetId: 'inference-scheduling',
    labPresetId: 'llm-memory-roofline',
  },
  {
    id: 'triton-kernel-codegen',
    index: 15,
    name: 'Triton / TileLang 算子自动融合',
    shortName: 'Triton / TileLang',
    quadrant: 'inference',
    ring: 'trial',
    status: 'stable',
    oneLiner: '以块级 Python DSL 编写融合算子（RMSNorm/RoPE/MLA/Quant GEMM），大幅降低手写 CUDA 门槛。',
    coreGain: '减少中间张量回写 HBM，开发周期从数周 CUDA 调优缩至数天，且易于跨厂商芯片迁移。',
    hiddenCost: '极致硬件特性（如 Hopper TMA/WGMMA 异步流水线）仍需手工调参或借助 TileLang/CUTLASS。',
    verdict: '模型结构创新团队试水标配；常规标准架构直接复用社区成熟内核即可。',
    tags: ['Triton', 'TileLang', 'FlashMLA', '算子融合'],
    searchQuery: 'Triton CUDA 算子',
    labPresetId: 'flash-attention',
  },
  {
    id: 'nvfp4-microscaling',
    index: 16,
    name: 'NVFP4 / MXFP4 微缩放原生低比特推理',
    shortName: 'NVFP4 / MXFP4',
    quadrant: 'inference',
    ring: 'trial',
    status: 'new',
    isNew: true,
    oneLiner: '依托 Blackwell/B200 原生 FP4 Tensor Core 与 16 元素细粒度双级微缩放，将权重与激活同步压至 4-bit 浮点。',
    coreGain: '相比 FP8 再砍半显存带宽占用并释放 1.8x~2.4x GEMM 算力，精度损耗显著低于传统 INT4 AWQ/GPTQ。',
    hiddenCost: '强绑定 Blackwell/RTX 50 系硬件与 TensorRT-LLM / CUTLASS 最新内核，Hopper 及以下架构无法享受原生加速。',
    verdict: 'B200/GB200/RTX 5090 集群部署 70B+ 与 MoE 模型强烈建议试水；旧代 Hopper 集群保持 FP8 即可。',
    tags: ['NVFP4', 'MXFP4', 'Blackwell', 'FP4 Tensor Core'],
    searchQuery: 'NVFP4 MXFP4 Blackwell 低比特推理',
    comparePresetId: 'low-precision-quant',
    labPresetId: 'llm-memory-roofline',
  },
  {
    id: 'edge-npu-gguf',
    index: 17,
    name: '端侧 1.58-bit / 异构 NPU 推理',
    shortName: '端侧低比特推理',
    quadrant: 'inference',
    ring: 'assess',
    status: 'new',
    oneLiner: '结合 BitNet 三值权重、GGUF 量化与本地 NPU/Apple Silicon，探索零云端成本的离线私密 AI。',
    coreGain: '端侧 3B–8B 模型可在笔记本与手机离线流畅运行，彻底解决敏感数据出域合规焦虑。',
    hiddenCost: '三值模型生态与通用推理上限仍落后于云端 FP8/BF16 大模型，端云路由编排复杂度高。',
    verdict: '隐私敏感、离线助手与低延迟补全值得原型跟进，暂不替代云端复杂推理主干。',
    tags: ['BitNet', 'GGUF', 'llama.cpp', '端侧推理'],
    searchQuery: '端侧推理 GGUF BitNet',
    labPresetId: 'llm-memory-roofline',
  },
  {
    id: 'dense-vector-db-bloat',
    index: 18,
    name: '盲目全量稠密向量库堆砌',
    shortName: '盲目堆砌向量库',
    quadrant: 'inference',
    ring: 'hold',
    status: 'moved-out',
    oneLiner: '几千篇文档也硬上独立分布式向量库 + 重型 Embedding 流水线，忽视词法精确匹配与结构化索引。',
    coreGain: '演示 Demo 阶段搭建门槛看似标准化。',
    hiddenCost: '代码标识符、版本号、报错栈精确召回率惨淡，切块撕裂上下文语义，且平白增加数 GB 常驻内存与同步漂移。',
    verdict: '中小语料坚决避坑！优先用 SQLite FTS5 BM25 + 轻量重排或 Agentic-SAG2，百万级以上跨模态语义再引入向量索引。',
    tags: ['向量库反模式', 'Embedding 膨胀', 'RAG 避坑'],
    searchQuery: '向量数据库 检索',
    comparePresetId: 'enterprise-retrieval',
    labPresetId: 'sag2-bm25',
  },

  // ③ 强化学习与后训练对齐 (19~27)
  {
    id: 'grpo-rlvr',
    index: 19,
    name: 'GRPO + 可验证奖励 (RLVR)',
    shortName: 'GRPO + RLVR',
    quadrant: 'alignment',
    ring: 'adopt',
    status: 'moved-in',
    oneLiner: '同题采样 G 条轨迹用组内相对回报估计优势，彻底移除 Critic 模型，结合代码/数学单测涌现深度推理。',
    coreGain: '显存占用较 PPO 减少近半，确定性规则验真天然免疫 Reward Hacking，推理准确率跃升显著。',
    hiddenCost: '依赖高质量可验证题库与隔离执行沙箱；样本组全对或全错时优势归零，需配合动态采样过滤。',
    verdict: '数学、代码、SQL、格式严约束任务的后训练默认首选范式。',
    tags: ['GRPO', 'RLVR', 'DeepSeek-R1', '可验证奖励'],
    searchQuery: 'GRPO RLVR',
    comparePresetId: 'rl-post-training',
    labPresetId: 'grpo-vs-ppo',
  },
  {
    id: 'dpo-simpo',
    index: 20,
    name: 'DPO / SimPO 离线偏好对齐',
    shortName: 'DPO / SimPO',
    quadrant: 'alignment',
    ring: 'adopt',
    status: 'stable',
    oneLiner: '利用闭式最优策略解析解直接在成对偏好数据上微调，绕过在线 Rollout 与独立奖励模型训练。',
    coreGain: '实现与 SFT 同样简单稳定，单机多卡数小时即可完成语气风格、拒答边界与安全对齐。',
    hiddenCost: '受限于离线数据分布偏移（Off-Policy），对复杂多步推理的天花板明显低于在线 RLVR。',
    verdict: '对话风格微调、安全护栏与垂直业务偏好校准的首选低成本主力方案。',
    tags: ['DPO', 'SimPO', '偏好对齐', '离线对齐'],
    searchQuery: 'DPO SimPO 偏好对齐',
    comparePresetId: 'rl-post-training',
    labPresetId: 'grpo-vs-ppo',
  },
  {
    id: 'synthetic-distillation',
    index: 21,
    name: '强推理模型思维链蒸馏',
    shortName: '思维链蒸馏',
    quadrant: 'alignment',
    ring: 'adopt',
    status: 'stable',
    oneLiner: '使用前沿大模型生成并经规则验真的推理轨迹作为合成数据，对 7B–32B 轻量模型执行有监督蒸馏。',
    coreGain: '以 1/20 训练成本让小模型继承核心推理范式，部署延迟与单次调用成本断崖式下降。',
    hiddenCost: '过度蒸馏单一教师会造成思维模板僵化与多样性衰减，且需严守上游模型许可协议边界。',
    verdict: '资源有限团队打造垂类高性价比模型的最短路径；建议“蒸馏打底 + 少量 GRPO 破上限”组合拳。',
    tags: ['蒸馏', '合成数据', 'CoT', '小模型推理'],
    searchQuery: '思维链蒸馏 合成数据',
    comparePresetId: 'rl-post-training',
  },
  {
    id: 'reasoning-effort-tiers',
    index: 22,
    name: 'Reasoning Effort 可调慢思考预算',
    shortName: '可调慢思考预算',
    quadrant: 'alignment',
    ring: 'adopt',
    status: 'new',
    isNew: true,
    oneLiner: '将 low/med/high/max 分级推理预算内化到单一统一模型中（GPT-6 / Claude 5.6 / Gemini 4 标配），按题难度动态走帕累托路由。',
    coreGain: '告别“快模型 + 慢模型”双栈维护：简单检索用 low 秒回降本 70%，复杂架构/排错切 high/max 拉满推理上限。',
    hiddenCost: '缺少请求复杂度分类器时容易一律默认 high 引发账单飙升与 TTFT 退化，且不同厂商 effort 档位 Token 消耗口径不统一。',
    verdict: '2026 生产网关必配能力！默认按路由策略分流（CRUD/分类=low，代码/分析=medium，疑难排查=high/max）并设硬性 Token 熔断。',
    tags: ['Reasoning Effort', '帕累托路由', '慢思考预算', '统一推理模型'],
    searchQuery: 'Reasoning Effort 思考预算 帕累托',
    comparePresetId: 'rl-post-training',
    labPresetId: 'grpo-vs-ppo',
  },
  {
    id: 'process-reward-models',
    index: 23,
    name: '过程奖励模型 (PRM) 与步级验证',
    shortName: '过程奖励 PRM',
    quadrant: 'alignment',
    ring: 'trial',
    status: 'stable',
    oneLiner: '对推理过程中的每一个中间步骤独立打分，驱动 Best-of-N 筛选与树搜索提前剪枝错误路径。',
    coreGain: '在竞赛数学与复杂代码诊断中显著提升 Pass@1，并提供可定位的中间错因信号。',
    hiddenCost: '步级标注成本极高且 PRM 本身容易被长推理策略“钻空子”，在线 RL 中容易出现过优化。',
    verdict: '推荐用于推理期 Rerank / Best-of-N 验真试水；训练期仍以可验证结果奖励（RLVR）为主、PRM 为辅。',
    tags: ['PRM', '过程奖励', 'Best-of-N', 'MCTS'],
    searchQuery: '过程奖励 PRM',
    comparePresetId: 'rl-post-training',
    labPresetId: 'gridworld-rl',
  },
  {
    id: 'test-time-compute-scaling',
    index: 24,
    name: '测试时计算扩展 (Test-Time Scaling)',
    shortName: '测试时计算扩展',
    quadrant: 'alignment',
    ring: 'trial',
    status: 'moved-in',
    oneLiner: '通过动态调控思考 Token 预算与并行采样验证，把难题求解准确率从预训练尺度迁移至推理尺度。',
    coreGain: '无需重训即可在难任务上拉升 15~30 个百分点，简单问答关闭深度思考保留极速体验。',
    hiddenCost: '长思考链容易在简单题上过度思考（Overthinking），导致 TTFT 飙升与推理账单失控。',
    verdict: '面向用户显式暴露“深度思考开关 + 预算上限”是 2026 标配交互，建议在复杂问答与代码排错场景试水。',
    tags: ['Test-Time Scaling', '深度思考', 'Budget Control'],
    searchQuery: '测试时计算 推理扩展',
    comparePresetId: 'rl-post-training',
  },
  {
    id: 'critic-free-long-cot-rl',
    index: 25,
    name: '纯无 Critic 长思维链 RL 变体 (DAPO/Dr.GRPO)',
    shortName: '无 Critic 长 CoT RL',
    quadrant: 'alignment',
    ring: 'assess',
    status: 'new',
    oneLiner: '通过 Clip-Higher、动态采样、Token 级损失归一化与去长度偏置，攻克超长 CoT 训练中的熵坍缩。',
    coreGain: '突破原生 GRPO 在 32K+ 推理链上的长度膨胀与策略早熟瓶颈，开源复现门槛持续走低。',
    hiddenCost: '超参数组合敏感，奖励信号稀疏时训练方差大，需要配套实时熵监控与长度惩罚护栏。',
    verdict: '算法研究与自研推理模型团队必跟前沿；常规业务微调优先用社区验证成熟的 GRPO 配方。',
    tags: ['DAPO', 'Dr.GRPO', '熵坍缩', '长思维链'],
    searchQuery: 'DAPO Dr.GRPO 长思维链',
    comparePresetId: 'rl-post-training',
    labPresetId: 'grpo-vs-ppo',
  },
  {
    id: 'self-play-verifiable-env',
    index: 26,
    name: '可验证代码/终端沙箱自博弈 RL',
    shortName: '沙箱自博弈 RL',
    quadrant: 'alignment',
    ring: 'assess',
    status: 'new',
    oneLiner: '将模型放入真实容器化代码仓与终端环境，以多轮工具执行+单元测试通过率作为端到端 RL 奖励。',
    coreGain: '直接锻造真实的定位、排障、编译修复与工具纠错能力，而非纸上谈兵的单轮代码补全。',
    hiddenCost: '万级并发沙箱调度、环境重置延迟与安全逃逸防护是极重的系统工程投资。',
    verdict: 'Agentic RL 的核心未来方向，2026 年适合搭建百级容器小规模验证闭环。',
    tags: ['Agentic RL', 'SWE-Bench', '沙箱自博弈'],
    searchQuery: 'Agentic RL SWE 沙箱',
    comparePresetId: 'rl-post-training',
  },
  {
    id: 'unconstrained-rm-hacking',
    index: 27,
    name: '无约束单标量 RM 盲目刷分',
    shortName: '单标量 RM 刷分',
    quadrant: 'alignment',
    ring: 'hold',
    status: 'moved-out',
    oneLiner: '仅靠一个黑盒偏好奖励模型进行大步长 RL 优化，缺乏客观规则校验与 KL 锚定约束。',
    coreGain: '训练曲线上的内部 RM 分数在几百步内即可“漂亮拉升”。',
    hiddenCost: '模型迅速学会用冗长排比、迎合奉承和自信编造来骗取高分（Reward Hacking），真实有用性暴跌。',
    verdict: '严格避坑！凡可客观验真的任务一律改用 RLVR；主观偏好任务必须叠加 KL 惩罚、长度护栏与多维人工抽检。',
    tags: ['Reward Hacking', '对齐反模式', 'Sycophancy'],
    searchQuery: 'Reward Hacking 奖励黑客',
    comparePresetId: 'rl-post-training',
    labPresetId: 'grpo-vs-ppo',
  },

  // ④ 智能体与具身多模态 (28~36)
  {
    id: 'mcp-tool-protocol',
    index: 28,
    name: 'MCP 标准化工具协议与只读沙箱',
    shortName: 'MCP + 只读沙箱',
    quadrant: 'agents',
    ring: 'adopt',
    status: 'moved-in',
    oneLiner: '以统一协议解耦模型与外部数据源/工具，并叠加容器级 `--read-only` 与 PreToolUse 白名单守卫。',
    coreGain: '工具一次封装跨端复用，物理只读边界彻底杜绝 Prompt 注入引发的删库、越权写入与凭证泄露。',
    hiddenCost: '工具 Schema 过多会稀释上下文与模型选择精度，需要配合按需发现与严格最小权限裁剪。',
    verdict: '企业级 AI 助手与个人工作台标配基建；所有查询类 Agent 强制优先物理只读隔离。',
    tags: ['MCP', '只读沙箱', 'Tool Protocol', '安全边界'],
    searchQuery: 'MCP 沙箱 工具协议',
    comparePresetId: 'enterprise-retrieval',
  },
  {
    id: 'structured-agent-harness',
    index: 29,
    name: '确定性状态机 Agent Harness',
    shortName: '状态机 Agent Harness',
    quadrant: 'agents',
    ring: 'adopt',
    status: 'stable',
    oneLiner: '用显式状态图（LangGraph / DAG）、硬结构闸门与可观测重试取代“全靠 Prompt 自由循环”。',
    coreGain: '执行轨迹 100% 可回放、可控超时与成本预算，长流水线（如日产 50 篇深度稿件）稳定性达工业级。',
    hiddenCost: '前期需要清晰拆解业务状态与失败降级分支，比单条 Prompt Demo 多写约 20% 胶水编排代码。',
    verdict: '生产级 Agent 工程不二法门：把确定性交给代码状态机，只把创造性判断留给 LLM。',
    tags: ['LangGraph', 'Agent Harness', '状态机', '结构闸门'],
    searchQuery: 'LangGraph Harness 状态机',
    comparePresetId: 'enterprise-retrieval',
  },
  {
    id: 'agentic-sag2',
    index: 30,
    name: 'Agentic-SAG2 零向量超图检索',
    shortName: 'Agentic-SAG2',
    quadrant: 'agents',
    ring: 'trial',
    status: 'new',
    oneLiner: 'BM25 词法倒排初筛叠加轻量决策模型多跳超图探索，零 Embedding 维护实现精准可审计溯源。',
    coreGain: '彻底消除向量库同步成本与切块断义，精确命中术语/代码/数字，引用路径完全透明可解释。',
    hiddenCost: '多跳探索会引入额外 1~2 次轻量小模型决策往返（约 200~500ms），对超大规模纯视觉检索需补充跨模态索引。',
    verdict: '文档库、技术博客与代码知识库强烈推荐试水，本站小魄罗与后台工作台已全量生产验证！',
    tags: ['Agentic-SAG2', '零向量检索', '超图', 'BM25'],
    searchQuery: 'SAG2 超图检索',
    comparePresetId: 'enterprise-retrieval',
    labPresetId: 'sag2-bm25',
  },
  {
    id: 'vla-action-chunking',
    index: 31,
    name: 'VLA 视觉-语言-动作与动作分块',
    shortName: 'VLA 动作分块',
    quadrant: 'agents',
    ring: 'trial',
    status: 'new',
    oneLiner: '将视觉-语言主干与 Flow Matching / Diffusion 动作头融合，一次预测平滑动作块打通灵巧操作。',
    coreGain: '跨物体与自然语言指令泛化能力远超传统状态机，动作分块显著降低高频控制累积误差。',
    hiddenCost: '真机遥操作数据采集昂贵，视觉-力觉异步延迟与安全急停护栏对边缘实时算力要求严苛。',
    verdict: '具身机器人与实验室机械臂落地首选试水路线，建议结合仿真合成数据与高频轻量动作专家。',
    tags: ['VLA', '动作分块', '具身智能', 'Diffusion Policy'],
    searchQuery: 'VLA 具身智能 动作分块',
    comparePresetId: 'embodied-policy',
  },
  {
    id: 'computer-use-gui-agent',
    index: 32,
    name: 'GUI / Computer-Use 桌面操作智能体',
    shortName: 'GUI Computer-Use',
    quadrant: 'agents',
    ring: 'trial',
    status: 'moved-in',
    oneLiner: '融合无障碍树（Accessibility Tree）与视觉像素定位，跨传统无 API 桌面/网页应用自动完成工作流。',
    coreGain: '打通遗留 ERP、浏览器表单与桌面软件的“最后一公里”，无需等待官方开放 API。',
    hiddenCost: 'UI 改版、弹窗干扰与误点击风险高，纯视觉循环延迟与 Token 成本远高于原生 CLI/API 调用。',
    verdict: '遵循“能走 CLI/API 绝不走 GUI”原则；仅在无接口封闭软件中试水，且敏感操作强制人工审批。',
    tags: ['Computer-Use', 'GUI Agent', 'OSWorld', '无障碍树'],
    searchQuery: 'GUI Agent Computer-Use',
    comparePresetId: 'enterprise-retrieval',
  },
  {
    id: 'autonomous-swe-agents',
    index: 33,
    name: '长程自治 SWE-Agent 与沙箱工作树编排',
    shortName: '长程自治 SWE-Agent',
    quadrant: 'agents',
    ring: 'trial',
    status: 'new',
    isNew: true,
    oneLiner: '在独立 Git Worktree 与隔离容器沙箱中并行驱动编码智能体完成“读库-改代码-跑单测-提 PR”的 Terminal-Bench / SWE-bench 闭环。',
    coreGain: '将研发提效从单文件补全推进到多文件重构、回归修复与并行特性交付，测试门禁提供客观确定性反馈。',
    hiddenCost: '需严控文件所有权防合并冲突、隔离生产密钥防 Prompt 注入外泄，并设立 Token/步数熔断避免死循环烧费。',
    verdict: '强烈推荐在具备高覆盖率自动化 CI 单测的仓库中灰度试水，务必叠加独立 Worktree + 只读/最小权限沙箱 + 人工 Review 合并。',
    tags: ['SWE-Agent', 'Terminal-Bench', 'Git Worktree', 'Coding Agent'],
    searchQuery: 'SWE-Agent Coding Agent Terminal-Bench',
    comparePresetId: 'agent-security-harness',
    labPresetId: 'sag2-bm25',
  },
  {
    id: 'diffusion-world-models',
    index: 34,
    name: '扩散世界模型与物理视频仿真',
    shortName: '扩散世界模型',
    quadrant: 'agents',
    ring: 'assess',
    status: 'new',
    oneLiner: '在隐空间预测动作条件化的未来物理演化帧，为自动驾驶与具身策略提供可交互闭环“梦境训练场”。',
    coreGain: '低成本批量生成长尾危险边界场景，弥补传统刚体物理引擎在柔性物体与真实光照上的 Sim2Real 鸿沟。',
    hiddenCost: '长时序滚出仍会出现物理守恒违背（穿模、物体凭空消失），实时推理算力开销极高。',
    verdict: '具身智能与自动驾驶团队重点跟踪方向，2026 年适合作为数据增强与离线评估辅助器。',
    tags: ['世界模型', '扩散仿真', 'Cosmos', 'Sim2Real'],
    searchQuery: '世界模型 扩散 仿真',
    comparePresetId: 'embodied-policy',
  },
  {
    id: 'native-omni-multimodal',
    index: 35,
    name: '原生端到端多模态 (Omni / Unified)',
    shortName: '原生端到端多模态',
    quadrant: 'agents',
    ring: 'assess',
    status: 'moved-in',
    oneLiner: '打破“ASR + LLM + TTS”与外挂视觉编码器拼接，以统一主干原生理解与生成图文音视频流。',
    coreGain: '端到端语音交互延迟压至 300ms 内，保留语气、停顿、版面空间等级联管道丢失的细粒度信号。',
    hiddenCost: '多模态对齐训练算力巨大，且在高精度文档 OCR / 专有术语识别上往往仍弱于专精小模型流水线。',
    verdict: '实时语音与跨模态创作持续跟进；生产级文档解析与语音转写当前仍以专精 OCR-VL + ASR 管线更稳更省。',
    tags: ['Omni', '原生多模态', 'OCR-VL', '统一主干'],
    searchQuery: '原生多模态 Omni',
    comparePresetId: 'embodied-policy',
  },
  {
    id: 'unconstrained-multi-agent-chat',
    index: 36,
    name: '无事实约束的多 Agent 空转对话',
    shortName: '多 Agent 空转对话',
    quadrant: 'agents',
    ring: 'hold',
    status: 'moved-out',
    oneLiner: '安排 5~10 个角色扮演 Agent 自由互发消息“头脑风暴”，既无外部工具核验也无确定终止契约。',
    coreGain: '演示视频极具科幻观赏性，能快速产出大段看似专业的讨论记录。',
    hiddenCost: 'Token 账单呈 O(K²) 爆炸，初始小幻觉经多轮互相吹捧被固化放大，端到端耗时动辄数分钟。',
    verdict: '坚决避坑！多 Agent 协同仅在存在明确文件/任务分片隔离与客观验证闸门（如单测/编译器）时才成立。',
    tags: ['多 Agent 反模式', '幻觉放大', 'Token 爆炸'],
    searchQuery: '多智能体 幻觉',
    comparePresetId: 'enterprise-retrieval',
  },
];

// ============================================================================
// 视图 B：AI 核心范式演进编年史（5 条关键技术演进脉络）
// ============================================================================

export const EVOLUTION_TRACKS: ReadonlyArray<EvolutionTrack> = [
  {
    id: 'optimizer-river',
    title: '优化器演进脉络',
    shortTitle: '优化器演进',
    quadrant: 'architecture',
    color: '#8b5cf6',
    summary: '从一阶标量动量到自适应二阶矩，再跃迁至矩阵谱正交化——本质是不断压缩显存状态并驯服病态曲率。',
    comparePresetId: 'optimizers',
    labPresetId: 'muon-vs-adamw',
    milestones: [
      {
        id: 'opt-sgd',
        year: '2012',
        title: 'SGD + Momentum',
        subtitle: '一阶动量基石',
        bottleneckSolved: '打破纯梯度下降在峡谷地形剧烈震荡',
        breakthrough: '引入指数滑动平均速度项，以零额外二阶状态支撑 CNN 时代大模型训练。',
        keyMetric: '状态显存 1x 参数',
        searchQuery: 'SGD Momentum 优化器',
      },
      {
        id: 'opt-adamw',
        year: '2017',
        title: 'Adam / AdamW',
        subtitle: '解耦权重衰减 + 自适应步长',
        bottleneckSolved: '解决 Transformer 不同层梯度尺度悬殊与 L2 正则耦合问题',
        breakthrough: '逐参数维护一阶矩 m 与二阶矩 v，并将 Weight Decay 从梯度项解耦，统治预训练近八年。',
        keyMetric: '状态显存 2x 参数（FP32）',
        searchQuery: 'AdamW 优化器',
      },
      {
        id: 'opt-zero',
        year: '2020',
        title: 'ZeRO / FSDP & 8-bit Adam',
        subtitle: '分布式状态分片与低比特量化',
        bottleneckSolved: '突破单卡显存无法容纳百亿参数 AdamW 优化器状态墙',
        breakthrough: '将优化器状态、梯度与权重跨卡无冗余分片，叠加动态分块量化释放千亿级训练能力。',
        keyMetric: '状态显存降 75%~87%',
        searchQuery: 'ZeRO FSDP 分布式训练',
      },
      {
        id: 'opt-muon',
        year: '2025–2026',
        title: 'Muon 矩阵谱正交化',
        subtitle: '5 步 Newton-Schulz 近似极分解',
        bottleneckSolved: '克服 AdamW 忽略矩阵整体奇异值谱结构与 2x 二阶状态膨胀',
        breakthrough: '直接对二维权重更新矩阵做谱正交化，将所有奇异值拉齐至 ~1，收敛算力效率提升近 2 倍。',
        keyMetric: '二维状态减半 · 效率 ~1.8x',
        searchQuery: 'Muon Newton-Schulz',
        relatedBlipId: 'muon-optimizer',
      },
    ],
  },
  {
    id: 'rl-alignment-river',
    title: '强化学习与后训练对齐脉络',
    shortTitle: 'RL 与后训练',
    quadrant: 'alignment',
    color: '#10b981',
    summary: '从贝尔曼价值迭代到人类偏好拟合，最终在 2025–2026 回归“无 Critic + 可验证规则奖励”的纯推理涌现。',
    comparePresetId: 'rl-post-training',
    labPresetId: 'grpo-vs-ppo',
    milestones: [
      {
        id: 'rl-bellman',
        year: '1988',
        title: 'Bellman / TD Learning',
        subtitle: '时序差分与动态规划根基',
        bottleneckSolved: '让智能体无需等到回合结束即可在线自举更新长期价值估计',
        breakthrough: '确立马尔可夫决策过程（MDP）与 TD 误差更新方程，奠定全部现代价值函数基石。',
        keyMetric: '自举增量收敛',
        searchQuery: 'Bellman TD 强化学习',
      },
      {
        id: 'rl-ppo',
        year: '2017–2022',
        title: 'REINFORCE → Actor-Critic / PPO',
        subtitle: '近端策略裁剪与 InstructGPT RLHF',
        bottleneckSolved: '抑制策略梯度高方差与大步长更新崩溃，首次对齐百亿语言模型',
        breakthrough: '引入 Importance Sampling Clipping + Critic 价值网络，开启 RLHF 范式。',
        keyMetric: '需 4 模型常驻显存',
        searchQuery: 'PPO Actor-Critic RLHF',
      },
      {
        id: 'rl-dpo',
        year: '2023–2024',
        title: 'DPO / SimPO 离线对齐',
        subtitle: '闭式最优策略重参数化',
        bottleneckSolved: '消除在线 PPO 采样不稳定与独立 Reward Model 训练负担',
        breakthrough: '把奖励函数解析表达为策略对数似然比，实现单阶段极简偏好微调。',
        keyMetric: '零 Critic · 零在线采样',
        searchQuery: 'DPO SimPO 偏好对齐',
        relatedBlipId: 'dpo-simpo',
      },
      {
        id: 'rl-grpo',
        year: '2025–2026',
        title: 'GRPO / RLVR → DAPO & Dr.GRPO',
        subtitle: '组内相对优势 + 可验证规则奖励',
        bottleneckSolved: '根治黑盒 RM 刷分与 Critic 显存膨胀，规模化激发长思维链自我纠错',
        breakthrough: '同题 G 条轨迹组内归一化估计优势，叠加单测/数学验真与 Clip-Higher 防熵坍缩。',
        keyMetric: '显存省 ~50% · 推理涌现',
        searchQuery: 'GRPO RLVR DAPO',
        relatedBlipId: 'grpo-rlvr',
      },
    ],
  },
  {
    id: 'attention-memory-river',
    title: '注意力与长记忆架构脉络',
    shortTitle: '注意力与记忆',
    quadrant: 'architecture',
    color: '#6366f1',
    summary: '围绕“突破 O(N²) 显存墙与 Decode 带宽墙”主线，从硬件 IO 感知分块演进到低秩潜空间吸收与快权重记忆。',
    comparePresetId: 'attention-kv',
    labPresetId: 'flash-attention',
    milestones: [
      {
        id: 'attn-naive',
        year: '2017',
        title: 'Naive Multi-Head Attention',
        subtitle: 'Transformer 全局并行依赖',
        bottleneckSolved: '打破 RNN 序列计算依赖，释放 GPU 大规模并行预训练红利',
        breakthrough: '点积缩放多头自注意力实现任意距离 O(1) 路径交互，但留下 O(N²) 显存与 KV 瓶颈。',
        keyMetric: 'KV 占用 100% 基准',
        searchQuery: 'Transformer Self-Attention',
      },
      {
        id: 'attn-flash',
        year: '2022–2024',
        title: 'FlashAttention-1 / 2 / 3',
        subtitle: 'IO-Aware SRAM 分块与异步流水线',
        bottleneckSolved: '避免将 N×N 注意力矩阵写入慢速 HBM，消除显存爆炸',
        breakthrough: 'Online-Softmax 融合分块计算 + Hopper TMA/FP8 异步重叠，成为全栈精确注意力标配。',
        keyMetric: 'HBM 显存 O(N²) → O(N)',
        searchQuery: 'FlashAttention Online-Softmax',
        relatedBlipId: 'flash-attention',
      },
      {
        id: 'attn-gqa',
        year: '2023',
        title: 'MQA / GQA 分组查询注意力',
        subtitle: '多组 Query 共享 KV 头',
        bottleneckSolved: '压缩推理 Decode 阶段的 KV-Cache 体积与访存带宽压力',
        breakthrough: '在 MHA 精度与 MQA 速度之间取得甜点平衡，成为 Llama/Qwen 等开源基座默认配置。',
        keyMetric: 'KV 压缩 4x~8x',
        searchQuery: 'GQA KV-Cache',
        relatedBlipId: 'gqa-mla',
      },
      {
        id: 'attn-mla',
        year: '2024–2025',
        title: 'DeepSeek MLA 低秩联合压缩',
        subtitle: '潜向量缓存 + 权重吸收 + Decoupled RoPE',
        bottleneckSolved: '打破 GQA 压缩比与表征容量此消彼长的天花板',
        breakthrough: '仅缓存 512 维低秩潜向量 c_KV，并将上投影矩阵吸收到 Q 侧，实现极致显存压缩且精度反超 MHA。',
        keyMetric: 'KV 压缩超 93%',
        searchQuery: 'DeepSeek MLA 低秩',
        relatedBlipId: 'gqa-mla',
      },
      {
        id: 'attn-ttt',
        year: '2026',
        title: 'Test-Time LoRA / Engram 快权重',
        subtitle: '推理期动态权重记忆与混合状态',
        bottleneckSolved: '向百万级超长程持续记忆与零重算知识查表迈进',
        breakthrough: '将部分情境记忆外化为可快速更新的神经权重或条件查表模块，突破固定上下文窗边界。',
        keyMetric: '亚线性长程状态',
        searchQuery: '快权重 Engram Titans',
        relatedBlipId: 'test-time-lora',
      },
    ],
  },
  {
    id: 'retrieval-agent-river',
    title: '知识检索与智能体工程脉络',
    shortTitle: '检索与 Agent',
    quadrant: 'agents',
    color: '#f59e0b',
    summary: '从词法倒排走向稠密向量，再反思“向量膨胀”并回归 BM25 + 轻量决策多跳超图与物理只读沙箱 Harness。',
    comparePresetId: 'enterprise-retrieval',
    labPresetId: 'sag2-bm25',
    milestones: [
      {
        id: 'ret-bm25',
        year: '1994',
        title: 'BM25 词法倒排引擎',
        subtitle: '概率词频饱和与文档长度归一',
        bottleneckSolved: '毫秒级精确命中专有名词、函数签名、报错码与版本号',
        breakthrough: '确定性、可解释、零模型推理费，历经三十年仍是技术搜索不可替代的黄金初筛器。',
        keyMetric: '延迟 < 5ms · 零 GPU',
        searchQuery: 'BM25 FTS5 倒排索引',
        relatedBlipId: 'sqlite-wal-fts5',
      },
      {
        id: 'ret-dense',
        year: '2020–2023',
        title: 'Dense Vector RAG',
        subtitle: '固定切块 + 向量相似度 Top-K',
        bottleneckSolved: '弥补纯关键词检索对同义改写与跨语言语义表达的盲区',
        breakthrough: 'Embedding + ANN 迅速普及，但也暴露出切块割裂上下文、多跳关联弱与运维膨胀痛点。',
        keyMetric: '单跳语义召回',
        searchQuery: 'RAG 向量检索',
        relatedBlipId: 'dense-vector-db-bloat',
      },
      {
        id: 'ret-graph',
        year: '2024',
        title: 'GraphRAG 知识图谱检索',
        subtitle: '实体关系抽取与社区摘要',
        bottleneckSolved: '解决跨文档全局归纳与多跳关系推理难题',
        breakthrough: '构建实体图与分层社区总结，但建图 LLM 费用高昂且增量更新维护沉重。',
        keyMetric: '全局综述强 · 建图重',
        searchQuery: 'GraphRAG 知识图谱',
      },
      {
        id: 'ret-sag2',
        year: '2026',
        title: 'Agentic-SAG2 + 只读 MCP 沙箱',
        subtitle: '零向量多跳超图 + 物理只读安全边界',
        bottleneckSolved: '兼得 BM25 零运维精准度、多跳推理深度与企业级零越权写库安全',
        breakthrough: '以 SQLite FTS5 超图骨架配合轻量决策模型按需深读文档，外加容器只读挂载与白名单工具协议。',
        keyMetric: '0 向量库 · 100% 物理只读',
        searchQuery: 'SAG2 MCP 只读沙箱',
        relatedBlipId: 'agentic-sag2',
      },
    ],
  },
  {
    id: 'inference-embodied-river',
    title: '推理系统与具身世界模型脉络',
    shortTitle: '推理与具身',
    quadrant: 'inference',
    color: '#0ea5e9',
    summary: '算力调度从静态批处理进化到 PD 分离异构集群，同时将实时推理与扩散仿真推向真实物理世界的具身控制。',
    comparePresetId: 'inference-scheduling',
    labPresetId: 'chunked-prefill',
    milestones: [
      {
        id: 'inf-static',
        year: '2020',
        title: 'Static Batching',
        subtitle: '固定批次同步等待',
        bottleneckSolved: '初步聚合请求提升 GPU GEMM 算术强度',
        breakthrough: '必须等批次内最长序列生成完毕才释放槽位，显存碎片与气泡浪费超过 60%。',
        keyMetric: '显存浪费 > 60%',
        searchQuery: 'Roofline 推理 显存带宽',
      },
      {
        id: 'inf-paged',
        year: '2023',
        title: 'PagedAttention & Continuous Batching',
        subtitle: '操作系统虚拟分页引入 KV 管理',
        bottleneckSolved: '消除连续预分配导致的显存碎片与请求空等',
        breakthrough: '按块动态分配 KV 页并逐 Token 迭代调度，vLLM 将单卡服务吞吐推高一个数量级。',
        keyMetric: '吞吐提升 4x~8x',
        searchQuery: 'PagedAttention Continuous Batching',
        relatedBlipId: 'continuous-batching-chunked-prefill',
      },
      {
        id: 'inf-pd',
        year: '2024–2025',
        title: 'Chunked Prefill & PD 分离',
        subtitle: '计算/带宽解耦 + Radix 前缀缓存 + 投机解码',
        bottleneckSolved: '彻底消除长 Prompt 阻塞在线解码，实现 TTFT/TPOT 双 SLO 精细治理',
        breakthrough: 'SGLang/Mooncake 级异构池化叠加 MTP 投机解码，逼近硬件屋顶线极限。',
        keyMetric: 'P99 抖动降 60%+',
        searchQuery: 'Chunked Prefill PD分离 SGLang',
        relatedBlipId: 'pd-disaggregation',
      },
      {
        id: 'inf-vla',
        year: '2025',
        title: 'VLA 视觉-语言-动作分块策略',
        subtitle: '多模态基座直连机器人高频控制',
        bottleneckSolved: '打破传统机器人按任务硬编码规则、无法理解开放指令的僵局',
        breakthrough: '结合 Flow Matching / Diffusion 动作块输出，实现跨材质物体灵巧抓取与长程操作。',
        keyMetric: '端到端多任务泛化',
        searchQuery: 'VLA 具身智能 动作分块',
        relatedBlipId: 'vla-action-chunking',
      },
      {
        id: 'inf-world',
        year: '2026',
        title: '扩散世界模型闭环仿真',
        subtitle: '动作条件化隐空间物理推演',
        bottleneckSolved: '攻克真机试错昂贵与刚体引擎无法模拟复杂柔性环境的瓶颈',
        breakthrough: '在生成式物理仿真器中低成本并行演练策略，推动具身智能向通用物理交互演进。',
        keyMetric: 'Sim2Real 闭环演进',
        searchQuery: '世界模型 物理仿真',
        relatedBlipId: 'diffusion-world-models',
      },
    ],
  },
];

// ============================================================================
// 确定性防重叠极坐标分布算法 & 视图工具函数
// ============================================================================

function hashStringDeterministic(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h / 4294967296;
}

/**
 * 为每个 (quadrant, ring) 扇环内的技术点计算确定性、严格防重叠且严格落在扇环边界内的 SVG 坐标。
 */
export function computeBlipPositions(
  blips: ReadonlyArray<Pick<RadarBlipStatic, 'id' | 'quadrant' | 'ring'>>,
  cx: number,
  cy: number,
  maxRadius: number,
): Record<string, BlipPosition> {
  const grouped: Record<string, Array<Pick<RadarBlipStatic, 'id' | 'quadrant' | 'ring'>>> = {};
  for (const blip of blips) {
    const key = `${blip.quadrant}:${blip.ring}`;
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(blip);
  }

  const positions: Record<string, BlipPosition> = {};
  const degPadBase = 9; // 远离坐标轴十字线，防节点压线

  for (const q of RADAR_QUADRANTS) {
    for (const r of RADAR_RINGS) {
      const bucket = grouped[`${q.id}:${r.id}`] || [];
      if (bucket.length === 0) continue;

      const rMin = r.innerRatio * maxRadius + 14;
      const rMax = r.outerRatio * maxRadius - 14;
      const rSpan = Math.max(8, rMax - rMin);
      const degPad = r.id === 'adopt' ? (bucket.length >= 4 ? 11 : 14) : degPadBase;
      const aMin = q.startDeg + degPad;
      const aMax = q.endDeg - degPad;
      const aSpan = Math.max(10, aMax - aMin);

      // 初始均匀分槽 + 确定性微扰交错半径（防排成僵硬圆弧；内环 4 点采用外-内-内-外防跨轴拥挤）
      const pts = bucket.map((blip, idx) => {
        const fracAngle = (idx + 0.5) / bucket.length;
        const h1 = hashStringDeterministic(`${blip.id}:a`);
        const h2 = hashStringDeterministic(`${blip.id}:r`);
        const jitterA = (h1 - 0.5) * Math.min(8, aSpan / (bucket.length * 2.4));
        const angleDeg = Math.max(aMin, Math.min(aMax, aMin + fracAngle * aSpan + jitterA));

        const radialSlots =
          bucket.length >= 4
            ? [0.84, 0.18, 0.18, 0.84]
            : bucket.length === 3
              ? [0.28, 0.72, 0.5]
              : bucket.length === 2
                ? [0.36, 0.68]
                : [0.5];
        const baseRadial = radialSlots[idx % radialSlots.length];
        const radialFrac = Math.max(0.14, Math.min(0.86, baseRadial + (h2 - 0.5) * 0.1));
        const radius = rMin + radialFrac * rSpan;
        const rad = (angleDeg * Math.PI) / 180;
        return {
          id: blip.id,
          x: cx + Math.cos(rad) * radius,
          y: cy + Math.sin(rad) * radius,
          rMin,
          rMax,
          aMin,
          aMax,
        };
      });

      // 轻量迭代排斥：保证扇环内任意两点欧氏距离 >= 26px，且始终钳位在所属扇环内
      const minDist = 26;
      for (let iter = 0; iter < 18; iter += 1) {
        let moved = false;
        for (let i = 0; i < pts.length; i += 1) {
          for (let j = i + 1; j < pts.length; j += 1) {
            const dx = pts[j].x - pts[i].x;
            const dy = pts[j].y - pts[i].y;
            const dist = Math.hypot(dx, dy);
            if (dist < minDist) {
              const push = (minDist - dist) / 2 + 0.5;
              const nx = dist > 1e-4 ? dx / dist : 1;
              const ny = dist > 1e-4 ? dy / dist : 0;
              pts[i].x -= nx * push;
              pts[i].y -= ny * push;
              pts[j].x += nx * push;
              pts[j].y += ny * push;
              moved = true;
            }
          }
        }
        // 重新钳位回当前 (quadrant, ring) 扇环内部
        for (const pt of pts) {
          const dx = pt.x - cx;
          const dy = pt.y - cy;
          const rawR = Math.hypot(dx, dy);
          const clampedR = Math.max(pt.rMin, Math.min(pt.rMax, rawR));
          let rawDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
          // 处理 -180° 边界跳变（architecture 象限在 [-180, -90]）
          if (q.id === 'architecture' && rawDeg > 90) {
            rawDeg -= 360;
          }
          const clampedDeg = Math.max(pt.aMin, Math.min(pt.aMax, rawDeg));
          const rad = (clampedDeg * Math.PI) / 180;
          pt.x = cx + Math.cos(rad) * clampedR;
          pt.y = cy + Math.sin(rad) * clampedR;
        }
        if (!moved) break;
      }

      for (const pt of pts) {
        const dx = pt.x - cx;
        const dy = pt.y - cy;
        const radius = Math.hypot(dx, dy);
        let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (q.id === 'architecture' && angleDeg > 90) angleDeg -= 360;
        positions[pt.id] = {
          id: pt.id,
          x: Math.round(pt.x * 10) / 10,
          y: Math.round(pt.y * 10) / 10,
          radius: Math.round(radius * 10) / 10,
          angleDeg: Math.round(angleDeg * 10) / 10,
        };
      }
    }
  }

  return positions;
}

/**
 * 按当前聚焦象限返回平滑缩放 SVG viewBox（全览或单象限放大聚焦）。
 */
export function getQuadrantViewBox(
  focusedQuadrant: RadarQuadrantId | 'all',
  size = 640,
): string {
  if (focusedQuadrant === 'all') {
    return `0 0 ${size} ${size}`;
  }
  const half = size / 2;
  const span = Math.round(size * 0.58);
  const pad = Math.round(size * 0.04);
  switch (focusedQuadrant) {
    case 'architecture':
      return `${pad} ${pad} ${span} ${span}`;
    case 'inference':
      return `${half - Math.round(size * 0.12)} ${pad} ${span} ${span}`;
    case 'alignment':
      return `${pad} ${half - Math.round(size * 0.12)} ${span} ${span}`;
    case 'agents':
      return `${half - Math.round(size * 0.12)} ${half - Math.round(size * 0.12)} ${span} ${span}`;
  }
}

export function isRadarQuadrantId(val: string | null | undefined): val is RadarQuadrantId {
  return val === 'architecture' || val === 'inference' || val === 'alignment' || val === 'agents';
}

export function isRadarRingId(val: string | null | undefined): val is RadarRingId {
  return val === 'adopt' || val === 'trial' || val === 'assess' || val === 'hold';
}

export function createEmptyBlipEvidence(blip: RadarBlipStatic): RadarBlipLiveEvidence {
  return {
    id: blip.id,
    quadrant: blip.quadrant,
    ring: blip.ring,
    matched_article_count: 0,
    matched_hotspot_count: 0,
    total_evidence_count: 0,
    recent_30d_count: 0,
    prev_30d_count: 0,
    momentum_pct: 0,
    avg_review_score: null,
    top_articles: [],
    top_hotspots: [],
  };
}

export function mergeBlipsWithLive(
  staticBlips: ReadonlyArray<RadarBlipStatic>,
  overview?: RadarOverviewPayload | null,
): RadarBlipMerged[] {
  const liveMap = overview?.blips || {};
  return staticBlips.map((blip) => ({
    ...blip,
    live: liveMap[blip.id] || createEmptyBlipEvidence(blip),
  }));
}

export interface RadarFilterCriteria {
  quadrant: RadarQuadrantId | 'all';
  ring: RadarRingId | 'all';
  query: string;
}

export function matchesBlipFilter(
  blip: RadarBlipStatic,
  criteria: RadarFilterCriteria,
): boolean {
  if (criteria.quadrant !== 'all' && blip.quadrant !== criteria.quadrant) {
    return false;
  }
  if (criteria.ring !== 'all' && blip.ring !== criteria.ring) {
    return false;
  }
  const q = criteria.query.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    blip.name,
    blip.shortName,
    blip.oneLiner,
    blip.coreGain,
    blip.hiddenCost,
    blip.verdict,
    blip.tags.join(' '),
    QUADRANT_MAP[blip.quadrant].title,
    RING_MAP[blip.ring].label,
  ]
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

export function filterBlips<T extends RadarBlipStatic>(
  blips: ReadonlyArray<T>,
  criteria: RadarFilterCriteria,
): T[] {
  return blips.filter((b) => matchesBlipFilter(b, criteria));
}

export function buildBlipPoroPrompt(blip: RadarBlipMerged): string {
  const qTitle = QUADRANT_MAP[blip.quadrant].title;
  const rLabel = RING_MAP[blip.ring].label;
  const evidenceHint =
    blip.live.total_evidence_count > 0
      ? `（站内已收录 ${blip.live.matched_article_count} 篇原创与 ${blip.live.matched_hotspot_count} 篇前沿精读）`
      : '';
  return (
    `请结合 DevLog 站内文章与 2026 工程实践，给我关于「${blip.name}」（象限：${qTitle}，当前雷达评级：${rLabel}${evidenceHint}）的落地选型建议：\n` +
    `1. 什么业务规模和硬件条件下最适合采用它，核心收益能否兑现？\n` +
    `2. 落地时最容易踩的隐性成本/坑点是什么，如何做灰度验证与回退？\n` +
    `3. 推荐 2~3 篇站内最值得精读的实证文章直达链接。`
  );
}

export function buildMilestonePoroPrompt(
  track: EvolutionTrack,
  milestone: EvolutionMilestone,
): string {
  return (
    `在「${track.title}」的演进脉络中，请帮我深入拆解关键里程碑「${milestone.title}（${milestone.year}）」：\n` +
    `1. 它具体解决了上一代范式的什么核心瓶颈（${milestone.bottleneckSolved}）？\n` +
    `2. 它的核心数学/架构机制是什么，在 2026 年是否已被下一代替代，还是仍在生产主力中？\n` +
    `3. 请附上 DevLog 站内最相关的精读文章链接。`
  );
}

export const BLIP_STATUS_LABEL: Record<RadarBlipStatus, string> = {
  stable: '稳态主力',
  new: '2026 新晋',
  'moved-in': '向内收敛 ↑',
  'moved-out': '向外降级 ↓',
};

// ============================================================================
// Wave 13: 团队 AI 技术栈组合评估器、智能风险预警与 ADR 报告生成
// ============================================================================

export const RADAR_STACK_STORAGE_KEY = 'devlog:radar-stack:v1';

export type RadarStackPresetId =
  | 'cost-effective-inference'
  | 'frontier-post-training'
  | 'enterprise-safe-agent';

export interface RadarStackPreset {
  id: RadarStackPresetId;
  name: string;
  shortName: string;
  tagline: string;
  targetScenario: string;
  blipIds: ReadonlyArray<string>;
}

export type StackRiskSeverity = 'critical' | 'warning' | 'info';

export interface StackRiskAlert {
  id: string;
  severity: StackRiskSeverity;
  title: string;
  detail: string;
  suggestion: string;
  relatedBlipIds: string[];
}

export type StackGradeLevel = 'empty' | 'S' | 'A' | 'B' | 'C';

export interface RadarStackEvaluation {
  selectedBlips: RadarBlipStatic[];
  selectedIds: string[];
  totalCount: number;
  robustnessScore: number;
  grade: StackGradeLevel;
  gradeLabel: string;
  quadrantBalanceScore: number;
  coveredQuadrants: number;
  quadrantCounts: Record<RadarQuadrantId, number>;
  ringCounts: Record<RadarRingId, number>;
  risks: StackRiskAlert[];
  criticalCount: number;
  warningCount: number;
  infoCount: number;
  matchedPresetId: RadarStackPresetId | null;
}

export interface PersistedRadarStack {
  version: 1;
  blipIds: string[];
  stackName?: string;
  updatedAt?: string;
}

export const RADAR_STACK_PRESETS: ReadonlyArray<RadarStackPreset> = [
  {
    id: 'cost-effective-inference',
    name: '高性价比推理服务栈',
    shortName: '高性价比推理栈',
    tagline: '极致吞吐与显存压缩，压低单位 Token 推理成本',
    targetScenario: '高并发在线问答、Coding Copilot 与中小集群自托管推理服务',
    blipIds: [
      'flash-attention',
      'gqa-mla',
      'continuous-batching-chunked-prefill',
      'speculative-decoding',
      'kv-cache-quant-prefix',
      'sqlite-wal-fts5',
    ],
  },
  {
    id: 'frontier-post-training',
    name: '前沿大模型后训练研发栈',
    shortName: '前沿后训练研发栈',
    tagline: '高算效训练内核 + 可验证奖励推理涌现 + 蒸馏闭环',
    targetScenario: '自研垂类推理模型、数学/代码 RLVR 后训练与合成数据蒸馏团队',
    blipIds: [
      'flash-attention',
      'sparse-moe',
      'muon-optimizer',
      'fp8-mixed-precision',
      'continuous-batching-chunked-prefill',
      'grpo-rlvr',
      'synthetic-distillation',
      'test-time-compute-scaling',
    ],
  },
  {
    id: 'enterprise-safe-agent',
    name: '企业级零幻觉安全 Agent 栈',
    shortName: '零幻觉安全 Agent 栈',
    tagline: '物理只读沙箱 + 状态机 Harness + 零向量多跳超图检索',
    targetScenario: '企业知识库助手、高审计要求运维/研发工作台与零越权智能体系统',
    blipIds: [
      'gqa-mla',
      'continuous-batching-chunked-prefill',
      'sqlite-wal-fts5',
      'dpo-simpo',
      'mcp-tool-protocol',
      'structured-agent-harness',
      'agentic-sag2',
    ],
  },
];

const RING_MATURITY_WEIGHT: Record<RadarRingId, number> = {
  adopt: 95,
  trial: 76,
  assess: 52,
  hold: 12,
};

const AUTONOMOUS_EXECUTION_BLIP_IDS = new Set<string>([
  'computer-use-gui-agent',
  'autonomous-swe-agents',
  'self-play-verifiable-env',
  'unconstrained-multi-agent-chat',
  'vla-action-chunking',
]);

const ORCHESTRATED_AGENT_BLIP_IDS = new Set<string>([
  'computer-use-gui-agent',
  'autonomous-swe-agents',
  'unconstrained-multi-agent-chat',
  'agentic-sag2',
]);

const HEAVY_TRAINING_BLIP_IDS = new Set<string>([
  'sparse-moe',
  'muon-optimizer',
  'fp8-mixed-precision',
]);

/**
 * 过滤并去重合法的雷达技术点 ID（保持输入顺序）。
 */
export function sanitizeRadarStackIds(
  ids: ReadonlyArray<string>,
  blips: ReadonlyArray<RadarBlipStatic> = RADAR_BLIPS,
): string[] {
  const validSet = new Set(blips.map((b) => b.id));
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of ids) {
    if (typeof id === 'string' && validSet.has(id) && !seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  }
  return result;
}

/**
 * 评估团队所选 AI 技术栈组合：输出成熟度稳健分（0~100）、四象限覆盖均衡度及智能架构风险预警。
 */
export function evaluateRadarStack(
  selectedIdsInput: ReadonlyArray<string>,
  blips: ReadonlyArray<RadarBlipStatic> = RADAR_BLIPS,
): RadarStackEvaluation {
  const byId = new Map<string, RadarBlipStatic>();
  for (const b of blips) byId.set(b.id, b);

  const selectedIds = sanitizeRadarStackIds(selectedIdsInput, blips);
  const selectedBlips = selectedIds
    .map((id) => byId.get(id))
    .filter((b): b is RadarBlipStatic => Boolean(b));

  const quadrantCounts: Record<RadarQuadrantId, number> = {
    architecture: 0,
    inference: 0,
    alignment: 0,
    agents: 0,
  };
  const ringCounts: Record<RadarRingId, number> = {
    adopt: 0,
    trial: 0,
    assess: 0,
    hold: 0,
  };

  for (const b of selectedBlips) {
    quadrantCounts[b.quadrant] += 1;
    ringCounts[b.ring] += 1;
  }

  const totalCount = selectedBlips.length;
  const coveredQuadrants = RADAR_QUADRANTS.filter((q) => quadrantCounts[q.id] > 0).length;

  if (totalCount === 0) {
    return {
      selectedBlips: [],
      selectedIds: [],
      totalCount: 0,
      robustnessScore: 0,
      grade: 'empty',
      gradeLabel: '待选型',
      quadrantBalanceScore: 0,
      coveredQuadrants: 0,
      quadrantCounts,
      ringCounts,
      risks: [],
      criticalCount: 0,
      warningCount: 0,
      infoCount: 0,
      matchedPresetId: null,
    };
  }

  // 1. 四象限覆盖均衡度（0~100）：覆盖广度 70% + 分布均匀度 30%
  const maxQuadCount = Math.max(...Object.values(quadrantCounts));
  const maxShare = maxQuadCount / totalCount;
  const evenness =
    coveredQuadrants <= 1 ? 0 : Math.max(0, Math.min(1, (1 - maxShare) / 0.75));
  const quadrantBalanceScore = Math.round((coveredQuadrants / 4) * 70 + evenness * 30);

  // 2. 智能架构冲突与反模式风险扫描
  const selectedSet = new Set(selectedIds);
  const risks: StackRiskAlert[] = [];

  // 规则 1：勾选了 HOLD 谨慎避坑环技术点
  const holdBlips = selectedBlips.filter((b) => b.ring === 'hold');
  if (holdBlips.length > 0) {
    risks.push({
      id: 'hold-ring-selected',
      severity: 'critical',
      title: `包含 ${holdBlips.length} 项 HOLD 谨慎避坑技术`,
      detail: `当前组合引入了高反模式风险项：${holdBlips.map((b) => `「${b.shortName}」`).join('、')}，长期会造成 Token 成本失控、维护债激增或幻觉放大。`,
      suggestion: '建议立即替换为对应象限的 ADOPT/TRIAL 替代方案，存量系统需制定分阶段下线迁移计划。',
      relatedBlipIds: holdBlips.map((b) => b.id),
    });
  }

  // 规则 2：引入自主工具/终端/桌面执行能力却未配 MCP 只读安全沙箱
  const autoExecBlips = selectedBlips.filter((b) => AUTONOMOUS_EXECUTION_BLIP_IDS.has(b.id));
  if (autoExecBlips.length > 0 && !selectedSet.has('mcp-tool-protocol')) {
    risks.push({
      id: 'autonomous-agent-without-sandbox',
      severity: 'critical',
      title: '引入自主执行能力却缺少安全沙箱隔离',
      detail: `已勾选 ${autoExecBlips.map((b) => `「${b.shortName}」`).join('、')}，但未配置「MCP + 只读沙箱」，存在 Prompt 注入触发越权写入、误删数据或凭证外泄的高危风险。`,
      suggestion: '强烈建议补充「MCP 标准化工具协议与只读沙箱」，落实 --read-only 容器挂载与 PreToolUse 白名单审批。',
      relatedBlipIds: [...autoExecBlips.map((b) => b.id), 'mcp-tool-protocol'],
    });
  }

  // 规则 3：勾选多步 Agent / 检索智能体却缺少确定性状态机 Harness
  const orchestratedBlips = selectedBlips.filter((b) => ORCHESTRATED_AGENT_BLIP_IDS.has(b.id));
  if (orchestratedBlips.length > 0 && !selectedSet.has('structured-agent-harness')) {
    risks.push({
      id: 'agent-without-deterministic-harness',
      severity: 'warning',
      title: '智能体链路缺少确定性状态机 Harness 护栏',
      detail: `已引入 ${orchestratedBlips.map((b) => `「${b.shortName}」`).join('、')}，但缺少「状态机 Agent Harness」进行步数上限、结构闸门与失败回退编排。`,
      suggestion: '建议接入 LangGraph / DAG 状态机 Harness，将重试、预算上限与验收闸门固化在确定性代码中。',
      relatedBlipIds: [...orchestratedBlips.map((b) => b.id), 'structured-agent-harness'],
    });
  }

  // 规则 4：同时混用盲目向量库与轻量零向量检索架构（检索栈冲突冗余）
  if (
    selectedSet.has('dense-vector-db-bloat') &&
    (selectedSet.has('agentic-sag2') || selectedSet.has('sqlite-wal-fts5'))
  ) {
    risks.push({
      id: 'retrieval-stack-duplication',
      severity: 'warning',
      title: '检索基础设施存在双轨冗余冲突',
      detail: '同时勾选了重型「盲目堆砌向量库」与轻量词法/超图检索（SQLite FTS5 / Agentic-SAG2），会导致双份索引同步漂移与不必要内存开销。',
      suggestion: '中小规模语料建议收敛至 SQLite FTS5 + Agentic-SAG2 单轨架构，移出冗余向量库。',
      relatedBlipIds: ['dense-vector-db-bloat', 'sqlite-wal-fts5', 'agentic-sag2'].filter((id) =>
        selectedSet.has(id),
      ),
    });
  }

  // 规则 5：前沿训练/架构未配底层 IO-Aware 注意力内核或现代批调度
  const heavyTrainBlips = selectedBlips.filter((b) => HEAVY_TRAINING_BLIP_IDS.has(b.id));
  if (
    heavyTrainBlips.length > 0 &&
    !selectedSet.has('flash-attention') &&
    !selectedSet.has('continuous-batching-chunked-prefill')
  ) {
    risks.push({
      id: 'frontier-model-missing-kernel-base',
      severity: 'warning',
      title: '前沿训练/稀疏架构缺少底层算子与调度基座',
      detail: `选用了 ${heavyTrainBlips.map((b) => `「${b.shortName}」`).join('、')}，但未勾选「FlashAttention」或「连续批处理 + 分块预填充」，容易被 HBM 带宽墙与长尾排队吞噬收益。`,
      suggestion: '优先夯实 FlashAttention-2/3 与 Continuous Batching 基座，再叠加 Muon / FP8 等进阶优化。',
      relatedBlipIds: [...heavyTrainBlips.map((b) => b.id), 'flash-attention'],
    });
  }

  // 规则 6：直接引入 PD 分离却未勾选 Chunked Prefill 底座
  if (
    selectedSet.has('pd-disaggregation') &&
    !selectedSet.has('continuous-batching-chunked-prefill')
  ) {
    risks.push({
      id: 'pd-disaggregation-without-chunked-prefill',
      severity: 'warning',
      title: '跳过 Chunked Prefill 直接引入 PD 分离复杂度过高',
      detail: 'PD 分离依赖高速 RDMA/IB 互联与跨节点 KV 传输调度，若未先启用单节点 Continuous Batching + Chunked Prefill，投入产出比偏低。',
      suggestion: '先在 vLLM / SGLang 启用 Chunked Prefill 压榨单机吞吐，日活进入多机瓶颈后再演进 PD 分离。',
      relatedBlipIds: ['pd-disaggregation', 'continuous-batching-chunked-prefill'],
    });
  }

  // 规则 7：ASSESS 前沿探索占比过高（>= 50% 且 >= 2 项）
  if (ringCounts.assess >= 2 && ringCounts.assess / totalCount >= 0.5) {
    risks.push({
      id: 'excessive-assess-ratio',
      severity: 'warning',
      title: '前沿探索项（ASSESS）占比过高，工程确定性偏弱',
      detail: `当前有 ${ringCounts.assess}/${totalCount} 项处于 ASSESS 环（工具链尚在快速演进），直接进入主干生产链路的排障与升级风险较高。`,
      suggestion: '建议控制 ASSESS 技术占比在 30% 以内，核心主干优先锚定 ADOPT 环基建，将前沿项隔离在可回滚实验分支。',
      relatedBlipIds: selectedBlips.filter((b) => b.ring === 'assess').map((b) => b.id),
    });
  }

  // 规则 8：启用测试时计算扩展却未配 KV 前缀复用或批调度（长思考链成本提醒）
  if (
    selectedSet.has('test-time-compute-scaling') &&
    !selectedSet.has('kv-cache-quant-prefix') &&
    !selectedSet.has('continuous-batching-chunked-prefill')
  ) {
    risks.push({
      id: 'test-time-scaling-latency-budget',
      severity: 'info',
      title: '深度思考扩展需配套显存与前缀缓存预算控制',
      detail: '「测试时计算扩展」会显著拉长输出 Token 长度，缺少前缀复用或连续批调度时容易在高峰期引发 TTFT/TPOT 抖动。',
      suggestion: '建议配合「前缀复用 + KV量化」或「连续批处理 + 分块预填充」，并对简单请求默认关闭深度思考。',
      relatedBlipIds: ['test-time-compute-scaling', 'kv-cache-quant-prefix'],
    });
  }

  // 规则 9：选型超过 3 项但仅覆盖单一象限（全栈盲区提示）
  if (totalCount >= 3 && coveredQuadrants === 1) {
    const onlyQuad = RADAR_QUADRANTS.find((q) => quadrantCounts[q.id] > 0)!;
    risks.push({
      id: 'single-quadrant-blindspot',
      severity: 'info',
      title: `选型集中于「${onlyQuad.shortTitle}」单象限，存在全栈盲区`,
      detail: `已选 ${totalCount} 项全部位于同一象限，尚未覆盖推理调度、对齐验真或智能体安全边界等配套环节。`,
      suggestion: '建议至少补齐 1~2 项推理基础设施与安全/对齐基座（如 Chunked Prefill、MCP 只读沙箱或 DPO/RLVR）。',
      relatedBlipIds: selectedIds.slice(0, 3),
    });
  }

  // 3. 综合成熟度稳健分（0~100）
  const baseMaturity =
    selectedBlips.reduce((sum, b) => sum + RING_MATURITY_WEIGHT[b.ring], 0) / totalCount;
  const coverageBonus = coveredQuadrants >= 3 ? 5 : coveredQuadrants === 2 ? 2 : 0;

  let criticalCount = 0;
  let warningCount = 0;
  let infoCount = 0;
  for (const r of risks) {
    if (r.severity === 'critical') criticalCount += 1;
    else if (r.severity === 'warning') warningCount += 1;
    else infoCount += 1;
  }

  const extraHoldPenalty = Math.max(0, holdBlips.length - 1) * 8;
  const riskPenalty = criticalCount * 18 + warningCount * 8 + infoCount * 2 + extraHoldPenalty;
  const robustnessScore = Math.max(
    0,
    Math.min(100, Math.round(baseMaturity + coverageBonus - riskPenalty)),
  );

  let grade: StackGradeLevel = 'C';
  let gradeLabel = '高风险警示';
  if (robustnessScore >= 85) {
    grade = 'S';
    gradeLabel = '生产稳健';
  } else if (robustnessScore >= 70) {
    grade = 'A';
    gradeLabel = '均衡可控';
  } else if (robustnessScore >= 50) {
    grade = 'B';
    gradeLabel = '需灰度收敛';
  }

  // 检查是否精确匹配某套官方预设
  let matchedPresetId: RadarStackPresetId | null = null;
  for (const preset of RADAR_STACK_PRESETS) {
    if (
      preset.blipIds.length === selectedIds.length &&
      preset.blipIds.every((id) => selectedSet.has(id))
    ) {
      matchedPresetId = preset.id;
      break;
    }
  }

  return {
    selectedBlips,
    selectedIds,
    totalCount,
    robustnessScore,
    grade,
    gradeLabel,
    quadrantBalanceScore,
    coveredQuadrants,
    quadrantCounts,
    ringCounts,
    risks,
    criticalCount,
    warningCount,
    infoCount,
    matchedPresetId,
  };
}

/**
 * 从 localStorage 安全读取持久化团队技术栈（SSR/隐私模式/损坏 JSON 均安全降级）。
 */
export function loadRadarStackFromStorage(
  storage?: Pick<Storage, 'getItem'> | null,
  blips: ReadonlyArray<RadarBlipStatic> = RADAR_BLIPS,
): { blipIds: string[]; stackName: string } {
  const defaultState = { blipIds: [] as string[], stackName: '' };
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (!store) return defaultState;
    const raw = store.getItem(RADAR_STACK_STORAGE_KEY);
    if (!raw) return defaultState;
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return { blipIds: sanitizeRadarStackIds(parsed, blips), stackName: '' };
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Partial<PersistedRadarStack>;
      const ids = Array.isArray(obj.blipIds) ? sanitizeRadarStackIds(obj.blipIds, blips) : [];
      const stackName = typeof obj.stackName === 'string' ? obj.stackName.slice(0, 60) : '';
      return { blipIds: ids, stackName };
    }
    return defaultState;
  } catch {
    return defaultState;
  }
}

/**
 * 将团队技术栈持久化写入 localStorage['devlog:radar-stack:v1']。
 */
export function saveRadarStackToStorage(
  blipIds: ReadonlyArray<string>,
  stackName = '',
  storage?: Pick<Storage, 'setItem'> | null,
): boolean {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (!store) return false;
    const payload: PersistedRadarStack = {
      version: 1,
      blipIds: sanitizeRadarStackIds(blipIds),
      stackName: stackName.trim().slice(0, 60),
      updatedAt: new Date().toISOString(),
    };
    store.setItem(RADAR_STACK_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function escapeMdCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

/**
 * 一键生成标准《Architecture Decision Record (ADR)：2026 团队 AI 技术栈选型评估报告 (.md)》。
 */
export function buildStackAdrMarkdown(
  evaluation: RadarStackEvaluation,
  options?: { stackName?: string; date?: string; origin?: string },
): string {
  const dateStr = options?.date || new Date().toISOString().slice(0, 10);
  const presetName = evaluation.matchedPresetId
    ? RADAR_STACK_PRESETS.find((p) => p.id === evaluation.matchedPresetId)?.name
    : null;
  const stackTitle =
    options?.stackName?.trim() || presetName || '2026 团队 AI 技术栈选型方案';
  const adrStatus =
    evaluation.criticalCount > 0
      ? 'Needs Revision（含高危风险待整改）'
      : evaluation.warningCount > 0
        ? 'Proposed（建议灰度验证）'
        : 'Accepted Candidate（可推进落地）';

  const lines: string[] = [
    `# Architecture Decision Record (ADR)：2026 团队 AI 技术栈选型评估报告`,
    '',
    `- **ADR 编号**：\`ADR-${dateStr.replace(/-/g, '')}-AI-STACK\``,
    `- **方案名称**：${stackTitle}`,
    `- **评估日期**：${dateStr}`,
    `- **决策状态**：${adrStatus}`,
    `- **成熟度稳健分**：**${evaluation.robustnessScore} / 100**（评级：${evaluation.grade} · ${evaluation.gradeLabel}）`,
    `- **四象限覆盖均衡度**：**${evaluation.quadrantBalanceScore} / 100**（覆盖 ${evaluation.coveredQuadrants} / 4 个技术象限）`,
    `- **选型规模**：共 ${evaluation.totalCount} 项技术点（ADOPT ${evaluation.ringCounts.adopt} · TRIAL ${evaluation.ringCounts.trial} · ASSESS ${evaluation.ringCounts.assess} · HOLD ${evaluation.ringCounts.hold}）`,
    '',
    '## 1. 背景与选型上下文 (Context)',
    '',
    '基于 DevLog 2026 AI 工程技术雷达四象限（架构与基座 / 推理与系统 / RL 与后训练 / 智能体与具身）× 四环（ADOPT / TRIAL / ASSESS / HOLD）评估体系，对团队拟定技术栈进行成熟度、覆盖均衡性与架构反模式审计：',
    '',
    '| 技术象限 | 已选数量 | 占比 | 覆盖状态 |',
    '|---|---:|---:|---|',
  ];

  for (const q of RADAR_QUADRANTS) {
    const cnt = evaluation.quadrantCounts[q.id];
    const pct = evaluation.totalCount > 0 ? `${Math.round((cnt / evaluation.totalCount) * 100)}%` : '0%';
    lines.push(`| ${q.title} (${q.english}) | ${cnt} | ${pct} | ${cnt > 0 ? '✅ 已覆盖' : '⚪ 未覆盖'} |`);
  }

  lines.push('', '## 2. 拟定技术栈清单 (Decision)', '');
  if (evaluation.selectedBlips.length === 0) {
    lines.push('> 当前尚未勾选任何技术点，请在 `/radar` 雷达图或目录中勾选后重新导出。');
  } else {
    lines.push('| # | 技术点 | 所属象限 | 雷达环级 | 核心工程收益 | 落地隐性成本 |');
    lines.push('|---:|---|---|---|---|---|');
    for (const blip of evaluation.selectedBlips) {
      lines.push(
        `| ${String(blip.index).padStart(2, '0')} | **${escapeMdCell(blip.name)}** | ${QUADRANT_MAP[blip.quadrant].shortTitle} | \`${RING_MAP[blip.ring].code}\` ${RING_MAP[blip.ring].shortLabel} | ${escapeMdCell(blip.coreGain)} | ${escapeMdCell(blip.hiddenCost)} |`,
      );
    }
  }

  lines.push('', '## 3. 智能架构冲突与风险预警 (Risk & Anti-Pattern Audit)', '');
  if (evaluation.risks.length === 0) {
    lines.push('- ✅ **未检测到高危架构冲突或 HOLD 反模式**：当前技术栈组合成熟度与安全护栏匹配良好。');
  } else {
    const sevIcon: Record<StackRiskSeverity, string> = {
      critical: '🔴 [高危拦截]',
      warning: '🟠 [架构警示]',
      info: '🔵 [均衡建议]',
    };
    for (const risk of evaluation.risks) {
      lines.push(`### ${sevIcon[risk.severity]} ${risk.title}`);
      lines.push(`- **风险详情**：${risk.detail}`);
      lines.push(`- **整改建议**：${risk.suggestion}`);
      lines.push('');
    }
  }

  lines.push('## 4. 分阶段工程落地路线 (Consequences & Rollout Plan)', '');
  const phases: Array<{ ring: RadarRingId; heading: string }> = [
    { ring: 'adopt', heading: 'P0 · 立即标准化落地（ADOPT 主力采纳）' },
    { ring: 'trial', heading: 'P1 · 受控业务线灰度验证（TRIAL 工程试水）' },
    { ring: 'assess', heading: 'P2 · 独立原型与基准评估（ASSESS 前沿跟进）' },
    { ring: 'hold', heading: '⛔ 强制整改与替代清退（HOLD 谨慎避坑）' },
  ];

  for (const phase of phases) {
    const items = evaluation.selectedBlips.filter((b) => b.ring === phase.ring);
    if (items.length === 0) continue;
    lines.push(`### ${phase.heading}`);
    for (const item of items) {
      lines.push(`- **${item.name}**：${item.verdict}`);
    }
    lines.push('');
  }

  const origin = options?.origin ? options.origin.replace(/\/$/, '') : '';
  lines.push('## 5. 参考与溯源 (References)', '');
  lines.push(`- DevLog 2026 AI 技术雷达：${origin ? `${origin}/radar` : '/radar'}`);
  lines.push(`- 技术横向对决工作台：${origin ? `${origin}/compare` : '/compare'}`);
  lines.push(`- 交互式算法实测实验室：${origin ? `${origin}/lab` : '/lab'}`);
  lines.push('');

  return lines.join('\n');
}

/**
 * 构造一键唤醒小魄罗（poro-ask）对当前团队技术栈执行 CTO 级架构评审的提示词。
 */
export function buildStackPoroPrompt(
  evaluation: RadarStackEvaluation,
  stackName?: string,
): string {
  const title = stackName?.trim() || '我的 2026 团队 AI 技术栈';
  const techList = evaluation.selectedBlips
    .map((b) => `${b.shortName} [${RING_MAP[b.ring].code}/${QUADRANT_MAP[b.quadrant].shortTitle}]`)
    .join('、');
  const riskSummary =
    evaluation.risks.length > 0
      ? evaluation.risks.map((r) => `[${r.severity.toUpperCase()}] ${r.title}`).join('；')
      : '暂无自动检测出的冲突风险';

  return (
    `请以资深 AI 系统架构师视角，结合 DevLog 站内工程实证文章，为「${title}」做一次深度架构评审（ADR Review）：\n` +
    `- 已选技术栈（${evaluation.totalCount} 项）：${techList}\n` +
    `- 雷达评估得分：成熟度稳健分 ${evaluation.robustnessScore}/100（${evaluation.gradeLabel}），四象限覆盖均衡度 ${evaluation.quadrantBalanceScore}/100（覆盖 ${evaluation.coveredQuadrants}/4 象限）\n` +
    `- 自动风险扫描：${riskSummary}\n\n` +
    `请重点帮我评估：\n` +
    `1. 这套组合是否存在隐蔽的算力瓶颈、研发运维过载或安全盲区？\n` +
    `2. 给出 30/60/90 天分阶段落地顺序与关键验收指标（TTFT/TPOT/Pass@1/安全红线）。\n` +
    `3. 推荐 2~3 篇站内最匹配的深度实战文章直达链接。`
  );
}
