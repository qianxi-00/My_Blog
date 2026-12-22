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
  COLLECTIVE_PRESETS,
  COMMERCIAL_API_PRESETS,
  SERVING_GPU_SPECS,
  SERVING_MODEL_PRESETS,
  ServingRoiInput,
  TrainingPlanInput,
  buildClusterReportMarkdown,
  buildSystemCalcPoroPrompt,
  calculateCollectiveBottleneck,
  calculateRetrievalTco,
  calculateServingRoi,
  calculateTrainingPlan,
  normalizeCalculatorTab,
} from '../utils/clusterFormulas';

const BASE_SERVING_INPUT: ServingRoiInput = {
  totalParamsB: 70.6,
  activeParamsB: 70.6,
  isMoE: false,
  numLayers: 80,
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
};

const BASE_TRAINING_INPUT: TrainingPlanInput = {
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
  zeroStage: 'zero1',
  tp: 8,
  pp: 2,
  recompute: 'selective',
  gpuId: 'h800-sxm',
  numGpus: 128,
  totalTokensT: 4.0,
  targetMfuPct: 40,
};

describe('Calculator 4: vLLM / SGLang Serving SLA Capacity & Break-Even ROI Engine', () => {
  it('provides B200 ($6.5/hr), H200 ($3.8/hr), H800 ($2.2/hr), L40S ($1.1/hr), RTX 5090 ($0.65/hr), and RTX 4090 ($0.45/hr) serving GPU presets', () => {
    const byId = new Map(SERVING_GPU_SPECS.map((g) => [g.id, g]));
    expect(byId.get('b200-sxm')?.defaultHourlyUsd).toBe(6.5);
    expect(byId.get('h200-sxm')?.defaultHourlyUsd).toBe(3.8);
    expect(byId.get('h800-sxm')?.defaultHourlyUsd).toBe(2.2);
    expect(byId.get('l40s-48g')?.defaultHourlyUsd).toBe(1.1);
    expect(byId.get('rtx-5090')?.defaultHourlyUsd).toBe(0.65);
    expect(byId.get('rtx-4090')?.defaultHourlyUsd).toBe(0.45);
    expect(SERVING_MODEL_PRESETS.length).toBeGreaterThanOrEqual(5);
    expect(COMMERCIAL_API_PRESETS.length).toBeGreaterThanOrEqual(4);
  });

  it('satisfies exact mathematical Break-Even identity: API monthly bill === Self-Hosted monthly bill', () => {
    const res = calculateServingRoi(BASE_SERVING_INPUT);
    expect(res.breakEvenReachable).toBe(true);
    expect(res.breakEvenDailyTokens).not.toBeNull();
    expect(res.breakEvenDailyRequests).not.toBeNull();
    expect(res.breakEvenMonthlyUsd).toBeCloseTo(res.replicaMonthlyUsd, 4);

    // Re-evaluate API cost at exact breakEvenDailyTokens
    const apiMonthlyAtBe =
      ((res.breakEvenDailyTokens! * 30) / 1e6) * res.blendedApiUsdPerM;
    expect(apiMonthlyAtBe).toBeCloseTo(res.replicaMonthlyUsd, 4);

    // Cost curve must be strictly sorted and include the exact break-even point
    for (let i = 1; i < res.costCurve.length; i++) {
      expect(res.costCurve[i].dailyTokens).toBeGreaterThanOrEqual(res.costCurve[i - 1].dailyTokens);
    }
    const bePoint = res.costCurve.find(
      (pt) => Math.abs(pt.dailyTokens - res.breakEvenDailyTokens!) < 1,
    );
    expect(bePoint).toBeDefined();
    expect(bePoint!.apiMonthlyUsd).toBeCloseTo(bePoint!.selfHostedMonthlyUsd, 2);
  });

  it('scales minGpus and costs monotonically with dailyRequests (1K -> 10M) and peakToAvgRatio', () => {
    const low = calculateServingRoi({ ...BASE_SERVING_INPUT, dailyRequests: 10_000 });
    const mid = calculateServingRoi({ ...BASE_SERVING_INPUT, dailyRequests: 500_000 });
    const high = calculateServingRoi({ ...BASE_SERVING_INPUT, dailyRequests: 5_000_000 });

    expect(low.minGpus).toBeLessThanOrEqual(mid.minGpus);
    expect(mid.minGpus).toBeLessThan(high.minGpus);
    expect(low.selfHostedMonthlyUsd).toBeLessThanOrEqual(mid.selfHostedMonthlyUsd);
    expect(mid.selfHostedMonthlyUsd).toBeLessThan(high.selfHostedMonthlyUsd);
    expect(low.apiMonthlyUsd).toBeLessThan(mid.apiMonthlyUsd);
    expect(mid.apiMonthlyUsd).toBeLessThan(high.apiMonthlyUsd);

    // Higher peak-to-average ratio forces more GPUs for peak SLA headroom
    const flatTraffic = calculateServingRoi({ ...BASE_SERVING_INPUT, dailyRequests: 600_000, peakToAvgRatio: 1.2 });
    const spikyTraffic = calculateServingRoi({ ...BASE_SERVING_INPUT, dailyRequests: 600_000, peakToAvgRatio: 6.0 });
    expect(spikyTraffic.minGpus).toBeGreaterThan(flatTraffic.minGpus);
    expect(spikyTraffic.peakQps).toBeCloseTo(flatTraffic.peakQps * 5, 4);
  });

  it('reduces weight footprint and improves KV concurrency when quantizing FP16 -> FP8 -> INT4', () => {
    const fp16 = calculateServingRoi({ ...BASE_SERVING_INPUT, weightPrecision: 'fp16', kvPrecision: 'fp16' });
    const fp8 = calculateServingRoi({ ...BASE_SERVING_INPUT, weightPrecision: 'fp8', kvPrecision: 'fp8' });
    const int4 = calculateServingRoi({ ...BASE_SERVING_INPUT, weightPrecision: 'int4', kvPrecision: 'fp8' });

    expect(fp16.weightsGB).toBeGreaterThan(fp8.weightsGB);
    expect(fp8.weightsGB).toBeGreaterThan(int4.weightsGB);
    expect(fp16.tpPerReplica).toBeGreaterThanOrEqual(fp8.tpPerReplica);
    expect(fp8.tpPerReplica).toBeGreaterThanOrEqual(int4.tpPerReplica);
    expect(fp16.kvPerRequestGB).toBeCloseTo(fp8.kvPerRequestGB * 2, 5);
  });

  it('tightens batch size under stricter ITL SLA and flags infeasible SLA targets', () => {
    const relaxed = calculateServingRoi({ ...BASE_SERVING_INPUT, itlSlaMs: 60 });
    const strict = calculateServingRoi({ ...BASE_SERVING_INPUT, itlSlaMs: 22 });
    expect(strict.effectiveBatchSize).toBeLessThanOrEqual(relaxed.effectiveBatchSize);
    expect(strict.predictedItlMs).toBeLessThanOrEqual(22);

    // Physically impossible: 70B FP16 on 4090 with 5ms ITL SLA
    const impossible = calculateServingRoi({
      ...BASE_SERVING_INPUT,
      weightPrecision: 'fp16',
      gpuId: 'rtx-4090',
      gpuHourlyUsd: 0.45,
      itlSlaMs: 5,
      ttftSlaMs: 100,
    });
    expect(impossible.slaFeasible).toBe(false);
    expect(impossible.slaWarning).not.toBeNull();
  });

  it('detects unreachable Break-Even when commercial API is cheaper than full-replica marginal cost', () => {
    const ultraCheapApi = calculateServingRoi({
      ...BASE_SERVING_INPUT,
      gpuId: 'h100-sxm',
      gpuHourlyUsd: 5.0,
      peakToAvgRatio: 7.5,
      apiInputUsdPerM: 0.05,
      apiOutputUsdPerM: 0.1,
    });
    expect(ultraCheapApi.breakEvenReachable).toBe(false);
    expect(ultraCheapApi.breakEvenDailyTokens).toBeNull();
    expect(ultraCheapApi.recommendation).toBe('commercial-api');
  });

  it('normalizes ?tab=serving and aliases safely', () => {
    expect(normalizeCalculatorTab('serving')).toBe('serving');
    expect(normalizeCalculatorTab('vllm')).toBe('serving');
    expect(normalizeCalculatorTab('sglang')).toBe('serving');
    expect(normalizeCalculatorTab('roi')).toBe('serving');
    expect(normalizeCalculatorTab('breakeven')).toBe('serving');
    expect(normalizeCalculatorTab('inference')).toBe('serving');
  });
});

