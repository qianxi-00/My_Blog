/**
 * 分布式大模型训练与基础设施工程计算器物理引擎（零外部依赖、纯确定性推导）
 *
 * 严格依据公开论文公式推导：
 * 1. ZeRO-1/2/3 显存切分：Rajbhandari et al., "ZeRO: Memory Optimizations Toward Training Trillion Parameter Models" (arXiv:1910.02054)
 * 2. 3D 并行 & Selective Checkpointing：Narayanan et al. (arXiv:2104.04473) & Korthikanti et al., Megatron-LM (arXiv:2205.05198)
 * 3. FlashAttention O(S) 激活显存：Dao et al. (arXiv:2205.14135 / arXiv:2307.08691)
 * 4. Chinchilla 6ND 算力缩放定律：Hoffmann et al. (arXiv:2203.15556)
 * 5. Muon 正交化动量优化器（8Ψ vs AdamW 12Ψ）：Jordan et al. 2024 / Kimi Moonlight (arXiv:2502.16982)
 * 6. NCCL Ring / Double-Binary-Tree 集合通信与 algbw/busbw：Thakur et al. & NVIDIA nccl-tests 规范
 * 7. Agentic-SAG2 零向量 SQLite FTS5 vs HNSW 稠密向量库 TCO：arXiv:2610.22588v2 & Malkov et al. (arXiv:1603.09320)
 */

// ============================================================================
// 公共类型与站内深度文章引用
// ============================================================================

export type CalculatorTabId = 'training' | 'collective' | 'tco' | 'serving';

export interface ArticleCitation {
  id: string;
  title: string;
  url: string;
  paperRef: string;
  highlight: string;
}

export const SYSTEM_ARTICLE_CITATIONS: ReadonlyArray<ArticleCitation> = [
  {
    id: 'zero',
    title: 'ZeRO-1/2/3 显存切分与 16Ψ 优化器状态推导',
    url: '/articles/137',
    paperRef: 'arXiv:1910.02054',
    highlight: '详解 P_os / P_os+g / P_os+g+p 三阶段切分与通信量对比',
  },
  {
    id: 'muon',
    title: 'Muon 优化器：Newton-Schulz 正交化动量如何砍掉 33% 优化器显存',
    url: '/articles/142',
    paperRef: 'arXiv:2502.16982',
    highlight: '剖析 AdamW 12Ψ vs Muon 8Ψ 显存收益与矩阵谱范数收敛动力学',
  },
  {
    id: 'flash-attention',
    title: 'FlashAttention I/O 感知分块与 O(S) 激活显存革命',
    url: '/articles/135',
    paperRef: 'arXiv:2205.14135',
    highlight: '拆解如何消除 5·a·s²·b 平方级注意力矩阵显存爆炸',
  },
];

export function normalizeCalculatorTab(raw: string | null | undefined): CalculatorTabId {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'collective' || val === 'comm' || val === 'nccl' || val === 'nvlink') {
    return 'collective';
  }
  if (val === 'tco' || val === 'sag2' || val === 'rag' || val === 'vector') {
    return 'tco';
  }
  if (
    val === 'serving' ||
    val === 'vllm' ||
    val === 'sglang' ||
    val === 'roi' ||
    val === 'breakeven' ||
    val === 'inference'
  ) {
    return 'serving';
  }
  return 'training';
}

// ============================================================================
// 计算器 1：分布式训练显存切分与集群工期规划器（ZeRO × TP × PP × Muon）
// ============================================================================

export type TrainingPrecision = 'bf16' | 'fp8';
export type OptimizerKind = 'adamw' | 'muon' | 'lora' | 'qlora';
export type ZeroStage = 'dp' | 'zero1' | 'zero2' | 'zero3';
export type RecomputeMode = 'none' | 'selective' | 'full';
export type ClusterGpuId =
  | 'b200-sxm'
  | 'h200-sxm'
  | 'h100-sxm'
  | 'h800-sxm'
  | 'a800-sxm'
  | 'rtx-5090'
  | 'rtx-4090';

export interface ClusterGpuSpec {
  id: ClusterGpuId;
  name: string;
  shortName: string;
  vramGB: number;
  bf16Tflops: number;
  fp8Tflops: number;
  supportsNativeFp8: boolean;
  nvlinkBidirGBs: number;
  interconnectLabel: string;
  hourlyUsd: number;
}

export const CLUSTER_GPU_SPECS: ReadonlyArray<ClusterGpuSpec> = [
  {
    id: 'b200-sxm',
    name: 'NVIDIA B200 192GB SXM6',
    shortName: 'B200 192G',
    vramGB: 192,
    bf16Tflops: 2250,
    fp8Tflops: 4500,
    supportsNativeFp8: true,
    nvlinkBidirGBs: 1800,
    interconnectLabel: 'NVLink 5.0 · 1800 GB/s',
    hourlyUsd: 6.5,
  },
  {
    id: 'h200-sxm',
    name: 'NVIDIA H200 141GB SXM5',
    shortName: 'H200 141G',
    vramGB: 141,
    bf16Tflops: 989,
    fp8Tflops: 1979,
    supportsNativeFp8: true,
    nvlinkBidirGBs: 900,
    interconnectLabel: 'NVLink 4.0 · 900 GB/s',
    hourlyUsd: 3.8,
  },
  {
    id: 'h100-sxm',
    name: 'NVIDIA H100 80GB SXM5',
    shortName: 'H100 80G',
    vramGB: 80,
    bf16Tflops: 989,
    fp8Tflops: 1979,
    supportsNativeFp8: true,
    nvlinkBidirGBs: 900,
    interconnectLabel: 'NVLink 4.0 · 900 GB/s',
    hourlyUsd: 3.2,
  },
  {
    id: 'h800-sxm',
    name: 'NVIDIA H800 80GB SXM5',
    shortName: 'H800 80G',
    vramGB: 80,
    bf16Tflops: 989,
    fp8Tflops: 1979,
    supportsNativeFp8: true,
    nvlinkBidirGBs: 400,
    interconnectLabel: 'NVLink 降频 · 400 GB/s',
    hourlyUsd: 2.6,
  },
  {
    id: 'a800-sxm',
    name: 'NVIDIA A800 80GB SXM4',
    shortName: 'A800 80G',
    vramGB: 80,
    bf16Tflops: 312,
    fp8Tflops: 312,
    supportsNativeFp8: false,
    nvlinkBidirGBs: 400,
    interconnectLabel: 'NVLink 3.0 · 400 GB/s',
    hourlyUsd: 1.6,
  },
  {
    id: 'rtx-5090',
    name: 'NVIDIA RTX 5090 32GB',
    shortName: 'RTX 5090 32G',
    vramGB: 32,
    bf16Tflops: 209,
    fp8Tflops: 419,
    supportsNativeFp8: true,
    nvlinkBidirGBs: 128,
    interconnectLabel: 'PCIe 5.0 x16 · 128 GB/s',
    hourlyUsd: 0.65,
  },
  {
    id: 'rtx-4090',
    name: 'NVIDIA RTX 4090 24GB',
    shortName: 'RTX 4090 24G',
    vramGB: 24,
    bf16Tflops: 165,
    fp8Tflops: 330,
    supportsNativeFp8: true,
    nvlinkBidirGBs: 64,
    interconnectLabel: 'PCIe 4.0 x16 · 64 GB/s',
    hourlyUsd: 0.45,
  },
];

export function getClusterGpuSpec(id: ClusterGpuId): ClusterGpuSpec {
  return (
    CLUSTER_GPU_SPECS.find((g) => g.id === id) ??
    CLUSTER_GPU_SPECS.find((g) => g.id === 'h800-sxm') ??
    CLUSTER_GPU_SPECS[0]
  );
}

export interface TrainingModelPreset {
  id: string;
  label: string;
  badge: string;
  totalParamsB: number;
  activeParamsB: number;
  isMoE: boolean;
  numLayers: number;
  hiddenSize: number;
  numHeads: number;
  defaultSeqLength: number;
  defaultTokensT: number;
  recommendedTp: number;
  recommendedPp: number;
  recommendedZero: ZeroStage;
  recommendedGpus: number;
  recommendedGpuId: ClusterGpuId;
}

export const TRAINING_MODEL_PRESETS: ReadonlyArray<TrainingModelPreset> = [
  {
    id: 'gemma4-e4b',
    label: 'Gemma-4-E4B 4B 端侧',
    badge: 'Dense 4B',
    totalParamsB: 4,
    activeParamsB: 4,
    isMoE: false,
    numLayers: 34,
    hiddenSize: 2560,
    numHeads: 16,
    defaultSeqLength: 8192,
    defaultTokensT: 2.0,
    recommendedTp: 1,
    recommendedPp: 1,
    recommendedZero: 'dp',
    recommendedGpus: 4,
    recommendedGpuId: 'rtx-5090',
  },
  {
    id: 'qwen4-35b-a3b',
    label: 'Qwen4-35B-A3B 稀疏小 MoE',
    badge: 'MoE 3B Act',
    totalParamsB: 35,
    activeParamsB: 3,
    isMoE: true,
    numLayers: 48,
    hiddenSize: 2048,
    numHeads: 32,
    defaultSeqLength: 8192,
    defaultTokensT: 4.0,
    recommendedTp: 2,
    recommendedPp: 1,
    recommendedZero: 'zero2',
    recommendedGpus: 32,
    recommendedGpuId: 'h800-sxm',
  },
  {
    id: 'qwen38-27b',
    label: 'Qwen3.8-27B 生产主力',
    badge: 'Dense 27B',
    totalParamsB: 27,
    activeParamsB: 27,
    isMoE: false,
    numLayers: 64,
    hiddenSize: 5120,
    numHeads: 40,
    defaultSeqLength: 8192,
    defaultTokensT: 6.0,
    recommendedTp: 4,
    recommendedPp: 1,
    recommendedZero: 'zero2',
    recommendedGpus: 128,
    recommendedGpuId: 'h800-sxm',
  },
  {
    id: 'llama4-scout',
    label: 'Llama-4-Scout 109B-A17B',
    badge: 'MoE 17B Act',
    totalParamsB: 109,
    activeParamsB: 17,
    isMoE: true,
    numLayers: 48,
    hiddenSize: 5120,
    numHeads: 40,
    defaultSeqLength: 8192,
    defaultTokensT: 10.0,
    recommendedTp: 4,
    recommendedPp: 2,
    recommendedZero: 'zero1',
    recommendedGpus: 256,
    recommendedGpuId: 'h200-sxm',
  },
  {
    id: 'deepseek-671b-moe',
    label: 'DeepSeek-V4.1 671B MLA MoE',
    badge: 'MoE 37B Act',
    totalParamsB: 671,
    activeParamsB: 37,
    isMoE: true,
    numLayers: 61,
    hiddenSize: 7168,
    numHeads: 128,
    defaultSeqLength: 4096,
    defaultTokensT: 14.8,
    recommendedTp: 4,
    recommendedPp: 16,
    recommendedZero: 'zero1',
    recommendedGpus: 2048,
    recommendedGpuId: 'h200-sxm',
  },
];

export interface TrainingPlanInput {
  totalParamsB: number; // 0.5 ~ 671
  activeParamsB: number; // <= totalParamsB (MoE active params)
  isMoE: boolean;
  numLayers: number; // 12 ~ 128
  hiddenSize: number; // 768 ~ 16384
  numHeads: number; // 8 ~ 128
  microBatchSize: number; // 1 ~ 32
  seqLength: number; // 1024 ~ 65536
  precision: TrainingPrecision;
  optimizer: OptimizerKind;
  zeroStage: ZeroStage;
  tp: number; // 1 | 2 | 4 | 8
  pp: number; // 1 | 2 | 4 | 8 | 16
  recompute: RecomputeMode;
  gpuId: ClusterGpuId;
  numGpus: number; // 1 ~ 16384
  totalTokensT: number; // 0.1 ~ 15 (Trillions)
  targetMfuPct: number; // 30 ~ 55 (%)
}

export interface MemoryBreakdownGB {
  weightsGB: number;
  gradientsGB: number;
  optimizerGB: number;
  activationsGB: number;
  commBufferGB: number;
  totalPerGpuGB: number;
}

export interface TrainingPlanResult {
  gpu: ClusterGpuSpec;
  tp: number;
  pp: number;
  dp: number;
  topologyValid: boolean;
  topologyWarning: string | null;
  memory: MemoryBreakdownGB;
  vramCapacityGB: number;
  vramUtilizationPct: number;
  headroomGB: number;
  isOom: boolean;
  oomOverflowGB: number;
  /** 当前并行策略下（保持安全余量 92%）推荐最小 GPU 数；若无法通过扩 DP 解决则给出升级 ZeRO-3 后的最小卡数 */
  recommendedMinGpus: number;
  requiresHigherParallelism: boolean;
  recommendedUpgradeHint: string;
  /** 相比 AdamW 12Ψ，切换到 Muon 8Ψ 单卡可省下的显存 (GB) */
  muonSavingsPerGpuGB: number;
  /** 算力与工期（Chinchilla 6ND / Full Recompute 8ND / LoRA 4ND） */
  flopsMultiplier: number;
  totalFlops: number;
  pflopsDays: number;
  peakClusterPflops: number;
  effectiveClusterPflops: number;
  totalHours: number;
  totalDays: number;
  durationDaysPart: number;
  durationHoursPart: number;
  estimatedRentalUsd: number;
  chinchillaOptimalTokensT: number;
  tokensToChinchillaRatio: number;
  ppBubbleRatioPct: number;
  bytesPerParamModelStates: number;
}

