import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

import { ToastProvider } from '../components/Toast';
import SystemsCalculator from '../pages/SystemsCalculator';
import {
  CLUSTER_GPU_SPECS,
  COLLECTIVE_PRESETS,
  SYSTEM_ARTICLE_CITATIONS,
  TRAINING_MODEL_PRESETS,
  TrainingPlanInput,
  buildClusterReportMarkdown,
  buildSystemCalcPoroPrompt,
  calculateCollectiveBottleneck,
  calculateRetrievalTco,
  calculateTrainingPlan,
  normalizeCalculatorTab,
} from '../utils/clusterFormulas';

const BASE_70B_INPUT: TrainingPlanInput = {
  totalParamsB: 70,
  activeParamsB: 70,
  isMoE: false,
  numLayers: 80,
  hiddenSize: 8192,
  numHeads: 64,
  microBatchSize: 2,
  seqLength: 8192,
  precision: 'bf16',
  optimizer: 'adamw',
  zeroStage: 'dp',
  tp: 8,
  pp: 2,
  recompute: 'selective',
  gpuId: 'h800-sxm',
  numGpus: 128,
  totalTokensT: 4.0,
  targetMfuPct: 40,
};

describe('Calculator 1: ZeRO-1/2/3 × TP × PP × Muon 8Ψ & Chinchilla 6PFLOPs·day', () => {
  it('enforces exact AdamW (12Ψ) vs Muon (8Ψ) 33.3% optimizer memory savings', () => {
    const adamw = calculateTrainingPlan({ ...BASE_70B_INPUT, optimizer: 'adamw', zeroStage: 'dp' });
    const muon = calculateTrainingPlan({ ...BASE_70B_INPUT, optimizer: 'muon', zeroStage: 'dp' });

    // 8Ψ / 12Ψ = 2/3 exact ratio
    expect(muon.memory.optimizerGB / adamw.memory.optimizerGB).toBeCloseTo(8 / 12, 5);
    expect(adamw.muonSavingsPerGpuGB).toBeCloseTo(adamw.memory.optimizerGB - muon.memory.optimizerGB, 4);
    expect(muon.memory.weightsGB).toBeCloseTo(adamw.memory.weightsGB, 6);
    expect(muon.memory.gradientsGB).toBeCloseTo(adamw.memory.gradientsGB, 6);
  });

  it('shards optimizer -> gradients -> weights strictly across DP, ZeRO-1, ZeRO-2, ZeRO-3', () => {
    const dpRes = calculateTrainingPlan({ ...BASE_70B_INPUT, zeroStage: 'dp' });
    const z1Res = calculateTrainingPlan({ ...BASE_70B_INPUT, zeroStage: 'zero1' });
    const z2Res = calculateTrainingPlan({ ...BASE_70B_INPUT, zeroStage: 'zero2' });
    const z3Res = calculateTrainingPlan({ ...BASE_70B_INPUT, zeroStage: 'zero3' });

    expect(dpRes.dp).toBe(8); // 128 / (8 * 2) = 8

    // ZeRO-1 shards optimizer states by DP=8, keeps weights & grads intact
    expect(z1Res.memory.optimizerGB).toBeCloseTo(dpRes.memory.optimizerGB / 8, 5);
    expect(z1Res.memory.gradientsGB).toBeCloseTo(dpRes.memory.gradientsGB, 5);
    expect(z1Res.memory.weightsGB).toBeCloseTo(dpRes.memory.weightsGB, 5);

    // ZeRO-2 additionally shards gradients by DP=8
    expect(z2Res.memory.gradientsGB).toBeCloseTo(dpRes.memory.gradientsGB / 8, 5);
    expect(z2Res.memory.weightsGB).toBeCloseTo(dpRes.memory.weightsGB, 5);

    // ZeRO-3 additionally shards weights by DP=8
    expect(z3Res.memory.weightsGB).toBeCloseTo(dpRes.memory.weightsGB / 8, 5);
    expect(z3Res.memory.totalPerGpuGB).toBeLessThan(z2Res.memory.totalPerGpuGB);
    expect(z2Res.memory.totalPerGpuGB).toBeLessThan(z1Res.memory.totalPerGpuGB);
    expect(z1Res.memory.totalPerGpuGB).toBeLessThan(dpRes.memory.totalPerGpuGB);
  });

  it('dramatically reduces O(S²) activation explosion with Selective FlashAttention and Full Checkpointing', () => {
    const noneAct = calculateTrainingPlan({ ...BASE_70B_INPUT, recompute: 'none', seqLength: 16384 });
    const selAct = calculateTrainingPlan({ ...BASE_70B_INPUT, recompute: 'selective', seqLength: 16384 });
    const fullAct = calculateTrainingPlan({ ...BASE_70B_INPUT, recompute: 'full', seqLength: 16384 });

    expect(noneAct.memory.activationsGB).toBeGreaterThan(selAct.memory.activationsGB * 2);
    expect(selAct.memory.activationsGB).toBeGreaterThan(fullAct.memory.activationsGB * 2);
    // Full recompute adds +1 forward pass (8ND vs 6ND)
    expect(fullAct.flopsMultiplier).toBe(8.0);
    expect(noneAct.flopsMultiplier).toBe(6.0);
  });

  it('correctly models 671B MoE (37B active) memory on total params and 6ND FLOPs on active params', () => {
    const moePreset = TRAINING_MODEL_PRESETS.find((p) => p.id === 'deepseek-671b-moe')!;
    const moeRes = calculateTrainingPlan({
      totalParamsB: moePreset.totalParamsB,
      activeParamsB: moePreset.activeParamsB,
      isMoE: true,
      numLayers: moePreset.numLayers,
      hiddenSize: moePreset.hiddenSize,
      numHeads: moePreset.numHeads,
      microBatchSize: 1,
      seqLength: 4096,
      precision: 'fp8',
      optimizer: 'adamw',
      zeroStage: 'zero1',
      tp: 4,
      pp: 16,
      recompute: 'none',
      gpuId: 'h800-sxm',
      numGpus: 2048,
      totalTokensT: 14.8,
      targetMfuPct: 40,
    });

    // Exact 6 * 37e9 * 14.8e12 FLOPs = 3.2856e24 FLOPs
    const expectedFlops = 6 * 37e9 * 14.8e12;
    expect(moeRes.totalFlops).toBeCloseTo(expectedFlops, -20);
    expect(moeRes.pflopsDays).toBeCloseTo(expectedFlops / (1e15 * 86400), 1);
    expect(moeRes.totalDays).toBeGreaterThan(10);
    expect(moeRes.totalDays).toBeLessThan(60);
    // Weights must reflect full 671B sharded across TP*PP = 64 (~10.48B params * 1 byte FP8 ≈ 9.76 GiB)
    expect(moeRes.memory.weightsGB).toBeCloseTo((671e9 / 64) / 1024 ** 3, 2);
  });

  it('detects OOM on single RTX 4090 for 70B full-param and fits with QLoRA + smaller model', () => {
    const oomCase = calculateTrainingPlan({
      ...BASE_70B_INPUT,
      gpuId: 'rtx-4090',
      tp: 1,
      pp: 1,
      numGpus: 1,
      zeroStage: 'dp',
    });
    expect(oomCase.isOom).toBe(true);
    expect(oomCase.oomOverflowGB).toBeGreaterThan(100);
    expect(oomCase.recommendedMinGpus).toBeGreaterThan(1);

    const qlora8b = calculateTrainingPlan({
      ...BASE_70B_INPUT,
      totalParamsB: 8,
      activeParamsB: 8,
      numLayers: 32,
      hiddenSize: 4096,
      numHeads: 32,
      microBatchSize: 1,
      seqLength: 4096,
      optimizer: 'qlora',
      recompute: 'full',
      gpuId: 'rtx-4090',
      tp: 1,
      pp: 1,
      numGpus: 1,
      zeroStage: 'dp',
    });
    expect(qlora8b.isOom).toBe(false);
    expect(qlora8b.memory.totalPerGpuGB).toBeLessThan(24);
    expect(CLUSTER_GPU_SPECS).toHaveLength(7);
    expect(CLUSTER_GPU_SPECS.map((g) => g.id)).toEqual(
      expect.arrayContaining(['b200-sxm', 'h200-sxm', 'h100-sxm', 'h800-sxm', 'a800-sxm', 'rtx-5090', 'rtx-4090']),
    );
  });
});

