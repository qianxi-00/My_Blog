import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Camera,
  Check,
  ClipboardList,
  Code2,
  Copy,
  Cpu,
  Download,
  FlaskConical,
  FolderOpen,
  Gauge,
  GitBranch,
  Grid3X3,
  Layers,
  Link2,
  Play,
  RotateCcw,
  Save,
  Scale,
  Search,
  Share2,
  ShieldCheck,
  Sliders,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useToast } from '../components/Toast';
import {
  AnimatedCopyButton,
  EASE_EDITORIAL,
  RollingNumber,
  SPRING_BOUNCE,
  SpotlightCard,
  animateNumericValue,
  evalEditorialEase,
  useMotion,
} from '../components/motion';
import { copyToClipboard } from '../utils/helpers';
import {
  ActiveExecutionHandle,
  LabLanguage,
  PyodideRuntimeState,
  PyodideSandboxController,
  SandboxExecutionResult,
  decodeCodeFromUrl,
  normalizeLabLanguage,
  readStoredLabSnippet,
  runJavaScriptInWorker,
} from '../utils/codeSandboxWorker';
import {
  LabSnippet,
  VAULT_MAX_ITEMS,
  buildLabShareLink,
  decodeSharePayload,
  deleteLabSnippet,
  downloadVaultJsonFile,
  formatVaultTimestamp,
  importVaultBundle,
  loadLabSnippets,
  parseTagsInput,
  saveLabSnippet,
  serializeVaultBundle,
  touchLabSnippet,
} from '../utils/personalSnippets';
import {
  ALL_LAB_PRESETS,
  DEFAULT_SAG2_DOCS,
  GPU_PRESETS,
  GridCellType,
  LLM_MODEL_PRESETS,
  LORA_RANK_OPTIONS,
  LabExportSnapshot,
  LabPresetId,
  LoraRankOption,
  PLAYGROUND_STARTERS,
  Sag2CorpusDoc,
  WeightPrecision,
  buildCompositeLabExportSvg,
  computeLlmInferenceMetrics,
  createDefaultGridWorld,
  formatLabMarkdownSummary,
  isLabPresetId,
  resolveLlmModelPreset,
  simulateAlignmentBoundary,
  simulateChunkedPrefill,
  simulateFlashAttention,
  simulateGridWorldRL,
  simulateGrpoVsPpo,
  simulateLoraSvdMemory,
  simulateMuonVsAdamW,
  simulateSag2Bm25,
  simulateSpeculativeDecoding,
  simulateTransformerNormFlow,
} from '../utils/labPresets';

interface LabPanelSnapshotProps {
  snapshotRef: React.MutableRefObject<LabExportSnapshot | null>;
}

// ============================================================================
// 共享轻量控件（滑块、指标卡、通用 SVG 折线图）
// ============================================================================

interface SliderControlProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue?: string;
  hint?: string;
  onChange: (value: number) => void;
}