const BYTES_PER_GIB = 1024 ** 3;
const PFLOPS_DAY_FLOPS = 1e15 * 86400; // 8.64e19 FLOPs

const LORA_TRAINABLE_FRACTION = 0.02;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

/**
 * 计算给定并行切分下的单卡五维显存（GB）
 */
function computePerGpuMemoryGB(
  input: TrainingPlanInput,
  dp: number,
  gpu: ClusterGpuSpec,
  overrideZero?: ZeroStage,
  overrideOptimizer?: OptimizerKind,
): MemoryBreakdownGB {
  const zeroStage = overrideZero ?? input.zeroStage;
  const optimizer = overrideOptimizer ?? input.optimizer;

  const totalParams = clamp(input.totalParamsB, 0.1, 2000) * 1e9;
  const numLayers = clamp(Math.round(input.numLayers), 1, 256);
  const hiddenSize = clamp(Math.round(input.hiddenSize), 256, 32768);
  const numHeads = clamp(Math.round(input.numHeads), 1, 256);
  const b = clamp(input.microBatchSize, 1, 128);
  const s = clamp(input.seqLength, 128, 131072);
  const tp = clamp(Math.round(input.tp), 1, 16);
  const pp = clamp(Math.round(input.pp), 1, 32);
  const mp = tp * pp;

  // 1. 权重 / 梯度 / 优化器总字节（未切分前）
  // 参考 ZeRO arXiv:1910.02054 §3 + Muon arXiv:2502.16982
  let totalWeightBytes: number;
  let totalGradBytes: number;
  let totalOptBytes: number;

  if (optimizer === 'qlora') {
    // NF4 4-bit 量化基座 (~0.55 B/param 含双量化 scale) + 2% BF16 LoRA 适配器
    totalWeightBytes = totalParams * 0.55 + totalParams * LORA_TRAINABLE_FRACTION * 2;
    totalGradBytes = totalParams * LORA_TRAINABLE_FRACTION * 2;
    totalOptBytes = totalParams * LORA_TRAINABLE_FRACTION * 12;
  } else if (optimizer === 'lora') {
    // 冻结基座（BF16=2B / FP8=1B）+ 2% 可训练适配器
    const baseBytes = input.precision === 'fp8' ? 1 : 2;
    totalWeightBytes = totalParams * baseBytes + totalParams * LORA_TRAINABLE_FRACTION * 2;
    totalGradBytes = totalParams * LORA_TRAINABLE_FRACTION * 2;
    totalOptBytes = totalParams * LORA_TRAINABLE_FRACTION * 12;
  } else {
    // 全参混合精度训练
    const weightBytesPerParam = input.precision === 'fp8' ? 1 : 2;
    const gradBytesPerParam = 2; // BF16 梯度累加
    // AdamW: FP32 master(4) + m(4) + v(4) = 12Ψ; Muon: FP32 master(4) + M(4) = 8Ψ (省二阶矩 v_t)
    const optBytesPerParam = optimizer === 'muon' ? 8 : 12;

    totalWeightBytes = totalParams * weightBytesPerParam;
    totalGradBytes = totalParams * gradBytesPerParam;
    totalOptBytes = totalParams * optBytesPerParam;
  }

  // 2. ZeRO-1/2/3 × TP × PP 切分因子
  const weightDiv = zeroStage === 'zero3' ? mp * dp : mp;
  const gradDiv = zeroStage === 'zero2' || zeroStage === 'zero3' ? mp * dp : mp;
  const optDiv = zeroStage === 'dp' ? mp : mp * dp;

  const weightsGB = totalWeightBytes / weightDiv / BYTES_PER_GIB;
  const gradientsGB = totalGradBytes / gradDiv / BYTES_PER_GIB;
  const optimizerGB = totalOptBytes / optDiv / BYTES_PER_GIB;

  // 3. 激活值显存（Megatron-LM arXiv:2205.05198 §4.1-4.2 & FlashAttention arXiv:2205.14135）
  // 在 1F1B Pipeline 下，Stage 0 需驻留 pp 个在途 microbatch，L/pp × pp = L（由 TP + 序列并行切分）
  const actPrecisionScale = input.precision === 'fp8' ? 0.75 : 1.0;
  let perLayerActBytes: number;
  if (input.recompute === 'none') {
    // 完整保存：34·s·b·h + 5·a·s²·b (BF16 基准)
    perLayerActBytes = s * b * hiddenSize * (34 + (5 * numHeads * s) / hiddenSize) * actPrecisionScale;
  } else if (input.recompute === 'selective') {
    // Selective Recompute + FlashAttention：消除 O(s²) 注意力矩阵，仅保留线性层输入 ≈ 10·s·b·h
    perLayerActBytes = s * b * hiddenSize * 10 * actPrecisionScale;
  } else {
    // Full Activation Checkpointing：每层仅留输入隐状态 2·s·b·h，反传时单层重算工作区 +10·s·b·h
    perLayerActBytes = s * b * hiddenSize * 2 * actPrecisionScale;
  }

  const effectiveActLayers = numLayers; // 1F1B Stage-0 峰值等效层数
  const singleLayerBackwardWorkspace =
    input.recompute === 'full' ? (s * b * hiddenSize * 10 * actPrecisionScale) / tp : 0;
  const activationsBytes = (effectiveActLayers * perLayerActBytes) / tp + singleLayerBackwardWorkspace;
  const activationsGB = activationsBytes / BYTES_PER_GIB;

  // 4. 通信 Buffer & CUDA/PyTorch 运行时开销
  const cudaContextGB = gpu.vramGB <= 24 ? 0.9 : 1.5;
  const singleLayerParamBytes = (totalWeightBytes / numLayers) / tp;
  let zeroBufferGB = 0.6;
  if (zeroStage === 'zero1') {
    zeroBufferGB = 0.8;
  } else if (zeroStage === 'zero2') {
    zeroBufferGB = 1.0 + Math.min(2.0, (singleLayerParamBytes * 1.5) / BYTES_PER_GIB);
  } else if (zeroStage === 'zero3') {
    // ZeRO-3 需为 AllGather 参数预取与 ReduceScatter 梯度预留 2 层缓冲
    zeroBufferGB = 1.2 + Math.min(4.5, (singleLayerParamBytes * 2.5) / BYTES_PER_GIB);
  }
  const tpPpCommScratchGB = (tp > 1 ? 0.25 * tp : 0) + (pp > 1 ? 0.35 : 0) + (input.isMoE ? 1.2 : 0);
  const commBufferGB = cudaContextGB + zeroBufferGB + tpPpCommScratchGB;

  const totalPerGpuGB = weightsGB + gradientsGB + optimizerGB + activationsGB + commBufferGB;
  return {
    weightsGB,
    gradientsGB,
    optimizerGB,
    activationsGB,
    commBufferGB,
    totalPerGpuGB,
  };
}

export function calculateTrainingPlan(input: TrainingPlanInput): TrainingPlanResult {
  const gpu = getClusterGpuSpec(input.gpuId);
  const tp = clamp(Math.round(input.tp), 1, 8);
  const pp = clamp(Math.round(input.pp), 1, 16);
  const mp = tp * pp;
  const numGpus = clamp(Math.round(input.numGpus), 1, 16384);
  const rawDp = Math.floor(numGpus / mp);
  const dp = Math.max(1, rawDp);

  let topologyValid = true;
  let topologyWarning: string | null = null;
  if (numGpus < mp) {
    topologyValid = false;
    topologyWarning = `集群卡数 (${numGpus}) 小于模型并行度 TP×PP (${tp}×${pp}=${mp})，已按最小 DP=1 推演单卡显存，请扩充卡数至 ≥${mp} 卡。`;
  } else if (numGpus % mp !== 0) {
    topologyValid = false;
    topologyWarning = `集群卡数 (${numGpus}) 不能被 TP×PP (${mp}) 整除，存在 ${numGpus % mp} 张闲置卡（有效 DP=${dp}）。`;
  } else if (tp > 8 || ((gpu.id === 'rtx-4090' || gpu.id === 'rtx-5090') && tp > 2)) {
    topologyWarning =
      (gpu.id === 'rtx-4090' || gpu.id === 'rtx-5090') && tp > 2
        ? `${gpu.shortName} 缺乏 NVLink（仅 PCIe），TP > 2 将导致严重跨卡通信瓶颈，建议改用 ZeRO-3 / PP。`
        : null;
  }

  const memory = computePerGpuMemoryGB(input, dp, gpu);
  const vramCapacityGB = gpu.vramGB;
  const vramUtilizationPct = (memory.totalPerGpuGB / vramCapacityGB) * 100;
  const headroomGB = vramCapacityGB - memory.totalPerGpuGB;
  const isOom = memory.totalPerGpuGB > vramCapacityGB;
  const oomOverflowGB = Math.max(0, memory.totalPerGpuGB - vramCapacityGB);

  // 计算相比 AdamW 12Ψ 切换到 Muon 8Ψ 的单卡显存净省量
  const adamwMem = computePerGpuMemoryGB(input, dp, gpu, input.zeroStage, 'adamw');
  const muonMem = computePerGpuMemoryGB(input, dp, gpu, input.zeroStage, 'muon');
  const muonSavingsPerGpuGB = Math.max(0, adamwMem.optimizerGB - muonMem.optimizerGB);

  // 推算推荐最小集群规模（目标单卡显存 <= 92% VRAM 安全线）
  const safeTargetGB = vramCapacityGB * 0.92;
  let recommendedMinGpus = mp;
  let requiresHigherParallelism = false;
  let foundCurrentStrategy = false;

  const candidateDps = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048];
  for (const candDp of candidateDps) {
    const m = computePerGpuMemoryGB(input, candDp, gpu);
    if (m.totalPerGpuGB <= safeTargetGB) {
      recommendedMinGpus = candDp * mp;
      foundCurrentStrategy = true;
      break;
    }
  }

  let recommendedUpgradeHint = `当前策略在 ${recommendedMinGpus} 张 ${gpu.shortName} 上即可稳定控制在 92% 显存安全线以内。`;
  if (!foundCurrentStrategy) {
    requiresHigherParallelism = true;
    // 尝试自动切到 ZeRO-3 + Selective 重计算探测最小卡数
    let foundZero3 = false;
    for (const candDp of candidateDps) {
      const m = computePerGpuMemoryGB(
        { ...input, recompute: input.recompute === 'none' ? 'selective' : input.recompute },
        candDp,
        gpu,
        'zero3',
      );
      if (m.totalPerGpuGB <= safeTargetGB) {
        recommendedMinGpus = candDp * mp;
        foundZero3 = true;
        break;
      }
    }
    if (foundZero3) {
      recommendedUpgradeHint = `当前 ${input.zeroStage.toUpperCase()} 无法仅靠扩容 DP 消除单卡 OOM，建议升级为 ZeRO-3${input.recompute === 'none' ? ' + Selective 重计算' : ''}（推荐 ≥ ${recommendedMinGpus} 张 ${gpu.shortName}）。`;
    } else {
      recommendedMinGpus = Math.max(mp * 8, 64);
      recommendedUpgradeHint = `单卡激活或模型切片仍超过 ${gpu.vramGB}GB，建议同时开启 Full Checkpointing、增大 TP/PP 或使用 80GB 级别算力卡。`;
    }
  }

  // 算力与 Chinchilla 6ND 工期估算
  const effectiveParamsB = input.isMoE
    ? clamp(input.activeParamsB, 0.1, input.totalParamsB)
    : clamp(input.totalParamsB, 0.1, 2000);
  const totalTokens = clamp(input.totalTokensT, 0.05, 100) * 1e12;

  // FLOPs 乘子：标准训练 6ND；Full Checkpointing 多一次前向 = 8ND；Selective ≈ 6.35ND；LoRA/QLoRA 跳过基座 dW ≈ 4ND
  let flopsMultiplier = 6.0;
  if (input.optimizer === 'lora' || input.optimizer === 'qlora') {
    flopsMultiplier = input.recompute === 'full' ? 5.5 : 4.0;
  } else if (input.recompute === 'full') {
    flopsMultiplier = 8.0;
  } else if (input.recompute === 'selective') {
    flopsMultiplier = 6.35;
  }

  const totalFlops = flopsMultiplier * (effectiveParamsB * 1e9) * totalTokens;
  const pflopsDays = totalFlops / PFLOPS_DAY_FLOPS;

  const perGpuPeakTflops =
    input.precision === 'fp8' && gpu.supportsNativeFp8 ? gpu.fp8Tflops : gpu.bf16Tflops;
  const effectiveGpus = topologyValid ? numGpus : dp * mp;
  const peakClusterPflops = (effectiveGpus * perGpuPeakTflops) / 1000;
  const mfu = clamp(input.targetMfuPct, 10, 75) / 100;
  const effectiveClusterPflops = peakClusterPflops * mfu;

  const totalSeconds = totalFlops / Math.max(1e9, effectiveClusterPflops * 1e15);
  const totalHours = totalSeconds / 3600;
  const totalDays = totalHours / 24;
  const durationDaysPart = Math.floor(totalDays);
  const durationHoursPart = Math.round((totalHours - durationDaysPart * 24) * 10) / 10;

  const estimatedRentalUsd = totalHours * numGpus * gpu.hourlyUsd;

  // Chinchilla 算力最优 Token 基准：D_opt ≈ 20 * N_active
  const chinchillaOptimalTokensT = (20 * effectiveParamsB) / 1000;
  const tokensToChinchillaRatio = input.totalTokensT / Math.max(0.001, chinchillaOptimalTokensT);

  // 1F1B 流水线气泡比（假定全局微批数 M = 4 * pp 的标准工程配置）
  const assumedMicrobatches = Math.max(4 * pp, 8);
  const ppBubbleRatioPct = pp <= 1 ? 0 : ((pp - 1) / (pp - 1 + assumedMicrobatches)) * 100;

  // 模型状态总字节乘子（用于公式栏展示）
  const bytesPerParamModelStates =
    input.optimizer === 'qlora'
      ? 0.55 + LORA_TRAINABLE_FRACTION * 16
      : input.optimizer === 'lora'
        ? (input.precision === 'fp8' ? 1 : 2) + LORA_TRAINABLE_FRACTION * 16
        : (input.precision === 'fp8' ? 1 : 2) + 2 + (input.optimizer === 'muon' ? 8 : 12);

  return {
    gpu,
    tp,
    pp,
    dp,
    topologyValid,
    topologyWarning,
    memory,
    vramCapacityGB,
    vramUtilizationPct,
    headroomGB,
    isOom,
    oomOverflowGB,
    recommendedMinGpus,
    requiresHigherParallelism,
    recommendedUpgradeHint,
    muonSavingsPerGpuGB,
    flopsMultiplier,
    totalFlops,
    pflopsDays,
    peakClusterPflops,
    effectiveClusterPflops,
    totalHours,
    totalDays,
    durationDaysPart,
    durationHoursPart,
    estimatedRentalUsd,
    chinchillaOptimalTokensT,
    tokensToChinchillaRatio,
    ppBubbleRatioPct,
    bytesPerParamModelStates,
  };
}

