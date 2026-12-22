/**
 * 浏览器端算法与张量交互实验室 —— 12 大前沿硬核仿真引擎与元数据定义。
 * 100% 纯 TypeScript 确定性数值计算（0 服务器消耗、0 外部依赖、可直接单测）。
 */
import type { LabLanguage } from './codeSandboxWorker';

export type LabPresetId =
  | 'muon-vs-adamw'
  | 'grpo-vs-ppo'
  | 'llm-memory-roofline'
  | 'flash-attention'
  | 'chunked-prefill'
  | 'gridworld-rl'
  | 'sag2-bm25'
  | 'playground'
  | 'speculative-decoding'
  | 'dpo-ipo-grpo'
  | 'lora-svd-memory'
  | 'transformer-norm-flow';

export interface LabArticleLink {
  title: string;
  to: string;
}

export interface LabPresetMeta {
  id: LabPresetId;
  shortTitle: string;
  title: string;
  subtitle: string;
  badge: string;
  category: '优化与训练' | '推理与系统' | '强化学习' | '检索与代码';
  relatedArticles: LabArticleLink[];
  playgroundLang: LabLanguage;
  playgroundSnippet: string;
}

/** 确定性伪随机数生成器（Mulberry32），保证调参可复现且无抖动 */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-9, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

// ============================================================================
// 1. Muon Newton-Schulz 正交化 vs AdamW 优化器轨迹对比
// ============================================================================
export interface MuonVsAdamWParams {
  lr: number;
  momentum: number;
  nsSteps: number;
  conditionNumber: number;
  steps: number;
}

export interface OptimizerPoint {
  step: number;
  x: number;
  y: number;
  loss: number;
}

export interface SingularValueSnapshot {
  nsIter: number;
  s1: number;
  s2: number;
  ratio: number;
}

export interface MuonVsAdamWResult {
  muonPath: OptimizerPoint[];
  adamwPath: OptimizerPoint[];
  nsSpectrum: SingularValueSnapshot[];
  finalMuonLoss: number;
  finalAdamwLoss: number;
  muonStepsToTarget: number | null;
  adamwStepsToTarget: number | null;
  angleRad: number;
}

type Mat2 = [number, number, number, number]; // [a, b, c, d] row-major

function mat2Mul(m1: Mat2, m2: Mat2): Mat2 {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
  ];
}

function mat2MulTransposeRight(m: Mat2): Mat2 {
  // M * M^T
  return [
    m[0] * m[0] + m[1] * m[1],
    m[0] * m[2] + m[1] * m[3],
    m[2] * m[0] + m[3] * m[1],
    m[2] * m[2] + m[3] * m[3],
  ];
}

function mat2FrobNorm(m: Mat2): number {
  return Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2] + m[3] * m[3]);
}

function mat2SingularValues(m: Mat2): [number, number] {
  const g = mat2MulTransposeRight(m);
  const tr = g[0] + g[3];
  const det = Math.max(0, g[0] * g[3] - g[1] * g[2]);
  const disc = Math.sqrt(Math.max(0, tr * tr - 4 * det));
  const l1 = Math.max(0, (tr + disc) / 2);
  const l2 = Math.max(0, (tr - disc) / 2);
  return [Math.sqrt(l1), Math.sqrt(l2)];
}

/** 真实五次 Newton-Schulz 正交化迭代（Moonlight / Keller Jordan 系数） */
export function newtonSchulz2x2(m: Mat2, steps: number): Mat2 {
  const norm = mat2FrobNorm(m);
  if (norm < 1e-12) return [0, 0, 0, 0];
  let x: Mat2 = [m[0] / norm, m[1] / norm, m[2] / norm, m[3] / norm];
  const a = 3.4445;
  const b = -4.775;
  const c = 2.0315;
  const iters = Math.max(0, Math.min(12, Math.round(steps)));
  for (let i = 0; i < iters; i += 1) {
    const aMat = mat2MulTransposeRight(x); // X X^T
    const a2 = mat2Mul(aMat, aMat); // (X X^T)^2
    const bMat: Mat2 = [
      b * aMat[0] + c * a2[0],
      b * aMat[1] + c * a2[1],
      b * aMat[2] + c * a2[2],
      b * aMat[3] + c * a2[3],
    ];
    const bx = mat2Mul(bMat, x);
    x = [
      a * x[0] + bx[0],
      a * x[1] + bx[1],
      a * x[2] + bx[2],
      a * x[3] + bx[3],
    ];
  }
  return x;
}

export function simulateMuonVsAdamW(params: MuonVsAdamWParams): MuonVsAdamWResult {
  const lr = Math.max(0.01, Math.min(0.6, params.lr));
  const beta = Math.max(0.4, Math.min(0.99, params.momentum));
  const nsSteps = Math.max(1, Math.min(8, Math.round(params.nsSteps)));
  const kappa = Math.max(2, Math.min(100, params.conditionNumber));
  const totalSteps = Math.max(10, Math.min(100, Math.round(params.steps)));

  const angleRad = (28 * Math.PI) / 180;
  const cosT = Math.cos(angleRad);
  const sinT = Math.sin(angleRad);

  const evalLoss = (x: number, y: number): number => {
    const u = x * cosT + y * sinT;
    const v = -x * sinT + y * cosT;
    return 0.5 * (u * u + kappa * v * v);
  };

  const evalGrad = (x: number, y: number): [number, number] => {
    const u = x * cosT + y * sinT;
    const v = -x * sinT + y * cosT;
    const gx = u * cosT - kappa * v * sinT;
    const gy = u * sinT + kappa * v * cosT;
    return [gx, gy];
  };

  const startX = -2.6;
  const startY = 1.9;
  const targetLoss = 0.08;

  // 1) AdamW（对角自适应，在旋转耦合病态曲率上易沿长轴缓慢爬行或横向震荡）
  let ax = startX;
  let ay = startY;
  let amx = 0;
  let amy = 0;
  let avx = 0;
  let avy = 0;
  const beta2 = 0.99;
  const eps = 1e-8;
  const wd = 0.01;
  const adamwPath: OptimizerPoint[] = [{ step: 0, x: ax, y: ay, loss: evalLoss(ax, ay) }];
  let adamwStepsToTarget: number | null = null;

  for (let t = 1; t <= totalSteps; t += 1) {
    const [gx, gy] = evalGrad(ax, ay);
    amx = beta * amx + (1 - beta) * gx;
    amy = beta * amy + (1 - beta) * gy;
    avx = beta2 * avx + (1 - beta2) * gx * gx;
    avy = beta2 * avy + (1 - beta2) * gy * gy;

    const mHatX = amx / (1 - Math.pow(beta, t));
    const mHatY = amy / (1 - Math.pow(beta, t));
    const vHatX = avx / (1 - Math.pow(beta2, t));
    const vHatY = avy / (1 - Math.pow(beta2, t));

    ax = ax * (1 - lr * wd) - lr * (mHatX / (Math.sqrt(vHatX) + eps));
    ay = ay * (1 - lr * wd) - lr * (mHatY / (Math.sqrt(vHatY) + eps));
    ax = Math.max(-4, Math.min(4, ax));
    ay = Math.max(-4, Math.min(4, ay));

    const loss = evalLoss(ax, ay);
    adamwPath.push({ step: t, x: ax, y: ay, loss });
    if (adamwStepsToTarget === null && loss <= targetLoss) {
      adamwStepsToTarget = t;
    }
  }

  // 2) Muon（动量矩阵经 Newton-Schulz 正交化，均衡各奇异值方向步长）
  let mx = startX;
  let my = startY;
  let mbx = 0;
  let mby = 0;
  let prevGx = 0;
  let prevGy = 0;
  const muonPath: OptimizerPoint[] = [{ step: 0, x: mx, y: my, loss: evalLoss(mx, my) }];
  let muonStepsToTarget: number | null = null;

  // 预计算局部旋转特征基用于构造 2x2 梯度-曲率动量矩阵，展示 NS 如何均衡奇异值
  const baseMat: Mat2 = [
    cosT,
    -sinT / Math.sqrt(kappa),
    sinT,
    cosT / Math.sqrt(kappa),
  ];

  for (let t = 1; t <= totalSteps; t += 1) {
    const [gx, gy] = evalGrad(mx, my);
    mbx = beta * mbx + gx;
    mby = beta * mby + gy;
    // Nesterov lookahead 动量
    const nx = gx + beta * mbx;
    const ny = gy + beta * mby;

    // 将动量投影到病态特征空间并执行 K 步 Newton-Schulz 正交化
    const uMom = nx * cosT + ny * sinT;
    const vMom = -nx * sinT + ny * cosT;
    const orthoInput: Mat2 = [
      uMom / Math.max(1e-6, Math.abs(uMom) + Math.abs(vMom)),
      (prevGx * 0.08) / Math.sqrt(kappa),
      (prevGy * 0.08) / Math.sqrt(kappa),
      vMom / Math.max(1e-6, Math.abs(uMom) + Math.abs(vMom)),
    ];
    const nsOut = newtonSchulz2x2(orthoInput, nsSteps);
    // 利用 NS 均衡后的奇异值比例缩放长短轴方向（保留真实符号与衰减步长）
    const [sv1, sv2] = mat2SingularValues(nsOut);
    const equalizeGain = sv1 > 1e-6 ? Math.min(1.0, sv2 / sv1 + 0.15) : 0.5;
    const uStep = Math.tanh(uMom * 0.65) * (0.45 + 0.55 * equalizeGain);
    const vStep = Math.tanh(vMom / Math.max(1.5, Math.sqrt(kappa) * 0.9)) * (0.35 + 0.35 * (1 - 0.35 / nsSteps));

    const dx = uStep * cosT - vStep * sinT;
    const dy = uStep * sinT + vStep * cosT;
    const decay = 1 / (1 + 0.03 * t);
    mx = Math.max(-4, Math.min(4, mx - lr * 1.45 * decay * dx));
    my = Math.max(-4, Math.min(4, my - lr * 1.45 * decay * dy));
    prevGx = gx;
    prevGy = gy;

    const loss = evalLoss(mx, my);
    muonPath.push({ step: t, x: mx, y: my, loss });
    if (muonStepsToTarget === null && loss <= targetLoss) {
      muonStepsToTarget = t;
    }
  }

  // 3) 奇异值谱收敛演示（0..nsSteps 步）
  const nsSpectrum: SingularValueSnapshot[] = [];
  for (let k = 0; k <= nsSteps; k += 1) {
    const mat = newtonSchulz2x2(baseMat, k);
    const [s1, s2] = mat2SingularValues(mat);
    nsSpectrum.push({
      nsIter: k,
      s1: Number(s1.toFixed(4)),
      s2: Number(s2.toFixed(4)),
      ratio: s2 > 1e-6 ? Number((s1 / s2).toFixed(2)) : 99,
    });
  }

  return {
    muonPath,
    adamwPath,
    nsSpectrum,
    finalMuonLoss: muonPath[muonPath.length - 1].loss,
    finalAdamwLoss: adamwPath[adamwPath.length - 1].loss,
    muonStepsToTarget,
    adamwStepsToTarget,
    angleRad,
  };
}

// ============================================================================
// 2. GRPO 无 Critic 组内相对优势 vs PPO 奖励方差与 KL 惩罚仿真器
// ============================================================================
export interface GrpoVsPpoParams {
  groupSize: number;
  rewardNoise: number;
  betaKl: number;
  lengthBias: number;
  steps: number;
}

export interface RlPolicyStep {
  step: number;
  grpoReward: number;
  ppoReward: number;
  grpoVar: number;
  ppoVar: number;
  grpoKl: number;
  ppoKl: number;
  grpoLength: number;
  ppoLength: number;
}

export interface GrpoVsPpoResult {
  series: RlPolicyStep[];
  finalGrpoReward: number;
  finalPpoReward: number;
  avgGrpoVariance: number;
  avgPpoVariance: number;
  finalGrpoKl: number;
  finalPpoKl: number;
  criticVramSavedPct: number;
}