describe('Calculator 2: NCCL Collective Communication (NVLink / IB algbw & busbw)', () => {
  it('enforces exact NCCL busbw = algbw * 2(N-1)/N for AllReduce and (N-1)/N for ReduceScatter', () => {
    const ar = calculateCollectiveBottleneck({
      op: 'allreduce',
      algorithm: 'ring',
      messageSizeMB: 256,
      worldSize: 8,
      gpusPerNode: 8,
      nvlinkBidirGBs: 900,
      ibGbps: 400,
      computeStepMs: 10,
    });
    expect(ar.isInterNode).toBe(false);
    expect(ar.busBwFactor).toBeCloseTo((2 * 7) / 8, 6);
    expect(ar.busBwGBs).toBeCloseTo(ar.algBwGBs * ar.busBwFactor, 5);
    expect(ar.nvlinkUnidirGBs).toBe(450);

    const rs = calculateCollectiveBottleneck({
      op: 'reducescatter',
      algorithm: 'ring',
      messageSizeMB: 512,
      worldSize: 64,
      gpusPerNode: 8,
      nvlinkBidirGBs: 400,
      ibGbps: 400,
      computeStepMs: 25,
    });
    expect(rs.isInterNode).toBe(true);
    expect(rs.nodeCount).toBe(8);
    expect(rs.busBwFactor).toBeCloseTo(63 / 64, 6);
    expect(rs.busBwGBs).toBeCloseTo(rs.algBwGBs * rs.busBwFactor, 5);
    expect(rs.bottleneckLinkGBs).toBe(50); // 400 Gb/s = 50 GB/s
  });

  it('shows Tree beating Ring on small messages at large scale and flags 100G RoCE blocking', () => {
    const smallMsg = calculateCollectiveBottleneck({
      op: 'allreduce',
      algorithm: 'tree',
      messageSizeMB: 1,
      worldSize: 256,
      gpusPerNode: 8,
      nvlinkBidirGBs: 400,
      ibGbps: 400,
      computeStepMs: 10,
    });
    expect(smallMsg.treeTimeMs).toBeLessThan(smallMsg.ringTimeMs);
    expect(smallMsg.recommendedAlgo).toBe('tree');

    const roceBottleneck = calculateCollectiveBottleneck(COLLECTIVE_PRESETS[3]);
    expect(roceBottleneck.severity).toBe('critical');
    expect(roceBottleneck.blockingSharePct).toBeGreaterThanOrEqual(25);
    expect(roceBottleneck.sweepCurve).toHaveLength(6);
  });
});

