import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  Code2,
  Copy,
  Cpu,
  FlaskConical,
  Grid3X3,
  Layers,
  Play,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  Zap,
} from 'lucide-react';
import { useToast } from '../components/Toast';
import { copyToClipboard } from '../utils/helpers';
import {
  ActiveExecutionHandle,
  LabLanguage,
  PyodideRuntimeState,
  PyodideSandboxController,
  SandboxExecutionResult,
  buildCodeLabUrl,
  decodeCodeFromUrl,
  normalizeLabLanguage,
  readStoredLabSnippet,
  runJavaScriptInWorker,
} from '../utils/codeSandboxWorker';
import {
  DEFAULT_SAG2_DOCS,
  GPU_PRESETS,
  GridCellType,
  LAB_PRESETS,
  LLM_MODEL_PRESETS,
  LabPresetId,
  PLAYGROUND_STARTERS,
  Sag2CorpusDoc,
  WeightPrecision,
  computeLlmInferenceMetrics,
  createDefaultGridWorld,
  isLabPresetId,
  simulateChunkedPrefill,
  simulateFlashAttention,
  simulateGridWorldRL,
  simulateGrpoVsPpo,
  simulateMuonVsAdamW,
  simulateSag2Bm25,
} from '../utils/labPresets';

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

const MetricTile: React.FC<MetricTileProps> = ({ label, value, sub, tone = 'default' }) => (
  <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-3.5 py-2.5 min-w-0">
    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">{label}</div>
    <div className={`mt-1 text-lg font-bold font-mono tabular-nums tracking-tight truncate ${TONE_CLASS[tone]}`}>
      {value}
    </div>
    {sub && <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">{sub}</div>}
  </div>
);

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
}> = ({ title, yUnit = '', series, thresholdY, thresholdLabel, height = 180 }) => {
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
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-auto overflow-visible" role="img" aria-label={title}>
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
          Step 1
        </text>
        <text x={width - padR} y={height - 6} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
          Step {count}
        </text>
      </svg>
    </div>
  );
};

