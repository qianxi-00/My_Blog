import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Award,
  BookOpen,
  Bot,
  Check,
  Compass,
  ExternalLink,
  FileText,
  Filter,
  Flame,
  FlaskConical,
  GitBranch,
  Layers,
  Maximize2,
  Radar as RadarIcon,
  RotateCcw,
  Scale,
  Search,
  Share2,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import api from '../api/config';
import { useToast } from '../components/Toast';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import {
  ComparePresetId,
  getComparePreset,
} from '../utils/comparePresets';
import {
  BLIP_STATUS_LABEL,
  EVOLUTION_TRACKS,
  EvolutionMilestone,
  EvolutionTrack,
  MonthlyTrendPoint,
  QUADRANT_MAP,
  RADAR_BLIPS,
  RADAR_QUADRANTS,
  RADAR_RINGS,
  RING_MAP,
  RadarBlipMerged,
  RadarBlipStatic,
  RadarMilestoneLink,
  RadarOverviewPayload,
  RadarQuadrantId,
  RadarRingId,
  RadarViewMode,
  buildBlipPoroPrompt,
  buildMilestonePoroPrompt,
  computeBlipPositions,
  getQuadrantViewBox,
  isRadarQuadrantId,
  isRadarRingId,
  matchesBlipFilter,
  mergeBlipsWithLive,
} from '../utils/radarData';

/**
 * Wave 11 /radar → /compare 深链精准映射：
 * 将 FP8 量化、KV 量化、端侧低比特直连至新增「低精度量化」对决预设；
 * 将 MCP 只读沙箱、Agent 状态机 Harness 等直连至新增「Agent 安全编排」对决预设。
 */
const BLIP_COMPARE_PRESET_OVERRIDE: Readonly<Record<string, ComparePresetId>> = {
  'fp8-mixed-precision': 'low-precision-quant',
  'kv-cache-quant-prefix': 'low-precision-quant',
  'edge-npu-gguf': 'low-precision-quant',
  'mcp-tool-protocol': 'agent-security-harness',
  'structured-agent-harness': 'agent-security-harness',
  'computer-use-gui-agent': 'agent-security-harness',
  'unconstrained-multi-agent-chat': 'agent-security-harness',
};

export function resolveRadarBlipComparePreset(
  blip: Pick<RadarBlipStatic, 'id' | 'comparePresetId'>,
): ComparePresetId | undefined {
  return BLIP_COMPARE_PRESET_OVERRIDE[blip.id] ?? blip.comparePresetId;
}

// ============================================================================
// 1. 原生 SVG 四象限 × 四环极坐标技术雷达（60fps 零外部图表库依赖）
// ============================================================================

interface PolarRadarSvgProps {
  blips: ReadonlyArray<RadarBlipMerged>;
  matchedIds: ReadonlySet<string>;
  selectedBlipId: string;
  hoveredBlipId: string | null;
  focusedQuadrant: RadarQuadrantId | 'all';
  onSelectBlip: (id: string) => void;
  onHoverBlip: (id: string | null) => void;
  onFocusQuadrant: (q: RadarQuadrantId | 'all') => void;
}

const RADAR_SIZE = 640;
const RADAR_CX = RADAR_SIZE / 2;
const RADAR_CY = RADAR_SIZE / 2;
const RADAR_MAX_R = 264;

