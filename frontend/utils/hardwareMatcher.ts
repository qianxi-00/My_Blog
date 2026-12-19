/**
 * 2026 大模型帕累托前沿计算与本地 GPU 集群私有化部署显存/吞吐匹配引擎。
 *
 * 100% 纯 TypeScript 确定性计算（0 外部依赖、可直接单测与离线降级）：
 * 1. 帕累托最优前沿算法（Minimize X: 成本/显存/激活参数，Maximize Y: 综合/编码/数学/Agent 得分）；
 * 2. 精确计算权重显存 + KV-Cache 显存（显式区分 MHA / GQA / Hybrid-GQA / DeepSeek MLA）+ 运行时开销；
 * 3. 基于显存带宽 Roofline 估算 Decode 吞吐（tok/s），实时输出 🟢 满血流畅 / 🟡 紧凑可跑 / 🔴 显存不足 OOM；
 * 4. 一键生成带参数跳转 `/lab?preset=llm-memory-roofline` 深调链接与小魄罗提问词。
 */

export type AttentionType = 'MLA' | 'GQA' | 'MHA' | 'Hybrid-GQA';
export type LicenseType = 'open' | 'closed';
export type ModelArchitecture = 'MoE' | 'Dense';
export type QuantizationMode = 'BF16' | 'FP8' | 'INT4_AWQ';
export type ContextPresetK = 8 | 32 | 128;

export type ParetoXAxis = 'cost' | 'vram_fp8' | 'active_params';
export type ParetoYAxis = 'overall' | 'coding' | 'math_reasoning' | 'agent_tooling';
export type HardwareMatchVerdict = 'smooth' | 'tight' | 'oom';

export interface BenchmarkLinkedArticle {
  id: number;
  title: string;
  url: string;
  category: string;
  view_count: number;
  published_at?: string | null;
}

export interface BenchmarkLinkedHotspot {
  id: number;
  title: string;
  url: string;
  category: string;
  series_title?: string | null;
  review_score?: number | null;
  heat_score?: number | null;
  topic_date?: string | null;
}

export interface BenchmarkFamilyEvidence {
  family: string;
  article_count: number;
  hotspot_count: number;
  total_docs: number;
  avg_review_score?: number | null;
  top_articles: BenchmarkLinkedArticle[];
  top_hotspots: BenchmarkLinkedHotspot[];
}

export interface BenchmarkModelScores {
  overall: number;
  coding: number;
  math_reasoning: number;
  agent_tooling: number;
}

export interface BenchmarkModelPricing {
  input_per_m_usd: number;
  output_per_m_usd: number;
  blended_per_m_usd: number;
}

export interface BenchmarkModel {
  id: string;
  name: string;
  family: string;
  provider: string;
  release_date: string;
  license_type: LicenseType;
  license_label: string;
  architecture: ModelArchitecture;
  total_params_b: number | null;
  active_params_b: number | null;
  attention_type: AttentionType;
  layers: number | null;
  hidden_dim: number | null;
  num_heads: number | null;
  kv_heads: number | null;
  mla_latent_dim: number | null;
  context_window_k: number;
  scores: BenchmarkModelScores;
  pricing: BenchmarkModelPricing;
  fp8_vram_gb: number | null;
  tags: string[];
  highlight: string;
  lab_preset_hint?: string | null;
  evidence: BenchmarkFamilyEvidence;
}

export interface BenchmarkMatrixSummary {
  total_models: number;
  open_models: number;
  closed_models: number;
  families_count: number;
  site_total_articles: number;
  site_total_hotspots: number;
  linked_articles_count: number;
  linked_hotspots_count: number;
  top_overall_model?: string | null;
  top_open_model?: string | null;
}

export interface BenchmarkFamilyCoverage {
  family: string;
  article_count: number;
  hotspot_count: number;
  total_docs: number;
  avg_review_score?: number | null;
}

export interface BenchmarkMatrixPayload {
  summary: BenchmarkMatrixSummary;
  models: BenchmarkModel[];
  family_coverage: BenchmarkFamilyCoverage[];
  generated_at: string;
}

export interface HardwareProfile {
  id: string;
  name: string;
  shortName: string;
  category: 'consumer' | 'apple-silicon' | 'datacenter';
  gpuCount: number;
  totalVramGB: number;
  /** 扣除系统/图形占用后实际可用于权重+KV 的安全上限比例 */
  usableRatio: number;
  /** 单卡或统一内存带宽 GB/s */
  perCardBandwidthGBs: number;
  /** 单卡 BF16/FP16 算力 TFLOPS */
  perCardBf16Tflops: number;
  /** 单卡 FP8/INT4 有效算力 TFLOPS */
  perCardFp8Tflops: number;
  /** 多卡张量并行通信效率（单卡为 1.0） */
  interconnectEfficiency: number;
  /** 实测显存带宽利用率 MBU */
  bandwidthUtilization: number;
  /** 是否原生支持 FP8 Tensor Core（无硬件 FP8 时运行时按模拟折扣） */
  nativeFp8: boolean;
  /** 对应 /lab 推理沙盒 GPU ID */
  labGpuId: string;
  badge: string;
  note: string;
}

export interface QuantizationSpec {
  id: QuantizationMode;
  label: string;
  shortLabel: string;
  /** 含缩放因子/元数据在内的单参数平均字节数 */
  weightBytesPerParam: number;
  /** 对应生产推荐 KV-Cache 每元素字节数 */
  kvBytesPerElem: number;
  /** 量化精度相对全精度的质量保持说明 */
  qualityNote: string;
  labPrecision: 'FP16' | 'FP8' | 'INT4';
}

export interface HardwareEvaluation {
  modelId: string;
  hardwareId: string;
  quant: QuantizationMode;
  contextK: number;
  concurrency: number;
  effectiveVramGB: number;
  weightsGB: number;
  activeWeightsGB: number;
  kvCacheGB: number;
  mhaBaselineKvGB: number;
  kvSavingsVsMhaPct: number;
  kvPerTokenKB: number;
  runtimeOverheadGB: number;
  totalVramGB: number;
  vramHeadroomGB: number;
  utilizationPct: number;
  estimatedToks: number;
  tpotMs: number;
  verdict: HardwareMatchVerdict;
  verdictLabel: string;
  verdictSummary: string;
  minNodesOrCards: number;
  recommendedFix: string | null;
}

export interface ParetoPoint {
  model: BenchmarkModel;
  x: number;
  y: number;
  isFrontier: boolean;
}

export interface ParetoFrontierResult {
  xAxis: ParetoXAxis;
  yAxis: ParetoYAxis;
  points: ParetoPoint[];
  frontierPoints: ParetoPoint[];
  excludedCount: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
}

// ============================================================================
// 1. 本地 GPU / Apple Silicon / 数据中心硬件规格预设
// ============================================================================

export const HARDWARE_PROFILES: ReadonlyArray<HardwareProfile> = [
  {
    id: 'rtx-4090-24g',
    name: 'RTX 4090 24GB',
    shortName: '4090 24G',
    category: 'consumer',
    gpuCount: 1,
    totalVramGB: 24,
    usableRatio: 0.92,
    perCardBandwidthGBs: 1008,
    perCardBf16Tflops: 165,
    perCardFp8Tflops: 330,
    interconnectEfficiency: 1.0,
    bandwidthUtilization: 0.74,
    nativeFp8: true,
    labGpuId: 'rtx4090',
    badge: '个人消费级',
    note: '单卡 24GB GDDR6X，14B~32B INT4 甜点档主力卡。',
  },
  {
    id: 'rtx-5090-32g',
    name: 'RTX 5090 32GB',
    shortName: '5090 32G',
    category: 'consumer',
    gpuCount: 1,
    totalVramGB: 32,
    usableRatio: 0.92,
    perCardBandwidthGBs: 1792,
    perCardBf16Tflops: 209,
    perCardFp8Tflops: 419,
    interconnectEfficiency: 1.0,
    bandwidthUtilization: 0.76,
    nativeFp8: true,
    labGpuId: 'rtx4090',
    badge: '旗舰消费级',
    note: '1792 GB/s GDDR7 带宽暴涨，单卡可满血 FP8 跑 22B~27B 或高速 INT4 跑 32B。',
  },
  {
    id: 'dual-4090-48g',
    name: '双卡 RTX 4090 48GB',
    shortName: '2×4090 48G',
    category: 'consumer',
    gpuCount: 2,
    totalVramGB: 48,
    usableRatio: 0.9,
    perCardBandwidthGBs: 1008,
    perCardBf16Tflops: 165,
    perCardFp8Tflops: 330,
    interconnectEfficiency: 0.84,
    bandwidthUtilization: 0.72,
    nativeFp8: true,
    labGpuId: 'rtx4090',
    badge: '双卡工作站',
    note: 'TP=2 48GB 显存池，32B FP8 满血与 70B INT4 私有化高性价比方案。',
  },
  {
    id: 'mac-m4-max-128g',
    name: 'Mac Studio M4 Max 128GB',
    shortName: 'M4 Max 128G',
    category: 'apple-silicon',
    gpuCount: 1,
    totalVramGB: 128,
    usableRatio: 0.75,
    perCardBandwidthGBs: 546,
    perCardBf16Tflops: 38,
    perCardFp8Tflops: 56,
    interconnectEfficiency: 1.0,
    bandwidthUtilization: 0.78,
    nativeFp8: false,
    labGpuId: 'rtx4090',
    badge: 'Apple 统一内存',
    note: '96GB GPU 可分配大内存，安静低功耗装载 70B~123B 权重（受 546 GB/s 带宽约束）。',
  },
  {
    id: 'mac-m4-ultra-192g',
    name: 'Mac Studio M4 Ultra 192GB',
    shortName: 'M4 Ultra 192G',
    category: 'apple-silicon',
    gpuCount: 1,
    totalVramGB: 192,
    usableRatio: 0.78,
    perCardBandwidthGBs: 819,
    perCardBf16Tflops: 76,
    perCardFp8Tflops: 112,
    interconnectEfficiency: 1.0,
    bandwidthUtilization: 0.78,
    nativeFp8: false,
    labGpuId: 'a100',
    badge: '桌面怪兽',
    note: '150GB 可用统一内存 + 819 GB/s，可本地 INT4 驱动 Qwen3.8-235B-A22B 等超大 MoE。',
  },
  {
    id: 'a800-h800-80g',
    name: '单卡 A800 / H800 80GB',
    shortName: 'A800/H800 80G',
    category: 'datacenter',
    gpuCount: 1,
    totalVramGB: 80,
    usableRatio: 0.92,
    perCardBandwidthGBs: 2690,
    perCardBf16Tflops: 650,
    perCardFp8Tflops: 1300,
    interconnectEfficiency: 1.0,
    bandwidthUtilization: 0.78,
    nativeFp8: true,
    labGpuId: 'h100',
    badge: '数据中心单卡',
    note: '80GB HBM 高带宽企业卡，32B BF16 满血、70B FP8 / 109B MoE INT4 生产级吞吐。',
  },
  {
    id: 'node-8xh800-640g',
    name: '8×H800 640GB 节点',
    shortName: '8×H800 640G',
    category: 'datacenter',
    gpuCount: 8,
    totalVramGB: 640,
    usableRatio: 0.92,
    perCardBandwidthGBs: 3350,
    perCardBf16Tflops: 989,
    perCardFp8Tflops: 1979,
    interconnectEfficiency: 0.82,
    bandwidthUtilization: 0.76,
    nativeFp8: true,
    labGpuId: 'h100',
    badge: '满血旗舰集群',
    note: '8 卡 NVLink 640GB HBM3 整机节点，支持 DeepSeek-V4.1/R1 671B（INT4/高压缩 FP8）及 400B 级 MoE 满血高并发。',
  },
];

