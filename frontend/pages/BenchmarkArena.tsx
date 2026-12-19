import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  ArrowUpDown,
  Award,
  BookOpen,
  Bot,
  Check,
  Cpu,
  Flame,
  FlaskConical,
  Gauge,
  HardDrive,
  Layers,
  Lock,
  Search,
  Server,
  Share2,
  Sparkles,
  TrendingUp,
  Unlock,
  Zap,
} from 'lucide-react';
import api from '../api/config';
import { useToast } from '../components/Toast';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';
import {
  BenchmarkMatrixPayload,
  BenchmarkModel,
  CONTEXT_PRESETS_K,
  ContextPresetK,
  FALLBACK_BENCHMARK_MODELS,
  HARDWARE_PROFILES,
  HardwareEvaluation,
  HardwareProfile,
  LicenseType,
  PARETO_X_OPTIONS,
  PARETO_Y_OPTIONS,
  ParetoFrontierResult,
  ParetoPoint,
  ParetoXAxis,
  ParetoYAxis,
  QUANTIZATION_SPECS,
  QuantizationMode,
  ScatterLabelPlacement,
  buildBenchmarkPoroPrompt,
  buildLabSandboxUrl,
  computeParetoFrontier,
  evaluateModelOnHardware,
  getHardwareById,
  resolveScatterLabelLayout,
} from '../utils/hardwareMatcher';

// ============================================================================
// 1. 原生 SVG 帕累托最优前沿散点图（零第三方图表库，响应式 60fps）
// ============================================================================

interface ParetoScatterSvgProps {
  frontier: ParetoFrontierResult;
  selectedId: string;
  hoveredId: string | null;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}

const CHART_W = 720;
const CHART_H = 420;
const PAD_L = 62;
const PAD_R = 28;
const PAD_T = 28;
const PAD_B = 52;
const PLOT_W = CHART_W - PAD_L - PAD_R;
const PLOT_H = CHART_H - PAD_T - PAD_B;

