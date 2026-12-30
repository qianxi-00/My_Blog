import React, { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Binary,
  BookOpen,
  Bot,
  Check,
  Copy,
  Cpu,
  Database,
  Filter,
  Flame,
  GitBranch,
  Grid3X3,
  Layers,
  Microscope,
  RotateCcw,
  Sliders,
  Sparkles,
  Type,
  Waves,
} from 'lucide-react';
import { useToast } from '../components/Toast';
import { copyToClipboard } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_TABS, useMotion } from '../components/motion';
import {
  ATTENTION_MASK_MODES,
  AttentionMaskAnalysis,
  AttentionMaskInput,
  AttentionMaskMode,
  BPE_MODEL_PROFILES,
  BPE_PRESETS,
  BpeAnalysisResult,
  BpeModelId,
  BpePresetId,
  BpeToken,
  FloatFormatId,
  FloatQuantStatus,
  FormatDissection,
  INSPECTOR_ARTICLE_CITATIONS,
  MLA_PRESETS,
  MlaCompareInput,
  MlaCompressionAnalysis,
  MlaPresetId,
  MoeSimInput,
  MoeSimResult,
  MoeStrategySummary,
  NF4_QUANT_TABLE,
  PRECISION_PRESETS,
  PrecisionAnalysisResult,
  RopeAnalysisResult,
  RopeInput,
  RopeStrategy,
  SAMPLING_PRESETS,
  SamplingAnalysisResult,
  SamplingInput,
  SamplingPresetId,
  TokenFilterStatus,
  analyzeAttentionMask,
  analyzeBpeText,
  analyzeMlaCompression,
  analyzePrecisionFormats,
  analyzeRopeSpectrum,
  analyzeSamplingDistribution,
  buildInspectorPoroPrompt,
  buildInspectorReportMarkdown,
  flipFormatBit,
  simulateMoeRouting,
} from '../utils/inspectorMath';
import {
  InspectorLensId,
  KV_BLOCK_SIZES,
  KV_MAX_SEQ_OPTIONS,
  KvBlockSize,
  MTP_PRESETS,
  MtpSpecInput,
  MtpSpecResult,
  PAGED_KV_PRESETS,
  PagedKvSimInput,
  PagedKvSimResult,
  PhysicalKvBlock,
  SpecTreeNode,
  buildKvMtpPoroPrompt,
  buildKvMtpReportAppendix,
  normalizeInspectorLens,
  simulateMtpSpeculative,
  simulatePagedKvCache,
} from '../utils/kvAndMtpSim';

// ============================================================================
// 常量与样式映射
// ============================================================================

type BpeViewMode = 'chars' | 'ids' | 'bytes';

const TOKEN_RAINBOW_STYLES = [
  'bg-sky-100/90 text-sky-900 border-sky-300/80 dark:bg-sky-950/75 dark:text-sky-200 dark:border-sky-800/80',
  'bg-emerald-100/90 text-emerald-900 border-emerald-300/80 dark:bg-emerald-950/75 dark:text-emerald-200 dark:border-emerald-800/80',
  'bg-amber-100/90 text-amber-900 border-amber-300/80 dark:bg-amber-950/75 dark:text-amber-200 dark:border-amber-800/80',
  'bg-violet-100/90 text-violet-900 border-violet-300/80 dark:bg-violet-950/75 dark:text-violet-200 dark:border-violet-800/80',
  'bg-rose-100/90 text-rose-900 border-rose-300/80 dark:bg-rose-950/75 dark:text-rose-200 dark:border-rose-800/80',
  'bg-cyan-100/90 text-cyan-900 border-cyan-300/80 dark:bg-cyan-950/75 dark:text-cyan-200 dark:border-cyan-800/80',
  'bg-fuchsia-100/90 text-fuchsia-900 border-fuchsia-300/80 dark:bg-fuchsia-950/75 dark:text-fuchsia-200 dark:border-fuchsia-800/80',
  'bg-lime-100/90 text-lime-900 border-lime-300/80 dark:bg-lime-950/75 dark:text-lime-200 dark:border-lime-800/80',
];

const LENS_TABS: Array<{
  id: InspectorLensId;
  badge: string;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'bpe',
    badge: '透镜 1',
    label: 'BPE 分词与 Token 税',
    subtitle: '中英代码切分 · Bytes/Token · 1M 调用成本',
  },
  {
    id: 'rope',
    badge: '透镜 2',
    label: 'RoPE / YaRN 旋转频谱',
    subtitle: '4K→1M 波长谱 · 长距离内积衰减包络',
  },
  {
    id: 'moe',
    badge: '透镜 3',
    label: 'DeepSeek 无损 MoE 热力图',
    subtitle: '动态偏置 b_i 均衡 vs 路由坍缩 · CV 曲线',
  },
  {
    id: 'sampling',
    badge: '透镜 4',
    label: 'Logits 采样截断分布仪',
    subtitle: 'Temp × Top-K × Top-P × Min-P · 香农熵',
  },
  {
    id: 'attention',
    badge: '透镜 5',
    label: '注意力掩码与 MLA 潜空间',
    subtitle: 'Causal / SWA / Sink / Prefix-LM · MHA vs GQA vs MLA',
  },
  {
    id: 'precision',
    badge: '透镜 6',
    label: 'FP8 / BF16 / NF4 位级解剖仪',
    subtitle: '点击翻转 0/1 位 · E4M3 vs E5M2 上下溢与误差对比',
  },
  {
    id: 'paged-kv',
    badge: '透镜 7',
    label: '🧱 PagedAttention 与前缀共享物理块',
    subtitle: '连续预分配 vs vLLM 分页 vs RadixAttention RefCount',
  },
  {
    id: 'mtp-tree',
    badge: '透镜 8',
    label: '🌲 MTP / EAGLE 树状投机解码',
    subtitle: '接受率 α × 深度 K × 树宽 B · 拐点 K* 与负优化边界',
  },
];

const NF4_SCALE_PRESETS = [
  { value: 1, label: '±1.0 (标准 N(0,1))' },
  { value: 4, label: '±4.0 (权重块)' },
  { value: 64, label: '±64' },
  { value: 512, label: '±512 (E4M3 量级)' },
  { value: 65536, label: '±65536 (FP16 量级)' },
];

function formatDecodedNumber(val: number): string {
  if (Number.isNaN(val)) return 'NaN';
  if (val === Number.POSITIVE_INFINITY) return '+Inf';
  if (val === Number.NEGATIVE_INFINITY) return '-Inf';
  if (Object.is(val, -0)) return '-0';
  if (val === 0) return '0';
  const abs = Math.abs(val);
  if (abs >= 1e6 || abs < 1e-3) {
    return val.toExponential(4);
  }
  if (Number.isInteger(val)) return String(val);
  return Number(val.toPrecision(7)).toString();
}

function formatInputFromNumber(val: number): string {
  if (Number.isNaN(val)) return 'NaN';
  if (!Number.isFinite(val)) return val > 0 ? 'Infinity' : '-Infinity';
  if (val === 0) return Object.is(val, -0) ? '-0' : '0';
  const abs = Math.abs(val);
  if (abs >= 1e7 || abs < 1e-4) return val.toExponential(5);
  return Number(val.toPrecision(8)).toString();
}

function quantStatusBadge(status: FloatQuantStatus): { label: string; className: string } {
  if (status === 'overflow') {
    return {
      label: '上溢告警 Inf/饱和',
      className: 'bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300/70 dark:border-rose-800',
    };
  }
  if (status === 'underflow') {
    return {
      label: '下溢归零 0',
      className: 'bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300/70 dark:border-rose-800',
    };
  }
  if (status === 'subnormal') {
    return {
      label: '次正规 Subnormal',
      className: 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300/70 dark:border-amber-800',
    };
  }
  if (status === 'nan') {
    return {
      label: '非数值 NaN',
      className: 'bg-fuchsia-100 text-fuchsia-800 dark:bg-fuchsia-950/80 dark:text-fuchsia-300 border border-fuchsia-300/70 dark:border-fuchsia-800',
    };
  }
  if (status === 'zero') {
    return {
      label: '精确零值',
      className: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    };
  }
  return {
    label: '正规 Normal',
    className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300/70 dark:border-emerald-800',
  };
}

const CONTEXT_STEPS = [4096, 16384, 32768, 65536, 131072, 262144, 1048576];
const BASE_THETA_PRESETS = [
  { value: 10_000, label: '10K (Llama-2)' },
  { value: 500_000, label: '500K (Llama-4)' },
  { value: 1_000_000, label: '1M (Qwen/DS)' },
];

const ROPE_STRATEGY_OPTIONS: Array<{
  id: RopeStrategy;
  label: string;
  desc: string;
}> = [
  { id: 'none', label: '原始外推 (None)', desc: '不缩放频率，超出训练窗后低频相位越界崩溃' },
  { id: 'linear-pi', label: 'Linear PI', desc: '全维度统一 ÷ s，保住低频但压扁高频局部注意力' },
  { id: 'ntk-aware', label: 'NTK-Aware', desc: '抬高基频 θ₀，保留高频同时拉伸低频波长' },
  { id: 'yarn', label: 'YaRN 分段温度缩放', desc: '按旋转圈数 γ(r) 分段插值 + √(1/t) 温度补偿' },
];

const SAMPLING_RECIPES: Array<{
  id: string;
  label: string;
  temperature: number;
  topK: number;
  topP: number;
  minP: number;
}> = [
  { id: 'greedy', label: '极低温度精确', temperature: 0.15, topK: 4, topP: 0.85, minP: 0.05 },
  { id: 'deepseek', label: 'DeepSeek 平衡', temperature: 0.7, topK: 10, topP: 0.9, minP: 0.05 },
  { id: 'minp-guard', label: '高温 Min-P 护栏', temperature: 1.45, topK: 12, topP: 0.98, minP: 0.12 },
  { id: 'unfiltered', label: '高温无截断（易幻觉）', temperature: 1.65, topK: 12, topP: 1.0, minP: 0.0 },
];

function formatContextLabel(tokens: number): string {
  if (tokens >= 1_048_576) return '1M';
  return `${Math.round(tokens / 1024)}K`;
}

function formatUsdCost(usd: number): string {
  if (usd >= 1000) return `$${usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  if (usd >= 10) return `$${usd.toFixed(1)}`;
  return `$${usd.toFixed(2)}`;
}

function formatWavelength(wl: number): string {
  if (wl >= 1_000_000) return `${(wl / 1_000_000).toFixed(2)}M`;
  if (wl >= 1_000) return `${(wl / 1_000).toFixed(1)}K`;
  return wl.toFixed(1);
}

function moeLoadColor(loadRatio: number): { bg: string; text: string; border: string } {
  if (loadRatio < 0.25) {
    return {
      bg: 'bg-slate-200/80 dark:bg-slate-800/90',
      text: 'text-slate-500 dark:text-slate-400',
      border: 'border-slate-300/70 dark:border-slate-700',
    };
  }
  if (loadRatio < 0.72) {
    return {
      bg: 'bg-sky-100/90 dark:bg-sky-950/75',
      text: 'text-sky-800 dark:text-sky-200',
      border: 'border-sky-300/70 dark:border-sky-800',
    };
  }
  if (loadRatio <= 1.28) {
    return {
      bg: 'bg-emerald-100/95 dark:bg-emerald-950/80',
      text: 'text-emerald-900 dark:text-emerald-200',
      border: 'border-emerald-300/80 dark:border-emerald-800',
    };
  }
  if (loadRatio <= 1.75) {
    return {
      bg: 'bg-amber-200/90 dark:bg-amber-950/85',
      text: 'text-amber-900 dark:text-amber-200',
      border: 'border-amber-400/80 dark:border-amber-800',
    };
  }
  return {
    bg: 'bg-rose-500/90 dark:bg-rose-600/90',
    text: 'text-white',
    border: 'border-rose-600 dark:border-rose-500',
  };
}

function filterStatusMeta(status: TokenFilterStatus): { label: string; badgeClass: string } {
  if (status === 'kept') {
    return {
      label: '保留采样',
      badgeClass: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300',
    };
  }
  if (status === 'filtered-topk') {
    return {
      label: 'Top-K 剔除',
      badgeClass: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
    };
  }
  if (status === 'filtered-topp') {
    return {
      label: 'Top-P 截断',
      badgeClass: 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300',
    };
  }
  return {
    label: 'Min-P 斩杀',
    badgeClass: 'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300',
  };
}

// ============================================================================
// 原生 SVG 1：1M 调用量输入成本横向对比条形图
// ============================================================================

const BpeCostComparisonSvg: React.FC<{
  analysis: BpeAnalysisResult;
  activeModelId: BpeModelId;
  onSelectModel: (id: BpeModelId) => void;
}> = ({ analysis, activeModelId, onSelectModel }) => {
  const rows = analysis.modelComparisons;
  const maxCost = Math.max(1, ...rows.map((r) => r.costPer1MCallsUsd));
  const svgW = 540;
  const rowH = 38;
  const padL = 148;
  const padR = 92;
  const padT = 10;
  const svgH = padT + rows.length * rowH + 8;
  const plotW = svgW - padL - padR;

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="主流模型 1M 调用量输入成本对比柱状图"
    >
      {rows.map((r, idx) => {
        const y = padT + idx * rowH;
        const barW = Math.max(6, (r.costPer1MCallsUsd / maxCost) * plotW);
        const isActive = r.modelId === activeModelId;
        return (
          <g
            key={r.modelId}
            onClick={() => onSelectModel(r.modelId)}
            className="cursor-pointer"
          >
            <text
              x={padL - 10}
              y={y + 20}
              textAnchor="end"
              className={`text-[11px] font-semibold ${
                isActive ? 'fill-primary-600 dark:fill-primary-400' : 'fill-slate-700 dark:fill-slate-300'
              }`}
            >
              {r.name}
            </text>
            <rect
              x={padL}
              y={y + 6}
              width={plotW}
              height={22}
              rx={6}
              className="fill-slate-100 dark:fill-slate-800/80"
            />
            <rect
              x={padL}
              y={y + 6}
              width={barW}
              height={22}
              rx={6}
              fill={r.accentColor}
              fillOpacity={isActive ? 0.95 : 0.68}
            >
              <title>{`${r.name}: ${r.tokenCount} tokens · 1M 调用 $${r.costPer1MCallsUsd.toFixed(2)}`}</title>
            </rect>
            <text
              x={padL + barW + 8}
              y={y + 20}
              className="text-[11px] font-mono font-bold fill-slate-800 dark:fill-slate-100"
            >
              {formatUsdCost(r.costPer1MCallsUsd)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// 原生 SVG 2A：RoPE 各维度旋转波长谱（log10 λ'_j）
// ============================================================================

const RopeWavelengthSvg: React.FC<{
  result: RopeAnalysisResult;
  trainLength: number;
  contextLength: number;
}> = ({ result, trainLength, contextLength }) => {
  const dims = result.dimensions;
  const svgW = 640;
  const svgH = 248;
  const padL = 54;
  const padR = 18;
  const padT = 22;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const allLogs = dims.flatMap((d) => [
    Math.log10(Math.max(1, d.wavelengthNone)),
    Math.log10(Math.max(1, d.wavelengthLinearPi)),
    Math.log10(Math.max(1, d.wavelengthNtk)),
    Math.log10(Math.max(1, d.wavelengthYarn)),
  ]);
  const minLog = 0.5;
  const maxLog = Math.max(6.5, Math.ceil(Math.max(...allLogs, Math.log10(contextLength * 2))));

  const toX = (j: number) => padL + (j / Math.max(1, dims.length - 1)) * plotW;
  const toY = (logVal: number) =>
    padT + plotH - ((Math.max(minLog, Math.min(maxLog, logVal)) - minLog) / (maxLog - minLog)) * plotH;

  const buildPath = (getter: (d: RopeAnalysisResult['dimensions'][number]) => number) =>
    dims
      .map((d, idx) => `${idx === 0 ? 'M' : 'L'} ${toX(d.pairIndex).toFixed(1)} ${toY(Math.log10(Math.max(1, getter(d)))).toFixed(1)}`)
      .join(' ');

  const highEndX = toX(Math.max(0, result.yarnZones.highFreqPreservedCount - 1));
  const transEndX = toX(
    Math.max(0, result.yarnZones.highFreqPreservedCount + result.yarnZones.transitionCount - 1),
  );
  const trainY = toY(Math.log10(trainLength));
  const targetY = toY(Math.log10(contextLength));

  const yTicks = [1, 2, 3, 4, 5, 6, 7].filter((v) => v <= maxLog);

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label={`RoPE 旋转位置编码波长谱，当前策略 ${result.strategy}，目标上下文 ${formatContextLabel(contextLength)}`}
    >
      {/* YaRN 分段区域背景阴影 */}
      <rect
        x={padL}
        y={padT}
        width={Math.max(0, highEndX - padL)}
        height={plotH}
        className="fill-emerald-500/8 dark:fill-emerald-400/10"
      />
      <rect
        x={highEndX}
        y={padT}
        width={Math.max(0, transEndX - highEndX)}
        height={plotH}
        className="fill-amber-500/8 dark:fill-amber-400/10"
      />
      <rect
        x={transEndX}
        y={padT}
        width={Math.max(0, padL + plotW - transEndX)}
        height={plotH}
        className="fill-sky-500/8 dark:fill-sky-400/10"
      />

      {/* 水平网格 */}
      {yTicks.map((lv) => {
        const y = toY(lv);
        return (
          <g key={lv}>
            <line
              x1={padL}
              y1={y}
              x2={padL + plotW}
              y2={y}
              className="stroke-slate-200 dark:stroke-slate-800"
              strokeDasharray="2 3"
            />
            <text
              x={padL - 8}
              y={y + 3}
              textAnchor="end"
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              10^{lv}
            </text>
          </g>
        );
      })}

      {/* 训练窗口 L_0 与目标上下文 L 水平参考线 */}
      <line
        x1={padL}
        y1={trainY}
        x2={padL + plotW}
        y2={trainY}
        stroke="#64748b"
        strokeWidth={1.2}
        strokeDasharray="4 3"
      />
      <text
        x={padL + 6}
        y={trainY - 4}
        className="text-[10px] font-mono fill-slate-600 dark:fill-slate-300"
      >
        训练窗 L₀={formatContextLabel(trainLength)}
      </text>

      {contextLength > trainLength && (
        <>
          <line
            x1={padL}
            y1={targetY}
            x2={padL + plotW}
            y2={targetY}
            stroke="#e11d48"
            strokeWidth={1.2}
            strokeDasharray="4 3"
          />
          <text
            x={padL + plotW - 6}
            y={targetY - 4}
            textAnchor="end"
            className="text-[10px] font-mono font-semibold fill-rose-600 dark:fill-rose-400"
          >
            目标窗 L={formatContextLabel(contextLength)}
          </text>
        </>
      )}

      {/* 四条策略波长曲线 */}
      <path
        d={buildPath((d) => d.wavelengthNone)}
        fill="none"
        stroke="#94a3b8"
        strokeWidth={result.strategy === 'none' ? 2.8 : 1.4}
        strokeDasharray={result.strategy === 'none' ? undefined : '4 3'}
      />
      <path
        d={buildPath((d) => d.wavelengthLinearPi)}
        fill="none"
        stroke="#f59e0b"
        strokeWidth={result.strategy === 'linear-pi' ? 2.8 : 1.5}
        strokeOpacity={result.strategy === 'linear-pi' ? 1 : 0.65}
      />
      <path
        d={buildPath((d) => d.wavelengthNtk)}
        fill="none"
        stroke="#7c3aed"
        strokeWidth={result.strategy === 'ntk-aware' ? 2.8 : 1.5}
        strokeOpacity={result.strategy === 'ntk-aware' ? 1 : 0.65}
      />
      <path
        d={buildPath((d) => d.wavelengthYarn)}
        fill="none"
        stroke="#10b981"
        strokeWidth={result.strategy === 'yarn' ? 3 : 1.7}
        strokeOpacity={result.strategy === 'yarn' ? 1 : 0.75}
      />

      {/* 顶部区域标注 */}
      <text x={padL + 6} y={14} className="text-[10px] font-semibold fill-emerald-700 dark:fill-emerald-400">
        高频保真区 (γ=1)
      </text>
      <text
        x={padL + plotW - 6}
        y={14}
        textAnchor="end"
        className="text-[10px] font-semibold fill-sky-700 dark:fill-sky-400"
      >
        低频插值区 (γ=0)
      </text>

      {/* X 轴标签 */}
      <text
        x={padL}
        y={svgH - 10}
        className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
      >
        j=0 (最高频)
      </text>
      <text
        x={padL + plotW / 2}
        y={svgH - 10}
        textAnchor="middle"
        className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
      >
        旋转维度对索引 j ∈ [0, {result.pairCount - 1}]
      </text>
      <text
        x={padL + plotW}
        y={svgH - 10}
        textAnchor="end"
        className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
      >
        j={result.pairCount - 1} (最低频)
      </text>
    </svg>
  );
};

// ============================================================================
// 原生 SVG 2B：长距离相对位置内积衰减包络 R(Δm)
// ============================================================================

const RopeDecayEnvelopeSvg: React.FC<{
  result: RopeAnalysisResult;
  trainLength: number;
  contextLength: number;
}> = ({ result, trainLength, contextLength }) => {
  const pts = result.decayCurve;
  const svgW = 640;
  const svgH = 236;
  const padL = 48;
  const padR = 18;
  const padT = 20;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxLogDist = Math.log10(Math.max(10, contextLength));
  const toX = (dist: number) => {
    if (dist <= 0) return padL;
    return padL + (Math.log10(Math.max(1, dist)) / maxLogDist) * plotW;
  };
  const toY = (val: number) => padT + plotH - Math.max(0, Math.min(1, val)) * plotH;

  const lineOf = (getter: (p: RopeAnalysisResult['decayCurve'][number]) => number) =>
    pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.distance).toFixed(1)} ${toY(getter(p)).toFixed(1)}`)
      .join(' ');

  const trainX = toX(trainLength);

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="RoPE 长距离相对位置内积衰减包络图"
    >
      {/* 外推崩溃警示区（Δm > L_0） */}
      {contextLength > trainLength && (
        <rect
          x={trainX}
          y={padT}
          width={Math.max(0, padL + plotW - trainX)}
          height={plotH}
          className="fill-rose-500/8 dark:fill-rose-500/12"
        />
      )}

      {/* Y 轴网格 */}
      {[0, 0.25, 0.5, 0.75, 1.0].map((v) => {
        const y = toY(v);
        return (
          <g key={v}>
            <line
              x1={padL}
              y1={y}
              x2={padL + plotW}
              y2={y}
              className="stroke-slate-200 dark:stroke-slate-800"
              strokeDasharray="2 3"
            />
            <text
              x={padL - 8}
              y={y + 3}
              textAnchor="end"
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {v.toFixed(2)}
            </text>
          </g>
        );
      })}

      {/* 训练窗口边界竖线 */}
      {contextLength > trainLength && (
        <>
          <line
            x1={trainX}
            y1={padT}
            x2={trainX}
            y2={padT + plotH}
            stroke="#e11d48"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
          <text
            x={Math.min(padL + plotW - 4, trainX + 6)}
            y={padT + 12}
            className="text-[10px] font-mono font-semibold fill-rose-600 dark:fill-rose-400"
          >
            外推边界 L₀={formatContextLabel(trainLength)} →
          </text>
        </>
      )}

      {/* 对比参考线：None（红虚线）、Linear PI（琥珀）、YaRN（翠绿）及当前选中高亮线 */}
      <path
        d={lineOf((p) => p.noneEnvelope)}
        fill="none"
        stroke="#e11d48"
        strokeWidth={result.strategy === 'none' ? 2.8 : 1.5}
        strokeDasharray={result.strategy === 'none' ? undefined : '4 3'}
      />
      <path
        d={lineOf((p) => p.linearPiEnvelope)}
        fill="none"
        stroke="#f59e0b"
        strokeWidth={result.strategy === 'linear-pi' ? 2.8 : 1.4}
        strokeOpacity={result.strategy === 'linear-pi' ? 1 : 0.65}
      />
      <path
        d={lineOf((p) => p.yarnEnvelope)}
        fill="none"
        stroke="#10b981"
        strokeWidth={result.strategy === 'yarn' ? 2.8 : 1.6}
        strokeOpacity={result.strategy === 'yarn' ? 1 : 0.7}
      />
      {result.strategy === 'ntk-aware' && (
        <path
          d={lineOf((p) => p.activeEnvelope)}
          fill="none"
          stroke="#7c3aed"
          strokeWidth={2.8}
        />
      )}

      {/* 对数距离刻度 */}
      {[1, 16, 256, 4096, 32768, 131072, 1048576]
        .filter((d) => d <= contextLength)
        .map((d) => {
          const x = toX(d);
          return (
            <text
              key={d}
              x={x}
              y={svgH - 10}
              textAnchor="middle"
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {d >= 1024 ? formatContextLabel(d) : String(d)}
            </text>
          );
        })}
    </svg>
  );
};