// ============================================================================
// 计算器 2：集合通信（AllReduce / AllGather / ReduceScatter / MoE All-to-All）
// ============================================================================

export type CollectiveOp = 'allreduce' | 'allgather' | 'reducescatter' | 'alltoall';
export type CollectiveAlgo = 'ring' | 'tree';

export interface CollectivePreset {
  id: string;
  label: string;
  description: string;
  op: CollectiveOp;
  algorithm: CollectiveAlgo;
  messageSizeMB: number;
  worldSize: number;
  gpusPerNode: number;
  nvlinkBidirGBs: number;
  ibGbps: number;
  computeStepMs: number;
}

export const COLLECTIVE_PRESETS: ReadonlyArray<CollectivePreset> = [
  {
    id: 'tp8-h100-intra',
    label: 'TP=8 机内 AllReduce (H100 NVLink)',
    description: '单机 8 卡 H100 900 GB/s NVLink 张量并行激活同步',
    op: 'allreduce',
    algorithm: 'ring',
    messageSizeMB: 64,
    worldSize: 8,
    gpusPerNode: 8,
    nvlinkBidirGBs: 900,
    ibGbps: 400,
    computeStepMs: 3.5,
  },
  {
    id: 'dp64-ndr-ib',
    label: 'DP=64 跨机 ZeRO-2 ReduceScatter (NDR 400G)',
    description: '8 节点 64 卡 400Gb/s InfiniBand 梯度分片规约',
    op: 'reducescatter',
    algorithm: 'ring',
    messageSizeMB: 512,
    worldSize: 64,
    gpusPerNode: 8,
    nvlinkBidirGBs: 400,
    ibGbps: 400,
    computeStepMs: 28,
  },
  {
    id: 'moe-ep64-alltoall',
    label: 'MoE EP=64 跨机 All-to-All 专家路由',
    description: 'DeepSeek 风格 64 卡跨节点专家 Token 分发与回收',
    op: 'alltoall',
    algorithm: 'ring',
    messageSizeMB: 256,
    worldSize: 64,
    gpusPerNode: 8,
    nvlinkBidirGBs: 400,
    ibGbps: 200,
    computeStepMs: 14,
  },
  {
    id: 'roce-100g-bottleneck',
    label: '100G RoCE 跨机 AllReduce 瓶颈诊断',
    description: '4 节点 32 卡 100Gb/s RoCE 集群大模型梯度同步预警案例',
    op: 'allreduce',
    algorithm: 'tree',
    messageSizeMB: 1024,
    worldSize: 32,
    gpusPerNode: 8,
    nvlinkBidirGBs: 400,
    ibGbps: 100,
    computeStepMs: 45,
  },
];

export interface CollectiveInput {
  op: CollectiveOp;
  algorithm: CollectiveAlgo;
  messageSizeMB: number; // 1 ~ 8192
  worldSize: number; // 2 ~ 1024
  gpusPerNode: number; // 2 | 4 | 8
  nvlinkBidirGBs: number; // 400 ~ 900 (双向总带宽 GB/s)
  ibGbps: number; // 100 ~ 400 (单卡 rail Gb/s)
  computeStepMs: number; // 1 ~ 500 (单步/单层计算窗口 ms)
}

export interface CollectiveSweepPoint {
  sizeMB: number;
  label: string;
  ringMs: number;
  treeMs: number;
  ringBusBwGBs: number;
  treeBusBwGBs: number;
}

export interface CollectiveResult {
  nodeCount: number;
  isInterNode: boolean;
  nvlinkUnidirGBs: number;
  ibUnidirGBs: number;
  bottleneckLinkGBs: number;
  bottleneckName: string;
  busBwFactor: number;
  ringTimeMs: number;
  treeTimeMs: number;
  selectedTimeMs: number;
  recommendedAlgo: CollectiveAlgo;
  algBwGBs: number;
  busBwGBs: number;
  linkEfficiencyPct: number;
  /** 计算重叠与阻塞分析 */
  overlapCapRatio: number;
  hiddenCommMs: number;
  exposedCommMs: number;
  commToComputeRatioPct: number;
  blockingSharePct: number;
  severity: 'optimal' | 'warning' | 'critical';
  verdictLabel: string;
  verdictAdvice: string;
  /** 1MB ~ 4GB Ring vs Tree 扫频对比点 */
  sweepCurve: CollectiveSweepPoint[];
}

function computeCollectiveTimeMs(
  op: CollectiveOp,
  algo: CollectiveAlgo,
  sizeBytes: number,
  worldSize: number,
  gpusPerNode: number,
  nvlinkUnidirEffBytesPerSec: number,
  ibUnidirEffBytesPerSec: number,
): number {
  const N = Math.max(2, worldSize);
  const G = Math.max(1, gpusPerNode);
  const isInterNode = N > G;
  const alphaSec = isInterNode ? 12e-6 : 2.2e-6; // 跨机 IB RDMA ~12us，机内 NVLink ~2.2us
  const linkBw = isInterNode
    ? Math.min(nvlinkUnidirEffBytesPerSec, ibUnidirEffBytesPerSec)
    : nvlinkUnidirEffBytesPerSec;

  if (op === 'alltoall') {
    const intraBytes = sizeBytes * ((Math.min(N, G) - 1) / N);
    const interBytes = isInterNode ? sizeBytes * ((N - G) / N) : 0;
    const transferSec = intraBytes / nvlinkUnidirEffBytesPerSec + interBytes / ibUnidirEffBytesPerSec;
    const latSteps = algo === 'tree' ? Math.ceil(Math.log2(N)) : N - 1;
    // Hierarchical Bruck/Pairwise (tree mode) 降低小包握手延迟但对大消息多 ~8% 中转开销
    const overheadFactor = algo === 'tree' ? 1.08 : 1.0;
    return (latSteps * alphaSec + transferSec * overheadFactor) * 1000;
  }

  const volumeMultiplier = op === 'allreduce' ? 2 : 1;
  const ringFactor = (N - 1) / N;

  if (algo === 'ring') {
    const latencySec = volumeMultiplier * (N - 1) * alphaSec;
    const bwSec = (volumeMultiplier * ringFactor * sizeBytes) / linkBw;
    return (latencySec + bwSec) * 1000;
  }

  // Tree (NCCL Double Binary Tree / Recursive Halving-Doubling)
  // 延迟严格 O(log2 N)，大消息有 ~6% 流水线填充/树根中转额外开销
  const treeLatencySec = volumeMultiplier * Math.ceil(Math.log2(N)) * alphaSec * 1.15;
  const treeBwSec = (volumeMultiplier * (op === 'allreduce' ? 1.06 : ringFactor * 1.04) * sizeBytes) / linkBw;
  return (treeLatencySec + treeBwSec) * 1000;
}

export function calculateCollectiveBottleneck(input: CollectiveInput): CollectiveResult {
  const worldSize = clamp(Math.round(input.worldSize), 2, 1024);
  const gpusPerNode = clamp(Math.round(input.gpusPerNode), 1, 16);
  const nodeCount = Math.ceil(worldSize / gpusPerNode);
  const isInterNode = nodeCount > 1;
  const sizeMB = clamp(input.messageSizeMB, 0.25, 16384);
  const sizeBytes = sizeMB * 1024 * 1024;

  // 硬件理论单向带宽（GB/s）：NVLink 标称双向需 /2，IB/RoCE 标称 Gb/s 需 /8
  const nvlinkUnidirGBs = clamp(input.nvlinkBidirGBs, 64, 1800) / 2;
  const ibUnidirGBs = clamp(input.ibGbps, 25, 800) / 8;

  // NCCL 协议实测可用效率（包头 + RDMA WQE + 拥塞控制余量）
  const nvlinkEffBytesPerSec = nvlinkUnidirGBs * 0.85 * 1e9;
  const ibEffBytesPerSec = ibUnidirGBs * 0.88 * 1e9;

  const bottleneckLinkGBs = isInterNode ? Math.min(nvlinkUnidirGBs, ibUnidirGBs) : nvlinkUnidirGBs;
  const bottleneckName = isInterNode
    ? `跨节点 ${input.ibGbps} Gb/s IB/RoCE (${ibUnidirGBs.toFixed(1)} GB/s 单向)`
    : `机内 ${input.nvlinkBidirGBs} GB/s NVLink (${nvlinkUnidirGBs.toFixed(0)} GB/s 单向)`;

  // NCCL nccl-tests 标准 BusBW 换算系数
  const busBwFactor =
    input.op === 'allreduce' ? (2 * (worldSize - 1)) / worldSize : (worldSize - 1) / worldSize;

  const ringTimeMs = computeCollectiveTimeMs(
    input.op,
    'ring',
    sizeBytes,
    worldSize,
    gpusPerNode,
    nvlinkEffBytesPerSec,
    ibEffBytesPerSec,
  );
  const treeTimeMs = computeCollectiveTimeMs(
    input.op,
    'tree',
    sizeBytes,
    worldSize,
    gpusPerNode,
    nvlinkEffBytesPerSec,
    ibEffBytesPerSec,
  );

  const selectedTimeMs = input.algorithm === 'tree' ? treeTimeMs : ringTimeMs;
  const recommendedAlgo: CollectiveAlgo = treeTimeMs < ringTimeMs ? 'tree' : 'ring';

  // algbw = S / t (GB/s), busbw = algbw * busBwFactor
  const algBwGBs = sizeBytes / 1e9 / Math.max(1e-9, selectedTimeMs / 1000);
  const busBwGBs = algBwGBs * busBwFactor;
  const linkEfficiencyPct = Math.min(100, (busBwGBs / Math.max(0.1, bottleneckLinkGBs)) * 100);

  // 计算-通信重叠比分析
  // DP/ZeRO ReduceScatter/AllGather 可与反传高比例异步重叠 (~85%)；
  // MoE All-to-All (DualPipe/DeepEP) 可重叠 ~60%；
  // 同步 TP AllReduce 位于关键路径，重叠率仅 ~35%
  const overlapCapRatio =
    input.op === 'allgather' || input.op === 'reducescatter'
      ? 0.85
      : input.op === 'alltoall'
        ? 0.6
        : isInterNode
          ? 0.75
          : 0.35;

  const computeStepMs = clamp(input.computeStepMs, 0.5, 2000);
  const maxHideableMs = computeStepMs * overlapCapRatio;
  const hiddenCommMs = Math.min(selectedTimeMs, maxHideableMs);
  const exposedCommMs = Math.max(0, selectedTimeMs - maxHideableMs);
  const commToComputeRatioPct = (selectedTimeMs / computeStepMs) * 100;
  const blockingSharePct = (exposedCommMs / (computeStepMs + exposedCommMs)) * 100;

  let severity: 'optimal' | 'warning' | 'critical';
  let verdictLabel: string;
  let verdictAdvice: string;

  if (blockingSharePct < 10) {
    severity = 'optimal';
    verdictLabel = '计算主导 · 通信完美掩盖';
    verdictAdvice = `暴露通信仅 ${exposedCommMs.toFixed(2)} ms（阻塞占比 ${blockingSharePct.toFixed(1)}%），${recommendedAlgo === input.algorithm ? '当前算法即为最优' : `切换 ${recommendedAlgo.toUpperCase()} 可再省 ${Math.abs(ringTimeMs - treeTimeMs).toFixed(2)} ms`}。`;
  } else if (blockingSharePct < 25) {
    severity = 'warning';
    verdictLabel = '轻度通信暴露 · 建议工程调优';
    verdictAdvice = `暴露通信 ${exposedCommMs.toFixed(2)} ms（阻塞 ${blockingSharePct.toFixed(1)}%），建议开启梯度 Bucket 融合、增大微批次提升计算窗口，或采用 ${recommendedAlgo.toUpperCase()} 拓扑降低延迟。`;
  } else {
    severity = 'critical';
    verdictLabel = '严重通信阻塞 · 算力空转预警';
    verdictAdvice = `通信耗时 (${selectedTimeMs.toFixed(2)} ms) 已远超可重叠窗口 (${maxHideableMs.toFixed(1)} ms)，导致 ${blockingSharePct.toFixed(1)}% GPU 算力空转！${isInterNode ? '请优先收敛 TP 至机内 NVLink、开启 FP8 通信压缩或升级 400G NDR IB。' : '请降低消息频率或合并通信算子。'}`;
  }

  // 生成 1MB ~ 2GB Ring vs Tree 扫频对比曲线
  const sweepSizesMB = [1, 8, 32, 128, 512, 2048];
  const sweepCurve: CollectiveSweepPoint[] = sweepSizesMB.map((sz) => {
    const bytes = sz * 1024 * 1024;
    const rMs = computeCollectiveTimeMs(
      input.op,
      'ring',
      bytes,
      worldSize,
      gpusPerNode,
      nvlinkEffBytesPerSec,
      ibEffBytesPerSec,
    );
    const tMs = computeCollectiveTimeMs(
      input.op,
      'tree',
      bytes,
      worldSize,
      gpusPerNode,
      nvlinkEffBytesPerSec,
      ibEffBytesPerSec,
    );
    const rBus = (bytes / 1e9 / Math.max(1e-9, rMs / 1000)) * busBwFactor;
    const tBus = (bytes / 1e9 / Math.max(1e-9, tMs / 1000)) * busBwFactor;
    return {
      sizeMB: sz,
      label: sz >= 1024 ? `${sz / 1024}GB` : `${sz}MB`,
      ringMs: rMs,
      treeMs: tMs,
      ringBusBwGBs: rBus,
      treeBusBwGBs: tBus,
    };
  });

  return {
    nodeCount,
    isInterNode,
    nvlinkUnidirGBs,
    ibUnidirGBs,
    bottleneckLinkGBs,
    bottleneckName,
    busBwFactor,
    ringTimeMs,
    treeTimeMs,
    selectedTimeMs,
    recommendedAlgo,
    algBwGBs,
    busBwGBs,
    linkEfficiencyPct,
    overlapCapRatio,
    hiddenCommMs,
    exposedCommMs,
    commToComputeRatioPct,
    blockingSharePct,
    severity,
    verdictLabel,
    verdictAdvice,
    sweepCurve,
  };
}