describe('Calculator 3: Agentic-SAG2 SQLite FTS5 vs HNSW Dense Vector DB TCO', () => {
  it('computes massive RAM & $0 Embedding API savings for SAG2 across quantization tiers', () => {
    const fp32 = calculateRetrievalTco({
      docCount: 1_000_000,
      vectorDim: 1536,
      quantization: 'fp32',
      dailyQueries: 100_000,
    });
    const fp16 = calculateRetrievalTco({
      docCount: 1_000_000,
      vectorDim: 1536,
      quantization: 'fp16',
      dailyQueries: 100_000,
    });
    const sq8 = calculateRetrievalTco({
      docCount: 1_000_000,
      vectorDim: 1536,
      quantization: 'sq8',
      dailyQueries: 100_000,
    });
    const bq1 = calculateRetrievalTco({
      docCount: 1_000_000,
      vectorDim: 1536,
      quantization: 'bq1',
      dailyQueries: 100_000,
    });

    expect(fp32.hnsw.residentRamGB).toBeGreaterThan(fp16.hnsw.residentRamGB);
    expect(fp16.hnsw.residentRamGB).toBeGreaterThan(sq8.hnsw.residentRamGB);
    expect(sq8.hnsw.residentRamGB).toBeGreaterThan(bq1.hnsw.residentRamGB);

    expect(fp16.sag2.initialEmbedApiUsd).toBe(0);
    expect(fp16.sag2.monthlyQueryEmbedUsd).toBe(0);
    expect(fp16.sag2.residentRamGB).toBeLessThan(fp16.hnsw.residentRamGB);
    expect(fp16.ramReductionRatio).toBeGreaterThan(10);
    expect(fp16.annualSavingsUsd).toBeGreaterThan(0);
    expect(fp16.recommendation).toBe('sag2');
  });

  it('recommends hybrid architecture at 50M massive scale', () => {
    const huge = calculateRetrievalTco({
      docCount: 50_000_000,
      vectorDim: 3072,
      quantization: 'sq8',
      dailyQueries: 3_000_000,
    });
    expect(huge.recommendation).toBe('hybrid');
    expect(huge.hnsw.residentRamGB).toBeGreaterThan(100);
    expect(huge.hnsw.initialEmbedApiUsd).toBeGreaterThan(2000);
  });
});