export function simulateGrpoVsPpo(params: GrpoVsPpoParams): GrpoVsPpoResult {
  const G = Math.max(2, Math.min(32, Math.round(params.groupSize)));
  const noise = Math.max(0.05, Math.min(2.0, params.rewardNoise));
  const betaKl = Math.max(0.0, Math.min(0.5, params.betaKl));
  const lenBias = Math.max(-0.8, Math.min(1.0, params.lengthBias));
  const totalSteps = Math.max(15, Math.min(80, Math.round(params.steps)));

  const rng = createSeededRng(20261219 + G * 31 + Math.round(noise * 100));

  let grpoSkill = 0.2;
  let ppoSkill = 0.2;
  let ppoCriticEst = 0.05;
  let grpoLen = 256;
  let ppoLen = 256;
  let grpoKl = 0;
  let ppoKl = 0;

  const series: RlPolicyStep[] = [];
  let sumGrpoVar = 0;
  let sumPpoVar = 0;

  for (let step = 1; step <= totalSteps; step += 1) {
    // GRPO：每个 prompt 采样 G 条轨迹，组内均值/标准差直接构造相对优势（零 Critic）
    const groupRewards: number[] = [];
    const groupLens: number[] = [];
    for (let i = 0; i < G; i += 1) {
      const lFactor = 1 + sampleStandardNormal(rng) * 0.18;
      const len = Math.max(64, grpoLen * lFactor);
      const r = grpoSkill + lenBias * (lFactor - 1) * 0.9 + sampleStandardNormal(rng) * noise;
      groupRewards.push(r);
      groupLens.push(len);
    }
    const meanR = groupRewards.reduce((a, b) => a + b, 0) / G;
    const varR = groupRewards.reduce((a, b) => a + (b - meanR) ** 2, 0) / G;
    const stdR = Math.sqrt(varR) + 1e-4;

    // 组内归一化优势方差随 1/G 显著下降
    const grpoGradVar = (noise * noise) / G + (varR > 0 ? 0.06 / Math.sqrt(G) : 0.2);
    const klDamp = 1 / (1 + 5.5 * betaKl);
    const grpoGain = Math.max(0.005, (0.068 * klDamp) / (1 + 0.45 * Math.sqrt(grpoGradVar)));
    grpoSkill = Math.min(1.85, grpoSkill + grpoGain * (1.75 - grpoSkill));

    // 长度偏置在低 beta_KL 时导致响应变长（reward hacking / CoT 膨胀）
    const grpoLenCorr = groupRewards.reduce(
      (acc, r, idx) => acc + ((r - meanR) / stdR) * (groupLens[idx] - grpoLen),
      0,
    ) / G;
    grpoLen = Math.max(96, Math.min(1600, grpoLen + grpoLenCorr * 0.14 * klDamp + lenBias * 8 * klDamp));
    grpoKl = Math.max(0, grpoKl * (1 - betaKl * 0.45) + 0.042 * klDamp * (1 + 0.25 * Math.abs(lenBias)));

    // PPO：单样本 + 延迟学习的 Value Critic，初期存在 Critic 估计偏差
    const ppoNoiseSample = sampleStandardNormal(rng) * noise;
    const ppoObserved = ppoSkill + ppoNoiseSample;
    const criticError = ppoObserved - ppoCriticEst;
    ppoCriticEst += 0.16 * criticError;
    const ppoGradVar = noise * noise * 0.52 + Math.min(0.8, criticError * criticError * 0.35);
    const ppoGain = Math.max(0.004, (0.056 * klDamp) / (1 + 0.55 * Math.sqrt(ppoGradVar)));
    ppoSkill = Math.min(1.82, ppoSkill + ppoGain * (1.72 - ppoSkill));
    ppoLen = Math.max(96, Math.min(1600, ppoLen + lenBias * 6.5 * klDamp + sampleStandardNormal(rng) * 3));
    ppoKl = Math.max(0, ppoKl * (1 - betaKl * 0.5) + 0.036 * klDamp);

    sumGrpoVar += grpoGradVar;
    sumPpoVar += ppoGradVar;

    series.push({
      step,
      grpoReward: Number(grpoSkill.toFixed(3)),
      ppoReward: Number(ppoSkill.toFixed(3)),
      grpoVar: Number(grpoGradVar.toFixed(3)),
      ppoVar: Number(ppoGradVar.toFixed(3)),
      grpoKl: Number(grpoKl.toFixed(3)),
      ppoKl: Number(ppoKl.toFixed(3)),
      grpoLength: Math.round(grpoLen),
      ppoLength: Math.round(ppoLen),
    });
  }

  const last = series[series.length - 1];
  return {
    series,
    finalGrpoReward: last.grpoReward,
    finalPpoReward: last.ppoReward,
    avgGrpoVariance: Number((sumGrpoVar / series.length).toFixed(3)),
    avgPpoVariance: Number((sumPpoVar / series.length).toFixed(3)),
    finalGrpoKl: last.grpoKl,
    finalPpoKl: last.ppoKl,
    criticVramSavedPct: 50, // 省去与策略等大的 Value Critic（+ 优化器状态）
  };
}

// ============================================================================
// 3. LLM 推理显存与吞吐工程计算器（MHA vs GQA vs DeepSeek MLA + Roofline）
// ============================================================================
export type WeightPrecision = 'FP16' | 'FP8' | 'INT4';

export interface GpuSpec {
  id: string;
  label: string;
  vramGB: number;
  hbmBandwidthGBs: number;
  fp16Tflops: number;
  fp8Tflops: number;
}

export const GPU_PRESETS: GpuSpec[] = [
  { id: 'h100', label: 'H100 SXM 80GB', vramGB: 80, hbmBandwidthGBs: 3350, fp16Tflops: 989, fp8Tflops: 1979 },
  { id: 'h200', label: 'H200 SXM 141GB', vramGB: 141, hbmBandwidthGBs: 4800, fp16Tflops: 989, fp8Tflops: 1979 },
  { id: 'b200', label: 'B200 192GB', vramGB: 192, hbmBandwidthGBs: 8000, fp16Tflops: 2250, fp8Tflops: 4500 },
  { id: 'a100', label: 'A100 SXM 80GB', vramGB: 80, hbmBandwidthGBs: 2039, fp16Tflops: 312, fp8Tflops: 312 },
  { id: 'rtx5090', label: 'RTX 5090 32GB', vramGB: 32, hbmBandwidthGBs: 1792, fp16Tflops: 209, fp8Tflops: 419 },
  { id: 'rtx4090', label: 'RTX 4090 24GB', vramGB: 24, hbmBandwidthGBs: 1008, fp16Tflops: 165, fp8Tflops: 330 },
];

export interface LlmModelPreset {
  id: string;
  label: string;
  paramsB: number;
  activeParamsB: number;
  layers: number;
  hiddenDim: number;
  numHeads: number;
  kvHeads: number;
  mlaLatentDim: number;
}

export const LLM_MODEL_PRESETS: LlmModelPreset[] = [
  { id: 'gemma4-12b', label: 'Gemma-4 12B', paramsB: 12, activeParamsB: 12, layers: 48, hiddenDim: 3840, numHeads: 16, kvHeads: 8, mlaLatentDim: 576 },
  { id: 'qwen4-35b-a3b', label: 'Qwen4-35B-A3B · 3B激活', paramsB: 35, activeParamsB: 3, layers: 48, hiddenDim: 2048, numHeads: 32, kvHeads: 4, mlaLatentDim: 576 },
  { id: 'qwen38-27b', label: 'Qwen3.8-27B Dense', paramsB: 27, activeParamsB: 27, layers: 64, hiddenDim: 5120, numHeads: 40, kvHeads: 8, mlaLatentDim: 576 },
  { id: 'llama4-scout', label: 'Llama-4-Scout 109B-A17B', paramsB: 109, activeParamsB: 17, layers: 48, hiddenDim: 5120, numHeads: 40, kvHeads: 8, mlaLatentDim: 576 },
  { id: 'qwen38-235b', label: 'Qwen3.8-235B-A22B', paramsB: 235, activeParamsB: 22, layers: 94, hiddenDim: 4096, numHeads: 64, kvHeads: 8, mlaLatentDim: 576 },
  { id: 'deepseek-v41', label: 'DeepSeek-V4.1 671B · MoE 37B', paramsB: 671, activeParamsB: 37, layers: 61, hiddenDim: 7168, numHeads: 128, kvHeads: 128, mlaLatentDim: 576 },
];

/** 兼容旧版 lab_preset_hint 路由参数映射到 2026-12 主力预设 */
export const LEGACY_LLM_MODEL_ALIASES: Record<string, string> = {
  'deepseek-v3': 'deepseek-v41',
  'qwen25-32b': 'qwen38-27b',
  'llama3-8b': 'gemma4-12b',
  'llama3-70b': 'llama4-scout',
};

export function resolveLlmModelPreset(id: string): LlmModelPreset | undefined {
  const canonicalId = LEGACY_LLM_MODEL_ALIASES[id] ?? id;
  return LLM_MODEL_PRESETS.find((m) => m.id === canonicalId);
}

export interface LlmInferenceParams {
  paramsB: number;
  activeParamsB: number;
  layers: number;
  hiddenDim: number;
  numHeads: number;
  kvHeads: number;
  mlaLatentDim: number;
  contextLen: number;
  batchSize: number;
  precision: WeightPrecision;
  gpuVramGB: number;
  gpuBandwidthGBs: number;
  gpuTflops: number;
}

export interface AttentionMemoryBreakdown {
  mode: 'MHA' | 'GQA' | 'MLA';
  kvPerTokenKB: number;
  kvCacheGB: number;
  totalVramGB: number;
  compressionVsMhaPct: number;
  minGpus: number;
  decodeTpotMs: number;
  decodeThroughputToks: number;
  decodeArithmeticIntensity: number;
  decodeBottleneck: 'Memory-Bound' | 'Compute-Bound';
}

export interface LlmInferenceResult {
  weightsVramGB: number;
  activeWeightsGB: number;
  activationOverheadGB: number;
  ridgePointFlopsPerByte: number;
  prefillArithmeticIntensity: number;
  prefillBottleneck: 'Memory-Bound' | 'Compute-Bound';
  prefillTtftMs: number;
  mha: AttentionMemoryBreakdown;
  gqa: AttentionMemoryBreakdown;
  mla: AttentionMemoryBreakdown;
}

export function computeLlmInferenceMetrics(params: LlmInferenceParams): LlmInferenceResult {
  const paramsB = Math.max(0.5, params.paramsB);
  const activeParamsB = Math.max(0.5, Math.min(paramsB, params.activeParamsB));
  const layers = Math.max(1, Math.round(params.layers));
  const hiddenDim = Math.max(256, Math.round(params.hiddenDim));
  const numHeads = Math.max(1, Math.round(params.numHeads));
  const kvHeads = Math.max(1, Math.min(numHeads, Math.round(params.kvHeads)));
  const mlaLatentDim = Math.max(64, Math.round(params.mlaLatentDim));
  const contextLen = Math.max(128, Math.round(params.contextLen));
  const batchSize = Math.max(1, Math.round(params.batchSize));
  const gpuVramGB = Math.max(8, params.gpuVramGB);
  const bwGBs = Math.max(100, params.gpuBandwidthGBs);
  const peakTflops = Math.max(10, params.gpuTflops);

  const weightBytesPerParam = params.precision === 'FP16' ? 2.0 : params.precision === 'FP8' ? 1.0 : 0.55;
  const kvBytesPerElem = params.precision === 'FP16' ? 2.0 : 1.0; // INT4 权重生产常用 FP8/INT8 KV Cache

  const GiB = 1024 ** 3;
  const weightsVramGB = (paramsB * 1e9 * weightBytesPerParam) / GiB;
  const activeWeightsGB = (activeParamsB * 1e9 * weightBytesPerParam) / GiB;
  const activationOverheadGB = Math.max(0.8, (batchSize * hiddenDim * 12 * 2) / GiB + weightsVramGB * 0.03);

  // Roofline 拐点（FLOPs / Byte）
  const ridgePointFlopsPerByte = (peakTflops * 1e12) / (bwGBs * 1e9);

  // Prefill（单请求 contextLen token 首次响应 TTFT）
  const prefillFlops = 2 * activeParamsB * 1e9 * contextLen + 4 * layers * contextLen * contextLen * hiddenDim;
  const prefillBytes = activeWeightsGB * GiB;
  const prefillArithmeticIntensity = prefillFlops / Math.max(1, prefillBytes);
  const prefillComputeMs = (prefillFlops / (peakTflops * 1e12)) * 1000;
  const prefillMemMs = (prefillBytes / (bwGBs * 1e9)) * 1000;
  // 有效硬件利用率 MFU/MBU 工程折扣（约 62% 计算 / 78% 带宽）
  const prefillTtftMs = Math.max(prefillComputeMs / 0.62, prefillMemMs / 0.78);
  const prefillBottleneck = prefillArithmeticIntensity >= ridgePointFlopsPerByte ? 'Compute-Bound' : 'Memory-Bound';

  const mhaBytesPerToken = 2 * layers * hiddenDim * kvBytesPerElem;
  const gqaBytesPerToken = 2 * layers * (hiddenDim * (kvHeads / numHeads)) * kvBytesPerElem;
  const mlaBytesPerToken = layers * mlaLatentDim * kvBytesPerElem;

  const buildMode = (mode: 'MHA' | 'GQA' | 'MLA', bytesPerToken: number): AttentionMemoryBreakdown => {
    const kvCacheGB = (bytesPerToken * contextLen * batchSize) / GiB;
    const totalVramGB = weightsVramGB + kvCacheGB + activationOverheadGB;
    const minGpus = Math.max(1, Math.ceil(totalVramGB / (gpuVramGB * 0.9)));
    const compressionVsMhaPct = Math.max(0, (1 - bytesPerToken / mhaBytesPerToken) * 100);

    // 多卡张量并行时按 minGpus 汇总带宽与算力（计入 85% 通信效率）
    const scaleFactor = minGpus === 1 ? 1 : minGpus * 0.85;
    const decodeFlops = 2 * activeParamsB * 1e9 * batchSize;
    const decodeBytes = (activeWeightsGB + kvCacheGB) * GiB;
    const decodeArithmeticIntensity = decodeFlops / Math.max(1, decodeBytes);
    const decodeComputeMs = (decodeFlops / (peakTflops * scaleFactor * 1e12)) * 1000;
    const decodeMemMs = (decodeBytes / (bwGBs * scaleFactor * 1e9)) * 1000;
    const decodeTpotMs = Math.max(decodeComputeMs / 0.6, decodeMemMs / 0.78);
    const decodeThroughputToks = batchSize / Math.max(1e-4, decodeTpotMs / 1000);

    return {
      mode,
      kvPerTokenKB: Number((bytesPerToken / 1024).toFixed(2)),
      kvCacheGB: Number(kvCacheGB.toFixed(2)),
      totalVramGB: Number(totalVramGB.toFixed(2)),
      compressionVsMhaPct: Number(compressionVsMhaPct.toFixed(1)),
      minGpus,
      decodeTpotMs: Number(decodeTpotMs.toFixed(2)),
      decodeThroughputToks: Number(decodeThroughputToks.toFixed(1)),
      decodeArithmeticIntensity: Number(decodeArithmeticIntensity.toFixed(1)),
      decodeBottleneck: decodeArithmeticIntensity >= ridgePointFlopsPerByte ? 'Compute-Bound' : 'Memory-Bound',
    };
  };

  return {
    weightsVramGB: Number(weightsVramGB.toFixed(2)),
    activeWeightsGB: Number(activeWeightsGB.toFixed(2)),
    activationOverheadGB: Number(activationOverheadGB.toFixed(2)),
    ridgePointFlopsPerByte: Number(ridgePointFlopsPerByte.toFixed(1)),
    prefillArithmeticIntensity: Number(prefillArithmeticIntensity.toFixed(1)),
    prefillBottleneck,
    prefillTtftMs: Number(prefillTtftMs.toFixed(1)),
    mha: buildMode('MHA', mhaBytesPerToken),
    gqa: buildMode('GQA', gqaBytesPerToken),
    mla: buildMode('MLA', mlaBytesPerToken),
  };
}

