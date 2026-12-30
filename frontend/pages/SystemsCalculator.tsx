import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as m from 'motion/react-m';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Bot,
  Calculator,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Cpu,
  Database,
  Download,
  FlaskConical,
  Gauge,
  HardDrive,
  Layers,
  Network,
  Scale,
  Server,
  Sparkles,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { useToast } from '../components/Toast';
import {
  RollingNumber,
  SPRING_TABS,
  SpotlightCard,
  useMotion,
} from '../components/motion';
import { copyToClipboard } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';
import {
  CLUSTER_GPU_SPECS,
  COLLECTIVE_PRESETS,
  COMMERCIAL_API_PRESETS,
  ClusterGpuId,
  CollectiveAlgo,
  CollectiveInput,
  CollectiveOp,
  CollectiveResult,
  OptimizerKind,
  RecomputeMode,
  RetrievalTcoInput,
  RetrievalTcoResult,
  SERVING_GPU_SPECS,
  SERVING_MODEL_PRESETS,
  SYSTEM_ARTICLE_CITATIONS,
  ServingGpuId,
  ServingKvPrecision,
  ServingRoiInput,
  ServingRoiResult,
  ServingWeightPrecision,
  TRAINING_MODEL_PRESETS,
  TrainingPlanInput,
  TrainingPlanResult,
  TrainingPrecision,
  VECTOR_QUANT_SPECS,
  VectorDim,
  VectorQuantization,
  ZeroStage,
  buildClusterReportMarkdown,
  buildSystemCalcPoroPrompt,
  calculateCollectiveBottleneck,
  calculateRetrievalTco,
  calculateServingRoi,
  calculateTrainingPlan,
} from '../utils/clusterFormulas';
import {
  ExtendedCalculatorTabId,
  PD_INTERCONNECT_SPECS,
  PD_MODEL_PRESETS,
  PdDisaggInput,
  PdDisaggResult,
  PdInterconnectId,
  PdKvPrecision,
  PdModelPresetId,
  QUANT_COMBO_PRESETS,
  QUANT_GPU_SPECS,
  QuantComboId,
  QuantCompareInput,
  QuantCompareResult,
  QuantGpuId,
  buildPdAndQuantReportMarkdown,
  buildPdQuantPoroPrompt,
  calculatePdDisaggregation,
  calculateQuantPareto,
  normalizeExtendedCalculatorTab,
} from '../utils/pdAndQuantSim';

// ============================================================================
// 辅助格式化工具
// ============================================================================

function formatGB(gb: number): string {
  if (gb >= 1000) return `${(gb / 1024).toFixed(2)} TB`;
  if (gb >= 100) return `${gb.toFixed(1)} GB`;
  return `${gb.toFixed(2)} GB`;
}

function formatUsd(usd: number): string {
  if (usd >= 1_000_000) return `$${(usd / 1_000_000).toFixed(2)}M`;
  if (usd >= 10_000) return `$${(usd / 1_000).toFixed(1)}K`;
  if (usd >= 100) return `$${Math.round(usd).toLocaleString('en-US')}`;
  return `$${usd.toFixed(1)}`;
}

function formatDocCountCn(n: number): string {
  if (n >= 10_000_000) return `${(n / 10_000).toFixed(0)} 万段`;
  if (n >= 1_000_000) return `${(n / 10_000).toFixed(0)} 万段`;
  return `${(n / 10_000).toFixed(n < 100_000 ? 1 : 0)} 万段`;
}

function formatTokensShort(tokens: number): string {
  if (tokens >= 1e9) return `${(tokens / 1e9).toFixed(2)}B`;
  if (tokens >= 1e6) return `${(tokens / 1e6).toFixed(tokens >= 1e8 ? 0 : 1)}M`;
  if (tokens >= 1e3) return `${(tokens / 1e3).toFixed(0)}K`;
  return `${Math.round(tokens)}`;
}

function formatReqCountShort(reqs: number): string {
  if (reqs >= 1e6) return `${(reqs / 1e6).toFixed(reqs >= 1e7 ? 0 : 1)}M`;
  if (reqs >= 1e3) return `${(reqs / 1e3).toFixed(reqs >= 1e5 ? 0 : 1)}K`;
  return `${Math.round(reqs)}`;
}

// ============================================================================
// 原生 SVG 1：单卡显存五维堆叠条形图 + OOM 红线
// ============================================================================

interface MemoryStackedSvgProps {
  result: TrainingPlanResult;
}

const MEMORY_SEGMENTS = [
  { key: 'weightsGB' as const, label: '模型参数', color: '#0284c7', bgClass: 'bg-sky-600' },
  { key: 'gradientsGB' as const, label: '梯度', color: '#7c3aed', bgClass: 'bg-violet-600' },
  { key: 'optimizerGB' as const, label: '优化器状态', color: '#f59e0b', bgClass: 'bg-amber-500' },
  { key: 'activationsGB' as const, label: '激活值', color: '#10b981', bgClass: 'bg-emerald-500' },
  { key: 'commBufferGB' as const, label: '通信 Buffer', color: '#64748b', bgClass: 'bg-slate-500' },
];