const PolarRadarSvg: React.FC<PolarRadarSvgProps> = ({
  blips,
  matchedIds,
  selectedBlipId,
  hoveredBlipId,
  focusedQuadrant,
  onSelectBlip,
  onHoverBlip,
  onFocusQuadrant,
}) => {
  const positions = useMemo(
    () => computeBlipPositions(blips, RADAR_CX, RADAR_CY, RADAR_MAX_R),
    [blips],
  );

  const viewBox = useMemo(
    () => getQuadrantViewBox(focusedQuadrant, RADAR_SIZE),
    [focusedQuadrant],
  );

  const activeTooltipBlip = useMemo(() => {
    const targetId = hoveredBlipId || selectedBlipId;
    return blips.find((b) => b.id === targetId) || null;
  }, [blips, hoveredBlipId, selectedBlipId]);

  const renderBlipShape = (
    blip: RadarBlipMerged,
    x: number,
    y: number,
    color: string,
    isSelected: boolean,
    isHovered: boolean,
  ) => {
    const r = isSelected ? 12.5 : isHovered ? 11.5 : 10;
    if (blip.status === 'new') {
      // 上指圆角三角：2026 新晋技术
      const h = r * 1.18;
      const w = r * 1.14;
      const pts = `${x},${y - h} ${x + w},${y + h * 0.78} ${x - w},${y + h * 0.78}`;
      return (
        <polygon
          points={pts}
          fill={color}
          stroke={isSelected ? '#ffffff' : 'rgba(255,255,255,0.85)'}
          strokeWidth={isSelected ? 2.4 : 1.5}
          strokeLinejoin="round"
        />
      );
    }
    if (blip.status === 'moved-in') {
      // 菱形：向内环收敛（成熟度提升）
      const d = r * 1.18;
      const pts = `${x},${y - d} ${x + d},${y} ${x},${y + d} ${x - d},${y}`;
      return (
        <polygon
          points={pts}
          fill={color}
          stroke={isSelected ? '#ffffff' : 'rgba(255,255,255,0.85)'}
          strokeWidth={isSelected ? 2.4 : 1.5}
          strokeLinejoin="round"
        />
      );
    }
    if (blip.ring === 'hold' || blip.status === 'moved-out') {
      // 双圈警戒节点：HOLD 谨慎避坑
      return (
        <>
          <circle
            cx={x}
            cy={y}
            r={r + 2.2}
            fill="none"
            stroke="#f43f5e"
            strokeWidth={1.4}
            strokeDasharray="3 2"
          />
          <circle
            cx={x}
            cy={y}
            r={r - 0.5}
            fill="#f43f5e"
            stroke="#ffffff"
            strokeWidth={isSelected ? 2.2 : 1.4}
          />
        </>
      );
    }
    return (
      <circle
        cx={x}
        cy={y}
        r={r}
        fill={color}
        stroke="#ffffff"
        strokeWidth={isSelected ? 2.4 : 1.5}
      />
    );
  };

  return (
    <div className="relative rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-3 sm:p-4 overflow-hidden">
      {/* 顶部微状态栏：聚焦提示与图例 */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 px-1">
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-slate-500 dark:bg-slate-400 inline-block" />
            稳态主力
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-0 h-0 border-l-[5px] border-r-[5px] border-b-[9px] border-l-transparent border-r-transparent border-b-sky-500" />
            2026 新晋
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rotate-45 bg-emerald-500 inline-block" />
            向内收敛
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 ring-2 ring-rose-300 dark:ring-rose-800 inline-block" />
            HOLD 避坑
          </span>
        </div>
        {focusedQuadrant !== 'all' && (
          <button
            type="button"
            onClick={() => onFocusQuadrant('all')}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            恢复四象限全景
          </button>
        )}
      </div>

      {/* 极坐标 SVG 舞台 */}
      <div className="relative w-full max-w-[640px] mx-auto aspect-square">
        <svg
          data-tech-radar-svg="1"
          viewBox={viewBox}
          role="img"
          aria-label="2026 AI 四象限四环技术雷达图"
          className="w-full h-full select-none transition-all duration-300"
        >
          <defs>
            <radialGradient id="radar-core-glow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.14" />
              <stop offset="38%" stopColor="#0ea5e9" stopOpacity="0.06" />
              <stop offset="75%" stopColor="#8b5cf6" stopOpacity="0.04" />
              <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.03" />
            </radialGradient>
          </defs>

          {/* 背景微光底盘 */}
          <circle cx={RADAR_CX} cy={RADAR_CY} r={RADAR_MAX_R} fill="url(#radar-core-glow)" />

          {/* 四象限柔和扇形底色（聚焦某象限时增强高亮） */}
          {RADAR_QUADRANTS.map((q) => {
            const isFocused = focusedQuadrant === q.id;
            const isDimmed = focusedQuadrant !== 'all' && !isFocused;
            const x = q.cornerX < 0 ? RADAR_CX - RADAR_MAX_R : RADAR_CX;
            const y = q.cornerY < 0 ? RADAR_CY - RADAR_MAX_R : RADAR_CY;
            return (
              <rect
                key={`bg-${q.id}`}
                x={x}
                y={y}
                width={RADAR_MAX_R}
                height={RADAR_MAX_R}
                fill={q.color}
                fillOpacity={isFocused ? 0.08 : isDimmed ? 0.01 : 0.035}
                clipPath="url(#radar-circle-clip)"
              />
            );
          })}

          <defs>
            <clipPath id="radar-circle-clip">
              <circle cx={RADAR_CX} cy={RADAR_CY} r={RADAR_MAX_R} />
            </clipPath>
          </defs>

          {/* 四个同心环（由外向内绘制边界线） */}
          {[...RADAR_RINGS].reverse().map((ring) => {
            const rPx = ring.outerRatio * RADAR_MAX_R;
            return (
              <circle
                key={ring.id}
                cx={RADAR_CX}
                cy={RADAR_CY}
                r={rPx}
                fill="none"
                className="stroke-slate-300/80 dark:stroke-slate-700/80"
                strokeWidth={ring.id === 'adopt' ? 1.5 : 1}
                strokeDasharray={ring.id === 'hold' ? '4 4' : undefined}
              />
            );
          })}

          {/* 中心参考小圆 */}
          <circle
            cx={RADAR_CX}
            cy={RADAR_CY}
            r={RADAR_RINGS[0].innerRatio * RADAR_MAX_R}
            className="fill-slate-100/70 dark:fill-slate-800/70 stroke-slate-300 dark:stroke-slate-700"
            strokeWidth={1}
          />

          {/* 十字象限分割线 */}
          <line
            x1={RADAR_CX - RADAR_MAX_R - 14}
            y1={RADAR_CY}
            x2={RADAR_CX + RADAR_MAX_R + 14}
            y2={RADAR_CY}
            className="stroke-slate-300 dark:stroke-slate-700"
            strokeWidth={1.2}
          />
          <line
            x1={RADAR_CX}
            y1={RADAR_CY - RADAR_MAX_R - 14}
            x2={RADAR_CX}
            y2={RADAR_CY + RADAR_MAX_R + 14}
            className="stroke-slate-300 dark:stroke-slate-700"
            strokeWidth={1.2}
          />

          {/* 环级文字标尺（左右双侧标示，聚焦单象限时仍清晰可见） */}
          {RADAR_RINGS.map((ring) => {
            const midR = ((ring.innerRatio + ring.outerRatio) / 2) * RADAR_MAX_R;
            return (
              <g key={`ring-label-${ring.id}`} className="pointer-events-none">
                <text
                  x={RADAR_CX + midR}
                  y={RADAR_CY - 5}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[9px] font-bold tracking-wider"
                >
                  {ring.code}
                </text>
                <text
                  x={RADAR_CX - midR}
                  y={RADAR_CY - 5}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[9px] font-bold tracking-wider"
                >
                  {ring.code}
                </text>
              </g>
            );
          })}

          {/* 四象限角落可点击聚焦标签 */}
          {RADAR_QUADRANTS.map((q) => {
            const lx = q.cornerX < 0 ? 36 : RADAR_SIZE - 36;
            const ly = q.cornerY < 0 ? 34 : RADAR_SIZE - 26;
            const anchor = q.cornerX < 0 ? 'start' : 'end';
            const isFocused = focusedQuadrant === q.id;
            return (
              <g
                key={`q-label-${q.id}`}
                onClick={() => onFocusQuadrant(isFocused ? 'all' : q.id)}
                className="cursor-pointer group"
              >
                <text
                  x={lx}
                  y={ly}
                  textAnchor={anchor}
                  fill={q.color}
                  className="text-[12.5px] font-bold tracking-tight"
                >
                  {q.shortTitle}
                </text>
                <text
                  x={lx}
                  y={ly + 14}
                  textAnchor={anchor}
                  className="fill-slate-400 dark:fill-slate-500 text-[9.5px] font-medium"
                >
                  {q.english}
                </text>
              </g>
            );
          })}

          {/* 32 个交互技术点 Blips */}
          {blips.map((blip) => {
            const pos = positions[blip.id];
            if (!pos) return null;
            const qSpec = QUADRANT_MAP[blip.quadrant];
            const isMatched = matchedIds.has(blip.id);
            const isSelected = blip.id === selectedBlipId;
            const isHovered = blip.id === hoveredBlipId;
            const isHot = blip.live.recent_30d_count >= 3;

            return (
              <g
                key={blip.id}
                data-blip-id={blip.id}
                role="button"
                tabIndex={0}
                aria-label={`${blip.index}. ${blip.name}（${RING_MAP[blip.ring].label}）`}
                opacity={isMatched ? 1 : 0.16}
                className="cursor-pointer outline-none transition-opacity duration-200"
                onClick={() => onSelectBlip(blip.id)}
                onMouseEnter={() => onHoverBlip(blip.id)}
                onMouseLeave={() => onHoverBlip(null)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectBlip(blip.id);
                  }
                }}
              >
                {/* 选中光环 / 近30日高动量脉冲环 */}
                {(isSelected || isHovered) && (
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={isSelected ? 19 : 16}
                    fill={qSpec.color}
                    fillOpacity={isSelected ? 0.22 : 0.14}
                    stroke={qSpec.color}
                    strokeWidth={isSelected ? 1.8 : 1}
                    strokeOpacity={0.7}
                  />
                )}
                {isHot && !isSelected && isMatched && (
                  <circle
                    cx={pos.x}
                    cy={pos.y}
                    r={14.5}
                    fill="none"
                    stroke={qSpec.color}
                    strokeOpacity={0.4}
                    strokeWidth={1.2}
                    strokeDasharray="2.5 2.5"
                  />
                )}

                {renderBlipShape(blip, pos.x, pos.y, qSpec.color, isSelected, isHovered)}

                <text
                  x={pos.x}
                  y={pos.y + (blip.status === 'new' ? 3.5 : 3.2)}
                  textAnchor="middle"
                  className="fill-white text-[9.5px] font-bold pointer-events-none select-none"
                >
                  {blip.index}
                </text>
              </g>
            );
          })}

          {/* 当前悬停/选中技术的轻巧贴边标签（纯 SVG，绝不溢出） */}
          {activeTooltipBlip &&
            positions[activeTooltipBlip.id] &&
            (() => {
              const p = positions[activeTooltipBlip.id];
              const qColor = QUADRANT_MAP[activeTooltipBlip.quadrant].color;
              const labelText = `#${activeTooltipBlip.index} ${activeTooltipBlip.shortName}`;
              const boxW = Math.min(188, Math.max(96, labelText.length * 10.5 + 20));
              const placeLeft = p.x > RADAR_CX + 60;
              const bx = Math.max(8, Math.min(RADAR_SIZE - boxW - 8, placeLeft ? p.x - boxW - 14 : p.x + 14));
              const by = Math.max(10, Math.min(RADAR_SIZE - 34, p.y - 14));
              return (
                <g className="pointer-events-none">
                  <rect
                    x={bx}
                    y={by}
                    width={boxW}
                    height={26}
                    rx={8}
                    className="fill-slate-900/92 dark:fill-slate-100/95"
                    stroke={qColor}
                    strokeWidth={1.3}
                  />
                  <text
                    x={bx + boxW / 2}
                    y={by + 16.5}
                    textAnchor="middle"
                    className="fill-white dark:fill-slate-900 text-[10.5px] font-semibold"
                  >
                    {labelText}
                  </text>
                </g>
              );
            })()}
        </svg>
      </div>
    </div>
  );
};