export const QUANTIZATION_SPECS: Record<QuantizationMode, QuantizationSpec> = {
  BF16: {
    id: 'BF16',
    label: 'BF16 全精度',
    shortLabel: 'BF16',
    weightBytesPerParam: 2.0,
    kvBytesPerElem: 2.0,
    qualityNote: '零量化损失，显存需求最高',
    labPrecision: 'FP16',
  },
  FP8: {
    id: 'FP8',
    label: 'FP8 (W8A8 / E4M3)',
    shortLabel: 'FP8',
    weightBytesPerParam: 1.02,
    kvBytesPerElem: 1.0,
    qualityNote: '生产主力档，精度损失 <0.3% 且显存减半',
    labPrecision: 'FP8',
  },
  INT4_AWQ: {
    id: 'INT4_AWQ',
    label: 'INT4 AWQ / GPTQ',
    shortLabel: 'INT4 AWQ',
    weightBytesPerParam: 0.56,
    kvBytesPerElem: 1.0,
    qualityNote: '消费级与大 MoE 救星，含 group-128 scale 元数据',
    labPrecision: 'INT4',
  },
};

export const CONTEXT_PRESETS_K: ReadonlyArray<{ value: ContextPresetK; label: string; desc: string }> = [
  { value: 8, label: '8K 上下文', desc: '日常问答 / 单文件代码' },
  { value: 32, label: '32K 上下文', desc: '长思维链 / 中型仓库' },
  { value: 128, label: '128K 上下文', desc: '整库阅读 / 长论文分析' },
];

export const PARETO_X_OPTIONS: ReadonlyArray<{
  id: ParetoXAxis;
  label: string;
  shortLabel: string;
  unit: string;
  description: string;
  logScale: boolean;
}> = [
  {
    id: 'cost',
    label: '推理成本 ($/1M tokens)',
    shortLabel: '推理成本 $/1M',
    unit: '$/1M',
    description: '3:1 输入输出混合参考单价，越靠左越省钱（覆盖全部开闭源模型）',
    logScale: true,
  },
  {
    id: 'vram_fp8',
    label: 'FP8 部署显存需求 (GB)',
    shortLabel: 'FP8 显存 GB',
    unit: 'GB',
    description: '单路 32K 上下文 FP8 权重 + KV-Cache 参考显存，越靠左越轻量（仅开源模型）',
    logScale: true,
  },
  {
    id: 'active_params',
    label: 'MoE/Dense 激活参数量 (B)',
    shortLabel: '激活参数量 B',
    unit: 'B',
    description: '每生成 1 token 实际激活的参数规模，直接决定推理算力与延迟（仅开源模型）',
    logScale: true,
  },
];

export const PARETO_Y_OPTIONS: ReadonlyArray<{
  id: ParetoYAxis;
  label: string;
  shortLabel: string;
}> = [
  { id: 'overall', label: '综合工程与编码得分', shortLabel: '综合工程' },
  { id: 'coding', label: '软件工程与代码能力', shortLabel: '编码能力' },
  { id: 'math_reasoning', label: '数学与长思维链推理', shortLabel: '数学推理' },
  { id: 'agent_tooling', label: 'Agent 工具编排规划', shortLabel: 'Agent 编排' },
];

// ============================================================================
// 2. 精确显存（MHA / GQA / MLA 差异）与吞吐匹配核心计算
// ============================================================================

const GIB = 1024 ** 3;

export function getHardwareById(id: string): HardwareProfile {
  return HARDWARE_PROFILES.find((h) => h.id === id) ?? HARDWARE_PROFILES[0];
}

/**
 * 计算单 token 在不同注意力架构下的 KV-Cache 字节数：
 * - MHA: 2 * L * d_model * bytes
 * - GQA: 2 * L * d_model * (n_kv / n_heads) * bytes
 * - Hybrid-GQA: 混合滑动窗口/局部全局注意力，长上下文下按有效全局层比例 0.35 估算 KV 增长
 * - MLA (DeepSeek): L * (d_c + d_R) * bytes（无 2 倍 K/V 重复，压缩比相对 MHA > 93%）
 */
export function computeKvBytesPerToken(
  model: Pick<
    BenchmarkModel,
    'attention_type' | 'layers' | 'hidden_dim' | 'num_heads' | 'kv_heads' | 'mla_latent_dim'
  >,
  kvBytesPerElem: number,
  contextTokens: number,
): { actualBytes: number; mhaBytes: number } {
  const layers = Math.max(1, model.layers ?? 48);
  const hiddenDim = Math.max(512, model.hidden_dim ?? 4096);
  const numHeads = Math.max(1, model.num_heads ?? 32);
  const kvHeads = Math.max(1, Math.min(numHeads, model.kv_heads ?? 8));
  const mlaLatentDim = Math.max(128, model.mla_latent_dim ?? 576);

  const mhaBytes = 2 * layers * hiddenDim * kvBytesPerElem;

  if (model.attention_type === 'MLA') {
    const actualBytes = layers * mlaLatentDim * kvBytesPerElem;
    return { actualBytes, mhaBytes };
  }
  if (model.attention_type === 'MHA') {
    return { actualBytes: mhaBytes, mhaBytes };
  }

  const gqaBytes = 2 * layers * (hiddenDim * (kvHeads / numHeads)) * kvBytesPerElem;
  if (model.attention_type === 'Hybrid-GQA') {
    // 典型 5:1 或 3:1 局部滑动窗口(4K~8K) + 全局层混排：超长上下文时局部层 KV 封顶
    const windowCapRatio = contextTokens > 8192 ? 0.35 + (0.65 * 8192) / contextTokens : 1.0;
    return { actualBytes: gqaBytes * windowCapRatio, mhaBytes };
  }
  return { actualBytes: gqaBytes, mhaBytes };
}

/**
 * 评估某款开源模型在指定本地硬件 + 量化精度 + 上下文 + 并发下的部署可行性与预估 tok/s。
 */
