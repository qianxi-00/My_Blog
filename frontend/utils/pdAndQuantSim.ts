/**
 * 推理集群 PD 分离调度与全精度量化损益物理仿真引擎（Wave 15 · 纯前端确定性推导，零外部依赖）
 *
 * 严格依据公开论文与工业界架构白皮书推导：
 * 1. Prefill-Decode (PD) Disaggregation & KV Transfer:
 *    - Zhong et al., "DistServe: Disaggregating Prefill and Decoding for Goodput-optimized Large Language Model Serving" (OSDI 2024)
 *    - Qin et al., "Mooncake: A KVCache-centric Disaggregated Architecture for LLM Serving" (arXiv:2407.00079)
 *    - DeepSeek-AI, "DeepSeek-V2/V3 Technical Report: Multi-head Latent Attention (MLA)" (arXiv:2405.04434 / 2412.19437)
 *    - NVIDIA Dynamo Disaggregated Serving Architecture (2025/2026)
 * 2. Post-Training Quantization & Roofline Trade-offs:
 *    - Xiao et al., "SmoothQuant: Accurate and Efficient Post-Training Quantization" (ICML 2023)
 *    - Lin et al., "AWQ: Activation-aware Weight Quantization" (MLSys 2024) & "QServe: W4A8KV4 Quantization (QoQ)" (arXiv:2405.04532)
 *    - Dettmers et al., "QLoRA: NormalFloat4 (NF4)" (NeurIPS 2023)
 *    - Ma et al., "The Era of 1-bit LLMs: BitNet b1.58" (arXiv:2402.17764)
 */

import { CalculatorTabId, normalizeCalculatorTab } from './clusterFormulas';

const BYTES_PER_GIB = 1024 ** 3;
const BYTES_PER_MIB = 1024 ** 2;

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.min(max, Math.max(min, val));
}