function formatXValue(axis: ParetoXAxis, value: number): string {
  if (axis === 'cost') {
    if (value >= 10) return `$${value.toFixed(0)}`;
    if (value >= 1) return `$${value.toFixed(1)}`;
    return `$${value.toFixed(2)}`;
  }
  if (axis === 'vram_fp8') {
    return `${Math.round(value)}GB`;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)}B`;
}

function pickLogTicks(axis: ParetoXAxis, minVal: number, maxVal: number): number[] {
  const candidates =
    axis === 'cost'
      ? [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 30]
      : axis === 'vram_fp8'
        ? [10, 24, 48, 80, 160, 320, 640]
        : [3, 8, 16, 32, 64, 128];
  const inside = candidates.filter((v) => v >= minVal * 0.85 && v <= maxVal * 1.15);
  return inside.length >= 2 ? inside : [minVal, Math.sqrt(minVal * maxVal), maxVal];
}

const ParetoScatterSvg: React.FC<ParetoScatterSvgProps> = ({
  frontier,
  selectedId,
  hoveredId,
  onSelect,
  onHover,
}) => {
  const xMeta = PARETO_X_OPTIONS.find((o) => o.id === frontier.xAxis) ?? PARETO_X_OPTIONS[0];
  const yMeta = PARETO_Y_OPTIONS.find((o) => o.id === frontier.yAxis) ?? PARETO_Y_OPTIONS[0];

  const { logMinX, logMaxX, minY, maxY, xTicks, yTicks } = useMemo(() => {
    const rawMinX = Math.max(0.01, frontier.xMin * 0.78);
    const rawMaxX = Math.max(rawMinX * 1.5, frontier.xMax * 1.24);
    const loY = Math.max(60, Math.floor((frontier.yMin - 2.5) / 5) * 5);
    const hiY = Math.min(100, Math.ceil((frontier.yMax + 2) / 2) * 2);
    const ticksY: number[] = [];
    const step = hiY - loY <= 20 ? 4 : 5;
    for (let v = loY; v <= hiY; v += step) {
      ticksY.push(v);
    }
    if (ticksY[ticksY.length - 1] !== hiY) ticksY.push(hiY);

    return {
      logMinX: Math.log10(rawMinX),
      logMaxX: Math.log10(rawMaxX),
      minY: loY,
      maxY: Math.max(loY + 5, hiY),
      xTicks: pickLogTicks(frontier.xAxis, rawMinX, rawMaxX),
      yTicks: ticksY,
    };
  }, [frontier]);

  const mapX = useCallback(
    (v: number) => {
      const clamped = Math.max(Math.pow(10, logMinX), Math.min(Math.pow(10, logMaxX), v));
      const ratio = (Math.log10(clamped) - logMinX) / Math.max(1e-6, logMaxX - logMinX);
      return PAD_L + ratio * PLOT_W;
    },
    [logMinX, logMaxX],
  );

  const mapY = useCallback(
    (v: number) => {
      const clamped = Math.max(minY, Math.min(maxY, v));
      const ratio = (clamped - minY) / Math.max(1e-6, maxY - minY);
      return PAD_T + (1 - ratio) * PLOT_H;
    },
    [minY, maxY],
  );

  const frontierPathD = useMemo(() => {
    if (frontier.frontierPoints.length === 0) return '';
    return frontier.frontierPoints
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${mapX(pt.x).toFixed(1)} ${mapY(pt.y).toFixed(1)}`)
      .join(' ');
  }, [frontier.frontierPoints, mapX, mapY]);

  const frontierAreaD = useMemo(() => {
    if (frontier.frontierPoints.length < 2) return '';
    const first = frontier.frontierPoints[0];
    const last = frontier.frontierPoints[frontier.frontierPoints.length - 1];
    const baseY = PAD_T + PLOT_H;
    return `${frontierPathD} L ${mapX(last.x).toFixed(1)} ${baseY} L ${mapX(first.x).toFixed(1)} ${baseY} Z`;
  }, [frontier.frontierPoints, frontierPathD, mapX]);

  // 确定性防碰撞排斥标签布局：前沿/选中/悬停 100% 展示且严格零文字重叠，密集点自动上下错位并补引线
  const labelPlacements = useMemo(() => {
    const inputs = frontier.points.map((pt: ParetoPoint) => {
      const isSelected = pt.model.id === selectedId;
      const isHovered = pt.model.id === hoveredId;
      const radius = isSelected ? 8.5 : isHovered ? 7.8 : pt.isFrontier ? 6.8 : 5.4;
      return {
        id: pt.model.id,
        label: pt.model.name.replace(/\s*\([^)]*\)$/, ''),
        cx: mapX(pt.x),
        cy: mapY(pt.y),
        radius,
        isFrontier: pt.isFrontier,
        isSelected,
        isHovered,
      };
    });
    return resolveScatterLabelLayout(inputs, {
      plotLeft: PAD_L,
      plotRight: PAD_L + PLOT_W,
      plotTop: PAD_T,
      plotBottom: PAD_T + PLOT_H,
    });
  }, [frontier, hoveredId, selectedId, mapX, mapY]);

  const placementById = useMemo(() => {
    const map = new Map<string, ScatterLabelPlacement>();
    for (const item of labelPlacements) {
      map.set(item.id, item);
    }
    return map;
  }, [labelPlacements]);

  return (
    <div className="relative w-full">
      <svg
        data-pareto-svg="1"
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        className="w-full h-auto select-none"
        role="img"
        aria-label={`2026 大模型帕累托前沿散点图：${xMeta.label} 对比 ${yMeta.label}`}
      >
        <defs>
          <linearGradient id="paretoFrontierStroke" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#10b981" />
            <stop offset="55%" stopColor="#0ea5e9" />
            <stop offset="100%" stopColor="#8b5cf6" />
          </linearGradient>
          <linearGradient id="paretoFrontierFill" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* 左上角“帕累托最优甜点区”水印引导 */}
        <rect
          x={PAD_L}
          y={PAD_T}
          width={PLOT_W * 0.42}
          height={PLOT_H * 0.34}
          rx={8}
          className="fill-emerald-500/[0.04] dark:fill-emerald-400/[0.06]"
        />
        <text
          x={PAD_L + 10}
          y={PAD_T + 18}
          className="fill-emerald-600/80 dark:fill-emerald-400/80 text-[10px] font-semibold"
        >
          ↖ 帕累托最优区（更低开销 · 更高性能）
        </text>

        {/* Y 轴网格线与刻度 */}
        {yTicks.map((val) => {
          const y = mapY(val);
          return (
            <g key={`y-${val}`}>
              <line
                x1={PAD_L}
                y1={y}
                x2={PAD_L + PLOT_W}
                y2={y}
                className="stroke-slate-200/80 dark:stroke-slate-800"
                strokeDasharray="3 4"
                strokeWidth="1"
              />
              <text
                x={PAD_L - 10}
                y={y + 3.5}
                textAnchor="end"
                className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-mono tabular-nums"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* X 轴网格线与对数刻度 */}
        {xTicks.map((val) => {
          const x = mapX(val);
          return (
            <g key={`x-${val}`}>
              <line
                x1={x}
                y1={PAD_T}
                x2={x}
                y2={PAD_T + PLOT_H}
                className="stroke-slate-200/70 dark:stroke-slate-800/80"
                strokeDasharray="3 4"
                strokeWidth="1"
              />
              <text
                x={x}
                y={PAD_T + PLOT_H + 18}
                textAnchor="middle"
                className="fill-slate-500 dark:fill-slate-400 text-[10.5px] font-mono tabular-nums"
              >
                {formatXValue(frontier.xAxis, val)}
              </text>
            </g>
          );
        })}

        {/* 坐标轴线 */}
        <line
          x1={PAD_L}
          y1={PAD_T + PLOT_H}
          x2={PAD_L + PLOT_W}
          y2={PAD_T + PLOT_H}
          className="stroke-slate-300 dark:stroke-slate-700"
          strokeWidth="1.2"
        />
        <line
          x1={PAD_L}
          y1={PAD_T}
          x2={PAD_L}
          y2={PAD_T + PLOT_H}
          className="stroke-slate-300 dark:stroke-slate-700"
          strokeWidth="1.2"
        />

        {/* 坐标轴标题 */}
        <text
          x={PAD_L + PLOT_W / 2}
          y={CHART_H - 10}
          textAnchor="middle"
          className="fill-slate-600 dark:fill-slate-300 text-[11px] font-semibold"
        >
          ← 越轻量 / 越省钱 · {xMeta.label}（对数刻度）
        </text>
        <text
          x={16}
          y={PAD_T + PLOT_H / 2}
          textAnchor="middle"
          transform={`rotate(-90 16 ${PAD_T + PLOT_H / 2})`}
          className="fill-slate-600 dark:fill-slate-300 text-[11px] font-semibold"
        >
          {yMeta.label} ↑
        </text>

        {/* 帕累托最优前沿阴影与折线 */}
        {frontierAreaD && <path d={frontierAreaD} fill="url(#paretoFrontierFill)" />}
        {frontierPathD && (
          <path
            data-pareto-frontier-line="1"
            d={frontierPathD}
            fill="none"
            stroke="url(#paretoFrontierStroke)"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* 错位标签极细引线层（置于散点之下） */}
        <g data-pareto-leaders="1" className="pointer-events-none">
          {labelPlacements
            .filter((lp) => lp.needsLeader)
            .map((lp) => (
              <line
                key={`leader-${lp.id}`}
                x1={lp.cx}
                y1={lp.cy}
                x2={lp.leaderX}
                y2={lp.leaderY}
                className={
                  lp.isHighlighted
                    ? 'stroke-slate-500/85 dark:stroke-slate-300/80'
                    : lp.isFrontier
                      ? 'stroke-slate-400/70 dark:stroke-slate-500/75'
                      : 'stroke-slate-300/70 dark:stroke-slate-600/70'
                }
                strokeWidth={lp.isHighlighted ? 1.15 : 0.85}
                strokeDasharray="2 2"
              />
            ))}
        </g>

        {/* 模型散点：开源圆形（青绿/天蓝）vs 闭源菱形（紫罗兰） */}
        {frontier.points.map((pt) => {
          const cx = mapX(pt.x);
          const cy = mapY(pt.y);
          const isSelected = pt.model.id === selectedId;
          const isHovered = pt.model.id === hoveredId;
          const isOpen = pt.model.license_type === 'open';
          const fill = isOpen
            ? pt.isFrontier
              ? '#10b981'
              : '#0ea5e9'
            : pt.isFrontier
              ? '#8b5cf6'
              : '#a855f7';
          const radius = isSelected ? 8.5 : isHovered ? 7.8 : pt.isFrontier ? 6.8 : 5.4;

          return (
            <g
              key={pt.model.id}
              data-pareto-point={pt.model.id}
              data-pareto-frontier={pt.isFrontier ? '1' : '0'}
              className="cursor-pointer transition-opacity"
              onClick={() => onSelect(pt.model.id)}
              onMouseEnter={() => onHover(pt.model.id)}
              onMouseLeave={() => onHover(null)}
            >
              {/* 前沿或选中态外圈光环 */}
              {(pt.isFrontier || isSelected || isHovered) && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={radius + (isSelected ? 5 : 3.5)}
                  fill="none"
                  stroke={fill}
                  strokeOpacity={isSelected ? 0.65 : 0.35}
                  strokeWidth={isSelected ? 2 : 1.4}
                  strokeDasharray={pt.isFrontier && !isSelected ? '2.5 2.5' : undefined}
                />
              )}

              {isOpen ? (
                <circle
                  cx={cx}
                  cy={cy}
                  r={radius}
                  fill={fill}
                  className="stroke-white dark:stroke-slate-950"
                  strokeWidth={isSelected ? 2.2 : 1.6}
                />
              ) : (
                <polygon
                  points={`${cx},${cy - radius * 1.18} ${cx + radius * 1.18},${cy} ${cx},${cy + radius * 1.18} ${cx - radius * 1.18},${cy}`}
                  fill={fill}
                  className="stroke-white dark:stroke-slate-950"
                  strokeWidth={isSelected ? 2.2 : 1.6}
                />
              )}

              <title>
                {`${pt.model.name} | ${xMeta.shortLabel}: ${formatXValue(frontier.xAxis, pt.x)} | ${yMeta.shortLabel}: ${pt.y}${pt.isFrontier ? ' ★ 帕累托前沿' : ''}`}
              </title>
            </g>
          );
        })}

        {/* 独立防碰撞文字标签层（置于散点之上，零遮挡零重叠） */}
        <g data-pareto-labels="1" data-label-count={labelPlacements.length} className="pointer-events-none">
          {frontier.points.map((pt) => {
            const lp = placementById.get(pt.model.id);
            if (!lp) return null;
            return (
              <text
                key={`label-${lp.id}`}
                data-pareto-label={lp.id}
                x={lp.x}
                y={lp.y}
                textAnchor={lp.anchor}
                style={{ paintOrder: 'stroke' }}
                strokeWidth="3"
                strokeLinejoin="round"
                className={`text-[10.5px] stroke-white/90 dark:stroke-slate-950/90 ${
                  lp.isHighlighted
                    ? 'fill-slate-950 dark:fill-white font-bold'
                    : lp.isFrontier
                      ? 'fill-slate-800 dark:fill-slate-100 font-semibold'
                      : 'fill-slate-500 dark:fill-slate-400 font-medium'
                }`}
              >
                {lp.label}
              </text>
            );
          })}
        </g>
      </svg>
    </div>
  );
};

// ============================================================================
// 2. 主页面：BenchmarkArena (/benchmarks)
// ============================================================================

type LicenseFilterMode = 'all' | LicenseType;
type ArchFilterMode = 'all' | 'MLA' | 'GQA' | 'MoE' | 'Dense';
type TableSortKey = 'overall' | 'coding' | 'math_reasoning' | 'agent_tooling' | 'cost' | 'vram';

const BenchmarkArena: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();

  // 所有 Hooks 严格集中在组件顶层（零早返回前条件 Hook）
  usePageMeta({
    title: '模型帕累托榜与硬件匹配 · DevLog',
    description:
      '2026 主流开源与闭源旗舰大模型帕累托最优前沿评测榜（成本/显存/激活参数 vs 编码/数学/Agent 基准），内置本地 GPU 集群与 Mac Studio 私有化部署显存/KV-Cache/吐字速率匹配器。',
  });

  const [payload, setPayload] = useState<BenchmarkMatrixPayload | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [apiError, setApiError] = useState<string | null>(null);

  // 帕累托图轴与筛选状态（支持 URL 参数回填）
  const [xAxis, setXAxis] = useState<ParetoXAxis>(() => {
    const raw = searchParams.get('x');
    return raw === 'cost' || raw === 'vram_fp8' || raw === 'active_params' ? raw : 'cost';
  });
  const [yAxis, setYAxis] = useState<ParetoYAxis>(() => {
    const raw = searchParams.get('y');
    return raw === 'overall' || raw === 'coding' || raw === 'math_reasoning' || raw === 'agent_tooling'
      ? raw
      : 'overall';
  });
  const [licenseFilter, setLicenseFilter] = useState<LicenseFilterMode>('all');
  const [archFilter, setArchFilter] = useState<ArchFilterMode>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedModelId, setSelectedModelId] = useState<string>(() => searchParams.get('model') || 'deepseek-v4-1');
  const [hoveredModelId, setHoveredModelId] = useState<string | null>(null);

  // 本地 GPU 私有化硬件匹配器状态
  const [hardwareId, setHardwareId] = useState<string>(() => {
    const raw = searchParams.get('hw');
    return HARDWARE_PROFILES.some((h) => h.id === raw) ? raw! : 'rtx-4090-24g';
  });
  const [quantMode, setQuantMode] = useState<QuantizationMode>(() => {
    const raw = searchParams.get('quant');
    return raw === 'BF16' || raw === 'FP8' || raw === 'INT4_AWQ' ? raw : 'INT4_AWQ';
  });
  const [contextK, setContextK] = useState<ContextPresetK>(() => {
    const raw = Number(searchParams.get('ctx'));
    return raw === 8 || raw === 32 || raw === 128 ? raw : 32;
  });
  const [concurrency, setConcurrency] = useState<number>(1);
  const [onlyRunnable, setOnlyRunnable] = useState<boolean>(false);
  const [matcherSort, setMatcherSort] = useState<'score' | 'speed' | 'vram'>('score');

  // 规格总表排序状态
  const [tableSortKey, setTableSortKey] = useState<TableSortKey>('overall');
  const [tableSortDesc, setTableSortDesc] = useState<boolean>(true);
  const [copiedShare, setCopiedShare] = useState<boolean>(false);

  // 拉取后端实时矩阵（带站内原创深文与高分精读关联）
  useEffect(() => {
    let active = true;
    setLoading(true);
    setApiError(null);
    api
      .get<BenchmarkMatrixPayload>('/benchmarks/matrix')
      .then((res) => {
        if (!active) return;
        if (res.data && Array.isArray(res.data.models) && res.data.models.length > 0) {
          setPayload(res.data);
        }
      })
      .catch(() => {
        if (!active) return;
        setApiError('实时站内文章关联暂未就绪，已自动加载 2026 本地基线评测矩阵。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const allModels = useMemo<ReadonlyArray<BenchmarkModel>>(
    () => (payload?.models && payload.models.length > 0 ? payload.models : FALLBACK_BENCHMARK_MODELS),
    [payload],
  );

  const filteredModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allModels.filter((m) => {
      if (licenseFilter !== 'all' && m.license_type !== licenseFilter) return false;
      if (archFilter === 'MLA' && m.attention_type !== 'MLA') return false;
      if (archFilter === 'GQA' && m.attention_type !== 'GQA' && m.attention_type !== 'Hybrid-GQA') return false;
      if (archFilter === 'MoE' && m.architecture !== 'MoE') return false;
      if (archFilter === 'Dense' && m.architecture !== 'Dense') return false;
      if (q) {
        const hay = `${m.name} ${m.provider} ${m.family} ${m.attention_type} ${m.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allModels, licenseFilter, archFilter, searchQuery]);

  const frontier = useMemo(
    () => computeParetoFrontier(filteredModels, xAxis, yAxis),
    [filteredModels, xAxis, yAxis],
  );

  const frontierIdSet = useMemo(
    () => new Set(frontier.frontierPoints.map((p) => p.model.id)),
    [frontier],
  );

  const selectedModel = useMemo<BenchmarkModel>(() => {
    const activeId = hoveredModelId || selectedModelId;
    return (
      allModels.find((m) => m.id === activeId) ??
      filteredModels[0] ??
      allModels[0]
    );
  }, [allModels, filteredModels, hoveredModelId, selectedModelId]);

  const activeHardware = useMemo<HardwareProfile>(() => getHardwareById(hardwareId), [hardwareId]);

  // 为全部开源模型计算当前硬件/量化/上下文/并发下的实时部署评估
  const openModels = useMemo(
    () => allModels.filter((m) => m.license_type === 'open'),
    [allModels],
  );

  const hardwareEvaluations = useMemo(() => {
    const map = new Map<string, HardwareEvaluation>();
    for (const m of openModels) {
      map.set(m.id, evaluateModelOnHardware(m, activeHardware, quantMode, contextK, concurrency));
    }
    return map;
  }, [openModels, activeHardware, quantMode, contextK, concurrency]);

  const selectedModelEval = useMemo<HardwareEvaluation | null>(() => {
    if (selectedModel.license_type !== 'open') return null;
    return (
      hardwareEvaluations.get(selectedModel.id) ??
      evaluateModelOnHardware(selectedModel, activeHardware, quantMode, contextK, concurrency)
    );
  }, [selectedModel, hardwareEvaluations, activeHardware, quantMode, contextK, concurrency]);

  const matcherRows = useMemo(() => {
    const list = openModels
      .map((model) => ({
        model,
        evalResult: hardwareEvaluations.get(model.id)!,
      }))
      .filter((row) => !onlyRunnable || row.evalResult.verdict !== 'oom');

    const verdictRank = { smooth: 0, tight: 1, oom: 2 };
    list.sort((a, b) => {
      if (matcherSort === 'speed') {
        if (a.evalResult.verdict === 'oom' && b.evalResult.verdict !== 'oom') return 1;
        if (b.evalResult.verdict === 'oom' && a.evalResult.verdict !== 'oom') return -1;
        return b.evalResult.estimatedToks - a.evalResult.estimatedToks;
      }
      if (matcherSort === 'vram') {
        return a.evalResult.utilizationPct - b.evalResult.utilizationPct;
      }
      const rankDiff = verdictRank[a.evalResult.verdict] - verdictRank[b.evalResult.verdict];
      if (rankDiff !== 0) return rankDiff;
      return b.model.scores.overall - a.model.scores.overall;
    });
    return list;
  }, [openModels, hardwareEvaluations, onlyRunnable, matcherSort]);

  const hardwareCounts = useMemo(() => {
    let smooth = 0;
    let tight = 0;
    let oom = 0;
    for (const ev of hardwareEvaluations.values()) {
      if (ev.verdict === 'smooth') smooth += 1;
      else if (ev.verdict === 'tight') tight += 1;
      else oom += 1;
    }
    return { smooth, tight, oom };
  }, [hardwareEvaluations]);

  // MLA vs GQA vs MHA 同上下文 KV-Cache 对比代表样本
  const kvSpotlight = useMemo(() => {
    const pick = (id: string) => {
      const m = openModels.find((item) => item.id === id);
      const ev = m ? hardwareEvaluations.get(m.id) : undefined;
      return m && ev ? { model: m, ev } : null;
    };
    return [pick('deepseek-v4-1'), pick('qwen3-8-32b'), pick('phi-4-14b')].filter(
      (x): x is { model: BenchmarkModel; ev: HardwareEvaluation } => x !== null,
    );
  }, [openModels, hardwareEvaluations]);

  // 全量规格总表排序
  const sortedTableModels = useMemo(() => {
    const arr = [...filteredModels];
    arr.sort((a, b) => {
      let va = 0;
      let vb = 0;
      if (tableSortKey === 'cost') {
        va = a.pricing.blended_per_m_usd;
        vb = b.pricing.blended_per_m_usd;
      } else if (tableSortKey === 'vram') {
        va = a.fp8_vram_gb ?? Number.POSITIVE_INFINITY;
        vb = b.fp8_vram_gb ?? Number.POSITIVE_INFINITY;
      } else {
        va = a.scores[tableSortKey];
        vb = b.scores[tableSortKey];
      }
      return tableSortDesc ? vb - va : va - vb;
    });
    return arr;
  }, [filteredModels, tableSortKey, tableSortDesc]);

  const syncUrlParams = useCallback(
    (patch: Record<string, string>) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        next.set(k, v);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleSelectXAxis = useCallback(
    (axis: ParetoXAxis) => {
      setXAxis(axis);
      syncUrlParams({ x: axis });
    },
    [syncUrlParams],
  );

  const handleSelectYAxis = useCallback(
    (axis: ParetoYAxis) => {
      setYAxis(axis);
      syncUrlParams({ y: axis });
    },
    [syncUrlParams],
  );

  const handleSelectModel = useCallback(
    (id: string) => {
      setSelectedModelId(id);
      syncUrlParams({ model: id });
    },
    [syncUrlParams],
  );

  const handleSelectHardware = useCallback(
    (id: string) => {
      setHardwareId(id);
      syncUrlParams({ hw: id });
    },
    [syncUrlParams],
  );

  const handleSelectQuant = useCallback(
    (q: QuantizationMode) => {
      setQuantMode(q);
      syncUrlParams({ quant: q });
    },
    [syncUrlParams],
  );

  const handleSelectContext = useCallback(
    (ctx: ContextPresetK) => {
      setContextK(ctx);
      syncUrlParams({ ctx: String(ctx) });
    },
    [syncUrlParams],
  );

  const handleAskPoro = useCallback(
    (model: BenchmarkModel) => {
      const ev = model.license_type === 'open' ? hardwareEvaluations.get(model.id) : null;
      const question = buildBenchmarkPoroPrompt(model, activeHardware, quantMode, contextK, ev);
      window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
      showToast(`已将 ${model.name} 选型与部署分析发给小魄罗`, 'success');
    },
    [activeHardware, quantMode, contextK, hardwareEvaluations, showToast],
  );

  const handleCopyShareUrl = useCallback(async () => {
    const shareUrl = `${window.location.origin}/benchmarks?x=${xAxis}&y=${yAxis}&model=${encodeURIComponent(selectedModel.id)}&hw=${hardwareId}&quant=${quantMode}&ctx=${contextK}`;
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      setCopiedShare(true);
      showToast('已复制当前帕累托视角与硬件配置链接', 'success');
      window.setTimeout(() => setCopiedShare(false), 1800);
    }
  }, [xAxis, yAxis, selectedModel.id, hardwareId, quantMode, contextK, showToast]);

  const toggleTableSort = useCallback(
    (key: TableSortKey) => {
      if (tableSortKey === key) {
        setTableSortDesc((prev) => !prev);
      } else {
        setTableSortKey(key);
        setTableSortDesc(key !== 'cost' && key !== 'vram');
      }
    },
    [tableSortKey],
  );

  const summary = payload?.summary;

  return (
    <div className="min-h-screen overflow-x-hidden pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 space-y-6">
        {/* 顶部指挥台 Hero */}
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/70">
                  <TrendingUp className="w-3.5 h-3.5" />
                  2026 大模型帕累托前沿评测榜
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  <Server className="w-3 h-3" />
                  MHA / GQA / DeepSeek MLA 显存精确建模
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                模型帕累托前沿 &amp; 本地 GPU 集群部署匹配器
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                横向透视 {allModels.length} 款 2026 主流开闭源旗舰基座的成本、显存、激活参数与工程基准帕累托最优线，并即时演算你的本地显卡 / Mac Studio 能否满血跑动开源模型，一键直达站内深度精读与{' '}
                <Link to="/lab?preset=llm-memory-roofline" className="text-primary-600 dark:text-primary-400 font-medium hover:underline">
                  /lab 显存 Roofline 沙盒
                </Link>
                。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-benchmark-poro-ask="1"
                onClick={() => handleAskPoro(selectedModel)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
              >
                <Bot className="w-3.5 h-3.5" />
                问小魄罗选型
              </button>
              <button
                type="button"
                onClick={handleCopyShareUrl}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
              >
                {copiedShare ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Share2 className="w-3.5 h-3.5" />}
                {copiedShare ? '已复制链接' : '分享当前视角'}
              </button>
              <Link
                to="/lab?preset=llm-memory-roofline"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                推理显存沙盒
              </Link>
            </div>
          </div>

          {/* 顶部 KPI 概览条 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">入榜工程规格矩阵</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {allModels.length}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  开源 {openModels.length} · 闭源 {allModels.length - openModels.length}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">当前视角帕累托前沿</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {frontier.frontierPoints.length}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  款同档性价比最优王者
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {activeHardware.shortName} · {QUANTIZATION_SPECS[quantMode].shortLabel}
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
                  {hardwareCounts.smooth} 满血
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  {hardwareCounts.tight} 紧凑 · {hardwareCounts.oom} OOM
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">站内实证深度文章关联</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-xl font-bold font-mono tabular-nums text-violet-600 dark:text-violet-400">
                  {summary ? summary.linked_articles_count + summary.linked_hotspots_count : '—'}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {summary
                    ? `原创 ${summary.linked_articles_count} · 精读 ${summary.linked_hotspots_count}`
                    : loading
                      ? '正在同步站内语料…'
                      : '离线基线模式'}
                </span>
              </div>
            </div>
          </div>

          {apiError && (
            <div className="rounded-lg border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
              {apiError}
            </div>
          )}
        </section>

        {/* ================================================================ */}
        {/* 模块 A：帕累托最优前沿散点图 + 右侧模型工程档案与站内深度解读 */}
        {/* ================================================================ */}
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* 左 8 列：控制条 + 原生 SVG 帕累托图 */}
          <div className="xl:col-span-8 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200/70 dark:border-slate-800 pb-3.5">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-500" />
                  帕累托最优前沿散点图（Pareto Optimal Frontier）
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  点击任意节点锁定工程档案与站内关联精读；连线上的模型在同等开销下无任何对手可全面超越。
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
                  开源权重
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rotate-45 bg-violet-500 inline-block" />
                  闭源 API
                </span>
              </div>
            </div>

            {/* X / Y 轴切换与筛选控件 */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 w-14 shrink-0">
                  X 轴开销
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {PARETO_X_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-x-axis-btn={opt.id}
                      onClick={() => handleSelectXAxis(opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        xAxis === opt.id
                          ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                          : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 w-14 shrink-0">
                  Y 轴能力
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {PARETO_Y_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-y-axis-btn={opt.id}
                      onClick={() => handleSelectYAxis(opt.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        yAxis === opt.id
                          ? 'bg-primary-600 text-white border-primary-600'
                          : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-primary-400'
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950">
                  {(['all', 'open', 'closed'] as LicenseFilterMode[]).map((lf) => (
                    <button
                      key={lf}
                      type="button"
                      onClick={() => setLicenseFilter(lf)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                        licenseFilter === lf
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {lf === 'all' ? '全部' : lf === 'open' ? '仅开源' : '仅闭源'}
                    </button>
                  ))}
                </div>

                <div className="inline-flex flex-wrap gap-1">
                  {(['all', 'MLA', 'GQA', 'MoE', 'Dense'] as ArchFilterMode[]).map((af) => (
                    <button
                      key={af}
                      type="button"
                      onClick={() => setArchFilter(af)}
                      className={`px-2 py-1 rounded-md text-[11px] font-mono border transition-colors ${
                        archFilter === af
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-400 text-emerald-700 dark:text-emerald-300 font-semibold'
                          : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:border-slate-400'
                      }`}
                    >
                      {af === 'all' ? '全架构' : af}
                    </button>
                  ))}
                </div>

                <div className="relative flex-1 min-w-[160px] max-w-xs ml-auto">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="筛选模型 / 家族 / 架构..."
                    aria-label="筛选模型"
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30"
                  />
                </div>
              </div>
            </div>

            {frontier.excludedCount > 0 && xAxis !== 'cost' && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 rounded-lg px-3 py-1.5">
                提示：已自动隐藏 {frontier.excludedCount} 款未公开参数/显存规格的闭源黑盒模型；切换 X 轴至「推理成本 $/1M」即可对比全部开闭源旗舰。
              </div>
            )}

            {/* 原生 SVG 图表容器 */}
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/50 p-2 sm:p-3">
              {frontier.points.length > 0 ? (
                <ParetoScatterSvg
                  frontier={frontier}
                  selectedId={selectedModel.id}
                  hoveredId={hoveredModelId}
                  onSelect={handleSelectModel}
                  onHover={setHoveredModelId}
                />
              ) : (
                <div className="py-16 text-center text-xs text-slate-500 dark:text-slate-400">
                  当前筛选条件下暂无可绘制模型，请清空搜索或切换 X 轴至「推理成本 $/1M」。
                </div>
              )}
            </div>

            {/* 帕累托前沿王者速览胶囊 */}
            {frontier.frontierPoints.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1 mr-1">
                  <Award className="w-3.5 h-3.5" />
                  当前前沿王者:
                </span>
                {frontier.frontierPoints.map((pt) => (
                  <button
                    key={pt.model.id}
                    type="button"
                    onClick={() => handleSelectModel(pt.model.id)}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                      selectedModel.id === pt.model.id
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/70 hover:border-emerald-400'
                    }`}
                  >
                    {pt.model.name.replace(/\s*\([^)]*\)$/, '')} ({pt.y})
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 右 4 列：模型工程档案卡 + 当前硬件判定 + 站内文章关联 */}
          <aside
            data-model-inspector="1"
            className="xl:col-span-4 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-5 space-y-4 min-w-0"
          >
            <div className="space-y-2 border-b border-slate-200/70 dark:border-slate-800 pb-3.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-semibold ${
                        selectedModel.license_type === 'open'
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                          : 'bg-violet-50 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300'
                      }`}
                    >
                      {selectedModel.license_type === 'open' ? (
                        <Unlock className="w-3 h-3" />
                      ) : (
                        <Lock className="w-3 h-3" />
                      )}
                      {selectedModel.license_label}
                    </span>
                    <span className="px-2 py-0.5 rounded-md text-[10.5px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      {selectedModel.attention_type} · {selectedModel.architecture}
                    </span>
                    {frontierIdSet.has(selectedModel.id) && (
                      <span className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                        ★ 帕累托前沿
                      </span>
                    )}
                  </div>
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-1.5 truncate">
                    {selectedModel.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {selectedModel.provider} · {selectedModel.release_date} · 上下文 {selectedModel.context_window_k >= 1000 ? `${(selectedModel.context_window_k / 1000).toFixed(selectedModel.context_window_k % 1000 === 0 ? 0 : 1)}M` : `${selectedModel.context_window_k}K`}
                  </p>
                </div>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {selectedModel.highlight}
              </p>
            </div>

            {/* 四维工程基准得分 */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                2026 四维工程基准（归一化 0-100）
              </div>
              {(
                [
                  { label: '综合工程与编码', val: selectedModel.scores.overall, bar: 'bg-slate-900 dark:bg-white' },
                  { label: '代码工程 (SWE/LCB)', val: selectedModel.scores.coding, bar: 'bg-emerald-500' },
                  { label: '数学与长思维链', val: selectedModel.scores.math_reasoning, bar: 'bg-sky-500' },
                  { label: 'Agent 工具编排', val: selectedModel.scores.agent_tooling, bar: 'bg-violet-500' },
                ] as const
              ).map((item) => (
                <div key={item.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-600 dark:text-slate-300">{item.label}</span>
                    <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      {item.val.toFixed(1)}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className={`h-full rounded-full ${item.bar}`} style={{ width: `${Math.min(100, item.val)}%` }} />
                  </div>
                </div>
              ))}
            </div>

            {/* 关键工程规格网格 */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-2.5">
                <div className="text-[10.5px] text-slate-400">总参 / 激活参</div>
                <div className="font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                  {selectedModel.total_params_b
                    ? `${selectedModel.total_params_b}B / ${selectedModel.active_params_b}B`
                    : '闭源未公开'}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-2.5">
                <div className="text-[10.5px] text-slate-400">API 参考价 (In/Out)</div>
                <div className="font-mono font-semibold text-slate-800 dark:text-slate-100 mt-0.5">
                  ${selectedModel.pricing.input_per_m_usd} / ${selectedModel.pricing.output_per_m_usd}
                </div>
              </div>
            </div>

            {/* 当前本地硬件部署判定卡片 */}
            {selectedModel.license_type === 'open' && selectedModelEval ? (
              <div
                className={`rounded-xl border p-3 space-y-2 ${
                  selectedModelEval.verdict === 'smooth'
                    ? 'border-emerald-200/80 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/25'
                    : selectedModelEval.verdict === 'tight'
                      ? 'border-amber-200/80 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/25'
                      : 'border-rose-200/80 dark:border-rose-800/70 bg-rose-50/50 dark:bg-rose-950/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                    {activeHardware.shortName} · {QUANTIZATION_SPECS[quantMode].shortLabel} · {contextK}K
                  </span>
                  <span
                    className={`font-semibold shrink-0 ${
                      selectedModelEval.verdict === 'smooth'
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : selectedModelEval.verdict === 'tight'
                          ? 'text-amber-700 dark:text-amber-300'
                          : 'text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {selectedModelEval.verdict === 'smooth'
                      ? '🟢 满血流畅'
                      : selectedModelEval.verdict === 'tight'
                        ? '🟡 紧凑可跑'
                        : '🔴 显存不足'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                  {selectedModelEval.verdictSummary}
                </p>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <Link
                    data-inspector-lab-link="1"
                    to={buildLabSandboxUrl(selectedModel, activeHardware, quantMode, contextK)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90"
                  >
                    <FlaskConical className="w-3 h-3" />
                    带参数去 /lab 深调
                  </Link>
                  <button
                    type="button"
                    onClick={() => handleAskPoro(selectedModel)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400"
                  >
                    <Bot className="w-3 h-3" />
                    问部署细节
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 text-xs text-slate-600 dark:text-slate-400">
                闭源托管模型仅支持 API 调用（混合参考价{' '}
                <strong className="font-mono text-slate-900 dark:text-white">
                  ${selectedModel.pricing.blended_per_m_usd}/1M
                </strong>
                ），无法私有化部署权重。可点击下方硬件匹配器寻找同分开源平替。
              </div>
            )}

            {/* 站内深度解读与高分精读直达 */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 inline-flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5" />
                  站内关联原创与高分精读
                </span>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  共 {selectedModel.evidence.total_docs} 篇
                </span>
              </div>

              {selectedModel.evidence.top_articles.length === 0 &&
              selectedModel.evidence.top_hotspots.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-950/50 rounded-lg p-2.5">
                  暂未命中该家族站内专栏，可点击
                  <button
                    type="button"
                    onClick={() => handleAskPoro(selectedModel)}
                    className="mx-1 text-primary-600 dark:text-primary-400 font-medium hover:underline"
                  >
                    问小魄罗
                  </button>
                  检索相关论文与架构解读。
                </p>
              ) : (
                <div className="space-y-1.5">
                  {selectedModel.evidence.top_articles.map((art) => (
                    <Link
                      key={`art-${art.id}`}
                      to={art.url}
                      className="flex items-start justify-between gap-2 p-2 rounded-lg border border-slate-200/70 dark:border-slate-800 hover:border-primary-400 dark:hover:border-primary-600 transition-colors group"
                    >
                      <div className="min-w-0">
                        <span className="inline-block px-1.5 py-0.2 rounded text-[10px] font-semibold bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300 mr-1.5">
                          原创
                        </span>
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400 line-clamp-1">
                          {art.title}
                        </span>
                      </div>
                      <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                        {formatCompactNumber(art.view_count)}
                      </span>
                    </Link>
                  ))}
                  {selectedModel.evidence.top_hotspots.map((hot) => (
                    <Link
                      key={`hot-${hot.id}`}
                      to={hot.url}
                      className="flex items-start justify-between gap-2 p-2 rounded-lg border border-slate-200/70 dark:border-slate-800 hover:border-emerald-400 dark:hover:border-emerald-600 transition-colors group"
                    >
                      <div className="min-w-0">
                        <span className="inline-block px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 mr-1.5">
                          {hot.series_title ? '专栏' : '精读'}
                        </span>
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200 group-hover:text-emerald-600 dark:group-hover:text-emerald-400 line-clamp-1">
                          {hot.title}
                        </span>
                      </div>
                      {hot.review_score != null && (
                        <span className="text-[10.5px] font-mono font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                          {hot.review_score}分
                        </span>
                      )}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          </aside>
        </section>

        {/* ================================================================ */}
        {/* 模块 B：「我的显卡能跑满血吗？」本地 GPU 集群私有化部署匹配器 */}
        {/* ================================================================ */}
        <section
          id="hardware-matcher"
          data-hardware-matcher="1"
          className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-6 space-y-5"
        >
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-200/70 dark:border-slate-800 pb-4">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 dark:text-sky-400">
                <Cpu className="w-4 h-4" />
                私有化部署显存与吞吐匹配引擎
              </div>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                我的显卡能跑满血吗？本地 GPU 集群实测匹配器
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                精确拆分「权重显存 + KV-Cache（严格区分 MHA / GQA / DeepSeek MLA）+ 运行时缓冲」，按显存带宽 Roofline 估算真实单路吐字 tok/s。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs shrink-0">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold">
                🟢 满血流畅 {hardwareCounts.smooth}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold">
                🟡 紧凑可跑 {hardwareCounts.tight}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 font-semibold">
                🔴 OOM {hardwareCounts.oom}
              </span>
            </div>
          </div>

          {/* 硬件规格卡片矩阵（7 档） */}
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-slate-400" />
              1. 选择本地显卡 / Mac Studio / 集群节点规格
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-2.5">
              {HARDWARE_PROFILES.map((hw) => {
                const active = hw.id === activeHardware.id;
                const usableGB = Math.round(hw.totalVramGB * hw.usableRatio);
                return (
                  <button
                    key={hw.id}
                    type="button"
                    data-hardware-btn={hw.id}
                    onClick={() => handleSelectHardware(hw.id)}
                    className={`text-left p-3 rounded-xl border transition-all ${
                      active
                        ? 'bg-primary-50/90 dark:bg-primary-950/50 border-primary-500 ring-1 ring-primary-500/30'
                        : 'bg-slate-50/50 dark:bg-slate-950/40 border-slate-200/80 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {hw.badge}
                    </div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white mt-0.5 leading-snug">
                      {hw.name}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                      <span>可用 {usableGB}G</span>
                      <span>{Math.round(hw.perCardBandwidthGBs * hw.gpuCount * hw.interconnectEfficiency)} GB/s</span>
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              当前硬件说明：<span className="text-slate-700 dark:text-slate-300 font-medium">{activeHardware.name}</span> — {activeHardware.note}
            </p>
          </div>

          {/* 量化精度 + 上下文 + 并发 + 排序控制条 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 p-3.5">
            <div className="lg:col-span-4 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">2. 权重与 KV 量化精度</div>
              <div className="flex flex-wrap gap-1.5">
                {(['BF16', 'FP8', 'INT4_AWQ'] as QuantizationMode[]).map((q) => (
                  <button
                    key={q}
                    type="button"
                    data-quant-btn={q}
                    onClick={() => handleSelectQuant(q)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                      quantMode === q
                        ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-slate-400'
                    }`}
                  >
                    {QUANTIZATION_SPECS[q].shortLabel}
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-4 space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">3. 目标上下文长度</div>
              <div className="flex flex-wrap gap-1.5">
                {CONTEXT_PRESETS_K.map((preset) => (
                  <button
                    key={preset.value}
                    type="button"
                    data-ctx-btn={String(preset.value)}
                    onClick={() => handleSelectContext(preset.value)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                      contextK === preset.value
                        ? 'bg-primary-600 text-white border-primary-600'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-primary-400'
                    }`}
                  >
                    {preset.value}K
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-4 flex flex-wrap items-center gap-2 lg:justify-end">
              <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                {[1, 4, 16].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setConcurrency(c)}
                    className={`px-2 py-1 rounded-md text-[11px] font-mono transition-colors ${
                      concurrency === c
                        ? 'bg-sky-600 text-white font-semibold'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800'
                    }`}
                  >
                    {c}路并发
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={onlyRunnable}
                  onChange={(e) => setOnlyRunnable(e.target.checked)}
                  className="rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                />
                仅看可跑
              </label>

              <select
                value={matcherSort}
                onChange={(e) => setMatcherSort(e.target.value as 'score' | 'speed' | 'vram')}
                aria-label="匹配结果排序"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-700 dark:text-slate-200"
              >
                <option value="score">按可跑+综合分</option>
                <option value="speed">按预估 tok/s</option>
                <option value="vram">按显存占用升序</option>
              </select>
            </div>
          </div>

          {/* MHA vs GQA vs DeepSeek MLA KV-Cache 显存红利对比条 */}
          {kvSpotlight.length > 0 && (
            <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-emerald-900 dark:text-emerald-200 inline-flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  注意力架构 KV-Cache 红利实测（{contextK}K × {concurrency}路并发 · {QUANTIZATION_SPECS[quantMode].shortLabel}）
                </span>
                <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  DeepSeek MLA 对比传统 MHA 压低 93%+ KV 显存
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                {kvSpotlight.map(({ model, ev }) => (
                  <div
                    key={`kv-${model.id}`}
                    className="rounded-lg bg-white/90 dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {model.attention_type} · {model.name.replace(/\s*\([^)]*\)$/, '')}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        {ev.kvPerTokenKB} KB/tok · 共 {ev.kvCacheGB} GB
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10.5px] font-mono font-semibold shrink-0 ${
                        ev.kvSavingsVsMhaPct >= 85
                          ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                          : ev.kvSavingsVsMhaPct >= 50
                            ? 'bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-200'
                            : 'bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-200'
                      }`}
                    >
                      {ev.kvSavingsVsMhaPct > 0 ? `省 ${ev.kvSavingsVsMhaPct}%` : 'MHA 基准'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 开源模型实时匹配卡片网格 */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {matcherRows.map(({ model, evalResult }) => {
              const weightPct = Math.min(100, (evalResult.weightsGB / evalResult.effectiveVramGB) * 100);
              const kvPct = Math.min(100 - weightPct, (evalResult.kvCacheGB / evalResult.effectiveVramGB) * 100);
              const ovPct = Math.min(
                100 - weightPct - kvPct,
                (evalResult.runtimeOverheadGB / evalResult.effectiveVramGB) * 100,
              );
              const labUrl = buildLabSandboxUrl(model, activeHardware, quantMode, contextK);
              const isOom = evalResult.verdict === 'oom';

              return (
                <article
                  key={`hw-card-${model.id}`}
                  data-matcher-card={model.id}
                  data-verdict={evalResult.verdict}
                  className={`rounded-xl border p-4 space-y-3 transition-colors ${
                    selectedModel.id === model.id
                      ? 'border-primary-400 dark:border-primary-600 bg-primary-50/20 dark:bg-primary-950/20'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => handleSelectModel(model.id)}
                        className="text-sm font-bold text-slate-900 dark:text-white hover:text-primary-600 dark:hover:text-primary-400 text-left truncate block max-w-full"
                      >
                        {model.name}
                      </button>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                        <span>{model.total_params_b}B (激活 {model.active_params_b}B)</span>
                        <span>·</span>
                        <span className="text-slate-700 dark:text-slate-300 font-semibold">{model.attention_type}</span>
                        <span>·</span>
                        <span>综合 {model.scores.overall}</span>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold shrink-0 whitespace-nowrap ${
                        evalResult.verdict === 'smooth'
                          ? 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300'
                          : evalResult.verdict === 'tight'
                            ? 'bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300'
                            : 'bg-rose-100 dark:bg-rose-950/80 text-rose-800 dark:text-rose-300'
                      }`}
                    >
                      {evalResult.verdict === 'smooth'
                        ? `🟢 满血 · ${evalResult.estimatedToks} tok/s`
                        : evalResult.verdict === 'tight'
                          ? `🟡 紧凑 · ${evalResult.estimatedToks} tok/s`
                          : '🔴 OOM'}
                    </span>
                  </div>

                  {/* 堆叠显存占比条：权重 + KV-Cache + 运行开销 */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                      <span className="text-slate-600 dark:text-slate-300">
                        需求 <strong>{evalResult.totalVramGB} GB</strong> / 可用 {evalResult.effectiveVramGB} GB
                      </span>
                      <span
                        className={`font-semibold ${
                          isOom
                            ? 'text-rose-600 dark:text-rose-400'
                            : evalResult.utilizationPct > 85
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {evalResult.utilizationPct.toFixed(0)}%
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden flex">
                      <div
                        className={isOom ? 'h-full bg-rose-500/90' : 'h-full bg-slate-600 dark:bg-slate-400'}
                        style={{ width: `${weightPct}%` }}
                        title={`模型权重 ${evalResult.weightsGB} GB`}
                      />
                      <div
                        className={`h-full ${
                          model.attention_type === 'MLA'
                            ? 'bg-emerald-500'
                            : model.attention_type === 'MHA'
                              ? 'bg-rose-400'
                              : 'bg-sky-500'
                        }`}
                        style={{ width: `${kvPct}%` }}
                        title={`KV-Cache ${evalResult.kvCacheGB} GB`}
                      />
                      <div
                        className="h-full bg-amber-400/80"
                        style={{ width: `${ovPct}%` }}
                        title={`运行时与激活缓冲 ${evalResult.runtimeOverheadGB} GB`}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                      <span>权重 {evalResult.weightsGB}G</span>
                      <span>
                        KV {evalResult.kvCacheGB}G
                        {evalResult.kvSavingsVsMhaPct > 0 && (
                          <span className="text-emerald-600 dark:text-emerald-400 ml-0.5">
                            (-{Math.round(evalResult.kvSavingsVsMhaPct)}%)
                          </span>
                        )}
                      </span>
                      <span>开销 {evalResult.runtimeOverheadGB}G</span>
                    </div>
                  </div>

                  {evalResult.recommendedFix && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                      💡 {evalResult.recommendedFix}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800">
                    <Link
                      to={labUrl}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary-600 dark:text-primary-400 hover:underline"
                    >
                      <FlaskConical className="w-3.5 h-3.5" />
                      去 /lab 显存沙盒深调
                    </Link>

                    {model.evidence.top_articles[0] || model.evidence.top_hotspots[0] ? (
                      <Link
                        to={(model.evidence.top_articles[0] || model.evidence.top_hotspots[0]).url}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400"
                      >
                        <BookOpen className="w-3 h-3" />
                        读站内精读 ({model.evidence.total_docs})
                        <ArrowRight className="w-3 h-3" />
                      </Link>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleSelectModel(model.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        <Gauge className="w-3 h-3" />
                        查看工程档案
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* ================================================================ */}
        {/* 模块 C：2026 全量模型工程规格总表（可排序） */}
        {/* ================================================================ */}
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Activity className="w-4 h-4 text-primary-500" />
                2026 大模型工程规格与站内解读总表
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                点击列标题即可按综合分、编码、数学、Agent、推理单价或 FP8 显存实时排序。
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              当前展示 {sortedTableModels.length} / {allModels.length} 款
            </span>
          </div>

          <div className="overflow-x-auto -mx-4 sm:mx-0 px-4 sm:px-0">
            <table className="w-full min-w-[820px] text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pr-3">模型 / 架构</th>
                  <th className="py-2.5 px-2">参数 (总/激活)</th>
                  <th className="py-2.5 px-2">注意力 / 上下文</th>
                  {(
                    [
                      { key: 'overall', label: '综合' },
                      { key: 'coding', label: '编码' },
                      { key: 'math_reasoning', label: '数学' },
                      { key: 'agent_tooling', label: 'Agent' },
                      { key: 'cost', label: '混合 $/1M' },
                      { key: 'vram', label: 'FP8 显存' },
                    ] as Array<{ key: TableSortKey; label: string }>
                  ).map((col) => (
                    <th key={col.key} className="py-2.5 px-2">
                      <button
                        type="button"
                        onClick={() => toggleTableSort(col.key)}
                        className={`inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white ${
                          tableSortKey === col.key ? 'text-primary-600 dark:text-primary-400 font-bold' : ''
                        }`}
                      >
                        {col.label}
                        <ArrowUpDown className="w-3 h-3" />
                      </button>
                    </th>
                  ))}
                  <th className="py-2.5 pl-2 text-right">站内解读</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {sortedTableModels.map((m) => {
                  const isFrontier = frontierIdSet.has(m.id);
                  const isSelected = selectedModel.id === m.id;
                  return (
                    <tr
                      key={`row-${m.id}`}
                      onClick={() => handleSelectModel(m.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-primary-50/60 dark:bg-primary-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              m.license_type === 'open' ? 'bg-emerald-500' : 'bg-violet-500'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                              <span>{m.name}</span>
                              {isFrontier && (
                                <span className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">
                                  前沿
                                </span>
                              )}
                            </div>
                            <div className="text-[10.5px] text-slate-400">
                              {m.provider} · {m.license_label}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {m.total_params_b ? `${m.total_params_b}B / ${m.active_params_b}B` : '闭源'}
                      </td>
                      <td className="py-2.5 px-2 font-mono text-slate-600 dark:text-slate-300">
                        <span className="font-semibold">{m.attention_type}</span> ·{' '}
                        {m.context_window_k >= 1000
                          ? `${(m.context_window_k / 1000).toFixed(m.context_window_k % 1000 === 0 ? 0 : 1)}M`
                          : `${m.context_window_k}K`}
                      </td>
                      <td className="py-2.5 px-2 font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                        {m.scores.overall.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {m.scores.coding.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {m.scores.math_reasoning.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {m.scores.agent_tooling.toFixed(1)}
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        ${m.pricing.blended_per_m_usd.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {m.fp8_vram_gb ? `${m.fp8_vram_gb} GB` : '—'}
                      </td>
                      <td className="py-2.5 pl-2 text-right font-mono text-slate-500 dark:text-slate-400">
                        {m.evidence.total_docs > 0 ? (
                          <span className="inline-flex items-center gap-1 text-primary-600 dark:text-primary-400 font-semibold">
                            <Flame className="w-3 h-3" />
                            {m.evidence.total_docs} 篇
                          </span>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* 底部方法论透明说明 */}
        <footer className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 px-4 py-3 text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-amber-500" />
            口径说明：混合单价按 3:1 输入/输出 Token 比例估算；显存与 tok/s 基于 Roofline 带宽模型实算，实际吞吐会受 vLLM/SGLang 投机采样与批处理策略影响。
          </span>
          <Link
            to="/radar"
            className="text-primary-600 dark:text-primary-400 font-medium hover:underline inline-flex items-center gap-1"
          >
            结合 2026 AI 技术雷达查看演进脉络
            <ArrowRight className="w-3 h-3" />
          </Link>
        </footer>
      </div>
    </div>
  );
};

export default BenchmarkArena;