// ============================================================================
// 原生 SVG 3：MoE 变异系数 CV 收敛曲线（三策略对比）
// ============================================================================

const MoeCvConvergenceSvg: React.FC<{ result: MoeSimResult }> = ({ result }) => {
  const un = result.strategies.unconstrained;
  const aux = result.strategies['aux-loss'];
  const ds = result.strategies['aux-free'];

  const svgW = 660;
  const svgH = 220;
  const padL = 48;
  const padR = 20;
  const padT = 20;
  const padB = 32;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxCv = Math.max(
    0.5,
    ...un.cvHistory,
    ...aux.cvHistory,
    ...ds.cvHistory,
  ) * 1.1;

  const toX = (stepIdx: number) =>
    padL + (stepIdx / Math.max(1, result.steps - 1)) * plotW;
  const toY = (cv: number) => padT + plotH - (Math.min(maxCv, cv) / maxCv) * plotH;

  const buildLine = (hist: number[]) =>
    hist
      .map((cv, i) => `${i === 0 ? 'M' : 'L'} ${toX(i).toFixed(1)} ${toY(cv).toFixed(1)}`)
      .join(' ');

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="MoE 三种专家负载均衡策略的变异系数 CV 收敛曲线"
    >
      {[0, 0.25, 0.5, 0.75, 1].map((r) => {
        const val = maxCv * r;
        const y = toY(val);
        return (
          <g key={r}>
            <line
              x1={padL}
              y1={y}
              x2={padL + plotW}
              y2={y}
              className="stroke-slate-200 dark:stroke-slate-800"
              strokeDasharray="2 3"
            />
            <text
              x={padL - 8}
              y={y + 3}
              textAnchor="end"
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {val.toFixed(2)}
            </text>
          </g>
        );
      })}

      {/* 完美均衡基线 CV=0.15 */}
      {0.15 < maxCv && (
        <>
          <line
            x1={padL}
            y1={toY(0.15)}
            x2={padL + plotW}
            y2={toY(0.15)}
            stroke="#10b981"
            strokeWidth={1.1}
            strokeDasharray="4 3"
          />
          <text
            x={padL + plotW - 4}
            y={toY(0.15) - 4}
            textAnchor="end"
            className="text-[10px] font-mono fill-emerald-600 dark:fill-emerald-400"
          >
            健康均衡线 CV≤0.15
          </text>
        </>
      )}

      <path d={buildLine(un.cvHistory)} fill="none" stroke={un.accentColor} strokeWidth={2.4} />
      <path
        d={buildLine(aux.cvHistory)}
        fill="none"
        stroke={aux.accentColor}
        strokeWidth={2.2}
        strokeDasharray="5 3"
      />
      <path d={buildLine(ds.cvHistory)} fill="none" stroke={ds.accentColor} strokeWidth={2.8} />

      <text x={padL} y={svgH - 10} className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400">
        Step 1
      </text>
      <text
        x={padL + plotW / 2}
        y={svgH - 10}
        textAnchor="middle"
        className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
      >
        训练迭代步数（CV 越低越均衡）
      </text>
      <text
        x={padL + plotW}
        y={svgH - 10}
        textAnchor="end"
        className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
      >
        Step {result.steps}
      </text>
    </svg>
  );
};

// ============================================================================
// 原生 SVG 4：Logits 候选词截断重归一化概率柱状图
// ============================================================================

const SamplingDistributionSvg: React.FC<{
  result: SamplingAnalysisResult;
  minP: number;
}> = ({ result, minP }) => {
  const rows = result.rows;
  const svgW = 680;
  const svgH = 264;
  const padL = 48;
  const padR = 16;
  const padT = 24;
  const padB = 64;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxProb = Math.max(
    0.25,
    ...rows.map((r) => Math.max(r.rawProb, r.finalProb)),
  ) * 1.12;

  const slotW = plotW / Math.max(1, rows.length);
  const barW = Math.max(14, slotW * 0.62);
  const toY = (p: number) => padT + plotH - (Math.min(maxProb, p) / maxProb) * plotH;
  const minPY = toY(result.minPThresholdProb);

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="候选词 Logits 采样截断重归一化概率分布柱状图"
    >
      {/* 水平网格 */}
      {[0, 0.25, 0.5, 0.75, 1].map((r) => {
        const val = maxProb * r;
        const y = toY(val);
        return (
          <g key={r}>
            <line
              x1={padL}
              y1={y}
              x2={padL + plotW}
              y2={y}
              className="stroke-slate-200 dark:stroke-slate-800"
              strokeDasharray="2 3"
            />
            <text
              x={padL - 6}
              y={y + 3}
              textAnchor="end"
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {(val * 100).toFixed(0)}%
            </text>
          </g>
        );
      })}

      {/* 柱体：底层浅灰虚框为截断前温度概率，前景实心柱为重归一化精确采样概率 */}
      {rows.map((row, idx) => {
        const cx = padL + idx * slotW + slotW / 2;
        const x = cx - barW / 2;
        const rawY = toY(row.rawProb);
        const rawH = Math.max(2, padT + plotH - rawY);
        const finalY = toY(row.finalProb);
        const finalH = row.finalProb > 0 ? Math.max(2, padT + plotH - finalY) : 0;
        const isKept = row.status === 'kept';

        const fillColor = isKept
          ? row.isHallucination
            ? '#f59e0b'
            : '#0284c7'
          : '#e11d48';

        return (
          <g key={row.token}>
            {/* 截断前温度 Softmax 轮廓 */}
            <rect
              x={x}
              y={rawY}
              width={barW}
              height={rawH}
              rx={4}
              fill={isKept ? '#94a3b8' : '#fda4af'}
              fillOpacity={isKept ? 0.22 : 0.35}
              stroke={isKept ? 'none' : '#e11d48'}
              strokeWidth={isKept ? 0 : 1}
              strokeDasharray={isKept ? undefined : '3 2'}
            >
              <title>{`${row.token} | 原始 ${(row.rawProb * 100).toFixed(2)}% → 终态 ${(row.finalProb * 100).toFixed(2)}% (${filterStatusMeta(row.status).label})`}</title>
            </rect>

            {/* 保留词重归一化概率实柱 */}
            {isKept && finalH > 0 && (
              <rect
                x={x + 2}
                y={finalY}
                width={Math.max(6, barW - 4)}
                height={finalH}
                rx={4}
                fill={fillColor}
                fillOpacity={0.92}
              >
                <title>{`${row.token}: 精确采样概率 ${(row.finalProb * 100).toFixed(2)}%`}</title>
              </rect>
            )}

            {/* 顶部百分比 / 剔除标记 */}
            <text
              x={cx}
              y={(isKept ? finalY : rawY) - 5}
              textAnchor="middle"
              className={`text-[9px] font-mono font-bold ${
                isKept
                  ? 'fill-slate-800 dark:fill-slate-100'
                  : 'fill-rose-600 dark:fill-rose-400'
              }`}
            >
              {isKept ? `${(row.finalProb * 100).toFixed(1)}%` : '×'}
            </text>

            {/* 底部词元标签（倾斜防碰撞） */}
            <text
              x={cx}
              y={padT + plotH + 14}
              textAnchor="end"
              transform={`rotate(-28 ${cx} ${padT + plotH + 14})`}
              className={`text-[10px] font-medium ${
                row.isHallucination
                  ? 'fill-rose-600 dark:fill-rose-400'
                  : 'fill-slate-700 dark:fill-slate-300'
              }`}
            >
              {row.token}
            </text>
          </g>
        );
      })}

      {/* Min-P 阈值水平线 */}
      {minP > 0 && result.minPThresholdProb <= maxProb && (
        <>
          <line
            x1={padL}
            y1={minPY}
            x2={padL + plotW}
            y2={minPY}
            stroke="#e11d48"
            strokeWidth={1.6}
            strokeDasharray="5 3"
          />
          <text
            x={padL + plotW - 4}
            y={Math.max(padT + 10, minPY - 5)}
            textAnchor="end"
            className="text-[10px] font-mono font-semibold fill-rose-600 dark:fill-rose-400"
          >
            Min-P 斩杀线 {(result.minPThresholdProb * 100).toFixed(2)}%
          </text>
        </>
      )}
    </svg>
  );
};

// ============================================================================
// 原生 SVG 5A：12×12 Token 注意力掩码与权重交互热力图
// ============================================================================