export function evaluateModelOnHardware(
  model: BenchmarkModel,
  hardware: HardwareProfile,
  quant: QuantizationMode,
  contextK: number,
  concurrency = 1,
): HardwareEvaluation {
  const qSpec = QUANTIZATION_SPECS[quant];
  const safeCtxK = Math.max(1, Math.min(model.context_window_k, Math.round(contextK)));
  const contextTokens = safeCtxK * 1024;
  const safeConc = Math.max(1, Math.min(64, Math.round(concurrency)));

  const totalParamsB = Math.max(0.5, model.total_params_b ?? 32);
  const activeParamsB = Math.max(0.5, Math.min(totalParamsB, model.active_params_b ?? totalParamsB));

  const weightsGB = (totalParamsB * 1e9 * qSpec.weightBytesPerParam) / GIB;
  const activeWeightsGB = (activeParamsB * 1e9 * qSpec.weightBytesPerParam) / GIB;

  const { actualBytes, mhaBytes } = computeKvBytesPerToken(model, qSpec.kvBytesPerElem, contextTokens);
  const kvCacheGB = (actualBytes * contextTokens * safeConc) / GIB;
  const mhaBaselineKvGB = (mhaBytes * contextTokens * safeConc) / GIB;
  const kvSavingsVsMhaPct =
    mhaBaselineKvGB > 1e-6 ? Math.max(0, (1 - kvCacheGB / mhaBaselineKvGB) * 100) : 0;

  const layers = model.layers ?? 48;
  const hiddenDim = model.hidden_dim ?? 4096;
  // CUDA/Metal 引擎常驻上下文 + 激活张量工作区 + PagedAttention 碎片余量
  const baseEngineOverhead = hardware.category === 'apple-silicon' ? 1.2 : 0.9 * Math.min(hardware.gpuCount, 4);
  const activationWorkspace = (safeConc * hiddenDim * 14 * 2) / GIB + Math.min(18, weightsGB * 0.028);
  const runtimeOverheadGB = baseEngineOverhead + activationWorkspace + layers * 0.004;

  const totalVramGB = weightsGB + kvCacheGB + runtimeOverheadGB;
  const effectiveVramGB = hardware.totalVramGB * hardware.usableRatio;
  const utilizationPct = (totalVramGB / Math.max(1, effectiveVramGB)) * 100;
  const vramHeadroomGB = effectiveVramGB - totalVramGB;

  // Decode 吞吐估算（Memory-Bandwidth Roofline + MoE 路由微折扣 + 多卡通信效率）
  const aggregateBwGBs =
    hardware.perCardBandwidthGBs * hardware.gpuCount * hardware.interconnectEfficiency * hardware.bandwidthUtilization;
  const perCardPeakTflops = quant === 'BF16' ? hardware.perCardBf16Tflops : hardware.perCardFp8Tflops;
  const fp8Penalty = quant === 'FP8' && !hardware.nativeFp8 ? 0.82 : 1.0;
  const moeRoutingEfficiency = model.architecture === 'MoE' ? 0.88 : 1.0;
  const effectiveBwGBs = aggregateBwGBs * fp8Penalty * moeRoutingEfficiency;
  const aggregateTflops = perCardPeakTflops * hardware.gpuCount * hardware.interconnectEfficiency * 0.58;

  // 每生成 1 个并发步读取：全部激活权重 + 全部活跃 KV-Cache
  const bytesReadPerStepGB = activeWeightsGB + kvCacheGB;
  const memTimeMs = (bytesReadPerStepGB / Math.max(1, effectiveBwGBs)) * 1000;
  const flopsPerStep = 2 * activeParamsB * 1e9 * safeConc;
  const computeTimeMs = (flopsPerStep / (Math.max(1, aggregateTflops) * 1e12)) * 1000;
  const tpotMs = Math.max(memTimeMs, computeTimeMs);
  // 单路用户体验吐字速率（tok/s per stream）
  const perStreamToks = 1000 / Math.max(0.2, tpotMs);
  const estimatedToks = Number(perStreamToks.toFixed(1));

  const minNodesOrCards = Math.max(1, Math.ceil(totalVramGB / Math.max(1, effectiveVramGB)));

  let verdict: HardwareMatchVerdict;
  let verdictLabel: string;
  let verdictSummary: string;
  let recommendedFix: string | null = null;

  if (utilizationPct > 100) {
    verdict = 'oom';
    verdictLabel = '显存不足 OOM';
    const deficit = Math.max(0.1, totalVramGB - effectiveVramGB);
    verdictSummary = `超出可用显存 ${deficit.toFixed(1)} GB（需 ${totalVramGB.toFixed(1)} / ${effectiveVramGB.toFixed(0)} GB）`;
    if (quant === 'BF16') {
      recommendedFix = '建议切至 FP8 或 INT4 AWQ，显存可直降 50%~72%';
    } else if (quant === 'FP8') {
      recommendedFix = '建议切至 INT4 AWQ 或缩短并发上下文至 8K/32K';
    } else {
      recommendedFix = `建议升级至更大显存节点（约需 ${minNodesOrCards}× 当前规格）`;
    }
  } else if (utilizationPct <= 85 && estimatedToks >= 14) {
    verdict = 'smooth';
    verdictLabel = '满血流畅';
    verdictSummary = `余量 ${vramHeadroomGB.toFixed(1)} GB · 预估 ${estimatedToks} tok/s（TPOT ${tpotMs.toFixed(1)} ms）`;
  } else {
    verdict = 'tight';
    verdictLabel = '紧凑可跑';
    if (utilizationPct > 85) {
      verdictSummary = `显存占用 ${utilizationPct.toFixed(0)}% 较紧 · 预估 ${estimatedToks} tok/s，建议控制并发`;
      recommendedFix = '建议开启 Prefix Caching 或降一档上下文留出 KV 安全缓冲';
    } else {
      verdictSummary = `显存充足（占 ${utilizationPct.toFixed(0)}%），受内存带宽限制约 ${estimatedToks} tok/s`;
      recommendedFix = '建议开启投机采样（MTP / EAGLE）提升单路吐字速度';
    }
  }

  return {
    modelId: model.id,
    hardwareId: hardware.id,
    quant,
    contextK: safeCtxK,
    concurrency: safeConc,
    effectiveVramGB: Number(effectiveVramGB.toFixed(1)),
    weightsGB: Number(weightsGB.toFixed(1)),
    activeWeightsGB: Number(activeWeightsGB.toFixed(1)),
    kvCacheGB: Number(kvCacheGB.toFixed(2)),
    mhaBaselineKvGB: Number(mhaBaselineKvGB.toFixed(2)),
    kvSavingsVsMhaPct: Number(kvSavingsVsMhaPct.toFixed(1)),
    kvPerTokenKB: Number((actualBytes / 1024).toFixed(2)),
    runtimeOverheadGB: Number(runtimeOverheadGB.toFixed(1)),
    totalVramGB: Number(totalVramGB.toFixed(1)),
    vramHeadroomGB: Number(vramHeadroomGB.toFixed(1)),
    utilizationPct: Number(utilizationPct.toFixed(1)),
    estimatedToks,
    tpotMs: Number(tpotMs.toFixed(1)),
    verdict,
    verdictLabel,
    verdictSummary,
    minNodesOrCards,
    recommendedFix,
  };
}

// ============================================================================
// 3. 帕累托最优前沿算法（Minimize X, Maximize Y）
// ============================================================================

export function extractXValue(model: BenchmarkModel, xAxis: ParetoXAxis): number | null {
  if (xAxis === 'cost') {
    const v = model.pricing?.blended_per_m_usd;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
  }
  if (xAxis === 'vram_fp8') {
    const v = model.fp8_vram_gb;
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
  }
  const v = model.active_params_b;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

export function extractYValue(model: BenchmarkModel, yAxis: ParetoYAxis): number {
  return model.scores[yAxis];
}

/**
 * 计算二维帕累托最优前沿（X 越小越优，Y 越大越优）。
 * 线性扫描复杂度 O(N log N)：按 x 升序、同 x 按 y 降序排列，严格刷新历史最大 y 即为前沿点。
 */
export function computeParetoFrontier(
  models: ReadonlyArray<BenchmarkModel>,
  xAxis: ParetoXAxis,
  yAxis: ParetoYAxis,
): ParetoFrontierResult {
  const valid: Array<{ model: BenchmarkModel; x: number; y: number }> = [];
  let excludedCount = 0;

  for (const m of models) {
    const x = extractXValue(m, xAxis);
    const y = extractYValue(m, yAxis);
    if (x === null || !Number.isFinite(y)) {
      excludedCount += 1;
      continue;
    }
    valid.push({ model: m, x, y });
  }

  valid.sort((a, b) => {
    if (Math.abs(a.x - b.x) > 1e-9) return a.x - b.x;
    if (Math.abs(b.y - a.y) > 1e-9) return b.y - a.y;
    return a.model.id.localeCompare(b.model.id);
  });

  let maxY = -Infinity;
  const points: ParetoPoint[] = [];
  const frontierPoints: ParetoPoint[] = [];

  for (const item of valid) {
    const isFrontier = item.y > maxY + 1e-9;
    if (isFrontier) {
      maxY = item.y;
    }
    const pt: ParetoPoint = { ...item, isFrontier };
    points.push(pt);
    if (isFrontier) {
      frontierPoints.push(pt);
    }
  }

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);

  return {
    xAxis,
    yAxis,
    points,
    frontierPoints,
    excludedCount,
    xMin: xs.length ? Math.min(...xs) : 0.05,
    xMax: xs.length ? Math.max(...xs) : 30,
    yMin: ys.length ? Math.min(...ys) : 70,
    yMax: ys.length ? Math.max(...ys) : 100,
  };
}

// ============================================================================
// 3b. 确定性 SVG 散点标签防碰撞排斥布局（零文字重叠）
// ============================================================================

export interface ScatterLabelInput {
  id: string;
  label: string;
  cx: number;
  cy: number;
  radius: number;
  isFrontier: boolean;
  isSelected?: boolean;
  isHovered?: boolean;
}

export interface ScatterLabelBounds {
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
}

export interface ScatterLabelBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ScatterLabelPlacement {
  id: string;
  label: string;
  x: number;
  y: number;
  anchor: 'start' | 'end';
  box: ScatterLabelBox;
  cx: number;
  cy: number;
  /** 引线终点（贴近标签水平锚边） */
  leaderX: number;
  leaderY: number;
  needsLeader: boolean;
  isFrontier: boolean;
  isHighlighted: boolean;
}

const LABEL_FONT_HEIGHT = 13;
const LABEL_PAD_X = 4;
const LABEL_PAD_Y = 2;

function estimateSvgLabelWidth(text: string): number {
  let width = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code > 0x7f) {
      width += 11;
    } else if (code >= 65 && code <= 90) {
      width += 7.2;
    } else if (text[i] === '-' || text[i] === '.' || text[i] === ' ') {
      width += 3.8;
    } else {
      width += 6.2;
    }
  }
  return width + 4;
}

export function scatterLabelBoxesOverlap(
  a: ScatterLabelBox,
  b: ScatterLabelBox,
  gapX = 0,
  gapY = 0,
): boolean {
  return (
    a.left < b.right + gapX &&
    a.right + gapX > b.left &&
    a.top < b.bottom + gapY &&
    a.bottom + gapY > b.top
  );
}

function buildCandidatePlacement(
  input: ScatterLabelInput,
  anchor: 'start' | 'end',
  dx: number,
  dy: number,
  width: number,
  bounds: ScatterLabelBounds,
): ScatterLabelPlacement {
  const baselineOffset = 3.5;
  const rawX = anchor === 'start' ? input.cx + input.radius + dx : input.cx - input.radius - dx;
  const rawY = input.cy + baselineOffset + dy;

  // 水平方向钳制在绘图区内，保证标签不被 SVG 边缘裁切
  let x = rawX;
  if (anchor === 'start') {
    x = Math.max(bounds.plotLeft + 2, Math.min(bounds.plotRight - width - 2, rawX));
  } else {
    x = Math.min(bounds.plotRight - 2, Math.max(bounds.plotLeft + width + 2, rawX));
  }

  // 垂直方向钳制在绘图区内
  const minBaseline = bounds.plotTop + LABEL_FONT_HEIGHT;
  const maxBaseline = bounds.plotBottom - 3;
  const y = Math.max(minBaseline, Math.min(maxBaseline, rawY));

  const left = anchor === 'start' ? x : x - width;
  const right = anchor === 'start' ? x + width : x;
  const top = y - LABEL_FONT_HEIGHT + 2;
  const bottom = y + 2;

  const leaderX = anchor === 'start' ? left - 2 : right + 2;
  const leaderY = (top + bottom) / 2;
  const distFromDot = Math.hypot(leaderX - input.cx, leaderY - input.cy);
  const needsLeader = Math.abs(dy) >= 12 || dx >= 14 || distFromDot > input.radius + 14;

  return {
    id: input.id,
    label: input.label,
    x: Number(x.toFixed(1)),
    y: Number(y.toFixed(1)),
    anchor,
    box: {
      left: Number(left.toFixed(1)),
      top: Number(top.toFixed(1)),
      right: Number(right.toFixed(1)),
      bottom: Number(bottom.toFixed(1)),
    },
    cx: input.cx,
    cy: input.cy,
    leaderX: Number(leaderX.toFixed(1)),
    leaderY: Number(leaderY.toFixed(1)),
    needsLeader,
    isFrontier: input.isFrontier,
    isHighlighted: Boolean(input.isHovered || input.isSelected),
  };
}

/**
 * 确定性 SVG 散点标签防碰撞排斥布局算法。
 *
 * 优先级：悬停点 > 选中点 > 帕累托前沿模型 > 普通非前沿模型。
 * - 前沿 / 选中 / 悬停标签保证 100% 展示，且相互之间严格 0 重叠；
 * - 密集簇自动尝试上下错位、左右翻转与引线扩展槽位；
 * - 非前沿点仅在存在无碰撞空位时展示，悬停时自动优先亮起。
 */