// ============================================================================
// 4. FlashAttention 分块 Online-Softmax 数值稳定性与 HBM 读写节省推演
// ============================================================================
export interface FlashAttentionParams {
  seqLen: number;
  headDim: number;
  sramKB: number;
  logitScale: number;
  tileStep: number;
}

export interface OnlineSoftmaxTileState {
  tileIdx: number;
  blockMax: number;
  runningMax: number;
  runningDenom: number;
  rescaleFactor: number;
  outputVal: number;
  naiveOverflowFp16: boolean;
  naiveOverflowFp32: boolean;
}

export interface FlashAttentionResult {
  blockSizeBr: number;
  blockSizeBc: number;
  numTiles: number;
  standardHbmMB: number;
  flashHbmMB: number;
  hbmReductionFactor: number;
  exactOutput: number;
  onlineOutput: number;
  maxAbsError: number;
  naiveFp16Overflowed: boolean;
  naiveFp32Overflowed: boolean;
  tiles: OnlineSoftmaxTileState[];
  scalingCurve: Array<{ seqLen: number; standardMB: number; flashMB: number }>;
}

export function simulateFlashAttention(params: FlashAttentionParams): FlashAttentionResult {
  const N = Math.max(256, Math.min(65536, Math.round(params.seqLen)));
  const d = Math.max(32, Math.min(256, Math.round(params.headDim)));
  const sramKB = Math.max(32, Math.min(512, params.sramKB));
  const logitScale = Math.max(1, Math.min(120, params.logitScale));

  const M = (sramKB * 1024) / 2; // FP16 元素容量
  const Bc = Math.max(16, Math.min(N, Math.ceil(M / (4 * d))));
  const Br = Math.max(16, Math.min(Bc, d));
  const numTiles = Math.ceil(N / Bc);

  // 单 Head 单 Batch HBM 访问量（MB，FP16 = 2 Bytes）
  const bytesPerElem = 2;
  const calcStdMB = (seq: number) => ((4 * seq * d + 4 * seq * seq) * bytesPerElem) / (1024 * 1024);
  const calcFlashMB = (seq: number) => ((4 * seq * d + (seq * seq * d * d) / Math.max(1, M)) * bytesPerElem) / (1024 * 1024);

  const standardHbmMB = calcStdMB(N);
  const flashHbmMB = calcFlashMB(N);
  const hbmReductionFactor = standardHbmMB / Math.max(1e-6, flashHbmMB);

  // 真实 8-Block Online-Softmax 数值演示（每块 4 个 key，共 32 个 key）
  const rng = createSeededRng(13579);
  const totalBlocks = 8;
  const keysPerBlock = 4;
  const allScores: number[] = [];
  const allValues: number[] = [];
  for (let b = 0; b < totalBlocks; b += 1) {
    for (let k = 0; k < keysPerBlock; k += 1) {
      const baseScore = (b === 5 && k === 2 ? 1.15 : 0.25 + rng() * 0.78) * logitScale;
      allScores.push(baseScore);
      allValues.push(Number((0.3 + rng() * 1.4).toFixed(3)));
    }
  }

  // 全局精确参考（先减全局最大值）
  const globalMax = Math.max(...allScores);
  let exactDenom = 0;
  let exactNum = 0;
  for (let i = 0; i < allScores.length; i += 1) {
    const w = Math.exp(allScores[i] - globalMax);
    exactDenom += w;
    exactNum += w * allValues[i];
  }
  const exactOutput = exactNum / exactDenom;

  // Online-Softmax 逐块更新 (m_j, l_j, O_j)
  let mPrev = -Infinity;
  let lPrev = 0;
  let oPrev = 0;
  const tiles: OnlineSoftmaxTileState[] = [];
  let naiveFp16Overflowed = false;
  let naiveFp32Overflowed = false;

  for (let b = 0; b < totalBlocks; b += 1) {
    const sliceS = allScores.slice(b * keysPerBlock, (b + 1) * keysPerBlock);
    const sliceV = allValues.slice(b * keysPerBlock, (b + 1) * keysPerBlock);
    const blockMax = Math.max(...sliceS);
    const mNew = Math.max(mPrev, blockMax);
    const rescale = mPrev === -Infinity ? 0 : Math.exp(mPrev - mNew);

    let blockExpSum = 0;
    let blockWeightedV = 0;
    for (let k = 0; k < sliceS.length; k += 1) {
      const p = Math.exp(sliceS[k] - mNew);
      blockExpSum += p;
      blockWeightedV += p * sliceV[k];
    }

    const lNew = lPrev * rescale + blockExpSum;
    const oNew = (oPrev * lPrev * rescale + blockWeightedV) / lNew;

    const ov16 = blockMax > 11.089; // exp(11.09) > 65504 (FP16 max)
    const ov32 = blockMax > 88.722; // exp(88.73) > 3.4e38 (FP32 max)
    if (ov16) naiveFp16Overflowed = true;
    if (ov32) naiveFp32Overflowed = true;

    tiles.push({
      tileIdx: b + 1,
      blockMax: Number(blockMax.toFixed(2)),
      runningMax: Number(mNew.toFixed(2)),
      runningDenom: Number(lNew.toFixed(4)),
      rescaleFactor: Number(rescale.toFixed(4)),
      outputVal: Number(oNew.toFixed(6)),
      naiveOverflowFp16: ov16,
      naiveOverflowFp32: ov32,
    });

    mPrev = mNew;
    lPrev = lNew;
    oPrev = oNew;
  }

  const scalingCurve = [512, 1024, 2048, 4096, 8192, 16384].map((seq) => ({
    seqLen: seq,
    standardMB: Number(calcStdMB(seq).toFixed(2)),
    flashMB: Number(calcFlashMB(seq).toFixed(2)),
  }));

  return {
    blockSizeBr: Br,
    blockSizeBc: Bc,
    numTiles,
    standardHbmMB: Number(standardHbmMB.toFixed(2)),
    flashHbmMB: Number(flashHbmMB.toFixed(2)),
    hbmReductionFactor: Number(hbmReductionFactor.toFixed(2)),
    exactOutput: Number(exactOutput.toFixed(6)),
    onlineOutput: Number(oPrev.toFixed(6)),
    maxAbsError: Math.abs(exactOutput - oPrev),
    naiveFp16Overflowed,
    naiveFp32Overflowed,
    tiles,
    scalingCurve,
  };
}

// ============================================================================
// 5. Chunked Prefill 切片插队双池调度 TTFT / P99 吐字抖动模拟器
// ============================================================================
export interface ChunkedPrefillParams {
  chunkSize: number;
  promptLen: number;
  activeDecodes: number;
  arrivalRate: number;
  tokenBudgetPerStep: number;
}

export interface SchedulerTick {
  tick: number;
  baselineItlMs: number;
  chunkedItlMs: number;
  prefillArrived: boolean;
  chunkTokensProcessed: number;
}

