/**
 * 大模型内部机制可视化显微镜 3.0 — Wave 15 新增双引擎
 *
 * 严格零外部依赖、零服务端请求、确定性可复现计算：
 * 7. PagedAttention & RadixAttention Prefix Caching 显存物理块分配仿真器
 * 8. DeepSeek MTP 多 Token 预测 & EAGLE 树状投机解码加速比与验证树引擎
 */

import { type InspectorTabId, normalizeInspectorTab } from './inspectorMath';

// ============================================================================
// 8 大透镜统一类型与 URL 参数归一化（兼容 ?lens= 与历史 ?tab=）
// ============================================================================

export type InspectorLensId = InspectorTabId | 'paged-kv' | 'mtp-tree';

export function normalizeInspectorLens(raw?: string | null): InspectorLensId {
  if (raw === 'paged-kv' || raw === 'mtp-tree') {
    return raw;
  }
  return normalizeInspectorTab(raw);
}

// ============================================================================
// 透镜 7：PagedAttention & RadixAttention Prefix Caching 显存物理块仿真
// ============================================================================

export type KvBlockSize = 8 | 16 | 32;

export type KvAllocationStrategyId = 'contiguous' | 'paged' | 'radix';

export interface PagedKvRequestSpec {
  id: string;
  label: string;
  color: string;
  usesSharedPrefix: boolean;
  uniquePromptTokens: number;
  generatedTokens: number;
}

export interface PagedKvSimInput {
  blockSize: KvBlockSize;
  maxSeqLen: number;
  sharedPrefixTokens: number;
  requests: PagedKvRequestSpec[];
}

export interface PagedKvPreset {
  id: string;
  label: string;
  badge: string;
  description: string;
  config: PagedKvSimInput;
}

export interface KvStrategyMetrics {
  id: KvAllocationStrategyId;
  label: string;
  shortLabel: string;
  accentColor: string;
  allocatedBlocks: number;
  allocatedTokenSlots: number;
  /** 逻辑服务总 Token 数（全部并发请求的真实上下文之和） */
  logicalActiveTokens: number;
  /** 物理显存中存储的去重有效 Token 数 */
  physicalActiveTokens: number;
  /** 页内尾块内部碎片 Token 数 */
  internalFragTokens: number;
  /** 连续预留未用外部浪费 Token 数 */
  externalReserveWasteTokens: number;
  /** 内部碎片率（占已分配物理槽位 %） */
  internalFragRatePct: number;
  /** 外部预留浪费率（占已分配物理槽位 %） */
  externalWasteRatePct: number;
  /** 物理有效填充率（physicalActiveTokens / allocatedTokenSlots，恒 ∈ [0, 100]） */
  effectiveUtilizationPct: number;
  /** 逻辑显存放大倍率（logicalActiveTokens / allocatedTokenSlots，Radix 前缀复用时可 > 1×） */
  logicalAmplificationRatio: number;
  /** 相比连续预分配节省的物理显存比例（%） */
  savingsVsContiguousPct: number;
  /** 相比普通 PagedAttention 节省的物理显存比例（%） */
  savingsVsPagedPct: number;
  /** 估算 Llama-3-70B (GQA-8 BF16, 0.3125 MB/tok) KV Cache 显存占用 (MB) */
  estimatedVramMb: number;
}

export type PhysicalBlockKind =
  | 'shared-prefix'
  | 'private-prompt'
  | 'private-decode'
  | 'reserved-waste'
  | 'free';

export interface PhysicalKvBlock {
  blockId: number;
  kind: PhysicalBlockKind;
  refCount: number;
  ownerRequestIds: string[];
  ownerLabels: string[];
  filledTokens: number;
  capacityTokens: number;
  fragTokens: number;
  color: string;
  logicalSpanLabel: string;
}

export interface RequestBlockMapping {
  requestId: string;
  label: string;
  color: string;
  usesSharedPrefix: boolean;
  prefixTokens: number;
  uniquePromptTokens: number;
  generatedTokens: number;
  totalActiveTokens: number;
  contiguousBlocks: number;
  pagedBlocks: number;
  radixSharedBlockIds: number[];
  radixPrivateBlockIds: number[];
  radixAllBlockIds: number[];
  internalFragTokens: number;
  cowTailUnsharedTokens: number;
}

export interface PagedKvSimResult {
  input: PagedKvSimInput;
  totalActiveTokens: number;
  sharedUserCount: number;
  sharedFullPrefixBlocks: number;
  unalignedPrefixRemainder: number;
  savedBlocksByRadixVsPaged: number;
  savedBlocksByPagedVsContiguous: number;
  strategies: {
    contiguous: KvStrategyMetrics;
    paged: KvStrategyMetrics;
    radix: KvStrategyMetrics;
  };
  strategyList: KvStrategyMetrics[];
  /** RadixAttention 物理显存块表（含共享前缀 RefCount > 1 块与各请求私有块） */
  radixPhysicalBlocks: PhysicalKvBlock[];
  /** PagedAttention 物理显存块表（无前缀共享，每个请求独立持有完整前缀块） */
  pagedPhysicalBlocks: PhysicalKvBlock[];
  /** 每个请求的逻辑页表 -> 物理块映射 */
  requestMappings: RequestBlockMapping[];
  /** 建议用于 SVG 物理网格展示的显存池槽位总数 */
  poolDisplayCapacityBlocks: number;
  diagnosticNote: string;
}

const LLAMA70B_BF16_MB_PER_TOKEN = 0.3125; // 2 * 80 layers * 8 kv_heads * 128 dim * 2B / 1024^2

export const KV_BLOCK_SIZES: KvBlockSize[] = [8, 16, 32];
export const KV_MAX_SEQ_OPTIONS: number[] = [1024, 2048, 4096];