export function resolveScatterLabelLayout(
  inputs: ReadonlyArray<ScatterLabelInput>,
  bounds: ScatterLabelBounds,
): ScatterLabelPlacement[] {
  const plotMidRight = bounds.plotRight - (bounds.plotRight - bounds.plotLeft) * 0.24;

  const sorted = [...inputs].sort((a, b) => {
    const rank = (item: ScatterLabelInput) => {
      if (item.isHovered) return 0;
      if (item.isSelected) return 1;
      if (item.isFrontier) return 2;
      return 3;
    };
    const rDiff = rank(a) - rank(b);
    if (rDiff !== 0) return rDiff;
    if (a.cy !== b.cy) return a.cy - b.cy;
    if (a.cx !== b.cx) return a.cx - b.cx;
    return a.id.localeCompare(b.id);
  });

  const placed: ScatterLabelPlacement[] = [];

  // 记录所有散点中心（用于避免非前沿/前沿文字盖住别的圆点）
  const dotBoxes: Array<{ id: string; box: ScatterLabelBox }> = inputs.map((pt) => {
    const r = pt.radius + 2.5;
    return {
      id: pt.id,
      box: { left: pt.cx - r, top: pt.cy - r, right: pt.cx + r, bottom: pt.cy + r },
    };
  });

  const buildSlots = (preferred: 'start' | 'end'): Array<{ anchor: 'start' | 'end'; dx: number; dy: number }> => {
    const other: 'start' | 'end' = preferred === 'start' ? 'end' : 'start';
    return [
      // 1. 紧邻默认槽位
      { anchor: preferred, dx: 6, dy: 0 },
      { anchor: other, dx: 6, dy: 0 },
      // 2. 轻度上下错位（消除如 Qwen3-Coder / Llama-4-Scout 的双点微叠）
      { anchor: preferred, dx: 6, dy: -16 },
      { anchor: preferred, dx: 6, dy: 16 },
      { anchor: other, dx: 6, dy: -16 },
      { anchor: other, dx: 6, dy: 16 },
      // 3. 中距错位 + 引线
      { anchor: preferred, dx: 16, dy: -22 },
      { anchor: other, dx: 16, dy: -22 },
      { anchor: preferred, dx: 16, dy: 24 },
      { anchor: other, dx: 16, dy: 24 },
      { anchor: preferred, dx: 10, dy: -36 },
      { anchor: other, dx: 10, dy: -36 },
      { anchor: preferred, dx: 10, dy: 38 },
      { anchor: other, dx: 10, dy: 38 },
      // 4. 远距引线槽位（极端密集簇兜底）
      { anchor: preferred, dx: 24, dy: -52 },
      { anchor: other, dx: 24, dy: -52 },
      { anchor: preferred, dx: 24, dy: 52 },
      { anchor: other, dx: 24, dy: 52 },
      { anchor: preferred, dx: 34, dy: -18 },
      { anchor: other, dx: 34, dy: -18 },
      { anchor: preferred, dx: 34, dy: 20 },
      { anchor: other, dx: 34, dy: 20 },
      { anchor: preferred, dx: 12, dy: -68 },
      { anchor: other, dx: 12, dy: -68 },
      { anchor: preferred, dx: 12, dy: 68 },
      { anchor: other, dx: 12, dy: 68 },
    ];
  };

  for (const item of sorted) {
    const forced = Boolean(item.isHovered || item.isSelected || item.isFrontier);
    const width = estimateSvgLabelWidth(item.label);
    const preferred: 'start' | 'end' = item.cx > plotMidRight ? 'end' : 'start';
    const slots = buildSlots(preferred);

    let chosen: ScatterLabelPlacement | null = null;
    let firstLabelSafe: ScatterLabelPlacement | null = null;

    for (const slot of slots) {
      const candidate = buildCandidatePlacement(item, slot.anchor, slot.dx, slot.dy, width, bounds);
      const hitsLabel = placed.some((p) =>
        scatterLabelBoxesOverlap(candidate.box, p.box, LABEL_PAD_X, LABEL_PAD_Y),
      );
      if (hitsLabel) continue;

      if (!firstLabelSafe) firstLabelSafe = candidate;

      const hitsDot = dotBoxes.some(
        (d) => d.id !== item.id && scatterLabelBoxesOverlap(candidate.box, d.box, 1, 1),
      );
      if (!hitsDot) {
        chosen = candidate;
        break;
      }
    }

    if (!chosen && firstLabelSafe) {
      // 前沿/选中/悬停允许压过空白边缘点位，但仍保证严格不与任何已放置文字重叠
      if (forced) {
        chosen = firstLabelSafe;
      } else {
        // 非前沿点若无完全避开圆点的槽位，优先保持画面清爽不遮挡散点
        chosen = null;
      }
    }

    // 极端兜底：扫描更大垂直偏移网格，确保必展示标签 100% 零文字重叠
    if (!chosen && forced) {
      const scanAnchors: Array<'start' | 'end'> = [preferred, preferred === 'start' ? 'end' : 'start'];
      const maxSpan = Math.ceil(bounds.plotBottom - bounds.plotTop);
      outer: for (let dist = 16; dist <= maxSpan; dist += 15) {
        for (const dy of [-dist, dist]) {
          for (const dx of [8, 22, 42]) {
            for (const anchor of scanAnchors) {
              const candidate = buildCandidatePlacement(item, anchor, dx, dy, width, bounds);
              const hitsLabel = placed.some((p) =>
                scatterLabelBoxesOverlap(candidate.box, p.box, 1, 1),
              );
              if (!hitsLabel) {
                chosen = candidate;
                break outer;
              }
            }
          }
        }
      }
    }

    if (chosen) {
      placed.push(chosen);
    }
  }

  return placed;
}

// ============================================================================
// 4. 跨页面联动 URL 与小魄罗提示词构造
// ============================================================================

export function buildLabSandboxUrl(
  model: BenchmarkModel,
  hardware: HardwareProfile,
  quant: QuantizationMode,
  contextK: number,
): string {
  const params = new URLSearchParams();
  params.set('preset', 'llm-memory-roofline');
  params.set('model', model.lab_preset_hint || model.id);
  params.set('gpu', hardware.labGpuId);
  params.set('quant', QUANTIZATION_SPECS[quant].labPrecision);
  params.set('ctx', String(Math.round(contextK * 1024)));
  if (model.total_params_b) params.set('paramsB', String(model.total_params_b));
  if (model.active_params_b) params.set('activeB', String(model.active_params_b));
  params.set('attn', model.attention_type);
  return `/lab?${params.toString()}`;
}

export function buildBenchmarkPoroPrompt(
  model: BenchmarkModel,
  hardware: HardwareProfile,
  quant: QuantizationMode,
  contextK: number,
  evaluation?: HardwareEvaluation | null,
): string {
  const base = `请结合站内文章与技术细节，深度对比分析 ${model.name}（${model.provider}，${model.architecture}，注意力架构 ${model.attention_type}，综合分 ${model.scores.overall}，编码 ${model.scores.coding}，数学推理 ${model.scores.math_reasoning}，Agent ${model.scores.agent_tooling}）。`;
  if (model.license_type === 'open' && evaluation) {
    return `${base} 我计划在 ${hardware.name} 上使用 ${QUANTIZATION_SPECS[quant].shortLabel} 精度部署 ${contextK}K 上下文（当前估算需 ${evaluation.totalVramGB} GB 显存，状态：${evaluation.verdictLabel}，预估 ${evaluation.estimatedToks} tok/s），请给出 vLLM / SGLang 工程部署优化建议与同档替代方案。`;
  }
  return `${base} 其 API 混合参考价约 $${model.pricing.blended_per_m_usd}/1M tokens，请从帕累托性价比、开源平替与 Agent 工程落地角度给出选型建议。`;
}

// ============================================================================
// 4b. Wave 13：2~4 款模型六维能力雷达比武引擎（原生 SVG 坐标 + 规格差异高亮）
// ============================================================================

export type RadarDimensionKey =
  | 'coding'
  | 'math_reasoning'
  | 'agent_tooling'
  | 'context_cost_efficiency'
  | 'open_deployability'
  | 'kv_memory_efficiency';

export interface RadarDimensionMeta {
  key: RadarDimensionKey;
  label: string;
  shortLabel: string;
  description: string;
}

export interface ModelRadarProfile {
  model: BenchmarkModel;
  dimensions: Record<RadarDimensionKey, number>;
  averageScore: number;
  kvSavingsVsMhaPct: number | null;
}

export interface DuelPreset {
  id: string;
  label: string;
  modelIds: ReadonlyArray<string>;
}

export const DUEL_MIN_MODELS = 2;
export const DUEL_MAX_MODELS = 4;

export const DEFAULT_DUEL_MODEL_IDS: ReadonlyArray<string> = [
  'deepseek-v4-1',
  'qwen3-8-235b-a22b',
  'claude-sonnet-4-5',
];

export const DUEL_SERIES_PALETTE: ReadonlyArray<{
  stroke: string;
  fill: string;
  dotClass: string;
  badgeClass: string;
}> = [
  {
    stroke: '#10b981',
    fill: 'rgba(16, 185, 129, 0.22)',
    dotClass: 'bg-emerald-500',
    badgeClass:
      'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border-emerald-300/80 dark:border-emerald-700/70',
  },
  {
    stroke: '#0ea5e9',
    fill: 'rgba(14, 165, 233, 0.20)',
    dotClass: 'bg-sky-500',
    badgeClass:
      'bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 border-sky-300/80 dark:border-sky-700/70',
  },
  {
    stroke: '#8b5cf6',
    fill: 'rgba(139, 92, 246, 0.20)',
    dotClass: 'bg-violet-500',
    badgeClass:
      'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border-violet-300/80 dark:border-violet-700/70',
  },
  {
    stroke: '#f59e0b',
    fill: 'rgba(245, 158, 11, 0.20)',
    dotClass: 'bg-amber-500',
    badgeClass:
      'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300/80 dark:border-amber-700/70',
  },
];

export const DUEL_PRESETS: ReadonlyArray<DuelPreset> = [
  {
    id: 'flagship-trio',
    label: '旗舰三强 (DS / Qwen / Sonnet)',
    modelIds: ['deepseek-v4-1', 'qwen3-8-235b-a22b', 'claude-sonnet-4-5'],
  },
  {
    id: 'single-gpu-quartet',
    label: '单卡私有化四杰',
    modelIds: ['qwen3-8-32b', 'qwen3-coder-30b-a3b', 'deepseek-r1-distill-32b', 'gemma-3-27b'],
  },
  {
    id: 'closed-titans',
    label: '闭源顶配三雄',
    modelIds: ['claude-opus-4-1', 'gpt-5', 'gemini-2-5-pro'],
  },
  {
    id: 'kv-arch-duel',
    label: 'MLA vs GQA vs MHA',
    modelIds: ['deepseek-v4-1', 'qwen3-8-235b-a22b', 'llama-4-maverick', 'phi-4-14b'],
  },
];