const AttentionHeatmapSvg: React.FC<{
  analysis: AttentionMaskAnalysis;
  activeCell: { q: number; k: number };
  onHoverCell: (q: number, k: number) => void;
}> = ({ analysis, activeCell, onHoverCell }) => {
  const n = analysis.seqLen;
  const cellSize = 36;
  const padL = 72;
  const padT = 66;
  const padR = 16;
  const padB = 18;
  const svgW = padL + n * cellSize + padR;
  const svgH = padT + n * cellSize + padB;

  const weightFill = (weight: number, isSink: boolean, isPrefixBi: boolean) => {
    const intensity = Math.min(1, Math.pow(weight, 0.55));
    if (isSink) {
      return `rgba(245, 158, 11, ${(0.18 + intensity * 0.78).toFixed(2)})`;
    }
    if (isPrefixBi) {
      return `rgba(124, 58, 237, ${(0.16 + intensity * 0.74).toFixed(2)})`;
    }
    return `rgba(2, 132, 199, ${(0.12 + intensity * 0.84).toFixed(2)})`;
  };

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label={`12×12 注意力掩码热力图，当前模式 ${analysis.modeMeta.label}`}
    >
      {/* 顶部 Key 标签 */}
      <text
        x={padL + (n * cellSize) / 2}
        y={14}
        textAnchor="middle"
        className="text-[10px] font-mono font-semibold fill-slate-500 dark:fill-slate-400"
      >
        Key 位置 k（被关注的历史/前缀槽位）→
      </text>
      {analysis.tokens.map((tk, k) => {
        const cx = padL + k * cellSize + cellSize / 2;
        const isColActive = activeCell.k === k;
        return (
          <text
            key={`k-${k}`}
            x={cx}
            y={padT - 8}
            textAnchor="start"
            transform={`rotate(-36 ${cx} ${padT - 8})`}
            className={`text-[10px] font-mono ${
              isColActive
                ? 'font-bold fill-primary-600 dark:fill-primary-400'
                : 'fill-slate-600 dark:fill-slate-300'
            }`}
          >
            {`${k}:${tk}`}
          </text>
        );
      })}

      {/* 左侧 Query 标签 + 每行 12 格 */}
      {analysis.cells.map((row, q) => {
        const y = padT + q * cellSize;
        const isRowActive = activeCell.q === q;
        return (
          <g key={`q-${q}`}>
            <text
              x={padL - 8}
              y={y + cellSize / 2 + 3.5}
              textAnchor="end"
              className={`text-[10px] font-mono ${
                isRowActive
                  ? 'font-bold fill-primary-600 dark:fill-primary-400'
                  : 'fill-slate-600 dark:fill-slate-300'
              }`}
            >
              {`${q}:${analysis.tokens[q]}`}
            </text>

            {row.map((cell) => {
              const x = padL + cell.k * cellSize;
              const isSelected = activeCell.q === cell.q && activeCell.k === cell.k;
              const isCrosshair = activeCell.q === cell.q || activeCell.k === cell.k;
              return (
                <g
                  key={`${cell.q}-${cell.k}`}
                  data-attn-cell={`${cell.q}-${cell.k}`}
                  onMouseEnter={() => onHoverCell(cell.q, cell.k)}
                  onClick={() => onHoverCell(cell.q, cell.k)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x + 1.5}
                    y={y + 1.5}
                    width={cellSize - 3}
                    height={cellSize - 3}
                    rx={5}
                    fill={
                      cell.allowed
                        ? weightFill(cell.weight, cell.isSinkSlot, cell.isPrefixBidirectional)
                        : undefined
                    }
                    className={
                      cell.allowed
                        ? ''
                        : 'fill-slate-100/90 dark:fill-slate-900/90'
                    }
                    stroke={
                      isSelected
                        ? '#0f172a'
                        : cell.isSinkSlot
                        ? '#d97706'
                        : cell.isPrefixBidirectional
                        ? '#7c3aed'
                        : isCrosshair
                        ? 'rgba(14, 165, 233, 0.45)'
                        : 'rgba(148, 163, 184, 0.28)'
                    }
                    strokeWidth={isSelected ? 2.2 : cell.isSinkSlot || cell.isPrefixBidirectional ? 1.2 : 0.8}
                    strokeDasharray={cell.allowed ? undefined : '2 2'}
                  >
                    <title>
                      {cell.allowed
                        ? `Q[${cell.q}:${cell.queryToken}] → K[${cell.k}:${cell.keyToken}] 权重 ${(cell.weight * 100).toFixed(1)}%`
                        : `Q[${cell.q}:${cell.queryToken}] ↛ K[${cell.k}:${cell.keyToken}]（掩码屏蔽 -∞）`}
                    </title>
                  </rect>

                  {cell.allowed ? (
                    <text
                      x={x + cellSize / 2}
                      y={y + cellSize / 2 + 3.5}
                      textAnchor="middle"
                      className={`text-[9px] font-mono pointer-events-none ${
                        cell.weight >= 0.22
                          ? 'font-bold fill-white'
                          : 'fill-slate-800 dark:fill-slate-100'
                      }`}
                    >
                      {(cell.weight * 100).toFixed(0)}
                    </text>
                  ) : (
                    <text
                      x={x + cellSize / 2}
                      y={y + cellSize / 2 + 3}
                      textAnchor="middle"
                      className="text-[9px] font-mono fill-slate-300 dark:fill-slate-700 pointer-events-none"
                    >
                      ×
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// 原生 SVG 5B：MHA vs GQA vs DeepSeek MLA 每 Token 缓存元素数对比条形图
// ============================================================================

const MlaKvComparisonSvg: React.FC<{ analysis: MlaCompressionAnalysis }> = ({ analysis }) => {
  const rows = analysis.architectures;
  const maxElems = Math.max(1, ...rows.map((r) => r.elementsPerTokenPerLayer));
  const svgW = 540;
  const rowH = 44;
  const padL = 134;
  const padR = 112;
  const padT = 8;
  const svgH = padT + rows.length * rowH + 6;
  const plotW = svgW - padL - padR;

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="MHA、GQA 与 DeepSeek MLA 每 Token 每层 KV 缓存元素数对比"
    >
      {rows.map((row, idx) => {
        const y = padT + idx * rowH;
        const barW = Math.max(10, (row.elementsPerTokenPerLayer / maxElems) * plotW);
        return (
          <g key={row.id}>
            <text
              x={padL - 10}
              y={y + 18}
              textAnchor="end"
              className="text-[11px] font-semibold fill-slate-800 dark:fill-slate-200"
            >
              {row.id === 'mha' ? 'MHA 全头' : row.id === 'gqa' ? `GQA-${analysis.input.gqaKvHeads}` : 'DeepSeek MLA'}
            </text>
            <text
              x={padL - 10}
              y={y + 32}
              textAnchor="end"
              className="text-[9px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {row.formula}
            </text>
            <rect
              x={padL}
              y={y + 8}
              width={plotW}
              height={22}
              rx={6}
              className="fill-slate-100 dark:fill-slate-800/80"
            />
            <rect
              x={padL}
              y={y + 8}
              width={barW}
              height={22}
              rx={6}
              fill={row.accentColor}
              fillOpacity={0.9}
            >
              <title>{`${row.label}: ${row.elementsPerTokenPerLayer} 元素/Token/层 · BF16 ${row.kvCacheBf16Gb.toFixed(2)} GB`}</title>
            </rect>
            <text
              x={padL + barW + 8}
              y={y + 23}
              className="text-[11px] font-mono font-bold fill-slate-800 dark:fill-slate-100"
            >
              {`${row.elementsPerTokenPerLayer.toLocaleString('en-US')} (${row.compressionVsMha.toFixed(1)}×)`}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// 原生 SVG 6：低精度数值格式量化误差与上下溢告警柱状图
// ============================================================================

const PrecisionErrorSvg: React.FC<{ analysis: PrecisionAnalysisResult }> = ({ analysis }) => {
  const rows = analysis.lowPrecisionFormats;
  const svgW = 600;
  const rowH = 36;
  const padL = 94;
  const padR = 110;
  const padT = 8;
  const svgH = padT + rows.length * rowH + 8;
  const plotW = svgW - padL - padR;

  const toBarRatio = (f: FormatDissection): number => {
    if (f.status === 'overflow' || f.status === 'underflow' || f.status === 'nan' || !Number.isFinite(f.relErrorPct)) {
      return 1;
    }
    if (f.relErrorPct <= 0) return 0.02;
    // 对数尺度映射 0.001% ~ 100% 相对误差，让 0.03% 与 4.5% 同屏清晰可辨
    const logVal = Math.log10(Math.max(1e-3, Math.min(100, f.relErrorPct)));
    return Math.max(0.04, (logVal + 3) / 5);
  };

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="BF16、FP16、FP8-E4M3、FP8-E5M2 与 NF4 量化相对误差对比"
    >
      {rows.map((f, idx) => {
        const y = padT + idx * rowH;
        const barW = Math.max(6, toBarRatio(f) * plotW);
        const color =
          f.status === 'overflow' || f.status === 'underflow' || f.status === 'nan'
            ? '#e11d48'
            : f.status === 'subnormal'
            ? '#f59e0b'
            : f.relErrorPct <= 0.1
            ? '#10b981'
            : '#0284c7';
        const labelText =
          f.status === 'overflow'
            ? 'OVERFLOW'
            : f.status === 'underflow'
            ? 'UNDERFLOW (100%)'
            : f.status === 'nan'
            ? 'NaN'
            : `${f.relErrorPct.toFixed(f.relErrorPct < 0.1 ? 4 : 2)}%`;

        return (
          <g key={f.formatId}>
            <text
              x={padL - 8}
              y={y + 20}
              textAnchor="end"
              className="text-[11px] font-mono font-semibold fill-slate-700 dark:fill-slate-300"
            >
              {f.shortName}
            </text>
            <rect
              x={padL}
              y={y + 6}
              width={plotW}
              height={20}
              rx={5}
              className="fill-slate-100 dark:fill-slate-800/80"
            />
            <rect x={padL} y={y + 6} width={barW} height={20} rx={5} fill={color} fillOpacity={0.9}>
              <title>{`${f.name}: 还原值 ${formatDecodedNumber(f.decodedValue)} · 误差 ${labelText}`}</title>
            </rect>
            <text
              x={padL + plotW + 8}
              y={y + 20}
              className={`text-[10px] font-mono font-bold ${
                f.status === 'overflow' || f.status === 'underflow'
                  ? 'fill-rose-600 dark:fill-rose-400'
                  : 'fill-slate-700 dark:fill-slate-200'
              }`}
            >
              {labelText}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// 交互式位格子条（点击翻转 0/1）
// ============================================================================

const BitCellsStrip: React.FC<{
  dissection: FormatDissection;
  size?: 'sm' | 'lg';
  onFlipBit: (formatId: FloatFormatId, rawBits: number, bitIndex: number) => void;
}> = ({ dissection, size = 'sm', onFlipBit }) => {
  const roleClass = (role: FormatDissection['bitCells'][number]['role'], bit: 0 | 1) => {
    if (role === 'sign') {
      return bit === 1
        ? 'bg-rose-600 text-white border-rose-700'
        : 'bg-rose-50 text-rose-800 border-rose-300 dark:bg-rose-950/60 dark:text-rose-200 dark:border-rose-800';
    }
    if (role === 'exponent') {
      return bit === 1
        ? 'bg-sky-600 text-white border-sky-700'
        : 'bg-sky-50 text-sky-800 border-sky-300 dark:bg-sky-950/60 dark:text-sky-200 dark:border-sky-800';
    }
    if (role === 'nf4-code') {
      return bit === 1
        ? 'bg-violet-600 text-white border-violet-700'
        : 'bg-violet-50 text-violet-800 border-violet-300 dark:bg-violet-950/60 dark:text-violet-200 dark:border-violet-800';
    }
    return bit === 1
      ? 'bg-emerald-600 text-white border-emerald-700'
      : 'bg-emerald-50 text-emerald-800 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800';
  };

  return (
    <div className="flex flex-wrap items-center gap-1 font-mono">
      {dissection.bitCells.map((cell, idx) => {
        const prevRole = idx > 0 ? dissection.bitCells[idx - 1].role : cell.role;
        const needGap = idx > 0 && prevRole !== cell.role;
        return (
          <button
            key={`${dissection.formatId}-${cell.index}`}
            type="button"
            data-bit-cell={`${dissection.formatId}-${cell.index}`}
            onClick={() => onFlipBit(dissection.formatId, dissection.rawBits, cell.index)}
            title={`点击翻转 ${dissection.shortName} ${cell.label}（当前 ${cell.bit} → ${cell.bit === 1 ? 0 : 1}）`}
            aria-label={`翻转 ${dissection.shortName} 位 ${cell.label}`}
            className={`${needGap ? 'ml-1.5' : ''} ${
              size === 'lg' ? 'w-7 h-9 text-xs' : 'w-5 h-6 text-[10px]'
            } rounded border font-bold transition-transform hover:scale-110 active:scale-95 flex flex-col items-center justify-center leading-none ${roleClass(
              cell.role,
              cell.bit,
            )}`}
          >
            <span>{cell.bit}</span>
            {size === 'lg' && (
              <span className="text-[8px] opacity-75 mt-0.5 font-normal">
                {cell.role === 'sign' ? 'S' : cell.label.replace('NF4', 'N')}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

// ============================================================================
// 原生 SVG 7A：PagedAttention / RadixAttention GPU HBM 物理块池网格
// ============================================================================

const PagedKvPoolSvg: React.FC<{
  result: PagedKvSimResult;
  poolMode: 'radix' | 'paged';
  selectedBlockId: number | null;
  onSelectBlock: (block: PhysicalKvBlock) => void;
}> = ({ result, poolMode, selectedBlockId, onSelectBlock }) => {
  const blocks = poolMode === 'radix' ? result.radixPhysicalBlocks : result.pagedPhysicalBlocks;
  const cols = 8;
  const displaySlots = Math.max(
    result.poolDisplayCapacityBlocks,
    Math.min(128, Math.ceil(blocks.length / cols) * cols),
  );
  const visibleBlocks = blocks.slice(0, displaySlots);
  const rows = Math.ceil(displaySlots / cols);

  const cellW = 72;
  const cellH = 38;
  const gapX = 6;
  const gapY = 6;
  const padX = 12;
  const padY = 12;
  const svgW = padX * 2 + cols * cellW + (cols - 1) * gapX;
  const svgH = padY * 2 + rows * cellH + (rows - 1) * gapY;

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label={
        poolMode === 'radix'
          ? 'SGLang RadixAttention GPU HBM 物理显存块网格（高亮共享前缀 RefCount 复用）'
          : 'vLLM PagedAttention GPU HBM 物理显存块网格'
      }
    >
      {Array.from({ length: displaySlots }).map((_, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = padX + col * (cellW + gapX);
        const y = padY + row * (cellH + gapY);
        const blk = visibleBlocks[idx];

        if (!blk) {
          const isSavedSlot =
            poolMode === 'radix' &&
            idx >= result.radixPhysicalBlocks.length &&
            idx < result.pagedPhysicalBlocks.length;
          return (
            <g key={`free-${idx}`}>
              <rect
                x={x}
                y={y}
                width={cellW}
                height={cellH}
                rx={6}
                className={
                  isSavedSlot
                    ? 'fill-emerald-50/70 dark:fill-emerald-950/25 stroke-emerald-300 dark:stroke-emerald-800/70'
                    : 'fill-slate-100/80 dark:fill-slate-900/60 stroke-slate-200 dark:stroke-slate-800'
                }
                strokeWidth={1}
                strokeDasharray="3 2"
              />
              <text
                x={x + cellW / 2}
                y={y + cellH / 2 + 3}
                textAnchor="middle"
                className={`text-[9px] font-mono ${
                  isSavedSlot
                    ? 'fill-emerald-600 dark:fill-emerald-400 font-semibold'
                    : 'fill-slate-400 dark:fill-slate-600'
                }`}
              >
                {isSavedSlot ? '已省出' : `#${idx} 空闲`}
              </text>
            </g>
          );
        }

        const fillRatio = Math.max(0.08, Math.min(1, blk.filledTokens / Math.max(1, blk.capacityTokens)));
        const innerW = (cellW - 4) * fillRatio;
        const isShared = blk.kind === 'shared-prefix';
        const isSelected = selectedBlockId === blk.blockId;

        return (
          <g
            key={`blk-${blk.blockId}`}
            data-kv-block={`${poolMode}-${blk.blockId}`}
            data-kv-shared={isShared ? '1' : '0'}
            onMouseEnter={() => onSelectBlock(blk)}
            onClick={() => onSelectBlock(blk)}
            className="cursor-pointer"
          >
            {/* 块底框（未填满部分即为内部碎片尾区） */}
            <rect
              x={x}
              y={y}
              width={cellW}
              height={cellH}
              rx={6}
              className="fill-slate-100 dark:fill-slate-800/90"
              stroke={isSelected ? '#0f172a' : isShared ? '#10b981' : blk.color}
              strokeWidth={isSelected ? 2.2 : isShared ? 1.8 : 1}
            >
              <title>{`物理块 #${blk.blockId} | ${blk.logicalSpanLabel} | 填充 ${blk.filledTokens}/${blk.capacityTokens} tok (碎片 ${blk.fragTokens}) | Ref=${blk.refCount}`}</title>
            </rect>

            {/* 有效填充进度条 */}
            <rect
              x={x + 2}
              y={y + 2}
              width={innerW}
              height={cellH - 4}
              rx={4.5}
              fill={blk.color}
              fillOpacity={isShared ? 0.88 : blk.kind === 'private-decode' ? 0.78 : 0.62}
            />

            {/* 内部碎片警示斜纹区 */}
            {blk.fragTokens > 0 && (
              <rect
                x={x + 2 + innerW}
                y={y + 2}
                width={Math.max(0, cellW - 4 - innerW)}
                height={cellH - 4}
                rx={3}
                fill="#f43f5e"
                fillOpacity={0.28}
              />
            )}

            {/* 左上角物理块编号 / 所属请求 */}
            <text
              x={x + 6}
              y={y + 14}
              className="text-[9px] font-mono font-bold fill-white pointer-events-none"
            >
              {isShared ? `P#${blk.blockId} SYS` : `#${blk.blockId} ${blk.ownerRequestIds[0]}`}
            </text>

            {/* 底部已填充 token 数 */}
            <text
              x={x + 6}
              y={y + 29}
              className="text-[9px] font-mono fill-white/95 pointer-events-none"
            >
              {`${blk.filledTokens}/${blk.capacityTokens}`}
            </text>

            {/* 右上角 RefCount 复用徽标（RefCount > 1 高亮红利） */}
            {isShared && blk.refCount > 1 && (
              <g>
                <rect
                  x={x + cellW - 26}
                  y={y + 4}
                  width={22}
                  height={13}
                  rx={4}
                  fill="#064e3b"
                />
                <text
                  x={x + cellW - 15}
                  y={y + 13}
                  textAnchor="middle"
                  className="text-[8.5px] font-mono font-bold fill-emerald-200 pointer-events-none"
                >
                  ×{blk.refCount}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// 原生 SVG 7B：三大显存分配策略横向对比条形图（物理块与浪费拆解）
// ============================================================================

const PagedKvStrategyCompareSvg: React.FC<{ result: PagedKvSimResult }> = ({ result }) => {
  const rows = result.strategyList;
  const maxSlots = Math.max(1, ...rows.map((r) => r.allocatedTokenSlots));
  const svgW = 580;
  const rowH = 44;
  const padL = 120;
  const padR = 132;
  const padT = 8;
  const svgH = padT + rows.length * rowH + 8;
  const plotW = svgW - padL - padR;

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="连续预分配、PagedAttention 与 RadixAttention 显存槽位与浪费对比图"
    >
      {rows.map((s, idx) => {
        const y = padT + idx * rowH;
        const totalW = Math.max(12, (s.allocatedTokenSlots / maxSlots) * plotW);
        const activeW = Math.max(4, (s.physicalActiveTokens / maxSlots) * plotW);
        const fragW = (s.internalFragTokens / maxSlots) * plotW;
        const extW = (s.externalReserveWasteTokens / maxSlots) * plotW;

        return (
          <g key={s.id}>
            <text
              x={padL - 8}
              y={y + 18}
              textAnchor="end"
              className="text-[11px] font-semibold fill-slate-800 dark:fill-slate-200"
            >
              {s.shortLabel}
            </text>
            <text
              x={padL - 8}
              y={y + 31}
              textAnchor="end"
              className="text-[9px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {`${s.allocatedBlocks} 块 · ${s.estimatedVramMb.toFixed(0)} MB`}
            </text>

            {/* 背景轨道 */}
            <rect
              x={padL}
              y={y + 8}
              width={plotW}
              height={22}
              rx={5}
              className="fill-slate-100 dark:fill-slate-800/80"
            />

            {/* 有效数据段 */}
            <rect
              x={padL}
              y={y + 8}
              width={activeW}
              height={22}
              rx={5}
              fill={s.accentColor}
              fillOpacity={0.92}
            >
              <title>{`${s.label}: 有效填充 ${s.physicalActiveTokens} tok (${s.effectiveUtilizationPct.toFixed(1)}%)`}</title>
            </rect>

            {/* 内部碎片段（琥珀色） */}
            {fragW > 0.5 && (
              <rect
                x={padL + activeW}
                y={y + 8}
                width={Math.max(2, fragW)}
                height={22}
                fill="#f59e0b"
                fillOpacity={0.85}
              >
                <title>{`页内内部碎片: ${s.internalFragTokens} tok (${s.internalFragRatePct.toFixed(1)}%)`}</title>
              </rect>
            )}

            {/* 外部预留浪费段（淡红虚影） */}
            {extW > 0.5 && (
              <rect
                x={padL + activeW + fragW}
                y={y + 8}
                width={Math.max(2, totalW - activeW - fragW)}
                height={22}
                rx={4}
                fill="#f43f5e"
                fillOpacity={0.28}
              >
                <title>{`外部预留浪费: ${s.externalReserveWasteTokens} tok (${s.externalWasteRatePct.toFixed(1)}%)`}</title>
              </rect>
            )}

            <text
              x={padL + plotW + 8}
              y={y + 18}
              className="text-[10.5px] font-mono font-bold fill-slate-800 dark:fill-slate-100"
            >
              {s.id === 'contiguous'
                ? `有效 ${s.effectiveUtilizationPct.toFixed(1)}%`
                : `省 ${s.savingsVsContiguousPct.toFixed(1)}%`}
            </text>
            <text
              x={padL + plotW + 8}
              y={y + 31}
              className="text-[9.5px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {s.id === 'radix'
                ? `放大 ${s.logicalAmplificationRatio.toFixed(2)}×`
                : s.id === 'paged'
                ? `碎片 ${s.internalFragRatePct.toFixed(1)}%`
                : `浪费 ${s.externalWasteRatePct.toFixed(1)}%`}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// 原生 SVG 8A：MTP / EAGLE 投机深度 K 扫描加速比拐点与负优化边界曲线
// ============================================================================

const MtpSpeedupCurveSvg: React.FC<{
  result: MtpSpecResult;
  onSelectDepthK: (k: number) => void;
}> = ({ result, onSelectDepthK }) => {
  const pts = result.depthSweep;
  const svgW = 640;
  const svgH = 240;
  const padL = 48;
  const padR = 22;
  const padT = 22;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxSpeedup = Math.max(
    2.2,
    ...pts.map((p) => Math.max(p.chainSpeedup, p.treeSpeedup)),
  ) * 1.12;
  const minSpeedup = 0;

  const toX = (k: number) => padL + (k / 8) * plotW;
  const toY = (s: number) =>
    padT + plotH - ((Math.max(minSpeedup, Math.min(maxSpeedup, s)) - minSpeedup) / (maxSpeedup - minSpeedup)) * plotH;

  const baselineY = toY(1.0);
  const chainPath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.k).toFixed(1)} ${toY(p.chainSpeedup).toFixed(1)}`)
    .join(' ');
  const treePath = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.k).toFixed(1)} ${toY(p.treeSpeedup).toFixed(1)}`)
    .join(' ');

  const optPoint = pts[result.optimalK];
  const curPoint = pts[result.input.specDepthK];

  const yStep = maxSpeedup > 5 ? 1 : 0.5;
  const yTicks: number[] = [];
  for (let v = 0; v <= maxSpeedup; v += yStep) {
    yTicks.push(Number(v.toFixed(2)));
  }

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="MTP 与 EAGLE 树状投机解码加速比随投机深度 K 变化曲线与负优化红区"
    >
      {/* 负优化警示区（Speedup < 1.0×） */}
      <rect
        x={padL}
        y={baselineY}
        width={plotW}
        height={Math.max(0, padT + plotH - baselineY)}
        className="fill-rose-500/10 dark:fill-rose-500/15"
      />

      {/* 水平网格 */}
      {yTicks.map((v) => {
        const y = toY(v);
        return (
          <g key={v}>
            <line
              x1={padL}
              y1={y}
              x2={padL + plotW}
              y2={y}
              className="stroke-slate-200 dark:stroke-slate-800"
              strokeDasharray="2 3"
            />
            <text
              x={padL - 8}
              y={y + 3}
              textAnchor="end"
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {v.toFixed(1)}×
            </text>
          </g>
        );
      })}

      {/* 1.0× 自回归基线 */}
      <line
        x1={padL}
        y1={baselineY}
        x2={padL + plotW}
        y2={baselineY}
        stroke="#e11d48"
        strokeWidth={1.4}
        strokeDasharray="5 3"
      />
      <text
        x={padL + plotW - 4}
        y={baselineY + 13}
        textAnchor="end"
        className="text-[10px] font-mono font-semibold fill-rose-600 dark:fill-rose-400"
      >
        负优化红线（&lt; 1.00× 慢于纯自回归）
      </text>

      {/* 链式对照曲线（B=1） */}
      <path
        d={chainPath}
        fill="none"
        stroke="#0284c7"
        strokeWidth={result.input.branchFactorB === 1 ? 2.6 : 1.7}
        strokeDasharray={result.input.branchFactorB === 1 ? undefined : '5 3'}
      />

      {/* 当前树状 / 活跃曲线 */}
      <path
        d={treePath}
        fill="none"
        stroke={result.isNegativeOptimization ? '#e11d48' : '#10b981'}
        strokeWidth={2.8}
      />

      {/* 理论最优拐点 K* 标注 */}
      {optPoint && (
        <g>
          <line
            x1={toX(optPoint.k)}
            y1={toY(optPoint.treeSpeedup)}
            x2={toX(optPoint.k)}
            y2={padT + plotH}
            stroke="#7c3aed"
            strokeWidth={1.1}
            strokeDasharray="3 3"
          />
          <circle
            cx={toX(optPoint.k)}
            cy={toY(optPoint.treeSpeedup)}
            r={6.5}
            fill="none"
            stroke="#7c3aed"
            strokeWidth={2}
          />
          <text
            x={Math.min(padL + plotW - 44, Math.max(padL + 36, toX(optPoint.k)))}
            y={Math.max(padT + 10, toY(optPoint.treeSpeedup) - 10)}
            textAnchor="middle"
            className="text-[10px] font-mono font-bold fill-violet-700 dark:fill-violet-300"
          >
            {`K*=${optPoint.k} (${optPoint.treeSpeedup.toFixed(2)}×)`}
          </text>
        </g>
      )}

      {/* 可点击 K=1..8 节点 */}
      {pts.map((p) => {
        const cx = toX(p.k);
        const cy = toY(p.treeSpeedup);
        const isCurrent = p.k === result.input.specDepthK;
        return (
          <g
            key={p.k}
            onClick={() => {
              if (p.k >= 1) onSelectDepthK(p.k);
            }}
            className={p.k >= 1 ? 'cursor-pointer' : ''}
          >
            <circle
              cx={cx}
              cy={cy}
              r={isCurrent ? 5.5 : 3.5}
              fill={
                isCurrent
                  ? p.isNegativeOpt
                    ? '#e11d48'
                    : '#10b981'
                  : p.isNegativeOpt
                  ? '#fda4af'
                  : '#94a3b8'
              }
              stroke="#ffffff"
              strokeWidth={isCurrent ? 2 : 1}
            >
              <title>{`K=${p.k} | 产出 ${p.treeExpectedTokens.toFixed(2)} tok | 开销 ${p.treeRoundCost.toFixed(2)} | 加速比 ${p.treeSpeedup.toFixed(2)}×`}</title>
            </circle>
            <text
              x={cx}
              y={svgH - 10}
              textAnchor="middle"
              className={`text-[10px] font-mono ${
                isCurrent
                  ? 'font-bold fill-primary-600 dark:fill-primary-400'
                  : 'fill-slate-500 dark:fill-slate-400'
              }`}
            >
              K={p.k}
            </text>
          </g>
        );
      })}

      {/* 当前点数值标签 */}
      {curPoint && curPoint.k !== optPoint?.k && (
        <text
          x={Math.min(padL + plotW - 26, Math.max(padL + 26, toX(curPoint.k)))}
          y={toY(curPoint.treeSpeedup) + 16}
          textAnchor="middle"
          className={`text-[10px] font-mono font-bold ${
            curPoint.isNegativeOpt
              ? 'fill-rose-600 dark:fill-rose-400'
              : 'fill-emerald-700 dark:fill-emerald-300'
          }`}
        >
          {curPoint.treeSpeedup.toFixed(2)}×
        </text>
      )}
    </svg>
  );
};

// ============================================================================
// 原生 SVG 8B：EAGLE / MTP 候选 Token 树单轮并行验证状态图
// ============================================================================

const MtpVerificationTreeSvg: React.FC<{
  result: MtpSpecResult;
  selectedNodeId: string | null;
  onSelectNode: (node: SpecTreeNode) => void;
}> = ({ result, selectedNodeId, onSelectNode }) => {
  const nodeMap = useMemo(() => {
    const map = new Map<string, SpecTreeNode>();
    for (const n of result.treeNodes) {
      map.set(n.id, n);
    }
    return map;
  }, [result.treeNodes]);

  const statusColors = (status: SpecTreeNode['status']) => {
    if (status === 'root') return { fill: '#0f172a', stroke: '#334155', text: '#ffffff' };
    if (status === 'accepted') return { fill: '#10b981', stroke: '#059669', text: '#ffffff' };
    if (status === 'bonus') return { fill: '#f59e0b', stroke: '#d97706', text: '#ffffff' };
    if (status === 'rejected') return { fill: '#e11d48', stroke: '#be123c', text: '#ffffff' };
    return { fill: '#cbd5e1', stroke: '#94a3b8', text: '#334155' };
  };

  return (
    <svg
      viewBox="0 0 640 276"
      className="w-full h-auto block select-none"
      role="img"
      aria-label="MTP 与 EAGLE 候选 Token 树并行验证节点状态图"
    >
      {/* 连边 */}
      {result.treeEdges.map((edge) => {
        const from = nodeMap.get(edge.fromId);
        const to = nodeMap.get(edge.toId);
        if (!from || !to) return null;
        const midX = (from.x + to.x) / 2;
        const d = `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} C ${midX.toFixed(1)} ${from.y.toFixed(1)}, ${midX.toFixed(1)} ${to.y.toFixed(1)}, ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
        const isBonus = to.status === 'bonus';
        const isRejected = to.status === 'rejected';
        return (
          <path
            key={`${edge.fromId}->${edge.toId}`}
            d={d}
            fill="none"
            stroke={
              isBonus
                ? '#f59e0b'
                : edge.accepted
                ? '#10b981'
                : isRejected
                ? '#e11d48'
                : '#94a3b8'
            }
            strokeWidth={edge.accepted || isBonus ? 2.4 : 1.3}
            strokeDasharray={edge.accepted || isBonus ? undefined : '4 3'}
            strokeOpacity={edge.accepted || isBonus ? 0.95 : 0.6}
          />
        );
      })}

      {/* 节点 */}
      {result.treeNodes.map((node) => {
        const c = statusColors(node.status);
        const isSel = selectedNodeId === node.id;
        const pillW = node.status === 'bonus' ? 76 : 64;
        const pillH = 26;
        return (
          <g
            key={node.id}
            data-mtp-node={node.id}
            data-mtp-status={node.status}
            onMouseEnter={() => onSelectNode(node)}
            onClick={() => onSelectNode(node)}
            className="cursor-pointer"
          >
            <rect
              x={node.x - pillW / 2}
              y={node.y - pillH / 2}
              width={pillW}
              height={pillH}
              rx={8}
              fill={c.fill}
              stroke={isSel ? '#0284c7' : c.stroke}
              strokeWidth={isSel ? 2.4 : 1.2}
            >
              <title>{`Depth ${node.depth} · "${node.token}" | 状态: ${node.status} | Draft ${(node.draftProb * 100).toFixed(0)}% / Target ${(node.targetProb * 100).toFixed(0)}%`}</title>
            </rect>
            <text
              x={node.x}
              y={node.y + 3.5}
              textAnchor="middle"
              fill={c.text}
              className="text-[10px] font-mono font-bold pointer-events-none"
            >
              {node.token}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// 主页面组件：ModelInspector
// ============================================================================

const ModelInspector: React.FC = () => {
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';
  const [searchParams, setSearchParams] = useSearchParams();

  // 所有 Hook 严格声明在顶部，无条件调用、无早返回
  usePageMeta({
    title: '大模型内部机制显微镜 · DevLog',
    description:
      '纯前端实时交互的 8 大 LLM 内部机制显微镜：BPE 分词与 Token 税、RoPE/YaRN 旋转频谱、DeepSeek 无损 MoE 热力图、Logits 采样截断、注意力掩码/MLA 潜空间、FP8/BF16/NF4 位级浮点解剖、PagedAttention/RadixAttention 物理块仿真与 MTP/EAGLE 树状投机解码。',
  });

  const activeTab: InspectorLensId = useMemo(
    () => normalizeInspectorLens(searchParams.get('lens') ?? searchParams.get('tab')),
    [searchParams],
  );

  // 透镜 1 状态：BPE 分词
  const [bpePresetId, setBpePresetId] = useState<BpePresetId>('cn-academic');
  const [bpeText, setBpeText] = useState<string>(BPE_PRESETS[0].text);
  const [bpeModelId, setBpeModelId] = useState<BpeModelId>('deepseek-v41');
  const [bpeViewMode, setBpeViewMode] = useState<BpeViewMode>('chars');
  const [inspectedTokenIdx, setInspectedTokenIdx] = useState<number | null>(0);

  // 透镜 2 状态：RoPE / YaRN
  const [ropeInput, setRopeInput] = useState<RopeInput>({
    contextLength: 131072,
    trainLength: 4096,
    baseTheta: 500_000,
    headDim: 128,
    strategy: 'yarn',
  });

  // 透镜 3 状态：DeepSeek 无辅助损失 MoE
  const [moeInput, setMoeInput] = useState<MoeSimInput>({
    numExperts: 32,
    topK: 4,
    skewness: 1.45,
    biasUpdateRate: 0.05,
    steps: 40,
    tokensPerStep: 256,
  });
  const [inspectedExpert, setInspectedExpert] = useState<{
    strategy: string;
    expertId: number;
    tokenCount: number;
    loadRatio: number;
    bias: number;
  } | null>(null);

  // 透镜 4 状态：Logits 采样截断
  const [samplingInput, setSamplingInput] = useState<SamplingInput>({
    presetId: 'factual-qa',
    temperature: 1.15,
    topK: 10,
    topP: 0.92,
    minP: 0.06,
  });

  // 透镜 5 状态：注意力掩码拓扑与 DeepSeek MLA 低秩潜空间
  const [attentionInput, setAttentionInput] = useState<AttentionMaskInput>({
    mode: 'streaming-sink',
    windowSize: 4,
    sinkTokens: 2,
    prefixLength: 4,
  });
  const [activeAttnCell, setActiveAttnCell] = useState<{ q: number; k: number }>({ q: 11, k: 0 });
  const [mlaPresetId, setMlaPresetId] = useState<MlaPresetId>('deepseek-v41');
  const [mlaInput, setMlaInput] = useState<MlaCompareInput>(MLA_PRESETS[0].config);

  // 透镜 6 状态：低精度浮点与 NF4 位级解剖仪
  const [precisionText, setPrecisionText] = useState<string>('3.14159265');
  const [precisionValue, setPrecisionValue] = useState<number>(Math.PI);
  const [activeBitFormat, setActiveBitFormat] = useState<FloatFormatId>('fp8-e4m3');
  const [nf4BlockScale, setNf4BlockScale] = useState<number>(4);

  // 透镜 7 状态：PagedAttention & RadixAttention 前缀共享物理块仿真
  const [kvPresetId, setKvPresetId] = useState<string>(PAGED_KV_PRESETS[0].id);
  const [kvInput, setKvInput] = useState<PagedKvSimInput>(PAGED_KV_PRESETS[0].config);
  const [kvPoolMode, setKvPoolMode] = useState<'radix' | 'paged'>('radix');
  const [inspectedKvBlock, setInspectedKvBlock] = useState<PhysicalKvBlock | null>(null);

  // 透镜 8 状态：DeepSeek MTP & EAGLE 树状投机解码加速比显微镜
  const [mtpPresetId, setMtpPresetId] = useState<string>(MTP_PRESETS[1].id);
  const [mtpInput, setMtpInput] = useState<MtpSpecInput>(MTP_PRESETS[1].config);
  const [inspectedTreeNode, setInspectedTreeNode] = useState<SpecTreeNode | null>(null);

  const [copiedReport, setCopiedReport] = useState(false);

  // 实时纯前端确定性计算
  const bpeResult = useMemo(() => analyzeBpeText(bpeText, bpeModelId), [bpeText, bpeModelId]);
  const ropeResult = useMemo(() => analyzeRopeSpectrum(ropeInput), [ropeInput]);
  const moeResult = useMemo(() => simulateMoeRouting(moeInput), [moeInput]);
  const samplingResult = useMemo(() => analyzeSamplingDistribution(samplingInput), [samplingInput]);
  const attentionResult = useMemo(() => analyzeAttentionMask(attentionInput), [attentionInput]);
  const mlaResult = useMemo(() => analyzeMlaCompression(mlaInput), [mlaInput]);
  const precisionResult = useMemo(
    () => analyzePrecisionFormats(precisionValue, nf4BlockScale),
    [precisionValue, nf4BlockScale],
  );
  const pagedKvResult = useMemo(() => simulatePagedKvCache(kvInput), [kvInput]);
  const mtpResult = useMemo(() => simulateMtpSpeculative(mtpInput), [mtpInput]);

  const activeFormatDissection = useMemo(
    () =>
      precisionResult.allFormats.find((f) => f.formatId === activeBitFormat) ??
      precisionResult.fp32,
    [precisionResult, activeBitFormat],
  );

  const activeAttnRowStat = useMemo(
    () => attentionResult.rowStats[activeAttnCell.q] ?? attentionResult.rowStats[0],
    [attentionResult, activeAttnCell.q],
  );

  const activeAttnCellDetail = useMemo(
    () =>
      attentionResult.cells[activeAttnCell.q]?.[activeAttnCell.k] ??
      attentionResult.cells[0][0],
    [attentionResult, activeAttnCell],
  );

  const inspectedToken: BpeToken | null = useMemo(() => {
    if (bpeResult.tokens.length === 0) return null;
    if (inspectedTokenIdx === null || inspectedTokenIdx >= bpeResult.tokens.length) {
      return bpeResult.tokens[0];
    }
    return bpeResult.tokens[inspectedTokenIdx];
  }, [bpeResult.tokens, inspectedTokenIdx]);

  const handleTabChange = useCallback(
    (tab: InspectorLensId) => {
      const next = new URLSearchParams(searchParams);
      next.set('lens', tab);
      if (next.has('tab')) {
        next.set('tab', tab);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleSelectKvPreset = useCallback((id: string) => {
    const found = PAGED_KV_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setKvPresetId(id);
    setKvInput({
      ...found.config,
      requests: found.config.requests.map((r) => ({ ...r })),
    });
    setInspectedKvBlock(null);
  }, []);

  const handleSelectMtpPreset = useCallback((id: string) => {
    const found = MTP_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setMtpPresetId(id);
    setMtpInput({ ...found.config });
    setInspectedTreeNode(null);
  }, []);

  const handleSelectBpePreset = useCallback((id: BpePresetId) => {
    const preset = BPE_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setBpePresetId(id);
    setBpeText(preset.text);
    setInspectedTokenIdx(0);
  }, []);

  const handleSelectMlaPreset = useCallback((id: MlaPresetId) => {
    const found = MLA_PRESETS.find((p) => p.id === id);
    if (!found) return;
    setMlaPresetId(id);
    setMlaInput({ ...found.config });
  }, []);

  const handlePrecisionTextChange = useCallback((raw: string) => {
    setPrecisionText(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (trimmed.toLowerCase() === 'pi' || trimmed === 'π') {
      setPrecisionValue(Math.PI);
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isNaN(parsed)) {
      setPrecisionValue(parsed);
    }
  }, []);

  const handleSelectPrecisionPreset = useCallback((val: number, labelText: string) => {
    setPrecisionValue(val);
    setPrecisionText(labelText);
  }, []);

  const handleFlipBit = useCallback(
    (formatId: FloatFormatId, rawBits: number, bitIndex: number) => {
      const { nextValue } = flipFormatBit(formatId, rawBits, bitIndex, nf4BlockScale);
      setActiveBitFormat(formatId);
      setPrecisionValue(nextValue);
      setPrecisionText(formatInputFromNumber(nextValue));
    },
    [nf4BlockScale],
  );

  const handleCopyReport = useCallback(async () => {
    const md =
      buildInspectorReportMarkdown({
        bpe: bpeResult,
        ropeInput,
        rope: ropeResult,
        moeInput,
        moe: moeResult,
        samplingInput,
        sampling: samplingResult,
        attention: attentionResult,
        mla: mlaResult,
        precision: precisionResult,
      }) + buildKvMtpReportAppendix(pagedKvResult, mtpResult);
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedReport(true);
      showToast('已复制《大模型内部机制显微镜诊断报告》', 'success');
      window.setTimeout(() => setCopiedReport(false), 1800);
    } else {
      showToast('剪贴板写入失败，请手动复制', 'error');
    }
  }, [
    bpeResult,
    ropeInput,
    ropeResult,
    moeInput,
    moeResult,
    samplingInput,
    samplingResult,
    attentionResult,
    mlaResult,
    precisionResult,
    pagedKvResult,
    mtpResult,
    showToast,
  ]);

  const handleAskPoro = useCallback(() => {
    const question =
      activeTab === 'paged-kv' || activeTab === 'mtp-tree'
        ? buildKvMtpPoroPrompt(activeTab, pagedKvResult, mtpResult)
        : buildInspectorPoroPrompt(activeTab, {
            bpe: bpeResult,
            ropeInput,
            rope: ropeResult,
            moeInput,
            moe: moeResult,
            samplingInput,
            sampling: samplingResult,
            attention: attentionResult,
            mla: mlaResult,
            precision: precisionResult,
          });
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    showToast('已将当前显微镜实测参数发送给小魄罗拆解', 'success');
  }, [
    activeTab,
    bpeResult,
    ropeInput,
    ropeResult,
    moeInput,
    moeResult,
    samplingInput,
    samplingResult,
    attentionResult,
    mlaResult,
    precisionResult,
    pagedKvResult,
    mtpResult,
    showToast,
  ]);

  const moeStrategiesList: MoeStrategySummary[] = useMemo(
    () => [
      moeResult.strategies.unconstrained,
      moeResult.strategies['aux-loss'],
      moeResult.strategies['aux-free'],
    ],
    [moeResult],
  );

  const contextStepIndex = useMemo(() => {
    const exact = CONTEXT_STEPS.indexOf(ropeInput.contextLength);
    if (exact >= 0) return exact;
    let best = 0;
    let bestDiff = Number.POSITIVE_INFINITY;
    CONTEXT_STEPS.forEach((v, idx) => {
      const d = Math.abs(v - ropeInput.contextLength);
      if (d < bestDiff) {
        bestDiff = d;
        best = idx;
      }
    });
    return best;
  }, [ropeInput.contextLength]);

  return (
    <div className="min-h-screen overflow-x-hidden pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 space-y-6">
        {/* ==================== Hero 头部 ==================== */}
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-800/70">
                  <Microscope className="w-3.5 h-3.5" />
                  LLM Internals Microscope
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  Byte-BPE · RoPE/YaRN · Aux-Free MoE · Top-P/Min-P · MLA Mask · FP8/NF4 · PagedKV · MTP/EAGLE
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                大模型内部机制可视化显微镜
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                100% 浏览器纯前端实时数学仿真（零服务端开销 · 原生 SVG 60fps）：八大对称（4×2）光学透镜全景透视{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">Byte-BPE</span> Token 税、
                <span className="font-mono text-slate-800 dark:text-slate-200">RoPE/YaRN</span> 旋转衰减、
                <span className="font-mono text-slate-800 dark:text-slate-200">Aux-Free MoE</span> 路由、
                <span className="font-mono text-slate-800 dark:text-slate-200">Logits</span> 采样、
                <span className="font-mono text-slate-800 dark:text-slate-200">MLA</span> 注意力掩码、
                <span className="font-mono text-slate-800 dark:text-slate-200">FP8/NF4</span> 位翻转、
                <span className="font-mono text-slate-800 dark:text-slate-200">PagedAttention/Radix</span> 物理块与{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">MTP/EAGLE</span> 树状投机解码。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-inspector-poro="1"
                onClick={handleAskPoro}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
              >
                <Bot className="w-3.5 h-3.5" />
                问小魄罗深入拆解
              </button>
              <button
                type="button"
                data-inspector-copy="1"
                onClick={handleCopyReport}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
              >
                {copiedReport ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedReport ? '已复制诊断报告' : '复制诊断报告'}
              </button>
            </div>
          </div>

          {/* 八大显微镜 4×2 满格对称切换 Tab */}
          <div
            role="tablist"
            aria-label="大模型内部机制显微镜切换"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1"
          >
            {LENS_TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-inspector-tab={tab.id}
                  onClick={() => handleTabChange(tab.id)}
                  className={`relative text-left rounded-xl border p-3.5 transition-all ${
                    active
                      ? 'border-primary-500 ring-1 ring-primary-500/30'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {active && <m.span layoutId={allowSpringLayout ? 'inspector-lens-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-[11px] bg-primary-50/70 dark:bg-primary-950/35" />}
                  <div className="relative z-10 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {tab.badge}
                    </span>
                    {tab.id === 'bpe' && <Type className="w-4 h-4 text-sky-500 shrink-0" />}
                    {tab.id === 'rope' && <Waves className="w-4 h-4 text-emerald-500 shrink-0" />}
                    {tab.id === 'moe' && <Layers className="w-4 h-4 text-violet-500 shrink-0" />}
                    {tab.id === 'sampling' && <Filter className="w-4 h-4 text-amber-500 shrink-0" />}
                    {tab.id === 'attention' && <Grid3X3 className="w-4 h-4 text-cyan-500 shrink-0" />}
                    {tab.id === 'precision' && <Binary className="w-4 h-4 text-rose-500 shrink-0" />}
                    {tab.id === 'paged-kv' && <Database className="w-4 h-4 text-teal-500 shrink-0" />}
                    {tab.id === 'mtp-tree' && <GitBranch className="w-4 h-4 text-indigo-500 shrink-0" />}
                  </div>
                  <div
                    className={`relative z-10 mt-1 text-xs font-semibold ${
                      active ? 'text-primary-700 dark:text-primary-300' : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </div>
                  <p className="relative z-10 mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
                    {tab.subtitle}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* ==================== 透镜 1：BPE 分词粒度与 Token 税 ==================== */}
        {activeTab === 'bpe' && (
          <section
            data-inspector-panel="bpe"
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            {/* 左列：文本输入、预设、色块显微镜 */}
            <div className="lg:col-span-7 space-y-4 min-w-0">
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Type className="w-4 h-4 text-sky-500" />
                    待检样本与预设语料
                  </h2>
                  <button
                    type="button"
                    onClick={() => handleSelectBpePreset(bpePresetId)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-primary-600 dark:hover:text-primary-400"
                  >
                    <RotateCcw className="w-3 h-3" />
                    重置预设
                  </button>
                </div>

                {/* 4 大预设按钮 */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {BPE_PRESETS.map((preset) => {
                    const active = bpePresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-bpe-preset={preset.id}
                        onClick={() => handleSelectBpePreset(preset.id)}
                        className={`rounded-xl border px-3 py-2 text-left transition-all ${
                          active
                            ? 'border-sky-500 bg-sky-50/80 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                        }`}
                      >
                        <div className="text-xs font-semibold truncate">{preset.label}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {preset.badge}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <textarea
                  value={bpeText}
                  onChange={(e) => {
                    setBpeText(e.target.value);
                    setInspectedTokenIdx(0);
                  }}
                  rows={5}
                  aria-label="BPE 分词测试文本输入框"
                  placeholder="输入任意中文、英文、Python 代码、LaTeX 公式或 JSON..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/70 px-3.5 py-2.5 text-xs font-mono text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary-500/40 resize-y"
                />

                {/* 视图切换 + 当前词表模型 */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950/60">
                    {(
                      [
                        { id: 'chars', label: '字符视图' },
                        { id: 'ids', label: 'Token ID 视图' },
                        { id: 'bytes', label: 'UTF-8 字节视图' },
                      ] as Array<{ id: BpeViewMode; label: string }>
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        data-bpe-view={m.id}
                        onClick={() => setBpeViewMode(m.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                          bpeViewMode === m.id
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {BPE_MODEL_PROFILES.map((profile) => (
                      <button
                        key={profile.id}
                        type="button"
                        data-bpe-model={profile.id}
                        onClick={() => setBpeModelId(profile.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                          bpeModelId === profile.id
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {profile.shortName}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 彩虹色块 Token 切片视图 */}
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 max-h-72 overflow-y-auto">
                  {bpeResult.tokens.length === 0 ? (
                    <p className="text-xs text-slate-400 py-6 text-center">输入文本以查看实时 BPE Token 切分</p>
                  ) : (
                    <div className="flex flex-wrap gap-1 leading-relaxed font-mono text-xs">
                      {bpeResult.tokens.map((tk) => {
                        const selected = inspectedToken?.index === tk.index;
                        const label =
                          bpeViewMode === 'chars'
                            ? tk.displayText
                            : bpeViewMode === 'ids'
                            ? `#${tk.tokenId}`
                            : `${tk.displayText} (${tk.utf8Bytes}B)`;
                        return (
                          <button
                            key={tk.index}
                            type="button"
                            onMouseEnter={() => setInspectedTokenIdx(tk.index)}
                            onClick={() => setInspectedTokenIdx(tk.index)}
                            className={`px-1.5 py-0.5 rounded border text-left transition-transform ${
                              TOKEN_RAINBOW_STYLES[tk.colorIndex]
                            } ${selected ? 'ring-2 ring-slate-900 dark:ring-white scale-[1.03]' : ''}`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 单 Token 探针详情条 */}
                {inspectedToken && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 px-3.5 py-2 text-xs font-mono">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Token #{inspectedToken.index + 1}</span>
                      <span className="px-2 py-0.5 rounded bg-slate-900 dark:bg-white text-white dark:text-slate-900 font-bold">
                        {inspectedToken.displayText}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        ID≈{inspectedToken.tokenId}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                      <span>UTF-8: {inspectedToken.utf8Bytes} B</span>
                      <span>类别: {inspectedToken.category}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 右列：关键指标 + 主流模型 1M 调用成本对比 */}
            <div className="lg:col-span-5 space-y-4 min-w-0">
              {/* 4 个 KPI 卡片 */}
              <div className="grid grid-cols-2 gap-3">
                <SpotlightCard className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Token 总数 ({bpeResult.model.shortName})</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    <RollingNumber value={bpeResult.tokenCount} />
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {bpeResult.charCount} 字符 · {bpeResult.utf8ByteCount} UTF-8 Bytes
                  </div>
                </SpotlightCard>
                <SpotlightCard className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">UTF-8 压缩比 (Bytes/Token)</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
                    {bpeResult.bytesPerToken.toFixed(2)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {bpeResult.charsPerToken.toFixed(2)} 字符/Token（越高越省）
                  </div>
                </SpotlightCard>
                <SpotlightCard className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">相对英文基准 Token 税</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    {bpeResult.tokenTaxVsEnglish.toFixed(2)}×
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    英文散文基准 ≈ 4.00 Bytes/Token
                  </div>
                </SpotlightCard>
                <SpotlightCard className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">词表规模</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {(bpeResult.model.vocabSize / 1000).toFixed(0)}K
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {bpeResult.model.tokenizerFamily}
                  </div>
                </SpotlightCard>
              </div>

              {/* 主流模型 1M 调用量输入成本对比 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    1M 次调用输入成本对比（USD）
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    点击柱条切换词表
                  </span>
                </div>

                <BpeCostComparisonSvg
                  analysis={bpeResult}
                  activeModelId={bpeModelId}
                  onSelectModel={setBpeModelId}
                />

                <div className="overflow-x-auto">
                  <table className="w-full text-xs font-mono">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 font-sans">
                        <th className="py-1.5 text-left font-semibold">模型</th>
                        <th className="py-1.5 text-right font-semibold">Tokens</th>
                        <th className="py-1.5 text-right font-semibold">B/Tok</th>
                        <th className="py-1.5 text-right font-semibold">$/1M tok</th>
                        <th className="py-1.5 text-right font-semibold">1M 调用</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {bpeResult.modelComparisons.map((m) => (
                        <tr
                          key={m.modelId}
                          onClick={() => setBpeModelId(m.modelId)}
                          className={`cursor-pointer transition-colors ${
                            m.modelId === bpeModelId
                              ? 'bg-primary-50/70 dark:bg-primary-950/30 font-semibold'
                              : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                          }`}
                        >
                          <td className="py-2 font-sans text-slate-800 dark:text-slate-200">{m.shortName}</td>
                          <td className="py-2 text-right tabular-nums text-slate-700 dark:text-slate-300">
                            {m.tokenCount}
                          </td>
                          <td className="py-2 text-right tabular-nums text-slate-600 dark:text-slate-400">
                            {m.bytesPerToken.toFixed(2)}
                          </td>
                          <td className="py-2 text-right tabular-nums text-slate-500 dark:text-slate-400">
                            ${m.inputUsdPer1MTokens.toFixed(2)}
                          </td>
                          <td className="py-2 text-right tabular-nums text-slate-900 dark:text-white">
                            {formatUsdCost(m.costPer1MCallsUsd)}
                            <span className="ml-1 text-[10px] text-slate-400">
                              ({m.relativeCostRatio.toFixed(1)}×)
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ==================== 透镜 2：RoPE / NTK-Aware / YaRN 旋转频谱 ==================== */}
        {activeTab === 'rope' && (
          <section
            data-inspector-panel="rope"
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            {/* 左列控制面板 */}
            <div className="lg:col-span-4 space-y-4 min-w-0">
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-emerald-500" />
                  旋转位置编码控制参数
                </h2>

                {/* 目标上下文长度 */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">目标上下文长度 L</span>
                    <span className="font-mono font-bold text-primary-600 dark:text-primary-400">
                      {formatContextLabel(ropeInput.contextLength)} ({ropeResult.scaleFactor.toFixed(0)}× 外推)
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={CONTEXT_STEPS.length - 1}
                    step={1}
                    value={contextStepIndex}
                    aria-label="目标上下文长度滑块"
                    onChange={(e) =>
                      setRopeInput((prev) => ({
                        ...prev,
                        contextLength: CONTEXT_STEPS[Number(e.target.value)] ?? 131072,
                      }))
                    }
                    className="w-full accent-primary-600"
                  />
                  <div className="grid grid-cols-4 gap-1.5">
                    {[4096, 32768, 131072, 1048576].map((ctx) => (
                      <button
                        key={ctx}
                        type="button"
                        data-rope-ctx={ctx}
                        onClick={() => setRopeInput((prev) => ({ ...prev, contextLength: ctx }))}
                        className={`py-1 rounded-lg text-[11px] font-mono font-semibold border transition-colors ${
                          ropeInput.contextLength === ctx
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {formatContextLabel(ctx)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 基频 θ_0 */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">旋转基频 θ₀</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {ropeInput.baseTheta.toLocaleString('en-US')}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={6}
                    step={0.05}
                    value={Math.log10(ropeInput.baseTheta)}
                    aria-label="RoPE 基频对数滑块"
                    onChange={(e) =>
                      setRopeInput((prev) => ({
                        ...prev,
                        baseTheta: Math.round(Math.pow(10, Number(e.target.value))),
                      }))
                    }
                    className="w-full accent-primary-600"
                  />
                  <div className="grid grid-cols-3 gap-1.5">
                    {BASE_THETA_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        data-rope-theta={p.value}
                        onClick={() => setRopeInput((prev) => ({ ...prev, baseTheta: p.value }))}
                        className={`py-1 px-1.5 rounded-lg text-[10px] font-mono font-semibold border truncate transition-colors ${
                          Math.abs(ropeInput.baseTheta - p.value) < 5000
                            ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 插值策略选择 */}
                <div className="space-y-2">
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">外推 / 插值策略</div>
                  <div className="space-y-1.5">
                    {ROPE_STRATEGY_OPTIONS.map((opt) => {
                      const active = ropeInput.strategy === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-rope-strategy={opt.id}
                          onClick={() => setRopeInput((prev) => ({ ...prev, strategy: opt.id }))}
                          className={`w-full text-left rounded-xl border px-3 py-2 transition-all ${
                            active
                              ? 'border-primary-500 bg-primary-50/75 dark:bg-primary-950/40'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-slate-300'
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">{opt.label}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{opt.desc}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* YaRN 分段统计 */}
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3 text-xs space-y-1.5">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    YaRN 维度分段（d={ropeInput.headDim}, {ropeResult.pairCount} 对）
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                    <div className="rounded-lg bg-emerald-100/70 dark:bg-emerald-950/50 px-2 py-1 text-emerald-800 dark:text-emerald-300">
                      高频 {ropeResult.yarnZones.highFreqPreservedCount} 对
                    </div>
                    <div className="rounded-lg bg-amber-100/70 dark:bg-amber-950/50 px-2 py-1 text-amber-800 dark:text-amber-300">
                      过渡 {ropeResult.yarnZones.transitionCount} 对
                    </div>
                    <div className="rounded-lg bg-sky-100/70 dark:bg-sky-950/50 px-2 py-1 text-sky-800 dark:text-sky-300">
                      低频 {ropeResult.yarnZones.lowFreqInterpCount} 对
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 右列：诊断指标 + 两张原生 SVG 频谱与衰减包络 */}
            <div className="lg:col-span-8 space-y-4 min-w-0">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">高频局部保真度</div>
                  <div className="mt-1 text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
                    {ropeResult.highFreqPreservedPct.toFixed(0)}%
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    最短波长 λ₀={formatWavelength(ropeResult.minWavelength)}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">近场分辨锐度 (Δm=4)</div>
                  <div className="mt-1 text-xl font-bold font-mono text-sky-600 dark:text-sky-400">
                    {(ropeResult.localSharpness * 100).toFixed(1)}%
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    越高越能精准区分相邻词
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">越界相位崩溃风险</div>
                  <div
                    className={`mt-1 text-xl font-bold font-mono ${
                      ropeResult.oodPhaseRiskPct > 10
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {ropeResult.oodPhaseRiskPct.toFixed(1)}%
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    最长波长 {formatWavelength(ropeResult.maxWavelength)}
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">YaRN 温度因子 √(1/t)</div>
                  <div className="mt-1 text-xl font-bold font-mono text-violet-600 dark:text-violet-400">
                    {ropeResult.yarnSqrtInvTemp.toFixed(3)}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    0.1·ln(s)+1 抑制长文熵增
                  </div>
                </div>
              </div>

              {/* SVG 1：旋转波长谱 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    各维度旋转波长谱 log₁₀(λ&apos;ⱼ) — 四策略叠加对比
                  </h3>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                    <span className="text-slate-500">━ None</span>
                    <span className="text-amber-600">━ Linear PI</span>
                    <span className="text-violet-600">━ NTK</span>
                    <span className="text-emerald-600 font-bold">━ YaRN</span>
                  </div>
                </div>
                <RopeWavelengthSvg
                  result={ropeResult}
                  trainLength={ropeInput.trainLength}
                  contextLength={ropeInput.contextLength}
                />
              </div>

              {/* SVG 2：长距离相对位置内积衰减包络 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    长距离相对位置内积衰减包络 R(Δm)
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    红区为超出 L₀={formatContextLabel(ropeInput.trainLength)} 的外推越界区
                  </span>
                </div>
                <RopeDecayEnvelopeSvg
                  result={ropeResult}
                  trainLength={ropeInput.trainLength}
                  contextLength={ropeInput.contextLength}
                />
              </div>
            </div>
          </section>
        )}

        {/* ==================== 透镜 3：DeepSeek 无辅助损失 MoE 负载均衡热力图 ==================== */}
        {activeTab === 'moe' && (
          <section data-inspector-panel="moe" className="space-y-5">
            {/* 参数调节条 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">总路由专家数 N</span>
                    <span className="font-mono font-bold text-primary-600 dark:text-primary-400">
                      {moeInput.numExperts} Experts
                    </span>
                  </div>
                  <input
                    type="range"
                    min={16}
                    max={64}
                    step={8}
                    value={moeInput.numExperts}
                    aria-label="总路由专家数滑块"
                    onChange={(e) => {
                      const nextN = Number(e.target.value);
                      setMoeInput((prev) => ({
                        ...prev,
                        numExperts: nextN,
                        topK: Math.min(prev.topK, Math.max(1, nextN - 1)),
                      }));
                    }}
                    className="w-full accent-primary-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">每 Token 激活 Top-K</span>
                    <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                      Top-{moeInput.topK}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={8}
                    step={1}
                    value={moeInput.topK}
                    aria-label="Top-K 激活数滑块"
                    onChange={(e) =>
                      setMoeInput((prev) => ({ ...prev, topK: Number(e.target.value) }))
                    }
                    className="w-full accent-sky-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">输入路由偏斜度 α</span>
                    <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                      {moeInput.skewness.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2.5}
                    step={0.05}
                    value={moeInput.skewness}
                    aria-label="输入分布偏斜度滑块"
                    onChange={(e) =>
                      setMoeInput((prev) => ({ ...prev, skewness: Number(e.target.value) }))
                    }
                    className="w-full accent-rose-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">DeepSeek 偏置步长 γ</span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {moeInput.biasUpdateRate.toFixed(3)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.005}
                    max={0.2}
                    step={0.005}
                    value={moeInput.biasUpdateRate}
                    aria-label="偏置更新步长滑块"
                    onChange={(e) =>
                      setMoeInput((prev) => ({ ...prev, biasUpdateRate: Number(e.target.value) }))
                    }
                    className="w-full accent-emerald-600"
                  />
                </div>
              </div>
            </div>

            {/* 三策略专家负载热力图并排对比 */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              {moeStrategiesList.map((strat) => (
                <div
                  key={strat.id}
                  data-moe-card={strat.id}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 space-y-3 min-w-0"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">{strat.label}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] font-mono">
                        <span
                          className="px-1.5 py-0.5 rounded font-bold text-white"
                          style={{ backgroundColor: strat.accentColor }}
                        >
                          CV {strat.finalCv.toFixed(3)}
                        </span>
                        <span className="text-slate-500 dark:text-slate-400">
                          主梯度干扰 {strat.gradientInterferencePct.toFixed(1)}%
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* N 专家负载热力格矩阵 */}
                  <div className="grid grid-cols-8 gap-1">
                    {strat.experts.map((cell) => {
                      const tone = moeLoadColor(cell.loadRatio);
                      return (
                        <button
                          key={cell.expertId}
                          type="button"
                          onMouseEnter={() =>
                            setInspectedExpert({
                              strategy: strat.shortLabel,
                              expertId: cell.expertId,
                              tokenCount: cell.tokenCount,
                              loadRatio: cell.loadRatio,
                              bias: cell.bias,
                            })
                          }
                          onClick={() =>
                            setInspectedExpert({
                              strategy: strat.shortLabel,
                              expertId: cell.expertId,
                              tokenCount: cell.tokenCount,
                              loadRatio: cell.loadRatio,
                              bias: cell.bias,
                            })
                          }
                          title={`E${cell.expertId}: ${cell.tokenCount} tok (${cell.loadRatio.toFixed(2)}×)`}
                          className={`rounded-md border py-1.5 text-center font-mono text-[10px] font-semibold transition-transform hover:scale-105 ${tone.bg} ${tone.text} ${tone.border}`}
                        >
                          {cell.loadRatio.toFixed(1)}×
                        </button>
                      );
                    })}
                  </div>

                  {/* 底部健康摘要 */}
                  <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] font-mono text-center">
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 py-1.5 px-2">
                      <div className="text-slate-400 text-[10px]">峰值负载</div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {strat.maxLoadRatio.toFixed(2)}×
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 py-1.5 px-2">
                      <div className="text-slate-400 text-[10px]">饿死专家</div>
                      <div
                        className={`font-bold ${
                          strat.deadExpertCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {strat.deadExpertCount}
                      </div>
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 py-1.5 px-2">
                      <div className="text-slate-400 text-[10px]">过载专家</div>
                      <div
                        className={`font-bold ${
                          strat.overloadedExpertCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {strat.overloadedExpertCount}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* CV 收敛曲线 + 热力图色标图例 + 单专家探针 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-500" />
                  专家负载变异系数 CV 收敛曲线（理想单专家承接 {moeResult.idealTokensPerExpert.toFixed(1)} tokens/步）
                </h3>
                <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                  <span className="text-rose-600">━ 无约束 Top-K</span>
                  <span className="text-amber-600">┅ Aux Loss</span>
                  <span className="text-emerald-600 font-bold">━ DeepSeek Aux-Free</span>
                </div>
              </div>

              <MoeCvConvergenceSvg result={moeResult} />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11px]">
                <div className="flex flex-wrap items-center gap-2 text-slate-500 dark:text-slate-400">
                  <span>色阶：</span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800">&lt;0.25× 饿死</span>
                  <span className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950 text-sky-800 dark:text-sky-200">0.25~0.72× 偏轻</span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-200">0.72~1.28× 均衡</span>
                  <span className="px-1.5 py-0.5 rounded bg-amber-200 dark:bg-amber-950 text-amber-900 dark:text-amber-200">1.28~1.75× 偏热</span>
                  <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white">&gt;1.75× 坍缩过载</span>
                </div>
                {inspectedExpert && (
                  <div className="font-mono text-slate-700 dark:text-slate-200">
                    探针 [{inspectedExpert.strategy}] Expert #{inspectedExpert.expertId}：{inspectedExpert.tokenCount} tokens（
                    {inspectedExpert.loadRatio.toFixed(2)}×）
                    {inspectedExpert.bias !== 0 ? ` · 动态偏置 b=${inspectedExpert.bias >= 0 ? '+' : ''}${inspectedExpert.bias.toFixed(3)}` : ''}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ==================== 透镜 4：解码采样截断分布仪 ==================== */}
        {activeTab === 'sampling' && (
          <section
            data-inspector-panel="sampling"
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            {/* 左列控制面板 */}
            <div className="lg:col-span-4 space-y-4 min-w-0">
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Flame className="w-4 h-4 text-amber-500" />
                  采样场景与截断超参
                </h2>

                {/* 3 场景预设 */}
                <div className="space-y-1.5">
                  {SAMPLING_PRESETS.map((preset) => {
                    const active = samplingInput.presetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        data-sampling-preset={preset.id}
                        onClick={() =>
                          setSamplingInput((prev) => ({ ...prev, presetId: preset.id as SamplingPresetId }))
                        }
                        className={`w-full text-left rounded-xl border px-3 py-2 transition-all ${
                          active
                            ? 'border-primary-500 bg-primary-50/75 dark:bg-primary-950/40'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40'
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">{preset.label}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                          {preset.description}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* 一键采样配方 */}
                <div className="grid grid-cols-2 gap-1.5">
                  {SAMPLING_RECIPES.map((rec) => (
                    <button
                      key={rec.id}
                      type="button"
                      data-sampling-recipe={rec.id}
                      onClick={() =>
                        setSamplingInput((prev) => ({
                          ...prev,
                          temperature: rec.temperature,
                          topK: rec.topK,
                          topP: rec.topP,
                          minP: rec.minP,
                        }))
                      }
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 hover:border-primary-400 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 transition-colors"
                    >
                      {rec.label}
                    </button>
                  ))}
                </div>

                {/* 4 滑块 */}
                <div className="space-y-3 pt-1">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Temperature (T)</span>
                      <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                        {samplingInput.temperature.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={2.0}
                      step={0.05}
                      value={samplingInput.temperature}
                      aria-label="Temperature 温度滑块"
                      onChange={(e) =>
                        setSamplingInput((prev) => ({ ...prev, temperature: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Top-K 候选上限</span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {samplingInput.topK}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={samplingResult.rows.length}
                      step={1}
                      value={samplingInput.topK}
                      aria-label="Top-K 截断滑块"
                      onChange={(e) =>
                        setSamplingInput((prev) => ({ ...prev, topK: Number(e.target.value) }))
                      }
                      className="w-full accent-slate-600"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Top-P (Nucleus)</span>
                      <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                        {samplingInput.topP.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={1.0}
                      step={0.01}
                      value={samplingInput.topP}
                      aria-label="Top-P 核采样滑块"
                      onChange={(e) =>
                        setSamplingInput((prev) => ({ ...prev, topP: Number(e.target.value) }))
                      }
                      className="w-full accent-sky-600"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Min-P (相对峰值比例)</span>
                      <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                        {samplingInput.minP.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.0}
                      max={0.5}
                      step={0.01}
                      value={samplingInput.minP}
                      aria-label="Min-P 截断滑块"
                      onChange={(e) =>
                        setSamplingInput((prev) => ({ ...prev, minP: Number(e.target.value) }))
                      }
                      className="w-full accent-rose-600"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 右列：Prompt 上下文、香农熵 KPI、柱状图与明细 */}
            <div className="lg:col-span-8 space-y-4 min-w-0">
              {/* 4 个信息论 KPI */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">香农熵 H(p)</div>
                  <div className="mt-1 text-xl font-bold font-mono text-primary-600 dark:text-primary-400">
                    {samplingResult.finalEntropyBits.toFixed(2)} <span className="text-xs font-normal">bits</span>
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    截断前 {samplingResult.rawEntropyBits.toFixed(2)} bits
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">有效困惑度 2^H</div>
                  <div className="mt-1 text-xl font-bold font-mono text-sky-600 dark:text-sky-400">
                    {samplingResult.effectivePerplexity.toFixed(2)}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    等效等概率候选词数
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">保留 / 截断词数</div>
                  <div className="mt-1 text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
                    {samplingResult.keptCount} / {samplingResult.rows.length}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    剪枝尾部质量 {(samplingResult.prunedTailMass * 100).toFixed(1)}%
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">长尾幻觉命中率</div>
                  <div
                    className={`mt-1 text-xl font-bold font-mono ${
                      samplingResult.finalHallucinationProb > 0.05
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {(samplingResult.finalHallucinationProb * 100).toFixed(1)}%
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                    截断前 {(samplingResult.rawHallucinationProb * 100).toFixed(1)}%
                  </div>
                </div>
              </div>

              {/* 柱状图卡片 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2 text-xs font-mono text-slate-700 dark:text-slate-300">
                  <span className="text-slate-400 mr-1.5">Prefix:</span>
                  {samplingResult.preset.promptPrefix}
                  <span className="inline-block ml-1 px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-950 text-primary-700 dark:text-primary-300 font-bold">
                    [next_token]
                  </span>
                </div>

                <SamplingDistributionSvg result={samplingResult} minP={samplingInput.minP} />

                {/* 候选词截断明细表 */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 text-left font-semibold">候选词</th>
                        <th className="py-1.5 text-right font-semibold">Logit</th>
                        <th className="py-1.5 text-right font-semibold">截断前 P</th>
                        <th className="py-1.5 text-right font-semibold">重归一化 P&apos;</th>
                        <th className="py-1.5 text-left pl-3 font-semibold">状态</th>
                        <th className="py-1.5 text-left font-semibold hidden sm:table-cell">语义备注</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono">
                      {samplingResult.rows.map((row) => {
                        const badge = filterStatusMeta(row.status);
                        return (
                          <tr
                            key={row.token}
                            className={row.status === 'kept' ? '' : 'opacity-65'}
                          >
                            <td className="py-1.5 font-semibold text-slate-900 dark:text-white">
                              {row.token}
                              {row.isHallucination && (
                                <AlertTriangle
                                  className="inline w-3 h-3 ml-1 text-rose-500"
                                  aria-label="潜在幻觉词"
                                />
                              )}
                            </td>
                            <td className="py-1.5 text-right text-slate-500 dark:text-slate-400">
                              {row.rawLogit.toFixed(1)}
                            </td>
                            <td className="py-1.5 text-right text-slate-600 dark:text-slate-300">
                              {(row.rawProb * 100).toFixed(2)}%
                            </td>
                            <td className="py-1.5 text-right font-bold text-slate-900 dark:text-white">
                              {row.finalProb > 0 ? `${(row.finalProb * 100).toFixed(2)}%` : '0.00%'}
                            </td>
                            <td className="py-1.5 pl-3 font-sans">
                              <span className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${badge.badgeClass}`}>
                                {badge.label}
                              </span>
                            </td>
                            <td className="py-1.5 font-sans text-[11px] text-slate-500 dark:text-slate-400 hidden sm:table-cell">
                              {row.note}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ==================== 透镜 5：注意力掩码拓扑与 DeepSeek MLA 低秩潜空间 ==================== */}
        {activeTab === 'attention' && (
          <section data-inspector-panel="attention" className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* 左列：4 种注意力掩码模式控制与 12×12 探针 */}
              <div className="lg:col-span-5 space-y-4 min-w-0">
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Grid3X3 className="w-4 h-4 text-cyan-500" />
                      注意力掩码拓扑模式（12×12）
                    </h2>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-cyan-50 dark:bg-cyan-950/60 text-cyan-700 dark:text-cyan-300">
                      {attentionResult.modeMeta.kvComplexity}
                    </span>
                  </div>

                  {/* 4 种掩码模式切换 */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {ATTENTION_MASK_MODES.map((m) => {
                      const active = attentionInput.mode === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          data-attn-mode={m.id}
                          onClick={() =>
                            setAttentionInput((prev) => ({
                              ...prev,
                              mode: m.id as AttentionMaskMode,
                            }))
                          }
                          className={`rounded-xl border px-3 py-2.5 text-left transition-all ${
                            active
                              ? 'border-cyan-500 bg-cyan-50/80 dark:bg-cyan-950/40 ring-1 ring-cyan-500/25'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {m.shortLabel}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                              {m.badge}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-snug">
                            {m.description}
                          </p>
                        </button>
                      );
                    })}
                  </div>

                  {/* 掩码参数滑块 */}
                  <div className="space-y-3 pt-1">
                    {(attentionInput.mode === 'swa' || attentionInput.mode === 'streaming-sink') && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            滑窗宽度 W (Sliding Window)
                          </span>
                          <span className="font-mono font-bold text-cyan-600 dark:text-cyan-400">
                            W = {attentionInput.windowSize} tokens
                          </span>
                        </div>
                        <input
                          type="range"
                          min={2}
                          max={8}
                          step={1}
                          value={attentionInput.windowSize}
                          aria-label="滑窗宽度 W 滑块"
                          onChange={(e) =>
                            setAttentionInput((prev) => ({
                              ...prev,
                              windowSize: Number(e.target.value),
                            }))
                          }
                          className="w-full accent-cyan-600"
                        />
                      </div>
                    )}

                    {attentionInput.mode === 'streaming-sink' && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            Attention Sink 首词锚点数 S
                          </span>
                          <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                            S = {attentionInput.sinkTokens} slots
                          </span>
                        </div>
                        <input
                          type="range"
                          min={1}
                          max={4}
                          step={1}
                          value={attentionInput.sinkTokens}
                          aria-label="Attention Sink 锚点数滑块"
                          onChange={(e) =>
                            setAttentionInput((prev) => ({
                              ...prev,
                              sinkTokens: Number(e.target.value),
                            }))
                          }
                          className="w-full accent-amber-500"
                        />
                      </div>
                    )}

                    {attentionInput.mode === 'prefix-lm' && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-slate-700 dark:text-slate-300">
                            双向前缀长度 P (Prefix Tokens)
                          </span>
                          <span className="font-mono font-bold text-violet-600 dark:text-violet-400">
                            P = {attentionInput.prefixLength} tokens
                          </span>
                        </div>
                        <input
                          type="range"
                          min={2}
                          max={8}
                          step={1}
                          value={attentionInput.prefixLength}
                          aria-label="双向前缀长度 P 滑块"
                          onChange={(e) =>
                            setAttentionInput((prev) => ({
                              ...prev,
                              prefixLength: Number(e.target.value),
                            }))
                          }
                          className="w-full accent-violet-600"
                        />
                      </div>
                    )}
                  </div>

                  {/* 4 个掩码拓扑 KPI */}
                  <div className="grid grid-cols-2 gap-2.5 pt-1">
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">末词有效 KV 槽位</div>
                      <div className="mt-0.5 text-lg font-bold font-mono text-cyan-600 dark:text-cyan-400">
                        {attentionResult.lastTokenKvSlots} / {attentionResult.seqLen}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {attentionResult.asymptoticKvSlotsLabel}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">有效注意力边 / 密度</div>
                      <div className="mt-0.5 text-lg font-bold font-mono text-slate-900 dark:text-white">
                        {attentionResult.activeEdges}
                        <span className="text-xs font-normal text-slate-400"> / 144</span>
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        {attentionResult.kvEdgeSavingsVsCausalPct >= 0
                          ? `较全因果省 ${attentionResult.kvEdgeSavingsVsCausalPct.toFixed(1)}%`
                          : `双向前缀多 ${Math.abs(attentionResult.kvEdgeSavingsVsCausalPct).toFixed(1)}%`}
                      </div>
                    </div>
                  </div>

                  {/* 悬停 Query→Key 实时探针条 */}
                  <div
                    data-attn-probe="1"
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/60 p-3 text-xs space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono">
                      <span className="font-bold text-slate-900 dark:text-white">
                        Q[{activeAttnCellDetail.q}: {activeAttnCellDetail.queryToken}] → K[
                        {activeAttnCellDetail.k}: {activeAttnCellDetail.keyToken}]
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                          activeAttnCellDetail.allowed
                            ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950/70 dark:text-cyan-300'
                            : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                        }`}
                      >
                        {activeAttnCellDetail.allowed
                          ? `权重 ${(activeAttnCellDetail.weight * 100).toFixed(2)}%`
                          : 'Mask = -∞ (屏蔽)'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                      <span>当前行可见 KV 槽: {activeAttnRowStat.visibleKvSlots}</span>
                      <span>首词 Sink 占比: {(activeAttnRowStat.sinkMass * 100).toFixed(1)}%</span>
                      <span>行注意力熵: {activeAttnRowStat.entropyBits.toFixed(2)} bits</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 右列：12×12 原生 SVG 交互热力图 */}
              <div className="lg:col-span-7 min-w-0">
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      12×12 Token 注意力权重矩阵热力图（行 Softmax 归一化 = 100%）
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" /> 因果/滑窗
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" /> Sink 锚点
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-violet-600 inline-block" /> 双向前缀
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-slate-200 dark:bg-slate-800 inline-block" /> -∞ 屏蔽
                      </span>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <div className="min-w-[440px]">
                      <AttentionHeatmapSvg
                        analysis={attentionResult}
                        activeCell={activeAttnCell}
                        onHoverCell={(q, k) => setActiveAttnCell({ q, k })}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 下半区：MHA vs GQA vs DeepSeek MLA 低秩潜空间联合压缩与矩阵吸收 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Layers className="w-4 h-4 text-primary-500" />
                    MHA vs GQA vs DeepSeek MLA 低秩潜空间压缩与矩阵吸收（Matrix Absorption）
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    缓存联合低秩潜向量 c_t^(KV) ∈ ℝ^(d_c) 与解耦 RoPE 键 k_t^R ∈ ℝ^(d_h^R)，Decode 阶段吸收 W^(UK)/W^(UV) 免解压直算
                  </p>
                </div>

                {/* 4 个架构预设 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {MLA_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      data-mla-preset={p.id}
                      onClick={() => handleSelectMlaPreset(p.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                        mlaPresetId === p.id
                          ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* 4 个 MLA 参数滑块 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">注意力头数 n_h</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {mlaInput.numHeads} heads
                    </span>
                  </div>
                  <input
                    type="range"
                    min={16}
                    max={128}
                    step={8}
                    value={mlaInput.numHeads}
                    aria-label="MLA 注意力头数滑块"
                    onChange={(e) => {
                      const nextHeads = Number(e.target.value);
                      setMlaInput((prev) => ({
                        ...prev,
                        numHeads: nextHeads,
                        gqaKvHeads: Math.min(prev.gqaKvHeads, nextHeads),
                      }));
                    }}
                    className="w-full accent-primary-600"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">GQA KV 头数 n_kv</span>
                    <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                      {mlaInput.gqaKvHeads} kv-heads
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={Math.min(32, mlaInput.numHeads)}
                    step={1}
                    value={mlaInput.gqaKvHeads}
                    aria-label="GQA KV 头数滑块"
                    onChange={(e) =>
                      setMlaInput((prev) => ({ ...prev, gqaKvHeads: Number(e.target.value) }))
                    }
                    className="w-full accent-amber-500"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">MLA 潜空间维度 d_c</span>
                    <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                      d_c = {mlaInput.kvLoraRank}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={128}
                    max={1024}
                    step={64}
                    value={mlaInput.kvLoraRank}
                    aria-label="MLA 潜空间维度 d_c 滑块"
                    onChange={(e) =>
                      setMlaInput((prev) => ({ ...prev, kvLoraRank: Number(e.target.value) }))
                    }
                    className="w-full accent-sky-600"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-slate-700 dark:text-slate-300">解耦 RoPE 维度 d_h^R</span>
                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      d_h^R = {mlaInput.ropeHeadDim}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={32}
                    max={128}
                    step={16}
                    value={mlaInput.ropeHeadDim}
                    aria-label="解耦 RoPE 维度滑块"
                    onChange={(e) =>
                      setMlaInput((prev) => ({ ...prev, ropeHeadDim: Number(e.target.value) }))
                    }
                    className="w-full accent-emerald-600"
                  />
                </div>
              </div>

              {/* 对比图表 + 矩阵吸收卡片 */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                <div className="lg:col-span-7 space-y-3 min-w-0">
                  <MlaKvComparisonSvg analysis={mlaResult} />

                  <div className="grid grid-cols-3 gap-2.5 text-center font-mono">
                    <div className="rounded-xl bg-sky-50/80 dark:bg-sky-950/40 border border-sky-200/80 dark:border-sky-800/70 p-2.5">
                      <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">MLA vs MHA 压缩</div>
                      <div className="text-base font-bold text-sky-700 dark:text-sky-300">
                        {mlaResult.mlaVsMhaRatio.toFixed(1)}×
                      </div>
                      <div className="text-[10px] text-emerald-600 dark:text-emerald-400">
                        省 {mlaResult.mla.savingsVsMhaPct.toFixed(2)}%
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-2.5">
                      <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">
                        MLA vs GQA-{mlaInput.gqaKvHeads}
                      </div>
                      <div className="text-base font-bold text-slate-900 dark:text-white">
                        {mlaResult.mlaVsGqaRatio.toFixed(2)}×
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        等效 {mlaResult.equivalentGqaKvHeads.toFixed(2)} KV 头
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 p-2.5">
                      <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">
                        {formatContextLabel(mlaInput.contextLength)} 单并发显存
                      </div>
                      <div className="text-base font-bold text-emerald-600 dark:text-emerald-400">
                        {mlaResult.mla.kvCacheBf16Gb.toFixed(2)} GB
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">
                        MHA 需 {mlaResult.mha.kvCacheBf16Gb.toFixed(1)} GB
                      </div>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-5 rounded-xl border border-sky-200/80 dark:border-sky-900/70 bg-sky-50/50 dark:bg-sky-950/25 p-4 space-y-2.5 text-xs">
                  <div className="font-bold text-sky-900 dark:text-sky-200">
                    矩阵吸收（Matrix Absorption）推理优势
                  </div>
                  <div className="rounded-lg bg-white/85 dark:bg-slate-950/70 border border-sky-200/70 dark:border-sky-900 p-2.5 font-mono text-[11px] text-slate-800 dark:text-slate-200 leading-relaxed">
                    q_t^C · (W^(UK) · c_t^(KV))ᵀ = (q_t^C · W^(UK)) · (c_t^(KV))ᵀ
                  </div>
                  <ul className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed list-disc pl-4">
                    <li>
                      <strong>为何解耦 RoPE</strong>：位置旋转矩阵 R_t 夹在 Q 与 K 之间会破坏结合律，因此单独留出{' '}
                      <span className="font-mono font-semibold">d_h^R={mlaInput.ropeHeadDim}</span> 共享旋转键，主体内容走可吸收低秩潜空间{' '}
                      <span className="font-mono font-semibold">d_c={mlaInput.kvLoraRank}</span>。
                    </li>
                    <li>
                      <strong>HBM 带宽减免 {mlaResult.matrixAbsorptionHbmReductionRatio.toFixed(1)}×</strong>：Decode 每步直接读取压缩后的{' '}
                      <span className="font-mono font-semibold">{mlaResult.mla.elementsPerTokenPerLayer}</span> 维潜向量，无需在显存中物化{' '}
                      <span className="font-mono">{mlaResult.mha.elementsPerTokenPerLayer.toLocaleString('en-US')}</span> 维完整 K/V。
                    </li>
                  </ul>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ==================== 透镜 6：低精度数值格式位级解剖仪（FP32/BF16/FP16/FP8/NF4） ==================== */}
        {activeTab === 'precision' && (
          <section data-inspector-panel="precision" className="space-y-5">
            {/* 顶部：实数输入 + 典型边界预设 + NF4 块缩放 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
                <div className="lg:col-span-5 space-y-1.5">
                  <label
                    htmlFor="precision-value-input"
                    className="text-xs font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2"
                  >
                    <Binary className="w-4 h-4 text-rose-500" />
                    输入任意实数（或下方直接点击 0/1 位格子翻转）
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="precision-value-input"
                      data-precision-input="1"
                      type="text"
                      value={precisionText}
                      onChange={(e) => handlePrecisionTextChange(e.target.value)}
                      placeholder="例如 65504、448、57344、1e-5、3.14159"
                      className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/70 px-3.5 py-2 text-sm font-mono font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                    />
                    <button
                      type="button"
                      onClick={() => handleSelectPrecisionPreset(-precisionValue, formatInputFromNumber(-precisionValue))}
                      className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 hover:border-primary-400"
                      title="正负号取反"
                    >
                      ± 取反
                    </button>
                  </div>
                </div>

                {/* NF4 Block Absmax 缩放控制 */}
                <div className="lg:col-span-7 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">
                      NF4 Block Absmax 缩放上限（QLoRA 64-权重分块）
                    </span>
                    <span className="font-mono text-[11px] text-violet-600 dark:text-violet-400">
                      当前 ±{nf4BlockScale}（16 档 N(0,1) 分位点）
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {NF4_SCALE_PRESETS.map((sc) => (
                      <button
                        key={sc.value}
                        type="button"
                        data-nf4-scale={sc.value}
                        onClick={() => setNf4BlockScale(sc.value)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-semibold border transition-colors ${
                          nf4BlockScale === sc.value
                            ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 典型边界值一键切换（含 65504 / 448 / 57344 / 1e-5 / π / 70000） */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {PRECISION_PRESETS.map((preset) => {
                  const isCurrent =
                    Number.isFinite(precisionValue) &&
                    Math.abs(precisionValue - preset.value) <= Math.max(1e-9, Math.abs(preset.value) * 1e-5);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-precision-preset={preset.id}
                      onClick={() => handleSelectPrecisionPreset(preset.value, preset.valueLabel)}
                      className={`rounded-xl border px-3 py-2 text-left transition-all ${
                        isCurrent
                          ? 'border-rose-500 bg-rose-50/75 dark:bg-rose-950/40'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {preset.label}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs font-mono font-bold text-primary-600 dark:text-primary-400">
                        {preset.valueLabel}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* DeepSeek-V3/V4 工程实时诊断条 */}
              <div className="rounded-xl border border-primary-200/80 dark:border-primary-900/70 bg-primary-50/60 dark:bg-primary-950/30 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                <span className="font-bold text-primary-700 dark:text-primary-300 mr-1.5">
                  DeepSeek-V3/V4 FP8 诊断：
                </span>
                {precisionResult.deepseekInsight}
              </div>
            </div>

            {/* 交互式大号二进制位翻转工作台 + 误差对比图 */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4 min-w-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    交互式二进制位翻转解剖台（点击任意位 0 ↔ 1）
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300">
                      Sign 符号位
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300">
                      Exponent 指数位
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      Mantissa 尾数位
                    </span>
                  </div>
                </div>

                {/* 切换放大解剖的目标格式 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {precisionResult.allFormats.map((fmt) => (
                    <button
                      key={fmt.formatId}
                      type="button"
                      data-bit-focus-format={fmt.formatId}
                      onClick={() => setActiveBitFormat(fmt.formatId)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border transition-colors ${
                        activeBitFormat === fmt.formatId
                          ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {fmt.shortName} ({fmt.totalBits}b)
                    </button>
                  ))}
                </div>

                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-3 overflow-x-auto">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                    <span className="font-bold text-slate-900 dark:text-white">
                      {activeFormatDissection.name} · {activeFormatDissection.hexString}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {activeFormatDissection.formatId === 'nf4'
                        ? `码表索引 #${activeFormatDissection.expRaw} → ${NF4_QUANT_TABLE[activeFormatDissection.expRaw].toFixed(4)} × ${nf4BlockScale}`
                        : `Sign=${activeFormatDissection.signBit} · Exp=${activeFormatDissection.expRaw} (Bias=${activeFormatDissection.expBias}) · Mant=${activeFormatDissection.mantRaw}`}
                    </span>
                  </div>

                  <BitCellsStrip
                    dissection={activeFormatDissection}
                    size="lg"
                    onFlipBit={handleFlipBit}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                    <span className="font-mono text-slate-700 dark:text-slate-200">
                      还原值：<strong>{formatDecodedNumber(activeFormatDissection.decodedValue)}</strong>
                    </span>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activeFormatDissection.alertMessage}
                    </span>
                  </div>
                </div>
              </div>

              {/* 右列：5 种低精度格式量化相对误差图 */}
              <div className="lg:col-span-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    相对量化误差与上下溢告警（对数尺度）
                  </h3>
                  <span className="text-[10px] font-mono text-slate-400">越短越精准</span>
                </div>
                <PrecisionErrorSvg analysis={precisionResult} />
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed space-y-1">
                  <div>
                    <strong className="text-slate-900 dark:text-white">前向激活/权重为何偏爱 E4M3</strong>：
                    3 位尾数相对误差比 E5M2 小近一倍；配合 DeepSeek-V3/V4 细粒度 1×128 / 128×128 分块动态缩放，可规避 ±448 上限。
                  </div>
                  <div>
                    <strong className="text-slate-900 dark:text-white">反向梯度为何必须关注 E5M2 / 动态缩放</strong>：
                    梯度跨度常达 10⁻⁶~10⁴，E4M3 最小次正规数仅 2⁻⁹≈1.95×10⁻³，极易归零失真，需 E5M2（5 位指数）或在线分块缩放护航。
                  </div>
                </div>
              </div>
            </div>

            {/* 5 种低精度格式（BF16 / FP16 / FP8-E4M3 / FP8-E5M2 / NF4）并排精确解剖卡片 */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3">
              {precisionResult.lowPrecisionFormats.map((fmt) => {
                const badge = quantStatusBadge(fmt.status);
                return (
                  <div
                    key={fmt.formatId}
                    data-precision-card={fmt.formatId}
                    className={`rounded-2xl border p-4 space-y-3 min-w-0 bg-white dark:bg-slate-900/75 ${
                      fmt.status === 'overflow' || fmt.status === 'underflow'
                        ? 'border-rose-300 dark:border-rose-800/80'
                        : fmt.status === 'subnormal'
                        ? 'border-amber-300 dark:border-amber-800/80'
                        : 'border-slate-200/80 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {fmt.shortName}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                          {fmt.formatId === 'nf4'
                            ? '4-bit 非均匀分位'
                            : `1S + ${fmt.expBits}E + ${fmt.mantBits}M · ${fmt.hexString}`}
                        </div>
                      </div>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 ${badge.className}`}>
                        {badge.label}
                      </span>
                    </div>

                    {/* 可直接点击翻转的精简二进制位排布 */}
                    <div className="rounded-lg bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-2 overflow-x-auto">
                      <BitCellsStrip dissection={fmt} size="sm" onFlipBit={handleFlipBit} />
                      <div className="mt-1.5 text-[10px] font-mono text-slate-500 dark:text-slate-400 break-all">
                        {fmt.bitStringGrouped}
                      </div>
                    </div>

                    {/* 量化还原值与相对误差 */}
                    <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-2">
                        <div className="text-[9px] font-sans text-slate-400">量化还原值</div>
                        <div className="font-bold text-slate-900 dark:text-white truncate">
                          {formatDecodedNumber(fmt.decodedValue)}
                        </div>
                      </div>
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 p-2">
                        <div className="text-[9px] font-sans text-slate-400">相对误差</div>
                        <div
                          className={`font-bold truncate ${
                            fmt.status === 'overflow' || fmt.status === 'underflow'
                              ? 'text-rose-600 dark:text-rose-400'
                              : fmt.relErrorPct > 1
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {Number.isFinite(fmt.relErrorPct)
                            ? `${fmt.relErrorPct.toFixed(fmt.relErrorPct < 0.1 ? 3 : 2)}%`
                            : '∞'}
                        </div>
                      </div>
                    </div>

                    <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      {fmt.alertMessage}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* ==================== 透镜 7：PagedAttention & RadixAttention 前缀共享物理块 ==================== */}
        {activeTab === 'paged-kv' && (
          <section data-inspector-panel="paged-kv" className="space-y-5">
            {/* 顶部控制区：预设 + Block Size / MaxSeqLen / SharedPrefix + 并发队列微调 */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-5 space-y-4 min-w-0">
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Database className="w-4 h-4 text-teal-500" />
                      PagedAttention &amp; RadixAttention 显存参数
                    </h2>
                    <button
                      type="button"
                      onClick={() => handleSelectKvPreset(kvPresetId)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-primary-600 dark:hover:text-primary-400"
                    >
                      <RotateCcw className="w-3 h-3" />
                      重置预设
                    </button>
                  </div>

                  {/* 4 大场景预设 */}
                  <div className="grid grid-cols-2 gap-2">
                    {PAGED_KV_PRESETS.map((preset) => {
                      const active = kvPresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-kv-preset={preset.id}
                          onClick={() => handleSelectKvPreset(preset.id)}
                          className={`rounded-xl border px-3 py-2 text-left transition-all ${
                            active
                              ? 'border-teal-500 bg-teal-50/80 dark:bg-teal-950/40 text-teal-900 dark:text-teal-200'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                          }`}
                        >
                          <div className="text-xs font-semibold truncate">{preset.label}</div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {preset.badge}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Block Size 切换（8 / 16 / 32） */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">物理 Block 粒度（tokens / block）</span>
                      <span className="font-mono font-bold text-teal-600 dark:text-teal-400">
                        B = {kvInput.blockSize} tokens
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {KV_BLOCK_SIZES.map((bs) => (
                        <button
                          key={bs}
                          type="button"
                          data-kv-blocksize={bs}
                          onClick={() => setKvInput((prev) => ({ ...prev, blockSize: bs as KvBlockSize }))}
                          className={`py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                            kvInput.blockSize === bs
                              ? 'border-teal-500 bg-teal-50 dark:bg-teal-950/50 text-teal-700 dark:text-teal-300'
                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {bs} tokens
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Max Seq Len 切换（1024 / 2048 / 4096） */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">最大序列上限 max_seq_len</span>
                      <span className="font-mono font-bold text-rose-600 dark:text-rose-400">
                        {kvInput.maxSeqLen.toLocaleString('en-US')} tokens
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {KV_MAX_SEQ_OPTIONS.map((seq) => (
                        <button
                          key={seq}
                          type="button"
                          data-kv-maxseq={seq}
                          onClick={() => setKvInput((prev) => ({ ...prev, maxSeqLen: seq }))}
                          className={`py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                            kvInput.maxSeqLen === seq
                              ? 'border-rose-500 bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {seq}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 共享 System Prompt 前缀长度滑块 */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-300">共享 System Prompt 前缀</span>
                      <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {kvInput.sharedPrefixTokens} tok ({pagedKvResult.sharedFullPrefixBlocks} 满块
                        {pagedKvResult.unalignedPrefixRemainder > 0
                          ? ` + ${pagedKvResult.unalignedPrefixRemainder} 尾余`
                          : ''}
                        )
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={512}
                      step={8}
                      value={kvInput.sharedPrefixTokens}
                      aria-label="共享前缀 Token 数滑块"
                      onChange={(e) =>
                        setKvInput((prev) => ({
                          ...prev,
                          sharedPrefixTokens: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-emerald-600"
                    />
                  </div>

                  {/* 多并发请求队列动态长度与前缀开关 */}
                  <div className="space-y-2 pt-1">
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      并发请求队列（实时拖动生成长度 / 切换前缀复用）
                    </div>
                    <div className="space-y-2">
                      {kvInput.requests.map((req, idx) => (
                        <div
                          key={req.id}
                          className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-2.5 space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                              <span
                                className="w-2.5 h-2.5 rounded-full inline-block shrink-0"
                                style={{ backgroundColor: req.color }}
                              />
                              {req.label}
                            </span>
                            <button
                              type="button"
                              data-kv-req-share={req.id}
                              onClick={() =>
                                setKvInput((prev) => ({
                                  ...prev,
                                  requests: prev.requests.map((item, i) =>
                                    i === idx ? { ...item, usesSharedPrefix: !item.usesSharedPrefix } : item,
                                  ),
                                }))
                              }
                              className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold border transition-colors ${
                                req.usesSharedPrefix
                                  ? 'border-emerald-400 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                  : 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {req.usesSharedPrefix ? '共享前缀 ON' : '独立前缀 OFF'}
                            </button>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            <span className="shrink-0">生成 {req.generatedTokens} tok</span>
                            <input
                              type="range"
                              min={0}
                              max={256}
                              step={1}
                              value={req.generatedTokens}
                              aria-label={`${req.label} 生成 Token 长度滑块`}
                              onChange={(e) => {
                                const nextGen = Number(e.target.value);
                                setKvInput((prev) => ({
                                  ...prev,
                                  requests: prev.requests.map((item, i) =>
                                    i === idx ? { ...item, generatedTokens: nextGen } : item,
                                  ),
                                }));
                              }}
                              className="flex-1 accent-sky-600"
                            />
                            <span className="shrink-0 text-slate-700 dark:text-slate-300">
                              总计{' '}
                              {(req.usesSharedPrefix ? kvInput.sharedPrefixTokens : 0) +
                                req.uniquePromptTokens +
                                req.generatedTokens}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* 右列：4 KPI + 3 策略对比柱图 + GPU HBM 物理显存块矩阵 */}
              <div className="lg:col-span-7 space-y-4 min-w-0">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">连续预分配浪费</div>
                    <div className="mt-1 text-xl font-bold font-mono text-rose-600 dark:text-rose-400">
                      {pagedKvResult.strategies.contiguous.externalWasteRatePct.toFixed(1)}%
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {pagedKvResult.strategies.contiguous.allocatedBlocks} 物理块
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">vLLM 分页块数</div>
                    <div className="mt-1 text-xl font-bold font-mono text-sky-600 dark:text-sky-400">
                      {pagedKvResult.strategies.paged.allocatedBlocks}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      页尾内部碎片 {pagedKvResult.strategies.paged.internalFragRatePct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Radix 共享块数</div>
                    <div className="mt-1 text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
                      {pagedKvResult.strategies.radix.allocatedBlocks}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      较连续省 {pagedKvResult.strategies.radix.savingsVsContiguousPct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">逻辑显存放大倍率</div>
                    <div className="mt-1 text-xl font-bold font-mono text-violet-600 dark:text-violet-400">
                      {pagedKvResult.strategies.radix.logicalAmplificationRatio.toFixed(2)}×
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {pagedKvResult.sharedFullPrefixBlocks} 共享块 · Ref={pagedKvResult.sharedUserCount}
                    </div>
                  </div>
                </div>

                {/* 诊断横幅 */}
                <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-200 leading-relaxed">
                  <span className="font-bold text-emerald-700 dark:text-emerald-300 mr-1.5">
                    显存分配诊断：
                  </span>
                  {pagedKvResult.diagnosticNote}
                </div>

                {/* 三大策略显存占有对比条形图 */}
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      三大 KV Cache 分配策略对比（有效填充 vs 内部碎片 vs 外部预留浪费）
                    </h3>
                    <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      按 70B GQA-8 BF16 (Llama-4 参照) 估算 MB
                    </span>
                  </div>
                  <PagedKvStrategyCompareSvg result={pagedKvResult} />
                </div>

                {/* GPU HBM 物理显存块网格 SVG */}
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      GPU HBM 物理显存块矩阵（Block Table 实时映射）
                    </h3>
                    <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-800 p-0.5 bg-slate-50 dark:bg-slate-950/60">
                      <button
                        type="button"
                        data-kv-pool-mode="radix"
                        onClick={() => {
                          setKvPoolMode('radix');
                          setInspectedKvBlock(null);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                          kvPoolMode === 'radix'
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        RadixAttention ({pagedKvResult.strategies.radix.allocatedBlocks} 块)
                      </button>
                      <button
                        type="button"
                        data-kv-pool-mode="paged"
                        onClick={() => {
                          setKvPoolMode('paged');
                          setInspectedKvBlock(null);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                          kvPoolMode === 'paged'
                            ? 'bg-sky-600 text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        vLLM Paged ({pagedKvResult.strategies.paged.allocatedBlocks} 块)
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <div className="min-w-[520px]">
                      <PagedKvPoolSvg
                        result={pagedKvResult}
                        poolMode={kvPoolMode}
                        selectedBlockId={inspectedKvBlock?.blockId ?? null}
                        onSelectBlock={setInspectedKvBlock}
                      />
                    </div>
                  </div>

                  {/* 图例与选中物理块探针 */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2.5 text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> 共享前缀块 (Ref&gt;1)
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" /> 私有 Prompt / Decode 块
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-rose-400/50 inline-block" /> 尾块内部碎片
                      </span>
                    </div>
                    {inspectedKvBlock && (
                      <div
                        data-kv-block-probe="1"
                        className="font-mono text-slate-700 dark:text-slate-200"
                      >
                        物理块 #{inspectedKvBlock.blockId} · {inspectedKvBlock.logicalSpanLabel} · 填充{' '}
                        {inspectedKvBlock.filledTokens}/{inspectedKvBlock.capacityTokens} tok · RefCount=
                        {inspectedKvBlock.refCount}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* 逻辑页表 -> 物理块 ID 映射明细表 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Logical-to-Physical Block Table（每路请求逻辑页 → HBM 物理块号映射）
                </h3>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  绿色前缀块多请求共用同一物理地址（Copy-on-Write 写时复制保护）
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs font-mono">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400 font-sans">
                      <th className="py-1.5 text-left font-semibold">并发请求</th>
                      <th className="py-1.5 text-right font-semibold">真实长度</th>
                      <th className="py-1.5 text-right font-semibold">连续块</th>
                      <th className="py-1.5 text-right font-semibold">Paged 块</th>
                      <th className="py-1.5 text-right font-semibold">尾块碎片</th>
                      <th className="py-1.5 text-left pl-4 font-semibold">Radix 物理块映射（共享 + 私有）</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {pagedKvResult.requestMappings.map((m) => (
                      <tr key={m.requestId}>
                        <td className="py-2 font-sans font-semibold text-slate-800 dark:text-slate-200">
                          <span
                            className="inline-block w-2 h-2 rounded-full mr-1.5"
                            style={{ backgroundColor: m.color }}
                          />
                          {m.label}
                        </td>
                        <td className="py-2 text-right text-slate-700 dark:text-slate-300">
                          {m.totalActiveTokens} tok
                        </td>
                        <td className="py-2 text-right text-rose-600 dark:text-rose-400">
                          {m.contiguousBlocks}
                        </td>
                        <td className="py-2 text-right text-sky-600 dark:text-sky-400">
                          {m.pagedBlocks}
                        </td>
                        <td className="py-2 text-right text-amber-600 dark:text-amber-400">
                          {m.internalFragTokens} tok
                        </td>
                        <td className="py-2 pl-4">
                          <div className="flex flex-wrap items-center gap-1">
                            {m.radixSharedBlockIds.length > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-bold text-[10px]">
                                共享 P#0..P#{m.radixSharedBlockIds[m.radixSharedBlockIds.length - 1]} (
                                {m.radixSharedBlockIds.length} 块 · Ref={pagedKvResult.sharedUserCount})
                              </span>
                            )}
                            {m.radixPrivateBlockIds.slice(0, 8).map((pid) => (
                              <span
                                key={pid}
                                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-[10px]"
                              >
                                #{pid}
                              </span>
                            ))}
                            {m.radixPrivateBlockIds.length > 8 && (
                              <span className="text-[10px] text-slate-400">
                                +{m.radixPrivateBlockIds.length - 8} 块
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* ==================== 透镜 8：DeepSeek MTP & EAGLE 树状投机解码显微镜 ==================== */}
        {activeTab === 'mtp-tree' && (
          <section data-inspector-panel="mtp-tree" className="space-y-5">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* 左列：预设 + 4 大物理参数滑块 */}
              <div className="lg:col-span-4 space-y-4 min-w-0">
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <GitBranch className="w-4 h-4 text-indigo-500" />
                      MTP / EAGLE 投机解码参数
                    </h2>
                    <button
                      type="button"
                      onClick={() => handleSelectMtpPreset(mtpPresetId)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-primary-600 dark:hover:text-primary-400"
                    >
                      <RotateCcw className="w-3 h-3" />
                      重置
                    </button>
                  </div>

                  {/* 4 大工程预设 */}
                  <div className="space-y-1.5">
                    {MTP_PRESETS.map((preset) => {
                      const active = mtpPresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          data-mtp-preset={preset.id}
                          onClick={() => handleSelectMtpPreset(preset.id)}
                          className={`w-full text-left rounded-xl border px-3 py-2 transition-all ${
                            active
                              ? 'border-indigo-500 bg-indigo-50/75 dark:bg-indigo-950/40'
                              : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 dark:text-white">
                              {preset.label}
                            </span>
                            <span className="text-[10px] font-mono text-indigo-600 dark:text-indigo-400">
                              {preset.badge}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                            {preset.description}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* 4 大核心滑块 */}
                  <div className="space-y-3 pt-1">
                    {/* α 单步草稿接受率 */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">单步草稿接受率 α</span>
                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                          {mtpInput.alpha.toFixed(2)}
                          {mtpInput.branchFactorB > 1 ? ` → α_eff=${mtpResult.effectiveAlpha.toFixed(2)}` : ''}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.3}
                        max={0.95}
                        step={0.01}
                        value={mtpInput.alpha}
                        aria-label="单步草稿接受率 α 滑块"
                        onChange={(e) =>
                          setMtpInput((prev) => ({ ...prev, alpha: Number(e.target.value) }))
                        }
                        className="w-full accent-emerald-600"
                      />
                    </div>

                    {/* K 投机深度 */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">投机深度 K (步数)</span>
                        <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                          K = {mtpInput.specDepthK} 步（最佳 K* = {mtpResult.optimalK}）
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={8}
                        step={1}
                        value={mtpInput.specDepthK}
                        aria-label="投机深度 K 滑块"
                        onChange={(e) =>
                          setMtpInput((prev) => ({ ...prev, specDepthK: Number(e.target.value) }))
                        }
                        className="w-full accent-sky-600"
                      />
                    </div>

                    {/* B 树状分支因子 */}
                    <div className="space-y-1.5">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">树状分支因子 B</span>
                        <span className="font-mono font-bold text-violet-600 dark:text-violet-400">
                          B = {mtpInput.branchFactorB} ({mtpInput.branchFactorB === 1 ? '链式' : '树状并行'})
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {[1, 2, 3, 4].map((b) => (
                          <button
                            key={b}
                            type="button"
                            data-mtp-branch={b}
                            onClick={() => setMtpInput((prev) => ({ ...prev, branchFactorB: b }))}
                            className={`py-1 rounded-lg text-[11px] font-mono font-semibold border transition-colors ${
                              mtpInput.branchFactorB === b
                                ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300'
                                : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            B={b}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* c 草稿相对耗时开销比 */}
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="font-medium text-slate-700 dark:text-slate-300">草稿单步相对耗时比 c</span>
                        <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                          c = {mtpInput.draftCostRatioC.toFixed(2)} ({(mtpInput.draftCostRatioC * 100).toFixed(0)}%)
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.01}
                        max={0.25}
                        step={0.01}
                        value={mtpInput.draftCostRatioC}
                        aria-label="草稿头相对耗时开销比 c 滑块"
                        onChange={(e) =>
                          setMtpInput((prev) => ({ ...prev, draftCostRatioC: Number(e.target.value) }))
                        }
                        className="w-full accent-amber-500"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* 右列：4 KPI + 诊断横幅 + 加速比拐点曲线 + 候选 Token 验证树 */}
              <div className="lg:col-span-8 space-y-4 min-w-0">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">单轮期望产出 E[tok]</div>
                    <div className="mt-1 text-xl font-bold font-mono text-sky-600 dark:text-sky-400">
                      {mtpResult.expectedTokens.toFixed(2)}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      链式基准 {mtpResult.chainExpectedTokens.toFixed(2)} tok
                    </div>
                  </div>
                  <div
                    data-mtp-speedup-card="1"
                    className={`rounded-2xl border p-3.5 bg-white dark:bg-slate-900/75 ${
                      mtpResult.isNegativeOptimization
                        ? 'border-rose-400 dark:border-rose-700'
                        : 'border-slate-200/80 dark:border-slate-800'
                    }`}
                  >
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">端到端挂钟加速比</div>
                    <div
                      className={`mt-1 text-xl font-bold font-mono ${
                        mtpResult.isNegativeOptimization
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {mtpResult.speedup.toFixed(2)}×
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      单轮开销 {mtpResult.roundCost.toFixed(2)} (树+{mtpResult.treeOverhead.toFixed(2)})
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>理论最优拐点 K*</span>
                      {mtpResult.optimalK > 0 && mtpResult.optimalK !== mtpInput.specDepthK && (
                        <button
                          type="button"
                          data-mtp-jump-opt="1"
                          onClick={() =>
                            setMtpInput((prev) => ({ ...prev, specDepthK: mtpResult.optimalK }))
                          }
                          className="text-[10px] font-semibold text-violet-600 dark:text-violet-400 hover:underline"
                        >
                          跳至 K*
                        </button>
                      )}
                    </div>
                    <div className="mt-1 text-xl font-bold font-mono text-violet-600 dark:text-violet-400">
                      {mtpResult.optimalK === 0 ? '关闭投机' : `K* = ${mtpResult.optimalK}`}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      峰值 {mtpResult.optimalSpeedup.toFixed(2)}×
                    </div>
                  </div>
                  <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">盈亏平衡接受率 α_min</div>
                    <div className="mt-1 text-xl font-bold font-mono text-amber-600 dark:text-amber-400">
                      {mtpResult.breakEvenAlpha >= 1
                        ? '无法回本'
                        : `${(mtpResult.breakEvenAlpha * 100).toFixed(1)}%`}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                      并行验证树 {mtpResult.totalTreeNodes} 候选节点
                    </div>
                  </div>
                </div>

                {/* 诊断横幅（负优化标红，健康加速标绿） */}
                <div
                  data-mtp-diagnostic="1"
                  className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                    mtpResult.isNegativeOptimization
                      ? 'border-rose-300 dark:border-rose-800 bg-rose-50/75 dark:bg-rose-950/35 text-rose-900 dark:text-rose-200'
                      : 'border-indigo-200/80 dark:border-indigo-900/70 bg-indigo-50/60 dark:bg-indigo-950/30 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  {mtpResult.diagnosticNote}
                </div>

                {/* SVG 8A：投机深度 K 扫描加速比拐点与负优化边界 */}
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      加速比随投机深度 K 变化曲线（点击圆点切换 K，识别负优化物理边界）
                    </h3>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                      <span className="text-sky-600">┅ 链式 B=1</span>
                      <span className="text-emerald-600 font-bold">━ 当前 B={mtpInput.branchFactorB}</span>
                      <span className="text-violet-600">○ 最优 K*</span>
                    </div>
                  </div>
                  <MtpSpeedupCurveSvg
                    result={mtpResult}
                    onSelectDepthK={(k) => setMtpInput((prev) => ({ ...prev, specDepthK: k }))}
                  />
                </div>

                {/* SVG 8B：候选 Token 验证树 */}
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Target LLM 单轮树状注意力并行验证拓扑（展示前 {mtpResult.visualTreeDepth} 层）
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> 接受草稿
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" /> +1 奖励/纠偏词
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> 拒绝节点
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-sm bg-slate-300 dark:bg-slate-600 inline-block" /> 剪枝分支
                      </span>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <div className="min-w-[500px]">
                      <MtpVerificationTreeSvg
                        result={mtpResult}
                        selectedNodeId={inspectedTreeNode?.id ?? null}
                        onSelectNode={setInspectedTreeNode}
                      />
                    </div>
                  </div>

                  {inspectedTreeNode && (
                    <div
                      data-mtp-node-probe="1"
                      className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 px-3.5 py-2 text-xs font-mono text-slate-700 dark:text-slate-200 flex flex-wrap items-center justify-between gap-2"
                    >
                      <span>
                        节点 [{inspectedTreeNode.token}] · Depth {inspectedTreeNode.depth} · Branch #{inspectedTreeNode.branchIndex}
                      </span>
                      <span>
                        状态: {inspectedTreeNode.status} · Draft q={(inspectedTreeNode.draftProb * 100).toFixed(1)}% · Target p=
                        {(inspectedTreeNode.targetProb * 100).toFixed(1)}%
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ==================== 第一性原理公式与站内深文直达 ==================== */}
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-primary-500" />
                第一性原理核心公式与站内深度精读直达
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                所有交互曲线由浏览器实时演算，直连站内 DeepSeek-V4 / V4.1-Flash 与 FWEM 原文深度解析
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/calculators"
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline"
              >
                <Cpu className="w-3.5 h-3.5" />
                分布式训练计算器
              </Link>
              <span className="text-slate-300 dark:text-slate-700">|</span>
              <Link
                to="/benchmarks"
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline"
              >
                <Sparkles className="w-3.5 h-3.5" />
                模型帕累托竞技场
              </Link>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs font-mono">
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                1. Byte-level BPE 压缩比与 1M 调用成本
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Bytes/Token = UTF8_Bytes / N_tokens；1M 调用输入成本 = N_tokens × Price($/1M tok)。词表中文/缩进覆盖越高，Token 税越低。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                2. YaRN 分段插值与注意力温度缩放（arXiv:2309.00071）
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                θ&apos;ⱼ = (1−γ(rⱼ))·(θⱼ/s) + γ(rⱼ)·θⱼ，波长 λ&apos;ⱼ = 2π/θ&apos;ⱼ，温度补偿 √(1/t) = 0.1·ln(s)+1。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                3. DeepSeek 无辅助损失 MoE 负载均衡（arXiv:2408.15664）
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                选路 TopK(sᵢ + bᵢ)，门控权重仅用 sᵢ（0% 主梯度干扰）；每步动态更新 bᵢ ← bᵢ + γ·sign(c̄ − cᵢ)。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                4. 温度缩放、Min-P 截断与香农熵
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Pᵢ = softmax(zᵢ/T)；Min-P 保留 Pᵢ ≥ p_min·P_max；重归一化后香农熵 H(p) = −Σ pᵢ log₂ pᵢ，PPL = 2^H。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                5. DeepSeek MLA 低秩压缩与矩阵吸收（arXiv:2405.04434）
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                每 Token 仅存 c_t^(KV)∈ℝ^(d_c) 与解耦 k_t^R∈ℝ^(d_h^R)；Decode 吸收 W^(UK) 进 Q 投影，HBM 带宽直降 2·n_h·d_h/(d_c+d_h^R)。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                6. OCP FP8 (E4M3FN / E5M2) 与 QLoRA NF4
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                (−1)^s·2^(e−bias)·(1+m/2^M)：E4M3FN 上限 448（无 Inf，高精度前向）；E5M2 上限 57344（大动态梯度）；NF4 按 N(0,1) 分位量化。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                7. PagedAttention &amp; RadixAttention 物理块复用
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                Paged 分页将外部预留归零、尾块内部碎片封顶 &lt;B tok；Radix 前缀树以 RefCount&gt;1 + CoW 多路共享 System Prompt 物理块。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                8. DeepSeek MTP &amp; EAGLE 树状投机解码加速比
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                E[tok] = (1−α_eff^(K+1))/(1−α_eff)，Speedup = E[tok]/(1 + K·c + treeOverhead)；α 过低或 K 过深时坠入 &lt;1× 负优化区。
              </div>
            </div>
          </div>

          {/* 站内深度文章直达卡片 */}
          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-3 gap-3 pt-1">
            {INSPECTOR_ARTICLE_CITATIONS.map((article) => (
              <Link
                key={article.id}
                to={article.url}
                data-inspector-citation={article.url}
                className="group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-primary-400 dark:hover:border-primary-600 p-3.5 transition-all flex flex-col justify-between gap-2"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300">
                      {article.paperRef}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-primary-500 group-hover:translate-x-0.5 transition-all" />
                  </div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400">
                    {article.title}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {article.highlight}
                  </p>
                </div>
                <span className="text-[11px] font-mono text-primary-600 dark:text-primary-400">
                  直达站内深文 {article.url} →
                </span>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};

export default ModelInspector;