export const PAGED_KV_PRESETS: PagedKvPreset[] = [
  {
    id: 'agent-system-prompt',
    label: 'Agent 工具并发',
    badge: '高前缀复用',
    description: '4 路并发 Agent 请求共享 256 tok 系统提示词与工具 Schema，生成长度参差不齐。',
    config: {
      blockSize: 16,
      maxSeqLen: 2048,
      sharedPrefixTokens: 256,
      requests: [
        { id: 'R1', label: 'Req-1 代码修复', color: '#0284c7', usesSharedPrefix: true, uniquePromptTokens: 42, generatedTokens: 86 },
        { id: 'R2', label: 'Req-2 论文精读', color: '#7c3aed', usesSharedPrefix: true, uniquePromptTokens: 68, generatedTokens: 148 },
        { id: 'R3', label: 'Req-3 SQL 巡检', color: '#059669', usesSharedPrefix: true, uniquePromptTokens: 28, generatedTokens: 39 },
        { id: 'R4', label: 'Req-4 独立闲聊', color: '#d97706', usesSharedPrefix: false, uniquePromptTokens: 54, generatedTokens: 74 },
      ],
    },
  },
  {
    id: 'rag-shared-doc',
    label: 'RAG 共享长文档',
    badge: '5 路超高共享',
    description: '5 位用户并发追问同一篇 384 tok 知识库切片，RadixAttention 将共享块 RefCount 拉升至 5×。',
    config: {
      blockSize: 16,
      maxSeqLen: 4096,
      sharedPrefixTokens: 384,
      requests: [
        { id: 'R1', label: 'Req-1 摘要提取', color: '#0284c7', usesSharedPrefix: true, uniquePromptTokens: 24, generatedTokens: 52 },
        { id: 'R2', label: 'Req-2 公式推导', color: '#7c3aed', usesSharedPrefix: true, uniquePromptTokens: 36, generatedTokens: 96 },
        { id: 'R3', label: 'Req-3 对比评测', color: '#059669', usesSharedPrefix: true, uniquePromptTokens: 48, generatedTokens: 64 },
        { id: 'R4', label: 'Req-4 风险核查', color: '#d97706', usesSharedPrefix: true, uniquePromptTokens: 20, generatedTokens: 44 },
        { id: 'R5', label: 'Req-5 英文翻译', color: '#e11d48', usesSharedPrefix: true, uniquePromptTokens: 18, generatedTokens: 78 },
      ],
    },
  },
  {
    id: 'fragmentation-stress',
    label: '短请求大块碎片',
    badge: 'Block=32 显影',
    description: '短序列配合 32-token 大块：演示分页尾块内部碎片上升与连续预分配 >95% 浪费。',
    config: {
      blockSize: 32,
      maxSeqLen: 2048,
      sharedPrefixTokens: 40,
      requests: [
        { id: 'R1', label: 'Req-1 分类标签', color: '#0284c7', usesSharedPrefix: true, uniquePromptTokens: 18, generatedTokens: 9 },
        { id: 'R2', label: 'Req-2 实体抽取', color: '#7c3aed', usesSharedPrefix: true, uniquePromptTokens: 25, generatedTokens: 14 },
        { id: 'R3', label: 'Req-3 情感打分', color: '#059669', usesSharedPrefix: true, uniquePromptTokens: 16, generatedTokens: 6 },
        { id: 'R4', label: 'Req-4 路由判别', color: '#d97706', usesSharedPrefix: false, uniquePromptTokens: 34, generatedTokens: 5 },
      ],
    },
  },
  {
    id: 'few-shot-batch',
    label: 'Few-Shot 批量评测',
    badge: '密集吞吐',
    description: '4 路评测共享 320 tok Few-Shot 范例，同时产出中长推理链，检验 Block=8/16/32 权衡。',
    config: {
      blockSize: 16,
      maxSeqLen: 2048,
      sharedPrefixTokens: 320,
      requests: [
        { id: 'R1', label: 'Eval-A GSM8K', color: '#0284c7', usesSharedPrefix: true, uniquePromptTokens: 56, generatedTokens: 162 },
        { id: 'R2', label: 'Eval-B HumanEval', color: '#7c3aed', usesSharedPrefix: true, uniquePromptTokens: 82, generatedTokens: 194 },
        { id: 'R3', label: 'Eval-C MATH-500', color: '#059669', usesSharedPrefix: true, uniquePromptTokens: 64, generatedTokens: 210 },
        { id: 'R4', label: 'Eval-D MMLU-Pro', color: '#d97706', usesSharedPrefix: true, uniquePromptTokens: 45, generatedTokens: 72 },
      ],
    },
  },
];

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