const MemoryStackedSvg: React.FC<MemoryStackedSvgProps> = ({ result }) => {
  const cap = result.vramCapacityGB;
  const total = result.memory.totalPerGpuGB;
  const axisMax = Math.max(cap * 1.18, total * 1.12);
  const svgW = 680;
  const svgH = 128;
  const padL = 16;
  const padR = 16;
  const barW = svgW - padL - padR;
  const barY = 38;
  const barH = 38;

  const toX = (gb: number) => padL + (Math.min(gb, axisMax) / axisMax) * barW;
  const oomLineX = toX(cap);

  let cursor = 0;
  const rects = MEMORY_SEGMENTS.map((seg) => {
    const val = result.memory[seg.key];
    const x = toX(cursor);
    const nextX = toX(cursor + val);
    cursor += val;
    return {
      ...seg,
      val,
      x,
      width: Math.max(0, nextX - x),
      pct: total > 0 ? (val / total) * 100 : 0,
    };
  });

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((r) => axisMax * r);

  return (
    <div className="space-y-3">
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className="w-full h-auto block select-none"
        role="img"
        aria-label={`单卡显存五维分布图：总占用 ${total.toFixed(1)} GB，显卡上限 ${cap} GB`}
      >
        {/* 轨道背景 */}
        <rect
          x={padL}
          y={barY}
          width={barW}
          height={barH}
          rx={8}
          className="fill-slate-100 dark:fill-slate-800/80"
        />

        {/* 五维堆叠块 */}
        <clipPath id="vram-bar-clip">
          <rect x={padL} y={barY} width={barW} height={barH} rx={8} />
        </clipPath>
        <g clipPath="url(#vram-bar-clip)">
          {rects.map((r) =>
            r.width > 0.5 ? (
              <rect key={r.key} x={r.x} y={barY} width={r.width} height={barH} fill={r.color}>
                <title>{`${r.label}: ${r.val.toFixed(2)} GB (${r.pct.toFixed(1)}%)`}</title>
              </rect>
            ) : null,
          )}
        </g>

        {/* OOM 显存上限红线 */}
        <line
          x1={oomLineX}
          y1={barY - 14}
          x2={oomLineX}
          y2={barY + barH + 10}
          stroke={result.isOom ? '#e11d48' : '#0f172a'}
          strokeWidth={2}
          strokeDasharray="4 3"
          className={result.isOom ? '' : 'dark:stroke-slate-300'}
        />
        <text
          x={Math.min(svgW - 86, Math.max(padL + 4, oomLineX - 44))}
          y={18}
          className={`text-[11px] font-semibold font-mono ${
            result.isOom ? 'fill-rose-600 dark:fill-rose-400' : 'fill-slate-700 dark:fill-slate-300'
          }`}
        >
          VRAM 上限 {cap}GB
        </text>

        {/* 底部刻度 */}
        {ticks.map((t, idx) => {
          const tx = toX(t);
          return (
            <g key={idx}>
              <line
                x1={tx}
                y1={barY + barH + 4}
                x2={tx}
                y2={barY + barH + 9}
                className="stroke-slate-300 dark:stroke-slate-700"
              />
              <text
                x={idx === ticks.length - 1 ? tx - 26 : tx}
                y={barY + barH + 24}
                className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
              >
                {t.toFixed(0)}G
              </text>
            </g>
          );
        })}
      </svg>

      {/* 五维数值图例 */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {rects.map((r) => (
          <div
            key={r.key}
            className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3 py-2"
          >
            <div className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
              <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${r.bgClass}`} />
              <span className="truncate">{r.label}</span>
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-1 font-mono tabular-nums">
              <span className="text-sm font-bold text-slate-900 dark:text-white">{r.val.toFixed(2)}G</span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">{r.pct.toFixed(0)}%</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// ============================================================================
// 原生 SVG 2：集合通信 Ring vs Tree 扫频有效带宽对比图
// ============================================================================

interface CollectiveSweepSvgProps {
  result: CollectiveResult;
  activeSizeMB: number;
}

const CollectiveSweepSvg: React.FC<CollectiveSweepSvgProps> = ({ result, activeSizeMB }) => {
  const points = result.sweepCurve;
  const svgW = 660;
  const svgH = 220;
  const padL = 52;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxBw = Math.max(
    10,
    result.bottleneckLinkGBs * 1.08,
    ...points.map((p) => Math.max(p.ringBusBwGBs, p.treeBusBwGBs)),
  );

  const mapX = (idx: number) => padL + (idx / Math.max(1, points.length - 1)) * plotW;
  const mapY = (bw: number) => padT + (1 - Math.min(bw, maxBw) / maxBw) * plotH;

  const ringPath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(idx).toFixed(1)} ${mapY(p.ringBusBwGBs).toFixed(1)}`)
    .join(' ');
  const treePath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(idx).toFixed(1)} ${mapY(p.treeBusBwGBs).toFixed(1)}`)
    .join(' ');

  const linkLineY = mapY(result.bottleneckLinkGBs);
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => maxBw * r);

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      aria-label="Ring 与 Tree 集合通信在不同消息体量下的 busbw 对比曲线"
    >
      {/* 水平网格 */}
      {yTicks.map((val, i) => {
        const y = mapY(val);
        return (
          <g key={i}>
            <line
              x1={padL}
              y1={y}
              x2={svgW - padR}
              y2={y}
              className="stroke-slate-200/80 dark:stroke-slate-800"
              strokeDasharray={i === 0 ? undefined : '3 3'}
            />
            <text
              x={padL - 8}
              y={y + 3}
              textAnchor="end"
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {val.toFixed(0)}
            </text>
          </g>
        );
      })}

      {/* 瓶颈链路物理上限线 */}
      <line
        x1={padL}
        y1={linkLineY}
        x2={svgW - padR}
        y2={linkLineY}
        stroke="#f59e0b"
        strokeWidth={1.5}
        strokeDasharray="5 4"
      />
      <text
        x={svgW - padR - 4}
        y={Math.max(padT + 10, linkLineY - 5)}
        textAnchor="end"
        className="text-[10px] font-mono fill-amber-600 dark:fill-amber-400 font-semibold"
      >
        物理链路天花板 {result.bottleneckLinkGBs.toFixed(0)} GB/s
      </text>

      {/* Ring & Tree 折线 */}
      <path d={ringPath} fill="none" stroke="#0284c7" strokeWidth={2.5} strokeLinejoin="round" />
      <path d={treePath} fill="none" stroke="#10b981" strokeWidth={2.5} strokeLinejoin="round" strokeDasharray="6 3" />

      {/* 节点与 X 轴标签 */}
      {points.map((p, idx) => {
        const cx = mapX(idx);
        const isClosest =
          Math.abs(Math.log2(p.sizeMB) - Math.log2(Math.max(1, activeSizeMB))) <= 1.05;
        return (
          <g key={p.sizeMB}>
            <circle
              cx={cx}
              cy={mapY(p.ringBusBwGBs)}
              r={isClosest ? 4.5 : 3}
              fill="#0284c7"
              className="stroke-white dark:stroke-slate-900"
              strokeWidth={1.5}
            >
              <title>{`Ring ${p.label}: ${p.ringBusBwGBs.toFixed(1)} GB/s (${p.ringMs.toFixed(2)} ms)`}</title>
            </circle>
            <circle
              cx={cx}
              cy={mapY(p.treeBusBwGBs)}
              r={isClosest ? 4.5 : 3}
              fill="#10b981"
              className="stroke-white dark:stroke-slate-900"
              strokeWidth={1.5}
            >
              <title>{`Tree ${p.label}: ${p.treeBusBwGBs.toFixed(1)} GB/s (${p.treeMs.toFixed(2)} ms)`}</title>
            </circle>
            <text
              x={cx}
              y={svgH - 10}
              textAnchor="middle"
              className={`text-[10px] font-mono ${
                isClosest
                  ? 'fill-primary-600 dark:fill-primary-400 font-bold'
                  : 'fill-slate-500 dark:fill-slate-400'
              }`}
            >
              {p.label}
            </text>
          </g>
        );
      })}

      {/* Y 轴单位 */}
      <text x={padL} y={13} className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400">
        busbw (GB/s)
      </text>
    </svg>
  );
};

// ============================================================================
// 原生 SVG 3：SAG2 FTS5 vs HNSW 向量库 TCO 柱状对比
// ============================================================================

interface TcoComparisonSvgProps {
  result: RetrievalTcoResult;
}

const TcoComparisonSvg: React.FC<TcoComparisonSvgProps> = ({ result }) => {
  const metrics = [
    {
      label: '常驻内存 (GB)',
      sag2: result.sag2.residentRamGB,
      hnsw: result.hnsw.residentRamGB,
      fmt: (v: number) => formatGB(v),
    },
    {
      label: '月度总账单 ($/月)',
      sag2: result.sag2.monthlyTotalUsd,
      hnsw: result.hnsw.monthlyTotalUsd,
      fmt: (v: number) => formatUsd(v),
    },
    {
      label: '热查询延迟 p95 (ms)',
      sag2: result.sag2.hotLatencyMs,
      hnsw: result.hnsw.hotLatencyMs,
      fmt: (v: number) => `${v.toFixed(1)} ms`,
    },
    {
      label: '冷查询延迟 p95 (ms)',
      sag2: result.sag2.coldLatencyMs,
      hnsw: result.hnsw.coldLatencyMs,
      fmt: (v: number) => `${v.toFixed(0)} ms`,
    },
  ];

  return (
    <div className="space-y-3.5" role="region" aria-label="Agentic-SAG2 与 HNSW 向量库核心指标对比">
      {metrics.map((m) => {
        const maxVal = Math.max(m.sag2, m.hnsw, 0.01);
        const sagPct = Math.max(2.5, (m.sag2 / maxVal) * 100);
        const hnswPct = Math.max(2.5, (m.hnsw / maxVal) * 100);
        return (
          <div key={m.label} className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>{m.label}</span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                SAG2 {m.fmt(m.sag2)} vs HNSW {m.fmt(m.hnsw)}
              </span>
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="w-16 text-[11px] font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                  SAG2
                </span>
                <div className="flex-1 h-4 rounded-md bg-slate-100 dark:bg-slate-800/80 overflow-hidden">
                  <div
                    className="h-full rounded-md bg-emerald-500 transition-all duration-300"
                    style={{ width: `${sagPct}%` }}
                  />
                </div>
                <span className="w-20 text-right text-[11px] font-mono tabular-nums font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                  {m.fmt(m.sag2)}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="w-16 text-[11px] font-mono text-rose-600 dark:text-rose-400 shrink-0">
                  HNSW
                </span>
                <div className="flex-1 h-4 rounded-md bg-slate-100 dark:bg-slate-800/80 overflow-hidden">
                  <div
                    className="h-full rounded-md bg-rose-500/90 transition-all duration-300"
                    style={{ width: `${hnswPct}%` }}
                  />
                </div>
                <span className="w-20 text-right text-[11px] font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300 shrink-0">
                  {m.fmt(m.hnsw)}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};

// ============================================================================
// 原生 SVG 4：推理服务日均 Token 量 × 月成本双曲线交叉图（精确标出盈亏平衡点）
// ============================================================================

interface ServingBreakEvenSvgProps {
  result: ServingRoiResult;
}

const ServingBreakEvenSvg: React.FC<ServingBreakEvenSvgProps> = ({ result }) => {
  const points = result.costCurve;
  const svgW = 680;
  const svgH = 278;
  const padL = 62;
  const padR = 24;
  const padT = 30;
  const padB = 42;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxX = Math.max(1e6, result.chartMaxDailyTokens);
  const maxY = Math.max(100, result.chartMaxMonthlyUsd);

  const mapX = (tok: number) => padL + (Math.min(Math.max(0, tok), maxX) / maxX) * plotW;
  const mapY = (usd: number) => padT + (1 - Math.min(Math.max(0, usd), maxY) / maxY) * plotH;

  const selfHostedPath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.dailyTokens).toFixed(1)} ${mapY(p.selfHostedMonthlyUsd).toFixed(1)}`)
    .join(' ');
  const apiPath = points
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(p.dailyTokens).toFixed(1)} ${mapY(p.apiMonthlyUsd).toFixed(1)}`)
    .join(' ');

  // 构造盈亏平衡右侧「自建省钱区」填充多边形
  const selfWinPoints = points.filter((p) => p.apiMonthlyUsd >= p.selfHostedMonthlyUsd);
  let selfWinPolygon = '';
  if (selfWinPoints.length >= 2) {
    const upper = selfWinPoints.map((p) => `${mapX(p.dailyTokens).toFixed(1)},${mapY(p.apiMonthlyUsd).toFixed(1)}`);
    const lower = [...selfWinPoints]
      .reverse()
      .map((p) => `${mapX(p.dailyTokens).toFixed(1)},${mapY(p.selfHostedMonthlyUsd).toFixed(1)}`);
    selfWinPolygon = [...upper, ...lower].join(' ');
  }

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => maxY * r);
  const xTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => maxX * r);

  const curX = mapX(result.dailyTotalTokens);
  const curSelfY = mapY(result.selfHostedMonthlyUsd);
  const curApiY = mapY(result.apiMonthlyUsd);

  const hasBe =
    result.breakEvenReachable &&
    result.breakEvenDailyTokens !== null &&
    result.breakEvenMonthlyUsd !== null &&
    result.breakEvenDailyTokens <= maxX;
  const beX = hasBe ? mapX(result.breakEvenDailyTokens!) : 0;
  const beY = hasBe ? mapY(result.breakEvenMonthlyUsd!) : 0;

  // 智能防裁切标签 X 坐标
  const beLabelW = 176;
  const beBoxX = Math.min(svgW - padR - beLabelW, Math.max(padL + 4, beX - beLabelW / 2));
  const beBoxY = Math.max(padT + 2, beY - 40);

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      data-serving-breakeven-svg="1"
      aria-label={
        hasBe
          ? `日均 Token 量与月成本双曲线交叉图：精确盈亏平衡点为 ${formatTokensShort(result.breakEvenDailyTokens!)} tokens/day`
          : '日均 Token 量与月成本双曲线对比图：当前商业 API 全区间更具成本优势'
      }
    >
      {/* 水平网格与 Y 轴刻度 */}
      {yTicks.map((val, idx) => {
        const y = mapY(val);
        return (
          <g key={idx}>
            <line
              x1={padL}
              y1={y}
              x2={svgW - padR}
              y2={y}
              className="stroke-slate-200/80 dark:stroke-slate-800"
              strokeDasharray={idx === 0 ? undefined : '3 3'}
            />
            <text
              x={padL - 8}
              y={y + 3}
              textAnchor="end"
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {formatUsd(val)}
            </text>
          </g>
        );
      })}

      {/* X 轴刻度 */}
      {xTicks.map((val, idx) => {
        const x = mapX(val);
        return (
          <g key={idx}>
            <line
              x1={x}
              y1={padT + plotH}
              x2={x}
              y2={padT + plotH + 5}
              className="stroke-slate-300 dark:stroke-slate-700"
            />
            <text
              x={x}
              y={svgH - 18}
              textAnchor={idx === 0 ? 'start' : idx === xTicks.length - 1 ? 'end' : 'middle'}
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {val === 0 ? '0' : `${formatTokensShort(val)}/日`}
            </text>
          </g>
        );
      })}

      {/* 自建省钱阴影区 */}
      {selfWinPolygon && <polygon points={selfWinPolygon} fill="#10b981" fillOpacity={0.11} />}

      {/* 曲线 1：自建 GPU 集群月成本（阶跃线） */}
      <path d={selfHostedPath} fill="none" stroke="#0284c7" strokeWidth={2.5} strokeLinejoin="round">
        <title>自建 GPU 集群月度总成本（含离散副本扩容阶跃）</title>
      </path>

      {/* 曲线 2：商业 API 月账单（线性斜线） */}
      <path d={apiPath} fill="none" stroke="#e11d48" strokeWidth={2.5} strokeLinejoin="round">
        <title>商业 API 按量计费月度总账单</title>
      </path>

      {/* 当前业务负载参考线与双端点 */}
      <line
        x1={curX}
        y1={padT}
        x2={curX}
        y2={padT + plotH}
        stroke="#6366f1"
        strokeWidth={1.25}
        strokeDasharray="4 3"
        opacity={0.75}
      />
      <circle
        cx={curX}
        cy={curSelfY}
        r={4.5}
        fill="#0284c7"
        className="stroke-white dark:stroke-slate-900"
        strokeWidth={1.5}
      >
        <title>{`当前负载自建成本：${formatUsd(result.selfHostedMonthlyUsd)}/月 (${result.minGpus} 卡)`}</title>
      </circle>
      <circle
        cx={curX}
        cy={curApiY}
        r={4.5}
        fill="#e11d48"
        className="stroke-white dark:stroke-slate-900"
        strokeWidth={1.5}
      >
        <title>{`当前负载商业 API 账单：${formatUsd(result.apiMonthlyUsd)}/月`}</title>
      </circle>
      <text
        x={Math.min(svgW - padR - 4, Math.max(padL + 4, curX))}
        y={padT - 8}
        textAnchor={curX > svgW - 110 ? 'end' : curX < padL + 70 ? 'start' : 'middle'}
        className="text-[10px] font-mono font-semibold fill-indigo-600 dark:fill-indigo-400"
      >
        当前 {formatTokensShort(result.dailyTotalTokens)}/日
      </text>

      {/* 精确盈亏平衡交叉点标记 */}
      {hasBe ? (
        <g data-breakeven-marker="1">
          <line
            x1={beX}
            y1={beY}
            x2={beX}
            y2={padT + plotH}
            stroke="#10b981"
            strokeWidth={1.5}
            strokeDasharray="3 3"
          />
          <circle cx={beX} cy={beY} r={8.5} fill="#10b981" fillOpacity={0.2} />
          <circle
            cx={beX}
            cy={beY}
            r={4.8}
            fill="#10b981"
            className="stroke-white dark:stroke-slate-900"
            strokeWidth={1.8}
          >
            <title>{`精确盈亏平衡点：${formatTokensShort(result.breakEvenDailyTokens!)} tokens/day（${formatUsd(result.breakEvenMonthlyUsd!)}/月）`}</title>
          </circle>
          <rect
            x={beBoxX}
            y={beBoxY}
            width={beLabelW}
            height={28}
            rx={6}
            className="fill-emerald-600 dark:fill-emerald-500"
          />
          <text
            x={beBoxX + beLabelW / 2}
            y={beBoxY + 12}
            textAnchor="middle"
            className="text-[9.5px] font-semibold fill-white"
          >
            盈亏平衡 Break-Even
          </text>
          <text
            x={beBoxX + beLabelW / 2}
            y={beBoxY + 23}
            textAnchor="middle"
            className="text-[9.5px] font-mono font-bold fill-emerald-50"
          >
            {formatTokensShort(result.breakEvenDailyTokens!)} tok/日 · {formatUsd(result.breakEvenMonthlyUsd!)}/月
          </text>
        </g>
      ) : (
        <g data-breakeven-unreachable="1">
          <rect
            x={svgW - padR - 210}
            y={padT + 8}
            width={202}
            height={26}
            rx={6}
            className="fill-amber-100 dark:fill-amber-950/90 stroke-amber-400/80"
          />
          <text
            x={svgW - padR - 109}
            y={padT + 24}
            textAnchor="middle"
            className="text-[10px] font-semibold fill-amber-800 dark:fill-amber-300"
          >
            商业 API 全流量区间占优（无交叉点）
          </text>
        </g>
      )}

      {/* 轴单位 */}
      <text x={padL} y={14} className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400">
        月成本 ($/月)
      </text>
      <text
        x={svgW - padR}
        y={svgH - 4}
        textAnchor="end"
        className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
      >
        日均总 Token 量 (Tokens / day)
      </text>
    </svg>
  );
};

// ============================================================================
// 原生 SVG 5：PD 分离 vs 混合共部署延迟对比 + MLA/GQA/MHA 跨机 KV 体积图
// ============================================================================

interface PdDisaggComparisonSvgProps {
  result: PdDisaggResult;
}

const PdDisaggComparisonSvg: React.FC<PdDisaggComparisonSvgProps> = ({ result }) => {
  const svgW = 680;
  const svgH = 264;
  const padL = 136;
  const padR = 88;
  const barW = svgW - padL - padR;

  const ttftMax = Math.max(result.colocated.ttftMs, result.disaggregated.ttftMs, 10);
  const tpotMax = Math.max(result.colocated.tpotMs, result.disaggregated.tpotMs, 5);
  const kvMax = Math.max(result.mhaEquivalentKvMB, result.kvTransferMB, result.mlaEquivalentKvMB, 1);

  const latencyRows = [
    {
      group: '首字延迟 TTFT',
      coloc: result.colocated.ttftMs,
      disagg: result.disaggregated.ttftMs,
      max: ttftMax,
      unit: 'ms',
      y: 26,
    },
    {
      group: '吐字延迟 TPOT',
      coloc: result.colocated.tpotMs,
      disagg: result.disaggregated.tpotMs,
      max: tpotMax,
      unit: 'ms',
      y: 92,
    },
  ];

  const kvRows = [
    {
      label: '等价 MHA (无压缩)',
      valMB: result.mhaEquivalentKvMB,
      color: '#e11d48',
      y: 174,
    },
    {
      label: `当前 ${result.model.attentionKind.toUpperCase()} 架构`,
      valMB: result.kvTransferMB,
      color: '#0284c7',
      y: 202,
    },
    {
      label: 'DeepSeek MLA 潜空间',
      valMB: result.mlaEquivalentKvMB,
      color: '#10b981',
      y: 230,
    },
  ];

  const formatMB = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`);

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      data-pd-disagg-svg="1"
      aria-label={`PD 分离延迟对比与跨机 KV 传输体积图：Goodput 提升 ${result.goodputGainMultiplier.toFixed(2)} 倍`}
    >
      {/* 上半区：Colocated vs PD 分离 TTFT & TPOT */}
      <text x={12} y={14} className="text-[10.5px] font-semibold fill-slate-700 dark:fill-slate-300">
        延迟 SLA 对比（越低越好）：混合共部署 (灰红) vs PD 分离 (青绿)
      </text>

      {latencyRows.map((row) => {
        const colocW = Math.max(8, (row.coloc / row.max) * barW);
        const disaggW = Math.max(8, (row.disagg / row.max) * barW);
        return (
          <g key={row.group}>
            <text
              x={padL - 10}
              y={row.y + 13}
              textAnchor="end"
              className="text-[11px] font-semibold fill-slate-700 dark:fill-slate-300"
            >
              {row.group}
            </text>
            <text
              x={padL - 10}
              y={row.y + 28}
              textAnchor="end"
              className="text-[9.5px] font-mono fill-slate-400 dark:fill-slate-500"
            >
              Coloc / Disagg
            </text>

            {/* Colocated 条 */}
            <rect x={padL} y={row.y} width={barW} height={15} rx={4} className="fill-slate-100 dark:fill-slate-800/80" />
            <rect x={padL} y={row.y} width={colocW} height={15} rx={4} fill="#f43f5e" fillOpacity={0.85}>
              <title>{`${row.group} 混合共部署: ${row.coloc.toFixed(1)} ${row.unit}`}</title>
            </rect>
            <text
              x={padL + colocW + 6}
              y={row.y + 11}
              className="text-[10px] font-mono font-semibold fill-rose-600 dark:fill-rose-400"
            >
              {row.coloc.toFixed(1)} {row.unit}
            </text>

            {/* Disaggregated 条 */}
            <rect
              x={padL}
              y={row.y + 20}
              width={barW}
              height={15}
              rx={4}
              className="fill-slate-100 dark:fill-slate-800/80"
            />
            <rect x={padL} y={row.y + 20} width={disaggW} height={15} rx={4} fill="#10b981">
              <title>{`${row.group} PD 分离: ${row.disagg.toFixed(1)} ${row.unit}`}</title>
            </rect>
            <text
              x={padL + disaggW + 6}
              y={row.y + 31}
              className="text-[10px] font-mono font-semibold fill-emerald-600 dark:fill-emerald-400"
            >
              {row.disagg.toFixed(1)} {row.unit}
            </text>
          </g>
        );
      })}

      {/* 分割线 */}
      <line
        x1={12}
        y1={146}
        x2={svgW - 12}
        y2={146}
        className="stroke-slate-200 dark:stroke-slate-800"
        strokeDasharray="4 3"
      />

      {/* 下半区：单请求跨节点 KV-Cache 传输体积对比（凸显 MLA 压缩 90%+） */}
      <text x={12} y={163} className="text-[10.5px] font-semibold fill-slate-700 dark:fill-slate-300">
        单请求跨节点 KV-Cache 传输体积对比（MLA 较等价 MHA 削减 {result.mlaVsMhaReductionPct.toFixed(1)}%）
      </text>

      {kvRows.map((kr) => {
        const w = Math.max(6, (kr.valMB / kvMax) * barW);
        return (
          <g key={kr.label}>
            <text
              x={padL - 10}
              y={kr.y + 13}
              textAnchor="end"
              className="text-[10.5px] font-medium fill-slate-600 dark:fill-slate-300"
            >
              {kr.label}
            </text>
            <rect x={padL} y={kr.y} width={barW} height={18} rx={4} className="fill-slate-100 dark:fill-slate-800/80" />
            <rect x={padL} y={kr.y} width={w} height={18} rx={4} fill={kr.color}>
              <title>{`${kr.label}: ${formatMB(kr.valMB)}`}</title>
            </rect>
            <text
              x={padL + w + 6}
              y={kr.y + 13}
              className="text-[10px] font-mono font-semibold fill-slate-700 dark:fill-slate-200"
            >
              {formatMB(kr.valMB)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

// ============================================================================
// 原生 SVG 6：量化精度-吞吐帕累托 & Roofline 加速比对比图
// ============================================================================

interface QuantRooflineSvgProps {
  result: QuantCompareResult;
}

const QuantRooflineSvg: React.FC<QuantRooflineSvgProps> = ({ result }) => {
  const svgW = 680;
  const svgH = 260;
  const padL = 56;
  const padR = 24;
  const padT = 26;
  const padB = 40;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const maxSpeedup = Math.max(3.5, ...result.rows.map((r) => r.relativeDecodeSpeedup * 1.15));
  const minRetention = Math.min(88, ...result.rows.map((r) => r.codeMathRetentionPct - 2));
  const maxRetention = 100.5;

  const mapX = (ret: number) =>
    padL + ((Math.max(minRetention, Math.min(maxRetention, ret)) - minRetention) / (maxRetention - minRetention)) * plotW;
  const mapY = (sp: number) => padT + (1 - Math.min(maxSpeedup, Math.max(0, sp)) / maxSpeedup) * plotH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((r) => maxSpeedup * r);
  const xTicks = [minRetention, (minRetention + 100) / 2, 96, 98, 100].filter(
    (v, i, arr) => i === 0 || Math.abs(v - arr[i - 1]) > 0.8,
  );

  // 按保持率排序绘制帕累托参考折线
  const sortedByRet = [...result.rows].sort((a, b) => a.codeMathRetentionPct - b.codeMathRetentionPct);
  const frontierPath = sortedByRet
    .map((r, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(r.codeMathRetentionPct).toFixed(1)} ${mapY(r.relativeDecodeSpeedup).toFixed(1)}`)
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${svgW} ${svgH}`}
      className="w-full h-auto block select-none"
      role="img"
      data-quant-roofline-svg="1"
      aria-label={`全精度量化帕累托前沿图：${result.gpu.shortName} 上推荐 ${result.recommendedRow.shortName}`}
    >
      {/* 水平网格 */}
      {yTicks.map((val, idx) => {
        const y = mapY(val);
        return (
          <g key={idx}>
            <line
              x1={padL}
              y1={y}
              x2={svgW - padR}
              y2={y}
              className="stroke-slate-200/80 dark:stroke-slate-800"
              strokeDasharray={idx === 0 ? undefined : '3 3'}
            />
            <text
              x={padL - 8}
              y={y + 3}
              textAnchor="end"
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {val.toFixed(1)}×
            </text>
          </g>
        );
      })}

      {/* 1.0x BF16 基线参考线 */}
      <line
        x1={padL}
        y1={mapY(1)}
        x2={svgW - padR}
        y2={mapY(1)}
        stroke="#64748b"
        strokeWidth={1.2}
        strokeDasharray="4 4"
      />

      {/* X 轴刻度 */}
      {xTicks.map((val, idx) => {
        const x = mapX(val);
        return (
          <g key={idx}>
            <line
              x1={x}
              y1={padT + plotH}
              x2={x}
              y2={padT + plotH + 5}
              className="stroke-slate-300 dark:stroke-slate-700"
            />
            <text
              x={x}
              y={svgH - 18}
              textAnchor={idx === 0 ? 'start' : idx === xTicks.length - 1 ? 'end' : 'middle'}
              className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
            >
              {val.toFixed(0)}%
            </text>
          </g>
        );
      })}

      {/* 帕累托趋势连线 */}
      <path d={frontierPath} fill="none" stroke="#94a3b8" strokeWidth={1.5} strokeDasharray="4 3" opacity={0.65} />

      {/* 7 种量化格式气泡（半径反映显存压缩优势） */}
      {result.rows.map((row, idx) => {
        const cx = mapX(row.codeMathRetentionPct);
        const cy = mapY(row.relativeDecodeSpeedup);
        const isSelected = row.id === result.selectedRow.id;
        const radius = isSelected || row.isRecommended ? 7.5 : 5.5;
        const labelOffsetY = idx % 2 === 0 ? -11 : 16;
        const clampedLabelX = Math.min(svgW - padR - 26, Math.max(padL + 26, cx));

        return (
          <g key={row.id}>
            {(isSelected || row.isRecommended) && (
              <circle cx={cx} cy={cy} r={12} fill={row.colorHex} fillOpacity={0.18} />
            )}
            <circle
              cx={cx}
              cy={cy}
              r={radius}
              fill={row.colorHex}
              className="stroke-white dark:stroke-slate-900"
              strokeWidth={1.8}
            >
              <title>
                {`${row.name}: ${row.relativeDecodeSpeedup.toFixed(2)}× Decode 加速 | 权重 ${row.weightVramGB.toFixed(1)}GB | ${row.minGpus}卡 | 保持率 ${row.codeMathRetentionPct.toFixed(1)}%`}
              </title>
            </circle>
            <text
              x={clampedLabelX}
              y={Math.max(padT + 10, Math.min(padT + plotH - 4, cy + labelOffsetY))}
              textAnchor="middle"
              className={`text-[9.5px] font-mono ${
                isSelected || row.isRecommended
                  ? 'font-bold fill-slate-900 dark:fill-white'
                  : 'fill-slate-600 dark:fill-slate-300'
              }`}
            >
              {row.shortName}
              {row.isRecommended ? '★' : ''}
            </text>
          </g>
        );
      })}

      {/* 坐标轴标题 */}
      <text x={padL} y={14} className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400">
        相对 BF16 Decode 吞吐加速比 (×)
      </text>
      <text
        x={svgW - padR}
        y={svgH - 4}
        textAnchor="end"
        className="text-[10px] font-mono fill-slate-500 dark:fill-slate-400"
      >
        编码 / 数学能力保持率（% · 越靠右上帕累托越优）
      </text>
    </svg>
  );
};

// ============================================================================
// 主页面组件：SystemsCalculator（所有 Hook 严格位于顶层，零条件早返回）
// ============================================================================

const TAB_META: ReadonlyArray<{
  id: ExtendedCalculatorTabId;
  shortLabel: string;
  label: string;
  subtitle: string;
}> = [
  {
    id: 'training',
    shortLabel: 'ZeRO / TP / PP / Muon',
    label: '分布式训练显存与工期规划',
    subtitle: 'ZeRO-1/2/3 × 3D 并行 × Muon 8Ψ × 6PFLOPs·day',
  },
  {
    id: 'collective',
    shortLabel: 'NVLink / IB 集合通信',
    label: '集合通信带宽与重叠分析',
    subtitle: 'AllReduce / AllGather / MoE All-to-All · algbw/busbw',
  },
  {
    id: 'tco',
    shortLabel: 'SAG2 vs HNSW TCO',
    label: '检索架构 TCO 选型计算器',
    subtitle: 'Agentic-SAG2 SQLite FTS5 对比 HNSW 稠密向量库',
  },
  {
    id: 'serving',
    shortLabel: 'vLLM 推理配卡 & ROI',
    label: '推理集群 SLA 与 API 盈亏平衡',
    subtitle: 'Continuous Batching 配卡 · 自建 GPU vs 商业 API',
  },
  {
    id: 'pd-disagg',
    shortLabel: 'PD 分离与 KV 传输',
    label: '🔀 PD 分离与 KV 传输',
    subtitle: 'DeepSeek MLA / Mooncake / Dynamo · N_p:N_d 配比',
  },
  {
    id: 'quant',
    shortLabel: '量化精度与吞吐损益',
    label: '⚖️ 量化精度与吞吐损益',
    subtitle: 'BF16 / FP8 / INT8-SQ / AWQ / QoQ / NF4 / BitNet-b1.58',
  },
];

const SystemsCalculator: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  // 1. 动态页面 SEO 元信息（严格位于顶层）
  usePageMeta({
    title: '分布式训练与系统工程计算器 · DevLog',
    description:
      '基于 ZeRO (arXiv:1910.02054)、Megatron-LM、Chinchilla、Muon (8Ψ)、Agentic-SAG2、DeepSeek MLA/Mooncake PD 分离与全精度量化 Roofline 推导的六大工业级 AI 系统工程计算器。',
  });

  // 2. Tab 状态与 URL ?tab= 双向联动
  const [activeTab, setActiveTab] = useState<ExtendedCalculatorTabId>(() =>
    normalizeExtendedCalculatorTab(searchParams.get('tab')),
  );

  useEffect(() => {
    const urlTab = searchParams.get('tab');
    if (urlTab) {
      const normalized = normalizeExtendedCalculatorTab(urlTab);
      setActiveTab((prev) => (prev === normalized ? prev : normalized));
    }
  }, [searchParams]);

  const handleTabChange = useCallback(
    (next: ExtendedCalculatorTabId) => {
      setActiveTab(next);
      setSearchParams(
        (prev) => {
          const sp = new URLSearchParams(prev);
          sp.set('tab', next);
          return sp;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // 3. 计算器 1：分布式训练输入状态（默认 Llama-4-Scout 109B-A17B on 256x H200）
  const [trainingPresetId, setTrainingPresetId] = useState<string>('llama4-scout');
  const [trainingInput, setTrainingInput] = useState<TrainingPlanInput>({
    totalParamsB: 109,
    activeParamsB: 17,
    isMoE: true,
    numLayers: 48,
    hiddenSize: 5120,
    numHeads: 40,
    microBatchSize: 2,
    seqLength: 8192,
    precision: 'bf16',
    optimizer: 'adamw',
    zeroStage: 'zero1',
    tp: 4,
    pp: 2,
    recompute: 'selective',
    gpuId: 'h200-sxm',
    numGpus: 256,
    totalTokensT: 10.0,
    targetMfuPct: 42,
  });

  // 4. 计算器 2：集合通信输入状态
  const [collectivePresetId, setCollectivePresetId] = useState<string>('dp64-ndr-ib');
  const [collectiveInput, setCollectiveInput] = useState<CollectiveInput>({
    op: 'reducescatter',
    algorithm: 'ring',
    messageSizeMB: 512,
    worldSize: 64,
    gpusPerNode: 8,
    nvlinkBidirGBs: 400,
    ibGbps: 400,
    computeStepMs: 28,
  });

  // 5. 计算器 3：SAG2 vs HNSW TCO 输入状态
  const [tcoInput, setTcoInput] = useState<RetrievalTcoInput>({
    docCount: 1_000_000,
    vectorDim: 1536,
    quantization: 'fp16',
    dailyQueries: 100_000,
    avgTokensPerDoc: 450,
    hnswM: 16,
  });

  // 6. 计算器 4：推理集群 SLA 配卡与自建 GPU vs 商业 API ROI 状态
  const [servingModelPresetId, setServingModelPresetId] = useState<string>('qwen38-27b');
  const [servingApiPresetId, setServingApiPresetId] = useState<string>('deepseek-v41');
  const [servingInput, setServingInput] = useState<ServingRoiInput>({
    totalParamsB: 27,
    activeParamsB: 27,
    isMoE: false,
    numLayers: 64,
    numKvHeads: 8,
    headDim: 128,
    weightPrecision: 'fp8',
    kvPrecision: 'fp8',
    dailyRequests: 120_000,
    peakToAvgRatio: 3.0,
    avgInputTokens: 1500,
    avgOutputTokens: 500,
    ttftSlaMs: 800,
    itlSlaMs: 30,
    gpuId: 'h800-sxm',
    gpuHourlyUsd: 2.2,
    apiInputUsdPerM: 1.0,
    apiOutputUsdPerM: 4.0,
    opsOverheadPct: 15,
  });

  // 6.5 计算器 5：PD 分离调度与跨机 KV 传输仿真状态
  const [pdInput, setPdInput] = useState<PdDisaggInput>({
    modelId: 'deepseek-v4.1-671b',
    avgPromptTokens: 4096,
    avgOutputTokens: 512,
    targetQps: 40,
    interconnectId: 'ib-ndr-400',
    kvPrecision: 'bf16',
    gpuComputeTflops: 1979,
    gpuHbmBwGBs: 4800,
    gpuVramGB: 141,
  });

  // 6.6 计算器 6：后训练量化精度 / 吞吐 / 显存帕累托权衡状态
  const [quantInput, setQuantInput] = useState<QuantCompareInput>({
    paramsB: 70,
    comboId: 'w8a8-fp8',
    batchSize: 32,
    seqLength: 4096,
    gpuId: 'h800-sxm',
  });

  const [copiedReport, setCopiedReport] = useState<boolean>(false);

  // 7. 确定性物理计算引擎结果
  const trainingResult = useMemo(() => calculateTrainingPlan(trainingInput), [trainingInput]);
  const collectiveResult = useMemo(() => calculateCollectiveBottleneck(collectiveInput), [collectiveInput]);
  const tcoResult = useMemo(() => calculateRetrievalTco(tcoInput), [tcoInput]);
  const servingResult = useMemo(() => calculateServingRoi(servingInput), [servingInput]);
  const pdResult = useMemo(() => calculatePdDisaggregation(pdInput), [pdInput]);
  const quantResult = useMemo(() => calculateQuantPareto(quantInput), [quantInput]);

  // 8. 预设切换与工具动作回调
  const applyTrainingPreset = useCallback((presetId: string) => {
    const p = TRAINING_MODEL_PRESETS.find((item) => item.id === presetId);
    if (!p) return;
    setTrainingPresetId(p.id);
    setTrainingInput((prev) => ({
      ...prev,
      totalParamsB: p.totalParamsB,
      activeParamsB: p.activeParamsB,
      isMoE: p.isMoE,
      numLayers: p.numLayers,
      hiddenSize: p.hiddenSize,
      numHeads: p.numHeads,
      seqLength: p.defaultSeqLength,
      totalTokensT: p.defaultTokensT,
      tp: p.recommendedTp,
      pp: p.recommendedPp,
      zeroStage: p.recommendedZero,
      numGpus: p.recommendedGpus,
      gpuId: p.recommendedGpuId,
    }));
  }, []);

  const applyCollectivePreset = useCallback((presetId: string) => {
    const p = COLLECTIVE_PRESETS.find((item) => item.id === presetId);
    if (!p) return;
    setCollectivePresetId(p.id);
    setCollectiveInput({
      op: p.op,
      algorithm: p.algorithm,
      messageSizeMB: p.messageSizeMB,
      worldSize: p.worldSize,
      gpusPerNode: p.gpusPerNode,
      nvlinkBidirGBs: p.nvlinkBidirGBs,
      ibGbps: p.ibGbps,
      computeStepMs: p.computeStepMs,
    });
  }, []);

  const applyServingModelPreset = useCallback((presetId: string) => {
    const p = SERVING_MODEL_PRESETS.find((item) => item.id === presetId);
    if (!p) return;
    const gpuSpec = SERVING_GPU_SPECS.find((g) => g.id === p.recommendedGpuId) ?? SERVING_GPU_SPECS[0];
    setServingModelPresetId(p.id);
    setServingInput((prev) => ({
      ...prev,
      totalParamsB: p.totalParamsB,
      activeParamsB: p.activeParamsB,
      isMoE: p.isMoE,
      numLayers: p.numLayers,
      numKvHeads: p.numKvHeads,
      headDim: p.headDim,
      weightPrecision: p.defaultWeightPrecision,
      kvPrecision: p.defaultKvPrecision,
      gpuId: gpuSpec.id,
      gpuHourlyUsd: gpuSpec.defaultHourlyUsd,
    }));
  }, []);

  const applyServingApiPreset = useCallback((presetId: string) => {
    const p = COMMERCIAL_API_PRESETS.find((item) => item.id === presetId);
    if (!p) return;
    setServingApiPresetId(p.id);
    setServingInput((prev) => ({
      ...prev,
      apiInputUsdPerM: p.inputUsdPerM,
      apiOutputUsdPerM: p.outputUsdPerM,
    }));
  }, []);

  const handleDownloadPdQuantReport = useCallback(() => {
    const md = buildPdAndQuantReportMarkdown({
      pdInput,
      pdResult,
      quantInput,
      quantResult,
    });
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `devlog-pd-quant-report-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('已导出《2026 推理集群 PD 分离与量化选型评估报告.md》', 'success');
  }, [pdInput, pdResult, quantInput, quantResult, showToast]);

  const handleCopyMarkdownReport = useCallback(async () => {
    const isPdOrQuant = activeTab === 'pd-disagg' || activeTab === 'quant';
    const md = isPdOrQuant
      ? buildPdAndQuantReportMarkdown({
          pdInput,
          pdResult,
          quantInput,
          quantResult,
        })
      : buildClusterReportMarkdown({
          trainingInput,
          trainingResult,
          collectiveInput,
          collectiveResult,
          tcoInput,
          tcoResult,
          servingInput,
          servingResult,
        });
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedReport(true);
      showToast(
        isPdOrQuant
          ? '已复制《2026 推理集群 PD 分离与量化选型评估报告》'
          : '已复制 Markdown《集群容量规划评估报告》',
        'success',
      );
      window.setTimeout(() => setCopiedReport(false), 1800);
    } else {
      showToast('剪贴板写入失败，请使用下载 .md 按钮', 'error');
    }
  }, [
    activeTab,
    pdInput,
    pdResult,
    quantInput,
    quantResult,
    trainingInput,
    trainingResult,
    collectiveInput,
    collectiveResult,
    tcoInput,
    tcoResult,
    servingInput,
    servingResult,
    showToast,
  ]);

  const handleDownloadMarkdownReport = useCallback(() => {
    if (activeTab === 'pd-disagg' || activeTab === 'quant') {
      handleDownloadPdQuantReport();
      return;
    }
    const md = buildClusterReportMarkdown({
      trainingInput,
      trainingResult,
      collectiveInput,
      collectiveResult,
      tcoInput,
      tcoResult,
      servingInput,
      servingResult,
    });
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `devlog-cluster-capacity-report-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('已导出《集群容量规划评估报告.md》', 'success');
  }, [
    activeTab,
    handleDownloadPdQuantReport,
    trainingInput,
    trainingResult,
    collectiveInput,
    collectiveResult,
    tcoInput,
    tcoResult,
    servingInput,
    servingResult,
    showToast,
  ]);

  const handleAskPoro = useCallback(() => {
    const question =
      activeTab === 'pd-disagg' || activeTab === 'quant'
        ? buildPdQuantPoroPrompt(activeTab, {
            pdInput,
            pdResult,
            quantInput,
            quantResult,
          })
        : buildSystemCalcPoroPrompt(activeTab, {
            trainingInput,
            trainingResult,
            collectiveInput,
            collectiveResult,
            tcoInput,
            tcoResult,
            servingInput,
            servingResult,
          });
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    showToast('已将当前集群瓶颈参数发送给小魄罗审查', 'success');
  }, [
    activeTab,
    pdInput,
    pdResult,
    quantInput,
    quantResult,
    trainingInput,
    trainingResult,
    collectiveInput,
    collectiveResult,
    tcoInput,
    tcoResult,
    servingInput,
    servingResult,
    showToast,
  ]);

  // 对数滑块转换（1万 ~ 5000万 / 1K ~ 10M）
  const docLogValue = useMemo(() => Math.log10(Math.max(10_000, tcoInput.docCount)), [tcoInput.docCount]);
  const queryLogValue = useMemo(
    () => Math.log10(Math.max(1_000, tcoInput.dailyQueries)),
    [tcoInput.dailyQueries],
  );
  const servingReqLogValue = useMemo(
    () => Math.log10(Math.max(1_000, servingInput.dailyRequests)),
    [servingInput.dailyRequests],
  );

  return (
    <div className="min-h-screen overflow-x-hidden pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 space-y-6">
        {/* ==================== 顶部工程指挥台 Hero ==================== */}
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-800/70">
                  <Calculator className="w-3.5 h-3.5" />
                  Systems Engineering Suite
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  ZeRO · Muon 8Ψ · NCCL · SAG2 · vLLM ROI · PD 分离 · 量化 Roofline
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                分布式训练与系统工程计算器套件
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                纯前端确定性物理引擎（零服务器负载）：一键精确推演 0.5B~671B MoE 分布式显存五维切分与{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">6PFLOPs·day</span> 集群工期、诊断
                NVLink / InfiniBand 集合通信阻塞比、对比 Agentic-SAG2 与 HNSW 检索 TCO，并测算 vLLM / SGLang 推理集群
                SLA 配卡与自建 vs 商业 API 精确盈亏平衡点。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-calc-poro-ask="1"
                onClick={handleAskPoro}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
              >
                <Bot className="w-3.5 h-3.5" />
                问小魄罗审查瓶颈
              </button>
              <button
                type="button"
                data-calc-copy-report="1"
                onClick={handleCopyMarkdownReport}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
              >
                {copiedReport ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedReport ? '已复制报告' : '复制规划报告'}
              </button>
              <button
                type="button"
                data-calc-export-md="1"
                onClick={handleDownloadMarkdownReport}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                导出 .md 报告
              </button>
            </div>
          </div>

          {/* 六大工业系统计算器 3×2 满格对称切换矩阵（联动 ?tab=...） */}
          <div
            role="tablist"
            aria-label="系统工程计算器切换"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1"
          >
            {TAB_META.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-calc-tab={tab.id}
                  onClick={() => handleTabChange(tab.id)}
                  className={`relative text-left rounded-xl border p-3.5 transition-colors overflow-hidden ${
                    active
                      ? 'border-primary-500 ring-1 ring-primary-500/30'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {active && (
                    <m.span
                      layoutId={allowSpringLayout ? 'calc-tab-pill' : undefined}
                      transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-xl bg-primary-50/75 dark:bg-primary-950/40"
                    />
                  )}
                  <div className="relative z-10 flex items-center justify-between gap-2">
                    <span
                      className={`text-xs font-semibold ${
                        active ? 'text-primary-700 dark:text-primary-300' : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </span>
                    {tab.id === 'training' && <Cpu className="w-4 h-4 text-primary-500 shrink-0" />}
                    {tab.id === 'collective' && <Network className="w-4 h-4 text-emerald-500 shrink-0" />}
                    {tab.id === 'tco' && <Database className="w-4 h-4 text-amber-500 shrink-0" />}
                    {tab.id === 'serving' && <TrendingUp className="w-4 h-4 text-rose-500 shrink-0" />}
                    {tab.id === 'pd-disagg' && <ArrowLeftRight className="w-4 h-4 text-sky-500 shrink-0" />}
                    {tab.id === 'quant' && <Scale className="w-4 h-4 text-violet-500 shrink-0" />}
                  </div>
                  <p className="relative z-10 mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-1">{tab.subtitle}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* ==================== 计算器 1：分布式训练显存与工期规划 ==================== */}
        {activeTab === 'training' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6" data-calc-panel="training">
            {/* 左列：参数控制面板 */}
            <div className="lg:col-span-5 space-y-4">
              {/* 预设模型快速装载 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-primary-500" />
                    模型规格与架构预设
                  </h2>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={trainingInput.isMoE}
                      onChange={(e) =>
                        setTrainingInput((prev) => ({
                          ...prev,
                          isMoE: e.target.checked,
                          activeParamsB: e.target.checked
                            ? Math.max(0.5, Math.min(prev.activeParamsB, Math.round(prev.totalParamsB * 0.15 * 10) / 10))
                            : prev.totalParamsB,
                        }))
                      }
                      className="rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                    />
                    MoE 稀疏激活
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {TRAINING_MODEL_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyTrainingPreset(p.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        trainingPresetId === p.id
                          ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>

                {/* 参数量 / 层数 / 隐藏维 / 微批 / 序列长 */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">总参数量 P (B)</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {trainingInput.totalParamsB}B
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={671}
                      step={0.5}
                      value={trainingInput.totalParamsB}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setTrainingPresetId('custom');
                        setTrainingInput((prev) => ({
                          ...prev,
                          totalParamsB: val,
                          activeParamsB: prev.isMoE ? Math.min(prev.activeParamsB, val) : val,
                        }));
                      }}
                      className="w-full accent-primary-600"
                    />
                  </div>

                  {trainingInput.isMoE ? (
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">激活参数 P_act (B)</span>
                        <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                          {trainingInput.activeParamsB}B
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={trainingInput.totalParamsB}
                        step={0.5}
                        value={trainingInput.activeParamsB}
                        onChange={(e) =>
                          setTrainingInput((prev) => ({ ...prev, activeParamsB: Number(e.target.value) }))
                        }
                        className="w-full accent-emerald-600"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">Transformer 层数 L</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {trainingInput.numLayers}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={12}
                        max={128}
                        step={1}
                        value={trainingInput.numLayers}
                        onChange={(e) =>
                          setTrainingInput((prev) => ({ ...prev, numLayers: Number(e.target.value) }))
                        }
                        className="w-full accent-primary-600"
                      />
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">隐藏维 h</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {trainingInput.hiddenSize}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={768}
                      max={16384}
                      step={256}
                      value={trainingInput.hiddenSize}
                      onChange={(e) =>
                        setTrainingInput((prev) => ({ ...prev, hiddenSize: Number(e.target.value) }))
                      }
                      className="w-full accent-primary-600"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">微批次 Micro-Batch b</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {trainingInput.microBatchSize}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={16}
                      step={1}
                      value={trainingInput.microBatchSize}
                      onChange={(e) =>
                        setTrainingInput((prev) => ({ ...prev, microBatchSize: Number(e.target.value) }))
                      }
                      className="w-full accent-primary-600"
                    />
                  </div>
                </div>

                {/* 序列长度选择 */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">上下文序列长度 S</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {trainingInput.seqLength.toLocaleString('en-US')} tokens
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {[2048, 4096, 8192, 16384, 32768].map((seq) => (
                      <button
                        key={seq}
                        type="button"
                        onClick={() => setTrainingInput((prev) => ({ ...prev, seqLength: seq }))}
                        className={`py-1 rounded-lg text-xs font-mono border transition-colors ${
                          trainingInput.seqLength === seq
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-semibold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {seq / 1024}K
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 精度 / 优化器 / 并行切分 / 重计算 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-amber-500" />
                  精度、优化器与 3D 并行切分
                </h2>

                {/* 精度 & 优化器 */}
                <div className="grid grid-cols-2 gap-2">
                  {(['bf16', 'fp8'] as TrainingPrecision[]).map((prec) => (
                    <button
                      key={prec}
                      type="button"
                      onClick={() => setTrainingInput((prev) => ({ ...prev, precision: prec }))}
                      className={`py-2 px-3 rounded-xl text-xs font-semibold border transition-colors ${
                        trainingInput.precision === prec
                          ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {prec === 'bf16' ? 'BF16 混合精度' : 'FP8 混合精度 (H100/H800)'}
                    </button>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    优化器与微调范式（AdamW 12Ψ vs Muon 8Ψ 省二阶矩）
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'adamw', label: 'AdamW (12Ψ)', sub: 'FP32 主权重+m+v' },
                        { id: 'muon', label: 'Muon (8Ψ 省 33%)', sub: 'Newton-Schulz 正交动量' },
                        { id: 'lora', label: 'LoRA (2% 适配器)', sub: '冻结基座微调' },
                        { id: 'qlora', label: 'QLoRA (NF4 4-bit)', sub: '极限显存微调' },
                      ] as { id: OptimizerKind; label: string; sub: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-opt-btn={opt.id}
                        onClick={() => setTrainingInput((prev) => ({ ...prev, optimizer: opt.id }))}
                        className={`text-left p-2.5 rounded-xl border transition-colors ${
                          trainingInput.optimizer === opt.id
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.label}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">{opt.sub}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* ZeRO 阶段 */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    数据并行 / ZeRO 显存切分策略
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {(
                      [
                        { id: 'dp', label: 'DDP' },
                        { id: 'zero1', label: 'ZeRO-1' },
                        { id: 'zero2', label: 'ZeRO-2' },
                        { id: 'zero3', label: 'ZeRO-3' },
                      ] as { id: ZeroStage; label: string }[]
                    ).map((z) => (
                      <button
                        key={z.id}
                        type="button"
                        data-zero-btn={z.id}
                        onClick={() => setTrainingInput((prev) => ({ ...prev, zeroStage: z.id }))}
                        className={`py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                          trainingInput.zeroStage === z.id
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {z.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* TP & PP */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">张量并行 TP</span>
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 4, 8].map((tpVal) => (
                        <button
                          key={tpVal}
                          type="button"
                          onClick={() => setTrainingInput((prev) => ({ ...prev, tp: tpVal }))}
                          className={`py-1.5 rounded-lg text-xs font-mono border ${
                            trainingInput.tp === tpVal
                              ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-bold'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {tpVal}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">流水线并行 PP</span>
                    <div className="grid grid-cols-5 gap-1">
                      {[1, 2, 4, 8, 16].map((ppVal) => (
                        <button
                          key={ppVal}
                          type="button"
                          onClick={() => setTrainingInput((prev) => ({ ...prev, pp: ppVal }))}
                          className={`py-1.5 rounded-lg text-xs font-mono border ${
                            trainingInput.pp === ppVal
                              ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-bold'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {ppVal}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 激活重计算 */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    激活值重计算（Checkpointing）
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'none', label: '无重计算' },
                        { id: 'selective', label: 'Selective FlashAttn' },
                        { id: 'full', label: 'Full Checkpoint' },
                      ] as { id: RecomputeMode; label: string }[]
                    ).map((r) => (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => setTrainingInput((prev) => ({ ...prev, recompute: r.id }))}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition-colors ${
                          trainingInput.recompute === r.id
                            ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 集群硬件与训练语料规模 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Server className="w-4 h-4 text-emerald-500" />
                  集群算力、训练 Token 与 MFU
                </h2>

                <div className="grid grid-cols-2 gap-1.5">
                  {CLUSTER_GPU_SPECS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setTrainingInput((prev) => ({ ...prev, gpuId: g.id as ClusterGpuId }))}
                      className={`text-left p-2.5 rounded-xl border transition-colors ${
                        trainingInput.gpuId === g.id
                          ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">{g.shortName}</div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        BF16 {g.bf16Tflops}T · {g.interconnectLabel.split('·')[1]?.trim() || g.interconnectLabel}
                      </div>
                    </button>
                  ))}
                </div>

                {/* 总卡数 */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">集群总卡数 (N_gpu)</span>
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {trainingInput.numGpus} 卡 · DP={trainingResult.dp}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {[1, 8, 32, 64, 128, 512, 1024, 2048, 4096].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setTrainingInput((prev) => ({ ...prev, numGpus: cnt }))}
                        className={`px-2 py-1 rounded-md text-[11px] font-mono border ${
                          trainingInput.numGpus === cnt
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-bold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {cnt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 训练 Token 总量与目标 MFU */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">训练总 Token 量</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {trainingInput.totalTokensT < 1
                          ? `${Math.round(trainingInput.totalTokensT * 1000)}B`
                          : `${trainingInput.totalTokensT.toFixed(1)}T`}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={15}
                      step={0.1}
                      value={trainingInput.totalTokensT}
                      onChange={(e) =>
                        setTrainingInput((prev) => ({ ...prev, totalTokensT: Number(e.target.value) }))
                      }
                      className="w-full accent-primary-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">目标集群 MFU</span>
                      <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        {trainingInput.targetMfuPct}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={30}
                      max={55}
                      step={1}
                      value={trainingInput.targetMfuPct}
                      onChange={(e) =>
                        setTrainingInput((prev) => ({ ...prev, targetMfuPct: Number(e.target.value) }))
                      }
                      className="w-full accent-emerald-600"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 右列：五维显存图表 + OOM 诊断 + 6PFLOPs·day 工期看板 */}
            <div className="lg:col-span-7 space-y-4">
              {/* 状态告警条 */}
              <div
                data-oom-status={trainingResult.isOom ? 'oom' : 'safe'}
                className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  trainingResult.isOom
                    ? 'border-rose-300 dark:border-rose-800/80 bg-rose-50/80 dark:bg-rose-950/35'
                    : 'border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                }`}
              >
                <div className="flex items-start gap-3">
                  {trainingResult.isOom ? (
                    <AlertTriangle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5">
                    <div
                      className={`text-sm font-bold ${
                        trainingResult.isOom
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-emerald-800 dark:text-emerald-300'
                      }`}
                    >
                      {trainingResult.isOom
                        ? `OOM 显存溢出预警：单卡超载 +${trainingResult.oomOverflowGB.toFixed(2)} GB`
                        : `单卡显存安全运行：剩余安全余量 ${trainingResult.headroomGB.toFixed(2)} GB`}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      {trainingResult.recommendedUpgradeHint}
                    </p>
                  </div>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-xl font-bold text-slate-900 dark:text-white">
                    {trainingResult.memory.totalPerGpuGB.toFixed(1)}
                    <span className="text-xs font-normal text-slate-500"> / {trainingResult.vramCapacityGB} GB</span>
                  </div>
                  <div
                    className={`text-xs font-semibold ${
                      trainingResult.isOom
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    利用率 {trainingResult.vramUtilizationPct.toFixed(1)}%
                  </div>
                </div>
              </div>

              {trainingResult.topologyWarning && (
                <div className="rounded-xl border border-amber-300/80 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{trainingResult.topologyWarning}</span>
                </div>
              )}

              {/* 单卡五维堆叠条形图 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      单卡显存五维堆叠解剖图
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      拓扑：{trainingInput.zeroStage.toUpperCase()} × TP={trainingResult.tp} × PP={trainingResult.pp}{' '}
                      × DP={trainingResult.dp} · 模型状态总开销 {trainingResult.bytesPerParamModelStates.toFixed(1)}Ψ
                    </p>
                  </div>
                  {trainingResult.muonSavingsPerGpuGB > 0.05 && (
                    <button
                      type="button"
                      onClick={() =>
                        setTrainingInput((prev) => ({
                          ...prev,
                          optimizer: prev.optimizer === 'muon' ? 'adamw' : 'muon',
                        }))
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/70 hover:opacity-90"
                    >
                      <Sparkles className="w-3 h-3" />
                      {trainingInput.optimizer === 'muon'
                        ? `Muon 已单卡净省 ${trainingResult.muonSavingsPerGpuGB.toFixed(2)} GB`
                        : `切至 Muon (8Ψ) 可省 ${trainingResult.muonSavingsPerGpuGB.toFixed(2)} GB/卡`}
                    </button>
                  )}
                </div>

                <MemoryStackedSvg result={trainingResult} />
              </div>

              {/* 6PFLOPs·day 算力与训练总工期看板 */}
              <SpotlightCard className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-primary-500" />
                    6PFLOPs·day 算力与集群训练总工期
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    C = {trainingResult.flopsMultiplier} × N_act × D
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">预计训练总工期</div>
                    <div
                      data-training-duration="1"
                      className="mt-1 text-lg font-bold font-mono tabular-nums text-primary-600 dark:text-primary-400"
                    >
                      <RollingNumber value={trainingResult.durationDaysPart} /> 天{' '}
                      <RollingNumber value={trainingResult.durationHoursPart} /> 时
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      共 <RollingNumber value={trainingResult.totalHours} format={{ maximumFractionDigits: 1 }} /> 小时
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">总算力规模</div>
                    <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      {trainingResult.pflopsDays >= 1000 ? (
                        <RollingNumber
                          value={trainingResult.pflopsDays / 1000}
                          format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }}
                          suffix="K"
                        />
                      ) : (
                        <RollingNumber
                          value={trainingResult.pflopsDays}
                          format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                        />
                      )}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">PFLOPs·day</div>
                  </div>

                  <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">推荐最小集群</div>
                    <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      <RollingNumber value={trainingResult.recommendedMinGpus} suffix=" 卡" />
                    </div>
                    <div className="text-[10px] text-slate-500">{trainingResult.gpu.shortName}</div>
                  </div>

                  <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">估算集群租卡费用</div>
                    <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                      <RollingNumber
                        value={Math.round(trainingResult.estimatedRentalUsd)}
                        prefix="$"
                        locales="en-US"
                      />
                    </div>
                    <div className="text-[10px] font-mono text-slate-500">
                      ${trainingResult.gpu.hourlyUsd}/卡·时
                    </div>
                  </div>
                </div>

                {/* 工程诊断微条 */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs pt-1">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/60 dark:border-slate-800 px-3 py-2">
                    <span className="text-slate-500 dark:text-slate-400">集群有效算力：</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      <RollingNumber
                        value={trainingResult.effectiveClusterPflops}
                        format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }}
                        suffix=" PFLOPs"
                      />
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/60 dark:border-slate-800 px-3 py-2">
                    <span className="text-slate-500 dark:text-slate-400">Chinchilla 20N 倍率：</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      <RollingNumber
                        value={trainingResult.tokensToChinchillaRatio}
                        format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                        suffix="×"
                      />{' '}
                      (最优 {trainingResult.chinchillaOptimalTokensT.toFixed(2)}T)
                    </span>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/60 dark:border-slate-800 px-3 py-2">
                    <span className="text-slate-500 dark:text-slate-400">1F1B 流水线气泡：</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      <RollingNumber
                        value={trainingResult.ppBubbleRatioPct}
                        format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                        suffix="%"
                      />
                    </span>
                  </div>
                </div>
              </SpotlightCard>
            </div>
          </section>
        )}

        {/* ==================== 计算器 2：集合通信带宽与重叠分析 ==================== */}
        {activeTab === 'collective' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6" data-calc-panel="collective">
            {/* 左列：通信拓扑配置 */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Network className="w-4 h-4 text-emerald-500" />
                  经典通信场景预设
                </h2>
                <div className="grid grid-cols-1 gap-2">
                  {COLLECTIVE_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyCollectivePreset(p.id)}
                      className={`text-left p-2.5 rounded-xl border transition-colors ${
                        collectivePresetId === p.id
                          ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-950/40'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">{p.label}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{p.description}</div>
                    </button>
                  ))}
                </div>

                {/* 算子 & 算法 */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">集合通信原语</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'allreduce', label: 'AllReduce (2(N-1)/N)' },
                        { id: 'allgather', label: 'AllGather ((N-1)/N)' },
                        { id: 'reducescatter', label: 'ReduceScatter ((N-1)/N)' },
                        { id: 'alltoall', label: 'MoE All-to-All' },
                      ] as { id: CollectiveOp; label: string }[]
                    ).map((op) => (
                      <button
                        key={op.id}
                        type="button"
                        data-comm-op={op.id}
                        onClick={() => {
                          setCollectivePresetId('custom');
                          setCollectiveInput((prev) => ({ ...prev, op: op.id }));
                        }}
                        className={`py-2 px-2.5 rounded-xl text-xs font-semibold border transition-colors ${
                          collectiveInput.op === op.id
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {op.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {(['ring', 'tree'] as CollectiveAlgo[]).map((algo) => (
                    <button
                      key={algo}
                      type="button"
                      onClick={() => setCollectiveInput((prev) => ({ ...prev, algorithm: algo }))}
                      className={`py-1.5 rounded-lg text-xs font-semibold border ${
                        collectiveInput.algorithm === algo
                          ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {algo === 'ring' ? 'Ring 环形算法 (大包高带宽)' : 'Double-Tree 树形 (小包低延迟)'}
                    </button>
                  ))}
                </div>

                {/* 滑块组 */}
                <div className="space-y-3 pt-1">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">消息体量 S (MB)</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {collectiveInput.messageSizeMB} MB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={4096}
                      step={1}
                      value={collectiveInput.messageSizeMB}
                      onChange={(e) =>
                        setCollectiveInput((prev) => ({ ...prev, messageSizeMB: Number(e.target.value) }))
                      }
                      className="w-full accent-primary-600"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">通信环卡数 N</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {collectiveInput.worldSize} 卡 ({collectiveResult.nodeCount} 机)
                        </span>
                      </div>
                      <input
                        type="range"
                        min={2}
                        max={512}
                        step={2}
                        value={collectiveInput.worldSize}
                        onChange={(e) =>
                          setCollectiveInput((prev) => ({ ...prev, worldSize: Number(e.target.value) }))
                        }
                        className="w-full accent-primary-600"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">单步计算窗口</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {collectiveInput.computeStepMs} ms
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={120}
                        step={1}
                        value={collectiveInput.computeStepMs}
                        onChange={(e) =>
                          setCollectiveInput((prev) => ({ ...prev, computeStepMs: Number(e.target.value) }))
                        }
                        className="w-full accent-emerald-600"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">机内 NVLink (双向)</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {collectiveInput.nvlinkBidirGBs} GB/s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={400}
                        max={900}
                        step={50}
                        value={collectiveInput.nvlinkBidirGBs}
                        onChange={(e) =>
                          setCollectiveInput((prev) => ({ ...prev, nvlinkBidirGBs: Number(e.target.value) }))
                        }
                        className="w-full accent-primary-600"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-slate-600 dark:text-slate-400">机间 IB / RoCE</span>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">
                          {collectiveInput.ibGbps} Gb/s
                        </span>
                      </div>
                      <input
                        type="range"
                        min={100}
                        max={400}
                        step={50}
                        value={collectiveInput.ibGbps}
                        onChange={(e) =>
                          setCollectiveInput((prev) => ({ ...prev, ibGbps: Number(e.target.value) }))
                        }
                        className="w-full accent-amber-500"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 右列：algbw/busbw 遥测 + 重叠时间线 + Ring vs Tree 扫频图 */}
            <div className="lg:col-span-7 space-y-4">
              {/* 阻塞预警横幅 */}
              <div
                data-comm-severity={collectiveResult.severity}
                className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  collectiveResult.severity === 'critical'
                    ? 'border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/35'
                    : collectiveResult.severity === 'warning'
                      ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30'
                      : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30'
                }`}
              >
                <div className="space-y-1">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    {collectiveResult.verdictLabel}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {collectiveResult.verdictAdvice}
                  </p>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-2xl font-bold text-slate-900 dark:text-white">
                    <RollingNumber
                      value={collectiveResult.blockingSharePct}
                      format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                      suffix="%"
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">通信阻塞占比</div>
                </div>
              </div>

              {/* 4 项 NCCL 核心遥测卡 */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">有效总线带宽 busbw</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-primary-600 dark:text-primary-400">
                    <RollingNumber
                      value={collectiveResult.busBwGBs}
                      format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                      suffix=" GB/s"
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    algbw {collectiveResult.algBwGBs.toFixed(1)} GB/s
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Ring 理论耗时</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    <RollingNumber
                      value={collectiveResult.ringTimeMs}
                      format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }}
                      suffix=" ms"
                    />
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {collectiveResult.recommendedAlgo === 'ring' ? '推荐最优' : '大包优势'}
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Tree 理论耗时</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    <RollingNumber
                      value={collectiveResult.treeTimeMs}
                      format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }}
                      suffix=" ms"
                    />
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {collectiveResult.recommendedAlgo === 'tree' ? '推荐最优' : 'O(log N) 低延迟'}
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">瓶颈链路利用率</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    <RollingNumber
                      value={collectiveResult.linkEfficiencyPct}
                      format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                      suffix="%"
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">
                    上限 {collectiveResult.bottleneckLinkGBs.toFixed(0)} GB/s
                  </div>
                </SpotlightCard>
              </div>

              {/* 计算-通信重叠时间轴可视化 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-primary-500" />
                    计算与通信异步重叠时间轴
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    瓶颈：{collectiveResult.bottleneckName}
                  </span>
                </div>
                {(() => {
                  const totalStepMs = collectiveInput.computeStepMs + collectiveResult.exposedCommMs;
                  const compPct = (collectiveInput.computeStepMs / totalStepMs) * 100;
                  const exposedPct = (collectiveResult.exposedCommMs / totalStepMs) * 100;
                  const hiddenPct = (collectiveResult.hiddenCommMs / totalStepMs) * 100;
                  return (
                    <div className="space-y-2">
                      <div className="h-7 w-full rounded-lg bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                        <div
                          className="h-full bg-emerald-500/85 flex items-center justify-center text-[11px] font-mono font-semibold text-white truncate px-2"
                          style={{ width: `${compPct}%` }}
                        >
                          计算 {collectiveInput.computeStepMs}ms
                        </div>
                        {exposedPct > 0.5 && (
                          <div
                            className="h-full bg-rose-500 flex items-center justify-center text-[11px] font-mono font-semibold text-white truncate px-1.5"
                            style={{ width: `${exposedPct}%` }}
                          >
                            阻塞 +{collectiveResult.exposedCommMs.toFixed(1)}ms
                          </div>
                        )}
                      </div>
                      <div className="h-3.5 w-full rounded bg-slate-100 dark:bg-slate-800/70 overflow-hidden flex">
                        <div
                          className="h-full bg-sky-500/80"
                          style={{ width: `${hiddenPct}%` }}
                          title={`已被计算掩盖的通信：${collectiveResult.hiddenCommMs.toFixed(2)} ms`}
                        />
                        {exposedPct > 0.2 && (
                          <div
                            className="h-full bg-rose-500/80"
                            style={{ width: `${exposedPct}%` }}
                            title={`暴露阻塞的通信：${collectiveResult.exposedCommMs.toFixed(2)} ms`}
                          />
                        )}
                      </div>
                      <div className="flex flex-wrap justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        <span>已掩盖通信：{collectiveResult.hiddenCommMs.toFixed(2)} ms（上限重叠率 {(collectiveResult.overlapCapRatio * 100).toFixed(0)}%）</span>
                        <span>暴露阻塞：{collectiveResult.exposedCommMs.toFixed(2)} ms</span>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* Ring vs Tree 扫频曲线 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Ring vs Double-Tree 扫频有效总线带宽（1MB ~ 2GB）
                  </h3>
                  <div className="flex items-center gap-3 text-[11px] font-mono">
                    <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                      <span className="w-3 h-0.5 bg-sky-600 inline-block" /> Ring
                    </span>
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <span className="w-3 h-0.5 bg-emerald-500 inline-block" /> Tree
                    </span>
                  </div>
                </div>
                <CollectiveSweepSvg result={collectiveResult} activeSizeMB={collectiveInput.messageSizeMB} />
              </div>
            </div>
          </section>
        )}

        {/* ==================== 计算器 3：SAG2 vs HNSW TCO 选型 ==================== */}
        {activeTab === 'tco' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6" data-calc-panel="tco">
            {/* 左列：规模与向量化参数 */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Database className="w-4 h-4 text-amber-500" />
                  检索语料规模与向量库参数
                </h2>

                {/* 文档段落数 */}
                <div className="space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">文档切片总数（1万 ~ 5,000万）</span>
                    <span className="font-mono font-bold text-primary-600 dark:text-primary-400">
                      {formatDocCountCn(tcoInput.docCount)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={7.69897}
                    step={0.05}
                    value={docLogValue}
                    onChange={(e) => {
                      const nextDocs = Math.round(Math.pow(10, Number(e.target.value)) / 1000) * 1000;
                      setTcoInput((prev) => ({
                        ...prev,
                        docCount: Math.max(10_000, Math.min(50_000_000, nextDocs)),
                      }));
                    }}
                    className="w-full accent-primary-600"
                  />
                  <div className="grid grid-cols-5 gap-1">
                    {[
                      { v: 10_000, label: '1万' },
                      { v: 100_000, label: '10万' },
                      { v: 1_000_000, label: '100万' },
                      { v: 10_000_000, label: '1000万' },
                      { v: 50_000_000, label: '5000万' },
                    ].map((preset) => (
                      <button
                        key={preset.v}
                        type="button"
                        onClick={() => setTcoInput((prev) => ({ ...prev, docCount: preset.v }))}
                        className={`py-1 rounded-lg text-[11px] font-mono border ${
                          tcoInput.docCount === preset.v
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-bold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 向量维度 */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    稠密向量维度（Embedding Dim）
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {([768, 1536, 3072] as VectorDim[]).map((dim) => (
                      <button
                        key={dim}
                        type="button"
                        onClick={() => setTcoInput((prev) => ({ ...prev, vectorDim: dim }))}
                        className={`py-2 rounded-xl text-xs font-mono font-semibold border ${
                          tcoInput.vectorDim === dim
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {dim}d
                      </button>
                    ))}
                  </div>
                </div>

                {/* 量化方式 */}
                <div className="space-y-1.5">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    HNSW 向量内存量化策略
                  </span>
                  <div className="grid grid-cols-1 gap-1.5">
                    {VECTOR_QUANT_SPECS.map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => setTcoInput((prev) => ({ ...prev, quantization: q.id as VectorQuantization }))}
                        className={`text-left px-3 py-2 rounded-xl border transition-colors ${
                          tcoInput.quantization === q.id
                            ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-950/40'
                            : 'border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">{q.label}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">{q.recallNote}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 日均查询量 */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">日均检索查询量</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {tcoInput.dailyQueries.toLocaleString('en-US')} 次/日
                    </span>
                  </div>
                  <input
                    type="range"
                    min={3}
                    max={6.7}
                    step={0.1}
                    value={queryLogValue}
                    onChange={(e) => {
                      const nextQ = Math.round(Math.pow(10, Number(e.target.value)) / 100) * 100;
                      setTcoInput((prev) => ({ ...prev, dailyQueries: Math.max(1_000, Math.min(5_000_000, nextQ)) }));
                    }}
                    className="w-full accent-amber-500"
                  />
                </div>
              </div>
            </div>

            {/* 右列：TCO 结论 + 双引擎明细 + 条形图 */}
            <div className="lg:col-span-7 space-y-4">
              {/* 选型结论横幅 */}
              <div className="rounded-2xl border border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-emerald-800 dark:text-emerald-300">
                    {tcoResult.recommendationTitle}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {tcoResult.recommendationReason}
                  </p>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400">
                    <RollingNumber
                      value={tcoResult.monthlySavingsPct}
                      prefix="-"
                      suffix="%"
                      format={{ maximumFractionDigits: 0 }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">月度账单降幅</div>
                </div>
              </div>

              {/* 双架构并列对比卡 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <SpotlightCard className="rounded-2xl border-2 border-emerald-400/70 dark:border-emerald-700 bg-white dark:bg-slate-900/80 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      Agentic-SAG2 (SQLite FTS5)
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300">
                      DevLog 现网方案
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-500">常驻内存 RAM</div>
                      <div className="text-base font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {formatGB(tcoResult.sag2.residentRamGB)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-500">月云服务器账单</div>
                      <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                        {formatUsd(tcoResult.sag2.monthlyTotalUsd)}/月
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-500">Embedding 构建费</div>
                      <div className="text-base font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">$0</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-500">热 / 冷查询延迟</div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                        {tcoResult.sag2.hotLatencyMs.toFixed(1)} / {tcoResult.sag2.coldLatencyMs.toFixed(0)}ms
                      </div>
                    </div>
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      HNSW 稠密向量库 ({tcoInput.vectorDim}d)
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {tcoInput.quantization.toUpperCase()}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-500">常驻内存 RAM</div>
                      <div className="text-base font-bold text-rose-600 dark:text-rose-400 mt-0.5">
                        {formatGB(tcoResult.hnsw.residentRamGB)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-500">月度总费用</div>
                      <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                        {formatUsd(tcoResult.hnsw.monthlyTotalUsd)}/月
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-500">初始 Embedding 费</div>
                      <div className="text-base font-bold text-amber-600 dark:text-amber-400 mt-0.5">
                        {formatUsd(tcoResult.hnsw.initialEmbedApiUsd)}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60">
                      <div className="text-[10px] font-sans text-slate-500">热 / 冷查询延迟</div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                        {tcoResult.hnsw.hotLatencyMs.toFixed(1)} / {tcoResult.hnsw.coldLatencyMs.toFixed(0)}ms
                      </div>
                    </div>
                  </div>
                </SpotlightCard>
              </div>

              {/* 直观对比进度条 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <HardDrive className="w-4 h-4 text-primary-500" />
                    RAM 成本、账单与冷热延迟对比
                  </h3>
                  <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                    年度净省 {formatUsd(tcoResult.annualSavingsUsd)} · 内存省 {tcoResult.ramReductionRatio.toFixed(1)}×
                  </span>
                </div>
                <TcoComparisonSvg result={tcoResult} />
              </div>
            </div>
          </section>
        )}

        {/* ==================== 计算器 4：推理集群 SLA 配卡与自建 vs 商业 API 盈亏平衡 ==================== */}
        {activeTab === 'serving' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6" data-calc-panel="serving">
            {/* 左列：模型 / 业务流量 & SLA / 自建显卡与商业 API 定价 */}
            <div className="lg:col-span-5 space-y-4">
              {/* 1. 模型与部署精度 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Layers className="w-4 h-4 text-primary-500" />
                    推理模型与量化部署（vLLM / SGLang）
                  </h2>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    单副本 TP={servingResult.tpPerReplica}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {SERVING_MODEL_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      data-serving-model={p.id}
                      onClick={() => applyServingModelPreset(p.id)}
                      className={`text-left p-2.5 rounded-xl border transition-colors ${
                        servingModelPresetId === p.id
                          ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-950/45'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">{p.label}</div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {p.badge} · {p.defaultWeightPrecision.toUpperCase()}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3 pt-0.5">
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">权重精度</span>
                    <div className="grid grid-cols-3 gap-1">
                      {(['fp16', 'fp8', 'int4'] as ServingWeightPrecision[]).map((prec) => (
                        <button
                          key={prec}
                          type="button"
                          data-serving-prec={prec}
                          onClick={() => setServingInput((prev) => ({ ...prev, weightPrecision: prec }))}
                          className={`py-1.5 rounded-lg text-[11px] font-mono font-semibold border ${
                            servingInput.weightPrecision === prec
                              ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {prec.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-400">KV Cache 精度</span>
                    <div className="grid grid-cols-2 gap-1">
                      {(['fp16', 'fp8'] as ServingKvPrecision[]).map((kv) => (
                        <button
                          key={kv}
                          type="button"
                          onClick={() => setServingInput((prev) => ({ ...prev, kvPrecision: kv }))}
                          className={`py-1.5 rounded-lg text-[11px] font-mono font-semibold border ${
                            servingInput.kvPrecision === kv
                              ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          KV {kv.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. 业务流量规模与 SLA 约束 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-emerald-500" />
                  业务流量规模与延迟 SLA 目标
                </h2>

                {/* 日请求量（对数滑块 1K ~ 10M） */}
                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">日请求总量（1K ~ 10M req/day）</span>
                    <span className="font-mono font-bold text-primary-600 dark:text-primary-400">
                      {formatReqCountShort(servingInput.dailyRequests)} 次/日
                    </span>
                  </div>
                  <input
                    type="range"
                    min={3}
                    max={7}
                    step={0.05}
                    value={servingReqLogValue}
                    onChange={(e) => {
                      const raw = Math.pow(10, Number(e.target.value));
                      const rounded = raw >= 100_000 ? Math.round(raw / 10_000) * 10_000 : Math.round(raw / 1_000) * 1_000;
                      setServingInput((prev) => ({
                        ...prev,
                        dailyRequests: Math.max(1_000, Math.min(10_000_000, rounded)),
                      }));
                    }}
                    className="w-full accent-primary-600"
                  />
                  <div className="grid grid-cols-5 gap-1">
                    {[
                      { v: 10_000, label: '10K' },
                      { v: 100_000, label: '100K' },
                      { v: 500_000, label: '500K' },
                      { v: 2_000_000, label: '2M' },
                      { v: 10_000_000, label: '10M' },
                    ].map((preset) => (
                      <button
                        key={preset.v}
                        type="button"
                        data-serving-req={preset.v}
                        onClick={() => setServingInput((prev) => ({ ...prev, dailyRequests: preset.v }))}
                        className={`py-1 rounded-lg text-[11px] font-mono border ${
                          servingInput.dailyRequests === preset.v
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-bold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 峰均比 & 输入/输出 Token */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">峰均比</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {servingInput.peakToAvgRatio.toFixed(1)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={8}
                      step={0.2}
                      value={servingInput.peakToAvgRatio}
                      onChange={(e) =>
                        setServingInput((prev) => ({ ...prev, peakToAvgRatio: Number(e.target.value) }))
                      }
                      className="w-full accent-amber-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">均输入 Tok</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {servingInput.avgInputTokens}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={128}
                      max={16384}
                      step={128}
                      value={servingInput.avgInputTokens}
                      onChange={(e) =>
                        setServingInput((prev) => ({ ...prev, avgInputTokens: Number(e.target.value) }))
                      }
                      className="w-full accent-primary-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">均输出 Tok</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {servingInput.avgOutputTokens}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={64}
                      max={4096}
                      step={64}
                      value={servingInput.avgOutputTokens}
                      onChange={(e) =>
                        setServingInput((prev) => ({ ...prev, avgOutputTokens: Number(e.target.value) }))
                      }
                      className="w-full accent-primary-600"
                    />
                  </div>
                </div>

                {/* 首字延迟 TTFT SLA & 吐字间隔 ITL SLA */}
                <div className="grid grid-cols-2 gap-3 pt-0.5">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">首字延迟 TTFT ≤</span>
                      <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        {servingInput.ttftSlaMs} ms
                      </span>
                    </div>
                    <input
                      type="range"
                      min={200}
                      max={3000}
                      step={50}
                      value={servingInput.ttftSlaMs}
                      onChange={(e) =>
                        setServingInput((prev) => ({ ...prev, ttftSlaMs: Number(e.target.value) }))
                      }
                      className="w-full accent-emerald-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">吐字间隔 ITL ≤</span>
                      <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        {servingInput.itlSlaMs} ms
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={80}
                      step={2}
                      value={servingInput.itlSlaMs}
                      onChange={(e) =>
                        setServingInput((prev) => ({ ...prev, itlSlaMs: Number(e.target.value) }))
                      }
                      className="w-full accent-emerald-600"
                    />
                  </div>
                </div>
              </div>

              {/* 3. 自建显卡选型 & 商业 API 百万 Token 单价 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Server className="w-4 h-4 text-rose-500" />
                  自建显卡租赁时薪 vs 商业 API 定价
                </h2>

                <div className="grid grid-cols-2 gap-1.5">
                  {SERVING_GPU_SPECS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      data-serving-gpu={g.id}
                      onClick={() =>
                        setServingInput((prev) => ({
                          ...prev,
                          gpuId: g.id as ServingGpuId,
                          gpuHourlyUsd: g.defaultHourlyUsd,
                        }))
                      }
                      className={`text-left p-2.5 rounded-xl border transition-colors ${
                        servingInput.gpuId === g.id
                          ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-950/45'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">{g.shortName}</span>
                        <span className="text-[11px] font-mono font-bold text-primary-600 dark:text-primary-400">
                          ${g.defaultHourlyUsd}/hr
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        {g.memBwGBs} GB/s · {g.badge}
                      </div>
                    </button>
                  ))}
                </div>

                {/* 时薪微调 & 运维冗余 */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">单卡租赁时薪</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        ${servingInput.gpuHourlyUsd.toFixed(2)}/hr
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.25}
                      max={8.0}
                      step={0.05}
                      value={servingInput.gpuHourlyUsd}
                      onChange={(e) =>
                        setServingInput((prev) => ({ ...prev, gpuHourlyUsd: Number(e.target.value) }))
                      }
                      className="w-full accent-primary-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">运维/网关冗余</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        +{servingInput.opsOverheadPct ?? 15}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      step={5}
                      value={servingInput.opsOverheadPct ?? 15}
                      onChange={(e) =>
                        setServingInput((prev) => ({ ...prev, opsOverheadPct: Number(e.target.value) }))
                      }
                      className="w-full accent-slate-600"
                    />
                  </div>
                </div>

                {/* 商业 API 快捷档位 */}
                <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                    对照商业 API 单价（$/1M Tokens 输入 / 输出）
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {COMMERCIAL_API_PRESETS.map((api) => (
                      <button
                        key={api.id}
                        type="button"
                        data-serving-api={api.id}
                        onClick={() => applyServingApiPreset(api.id)}
                        className={`text-left px-2.5 py-2 rounded-xl border transition-colors ${
                          servingApiPresetId === api.id
                            ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/35'
                            : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                        }`}
                      >
                        <div className="text-[11px] font-semibold text-slate-900 dark:text-white truncate">
                          {api.label}
                        </div>
                        <div className="text-[10px] font-mono text-rose-600 dark:text-rose-400">{api.tier}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* 商业 API 输入/输出单价微调 */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">API 输入 ($/1M)</span>
                      <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                        ${servingInput.apiInputUsdPerM.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.05}
                      max={10}
                      step={0.05}
                      value={servingInput.apiInputUsdPerM}
                      onChange={(e) => {
                        setServingApiPresetId('custom');
                        setServingInput((prev) => ({ ...prev, apiInputUsdPerM: Number(e.target.value) }));
                      }}
                      className="w-full accent-rose-500"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">API 输出 ($/1M)</span>
                      <span className="font-mono font-semibold text-rose-600 dark:text-rose-400">
                        ${servingInput.apiOutputUsdPerM.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.1}
                      max={50}
                      step={0.1}
                      value={servingInput.apiOutputUsdPerM}
                      onChange={(e) => {
                        setServingApiPresetId('custom');
                        setServingInput((prev) => ({ ...prev, apiOutputUsdPerM: Number(e.target.value) }));
                      }}
                      className="w-full accent-rose-500"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 右列：ROI 选型结论 + 4 核心指标卡 + 原生 SVG 盈亏平衡双曲线图 + Continuous Batching 诊断 */}
            <div className="lg:col-span-7 space-y-4">
              {/* 选型结论横幅 */}
              <div
                data-serving-verdict={servingResult.recommendation}
                className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  servingResult.recommendation === 'self-hosted'
                    ? 'border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/75 dark:bg-emerald-950/30'
                    : servingResult.recommendation === 'hybrid'
                      ? 'border-amber-300/80 dark:border-amber-800/70 bg-amber-50/75 dark:bg-amber-950/30'
                      : 'border-sky-300/80 dark:border-sky-800/70 bg-sky-50/75 dark:bg-sky-950/30'
                }`}
              >
                <div className="space-y-1">
                  <div
                    className={`text-sm font-bold ${
                      servingResult.recommendation === 'self-hosted'
                        ? 'text-emerald-800 dark:text-emerald-300'
                        : servingResult.recommendation === 'hybrid'
                          ? 'text-amber-800 dark:text-amber-300'
                          : 'text-sky-800 dark:text-sky-300'
                    }`}
                  >
                    {servingResult.recommendationTitle}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {servingResult.recommendationReason}
                  </p>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div
                    className={`text-xl font-bold ${
                      servingResult.monthlyDeltaUsd >= 0
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-sky-700 dark:text-sky-400'
                    }`}
                  >
                    {servingResult.monthlyDeltaUsd >= 0 ? '自建月省 ' : 'API 月省 '}
                    {formatUsd(Math.abs(servingResult.monthlyDeltaUsd))}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    降本 {servingResult.savingsPct.toFixed(0)}% · 年差额 {formatUsd(Math.abs(servingResult.annualDeltaUsd))}
                  </div>
                </div>
              </div>

              {servingResult.slaWarning && (
                <div
                  data-serving-sla-warning="1"
                  className="rounded-xl border border-rose-300/80 dark:border-rose-800/80 bg-rose-50/80 dark:bg-rose-950/35 px-4 py-2.5 text-xs text-rose-800 dark:text-rose-300 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{servingResult.slaWarning}</span>
                </div>
              )}

              {/* 4 大核心配卡与账单遥测卡 */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">峰值 SLA 最小配卡</div>
                  <div
                    data-serving-min-gpus="1"
                    className="mt-1 text-lg font-bold font-mono tabular-nums text-primary-600 dark:text-primary-400"
                  >
                    <RollingNumber value={servingResult.minGpus} suffix=" 卡" />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">
                    {servingResult.minReplicas} 副本 × TP={servingResult.tpPerReplica} {servingResult.gpu.shortName}
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">自建集群月总成本</div>
                  <div
                    data-serving-self-cost="1"
                    className="mt-1 text-lg font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400"
                  >
                    <RollingNumber
                      value={Math.round(servingResult.selfHostedMonthlyUsd)}
                      prefix="$"
                      suffix="/月"
                      locales="en-US"
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    等效 ${servingResult.selfHostedEffectiveUsdPerM.toFixed(2)}/1M tok
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">商业 API 月账单</div>
                  <div
                    data-serving-api-cost="1"
                    className="mt-1 text-lg font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400"
                  >
                    <RollingNumber
                      value={Math.round(servingResult.apiMonthlyUsd)}
                      prefix="$"
                      suffix="/月"
                      locales="en-US"
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    混合 ${servingResult.blendedApiUsdPerM.toFixed(2)}/1M tok
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">精确盈亏平衡点</div>
                  <div
                    data-serving-breakeven-val="1"
                    className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400"
                  >
                    {servingResult.breakEvenReachable && servingResult.breakEvenDailyTokens !== null
                      ? `${formatTokensShort(servingResult.breakEvenDailyTokens)}/日`
                      : 'API 占优'}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 truncate">
                    {servingResult.breakEvenReachable && servingResult.breakEvenDailyRequests !== null
                      ? `≈ ${formatReqCountShort(servingResult.breakEvenDailyRequests)} req/日`
                      : `边际 $${servingResult.marginalSelfHostedUsdPerM.toFixed(2)}/M`}
                  </div>
                </SpotlightCard>
              </div>

              {/* 核心可视化：原生 SVG 日均 Token 量 × 月成本双曲线交叉图 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <TrendingUp className="w-4 h-4 text-emerald-500" />
                      日均 Token 量 × 月成本双曲线交叉图（Break-Even ROI）
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {servingResult.breakEvenReason}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                    <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400">
                      <span className="w-3 h-0.5 bg-sky-600 inline-block" /> 自建 GPU 集群
                    </span>
                    <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
                      <span className="w-3 h-0.5 bg-rose-600 inline-block" /> 商业 API 账单
                    </span>
                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> 盈亏平衡点
                    </span>
                  </div>
                </div>
                <ServingBreakEvenSvg result={servingResult} />
              </div>

              {/* Continuous Batching 并发显存与 Roofline 吞吐诊断卡 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Gauge className="w-4 h-4 text-primary-500" />
                    Continuous Batching 并发上限与 Roofline 吞吐解剖
                  </h3>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    瓶颈：{servingResult.bottleneckLabel}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono tabular-nums">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/60 dark:border-slate-800 p-2.5">
                    <div className="text-[10px] font-sans text-slate-500">KV 显存池 / 单请求</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                      {servingResult.replicaKvPoolGB.toFixed(1)}G / {(servingResult.kvPerRequestGB * 1024).toFixed(0)}MB
                    </div>
                    <div className="text-[10px] text-slate-500">KV 上限 {servingResult.maxConcurrentByKv} 并发</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/60 dark:border-slate-800 p-2.5">
                    <div className="text-[10px] font-sans text-slate-500">有效连续批大小</div>
                    <div className="text-sm font-bold text-primary-600 dark:text-primary-400 mt-0.5">
                      B = {servingResult.effectiveBatchSize}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      ITL 带宽上限 {servingResult.maxConcurrentByItl} 并发
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/60 dark:border-slate-800 p-2.5">
                    <div className="text-[10px] font-sans text-slate-500">预估 TTFT / ITL</div>
                    <div
                      className={`text-sm font-bold mt-0.5 ${
                        servingResult.slaFeasible
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {servingResult.predictedTtftMs.toFixed(0)} / {servingResult.predictedItlMs.toFixed(1)}ms
                    </div>
                    <div className="text-[10px] text-slate-500">
                      SLA ≤ {servingInput.ttftSlaMs} / {servingInput.itlSlaMs}ms
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/60 dark:border-slate-800 p-2.5">
                    <div className="text-[10px] font-sans text-slate-500">峰值 QPS / 吞吐</div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                      {servingResult.peakQps.toFixed(1)} QPS
                    </div>
                    <div className="text-[10px] text-slate-500">
                      出 {Math.round(servingResult.peakOutputTokPerSec).toLocaleString('en-US')} tok/s
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ==================== 计算器 5：PD 分离调度与跨机 KV 传输带宽仿真 ==================== */}
        {activeTab === 'pd-disagg' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6" data-calc-panel="pd-disagg">
            {/* 左列：模型预设、业务负载、跨机互联与单卡算力带宽 */}
            <div className="lg:col-span-5 space-y-4">
              {/* 1. 模型与注意力架构预设 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <ArrowLeftRight className="w-4 h-4 text-sky-500" />
                    模型规格与注意力机制（MLA vs GQA vs MHA）
                  </h2>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {PD_MODEL_PRESETS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      data-pd-model={m.id}
                      onClick={() => setPdInput((prev) => ({ ...prev, modelId: m.id as PdModelPresetId }))}
                      className={`text-left p-2.5 rounded-xl border transition-colors ${
                        pdInput.modelId === m.id
                          ? 'border-sky-500 bg-sky-50/75 dark:bg-sky-950/40'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">{m.label}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold shrink-0 ${
                            m.attentionKind === 'mla'
                              ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                              : m.attentionKind === 'gqa'
                                ? 'bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300'
                                : 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {m.attentionKind.toUpperCase()}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{m.highlightNote}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* 2. Prompt/Output 长度、目标 QPS 与 KV 精度 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-emerald-500" />
                  业务上下文负载与目标吞吐
                </h2>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">平均输入 Prompt 长度 L_in</span>
                    <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                      {pdInput.avgPromptTokens.toLocaleString('en-US')} tokens
                    </span>
                  </div>
                  <input
                    type="range"
                    min={512}
                    max={65536}
                    step={512}
                    value={pdInput.avgPromptTokens}
                    onChange={(e) =>
                      setPdInput((prev) => ({ ...prev, avgPromptTokens: Number(e.target.value) }))
                    }
                    className="w-full accent-sky-600"
                  />
                  <div className="grid grid-cols-4 gap-1.5">
                    {[2048, 4096, 16384, 32768].map((len) => (
                      <button
                        key={len}
                        type="button"
                        data-pd-prompt-len={len}
                        onClick={() => setPdInput((prev) => ({ ...prev, avgPromptTokens: len }))}
                        className={`py-1 rounded-lg text-[11px] font-mono border ${
                          pdInput.avgPromptTokens === len
                            ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300 font-bold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {len / 1024}K
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">输出长度 L_out</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {pdInput.avgOutputTokens} tok
                      </span>
                    </div>
                    <input
                      type="range"
                      min={64}
                      max={4096}
                      step={64}
                      value={pdInput.avgOutputTokens}
                      onChange={(e) =>
                        setPdInput((prev) => ({ ...prev, avgOutputTokens: Number(e.target.value) }))
                      }
                      className="w-full accent-primary-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">目标集群 QPS</span>
                      <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                        {pdInput.targetQps} req/s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={300}
                      step={2}
                      value={pdInput.targetQps}
                      onChange={(e) =>
                        setPdInput((prev) => ({ ...prev, targetQps: Number(e.target.value) }))
                      }
                      className="w-full accent-emerald-600"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs text-slate-600 dark:text-slate-400">KV Cache 传输精度</span>
                  <div className="flex gap-1.5">
                    {(['bf16', 'fp8'] as PdKvPrecision[]).map((kvp) => (
                      <button
                        key={kvp}
                        type="button"
                        data-pd-kv-prec={kvp}
                        onClick={() => setPdInput((prev) => ({ ...prev, kvPrecision: kvp }))}
                        className={`px-3 py-1 rounded-lg text-xs font-mono font-semibold border ${
                          (pdInput.kvPrecision ?? 'bf16') === kvp
                            ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {kvp.toUpperCase()} ({kvp === 'bf16' ? '2B' : '1B'})
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 3. 跨节点互联带宽与单卡硬件算力/带宽 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Network className="w-4 h-4 text-amber-500" />
                  跨节点互联网络 & 单卡算力/显存带宽
                </h2>

                <div className="grid grid-cols-2 gap-1.5">
                  {PD_INTERCONNECT_SPECS.map((ic) => (
                    <button
                      key={ic.id}
                      type="button"
                      data-pd-interconnect={ic.id}
                      onClick={() =>
                        setPdInput((prev) => ({ ...prev, interconnectId: ic.id as PdInterconnectId }))
                      }
                      className={`text-left p-2.5 rounded-xl border transition-colors ${
                        pdInput.interconnectId === ic.id
                          ? 'border-amber-500 bg-amber-50/75 dark:bg-amber-950/35'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">{ic.shortLabel}</div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        有效 {(ic.unidirPeakGBs * ic.protocolEfficiency).toFixed(0)} GB/s
                      </div>
                    </button>
                  ))}
                </div>

                {/* 单卡快速预设 */}
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[
                    { label: 'H200 (1979T/4800G)', tflops: 1979, bw: 4800, vram: 141 },
                    { label: 'H800 (1979T/3350G)', tflops: 1979, bw: 3350, vram: 80 },
                    { label: 'A100 (312T/2039G)', tflops: 312, bw: 2039, vram: 80 },
                  ].map((hw) => (
                    <button
                      key={hw.label}
                      type="button"
                      onClick={() =>
                        setPdInput((prev) => ({
                          ...prev,
                          gpuComputeTflops: hw.tflops,
                          gpuHbmBwGBs: hw.bw,
                          gpuVramGB: hw.vram,
                        }))
                      }
                      className="px-2 py-1 rounded-lg text-[10.5px] font-mono border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-sky-400"
                    >
                      {hw.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">单卡算力</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {pdInput.gpuComputeTflops} TFLOPS
                      </span>
                    </div>
                    <input
                      type="range"
                      min={200}
                      max={4000}
                      step={50}
                      value={pdInput.gpuComputeTflops}
                      onChange={(e) =>
                        setPdInput((prev) => ({ ...prev, gpuComputeTflops: Number(e.target.value) }))
                      }
                      className="w-full accent-sky-600"
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">单卡 HBM 带宽</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {pdInput.gpuHbmBwGBs} GB/s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={900}
                      max={8000}
                      step={100}
                      value={pdInput.gpuHbmBwGBs}
                      onChange={(e) =>
                        setPdInput((prev) => ({ ...prev, gpuHbmBwGBs: Number(e.target.value) }))
                      }
                      className="w-full accent-emerald-600"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 右列：瓶颈诊断横幅 + 黄金配比 KPI + MLA 物理红利 + 原生 SVG + 报告导出 */}
            <div className="lg:col-span-7 space-y-4">
              {/* 瓶颈判定横幅 */}
              <div
                data-pd-bottleneck={pdResult.bottleneck}
                className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  pdResult.bottleneck === 'kv-transfer-bound'
                    ? 'border-rose-300 dark:border-rose-800/80 bg-rose-50/80 dark:bg-rose-950/35'
                    : pdResult.bottleneck === 'compute-bound'
                      ? 'border-amber-300 dark:border-amber-800/80 bg-amber-50/75 dark:bg-amber-950/30'
                      : 'border-emerald-300 dark:border-emerald-800/80 bg-emerald-50/75 dark:bg-emerald-950/30'
                }`}
              >
                <div className="space-y-1 min-w-0">
                  <div className="text-sm font-bold text-slate-900 dark:text-white">
                    瓶颈判定：{pdResult.bottleneckLabel}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {pdResult.verdictSummary}
                  </p>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <div
                    data-pd-goodput-gain="1"
                    className="text-2xl font-bold text-emerald-700 dark:text-emerald-400"
                  >
                    <RollingNumber
                      value={pdResult.goodputGainMultiplier}
                      format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }}
                      suffix="×"
                    />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Goodput 提升倍数</div>
                </div>
              </div>

              {/* 4 项核心 PD 指标卡 */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">黄金节点配比 N_p : N_d</div>
                  <div
                    data-pd-golden-ratio="1"
                    className="mt-1 text-lg font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400"
                  >
                    {pdResult.goldenRatioLabel}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    {pdResult.prefillNodes}P : {pdResult.decodeNodes}D（共 {pdResult.totalDisaggGpus} 卡）
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">单请求 KV 传输</div>
                  <div
                    data-pd-kv-transfer="1"
                    className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white"
                  >
                    {pdResult.kvTransferMB >= 1024 ? (
                      <RollingNumber
                        value={pdResult.kvTransferGB}
                        format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }}
                        suffix=" GB"
                      />
                    ) : (
                      <RollingNumber
                        value={pdResult.kvTransferMB}
                        format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                        suffix=" MB"
                      />
                    )}
                  </div>
                  <div className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                    耗时 <RollingNumber value={pdResult.kvTransferTimeMs} format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }} suffix=" ms" />
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">PD 分离 TTFT / TPOT</div>
                  <div className="mt-1 text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    <RollingNumber value={Math.round(pdResult.disaggregated.ttftMs)} /> /{' '}
                    <RollingNumber
                      value={pdResult.disaggregated.tpotMs}
                      format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                      suffix="ms"
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    TPOT 降幅 -{pdResult.tpotImprovePct.toFixed(0)}%
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">集群东西向 KV 流量</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    <RollingNumber
                      value={pdResult.clusterKvTrafficGBs}
                      format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                      suffix=" GB/s"
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    链路负载 <RollingNumber value={Math.round(pdResult.kvLinkUtilizationPct)} suffix="%" />
                  </div>
                </SpotlightCard>
              </div>

              {/* MLA 跨机 KV 压缩物理红利高亮卡 */}
              <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/55 dark:bg-emerald-950/25 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" />
                    DeepSeek MLA 潜空间压缩物理红利（vs 等价 MHA）
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    同规模 MHA 单请求需传输{' '}
                    <span className="font-mono font-semibold">
                      {pdResult.mhaEquivalentKvMB >= 1024
                        ? `${(pdResult.mhaEquivalentKvMB / 1024).toFixed(2)} GB`
                        : `${pdResult.mhaEquivalentKvMB.toFixed(1)} MB`}
                    </span>
                    ，MLA 仅需{' '}
                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                      {pdResult.mlaEquivalentKvMB.toFixed(1)} MB
                    </span>
                    （削减 <span className="font-mono font-bold">{pdResult.mlaVsMhaReductionPct.toFixed(1)}%</span>{' '}
                    RDMA 阻塞！当前 {pdResult.model.attentionKind.toUpperCase()} 架构削减{' '}
                    <span className="font-mono font-semibold">{pdResult.kvReductionVsMhaPct.toFixed(1)}%</span>）。
                  </p>
                </div>
              </div>

              {/* 原生 SVG 5：Colocated vs PD 分离延迟 & KV 体积图 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Colocated vs PD 分离 SLA 与 KV-Cache 传输对比图
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {pdResult.interconnect.shortLabel} · 单实例 {pdResult.gpusPerInstance} 卡
                  </span>
                </div>
                <PdDisaggComparisonSvg result={pdResult} />
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed border-t border-slate-100 dark:border-slate-800 pt-2.5">
                  <strong className="text-slate-800 dark:text-slate-200">架构优化建议：</strong>
                  {pdResult.architectureAdvice}
                </p>
              </div>

              {/* 快捷导出 & 小魄罗复核条 */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  data-pd-quant-export="1"
                  onClick={handleDownloadPdQuantReport}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-primary-600 text-white hover:bg-primary-700 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出《2026 推理集群 PD 分离与量化选型评估报告 (.md)》
                </button>
                <button
                  type="button"
                  data-pd-poro-ask="1"
                  onClick={handleAskPoro}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
                >
                  <Bot className="w-3.5 h-3.5" />
                  唤醒小魄罗复核 PD 拓扑
                </button>
              </div>
            </div>
          </section>
        )}

        {/* ==================== 计算器 6：后训练量化精度 / 吞吐 / 显存帕累托权衡 ==================== */}
        {activeTab === 'quant' && (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6" data-calc-panel="quant">
            {/* 左列：参数规模、激活/KV 精度组合、并发与 GPU 卡型 */}
            <div className="lg:col-span-5 space-y-4">
              {/* 1. 模型参数规模 & 序列/并发 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3.5">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Scale className="w-4 h-4 text-violet-500" />
                  模型参数规模与推理并发设置
                </h2>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-400">参数规模 (7B ~ 671B)</span>
                    <span className="font-mono font-bold text-violet-600 dark:text-violet-400">
                      {quantInput.paramsB}B（~{quantResult.estimatedLayers} 层）
                    </span>
                  </div>
                  <input
                    type="range"
                    min={7}
                    max={671}
                    step={1}
                    value={quantInput.paramsB}
                    onChange={(e) =>
                      setQuantInput((prev) => ({ ...prev, paramsB: Number(e.target.value) }))
                    }
                    className="w-full accent-violet-600"
                  />
                  <div className="grid grid-cols-5 gap-1">
                    {[7, 32, 70, 235, 671].map((p) => (
                      <button
                        key={p}
                        type="button"
                        data-quant-params={p}
                        onClick={() => setQuantInput((prev) => ({ ...prev, paramsB: p }))}
                        className={`py-1 rounded-lg text-[11px] font-mono border ${
                          quantInput.paramsB === p
                            ? 'border-violet-500 bg-violet-50 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 font-bold'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {p}B
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">并发 Batch Size</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        B = {quantInput.batchSize}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={512}
                      step={1}
                      value={quantInput.batchSize}
                      onChange={(e) =>
                        setQuantInput((prev) => ({ ...prev, batchSize: Number(e.target.value) }))
                      }
                      className="w-full accent-primary-600"
                    />
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 16, 64, 256].map((b) => (
                        <button
                          key={b}
                          type="button"
                          data-quant-batch={b}
                          onClick={() => setQuantInput((prev) => ({ ...prev, batchSize: b }))}
                          className={`py-0.5 rounded text-[10px] font-mono border ${
                            quantInput.batchSize === b
                              ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-bold'
                              : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {b}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">上下文长度</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {quantInput.seqLength / 1024}K tok
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5 pt-1">
                      {[2048, 4096, 8192, 16384].map((seq) => (
                        <button
                          key={seq}
                          type="button"
                          onClick={() => setQuantInput((prev) => ({ ...prev, seqLength: seq }))}
                          className={`py-1 rounded-lg text-[11px] font-mono border ${
                            quantInput.seqLength === seq
                              ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-bold'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {seq / 1024}K
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* 2. 目标显卡选型 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <HardDrive className="w-4 h-4 text-emerald-500" />
                  推理 GPU 硬件平台（决定原生 FP8 / 显存带宽）
                </h2>
                <div className="grid grid-cols-2 gap-2">
                  {QUANT_GPU_SPECS.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      data-quant-gpu={g.id}
                      onClick={() => setQuantInput((prev) => ({ ...prev, gpuId: g.id as QuantGpuId }))}
                      className={`text-left p-2.5 rounded-xl border transition-colors ${
                        quantInput.gpuId === g.id
                          ? 'border-violet-500 bg-violet-50/75 dark:bg-violet-950/40'
                          : 'border-slate-200 dark:border-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">{g.shortName}</span>
                        <span className="text-[10px] font-mono text-slate-500">{g.arch}</span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                        {g.badge}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* 3. 激活与 KV 精度聚焦组合 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-amber-500" />
                  激活与 KV 精度组合（高亮对比聚焦）
                </h2>
                <div className="grid grid-cols-1 gap-1.5">
                  {QUANT_COMBO_PRESETS.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      data-quant-combo={c.id}
                      onClick={() => setQuantInput((prev) => ({ ...prev, comboId: c.id as QuantComboId }))}
                      className={`text-left px-3 py-2 rounded-xl border transition-colors ${
                        quantInput.comboId === c.id
                          ? 'border-violet-500 bg-violet-50/75 dark:bg-violet-950/40'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold text-slate-900 dark:text-white">{c.label}</div>
                      <div className="text-[10.5px] text-slate-500 dark:text-slate-400">{c.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 右列：帕累托推荐横幅 + 4 指标卡 + Roofline 帕累托图 + 全精度对比表 */}
            <div className="lg:col-span-7 space-y-4">
              {/* 帕累托最优推荐横幅 */}
              <div
                data-quant-recommended={quantResult.recommendedRow.id}
                className="rounded-2xl border border-violet-300/80 dark:border-violet-800/70 bg-violet-50/70 dark:bg-violet-950/30 p-4 space-y-1.5"
              >
                <div className="text-sm font-bold text-violet-900 dark:text-violet-200">
                  {quantResult.summaryHeadline}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {quantResult.summaryAdvice}
                </p>
              </div>

              {/* 当前聚焦组合 4 项 KPI */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">权重 + KV 显存</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {quantResult.selectedRow.totalVramGB >= 1024 ? (
                      <RollingNumber
                        value={quantResult.selectedRow.totalVramGB / 1024}
                        format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }}
                        suffix=" TB"
                      />
                    ) : (
                      <RollingNumber
                        value={quantResult.selectedRow.totalVramGB}
                        format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                        suffix=" GB"
                      />
                    )}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    权 {quantResult.selectedRow.weightVramGB.toFixed(1)}G · KV {quantResult.selectedRow.kvVramGB.toFixed(1)}G
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">最少所需卡数</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-violet-600 dark:text-violet-400">
                    <RollingNumber value={quantResult.selectedRow.minGpus} suffix=" 卡" />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">{quantResult.gpu.shortName}</div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Decode 相对加速比</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    <RollingNumber
                      value={quantResult.selectedRow.relativeDecodeSpeedup}
                      format={{ maximumFractionDigits: 2, minimumFractionDigits: 2 }}
                      suffix="×"
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    {quantResult.selectedRow.rooflineRegime === 'memory-bound' ? 'HBM 带宽受限' : 'Tensor Core 受限'}
                  </div>
                </SpotlightCard>

                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">ΔPPL / 代码数学保持</div>
                  <div className="mt-1 text-lg font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    <RollingNumber
                      value={quantResult.selectedRow.codeMathRetentionPct}
                      format={{ maximumFractionDigits: 1, minimumFractionDigits: 1 }}
                      suffix="%"
                    />
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    ΔPPL +{quantResult.selectedRow.deltaPpl.toFixed(2)}
                  </div>
                </SpotlightCard>
              </div>

              {/* 原生 SVG 6：量化精度-吞吐帕累托散点图 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                    后训练量化帕累托前沿：Decode 加速比 vs 编码/数学保持率
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {quantInput.paramsB}B · B={quantInput.batchSize} · {quantResult.gpu.shortName}
                  </span>
                </div>
                <QuantRooflineSvg result={quantResult} />
              </div>

              {/* 全精度对比表 */}
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  全精度量化对比矩阵（BF16 ~ BitNet-b1.58）
                </h3>
                <div className="overflow-x-auto -mx-1 px-1">
                  <table className="w-full text-left border-collapse text-xs" data-quant-table="1">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-2 font-semibold">量化格式</th>
                        <th className="py-2 px-2 font-semibold text-right">权重 GB</th>
                        <th className="py-2 px-2 font-semibold text-right">KV GB</th>
                        <th className="py-2 px-2 font-semibold text-right">最少卡</th>
                        <th className="py-2 px-2 font-semibold text-right">Decode 加速</th>
                        <th className="py-2 px-2 font-semibold text-right">ΔPPL</th>
                        <th className="py-2 pl-2 font-semibold text-right">代码/数学</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                      {quantResult.rows.map((row) => {
                        const isFocused = row.id === quantResult.selectedRow.id;
                        return (
                          <tr
                            key={row.id}
                            data-quant-row={row.id}
                            className={
                              isFocused
                                ? 'bg-violet-50/70 dark:bg-violet-950/35'
                                : row.isRecommended
                                  ? 'bg-emerald-50/40 dark:bg-emerald-950/20'
                                  : ''
                            }
                          >
                            <td className="py-2.5 pr-2 font-sans">
                              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: row.colorHex }}
                                />
                                <span>{row.shortName}</span>
                                {row.isRecommended && (
                                  <span className="px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300">
                                    推荐
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                {row.hardwareSupportNote}
                              </div>
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-800 dark:text-slate-200">
                              {row.weightVramGB.toFixed(1)}
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-600 dark:text-slate-400">
                              {row.kvVramGB.toFixed(1)}
                            </td>
                            <td className="py-2.5 px-2 text-right font-bold text-slate-900 dark:text-white">
                              {row.minGpus}
                            </td>
                            <td className="py-2.5 px-2 text-right font-bold text-emerald-600 dark:text-emerald-400">
                              {row.relativeDecodeSpeedup.toFixed(2)}×
                            </td>
                            <td className="py-2.5 px-2 text-right text-slate-600 dark:text-slate-300">
                              +{row.deltaPpl.toFixed(2)}
                            </td>
                            <td className="py-2.5 pl-2 text-right font-semibold text-slate-800 dark:text-slate-200">
                              {row.codeMathRetentionPct.toFixed(1)}%
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* 快捷导出 & 小魄罗复核条 */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  data-pd-quant-export="1"
                  onClick={handleDownloadPdQuantReport}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-primary-600 text-white hover:bg-primary-700 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出《2026 推理集群 PD 分离与量化选型评估报告 (.md)》
                </button>
                <button
                  type="button"
                  data-quant-poro-ask="1"
                  onClick={handleAskPoro}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
                >
                  <Bot className="w-3.5 h-3.5" />
                  唤醒小魄罗复核量化选型
                </button>
              </div>
            </div>
          </section>
        )}

        {/* ==================== 论文公式推导与站内精读直达 ==================== */}
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-primary-500" />
                论文精确公式说明与站内深度精读直达
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                所有推演严格遵循公开论文第一性原理，拒绝经验拍脑袋估算
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/benchmarks"
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline"
              >
                <Gauge className="w-3.5 h-3.5" />
                推理显存与帕累托榜
              </Link>
              <span className="text-slate-300 dark:text-slate-700">|</span>
              <Link
                to="/lab?preset=llm-memory-roofline"
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                Roofline 沙盒
              </Link>
            </div>
          </div>

          {/* 4 条核心公式卡片 */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                1. ZeRO-1/2/3 与 Muon 优化器显存（arXiv:1910.02054 / 2502.16982）
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                AdamW = 2Ψ(W) + 2Ψ(G) + 12Ψ(O) = 16Ψ；Muon 省二阶矩 v_t → O = 8Ψ（净省 33.3%）；ZeRO-3 全切分 ÷ (TP × PP × DP)。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                2. Megatron-LM 激活值与 Chinchilla 工期（arXiv:2205.05198 / 2203.15556）
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                无重计算：sbh(34 + 5as/h)/TP；Selective+FlashAttn：10sbh/TP；算力总量 C ≈ 6·N_act·D，工期 T = C / (N_gpu·F_peak·MFU)。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                3. NCCL Ring / Double-Tree 集合通信与 busbw
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                T_ring(AR) = 2(N-1)α + 2((N-1)/N)·(S/B)；algbw = S/T，busbw = algbw × f_bus（AllReduce 取 2(N-1)/N，AG/RS 取 (N-1)/N）。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                4. Agentic-SAG2 FTS5 vs HNSW 内存公式（arXiv:2610.22588v2）
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                RAM_HNSW ≈ 1.25·N·(d·b_q + 8M + 64)；SAG2 倒排热工作集仅占磁盘 ~7.5%，Embedding API 费用恒为 $0。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                5. vLLM / SGLang 推理集群 Continuous Batching 与盈亏平衡公式（PagedAttention arXiv:2309.06180）
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                KV/tok = 2·L·n_kv·d_head·b_kv；Decode ITL(B) = max((W_act + B·KV_read)/BW_eff, 2·N_act·B/FLOPS_eff) + t_oh ≤ SLA_ITL；
                精确盈亏平衡日均 Token 量 D* = (M_replica × 10⁶) / (30 × P_blend_API)。
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 space-y-1">
              <div className="font-sans font-semibold text-slate-800 dark:text-slate-200">
                6. PD 分离 MLA 跨机 KV 传输与后训练量化 Roofline（Mooncake arXiv:2407.00079 / DeepSeek-V4.1 / AWQ / BitNet）
              </div>
              <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                KV_MLA = L·(d_c + d_R)·b_kv·L_in（较 MHA 削减 &gt;98% RDMA 传输）；t_xfer = α_RDMA + KV_req / BW_eff；量化 Roofline 算术强度 AI = 2·N·B / (W_q + KV_q)，拐点 Ridge = FLOPS_q / BW_HBM。
              </div>
            </div>
          </div>

          {/* 站内深度文章直达卡片 */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            {SYSTEM_ARTICLE_CITATIONS.map((article) => (
              <Link
                key={article.id}
                to={article.url}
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
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">{article.highlight}</p>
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

export default SystemsCalculator;