// ============================================================================
// 2. 按月领域研究热度趋势图（Native SVG 折线图，零外部依赖）
// ============================================================================

const MonthlyTrendChart: React.FC<{ trends: ReadonlyArray<MonthlyTrendPoint> }> = ({ trends }) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (trends.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <TrendingUp className="w-4 h-4 text-primary-500" />
          站内领域研究月度热度趋势
        </div>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
          等待站内文章与热点精读数据加载后自动绘制按月趋势。
        </p>
      </div>
    );
  }

  const width = 620;
  const height = 188;
  const padL = 34;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxVal = Math.max(
    4,
    ...trends.flatMap((t) => [t.architecture, t.inference, t.alignment, t.agents]),
  );

  const xOf = (idx: number) =>
    trends.length === 1 ? padL + plotW / 2 : padL + (idx / (trends.length - 1)) * plotW;
  const yOf = (v: number) => padT + plotH - (v / maxVal) * plotH;

  const activePoint = hoveredIdx !== null ? trends[hoveredIdx] : trends[trends.length - 1];

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
            <TrendingUp className="w-4 h-4 text-primary-500" />
            四大象限按月研究热度趋势
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            基于站内已发布原创与前沿论文精读按月实时聚合
          </p>
        </div>
        {activePoint && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/70 rounded-lg px-2.5 py-1">
            <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
              {activePoint.month}
            </span>
            <span className="text-slate-400">·</span>
            <span className="text-slate-600 dark:text-slate-300">共 {activePoint.total} 篇</span>
            {activePoint.avg_review_score != null && (
              <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                均分 {activePoint.avg_review_score}
              </span>
            )}
          </div>
        )}
      </div>

      {/* 四象限图例 */}
      <div className="flex flex-wrap gap-3 mb-2 text-[11px]">
        {RADAR_QUADRANTS.map((q) => (
          <span key={q.id} className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
            <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: q.color }} />
            {q.shortTitle}
            {activePoint && (
              <span className="font-mono text-slate-400 dark:text-slate-500">
                ({activePoint[q.id]})
              </span>
            )}
          </span>
        ))}
      </div>

      <svg
        data-radar-trend-chart="1"
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label="四大象限按月研究热度折线图"
      >
        {/* 水平参考网格 */}
        {[0, 0.5, 1].map((frac) => {
          const val = Math.round(maxVal * frac);
          const y = yOf(val);
          return (
            <g key={`grid-${frac}`}>
              <line
                x1={padL}
                y1={y}
                x2={width - padR}
                y2={y}
                className="stroke-slate-200 dark:stroke-slate-800"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 dark:fill-slate-500 text-[9.5px] font-mono"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* 四条象限折线 */}
        {RADAR_QUADRANTS.map((q) => {
          const pathD = trends
            .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(pt[q.id]).toFixed(1)}`)
            .join(' ');
          return (
            <g key={`line-${q.id}`}>
              <path
                d={pathD}
                fill="none"
                stroke={q.color}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {trends.map((pt, i) => (
                <circle
                  key={`${q.id}-${pt.month}`}
                  cx={xOf(i)}
                  cy={yOf(pt[q.id])}
                  r={hoveredIdx === i ? 4 : 2.5}
                  fill={q.color}
                />
              ))}
            </g>
          );
        })}

        {/* X 轴月份标签 & 悬停捕获条 */}
        {trends.map((pt, i) => {
          const x = xOf(i);
          const showLabel = trends.length <= 8 || i === 0 || i === trends.length - 1 || i % 2 === 0;
          const slotW = trends.length > 1 ? plotW / (trends.length - 1) : plotW;
          return (
            <g key={`x-${pt.month}`}>
              {hoveredIdx === i && (
                <line
                  x1={x}
                  y1={padT}
                  x2={x}
                  y2={height - padB}
                  className="stroke-slate-400/60 dark:stroke-slate-600"
                  strokeDasharray="2 2"
                />
              )}
              {showLabel && (
                <text
                  x={x}
                  y={height - 8}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[9.5px] font-mono"
                >
                  {pt.month.slice(2)}
                </text>
              )}
              <rect
                x={x - slotW / 2}
                y={padT}
                width={slotW}
                height={plotH}
                fill="transparent"
                className="cursor-pointer"
                onMouseEnter={() => setHoveredIdx(i)}
                onMouseLeave={() => setHoveredIdx(null)}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};

// ============================================================================
// 3. 视图 B：AI 核心范式演进编年史（Paradigm Evolution River）
// ============================================================================

interface ParadigmRiverViewProps {
  selectedTrackId: string;
  selectedMilestoneId: string;
  milestoneLinks: Record<string, RadarMilestoneLink[]>;
  onSelectTrack: (trackId: string) => void;
  onSelectMilestone: (trackId: string, milestoneId: string) => void;
  onLocateBlipInRadar: (blipId: string) => void;
  onAskPoroMilestone: (track: EvolutionTrack, milestone: EvolutionMilestone) => void;
}

const ParadigmRiverView: React.FC<ParadigmRiverViewProps> = ({
  selectedTrackId,
  selectedMilestoneId,
  milestoneLinks,
  onSelectTrack,
  onSelectMilestone,
  onLocateBlipInRadar,
  onAskPoroMilestone,
}) => {
  const activeTrack =
    EVOLUTION_TRACKS.find((t) => t.id === selectedTrackId) || EVOLUTION_TRACKS[0];
  const activeMilestone =
    activeTrack.milestones.find((m) => m.id === selectedMilestoneId) ||
    activeTrack.milestones[activeTrack.milestones.length - 1];

  const linkedDocs = milestoneLinks[activeMilestone.id] || [];

  // SVG 河流节点坐标（自适应节点数）
  const riverWidth = 860;
  const riverHeight = 168;
  const count = activeTrack.milestones.length;
  const nodePoints = activeTrack.milestones.map((ms, idx) => {
    const x = count === 1 ? riverWidth / 2 : 76 + (idx / (count - 1)) * (riverWidth - 152);
    const waveY = idx % 2 === 0 ? 68 : 104;
    return { ms, x, y: waveY };
  });

  const riverPathD = nodePoints.reduce((acc, pt, idx) => {
    if (idx === 0) return `M ${pt.x} ${pt.y}`;
    const prev = nodePoints[idx - 1];
    const midX = (prev.x + pt.x) / 2;
    return `${acc} C ${midX} ${prev.y}, ${midX} ${pt.y}, ${pt.x} ${pt.y}`;
  }, '');

  return (
    <div data-evolution-river="1" className="space-y-6">
      {/* 5 条核心范式演进脉络切换器 */}
      <div className="flex flex-wrap gap-2">
        {EVOLUTION_TRACKS.map((track) => {
          const isActive = track.id === activeTrack.id;
          return (
            <button
              key={track.id}
              type="button"
              onClick={() => onSelectTrack(track.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium border transition-all ${
                isActive
                  ? 'border-slate-900 dark:border-white bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: track.color }}
              />
              <span>{track.shortTitle}</span>
              <span className="text-[11px] opacity-70">{track.milestones.length} 里程碑</span>
            </button>
          );
        })}
      </div>

      {/* 主脉络交互河流舞台 */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold text-white"
                style={{ backgroundColor: activeTrack.color }}
              >
                <GitBranch className="w-3 h-3" />
                {QUADRANT_MAP[activeTrack.quadrant].shortTitle}
              </span>
              <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white">
                {activeTrack.title}
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-3xl">
              {activeTrack.summary}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeTrack.comparePresetId && (
              <Link
                to={`/compare?preset=${activeTrack.comparePresetId}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <Scale className="w-3.5 h-3.5 text-primary-500" />
                横向对决
              </Link>
            )}
            {activeTrack.labPresetId && (
              <Link
                to={`/lab?preset=${activeTrack.labPresetId}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                <FlaskConical className="w-3.5 h-3.5 text-emerald-500" />
                算法实测
              </Link>
            )}
          </div>
        </div>

        {/* 桌面端平滑 SVG 范式演进河流图 */}
        <div className="hidden md:block w-full overflow-hidden">
          <svg
            viewBox={`0 0 ${riverWidth} ${riverHeight}`}
            className="w-full h-auto"
            role="img"
            aria-label={`${activeTrack.title}演进河流图`}
          >
            <defs>
              <linearGradient id={`river-grad-${activeTrack.id}`} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor={activeTrack.color} stopOpacity="0.35" />
                <stop offset="100%" stopColor={activeTrack.color} stopOpacity="1" />
              </linearGradient>
            </defs>

            {/* 底层宽流光带 */}
            <path
              d={riverPathD}
              fill="none"
              stroke={activeTrack.color}
              strokeOpacity={0.14}
              strokeWidth={18}
              strokeLinecap="round"
            />
            {/* 主演进曲线 */}
            <path
              d={riverPathD}
              fill="none"
              stroke={`url(#river-grad-${activeTrack.id})`}
              strokeWidth={4}
              strokeLinecap="round"
            />

            {nodePoints.map(({ ms, x, y }, idx) => {
              const isSelected = ms.id === activeMilestone.id;
              const docsCount = (milestoneLinks[ms.id] || []).length;
              return (
                <g
                  key={ms.id}
                  data-milestone-id={ms.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectMilestone(activeTrack.id, ms.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectMilestone(activeTrack.id, ms.id);
                    }
                  }}
                  className="cursor-pointer outline-none"
                >
                  {isSelected && (
                    <circle
                      cx={x}
                      cy={y}
                      r={20}
                      fill={activeTrack.color}
                      fillOpacity={0.2}
                      stroke={activeTrack.color}
                      strokeWidth={1.6}
                    />
                  )}
                  <circle
                    cx={x}
                    cy={y}
                    r={isSelected ? 12 : 9.5}
                    fill={isSelected ? activeTrack.color : '#ffffff'}
                    stroke={activeTrack.color}
                    strokeWidth={3}
                  />
                  <text
                    x={x}
                    y={y + 3.5}
                    textAnchor="middle"
                    className={`text-[10px] font-bold pointer-events-none ${
                      isSelected ? 'fill-white' : 'fill-slate-700'
                    }`}
                  >
                    {idx + 1}
                  </text>
                  {/* 年份标牌 */}
                  <text
                    x={x}
                    y={y - 22}
                    textAnchor="middle"
                    className="fill-slate-400 dark:fill-slate-500 text-[10.5px] font-mono font-semibold"
                  >
                    {ms.year}
                  </text>
                  {/* 里程碑名称 */}
                  <text
                    x={x}
                    y={y + 32}
                    textAnchor="middle"
                    className={`text-[11.5px] font-semibold ${
                      isSelected
                        ? 'fill-slate-900 dark:fill-white'
                        : 'fill-slate-600 dark:fill-slate-300'
                    }`}
                  >
                    {ms.title.length > 22 ? `${ms.title.slice(0, 20)}…` : ms.title}
                  </text>
                  {docsCount > 0 && (
                    <text
                      x={x}
                      y={y + 46}
                      textAnchor="middle"
                      fill={activeTrack.color}
                      className="text-[9.5px] font-medium"
                    >
                      {docsCount} 篇站内精读
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>

        {/* 移动端 & 快速点选里程碑时间条 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 mt-3">
          {activeTrack.milestones.map((ms, idx) => {
            const isSelected = ms.id === activeMilestone.id;
            const docs = milestoneLinks[ms.id] || [];
            return (
              <button
                key={`card-${ms.id}`}
                type="button"
                onClick={() => onSelectMilestone(activeTrack.id, ms.id)}
                className={`text-left p-3 rounded-xl border transition-all ${
                  isSelected
                    ? 'border-primary-500 bg-primary-50/60 dark:bg-primary-950/30 shadow-sm'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/40 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px] mb-1">
                  <span className="font-mono font-semibold text-slate-500 dark:text-slate-400">
                    #{idx + 1} · {ms.year}
                  </span>
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] font-semibold"
                    style={{
                      backgroundColor: `${activeTrack.color}1a`,
                      color: activeTrack.color,
                    }}
                  >
                    {ms.keyMetric}
                  </span>
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                  {ms.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-1">
                  {ms.subtitle}
                </div>
                {docs.length > 0 && (
                  <div className="mt-2 text-[11px] text-primary-600 dark:text-primary-400 font-medium">
                    关联 {docs.length} 篇站内精读 →
                  </div>
                )}
              </button>
            );
          })}
        </div>

        {/* 选中里程碑深度解析与站内长文直达面板 */}
        <div className="mt-5 pt-5 border-t border-slate-200/80 dark:border-slate-800 grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                {activeMilestone.year}
              </span>
              <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                {activeMilestone.title}
              </h3>
              <span
                className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                style={{
                  backgroundColor: `${activeTrack.color}1a`,
                  color: activeTrack.color,
                }}
              >
                {activeMilestone.keyMetric}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-900/50 p-3">
                <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 mb-1">
                  攻克的上一代瓶颈
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {activeMilestone.bottleneckSolved}
                </p>
              </div>
              <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-900/50 p-3">
                <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 mb-1">
                  核心范式突破
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                  {activeMilestone.breakthrough}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {activeMilestone.relatedBlipId && (
                <button
                  type="button"
                  onClick={() => onLocateBlipInRadar(activeMilestone.relatedBlipId!)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 text-white dark:bg-white dark:text-slate-900 hover:opacity-90 transition-opacity"
                >
                  <RadarIcon className="w-3.5 h-3.5" />
                  在雷达中定位该技术点
                </button>
              )}
              <button
                type="button"
                onClick={() => onAskPoroMilestone(activeTrack, activeMilestone)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-primary-200 dark:border-primary-800 bg-primary-50/70 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-900/50 transition-colors"
              >
                <Bot className="w-3.5 h-3.5" />
                让小魄罗精讲此节点
              </button>
            </div>
          </div>

          {/* 站内对应精读长文直达 */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 text-primary-500" />
                站内对应精读长文直达
              </span>
              <Link
                to={`/search?q=${encodeURIComponent(activeMilestone.searchQuery)}`}
                className="text-[11px] text-primary-600 dark:text-primary-400 hover:underline inline-flex items-center gap-0.5"
              >
                全站检索
                <ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            {linkedDocs.length > 0 ? (
              <div className="space-y-2">
                {linkedDocs.map((doc) => (
                  <Link
                    key={`${doc.kind}-${doc.id}`}
                    to={doc.url}
                    className="block rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900/80 p-2.5 hover:border-primary-400 dark:hover:border-primary-600 transition-colors group"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10.5px] mb-1">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium">
                        {doc.badge}
                      </span>
                      {doc.review_score != null && (
                        <span className="font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                          审稿 {doc.review_score} 分
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-medium text-slate-800 dark:text-slate-100 group-hover:text-primary-600 dark:group-hover:text-primary-400 leading-snug">
                      {doc.title}
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-3 text-xs text-slate-500 dark:text-slate-400">
                点击右上角「全站检索」立即按关键词 <span className="font-mono">{activeMilestone.searchQuery}</span> 检索相关长文与论文精读。
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 全景 5 条范式演进速览表（便于跨脉络横览） */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
        {EVOLUTION_TRACKS.map((track) => {
          const isCurrent = track.id === activeTrack.id;
          return (
            <button
              key={`overview-${track.id}`}
              type="button"
              onClick={() => onSelectTrack(track.id)}
              className={`text-left rounded-2xl border p-4 transition-all ${
                isCurrent
                  ? 'border-primary-400 dark:border-primary-600 bg-primary-50/40 dark:bg-primary-950/20'
                  : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: track.color }}
                  />
                  {track.title}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              </div>
              <div className="flex flex-wrap items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300">
                {track.milestones.map((m, i) => (
                  <React.Fragment key={m.id}>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/90 font-medium">
                      {m.title.split(' ')[0]}
                    </span>
                    {i < track.milestones.length - 1 && (
                      <span className="text-slate-400">→</span>
                    )}
                  </React.Fragment>
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

// ============================================================================
// 4. 主页面：2026 AI 技术雷达与范式演进编年史（/radar）
// ============================================================================

const TechRadar: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();

  // 从 URL 初始化视图、象限、环级与选中技术点
  const initialView: RadarViewMode = searchParams.get('view') === 'river' ? 'river' : 'radar';
  const rawQuad = searchParams.get('quadrant');
  const initialQuadrant: RadarQuadrantId | 'all' = isRadarQuadrantId(rawQuad) ? rawQuad : 'all';
  const rawRing = searchParams.get('ring');
  const initialRing: RadarRingId | 'all' = isRadarRingId(rawRing) ? rawRing : 'all';
  const rawBlip = searchParams.get('blip');
  const initialBlipId =
    RADAR_BLIPS.find((b) => b.id === rawBlip)?.id || 'gqa-mla';
  const rawTrack = searchParams.get('track');
  const initialTrack =
    EVOLUTION_TRACKS.find((t) => t.id === rawTrack) || EVOLUTION_TRACKS[0];

  const [viewMode, setViewMode] = useState<RadarViewMode>(initialView);
  const [focusedQuadrant, setFocusedQuadrant] = useState<RadarQuadrantId | 'all'>(initialQuadrant);
  const [selectedRing, setSelectedRing] = useState<RadarRingId | 'all'>(initialRing);
  const [searchQuery, setSearchQuery] = useState<string>(searchParams.get('q') || '');
  const [selectedBlipId, setSelectedBlipId] = useState<string>(initialBlipId);
  const [hoveredBlipId, setHoveredBlipId] = useState<string | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string>(initialTrack.id);
  const [selectedMilestoneId, setSelectedMilestoneId] = useState<string>(
    initialTrack.milestones[initialTrack.milestones.length - 1].id,
  );
  const [copiedShare, setCopiedShare] = useState(false);

  const [overview, setOverview] = useState<RadarOverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const prev = document.title;
    document.title = 'AI 技术雷达与演进史 · DevLog';
    return () => {
      document.title = prev;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    api
      .get<RadarOverviewPayload>('/radar/overview')
      .then((res) => {
        if (!active) return;
        setOverview(res.data || null);
      })
      .catch(() => {
        if (!active) return;
        setLoadError('实时站内数据暂不可用，当前展示 2026 技术雷达基准快照。');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  // 合并静态工程裁决 + 站内实证计数与直达链接
  const mergedBlips = useMemo(
    () => mergeBlipsWithLive(RADAR_BLIPS, overview),
    [overview],
  );

  const matchedBlips = useMemo(
    () =>
      mergedBlips.filter((b) =>
        matchesBlipFilter(b, {
          quadrant: focusedQuadrant,
          ring: selectedRing,
          query: searchQuery,
        }),
      ),
    [mergedBlips, focusedQuadrant, selectedRing, searchQuery],
  );

  const matchedIds = useMemo(
    () => new Set(matchedBlips.map((b) => b.id)),
    [matchedBlips],
  );

  const selectedBlip = useMemo(
    () => mergedBlips.find((b) => b.id === selectedBlipId) || mergedBlips[0],
    [mergedBlips, selectedBlipId],
  );

  const selectedComparePresetId = useMemo(
    () => resolveRadarBlipComparePreset(selectedBlip),
    [selectedBlip],
  );

  const selectedComparePreset = useMemo(
    () => (selectedComparePresetId ? getComparePreset(selectedComparePresetId) : null),
    [selectedComparePresetId],
  );

  const syncUrlParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(searchParams);
      for (const [k, v] of Object.entries(patch)) {
        if (!v || v === 'all') next.delete(k);
        else next.set(k, v);
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleSwitchView = useCallback(
    (mode: RadarViewMode) => {
      setViewMode(mode);
      syncUrlParams({ view: mode === 'radar' ? null : mode });
    },
    [syncUrlParams],
  );

  const handleSelectBlip = useCallback(
    (blipId: string) => {
      setSelectedBlipId(blipId);
      syncUrlParams({ blip: blipId });
    },
    [syncUrlParams],
  );

  const handleFocusQuadrant = useCallback(
    (q: RadarQuadrantId | 'all') => {
      setFocusedQuadrant(q);
      syncUrlParams({ quadrant: q === 'all' ? null : q });
    },
    [syncUrlParams],
  );

  const handleSelectRing = useCallback(
    (r: RadarRingId | 'all') => {
      setSelectedRing(r);
      syncUrlParams({ ring: r === 'all' ? null : r });
    },
    [syncUrlParams],
  );

  const handleSelectTrack = useCallback(
    (trackId: string) => {
      const track = EVOLUTION_TRACKS.find((t) => t.id === trackId) || EVOLUTION_TRACKS[0];
      setSelectedTrackId(track.id);
      setSelectedMilestoneId(track.milestones[track.milestones.length - 1].id);
      syncUrlParams({ view: 'river', track: track.id });
    },
    [syncUrlParams],
  );

  const handleSelectMilestone = useCallback(
    (trackId: string, milestoneId: string) => {
      setSelectedTrackId(trackId);
      setSelectedMilestoneId(milestoneId);
    },
    [],
  );

  const handleLocateBlipInRadar = useCallback(
    (blipId: string) => {
      const target = RADAR_BLIPS.find((b) => b.id === blipId);
      if (!target) return;
      setViewMode('radar');
      setFocusedQuadrant(target.quadrant);
      setSelectedRing('all');
      setSearchQuery('');
      setSelectedBlipId(target.id);
      syncUrlParams({ view: null, quadrant: target.quadrant, ring: null, blip: target.id });
    },
    [syncUrlParams],
  );

  const handleAskPoroBlip = useCallback(
    (blip: RadarBlipMerged) => {
      const question = buildBlipPoroPrompt(blip);
      window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
      showToast(`已唤醒小魄罗分析「${blip.shortName}」落地建议`, 'success');
    },
    [showToast],
  );

  const handleAskPoroMilestone = useCallback(
    (track: EvolutionTrack, milestone: EvolutionMilestone) => {
      const question = buildMilestonePoroPrompt(track, milestone);
      window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
      showToast(`已唤醒小魄罗精讲「${milestone.title}」`, 'success');
    },
    [showToast],
  );

  const handleShareDeepLink = useCallback(async () => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const url =
      viewMode === 'river'
        ? `${origin}/radar?view=river&track=${encodeURIComponent(selectedTrackId)}`
        : `${origin}/radar?blip=${encodeURIComponent(selectedBlip.id)}${
            focusedQuadrant !== 'all' ? `&quadrant=${focusedQuadrant}` : ''
          }`;
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedShare(true);
      showToast('已复制当前雷达深链', 'success');
      window.setTimeout(() => setCopiedShare(false), 1800);
    }
  }, [viewMode, selectedTrackId, selectedBlip.id, focusedQuadrant, showToast]);

  const totalArticles = overview?.summary?.total_articles ?? 0;
  const totalHotspots = overview?.summary?.total_hotspots ?? 0;
  const recent30dTotal = overview?.summary?.recent_30d_total ?? 0;
  const avgReviewScore = overview?.summary?.avg_review_score ?? null;

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-slate-950 pb-16 overflow-x-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 space-y-6">
        {/* 顶部科技旗舰 Hero */}
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-5 sm:p-6 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-2 max-w-3xl">
              <div className="inline-flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-primary-50 text-primary-700 dark:bg-primary-950/60 dark:text-primary-300 border border-primary-200/70 dark:border-primary-800/70">
                  <Compass className="w-3.5 h-3.5" />
                  2026 Engineering Radar
                </span>
                <span className="text-slate-400 dark:text-slate-500">
                  ThoughtWorks 级四象限 × 四环极坐标选型图谱 · 站内实证驱动
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                2026 AI 技术雷达与范式演进编年史
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                覆盖 <strong className="text-slate-800 dark:text-slate-200">{RADAR_BLIPS.length}</strong> 个核心工程技术点与{' '}
                <strong className="text-slate-800 dark:text-slate-200">{EVOLUTION_TRACKS.length}</strong> 条算法演进脉络，实时关联站内原创长文与高分论文精读，拒绝盲目追新，直给工程选型裁决。
              </p>
            </div>

            {/* 视图切换器 + 深链分享 */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div
                role="tablist"
                aria-label="技术雷达视图切换"
                className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-800/90 border border-slate-200/70 dark:border-slate-700/70"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'radar'}
                  data-radar-view-tab="radar"
                  onClick={() => handleSwitchView('radar')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    viewMode === 'radar'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <RadarIcon className="w-3.5 h-3.5 text-primary-500" />
                  四象限极坐标雷达
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === 'river'}
                  data-radar-view-tab="river"
                  onClick={() => handleSwitchView('river')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    viewMode === 'river'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <GitBranch className="w-3.5 h-3.5 text-emerald-500" />
                  范式演进编年史
                </button>
              </div>

              <button
                type="button"
                onClick={handleShareDeepLink}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                {copiedShare ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Share2 className="w-3.5 h-3.5" />
                )}
                分享视图
              </button>
            </div>
          </div>

          {/* 实证 KPI 指标条 */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5 pt-4 border-t border-slate-200/70 dark:border-slate-800">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">雷达技术点 / 环级</div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                  {RADAR_BLIPS.length}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  4 象限 · 4 环
                </span>
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">站内原创实证</div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                  {loading && !overview ? '—' : formatCompactNumber(totalArticles)}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">篇深度长文</span>
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">前沿论文精读库</div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-lg font-bold font-mono text-slate-900 dark:text-white">
                  {loading && !overview ? '—' : formatCompactNumber(totalHotspots)}
                </span>
                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  {avgReviewScore != null ? `均分 ${avgReviewScore}` : '持续入库'}
                </span>
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">近 30 日研究动量</div>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <span className="text-lg font-bold font-mono text-primary-600 dark:text-primary-400">
                  {loading && !overview ? '—' : `+${formatCompactNumber(recent30dTotal)}`}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">篇新增洞察</span>
              </div>
            </div>
          </div>

          {loadError && (
            <div className="mt-3 text-xs text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/60 rounded-lg px-3 py-2">
              {loadError}
            </div>
          )}
        </section>

        {/* ============================================================ */}
        {/* 视图 A：四象限 × 四环极坐标交互式技术雷达                      */}
        {/* ============================================================ */}
        {viewMode === 'radar' ? (
          <div className="space-y-6">
            {/* 象限聚焦 + 环级过滤 + 关键词高亮控制条 */}
            <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 space-y-3">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                {/* 象限放大聚焦 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 mr-1 inline-flex items-center gap-1">
                    <Maximize2 className="w-3 h-3" />
                    象限聚焦
                  </span>
                  <button
                    type="button"
                    onClick={() => handleFocusQuadrant('all')}
                    className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                      focusedQuadrant === 'all'
                        ? 'border-slate-900 dark:border-white bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    全部四象限
                  </button>
                  {RADAR_QUADRANTS.map((q) => {
                    const active = focusedQuadrant === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        data-quadrant-btn={q.id}
                        onClick={() => handleFocusQuadrant(active ? 'all' : q.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-all ${
                          active
                            ? 'text-white border-transparent shadow-sm'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                        style={active ? { backgroundColor: q.color } : undefined}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: active ? '#ffffff' : q.color }}
                        />
                        {q.shortTitle}
                      </button>
                    );
                  })}
                </div>

                {/* 关键词实时搜索高亮 */}
                <div className="relative w-full lg:w-64 shrink-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="搜索技术点（如 Muon / MLA / GRPO）"
                    aria-label="搜索雷达技术点"
                    className="w-full pl-8 pr-8 py-1.5 rounded-xl text-xs bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="清空搜索"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* 环级过滤条 */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500 mr-1 inline-flex items-center gap-1">
                    <Filter className="w-3 h-3" />
                    环级筛选
                  </span>
                  <button
                    type="button"
                    onClick={() => handleSelectRing('all')}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                      selectedRing === 'all'
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    全部 ({RADAR_BLIPS.length})
                  </button>
                  {RADAR_RINGS.map((ring) => {
                    const active = selectedRing === ring.id;
                    const cnt = RADAR_BLIPS.filter((b) => b.ring === ring.id).length;
                    return (
                      <button
                        key={ring.id}
                        type="button"
                        data-ring-btn={ring.id}
                        onClick={() => handleSelectRing(active ? 'all' : ring.id)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-all ${
                          active
                            ? ring.badgeClass
                            : 'border-transparent bg-slate-100/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: ring.color }}
                        />
                        {ring.label}
                        <span className="opacity-70">({cnt})</span>
                      </button>
                    );
                  })}
                </div>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                  当前高亮 {matchedBlips.length} / {RADAR_BLIPS.length}
                </span>
              </div>
            </section>

            {/* 核心 12 栏双区：左 7 栏极坐标雷达 + 右 5 栏「工程选型裁决卡」 */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-7 space-y-5 min-w-0">
                <PolarRadarSvg
                  blips={mergedBlips}
                  matchedIds={matchedIds}
                  selectedBlipId={selectedBlip.id}
                  hoveredBlipId={hoveredBlipId}
                  focusedQuadrant={focusedQuadrant}
                  onSelectBlip={handleSelectBlip}
                  onHoverBlip={setHoveredBlipId}
                  onFocusQuadrant={handleFocusQuadrant}
                />

                {/* 按月研究热度折线图 */}
                <MonthlyTrendChart trends={overview?.monthly_trends || []} />
              </div>

              {/* 右侧 Sticky「工程选型裁决卡」 */}
              <aside
                data-verdict-card="1"
                className="lg:col-span-5 lg:sticky lg:top-20 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/85 p-5 shadow-sm space-y-4 min-w-0"
              >
                {/* 头部编号、名称与双徽章 */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className="inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold text-white"
                        style={{ backgroundColor: QUADRANT_MAP[selectedBlip.quadrant].color }}
                      >
                        {selectedBlip.index}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                          RING_MAP[selectedBlip.ring].badgeClass
                        }`}
                      >
                        {RING_MAP[selectedBlip.ring].label}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {BLIP_STATUS_LABEL[selectedBlip.status]}
                      </span>
                    </div>
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {QUADRANT_MAP[selectedBlip.quadrant].title}
                    </span>
                  </div>

                  <h2 className="text-xl font-bold text-slate-900 dark:text-white leading-snug">
                    {selectedBlip.name}
                  </h2>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {selectedBlip.oneLiner}
                  </p>

                  {/* 标签组 */}
                  <div className="flex flex-wrap gap-1.5">
                    {selectedBlip.tags.map((tag) => (
                      <span
                        key={tag}
                        className="px-2 py-0.5 rounded-md text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>

                {/* 站内实证实时指标 */}
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5 text-center">
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">站内关联</div>
                    <div className="text-sm font-bold font-mono text-slate-900 dark:text-white mt-0.5">
                      {selectedBlip.live.total_evidence_count} 篇
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5 text-center">
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">近 30 日动量</div>
                    <div className="text-sm font-bold font-mono text-primary-600 dark:text-primary-400 mt-0.5 flex items-center justify-center gap-0.5">
                      {selectedBlip.live.recent_30d_count > 0 && (
                        <Flame className="w-3.5 h-3.5 text-amber-500" />
                      )}
                      +{selectedBlip.live.recent_30d_count}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-2.5 text-center">
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">平均审稿分</div>
                    <div className="text-sm font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                      {selectedBlip.live.avg_review_score != null
                        ? `${selectedBlip.live.avg_review_score}`
                        : '—'}
                    </div>
                  </div>
                </div>

                {/* 核心收益 vs 落地隐性成本 */}
                <div className="space-y-2.5">
                  <div className="rounded-xl border border-emerald-200/70 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 p-3">
                    <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1 mb-1">
                      <Zap className="w-3.5 h-3.5" />
                      核心收益（Engineering Gain）
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {selectedBlip.coreGain}
                    </p>
                  </div>

                  <div className="rounded-xl border border-rose-200/70 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/25 p-3">
                    <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1 mb-1">
                      <ShieldAlert className="w-3.5 h-3.5" />
                      落地隐性成本与风险（Hidden Cost）
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {selectedBlip.hiddenCost}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/80 dark:bg-slate-800/50 p-3">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1 mb-1">
                      <Award className="w-3.5 h-3.5 text-primary-500" />
                      工程选型裁决
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed font-medium">
                      {selectedBlip.verdict}
                    </p>
                  </div>
                </div>

                {/* 站内关联原创与高分论文精读直达 */}
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-primary-500" />
                      站内关联原创 & 高分论文精读
                    </span>
                    <Link
                      to={`/search?q=${encodeURIComponent(selectedBlip.searchQuery)}`}
                      className="text-[11px] text-primary-600 dark:text-primary-400 hover:underline inline-flex items-center gap-0.5"
                    >
                      搜索全部
                      <ExternalLink className="w-3 h-3" />
                    </Link>
                  </div>

                  {selectedBlip.live.top_articles.length === 0 &&
                  selectedBlip.live.top_hotspots.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-700 p-3 text-xs text-slate-500 dark:text-slate-400">
                      当前过滤下暂无直接命中条目，可通过上方「搜索全部」或下方小魄罗检索全站语料。
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
                      {selectedBlip.live.top_articles.map((art) => (
                        <Link
                          key={`art-${art.id}`}
                          to={art.url}
                          className="flex items-start justify-between gap-2 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-2.5 py-2 hover:border-primary-400 dark:hover:border-primary-600 transition-colors group"
                        >
                          <div className="min-w-0">
                            <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-primary-50 text-primary-700 dark:bg-primary-950/60 dark:text-primary-300 mr-1.5">
                              原创
                            </span>
                            <span className="text-xs font-medium text-slate-800 dark:text-slate-200 group-hover:text-primary-600 dark:group-hover:text-primary-400">
                              {art.title}
                            </span>
                          </div>
                          <span className="text-[10.5px] font-mono text-slate-400 shrink-0">
                            {formatCompactNumber(art.view_count)} 阅
                          </span>
                        </Link>
                      ))}

                      {selectedBlip.live.top_hotspots.map((hot) => (
                        <Link
                          key={`hot-${hot.id}`}
                          to={hot.url}
                          className="flex items-start justify-between gap-2 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900/60 px-2.5 py-2 hover:border-emerald-400 dark:hover:border-emerald-600 transition-colors group"
                        >
                          <div className="min-w-0">
                            <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 mr-1.5">
                              {hot.series_title ? '专栏' : '精读'}
                            </span>
                            <span className="text-xs font-medium text-slate-800 dark:text-slate-200 group-hover:text-emerald-600 dark:group-hover:text-emerald-400">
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

                {/* 联动操作按钮组：/compare + /lab + poro-ask */}
                <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    {selectedComparePresetId && selectedComparePreset ? (
                      <Link
                        to={`/compare?preset=${selectedComparePresetId}`}
                        data-radar-compare-link="1"
                        title={`前往 /compare 对决：${selectedComparePreset.title}`}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 hover:border-primary-400 dark:hover:border-primary-500 transition-colors truncate"
                      >
                        <Scale className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                        <span className="truncate">对决：{selectedComparePreset.shortTitle}</span>
                      </Link>
                    ) : (
                      <Link
                        to="/compare"
                        data-radar-compare-link="1"
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 hover:border-primary-400 transition-colors"
                      >
                        <Scale className="w-3.5 h-3.5 text-primary-500" />
                        进入横向对决
                      </Link>
                    )}

                    {selectedBlip.labPresetId ? (
                      <Link
                        to={`/lab?preset=${selectedBlip.labPresetId}`}
                        data-radar-lab-link="1"
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 hover:border-emerald-400 dark:hover:border-emerald-500 transition-colors"
                      >
                        <FlaskConical className="w-3.5 h-3.5 text-emerald-500" />
                        去 /lab 实测
                      </Link>
                    ) : (
                      <Link
                        to="/lab"
                        data-radar-lab-link="1"
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 hover:border-emerald-400 transition-colors"
                      >
                        <FlaskConical className="w-3.5 h-3.5 text-emerald-500" />
                        进入算法实验室
                      </Link>
                    )}
                  </div>

                  <button
                    type="button"
                    data-radar-poro-ask="1"
                    onClick={() => handleAskPoroBlip(selectedBlip)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 transition-colors shadow-sm"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-400 dark:text-primary-600" />
                    问小魄罗「{selectedBlip.shortName}」落地选型建议
                  </button>
                </div>
              </aside>
            </div>

            {/* 四象限完整目录索引（390px 移动端友好，点击直切裁决卡） */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Layers className="w-4 h-4 text-primary-500" />
                  四象限技术目录速查（{matchedBlips.length} 项）
                </h2>
                <button
                  type="button"
                  onClick={() => handleSwitchView('river')}
                  className="text-xs font-medium text-primary-600 dark:text-primary-400 hover:underline inline-flex items-center gap-1"
                >
                  查看 5 大范式演进编年史
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
                {RADAR_QUADRANTS.map((q) => {
                  const qBlips = matchedBlips.filter((b) => b.quadrant === q.id);
                  const qStat = overview?.summary?.quadrant_stats?.[q.id];
                  return (
                    <div
                      key={`dir-${q.id}`}
                      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-4 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800">
                        <div>
                          <button
                            type="button"
                            onClick={() => handleFocusQuadrant(focusedQuadrant === q.id ? 'all' : q.id)}
                            className="text-sm font-bold text-slate-900 dark:text-white hover:underline flex items-center gap-1.5"
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: q.color }}
                            />
                            {q.title}
                          </button>
                          <div className="text-[10.5px] text-slate-400 dark:text-slate-500 mt-0.5">
                            {qStat ? `${qStat.doc_count} 篇站内实证` : q.english}
                          </div>
                        </div>
                        <span className="text-[11px] font-mono text-slate-400">
                          {qBlips.length}
                        </span>
                      </div>

                      {qBlips.length === 0 ? (
                        <p className="text-xs text-slate-400 py-2">当前筛选条件下无匹配项</p>
                      ) : (
                        <ul className="space-y-1">
                          {qBlips.map((b) => {
                            const isSelected = b.id === selectedBlip.id;
                            return (
                              <li key={`item-${b.id}`}>
                                <button
                                  type="button"
                                  onClick={() => handleSelectBlip(b.id)}
                                  onMouseEnter={() => setHoveredBlipId(b.id)}
                                  onMouseLeave={() => setHoveredBlipId(null)}
                                  className={`w-full text-left flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors ${
                                    isSelected
                                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-semibold'
                                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/80'
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <span className="font-mono text-[10.5px] opacity-70 w-5 shrink-0">
                                      {String(b.index).padStart(2, '0')}
                                    </span>
                                    <span className="truncate">{b.shortName}</span>
                                  </span>
                                  <span
                                    className={`text-[9.5px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                                      isSelected
                                        ? 'bg-white/20 text-white dark:bg-slate-900/15 dark:text-slate-900'
                                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    {RING_MAP[b.ring].code}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        ) : (
          /* ============================================================ */
          /* 视图 B：AI 核心范式演进编年史（Paradigm Evolution River）      */
          /* ============================================================ */
          <ParadigmRiverView
            selectedTrackId={selectedTrackId}
            selectedMilestoneId={selectedMilestoneId}
            milestoneLinks={overview?.milestone_links || {}}
            onSelectTrack={handleSelectTrack}
            onSelectMilestone={handleSelectMilestone}
            onLocateBlipInRadar={handleLocateBlipInRadar}
            onAskPoroMilestone={handleAskPoroMilestone}
          />
        )}

        {/* 底部方法论说明条 */}
        <footer className="rounded-2xl border border-slate-200/70 dark:border-slate-800/80 bg-white/70 dark:bg-slate-900/50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-primary-500" />
            评级口径：ADOPT 主力采纳 · TRIAL 工程试水 · ASSESS 前沿跟进 · HOLD 谨慎避坑（结合站内原创与论文精读实证持续滚动更新）
          </span>
          {overview?.generated_at && (
            <span className="font-mono">
              数据快照：{overview.generated_at.slice(0, 10)}
            </span>
          )}
        </footer>
      </div>
    </div>
  );
};

export default TechRadar;