export function simulatePagedKvCache(rawInput: PagedKvSimInput): PagedKvSimResult {
  const blockSize: KvBlockSize =
    rawInput.blockSize === 8 || rawInput.blockSize === 32 ? rawInput.blockSize : 16;
  const maxSeqLen = clampInt(rawInput.maxSeqLen, 128, 32768);
  const sharedPrefixTokens = clampInt(rawInput.sharedPrefixTokens, 0, Math.floor(maxSeqLen * 0.75));
  const requests = (rawInput.requests.length > 0 ? rawInput.requests : PAGED_KV_PRESETS[0].config.requests).map(
    (r) => ({
      ...r,
      uniquePromptTokens: clampInt(r.uniquePromptTokens, 1, maxSeqLen),
      generatedTokens: clampInt(r.generatedTokens, 0, maxSeqLen),
    }),
  );

  const normalizedInput: PagedKvSimInput = {
    blockSize,
    maxSeqLen,
    sharedPrefixTokens,
    requests,
  };

  const blocksPerMaxSeq = Math.ceil(maxSeqLen / blockSize);
  const sharingRequests = requests.filter((r) => r.usesSharedPrefix);
  const sharedUserCount = sharingRequests.length;
  const sharedFullPrefixBlocks =
    sharedUserCount > 0 ? Math.floor(sharedPrefixTokens / blockSize) : 0;
  const unalignedPrefixRemainder =
    sharedUserCount > 0 ? sharedPrefixTokens % blockSize : 0;

  // 1) 构建 RadixAttention 共享物理块（满块前缀，RefCount = sharedUserCount）
  const radixPhysicalBlocks: PhysicalKvBlock[] = [];
  const sharedBlockIds: number[] = [];
  for (let b = 0; b < sharedFullPrefixBlocks; b += 1) {
    const id = radixPhysicalBlocks.length;
    sharedBlockIds.push(id);
    radixPhysicalBlocks.push({
      blockId: id,
      kind: 'shared-prefix',
      refCount: sharedUserCount,
      ownerRequestIds: sharingRequests.map((r) => r.id),
      ownerLabels: sharingRequests.map((r) => r.label),
      filledTokens: blockSize,
      capacityTokens: blockSize,
      fragTokens: 0,
      color: '#10b981',
      logicalSpanLabel: `Sys [${b * blockSize}..${(b + 1) * blockSize - 1}]`,
    });
  }

  // 2) 遍历请求，同时生成 RadixAttention 私有块、PagedAttention 独立块、Contiguous 统计
  const pagedPhysicalBlocks: PhysicalKvBlock[] = [];
  const requestMappings: RequestBlockMapping[] = [];

  let totalActiveTokens = 0;
  let pagedTotalBlocks = 0;
  let pagedInternalFragTokens = 0;
  let radixPrivateTotalBlocks = 0;
  let radixPrivateActiveTokens = 0;
  let radixInternalFragTokens = 0;

  for (const req of requests) {
    const prefixTokens = req.usesSharedPrefix ? sharedPrefixTokens : 0;
    const rawTotal = prefixTokens + req.uniquePromptTokens + req.generatedTokens;
    const totalReqTokens = Math.min(maxSeqLen, Math.max(1, rawTotal));
    totalActiveTokens += totalReqTokens;

    // PagedAttention（独立分页，无跨请求共享）
    const reqPagedBlocks = Math.ceil(totalReqTokens / blockSize);
    const reqPagedSlots = reqPagedBlocks * blockSize;
    const reqPagedFrag = reqPagedSlots - totalReqTokens;
    pagedTotalBlocks += reqPagedBlocks;
    pagedInternalFragTokens += reqPagedFrag;

    const promptBoundary = Math.min(totalReqTokens, prefixTokens + req.uniquePromptTokens);
    for (let lb = 0; lb < reqPagedBlocks; lb += 1) {
      const startTok = lb * blockSize;
      const endTok = Math.min(totalReqTokens, (lb + 1) * blockSize);
      const filled = endTok - startTok;
      const isDecode = startTok >= promptBoundary;
      pagedPhysicalBlocks.push({
        blockId: pagedPhysicalBlocks.length,
        kind: isDecode ? 'private-decode' : 'private-prompt',
        refCount: 1,
        ownerRequestIds: [req.id],
        ownerLabels: [req.label],
        filledTokens: filled,
        capacityTokens: blockSize,
        fragTokens: blockSize - filled,
        color: req.color,
        logicalSpanLabel: `${req.id} [${startTok}..${endTok - 1}]`,
      });
    }

    // RadixAttention（复用完整共享前缀块，剩余尾前缀 + 私有 Prompt + Decode 独立分配）
    const reqSharedIds = req.usesSharedPrefix ? [...sharedBlockIds] : [];
    const sharedCoveredTokens = reqSharedIds.length * blockSize;
    const privateTokens = Math.max(0, totalReqTokens - sharedCoveredTokens);
    const reqPrivateBlocks = privateTokens > 0 ? Math.ceil(privateTokens / blockSize) : 0;
    const reqPrivateFrag = reqPrivateBlocks * blockSize - privateTokens;
    radixPrivateTotalBlocks += reqPrivateBlocks;
    radixPrivateActiveTokens += privateTokens;
    radixInternalFragTokens += reqPrivateFrag;

    const reqPrivateIds: number[] = [];
    for (let pb = 0; pb < reqPrivateBlocks; pb += 1) {
      const id = radixPhysicalBlocks.length;
      reqPrivateIds.push(id);
      const startTok = sharedCoveredTokens + pb * blockSize;
      const endTok = Math.min(totalReqTokens, startTok + blockSize);
      const filled = endTok - startTok;
      const isDecode = startTok >= promptBoundary;
      radixPhysicalBlocks.push({
        blockId: id,
        kind: isDecode ? 'private-decode' : 'private-prompt',
        refCount: 1,
        ownerRequestIds: [req.id],
        ownerLabels: [req.label],
        filledTokens: filled,
        capacityTokens: blockSize,
        fragTokens: blockSize - filled,
        color: req.color,
        logicalSpanLabel: `${req.id} [${startTok}..${endTok - 1}]`,
      });
    }

    requestMappings.push({
      requestId: req.id,
      label: req.label,
      color: req.color,
      usesSharedPrefix: req.usesSharedPrefix,
      prefixTokens,
      uniquePromptTokens: req.uniquePromptTokens,
      generatedTokens: req.generatedTokens,
      totalActiveTokens: totalReqTokens,
      contiguousBlocks: blocksPerMaxSeq,
      pagedBlocks: reqPagedBlocks,
      radixSharedBlockIds: reqSharedIds,
      radixPrivateBlockIds: reqPrivateIds,
      radixAllBlockIds: [...reqSharedIds, ...reqPrivateIds],
      internalFragTokens: reqPrivateFrag,
      cowTailUnsharedTokens: req.usesSharedPrefix ? unalignedPrefixRemainder : 0,
    });
  }

  // 3) 汇总三大策略核心指标
  const contiguousBlocks = requests.length * blocksPerMaxSeq;
  const contiguousSlots = contiguousBlocks * blockSize;
  const contiguousExternalWaste = Math.max(0, contiguousSlots - totalActiveTokens);

  const pagedSlots = Math.max(blockSize, pagedTotalBlocks * blockSize);

  const radixBlocks = sharedFullPrefixBlocks + radixPrivateTotalBlocks;
  const radixSlots = Math.max(blockSize, radixBlocks * blockSize);
  const radixPhysicalActiveTokens = sharedFullPrefixBlocks * blockSize + radixPrivateActiveTokens;

  const contiguous: KvStrategyMetrics = {
    id: 'contiguous',
    label: '传统连续预分配 (Contiguous)',
    shortLabel: '连续预分配',
    accentColor: '#e11d48',
    allocatedBlocks: contiguousBlocks,
    allocatedTokenSlots: contiguousSlots,
    logicalActiveTokens: totalActiveTokens,
    physicalActiveTokens: totalActiveTokens,
    internalFragTokens: 0,
    externalReserveWasteTokens: contiguousExternalWaste,
    internalFragRatePct: 0,
    externalWasteRatePct: (contiguousExternalWaste / contiguousSlots) * 100,
    effectiveUtilizationPct: (totalActiveTokens / contiguousSlots) * 100,
    logicalAmplificationRatio: totalActiveTokens / contiguousSlots,
    savingsVsContiguousPct: 0,
    savingsVsPagedPct: ((pagedTotalBlocks - contiguousBlocks) / Math.max(1, pagedTotalBlocks)) * 100,
    estimatedVramMb: contiguousSlots * LLAMA70B_BF16_MB_PER_TOKEN,
  };

  const paged: KvStrategyMetrics = {
    id: 'paged',
    label: 'vLLM PagedAttention 动态分页',
    shortLabel: 'PagedAttention',
    accentColor: '#0284c7',
    allocatedBlocks: pagedTotalBlocks,
    allocatedTokenSlots: pagedSlots,
    logicalActiveTokens: totalActiveTokens,
    physicalActiveTokens: totalActiveTokens,
    internalFragTokens: pagedInternalFragTokens,
    externalReserveWasteTokens: 0,
    internalFragRatePct: (pagedInternalFragTokens / pagedSlots) * 100,
    externalWasteRatePct: 0,
    effectiveUtilizationPct: (totalActiveTokens / pagedSlots) * 100,
    logicalAmplificationRatio: totalActiveTokens / pagedSlots,
    savingsVsContiguousPct: (1 - pagedTotalBlocks / Math.max(1, contiguousBlocks)) * 100,
    savingsVsPagedPct: 0,
    estimatedVramMb: pagedSlots * LLAMA70B_BF16_MB_PER_TOKEN,
  };

  const radix: KvStrategyMetrics = {
    id: 'radix',
    label: 'SGLang RadixAttention 前缀共享',
    shortLabel: 'RadixAttention',
    accentColor: '#10b981',
    allocatedBlocks: radixBlocks,
    allocatedTokenSlots: radixSlots,
    logicalActiveTokens: totalActiveTokens,
    physicalActiveTokens: radixPhysicalActiveTokens,
    internalFragTokens: radixInternalFragTokens,
    externalReserveWasteTokens: 0,
    internalFragRatePct: (radixInternalFragTokens / radixSlots) * 100,
    externalWasteRatePct: 0,
    effectiveUtilizationPct: (radixPhysicalActiveTokens / radixSlots) * 100,
    logicalAmplificationRatio: totalActiveTokens / radixSlots,
    savingsVsContiguousPct: (1 - radixBlocks / Math.max(1, contiguousBlocks)) * 100,
    savingsVsPagedPct: (1 - radixBlocks / Math.max(1, pagedTotalBlocks)) * 100,
    estimatedVramMb: radixSlots * LLAMA70B_BF16_MB_PER_TOKEN,
  };

  const savedBlocksByRadixVsPaged = Math.max(0, pagedTotalBlocks - radixBlocks);
  const savedBlocksByPagedVsContiguous = Math.max(0, contiguousBlocks - pagedTotalBlocks);

  // 为 SVG 物理显存池网格计算整洁容量（8 列对齐，至少展示到 Paged 占用 + 8 个空闲块，上限 128 槽）
  const rawPoolCap = Math.ceil((Math.max(pagedTotalBlocks, radixBlocks) + 8) / 8) * 8;
  const poolDisplayCapacityBlocks = Math.max(32, Math.min(128, rawPoolCap));

  const diagnosticNote =
    savedBlocksByRadixVsPaged > 0
      ? `RadixAttention 将 ${sharedFullPrefixBlocks} 个满载前缀物理块共享给 ${sharedUserCount} 路并发（RefCount=${sharedUserCount}），较 PagedAttention 再省 ${radix.savingsVsPagedPct.toFixed(1)}%（少占 ${savedBlocksByRadixVsPaged} 块），较连续预分配总计节省 ${radix.savingsVsContiguousPct.toFixed(1)}% 显存！`
      : sharedPrefixTokens > 0 && sharedFullPrefixBlocks === 0
      ? `当前共享前缀 ${sharedPrefixTokens} tok 小于单块大小 ${blockSize} tok，尚未凑满 1 个完整可共享物理块；缩小 Block 或拉长 System Prompt 即可触发 RefCount>1 复用红利。`
      : `当前队列无共享前缀，PagedAttention 仍消除 ${paged.savingsVsContiguousPct.toFixed(1)}% 的连续预留外部浪费，仅余 ${paged.internalFragRatePct.toFixed(1)}% 页尾内部碎片。`;

  return {
    input: normalizedInput,
    totalActiveTokens,
    sharedUserCount,
    sharedFullPrefixBlocks,
    unalignedPrefixRemainder,
    savedBlocksByRadixVsPaged,
    savedBlocksByPagedVsContiguous,
    strategies: {
      contiguous,
      paged,
      radix,
    },
    strategyList: [contiguous, paged, radix],
    radixPhysicalBlocks,
    pagedPhysicalBlocks,
    requestMappings,
    poolDisplayCapacityBlocks,
    diagnosticNote,
  };
}