// ============================================================================
// 实验 1：Muon Newton-Schulz vs AdamW
// ============================================================================
const MuonLabPanel: React.FC = () => {
  const [lr, setLr] = useState(0.14);
  const [momentum, setMomentum] = useState(0.9);
  const [nsSteps, setNsSteps] = useState(5);
  const [conditionNumber, setConditionNumber] = useState(32);
  const [steps, setSteps] = useState(45);

  const result = useMemo(
    () => simulateMuonVsAdamW({ lr, momentum, nsSteps, conditionNumber, steps }),
    [lr, momentum, nsSteps, conditionNumber, steps],
  );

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
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto rounded-lg bg-slate-50/80 dark:bg-slate-900/60" role="img" aria-label="Muon 与 AdamW 损失等高线轨迹对比">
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
const GrpoLabPanel: React.FC = () => {
  const [groupSize, setGroupSize] = useState(8);
  const [rewardNoise, setRewardNoise] = useState(0.45);
  const [betaKl, setBetaKl] = useState(0.04);
  const [lengthBias, setLengthBias] = useState(0.25);
  const [steps, setSteps] = useState(45);

  const result = useMemo(
    () => simulateGrpoVsPpo({ groupSize, rewardNoise, betaKl, lengthBias, steps }),
    [groupSize, rewardNoise, betaKl, lengthBias, steps],
  );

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
const LlmMemoryRooflinePanel: React.FC = () => {
  const [paramsB, setParamsB] = useState(70.6);
  const [activeParamsB, setActiveParamsB] = useState(70.6);
  const [layers, setLayers] = useState(80);
  const [hiddenDim, setHiddenDim] = useState(8192);
  const [numHeads, setNumHeads] = useState(64);
  const [kvHeads, setKvHeads] = useState(8);
  const [mlaLatentDim, setMlaLatentDim] = useState(576);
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

  const applyModelPreset = (id: string) => {
    const p = LLM_MODEL_PRESETS.find((m) => m.id === id);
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
            <svg viewBox={`0 0 ${rw} ${rh}`} className="w-full h-auto" role="img" aria-label="LLM 推理 Roofline 曲线">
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
const FlashAttentionPanel: React.FC = () => {
  const [seqLen, setSeqLen] = useState(4096);
  const [headDim, setHeadDim] = useState(128);
  const [sramKB, setSramKB] = useState(192);
  const [logitScale, setLogitScale] = useState(40);
  const [tileStep, setTileStep] = useState(6);

  const result = useMemo(
    () => simulateFlashAttention({ seqLen, headDim, sramKB, logitScale, tileStep }),
    [seqLen, headDim, sramKB, logitScale, tileStep],
  );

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
const ChunkedPrefillPanel: React.FC = () => {
  const [chunkSize, setChunkSize] = useState(512);
  const [promptLen, setPromptLen] = useState(4096);
  const [activeDecodes, setActiveDecodes] = useState(16);
  const [arrivalRate, setArrivalRate] = useState(1.2);
  const [tokenBudgetPerStep, setTokenBudgetPerStep] = useState(1024);

  const result = useMemo(
    () => simulateChunkedPrefill({ chunkSize, promptLen, activeDecodes, arrivalRate, tokenBudgetPerStep }),
    [chunkSize, promptLen, activeDecodes, arrivalRate, tokenBudgetPerStep],
  );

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

const GridWorldLabPanel: React.FC = () => {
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

const Sag2Bm25Panel: React.FC = () => {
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
  onCodeChange: (code: string) => void;
  onLangChange: (lang: LabLanguage) => void;
}

const PlaygroundPanel: React.FC<PlaygroundPanelProps> = ({
  code,
  lang,
  sourceLabel,
  onCodeChange,
  onLangChange,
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
    const rel = buildCodeLabUrl(code, lang, sourceLabel);
    const full = `${window.location.origin}${rel}`;
    const ok = await copyToClipboard(full);
    if (ok) {
      setCopiedShare(true);
      showToast('已复制可复现分享链接到剪贴板', 'success');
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
            onClick={handleShareUrl}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
          >
            {copiedShare ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Share2 className="w-3.5 h-3.5" />}
            {copiedShare ? '已复制链接' : '分享 URL'}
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
            <button
              type="button"
              onClick={async () => {
                if (await copyToClipboard(code)) showToast('代码已复制', 'success');
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
            >
              <Copy className="w-3 h-3" />
              复制
            </button>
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
// 主页面：CodeLab (/lab)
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
};

const CodeLab: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  const initialPreset = useMemo<LabPresetId>(() => {
    const p = searchParams.get('preset');
    if (isLabPresetId(p)) return p;
    if (searchParams.get('code') || searchParams.get('sid') || searchParams.get('lang')) {
      return 'playground';
    }
    return 'muon-vs-adamw';
  }, [searchParams]);

  const [activePreset, setActivePreset] = useState<LabPresetId>(initialPreset);
  const [pgLang, setPgLang] = useState<LabLanguage>('javascript');
  const [pgCode, setPgCode] = useState<string>(PLAYGROUND_STARTERS[0].code);
  const [sourceLabel, setSourceLabel] = useState<string | undefined>(undefined);

  useEffect(() => {
    document.title = '交互科学实验室 · DevLog';
  }, []);

  // 响应外部带参跳转（如文章代码块点击「🧪 实验」进入 /lab?lang=python&code=...）
  useEffect(() => {
    const sid = searchParams.get('sid');
    const codeParam = searchParams.get('code');
    const langParam = searchParams.get('lang');
    const fromParam = searchParams.get('from') || undefined;
    const presetParam = searchParams.get('preset');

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
  }, [searchParams]);

  const selectPreset = useCallback(
    (id: LabPresetId) => {
      setActivePreset(id);
      const next = new URLSearchParams(searchParams);
      next.set('preset', id);
      if (id !== 'playground') {
        next.delete('code');
        next.delete('sid');
        next.delete('from');
      }
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const currentMeta = useMemo(
    () => LAB_PRESETS.find((p) => p.id === activePreset) ?? LAB_PRESETS[0],
    [activePreset],
  );

  const openCurrentInPlayground = () => {
    setPgLang(currentMeta.playgroundLang);
    setPgCode(currentMeta.playgroundSnippet);
    setSourceLabel(currentMeta.shortTitle);
    selectPreset('playground');
  };

  return (
    <div className="min-h-screen overflow-x-hidden pb-16">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 sm:pt-8 space-y-6">
        {/* 顶部极简实验室标题栏 */}
        <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 sm:p-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-2 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-800/70">
                  <FlaskConical className="w-3.5 h-3.5" />
                  AI / 系统科学交互实验室
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-800/60">
                  <ShieldCheck className="w-3 h-3" />
                  100% 浏览器端隔离 · 0 服务器算力
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                DevLog Interactive Lab
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                把论文公式与推理系统工程搬进浏览器：8 组可实时调参的算法/显存仿真沙盒 + 双引擎 Web Worker 代码演练场（JS 秒开，Python 按需加载 Pyodide WASM）。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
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
        </section>

        {/* 移动端横向可滚动实验切换条 (<lg) */}
        <nav aria-label="实验室切换" className="lg:hidden -mx-4 px-4 overflow-x-auto pb-1">
          <div className="flex items-center gap-2 w-max">
            {LAB_PRESETS.map((preset) => {
              const active = preset.id === activePreset;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => selectPreset(preset.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap border transition-colors ${
                    active
                      ? 'bg-primary-600 text-white border-primary-600 shadow-sm'
                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {PRESET_ICONS[preset.id]}
                  <span>{preset.shortTitle}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* 桌面端左侧实验导航 + 右侧交互工作台 */}
        <div className="grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)] gap-6 items-start">
          <aside className="hidden lg:block sticky top-20 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 px-2 pb-1">
              8 大交互实验
            </div>
            {LAB_PRESETS.map((preset, idx) => {
              const active = preset.id === activePreset;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => selectPreset(preset.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all flex items-start gap-2.5 ${
                    active
                      ? 'bg-primary-50/90 dark:bg-primary-950/50 border-primary-300 dark:border-primary-700/80 text-primary-900 dark:text-primary-100 shadow-sm'
                      : 'bg-white dark:bg-slate-900/50 border-slate-200/70 dark:border-slate-800/80 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <span
                    className={`mt-0.5 shrink-0 ${
                      active ? 'text-primary-600 dark:text-primary-400' : 'text-slate-400'
                    }`}
                  >
                    {PRESET_ICONS[preset.id]}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">
                      {idx + 1}. {preset.shortTitle}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {preset.badge} · {preset.category}
                    </div>
                  </div>
                </button>
              );
            })}
          </aside>

          <main className="min-w-0 space-y-5">
            {/* 当前实验头 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-4 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-slate-200/70 dark:border-slate-800 pb-4">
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
                {activePreset !== 'playground' && (
                  <button
                    type="button"
                    onClick={openCurrentInPlayground}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors shrink-0 self-start"
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    在沙箱手写代码
                  </button>
                )}
              </div>

              {/* 实验主体 */}
              {activePreset === 'muon-vs-adamw' && <MuonLabPanel />}
              {activePreset === 'grpo-vs-ppo' && <GrpoLabPanel />}
              {activePreset === 'llm-memory-roofline' && <LlmMemoryRooflinePanel />}
              {activePreset === 'flash-attention' && <FlashAttentionPanel />}
              {activePreset === 'chunked-prefill' && <ChunkedPrefillPanel />}
              {activePreset === 'gridworld-rl' && <GridWorldLabPanel />}
              {activePreset === 'sag2-bm25' && <Sag2Bm25Panel />}
              {activePreset === 'playground' && (
                <PlaygroundPanel
                  code={pgCode}
                  lang={pgLang}
                  sourceLabel={sourceLabel}
                  onCodeChange={setPgCode}
                  onLangChange={setPgLang}
                />
              )}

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
    </div>
  );
};

export default CodeLab;