const SliderControl: React.FC<SliderControlProps> = ({
  label,
  value,
  min,
  max,
  step,
  displayValue,
  hint,
  onChange,
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between gap-2 text-xs">
      <span className="font-medium text-slate-700 dark:text-slate-300 truncate">{label}</span>
      <span className="font-mono font-semibold text-primary-600 dark:text-primary-400 tabular-nums shrink-0">
        {displayValue ?? value}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-label={label}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full h-1.5 bg-slate-200 dark:bg-slate-800 rounded-lg appearance-none cursor-pointer accent-primary-500"
    />
    {hint && <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">{hint}</p>}
  </div>
);

interface MetricTileProps {
  label: string;
  value: string;
  sub?: string;
  tone?: 'default' | 'sky' | 'emerald' | 'amber' | 'rose' | 'violet';
}

const TONE_CLASS: Record<NonNullable<MetricTileProps['tone']>, string> = {
  default: 'text-slate-900 dark:text-white',
  sky: 'text-sky-600 dark:text-sky-400',
  emerald: 'text-emerald-600 dark:text-emerald-400',
  amber: 'text-amber-600 dark:text-amber-400',
  rose: 'text-rose-600 dark:text-rose-400',
  violet: 'text-violet-600 dark:text-violet-400',
};

function parseSingleNumericReadout(
  raw: string,
): { prefix: string; num: number; suffix: string; decimals: number } | null {
  const match = raw.match(/^([^0-9.-]*)(-?\d+(?:\.\d+)?)([^0-9]*)$/);
  if (!match) return null;
  const [, prefix, numStr, suffix] = match;
  if (suffix.includes('/') || prefix.includes('/')) return null;
  const num = Number(numStr);
  if (!Number.isFinite(num)) return null;
  const dotIdx = numStr.indexOf('.');
  const decimals = dotIdx >= 0 ? numStr.length - dotIdx - 1 : 0;
  return { prefix, num, suffix, decimals };
}

const MetricTile: React.FC<MetricTileProps> = ({ label, value, sub, tone = 'default' }) => {
  const parsed = parseSingleNumericReadout(value);
  return (
    <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 min-w-0">
      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">{label}</div>
      <div className={`mt-1 text-lg font-bold font-mono tabular-nums tracking-tight truncate ${TONE_CLASS[tone]}`}>
        {parsed ? (
          <RollingNumber
            value={parsed.num}
            prefix={parsed.prefix || undefined}
            suffix={parsed.suffix || undefined}
            format={
              parsed.decimals > 0
                ? {
                    minimumFractionDigits: parsed.decimals,
                    maximumFractionDigits: parsed.decimals,
                    useGrouping: false,
                  }
                : { useGrouping: false }
            }
          />
        ) : (
          value
        )}
      </div>
      {sub && <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">{sub}</div>}
    </SpotlightCard>
  );
};

interface LineSeriesSpec {
  label: string;
  color: string;
  values: number[];
  dashed?: boolean;
}

const MiniLineChart: React.FC<{
  title: string;
  yUnit?: string;
  series: LineSeriesSpec[];
  thresholdY?: number;
  thresholdLabel?: string;
  height?: number;
  xStartLabel?: string;
  xEndLabel?: string;
}> = ({ title, yUnit = '', series, thresholdY, thresholdLabel, height = 180, xStartLabel, xEndLabel }) => {
  const width = 520;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const allVals = series.flatMap((s) => s.values);
  if (thresholdY !== undefined) allVals.push(thresholdY);
  const maxVal = Math.max(1e-6, ...allVals);
  const minVal = Math.min(0, ...allVals);
  const span = Math.max(1e-6, maxVal - minVal);
  const count = Math.max(2, ...series.map((s) => s.values.length));

  const mapX = (i: number) => padL + (i / (count - 1)) * plotW;
  const mapY = (v: number) => padT + plotH - ((v - minVal) / span) * plotH;

  return (
    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">{title}</span>
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          {series.map((s) => (
            <span key={s.label} className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-0.5 rounded-full inline-block"
                style={{ backgroundColor: s.color }}
              />
              {s.label}
            </span>
          ))}
        </div>
      </div>
      <svg
        data-lab-chart="1"
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label={title}
      >
        {[0, 0.5, 1].map((t) => {
          const y = padT + plotH * (1 - t);
          const v = minVal + span * t;
          return (
            <g key={t}>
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
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
              >
                {v >= 100 ? Math.round(v) : v.toFixed(1)}
                {yUnit}
              </text>
            </g>
          );
        })}

        {thresholdY !== undefined && (
          <g>
            <line
              x1={padL}
              y1={mapY(thresholdY)}
              x2={width - padR}
              y2={mapY(thresholdY)}
              stroke="#f43f5e"
              strokeWidth="1.2"
              strokeDasharray="5 4"
            />
            {thresholdLabel && (
              <text
                x={width - padR}
                y={mapY(thresholdY) - 4}
                textAnchor="end"
                className="fill-rose-500 text-[10px] font-mono"
              >
                {thresholdLabel}
              </text>
            )}
          </g>
        )}

        {series.map((s) => {
          const d = s.values
            .map((v, i) => `${i === 0 ? 'M' : 'L'}${mapX(i).toFixed(1)},${mapY(v).toFixed(1)}`)
            .join(' ');
          return (
            <path
              key={s.label}
              d={d}
              fill="none"
              stroke={s.color}
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={s.dashed ? '5 4' : undefined}
            />
          );
        })}

        <text x={padL} y={height - 6} className="fill-slate-400 text-[10px] font-mono">
          {xStartLabel ?? 'Step 1'}
        </text>
        <text x={width - padR} y={height - 6} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
          {xEndLabel ?? `Step ${count}`}
        </text>
      </svg>
    </div>
  );
};

// ============================================================================
// 实验 1：Muon Newton-Schulz vs AdamW
// ============================================================================
const MuonLabPanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [lr, setLr] = useState(0.14);
  const [momentum, setMomentum] = useState(0.9);
  const [nsSteps, setNsSteps] = useState(5);
  const [conditionNumber, setConditionNumber] = useState(32);
  const [steps, setSteps] = useState(45);

  const result = useMemo(
    () => simulateMuonVsAdamW({ lr, momentum, nsSteps, conditionNumber, steps }),
    [lr, momentum, nsSteps, conditionNumber, steps],
  );

  useEffect(() => {
    const endRatio = result.nsSpectrum[result.nsSpectrum.length - 1]?.ratio ?? 1;
    snapshotRef.current = {
      presetId: 'muon-vs-adamw',
      title: 'Muon Newton-Schulz 正交化 vs AdamW 优化器轨迹对比',
      badge: '优化动力学',
      params: [
        { label: '学习率 η', value: lr.toFixed(2) },
        { label: '动量 β', value: momentum.toFixed(2) },
        { label: 'NS 步数 K', value: `${nsSteps}` },
        { label: '条件数 κ', value: `${conditionNumber}` },
        { label: '迭代步数', value: `${steps}` },
      ],
      metrics: [
        { label: 'Muon 终态 Loss', value: result.finalMuonLoss.toFixed(4) },
        { label: 'AdamW 终态 Loss', value: result.finalAdamwLoss.toFixed(4) },
        { label: `NS-${nsSteps} 奇异值比`, value: `${endRatio}×` },
      ],
      takeaway: `条件数 κ=${conditionNumber} 下，${nsSteps} 步 Newton-Schulz 将梯度奇异值比压至 ${endRatio}×，Muon 终态 Loss=${result.finalMuonLoss.toFixed(4)}（AdamW=${result.finalAdamwLoss.toFixed(4)}）。`,
    };
  }, [snapshotRef, lr, momentum, nsSteps, conditionNumber, steps, result]);

  // 将 (x, y) ∈ [-3.2, 3.2] 映射到 480x300 损失等高线画布
  const W = 480;
  const H = 300;
  const toSvg = (x: number, y: number): [number, number] => [
    W / 2 + (x / 3.3) * (W * 0.44),
    H / 2 - (y / 2.6) * (H * 0.44),
  ];

  const muonPolyline = result.muonPath
    .map((p) => toSvg(p.x, p.y).map((n) => n.toFixed(1)).join(','))
    .join(' ');
  const adamwPolyline = result.adamwPath
    .map((p) => toSvg(p.x, p.y).map((n) => n.toFixed(1)).join(','))
    .join(' ');
  const contourLevels = [0.4, 1.5, 4, 10, 22, 45];
  const angleDeg = -((result.angleRad * 180) / Math.PI);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">优化动力学参数</h3>
            <button
              type="button"
              onClick={() => {
                setLr(0.14);
                setMomentum(0.9);
                setNsSteps(5);
                setConditionNumber(32);
                setSteps(45);
              }}
              className="text-xs text-slate-500 hover:text-primary-600 dark:hover:text-primary-400 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置
            </button>
          </div>
          <SliderControl label="学习率 η" value={lr} min={0.02} max={0.4} step={0.01} displayValue={lr.toFixed(2)} onChange={setLr} />
          <SliderControl label="动量系数 β" value={momentum} min={0.5} max={0.98} step={0.02} displayValue={momentum.toFixed(2)} onChange={setMomentum} />
          <SliderControl
            label="Newton-Schulz 迭代步数 K"
            value={nsSteps}
            min={1}
            max={8}
            step={1}
            displayValue={`${nsSteps} 步`}
            hint="五次多项式系数 (3.4445, -4.7750, 2.0315)，K=5 即可将奇异值推近 1"
            onChange={setNsSteps}
          />
          <SliderControl
            label="病态曲率条件数 κ"
            value={conditionNumber}
            min={5}
            max={80}
            step={1}
            displayValue={`κ = ${conditionNumber}`}
            onChange={setConditionNumber}
          />
          <SliderControl label="演化迭代步数" value={steps} min={15} max={80} step={5} displayValue={`${steps} 步`} onChange={setSteps} />
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricTile
              label="Muon 终态 Loss"
              value={result.finalMuonLoss.toFixed(4)}
              sub={result.muonStepsToTarget ? `${result.muonStepsToTarget} 步达标 (<0.08)` : '继续迭代中'}
              tone="sky"
            />
            <MetricTile
              label="AdamW 终态 Loss"
              value={result.finalAdamwLoss.toFixed(4)}
              sub={result.adamwStepsToTarget ? `${result.adamwStepsToTarget} 步达标 (<0.08)` : '未达标'}
              tone="amber"
            />
            <MetricTile
              label="初始奇异值比 σ1/σ2"
              value={`${result.nsSpectrum[0]?.ratio ?? 1}×`}
              sub="病态梯度矩阵"
            />
            <MetricTile
              label={`NS-${nsSteps} 后奇异值比`}
              value={`${result.nsSpectrum[result.nsSpectrum.length - 1]?.ratio ?? 1}×`}
              sub="越接近 1.00× 越正交"
              tone="emerald"
            />
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                病态旋转损失等高线轨迹（起点 (-2.6, 1.9) → 最优点 (0, 0)）
              </span>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-sky-600 dark:text-sky-400 font-medium">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-500" />
                  Muon (NS-{nsSteps})
                </span>
                <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                  AdamW
                </span>
              </div>
            </div>
            <svg data-lab-chart="1" viewBox={`0 0 ${W} ${H}`} className="w-full h-auto rounded-lg bg-slate-50/80 dark:bg-slate-900/60" role="img" aria-label="Muon 与 AdamW 损失等高线轨迹对比">
              <g transform={`translate(${W / 2}, ${H / 2}) rotate(${angleDeg})`}>
                {contourLevels.map((lvl) => {
                  const rx = (Math.sqrt(2 * lvl) / 3.3) * (W * 0.44);
                  const ry = (Math.sqrt((2 * lvl) / conditionNumber) / 2.6) * (H * 0.44);
                  return (
                    <ellipse
                      key={lvl}
                      cx={0}
                      cy={0}
                      rx={rx}
                      ry={ry}
                      fill="none"
                      className="stroke-slate-300/80 dark:stroke-slate-700/80"
                      strokeWidth="1"
                    />
                  );
                })}
              </g>
              {/* 最优点 */}
              <circle cx={W / 2} cy={H / 2} r={4.5} fill="#10b981" />
              <text x={W / 2 + 8} y={H / 2 + 4} className="fill-emerald-600 dark:fill-emerald-400 text-[10px] font-mono">
                x* (0,0)
              </text>

              {/* AdamW 路径 */}
              <polyline points={adamwPolyline} fill="none" stroke="#f59e0b" strokeWidth="2.2" strokeDasharray="5 3" />
              {/* Muon 路径 */}
              <polyline points={muonPolyline} fill="none" stroke="#0ea5e9" strokeWidth="2.6" />

              {/* 起点 */}
              {(() => {
                const [sx, sy] = toSvg(result.muonPath[0].x, result.muonPath[0].y);
                const [mx, my] = toSvg(
                  result.muonPath[result.muonPath.length - 1].x,
                  result.muonPath[result.muonPath.length - 1].y,
                );
                const [ax, ay] = toSvg(
                  result.adamwPath[result.adamwPath.length - 1].x,
                  result.adamwPath[result.adamwPath.length - 1].y,
                );
                return (
                  <>
                    <circle cx={sx} cy={sy} r={4} className="fill-slate-700 dark:fill-slate-200" />
                    <circle cx={ax} cy={ay} r={4.5} fill="#f59e0b" />
                    <circle cx={mx} cy={my} r={5} fill="#0ea5e9" />
                  </>
                );
              })()}
            </svg>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <MiniLineChart
          title="Loss 收敛曲线（越低越快）"
          series={[
            { label: `Muon (NS-${nsSteps})`, color: '#0ea5e9', values: result.muonPath.map((p) => p.loss) },
            { label: 'AdamW', color: '#f59e0b', values: result.adamwPath.map((p) => p.loss), dashed: true },
          ]}
        />
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3.5">
          <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2.5">
            Newton-Schulz 逐阶奇异值正交化演化（σ1 vs σ2 → 1.0）
          </div>
          <div className="space-y-2">
            {result.nsSpectrum.map((snap) => (
              <div key={snap.nsIter} className="grid grid-cols-[54px_1fr_56px] items-center gap-2 text-xs font-mono">
                <span className="text-slate-500 dark:text-slate-400">NS-{snap.nsIter}</span>
                <div className="space-y-1">
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-sky-500 rounded-full" style={{ width: `${Math.min(100, snap.s1 * 80)}%` }} />
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-emerald-500 rounded-full" style={{ width: `${Math.min(100, snap.s2 * 80)}%` }} />
                  </div>
                </div>
                <span className="text-right tabular-nums text-slate-700 dark:text-slate-300">{snap.ratio}×</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 2：GRPO vs PPO
// ============================================================================
const GrpoLabPanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [groupSize, setGroupSize] = useState(8);
  const [rewardNoise, setRewardNoise] = useState(0.45);
  const [betaKl, setBetaKl] = useState(0.04);
  const [lengthBias, setLengthBias] = useState(0.25);
  const [steps, setSteps] = useState(45);

  const result = useMemo(
    () => simulateGrpoVsPpo({ groupSize, rewardNoise, betaKl, lengthBias, steps }),
    [groupSize, rewardNoise, betaKl, lengthBias, steps],
  );

  useEffect(() => {
    snapshotRef.current = {
      presetId: 'grpo-vs-ppo',
      title: 'GRPO 无 Critic 组内相对优势 vs PPO 奖励方差与 KL 仿真',
      badge: '后训练 RL',
      params: [
        { label: 'Group Size G', value: `${groupSize}` },
        { label: '奖励噪声 σ_r', value: rewardNoise.toFixed(2) },
        { label: 'KL 系数 β_KL', value: betaKl.toFixed(2) },
        { label: '长度偏置', value: lengthBias.toFixed(2) },
      ],
      metrics: [
        { label: 'GRPO 终态奖励', value: result.finalGrpoReward.toFixed(3) },
        { label: 'GRPO / PPO 方差', value: `${result.avgGrpoVariance.toFixed(3)} vs ${result.avgPpoVariance.toFixed(3)}` },
        { label: '省去 Critic 显存', value: `-${result.criticVramSavedPct}%` },
      ],
      takeaway: `G=${groupSize} 组内相对归一化省去 50% Critic 显存，均值梯度方差 ${result.avgGrpoVariance.toFixed(3)}（PPO=${result.avgPpoVariance.toFixed(3)}），终态 KL=${result.finalGrpoKl.toFixed(3)}。`,
    };
  }, [snapshotRef, groupSize, rewardNoise, betaKl, lengthBias, steps, result]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">GRPO / PPO 后训练超参</h3>
          <SliderControl
            label="Group Size G（组采样数）"
            value={groupSize}
            min={2}
            max={32}
            step={2}
            displayValue={`G = ${groupSize}`}
            hint="G 越大，组内均值基线越稳定，梯度方差按 ~1/G 下降"
            onChange={setGroupSize}
          />
          <SliderControl
            label="奖励模型噪声 σ_r"
            value={rewardNoise}
            min={0.05}
            max={1.5}
            step={0.05}
            displayValue={rewardNoise.toFixed(2)}
            onChange={setRewardNoise}
          />
          <SliderControl
            label="KL 惩罚系数 β_KL"
            value={betaKl}
            min={0}
            max={0.3}
            step={0.01}
            displayValue={betaKl.toFixed(2)}
            hint="β_KL=0 容易触发 KL 漂移与长度 Reward Hacking"
            onChange={setBetaKl}
          />
          <SliderControl
            label="长度偏置因子"
            value={lengthBias}
            min={-0.5}
            max={0.8}
            step={0.05}
            displayValue={lengthBias > 0 ? `+${lengthBias.toFixed(2)}` : lengthBias.toFixed(2)}
            onChange={setLengthBias}
          />
          <SliderControl label="训练步数" value={steps} min={20} max={80} step={5} displayValue={`${steps} 步`} onChange={setSteps} />
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricTile label="GRPO 终态奖励" value={result.finalGrpoReward.toFixed(3)} sub={`PPO: ${result.finalPpoReward.toFixed(3)}`} tone="sky" />
            <MetricTile
              label="GRPO 均梯度方差"
              value={result.avgGrpoVariance.toFixed(3)}
              sub={`PPO: ${result.avgPpoVariance.toFixed(3)}`}
              tone={result.avgGrpoVariance <= result.avgPpoVariance ? 'emerald' : 'amber'}
            />
            <MetricTile label="终态 KL 散度" value={result.finalGrpoKl.toFixed(3)} sub={`β_KL = ${betaKl.toFixed(2)}`} tone="violet" />
            <MetricTile label="省去 Critic 显存" value={`-${result.criticVramSavedPct}%`} sub="无需等大 Value 模型" tone="emerald" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <MiniLineChart
              title="期望奖励收敛曲线"
              series={[
                { label: `GRPO (G=${groupSize})`, color: '#0ea5e9', values: result.series.map((s) => s.grpoReward) },
                { label: 'PPO + Critic', color: '#8b5cf6', values: result.series.map((s) => s.ppoReward), dashed: true },
              ]}
            />
            <MiniLineChart
              title="优势估计梯度方差（越低越稳）"
              series={[
                { label: 'GRPO 方差', color: '#10b981', values: result.series.map((s) => s.grpoVar) },
                { label: 'PPO Critic 方差', color: '#f43f5e', values: result.series.map((s) => s.ppoVar), dashed: true },
              ]}
            />
            <MiniLineChart
              title="策略 KL 散度漂移"
              series={[
                { label: 'GRPO KL', color: '#0ea5e9', values: result.series.map((s) => s.grpoKl) },
                { label: 'PPO KL', color: '#8b5cf6', values: result.series.map((s) => s.ppoKl), dashed: true },
              ]}
            />
            <MiniLineChart
              title="响应长度演化（tokens，观察长度偏置）"
              series={[
                { label: 'GRPO 长度', color: '#f59e0b', values: result.series.map((s) => s.grpoLength) },
                { label: 'PPO 长度', color: '#64748b', values: result.series.map((s) => s.ppoLength), dashed: true },
              ]}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 3：LLM 推理显存与吞吐工程计算器（MHA / GQA / MLA + Roofline）
// ============================================================================
const LlmMemoryRooflinePanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [searchParams] = useSearchParams();
  const initialModel = resolveLlmModelPreset(searchParams.get('model') ?? '') ?? LLM_MODEL_PRESETS[3];
  const [paramsB, setParamsB] = useState(initialModel.paramsB);
  const [activeParamsB, setActiveParamsB] = useState(initialModel.activeParamsB);
  const [layers, setLayers] = useState(initialModel.layers);
  const [hiddenDim, setHiddenDim] = useState(initialModel.hiddenDim);
  const [numHeads, setNumHeads] = useState(initialModel.numHeads);
  const [kvHeads, setKvHeads] = useState(initialModel.kvHeads);
  const [mlaLatentDim, setMlaLatentDim] = useState(initialModel.mlaLatentDim);
  const [contextLen, setContextLen] = useState(16384);
  const [batchSize, setBatchSize] = useState(16);
  const [precision, setPrecision] = useState<WeightPrecision>('FP8');
  const [gpuId, setGpuId] = useState<string>('h100');

  const activeGpu = useMemo(() => GPU_PRESETS.find((g) => g.id === gpuId) ?? GPU_PRESETS[0], [gpuId]);
  const gpuTflops = precision === 'FP16' ? activeGpu.fp16Tflops : activeGpu.fp8Tflops;

  const metrics = useMemo(
    () =>
      computeLlmInferenceMetrics({
        paramsB,
        activeParamsB,
        layers,
        hiddenDim,
        numHeads,
        kvHeads,
        mlaLatentDim,
        contextLen,
        batchSize,
        precision,
        gpuVramGB: activeGpu.vramGB,
        gpuBandwidthGBs: activeGpu.hbmBandwidthGBs,
        gpuTflops,
      }),
    [paramsB, activeParamsB, layers, hiddenDim, numHeads, kvHeads, mlaLatentDim, contextLen, batchSize, precision, activeGpu, gpuTflops],
  );

  useEffect(() => {
    snapshotRef.current = {
      presetId: 'llm-memory-roofline',
      title: 'LLM 推理显存与吞吐工程计算器（MHA / GQA / DeepSeek MLA）',
      badge: '系统工程',
      params: [
        { label: '参数量', value: `${paramsB}B (激活 ${activeParamsB}B)` },
        { label: '精度 / GPU', value: `${precision} / ${activeGpu.label}` },
        { label: 'Context × Batch', value: `${Math.round(contextLen / 1024)}K × ${batchSize}` },
        { label: 'MLA 潜维', value: `${mlaLatentDim}` },
      ],
      metrics: [
        { label: 'MLA KV 压缩率', value: `省 ${metrics.mla.compressionVsMhaPct}% (${metrics.mla.kvCacheGB}GB)` },
        { label: 'Prefill TTFT', value: `${metrics.prefillTtftMs}ms (${metrics.prefillBottleneck})` },
        { label: 'MLA Decode TPOT', value: `${metrics.mla.decodeTpotMs}ms (${metrics.mla.decodeThroughputToks} tok/s)` },
      ],
      takeaway: `在 ${activeGpu.label} (${precision}) 上，MLA 将 KV Cache 压缩 ${metrics.mla.compressionVsMhaPct}% 至 ${metrics.mla.kvCacheGB} GB，Decode 算术强度 ${metrics.mla.decodeArithmeticIntensity} FLOPs/B（拐点 ${metrics.ridgePointFlopsPerByte}）。`,
    };
  }, [snapshotRef, paramsB, activeParamsB, precision, activeGpu, contextLen, batchSize, mlaLatentDim, metrics]);

  const applyModelPreset = (id: string) => {
    const p = resolveLlmModelPreset(id);
    if (!p) return;
    setParamsB(p.paramsB);
    setActiveParamsB(p.activeParamsB);
    setLayers(p.layers);
    setHiddenDim(p.hiddenDim);
    setNumHeads(p.numHeads);
    setKvHeads(p.kvHeads);
    setMlaLatentDim(p.mlaLatentDim);
  };

  // Log-Log Roofline 绘图映射
  const rw = 520;
  const rh = 220;
  const rPadL = 52;
  const rPadR = 20;
  const rPadT = 20;
  const rPadB = 34;
  const logMinX = Math.log10(0.5);
  const logMaxX = Math.log10(2000);
  const logMinY = Math.log10(5);
  const logMaxY = Math.log10(Math.max(4000, gpuTflops * 1.4));

  const mapRx = (ai: number) => {
    const clamped = Math.max(0.5, Math.min(2000, ai));
    return rPadL + ((Math.log10(clamped) - logMinX) / (logMaxX - logMinX)) * (rw - rPadL - rPadR);
  };
  const mapRy = (tflops: number) => {
    const clamped = Math.max(5, Math.min(Math.pow(10, logMaxY), tflops));
    return rPadT + (rh - rPadT - rPadB) * (1 - (Math.log10(clamped) - logMinY) / (logMaxY - logMinY));
  };
  const achievedPerf = (ai: number) => Math.min(gpuTflops, (ai * activeGpu.hbmBandwidthGBs) / 1000);
  const maxBarVram = Math.max(activeGpu.vramGB, metrics.mha.totalVramGB, 1);

  return (
    <div className="space-y-4">
      {/* 快速模型 + GPU 选择条 */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-slate-500 dark:text-slate-400">快速模型模板:</span>
        {LLM_MODEL_PRESETS.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => applyModelPreset(m.id)}
            className="px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
          >
            {m.label}
          </button>
        ))}
        <div className="flex items-center gap-1 ml-auto">
          {(['FP16', 'FP8', 'INT4'] as WeightPrecision[]).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPrecision(p)}
              className={`px-2.5 py-1 rounded-lg text-xs font-mono font-semibold transition-colors ${
                precision === p
                  ? 'bg-primary-600 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3.5">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-slate-300" htmlFor="lab-gpu-select">
              目标显卡规格
            </label>
            <select
              id="lab-gpu-select"
              value={gpuId}
              onChange={(e) => setGpuId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              {GPU_PRESETS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label} · {g.hbmBandwidthGBs} GB/s · {precision === 'FP16' ? g.fp16Tflops : g.fp8Tflops} TFLOPS
                </option>
              ))}
            </select>
          </div>
          <SliderControl label="总参数量 (B)" value={paramsB} min={1} max={671} step={1} displayValue={`${paramsB}B`} onChange={(v) => { setParamsB(v); if (activeParamsB > v) setActiveParamsB(v); }} />
          <SliderControl label="激活参数量 (MoE)" value={activeParamsB} min={1} max={paramsB} step={1} displayValue={`${activeParamsB}B`} onChange={setActiveParamsB} />
          <SliderControl label="Transformer 层数 L" value={layers} min={16} max={128} step={1} displayValue={`${layers} 层`} onChange={setLayers} />
          <SliderControl label="上下文长度 Context" value={contextLen} min={1024} max={131072} step={1024} displayValue={`${Math.round(contextLen / 1024)}K`} onChange={setContextLen} />
          <SliderControl label="并发 Batch Size" value={batchSize} min={1} max={128} step={1} displayValue={`${batchSize} 路`} onChange={setBatchSize} />
          <SliderControl label="GQA KV 头数 / 总头数" value={kvHeads} min={1} max={numHeads} step={1} displayValue={`${kvHeads} / ${numHeads}`} onChange={setKvHeads} />
          <SliderControl label="DeepSeek MLA 潜在维度" value={mlaLatentDim} min={128} max={1024} step={32} displayValue={`d_c+d_R = ${mlaLatentDim}`} onChange={setMlaLatentDim} />
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricTile label={`权重显存 (${precision})`} value={`${metrics.weightsVramGB} GB`} sub={`激活权重 ${metrics.activeWeightsGB} GB`} />
            <MetricTile label="Prefill 预估 TTFT" value={`${metrics.prefillTtftMs} ms`} sub={metrics.prefillBottleneck} tone="sky" />
            <MetricTile label="MLA Decode TPOT" value={`${metrics.mla.decodeTpotMs} ms`} sub={`${metrics.mla.decodeThroughputToks} tok/s`} tone="emerald" />
            <MetricTile label="硬件 Roofline 拐点" value={`${metrics.ridgePointFlopsPerByte}`} sub="FLOPs / Byte" tone="violet" />
          </div>

          {/* MHA vs GQA vs MLA 显存横向对比 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                MHA vs GQA vs DeepSeek MLA 总显存拆解（权重 + KV Cache + 激活）
              </span>
              <span className="text-[11px] font-mono text-slate-500">
                单卡上限 {activeGpu.vramGB} GB
              </span>
            </div>

            {[metrics.mha, metrics.gqa, metrics.mla].map((item) => {
              const wPct = (metrics.weightsVramGB / maxBarVram) * 100;
              const kvPct = (item.kvCacheGB / maxBarVram) * 100;
              return (
                <div key={item.mode} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-slate-900 dark:text-white w-10">{item.mode}</span>
                      <span className="text-slate-500 dark:text-slate-400">
                        KV Cache <strong className="font-mono text-slate-800 dark:text-slate-200">{item.kvCacheGB} GB</strong>
                        {item.compressionVsMhaPct > 0 && (
                          <span className="ml-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                            (省 {item.compressionVsMhaPct}%)
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                      总计 {item.totalVramGB} GB · 需 {item.minGpus}× {activeGpu.label.split(' ')[0]} · TPOT {item.decodeTpotMs}ms
                    </div>
                  </div>
                  <div className="h-3 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                    <div className="h-full bg-slate-500 dark:bg-slate-400" style={{ width: `${Math.min(100, wPct)}%` }} title="模型权重" />
                    <div
                      className={`h-full ${
                        item.mode === 'MLA' ? 'bg-emerald-500' : item.mode === 'GQA' ? 'bg-sky-500' : 'bg-rose-500'
                      }`}
                      style={{ width: `${Math.min(100 - Math.min(100, wPct), kvPct)}%` }}
                      title="KV Cache"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Roofline Log-Log SVG */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Log-Log 算术强度 Roofline 瓶颈分析（{activeGpu.label}）
              </span>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="text-sky-600 dark:text-sky-400 font-mono">● Prefill AI={metrics.prefillArithmeticIntensity}</span>
                <span className="text-emerald-600 dark:text-emerald-400 font-mono">● MLA Decode AI={metrics.mla.decodeArithmeticIntensity}</span>
              </div>
            </div>
            <svg data-lab-chart="1" viewBox={`0 0 ${rw} ${rh}`} className="w-full h-auto" role="img" aria-label="LLM 推理 Roofline 曲线">
              {/* 带宽斜坡 + 算力天花板 */}
              <polyline
                points={`${mapRx(0.5)},${mapRy(achievedPerf(0.5))} ${mapRx(metrics.ridgePointFlopsPerByte)},${mapRy(gpuTflops)} ${mapRx(2000)},${mapRy(gpuTflops)}`}
                fill="none"
                stroke="#64748b"
                strokeWidth="2.4"
              />
              {/* 拐点虚线 */}
              <line
                x1={mapRx(metrics.ridgePointFlopsPerByte)}
                y1={mapRy(gpuTflops)}
                x2={mapRx(metrics.ridgePointFlopsPerByte)}
                y2={rh - rPadB}
                stroke="#8b5cf6"
                strokeDasharray="4 4"
                strokeWidth="1.3"
              />
              <text
                x={mapRx(metrics.ridgePointFlopsPerByte)}
                y={rPadT - 5}
                textAnchor="middle"
                className="fill-violet-500 text-[10px] font-mono"
              >
                Ridge {metrics.ridgePointFlopsPerByte} FLOPs/B
              </text>

              {/* Prefill 与 Decode 工作点 */}
              <circle
                cx={mapRx(metrics.prefillArithmeticIntensity)}
                cy={mapRy(achievedPerf(metrics.prefillArithmeticIntensity))}
                r={5.5}
                fill="#0ea5e9"
              />
              <circle
                cx={mapRx(metrics.mla.decodeArithmeticIntensity)}
                cy={mapRy(achievedPerf(metrics.mla.decodeArithmeticIntensity))}
                r={5.5}
                fill="#10b981"
              />
              <text x={rPadL + 8} y={rh - rPadB - 8} className="fill-slate-400 text-[10px] font-mono">
                ← Memory-Bound（显存带宽受限）
              </text>
              <text x={rw - rPadR - 6} y={rh - rPadB - 8} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                Compute-Bound（算力受限）→
              </text>
              <text x={rPadL} y={rh - 10} className="fill-slate-400 text-[10px] font-mono">
                0.5 FLOPs/B
              </text>
              <text x={rw - rPadR} y={rh - 10} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                2000 FLOPs/B
              </text>
            </svg>
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 4：FlashAttention 分块 Online-Softmax 与 HBM IO 推演
// ============================================================================
const FlashAttentionPanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [seqLen, setSeqLen] = useState(4096);
  const [headDim, setHeadDim] = useState(128);
  const [sramKB, setSramKB] = useState(192);
  const [logitScale, setLogitScale] = useState(40);
  const [tileStep, setTileStep] = useState(6);

  const result = useMemo(
    () => simulateFlashAttention({ seqLen, headDim, sramKB, logitScale, tileStep }),
    [seqLen, headDim, sramKB, logitScale, tileStep],
  );

  useEffect(() => {
    snapshotRef.current = {
      presetId: 'flash-attention',
      title: 'FlashAttention 分块 Online-Softmax 数值稳定与 HBM IO 推演',
      badge: 'IO 感知算子',
      params: [
        { label: '序列长度 N', value: `${seqLen}` },
        { label: '头维度 d', value: `${headDim}` },
        { label: 'SRAM 容量', value: `${sramKB} KB` },
        { label: 'Logit 幅度', value: `${logitScale}` },
      ],
      metrics: [
        { label: 'HBM 读写节省', value: `${result.hbmReductionFactor}× (${result.flashHbmMB} vs ${result.standardHbmMB} MB)` },
        { label: 'SRAM 分块 Br×Bc', value: `${result.blockSizeBr} × ${result.blockSizeBc}` },
        { label: 'Online-Softmax 误差', value: result.maxAbsError.toExponential(1) },
      ],
      takeaway: `N=${seqLen}、SRAM=${sramKB}KB 时 HBM 读写降低 ${result.hbmReductionFactor}×；即使 Logit 幅度达 ${logitScale} 触发朴素溢出，Online-Softmax 误差仍为 ${result.maxAbsError.toExponential(1)}。`,
    };
  }, [snapshotRef, seqLen, headDim, sramKB, logitScale, result]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">SRAM 分块与数值稳定性参数</h3>
          <SliderControl label="序列长度 N" value={seqLen} min={512} max={32768} step={512} displayValue={`${seqLen}`} onChange={setSeqLen} />
          <SliderControl label="注意力头维度 d" value={headDim} min={64} max={256} step={64} displayValue={`d = ${headDim}`} onChange={setHeadDim} />
          <SliderControl label="片上 SRAM 容量 M" value={sramKB} min={64} max={256} step={32} displayValue={`${sramKB} KB`} onChange={setSramKB} />
          <SliderControl
            label="Logit 极端幅度测试"
            value={logitScale}
            min={4}
            max={95}
            step={1}
            displayValue={`scale = ${logitScale}`}
            hint=">11.1 触发 FP16 朴素 exp 溢出；>88.7 触发 FP32 溢出"
            onChange={setLogitScale}
          />
          <SliderControl label="高亮当前计算分块" value={tileStep} min={1} max={8} step={1} displayValue={`Tile #${tileStep} / 8`} onChange={setTileStep} />
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricTile label="HBM 读写节省" value={`${result.hbmReductionFactor}×`} sub={`${result.flashHbmMB} vs ${result.standardHbmMB} MB`} tone="emerald" />
            <MetricTile label="SRAM 分块 Br × Bc" value={`${result.blockSizeBr} × ${result.blockSizeBc}`} sub={`共 ${result.numTiles} 块`} tone="sky" />
            <MetricTile
              label="Naive exp 溢出状态"
              value={result.naiveFp32Overflowed ? 'FP32+FP16 溢出' : result.naiveFp16Overflowed ? 'FP16 溢出' : '安全范围'}
              sub="未减最大值直接求幂"
              tone={result.naiveFp16Overflowed ? 'rose' : 'emerald'}
            />
            <MetricTile
              label="Online-Softmax 误差"
              value={result.maxAbsError.toExponential(1)}
              sub={`输出 ${result.onlineOutput}`}
              tone="emerald"
            />
          </div>

          {/* 8-Tile Online-Softmax 状态追踪表 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3.5 overflow-x-auto">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2">
              分块 Online-Softmax 逐块重缩放状态（高亮至 Tile #{tileStep}）
            </div>
            <table className="w-full text-xs font-mono border-collapse min-w-[460px]">
              <thead>
                <tr className="text-left text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <th className="py-1.5 pr-2">Tile</th>
                  <th className="py-1.5 pr-2">块局部 max</th>
                  <th className="py-1.5 pr-2">全局 m_j</th>
                  <th className="py-1.5 pr-2">重缩放 exp(m_old-m_new)</th>
                  <th className="py-1.5 pr-2">累计 O_j</th>
                  <th className="py-1.5">Naive exp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {result.tiles.map((t) => {
                  const active = t.tileIdx === tileStep;
                  const done = t.tileIdx < tileStep;
                  return (
                    <tr
                      key={t.tileIdx}
                      className={
                        active
                          ? 'bg-sky-50/90 dark:bg-sky-950/40 font-semibold text-sky-900 dark:text-sky-200'
                          : done
                            ? 'text-slate-700 dark:text-slate-300'
                            : 'text-slate-400 dark:text-slate-600'
                      }
                    >
                      <td className="py-1.5 pr-2">Tile {t.tileIdx}</td>
                      <td className="py-1.5 pr-2 tabular-nums">{t.blockMax}</td>
                      <td className="py-1.5 pr-2 tabular-nums">{t.runningMax}</td>
                      <td className="py-1.5 pr-2 tabular-nums">{t.rescaleFactor}</td>
                      <td className="py-1.5 pr-2 tabular-nums">{t.outputVal}</td>
                      <td className="py-1.5">
                        {t.naiveOverflowFp32 ? (
                          <span className="text-rose-500">NaN/Inf (FP32)</span>
                        ) : t.naiveOverflowFp16 ? (
                          <span className="text-amber-500">Inf (FP16)</span>
                        ) : (
                          <span className="text-emerald-500">OK</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <MiniLineChart
            title="HBM 流量随序列长度扩展（Standard O(N²) vs FlashAttention，MB）"
            yUnit="M"
            series={[
              { label: 'Standard Attention HBM', color: '#f43f5e', values: result.scalingCurve.map((c) => c.standardMB), dashed: true },
              { label: 'FlashAttention HBM', color: '#10b981', values: result.scalingCurve.map((c) => c.flashMB) },
            ]}
          />
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 5：Chunked Prefill 切片插队双池调度
// ============================================================================
const ChunkedPrefillPanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [chunkSize, setChunkSize] = useState(512);
  const [promptLen, setPromptLen] = useState(4096);
  const [activeDecodes, setActiveDecodes] = useState(16);
  const [arrivalRate, setArrivalRate] = useState(1.2);
  const [tokenBudgetPerStep, setTokenBudgetPerStep] = useState(1024);

  const result = useMemo(
    () => simulateChunkedPrefill({ chunkSize, promptLen, activeDecodes, arrivalRate, tokenBudgetPerStep }),
    [chunkSize, promptLen, activeDecodes, arrivalRate, tokenBudgetPerStep],
  );

  useEffect(() => {
    snapshotRef.current = {
      presetId: 'chunked-prefill',
      title: 'Chunked Prefill 切片插队双池调度 TTFT / P99 吐字抖动模拟',
      badge: '推理调度',
      params: [
        { label: 'Chunk 切片', value: `${chunkSize} tok` },
        { label: 'Prompt 长度', value: `${promptLen} tok` },
        { label: '并发 Decode', value: `${activeDecodes} 路` },
        { label: '单步预算', value: `${tokenBudgetPerStep} tok` },
      ],
      metrics: [
        { label: 'P99 抖动降低', value: `-${result.p99JitterReductionPct}%` },
        { label: 'Chunked vs 基线 P99', value: `${result.chunkedP99ItlMs}ms vs ${result.baselineP99ItlMs}ms` },
        { label: '超 100ms 卡顿', value: `${result.chunkedStallCount} 次 (基线 ${result.baselineStallCount} 次)` },
      ],
      takeaway: `切片 ${chunkSize} tok 将并发 Decode P99 延迟从 ${result.baselineP99ItlMs}ms 降至 ${result.chunkedP99ItlMs}ms（降幅 ${result.p99JitterReductionPct}%），新请求 TTFT 为 ${result.chunkedTtftMs}ms。`,
    };
  }, [snapshotRef, chunkSize, promptLen, activeDecodes, arrivalRate, tokenBudgetPerStep, result]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">双池混排调度参数</h3>
          <SliderControl
            label="Chunk 切片大小 (tokens)"
            value={chunkSize}
            min={128}
            max={4096}
            step={128}
            displayValue={`${chunkSize} tok`}
            hint="切片越小，Decode P99 吐字越丝滑，但新请求 TTFT 略微拉长"
            onChange={setChunkSize}
          />
          <SliderControl label="新到达长 Prompt 长度" value={promptLen} min={1024} max={16384} step={512} displayValue={`${promptLen} tok`} onChange={setPromptLen} />
          <SliderControl label="在线 Decode 并发流" value={activeDecodes} min={4} max={48} step={2} displayValue={`${activeDecodes} 路`} onChange={setActiveDecodes} />
          <SliderControl label="长请求到达频度" value={arrivalRate} min={0.3} max={3.0} step={0.1} displayValue={`${arrivalRate.toFixed(1)} req/s`} onChange={setArrivalRate} />
          <SliderControl label="单步 Token 预算" value={tokenBudgetPerStep} min={512} max={4096} step={256} displayValue={`${tokenBudgetPerStep} tok`} onChange={setTokenBudgetPerStep} />
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricTile
              label="P99 吐字抖动降低"
              value={`-${result.p99JitterReductionPct}%`}
              sub={`${result.chunkedP99ItlMs} vs ${result.baselineP99ItlMs} ms`}
              tone="emerald"
            />
            <MetricTile
              label="Chunked P99 ITL"
              value={`${result.chunkedP99ItlMs} ms`}
              sub={`均延迟 ${result.chunkedMeanItlMs} ms`}
              tone="sky"
            />
            <MetricTile
              label="超 100ms 卡顿次数"
              value={`${result.chunkedStallCount} 次`}
              sub={`无切片基线: ${result.baselineStallCount} 次`}
              tone={result.chunkedStallCount === 0 ? 'emerald' : 'amber'}
            />
            <MetricTile
              label="新请求 TTFT 权衡"
              value={`${result.chunkedTtftMs} ms`}
              sub={`基线 TTFT: ${result.baselineTtftMs} ms`}
              tone="violet"
            />
          </div>

          <MiniLineChart
            title="56 步 Decode 步间延迟（ITL, ms）—— 消除长 Prompt 抢占毛刺"
            yUnit="ms"
            height={220}
            thresholdY={100}
            thresholdLabel="100ms 流畅吐字 SLA"
            series={[
              { label: '传统 Prefill-First（整段抢占）', color: '#f43f5e', values: result.ticks.map((t) => t.baselineItlMs), dashed: true },
              { label: `Chunked Prefill (${chunkSize} tok/片)`, color: '#10b981', values: result.ticks.map((t) => t.chunkedItlMs) },
            ]}
          />
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 6：强化学习 GridWorld 贝尔曼最优方程
// ============================================================================
const ARROW_GLYPH: Record<string, string> = {
  U: '↑',
  D: '↓',
  L: '←',
  R: '→',
};

const GridWorldLabPanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [algorithm, setAlgorithm] = useState<'value-iteration' | 'q-learning'>('value-iteration');
  const [gamma, setGamma] = useState(0.9);
  const [slipProb, setSlipProb] = useState(0.15);
  const [stepPenalty, setStepPenalty] = useState(-0.04);
  const [iterations, setIterations] = useState(25);
  const [grid, setGrid] = useState<GridCellType[][]>(() => createDefaultGridWorld());

  const result = useMemo(
    () => simulateGridWorldRL({ algorithm, gamma, slipProb, stepPenalty, iterations, customGrid: grid }),
    [algorithm, gamma, slipProb, stepPenalty, iterations, grid],
  );

  useEffect(() => {
    snapshotRef.current = {
      presetId: 'gridworld-rl',
      title: '强化学习 GridWorld 贝尔曼最优方程 Value Iteration / Q-Learning',
      badge: 'MDP 动态规划',
      params: [
        { label: '算法', value: algorithm },
        { label: '折扣因子 γ', value: gamma.toFixed(2) },
        { label: '滑移率 p_slip', value: `${Math.round(slipProb * 100)}%` },
        { label: '迭代轮数', value: `${iterations}` },
      ],
      metrics: [
        { label: '起点价值 V(S0)', value: result.startValue.toFixed(3) },
        { label: '贝尔曼残差 Δ', value: result.convergedDelta.toFixed(4) },
        { label: '最优路径步数', value: `${Math.max(0, result.greedyPath.length - 1)} 步` },
      ],
      takeaway: `在滑移率 ${Math.round(slipProb * 100)}% 与 γ=${gamma.toFixed(2)} 下，${algorithm} 经 ${iterations} 轮后起点价值 V(S0)=${result.startValue.toFixed(3)}，最优路径需 ${Math.max(0, result.greedyPath.length - 1)} 步。`,
    };
  }, [snapshotRef, algorithm, gamma, slipProb, stepPenalty, iterations, result]);

  const pathSet = useMemo(() => new Set(result.greedyPath.map(([r, c]) => `${r},${c}`)), [result.greedyPath]);

  const cycleCell = (r: number, c: number) => {
    // 保留起点 (4,0) 与终点 (0,4)
    if ((r === 4 && c === 0) || (r === 0 && c === 4)) return;
    setGrid((prev) =>
      prev.map((row, ri) =>
        row.map((cell, ci) => {
          if (ri !== r || ci !== c) return cell;
          if (cell === 'empty') return 'wall';
          if (cell === 'wall') return 'trap';
          return 'empty';
        }),
      ),
    );
  };

  const cellBg = (cell: GridCellType, v: number): string => {
    if (cell === 'wall') return 'bg-slate-800 dark:bg-slate-700 text-slate-300';
    if (cell === 'goal') return 'bg-emerald-500 text-white';
    if (cell === 'trap') return 'bg-rose-500 text-white';
    if (v >= 0.45) return 'bg-emerald-500/25 dark:bg-emerald-500/30 text-emerald-900 dark:text-emerald-200';
    if (v >= 0.1) return 'bg-sky-500/20 dark:bg-sky-500/25 text-sky-900 dark:text-sky-200';
    if (v >= -0.15) return 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300';
    return 'bg-rose-500/20 dark:bg-rose-500/25 text-rose-900 dark:text-rose-200';
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">MDP 与贝尔曼参数</h3>
            <button
              type="button"
              onClick={() => setGrid(createDefaultGridWorld())}
              className="text-xs text-slate-500 hover:text-primary-600 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置地图
            </button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {([
              ['value-iteration', 'Value Iteration'],
              ['q-learning', 'Q-Learning'],
            ] as const).map(([alg, label]) => (
              <button
                key={alg}
                type="button"
                onClick={() => setAlgorithm(alg)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  algorithm === alg
                    ? 'bg-primary-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <SliderControl label="折扣因子 γ" value={gamma} min={0.5} max={0.99} step={0.01} displayValue={gamma.toFixed(2)} onChange={setGamma} />
          <SliderControl
            label="环境随机滑移率 p_slip"
            value={slipProb}
            min={0}
            max={0.4}
            step={0.05}
            displayValue={`${Math.round(slipProb * 100)}%`}
            hint="滑移率升高时，最优策略会主动远离陷阱边缘绕行"
            onChange={setSlipProb}
          />
          <SliderControl label="每步生存代价" value={stepPenalty} min={-0.3} max={0} step={0.01} displayValue={stepPenalty.toFixed(2)} onChange={setStepPenalty} />
          <SliderControl label="迭代轮数 / Episodes" value={iterations} min={1} max={80} step={1} displayValue={`${iterations}`} onChange={setIterations} />
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            提示：点击右侧任意非起终点网格，可循环切换「空地 → 障碍墙 → 陷阱(-1)」。
          </p>
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-3 gap-3">
            <MetricTile label="起点状态价值 V(S0)" value={result.startValue.toFixed(3)} tone="sky" />
            <MetricTile label="贝尔曼残差 Δ" value={result.convergedDelta.toFixed(4)} tone="emerald" />
            <MetricTile label="贪心最优路径步数" value={`${Math.max(0, result.greedyPath.length - 1)} 步`} tone="violet" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-4">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-3">
                5×5 状态价值热力图与最优策略箭头场（S=起点，G=+1，✕=-1）
              </div>
              <div className="grid grid-cols-5 gap-1.5 max-w-[340px] mx-auto">
                {result.grid.map((row, r) =>
                  row.map((cell, c) => {
                    const isStart = r === 4 && c === 0;
                    const onPath = pathSet.has(`${r},${c}`);
                    const v = result.values[r][c];
                    const act = result.policy[r][c];
                    return (
                      <button
                        key={`${r}-${c}`}
                        type="button"
                        onClick={() => cycleCell(r, c)}
                        className={`aspect-square rounded-lg p-1 flex flex-col items-center justify-center transition-all border ${cellBg(cell, v)} ${
                          onPath ? 'ring-2 ring-primary-500 border-primary-500' : 'border-slate-200/70 dark:border-slate-700/70'
                        }`}
                        title={`(${r},${c}) V=${v}`}
                      >
                        <span className="text-sm sm:text-base font-bold leading-none">
                          {cell === 'goal'
                            ? 'G'
                            : cell === 'trap'
                              ? '✕'
                              : cell === 'wall'
                                ? '▓'
                                : act
                                  ? ARROW_GLYPH[act]
                                  : '·'}
                        </span>
                        <span className="text-[10px] font-mono tabular-nums mt-0.5 opacity-85">
                          {cell === 'wall' ? 'WALL' : isStart ? `S ${v.toFixed(2)}` : v.toFixed(2)}
                        </span>
                      </button>
                    );
                  }),
                )}
              </div>
            </div>

            <MiniLineChart
              title="贝尔曼残差收敛曲线 max |V_{k+1} - V_k|"
              height={240}
              series={[{ label: algorithm === 'value-iteration' ? 'Value Iteration Δ' : 'Q-Learning TD 误差', color: '#0ea5e9', values: result.residuals }]}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 7：Agentic-SAG2 BM25 + 共现桥接词多跳召回沙盒
// ============================================================================
const SAG2_SAMPLE_QUERIES = [
  'DeepSeek MLA KV Cache 压缩',
  'FlashAttention SRAM 分块',
  'Muon Newton-Schulz 正交化',
];

const Sag2Bm25Panel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [query, setQuery] = useState(SAG2_SAMPLE_QUERIES[0]);
  const [k1, setK1] = useState(1.5);
  const [b, setB] = useState(0.75);
  const [enableMultiHop, setEnableMultiHop] = useState(true);
  const [bridgeWeight, setBridgeWeight] = useState(0.38);
  const [docs, setDocs] = useState<Sag2CorpusDoc[]>(DEFAULT_SAG2_DOCS);
  const [customDocTitle, setCustomDocTitle] = useState('');
  const [customDocBody, setCustomDocBody] = useState('');

  const result = useMemo(
    () => simulateSag2Bm25({ query, k1, b, enableMultiHop, bridgeWeight, docs }),
    [query, k1, b, enableMultiHop, bridgeWeight, docs],
  );

  useEffect(() => {
    const top1 = result.rankedDocs[0];
    const newlyCount = result.rankedDocs.filter((d) => d.newlyRecalled).length;
    snapshotRef.current = {
      presetId: 'sag2-bm25',
      title: 'Agentic-SAG2 BM25 + 共现桥接词多跳召回打分沙盒',
      badge: '零向量检索',
      params: [
        { label: 'Query', value: query || '(空)' },
        { label: 'k1 / b', value: `${k1.toFixed(1)} / ${b.toFixed(2)}` },
        { label: '多跳桥接', value: enableMultiHop ? `开启 (λ=${bridgeWeight.toFixed(2)})` : '关闭' },
      ],
      metrics: [
        { label: 'Top-1 命中', value: top1 ? `${top1.title.slice(0, 18)} (${top1.hop2Score.toFixed(2)})` : '无' },
        { label: '提取桥接词', value: `${result.bridgeTerms.length} 个` },
        { label: 'Hop-2 新召回', value: `${newlyCount} 篇` },
      ],
      takeaway: `零向量 BM25 + 超图共现桥接词扩展出 ${result.bridgeTerms.length} 个桥接项，Top-1 文档得分 ${top1 ? top1.hop2Score.toFixed(2) : '0'}，新增多跳召回 ${newlyCount} 篇。`,
    };
  }, [snapshotRef, query, k1, b, enableMultiHop, bridgeWeight, result]);

  const maxScore = Math.max(0.1, ...result.rankedDocs.map((d) => Math.max(d.hop1Score, d.hop2Score)));

  const handleAddDoc = () => {
    if (!customDocTitle.trim() || !customDocBody.trim()) return;
    setDocs((prev) => [
      ...prev,
      { id: `doc-user-${prev.length + 1}`, title: customDocTitle.trim(), content: customDocBody.trim() },
    ]);
    setCustomDocTitle('');
    setCustomDocBody('');
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="sag2-query-input" className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              实时检索 Query
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="sag2-query-input"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="输入检索词，例如 DeepSeek MLA..."
                className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500/40"
              />
            </div>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {SAG2_SAMPLE_QUERIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setQuery(q)}
                  className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-primary-600"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <SliderControl label="BM25 词频饱和 k1" value={k1} min={0.2} max={3.0} step={0.1} displayValue={k1.toFixed(1)} onChange={setK1} />
          <SliderControl label="文档长度归一化 b" value={b} min={0} max={1.0} step={0.05} displayValue={b.toFixed(2)} onChange={setB} />

          <label className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer pt-1">
            <span>开启 SAG2 超图共现桥接多跳</span>
            <input
              type="checkbox"
              checked={enableMultiHop}
              onChange={(e) => setEnableMultiHop(e.target.checked)}
              className="w-4 h-4 accent-primary-600 rounded"
            />
          </label>
          {enableMultiHop && (
            <SliderControl
              label="桥接词扩展衰减 λ"
              value={bridgeWeight}
              min={0.1}
              max={0.8}
              step={0.02}
              displayValue={bridgeWeight.toFixed(2)}
              onChange={setBridgeWeight}
            />
          )}

          {/* 自定义注入文档 */}
          <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">向沙盒语料库添加测试文档</div>
            <input
              type="text"
              value={customDocTitle}
              onChange={(e) => setCustomDocTitle(e.target.value)}
              placeholder="文档标题（如：vLLM PagedAttention 显存池）"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <textarea
              rows={2}
              value={customDocBody}
              onChange={(e) => setCustomDocBody(e.target.value)}
              placeholder="输入正文片段，观察 BM25 IDF 与桥接词召回变化..."
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <button
              type="button"
              onClick={handleAddDoc}
              className="w-full py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity"
            >
              + 写入实时倒排索引（当前 {docs.length} 篇）
            </button>
          </div>
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          {/* 桥接词超图条 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                分词 IDF 权重 & 超图共现桥接词（Hop-1 → Hop-2）
              </span>
              <span className="text-[11px] font-mono text-slate-500">avgdl = {result.avgDocLen} tokens</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {result.termTable.map((t) => (
                <span
                  key={`${t.isBridge ? 'b' : 'q'}-${t.term}`}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono border ${
                    t.isBridge
                      ? 'bg-violet-50 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 border-violet-200 dark:border-violet-800'
                      : 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border-sky-200 dark:border-sky-800'
                  }`}
                >
                  <span>{t.isBridge ? '⛓ ' : ''}{t.term}</span>
                  <span className="opacity-70">IDF {t.idf}</span>
                </span>
              ))}
              {result.termTable.length === 0 && (
                <span className="text-xs text-slate-400">请输入至少 2 个字符以触发分词与倒排打分</span>
              )}
            </div>
          </div>

          {/* 文档打分排行榜 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-4 space-y-3">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              多跳召回排序（蓝色 = Hop-1 原始 BM25，紫色增益 = Hop-2 桥接扩展）
            </div>
            {result.rankedDocs.map((doc, idx) => (
              <div key={doc.id} className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-5 h-5 rounded-md bg-slate-100 dark:bg-slate-800 font-mono text-[11px] flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300">
                      {idx + 1}
                    </span>
                    <span className="font-medium text-slate-800 dark:text-slate-100 truncate">{doc.title}</span>
                    {doc.newlyRecalled && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300 shrink-0">
                        多跳新召回
                      </span>
                    )}
                  </div>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                    {doc.hop2Score.toFixed(2)}
                    {doc.deltaScore > 0 && (
                      <span className="text-violet-600 dark:text-violet-400 ml-1">(+{doc.deltaScore.toFixed(2)})</span>
                    )}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                  <div className="h-full bg-sky-500" style={{ width: `${(doc.hop1Score / maxScore) * 100}%` }} />
                  {doc.deltaScore > 0 && (
                    <div className="h-full bg-violet-500" style={{ width: `${(doc.deltaScore / maxScore) * 100}%` }} />
                  )}
                </div>
                {(doc.matchedQueryTerms.length > 0 || doc.matchedBridgeTerms.length > 0) && (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono truncate">
                    命中: {[...doc.matchedQueryTerms, ...doc.matchedBridgeTerms.map((t) => `⛓${t}`)].join(' · ')}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 8：极客代码演练场（Web Worker JS + 按需 Pyodide WASM）
// ============================================================================
interface PlaygroundPanelProps {
  code: string;
  lang: LabLanguage;
  sourceLabel?: string;
  vaultCount: number;
  onCodeChange: (code: string) => void;
  onLangChange: (lang: LabLanguage) => void;
  onToggleVault: () => void;
  onQuickSaveSnippet: () => void;
}

const PlaygroundPanel: React.FC<PlaygroundPanelProps> = ({
  code,
  lang,
  sourceLabel,
  vaultCount,
  onCodeChange,
  onLangChange,
  onToggleVault,
  onQuickSaveSnippet,
}) => {
  const { showToast } = useToast();
  const [running, setRunning] = useState(false);
  const [timeoutMs, setTimeoutMs] = useState(5000);
  const [pyState, setPyState] = useState<PyodideRuntimeState>('idle');
  const [execResult, setExecResult] = useState<SandboxExecutionResult | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  const activeJsHandleRef = useRef<ActiveExecutionHandle | null>(null);
  const pyControllerRef = useRef<PyodideSandboxController | null>(null);

  useEffect(() => {
    return () => {
      activeJsHandleRef.current?.terminate();
      pyControllerRef.current?.terminate();
    };
  }, []);

  const handleRun = useCallback(async () => {
    if (running) return;
    setRunning(true);
    setExecResult(null);

    if (lang === 'javascript') {
      const handle = runJavaScriptInWorker(code, timeoutMs);
      activeJsHandleRef.current = handle;
      const res = await handle.promise;
      activeJsHandleRef.current = null;
      setExecResult(res);
      setRunning(false);
      return;
    }

    // Python：按需创建 PyodideSandboxController（此前 0 字节网络开销）
    if (!pyControllerRef.current) {
      pyControllerRef.current = new PyodideSandboxController((st) => setPyState(st));
    }
    const res = await pyControllerRef.current.run(code, timeoutMs);
    setExecResult(res);
    setRunning(false);
  }, [code, lang, running, timeoutMs]);

  const handleTerminate = useCallback(() => {
    if (lang === 'javascript') {
      activeJsHandleRef.current?.terminate();
      activeJsHandleRef.current = null;
    } else {
      pyControllerRef.current?.terminate();
    }
    setRunning(false);
  }, [lang]);

  const handleShareUrl = async () => {
    const shareRes = buildLabShareLink(window.location.origin, {
      lang,
      code,
      title: sourceLabel,
    });
    if (!shareRes) {
      showToast('当前脚本为空或超出直链安全长度上限，建议使用「导出 .json」分享', 'error');
      return;
    }
    const ok = await copyToClipboard(shareRes.url);
    if (ok) {
      setCopiedShare(true);
      showToast(
        shareRes.tooLong
          ? '复现直链已复制（脚本较长，部分旧浏览器可能截断 URL）'
          : '已复制可复现直链到剪贴板（免登录直达运行）',
        'success',
      );
      window.setTimeout(() => setCopiedShare(false), 1800);
    }
  };

  const handleEditorKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleRun();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = `${code.slice(0, start)}  ${code.slice(end)}`;
      onCodeChange(next);
      window.requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
    }
  };

  return (
    <div className="space-y-4">
      {/* 顶部控制条 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['javascript', 'JavaScript (零下载秒开)'],
            ['python', 'Python (按需 Pyodide WASM)'],
          ] as const).map(([l, label]) => (
            <button
              key={l}
              type="button"
              onClick={() => onLangChange(l)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors border ${
                lang === l
                  ? 'bg-primary-600 text-white border-primary-600'
                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-primary-400'
              }`}
            >
              {label}
            </button>
          ))}
          {sourceLabel && (
            <span className="px-2.5 py-1 rounded-md text-[11px] bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/70">
              来源：{sourceLabel}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="超时强杀阈值"
            value={timeoutMs}
            onChange={(e) => setTimeoutMs(Number(e.target.value))}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-700 dark:text-slate-300"
          >
            <option value={3000}>超时强杀: 3s</option>
            <option value={5000}>超时强杀: 5s</option>
            <option value={12000}>超时强杀: 12s</option>
          </select>

          <button
            type="button"
            data-testid="playground-quick-save-btn"
            onClick={onQuickSaveSnippet}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            存入实验夹
          </button>

          <button
            type="button"
            onClick={onToggleVault}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            实验夹 ({vaultCount})
          </button>

          <button
            type="button"
            data-testid="playground-copy-share-btn"
            onClick={handleShareUrl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
          >
            {copiedShare ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Share2 className="w-3.5 h-3.5" />}
            {copiedShare ? '已复制直链' : '🔗 复制复现直链'}
          </button>

          {running ? (
            <button
              type="button"
              onClick={handleTerminate}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition-colors"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              强制终止
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRun}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition-colors"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {lang === 'python' ? '运行 Python' : '运行 JS'}
            </button>
          )}
        </div>
      </div>

      {/* 模板速选 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] text-slate-500 dark:text-slate-400">内置演练模板:</span>
        {PLAYGROUND_STARTERS.map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => {
              onLangChange(st.lang);
              onCodeChange(st.code);
              setExecResult(null);
            }}
            className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 hover:bg-primary-50 dark:hover:bg-primary-950/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
          >
            {st.label}
          </button>
        ))}
      </div>

      {/* Pyodide 状态提示（仅在 Python 模式显示） */}
      {lang === 'python' && (
        <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/25 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <span>
            {pyState === 'loading-runtime'
              ? '⏳ 正在独立 Worker 内按需拉取 Pyodide WebAssembly 运行时（首次约需数秒，拉取后常驻复用）...'
              : pyState === 'ready' || pyState === 'running'
                ? '✅ Pyodide WASM 隔离运行时已就绪（100% 浏览器本地计算，支持超时 terminate 防死循环）'
                : '💡 零首屏开销：仅当你点击「运行 Python」时才会按需加载 Pyodide WebAssembly 运行时（支持 Python 标准库）。'}
          </span>
          <span className="font-mono text-[11px] opacity-80">Ctrl/Cmd + Enter 快捷运行</span>
        </div>
      )}

      {/* 代码编辑区 + 控制台分栏 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800 bg-slate-950">
          <div className="px-3.5 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs font-mono text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Code2 className="w-3.5 h-3.5 text-sky-400" />
              {lang === 'python' ? 'sandbox.py' : 'sandbox.js'} · {code.split('\n').length} 行
            </span>
            <AnimatedCopyButton
              size="xs"
              variant="subtle"
              label="复制"
              copiedLabel="已复制"
              onCopy={async () => {
                const ok = await copyToClipboard(code);
                if (ok) showToast('代码已复制', 'success');
                return ok;
              }}
              className="!bg-slate-800 hover:!bg-slate-700 !text-slate-300 !border-slate-700/80"
            />
          </div>
          <textarea
            value={code}
            onChange={(e) => onCodeChange(e.target.value)}
            onKeyDown={handleEditorKeyDown}
            spellCheck={false}
            aria-label="代码编辑器"
            className="w-full h-[320px] sm:h-[360px] bg-slate-950 text-slate-100 font-mono text-[13px] leading-relaxed p-4 focus:outline-none resize-y"
          />
        </div>

        <div className="lg:col-span-5 rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800 bg-slate-950 flex flex-col">
          <div className="px-3.5 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between text-xs font-mono text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-emerald-400" />
              Worker 标准输出控制台
            </span>
            {execResult && (
              <span className={execResult.ok ? 'text-emerald-400' : 'text-rose-400'}>
                {execResult.ok ? 'OK' : execResult.timedOut ? 'TERMINATED' : 'ERR'} · {execResult.durationMs.toFixed(1)}ms
              </span>
            )}
          </div>
          <div className="flex-1 p-4 font-mono text-xs leading-relaxed overflow-auto min-h-[220px] max-h-[360px] space-y-2">
            {running && (
              <div className="text-sky-400 animate-pulse">
                {lang === 'python' && pyState === 'loading-runtime'
                  ? '正在初始化 Pyodide WASM Worker...'
                  : '正在隔离 Web Worker 中执行...'}
              </div>
            )}
            {!running && !execResult && (
              <div className="text-slate-500">
                点击右上角「{lang === 'python' ? '运行 Python' : '运行 JS'}」或按 Ctrl/Cmd + Enter 执行代码。
                所有计算均在浏览器隔离 Web Worker 内完成，0 服务器消耗。
              </div>
            )}
            {execResult?.stdout && (
              <pre className="text-emerald-300 whitespace-pre-wrap break-words">{execResult.stdout}</pre>
            )}
            {execResult?.returnValue !== undefined && (
              <div className="pt-1 border-t border-slate-800 text-sky-300">
                <span className="text-slate-500">=&gt; </span>
                {execResult.returnValue}
              </div>
            )}
            {execResult?.stderr && (
              <pre className="text-rose-400 whitespace-pre-wrap break-words">{execResult.stderr}</pre>
            )}
            {execResult && execResult.ok && !execResult.stdout && !execResult.stderr && execResult.returnValue === undefined && (
              <div className="text-slate-400">（执行成功，无标准输出）</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 9：Speculative Decoding 投机采样加速比推演器
// ============================================================================
const SpeculativeDecodingPanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [gamma, setGamma] = useState(0.1);
  const [alpha, setAlpha] = useState(0.75);
  const [lookaheadK, setLookaheadK] = useState(5);

  const result = useMemo(
    () => simulateSpeculativeDecoding({ gamma, alpha, lookaheadK }),
    [gamma, alpha, lookaheadK],
  );

  useEffect(() => {
    snapshotRef.current = {
      presetId: 'speculative-decoding',
      title: 'Speculative Decoding 投机采样加速比推演器',
      badge: '投机推理',
      params: [
        { label: '草稿耗时比 γ', value: gamma.toFixed(2) },
        { label: '接受率 α', value: alpha.toFixed(2) },
        { label: '前瞻步数 K', value: `${lookaheadK}` },
      ],
      metrics: [
        { label: '端到端加速比', value: `${result.speedup.toFixed(2)}×` },
        { label: '单轮期望 Token', value: `${result.expectedTokens.toFixed(2)} tok` },
        { label: '最优前瞻 K*', value: `K=${result.optimalK} (${result.maxSpeedup.toFixed(2)}×)` },
        { label: '盈亏平衡 α_be', value: result.breakEvenAlpha !== null ? result.breakEvenAlpha.toFixed(2) : '不可达' },
      ],
      takeaway: `当 γ=${gamma.toFixed(2)}、α=${alpha.toFixed(2)} 时，K=${lookaheadK} 单轮期望输出 ${result.expectedTokens.toFixed(2)} token，端到端加速 ${result.speedup.toFixed(2)}×（最优 K*=${result.optimalK} 可达 ${result.maxSpeedup.toFixed(2)}×）。`,
    };
  }, [snapshotRef, gamma, alpha, lookaheadK, result]);

  // 加速比 vs 前瞻步数 K SVG 画布
  const W = 520;
  const H = 220;
  const padL = 46;
  const padR = 20;
  const padT = 22;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const maxY = Math.max(2.0, Math.ceil((result.maxSpeedup + 0.4) * 2) / 2);
  const mapX = (k: number) => padL + ((k - 1) / 11) * plotW;
  const mapY = (sp: number) => padT + plotH - (Math.max(0, Math.min(maxY, sp)) / maxY) * plotH;

  const speedupPath = result.curveByK
    .map((pt, idx) => `${idx === 0 ? 'M' : 'L'}${mapX(pt.k).toFixed(1)},${mapY(pt.speedup).toFixed(1)}`)
    .join(' ');
  const breakEvenY = mapY(1.0);
  const curPt = result.curveByK[lookaheadK - 1];
  const optPt = result.curveByK[result.optimalK - 1];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">投机采样参数</h3>
            <button
              type="button"
              onClick={() => {
                setGamma(0.1);
                setAlpha(0.75);
                setLookaheadK(5);
              }}
              className="text-xs text-slate-500 hover:text-primary-600 dark:hover:text-primary-400 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置
            </button>
          </div>
          <SliderControl
            label="草稿/目标耗时比 γ = T_draft/T_target"
            value={gamma}
            min={0.02}
            max={0.5}
            step={0.01}
            displayValue={gamma.toFixed(2)}
            hint="草稿模型越小（如 0.5B 辅佐 70B），γ 越低，允许更大的前瞻步数 K"
            onChange={setGamma}
          />
          <SliderControl
            label="Token 平均接受率 α"
            value={alpha}
            min={0.3}
            max={0.95}
            step={0.01}
            displayValue={`${(alpha * 100).toFixed(0)}%`}
            hint="决定单轮期望接受长度 E[tokens] = (1 - α^(K+1)) / (1 - α)"
            onChange={setAlpha}
          />
          <SliderControl
            label="前瞻草稿步数 K"
            value={lookaheadK}
            min={1}
            max={12}
            step={1}
            displayValue={`K = ${lookaheadK}`}
            hint="K 过小浪费目标模型并行验证带宽；K 过大导致草稿串行成本超过收益"
            onChange={setLookaheadK}
          />
          <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3 text-[11px] font-mono text-slate-600 dark:text-slate-300 space-y-1">
            <div>E[tokens] = (1 - α^(K+1)) / (1 - α) = {result.expectedTokens.toFixed(3)}</div>
            <div>Cycle Cost = K·γ + 1 = {result.cycleCost.toFixed(3)} T_target</div>
            <div>Speedup = E[tokens] / (K·γ + 1) = {result.speedup.toFixed(3)}×</div>
          </div>
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricTile
              label="端到端真实加速比"
              value={`${result.speedup.toFixed(2)}×`}
              sub={result.isProfitable ? '超过 1.0× 盈利线' : '低于 1.0× 负优化'}
              tone={result.isProfitable ? 'emerald' : 'rose'}
            />
            <MetricTile
              label="期望产出 Token / 轮"
              value={`${result.expectedTokens.toFixed(2)}`}
              sub={`单轮总耗时 ${result.cycleCost.toFixed(2)}×`}
              tone="sky"
            />
            <MetricTile
              label="理论最优前瞻 K*"
              value={`K = ${result.optimalK}`}
              sub={`峰值加速 ${result.maxSpeedup.toFixed(2)}×`}
              tone="violet"
            />
            <MetricTile
              label="盈亏平衡接受率 α_be"
              value={result.breakEvenAlpha !== null ? `${(result.breakEvenAlpha * 100).toFixed(1)}%` : '不可达'}
              sub={`γ 上限 ≤ ${result.breakEvenGamma.toFixed(2)}`}
              tone={result.breakEvenAlpha !== null && alpha >= result.breakEvenAlpha ? 'emerald' : 'amber'}
            />
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                不同前瞻步数 K ∈ [1, 12] 端到端加速比与 1.0× 盈亏平衡线
              </span>
              <div className="flex items-center gap-3 text-[11px] font-mono">
                <span className="text-sky-600 dark:text-sky-400">● 当前 K={lookaheadK} ({curPt.speedup.toFixed(2)}×)</span>
                <span className="text-emerald-600 dark:text-emerald-400">★ 最优 K*={result.optimalK} ({optPt.speedup.toFixed(2)}×)</span>
              </div>
            </div>
            <svg data-lab-chart="1" viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="投机采样加速比随前瞻步数 K 演化曲线">
              {/* 盈利阴影区 (> 1.0x) */}
              <rect
                x={padL}
                y={padT}
                width={plotW}
                height={Math.max(0, breakEvenY - padT)}
                fill="#10b981"
                opacity="0.06"
              />
              {[0, 0.5, 1].map((frac) => {
                const v = maxY * frac;
                const y = mapY(v);
                return (
                  <g key={frac}>
                    <line x1={padL} y1={y} x2={W - padR} y2={y} className="stroke-slate-200 dark:stroke-slate-800" strokeDasharray="3 3" />
                    <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                      {v.toFixed(1)}×
                    </text>
                  </g>
                );
              })}
              {/* 1.0x 盈亏平衡线 */}
              <line x1={padL} y1={breakEvenY} x2={W - padR} y2={breakEvenY} stroke="#f43f5e" strokeWidth="1.4" strokeDasharray="5 4" />
              <text x={W - padR} y={breakEvenY - 5} textAnchor="end" className="fill-rose-500 text-[10px] font-mono">
                1.0× 盈亏平衡线（无加速）
              </text>

              {/* 加速比主曲线 */}
              <path d={speedupPath} fill="none" stroke="#0ea5e9" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />

              {result.curveByK.map((pt) => (
                <g key={pt.k}>
                  <circle
                    cx={mapX(pt.k)}
                    cy={mapY(pt.speedup)}
                    r={pt.k === lookaheadK ? 5.5 : pt.k === result.optimalK ? 5 : 3}
                    fill={pt.k === lookaheadK ? '#0ea5e9' : pt.k === result.optimalK ? '#10b981' : '#64748b'}
                  />
                  <text x={mapX(pt.k)} y={H - 8} textAnchor="middle" className="fill-slate-400 text-[10px] font-mono">
                    {pt.k}
                  </text>
                </g>
              ))}
              <text x={mapX(optPt.k)} y={Math.max(14, mapY(optPt.speedup) - 9)} textAnchor="middle" className="fill-emerald-600 text-[10px] font-mono">
                K*={optPt.k} ({optPt.speedup.toFixed(2)}×)
              </text>
            </svg>
          </div>

          <MiniLineChart
            title={`接受率 α ∈ [0.30, 0.95] 下的加速比与单轮期望 Token（K=${lookaheadK}, γ=${gamma.toFixed(2)}）`}
            thresholdY={1.0}
            thresholdLabel="1.0× 盈亏平衡"
            xStartLabel="α = 0.30"
            xEndLabel="α = 0.95"
            series={[
              { label: '端到端加速比 (×)', color: '#0ea5e9', values: result.curveByAlpha.map((p) => p.speedup) },
              { label: '期望输出 Token', color: '#8b5cf6', values: result.curveByAlpha.map((p) => p.expectedTokens), dashed: true },
            ]}
          />
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 10：DPO vs IPO vs SimPO vs GRPO 偏好对齐边界与奖励过优化仿真
// ============================================================================
const AlignmentBoundaryPanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [beta, setBeta] = useState(0.2);
  const [policyDeviation, setPolicyDeviation] = useState(5.0);
  const [noiseRate, setNoiseRate] = useState(0.04);
  const [simpoMargin, setSimpoMargin] = useState(1.0);

  const result = useMemo(
    () => simulateAlignmentBoundary({ beta, policyDeviation, noiseRate, simpoMargin }),
    [beta, policyDeviation, noiseRate, simpoMargin],
  );

  useEffect(() => {
    snapshotRef.current = {
      presetId: 'dpo-ipo-grpo',
      title: 'DPO vs IPO vs SimPO vs GRPO 偏好对齐边界与奖励过优化仿真',
      badge: '偏好对齐',
      params: [
        { label: '温度 β', value: beta.toFixed(2) },
        { label: '策略偏离上限 Δ', value: policyDeviation.toFixed(1) },
        { label: '标签噪声率 η', value: `${(noiseRate * 100).toFixed(0)}%` },
        { label: 'SimPO 间隔 γ', value: simpoMargin.toFixed(1) },
      ],
      metrics: [
        { label: '最优稳健策略', value: `${result.bestMethod} (Gold=${result.grpoFinalGoldReward.toFixed(2)})` },
        { label: 'DPO 过优化回撤', value: `-${result.dpoOveroptDropPct}% (KL=${result.dpoFinalKl.toFixed(2)})` },
        { label: 'IPO 理论不动点', value: `u*=${result.ipoTargetMargin.toFixed(2)}` },
        { label: 'DPO 尾部梯度饱和', value: `${result.dpoGradientSaturationPct}%` },
      ],
      takeaway: `在低噪声 η=${(noiseRate * 100).toFixed(0)}% 下，DPO 因无有限不动点产生 ${result.dpoOveroptDropPct}% 奖励过优化回撤；IPO 借二次正则锁定 u*=${result.ipoTargetMargin.toFixed(2)}，GRPO 保持最高真实奖励 ${result.grpoFinalGoldReward.toFixed(2)}。`,
    };
  }, [snapshotRef, beta, policyDeviation, noiseRate, simpoMargin, result]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">偏好对齐动力学参数</h3>
            <button
              type="button"
              onClick={() => {
                setBeta(0.2);
                setPolicyDeviation(5.0);
                setNoiseRate(0.04);
                setSimpoMargin(1.0);
              }}
              className="text-xs text-slate-500 hover:text-primary-600 dark:hover:text-primary-400 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置
            </button>
          </div>
          <SliderControl
            label="KL / 隐式奖励温度 β"
            value={beta}
            min={0.05}
            max={0.8}
            step={0.05}
            displayValue={beta.toFixed(2)}
            hint="β 越小，策略偏离参考模型越激进，越易触发 Goodhart 过优化"
            onChange={setBeta}
          />
          <SliderControl
            label="参考策略偏离预算 Δ_max"
            value={policyDeviation}
            min={1.5}
            max={8.0}
            step={0.5}
            displayValue={`Δ = ${policyDeviation.toFixed(1)}`}
            onChange={setPolicyDeviation}
          />
          <SliderControl
            label="偏好标签噪声率 η"
            value={noiseRate}
            min={0}
            max={0.35}
            step={0.01}
            displayValue={`${(noiseRate * 100).toFixed(0)}%`}
            hint="η=0（确定性偏好）时 DPO 最优解推向 +∞，过优化回撤最剧烈"
            onChange={setNoiseRate}
          />
          <SliderControl
            label="SimPO 目标奖励间隔 γ"
            value={simpoMargin}
            min={0.2}
            max={2.0}
            step={0.1}
            displayValue={simpoMargin.toFixed(1)}
            hint="SimPO 省去参考模型显存，依靠 γ 显式拉开胜负回复间隔"
            onChange={setSimpoMargin}
          />
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricTile
              label="DPO 过优化回撤"
              value={`-${result.dpoOveroptDropPct}%`}
              sub={`终态 Gold ${result.dpoFinalGoldReward.toFixed(2)}`}
              tone={result.dpoOveroptDropPct >= 8 ? 'rose' : 'amber'}
            />
            <MetricTile
              label="IPO 有限不动点 u*"
              value={result.ipoTargetMargin.toFixed(2)}
              sub={`终态 Gold ${result.ipoFinalGoldReward.toFixed(2)}`}
              tone="emerald"
            />
            <MetricTile
              label="GRPO 终态真实奖励"
              value={result.grpoFinalGoldReward.toFixed(2)}
              sub={`KL ${result.grpoFinalKl.toFixed(2)} · 最稳健`}
              tone="sky"
            />
            <MetricTile
              label="DPO 尾部梯度饱和"
              value={`${result.dpoGradientSaturationPct}%`}
              sub={`SimPO Gold ${result.simpoFinalGoldReward.toFixed(2)}`}
              tone="violet"
            />
          </div>

          <MiniLineChart
            title="40 步对齐训练真实 Gold Reward 演化（观察 DPO 倒 U 过优化 vs IPO / GRPO 稳健高原）"
            height={210}
            xStartLabel="Step 1"
            xEndLabel="Step 40"
            series={[
              { label: 'GRPO (组归一化+KL)', color: '#0ea5e9', values: result.trainingCurve.map((s) => s.grpoGoldReward) },
              { label: 'IPO (二次正则)', color: '#10b981', values: result.trainingCurve.map((s) => s.ipoGoldReward) },
              { label: 'SimPO (无参考模型)', color: '#8b5cf6', values: result.trainingCurve.map((s) => s.simpoGoldReward), dashed: true },
              { label: 'DPO (确定性偏好易过优化)', color: '#f43f5e', values: result.trainingCurve.map((s) => s.dpoGoldReward), dashed: true },
            ]}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <MiniLineChart
              title="有效更新梯度随偏好间隔 u 演化（负值 = 正则拉回）"
              thresholdY={0}
              thresholdLabel="零梯度平衡线"
              xStartLabel="u = -1.0"
              xEndLabel={`u = ${policyDeviation.toFixed(1)}`}
              series={[
                { label: 'DPO 梯度', color: '#f43f5e', values: result.marginCurve.map((p) => p.dpoGrad) },
                { label: 'IPO 二次恢复梯度', color: '#10b981', values: result.marginCurve.map((p) => p.ipoGrad) },
                { label: 'GRPO 锚定梯度', color: '#0ea5e9', values: result.marginCurve.map((p) => p.grpoGrad), dashed: true },
              ]}
            />
            <MiniLineChart
              title="策略 KL 散度漂移轨迹（越低越不易偏离基座）"
              xStartLabel="Step 1"
              xEndLabel="Step 40"
              series={[
                { label: 'DPO KL', color: '#f43f5e', values: result.trainingCurve.map((s) => s.dpoKl), dashed: true },
                { label: 'SimPO KL', color: '#8b5cf6', values: result.trainingCurve.map((s) => s.simpoKl), dashed: true },
                { label: 'IPO KL', color: '#10b981', values: result.trainingCurve.map((s) => s.ipoKl) },
                { label: 'GRPO KL', color: '#0ea5e9', values: result.trainingCurve.map((s) => s.grpoKl) },
              ]}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 11：LoRA / DoRA / QLoRA 低秩微调 Rank 奇异值能量截断与显存推演
// ============================================================================
const LORA_MODEL_SIZES = [7, 14, 32, 70] as const;

const LoraSvdMemoryPanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [rank, setRank] = useState<LoraRankOption>(16);
  const [alpha, setAlpha] = useState(32);
  const [modelParamsB, setModelParamsB] = useState<number>(14);
  const [spectrumDecay, setSpectrumDecay] = useState(1.05);
  const [adaptedModulesPerLayer, setAdaptedModulesPerLayer] = useState<4 | 7>(7);

  const result = useMemo(
    () => simulateLoraSvdMemory({ rank, alpha, modelParamsB, spectrumDecay, adaptedModulesPerLayer }),
    [rank, alpha, modelParamsB, spectrumDecay, adaptedModulesPerLayer],
  );

  useEffect(() => {
    snapshotRef.current = {
      presetId: 'lora-svd-memory',
      title: 'LoRA / DoRA / QLoRA 低秩微调 Rank 奇异值能量截断与显存推演',
      badge: '参数高效微调',
      params: [
        { label: '模型规模', value: `${modelParamsB}B` },
        { label: 'Rank r / Alpha', value: `r=${rank} / α=${alpha} (scale=${result.loraScaling})` },
        { label: '谱衰减指数 p', value: spectrumDecay.toFixed(2) },
        { label: '注入模块', value: adaptedModulesPerLayer === 7 ? 'All-Linear (7)' : 'Attention (4)' },
      ],
      metrics: [
        { label: '保留奇异值谱能量', value: `${result.retainedEnergyPct}%` },
        { label: '可训练参数占比', value: `${result.trainablePct}% (${result.trainableParamsM}M)` },
        { label: 'QLoRA vs 全参显存', value: `${result.qloraVramGB} GB vs ${result.fullFtVramGB} GB (省 ${result.qloraVramSavedPct}%)` },
      ],
      takeaway: `${modelParamsB}B 模型在 Rank r=${rank} 下仅微调 ${result.trainablePct}% 参数即可保留 ${result.retainedEnergyPct}% 奇异值谱能量，QLoRA 显存 ${result.qloraVramGB} GB（较全参节省 ${result.qloraVramSavedPct}%）。`,
    };
  }, [snapshotRef, rank, alpha, modelParamsB, spectrumDecay, adaptedModulesPerLayer, result]);

  // 奇异值谱截断 SVG
  const W = 520;
  const H = 215;
  const padL = 44;
  const padR = 44;
  const padT = 20;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const count = result.singularValues.length;
  const barW = Math.max(2, plotW / count - 1.2);
  const cutoffX = padL + (Math.min(rank, count) / count) * plotW;

  const cumEnergyPath = result.singularValues
    .map((pt, idx) => {
      const x = padL + ((idx + 0.5) / count) * plotW;
      const y = padT + plotH * (1 - pt.cumulativeEnergyPct / 100);
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const vramBars = [
    { label: 'Full FT (BF16+AdamW)', gb: result.fullFtVramGB, color: 'bg-rose-500', note: '16 B/param' },
    { label: `DoRA (r=${rank}, BF16)`, gb: result.doraVramGB, color: 'bg-violet-500', note: `+${result.doraExtraMagnitudeParamsM}M 幅度向量` },
    { label: `LoRA (r=${rank}, BF16)`, gb: result.loraVramGB, color: 'bg-sky-500', note: `省 ${result.loraVramSavedPct}%` },
    { label: `QLoRA (r=${rank}, NF4)`, gb: result.qloraVramGB, color: 'bg-emerald-500', note: `省 ${result.qloraVramSavedPct}%` },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">低秩分解与模型配置</h3>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">低秩维度 Rank r</span>
            <div className="grid grid-cols-3 gap-1.5">
              {LORA_RANK_OPTIONS.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRank(r)}
                  className={`py-1.5 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                    rank === r
                      ? 'bg-primary-600 text-white border-primary-600'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-primary-400'
                  }`}
                >
                  r = {r}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">基座模型规模</span>
            <div className="grid grid-cols-4 gap-1.5">
              {LORA_MODEL_SIZES.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setModelParamsB(b)}
                  className={`py-1 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                    modelParamsB === b
                      ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900 border-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  {b}B
                </button>
              ))}
            </div>
          </div>

          <SliderControl
            label="缩放因子 Alpha (α)"
            value={alpha}
            min={4}
            max={256}
            step={4}
            displayValue={`α = ${alpha}`}
            hint={`标准 LoRA α/r = ${result.loraScaling} · rsLoRA α/√r = ${result.rsLoraScaling}`}
            onChange={setAlpha}
          />
          <SliderControl
            label="ΔW 奇异值谱衰减指数 p"
            value={spectrumDecay}
            min={0.45}
            max={1.8}
            step={0.05}
            displayValue={`σ_i ∝ i^-${spectrumDecay.toFixed(2)}`}
            hint="p 越大表示任务固有秩越低（指令风格微调）；p 越小表示领域知识注入需更高 r"
            onChange={setSpectrumDecay}
          />

          <div className="grid grid-cols-2 gap-1.5 pt-1">
            {([
              [4, '仅 Attention (4 矩阵)'],
              [7, 'All-Linear (7 矩阵)'],
            ] as const).map(([cnt, lbl]) => (
              <button
                key={cnt}
                type="button"
                onClick={() => setAdaptedModulesPerLayer(cnt)}
                className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                  adaptedModulesPerLayer === cnt
                    ? 'bg-primary-50 dark:bg-primary-950/50 border-primary-400 text-primary-700 dark:text-primary-300'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricTile
              label="保留谱能量 (Frobenius²)"
              value={`${result.retainedEnergyPct}%`}
              sub={`截断尾损 ${result.truncatedEnergyPct}%`}
              tone="emerald"
            />
            <MetricTile
              label="可训练参数占比"
              value={`${result.trainablePct}%`}
              sub={`${result.trainableParamsM}M / ${modelParamsB}B`}
              tone="sky"
            />
            <MetricTile
              label="QLoRA 总微调显存"
              value={`${result.qloraVramGB} GB`}
              sub={`较全参省 ${result.qloraVramSavedPct}%`}
              tone="emerald"
            />
            <MetricTile
              label="LoRA 有效缩放 α/r"
              value={`${result.loraScaling}×`}
              sub={`rsLoRA α/√r = ${result.rsLoraScaling}`}
              tone="violet"
            />
          </div>

          {/* 奇异值谱衰减与 Rank r 截断图 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                权重增量 ΔW 奇异值谱截断（绿柱 = Rank r={rank} 保留，灰柱 = 低秩截断尾，蓝线 = 累计能量 %）
              </span>
              <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                保留 {result.retainedEnergyPct}%
              </span>
            </div>
            <svg data-lab-chart="1" viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="LoRA 奇异值谱能量截断图">
              {[0, 0.5, 1].map((t) => {
                const y = padT + plotH * (1 - t);
                return (
                  <g key={t}>
                    <line x1={padL} y1={y} x2={W - padR} y2={y} className="stroke-slate-200 dark:stroke-slate-800" strokeDasharray="3 3" />
                    <text x={padL - 6} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                      {t.toFixed(1)}
                    </text>
                    <text x={W - padR + 6} y={y + 3} textAnchor="start" className="fill-sky-600 text-[10px] font-mono">
                      {Math.round(t * 100)}%
                    </text>
                  </g>
                );
              })}

              {result.singularValues.map((pt, idx) => {
                const x = padL + (idx / count) * plotW;
                const h = Math.max(1.5, pt.sigma * plotH);
                return (
                  <rect
                    key={pt.index}
                    x={x}
                    y={padT + plotH - h}
                    width={barW}
                    height={h}
                    rx={1}
                    fill={pt.retained ? '#10b981' : '#94a3b8'}
                    opacity={pt.retained ? 0.85 : 0.35}
                  />
                );
              })}

              {/* 累计谱能量曲线 */}
              <path d={cumEnergyPath} fill="none" stroke="#0ea5e9" strokeWidth="2.2" />

              {/* Rank r 截断竖线 */}
              <line x1={cutoffX} y1={padT} x2={cutoffX} y2={padT + plotH} stroke="#f43f5e" strokeWidth="1.5" strokeDasharray="4 3" />
              <text
                x={Math.min(W - padR - 6, cutoffX + 4)}
                y={padT + 12}
                className="fill-rose-500 text-[10px] font-mono"
              >
                Rank r={rank}
              </text>

              <text x={padL} y={H - 7} className="fill-slate-400 text-[10px] font-mono">σ₁</text>
              <text x={W - padR} y={H - 7} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">σ_{count}</text>
            </svg>
          </div>

          {/* 4 方案显存横向对比 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-4 space-y-2.5">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Full FT vs DoRA vs LoRA vs QLoRA 总微调显存占用（{modelParamsB}B 基座，r={rank}）
            </div>
            {vramBars.map((bar) => (
              <div key={bar.label} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-200">{bar.label}</span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {bar.gb.toFixed(1)} GB <span className="text-[11px] text-slate-400">({bar.note})</span>
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${bar.color}`}
                    style={{ width: `${Math.min(100, (bar.gb / Math.max(1, result.fullFtVramGB)) * 100)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验 12：Transformer 深层残差流稳定性（Post-LN vs Pre-LN vs DeepNorm / Pre-RMSNorm）
// ============================================================================
const TransformerNormFlowPanel: React.FC<LabPanelSnapshotProps> = ({ snapshotRef }) => {
  const [numLayers, setNumLayers] = useState(64);
  const [initScale, setInitScale] = useState(1.0);
  const [sublayerGain, setSublayerGain] = useState(1.0);

  const result = useMemo(
    () => simulateTransformerNormFlow({ numLayers, initScale, sublayerGain }),
    [numLayers, initScale, sublayerGain],
  );

  useEffect(() => {
    snapshotRef.current = {
      presetId: 'transformer-norm-flow',
      title: 'Transformer 深层残差流稳定性（Post-LN vs Pre-LN vs DeepNorm / Pre-RMSNorm）',
      badge: '深层架构',
      params: [
        { label: '网络层数 L', value: `${numLayers} 层` },
        { label: '初始化缩放 σ_init', value: initScale.toFixed(2) },
        { label: '子层增益', value: sublayerGain.toFixed(2) },
      ],
      metrics: [
        { label: 'Post-LN 第 1 层梯度', value: `${result.postLnBottomGrad.toFixed(4)} (${result.postLnCollapsed ? '已梯度消失' : '尚存'})` },
        { label: 'Pre-RMSNorm 第 1 层梯度', value: `${result.preRmsBottomGrad.toFixed(4)} (跨层比 ${result.preRmsGradSpreadRatio}×)` },
        { label: 'Pre-LN vs Pre-RMS 顶层方差', value: `${result.preLnTopActVar.toFixed(1)} vs ${result.preRmsTopActVar.toFixed(2)}` },
      ],
      takeaway: `L=${numLayers} 层深网中，Post-LN 底层梯度衰减至 ${result.postLnBottomGrad.toFixed(4)}（跨层比 ${result.postLnGradSpreadRatio}×）；Pre-RMSNorm 叠加深度残差缩放将梯度稳在 ${result.preRmsBottomGrad.toFixed(3)} 且顶层激活方差受控于 ${result.preRmsTopActVar.toFixed(2)}。`,
    };
  }, [snapshotRef, numLayers, initScale, sublayerGain, result]);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-4 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">深层残差流参数</h3>
            <button
              type="button"
              onClick={() => {
                setNumLayers(64);
                setInitScale(1.0);
                setSublayerGain(1.0);
              }}
              className="text-xs text-slate-500 hover:text-primary-600 dark:hover:text-primary-400 inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重置
            </button>
          </div>
          <SliderControl
            label="Transformer 网络层数 L"
            value={numLayers}
            min={12}
            max={128}
            step={4}
            displayValue={`${numLayers} 层`}
            hint="L≥48 时 Post-LN 底层梯度呈指数坍缩；Llama-4 / 70B+ 百层大模型必用 Pre-RMSNorm"
            onChange={setNumLayers}
          />
          <SliderControl
            label="子层初始化缩放 σ_init"
            value={initScale}
            min={0.5}
            max={1.8}
            step={0.05}
            displayValue={initScale.toFixed(2)}
            hint="增大初始化方差会加剧 Post-LN 雅可比衰减与 Pre-LN 顶层激活膨胀"
            onChange={setInitScale}
          />
          <SliderControl
            label="Attention / FFN 残差支路增益"
            value={sublayerGain}
            min={0.5}
            max={1.5}
            step={0.05}
            displayValue={sublayerGain.toFixed(2)}
            onChange={setSublayerGain}
          />
          <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3 text-[11px] font-mono text-slate-600 dark:text-slate-300 space-y-1">
            <div>DeepNorm α = (2L)^(1/4) = {result.deepNormAlpha}</div>
            <div>DeepNorm β = (8L)^(-1/4) = {result.deepNormBeta}</div>
            <div>Post-LN 底层状态: {result.postLnCollapsed ? '⚠️ 梯度消失 (<0.08)' : '正常传播'}</div>
          </div>
        </div>

        <div className="lg:col-span-8 space-y-4 min-w-0">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <MetricTile
              label="Post-LN 第 1 层梯度"
              value={result.postLnBottomGrad.toFixed(4)}
              sub={`跨层衰减 ${result.postLnGradSpreadRatio}×`}
              tone={result.postLnCollapsed ? 'rose' : 'amber'}
            />
            <MetricTile
              label="Pre-RMSNorm 底层梯度"
              value={result.preRmsBottomGrad.toFixed(3)}
              sub={`跨层波动仅 ${result.preRmsGradSpreadRatio}×`}
              tone="emerald"
            />
            <MetricTile
              label="DeepNorm 底层梯度"
              value={result.deepNormBottomGrad.toFixed(3)}
              sub={`α=${result.deepNormAlpha} / β=${result.deepNormBeta}`}
              tone="violet"
            />
            <MetricTile
              label="顶层激活方差 (Pre-RMS)"
              value={result.preRmsTopActVar.toFixed(2)}
              sub={`朴素 Pre-LN: ${result.preLnTopActVar.toFixed(1)}`}
              tone="sky"
            />
          </div>

          <MiniLineChart
            title={`反向梯度范数 ‖∂L/∂h_ℓ‖ 层深演化（Layer 1 → Layer ${numLayers}，越平直越易训练）`}
            height={210}
            thresholdY={0.1}
            thresholdLabel="0.1 梯度消失警戒线"
            xStartLabel="Layer 1 (底层)"
            xEndLabel={`Layer ${numLayers} (顶层)`}
            series={[
              { label: 'Pre-RMSNorm (+1/√2L)', color: '#10b981', values: result.layers.map((p) => p.preRmsGradNorm) },
              { label: 'DeepNorm (α, β)', color: '#8b5cf6', values: result.layers.map((p) => p.deepNormGradNorm) },
              { label: 'Pre-LN', color: '#0ea5e9', values: result.layers.map((p) => p.preLnGradNorm), dashed: true },
              { label: 'Post-LN (底层坍缩)', color: '#f43f5e', values: result.layers.map((p) => p.postLnGradNorm), dashed: true },
            ]}
          />

          <MiniLineChart
            title={`前向残差流激活方差 Var(h_ℓ) 层深演化（观察 Pre-LN 线性膨胀 vs Pre-RMSNorm 受控增长）`}
            height={185}
            xStartLabel="Layer 1"
            xEndLabel={`Layer ${numLayers}`}
            series={[
              { label: 'Pre-LN (无深度缩放)', color: '#f59e0b', values: result.layers.map((p) => p.preLnActVar), dashed: true },
              { label: 'Pre-RMSNorm (深度缩放)', color: '#10b981', values: result.layers.map((p) => p.preRmsActVar) },
              { label: 'DeepNorm', color: '#8b5cf6', values: result.layers.map((p) => p.deepNormActVar) },
              { label: 'Post-LN', color: '#64748b', values: result.layers.map((p) => p.postLnActVar), dashed: true },
            ]}
          />
        </div>
      </div>
    </div>
  );
};

// ============================================================================
// 实验图表 2× Retina PNG 导出器（原生 SVG + 参数水印 → Canvas 2x → PNG）
// ============================================================================
function buildFallbackMetricsSvg(snapshot: LabExportSnapshot): { innerMarkup: string; width: number; height: number } {
  const width = 520;
  const height = 190;
  const rows = snapshot.metrics.slice(0, 4);
  const bars = rows
    .map((m, i) => {
      const y = 30 + i * 38;
      const safeLabel = m.label.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const safeVal = m.value.replace(/&/g, '&amp;').replace(/</g, '&lt;');
      return `<rect x="20" y="${y}" width="480" height="28" rx="6" fill="#0ea5e9" opacity="0.12" />
        <text x="32" y="${y + 18}" font-size="12" font-weight="600" class="fill-slate-700">${safeLabel}</text>
        <text x="488" y="${y + 18}" text-anchor="end" font-size="12" font-weight="700" class="font-mono fill-sky-600">${safeVal}</text>`;
    })
    .join('');
  return { innerMarkup: bars, width, height };
}

async function exportLabChartAsRetinaPng(
  containerEl: HTMLElement | null,
  snapshot: LabExportSnapshot,
): Promise<boolean> {
  const isDark = document.documentElement.classList.contains('dark');
  const chartSvg = containerEl?.querySelector('svg[data-lab-chart="1"]') as SVGSVGElement | null;

  let innerMarkup: string;
  let vb = { width: 520, height: 220 };

  if (chartSvg) {
    const vbAttr = chartSvg.getAttribute('viewBox');
    if (vbAttr) {
      const parts = vbAttr.trim().split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
        vb = { width: parts[2], height: parts[3] };
      }
    }
    innerMarkup = chartSvg.innerHTML;
  } else {
    const fallback = buildFallbackMetricsSvg(snapshot);
    innerMarkup = fallback.innerMarkup;
    vb = { width: fallback.width, height: fallback.height };
  }

  const { svgMarkup, width, height } = buildCompositeLabExportSvg(innerMarkup, vb, snapshot, isDark);
  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('SVG 光栅化失败'));
      el.src = blobUrl;
    });

    const scale = 2; // 2× Retina 高清导出
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);

    const pngUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = `devlog-lab-${snapshot.presetId}-2x.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

// ============================================================================
// 主页面：CodeLab (/lab) —— 12 大前沿仿真 4×3 满格矩阵
// ============================================================================
const PRESET_ICONS: Record<LabPresetId, React.ReactNode> = {
  'muon-vs-adamw': <Activity className="w-4 h-4" />,
  'grpo-vs-ppo': <Sparkles className="w-4 h-4" />,
  'llm-memory-roofline': <Cpu className="w-4 h-4" />,
  'flash-attention': <Layers className="w-4 h-4" />,
  'chunked-prefill': <Zap className="w-4 h-4" />,
  'gridworld-rl': <Grid3X3 className="w-4 h-4" />,
  'sag2-bm25': <Search className="w-4 h-4" />,
  playground: <Terminal className="w-4 h-4" />,
  'speculative-decoding': <Gauge className="w-4 h-4" />,
  'dpo-ipo-grpo': <Scale className="w-4 h-4" />,
  'lora-svd-memory': <Sliders className="w-4 h-4" />,
  'transformer-norm-flow': <GitBranch className="w-4 h-4" />,
};

const NEW_PRO_IDS = new Set<LabPresetId>([
  'speculative-decoding',
  'dpo-ipo-grpo',
  'lora-svd-memory',
  'transformer-norm-flow',
]);

const CodeLab: React.FC = () => {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialUrlState = useMemo(() => {
    const rawShare = searchParams.get('share');
    if (rawShare) {
      const decoded = decodeSharePayload(rawShare);
      if (decoded && decoded.kind === 'lab') {
        return {
          preset: 'playground' as LabPresetId,
          lang: decoded.lang,
          code: decoded.code,
          sourceLabel: decoded.title || '复现直链',
          title: decoded.title || '',
          tags: (decoded.tags ?? []).join(', '),
        };
      }
      return {
        preset: 'playground' as LabPresetId,
        lang: 'javascript' as LabLanguage,
        code: PLAYGROUND_STARTERS[0].code,
        sourceLabel: undefined as string | undefined,
        title: '',
        tags: '',
      };
    }

    const p = searchParams.get('preset');
    let preset: LabPresetId = 'muon-vs-adamw';
    if (isLabPresetId(p)) {
      preset = p;
    } else if (searchParams.get('code') || searchParams.get('sid') || searchParams.get('lang')) {
      preset = 'playground';
    }
    return {
      preset,
      lang: 'javascript' as LabLanguage,
      code: PLAYGROUND_STARTERS[0].code,
      sourceLabel: undefined as string | undefined,
      title: '',
      tags: '',
    };
    // 仅首次挂载读取初始 URL 视图，后续变更由下方 effect 统一响应
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [activePreset, setActivePreset] = useState<LabPresetId>(initialUrlState.preset);
  const [pgLang, setPgLang] = useState<LabLanguage>(initialUrlState.lang);
  const [pgCode, setPgCode] = useState<string>(initialUrlState.code);
  const [sourceLabel, setSourceLabel] = useState<string | undefined>(initialUrlState.sourceLabel);
  const [exportingPng, setExportingPng] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [copiedLabShare, setCopiedLabShare] = useState(false);
  const [panelRevealOpacity, setPanelRevealOpacity] = useState(1);
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  // 切换仿真实验时以 evalEditorialEase 平滑过渡面板可见度
  useEffect(() => {
    if (isMotionOff) {
      setPanelRevealOpacity(1);
      return;
    }
    return animateNumericValue(0.86, 1, 240, setPanelRevealOpacity, evalEditorialEase);
  }, [activePreset, isMotionOff]);

  // Wave 14：本地个人实验代码保险箱（devlog:lab-snippets:v1，上限 50 LRU）
  const [labVault, setLabVault] = useState<LabSnippet[]>(() => loadLabSnippets());
  const [vaultOpen, setVaultOpen] = useState(false);
  const [snippetTitleInput, setSnippetTitleInput] = useState<string>(initialUrlState.title);
  const [snippetTagsInput, setSnippetTagsInput] = useState<string>(initialUrlState.tags);

  const panelContainerRef = useRef<HTMLDivElement | null>(null);
  const snapshotRef = useRef<LabExportSnapshot | null>(null);
  const vaultImportInputRef = useRef<HTMLInputElement | null>(null);
  const lastAppliedShareRef = useRef<string | null>(null);

  useEffect(() => {
    document.title = '交互科学实验室 · DevLog';
  }, []);

  // 响应外部带参跳转（支持 /lab?share=... 免后端直链与文章代码块 /lab?lang=python&code=...）
  useEffect(() => {
    const shareParam = searchParams.get('share');
    const sid = searchParams.get('sid');
    const codeParam = searchParams.get('code');
    const langParam = searchParams.get('lang');
    const fromParam = searchParams.get('from') || undefined;
    const presetParam = searchParams.get('preset');

    if (shareParam) {
      if (lastAppliedShareRef.current === shareParam) return;
      lastAppliedShareRef.current = shareParam;
      const decoded = decodeSharePayload(shareParam);
      if (decoded && decoded.kind === 'lab') {
        setActivePreset('playground');
        setPgLang(decoded.lang);
        setPgCode(decoded.code);
        setSourceLabel(decoded.title || '复现直链');
        setSnippetTitleInput(decoded.title || '');
        setSnippetTagsInput((decoded.tags ?? []).join(', '));
        showToast(
          `已从复现直链自动回填实验${decoded.title ? `「${decoded.title}」` : ''}`,
          'success',
        );
      } else {
        showToast('复现直链无效或超出安全长度上限，已保留当前代码', 'error');
      }
      return;
    }

    lastAppliedShareRef.current = null;

    if (sid) {
      const stored = readStoredLabSnippet(sid);
      if (stored) {
        setActivePreset('playground');
        setPgLang(stored.lang);
        setPgCode(stored.code);
        setSourceLabel(stored.source || fromParam);
        return;
      }
    }

    if (codeParam) {
      const decoded = decodeCodeFromUrl(codeParam);
      if (decoded) {
        setActivePreset('playground');
        setPgLang(normalizeLabLanguage(langParam) ?? 'javascript');
        setPgCode(decoded);
        setSourceLabel(fromParam);
        return;
      }
    }

    if (isLabPresetId(presetParam)) {
      setActivePreset(presetParam);
      const normLang = normalizeLabLanguage(langParam);
      if (presetParam === 'playground' && normLang) {
        setPgLang(normLang);
      }
    }
  }, [searchParams, showToast]);

  const selectPreset = useCallback(
    (id: LabPresetId) => {
      setActivePreset(id);
      const next = new URLSearchParams(searchParams);
      next.set('preset', id);
      if (id !== 'playground') {
        next.delete('code');
        next.delete('sid');
        next.delete('from');
        next.delete('share');
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const currentMeta = useMemo(
    () => ALL_LAB_PRESETS.find((p) => p.id === activePreset) ?? ALL_LAB_PRESETS[0],
    [activePreset],
  );

  const resolveShareableScript = useCallback(() => {
    if (activePreset === 'playground') {
      return {
        lang: pgLang,
        code: pgCode,
        title: snippetTitleInput.trim() || sourceLabel || `${pgLang === 'python' ? 'Python' : 'JS'} 实验脚本`,
        tags: parseTagsInput(snippetTagsInput),
      };
    }
    return {
      lang: currentMeta.playgroundLang,
      code: currentMeta.playgroundSnippet,
      title: snippetTitleInput.trim() || currentMeta.shortTitle,
      tags: parseTagsInput(snippetTagsInput).length > 0
        ? parseTagsInput(snippetTagsInput)
        : [currentMeta.badge, currentMeta.category],
    };
  }, [activePreset, pgLang, pgCode, snippetTitleInput, snippetTagsInput, sourceLabel, currentMeta]);

  const handleSaveToVault = useCallback(() => {
    const target = resolveShareableScript();
    const { saved, items } = saveLabSnippet({
      title: target.title,
      lang: target.lang,
      code: target.code,
      tags: target.tags,
    });
    if (!saved) {
      showToast('当前实验代码为空，无法存入实验夹', 'error');
      return;
    }
    setLabVault(items);
    setSnippetTitleInput('');
    setSnippetTagsInput('');
    setVaultOpen(true);
    showToast(`已保存「${saved.title}」到本地实验夹（${items.length}/${VAULT_MAX_ITEMS}）`, 'success');
  }, [resolveShareableScript, showToast]);

  const handleLoadVaultSnippet = useCallback(
    (snippet: LabSnippet) => {
      const next = touchLabSnippet(snippet.id);
      setLabVault(next);
      setActivePreset('playground');
      setPgLang(snippet.lang);
      setPgCode(snippet.code);
      setSourceLabel(snippet.title);
      setSnippetTitleInput(snippet.title);
      setSnippetTagsInput(snippet.tags.join(', '));
      showToast(`已载入实验「${snippet.title}」到沙箱`, 'info');
    },
    [showToast],
  );

  const handleDeleteVaultSnippet = useCallback(
    (snippet: LabSnippet) => {
      const next = deleteLabSnippet(snippet.id);
      setLabVault(next);
      showToast(`已从实验夹移除「${snippet.title}」`, 'info');
    },
    [showToast],
  );

  const handleCopyLabShareLink = useCallback(async () => {
    const target = resolveShareableScript();
    const shareRes = buildLabShareLink(window.location.origin, {
      lang: target.lang,
      code: target.code,
      title: target.title,
      tags: target.tags,
    });
    if (!shareRes) {
      showToast('当前脚本为空或超出直链安全长度上限，请使用「导出 .json」备份分享', 'error');
      return;
    }
    const ok = await copyToClipboard(shareRes.url);
    if (ok) {
      setCopiedLabShare(true);
      showToast(
        shareRes.tooLong
          ? '复现直链已复制（代码较长，部分旧浏览器可能截断 URL）'
          : `已复制「${target.title}」复现直链（免后端直开运行）`,
        'success',
      );
      window.setTimeout(() => setCopiedLabShare(false), 1800);
    }
  }, [resolveShareableScript, showToast]);

  const handleCopySnippetShareLink = useCallback(
    async (snippet: LabSnippet) => {
      const shareRes = buildLabShareLink(window.location.origin, {
        lang: snippet.lang,
        code: snippet.code,
        title: snippet.title,
        tags: snippet.tags,
        note: snippet.note || undefined,
      });
      if (!shareRes) {
        showToast('该脚本超出 URL 安全长度上限，请使用导出 JSON 分享', 'error');
        return;
      }
      const ok = await copyToClipboard(shareRes.url);
      if (ok) {
        showToast(`已复制「${snippet.title}」的复现直链`, 'success');
      }
    },
    [showToast],
  );

  const handleExportVaultJson = useCallback(() => {
    const jsonText = serializeVaultBundle();
    const ok = downloadVaultJsonFile(jsonText, 'devlog-lab-studio-vault');
    if (ok) {
      showToast('已导出实验夹与蓝图合并备份包（.json）', 'success');
    } else {
      showToast('当前环境不支持文件下载', 'error');
    }
  }, [showToast]);

  const handleImportVaultFile = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const text = await file.text();
        const res = importVaultBundle(text);
        if (!res.ok) {
          showToast(res.error || '备份文件导入失败', 'error');
          return;
        }
        setLabVault(res.labSnippets);
        showToast(
          `导入成功：新增/合并 ${res.importedLab} 条实验脚本、${res.importedStudio} 条工坊蓝图`,
          'success',
        );
      } catch {
        showToast('读取备份文件失败，请确认文件为有效 UTF-8 JSON', 'error');
      }
    },
    [showToast],
  );

  const openCurrentInPlayground = () => {
    setPgLang(currentMeta.playgroundLang);
    setPgCode(currentMeta.playgroundSnippet);
    setSourceLabel(currentMeta.shortTitle);
    selectPreset('playground');
  };

  const getActiveSnapshot = useCallback((): LabExportSnapshot => {
    if (snapshotRef.current && snapshotRef.current.presetId === activePreset) {
      return snapshotRef.current;
    }
    return {
      presetId: currentMeta.id,
      title: currentMeta.title,
      badge: currentMeta.badge,
      params: [{ label: '模式', value: currentMeta.category }],
      metrics: [{ label: '实验', value: currentMeta.shortTitle }],
      takeaway: currentMeta.subtitle,
    };
  }, [activePreset, currentMeta]);

  const handleExportPng = async () => {
    if (exportingPng) return;
    setExportingPng(true);
    try {
      const ok = await exportLabChartAsRetinaPng(panelContainerRef.current, getActiveSnapshot());
      if (ok) {
        showToast('已导出 2× Retina 高清实验图表 PNG', 'success');
      } else {
        showToast('当前环境不支持 Canvas 导出', 'error');
      }
    } catch {
      showToast('导出实验图表失败，请重试', 'error');
    } finally {
      setExportingPng(false);
    }
  };

  const handleCopyMarkdown = async () => {
    const pageUrl = typeof window !== 'undefined' ? window.location.href : undefined;
    const md = formatLabMarkdownSummary(getActiveSnapshot(), pageUrl);
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedSummary(true);
      showToast('已复制当前实验结论摘要（Markdown）', 'success');
      window.setTimeout(() => setCopiedSummary(false), 1800);
    }
  };

  return (
    <div className="min-h-screen overflow-x-hidden pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 space-y-5">
        {/* 顶部极简实验室标题栏 */}
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 sm:p-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-800/70">
                  <FlaskConical className="w-3.5 h-3.5" />
                  AI / 系统科学交互实验室 2.0
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60">
                  <ShieldCheck className="w-3 h-3" />
                  12 大对称仿真 · 100% 浏览器端隔离
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                DevLog Interactive Lab
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                把 2026 前沿论文公式与推理系统工程搬进浏览器：12 组满格对称实时仿真沙盒（覆盖投机采样、DPO/IPO/GRPO 对齐、LoRA 奇异值谱、百层残差梯度流、Muon/FlashAttention/MLA）+ 2× PNG 快照导出与双引擎 Web Worker 代码演练场。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="lab-vault-toggle-btn"
                aria-expanded={vaultOpen}
                onClick={() => setVaultOpen((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                  vaultOpen
                    ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400'
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>💾 我的实验夹 (<RollingNumber value={labVault.length} />)</span>
              </button>
              <m.button
                type="button"
                whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                data-testid="lab-copy-share-link-btn"
                onClick={handleCopyLabShareLink}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
              >
                <AnimatePresence mode="wait" initial={false}>
                  {copiedLabShare ? (
                    <m.span
                      key="share-ok"
                      initial={isMotionOff ? false : { scale: 0.55, opacity: 0, rotate: -18 }}
                      animate={{ scale: 1, opacity: 1, rotate: 0 }}
                      exit={isMotionOff ? undefined : { scale: 0.7, opacity: 0 }}
                      transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE}
                      className="inline-flex items-center"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    </m.span>
                  ) : (
                    <m.span
                      key="share-link"
                      initial={isMotionOff ? false : { scale: 0.8, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={isMotionOff ? undefined : { scale: 0.8, opacity: 0 }}
                      transition={isMotionOff ? { duration: 0 } : { duration: 0.12, ease: EASE_EDITORIAL }}
                      className="inline-flex items-center"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                    </m.span>
                  )}
                </AnimatePresence>
                <span>{copiedLabShare ? '已复制复现直链' : '🔗 复制复现直链'}</span>
              </m.button>
              <button
                type="button"
                onClick={() => selectPreset('playground')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
              >
                <Terminal className="w-3.5 h-3.5" />
                打开 JS/Python 沙箱
              </button>
              <Link
                to="/articles"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
              >
                <BookOpen className="w-3.5 h-3.5" />
                配套技术长文
              </Link>
            </div>
          </div>

          {/* 个人实验代码保险箱折叠面板（零后端 localStorage LRU + JSON 导出/导入） */}
          {vaultOpen && (
            <div
              data-testid="lab-vault-panel"
              className="mt-4 pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-3.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    💾 我的本地实验夹（LRU {labVault.length} / {VAULT_MAX_ITEMS}）
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    仅存本机浏览器 · 支持跨设备 .json 合并迁移与免登录直链分享
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    data-testid="lab-vault-export-btn"
                    onClick={handleExportVaultJson}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    导出 .json
                  </button>
                  <button
                    type="button"
                    data-testid="lab-vault-import-btn"
                    onClick={() => vaultImportInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    导入 .json
                  </button>
                  <input
                    ref={vaultImportInputRef}
                    type="file"
                    accept="application/json,.json"
                    data-testid="lab-vault-import-input"
                    onChange={handleImportVaultFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    aria-label="收起我的实验夹"
                    onClick={() => setVaultOpen(false)}
                    className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* 一键存入当前实验代码 */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  data-testid="lab-vault-title-input"
                  value={snippetTitleInput}
                  onChange={(e) => setSnippetTitleInput(e.target.value)}
                  placeholder={
                    activePreset === 'playground'
                      ? `脚本标题（留空默认：${sourceLabel || (pgLang === 'python' ? 'Python 实验脚本' : 'JS 实验脚本')}）`
                      : `脚本标题（将保存「${currentMeta.shortTitle}」配套脚本）`
                  }
                  className="flex-1 min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
                />
                <input
                  type="text"
                  data-testid="lab-vault-tags-input"
                  value={snippetTagsInput}
                  onChange={(e) => setSnippetTagsInput(e.target.value)}
                  placeholder="标签（逗号分隔，如 GRPO, Python）"
                  className="sm:w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500"
                />
                <button
                  type="button"
                  data-testid="lab-vault-save-btn"
                  onClick={handleSaveToVault}
                  className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white px-4 py-2 text-xs font-semibold shadow-sm transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>保存当前代码</span>
                </button>
              </div>

              {/* 已保存脚本列表 */}
              {labVault.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 px-4 py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                  实验夹暂无记录。点击「保存当前代码」即可将编辑器脚本安全持久化到本地保险箱，随时秒级回填或生成免登录复现直链。
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-0.5">
                  {labVault.map((item) => (
                    <div
                      key={item.id}
                      data-testid="lab-vault-item"
                      data-snippet-id={item.id}
                      className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3 flex flex-col gap-2 min-w-0"
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span
                              className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                                item.lang === 'python'
                                  ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                                  : 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300'
                              }`}
                            >
                              {item.lang === 'python' ? 'Python' : 'JS'}
                            </span>
                            <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {item.title}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400 font-mono">
                            <span>{formatVaultTimestamp(item.updatedAt)}</span>
                            <span>· {item.code.split('\n').length} 行</span>
                            {item.tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="px-1.5 py-0.2 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            data-testid="lab-vault-load-btn"
                            onClick={() => handleLoadVaultSnippet(item)}
                            className="px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-900 dark:bg-primary-600 hover:opacity-90 text-white transition-opacity"
                          >
                            载入
                          </button>
                          <button
                            type="button"
                            data-testid="lab-vault-share-btn"
                            title="复制此脚本复现直链"
                            onClick={() => handleCopySnippetShareLink(item)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600"
                          >
                            <Link2 className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            data-testid="lab-vault-delete-btn"
                            title="删除此脚本"
                            onClick={() => handleDeleteVaultSnippet(item)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 hover:border-rose-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <pre className="text-[11px] font-mono text-slate-600 dark:text-slate-400 bg-white/80 dark:bg-slate-900/70 rounded-lg px-2.5 py-1.5 truncate">
                        {item.code.split('\n')[0] || item.code.slice(0, 80)}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 12 大前沿实验 4×3 / 3×4 / 2×6 零缺角满格对称矩阵 */}
        <nav aria-label="12 大交互实验矩阵" className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              12 大前沿动力学仿真（4×3 满格对称矩阵）
            </span>
            <span className="text-[11px] font-mono text-slate-400">
              当前 #{ALL_LAB_PRESETS.findIndex((p) => p.id === activePreset) + 1} / {ALL_LAB_PRESETS.length}
            </span>
          </div>
          <div
            data-lab-grid="12"
            className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5"
          >
            {ALL_LAB_PRESETS.map((preset, idx) => {
              const active = preset.id === activePreset;
              const isNew = NEW_PRO_IDS.has(preset.id);
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-lab-preset={preset.id}
                  onClick={() => selectPreset(preset.id)}
                  className={`text-left px-3 py-2.5 rounded-xl border transition-all flex items-start gap-2.5 min-w-0 ${
                    active
                      ? 'bg-primary-50/90 dark:bg-primary-950/50 border-primary-400 dark:border-primary-600 text-primary-900 dark:text-primary-100 shadow-sm ring-1 ring-primary-400/30'
                      : 'bg-white dark:bg-slate-900/60 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <span
                    className={`mt-0.5 shrink-0 ${
                      active ? 'text-primary-600 dark:text-primary-400' : 'text-slate-400'
                    }`}
                  >
                    {PRESET_ICONS[preset.id]}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="text-xs font-semibold truncate">{preset.shortTitle}</span>
                      {isNew && (
                        <span className="px-1 py-0.2 rounded text-[9px] font-mono font-bold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 shrink-0">
                          2026
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {preset.badge} · {preset.category}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </nav>

        {/* 全宽交互仿真工作台 */}
        <main className="min-w-0 space-y-5">
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3 border-b border-slate-200/70 dark:border-slate-800 pb-4">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    {currentMeta.category}
                  </span>
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-mono text-primary-600 dark:text-primary-400 bg-primary-50 dark:bg-primary-950/40">
                    {currentMeta.badge}
                  </span>
                </div>
                <h2 className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                  {currentMeta.title}
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {currentMeta.subtitle}
                </p>
              </div>

              {/* 可视化面板右上角：2× Retina PNG 导出 + Markdown 结论复制 + 沙箱手写 */}
              {activePreset !== 'playground' && (
                <div className="flex flex-wrap items-center gap-2 shrink-0 self-start">
                  <button
                    type="button"
                    data-lab-export-png="1"
                    disabled={exportingPng}
                    onClick={handleExportPng}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-primary-600 hover:bg-primary-500 disabled:opacity-60 text-white shadow-sm transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {exportingPng ? '渲染 2× PNG...' : '📸 导出实验图表 PNG'}
                  </button>
                  <m.button
                    type="button"
                    whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                    data-lab-copy-md="1"
                    onClick={handleCopyMarkdown}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                  >
                    <AnimatePresence mode="wait" initial={false}>
                      {copiedSummary ? (
                        <m.span
                          key="md-ok"
                          initial={isMotionOff ? false : { scale: 0.55, opacity: 0, rotate: -18 }}
                          animate={{ scale: 1, opacity: 1, rotate: 0 }}
                          exit={isMotionOff ? undefined : { scale: 0.7, opacity: 0 }}
                          transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE}
                          className="inline-flex items-center"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        </m.span>
                      ) : (
                        <m.span
                          key="md-copy"
                          initial={isMotionOff ? false : { scale: 0.8, opacity: 0 }}
                          animate={{ scale: 1, opacity: 1 }}
                          exit={isMotionOff ? undefined : { scale: 0.8, opacity: 0 }}
                          transition={isMotionOff ? { duration: 0 } : { duration: 0.12, ease: EASE_EDITORIAL }}
                          className="inline-flex items-center"
                        >
                          <ClipboardList className="w-3.5 h-3.5" />
                        </m.span>
                      )}
                    </AnimatePresence>
                    {copiedSummary ? '已复制 Markdown' : '📋 复制当前实验结论摘要（Markdown）'}
                  </m.button>
                  <button
                    type="button"
                    onClick={openCurrentInPlayground}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    在沙箱手写代码
                  </button>
                </div>
              )}
            </div>

            {/* 实验主体 */}
            <div ref={panelContainerRef} style={{ opacity: panelRevealOpacity }}>
              {activePreset === 'muon-vs-adamw' && <MuonLabPanel snapshotRef={snapshotRef} />}
              {activePreset === 'grpo-vs-ppo' && <GrpoLabPanel snapshotRef={snapshotRef} />}
              {activePreset === 'llm-memory-roofline' && <LlmMemoryRooflinePanel snapshotRef={snapshotRef} />}
              {activePreset === 'flash-attention' && <FlashAttentionPanel snapshotRef={snapshotRef} />}
              {activePreset === 'chunked-prefill' && <ChunkedPrefillPanel snapshotRef={snapshotRef} />}
              {activePreset === 'gridworld-rl' && <GridWorldLabPanel snapshotRef={snapshotRef} />}
              {activePreset === 'sag2-bm25' && <Sag2Bm25Panel snapshotRef={snapshotRef} />}
              {activePreset === 'speculative-decoding' && <SpeculativeDecodingPanel snapshotRef={snapshotRef} />}
              {activePreset === 'dpo-ipo-grpo' && <AlignmentBoundaryPanel snapshotRef={snapshotRef} />}
              {activePreset === 'lora-svd-memory' && <LoraSvdMemoryPanel snapshotRef={snapshotRef} />}
              {activePreset === 'transformer-norm-flow' && <TransformerNormFlowPanel snapshotRef={snapshotRef} />}
              {activePreset === 'playground' && (
                <PlaygroundPanel
                  code={pgCode}
                  lang={pgLang}
                  sourceLabel={sourceLabel}
                  vaultCount={labVault.length}
                  onCodeChange={setPgCode}
                  onLangChange={setPgLang}
                  onToggleVault={() => setVaultOpen((prev) => !prev)}
                  onQuickSaveSnippet={handleSaveToVault}
                />
              )}
            </div>

            {/* 关联站内深度文章直达 */}
            {currentMeta.relatedArticles.length > 0 && (
              <div className="pt-4 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5" />
                  关联站内深度文章:
                </span>
                {currentMeta.relatedArticles.map((art) => (
                  <Link
                    key={art.to}
                    to={art.to}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-slate-100/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:bg-primary-50 dark:hover:bg-primary-950/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                  >
                    <span>{art.title}</span>
                    <ArrowRight className="w-3 h-3" />
                  </Link>
                ))}
              </div>
            )}
          </div>
        </main>
      </div>
    </div>
  );
};

export default CodeLab;