export const RADAR_DIMENSIONS: ReadonlyArray<RadarDimensionMeta> = [
  {
    key: 'coding',
    label: '编码工程',
    shortLabel: '编码工程',
    description: 'SWE-bench / LiveCodeBench 仓库级软件工程与代码修复得分',
  },
  {
    key: 'math_reasoning',
    label: '数学推理',
    shortLabel: '数学推理',
    description: 'AIME / Olympiad 复杂数学与长思维链深度推演能力',
  },
  {
    key: 'agent_tooling',
    label: 'Agent 工具编排',
    shortLabel: 'Agent 编排',
    description: '多步 Function Calling / MCP 协议规划与工具纠错能力',
  },
  {
    key: 'context_cost_efficiency',
    label: '长上下文性价比',
    shortLabel: '长上下文性价比',
    description: '综合上下文窗口长度与百万 Token 混合推理单价的性价比指数',
  },
  {
    key: 'open_deployability',
    label: '开源部署友好度',
    shortLabel: '开源部署友好',
    description: '开源协议宽松度、私有化权重显存门槛与 MoE 激活效率综合评分',
  },
  {
    key: 'kv_memory_efficiency',
    label: 'KV 显存效率',
    shortLabel: 'KV 显存效率',
    description: '基于 MLA / Hybrid-GQA / GQA / MHA 实算 KV-Cache 压缩红利',
  },
];

function clampScore(v: number, min = 0, max = 100): number {
  if (!Number.isFinite(v)) return min;
  return Number(Math.max(min, Math.min(max, v)).toFixed(1));
}

/**
 * 计算单款模型的六维能力雷达档案（全部维度严格归一化至 0~100）。
 */
export function computeModelRadarProfile(model: BenchmarkModel): ModelRadarProfile {
  const coding = clampScore(model.scores.coding);
  const math_reasoning = clampScore(model.scores.math_reasoning);
  const agent_tooling = clampScore(model.scores.agent_tooling);

  // 4. 长上下文性价比：结合对数上下文容量（16K~10M）与对数推理低价优势（$0.05~$30/1M）
  const ctxK = Math.max(8, model.context_window_k || 128);
  const ctxScore = Math.max(32, Math.min(100, 32 + (Math.log2(ctxK) - 3) * 10));
  const blended = Math.max(0.05, model.pricing?.blended_per_m_usd ?? 1.0);
  const costScore = Math.max(20, Math.min(99, 98 - Math.log10(blended / 0.05) * 26));
  const context_cost_efficiency = clampScore(0.45 * ctxScore + 0.55 * costScore);

  // 5. 开源部署友好度：开源协议 + FP8 显存门槛 + MoE 低激活加速红利；闭源仅反映 API 接入基线
  let open_deployability: number;
  if (model.license_type === 'closed') {
    const apiEaseBonus = blended <= 0.5 ? 6 : blended <= 2.0 ? 3 : 0;
    open_deployability = clampScore(20 + apiEaseBonus);
  } else {
    const permissive = /mit|apache/i.test(model.license_label);
    const licenseScore = permissive ? 100 : 88;
    const vram = model.fp8_vram_gb ?? 80;
    const vramScore =
      vram <= 24 ? 98 : vram <= 40 ? 92 : vram <= 80 ? 84 : vram <= 160 ? 74 : vram <= 300 ? 66 : 58;
    const moeBonus = model.architecture === 'MoE' && (model.active_params_b ?? 99) <= 40 ? 8 : 0;
    open_deployability = clampScore(0.42 * licenseScore + 0.58 * vramScore + moeBonus, 45, 99);
  }

  // 6. KV 显存效率：开源模型基于真实注意力参数由 computeKvBytesPerToken 实算；闭源模型按公开上下文规格估算
  let kv_memory_efficiency: number;
  let kvSavingsVsMhaPct: number | null = null;
  if (model.license_type === 'open' && model.layers && model.hidden_dim) {
    const { actualBytes, mhaBytes } = computeKvBytesPerToken(model, 1.0, 32768);
    const savingsPct = mhaBytes > 0 ? Math.max(0, (1 - actualBytes / mhaBytes) * 100) : 0;
    kvSavingsVsMhaPct = Number(savingsPct.toFixed(1));
    const kvPerTokenKB = actualBytes / 1024;
    const compactBonus = kvPerTokenKB <= 45 ? 4 : kvPerTokenKB <= 80 ? 1.5 : 0;
    kv_memory_efficiency = clampScore(25 + savingsPct * 0.72 + compactBonus, 25, 99);
  } else {
    kv_memory_efficiency = clampScore(
      ctxK >= 1000 ? 78 : ctxK >= 400 ? 72 : ctxK >= 200 ? 66 : 60,
    );
  }

  const dimensions: Record<RadarDimensionKey, number> = {
    coding,
    math_reasoning,
    agent_tooling,
    context_cost_efficiency,
    open_deployability,
    kv_memory_efficiency,
  };

  const sum = RADAR_DIMENSIONS.reduce((acc, dim) => acc + dimensions[dim.key], 0);
  const averageScore = Number((sum / RADAR_DIMENSIONS.length).toFixed(1));

  return {
    model,
    dimensions,
    averageScore,
    kvSavingsVsMhaPct,
  };
}

/**
 * 计算原生 SVG 六维雷达多边形顶点坐标（从正上方 12 点方向顺时针排布 6 轴）。
 */
export function computeRadarVertices(
  values: ReadonlyArray<number>,
  cx: number,
  cy: number,
  maxRadius: number,
): Array<{ x: number; y: number; angle: number; value: number }> {
  const count = Math.max(3, values.length);
  return values.map((val, idx) => {
    const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / count;
    const ratio = Math.max(0, Math.min(100, val)) / 100;
    const r = ratio * maxRadius;
    return {
      x: Number((cx + Math.cos(angle) * r).toFixed(2)),
      y: Number((cy + Math.sin(angle) * r).toFixed(2)),
      angle,
      value: val,
    };
  });
}

export function buildDuelPoroPrompt(profiles: ReadonlyArray<ModelRadarProfile>): string {
  const summary = profiles
    .map(
      (p) =>
        `${p.model.name}（编码 ${p.dimensions.coding} / 数学 ${p.dimensions.math_reasoning} / Agent ${p.dimensions.agent_tooling} / 长上下文性价比 ${p.dimensions.context_cost_efficiency} / 开源部署 ${p.dimensions.open_deployability} / KV效率 ${p.dimensions.kv_memory_efficiency}，混合参考价 $${p.model.pricing.blended_per_m_usd}/1M）`,
    )
    .join(' vs ');
  return `请结合站内文章与真实工程实践，横向评测并裁决以下 ${profiles.length} 款基座模型的适用场景边界、长上下文成本与私有化取舍：${summary}。请给出清晰的选型决策矩阵。`;
}

// ============================================================================
// 4c. Wave 13：真实 Agent 业务流量月度 API 账单与 Prompt Cache 节省模拟器
// ============================================================================

export interface ApiWorkloadInput {
  dailyRequests: number;
  avgInputTokens: number;
  /** 前缀缓存命中率（0% ~ 90%） */
  cacheHitRatioPct: number;
  avgOutputTokens: number;
  daysPerMonth?: number;
}

export interface ApiWorkloadPreset {
  id: string;
  label: string;
  badge: string;
  description: string;
  workload: Required<ApiWorkloadInput>;
}

export interface ModelMonthlyBill {
  model: BenchmarkModel;
  rank: number;
  monthlyRequests: number;
  monthlyInputTokensM: number;
  monthlyOutputTokensM: number;
  cacheHitRatioPct: number;
  /** 命中 Prompt Cache 的输入 Token 折扣倍率（例如 0.1 = 1折立省90%，0.25 = 2.5折立省75%） */
  cacheReadMultiplier: number;
  uncachedInputCostUsd: number;
  cachedInputCostUsd: number;
  inputCostUsd: number;
  outputCostUsd: number;
  monthlyTotalUsd: number;
  noCacheMonthlyTotalUsd: number;
  cacheSavedUsd: number;
  cacheSavedPct: number;
  costPer1kRequestsUsd: number;
  /** 相对基线模型的月度节省差额（正数表示比基线更省钱，负数表示更贵） */
  savingsVsBaselineUsd: number;
  savingsVsBaselinePct: number;
}

export interface MonthlyApiBillSimulation {
  workload: Required<ApiWorkloadInput>;
  baselineModelId: string;
  baselineBill: ModelMonthlyBill;
  rankedBills: ModelMonthlyBill[];
  cheapestBill: ModelMonthlyBill;
  bestValueHighTierBill: ModelMonthlyBill;
}

export const API_WORKLOAD_PRESETS: ReadonlyArray<ApiWorkloadPreset> = [
  {
    id: 'coding-agent-solo',
    label: '个人 Coding Agent',
    badge: '300次/天 · 75%缓存',
    description: '单人重度 IDE Agent，系统提示词与仓库上下文高比例命中前缀缓存',
    workload: {
      dailyRequests: 300,
      avgInputTokens: 12000,
      cacheHitRatioPct: 75,
      avgOutputTokens: 1500,
      daysPerMonth: 30,
    },
  },
  {
    id: 'team-rag-bot',
    label: '中小团队 RAG / 客服',
    badge: '5,000次/天 · 60%缓存',
    description: '知识库检索问答 + 固定业务 System Prompt 复用，典型企业级流量',
    workload: {
      dailyRequests: 5000,
      avgInputTokens: 6000,
      cacheHitRatioPct: 60,
      avgOutputTokens: 800,
      daysPerMonth: 30,
    },
  },
  {
    id: 'agent-swarm-prod',
    label: '高频多步 Agent 编排',
    badge: '20,000次/天 · 80%缓存',
    description: '长工具链反复回传对话前缀与 Tool Schema，Prompt Cache 收益极大',
    workload: {
      dailyRequests: 20000,
      avgInputTokens: 16000,
      cacheHitRatioPct: 80,
      avgOutputTokens: 1200,
      daysPerMonth: 30,
    },
  },
  {
    id: 'cold-start-nocache',
    label: '冷启动无缓存基线',
    badge: '2,000次/天 · 0%缓存',
    description: '独立单轮短任务、几乎无公共前缀复用，对比开启缓存前的全价开销',
    workload: {
      dailyRequests: 2000,
      avgInputTokens: 4000,
      cacheHitRatioPct: 0,
      avgOutputTokens: 1000,
      daysPerMonth: 30,
    },
  },
];