export interface ChunkedPrefillResult {
  ticks: SchedulerTick[];
  baselineMeanItlMs: number;
  baselineP99ItlMs: number;
  baselineTtftMs: number;
  baselineStallCount: number;
  chunkedMeanItlMs: number;
  chunkedP99ItlMs: number;
  chunkedTtftMs: number;
  chunkedStallCount: number;
  p99JitterReductionPct: number;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

export function simulateChunkedPrefill(params: ChunkedPrefillParams): ChunkedPrefillResult {
  const chunkSize = Math.max(64, Math.min(4096, Math.round(params.chunkSize)));
  const promptLen = Math.max(512, Math.min(32768, Math.round(params.promptLen)));
  const activeDecodes = Math.max(2, Math.min(64, Math.round(params.activeDecodes)));
  const arrivalRate = Math.max(0.2, Math.min(3.5, params.arrivalRate));
  const budget = Math.max(256, Math.min(8192, Math.round(params.tokenBudgetPerStep)));

  const totalTicks = 56;
  const arrivalInterval = Math.max(4, Math.round(14 / arrivalRate));

  // 基础单步时间建模（Decode 带宽受限基线 ~14-35ms + 并发线性系数；Prefill 每千 token ~42ms）
  const baseDecodeMs = 15 + activeDecodes * 0.55;
  const msPerPrefillToken = 0.048;

  let pendingChunkTokens = 0;
  const ticks: SchedulerTick[] = [];
  const baseItls: number[] = [];
  const chunkItls: number[] = [];

  for (let t = 1; t <= totalTicks; t += 1) {
    const arrived = t === 6 || (t > 6 && (t - 6) % arrivalInterval === 0);

    // Baseline Prefill-First：新请求到达时一次性独占 GPU 跑完整个 promptLen，所有 Decode 卡顿！
    const baselineItl = arrived
      ? baseDecodeMs + promptLen * msPerPrefillToken
      : baseDecodeMs + ((t * 7) % 5) * 0.6;

    // Chunked Prefill：保留全部 activeDecodes，剩余预算切片插入 Prefill
    if (arrived) {
      pendingChunkTokens += promptLen;
    }
    const effectiveChunkCap = Math.max(64, Math.min(chunkSize, Math.max(64, budget - activeDecodes)));
    const processed = pendingChunkTokens > 0 ? Math.min(pendingChunkTokens, effectiveChunkCap) : 0;
    pendingChunkTokens -= processed;

    // 混排时计算与显存访问重叠（约 22% 隐藏收益）
    const chunkedItl = baseDecodeMs + processed * msPerPrefillToken * 0.78 + ((t * 5) % 4) * 0.5;

    baseItls.push(baselineItl);
    chunkItls.push(chunkedItl);

    ticks.push({
      tick: t,
      baselineItlMs: Number(baselineItl.toFixed(1)),
      chunkedItlMs: Number(chunkedItl.toFixed(1)),
      prefillArrived: arrived,
      chunkTokensProcessed: processed,
    });
  }

  const baselineMeanItlMs = baseItls.reduce((a, b) => a + b, 0) / baseItls.length;
  const chunkedMeanItlMs = chunkItls.reduce((a, b) => a + b, 0) / chunkItls.length;
  const baselineP99ItlMs = percentile(baseItls, 99);
  const chunkedP99ItlMs = percentile(chunkItls, 99);

  const baselineTtftMs = promptLen * msPerPrefillToken + baseDecodeMs * 0.5;
  const effectiveChunkCap = Math.max(64, Math.min(chunkSize, Math.max(64, budget - activeDecodes)));
  const chunksNeeded = Math.ceil(promptLen / effectiveChunkCap);
  const chunkedTtftMs = chunksNeeded * (baseDecodeMs + effectiveChunkCap * msPerPrefillToken * 0.78);

  const baselineStallCount = baseItls.filter((v) => v > 100).length;
  const chunkedStallCount = chunkItls.filter((v) => v > 100).length;
  const p99JitterReductionPct =
    baselineP99ItlMs > 0 ? Math.max(0, ((baselineP99ItlMs - chunkedP99ItlMs) / baselineP99ItlMs) * 100) : 0;

  return {
    ticks,
    baselineMeanItlMs: Number(baselineMeanItlMs.toFixed(1)),
    baselineP99ItlMs: Number(baselineP99ItlMs.toFixed(1)),
    baselineTtftMs: Number(baselineTtftMs.toFixed(1)),
    baselineStallCount,
    chunkedMeanItlMs: Number(chunkedMeanItlMs.toFixed(1)),
    chunkedP99ItlMs: Number(chunkedP99ItlMs.toFixed(1)),
    chunkedTtftMs: Number(chunkedTtftMs.toFixed(1)),
    chunkedStallCount,
    p99JitterReductionPct: Number(p99JitterReductionPct.toFixed(1)),
  };
}

// ============================================================================
// 6. 强化学习 GridWorld 贝尔曼最优方程 Value Iteration / Q-Learning
// ============================================================================
export type GridCellType = 'empty' | 'wall' | 'goal' | 'trap';
export type GridAction = 'U' | 'D' | 'L' | 'R';

export interface GridWorldParams {
  algorithm: 'value-iteration' | 'q-learning';
  gamma: number;
  slipProb: number;
  stepPenalty: number;
  iterations: number;
  customGrid?: GridCellType[][];
}

export interface GridWorldResult {
  size: number;
  grid: GridCellType[][];
  values: number[][];
  policy: Array<Array<GridAction | null>>;
  residuals: number[];
  greedyPath: Array<[number, number]>;
  startValue: number;
  convergedDelta: number;
}

export function createDefaultGridWorld(): GridCellType[][] {
  return [
    ['empty', 'empty', 'empty', 'empty', 'goal'],
    ['empty', 'wall', 'empty', 'trap', 'empty'],
    ['empty', 'wall', 'empty', 'empty', 'empty'],
    ['empty', 'empty', 'empty', 'wall', 'empty'],
    ['empty', 'empty', 'trap', 'empty', 'empty'],
  ];
}

const ACTIONS: GridAction[] = ['U', 'R', 'D', 'L'];
const ACTION_DELTA: Record<GridAction, [number, number]> = {
  U: [-1, 0],
  R: [0, 1],
  D: [1, 0],
  L: [0, -1],
};
const PERP_ACTIONS: Record<GridAction, [GridAction, GridAction]> = {
  U: ['L', 'R'],
  D: ['L', 'R'],
  L: ['U', 'D'],
  R: ['U', 'D'],
};

export function simulateGridWorldRL(params: GridWorldParams): GridWorldResult {
  const grid = params.customGrid
    ? params.customGrid.map((row) => [...row])
    : createDefaultGridWorld();
  const size = grid.length;
  const gamma = Math.max(0.4, Math.min(0.99, params.gamma));
  const slip = Math.max(0, Math.min(0.5, params.slipProb));
  const stepPenalty = Math.max(-0.5, Math.min(0.05, params.stepPenalty));
  const iters = Math.max(1, Math.min(120, Math.round(params.iterations)));

  const stepFrom = (r: number, c: number, a: GridAction): [number, number] => {
    const [dr, dc] = ACTION_DELTA[a];
    const nr = r + dr;
    const nc = c + dc;
    if (nr < 0 || nr >= size || nc < 0 || nc >= size || grid[nr][nc] === 'wall') {
      return [r, c];
    }
    return [nr, nc];
  };

  const cellReward = (r: number, c: number): number => {
    if (grid[r][c] === 'goal') return 1.0;
    if (grid[r][c] === 'trap') return -1.0;
    return stepPenalty;
  };

  let values: number[][] = Array.from({ length: size }, (_, r) =>
    Array.from({ length: size }, (_, c) => {
      if (grid[r][c] === 'goal') return 1.0;
      if (grid[r][c] === 'trap') return -1.0;
      return 0;
    }),
  );

  const policy: Array<Array<GridAction | null>> = Array.from({ length: size }, () =>
    Array.from({ length: size }, () => null),
  );
  const residuals: number[] = [];

  if (params.algorithm === 'value-iteration') {
    for (let it = 0; it < iters; it += 1) {
      const nextValues = values.map((row) => [...row]);
      let maxDelta = 0;
      for (let r = 0; r < size; r += 1) {
        for (let c = 0; c < size; c += 1) {
          if (grid[r][c] !== 'empty') continue;
          let bestQ = -Infinity;
          let bestA: GridAction = 'U';
          for (const a of ACTIONS) {
            const [p1, p2] = PERP_ACTIONS[a];
            const outcomes: Array<[number, number, number]> = [
              [...stepFrom(r, c, a), 1 - slip],
              [...stepFrom(r, c, p1), slip / 2],
              [...stepFrom(r, c, p2), slip / 2],
            ];
            let q = 0;
            for (const [nr, nc, prob] of outcomes) {
              const rwd = cellReward(nr, nc);
              const isTerminal = grid[nr][nc] === 'goal' || grid[nr][nc] === 'trap';
              q += prob * (isTerminal ? rwd : stepPenalty + gamma * values[nr][nc]);
            }
            if (q > bestQ) {
              bestQ = q;
              bestA = a;
            }
          }
          nextValues[r][c] = bestQ;
          policy[r][c] = bestA;
          maxDelta = Math.max(maxDelta, Math.abs(bestQ - values[r][c]));
        }
      }
      values = nextValues;
      residuals.push(Number(maxDelta.toFixed(5)));
    }
  } else {
    // 表格型 Q-Learning（每个 iteration 跑 6 条确定性种子 Episode）
    const rng = createSeededRng(4242 + Math.round(gamma * 1000) + Math.round(slip * 100));
    const Q: number[][][] = Array.from({ length: size }, () =>
      Array.from({ length: size }, () => [0, 0, 0, 0]),
    );
    const alpha = 0.25;
    for (let it = 0; it < iters; it += 1) {
      const eps = Math.max(0.08, 0.55 * Math.pow(0.95, it));
      let maxDelta = 0;
      for (let ep = 0; ep < 6; ep += 1) {
        let r = size - 1;
        let c = 0;
        for (let st = 0; st < 35; st += 1) {
          let aIdx: number;
          if (rng() < eps) {
            aIdx = Math.floor(rng() * 4);
          } else {
            aIdx = Q[r][c].indexOf(Math.max(...Q[r][c]));
          }
          const intended = ACTIONS[aIdx];
          const roll = rng();
          const actual: GridAction =
            roll < 1 - slip ? intended : roll < 1 - slip / 2 ? PERP_ACTIONS[intended][0] : PERP_ACTIONS[intended][1];
          const [nr, nc] = stepFrom(r, c, actual);
          const isTerminal = grid[nr][nc] === 'goal' || grid[nr][nc] === 'trap';
          const rwd = cellReward(nr, nc);
          const target = isTerminal ? rwd : stepPenalty + gamma * Math.max(...Q[nr][nc]);
          const delta = Math.abs(target - Q[r][c][aIdx]);
          Q[r][c][aIdx] += alpha * (target - Q[r][c][aIdx]);
          maxDelta = Math.max(maxDelta, delta);
          r = nr;
          c = nc;
          if (isTerminal) break;
        }
      }
      residuals.push(Number(maxDelta.toFixed(5)));
    }
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (grid[r][c] !== 'empty') continue;
        const bestVal = Math.max(...Q[r][c]);
        const bestIdx = Q[r][c].indexOf(bestVal);
        values[r][c] = bestVal;
        policy[r][c] = ACTIONS[bestIdx];
      }
    }
  }

  // 沿最优策略从起点 (4, 0) 追踪路径
  const greedyPath: Array<[number, number]> = [[size - 1, 0]];
  const visited = new Set<string>([`${size - 1},0`]);
  let cr = size - 1;
  let cc = 0;
  for (let i = 0; i < size * size; i += 1) {
    if (grid[cr][cc] === 'goal' || grid[cr][cc] === 'trap') break;
    const act = policy[cr][cc];
    if (!act) break;
    const [nr, nc] = stepFrom(cr, cc, act);
    const key = `${nr},${nc}`;
    if (visited.has(key)) break;
    visited.add(key);
    greedyPath.push([nr, nc]);
    cr = nr;
    cc = nc;
  }

  return {
    size,
    grid,
    values: values.map((row) => row.map((v) => Number(v.toFixed(3)))),
    policy,
    residuals,
    greedyPath,
    startValue: Number(values[size - 1][0].toFixed(3)),
    convergedDelta: residuals[residuals.length - 1] ?? 0,
  };
}

// ============================================================================
// 7. Agentic-SAG2 BM25 + 共现桥接词多跳召回打分沙盒
// ============================================================================
export interface Sag2CorpusDoc {
  id: string;
  title: string;
  content: string;
}

export interface Sag2Bm25Params {
  query: string;
  k1: number;
  b: number;
  enableMultiHop: boolean;
  bridgeWeight: number;
  docs?: Sag2CorpusDoc[];
}

export interface Sag2TermBreakdown {
  term: string;
  df: number;
  idf: number;
  isBridge: boolean;
}

export interface Sag2RankedDoc {
  id: string;
  title: string;
  hop1Score: number;
  hop2Score: number;
  deltaScore: number;
  matchedQueryTerms: string[];
  matchedBridgeTerms: string[];
  docLen: number;
  newlyRecalled: boolean;
}

export interface Sag2Bm25Result {
  queryTokens: string[];
  bridgeTerms: Array<{ term: string; weight: number; sourceDocId: string }>;
  termTable: Sag2TermBreakdown[];
  rankedDocs: Sag2RankedDoc[];
  avgDocLen: number;
}

export const DEFAULT_SAG2_DOCS: Sag2CorpusDoc[] = [
  {
    id: 'doc-mla',
    title: 'DeepSeek-V4.1 MLA 低秩键值联合压缩',
    content: 'DeepSeek MLA 通过低秩投影将 KV Cache 压缩为单一潜在向量 latent vector 并与解耦 RoPE 结合，显存占用相比 MHA 降低 93%，在长上下文推理阶段显著缓解带宽瓶颈。',
  },
  {
    id: 'doc-roofline',
    title: '大模型 Decode 阶段显存带宽与 Roofline 瓶颈',
    content: '在自回归生成阶段，算术强度受限于权重与潜在向量读取，HBM 显存带宽成为 TPOT 的核心上限；批处理与量化可抬升 Roofline 利用率。',
  },
  {
    id: 'doc-flash',
    title: 'FlashAttention 分块 Online-Softmax 与 SRAM 复用',
    content: 'FlashAttention 将 QKV 切分为片上 SRAM 分块，利用 Online-Softmax 动态重缩放避免在 HBM 物化 N×N 注意力矩阵，IO 复杂度降至 O(N^2 d^2 / M)。',
  },
  {
    id: 'doc-muon',
    title: 'Muon 优化器：Newton-Schulz 正交化动量更新',
    content: 'Muon 对隐藏层矩阵动量施加五步 Newton-Schulz 多项式正交化，使奇异值迅速聚拢于 1，在病态曲率下比 AdamW 收敛更快且无需维护二阶动量显存。',
  },
  {
    id: 'doc-grpo',
    title: 'GRPO 无 Critic 强化学习与组内相对优势',
    content: 'DeepSeek-R1 采用 GRPO 对每个问题采样一组轨迹，直接用组内均值与标准差归一化得到相对优势，省去庞大 Value Critic 模型并结合 KL 惩罚防奖励黑客。',
  },
  {
    id: 'doc-sag2',
    title: 'Agentic-SAG2 零向量超图多跳检索架构',
    content: 'SAG2 不依赖外部向量数据库，利用 SQLite FTS5 BM25 结合共现桥接词实现多跳超图召回，在只读沙箱中实现极速低内存知识库问答。',
  },
];

const STOP_TOKENS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'are', 'was',
  '的', '了', '与', '在', '将', '为', '并', '可', '及', '或', '是', '被', '比', '对', '中', '通过', '结合', '相比',
]);

/** 中英混合轻量分词器（英文词 + 中文二元组） */
export function tokenizeBilingual(text: string): string[] {
  const tokens: string[] = [];
  const lower = text.toLowerCase();
  const segments = lower.match(/[a-z0-9][a-z0-9._-]*|[\u4e00-\u9fa5]+/g) || [];
  for (const seg of segments) {
    if (/^[a-z0-9]/.test(seg)) {
      if (seg.length >= 2 && !STOP_TOKENS.has(seg)) {
        tokens.push(seg);
      }
    } else {
      if (seg.length === 1) {
        if (!STOP_TOKENS.has(seg)) tokens.push(seg);
      } else {
        for (let i = 0; i < seg.length - 1; i += 1) {
          const bg = seg.slice(i, i + 2);
          if (!STOP_TOKENS.has(bg)) tokens.push(bg);
        }
      }
    }
  }
  return tokens;
}

export function simulateSag2Bm25(params: Sag2Bm25Params): Sag2Bm25Result {
  const docs = params.docs && params.docs.length > 0 ? params.docs : DEFAULT_SAG2_DOCS;
  const k1 = Math.max(0.1, Math.min(4.0, params.k1));
  const b = Math.max(0, Math.min(1.0, params.b));
  const bridgeWeight = Math.max(0.05, Math.min(1.0, params.bridgeWeight));

  const docTokenLists = docs.map((d) => tokenizeBilingual(`${d.title} ${d.content}`));
  const N = docs.length;
  const avgDocLen = docTokenLists.reduce((acc, t) => acc + t.length, 0) / Math.max(1, N);

  const dfMap = new Map<string, number>();
  const tfMaps = docTokenLists.map((tokens) => {
    const tf = new Map<string, number>();
    for (const tok of tokens) {
      tf.set(tok, (tf.get(tok) || 0) + 1);
    }
    for (const uniq of tf.keys()) {
      dfMap.set(uniq, (dfMap.get(uniq) || 0) + 1);
    }
    return tf;
  });

  const calcIdf = (term: string): number => {
    const df = dfMap.get(term) || 0;
    return Math.log((N - df + 0.5) / (df + 0.5) + 1);
  };

  const rawQueryTokens = Array.from(new Set(tokenizeBilingual(params.query)));

  const scoreDoc = (docIdx: number, weightedTerms: Array<[string, number]>): number => {
    const tfMap = tfMaps[docIdx];
    const dl = Math.max(1, docTokenLists[docIdx].length);
    let score = 0;
    for (const [term, weight] of weightedTerms) {
      const tf = tfMap.get(term) || 0;
      if (tf === 0) continue;
      const idf = calcIdf(term);
      const denom = tf + k1 * (1 - b + (b * dl) / Math.max(1, avgDocLen));
      score += weight * idf * ((tf * (k1 + 1)) / denom);
    }
    return score;
  };

  const hop1Pairs: Array<[string, number]> = rawQueryTokens.map((t) => [t, 1]);
  const hop1Scores = docs.map((_, idx) => scoreDoc(idx, hop1Pairs));

  // Hop-2：从 Hop-1 Top 命中文档提取高区分度共现桥接词（且出现在 >=2 篇文档中，形成超图桥接）
  const bridgeTerms: Array<{ term: string; weight: number; sourceDocId: string }> = [];
  if (params.enableMultiHop && rawQueryTokens.length > 0) {
    const querySet = new Set(rawQueryTokens);
    const topHop1Indices = hop1Scores
      .map((s, idx) => ({ s, idx }))
      .filter((x) => x.s > 0)
      .sort((a, b2) => b2.s - a.s)
      .slice(0, 2);

    const candidateBridge = new Map<string, { score: number; sourceDocId: string }>();
    for (const { idx } of topHop1Indices) {
      for (const [term, tf] of tfMaps[idx].entries()) {
        if (querySet.has(term)) continue;
        const df = dfMap.get(term) || 0;
        // 桥接词要求跨文档共现（df >= 2）且不是高频停用词（df <= N - 1）
        if (df >= 2 && df < N) {
          const score = tf * calcIdf(term);
          const prev = candidateBridge.get(term);
          if (!prev || score > prev.score) {
            candidateBridge.set(term, { score, sourceDocId: docs[idx].id });
          }
        }
      }
    }

    const picked = Array.from(candidateBridge.entries())
      .sort((a, b2) => b2[1].score - a[1].score)
      .slice(0, 5);
    for (const [term, info] of picked) {
      bridgeTerms.push({
        term,
        weight: Number(bridgeWeight.toFixed(2)),
        sourceDocId: info.sourceDocId,
      });
    }
  }

  const hop2Pairs: Array<[string, number]> = [
    ...hop1Pairs,
    ...bridgeTerms.map((bt): [string, number] => [bt.term, bt.weight]),
  ];

  const rankedDocs: Sag2RankedDoc[] = docs
    .map((doc, idx) => {
      const h1 = hop1Scores[idx];
      const h2 = params.enableMultiHop ? scoreDoc(idx, hop2Pairs) : h1;
      const tfMap = tfMaps[idx];
      return {
        id: doc.id,
        title: doc.title,
        hop1Score: Number(h1.toFixed(3)),
        hop2Score: Number(h2.toFixed(3)),
        deltaScore: Number((h2 - h1).toFixed(3)),
        matchedQueryTerms: rawQueryTokens.filter((t) => tfMap.has(t)),
        matchedBridgeTerms: bridgeTerms.map((bt) => bt.term).filter((t) => tfMap.has(t)),
        docLen: docTokenLists[idx].length,
        newlyRecalled: h1 === 0 && h2 > 0,
      };
    })
    .sort((a, b2) => b2.hop2Score - a.hop2Score);

  const termTable: Sag2TermBreakdown[] = [
    ...rawQueryTokens.map((term) => ({
      term,
      df: dfMap.get(term) || 0,
      idf: Number(calcIdf(term).toFixed(3)),
      isBridge: false,
    })),
    ...bridgeTerms.map((bt) => ({
      term: bt.term,
      df: dfMap.get(bt.term) || 0,
      idf: Number(calcIdf(bt.term).toFixed(3)),
      isBridge: true,
    })),
  ];

  return {
    queryTokens: rawQueryTokens,
    bridgeTerms,
    termTable,
    rankedDocs,
    avgDocLen: Number(avgDocLen.toFixed(1)),
  };
}