describe('Markdown Capacity Report & Poro Prompt Integration for Calculator #4', () => {
  it('includes Section 4 Serving SLA & Break-Even ROI in Markdown export and Poro prompt', () => {
    const trainingResult = calculateTrainingPlan(BASE_TRAINING_INPUT);
    const collectiveInput = COLLECTIVE_PRESETS[1];
    const collectiveResult = calculateCollectiveBottleneck(collectiveInput);
    const tcoInput = {
      docCount: 1_000_000,
      vectorDim: 1536 as const,
      quantization: 'fp16' as const,
      dailyQueries: 100_000,
    };
    const tcoResult = calculateRetrievalTco(tcoInput);
    const servingResult = calculateServingRoi(BASE_SERVING_INPUT);

    const md = buildClusterReportMarkdown({
      trainingInput: BASE_TRAINING_INPUT,
      trainingResult,
      collectiveInput,
      collectiveResult,
      tcoInput,
      tcoResult,
      servingInput: BASE_SERVING_INPUT,
      servingResult,
      generatedDate: '2026-12-19',
    });

    expect(md).toContain('## 4. 推理服务 SLA 容量规划与自建 vs 商业 API 盈亏平衡分析');
    expect(md).toContain('TTFT ≤ 800ms');
    expect(md).toContain('ITL ≤ 30ms');
    expect(md).toContain('Break-Even');
    expect(md).toContain('## 5. 理论依据与站内延伸阅读');
    expect(md).toContain('/articles/137');

    const promptServing = buildSystemCalcPoroPrompt('serving', {
      trainingInput: BASE_TRAINING_INPUT,
      trainingResult,
      collectiveInput,
      collectiveResult,
      tcoInput,
      tcoResult,
      servingInput: BASE_SERVING_INPUT,
      servingResult,
    });
    expect(promptServing).toContain('vLLM / SGLang');
    expect(promptServing).toContain('TTFT ≤ 800ms');
    expect(promptServing).toContain('盈亏平衡点');
  });
});