// ============================================================================
// 透镜 8：DeepSeek MTP 多 Token 预测 & EAGLE 树状投机解码显微镜
// ============================================================================

export interface MtpSpecInput {
  /** 单步草稿接受率 α ∈ [0.3, 0.95] */
  alpha: number;
  /** 投机深度 K ∈ [1, 8] */
  specDepthK: number;
  /** 树状分支因子 B ∈ [1, 4]（1=链式 Speculative/MTP，2~4=EAGLE-2/Tree-MTP） */
  branchFactorB: number;
  /** 草稿头单步相对主模型耗时开销比 c ∈ [0.01, 0.25] */
  draftCostRatioC: number;
}

export interface MtpPreset {
  id: string;
  label: string;
  badge: string;
  description: string;
  config: MtpSpecInput;
}

export interface MtpDepthPoint {
  k: number;
  chainExpectedTokens: number;
  chainRoundCost: number;
  chainSpeedup: number;
  treeExpectedTokens: number;
  treeCandidateNodes: number;
  treeOverhead: number;
  treeRoundCost: number;
  treeSpeedup: number;
  isNegativeOpt: boolean;
}

export type SpecTreeNodeStatus = 'root' | 'accepted' | 'bonus' | 'rejected' | 'pruned';

export interface SpecTreeNode {
  id: string;
  parentId: string | null;
  depth: number;
  branchIndex: number;
  token: string;
  status: SpecTreeNodeStatus;
  draftProb: number;
  targetProb: number;
  x: number;
  y: number;
}