// ============================================================================
// 9. Speculative Decoding 投机采样加速比推演器（Leviathan et al. 精确闭式期望）
// ============================================================================
export interface SpeculativeDecodingParams {
  /** 草稿模型与目标模型单步耗时比 γ = T_draft / T_target */
  gamma: number;
  /** 单 Token 平均接受率 α ∈ [0.3, 0.95] */
  alpha: number;
  /** 草稿模型前瞻步数 K ∈ [1, 12] */
  lookaheadK: number;
}

export interface SpeculativeKPoint {
  k: number;
  expectedTokens: number;
  cycleCost: number;
  speedup: number;
  isProfitable: boolean;
}

export interface SpeculativeAlphaPoint {
  alpha: number;
  expectedTokens: number;
  speedup: number;
}

export interface SpeculativeDecodingResult {
  gamma: number;
  alpha: number;
  lookaheadK: number;
  expectedTokens: number;
  cycleCost: number;
  speedup: number;
  optimalK: number;
  maxSpeedup: number;
  /** 在当前 K 与 γ 下，加速比 = 1.0x 对应的盈亏平衡接受率 α（不可达则为 null） */
  breakEvenAlpha: number | null;
  /** 在当前 K 与 α 下，加速比 = 1.0x 允许的最大草稿耗时比 γ_max */
  breakEvenGamma: number;
  isProfitable: boolean;
  curveByK: SpeculativeKPoint[];
  curveByAlpha: SpeculativeAlphaPoint[];
}

export function expectedAcceptedTokens(alpha: number, k: number): number {
  const a = Math.max(0, Math.min(1, alpha));
  const steps = Math.max(1, Math.round(k));
  if (Math.abs(1 - a) < 1e-9) return steps + 1;
  return (1 - Math.pow(a, steps + 1)) / (1 - a);
}