function gcd(a: number, b: number): number {
  let x = Math.max(1, Math.abs(Math.round(a)));
  let y = Math.max(1, Math.abs(Math.round(b)));
  while (y !== 0) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

function roundUpGpuCount(raw: number): number {
  const n = Math.max(1, Math.ceil(raw));
  if (n <= 1) return 1;
  if (n <= 2) return 2;
  if (n <= 4) return 4;
  if (n <= 8) return 8;
  return Math.ceil(n / 8) * 8;
}

// ============================================================================
// 扩展 Tab 路由归一化（兼容既有 4 Tab + 新增 2 Tab = 3 × 2 对称矩阵）
// ============================================================================

export type ExtendedCalculatorTabId = CalculatorTabId | 'pd-disagg' | 'quant';

export function normalizeExtendedCalculatorTab(
  raw: string | null | undefined,
): ExtendedCalculatorTabId {
  const val = (raw || '').trim().toLowerCase();
  if (
    val === 'pd-disagg' ||
    val === 'pd' ||
    val === 'disagg' ||
    val === 'disaggregated' ||
    val === 'mooncake' ||
    val === 'dynamo' ||
    val === 'kv-transfer'
  ) {
    return 'pd-disagg';
  }
  if (
    val === 'quant' ||
    val === 'quantization' ||
    val === 'fp8' ||
    val === 'awq' ||
    val === 'int4' ||
    val === 'nf4' ||
    val === 'bitnet'
  ) {
    return 'quant';
  }
  return normalizeCalculatorTab(raw);
}

// ============================================================================
// 引擎 A：Prefill-Decode (PD) 分离架构与跨机 KV 传输带宽仿真
// ============================================================================

export type PdModelPresetId =
  | 'deepseek-v4.1-671b'
  | 'kimi-k31-pro'
  | 'qwen4-35b-a3b'
  | 'gemma4-31b';

export type AttentionArchKind = 'mla' | 'gqa' | 'mha';

export type PdInterconnectId =
  | 'nvlink-900'
  | 'ib-ndr-400'
  | 'roce-200'
  | 'pcie-gen5-64';

export type PdKvPrecision = 'bf16' | 'fp8';

export type PdBottleneckKind =
  | 'compute-bound'
  | 'kv-transfer-bound'
  | 'hbm-bandwidth-bound';

export interface PdModelPreset {
  id: PdModelPresetId;
  label: string;
  shortLabel: string;
  attentionKind: AttentionArchKind;
  attentionBadge: string;
  totalParamsB: number;
  activeParamsB: number;
  isMoE: boolean;
  numLayers: number;
  hiddenSize: number;
  numHeads: number;
  numKvHeads: number;
  headDim: number;
  /** MLA 压缩潜空间维度 d_c + 解耦 RoPE 维度 d_R（仅 MLA 模型有效） */
  mlaLatentDim?: number;
  defaultWeightBytes: number;
  highlightNote: string;
}

export const PD_MODEL_PRESETS: ReadonlyArray<PdModelPreset> = [
  {
    id: 'deepseek-v4.1-671b',
    label: 'DeepSeek-V4.1 671B (MLA · MoE 37B)',
    shortLabel: 'DeepSeek-V4.1 671B MLA',
    attentionKind: 'mla',
    attentionBadge: 'MLA 潜空间压缩',
    totalParamsB: 671,
    activeParamsB: 37,
    isMoE: true,
    numLayers: 61,
    hiddenSize: 7168,
    numHeads: 128,
    numKvHeads: 128,
    headDim: 128,
    mlaLatentDim: 576, // d_c=512 + d_R=64
    defaultWeightBytes: 1.0, // FP8 原生推理
    highlightNote: '单 Token 仅缓存 576 维潜向量，较等价 MHA 削减 98.2% RDMA KV 传输体积',
  },
  {
    id: 'kimi-k31-pro',
    label: 'Kimi K3.1 Pro (1T · MLA)',
    shortLabel: 'Kimi K3.1 Pro 1T MLA',
    attentionKind: 'mla',
    attentionBadge: 'MLA 超长上下文',
    totalParamsB: 1000,
    activeParamsB: 32,
    isMoE: true,
    numLayers: 61,
    hiddenSize: 7168,
    numHeads: 64,
    numKvHeads: 64,
    headDim: 128,
    mlaLatentDim: 576,
    defaultWeightBytes: 1.0,
    highlightNote: '万亿总参 32B 激活 + MLA 潜空间压缩，256K+ 长文跨机 RDMA KV 仍保持轻量',
  },
  {
    id: 'qwen4-35b-a3b',
    label: 'Qwen4-35B-A3B (GQA-4 · 3B激活)',
    shortLabel: 'Qwen4-35B-A3B GQA-4',
    attentionKind: 'gqa',
    attentionBadge: 'GQA-4 稀疏小 MoE',
    totalParamsB: 35,
    activeParamsB: 3,
    isMoE: true,
    numLayers: 48,
    hiddenSize: 2048,
    numHeads: 32,
    numKvHeads: 4,
    headDim: 128,
    defaultWeightBytes: 1.0,
    highlightNote: '3B 极低激活参数 + GQA-4 分组键值，单卡 Decode 吞吐极高，长文 KV 仍大于 MLA',
  },
  {
    id: 'gemma4-31b',
    label: 'Gemma-4-31B (Hybrid-GQA · Dense)',
    shortLabel: 'Gemma-4-31B Hybrid-GQA',
    attentionKind: 'gqa',
    attentionBadge: 'Hybrid-GQA 宽头稠密',
    totalParamsB: 31,
    activeParamsB: 31,
    isMoE: false,
    numLayers: 60,
    hiddenSize: 5376,
    numHeads: 32,
    numKvHeads: 16,
    headDim: 256,
    defaultWeightBytes: 2.0, // BF16
    highlightNote: '60 层 d_head=256 全局注意力层宽头 KV，16K Prompt 单请求 KV 达 15GB+，弱网极易打爆 RDMA',
  },
];

export interface PdInterconnectSpec {
  id: PdInterconnectId;
  label: string;
  shortLabel: string;
  nominalLabel: string;
  /** 单向物理峰值带宽 (GB/s) */
  unidirPeakGBs: number;
  /** 协议栈/拥塞有效利用率 */
  protocolEfficiency: number;
  /** 建链/元数据握手固定延迟 (ms) */
  handshakeLatencyMs: number;
  scopeNote: string;
}

export const PD_INTERCONNECT_SPECS: ReadonlyArray<PdInterconnectSpec> = [
  {
    id: 'nvlink-900',
    label: 'NVLink 4.0 / NVL72 (900 GB/s)',
    shortLabel: 'NVLink 900GB/s',
    nominalLabel: '900 GB/s 双向 (450 GB/s 单向)',
    unidirPeakGBs: 450,
    protocolEfficiency: 0.88,
    handshakeLatencyMs: 0.02,
    scopeNote: '机内 / 超节点高速互联，KV 传输几乎零阻塞',
  },
  {
    id: 'pcie-gen5-64',
    label: 'PCIe Gen5 x16 (64 GB/s)',
    shortLabel: 'PCIe Gen5 64GB/s',
    nominalLabel: '64 GB/s 单向',
    unidirPeakGBs: 64,
    protocolEfficiency: 0.72,
    handshakeLatencyMs: 0.25,
    scopeNote: '无 NVLink 机内点对点或 Host 内存池中转',
  },
  {
    id: 'ib-ndr-400',
    label: 'InfiniBand NDR (400 Gbps)',
    shortLabel: 'IB NDR 400Gbps',
    nominalLabel: '400 Gbps (50 GB/s 单向)',
    unidirPeakGBs: 50,
    protocolEfficiency: 0.85,
    handshakeLatencyMs: 0.15,
    scopeNote: 'Mooncake / Dynamo 跨机 RDMA GPUDirect 主流网络',
  },
  {
    id: 'roce-200',
    label: 'RoCE v2 (200 Gbps)',
    shortLabel: 'RoCE 200Gbps',
    nominalLabel: '200 Gbps (25 GB/s 单向)',
    unidirPeakGBs: 25,
    protocolEfficiency: 0.78,
    handshakeLatencyMs: 0.35,
    scopeNote: '通用以太网 RDMA，高 QPS + MHA 长文极易拥塞',
  },
];

export interface PdDisaggInput {
  modelId: PdModelPresetId;
  avgPromptTokens: number; // L_in: 512 ~ 131072
  avgOutputTokens: number; // L_out: 64 ~ 8192
  targetQps: number; // 目标集群 QPS: 1 ~ 500
  interconnectId: PdInterconnectId;
  kvPrecision?: PdKvPrecision; // 默认 bf16
  gpuComputeTflops: number; // 单卡有效峰值算力 (TFLOPS, 150 ~ 4000)
  gpuHbmBwGBs: number; // 单卡显存带宽 (GB/s, 800 ~ 8000)
  gpuVramGB?: number; // 单卡显存容量 (默认 80 或 141)
}

export interface PdDisaggResult {
  model: PdModelPreset;
  interconnect: PdInterconnectSpec;
  kvPrecision: PdKvPrecision;
  /** 单 Token KV 缓存字节数 */
  kvBytesPerToken: number;
  /** 单请求 Prompt 跨节点 KV 传输体积 */
  kvTransferBytes: number;
  kvTransferMB: number;
  kvTransferGB: number;
  /** 同层数同头数等价 MHA 与等价 MLA 对照体积 */
  mhaEquivalentKvMB: number;
  mlaEquivalentKvMB: number;
  /** 当前架构相对等价 MHA 削减比例 (%) */
  kvReductionVsMhaPct: number;
  /** MLA 相对同规模 MHA 削减比例 (%)（固定 >90% 物理红利） */
  mlaVsMhaReductionPct: number;
  /** 单向有效传输带宽 (GB/s) */
  effectiveLinkGBs: number;
  /** 单请求跨节点 KV 传输耗时 (ms) */
  kvTransferTimeMs: number;
  /** 集群东西向 KV 总带宽需求 (GB/s) */
  clusterKvTrafficGBs: number;
  /** P->D 传输管道利用率 (%) */
  kvLinkUtilizationPct: number;
  /** 单实例最小并行卡数 (TP/EP) */
  gpusPerInstance: number;
  /** 推荐 Prefill / Decode 实例数与总卡数 */
  prefillNodes: number;
  decodeNodes: number;
  prefillGpus: number;
  decodeGpus: number;
  totalDisaggGpus: number;
  /** 黄金配比字符串（如 "1 : 3"） */
  goldenRatioLabel: string;
  /** 单请求 Prefill 纯计算时间 (ms) */
  prefillComputeMs: number;
  /** 混合共部署 (Colocated) vs PD 分离 (Disaggregated) 指标对比 */
  colocated: {
    ttftMs: number;
    tpotMs: number;
    goodputQpsPerGpu: number;
    requiredGpusForTargetQps: number;
  };
  disaggregated: {
    ttftMs: number;
    tpotMs: number;
    goodputQpsPerGpu: number;
    exposedTransferMs: number;
  };
  /** PD 分离相对混合部署的 Goodput 提升倍数 */
  goodputGainMultiplier: number;
  /** TTFT / TPOT 改善百分比 */
  ttftImprovePct: number;
  tpotImprovePct: number;
  /** 物理瓶颈判定 */
  bottleneck: PdBottleneckKind;
  bottleneckLabel: string;
  verdictSummary: string;
  architectureAdvice: string;
}

export function calculatePdDisaggregation(input: PdDisaggInput): PdDisaggResult {
  const model =
    PD_MODEL_PRESETS.find((m) => m.id === input.modelId) ?? PD_MODEL_PRESETS[0];
  const interconnect =
    PD_INTERCONNECT_SPECS.find((c) => c.id === input.interconnectId) ??
    PD_INTERCONNECT_SPECS[1];

  const avgPromptTokens = clamp(Math.round(input.avgPromptTokens), 128, 131072);
  const avgOutputTokens = clamp(Math.round(input.avgOutputTokens), 32, 8192);
  const targetQps = clamp(input.targetQps, 1, 1000);
  const kvPrecision: PdKvPrecision = input.kvPrecision ?? 'bf16';
  const kvBytesPerElem = kvPrecision === 'fp8' ? 1 : 2;
  const gpuComputeTflops = clamp(input.gpuComputeTflops, 100, 5000);
  const gpuHbmBwGBs = clamp(input.gpuHbmBwGBs, 500, 10000);
  const gpuVramGB = clamp(input.gpuVramGB ?? (gpuHbmBwGBs >= 4200 ? 141 : 80), 24, 256);

  // 1. 单 Token KV-Cache 体积与等价 MHA/MLA 对照
  const mhaBytesPerToken =
    2 * model.numLayers * model.numHeads * model.headDim * kvBytesPerElem;
  const mlaDim = model.mlaLatentDim ?? 576;
  const mlaBytesPerToken = model.numLayers * mlaDim * kvBytesPerElem;
  const kvBytesPerToken =
    model.attentionKind === 'mla'
      ? mlaBytesPerToken
      : 2 * model.numLayers * model.numKvHeads * model.headDim * kvBytesPerElem;

  const kvTransferBytes = kvBytesPerToken * avgPromptTokens;
  const kvTransferMB = kvTransferBytes / BYTES_PER_MIB;
  const kvTransferGB = kvTransferBytes / BYTES_PER_GIB;
  const mhaEquivalentKvMB = (mhaBytesPerToken * avgPromptTokens) / BYTES_PER_MIB;
  const mlaEquivalentKvMB = (mlaBytesPerToken * avgPromptTokens) / BYTES_PER_MIB;

  const kvReductionVsMhaPct =
    mhaEquivalentKvMB > 0
      ? Math.max(0, (1 - kvTransferMB / mhaEquivalentKvMB) * 100)
      : 0;
  const mlaVsMhaReductionPct =
    mhaEquivalentKvMB > 0
      ? Math.max(0, (1 - mlaEquivalentKvMB / mhaEquivalentKvMB) * 100)
      : 0;

  // 2. 跨机 KV 传输耗时（单向有效带宽 + RDMA 握手延迟）
  const effectiveLinkGBs =
    interconnect.unidirPeakGBs * interconnect.protocolEfficiency;
  const kvTransferTimeMs =
    interconnect.handshakeLatencyMs + (kvTransferGB / effectiveLinkGBs) * 1000;

  // 3. 单实例最小卡数（满足权重 + 安全 KV 余量）
  const totalWeightsGB =
    (model.totalParamsB * 1e9 * model.defaultWeightBytes) / BYTES_PER_GIB;
  const usableVramPerGpu = gpuVramGB * 0.72;
  const gpusPerInstance = roundUpGpuCount(totalWeightsGB / usableVramPerGpu);

  // 4. Prefill 节点能力（Compute-bound，含线性投影 2*N_act*L + 注意力二次项 2*L_layers*L^2*d）
  const prefillLinearFlops = 2 * model.activeParamsB * 1e9 * avgPromptTokens;
  const prefillAttnFlops =
    2 * model.numLayers * avgPromptTokens * avgPromptTokens * model.hiddenSize * 0.5;
  const totalPrefillFlopsPerReq = prefillLinearFlops + prefillAttnFlops;

  const prefillMfu = model.isMoE ? 0.46 : 0.58;
  const tpScalingEff = Math.max(0.76, 1 - 0.04 * Math.log2(gpusPerInstance));
  const instancePrefillFlopsPerSec =
    gpusPerInstance * gpuComputeTflops * 1e12 * prefillMfu * tpScalingEff;

  const prefillComputeMs =
    (totalPrefillFlopsPerReq / instancePrefillFlopsPerSec) * 1000;
  const singlePrefillNodeMaxQps = 1000 / Math.max(1, prefillComputeMs);
  // 留 20% 排队余量防止长尾抖动
  const prefillNodesByCompute = Math.max(
    1,
    Math.ceil(targetQps / (singlePrefillNodeMaxQps * 0.8)),
  );

  // 同时检查每 Prefill 实例单链路 KV 出口是否过载（超过 1.2x 需增配 Prefill 出口）
  const clusterKvTrafficGBs = kvTransferGB * targetQps;
  const prefillExportCapPerNode = gpusPerInstance * effectiveLinkGBs;
  const prefillNodes = Math.max(
    prefillNodesByCompute,
    Math.ceil(clusterKvTrafficGBs / (prefillExportCapPerNode * 0.92)),
  );
  const prefillGpus = prefillNodes * gpusPerInstance;

  // 5. Decode 节点能力（HBM-Bandwidth-bound Roofline 模型）
  const activeWeightsGB =
    (model.activeParamsB * 1e9 * model.defaultWeightBytes) / BYTES_PER_GIB;
  const instanceHbmBwGBs = gpusPerInstance * gpuHbmBwGBs * 0.74 * tpScalingEff;
  const instanceDecodeFlopsPerSec =
    gpusPerInstance * gpuComputeTflops * 1e12 * 0.42 * tpScalingEff;
  const avgDecodeSeqLen = avgPromptTokens + avgOutputTokens * 0.5;
  const kvPerActiveSeqGB = (kvBytesPerToken * avgDecodeSeqLen) / BYTES_PER_GIB;

  // Decode 实例可用 KV 显存池上限决定的最大并发批
  const instanceKvPoolGB = Math.max(
    4,
    gpusPerInstance * gpuVramGB * 0.85 - totalWeightsGB,
  );
  const maxBatchByKv = Math.max(
    1,
    Math.floor(instanceKvPoolGB / Math.max(0.005, kvPerActiveSeqGB)),
  );
  // 在 TPOT ≤ 38ms 体验约束下寻找最佳并发 Batch Size
  const targetTpotBudgetMs = 38;
  const baseOverheadMs = 1.6 + 0.45 * Math.log2(gpusPerInstance);

  const calcDecodeStepMs = (batch: number): number => {
    const readGB = activeWeightsGB + batch * kvPerActiveSeqGB;
    const bwMs = (readGB / instanceHbmBwGBs) * 1000;
    const computeMs =
      ((2 * model.activeParamsB * 1e9 * batch) / instanceDecodeFlopsPerSec) * 1000;
    return Math.max(bwMs, computeMs) + baseOverheadMs;
  };

  let optimalDecodeBatch = 1;
  for (let b = 1; b <= Math.min(maxBatchByKv, 512); b++) {
    if (calcDecodeStepMs(b) <= targetTpotBudgetMs) {
      optimalDecodeBatch = b;
    } else {
      break;
    }
  }
  const disaggTpotMs = calcDecodeStepMs(optimalDecodeBatch);
  const decodeTokPerSecPerNode =
    (optimalDecodeBatch / (disaggTpotMs / 1000)) * 0.85; // 85% 调度利用
  const requiredOutputTokPerSec = targetQps * avgOutputTokens;
  const decodeNodes = Math.max(
    1,
    Math.ceil(requiredOutputTokPerSec / Math.max(1, decodeTokPerSecPerNode)),
  );
  const decodeGpus = decodeNodes * gpusPerInstance;
  const totalDisaggGpus = prefillGpus + decodeGpus;

  // 黄金配比 N_p : N_d
  const g = gcd(prefillNodes, decodeNodes);
  const goldenRatioLabel = `${prefillNodes / g} : ${decodeNodes / g}`;

  // 6. 东西向 KV 链路利用率（多卡均摊 NIC / NVLink）
  const totalTransferPipesGBs = prefillGpus * effectiveLinkGBs;
  const kvLinkUtilizationPct = Math.min(
    250,
    (clusterKvTrafficGBs / Math.max(0.1, totalTransferPipesGBs)) * 100,
  );

  // 7. 混合共部署 (Colocated) vs PD 分离 (Disaggregated) SLA 与 Goodput 对比
  // 流水线分层异步传输（Mooncake Layer-wise Pipeline）可掩盖部分传输时间，但链路饱和时全部暴露
  const pipelineHideRatio = kvLinkUtilizationPct > 70 ? 0.15 : 0.42;
  const queuingInflation =
    kvLinkUtilizationPct > 80
      ? 1 + ((kvLinkUtilizationPct - 75) / 100) * 1.4
      : 1;
  const exposedTransferMs =
    kvTransferTimeMs * (1 - pipelineHideRatio) * queuingInflation;
  const disaggTtftMs = prefillComputeMs * 1.12 + exposedTransferMs;

  // Colocated 模式：Prefill 抢占 Decode 造成严重 Chunk/Queue 抖动，尤其在长 Prompt 下
  const promptOutputRatio = avgPromptTokens / Math.max(128, avgOutputTokens);
  const prefillShareOfCluster = prefillNodes / Math.max(1, prefillNodes + decodeNodes);
  const colocatedInterference =
    0.45 + Math.min(1.65, 0.48 * Math.log2(1 + promptOutputRatio) * (0.6 + prefillShareOfCluster));
  const colocatedTtftMs =
    prefillComputeMs * (1.38 + 0.45 * (1 - prefillShareOfCluster)) +
    disaggTpotMs * Math.min(18, Math.max(3, optimalDecodeBatch * 0.18));
  const colocatedTpotMs = disaggTpotMs * (1 + colocatedInterference);

  // Goodput 对比：在同等严格 SLA 下，Colocated 因相互干扰需要超额冗余更多实例
  const colocatedEfficiencyPenalty = 1 + colocatedInterference * 0.82;
  const colocatedRequiredNodes = Math.max(
    prefillNodes + decodeNodes,
    Math.ceil((prefillNodes + decodeNodes) * colocatedEfficiencyPenalty),
  );
  const colocatedRequiredGpus = colocatedRequiredNodes * gpusPerInstance;

  // 如果 PD 传输链路极端拥塞，会反噬 PD 分离的 Goodput 红利
  const transferPenaltyFactor =
    kvTransferTimeMs > prefillComputeMs * 0.85
      ? Math.max(0.55, 1 - (kvTransferTimeMs / (prefillComputeMs + kvTransferTimeMs)) * 0.55)
      : 1;

  const disaggGoodputQpsPerGpu = (targetQps / totalDisaggGpus) * transferPenaltyFactor;
  const colocatedGoodputQpsPerGpu = targetQps / colocatedRequiredGpus;
  const goodputGainMultiplier = Math.max(
    0.75,
    disaggGoodputQpsPerGpu / Math.max(0.0001, colocatedGoodputQpsPerGpu),
  );

  const ttftImprovePct =
    colocatedTtftMs > 0
      ? ((colocatedTtftMs - disaggTtftMs) / colocatedTtftMs) * 100
      : 0;
  const tpotImprovePct =
    colocatedTpotMs > 0
      ? ((colocatedTpotMs - disaggTpotMs) / colocatedTpotMs) * 100
      : 0;

  // 8. 物理瓶颈判定
  let bottleneck: PdBottleneckKind;
  let bottleneckLabel: string;
  let verdictSummary: string;
  let architectureAdvice: string;

  if (kvTransferTimeMs > prefillComputeMs * 0.45 || kvLinkUtilizationPct >= 70) {
    bottleneck = 'kv-transfer-bound';
    bottleneckLabel = 'KV-Transfer-bound（跨节点 RDMA 传输受限）';
    verdictSummary = `单请求 KV 传输耗时 ${kvTransferTimeMs.toFixed(1)}ms（占 Prefill 计算 ${((kvTransferTimeMs / Math.max(1, prefillComputeMs)) * 100).toFixed(0)}%），集群东西向 KV 流量达 ${clusterKvTrafficGBs.toFixed(1)} GB/s（管道利用率 ${kvLinkUtilizationPct.toFixed(0)}%）。`;
    architectureAdvice =
      model.attentionKind !== 'mla'
        ? `当前 ${model.attentionBadge} 架构 KV 传输偏重：建议开启 FP8 KV Cache 量化（体积直接减半）、升级至 IB NDR 400G / NVLink 超节点，或评估迁移至 MLA 架构（同等层数可削减 ${mlaVsMhaReductionPct.toFixed(1)}% KV 流量）。`
        : `MLA 已极大压缩 KV 体积，建议开启 Mooncake 分层流水线预传（Layer-wise Async RDMA）与前缀缓存命中卸载，进一步隐藏网络尾延迟。`;
  } else if (prefillNodes > decodeNodes) {
    bottleneck = 'compute-bound';
    bottleneckLabel = 'Compute-bound（Prefill 算力主导）';
    verdictSummary = `长 Prompt 输入（L_in=${avgPromptTokens}）导致 Prefill 算力成为主瓶颈，推荐配比 ${goldenRatioLabel}（${prefillNodes}P : ${decodeNodes}D），PD 分离消除 Decode 干扰后 Goodput 提升 ${goodputGainMultiplier.toFixed(2)}×。`;
    architectureAdvice = `建议在 Prefill 池启用 RadixAttention / Prompt Prefix Caching 复用共享 System Prompt，并配高算力 FP8 Tensor Core 卡（H200/H800）专门承接 Prefill，Decode 池可混布高性价比显存带宽卡。`;
  } else {
    bottleneck = 'hbm-bandwidth-bound';
    bottleneckLabel = 'HBM-Bandwidth-bound（Decode 显存带宽主导）';
    verdictSummary = `生成阶段权重与 KV 反复读取 HBM 构成主瓶颈，推荐配比 ${goldenRatioLabel}（${prefillNodes}P : ${decodeNodes}D），PD 分离彻底解除 Prefill 抢占，TPOT 降低 ${tpotImprovePct.toFixed(0)}% 且 Goodput 提升 ${goodputGainMultiplier.toFixed(2)}×。`;
    architectureAdvice = `Decode 池应优先选择大显存高带宽卡（如 H200 4.8TB/s）并结合 FP8/AWQ-INT4 权重与 KV 量化拉高连续批大小 B，同时配合 MTP/投机解码提高算术强度。`;
  }

  return {
    model,
    interconnect,
    kvPrecision,
    kvBytesPerToken,
    kvTransferBytes,
    kvTransferMB,
    kvTransferGB,
    mhaEquivalentKvMB,
    mlaEquivalentKvMB,
    kvReductionVsMhaPct,
    mlaVsMhaReductionPct,
    effectiveLinkGBs,
    kvTransferTimeMs,
    clusterKvTrafficGBs,
    kvLinkUtilizationPct,
    gpusPerInstance,
    prefillNodes,
    decodeNodes,
    prefillGpus,
    decodeGpus,
    totalDisaggGpus,
    goldenRatioLabel,
    prefillComputeMs,
    colocated: {
      ttftMs: colocatedTtftMs,
      tpotMs: colocatedTpotMs,
      goodputQpsPerGpu: colocatedGoodputQpsPerGpu,
      requiredGpusForTargetQps: colocatedRequiredGpus,
    },
    disaggregated: {
      ttftMs: disaggTtftMs,
      tpotMs: disaggTpotMs,
      goodputQpsPerGpu: disaggGoodputQpsPerGpu,
      exposedTransferMs,
    },
    goodputGainMultiplier,
    ttftImprovePct,
    tpotImprovePct,
    bottleneck,
    bottleneckLabel,
    verdictSummary,
    architectureAdvice,
  };
}

// ============================================================================
// 引擎 B：后训练量化精度 / 吞吐 / 显存帕累托权衡计算器
// ============================================================================

export type QuantFormatId =
  | 'bf16'
  | 'fp8-e4m3'
  | 'int8-sq'
  | 'awq-int4'
  | 'w4a8-qoq'
  | 'nf4'
  | 'bitnet-b1.58';

export type QuantComboId =
  | 'w16a16'
  | 'w8a8-fp8'
  | 'w4a16-awq'
  | 'w4a8-qoq'
  | 'nf4'
  | 'bitnet-1.58';

export type QuantGpuId = 'h200-sxm' | 'h800-sxm' | 'rtx-5090' | 'a100-80g';

export interface QuantGpuSpec {
  id: QuantGpuId;
  name: string;
  shortName: string;
  arch: string;
  vramGB: number;
  hbmBwGBs: number;
  bf16Tflops: number;
  fp8Tflops: number;
  int8Tops: number;
  supportsNativeFp8: boolean;
  badge: string;
}

export const QUANT_GPU_SPECS: ReadonlyArray<QuantGpuSpec> = [
  {
    id: 'h200-sxm',
    name: 'NVIDIA H200 141GB SXM',
    shortName: 'H200 141G',
    arch: 'Hopper',
    vramGB: 141,
    hbmBwGBs: 4800,
    bf16Tflops: 989,
    fp8Tflops: 1979,
    int8Tops: 1979,
    supportsNativeFp8: true,
    badge: '4.8TB/s HBM3e · 旗舰',
  },
  {
    id: 'h800-sxm',
    name: 'NVIDIA H800 80GB SXM',
    shortName: 'H800 80G',
    arch: 'Hopper',
    vramGB: 80,
    hbmBwGBs: 3350,
    bf16Tflops: 989,
    fp8Tflops: 1979,
    int8Tops: 1979,
    supportsNativeFp8: true,
    badge: '3.35TB/s · 主力 FP8',
  },
  {
    id: 'rtx-5090',
    name: 'NVIDIA RTX 5090 32GB GDDR7',
    shortName: 'RTX 5090 32G',
    arch: 'Blackwell',
    vramGB: 32,
    hbmBwGBs: 1792,
    bf16Tflops: 209.5,
    fp8Tflops: 419,
    int8Tops: 419,
    supportsNativeFp8: true,
    badge: '1.79TB/s GDDR7 · 消费旗舰',
  },
  {
    id: 'a100-80g',
    name: 'NVIDIA A100 80GB SXM4',
    shortName: 'A100 80G',
    arch: 'Ampere',
    vramGB: 80,
    hbmBwGBs: 2039,
    bf16Tflops: 312,
    fp8Tflops: 312, // Ampere 无原生 FP8 Tensor Core
    int8Tops: 624,
    supportsNativeFp8: false,
    badge: '2.04TB/s · 无原生 FP8',
  },
];

export interface QuantComboPreset {
  id: QuantComboId;
  label: string;
  targetFormatId: QuantFormatId;
  kvBitsOverride: 16 | 8 | 4;
  desc: string;
}

export const QUANT_COMBO_PRESETS: ReadonlyArray<QuantComboPreset> = [
  {
    id: 'w16a16',
    label: 'W16A16 · BF16 基线',
    targetFormatId: 'bf16',
    kvBitsOverride: 16,
    desc: '全精度无损权重与 FP16 KV，显存开销最高',
  },
  {
    id: 'w8a8-fp8',
    label: 'W8A8-FP8 · E4M3 生产主力',
    targetFormatId: 'fp8-e4m3',
    kvBitsOverride: 8,
    desc: 'Hopper/Blackwell 原生 FP8 算力翻倍 + 近似无损精度',
  },
  {
    id: 'w4a16-awq',
    label: 'W4A16-AWQ · Marlin 4-bit',
    targetFormatId: 'awq-int4',
    kvBitsOverride: 8,
    desc: '中小 Batch 极致显存与带宽加速，高 Batch 受限 FP16 算力',
  },
  {
    id: 'w4a8-qoq',
    label: 'W4A8-QoQ · 4权8激双引擎',
    targetFormatId: 'w4a8-qoq',
    kvBitsOverride: 8,
    desc: '兼顾 4-bit 权重读取减负与 INT8 Tensor Core 高批吞吐',
  },
  {
    id: 'nf4',
    label: 'NF4 · NormalFloat4',
    targetFormatId: 'nf4',
    kvBitsOverride: 16,
    desc: 'QLoRA 分位数信息最优编码，反量化查表开销高于 AWQ',
  },
  {
    id: 'bitnet-1.58',
    label: 'BitNet-b1.58 · 三值极致压缩',
    targetFormatId: 'bitnet-b1.58',
    kvBitsOverride: 8,
    desc: '三值权重 {-1,0,1} 极限省显存，原生 QAT 训练可守住精度',
  },
];

interface QuantFormatBlueprint {
  id: QuantFormatId;
  name: string;
  shortName: string;
  schemeLabel: string;
  weightBits: number;
  actBits: 16 | 8;
  defaultKvBits: 16 | 8;
  metaOverheadRatio: number;
  bwEfficiency: number;
  computeEfficiency: number;
  baseDeltaPpl: number;
  baseCodeMathRetentionPct: number;
  colorHex: string;
  notes: string;
}

const QUANT_FORMAT_BLUEPRINTS: ReadonlyArray<QuantFormatBlueprint> = [
  {
    id: 'bf16',
    name: 'BF16 基线 (W16A16)',
    shortName: 'BF16',
    schemeLabel: 'W16A16 · KV16',
    weightBits: 16,
    actBits: 16,
    defaultKvBits: 16,
    metaOverheadRatio: 1.0,
    bwEfficiency: 1.0,
    computeEfficiency: 0.72,
    baseDeltaPpl: 0.0,
    baseCodeMathRetentionPct: 100.0,
    colorHex: '#64748b',
    notes: '黄金精度基准，无量化误差，但显存占用与 HBM 读取最大',
  },
  {
    id: 'fp8-e4m3',
    name: 'FP8-E4M3 (W8A8-FP8)',
    shortName: 'FP8-E4M3',
    schemeLabel: 'W8A8-FP8 · KV8',
    weightBits: 8,
    actBits: 8,
    defaultKvBits: 8,
    metaOverheadRatio: 1.02,
    bwEfficiency: 0.97,
    computeEfficiency: 0.70,
    baseDeltaPpl: 0.04,
    baseCodeMathRetentionPct: 99.6,
    colorHex: '#0284c7',
    notes: '2026 旗舰集群默认生产标准：精度几乎无损，H200/H800/5090 原生双倍算力',
  },
  {
    id: 'int8-sq',
    name: 'INT8-SmoothQuant (W8A8)',
    shortName: 'INT8-SQ',
    schemeLabel: 'W8A8-INT8 · KV8',
    weightBits: 8,
    actBits: 8,
    defaultKvBits: 8,
    metaOverheadRatio: 1.04,
    bwEfficiency: 0.94,
    computeEfficiency: 0.66,
    baseDeltaPpl: 0.11,
    baseCodeMathRetentionPct: 98.8,
    colorHex: '#10b981',
    notes: 'A100 等无 FP8 硬件的 W8A8 首选，通过平滑迁移抑制激活异常值',
  },
  {
    id: 'awq-int4',
    name: 'AWQ-INT4 (W4A16 Marlin)',
    shortName: 'AWQ-INT4',
    schemeLabel: 'W4A16 · KV8',
    weightBits: 4,
    actBits: 16,
    defaultKvBits: 8,
    metaOverheadRatio: 1.08,
    bwEfficiency: 0.88,
    computeEfficiency: 0.64,
    baseDeltaPpl: 0.24,
    baseCodeMathRetentionPct: 97.4,
    colorHex: '#f59e0b',
    notes: '保护 1% 显著权重通道，中低并发 HBM 瓶颈下加速显著，消费卡/单机利器',
  },
  {
    id: 'w4a8-qoq',
    name: 'QoQ-W4A8 (W4A8-KV8)',
    shortName: 'W4A8-QoQ',
    schemeLabel: 'W4A8 · KV8',
    weightBits: 4,
    actBits: 8,
    defaultKvBits: 8,
    metaOverheadRatio: 1.10,
    bwEfficiency: 0.86,
    computeEfficiency: 0.62,
    baseDeltaPpl: 0.31,
    baseCodeMathRetentionPct: 96.5,
    colorHex: '#8b5cf6',
    notes: '二级渐进量化同时吃满 4-bit 带宽与 8-bit 算力，高并发 Batch 吞吐反超 AWQ',
  },
  {
    id: 'nf4',
    name: 'NF4 (NormalFloat4)',
    shortName: 'NF4',
    schemeLabel: 'W4A16-LUT · KV16',
    weightBits: 4,
    actBits: 16,
    defaultKvBits: 16,
    metaOverheadRatio: 1.12,
    bwEfficiency: 0.74,
    computeEfficiency: 0.54,
    baseDeltaPpl: 0.38,
    baseCodeMathRetentionPct: 95.8,
    colorHex: '#ec4899',
    notes: '适合 QLoRA 微调与极限显存装载，在线高并发推理查表反量化开销偏高',
  },
  {
    id: 'bitnet-b1.58',
    name: 'BitNet-b1.58 (1.58-bit 三值)',
    shortName: 'BitNet-1.58',
    schemeLabel: 'W1.58A8 · KV8',
    weightBits: 1.58,
    actBits: 8,
    defaultKvBits: 8,
    metaOverheadRatio: 1.15,
    bwEfficiency: 0.78,
    computeEfficiency: 0.60,
    baseDeltaPpl: 0.62,
    baseCodeMathRetentionPct: 92.4,
    colorHex: '#14b8a6',
    notes: '极致压缩比（~8.5× 省权重显存）；原生 QAT 精度优异，直接 PTQ 代码/数学漂移较大',
  },
];

export interface QuantCompareInput {
  paramsB: number; // 7 ~ 671
  comboId: QuantComboId;
  batchSize: number; // 1 ~ 512
  seqLength: number; // 1024 ~ 65536
  gpuId: QuantGpuId;
}

export interface QuantFormatRow {
  id: QuantFormatId;
  name: string;
  shortName: string;
  schemeLabel: string;
  weightBits: number;
  actBits: 16 | 8;
  kvBits: 16 | 8 | 4;
  colorHex: string;
  weightVramGB: number;
  kvVramGB: number;
  runtimeOverheadGB: number;
  totalVramGB: number;
  minGpus: number;
  /** 单卡归一化 Roofline 算术强度 (FLOPs/Byte) */
  arithmeticIntensity: number;
  /** 该格式在当前卡型上的 Roofline 拐点 (FLOPs/Byte) */
  ridgePoint: number;
  rooflineRegime: 'memory-bound' | 'compute-bound';
  /** 相对 BF16 基线的单卡 Decode 吞吐加速比 */
  relativeDecodeSpeedup: number;
  /** 单卡估算 Decode 吞吐 (tokens/s) */
  decodeTokPerSecPerGpu: number;
  /** 经验 ΔPPL 困惑度漂移（越低越好） */
  deltaPpl: number;
  /** 编码/数学推理能力保持率 (%) */
  codeMathRetentionPct: number;
  /** 是否为当前卡型/负载下的帕累托最优推荐 */
  isRecommended: boolean;
  /** 硬件原生加速支持说明 */
  hardwareSupportNote: string;
  productionAdvice: string;
}

export interface QuantCompareResult {
  paramsB: number;
  batchSize: number;
  seqLength: number;
  gpu: QuantGpuSpec;
  selectedCombo: QuantComboPreset;
  selectedRow: QuantFormatRow;
  recommendedRow: QuantFormatRow;
  rows: QuantFormatRow[];
  estimatedLayers: number;
  summaryHeadline: string;
  summaryAdvice: string;
}

export function calculateQuantPareto(input: QuantCompareInput): QuantCompareResult {
  const paramsB = clamp(input.paramsB, 7, 671);
  const batchSize = clamp(Math.round(input.batchSize), 1, 512);
  const seqLength = clamp(Math.round(input.seqLength), 512, 65536);
  const gpu =
    QUANT_GPU_SPECS.find((g) => g.id === input.gpuId) ?? QUANT_GPU_SPECS[0];
  const selectedCombo =
    QUANT_COMBO_PRESETS.find((c) => c.id === input.comboId) ??
    QUANT_COMBO_PRESETS[1];

  // 平滑单调估算 Transformer 层数（7B->34, 32B->60, 70B->74, 235B->94, 671B->112）
  const estimatedLayers = Math.round(24 + 12 * Math.log2(paramsB / 4));
  const gqaKvHeads = 8;
  const headDim = 128;

  // 参数规模越大，量化抗噪冗余越强（符合 SmoothQuant / AWQ 经验律）
  const sizeResilience = clamp(1.18 - 0.07 * Math.log2(paramsB / 7), 0.68, 1.18);
  const usableVramPerGpu = gpu.vramGB * 0.88;

  const rawRows = QUANT_FORMAT_BLUEPRINTS.map((bp) => {
    const kvBits: 16 | 8 | 4 =
      bp.id === selectedCombo.targetFormatId
        ? selectedCombo.kvBitsOverride
        : bp.defaultKvBits;

    const weightVramGB =
      (paramsB * 1e9 * (bp.weightBits / 8) * bp.metaOverheadRatio) / BYTES_PER_GIB;
    const kvVramGB =
      (batchSize *
        seqLength *
        2 *
        estimatedLayers *
        gqaKvHeads *
        headDim *
        (kvBits / 8)) /
      BYTES_PER_GIB;
    const runtimeOverheadGB =
      1.6 + 0.00022 * batchSize * seqLength * (bp.actBits / 16);
    const totalVramGB = weightVramGB + kvVramGB + runtimeOverheadGB;
    const minGpus = roundUpGpuCount(totalVramGB / usableVramPerGpu);

    // Roofline 单步 Decode 算术强度（FLOPs / Byte）
    const stepFlops = 2 * paramsB * 1e9 * batchSize;
    const stepBytes = (weightVramGB + kvVramGB) * BYTES_PER_GIB;
    const arithmeticIntensity = stepFlops / Math.max(1, stepBytes);

    // 有效算力与有效带宽
    let rawComputeTflops = gpu.bf16Tflops;
    let hardwareSupportNote = 'FP16/BF16 Tensor Core';
    if (bp.id === 'fp8-e4m3') {
      if (gpu.supportsNativeFp8) {
        rawComputeTflops = gpu.fp8Tflops;
        hardwareSupportNote = `原生 FP8 Tensor Core (${gpu.arch})`;
      } else {
        rawComputeTflops = gpu.bf16Tflops * 0.86;
        hardwareSupportNote = '无原生 FP8（退化为软件反量化）';
      }
    } else if (bp.actBits === 8) {
      rawComputeTflops = gpu.int8Tops;
      hardwareSupportNote =
        bp.id === 'bitnet-b1.58'
          ? '三值 LUT + INT8 激活内核'
          : `原生 INT8 Tensor Core (${gpu.arch})`;
    } else if (bp.id === 'awq-int4') {
      hardwareSupportNote = 'Marlin W4A16 融合反量化核';
    } else if (bp.id === 'nf4') {
      hardwareSupportNote = 'bitsandbytes 分位数查表反量化';
    }

    const effComputeTflops = rawComputeTflops * bp.computeEfficiency;
    const effHbmBwGBs = gpu.hbmBwGBs * 0.76 * bp.bwEfficiency;
    const ridgePoint = (effComputeTflops * 1000) / Math.max(1, effHbmBwGBs);
    const rooflineRegime: 'memory-bound' | 'compute-bound' =
      arithmeticIntensity >= ridgePoint ? 'compute-bound' : 'memory-bound';

    // 单卡归一化每步时间（不含卡数倍数放大，体现单卡效率）
    const bwTimeSec = stepBytes / (effHbmBwGBs * 1e9);
    const computeTimeSec = stepFlops / (effComputeTflops * 1e12);
    const tpCommPenalty = Math.max(0.78, 1 - 0.03 * Math.log2(minGpus));
    const decodeTokPerSecPerGpu =
      (batchSize / Math.max(bwTimeSec, computeTimeSec)) * tpCommPenalty;

    const deltaPpl =
      bp.id === 'bf16'
        ? 0.0
        : Number((bp.baseDeltaPpl * sizeResilience).toFixed(2));
    const codeMathRetentionPct =
      bp.id === 'bf16'
        ? 100.0
        : Number(
            clamp(
              100 - (100 - bp.baseCodeMathRetentionPct) * sizeResilience,
              80,
              100,
            ).toFixed(1),
          );

    return {
      bp,
      kvBits,
      weightVramGB,
      kvVramGB,
      runtimeOverheadGB,
      totalVramGB,
      minGpus,
      arithmeticIntensity,
      ridgePoint,
      rooflineRegime,
      decodeTokPerSecPerGpu,
      deltaPpl,
      codeMathRetentionPct,
      hardwareSupportNote,
    };
  });

  const bf16BaselineTok = Math.max(0.01, rawRows[0].decodeTokPerSecPerGpu);

  // 自动评选当前卡型与业务 Batch 下的帕累托最优推荐
  let recommendedId: QuantFormatId;
  if (gpu.supportsNativeFp8) {
    // 消费级 32G 显存受限或超大模型压缩优先考虑 AWQ / W4A8
    const fp8Row = rawRows.find((r) => r.bp.id === 'fp8-e4m3')!;
    const awqRow = rawRows.find((r) => r.bp.id === 'awq-int4')!;
    if (gpu.vramGB <= 32 && fp8Row.minGpus > awqRow.minGpus) {
      recommendedId = batchSize >= 64 ? 'w4a8-qoq' : 'awq-int4';
    } else if (batchSize >= 128 && fp8Row.minGpus > awqRow.minGpus) {
      recommendedId = 'w4a8-qoq';
    } else {
      recommendedId = 'fp8-e4m3';
    }
  } else {
    // Ampere (A100) 无原生 FP8
    recommendedId = batchSize >= 64 ? 'int8-sq' : 'awq-int4';
  }

  const rows: QuantFormatRow[] = rawRows.map((r) => {
    const relativeDecodeSpeedup = Number(
      (r.decodeTokPerSecPerGpu / bf16BaselineTok).toFixed(2),
    );
    const isRecommended = r.bp.id === recommendedId;

    let productionAdvice = r.bp.notes;
    if (r.bp.id === 'fp8-e4m3' && !gpu.supportsNativeFp8) {
      productionAdvice =
        '当前 A100 无原生 FP8 硬件单元，建议改选 INT8-SmoothQuant 或 AWQ-INT4';
    } else if (isRecommended) {
      productionAdvice = `★ 当前 ${gpu.shortName} (B=${batchSize}) 帕累托最优：${r.bp.notes}`;
    }

    return {
      id: r.bp.id,
      name: r.bp.name,
      shortName: r.bp.shortName,
      schemeLabel: r.bp.schemeLabel,
      weightBits: r.bp.weightBits,
      actBits: r.bp.actBits,
      kvBits: r.kvBits,
      colorHex: r.bp.colorHex,
      weightVramGB: r.weightVramGB,
      kvVramGB: r.kvVramGB,
      runtimeOverheadGB: r.runtimeOverheadGB,
      totalVramGB: r.totalVramGB,
      minGpus: r.minGpus,
      arithmeticIntensity: r.arithmeticIntensity,
      ridgePoint: r.ridgePoint,
      rooflineRegime: r.rooflineRegime,
      relativeDecodeSpeedup,
      decodeTokPerSecPerGpu: r.decodeTokPerSecPerGpu,
      deltaPpl: r.deltaPpl,
      codeMathRetentionPct: r.codeMathRetentionPct,
      isRecommended,
      hardwareSupportNote: r.hardwareSupportNote,
      productionAdvice,
    };
  });

  const selectedRow =
    rows.find((r) => r.id === selectedCombo.targetFormatId) ?? rows[1];
  const recommendedRow =
    rows.find((r) => r.isRecommended) ?? rows[1];

  const summaryHeadline = `推荐生产主力：${recommendedRow.name}（${recommendedRow.minGpus}× ${gpu.shortName} · ${recommendedRow.relativeDecodeSpeedup.toFixed(2)}× 吞吐 · 保持率 ${recommendedRow.codeMathRetentionPct.toFixed(1)}%）`;
  const summaryAdvice =
    selectedRow.rooflineRegime === 'memory-bound'
      ? `当前批大小 B=${batchSize} 处于 HBM 显存带宽受限区（算术强度 ${selectedRow.arithmeticIntensity.toFixed(1)} < 拐点 ${selectedRow.ridgePoint.toFixed(0)} FLOPs/B），压缩权重位宽（FP8 / AWQ-INT4 / BitNet）可直接线性拉升 Decode 速度。`
      : `当前高并发 B=${batchSize} 已跨过 Roofline 拐点进入算力受限区（${selectedRow.arithmeticIntensity.toFixed(1)} ≥ ${selectedRow.ridgePoint.toFixed(0)} FLOPs/B），W8A8-FP8 / W4A8-QoQ 等 8-bit 激活格式将显著反超纯权重量化 W4A16！`;

  return {
    paramsB,
    batchSize,
    seqLength,
    gpu,
    selectedCombo,
    selectedRow,
    recommendedRow,
    rows,
    estimatedLayers,
    summaryHeadline,
    summaryAdvice,
  };
}

// ============================================================================
// Markdown 评估报告生成器 & 小魄罗架构复核 Prompt
// ============================================================================

export interface PdQuantReportContext {
  pdInput: PdDisaggInput;
  pdResult: PdDisaggResult;
  quantInput: QuantCompareInput;
  quantResult: QuantCompareResult;
  generatedDate?: string;
}

export function buildPdAndQuantReportMarkdown(ctx: PdQuantReportContext): string {
  const { pdInput, pdResult, quantInput, quantResult } = ctx;
  const dateStr = ctx.generatedDate || new Date().toISOString().slice(0, 10);

  const quantTableRows = quantResult.rows
    .map(
      (r) =>
        `| ${r.name}${r.isRecommended ? ' ★' : ''} | ${r.weightVramGB.toFixed(1)} GB | ${r.kvVramGB.toFixed(1)} GB | ${r.minGpus} 卡 | ${r.rooflineRegime === 'memory-bound' ? 'Memory-bound' : 'Compute-bound'} (${r.arithmeticIntensity.toFixed(1)}) | **${r.relativeDecodeSpeedup.toFixed(2)}×** | +${r.deltaPpl.toFixed(2)} | ${r.codeMathRetentionPct.toFixed(1)}% |`,
    )
    .join('\n');

  return `# 2026 推理集群 PD 分离与量化选型评估报告

> 生成时间：${dateStr} · 引擎：DevLog Systems Calculator 3.0（纯前端第一性原理物理仿真）

## 1. Prefill-Decode (PD) 分离架构与跨机 KV 传输仿真

- **目标模型**：${pdResult.model.label}（注意力机制：${pdResult.model.attentionBadge}）
- **业务负载**：平均输入 \`L_in = ${pdInput.avgPromptTokens}\` tokens · 平均输出 \`L_out = ${pdInput.avgOutputTokens}\` tokens · 目标吞吐 \`${pdInput.targetQps} QPS\`
- **跨节点互联与算力**：${pdResult.interconnect.label}（有效单向 \`${pdResult.effectiveLinkGBs.toFixed(1)} GB/s\`）· 单卡 \`${pdInput.gpuComputeTflops} TFLOPS\` / \`${pdInput.gpuHbmBwGBs} GB/s\` HBM

### 核心指标与 MLA 传输红利

| 评估维度 | 混合共部署 (Colocated) | PD 分离 (Disaggregated) | 物理增益 / 诊断 |
|---|---:|---:|---|
| 推荐节点黄金配比 \`N_p : N_d\` | 混合同构 (${pdResult.colocated.requiredGpusForTargetQps} 卡) | **${pdResult.goldenRatioLabel}** (${pdResult.prefillNodes}P:${pdResult.decodeNodes}D / 共 ${pdResult.totalDisaggGpus} 卡) | 单实例 ${pdResult.gpusPerInstance} 卡 |
| 首字延迟 TTFT | ${pdResult.colocated.ttftMs.toFixed(1)} ms | **${pdResult.disaggregated.ttftMs.toFixed(1)} ms** | ${pdResult.ttftImprovePct >= 0 ? `降低 ${pdResult.ttftImprovePct.toFixed(1)}%` : `增加 ${Math.abs(pdResult.ttftImprovePct).toFixed(1)}%`} |
| 单 Token 生成延迟 TPOT | ${pdResult.colocated.tpotMs.toFixed(1)} ms | **${pdResult.disaggregated.tpotMs.toFixed(1)} ms** | 降低 ${pdResult.tpotImprovePct.toFixed(1)}%（零 Prefill 抢占） |
| 单请求 KV 传输体积 / 耗时 | N/A（本地驻留） | **${pdResult.kvTransferMB.toFixed(1)} MB / ${pdResult.kvTransferTimeMs.toFixed(2)} ms** | 较等价 MHA 削减 ${pdResult.kvReductionVsMhaPct.toFixed(1)}%（MLA 理论削减 ${pdResult.mlaVsMhaReductionPct.toFixed(1)}%） |
| 有效 Goodput 提升 | 1.00× 基线 | **${pdResult.goodputGainMultiplier.toFixed(2)}×** | 瓶颈判定：**${pdResult.bottleneckLabel}** |

- **瓶颈诊断**：${pdResult.verdictSummary}
- **架构建议**：${pdResult.architectureAdvice}

---

## 2. 后训练量化精度 / 吞吐 / 显存帕累托权衡矩阵

- **推演配置**：\`${quantInput.paramsB}B\` 参数模型 · 并发 \`Batch = ${quantInput.batchSize}\` · 序列长度 \`${quantInput.seqLength}\` tokens · 显卡 **${quantResult.gpu.name}**（${quantResult.gpu.vramGB}GB / ${quantResult.gpu.hbmBwGBs} GB/s）
- **当前聚焦组合**：${quantResult.selectedCombo.label}（${quantResult.selectedRow.hardwareSupportNote}）
- **帕累托最优建议**：${quantResult.summaryHeadline}

| 量化格式 | 权重显存 | KV 显存 | 最少卡数 | Roofline 体制 (AI) | Decode 加速比 | 经验 ΔPPL | 编码/数学保持率 |
|---|---:|---:|---:|---|---:|---:|---:|
${quantTableRows}

- **Roofline 体制分析**：${quantResult.summaryAdvice}

---

## 3. 理论参考与站内延伸阅读

1. DeepSeek-V4.1 Technical Report: Multi-head Latent Attention (MLA) & FP8 Mixed-Precision Serving
2. Mooncake (arXiv:2407.00079) & DistServe (OSDI'24) & NVIDIA Dynamo: KVCache-centric PD Disaggregation
3. SmoothQuant (ICML'23) · AWQ (MLSys'24) · QServe QoQ W4A8 (arXiv:2405.04532) · QLoRA NF4 · BitNet b1.58 (arXiv:2402.17764)
`;
}

export function buildPdQuantPoroPrompt(
  tab: 'pd-disagg' | 'quant',
  ctx: PdQuantReportContext,
): string {
  if (tab === 'pd-disagg') {
    const { pdInput, pdResult } = ctx;
    return [
      `请帮我从 DeepSeek / Mooncake / NVIDIA Dynamo 生产架构视角复核这套 PD 分离推理集群方案：`,
      `1. 模型与负载：${pdResult.model.label}（${pdResult.model.attentionBadge}），L_in=${pdInput.avgPromptTokens}，L_out=${pdInput.avgOutputTokens}，目标 ${pdInput.targetQps} QPS。`,
      `2. 跨机 KV 传输：${pdResult.interconnect.label}，单请求 KV 体积 ${pdResult.kvTransferMB.toFixed(1)} MB（传输耗时 ${pdResult.kvTransferTimeMs.toFixed(2)} ms，较等价 MHA 削减 ${pdResult.kvReductionVsMhaPct.toFixed(1)}%），集群东西向流量 ${pdResult.clusterKvTrafficGBs.toFixed(1)} GB/s。`,
      `3. 推荐黄金配比 ${pdResult.goldenRatioLabel}（${pdResult.prefillNodes}P : ${pdResult.decodeNodes}D，共 ${pdResult.totalDisaggGpus} 卡），PD 分离相比 Colocated Goodput 提升 ${pdResult.goodputGainMultiplier.toFixed(2)}×，当前判定为 ${pdResult.bottleneckLabel}。`,
      `请分析：在真实流量波动下如何做弹性 P/D 角色切换、如何配合 RadixAttention Prefix Caching 进一步压降 KV 传输？`,
    ].join('\n');
  }

  const { quantInput, quantResult } = ctx;
  const sel = quantResult.selectedRow;
  const rec = quantResult.recommendedRow;
  return [
    `请帮我从 Roofline 与推理精度治理视角复核这套大模型量化选型方案：`,
    `1. 模型与硬件：${quantInput.paramsB}B 模型部署在 ${quantResult.gpu.name}（${quantResult.gpu.vramGB}GB / ${quantResult.gpu.hbmBwGBs} GB/s），并发 Batch=${quantInput.batchSize}，序列长 ${quantInput.seqLength}。`,
    `2. 当前评估格式：${sel.name}，权重 ${sel.weightVramGB.toFixed(1)}GB + KV ${sel.kvVramGB.toFixed(1)}GB，需 ${sel.minGpus} 卡，处于 ${sel.rooflineRegime} 区（AI=${sel.arithmeticIntensity.toFixed(1)} vs 拐点 ${sel.ridgePoint.toFixed(0)}），相对 BF16 加速 ${sel.relativeDecodeSpeedup.toFixed(2)}×，ΔPPL +${sel.deltaPpl.toFixed(2)}，代码/数学保持率 ${sel.codeMathRetentionPct.toFixed(1)}%。`,
    `3. 系统推荐帕累托最优为 ${rec.name}（${rec.minGpus} 卡，${rec.relativeDecodeSpeedup.toFixed(2)}×）。`,
    `请结合生产校准集选择、KV Cache FP8/INT4 量化与长思维链（CoT）退化风险给出落地建议。`,
  ].join('\n');
}