export interface SpecTreeEdge {
  fromId: string;
  toId: string;
  accepted: boolean;
}

export interface MtpSpecResult {
  input: MtpSpecInput;
  /** 树状分支提升后的等效单步接受率 α_eff（B=1 时恒等于 α） */
  effectiveAlpha: number;
  /** 链式（B=1）单轮期望产出 Token 数 (1 - α^(K+1)) / (1 - α) */
  chainExpectedTokens: number;
  /** 当前模式（B≥1）单轮期望产出 Token 数 */
  expectedTokens: number;
  /** 仅草稿接受的期望 Token 数（不含 Target 保底的 +1 修正/奖励词） */
  expectedAcceptedDrafts: number;
  /** 当前树状验证的总候选节点数（受 Top-W 剪枝约束） */
  totalTreeNodes: number;
  /** 树状验证带来的额外目标模型并行开销（B=1 时恒为 0） */
  treeOverhead: number;
  /** 单轮总相对耗时 1 + K*c + treeOverhead */
  roundCost: number;
  /** 链式（B=1）端到端挂钟加速比 */
  chainSpeedup: number;
  /** 当前模式端到端挂钟加速比 */
  speedup: number;
  /** 树状分支相对链式带来的净加速增益（%） */
  treeGainVsChainPct: number;
  /** 当前配置是否落入负优化区间（Speedup < 1.0×） */
  isNegativeOptimization: boolean;
  /** 当前 (α, B, c) 下在 K∈[0..8] 内的理论最佳投机深度 K*（0 表示应关闭投机） */
  optimalK: number;
  /** 最佳深度 K* 对应的峰值加速比 */
  optimalSpeedup: number;
  /** 当前 (K, B, c) 下达到盈亏平衡（Speedup=1.0×）所需的最低接受率 α_min */
  breakEvenAlpha: number;
  /** K = 0..8 完整加速比拐点扫描曲线 */
  depthSweep: MtpDepthPoint[];
  /** 供 SVG 渲染的候选 Token 树验证节点与连边 */
  treeNodes: SpecTreeNode[];
  treeEdges: SpecTreeEdge[];
  /** 可视化树实际展示的草稿层级深度 */
  visualTreeDepth: number;
  diagnosticNote: string;
}

export const MTP_PRESETS: MtpPreset[] = [
  {
    id: 'deepseek-v3-mtp',
    label: 'DeepSeek-V3/V4 MTP',
    badge: '链式轻头 B=1',
    description: '原生嵌入 1~3 层轻量 MTP 预测头（c≈0.04），高接受率 α=0.85 下零额外草稿模型实现 2.6× 加速。',
    config: { alpha: 0.85, specDepthK: 3, branchFactorB: 1, draftCostRatioC: 0.04 },
  },
  {
    id: 'eagle2-tree',
    label: 'EAGLE-2 树状投机',
    badge: '动态树 B=3',
    description: '特征层轻量草稿 + 动态 Top-B 树状并行验证，拉高单步等效接受率，突破长链衰减瓶颈。',
    config: { alpha: 0.76, specDepthK: 5, branchFactorB: 3, draftCostRatioC: 0.05 },
  },
  {
    id: 'code-fast-track',
    label: '代码补全甜区',
    badge: '高确定性 α=0.92',
    description: '代码语法/模板高度可预测（α=0.92），深投机 K=6 配合 B=2 树分支释放极高吞吐红利。',
    config: { alpha: 0.92, specDepthK: 6, branchFactorB: 2, draftCostRatioC: 0.04 },
  },
  {
    id: 'negative-opt-trap',
    label: '负优化物理边界',
    badge: 'Speedup < 1× 警示',
    description: '开放式高熵创作（α=0.38）叠加过深 K=7 与重草稿模型（c=0.18），验证算力白费反致减速！',
    config: { alpha: 0.38, specDepthK: 7, branchFactorB: 1, draftCostRatioC: 0.18 },
  },
];

const TREE_BRANCH_COVERAGE_EXPONENT = 0.45;
const MAX_PRUNED_WIDTH_PER_DEPTH = 16;