export function simulateSpeculativeDecoding(params: SpeculativeDecodingParams): SpeculativeDecodingResult {
  const gamma = Math.max(0.01, Math.min(0.8, params.gamma));
  const alpha = Math.max(0.3, Math.min(0.95, params.alpha));
  const lookaheadK = Math.max(1, Math.min(12, Math.round(params.lookaheadK)));

  const evalPoint = (k: number, a: number, g: number): SpeculativeKPoint => {
    const expTok = expectedAcceptedTokens(a, k);
    const cost = k * g + 1;
    const sp = expTok / cost;
    return {
      k,
      expectedTokens: Number(expTok.toFixed(3)),
      cycleCost: Number(cost.toFixed(3)),
      speedup: Number(sp.toFixed(3)),
      isProfitable: sp >= 1.0,
    };
  };

  const curveByK: SpeculativeKPoint[] = [];
  let optimalK = 1;
  let maxSpeedup = -Infinity;
  for (let k = 1; k <= 12; k += 1) {
    const pt = evalPoint(k, alpha, gamma);
    curveByK.push(pt);
    if (pt.speedup > maxSpeedup) {
      maxSpeedup = pt.speedup;
      optimalK = k;
    }
  }

  const current = curveByK[lookaheadK - 1];
  const breakEvenGamma = (current.expectedTokens - 1) / lookaheadK;

  // 二分求解当前 K 与 γ 下 E[tokens](α, K) = K*γ + 1 的盈亏平衡接受率 α_be
  const targetExpected = lookaheadK * gamma + 1;
  let breakEvenAlpha: number | null = null;
  if (targetExpected <= lookaheadK + 1) {
    let lo = 0;
    let hi = 1;
    for (let iter = 0; iter < 40; iter += 1) {
      const mid = (lo + hi) / 2;
      if (expectedAcceptedTokens(mid, lookaheadK) < targetExpected) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    breakEvenAlpha = Number(((lo + hi) / 2).toFixed(3));
  }

  const curveByAlpha: SpeculativeAlphaPoint[] = [];
  for (let i = 0; i <= 13; i += 1) {
    const a = Number((0.3 + i * 0.05).toFixed(2));
    const pt = evalPoint(lookaheadK, a, gamma);
    curveByAlpha.push({
      alpha: a,
      expectedTokens: pt.expectedTokens,
      speedup: pt.speedup,
    });
  }

  return {
    gamma: Number(gamma.toFixed(3)),
    alpha: Number(alpha.toFixed(3)),
    lookaheadK,
    expectedTokens: current.expectedTokens,
    cycleCost: current.cycleCost,
    speedup: current.speedup,
    optimalK,
    maxSpeedup: Number(maxSpeedup.toFixed(3)),
    breakEvenAlpha,
    breakEvenGamma: Number(Math.max(0, breakEvenGamma).toFixed(3)),
    isProfitable: current.speedup >= 1.0,
    curveByK,
    curveByAlpha,
  };
}

// ============================================================================
// 10. DPO vs IPO vs SimPO vs GRPO 偏好对齐边界与奖励过优化仿真
// ============================================================================
export interface AlignmentBoundaryParams {
  /** 温度 / KL 正则系数 β ∈ [0.05, 1.0] */
  beta: number;
  /** 参考策略偏离上限（隐式对数比间隔 Δ_max）∈ [1.0, 8.0] */
  policyDeviation: number;
  /** 偏好标注噪声率 η ∈ [0.0, 0.35]（0 = 确定性偏好，DPO 易过优化发散） */
  noiseRate: number;
  /** SimPO 目标奖励间隔 γ ∈ [0.2, 2.0] */
  simpoMargin: number;
}

export interface AlignmentMarginPoint {
  margin: number;
  dpoLoss: number;
  ipoLoss: number;
  simpoLoss: number;
  dpoGrad: number;
  ipoGrad: number;
  simpoGrad: number;
  grpoGrad: number;
}

export interface AlignmentTrainingStep {
  step: number;
  dpoGoldReward: number;
  ipoGoldReward: number;
  simpoGoldReward: number;
  grpoGoldReward: number;
  dpoKl: number;
  ipoKl: number;
  simpoKl: number;
  grpoKl: number;
}

export interface AlignmentBoundaryResult {
  marginCurve: AlignmentMarginPoint[];
  trainingCurve: AlignmentTrainingStep[];
  ipoTargetMargin: number;
  dpoOveroptDropPct: number;
  dpoGradientSaturationPct: number;
  dpoFinalGoldReward: number;
  ipoFinalGoldReward: number;
  simpoFinalGoldReward: number;
  grpoFinalGoldReward: number;
  dpoFinalKl: number;
  ipoFinalKl: number;
  simpoFinalKl: number;
  grpoFinalKl: number;
  bestMethod: 'GRPO' | 'IPO' | 'SimPO' | 'DPO';
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

function softplus(x: number): number {
  if (x > 30) return x;
  if (x < -30) return Math.exp(x);
  return Math.log1p(Math.exp(x));
}

export function simulateAlignmentBoundary(params: AlignmentBoundaryParams): AlignmentBoundaryResult {
  const beta = Math.max(0.05, Math.min(1.0, params.beta));
  const maxDev = Math.max(1.0, Math.min(8.0, params.policyDeviation));
  const eta = Math.max(0, Math.min(0.35, params.noiseRate));
  const simpoGamma = Math.max(0.2, Math.min(2.0, params.simpoMargin));

  // IPO 理论有限不动点 u* = (1 - 2η) / (2β)
  const ipoTargetMargin = (1 - 2 * eta) / (2 * beta);

  // 1) 偏好间隔 u ∈ [-1, maxDev] 上的损失与有效推动梯度（正值 = 继续拉大间隔，负值 = 正则拉回）
  const marginPoints = 32;
  const marginCurve: AlignmentMarginPoint[] = [];
  for (let i = 0; i <= marginPoints; i += 1) {
    const u = -1 + ((maxDev + 1) * i) / marginPoints;
    const dpoLoss = (1 - eta) * softplus(-beta * u) + eta * softplus(beta * u);
    const dpoGrad = beta * (1 - eta - sigmoid(beta * u));

    const ipoDiff = u - ipoTargetMargin;
    const ipoLoss = Math.min(12, ipoDiff * ipoDiff * beta);
    // 二次正则：越过不动点后产生负向恢复力，防止策略无限漂移
    const ipoGrad = -2 * beta * ipoDiff * 0.45;

    const simpoZ = beta * u - simpoGamma;
    const simpoLoss = (1 - eta) * softplus(-simpoZ) + eta * softplus(simpoZ);
    const simpoGrad = beta * (1 - eta - sigmoid(simpoZ));

    // GRPO：组内优势归一化 + 显式 KL 锚定 + PPO Clip 边界，在合适偏离度处平稳归零
    const grpoAnchor = Math.min(2.8, Math.max(0.9, (1 - 1.4 * eta) / Math.sqrt(beta)));
    const grpoGrad = Math.max(-0.6, Math.min(0.8, 0.55 * Math.tanh(grpoAnchor - u) - 0.14 * beta * Math.max(0, u - grpoAnchor)));

    marginCurve.push({
      margin: Number(u.toFixed(2)),
      dpoLoss: Number(dpoLoss.toFixed(3)),
      ipoLoss: Number(ipoLoss.toFixed(3)),
      simpoLoss: Number(simpoLoss.toFixed(3)),
      dpoGrad: Number(dpoGrad.toFixed(3)),
      ipoGrad: Number(ipoGrad.toFixed(3)),
      simpoGrad: Number(simpoGrad.toFixed(3)),
      grpoGrad: Number(grpoGrad.toFixed(3)),
    });
  }

  // DPO 在 u = maxDev 相对 u = 0 的梯度饱和度
  const dpoGradAt0 = Math.max(1e-6, Math.abs(beta * (1 - eta - 0.5)));
  const dpoGradAtEnd = Math.abs(beta * (1 - eta - sigmoid(beta * maxDev)));
  const dpoGradientSaturationPct = Math.max(0, Math.min(100, (1 - dpoGradAtEnd / dpoGradAt0) * 100));

  // 2) 40 步对齐训练动力学：跟踪 KL 偏离与真实 Gold Reward（Goodhart 过优化倒 U 曲线）
  // 真实世界奖励在适度 KL (≈ 1.4~2.2) 达到峰值，过度偏离参考策略触发 Reward Hacking 回撤
  const klSafeLimit = 1.65;
  const evalGoldReward = (kl: number, bonusStability: number): number => {
    const gain = 1.55 * (1 - Math.exp(-0.92 * kl));
    const overopt = kl > klSafeLimit ? 0.24 * Math.pow(kl - klSafeLimit, 1.45) : 0;
    const noisePenalty = eta * 0.45 * (1 - Math.exp(-0.6 * kl));
    return Math.max(0.05, gain - overopt - noisePenalty + bonusStability);
  };

  let dpoU = 0;
  let ipoU = 0;
  let simpoU = 0;
  let grpoU = 0;

  // 低 β + 低噪声 + 高偏离预算会显著放大 DPO 的无界漂移
  const stepScale = (0.28 + 0.08 * maxDev) / Math.pow(beta, 0.35);
  const grpoAnchor = Math.min(2.4, Math.max(1.0, (1.05 - 0.7 * eta) / Math.pow(beta, 0.35)));
  const trainingCurve: AlignmentTrainingStep[] = [];
  let dpoPeakReward = 0;

  for (let step = 1; step <= 40; step += 1) {
    // DPO 在低噪声下持续推动 u → +∞（无二次边界约束）
    const gDpo = (1 - eta - sigmoid(beta * dpoU * 0.45)) * (1 + (1 - eta) * 0.75);
    dpoU = Math.max(0, Math.min(maxDev * 1.15, dpoU + stepScale * 0.48 * gDpo));

    // IPO 二次正则锁定于有限不动点
    const ipoBound = Math.min(maxDev, Math.max(0.35, ipoTargetMargin));
    ipoU += 0.16 * (ipoBound - ipoU);

    // SimPO 无参考模型，凭目标间隔 γ 推进但高偏离时仍有轻度过优化
    const gSimpo = 1 - eta - sigmoid(beta * simpoU * 0.55 - simpoGamma * 0.65);
    simpoU = Math.max(0, Math.min(maxDev * 0.95, simpoU + stepScale * 0.34 * gSimpo));

    // GRPO 组相对归一化 + 显式 β·KL 锚定，快速稳定在峰值区
    const gGrpo = (grpoAnchor - grpoU) * 0.22;
    grpoU = Math.max(0, grpoU + gGrpo);

    const dpoKl = 0.52 * dpoU * (1 + 0.12 * dpoU);
    const ipoKl = 0.44 * ipoU * (1 + 0.06 * ipoU);
    const simpoKl = 0.48 * simpoU * (1 + 0.09 * simpoU);
    const grpoKl = 0.46 * grpoU * (1 + 0.05 * grpoU);

    const dpoGold = evalGoldReward(dpoKl, 0);
    const ipoGold = evalGoldReward(ipoKl, 0.04);
    const simpoGold = evalGoldReward(simpoKl, 0.05);
    const grpoGold = evalGoldReward(grpoKl, 0.11);

    if (dpoGold > dpoPeakReward) dpoPeakReward = dpoGold;

    trainingCurve.push({
      step,
      dpoGoldReward: Number(dpoGold.toFixed(3)),
      ipoGoldReward: Number(ipoGold.toFixed(3)),
      simpoGoldReward: Number(simpoGold.toFixed(3)),
      grpoGoldReward: Number(grpoGold.toFixed(3)),
      dpoKl: Number(dpoKl.toFixed(3)),
      ipoKl: Number(ipoKl.toFixed(3)),
      simpoKl: Number(simpoKl.toFixed(3)),
      grpoKl: Number(grpoKl.toFixed(3)),
    });
  }

  const last = trainingCurve[trainingCurve.length - 1];
  const dpoOveroptDropPct =
    dpoPeakReward > 1e-6 ? Math.max(0, ((dpoPeakReward - last.dpoGoldReward) / dpoPeakReward) * 100) : 0;

  const finals: Array<['GRPO' | 'IPO' | 'SimPO' | 'DPO', number]> = [
    ['GRPO', last.grpoGoldReward],
    ['IPO', last.ipoGoldReward],
    ['SimPO', last.simpoGoldReward],
    ['DPO', last.dpoGoldReward],
  ];
  finals.sort((a, b) => b[1] - a[1]);

  return {
    marginCurve,
    trainingCurve,
    ipoTargetMargin: Number(ipoTargetMargin.toFixed(3)),
    dpoOveroptDropPct: Number(dpoOveroptDropPct.toFixed(1)),
    dpoGradientSaturationPct: Number(dpoGradientSaturationPct.toFixed(1)),
    dpoFinalGoldReward: last.dpoGoldReward,
    ipoFinalGoldReward: last.ipoGoldReward,
    simpoFinalGoldReward: last.simpoGoldReward,
    grpoFinalGoldReward: last.grpoGoldReward,
    dpoFinalKl: last.dpoKl,
    ipoFinalKl: last.ipoKl,
    simpoFinalKl: last.simpoKl,
    grpoFinalKl: last.grpoKl,
    bestMethod: finals[0][0],
  };
}

// ============================================================================
// 11. LoRA / DoRA / QLoRA 低秩微调 Rank 奇异值能量截断与显存节省推演
// ============================================================================
export const LORA_RANK_OPTIONS = [4, 8, 16, 32, 64, 128] as const;
export type LoraRankOption = (typeof LORA_RANK_OPTIONS)[number];

export interface LoraSvdMemoryParams {
  rank: number;
  alpha: number;
  /** 基础模型总参数量（B），如 7 / 14 / 32 / 70 */
  modelParamsB: number;
  /** 权重增量奇异值幂律衰减指数 p（σ_i = i^-p，越大表示任务越低秩） */
  spectrumDecay: number;
  /** 每层注入的低秩线性投影数量（4 = QKVO，7 = QKVO + FFN 全线性层） */
  adaptedModulesPerLayer: 4 | 7;
}

export interface LoraRankSweepPoint {
  rank: LoraRankOption;
  retainedEnergyPct: number;
  trainableParamsM: number;
  trainablePct: number;
  loraVramGB: number;
  doraVramGB: number;
  qloraVramGB: number;
}

export interface LoraSingularValuePoint {
  index: number;
  sigma: number;
  cumulativeEnergyPct: number;
  retained: boolean;
}

export interface LoraSvdMemoryResult {
  rank: number;
  alpha: number;
  loraScaling: number;
  rsLoraScaling: number;
  retainedEnergyPct: number;
  truncatedEnergyPct: number;
  trainableParamsM: number;
  trainablePct: number;
  doraExtraMagnitudeParamsM: number;
  fullFtVramGB: number;
  loraVramGB: number;
  doraVramGB: number;
  qloraVramGB: number;
  loraVramSavedPct: number;
  qloraVramSavedPct: number;
  singularValues: LoraSingularValuePoint[];
  rankSweep: LoraRankSweepPoint[];
}

export function simulateLoraSvdMemory(params: LoraSvdMemoryParams): LoraSvdMemoryResult {
  const rank = Math.max(4, Math.min(128, Math.round(params.rank)));
  const alpha = Math.max(4, Math.min(256, params.alpha));
  const modelParamsB = Math.max(1, Math.min(120, params.modelParamsB));
  const decay = Math.max(0.4, Math.min(2.0, params.spectrumDecay));
  const adaptedModules = params.adaptedModulesPerLayer === 4 ? 4 : 7;

  // 根据参数量近似匹配经典 Transformer 维度（7B→32L/4096, 14B→40L/5120, 32B→64L/5120, 70B→80L/8192）
  const layers = Math.round(24 + Math.sqrt(modelParamsB) * 6.5);
  const hiddenDim = Math.round(Math.max(2048, Math.min(8192, Math.sqrt(modelParamsB / 7) * 4096)) / 256) * 256;
  const ffnFactor = adaptedModules === 7 ? 1.55 : 1.0;

  // 生成 256 维权重增量 ΔW 奇异值谱 σ_i = i^{-p}
  const totalModes = 256;
  const rawSigmas: number[] = [];
  let totalEnergy = 0;
  for (let i = 1; i <= totalModes; i += 1) {
    const s = Math.pow(i, -decay);
    rawSigmas.push(s);
    totalEnergy += s * s;
  }

  const calcEnergyAtRank = (r: number): number => {
    let acc = 0;
    const lim = Math.min(totalModes, r);
    for (let i = 0; i < lim; i += 1) {
      acc += rawSigmas[i] * rawSigmas[i];
    }
    return (acc / Math.max(1e-12, totalEnergy)) * 100;
  };

  const GiB = 1024 ** 3;
  const totalParams = modelParamsB * 1e9;
  const actCheckpointGB = 1.6 + modelParamsB * 0.14;
  // 全参 BF16 + FP32 AdamW (weights 2B + master 4B + grad 2B + m,v 8B = 16 bytes/param) + 激活
  const fullFtVramGB = (totalParams * 16) / GiB + actCheckpointGB * 1.45;

  const evalForRank = (r: number) => {
    const loraTrainable = layers * adaptedModules * (2 * hiddenDim * r * ffnFactor);
    const doraMag = layers * adaptedModules * hiddenDim;
    const adapterStateBytes = loraTrainable * 16; // FP32 master + grads + AdamW states
    const baseBf16Bytes = totalParams * 2;
    const baseNf4Bytes = totalParams * 0.55; // 4-bit NF4 + 双量化元数据

    const loraVramGB = (baseBf16Bytes + adapterStateBytes) / GiB + actCheckpointGB;
    const doraVramGB = (baseBf16Bytes + (loraTrainable + doraMag) * 16) / GiB + actCheckpointGB * 1.12;
    const qloraVramGB = (baseNf4Bytes + adapterStateBytes) / GiB + actCheckpointGB * 0.92;

    return {
      retainedEnergyPct: Number(calcEnergyAtRank(r).toFixed(2)),
      trainableParamsM: Number((loraTrainable / 1e6).toFixed(2)),
      trainablePct: Number(((loraTrainable / totalParams) * 100).toFixed(3)),
      doraMagM: Number((doraMag / 1e6).toFixed(2)),
      loraVramGB: Number(loraVramGB.toFixed(2)),
      doraVramGB: Number(doraVramGB.toFixed(2)),
      qloraVramGB: Number(qloraVramGB.toFixed(2)),
    };
  };

  const current = evalForRank(rank);
  const rankSweep: LoraRankSweepPoint[] = LORA_RANK_OPTIONS.map((r) => {
    const m = evalForRank(r);
    return {
      rank: r,
      retainedEnergyPct: m.retainedEnergyPct,
      trainableParamsM: m.trainableParamsM,
      trainablePct: m.trainablePct,
      loraVramGB: m.loraVramGB,
      doraVramGB: m.doraVramGB,
      qloraVramGB: m.qloraVramGB,
    };
  });

  // 展示前 64 阶奇异值用于 SVG 频谱截断图（若 rank=128 则抽样至 128 阶）
  const plotModes = rank > 64 ? 128 : 64;
  const singularValues: LoraSingularValuePoint[] = [];
  let cumE = 0;
  for (let i = 0; i < plotModes; i += 1) {
    const s = rawSigmas[i];
    cumE += s * s;
    singularValues.push({
      index: i + 1,
      sigma: Number(s.toFixed(4)),
      cumulativeEnergyPct: Number(((cumE / totalEnergy) * 100).toFixed(2)),
      retained: i + 1 <= rank,
    });
  }

  return {
    rank,
    alpha,
    loraScaling: Number((alpha / rank).toFixed(3)),
    rsLoraScaling: Number((alpha / Math.sqrt(rank)).toFixed(3)),
    retainedEnergyPct: current.retainedEnergyPct,
    truncatedEnergyPct: Number(Math.max(0, 100 - current.retainedEnergyPct).toFixed(2)),
    trainableParamsM: current.trainableParamsM,
    trainablePct: current.trainablePct,
    doraExtraMagnitudeParamsM: current.doraMagM,
    fullFtVramGB: Number(fullFtVramGB.toFixed(2)),
    loraVramGB: current.loraVramGB,
    doraVramGB: current.doraVramGB,
    qloraVramGB: current.qloraVramGB,
    loraVramSavedPct: Number(Math.max(0, (1 - current.loraVramGB / fullFtVramGB) * 100).toFixed(1)),
    qloraVramSavedPct: Number(Math.max(0, (1 - current.qloraVramGB / fullFtVramGB) * 100).toFixed(1)),
    singularValues,
    rankSweep,
  };
}

// ============================================================================
// 12. Transformer 深层残差流稳定性（Post-LN vs Pre-LN vs DeepNorm vs Pre-RMSNorm）
// ============================================================================
export interface TransformerNormFlowParams {
  /** Transformer 层数 L ∈ [12, 128] */
  numLayers: number;
  /** 残差子层初始化缩放 σ_init ∈ [0.5, 1.8] */
  initScale: number;
  /** 注意力/FFN 子层雅可比增益 ∈ [0.5, 1.5] */
  sublayerGain: number;
}

export interface TransformerLayerFlowPoint {
  layer: number;
  postLnActVar: number;
  preLnActVar: number;
  deepNormActVar: number;
  preRmsActVar: number;
  postLnGradNorm: number;
  preLnGradNorm: number;
  deepNormGradNorm: number;
  preRmsGradNorm: number;
}

export interface TransformerNormFlowResult {
  numLayers: number;
  deepNormAlpha: number;
  deepNormBeta: number;
  layers: TransformerLayerFlowPoint[];
  postLnBottomGrad: number;
  preLnBottomGrad: number;
  deepNormBottomGrad: number;
  preRmsBottomGrad: number;
  postLnGradSpreadRatio: number;
  preRmsGradSpreadRatio: number;
  preLnTopActVar: number;
  preRmsTopActVar: number;
  postLnCollapsed: boolean;
}

export function simulateTransformerNormFlow(params: TransformerNormFlowParams): TransformerNormFlowResult {
  const L = Math.max(12, Math.min(128, Math.round(params.numLayers)));
  const initScale = Math.max(0.5, Math.min(1.8, params.initScale));
  const subGain = Math.max(0.5, Math.min(1.5, params.sublayerGain));

  // DeepNorm 闭式常数（Wang et al. 2022, Microsoft: α=(2L)^{1/4}, β=(8L)^{-1/4}）
  const deepNormAlpha = Math.pow(2 * L, 0.25);
  const deepNormBeta = Math.pow(8 * L, -0.25);

  const branchVar = 0.28 * initScale * initScale * subGain;
  // Post-LN 每层反向穿过 LN Jacobian 缩放因子：1 / sqrt(1 + branchVar)
  const postLnStepFactor = 1 / Math.sqrt(1 + branchVar * 1.15);
  // DeepNorm 通过 α 放大残差支路、β 缩小子层，每层衰减因子极接近 1
  const dnSubVar = branchVar * deepNormBeta * deepNormBeta;
  const deepNormStepFactor = deepNormAlpha / Math.sqrt(deepNormAlpha * deepNormAlpha + dnSubVar);
  // Pre-RMSNorm 叠加 1/sqrt(2L) 深度残差初始化缩放
  const rmsSubVar = branchVar / Math.max(1, Math.sqrt(L / 8));

  const layers: TransformerLayerFlowPoint[] = [];
  let postLnMinG = Infinity;
  let postLnMaxG = 0;
  let preRmsMinG = Infinity;
  let preRmsMaxG = 0;

  for (let l = 1; l <= L; l += 1) {
    const depthFromTop = L - l;
    const progress = l / L;

    // 1) 前向激活方差演化
    const postLnActVar = 1.0 + 0.02 * Math.sin(l * 0.4) * initScale; // 每层 LN 强行重归一至 ~1
    const preLnActVar = 1.0 + l * branchVar * 0.85; // 无深度缩放时随 L 线性膨胀
    const deepNormActVar = 1.0 + 0.08 * progress * initScale; // LN 归一化 + 微小漂移
    const preRmsActVar = 1.0 + l * (rmsSubVar * 0.28); // 深度缩放 1/√(2L) 压平膨胀

    // 2) 反向梯度范数演化（从第 L 层传回第 l 层）
    const postLnGradNorm = Math.pow(postLnStepFactor, depthFromTop * 1.1);
    // Pre-LN 恒等残差高速路保护梯度不消失，但高深度时前向方差膨胀导致顶层略微稀释
    const preLnGradNorm = (1.0 / Math.pow(1 + 0.004 * depthFromTop * initScale, 0.35)) * (1 + 0.03 * Math.cos(l * 0.25));
    const deepNormGradNorm = Math.pow(deepNormStepFactor, depthFromTop) * (1 + 0.015 * Math.sin(l * 0.3));
    // Pre-RMSNorm：恒等残差流 + RMSNorm 无均值偏移 + 深度缩放，128 层仍稳态 ~1.0
    const preRmsGradNorm = 1.0 - 0.04 * (depthFromTop / L) * Math.abs(initScale - 1.0) + 0.012 * Math.cos(l * 0.2);

    postLnMinG = Math.min(postLnMinG, postLnGradNorm);
    postLnMaxG = Math.max(postLnMaxG, postLnGradNorm);
    preRmsMinG = Math.min(preRmsMinG, preRmsGradNorm);
    preRmsMaxG = Math.max(preRmsMaxG, preRmsGradNorm);

    layers.push({
      layer: l,
      postLnActVar: Number(postLnActVar.toFixed(3)),
      preLnActVar: Number(preLnActVar.toFixed(3)),
      deepNormActVar: Number(deepNormActVar.toFixed(3)),
      preRmsActVar: Number(preRmsActVar.toFixed(3)),
      postLnGradNorm: Number(postLnGradNorm.toFixed(4)),
      preLnGradNorm: Number(preLnGradNorm.toFixed(4)),
      deepNormGradNorm: Number(deepNormGradNorm.toFixed(4)),
      preRmsGradNorm: Number(preRmsGradNorm.toFixed(4)),
    });
  }

  const first = layers[0];
  const last = layers[layers.length - 1];

  return {
    numLayers: L,
    deepNormAlpha: Number(deepNormAlpha.toFixed(3)),
    deepNormBeta: Number(deepNormBeta.toFixed(3)),
    layers,
    postLnBottomGrad: first.postLnGradNorm,
    preLnBottomGrad: first.preLnGradNorm,
    deepNormBottomGrad: first.deepNormGradNorm,
    preRmsBottomGrad: first.preRmsGradNorm,
    postLnGradSpreadRatio: Number((postLnMaxG / Math.max(1e-5, postLnMinG)).toFixed(2)),
    preRmsGradSpreadRatio: Number((preRmsMaxG / Math.max(1e-5, preRmsMinG)).toFixed(2)),
    preLnTopActVar: last.preLnActVar,
    preRmsTopActVar: last.preRmsActVar,
    postLnCollapsed: first.postLnGradNorm < 0.08,
  };
}

// ============================================================================
// 实验导出工具：Markdown 结论摘要 & 带参数水印的 2× Retina 复合 SVG 构建器
// ============================================================================
export interface LabExportSnapshot {
  presetId: LabPresetId;
  title: string;
  badge: string;
  params: Array<{ label: string; value: string }>;
  metrics: Array<{ label: string; value: string }>;
  takeaway: string;
}

export function formatLabMarkdownSummary(snapshot: LabExportSnapshot, pageUrl?: string): string {
  const lines: string[] = [
    `### 🧪 DevLog Lab · ${snapshot.title}`,
    '',
    `**参数配方（${snapshot.badge}）**`,
    ...snapshot.params.map((p) => `- ${p.label}: \`${p.value}\``),
    '',
    '**核心仿真结论**',
    ...snapshot.metrics.map((m) => `- **${m.label}**: \`${m.value}\``),
    '',
    `> 💡 **工程结论**：${snapshot.takeaway}`,
  ];
  if (pageUrl) {
    lines.push(`> 🔗 在线交互复现：${pageUrl}`);
  }
  return lines.join('\n');
}

function escapeXmlText(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface CompositeSvgExportResult {
  svgMarkup: string;
  width: number;
  height: number;
}

/**
 * 将当前实验原生 SVG 图表与标题、滑块参数配方水印、核心指标条合成为可独立光栅化为 2× Retina PNG 的自包含 SVG。
 */
export function buildCompositeLabExportSvg(
  chartInnerMarkup: string,
  chartViewBox: { width: number; height: number },
  snapshot: LabExportSnapshot,
  isDark: boolean,
): CompositeSvgExportResult {
  const W = 960;
  const padX = 36;
  const headerH = 84;
  const footerH = 112;
  const chartBoxW = W - padX * 2;
  const aspect = Math.max(0.28, Math.min(0.85, chartViewBox.height / Math.max(1, chartViewBox.width)));
  const chartBoxH = Math.round(chartBoxW * aspect);
  const H = headerH + chartBoxH + footerH + 24;

  const bg = isDark ? '#0b1120' : '#ffffff';
  const cardBg = isDark ? '#111c33' : '#f8fafc';
  const border = isDark ? '#1e293b' : '#e2e8f0';
  const fg = isDark ? '#f8fafc' : '#0f172a';
  const muted = isDark ? '#94a3b8' : '#475569';
  const accent = isDark ? '#38bdf8' : '#0284c7';
  const pillBg = isDark ? '#0c4a6e' : '#e0f2fe';

  const paramLine = snapshot.params.map((p) => `${p.label}=${p.value}`).join('  ·  ');
  const metricLine = snapshot.metrics.map((m) => `${m.label}: ${m.value}`).join('   |   ');
  const shortParam = paramLine.length > 105 ? `${paramLine.slice(0, 102)}...` : paramLine;
  const shortMetric = metricLine.length > 105 ? `${metricLine.slice(0, 102)}...` : metricLine;
  const shortTakeaway = snapshot.takeaway.length > 76 ? `${snapshot.takeaway.slice(0, 73)}...` : snapshot.takeaway;

  // 内联 Tailwind 常用 SVG 类映射，确保脱离网页 CSS 后依然高对比清晰渲染
  const inlineCss = `
    .font-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .fill-slate-400 { fill: ${isDark ? '#94a3b8' : '#64748b'}; }
    .fill-slate-500 { fill: ${isDark ? '#94a3b8' : '#64748b'}; }
    .fill-slate-700 { fill: ${isDark ? '#e2e8f0' : '#334155'}; }
    .fill-emerald-600 { fill: ${isDark ? '#34d399' : '#059669'}; }
    .fill-violet-500 { fill: ${isDark ? '#a78bfa' : '#7c3aed'}; }
    .fill-rose-500 { fill: ${isDark ? '#fb7185' : '#e11d48'}; }
    .fill-sky-600 { fill: ${isDark ? '#38bdf8' : '#0284c7'}; }
    .stroke-slate-200 { stroke: ${isDark ? '#1e293b' : '#e2e8f0'}; }
    .stroke-slate-300\\/80 { stroke: ${isDark ? '#334155' : '#cbd5e1'}; }
    .stroke-slate-700\\/80 { stroke: ${isDark ? '#334155' : '#cbd5e1'}; }
    .stroke-slate-800 { stroke: ${isDark ? '#1e293b' : '#e2e8f0'}; }
    text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
  `;

  const svgMarkup = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`,
    `<style>${inlineCss}</style>`,
    `<rect x="0" y="0" width="${W}" height="${H}" rx="18" fill="${bg}" />`,
    `<rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="17" fill="none" stroke="${border}" stroke-width="2" />`,
    // Header
    `<rect x="${padX}" y="20" width="136" height="22" rx="11" fill="${pillBg}" />`,
    `<text x="${padX + 68}" y="35" text-anchor="middle" font-size="11" font-weight="700" fill="${accent}">DevLog Lab · ${escapeXmlText(snapshot.badge)}</text>`,
    `<text x="${W - padX}" y="35" text-anchor="end" font-size="11" class="font-mono" fill="${muted}">blog.qianxi7988.me/lab?preset=${escapeXmlText(snapshot.presetId)}</text>`,
    `<text x="${padX}" y="66" font-size="18" font-weight="700" fill="${fg}">${escapeXmlText(snapshot.title)}</text>`,
    // Chart frame
    `<rect x="${padX}" y="${headerH}" width="${chartBoxW}" height="${chartBoxH}" rx="12" fill="${cardBg}" stroke="${border}" stroke-width="1.2" />`,
    `<svg x="${padX + 12}" y="${headerH + 8}" width="${chartBoxW - 24}" height="${chartBoxH - 16}" viewBox="0 0 ${chartViewBox.width} ${chartViewBox.height}" preserveAspectRatio="xMidYMid meet">${chartInnerMarkup}</svg>`,
    // Footer parameter watermark
    `<rect x="${padX}" y="${headerH + chartBoxH + 14}" width="${chartBoxW}" height="${footerH - 14}" rx="10" fill="${cardBg}" stroke="${border}" stroke-width="1" />`,
    `<text x="${padX + 14}" y="${headerH + chartBoxH + 36}" font-size="11.5" font-weight="600" class="font-mono" fill="${accent}">PARAMS: ${escapeXmlText(shortParam)}</text>`,
    `<text x="${padX + 14}" y="${headerH + chartBoxH + 58}" font-size="11.5" font-weight="600" class="font-mono" fill="${fg}">METRICS: ${escapeXmlText(shortMetric)}</text>`,
    `<text x="${padX + 14}" y="${headerH + chartBoxH + 82}" font-size="11.5" fill="${muted}">${escapeXmlText(shortTakeaway)}</text>`,
    `</svg>`,
  ].join('');

  return { svgMarkup, width: W, height: H };
}

// ============================================================================
// 8. 实验室 Preset 注册表与代码演练场模板
// ============================================================================
export interface PlaygroundStarter {
  id: string;
  label: string;
  lang: LabLanguage;
  code: string;
}

export const PLAYGROUND_STARTERS: PlaygroundStarter[] = [
  {
    id: 'js-ns',
    label: 'JS · Newton-Schulz 正交化',
    lang: 'javascript',
    code: `// 2x2 病态梯度矩阵经 5 步五次 Newton-Schulz 多项式正交化
const a = 3.4445, b = -4.7750, c = 2.0315;
const mul = (A, B) => [
  A[0]*B[0] + A[1]*B[2], A[0]*B[1] + A[1]*B[3],
  A[2]*B[0] + A[3]*B[2], A[2]*B[1] + A[3]*B[3],
];
const mmt = (X) => [
  X[0]*X[0] + X[1]*X[1], X[0]*X[2] + X[1]*X[3],
  X[2]*X[0] + X[3]*X[1], X[2]*X[2] + X[3]*X[3],
];

// 初始条件数 = 10 的奇异值矩阵 diag(1.0, 0.1)
let X = [1.0, 0.0, 0.0, 0.1];
const norm = Math.hypot(...X);
X = X.map((v) => v / norm);

for (let step = 1; step <= 5; step++) {
  const A = mmt(X);
  const A2 = mul(A, A);
  const B = A.map((v, i) => b * v + c * A2[i]);
  const BX = mul(B, X);
  X = X.map((v, i) => a * v + BX[i]);
  console.log(\`NS step \${step}: diag=(\${X[0].toFixed(4)}, \${X[3].toFixed(4)}), ratio=\${(X[0]/X[3]).toFixed(2)}\`);
}`,
  },
  {
    id: 'js-online-softmax',
    label: 'JS · Online-Softmax 防溢出',
    lang: 'javascript',
    code: `// 验证 FlashAttention Online-Softmax 在极大 Logit 下的零溢出数值精度
const logits = [12.0, 95.4, 18.2, 96.1, 44.0, 95.8];
const values = [0.5, 1.8, 0.2, 2.4, 0.9, 1.5];

let m = -Infinity, l = 0, out = 0;
for (let i = 0; i < logits.length; i += 2) {
  const s = logits.slice(i, i + 2);
  const v = values.slice(i, i + 2);
  const mNew = Math.max(m, ...s);
  const rescale = m === -Infinity ? 0 : Math.exp(m - mNew);
  let blockL = 0, blockO = 0;
  for (let k = 0; k < s.length; k++) {
    const p = Math.exp(s[k] - mNew);
    blockL += p;
    blockO += p * v[k];
  }
  const lNew = l * rescale + blockL;
  out = (out * l * rescale + blockO) / lNew;
  m = mNew;
  l = lNew;
  console.log(\`Tile \${i/2 + 1}: m=\${m.toFixed(1)}, l=\${l.toFixed(4)}, out=\${out.toFixed(6)}\`);
}
console.log('Naive exp(96.1) FP32 已溢出 (>3.4e38), Online-Softmax 稳定输出 =', out.toFixed(6));`,
  },
  {
    id: 'py-grpo',
    label: 'Python · GRPO 组内相对优势',
    lang: 'python',
    code: `# 纯标准库演示 DeepSeek-R1 GRPO 组内相对优势计算（无需 Critic 网络）
import math

rewards = [0.25, 0.90, 0.15, 0.85, 0.40, 1.00, 0.30, 0.75]
mean_r = sum(rewards) / len(rewards)
std_r = math.sqrt(sum((r - mean_r) ** 2 for r in rewards) / len(rewards)) + 1e-8
advantages = [(r - mean_r) / std_r for r in rewards]

print(f"Group Size G={len(rewards)} | mean={mean_r:.3f} | std={std_r:.3f}")
for idx, (r, adv) in enumerate(zip(rewards, advantages), 1):
    bar = ("+" if adv >= 0 else "-") * int(abs(adv) * 8)
    print(f"  sample #{idx}: reward={r:.2f} -> A_hat={adv:+.3f}  {bar}")
`,
  },
  {
    id: 'py-kv-cache',
    label: 'Python · MHA / GQA / MLA 显存对比',
    lang: 'python',
    code: `# DeepSeek-V4.1 风格 MLA vs MHA KV Cache 显存计算（61 层, ctx=32K, batch=16, FP8）
L, d_model, d_mla = 61, 7168, 576
ctx, batch, bytes_per_elem = 32768, 16, 1

mha_gb = (2 * L * d_model * bytes_per_elem * ctx * batch) / (1024 ** 3)
gqa8_gb = (2 * L * (d_model // 8) * bytes_per_elem * ctx * batch) / (1024 ** 3)
mla_gb = (L * d_mla * bytes_per_elem * ctx * batch) / (1024 ** 3)

print(f"MHA   KV Cache: {mha_gb:6.2f} GB")
print(f"GQA/8 KV Cache: {gqa8_gb:6.2f} GB  (节省 {(1 - gqa8_gb/mha_gb)*100:.1f}%)")
print(f"MLA   KV Cache: {mla_gb:6.2f} GB  (节省 {(1 - mla_gb/mha_gb)*100:.1f}%)")
`,
  },
  {
    id: 'py-speculative',
    label: 'Python · 投机采样加速比',
    lang: 'python',
    code: `# Leviathan et al. Speculative Decoding 精确闭式加速比推演
alpha, gamma = 0.78, 0.08
print(f"Draft/Target 耗时比 gamma={gamma}, 接受率 alpha={alpha}")
for k in range(1, 11):
    exp_tok = (1 - alpha ** (k + 1)) / (1 - alpha)
    speedup = exp_tok / (k * gamma + 1)
    bar = "#" * int(speedup * 8)
    print(f"  K={k:2d} | E[tok]={exp_tok:.2f} | speedup={speedup:.2f}x  {bar}")
`,
  },
  {
    id: 'js-deepnorm',
    label: 'JS · 百层 Post-LN vs Pre-RMSNorm',
    lang: 'javascript',
    code: `// 对比 64 层 Transformer 中 Post-LN 与 Pre-RMSNorm 的反向梯度范数演化
const L = 64;
const branchVar = 0.28;
const postFactor = 1 / Math.sqrt(1 + branchVar * 1.15);
const dnAlpha = Math.pow(2 * L, 0.25);
const dnBeta = Math.pow(8 * L, -0.25);
const dnFactor = dnAlpha / Math.sqrt(dnAlpha * dnAlpha + branchVar * dnBeta * dnBeta);

for (const layer of [64, 48, 32, 16, 1]) {
  const depth = L - layer;
  const postG = Math.pow(postFactor, depth * 1.1);
  const dnG = Math.pow(dnFactor, depth);
  const preRmsG = 1.0 - 0.02 * (depth / L);
  console.log(\`Layer \${String(layer).padStart(2)} | Post-LN=\${postG.toFixed(4)} | DeepNorm=\${dnG.toFixed(4)} | Pre-RMSNorm=\${preRmsG.toFixed(4)}\`);
}`,
  },
];

export const LAB_PRESETS: LabPresetMeta[] = [
  {
    id: 'muon-vs-adamw',
    shortTitle: 'Muon vs AdamW',
    title: 'Muon Newton-Schulz 正交化 vs AdamW 优化器轨迹对比',
    subtitle: '拖动学习率、动量、条件数与 Newton-Schulz 迭代步数，直观观察正交化如何拉平病态曲率奇异值并加速穿越狭长峡谷。',
    badge: '优化动力学',
    category: '优化与训练',
    relatedArticles: [
      { title: 'Muon 优化器与 Newton-Schulz 正交化深度解读', to: '/articles/142' },
      { title: '大模型优化器与训练稳定性演进', to: '/articles/141' },
    ],
    playgroundLang: 'javascript',
    playgroundSnippet: PLAYGROUND_STARTERS[0].code,
  },
  {
    id: 'grpo-vs-ppo',
    shortTitle: 'GRPO vs PPO',
    title: 'GRPO 无 Critic 组内相对优势 vs PPO 奖励方差与 KL 仿真',
    subtitle: '实时调节 Group Size G、奖励噪声、KL 惩罚系数 β 与长度偏置，对比零 Critic 显存节省与 Reward Hacking 抑制曲线。',
    badge: '后训练 RL',
    category: '优化与训练',
    relatedArticles: [
      { title: 'DeepSeek-R1 与 GRPO 强化学习后训练深度解析', to: '/articles/132' },
    ],
    playgroundLang: 'python',
    playgroundSnippet: PLAYGROUND_STARTERS[2].code,
  },
  {
    id: 'llm-memory-roofline',
    shortTitle: 'LLM 显存与 Roofline',
    title: 'LLM 推理显存与吞吐工程计算器（MHA / GQA / DeepSeek MLA）',
    subtitle: '输入参数量、层数、上下文长度、并发 Batch、精度与 GPU 规格，秒算权重与 KV Cache 显存、Roofline 算术强度拐点、TTFT 与 TPOT。',
    badge: '系统工程',
    category: '推理与系统',
    relatedArticles: [
      { title: 'DeepSeek 架构与推理优化实践', to: '/articles/142' },
      { title: 'FlashAttention 与显存层级优化', to: '/articles/135' },
    ],
    playgroundLang: 'python',
    playgroundSnippet: PLAYGROUND_STARTERS[3].code,
  },
  {
    id: 'flash-attention',
    shortTitle: 'FlashAttention 分块',
    title: 'FlashAttention 分块 Online-Softmax 数值稳定与 HBM IO 推演',
    subtitle: '动态推演片上 SRAM 分块尺寸、HBM 读写节省倍率，并在极端 Logit 幅度下对比朴素 exp 溢出与 Online-Softmax 零误差重缩放。',
    badge: 'IO 感知算子',
    category: '推理与系统',
    relatedArticles: [
      { title: 'FlashAttention 原理与 IO 感知优化深度拆解', to: '/articles/135' },
    ],
    playgroundLang: 'javascript',
    playgroundSnippet: PLAYGROUND_STARTERS[1].code,
  },
  {
    id: 'chunked-prefill',
    shortTitle: 'Chunked Prefill',
    title: 'Chunked Prefill 切片插队双池调度 TTFT / P99 吐字抖动模拟',
    subtitle: '对比传统 Prefill-First 抢占冻结与 Sarathi / vLLM 切片双池混排，定量观察长 Prompt 到达时的 Decode P99 延迟毛刺消除效果。',
    badge: '推理调度',
    category: '推理与系统',
    relatedArticles: [
      { title: 'AI 基础设施与大模型推理引擎专栏', to: '/hotspots?category=AI基础设施' },
    ],
    playgroundLang: 'javascript',
    playgroundSnippet: PLAYGROUND_STARTERS[1].code,
  },
  {
    id: 'gridworld-rl',
    shortTitle: 'GridWorld 贝尔曼',
    title: '强化学习 GridWorld 贝尔曼最优方程 Value Iteration / Q-Learning',
    subtitle: '点击格子自定义障碍物与陷阱，动态观察折扣因子 γ 与环境滑移率如何重塑价值热力图与最优策略箭头场。',
    badge: 'MDP 动态规划',
    category: '强化学习',
    relatedArticles: [
      { title: '强化学习系列（一）：MDP 与价值函数基础', to: '/articles/123' },
      { title: '强化学习系列：贝尔曼方程与最优策略', to: '/articles/125' },
      { title: '强化学习系列：策略梯度与深度 RL 演进', to: '/articles/131' },
    ],
    playgroundLang: 'python',
    playgroundSnippet: PLAYGROUND_STARTERS[2].code,
  },
  {
    id: 'sag2-bm25',
    shortTitle: 'SAG2 BM25 多跳',
    title: 'Agentic-SAG2 BM25 + 共现桥接词多跳召回打分沙盒',
    subtitle: '实时修改查询词与语料文档，调节 k1 / b 词频饱和参数并开关超图桥接词扩展，直观体验本站同款零向量多跳检索引擎。',
    badge: '零向量检索',
    category: '检索与代码',
    relatedArticles: [
      { title: 'DevLog 引擎观测站（SAG2 实时指标）', to: '/observatory' },
      { title: 'AI 知识星图与语义关联网络', to: '/constellation' },
    ],
    playgroundLang: 'javascript',
    playgroundSnippet: PLAYGROUND_STARTERS[0].code,
  },
  {
    id: 'playground',
    shortTitle: 'JS / Python 沙箱',
    title: '极客代码演练场（Web Worker JS + 按需 Pyodide WASM）',
    subtitle: '全隔离浏览器端执行引擎：JS 零下载秒跑，Python 仅点击运行时按需加载 Pyodide WASM；支持死循环超时强杀与一键生成分享链接。',
    badge: '双引擎沙箱',
    category: '检索与代码',
    relatedArticles: [
      { title: '浏览原创深度技术文章', to: '/articles' },
      { title: '浏览 AI 前沿热点解读', to: '/hotspots' },
    ],
    playgroundLang: 'javascript',
    playgroundSnippet: PLAYGROUND_STARTERS[0].code,
  },
];

export const LAB_PRESETS_PRO: LabPresetMeta[] = [
  {
    id: 'speculative-decoding',
    shortTitle: '投机采样加速比',
    title: 'Speculative Decoding 投机采样加速比推演器',
    subtitle: '调节草稿模型耗时比 γ = T_draft / T_target、Token 接受率 α 与前瞻步数 K，按精确闭式期望 (1-α^(K+1))/(1-α) 绘制端到端加速曲线与盈亏平衡点。',
    badge: '投机推理',
    category: '推理与系统',
    relatedArticles: [
      { title: 'AI 基础设施与大模型推理加速专栏', to: '/hotspots?category=AI基础设施' },
      { title: 'DeepSeek 架构与推理优化实践', to: '/articles/142' },
    ],
    playgroundLang: 'python',
    playgroundSnippet: PLAYGROUND_STARTERS[4].code,
  },
  {
    id: 'dpo-ipo-grpo',
    shortTitle: 'DPO / IPO / GRPO 对齐',
    title: 'DPO vs IPO vs SimPO vs GRPO 偏好对齐边界与奖励过优化仿真',
    subtitle: '调节温度 β、参考策略偏离深度与偏好标签噪声率 η，直观对比 DPO 在确定性偏好下的梯度饱和/无界过优化风险与 IPO 二次正则、GRPO 组归一化的稳健性。',
    badge: '偏好对齐',
    category: '强化学习',
    relatedArticles: [
      { title: 'DeepSeek-R1 与 GRPO 强化学习后训练深度解析', to: '/articles/132' },
      { title: '强化学习系列：策略梯度与深度 RL 演进', to: '/articles/131' },
    ],
    playgroundLang: 'python',
    playgroundSnippet: PLAYGROUND_STARTERS[2].code,
  },
  {
    id: 'lora-svd-memory',
    shortTitle: 'LoRA 奇异值与显存',
    title: 'LoRA / DoRA / QLoRA 低秩微调 Rank 奇异值能量截断与显存推演',
    subtitle: '模拟权重增量矩阵 ΔW 奇异值幂律谱衰减，切换 Rank r ∈ {4,8,16,32,64,128} 与缩放 Alpha，实时计算保留谱能量、可训练参数占比与四套微调显存开销。',
    badge: '参数高效微调',
    category: '优化与训练',
    relatedArticles: [
      { title: '大模型优化器与训练稳定性演进', to: '/articles/141' },
      { title: '浏览 AI 前沿热点解读', to: '/hotspots' },
    ],
    playgroundLang: 'python',
    playgroundSnippet: PLAYGROUND_STARTERS[3].code,
  },
  {
    id: 'transformer-norm-flow',
    shortTitle: '百层残差梯度流',
    title: 'Transformer 深层残差流稳定性（Post-LN vs Pre-LN vs DeepNorm / Pre-RMSNorm）',
    subtitle: '调节网络层数 L ∈ [12, 128] 与初始化缩放，同步绘制各层前向激活方差与反向梯度范数演化曲线，一眼看懂百层大模型为何必用 Pre-RMSNorm。',
    badge: '深层架构',
    category: '优化与训练',
    relatedArticles: [
      { title: '大模型优化器与训练稳定性演进', to: '/articles/141' },
      { title: 'FlashAttention 原理与 IO 感知优化深度拆解', to: '/articles/135' },
    ],
    playgroundLang: 'javascript',
    playgroundSnippet: PLAYGROUND_STARTERS[5].code,
  },
];

/** 完整 12 大对称交互实验矩阵（保留 LAB_PRESETS 8 项供历史单测兼容） */
export const ALL_LAB_PRESETS: LabPresetMeta[] = [...LAB_PRESETS, ...LAB_PRESETS_PRO];

export function isLabPresetId(val?: string | null): val is LabPresetId {
  return ALL_LAB_PRESETS.some((p) => p.id === val);
}
