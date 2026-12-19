import React, { useCallback, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  Copy,
  Cpu,
  Filter,
  Flame,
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
import {
  BPE_MODEL_PROFILES,
  BPE_PRESETS,
  BpeAnalysisResult,
  BpeModelId,
  BpePresetId,
  BpeToken,
  INSPECTOR_ARTICLE_CITATIONS,
  InspectorTabId,
  MoeSimInput,
  MoeSimResult,
  MoeStrategySummary,
  RopeAnalysisResult,
  RopeInput,
  RopeStrategy,
  SAMPLING_PRESETS,
  SamplingAnalysisResult,
  SamplingInput,
  SamplingPresetId,
  TokenFilterStatus,
  analyzeBpeText,
  analyzeRopeSpectrum,
  analyzeSamplingDistribution,
  buildInspectorPoroPrompt,
  buildInspectorReportMarkdown,
  normalizeInspectorTab,
  simulateMoeRouting,
} from '../utils/inspectorMath';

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
  id: InspectorTabId;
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
];

const CONTEXT_STEPS = [4096, 16384, 32768, 65536, 131072, 262144, 1048576];
const BASE_THETA_PRESETS = [
  { value: 10_000, label: '10K (Llama-2)' },
  { value: 500_000, label: '500K (Llama-3)' },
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
  const padL = 112;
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
// 主页面组件：ModelInspector
// ============================================================================

const ModelInspector: React.FC = () => {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  // 所有 Hook 严格声明在顶部，无条件调用、无早返回
  usePageMeta({
    title: '大模型内部机制显微镜 · DevLog',
    description:
      '纯前端实时交互的大模型内部机制显微镜：BPE 分词与 Token 税、RoPE/NTK/YaRN 旋转波长衰减谱、DeepSeek 无辅助损失 MoE 负载均衡热力图与 Logits 采样截断分布仪。',
  });

  const activeTab: InspectorTabId = useMemo(
    () => normalizeInspectorTab(searchParams.get('tab')),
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

  const [copiedReport, setCopiedReport] = useState(false);

  // 实时纯前端确定性计算
  const bpeResult = useMemo(() => analyzeBpeText(bpeText, bpeModelId), [bpeText, bpeModelId]);
  const ropeResult = useMemo(() => analyzeRopeSpectrum(ropeInput), [ropeInput]);
  const moeResult = useMemo(() => simulateMoeRouting(moeInput), [moeInput]);
  const samplingResult = useMemo(() => analyzeSamplingDistribution(samplingInput), [samplingInput]);

  const inspectedToken: BpeToken | null = useMemo(() => {
    if (bpeResult.tokens.length === 0) return null;
    if (inspectedTokenIdx === null || inspectedTokenIdx >= bpeResult.tokens.length) {
      return bpeResult.tokens[0];
    }
    return bpeResult.tokens[inspectedTokenIdx];
  }, [bpeResult.tokens, inspectedTokenIdx]);

  const handleTabChange = useCallback(
    (tab: InspectorTabId) => {
      const next = new URLSearchParams(searchParams);
      next.set('tab', tab);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleSelectBpePreset = useCallback((id: BpePresetId) => {
    const preset = BPE_PRESETS.find((p) => p.id === id);
    if (!preset) return;
    setBpePresetId(id);
    setBpeText(preset.text);
    setInspectedTokenIdx(0);
  }, []);

  const handleCopyReport = useCallback(async () => {
    const md = buildInspectorReportMarkdown({
      bpe: bpeResult,
      ropeInput,
      rope: ropeResult,
      moeInput,
      moe: moeResult,
      samplingInput,
      sampling: samplingResult,
    });
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedReport(true);
      showToast('已复制《大模型内部机制显微镜诊断报告》', 'success');
      window.setTimeout(() => setCopiedReport(false), 1800);
    } else {
      showToast('剪贴板写入失败，请手动复制', 'error');
    }
  }, [bpeResult, ropeInput, ropeResult, moeInput, moeResult, samplingInput, samplingResult, showToast]);

  const handleAskPoro = useCallback(() => {
    const question = buildInspectorPoroPrompt(activeTab, {
      bpe: bpeResult,
      ropeInput,
      rope: ropeResult,
      moeInput,
      moe: moeResult,
      samplingInput,
      sampling: samplingResult,
    });
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    showToast('已将当前显微镜实测参数发送给小魄罗拆解', 'success');
  }, [activeTab, bpeResult, ropeInput, ropeResult, moeInput, moeResult, samplingInput, samplingResult, showToast]);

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
                  Byte-BPE · RoPE/YaRN · Aux-Free MoE · Top-P/Min-P
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                大模型内部机制可视化显微镜
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                100% 浏览器纯前端实时数学仿真（零服务端开销 · 原生 SVG 60fps）：像拆解精密光学仪器一样，直观透视{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">Byte-BPE</span> 多语种 Token 税、
                <span className="font-mono text-slate-800 dark:text-slate-200">RoPE/YaRN</span> 旋转频率衰减、
                <span className="font-mono text-slate-800 dark:text-slate-200">DeepSeek Aux-Free MoE</span> 路由热力图与{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">Logits</span> 采样截断分布。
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

          {/* 四大显微镜切换 Tab */}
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
                  className={`text-left rounded-xl border p-3.5 transition-all ${
                    active
                      ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-950/35 ring-1 ring-primary-500/30'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {tab.badge}
                    </span>
                    {tab.id === 'bpe' && <Type className="w-4 h-4 text-sky-500 shrink-0" />}
                    {tab.id === 'rope' && <Waves className="w-4 h-4 text-emerald-500 shrink-0" />}
                    {tab.id === 'moe' && <Layers className="w-4 h-4 text-violet-500 shrink-0" />}
                    {tab.id === 'sampling' && <Filter className="w-4 h-4 text-amber-500 shrink-0" />}
                  </div>
                  <div
                    className={`mt-1 text-xs font-semibold ${
                      active ? 'text-primary-700 dark:text-primary-300' : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">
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
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Token 总数 ({bpeResult.model.shortName})</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {bpeResult.tokenCount}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {bpeResult.charCount} 字符 · {bpeResult.utf8ByteCount} UTF-8 Bytes
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">UTF-8 压缩比 (Bytes/Token)</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
                    {bpeResult.bytesPerToken.toFixed(2)}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    {bpeResult.charsPerToken.toFixed(2)} 字符/Token（越高越省）
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">相对英文基准 Token 税</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    {bpeResult.tokenTaxVsEnglish.toFixed(2)}×
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    英文散文基准 ≈ 4.00 Bytes/Token
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">词表规模</div>
                  <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {(bpeResult.model.vocabSize / 1000).toFixed(0)}K
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {bpeResult.model.tokenizerFamily}
                  </div>
                </div>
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

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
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
          </div>

          {/* 站内深度文章直达卡片 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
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