describe('Markdown Report Export, URL Tab Normalization & Poro Prompt', () => {
  it('normalizes canonical tabs and aliases safely', () => {
    expect(normalizeCalculatorTab('training')).toBe('training');
    expect(normalizeCalculatorTab('zero')).toBe('training');
    expect(normalizeCalculatorTab('collective')).toBe('collective');
    expect(normalizeCalculatorTab('nccl')).toBe('collective');
    expect(normalizeCalculatorTab('tco')).toBe('tco');
    expect(normalizeCalculatorTab('sag2')).toBe('tco');
    expect(normalizeCalculatorTab('unknown')).toBe('training');
  });

  it('builds complete Markdown capacity planning report with all in-site article links', () => {
    const trainingResult = calculateTrainingPlan(BASE_70B_INPUT);
    const collectiveInput = COLLECTIVE_PRESETS[1];
    const collectiveResult = calculateCollectiveBottleneck(collectiveInput);
    const tcoInput = { docCount: 1_000_000, vectorDim: 1536 as const, quantization: 'fp16' as const, dailyQueries: 100_000 };
    const tcoResult = calculateRetrievalTco(tcoInput);

    const md = buildClusterReportMarkdown({
      trainingInput: BASE_70B_INPUT,
      trainingResult,
      collectiveInput,
      collectiveResult,
      tcoInput,
      tcoResult,
      generatedDate: '2026-12-19',
    });

    expect(md).toContain('# 集群容量规划评估报告');
    expect(md).toContain('PFLOPs·day');
    expect(md).toContain('busbw');
    expect(md).toContain('Agentic-SAG2');
    expect(md).toContain('/articles/137');
    expect(md).toContain('/articles/142');
    expect(md).toContain('/articles/135');

    const promptTrain = buildSystemCalcPoroPrompt('training', {
      trainingInput: BASE_70B_INPUT,
      trainingResult,
      collectiveInput,
      collectiveResult,
      tcoInput,
      tcoResult,
    });
    const promptComm = buildSystemCalcPoroPrompt('collective', {
      trainingInput: BASE_70B_INPUT,
      trainingResult,
      collectiveInput,
      collectiveResult,
      tcoInput,
      tcoResult,
    });
    const promptTco = buildSystemCalcPoroPrompt('tco', {
      trainingInput: BASE_70B_INPUT,
      trainingResult,
      collectiveInput,
      collectiveResult,
      tcoInput,
      tcoResult,
    });
    expect(promptTrain).toContain('Muon');
    expect(promptComm).toContain('busbw');
    expect(promptTco).toContain('Agentic-SAG2');
    expect(SYSTEM_ARTICLE_CITATIONS.map((c) => c.url)).toEqual([
      '/articles/137',
      '/articles/142',
      '/articles/135',
    ]);
  });
});

describe('SystemsCalculator Page SSR & Interactive DOM Integration', () => {
  it('renders cleanly via SSR with formula explanations and in-site deep links', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/calculators'] },
        React.createElement(ToastProvider, null, React.createElement(SystemsCalculator)),
      ),
    );

    expect(html).toContain('分布式训练与系统工程计算器套件');
    expect(html).toContain('单卡显存五维堆叠解剖图');
    expect(html).toContain('/articles/137');
    expect(html).toContain('/articles/142');
    expect(html).toContain('/articles/135');
  });

  it('sets document.title, honors ?tab=collective, switches tabs, and dispatches poro-ask', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const poroSpy = vi.fn();
    const handler = (e: Event) => poroSpy((e as CustomEvent).detail);
    window.addEventListener('poro-ask', handler);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/calculators?tab=collective'] },
          React.createElement(ToastProvider, null, React.createElement(SystemsCalculator)),
        ),
      );
    });

    expect(document.title).toBe('分布式训练与系统工程计算器 · DevLog');
    expect(container.querySelector('[data-calc-panel="collective"]')).not.toBeNull();
    expect(container.querySelector('[data-calc-panel="training"]')).toBeNull();

    // Switch to TCO tab
    const tcoTabBtn = container.querySelector('[data-calc-tab="tco"]') as HTMLButtonElement;
    expect(tcoTabBtn).not.toBeNull();
    await act(async () => {
      tcoTabBtn.click();
    });
    expect(container.querySelector('[data-calc-panel="tco"]')).not.toBeNull();

    // Dispatch poro-ask
    const poroBtn = container.querySelector('[data-calc-poro-ask="1"]') as HTMLButtonElement;
    expect(poroBtn).not.toBeNull();
    await act(async () => {
      poroBtn.click();
    });
    expect(poroSpy).toHaveBeenCalledTimes(1);
    expect(poroSpy.mock.calls[0][0].question).toContain('Agentic-SAG2');

    // Switch back to training and toggle Muon
    const trainTabBtn = container.querySelector('[data-calc-tab="training"]') as HTMLButtonElement;
    await act(async () => {
      trainTabBtn.click();
    });
    expect(container.querySelector('[data-calc-panel="training"]')).not.toBeNull();
    const muonBtn = container.querySelector('[data-opt-btn="muon"]') as HTMLButtonElement;
    expect(muonBtn).not.toBeNull();
    await act(async () => {
      muonBtn.click();
    });
    expect(container.textContent).toContain('Muon 已单卡净省');

    window.removeEventListener('poro-ask', handler);
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