function clampFloat(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

/** 几何级数期望产出 Token 数：E[tokens] = (1 - α^(K+1)) / (1 - α) */
export function computeChainExpectedTokens(alpha: number, depthK: number): number {
  const k = Math.max(0, Math.round(depthK));
  if (k === 0) return 1;
  if (alpha >= 0.999999) return k + 1;
  if (alpha <= 0) return 1;
  return (1 - Math.pow(alpha, k + 1)) / (1 - alpha);
}

/** 多分支树状覆盖等效单步接受率：B=1 严格退化为 α，B>1 按幂律递减吸收拒绝尾质量 */
export function computeTreeEffectiveAlpha(alpha: number, branchFactorB: number): number {
  const a = clampFloat(alpha, 0.05, 0.995);
  const b = Math.max(1, Math.round(branchFactorB));
  if (b <= 1) return a;
  const eff = 1 - (1 - a) * Math.pow(b, -TREE_BRANCH_COVERAGE_EXPONENT);
  return Math.min(0.992, Math.max(a, eff));
}

/** 估算剪枝后候选树总节点数（EAGLE-2 每层宽度封顶避免显存/算力爆炸） */
export function computePrunedTreeNodeCount(depthK: number, branchFactorB: number): number {
  const k = Math.max(0, Math.round(depthK));
  const b = Math.max(1, Math.round(branchFactorB));
  if (k === 0) return 0;
  if (b === 1) return k;
  let total = 0;
  let width = 1;
  for (let d = 1; d <= k; d += 1) {
    width = Math.min(MAX_PRUNED_WIDTH_PER_DEPTH, width * b);
    total += width;
  }
  return total;
}

/** 计算树状并行验证相比链式的额外相对时延开销（B=1 或 K=0 时严格为 0） */
export function computeTreeVerifyOverhead(depthK: number, branchFactorB: number): number {
  const k = Math.max(0, Math.round(depthK));
  const b = Math.max(1, Math.round(branchFactorB));
  if (k === 0 || b <= 1) return 0;
  const totalNodes = computePrunedTreeNodeCount(k, b);
  const extraNodes = Math.max(0, totalNodes - k);
  // HBM 带宽受限阶段每额外节点 +0.0085；超过 20 个并发验证节点进入计算饱和拐点，边际开销抬升
  const baseOverhead = extraNodes * 0.0085;
  const saturationPenalty = Math.max(0, extraNodes - 20) * 0.0065;
  return baseOverhead + saturationPenalty;
}

const ACCEPTED_SPINE_TOKENS = ['MLA', '将KV', '压缩', '至低秩', '潜空间', '显存降', '93%', '吞吐升'];
const ALT_CANDIDATE_POOL = [
  ['GQA', 'MHA', 'SWA'],
  ['把权重', '缓存池', '显存块'],
  ['映射', '切片', '量化'],
  ['分页表', '张量核', '稀疏阵'],
  ['高维流', '块表内', '前缀树'],
  ['带宽省', '延迟降', '算力升'],
  ['85%', '4.2×', '无损'],
  ['翻倍', '收敛', '稳定'],
];

function buildVerificationTree(
  depthK: number,
  branchFactorB: number,
  effectiveAlpha: number,
  expectedAcceptedDrafts: number,
): { nodes: SpecTreeNode[]; edges: SpecTreeEdge[]; visualDepth: number } {
  const visualDepth = Math.min(6, Math.max(1, depthK));
  const acceptedDraftCount = Math.min(visualDepth, Math.max(0, Math.round(expectedAcceptedDrafts)));

  const svgW = 640;
  const svgH = 276;
  const padL = 56;
  const padR = 56;
  const totalCols = visualDepth + 1; // col 0 = root, cols 1..visualDepth = draft levels (+1 if bonus at end)
  const hasEndBonus = acceptedDraftCount === visualDepth;
  const maxCol = hasEndBonus ? totalCols : visualDepth;
  const colStep = (svgW - padL - padR) / Math.max(1, maxCol);

  const nodes: SpecTreeNode[] = [];
  const edges: SpecTreeEdge[] = [];

  const rootY = svgH / 2;
  nodes.push({
    id: 'root',
    parentId: null,
    depth: 0,
    branchIndex: 0,
    token: 'DeepSeek',
    status: 'root',
    draftProb: 1,
    targetProb: 1,
    x: padL,
    y: rootY,
  });

  // 主脊柱（从 root 逐层向下展开至 visualDepth）
  let parentId = 'root';
  let bonusParentId = 'root';
  let bonusDepth = 1;

  for (let d = 1; d <= visualDepth; d += 1) {
    const colX = padL + d * colStep;
    const isAccepted = d <= acceptedDraftCount;
    const isFirstRejected = d === acceptedDraftCount + 1;
    const spineId = `d${d}-b0`;

    // 决定本层展示的候选节点（当 B > 1 时，在已接受路径上展开 B 个分支）
    const shouldExpandBranches = branchFactorB > 1 && d <= Math.min(visualDepth, acceptedDraftCount + 1);
    const siblingsCount = shouldExpandBranches ? branchFactorB - 1 : 0;

    // 计算当前层的垂直排布：主脊柱居中偏上，备选兄弟分支分布在上下两侧
    const spineY = siblingsCount === 0 ? rootY : rootY - 22;

    const spineProb = Math.max(0.18, Math.min(0.96, effectiveAlpha - (d - 1) * 0.03));
    const spineStatus: SpecTreeNodeStatus = isAccepted
      ? 'accepted'
      : isFirstRejected
      ? 'rejected'
      : 'pruned';

    nodes.push({
      id: spineId,
      parentId,
      depth: d,
      branchIndex: 0,
      token: ACCEPTED_SPINE_TOKENS[(d - 1) % ACCEPTED_SPINE_TOKENS.length],
      status: spineStatus,
      draftProb: spineProb,
      targetProb: isAccepted ? Math.min(0.98, spineProb + 0.05) : Math.max(0.06, spineProb * 0.35),
      x: colX,
      y: spineY,
    });
    edges.push({
      fromId: parentId,
      toId: spineId,
      accepted: isAccepted,
    });

    if (isAccepted) {
      bonusParentId = spineId;
      bonusDepth = d + 1;
    }

    // 渲染树状备选兄弟分支（展示 EAGLE-2 / Tree-MTP 并行验证矩阵里的非胜出候选）
    const altNames = ALT_CANDIDATE_POOL[(d - 1) % ALT_CANDIDATE_POOL.length];
    for (let s = 1; s <= siblingsCount; s += 1) {
      const sibId = `d${d}-b${s}`;
      // 将兄弟分支错落排在主脊柱下方/上方，防止节点重叠
      const offsetY = s === 1 ? 54 : s === 2 ? -68 : 98;
      const sibY = Math.max(30, Math.min(svgH - 28, spineY + offsetY));
      const sibDraftProb = Math.max(0.05, (1 - spineProb) / (siblingsCount + 0.4));
      nodes.push({
        id: sibId,
        parentId,
        depth: d,
        branchIndex: s,
        token: altNames[(s - 1) % altNames.length],
        status: d <= acceptedDraftCount ? 'pruned' : 'rejected',
        draftProb: sibDraftProb,
        targetProb: sibDraftProb * 0.55,
        x: colX,
        y: sibY,
      });
      edges.push({
        fromId: parentId,
        toId: sibId,
        accepted: false,
      });
    }

    parentId = spineId;
  }

  // Target 模型每轮保底产出的 +1 Bonus / 纠偏 Token
  const bonusX = padL + Math.min(maxCol, bonusDepth) * colStep;
  const bonusY = hasEndBonus ? rootY : Math.max(34, rootY - 82);
  const bonusId = 'target-bonus';
  nodes.push({
    id: bonusId,
    parentId: bonusParentId,
    depth: bonusDepth,
    branchIndex: 99,
    token: hasEndBonus ? '+1 奖励词' : '+1 纠偏词',
    status: 'bonus',
    draftProb: 0,
    targetProb: 1,
    x: Math.min(svgW - 44, bonusX),
    y: bonusY,
  });
  edges.push({
    fromId: bonusParentId,
    toId: bonusId,
    accepted: true,
  });

  return { nodes, edges, visualDepth };
}

function solveBreakEvenAlpha(depthK: number, branchFactorB: number, draftCostRatioC: number): number {
  const overhead = computeTreeVerifyOverhead(depthK, branchFactorB);
  const roundCost = 1 + depthK * draftCostRatioC + overhead;
  // 需满足 E[tokens](effAlpha, K) >= roundCost
  if (depthK + 1 < roundCost) return 1; // 即使 α=1 也无法回本
  let lo = 0.01;
  let hi = 0.999;
  for (let iter = 0; iter < 36; iter += 1) {
    const mid = (lo + hi) / 2;
    const eff = computeTreeEffectiveAlpha(mid, branchFactorB);
    const expTok = computeChainExpectedTokens(eff, depthK);
    if (expTok >= roundCost) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  return hi;
}

export function simulateMtpSpeculative(rawInput: MtpSpecInput): MtpSpecResult {
  const alpha = clampFloat(rawInput.alpha, 0.3, 0.95);
  const specDepthK = clampInt(rawInput.specDepthK, 1, 8);
  const branchFactorB = clampInt(rawInput.branchFactorB, 1, 4);
  const draftCostRatioC = clampFloat(rawInput.draftCostRatioC, 0.01, 0.25);

  const normalizedInput: MtpSpecInput = {
    alpha,
    specDepthK,
    branchFactorB,
    draftCostRatioC,
  };

  const effectiveAlpha = computeTreeEffectiveAlpha(alpha, branchFactorB);

  const depthSweep: MtpDepthPoint[] = [];
  let optimalK = 0;
  let optimalSpeedup = 1.0;

  for (let k = 0; k <= 8; k += 1) {
    const chainExpectedTokens = computeChainExpectedTokens(alpha, k);
    const chainRoundCost = 1 + k * draftCostRatioC;
    const chainSpeedup = chainExpectedTokens / chainRoundCost;

    const treeExpectedTokens = computeChainExpectedTokens(effectiveAlpha, k);
    const treeCandidateNodes = computePrunedTreeNodeCount(k, branchFactorB);
    const treeOverhead = computeTreeVerifyOverhead(k, branchFactorB);
    const treeRoundCost = 1 + k * draftCostRatioC + treeOverhead;
    const treeSpeedup = treeExpectedTokens / treeRoundCost;

    if (treeSpeedup > optimalSpeedup + 1e-9) {
      optimalSpeedup = treeSpeedup;
      optimalK = k;
    }

    depthSweep.push({
      k,
      chainExpectedTokens,
      chainRoundCost,
      chainSpeedup,
      treeExpectedTokens,
      treeCandidateNodes,
      treeOverhead,
      treeRoundCost,
      treeSpeedup,
      isNegativeOpt: k > 0 && treeSpeedup < 1.0,
    });
  }

  const currentPoint = depthSweep[specDepthK];
  const expectedTokens = currentPoint.treeExpectedTokens;
  const expectedAcceptedDrafts = Math.max(0, expectedTokens - 1);
  const chainExpectedTokens = currentPoint.chainExpectedTokens;
  const chainSpeedup = currentPoint.chainSpeedup;
  const speedup = currentPoint.treeSpeedup;
  const treeGainVsChainPct =
    chainSpeedup > 0 ? ((speedup - chainSpeedup) / chainSpeedup) * 100 : 0;
  const isNegativeOptimization = speedup < 1.0;
  const breakEvenAlpha = solveBreakEvenAlpha(specDepthK, branchFactorB, draftCostRatioC);

  const { nodes: treeNodes, edges: treeEdges, visualDepth } = buildVerificationTree(
    specDepthK,
    branchFactorB,
    effectiveAlpha,
    expectedAcceptedDrafts,
  );

  const diagnosticNote = isNegativeOptimization
    ? `⚠ 负优化预警：当前 Speedup = ${speedup.toFixed(2)}× < 1.00×（反而比纯自回归更慢）！单轮验证开销 ${currentPoint.treeRoundCost.toFixed(2)} 超过期望产出 ${expectedTokens.toFixed(2)} tok；需将 α 提升至 ≥ ${(breakEvenAlpha * 100).toFixed(1)}% 或缩短投机深度至 K*=${optimalK}。`
    : specDepthK > optimalK && optimalK > 0
    ? `当前 K=${specDepthK} 已越过边际收益拐点 K*=${optimalK}（峰值 ${optimalSpeedup.toFixed(2)}× vs 当前 ${speedup.toFixed(2)}×），继续加深投机链只会空耗草稿与树验证开销。`
    : branchFactorB > 1 && treeGainVsChainPct > 0
    ? `树状分支 B=${branchFactorB} 将等效接受率从 ${(alpha * 100).toFixed(0)}% 抬升至 ${(effectiveAlpha * 100).toFixed(1)}%，净加速比 ${speedup.toFixed(2)}×（较链式 ${chainSpeedup.toFixed(2)}× 再提速 +${treeGainVsChainPct.toFixed(1)}%），最佳拐点 K*=${optimalK}。`
    : `当前链式投机 K=${specDepthK} 处于健康加速区（${speedup.toFixed(2)}×），每轮主模型前向期望产出 ${expectedTokens.toFixed(2)} tok，理论峰值深度 K*=${optimalK}（${optimalSpeedup.toFixed(2)}×）。`;

  return {
    input: normalizedInput,
    effectiveAlpha,
    chainExpectedTokens,
    expectedTokens,
    expectedAcceptedDrafts,
    totalTreeNodes: currentPoint.treeCandidateNodes,
    treeOverhead: currentPoint.treeOverhead,
    roundCost: currentPoint.treeRoundCost,
    chainSpeedup,
    speedup,
    treeGainVsChainPct,
    isNegativeOptimization,
    optimalK,
    optimalSpeedup,
    breakEvenAlpha,
    depthSweep,
    treeNodes,
    treeEdges,
    visualTreeDepth: visualDepth,
    diagnosticNote,
  };
}

// ============================================================================
// Wave 15 诊断报告附录 & 小魄罗追问 Prompt 构造器
// ============================================================================

export function buildKvMtpReportAppendix(
  paged: PagedKvSimResult,
  mtp: MtpSpecResult,
): string {
  const c = paged.strategies.contiguous;
  const p = paged.strategies.paged;
  const r = paged.strategies.radix;
  return [
    '',
    '## 7. PagedAttention 与 RadixAttention 前缀共享物理块仿真',
    `- 参数：Block=${paged.input.blockSize} tok · MaxSeq=${paged.input.maxSeqLen} · SharedPrefix=${paged.input.sharedPrefixTokens} tok · 并发请求=${paged.input.requests.length} 路`,
    `- 连续预分配：${c.allocatedBlocks} 块（有效利用率 ${c.effectiveUtilizationPct.toFixed(1)}%，外部预留浪费 ${c.externalWasteRatePct.toFixed(1)}%）`,
    `- vLLM PagedAttention：${p.allocatedBlocks} 块（较连续省 ${p.savingsVsContiguousPct.toFixed(1)}%，页尾内部碎片 ${p.internalFragRatePct.toFixed(1)}%）`,
    `- SGLang RadixAttention：${r.allocatedBlocks} 块（${paged.sharedFullPrefixBlocks} 共享块 RefCount=${paged.sharedUserCount}，较连续省 ${r.savingsVsContiguousPct.toFixed(1)}%，逻辑放大 ${r.logicalAmplificationRatio.toFixed(2)}×）`,
    '',
    '## 8. DeepSeek MTP 与 EAGLE 树状投机解码加速比',
    `- 参数：α=${mtp.input.alpha.toFixed(2)}（等效 α_eff=${mtp.effectiveAlpha.toFixed(3)}）· 投机深度 K=${mtp.input.specDepthK} · 树宽 B=${mtp.input.branchFactorB} · 草稿开销 c=${mtp.input.draftCostRatioC.toFixed(2)}`,
    `- 期望单轮产出：${mtp.expectedTokens.toFixed(2)} tokens/round（链式对照 ${mtp.chainExpectedTokens.toFixed(2)}）`,
    `- 端到端挂钟加速比：${mtp.speedup.toFixed(2)}×（单轮耗时 ${mtp.roundCost.toFixed(2)}，树开销 ${mtp.treeOverhead.toFixed(3)}，最佳深度 K*=${mtp.optimalK} → ${mtp.optimalSpeedup.toFixed(2)}×）`,
    `- 状态：${mtp.isNegativeOptimization ? '⚠ 负优化区间（低于 1.00×）' : '健康加速区间'}（盈亏平衡阈值 α_min=${(mtp.breakEvenAlpha * 100).toFixed(1)}%）`,
  ].join('\n');
}

export function buildKvMtpPoroPrompt(
  lens: 'paged-kv' | 'mtp-tree',
  paged: PagedKvSimResult,
  mtp: MtpSpecResult,
): string {
  if (lens === 'paged-kv') {
    const c = paged.strategies.contiguous;
    const p = paged.strategies.paged;
    const r = paged.strategies.radix;
    return [
      '请结合《大模型内部机制显微镜 · 透镜 7（PagedAttention & RadixAttention 物理块）》的实测参数，从第一性原理为我拆解：',
      `- 物理块大小 Block=${paged.input.blockSize} tok，MaxSeqLen=${paged.input.maxSeqLen}，${paged.input.requests.length} 路并发（${paged.sharedUserCount} 路共享 ${paged.input.sharedPrefixTokens} tok 前缀）；`,
      `- 连续预分配占 ${c.allocatedBlocks} 块（浪费 ${c.externalWasteRatePct.toFixed(1)}%），vLLM PagedAttention 占 ${p.allocatedBlocks} 块（内部碎片 ${p.internalFragRatePct.toFixed(1)}%），SGLang RadixAttention 仅占 ${r.allocatedBlocks} 块（${paged.sharedFullPrefixBlocks} 个前缀块 RefCount=${paged.sharedUserCount}，总省 ${r.savingsVsContiguousPct.toFixed(1)}%）。`,
      '1. 为什么 Copy-on-Write（写时复制）下无法共享未对齐的半块前缀，Block=8/16/32 在碎片率与 FlashAttention/PagedAttention 访存带宽之间如何权衡？',
      '2. 结合站内深文 /articles/136（DeepSeek MLA 低秩 KV 压缩）与 /hotspots/1370（FWEM 快权重），MLA 与 PagedAttention/RadixAttention 叠加时为何能同时突破显存容量与前缀复用瓶颈？',
    ].join('\n');
  }

  return [
    '请结合《大模型内部机制显微镜 · 透镜 8（DeepSeek MTP & EAGLE 树状投机解码）》的实测参数，从数学与系统瓶颈为我拆解：',
    `- 单步接受率 α=${mtp.input.alpha.toFixed(2)}，树宽 B=${mtp.input.branchFactorB}（等效 α_eff=${mtp.effectiveAlpha.toFixed(3)}），投机深度 K=${mtp.input.specDepthK}，草稿单步相对开销 c=${mtp.input.draftCostRatioC.toFixed(2)}；`,
    `- 每轮期望产出 ${mtp.expectedTokens.toFixed(2)} tokens，端到端加速比 ${mtp.speedup.toFixed(2)}×（链式对照 ${mtp.chainSpeedup.toFixed(2)}×，理论最佳深度 K*=${mtp.optimalK} → ${mtp.optimalSpeedup.toFixed(2)}×，盈亏平衡 α_min=${(mtp.breakEvenAlpha * 100).toFixed(1)}%）。`,
    '1. 为什么 Decode 阶段是 Memory-Bandwidth Bound，使得主模型并行验证整棵候选 Token 树几乎不按节点数线性增时，但 K 或 B 过大仍会出现负优化拐点？',
    '2. 结合站内深文 /articles/136 与 /articles/139，DeepSeek-V3/V4 将 MTP 模块直接融入主干训练并复用共享 Embedding/LM Head，相比独立草稿模型和 EAGLE-2 有何工程取舍？',
  ].join('\n');
}