/**
 * 主流厂商 Prompt Cache 命中读取折扣倍率：
 * - DeepSeek / Anthropic Claude / Google Gemini：官方 Context/Prompt Cache 读取约 1 折（0.10×，立省 90%）；
 * - OpenAI / Qwen / 开源托管路由（vLLM/SGLang Prefix Cache）：典型按 2.5 折（0.25×，立省 75%）计费。
 */
export function getPromptCacheReadMultiplier(model: Pick<BenchmarkModel, 'family'>): number {
  if (model.family === 'deepseek' || model.family === 'claude' || model.family === 'gemini') {
    return 0.1;
  }
  return 0.25;
}

/**
 * 给定真实 Agent 业务流量与前缀缓存命中率（0%~90%），实时精算全表模型的月度 API 账单排名与切换节省额。
 */
export function simulateMonthlyApiBills(
  models: ReadonlyArray<BenchmarkModel>,
  rawInput: ApiWorkloadInput,
  baselineModelId = 'claude-sonnet-4-5',
): MonthlyApiBillSimulation {
  const workload: Required<ApiWorkloadInput> = {
    dailyRequests: Math.max(1, Math.min(10_000_000, Math.round(rawInput.dailyRequests || 1))),
    avgInputTokens: Math.max(0, Math.min(2_000_000, Math.round(rawInput.avgInputTokens || 0))),
    cacheHitRatioPct: Math.max(
      0,
      Math.min(90, Number.isFinite(rawInput.cacheHitRatioPct) ? Math.round(rawInput.cacheHitRatioPct) : 0),
    ),
    avgOutputTokens: Math.max(0, Math.min(500_000, Math.round(rawInput.avgOutputTokens || 0))),
    daysPerMonth: Math.max(1, Math.min(31, Math.round(rawInput.daysPerMonth ?? 30))),
  };

  const monthlyRequests = workload.dailyRequests * workload.daysPerMonth;
  const monthlyInputTokensM = (monthlyRequests * workload.avgInputTokens) / 1_000_000;
  const monthlyOutputTokensM = (monthlyRequests * workload.avgOutputTokens) / 1_000_000;
  const hitRatio = workload.cacheHitRatioPct / 100;

  const rawBills = models.map((model) => {
    const cacheReadMultiplier = getPromptCacheReadMultiplier(model);
    const inputRate = Math.max(0, model.pricing?.input_per_m_usd ?? 0);
    const outputRate = Math.max(0, model.pricing?.output_per_m_usd ?? 0);

    const uncachedInputCostUsd = monthlyInputTokensM * (1 - hitRatio) * inputRate;
    const cachedInputCostUsd = monthlyInputTokensM * hitRatio * inputRate * cacheReadMultiplier;
    const inputCostUsd = uncachedInputCostUsd + cachedInputCostUsd;
    const outputCostUsd = monthlyOutputTokensM * outputRate;
    const monthlyTotalUsd = inputCostUsd + outputCostUsd;

    const noCacheMonthlyTotalUsd = monthlyInputTokensM * inputRate + outputCostUsd;
    const cacheSavedUsd = Math.max(0, noCacheMonthlyTotalUsd - monthlyTotalUsd);
    const cacheSavedPct =
      noCacheMonthlyTotalUsd > 1e-9 ? (cacheSavedUsd / noCacheMonthlyTotalUsd) * 100 : 0;
    const costPer1kRequestsUsd = monthlyRequests > 0 ? (monthlyTotalUsd / monthlyRequests) * 1000 : 0;

    return {
      model,
      rank: 0,
      monthlyRequests,
      monthlyInputTokensM: Number(monthlyInputTokensM.toFixed(3)),
      monthlyOutputTokensM: Number(monthlyOutputTokensM.toFixed(3)),
      cacheHitRatioPct: workload.cacheHitRatioPct,
      cacheReadMultiplier,
      uncachedInputCostUsd: Number(uncachedInputCostUsd.toFixed(2)),
      cachedInputCostUsd: Number(cachedInputCostUsd.toFixed(2)),
      inputCostUsd: Number(inputCostUsd.toFixed(2)),
      outputCostUsd: Number(outputCostUsd.toFixed(2)),
      monthlyTotalUsd: Number(monthlyTotalUsd.toFixed(2)),
      noCacheMonthlyTotalUsd: Number(noCacheMonthlyTotalUsd.toFixed(2)),
      cacheSavedUsd: Number(cacheSavedUsd.toFixed(2)),
      cacheSavedPct: Number(cacheSavedPct.toFixed(1)),
      costPer1kRequestsUsd: Number(costPer1kRequestsUsd.toFixed(3)),
      savingsVsBaselineUsd: 0,
      savingsVsBaselinePct: 0,
    };
  });

  rawBills.sort((a, b) => {
    if (Math.abs(a.monthlyTotalUsd - b.monthlyTotalUsd) > 1e-6) {
      return a.monthlyTotalUsd - b.monthlyTotalUsd;
    }
    if (Math.abs(b.model.scores.overall - a.model.scores.overall) > 1e-6) {
      return b.model.scores.overall - a.model.scores.overall;
    }
    return a.model.id.localeCompare(b.model.id);
  });

  const baselineCandidate =
    rawBills.find((b) => b.model.id === baselineModelId) ?? rawBills[rawBills.length - 1];
  const baselineTotal = baselineCandidate ? baselineCandidate.monthlyTotalUsd : 0;

  const rankedBills: ModelMonthlyBill[] = rawBills.map((bill, idx) => {
    const savingsVsBaselineUsd = Number((baselineTotal - bill.monthlyTotalUsd).toFixed(2));
    const savingsVsBaselinePct =
      baselineTotal > 1e-6 ? Number(((savingsVsBaselineUsd / baselineTotal) * 100).toFixed(1)) : 0;
    return {
      ...bill,
      rank: idx + 1,
      savingsVsBaselineUsd,
      savingsVsBaselinePct,
    };
  });

  const baselineBill =
    rankedBills.find((b) => b.model.id === baselineCandidate?.model.id) ?? rankedBills[0];
  const cheapestBill = rankedBills[0];
  const highTierBills = rankedBills.filter((b) => b.model.scores.overall >= 88);
  const bestValueHighTierBill = highTierBills[0] ?? cheapestBill;

  return {
    workload,
    baselineModelId: baselineBill ? baselineBill.model.id : baselineModelId,
    baselineBill,
    rankedBills,
    cheapestBill,
    bestValueHighTierBill,
  };
}

// ============================================================================
// 5. 首屏零闪烁 & 离线降级静态基线数据（与后端 /api/v1/benchmarks/matrix 对齐）
// ============================================================================

const EMPTY_EVIDENCE = (family: string): BenchmarkFamilyEvidence => ({
  family,
  article_count: 0,
  hotspot_count: 0,
  total_docs: 0,
  avg_review_score: null,
  top_articles: [],
  top_hotspots: [],
});