// ============================================================================
// 计算器 3：检索架构 TCO 选型（Agentic-SAG2 SQLite FTS5 vs HNSW 稠密向量库）
// ============================================================================

export type VectorDim = 768 | 1536 | 3072;
export type VectorQuantization = 'fp32' | 'fp16' | 'sq8' | 'bq1';

export interface VectorQuantSpec {
  id: VectorQuantization;
  label: string;
  bytesPerDim: number;
  recallNote: string;
  rescoreExtraMs: number;
}

export const VECTOR_QUANT_SPECS: ReadonlyArray<VectorQuantSpec> = [
  {
    id: 'fp32',
    label: 'FP32 全精度 (4 B/dim)',
    bytesPerDim: 4,
    recallNote: '100% 原始召回，内存占用最高',
    rescoreExtraMs: 0,
  },
  {
    id: 'fp16',
    label: 'FP16 半精度 (2 B/dim)',
    bytesPerDim: 2,
    recallNote: '~99.9% 召回，内存减半',
    rescoreExtraMs: 0.5,
  },
  {
    id: 'sq8',
    label: 'SQ8 标量量化 (1 B/dim)',
    bytesPerDim: 1,
    recallNote: '~98.5% 召回，4× 内存压缩',
    rescoreExtraMs: 2.0,
  },
  {
    id: 'bq1',
    label: 'BQ 1-bit 二值量化 (0.125 B/dim)',
    bytesPerDim: 0.125,
    recallNote: '~94% 召回（需 SSD 精排重算）',
    rescoreExtraMs: 9.0,
  },
];

export interface RetrievalTcoInput {
  docCount: number; // 10_000 ~ 50_000_000 (段落/Chunk 数)
  vectorDim: VectorDim;
  quantization: VectorQuantization;
  dailyQueries: number; // 1_000 ~ 5_000_000
  avgTokensPerDoc?: number; // 默认 450 tokens/段
  hnswM?: number; // HNSW 邻居度，默认 16
}

export interface RetrievalTcoResult {
  docCount: number;
  quantSpec: VectorQuantSpec;
  /** HNSW 稠密向量库指标 */
  hnsw: {
    rawVectorGB: number;
    graphOverheadGB: number;
    residentRamGB: number;
    diskStorageGB: number;
    monthlyInfraUsd: number;
    initialEmbedApiUsd: number;
    monthlyQueryEmbedUsd: number;
    monthlyTotalUsd: number;
    annualTcoUsd: number;
    hotLatencyMs: number;
    coldLatencyMs: number;
  };
  /** Agentic-SAG2 SQLite FTS5 + 轻量超图指标 */
  sag2: {
    residentRamGB: number;
    diskStorageGB: number;
    monthlyInfraUsd: number;
    initialEmbedApiUsd: number;
    monthlyQueryEmbedUsd: number;
    monthlyTotalUsd: number;
    annualTcoUsd: number;
    hotLatencyMs: number;
    coldLatencyMs: number;
  };
  ramReductionRatio: number;
  monthlySavingsUsd: number;
  monthlySavingsPct: number;
  annualSavingsUsd: number;
  recommendation: 'sag2' | 'hybrid';
  recommendationTitle: string;
  recommendationReason: string;
}

const RAM_USD_PER_GB_MONTH = 5.8; // 内存优化型云实例均摊 (r7g / r8a)
const SSD_USD_PER_GB_MONTH = 0.1; // NVMe 云盘 $/GB/月

function getEmbeddingPricePerMillionTokens(dim: VectorDim): number {
  if (dim === 3072) return 0.13; // text-embedding-3-large
  if (dim === 1536) return 0.02; // text-embedding-3-small
  return 0.015; // 768d 轻量开源托管 API
}

export function calculateRetrievalTco(input: RetrievalTcoInput): RetrievalTcoResult {
  const docCount = clamp(Math.round(input.docCount), 10_000, 50_000_000);
  const dailyQueries = clamp(Math.round(input.dailyQueries), 100, 10_000_000);
  const avgTokensPerDoc = clamp(input.avgTokensPerDoc ?? 450, 100, 4000);
  const hnswM = clamp(input.hnswM ?? 16, 8, 64);
  const quantSpec = VECTOR_QUANT_SPECS.find((q) => q.id === input.quantization) ?? VECTOR_QUANT_SPECS[0];

  // ---------- 1. HNSW 稠密向量库 ----------
  // 向量本体 + HNSW 拓扑图 (每节点 ~2*M 条 4B 边 + 64B 元数据头) × 1.25 分配器/负载冗余
  const rawVectorBytes = docCount * input.vectorDim * quantSpec.bytesPerDim;
  const graphBytes = docCount * (8 * hnswM + 64);
  const rawVectorGB = rawVectorBytes / BYTES_PER_GIB;
  const graphOverheadGB = graphBytes / BYTES_PER_GIB;
  const residentRamGB = ((rawVectorBytes + graphBytes) * 1.25) / BYTES_PER_GIB;
  // 磁盘同时保留原始文本/payload (~0.6 KB/段) + 全精度/重排向量副本 + WAL
  const fullPrecisionDiskBytes = docCount * (input.vectorDim * Math.max(quantSpec.bytesPerDim, 2) + 600);
  const hnswDiskGB = (fullPrecisionDiskBytes + graphBytes) / BYTES_PER_GIB;

  // 月基础设施账单：高可用/内存型实例（最低 $18/月托管底座）
  const hnswMonthlyInfraUsd = Math.max(18, residentRamGB * RAM_USD_PER_GB_MONTH + hnswDiskGB * SSD_USD_PER_GB_MONTH);

  // Embedding API 构建费 + 月度查询 Embedding 费（按单次查询 40 tokens + 每月 5% 语料增量更新）
  const embedPricePerM = getEmbeddingPricePerMillionTokens(input.vectorDim);
  const initialEmbedApiUsd = ((docCount * avgTokensPerDoc) / 1e6) * embedPricePerM;
  const monthlyQueryEmbedUsd = ((dailyQueries * 30 * 40) / 1e6) * embedPricePerM;
  const monthlyChurnEmbedUsd = initialEmbedApiUsd * 0.05;
  const hnswMonthlyTotalUsd = hnswMonthlyInfraUsd + monthlyQueryEmbedUsd + monthlyChurnEmbedUsd;
  const hnswAnnualTcoUsd = hnswMonthlyTotalUsd * 12 + initialEmbedApiUsd;

  // 延迟模型：热查询（内存 HNSW + 外部 Embedding RTT ~28ms）vs 冷查询（缺页加载）
  const logScale = Math.log10(docCount / 1000);
  const hnswHotLatencyMs = 28 + 5.5 + 3.2 * logScale + quantSpec.rescoreExtraMs;
  const hnswColdLatencyMs = 28 + 95 + 48 * logScale + Math.min(450, residentRamGB * 1.4);

  // ---------- 2. Agentic-SAG2 SQLite FTS5 + 轻量超图 ----------
  // 零向量、零 Embedding API；FTS5 倒排 + 压缩原文 + 轻量实体超边 ≈ 1.25 KB/段
  const sag2DiskGB = (docCount * 1280) / BYTES_PER_GIB;
  // SQLite 仅将热 B-Tree 索引页驻留 OS Page Cache（约磁盘体积 7.5%，最低 0.08 GB）
  const sag2ResidentRamGB = Math.max(0.08, sag2DiskGB * 0.075);
  // 极简 NVMe 容器账单（最低 $6/月轻量 VPS，超大语料按分片多核扩展）
  const qpsLoadFactor = dailyQueries > 1_000_000 ? 1 + (dailyQueries - 1_000_000) / 2_000_000 : 1;
  const sag2MonthlyInfraUsd = Math.max(
    6,
    (sag2ResidentRamGB * RAM_USD_PER_GB_MONTH + sag2DiskGB * SSD_USD_PER_GB_MONTH) * qpsLoadFactor,
  );
  const sag2AnnualTcoUsd = sag2MonthlyInfraUsd * 12;

  // FTS5 单跳热延迟（纯本地进程内读，零网络 RTT！）与冷查询（NVMe 随机 B-Tree 读）
  const sag2HotLatencyMs = 1.6 + 2.1 * Math.pow(Math.max(1, logScale), 1.35);
  const sag2ColdLatencyMs = 11 + 8.5 * Math.max(1, logScale);

  const ramReductionRatio = residentRamGB / Math.max(0.01, sag2ResidentRamGB);
  const monthlySavingsUsd = Math.max(0, hnswMonthlyTotalUsd - sag2MonthlyInfraUsd);
  const monthlySavingsPct =
    hnswMonthlyTotalUsd > 0 ? (monthlySavingsUsd / hnswMonthlyTotalUsd) * 100 : 0;
  const annualSavingsUsd = Math.max(0, hnswAnnualTcoUsd - sag2AnnualTcoUsd);

  const isHybridNeeded = docCount >= 20_000_000 || dailyQueries >= 2_000_000;
  const recommendation: 'sag2' | 'hybrid' = isHybridNeeded ? 'hybrid' : 'sag2';
  const recommendationTitle = isHybridNeeded
    ? '推荐分片混合架构（SAG2 FTS5 粗排 + BQ/SQ8 向量精排）'
    : '强烈推荐 Agentic-SAG2（SQLite FTS5 零向量多跳超图）';
  const recommendationReason = isHybridNeeded
    ? `当前规模已达 ${(docCount / 1e6).toFixed(1)}M 段落 / ${(dailyQueries / 1e4).toFixed(0)} 万日查询，建议用 FTS5 承担精准词法召回与元数据过滤，仅对热点子集叠建 SQ8/BQ 向量索引以兼顾跨语种语义与成本。`
    : `在 ${(docCount / 1e4).toFixed(docCount >= 1e6 ? 0 : 1)} 万段规模下，Agentic-SAG2 内存仅占 ${sag2ResidentRamGB.toFixed(2)} GB（较 HNSW 压缩 ${ramReductionRatio.toFixed(1)}×），Embedding API 费用恒为 $0，年度净省 $${Math.round(annualSavingsUsd).toLocaleString('en-US')}。`;

  return {
    docCount,
    quantSpec,
    hnsw: {
      rawVectorGB,
      graphOverheadGB,
      residentRamGB,
      diskStorageGB: hnswDiskGB,
      monthlyInfraUsd: hnswMonthlyInfraUsd,
      initialEmbedApiUsd,
      monthlyQueryEmbedUsd: monthlyQueryEmbedUsd + monthlyChurnEmbedUsd,
      monthlyTotalUsd: hnswMonthlyTotalUsd,
      annualTcoUsd: hnswAnnualTcoUsd,
      hotLatencyMs: hnswHotLatencyMs,
      coldLatencyMs: hnswColdLatencyMs,
    },
    sag2: {
      residentRamGB: sag2ResidentRamGB,
      diskStorageGB: sag2DiskGB,
      monthlyInfraUsd: sag2MonthlyInfraUsd,
      initialEmbedApiUsd: 0,
      monthlyQueryEmbedUsd: 0,
      monthlyTotalUsd: sag2MonthlyInfraUsd,
      annualTcoUsd: sag2AnnualTcoUsd,
      hotLatencyMs: sag2HotLatencyMs,
      coldLatencyMs: sag2ColdLatencyMs,
    },
    ramReductionRatio,
    monthlySavingsUsd,
    monthlySavingsPct,
    annualSavingsUsd,
    recommendation,
    recommendationTitle,
    recommendationReason,
  };
}