describe('SystemsCalculator 2×2 (4-Tab) Symmetric UI & Serving Break-Even SVG Integration', () => {
  it('renders 4 symmetric calculator tabs and serving panel via SSR for /calculators?tab=serving', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/calculators?tab=serving'] },
        React.createElement(ToastProvider, null, React.createElement(SystemsCalculator)),
      ),
    );

    expect(html).toContain('data-calc-tab="training"');
    expect(html).toContain('data-calc-tab="collective"');
    expect(html).toContain('data-calc-tab="tco"');
    expect(html).toContain('data-calc-tab="serving"');
    expect(html).toContain('data-calc-panel="serving"');
    expect(html).toContain('data-serving-breakeven-svg="1"');
    expect(html).toContain('data-breakeven-marker="1"');
    expect(html).toContain('日均 Token 量 × 月成本双曲线交叉图');
  });

  it('switches to ?tab=serving interactively, reacts to GPU/traffic presets, and dispatches poro-ask', async () => {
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
          { initialEntries: ['/calculators'] },
          React.createElement(ToastProvider, null, React.createElement(SystemsCalculator)),
        ),
      );
    });

    // Verify 6 symmetric tab buttons (upgraded 3x2 matrix in Wave 15)
    const tabButtons = container.querySelectorAll('[role="tab"]');
    expect(tabButtons.length).toBe(6);

    // Click Serving tab
    const servingTab = container.querySelector('[data-calc-tab="serving"]') as HTMLButtonElement;
    expect(servingTab).not.toBeNull();
    await act(async () => {
      servingTab.click();
    });
    expect(container.querySelector('[data-calc-panel="serving"]')).not.toBeNull();
    expect(container.querySelector('[data-serving-breakeven-svg="1"]')).not.toBeNull();
    expect(container.querySelector('[data-breakeven-marker="1"]')).not.toBeNull();

    const initialGpusText = container.querySelector('[data-serving-min-gpus="1"]')?.textContent;

    // Bump traffic to 10M req/day -> GPU count must increase
    const highReqBtn = container.querySelector('[data-serving-req="10000000"]') as HTMLButtonElement;
    expect(highReqBtn).not.toBeNull();
    await act(async () => {
      highReqBtn.click();
    });
    const highGpusText = container.querySelector('[data-serving-min-gpus="1"]')?.textContent;
    expect(highGpusText).not.toBe(initialGpusText);

    // Switch GPU to L40S
    const l40sBtn = container.querySelector('[data-serving-gpu="l40s-48g"]') as HTMLButtonElement;
    expect(l40sBtn).not.toBeNull();
    await act(async () => {
      l40sBtn.click();
    });
    expect(container.textContent).toContain('L40S 48G');

    // Dispatch poro-ask on serving tab
    const poroBtn = container.querySelector('[data-calc-poro-ask="1"]') as HTMLButtonElement;
    await act(async () => {
      poroBtn.click();
    });
    expect(poroSpy).toHaveBeenCalledTimes(1);
    expect(poroSpy.mock.calls[0][0].question).toContain('vLLM / SGLang');

    window.removeEventListener('poro-ask', handler);
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