export const FALLBACK_BENCHMARK_MODELS: ReadonlyArray<BenchmarkModel> = [
  {
    id: 'deepseek-v4-1',
    name: 'DeepSeek-V4.1',
    family: 'deepseek',
    provider: 'DeepSeek',
    release_date: '2026-12',
    license_type: 'open',
    license_label: 'MIT',
    architecture: 'MoE',
    total_params_b: 671,
    active_params_b: 37,
    attention_type: 'MLA',
    layers: 61,
    hidden_dim: 7168,
    num_heads: 128,
    kv_heads: 128,
    mla_latent_dim: 576,
    context_window_k: 128,
    scores: { overall: 91.8, coding: 93.2, math_reasoning: 92.6, agent_tooling: 89.6 },
    pricing: { input_per_m_usd: 0.28, output_per_m_usd: 1.1, blended_per_m_usd: 0.49 },
    fp8_vram_gb: 656,
    tags: ['MLA', 'MoE', 'Thinking', 'MIT'],
    highlight: '37B 激活参数配合 MLA 极低 KV-Cache 与原生深度思考，性价比断层领跑帕累托前沿。',
    lab_preset_hint: 'deepseek-v3',
    evidence: EMPTY_EVIDENCE('deepseek'),
  },
  {
    id: 'deepseek-r1-0528',
    name: 'DeepSeek-R1 (0528)',
    family: 'deepseek',
    provider: 'DeepSeek',
    release_date: '2025-05',
    license_type: 'open',
    license_label: 'MIT',
    architecture: 'MoE',
    total_params_b: 671,
    active_params_b: 37,
    attention_type: 'MLA',
    layers: 61,
    hidden_dim: 7168,
    num_heads: 128,
    kv_heads: 128,
    mla_latent_dim: 576,
    context_window_k: 128,
    scores: { overall: 87.9, coding: 87.4, math_reasoning: 91.4, agent_tooling: 84.8 },
    pricing: { input_per_m_usd: 0.55, output_per_m_usd: 2.19, blended_per_m_usd: 0.96 },
    fp8_vram_gb: 656,
    tags: ['MLA', 'GRPO', 'RLVR', 'MIT'],
    highlight: 'GRPO 可验证奖励强化学习里程碑，长思维链数学与算法推演基准标杆。',
    lab_preset_hint: 'deepseek-v3',
    evidence: EMPTY_EVIDENCE('deepseek'),
  },
  {
    id: 'deepseek-r1-distill-32b',
    name: 'DeepSeek-R1-Distill-32B',
    family: 'deepseek',
    provider: 'DeepSeek',
    release_date: '2025-02',
    license_type: 'open',
    license_label: 'MIT',
    architecture: 'Dense',
    total_params_b: 32.5,
    active_params_b: 32.5,
    attention_type: 'GQA',
    layers: 64,
    hidden_dim: 5120,
    num_heads: 40,
    kv_heads: 8,
    mla_latent_dim: 576,
    context_window_k: 128,
    scores: { overall: 78.4, coding: 77.6, math_reasoning: 83.2, agent_tooling: 74.3 },
    pricing: { input_per_m_usd: 0.14, output_per_m_usd: 0.42, blended_per_m_usd: 0.21 },
    fp8_vram_gb: 36.8,
    tags: ['Distill', 'GQA', '单卡INT4'],
    highlight: '32B 消费级单卡（4090/5090 INT4）可流畅运行的强推理蒸馏基座。',
    lab_preset_hint: 'qwen25-32b',
    evidence: EMPTY_EVIDENCE('deepseek'),
  },
  {
    id: 'qwen3-8-235b-a22b',
    name: 'Qwen3.8-235B-A22B',
    family: 'qwen',
    provider: 'Alibaba Qwen',
    release_date: '2026-10',
    license_type: 'open',
    license_label: 'Apache-2.0',
    architecture: 'MoE',
    total_params_b: 235,
    active_params_b: 22,
    attention_type: 'GQA',
    layers: 94,
    hidden_dim: 4096,
    num_heads: 64,
    kv_heads: 4,
    mla_latent_dim: 576,
    context_window_k: 256,
    scores: { overall: 90.2, coding: 90.8, math_reasoning: 91.5, agent_tooling: 88.4 },
    pricing: { input_per_m_usd: 0.22, output_per_m_usd: 0.88, blended_per_m_usd: 0.39 },
    fp8_vram_gb: 236,
    tags: ['MoE', 'GQA-4KV', 'Apache-2.0', 'Hybrid-Thinking'],
    highlight: '仅 22B 激活参数即可对标顶级旗舰，4 KV 头极致 GQA 压缩兼顾高吞吐与中文深度理解。',
    lab_preset_hint: 'qwen25-32b',
    evidence: EMPTY_EVIDENCE('qwen'),
  },
  {
    id: 'qwen3-8-32b',
    name: 'Qwen3.8-32B',
    family: 'qwen',
    provider: 'Alibaba Qwen',
    release_date: '2026-10',
    license_type: 'open',
    license_label: 'Apache-2.0',
    architecture: 'Dense',
    total_params_b: 32.8,
    active_params_b: 32.8,
    attention_type: 'GQA',
    layers: 64,
    hidden_dim: 5120,
    num_heads: 64,
    kv_heads: 8,
    mla_latent_dim: 576,
    context_window_k: 128,
    scores: { overall: 84.9, coding: 85.4, math_reasoning: 86.2, agent_tooling: 83.0 },
    pricing: { input_per_m_usd: 0.12, output_per_m_usd: 0.36, blended_per_m_usd: 0.18 },
    fp8_vram_gb: 36.2,
    tags: ['Dense', 'GQA', 'Apache-2.0', '工作站首选'],
    highlight: '32B 黄金甜点尺寸：双卡 4090 可跑 FP8 满血，单卡 4090/5090 INT4 丝滑部署。',
    lab_preset_hint: 'qwen25-32b',
    evidence: EMPTY_EVIDENCE('qwen'),
  },
  {
    id: 'qwen3-coder-30b-a3b',
    name: 'Qwen3-Coder-30B-A3B',
    family: 'qwen',
    provider: 'Alibaba Qwen',
    release_date: '2026-07',
    license_type: 'open',
    license_label: 'Apache-2.0',
    architecture: 'MoE',
    total_params_b: 30.5,
    active_params_b: 3.3,
    attention_type: 'GQA',
    layers: 48,
    hidden_dim: 2048,
    num_heads: 32,
    kv_heads: 4,
    mla_latent_dim: 576,
    context_window_k: 256,
    scores: { overall: 82.6, coding: 86.8, math_reasoning: 79.4, agent_tooling: 81.5 },
    pricing: { input_per_m_usd: 0.08, output_per_m_usd: 0.24, blended_per_m_usd: 0.12 },
    fp8_vram_gb: 32.8,
    tags: ['MoE-3.3B', 'Coding', '超高速吐字'],
    highlight: '3.3B 极小激活参数实现消费级单卡 120+ tok/s 闪电代码补全与仓库级 Agent 编排。',
    lab_preset_hint: 'llama3-8b',
    evidence: EMPTY_EVIDENCE('qwen'),
  },
  {
    id: 'qwq-32b',
    name: 'QwQ-32B',
    family: 'qwen',
    provider: 'Alibaba Qwen',
    release_date: '2025-03',
    license_type: 'open',
    license_label: 'Apache-2.0',
    architecture: 'Dense',
    total_params_b: 32.5,
    active_params_b: 32.5,
    attention_type: 'GQA',
    layers: 64,
    hidden_dim: 5120,
    num_heads: 40,
    kv_heads: 8,
    mla_latent_dim: 576,
    context_window_k: 128,
    scores: { overall: 81.2, coding: 80.5, math_reasoning: 85.8, agent_tooling: 77.4 },
    pricing: { input_per_m_usd: 0.12, output_per_m_usd: 0.36, blended_per_m_usd: 0.18 },
    fp8_vram_gb: 36.8,
    tags: ['RL-Reasoning', 'GQA', 'Apache-2.0'],
    highlight: '面向可验证推理任务专项强化的 32B 密集模型，单卡私有化数学推演利器。',
    lab_preset_hint: 'qwen25-32b',
    evidence: EMPTY_EVIDENCE('qwen'),
  },
  {
    id: 'qwen3-8b',
    name: 'Qwen3-8B',
    family: 'qwen',
    provider: 'Alibaba Qwen',
    release_date: '2026-04',
    license_type: 'open',
    license_label: 'Apache-2.0',
    architecture: 'Dense',
    total_params_b: 8.2,
    active_params_b: 8.2,
    attention_type: 'GQA',
    layers: 36,
    hidden_dim: 4096,
    num_heads: 32,
    kv_heads: 8,
    mla_latent_dim: 576,
    context_window_k: 128,
    scores: { overall: 73.6, coding: 74.2, math_reasoning: 74.8, agent_tooling: 71.8 },
    pricing: { input_per_m_usd: 0.04, output_per_m_usd: 0.12, blended_per_m_usd: 0.06 },
    fp8_vram_gb: 11.4,
    tags: ['端侧轻量', 'GQA', 'Apache-2.0'],
    highlight: 'RTX 4090 BF16 满血零压力，适合本地高并发 RAG 路由与离线边缘部署。',
    lab_preset_hint: 'llama3-8b',
    evidence: EMPTY_EVIDENCE('qwen'),
  },
  {
    id: 'llama-4-maverick',
    name: 'Llama-4-Maverick (400B-A17B)',
    family: 'llama',
    provider: 'Meta',
    release_date: '2025-04',
    license_type: 'open',
    license_label: 'Llama-4 Community',
    architecture: 'MoE',
    total_params_b: 400,
    active_params_b: 17,
    attention_type: 'Hybrid-GQA',
    layers: 48,
    hidden_dim: 5120,
    num_heads: 40,
    kv_heads: 8,
    mla_latent_dim: 576,
    context_window_k: 1000,
    scores: { overall: 86.4, coding: 86.2, math_reasoning: 86.0, agent_tooling: 87.0 },
    pricing: { input_per_m_usd: 0.2, output_per_m_usd: 0.6, blended_per_m_usd: 0.3 },
    fp8_vram_gb: 398,
    tags: ['MoE-128E', '1M Context', 'Native-Multimodal'],
    highlight: '128 专家仅激活 17B 参数 + 1M 超长上下文，交替局部/全局注意力显著压低 KV 开销。',
    lab_preset_hint: 'deepseek-v3',
    evidence: EMPTY_EVIDENCE('llama'),
  },
  {
    id: 'llama-4-scout',
    name: 'Llama-4-Scout (109B-A17B)',
    family: 'llama',
    provider: 'Meta',
    release_date: '2025-04',
    license_type: 'open',
    license_label: 'Llama-4 Community',
    architecture: 'MoE',
    total_params_b: 109,
    active_params_b: 17,
    attention_type: 'Hybrid-GQA',
    layers: 48,
    hidden_dim: 5120,
    num_heads: 40,
    kv_heads: 8,
    mla_latent_dim: 576,
    context_window_k: 10240,
    scores: { overall: 82.8, coding: 82.5, math_reasoning: 82.0, agent_tooling: 83.8 },
    pricing: { input_per_m_usd: 0.11, output_per_m_usd: 0.34, blended_per_m_usd: 0.17 },
    fp8_vram_gb: 112,
    tags: ['MoE-16E', '10M Context', '单卡INT4-H800'],
    highlight: '单张 80GB H800 经 INT4 即可装载 109B 权重，主打千万级超长上下文代码库检索。',
    lab_preset_hint: 'llama3-70b',
    evidence: EMPTY_EVIDENCE('llama'),
  },
  {
    id: 'llama-3-3-70b',
    name: 'Llama-3.3-70B-Instruct',
    family: 'llama',
    provider: 'Meta',
    release_date: '2024-12',
    license_type: 'open',
    license_label: 'Llama-3.3 Community',
    architecture: 'Dense',
    total_params_b: 70.6,
    active_params_b: 70.6,
    attention_type: 'GQA',
    layers: 80,
    hidden_dim: 8192,
    num_heads: 64,
    kv_heads: 8,
    mla_latent_dim: 576,
    context_window_k: 128,
    scores: { overall: 79.1, coding: 79.8, math_reasoning: 77.2, agent_tooling: 80.2 },
    pricing: { input_per_m_usd: 0.18, output_per_m_usd: 0.4, blended_per_m_usd: 0.24 },
    fp8_vram_gb: 76.4,
    tags: ['Dense-70B', 'GQA', '生态成熟'],
    highlight: '经典 70B 密集参考基线，对比 MoE/MLA 架构显存与吞吐演进的最佳参照物。',
    lab_preset_hint: 'llama3-70b',
    evidence: EMPTY_EVIDENCE('llama'),
  },
  {
    id: 'claude-opus-4-1',
    name: 'Claude Opus 4.1',
    family: 'claude',
    provider: 'Anthropic',
    release_date: '2026-08',
    license_type: 'closed',
    license_label: 'Proprietary',
    architecture: 'MoE',
    total_params_b: null,
    active_params_b: null,
    attention_type: 'GQA',
    layers: null,
    hidden_dim: null,
    num_heads: null,
    kv_heads: null,
    mla_latent_dim: null,
    context_window_k: 200,
    scores: { overall: 94.4, coding: 96.2, math_reasoning: 92.4, agent_tooling: 94.6 },
    pricing: { input_per_m_usd: 15, output_per_m_usd: 75, blended_per_m_usd: 30 },
    fp8_vram_gb: null,
    tags: ['闭源旗舰', 'SWE-Agent王者', 'Extended-Thinking'],
    highlight: '复杂仓库级软件工程与多步 Agent 编排天花板，高单价区间帕累托极值锚点。',
    lab_preset_hint: null,
    evidence: EMPTY_EVIDENCE('claude'),
  },
  {
    id: 'claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
    family: 'claude',
    provider: 'Anthropic',
    release_date: '2026-09',
    license_type: 'closed',
    license_label: 'Proprietary',
    architecture: 'MoE',
    total_params_b: null,
    active_params_b: null,
    attention_type: 'GQA',
    layers: null,
    hidden_dim: null,
    num_heads: null,
    kv_heads: null,
    mla_latent_dim: null,
    context_window_k: 200,
    scores: { overall: 93.1, coding: 95.0, math_reasoning: 90.8, agent_tooling: 93.5 },
    pricing: { input_per_m_usd: 3, output_per_m_usd: 15, blended_per_m_usd: 6 },
    fp8_vram_gb: null,
    tags: ['Coding主力', 'MCP生态', 'Agent首选'],
    highlight: '中价位段 Coding 与 Agent 编排帕累托核心点，兼顾代码品味与工具调用稳定性。',
    lab_preset_hint: null,
    evidence: EMPTY_EVIDENCE('claude'),
  },
  {
    id: 'claude-haiku-4-5',
    name: 'Claude Haiku 4.5',
    family: 'claude',
    provider: 'Anthropic',
    release_date: '2026-10',
    license_type: 'closed',
    license_label: 'Proprietary',
    architecture: 'Dense',
    total_params_b: null,
    active_params_b: null,
    attention_type: 'GQA',
    layers: null,
    hidden_dim: null,
    num_heads: null,
    kv_heads: null,
    mla_latent_dim: null,
    context_window_k: 200,
    scores: { overall: 85.4, coding: 86.9, math_reasoning: 83.2, agent_tooling: 86.1 },
    pricing: { input_per_m_usd: 0.8, output_per_m_usd: 4.0, blended_per_m_usd: 1.6 },
    fp8_vram_gb: null,
    tags: ['低延迟', '高频路由', '轻量Agent'],
    highlight: '低延迟实时交互与高频工具路由主力，适合子代理分发与结构化抽取。',
    lab_preset_hint: null,
    evidence: EMPTY_EVIDENCE('claude'),
  },
  {
    id: 'gemini-2-5-pro',
    name: 'Gemini 2.5 Pro',
    family: 'gemini',
    provider: 'Google DeepMind',
    release_date: '2026-06',
    license_type: 'closed',
    license_label: 'Proprietary',
    architecture: 'MoE',
    total_params_b: null,
    active_params_b: null,
    attention_type: 'GQA',
    layers: null,
    hidden_dim: null,
    num_heads: null,
    kv_heads: null,
    mla_latent_dim: null,
    context_window_k: 1000,
    scores: { overall: 93.4, coding: 93.6, math_reasoning: 94.8, agent_tooling: 91.8 },
    pricing: { input_per_m_usd: 1.25, output_per_m_usd: 10.0, blended_per_m_usd: 3.44 },
    fp8_vram_gb: null,
    tags: ['1M Context', 'Native-Multimodal', 'Thinking'],
    highlight: '原生 1M 上下文 + 顶级数学推理与视频/代码跨模态理解，$3.4/1M 极具竞争力。',
    lab_preset_hint: null,
    evidence: EMPTY_EVIDENCE('gemini'),
  },
  {
    id: 'gemini-2-5-flash',
    name: 'Gemini 2.5 Flash',
    family: 'gemini',
    provider: 'Google DeepMind',
    release_date: '2026-06',
    license_type: 'closed',
    license_label: 'Proprietary',
    architecture: 'MoE',
    total_params_b: null,
    active_params_b: null,
    attention_type: 'GQA',
    layers: null,
    hidden_dim: null,
    num_heads: null,
    kv_heads: null,
    mla_latent_dim: null,
    context_window_k: 1000,
    scores: { overall: 87.6, coding: 86.8, math_reasoning: 89.2, agent_tooling: 86.8 },
    pricing: { input_per_m_usd: 0.15, output_per_m_usd: 0.6, blended_per_m_usd: 0.26 },
    fp8_vram_gb: null,
    tags: ['1M Context', '超高性价比', 'Thinking Budget'],
    highlight: '可调节 Thinking Budget + 百万上下文，低价闭源帕累托核心甜点。',
    lab_preset_hint: null,
    evidence: EMPTY_EVIDENCE('gemini'),
  },
  {
    id: 'gpt-5',
    name: 'GPT-5',
    family: 'openai',
    provider: 'OpenAI',
    release_date: '2026-08',
    license_type: 'closed',
    license_label: 'Proprietary',
    architecture: 'MoE',
    total_params_b: null,
    active_params_b: null,
    attention_type: 'GQA',
    layers: null,
    hidden_dim: null,
    num_heads: null,
    kv_heads: null,
    mla_latent_dim: null,
    context_window_k: 400,
    scores: { overall: 94.0, coding: 94.8, math_reasoning: 95.1, agent_tooling: 92.2 },
    pricing: { input_per_m_usd: 1.25, output_per_m_usd: 10.0, blended_per_m_usd: 3.44 },
    fp8_vram_gb: null,
    tags: ['Unified-Reasoning', '数学王者', '400K Context'],
    highlight: '自适应快慢思考统一路由，数学推理与复杂系统诊断双双稳居帕累托顶层。',
    lab_preset_hint: null,
    evidence: EMPTY_EVIDENCE('openai'),
  },
  {
    id: 'o4-mini',
    name: 'o4-mini',
    family: 'openai',
    provider: 'OpenAI',
    release_date: '2025-04',
    license_type: 'closed',
    license_label: 'Proprietary',
    architecture: 'Dense',
    total_params_b: null,
    active_params_b: null,
    attention_type: 'GQA',
    layers: null,
    hidden_dim: null,
    num_heads: null,
    kv_heads: null,
    mla_latent_dim: null,
    context_window_k: 200,
    scores: { overall: 88.9, coding: 89.4, math_reasoning: 92.8, agent_tooling: 84.5 },
    pricing: { input_per_m_usd: 1.1, output_per_m_usd: 4.4, blended_per_m_usd: 1.93 },
    fp8_vram_gb: null,
    tags: ['Test-Time Compute', 'AIME强项', '紧凑推理'],
    highlight: '以较低延迟交付高强度数学与竞赛编程推理，高频验算场景性价比极佳。',
    lab_preset_hint: null,
    evidence: EMPTY_EVIDENCE('openai'),
  },
  {
    id: 'mistral-large-2-5',
    name: 'Mistral Large 2.5 (123B)',
    family: 'mistral',
    provider: 'Mistral AI',
    release_date: '2026-03',
    license_type: 'open',
    license_label: 'MRL / Open-Weights',
    architecture: 'Dense',
    total_params_b: 123,
    active_params_b: 123,
    attention_type: 'GQA',
    layers: 88,
    hidden_dim: 12288,
    num_heads: 96,
    kv_heads: 8,
    mla_latent_dim: 576,
    context_window_k: 128,
    scores: { overall: 83.7, coding: 84.5, math_reasoning: 81.8, agent_tooling: 84.9 },
    pricing: { input_per_m_usd: 0.5, output_per_m_usd: 1.5, blended_per_m_usd: 0.75 },
    fp8_vram_gb: 131,
    tags: ['Dense-123B', '多语种', 'Function-Calling'],
    highlight: '欧洲开源旗舰密集模型，多语言函数调用与结构化 JSON 输出表现稳健。',
    lab_preset_hint: 'llama3-70b',
    evidence: EMPTY_EVIDENCE('mistral'),
  },
  {
    id: 'codestral-25-08',
    name: 'Codestral 25.08 (22B)',
    family: 'mistral',
    provider: 'Mistral AI',
    release_date: '2025-08',
    license_type: 'open',
    license_label: 'MNPL / Open-Weights',
    architecture: 'Dense',
    total_params_b: 22.2,
    active_params_b: 22.2,
    attention_type: 'GQA',
    layers: 56,
    hidden_dim: 6144,
    num_heads: 32,
    kv_heads: 8,
    mla_latent_dim: 576,
    context_window_k: 256,
    scores: { overall: 78.9, coding: 84.4, math_reasoning: 74.0, agent_tooling: 78.3 },
    pricing: { input_per_m_usd: 0.15, output_per_m_usd: 0.45, blended_per_m_usd: 0.23 },
    fp8_vram_gb: 26.4,
    tags: ['FIM补全', '256K', '单卡5090 FP8'],
    highlight: '面向 IDE 实时 FIM 代码补全定制的 22B 模型，单张 RTX 5090 32GB 可直接 FP8 满血跑。',
    lab_preset_hint: 'qwen25-32b',
    evidence: EMPTY_EVIDENCE('mistral'),
  },
  {
    id: 'gemma-3-27b',
    name: 'Gemma-3-27B-IT',
    family: 'gemma',
    provider: 'Google DeepMind',
    release_date: '2025-03',
    license_type: 'open',
    license_label: 'Gemma License',
    architecture: 'Dense',
    total_params_b: 27.4,
    active_params_b: 27.4,
    attention_type: 'Hybrid-GQA',
    layers: 62,
    hidden_dim: 5376,
    num_heads: 32,
    kv_heads: 16,
    mla_latent_dim: 576,
    context_window_k: 128,
    scores: { overall: 79.4, coding: 78.8, math_reasoning: 80.6, agent_tooling: 78.8 },
    pricing: { input_per_m_usd: 0.09, output_per_m_usd: 0.18, blended_per_m_usd: 0.11 },
    fp8_vram_gb: 30.8,
    tags: ['5:1局部全局注意力', '多模态', '单卡5090'],
    highlight: '5:1 局部滑动窗口/全局注意力混排大幅压缩长上下文 KV-Cache，27B 档综合表现扎实。',
    lab_preset_hint: 'qwen25-32b',
    evidence: EMPTY_EVIDENCE('gemma'),
  },
  {
    id: 'phi-4-14b',
    name: 'Phi-4-14B',
    family: 'phi',
    provider: 'Microsoft',
    release_date: '2025-01',
    license_type: 'open',
    license_label: 'MIT',
    architecture: 'Dense',
    total_params_b: 14.7,
    active_params_b: 14.7,
    attention_type: 'MHA',
    layers: 40,
    hidden_dim: 5120,
    num_heads: 40,
    kv_heads: 40,
    mla_latent_dim: 576,
    context_window_k: 16,
    scores: { overall: 75.8, coding: 76.4, math_reasoning: 79.8, agent_tooling: 71.2 },
    pricing: { input_per_m_usd: 0.06, output_per_m_usd: 0.14, blended_per_m_usd: 0.08 },
    fp8_vram_gb: 21.6,
    tags: ['MHA参照', '合成教科书数据', 'MIT'],
    highlight: '14B 小参数高合成数据密度标杆；采用经典 MHA，适合在匹配器中直观对比 MLA/GQA KV 差距。',
    lab_preset_hint: 'llama3-8b',
    evidence: EMPTY_EVIDENCE('phi'),
  },
];