// ============================================================================
// 计算器 4：推理服务 SLA 容量规划与自建 GPU 集群 vs 商业 API 盈亏平衡（ROI）
// ============================================================================

export type ServingGpuId =
  | 'b200-sxm'
  | 'h200-sxm'
  | 'h100-sxm'
  | 'h800-sxm'
  | 'l40s-48g'
  | 'rtx-5090'
  | 'rtx-4090';
export type ServingWeightPrecision = 'fp16' | 'fp8' | 'int4';
export type ServingKvPrecision = 'fp16' | 'fp8';

export interface ServingGpuSpec {
  id: ServingGpuId;
  name: string;
  shortName: string;
  vramGB: number;
  memBwGBs: number;
  fp16Tflops: number;
  fp8Tflops: number;
  supportsNativeFp8: boolean;
  defaultHourlyUsd: number;
  badge: string;
}

export const SERVING_GPU_SPECS: ReadonlyArray<ServingGpuSpec> = [
  {
    id: 'b200-sxm',
    name: 'NVIDIA B200 192GB SXM6',
    shortName: 'B200 192G',
    vramGB: 192,
    memBwGBs: 8000,
    fp16Tflops: 2250,
    fp8Tflops: 4500,
    supportsNativeFp8: true,
    defaultHourlyUsd: 6.5,
    badge: 'Blackwell 8TB/s 旗舰',
  },
  {
    id: 'h200-sxm',
    name: 'NVIDIA H200 141GB SXM5',
    shortName: 'H200 141G',
    vramGB: 141,
    memBwGBs: 4800,
    fp16Tflops: 989,
    fp8Tflops: 1979,
    supportsNativeFp8: true,
    defaultHourlyUsd: 3.8,
    badge: '4.8TB/s HBM3e 主力',
  },
  {
    id: 'h800-sxm',
    name: 'NVIDIA H800 80GB SXM5',
    shortName: 'H800 80G',
    vramGB: 80,
    memBwGBs: 3350,
    fp16Tflops: 989,
    fp8Tflops: 1979,
    supportsNativeFp8: true,
    defaultHourlyUsd: 2.2,
    badge: '高带宽主力推理',
  },
  {
    id: 'h100-sxm',
    name: 'NVIDIA H100 80GB SXM5',
    shortName: 'H100 80G',
    vramGB: 80,
    memBwGBs: 3350,
    fp16Tflops: 989,
    fp8Tflops: 1979,
    supportsNativeFp8: true,
    defaultHourlyUsd: 2.9,
    badge: '旗舰 NVLink 集群',
  },
  {
    id: 'l40s-48g',
    name: 'NVIDIA L40S 48GB PCIe',
    shortName: 'L40S 48G',
    vramGB: 48,
    memBwGBs: 864,
    fp16Tflops: 362,
    fp8Tflops: 733,
    supportsNativeFp8: true,
    defaultHourlyUsd: 1.1,
    badge: '性价比中卡',
  },
  {
    id: 'rtx-5090',
    name: 'NVIDIA RTX 5090 32GB',
    shortName: 'RTX 5090 32G',
    vramGB: 32,
    memBwGBs: 1792,
    fp16Tflops: 209,
    fp8Tflops: 419,
    supportsNativeFp8: true,
    defaultHourlyUsd: 0.65,
    badge: 'GDDR7 1.79TB/s 消费旗舰',
  },
  {
    id: 'rtx-4090',
    name: 'NVIDIA RTX 4090 24GB',
    shortName: 'RTX 4090 24G',
    vramGB: 24,
    memBwGBs: 1008,
    fp16Tflops: 165,
    fp8Tflops: 330,
    supportsNativeFp8: true,
    defaultHourlyUsd: 0.45,
    badge: '极低时薪弹性卡',
  },
];

export function getServingGpuSpec(id: ServingGpuId): ServingGpuSpec {
  return (
    SERVING_GPU_SPECS.find((g) => g.id === id) ??
    SERVING_GPU_SPECS.find((g) => g.id === 'h800-sxm') ??
    SERVING_GPU_SPECS[0]
  );
}

export interface ServingModelPreset {
  id: string;
  label: string;
  badge: string;
  totalParamsB: number;
  activeParamsB: number;
  isMoE: boolean;
  numLayers: number;
  numKvHeads: number;
  headDim: number;
  defaultWeightPrecision: ServingWeightPrecision;
  defaultKvPrecision: ServingKvPrecision;
  recommendedGpuId: ServingGpuId;
}

export const SERVING_MODEL_PRESETS: ReadonlyArray<ServingModelPreset> = [
  {
    id: 'gemma4-e4b',
    label: 'Gemma-4-E4B 4B 端侧',
    badge: 'Dense 4B',
    totalParamsB: 4,
    activeParamsB: 4,
    isMoE: false,
    numLayers: 34,
    numKvHeads: 4,
    headDim: 256,
    defaultWeightPrecision: 'fp16',
    defaultKvPrecision: 'fp16',
    recommendedGpuId: 'rtx-5090',
  },
  {
    id: 'qwen4-35b-a3b',
    label: 'Qwen4-35B-A3B 稀疏小 MoE',
    badge: 'MoE 3B Act',
    totalParamsB: 35,
    activeParamsB: 3,
    isMoE: true,
    numLayers: 48,
    numKvHeads: 4,
    headDim: 128,
    defaultWeightPrecision: 'fp8',
    defaultKvPrecision: 'fp8',
    recommendedGpuId: 'rtx-5090',
  },
  {
    id: 'qwen38-27b',
    label: 'Qwen3.8-27B 生产主力',
    badge: 'GQA 27B',
    totalParamsB: 27,
    activeParamsB: 27,
    isMoE: false,
    numLayers: 64,
    numKvHeads: 8,
    headDim: 128,
    defaultWeightPrecision: 'fp8',
    defaultKvPrecision: 'fp8',
    recommendedGpuId: 'l40s-48g',
  },
  {
    id: 'llama4-scout',
    label: 'Llama-4-Scout 109B-A17B',
    badge: 'MoE 17B Act',
    totalParamsB: 109,
    activeParamsB: 17,
    isMoE: true,
    numLayers: 48,
    numKvHeads: 8,
    headDim: 128,
    defaultWeightPrecision: 'fp8',
    defaultKvPrecision: 'fp8',
    recommendedGpuId: 'h200-sxm',
  },
  {
    id: 'deepseek-671b-moe',
    label: 'DeepSeek-V4.1 671B MLA MoE',
    badge: 'MoE MLA',
    totalParamsB: 671,
    activeParamsB: 37,
    isMoE: true,
    numLayers: 61,
    numKvHeads: 4,
    headDim: 128,
    defaultWeightPrecision: 'fp8',
    defaultKvPrecision: 'fp8',
    recommendedGpuId: 'h200-sxm',
  },
];

export interface CommercialApiPreset {
  id: string;
  label: string;
  tier: string;
  inputUsdPerM: number;
  outputUsdPerM: number;
}

export const COMMERCIAL_API_PRESETS: ReadonlyArray<CommercialApiPreset> = [
  {
    id: 'ultra-budget',
    label: 'Mistral 5 Flash / Qwen4-35B-A3B',
    tier: '$0.25 / $0.80',
    inputUsdPerM: 0.25,
    outputUsdPerM: 0.8,
  },
  {
    id: 'deepseek-v41',
    label: 'DeepSeek-V4.1 Flash 高性价比档',
    tier: '$1.00 / $4.00',
    inputUsdPerM: 1.0,
    outputUsdPerM: 4.0,
  },
  {
    id: 'flagship-sonnet',
    label: '主力闭源 (Sonnet 5.6 / GPT-6.2 Sol / Gemini 4 Neon)',
    tier: '$2.00 / $10.00',
    inputUsdPerM: 2.0,
    outputUsdPerM: 10.0,
  },
  {
    id: 'frontier-opus',
    label: '顶配旗舰 (Opus 5.6 / Fable 5.2 / GPT-6.3 Astra)',
    tier: '$8.00 / $40.00',
    inputUsdPerM: 8.0,
    outputUsdPerM: 40.0,
  },
];

export interface ServingRoiInput {
  totalParamsB: number;
  activeParamsB: number;
  isMoE?: boolean;
  numLayers: number;
  numKvHeads: number;
  headDim: number;
  weightPrecision: ServingWeightPrecision;
  kvPrecision: ServingKvPrecision;
  dailyRequests: number; // 1_000 ~ 10_000_000
  peakToAvgRatio: number; // 1.0 ~ 8.0
  avgInputTokens: number; // 64 ~ 32768
  avgOutputTokens: number; // 16 ~ 8192
  ttftSlaMs: number; // 100 ~ 5000 (默认 800ms)
  itlSlaMs: number; // 5 ~ 100 (默认 30ms)
  gpuId: ServingGpuId;
  gpuHourlyUsd: number; // $/card/hr
  apiInputUsdPerM: number; // $/1M input tokens
  apiOutputUsdPerM: number; // $/1M output tokens
  opsOverheadPct?: number; // K8s/网关/监控/冗余均摊，默认 15%
}

export interface ServingBreakEvenCurvePoint {
  dailyTokens: number;
  dailyRequests: number;
  replicasNeeded: number;
  gpusNeeded: number;
  selfHostedMonthlyUsd: number;
  apiMonthlyUsd: number;
}

export type ServingBottleneckKind = 'kv-cache' | 'itl-bandwidth' | 'ttft-compute' | 'balanced';

export interface ServingRoiResult {
  gpu: ServingGpuSpec;
  tpPerReplica: number;
  weightsGB: number;
  kvPerRequestGB: number;
  replicaKvPoolGB: number;
  maxConcurrentByKv: number;
  maxConcurrentByItl: number;
  effectiveBatchSize: number;
  basePrefillMs: number;
  predictedTtftMs: number;
  baseItlMs: number;
  predictedItlMs: number;
  ttftSlaMet: boolean;
  itlSlaMet: boolean;
  slaFeasible: boolean;
  slaWarning: string | null;
  replicaMaxPrefillTokPerSec: number;
  replicaMaxDecodeTokPerSec: number;
  replicaSlaQps: number;
  singleReplicaMaxDailyTokens: number;
  avgQps: number;
  peakQps: number;
  dailyInputTokens: number;
  dailyOutputTokens: number;
  dailyTotalTokens: number;
  peakInputTokPerSec: number;
  peakOutputTokPerSec: number;
  minReplicas: number;
  minGpus: number;
  peakClusterUtilizationPct: number;
  bottleneck: ServingBottleneckKind;
  bottleneckLabel: string;
  replicaMonthlyUsd: number;
  selfHostedGpuMonthlyUsd: number;
  selfHostedOpsMonthlyUsd: number;
  selfHostedMonthlyUsd: number;
  apiMonthlyUsd: number;
  blendedApiUsdPerM: number;
  selfHostedEffectiveUsdPerM: number;
  marginalSelfHostedUsdPerM: number;
  monthlyDeltaUsd: number;
  annualDeltaUsd: number;
  savingsPct: number;
  recommendation: 'self-hosted' | 'commercial-api' | 'hybrid';
  recommendationTitle: string;
  recommendationReason: string;
  breakEvenReachable: boolean;
  breakEvenDailyTokens: number | null;
  breakEvenDailyRequests: number | null;
  breakEvenMonthlyUsd: number | null;
  breakEvenReason: string;
  chartMaxDailyTokens: number;
  chartMaxMonthlyUsd: number;
  costCurve: ServingBreakEvenCurvePoint[];
}

const HOURS_PER_MONTH = 730;
const DAYS_PER_MONTH = 30;
const SERVING_VRAM_UTILIZATION = 0.88;

function getWeightBytesPerParam(precision: ServingWeightPrecision): number {
  if (precision === 'int4') return 0.55; // AWQ/GPTQ 4-bit 含 group scale
  if (precision === 'fp8') return 1.0;
  return 2.0;
}

function getTpCommEfficiency(tp: number): number {
  if (tp <= 1) return 1.0;
  if (tp <= 2) return 0.94;
  if (tp <= 4) return 0.88;
  if (tp <= 8) return 0.82;
  return 0.74;
}

export function calculateServingRoi(input: ServingRoiInput): ServingRoiResult {
  const gpu = getServingGpuSpec(input.gpuId);
  const totalParamsB = clamp(input.totalParamsB, 0.5, 2000);
  const activeParamsB = input.isMoE
    ? clamp(input.activeParamsB, 0.5, totalParamsB)
    : totalParamsB;
  const numLayers = clamp(Math.round(input.numLayers), 8, 160);
  const numKvHeads = clamp(Math.round(input.numKvHeads), 1, 128);
  const headDim = clamp(Math.round(input.headDim), 32, 256);

  const dailyRequests = clamp(Math.round(input.dailyRequests), 1_000, 10_000_000);
  const peakToAvgRatio = clamp(input.peakToAvgRatio, 1.0, 8.0);
  const avgInputTokens = clamp(Math.round(input.avgInputTokens), 64, 32_768);
  const avgOutputTokens = clamp(Math.round(input.avgOutputTokens), 16, 8_192);
  const ttftSlaMs = clamp(input.ttftSlaMs, 100, 5_000);
  const itlSlaMs = clamp(input.itlSlaMs, 5, 100);
  const gpuHourlyUsd = clamp(input.gpuHourlyUsd, 0.05, 30);
  const apiInputUsdPerM = clamp(input.apiInputUsdPerM, 0.01, 100);
  const apiOutputUsdPerM = clamp(input.apiOutputUsdPerM, 0.01, 200);
  const opsOverheadPct = clamp(input.opsOverheadPct ?? 15, 0, 50);

  // 1. 单副本最小张量并行度 TP（需放下权重并保留 ≥20% 可用显存给 KV Cache）
  const weightBytes = getWeightBytesPerParam(input.weightPrecision);
  const weightsGB = (totalParamsB * 1e9 * weightBytes) / BYTES_PER_GIB;
  const activeWeightsGB = (activeParamsB * 1e9 * weightBytes) / BYTES_PER_GIB;

  const tpCandidates = [1, 2, 4, 8, 16];
  let tpPerReplica = 16;
  for (const cand of tpCandidates) {
    if (weightsGB / cand <= gpu.vramGB * 0.72) {
      tpPerReplica = cand;
      break;
    }
  }
  const tpEff = getTpCommEfficiency(tpPerReplica);

  // 2. PagedAttention KV Cache 并发上限（arXiv:2309.06180）
  const kvBytesPerElement = input.kvPrecision === 'fp8' ? 1 : 2;
  const kvBytesPerToken = 2 * numLayers * numKvHeads * headDim * kvBytesPerElement;
  const avgSeqTokens = avgInputTokens + avgOutputTokens;
  const kvPerRequestGB = (kvBytesPerToken * avgSeqTokens) / BYTES_PER_GIB;
  const replicaKvPoolGB = Math.max(0.5, tpPerReplica * gpu.vramGB * SERVING_VRAM_UTILIZATION - weightsGB);
  const maxConcurrentByKv = Math.max(
    1,
    Math.floor((replicaKvPoolGB * 0.92) / Math.max(1e-6, kvPerRequestGB)),
  );

  // 3. Roofline 显存带宽 & 算力模型（ITL 吐字间隔 SLA 上界）
  const peakPerGpuTflops =
    input.weightPrecision !== 'fp16' && gpu.supportsNativeFp8 ? gpu.fp8Tflops : gpu.fp16Tflops;
  const effReplicaBwGBs = tpPerReplica * gpu.memBwGBs * 0.78 * tpEff;
  const effDecodeTflops = tpPerReplica * peakPerGpuTflops * 0.5 * tpEff;
  const effPrefillTflops = tpPerReplica * peakPerGpuTflops * 0.58 * tpEff;
  const stepOverheadMs = 1.5 + (tpPerReplica > 1 ? 0.8 * Math.log2(tpPerReplica) : 0);

  const avgDecodeKvTokens = avgInputTokens + 0.5 * avgOutputTokens;
  const kvReadPerReqGB = (kvBytesPerToken * avgDecodeKvTokens) / BYTES_PER_GIB;

  const evalItlMs = (batch: number): number => {
    const memTrafficGB = activeWeightsGB + batch * kvReadPerReqGB;
    const memMs = (memTrafficGB / Math.max(1, effReplicaBwGBs)) * 1000;
    const compMs = ((2 * activeParamsB * 1e9 * batch) / Math.max(1e9, effDecodeTflops * 1e12)) * 1000;
    return Math.max(memMs, compMs) + stepOverheadMs;
  };

  const baseItlMs = evalItlMs(1);
  const itlSlaMet = baseItlMs <= itlSlaMs;

  // 二分查找在 ITL <= itlSlaMs 下的最大连续批大小
  let maxConcurrentByItl = 0;
  if (itlSlaMet) {
    let lo = 1;
    let hi = Math.max(maxConcurrentByKv, 512);
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      if (evalItlMs(mid) <= itlSlaMs) {
        maxConcurrentByItl = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
  }

  const effectiveBatchSize = Math.max(1, Math.min(maxConcurrentByKv, maxConcurrentByItl || 1));
  const predictedItlMs = evalItlMs(effectiveBatchSize);

  // 4. Prefill 算力与 TTFT 首字延迟 SLA 模型（Chunked Prefill / Sarathi-Serve）
  const attentionQuadFactor = 1 + avgInputTokens / 65_536;
  const prefillFlopsPerReq = 2 * activeParamsB * 1e9 * avgInputTokens * attentionQuadFactor;
  const basePrefillMs =
    (prefillFlopsPerReq / Math.max(1e9, effPrefillTflops * 1e12)) * 1000 + stepOverheadMs * 2;
  const ttftSlaMet = basePrefillMs <= ttftSlaMs;

  const replicaMaxPrefillTokPerSec =
    (effPrefillTflops * 1e12) / Math.max(1, 2 * activeParamsB * 1e9 * attentionQuadFactor);
  const replicaMaxDecodeTokPerSec = (effectiveBatchSize * 1000) / Math.max(0.1, predictedItlMs);

  // 排队余量因子：TTFT 越紧，单副本允许的峰值排队占空比越低
  const ttftHeadroomRatio = ttftSlaMet
    ? clamp((ttftSlaMs - basePrefillMs) / ttftSlaMs, 0.15, 0.88)
    : 0.15;
  const slaDutyFactor = ttftSlaMet ? clamp(0.5 + 0.4 * ttftHeadroomRatio, 0.55, 0.85) : 0.55;
  const predictedTtftMs = ttftSlaMet
    ? Math.min(ttftSlaMs, basePrefillMs / Math.max(0.25, 1 - slaDutyFactor * 0.65))
    : basePrefillMs;

  const tPrefillSec = avgInputTokens / Math.max(1, replicaMaxPrefillTokPerSec);
  const tDecodeSec = avgOutputTokens / Math.max(1, replicaMaxDecodeTokPerSec);
  const throughputCapQps = slaDutyFactor / Math.max(1e-6, tPrefillSec + tDecodeSec);

  // Little's Law 并发槽位约束：QPS * AvgLatency <= 0.85 * effectiveBatchSize
  const avgReqDurationSec = (predictedTtftMs + avgOutputTokens * predictedItlMs) / 1000;
  const concurrencyCapQps = (effectiveBatchSize * 0.85) / Math.max(0.05, avgReqDurationSec);
  const replicaSlaQps = Math.min(throughputCapQps, concurrencyCapQps);

  // 单副本在峰值 SLA 约束下可承接的最大日均 Token 总量（反推自 Peak QPS <= replicaSlaQps）
  const singleReplicaMaxDailyRequests = (replicaSlaQps * 86_400) / peakToAvgRatio;
  const singleReplicaMaxDailyTokens = singleReplicaMaxDailyRequests * avgSeqTokens;

  // 5. 当前业务流量下的最小副本数与最小 GPU 卡数
  const avgQps = dailyRequests / 86_400;
  const peakQps = avgQps * peakToAvgRatio;
  const dailyInputTokens = dailyRequests * avgInputTokens;
  const dailyOutputTokens = dailyRequests * avgOutputTokens;
  const dailyTotalTokens = dailyInputTokens + dailyOutputTokens;
  const peakInputTokPerSec = peakQps * avgInputTokens;
  const peakOutputTokPerSec = peakQps * avgOutputTokens;

  const calcReplicasForDailyTokens = (tokensPerDay: number): number => {
    if (tokensPerDay <= 0) return 1;
    return Math.max(1, Math.ceil(tokensPerDay / Math.max(1, singleReplicaMaxDailyTokens)));
  };

  const minReplicas = calcReplicasForDailyTokens(dailyTotalTokens);
  const minGpus = minReplicas * tpPerReplica;
  const peakClusterUtilizationPct = Math.min(
    100,
    (peakQps / Math.max(1e-6, minReplicas * replicaSlaQps)) * 100,
  );

  // 瓶颈归因诊断
  let bottleneck: ServingBottleneckKind = 'balanced';
  let bottleneckLabel = '算力与显存带宽均衡';
  if (!ttftSlaMet || tPrefillSec > tDecodeSec * 1.4) {
    bottleneck = 'ttft-compute';
    bottleneckLabel = 'Prefill 算力主导（受 TTFT 首字延迟约束）';
  } else if (!itlSlaMet || (maxConcurrentByItl > 0 && maxConcurrentByItl < maxConcurrentByKv)) {
    bottleneck = 'itl-bandwidth';
    bottleneckLabel = 'HBM 显存带宽主导（受 ITL 吐字间隔 SLA 限制）';
  } else if (maxConcurrentByKv <= maxConcurrentByItl) {
    bottleneck = 'kv-cache';
    bottleneckLabel = 'KV Cache 显存容量主导（Continuous Batching 槽位封顶）';
  }

  const slaFeasible = ttftSlaMet && itlSlaMet;
  let slaWarning: string | null = null;
  if (!ttftSlaMet && !itlSlaMet) {
    slaWarning = `单副本实测基础 TTFT (${basePrefillMs.toFixed(0)}ms) 与 ITL (${baseItlMs.toFixed(1)}ms) 均超出目标 SLA，建议换用更高带宽 GPU（如 H800）或开启 FP8/INT4 量化。`;
  } else if (!ttftSlaMet) {
    slaWarning = `单请求基础 Prefill (${basePrefillMs.toFixed(0)}ms) 已超 TTFT SLA (${ttftSlaMs}ms)，需采用 Prefill-Decode 分离 (PD Disaggregation) 或更强算力卡。`;
  } else if (!itlSlaMet) {
    slaWarning = `单请求基础 Decode 延迟 (${baseItlMs.toFixed(1)}ms) 已超 ITL SLA (${itlSlaMs}ms)，需增大 TP 切分、开启 FP8/INT4 权重压缩或换用 HBM3 高带宽显卡。`;
  }

  // 6. 月度成本对比 & 精确盈亏平衡点（Break-Even Tokens/day）
  const replicaGpuMonthlyUsd = tpPerReplica * gpuHourlyUsd * HOURS_PER_MONTH;
  const replicaMonthlyUsd = replicaGpuMonthlyUsd * (1 + opsOverheadPct / 100);

  const selfHostedGpuMonthlyUsd = minGpus * gpuHourlyUsd * HOURS_PER_MONTH;
  const selfHostedOpsMonthlyUsd = selfHostedGpuMonthlyUsd * (opsOverheadPct / 100);
  const selfHostedMonthlyUsd = selfHostedGpuMonthlyUsd + selfHostedOpsMonthlyUsd;

  const blendedApiUsdPerM =
    (avgInputTokens / avgSeqTokens) * apiInputUsdPerM +
    (avgOutputTokens / avgSeqTokens) * apiOutputUsdPerM;
  const calcApiMonthlyUsd = (tokensPerDay: number): number =>
    ((tokensPerDay * DAYS_PER_MONTH) / 1e6) * blendedApiUsdPerM;

  const apiMonthlyUsd = calcApiMonthlyUsd(dailyTotalTokens);
  const monthlyTotalTokensM = (dailyTotalTokens * DAYS_PER_MONTH) / 1e6;
  const selfHostedEffectiveUsdPerM = selfHostedMonthlyUsd / Math.max(1e-6, monthlyTotalTokensM);

  // 单副本满载时的边际自建单价（$/1M tokens）
  const singleReplicaMonthlyTokensM = (singleReplicaMaxDailyTokens * DAYS_PER_MONTH) / 1e6;
  const marginalSelfHostedUsdPerM = replicaMonthlyUsd / Math.max(1e-6, singleReplicaMonthlyTokensM);

  // 盈亏平衡判定：只有当商业 API 混合单价 > 单副本满载边际成本时，才存在精确交点
  const apiMonthlyAtOneReplicaCap = calcApiMonthlyUsd(singleReplicaMaxDailyTokens);
  const breakEvenReachable = apiMonthlyAtOneReplicaCap >= replicaMonthlyUsd && blendedApiUsdPerM > 0;
  const breakEvenDailyTokens = breakEvenReachable
    ? (replicaMonthlyUsd * 1e6) / (DAYS_PER_MONTH * blendedApiUsdPerM)
    : null;
  const breakEvenDailyRequests =
    breakEvenDailyTokens !== null ? breakEvenDailyTokens / avgSeqTokens : null;
  const breakEvenMonthlyUsd = breakEvenReachable ? replicaMonthlyUsd : null;

  const breakEvenReason = breakEvenReachable && breakEvenDailyTokens !== null
    ? `当日均 Token 总量超过 ${(breakEvenDailyTokens / 1e6).toFixed(2)}M tok/day（约 ${Math.round(breakEvenDailyRequests ?? 0).toLocaleString('en-US')} req/day）时，自建 ${tpPerReplica}×${gpu.shortName} 月成本 ($${Math.round(replicaMonthlyUsd).toLocaleString('en-US')}) 低于商业 API 账单。`
    : `当前商业 API 混合单价 ($${blendedApiUsdPerM.toFixed(2)}/M) 低于单副本满载边际成本 ($${marginalSelfHostedUsdPerM.toFixed(2)}/M)，全流量区间商业 API 更划算；可尝试降低峰均比、开启 FP8/INT4 或换用更高性价比显卡。`;

  const monthlyDeltaUsd = apiMonthlyUsd - selfHostedMonthlyUsd; // > 0 代表自建省钱
  const annualDeltaUsd = monthlyDeltaUsd * 12;
  const savingsPct =
    monthlyDeltaUsd >= 0
      ? (monthlyDeltaUsd / Math.max(1e-6, apiMonthlyUsd)) * 100
      : (Math.abs(monthlyDeltaUsd) / Math.max(1e-6, selfHostedMonthlyUsd)) * 100;

  let recommendation: 'self-hosted' | 'commercial-api' | 'hybrid';
  let recommendationTitle: string;
  let recommendationReason: string;

  if (!breakEvenReachable) {
    recommendation = 'commercial-api';
    recommendationTitle = '强烈推荐直接调用商业 API（全流量区间占优）';
    recommendationReason = `当前商业 API 月账单 $${Math.round(apiMonthlyUsd).toLocaleString('en-US')} 显著低于自建集群 $${Math.round(selfHostedMonthlyUsd).toLocaleString('en-US')}，月省 $${Math.round(Math.abs(monthlyDeltaUsd)).toLocaleString('en-US')}；即使单副本满载，API 单价仍更具优势。`;
  } else if (selfHostedMonthlyUsd < apiMonthlyUsd * 0.92) {
    recommendation = 'self-hosted';
    recommendationTitle = `强烈推荐自建 vLLM / SGLang 集群（${minGpus} 张 ${gpu.shortName}）`;
    recommendationReason = `当前日均 ${(dailyTotalTokens / 1e6).toFixed(1)}M Tokens 已越过盈亏平衡点 (${((breakEvenDailyTokens ?? 0) / 1e6).toFixed(1)}M tok/day)，自建月省 $${Math.round(monthlyDeltaUsd).toLocaleString('en-US')}（年省 $${Math.round(annualDeltaUsd).toLocaleString('en-US')}，降本 ${savingsPct.toFixed(0)}%）。`;
  } else if (selfHostedMonthlyUsd <= apiMonthlyUsd * 1.12) {
    recommendation = 'hybrid';
    recommendationTitle = '处于盈亏平衡临界区 · 推荐混合路由（自建保底 + API 削峰）';
    recommendationReason = `当前自建 ($${Math.round(selfHostedMonthlyUsd).toLocaleString('en-US')}/月) 与商业 API ($${Math.round(apiMonthlyUsd).toLocaleString('en-US')}/月) 十分接近；建议自建常驻副本承接基线流量，高峰溢出路由至商业 API 消除 ${peakToAvgRatio.toFixed(1)}× 峰均比闲置损耗。`;
  } else {
    recommendation = 'commercial-api';
    recommendationTitle = '当前规模推荐商业 API（尚未达盈亏平衡点）';
    recommendationReason = `当前日均 ${(dailyTotalTokens / 1e6).toFixed(1)}M Tokens 低于自建盈亏平衡线 (${((breakEvenDailyTokens ?? 0) / 1e6).toFixed(1)}M tok/day)，直接调商业 API 每月可省 $${Math.round(Math.abs(monthlyDeltaUsd)).toLocaleString('en-US')}（节省 ${savingsPct.toFixed(0)}%）。`;
  }

  // 7. 生成「日均 Token 量 × 月成本」双曲线采样序列（精准含阶跃边界、当前点与盈亏平衡点）
  const anchorMax = Math.max(
    dailyTotalTokens * 1.8,
    breakEvenDailyTokens !== null ? breakEvenDailyTokens * 2.2 : dailyTotalTokens * 2.2,
    singleReplicaMaxDailyTokens * 2.1,
  );
  // 向上规整坐标轴上限，确保视觉整洁
  const mag = Math.pow(10, Math.floor(Math.log10(Math.max(1e6, anchorMax))));
  const chartMaxDailyTokens = Math.ceil(anchorMax / (mag * 0.5)) * (mag * 0.5);

  const sampleSet = new Set<number>();
  const STEPS = 36;
  for (let i = 0; i <= STEPS; i++) {
    sampleSet.add((chartMaxDailyTokens * i) / STEPS);
  }
  sampleSet.add(dailyTotalTokens);
  if (breakEvenDailyTokens !== null && breakEvenDailyTokens <= chartMaxDailyTokens) {
    sampleSet.add(breakEvenDailyTokens);
  }
  // 注入前 8 个副本扩容边界（左右各 0.001% 偏移形成清晰阶跃折线）
  for (let rep = 1; rep <= 8; rep++) {
    const boundary = rep * singleReplicaMaxDailyTokens;
    if (boundary > 0 && boundary < chartMaxDailyTokens) {
      sampleSet.add(boundary);
      const after = boundary * 1.0005;
      if (after <= chartMaxDailyTokens) {
        sampleSet.add(after);
      }
    }
  }

  const sortedDailyTokens = Array.from(sampleSet)
    .filter((v) => v >= 0 && v <= chartMaxDailyTokens)
    .sort((a, b) => a - b);

  const costCurve: ServingBreakEvenCurvePoint[] = sortedDailyTokens.map((tokPerDay) => {
    const reps = calcReplicasForDailyTokens(tokPerDay);
    return {
      dailyTokens: tokPerDay,
      dailyRequests: tokPerDay / avgSeqTokens,
      replicasNeeded: reps,
      gpusNeeded: reps * tpPerReplica,
      selfHostedMonthlyUsd: reps * replicaMonthlyUsd,
      apiMonthlyUsd: calcApiMonthlyUsd(tokPerDay),
    };
  });

  const chartMaxMonthlyUsd = Math.max(
    100,
    ...costCurve.map((p) => Math.max(p.selfHostedMonthlyUsd, p.apiMonthlyUsd)),
  ) * 1.12;

  return {
    gpu,
    tpPerReplica,
    weightsGB,
    kvPerRequestGB,
    replicaKvPoolGB,
    maxConcurrentByKv,
    maxConcurrentByItl,
    effectiveBatchSize,
    basePrefillMs,
    predictedTtftMs,
    baseItlMs,
    predictedItlMs,
    ttftSlaMet,
    itlSlaMet,
    slaFeasible,
    slaWarning,
    replicaMaxPrefillTokPerSec,
    replicaMaxDecodeTokPerSec,
    replicaSlaQps,
    singleReplicaMaxDailyTokens,
    avgQps,
    peakQps,
    dailyInputTokens,
    dailyOutputTokens,
    dailyTotalTokens,
    peakInputTokPerSec,
    peakOutputTokPerSec,
    minReplicas,
    minGpus,
    peakClusterUtilizationPct,
    bottleneck,
    bottleneckLabel,
    replicaMonthlyUsd,
    selfHostedGpuMonthlyUsd,
    selfHostedOpsMonthlyUsd,
    selfHostedMonthlyUsd,
    apiMonthlyUsd,
    blendedApiUsdPerM,
    selfHostedEffectiveUsdPerM,
    marginalSelfHostedUsdPerM,
    monthlyDeltaUsd,
    annualDeltaUsd,
    savingsPct,
    recommendation,
    recommendationTitle,
    recommendationReason,
    breakEvenReachable,
    breakEvenDailyTokens,
    breakEvenDailyRequests,
    breakEvenMonthlyUsd,
    breakEvenReason,
    chartMaxDailyTokens,
    chartMaxMonthlyUsd,
    costCurve,
  };
}

// ============================================================================
// 报告导出（Markdown）与小魄罗（poro-ask）审查提示词构造
// ============================================================================

export function buildClusterReportMarkdown(params: {
  trainingInput: TrainingPlanInput;
  trainingResult: TrainingPlanResult;
  collectiveInput: CollectiveInput;
  collectiveResult: CollectiveResult;
  tcoInput: RetrievalTcoInput;
  tcoResult: RetrievalTcoResult;
  servingInput?: ServingRoiInput;
  servingResult?: ServingRoiResult;
  generatedDate?: string;
}): string {
  const {
    trainingInput,
    trainingResult,
    collectiveInput,
    collectiveResult,
    tcoInput,
    tcoResult,
    servingInput,
    servingResult,
  } = params;
  const dateStr = params.generatedDate ?? new Date().toISOString().slice(0, 10);

  const optLabelMap: Record<OptimizerKind, string> = {
    adamw: 'AdamW (12Ψ)',
    muon: 'Muon 正交动量 (8Ψ)',
    lora: 'LoRA (2% 可训练)',
    qlora: 'QLoRA NF4 (4-bit 基座)',
  };

  const lines: string[] = [
    `# 集群容量规划评估报告`,
    ``,
    `> 生成日期：${dateStr} · 来源：DevLog 分布式训练与系统工程计算器 (\`/calculators\`)`,
    ``,
    `## 1. 分布式训练显存与工期规划（ZeRO × TP × PP × ${optLabelMap[trainingInput.optimizer]}）`,
    ``,
    `- **模型规格**：${trainingInput.totalParamsB}B${trainingInput.isMoE ? ` MoE（激活 ${trainingInput.activeParamsB}B）` : ' Dense'} · ${trainingInput.numLayers} 层 · Hidden=${trainingInput.hiddenSize} · Heads=${trainingInput.numHeads}`,
    `- **并行与精度**：${trainingInput.zeroStage.toUpperCase()} × TP=${trainingResult.tp} × PP=${trainingResult.pp} × DP=${trainingResult.dp} · 精度=${trainingInput.precision.toUpperCase()} · 重计算=${trainingInput.recompute}`,
    `- **微批次与序列**：Micro-Batch=${trainingInput.microBatchSize} · SeqLen=${trainingInput.seqLength}`,
    `- **集群算力**：${trainingInput.numGpus} × ${trainingResult.gpu.name}（目标 MFU=${trainingInput.targetMfuPct}%，有效算力 ${trainingResult.effectiveClusterPflops.toFixed(2)} PFLOPs）`,
    ``,
    `| 单卡显存五维构成 | 占用 (GB) | 占比 |`,
    `|---|---:|---:|`,
    `| 模型参数 (Weights) | ${trainingResult.memory.weightsGB.toFixed(2)} | ${((trainingResult.memory.weightsGB / trainingResult.memory.totalPerGpuGB) * 100).toFixed(1)}% |`,
    `| 梯度 (Gradients) | ${trainingResult.memory.gradientsGB.toFixed(2)} | ${((trainingResult.memory.gradientsGB / trainingResult.memory.totalPerGpuGB) * 100).toFixed(1)}% |`,
    `| 优化器状态 (Optimizer) | ${trainingResult.memory.optimizerGB.toFixed(2)} | ${((trainingResult.memory.optimizerGB / trainingResult.memory.totalPerGpuGB) * 100).toFixed(1)}% |`,
    `| 激活值 (Activations) | ${trainingResult.memory.activationsGB.toFixed(2)} | ${((trainingResult.memory.activationsGB / trainingResult.memory.totalPerGpuGB) * 100).toFixed(1)}% |`,
    `| 通信与框架 Buffer | ${trainingResult.memory.commBufferGB.toFixed(2)} | ${((trainingResult.memory.commBufferGB / trainingResult.memory.totalPerGpuGB) * 100).toFixed(1)}% |`,
    `| **单卡合计 / 上限** | **${trainingResult.memory.totalPerGpuGB.toFixed(2)} / ${trainingResult.vramCapacityGB} GB** | **${trainingResult.vramUtilizationPct.toFixed(1)}%** |`,
    ``,
    `- **显存判定**：${trainingResult.isOom ? `⚠️ 触发 OOM（超载 ${trainingResult.oomOverflowGB.toFixed(2)} GB）` : `✅ 安全运行（余量 ${trainingResult.headroomGB.toFixed(2)} GB）`}`,
    `- **推荐最小集群规模**：${trainingResult.recommendedMinGpus} × ${trainingResult.gpu.shortName}（${trainingResult.recommendedUpgradeHint}）`,
    `- **总算力与工期**：${trainingResult.pflopsDays.toFixed(1)} PFLOPs·day（${trainingInput.totalTokensT}T Tokens，${trainingResult.flopsMultiplier}ND）→ **${trainingResult.durationDaysPart} 天 ${trainingResult.durationHoursPart} 小时**（预估租卡成本 $${Math.round(trainingResult.estimatedRentalUsd).toLocaleString('en-US')}）`,
    ``,
    `## 2. 集合通信带宽与计算重叠分析（${collectiveInput.op.toUpperCase()}）`,
    ``,
    `- **拓扑与消息**：${collectiveInput.worldSize} 卡（${collectiveResult.nodeCount} 节点 × ${collectiveInput.gpusPerNode} 卡/机）· 消息体量 ${collectiveInput.messageSizeMB} MB · 算法 ${collectiveInput.algorithm.toUpperCase()}`,
    `- **瓶颈链路**：${collectiveResult.bottleneckName}`,
    `- **理论耗时对比**：Ring = ${collectiveResult.ringTimeMs.toFixed(2)} ms · Tree = ${collectiveResult.treeTimeMs.toFixed(2)} ms（推荐 ${collectiveResult.recommendedAlgo.toUpperCase()}）`,
    `- **有效带宽**：\`algbw\` = ${collectiveResult.algBwGBs.toFixed(1)} GB/s · \`busbw\` = ${collectiveResult.busBwGBs.toFixed(1)} GB/s（链路利用率 ${collectiveResult.linkEfficiencyPct.toFixed(1)}%）`,
    `- **计算阻塞评估**：${collectiveResult.verdictLabel}（暴露通信 ${collectiveResult.exposedCommMs.toFixed(2)} ms，算力阻塞占比 ${collectiveResult.blockingSharePct.toFixed(1)}%）`,
    ``,
    `## 3. 检索架构 TCO 选型对比（Agentic-SAG2 FTS5 vs HNSW 向量库）`,
    ``,
    `- **语料与检索负载**：${tcoInput.docCount.toLocaleString('en-US')} 段落 · 向量维度 ${tcoInput.vectorDim}d (${tcoResult.quantSpec.label}) · 日均查询 ${tcoInput.dailyQueries.toLocaleString('en-US')} 次`,
    ``,
    `| 维度 | Agentic-SAG2 (SQLite FTS5) | HNSW 稠密向量库 | 对比优势 |`,
    `|---|---:|---:|---|`,
    `| 常驻内存 RAM | ${tcoResult.sag2.residentRamGB.toFixed(2)} GB | ${tcoResult.hnsw.residentRamGB.toFixed(2)} GB | 节省 ${tcoResult.ramReductionRatio.toFixed(1)}× |`,
    `| 初始 Embedding API 费 | $0 | $${tcoResult.hnsw.initialEmbedApiUsd.toFixed(1)} | 零向量化开销 |`,
    `| 月度总账单 | $${tcoResult.sag2.monthlyTotalUsd.toFixed(1)}/月 | $${tcoResult.hnsw.monthlyTotalUsd.toFixed(1)}/月 | 月省 ${tcoResult.monthlySavingsPct.toFixed(1)}% |`,
    `| 年度 TCO | $${Math.round(tcoResult.sag2.annualTcoUsd).toLocaleString('en-US')}/年 | $${Math.round(tcoResult.hnsw.annualTcoUsd).toLocaleString('en-US')}/年 | 年省 $${Math.round(tcoResult.annualSavingsUsd).toLocaleString('en-US')} |`,
    `| 热/冷查询延迟 (p95) | ${tcoResult.sag2.hotLatencyMs.toFixed(1)} / ${tcoResult.sag2.coldLatencyMs.toFixed(1)} ms | ${tcoResult.hnsw.hotLatencyMs.toFixed(1)} / ${tcoResult.hnsw.coldLatencyMs.toFixed(1)} ms | 无外部 Embedding RTT |`,
    ``,
    `- **架构选型结论**：${tcoResult.recommendationTitle} — ${tcoResult.recommendationReason}`,
    ``,
  ];

  if (servingInput && servingResult) {
    const beLabel =
      servingResult.breakEvenReachable && servingResult.breakEvenDailyTokens !== null
        ? `${(servingResult.breakEvenDailyTokens / 1e6).toFixed(2)}M Tokens/day（约 ${Math.round(servingResult.breakEvenDailyRequests ?? 0).toLocaleString('en-US')} req/day，对应月费 $${Math.round(servingResult.breakEvenMonthlyUsd ?? 0).toLocaleString('en-US')}）`
        : '全流量区间商业 API 更优（未触发盈亏平衡）';
    lines.push(
      `## 4. 推理服务 SLA 容量规划与自建 vs 商业 API 盈亏平衡分析（vLLM / SGLang）`,
      ``,
      `- **模型与部署**：${servingInput.totalParamsB}B${servingInput.isMoE ? ` MoE（激活 ${servingInput.activeParamsB}B）` : ' Dense'} · 权重 ${servingInput.weightPrecision.toUpperCase()} / KV ${servingInput.kvPrecision.toUpperCase()} · ${servingResult.gpu.name} ($${servingInput.gpuHourlyUsd.toFixed(2)}/卡·时)`,
      `- **业务负载与 SLA**：日请求 ${servingInput.dailyRequests.toLocaleString('en-US')} 次（峰均比 ${servingInput.peakToAvgRatio.toFixed(1)}×，峰值 ${servingResult.peakQps.toFixed(1)} QPS，日均 ${(servingResult.dailyTotalTokens / 1e6).toFixed(1)}M Tokens）· 输入/输出 ${servingInput.avgInputTokens}/${servingInput.avgOutputTokens} tok · SLA: TTFT ≤ ${servingInput.ttftSlaMs}ms / ITL ≤ ${servingInput.itlSlaMs}ms`,
      `- **Continuous Batching 配卡**：单副本 TP=${servingResult.tpPerReplica} · KV 并发上限 ${servingResult.maxConcurrentByKv} / 有效批 ${servingResult.effectiveBatchSize} · 预估 TTFT ${servingResult.predictedTtftMs.toFixed(0)}ms / ITL ${servingResult.predictedItlMs.toFixed(1)}ms · 瓶颈：${servingResult.bottleneckLabel}`,
      ``,
      `| 评估维度 | 自建 GPU 集群 (${servingResult.minGpus}× ${servingResult.gpu.shortName}) | 商业 API ($${servingInput.apiInputUsdPerM}/$${servingInput.apiOutputUsdPerM} per 1M) |`,
      `|---|---:|---:|`,
      `| 满足峰值 SLA 最小规模 | ${servingResult.minGpus} 卡（${servingResult.minReplicas} 副本 × TP=${servingResult.tpPerReplica}） | 按量弹性（无固定机位） |`,
      `| 月度总成本 | $${Math.round(servingResult.selfHostedMonthlyUsd).toLocaleString('en-US')}/月 | $${Math.round(servingResult.apiMonthlyUsd).toLocaleString('en-US')}/月 |`,
      `| 等效百万 Token 综合单价 | $${servingResult.selfHostedEffectiveUsdPerM.toFixed(2)}/1M | $${servingResult.blendedApiUsdPerM.toFixed(2)}/1M |`,
      `| 精确盈亏平衡点 (Break-Even) | ${beLabel} | — |`,
      ``,
      `- **选型结论**：${servingResult.recommendationTitle} — ${servingResult.recommendationReason}`,
      ``,
      `## 5. 理论依据与站内延伸阅读`,
      ``,
    );
  } else {
    lines.push(`## 4. 理论依据与站内延伸阅读`, ``);
  }

  lines.push(...SYSTEM_ARTICLE_CITATIONS.map((c) => `- [${c.title}](${c.url})（${c.paperRef}）`), ``);
  return lines.join('\n');
}

export function buildSystemCalcPoroPrompt(
  activeTab: CalculatorTabId,
  ctx: {
    trainingInput: TrainingPlanInput;
    trainingResult: TrainingPlanResult;
    collectiveInput: CollectiveInput;
    collectiveResult: CollectiveResult;
    tcoInput: RetrievalTcoInput;
    tcoResult: RetrievalTcoResult;
    servingInput?: ServingRoiInput;
    servingResult?: ServingRoiResult;
  },
): string {
  if (activeTab === 'training') {
    const { trainingInput: inp, trainingResult: res } = ctx;
    return `请作为分布式大模型训练架构师审查我的集群规划方案：模型 ${inp.totalParamsB}B${inp.isMoE ? ` MoE（激活 ${inp.activeParamsB}B）` : ' Dense'}（L=${inp.numLayers}, h=${inp.hiddenSize}, b=${inp.microBatchSize}, S=${inp.seqLength}），采用 ${inp.precision.toUpperCase()} + ${inp.optimizer.toUpperCase()} + ${inp.zeroStage.toUpperCase()} × TP=${res.tp} × PP=${res.pp} × DP=${res.dp}（重计算=${inp.recompute}），部署在 ${inp.numGpus} 张 ${res.gpu.shortName} 上训练 ${inp.totalTokensT}T Tokens（目标 MFU ${inp.targetMfuPct}%）。当前测算单卡显存 ${res.memory.totalPerGpuGB.toFixed(1)}/${res.vramCapacityGB} GB（${res.isOom ? '已 OOM' : '未 OOM'}），预计工期 ${res.durationDaysPart} 天 ${res.durationHoursPart} 小时。请结合站内 ZeRO、Muon 和 FlashAttention 笔记指出最关键的显存/通信瓶颈与优化建议。`;
  }
  if (activeTab === 'collective') {
    const { collectiveInput: inp, collectiveResult: res } = ctx;
    return `请帮我诊断集合通信瓶颈：算子 ${inp.op.toUpperCase()}（当前 ${inp.algorithm.toUpperCase()}），消息体量 ${inp.messageSizeMB} MB，总卡数 ${inp.worldSize}（${res.nodeCount} 节点 × ${inp.gpusPerNode} 卡/机），机内 NVLink ${inp.nvlinkBidirGBs} GB/s、机间 IB/RoCE ${inp.ibGbps} Gb/s，计算窗口 ${inp.computeStepMs} ms。测算 busbw=${res.busBwGBs.toFixed(1)} GB/s，通信耗时 ${res.selectedTimeMs.toFixed(2)} ms，算力阻塞占比 ${res.blockingSharePct.toFixed(1)}%（${res.verdictLabel}）。该如何重构并行拓扑、Bucket 切分或 DualPipe 计算重叠来压低阻塞？`;
  }
  if (activeTab === 'serving' && ctx.servingInput && ctx.servingResult) {
    const { servingInput: inp, servingResult: res } = ctx;
    const beText =
      res.breakEvenReachable && res.breakEvenDailyTokens !== null
        ? `${(res.breakEvenDailyTokens / 1e6).toFixed(1)}M Tokens/day`
        : '全区间商业 API 占优';
    return `请作为推理引擎架构师审查我的 vLLM / SGLang 推理集群容量规划：模型 ${inp.totalParamsB}B（${inp.weightPrecision.toUpperCase()} 权重 / ${inp.kvPrecision.toUpperCase()} KV），日请求 ${inp.dailyRequests.toLocaleString('en-US')} 次（峰均比 ${inp.peakToAvgRatio.toFixed(1)}×，均输入/输出 ${inp.avgInputTokens}/${inp.avgOutputTokens} tok），SLA 要求 TTFT ≤ ${inp.ttftSlaMs}ms、ITL ≤ ${inp.itlSlaMs}ms。测算采用 ${res.gpu.shortName} ($${inp.gpuHourlyUsd}/hr) 需至少 ${res.minGpus} 卡（${res.minReplicas} 副本 × TP=${res.tpPerReplica}），月自建成本 $${Math.round(res.selfHostedMonthlyUsd)} vs 商业 API ($${inp.apiInputUsdPerM}/$${inp.apiOutputUsdPerM} per 1M) 月账单 $${Math.round(res.apiMonthlyUsd)}，盈亏平衡点 ${beText}，当前瓶颈为「${res.bottleneckLabel}」。如何通过 Prefix Caching、PD 分离、投机解码或混合削峰路由进一步降本？`;
  }
  const { tcoInput: inp, tcoResult: res } = ctx;
  return `请帮我评审检索架构 TCO 选型：文档规模 ${(inp.docCount / 1e4).toFixed(0)} 万段，日均查询 ${inp.dailyQueries.toLocaleString('en-US')} 次，对比 Agentic-SAG2 SQLite FTS5（常驻内存 ${res.sag2.residentRamGB.toFixed(2)} GB，月费 $${res.sag2.monthlyTotalUsd.toFixed(0)}）与 ${inp.vectorDim}d ${inp.quantization.toUpperCase()} HNSW 向量库（常驻内存 ${res.hnsw.residentRamGB.toFixed(2)} GB，初始 Embedding $${res.hnsw.initialEmbedApiUsd.toFixed(0)}，月费 $${res.hnsw.monthlyTotalUsd.toFixed(0)}）。在召回质量、多跳推理与成本之间应该如何权衡？`;
}
