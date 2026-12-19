import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

import { ToastProvider } from '../components/Toast';
import ModelInspector from '../pages/ModelInspector';
import {
  BPE_PRESETS,
  INSPECTOR_ARTICLE_CITATIONS,
  SAMPLING_PRESETS,
  analyzeBpeText,
  analyzeRopeSpectrum,
  analyzeSamplingDistribution,
  buildInspectorPoroPrompt,
  buildInspectorReportMarkdown,
  normalizeInspectorTab,
  simulateMoeRouting,
  utf8ByteLength,
} from '../utils/inspectorMath';

describe('Lens 1: BPE 分词粒度与多语种/代码 Token 税显微镜', () => {
  it('accurately counts UTF-8 bytes and preserves byte conservation across all presets', () => {
    for (const preset of BPE_PRESETS) {
      const res = analyzeBpeText(preset.text, 'deepseek-v41');
      expect(res.tokenCount).toBeGreaterThan(10);
      expect(res.utf8ByteCount).toBe(utf8ByteLength(preset.text));
      const tokenByteSum = res.tokens.reduce((acc, t) => acc + t.utf8Bytes, 0);
      expect(tokenByteSum).toBe(res.utf8ByteCount);
      expect(res.bytesPerToken).toBeCloseTo(res.utf8ByteCount / res.tokenCount, 6);
    }
  });

  it('shows higher Chinese compression and lower 1M-call cost for DeepSeek-V4.1 vs Claude', () => {
    const cnText = BPE_PRESETS.find((p) => p.id === 'cn-academic')!.text;
    const analysis = analyzeBpeText(cnText, 'deepseek-v41');
    const ds = analysis.modelComparisons.find((m) => m.modelId === 'deepseek-v41')!;
    const claude = analysis.modelComparisons.find((m) => m.modelId === 'claude')!;
    const gpt = analysis.modelComparisons.find((m) => m.modelId === 'gpt')!;
    const gemini = analysis.modelComparisons.find((m) => m.modelId === 'gemini')!;

    expect(ds.tokenCount).toBeLessThan(claude.tokenCount);
    expect(ds.bytesPerToken).toBeGreaterThan(claude.bytesPerToken);
    expect(ds.costPer1MCallsUsd).toBeLessThan(gemini.costPer1MCallsUsd);
    expect(ds.costPer1MCallsUsd).toBeLessThan(gpt.costPer1MCallsUsd);
    expect(ds.costPer1MCallsUsd).toBeLessThan(claude.costPer1MCallsUsd);
    expect(ds.relativeCostRatio).toBeCloseTo(1.0, 5);
  });

  it('handles empty input safely without NaN', () => {
    const empty = analyzeBpeText('', 'deepseek-v41');
    expect(empty.tokenCount).toBe(0);
    expect(empty.utf8ByteCount).toBe(0);
    expect(empty.bytesPerToken).toBe(0);
    expect(Number.isNaN(empty.tokenTaxVsEnglish)).toBe(false);
  });
});

describe('Lens 2: RoPE / Linear PI / NTK-Aware / YaRN 旋转位置编码频谱', () => {
  it('enforces exact RoPE wavelength, Linear PI uniform scaling, and YaRN piecewise preservation', () => {
    const common = {
      contextLength: 131072,
      trainLength: 4096,
      baseTheta: 10_000,
      headDim: 128,
    };
    const noneRes = analyzeRopeSpectrum({ ...common, strategy: 'none' });
    const piRes = analyzeRopeSpectrum({ ...common, strategy: 'linear-pi' });
    const yarnRes = analyzeRopeSpectrum({ ...common, strategy: 'yarn' });

    const s = 131072 / 4096; // 32x
    expect(yarnRes.scaleFactor).toBe(s);

    // Pair j=0: baseFreq = 1, baseWavelength = 2*pi
    const d0 = yarnRes.dimensions[0];
    expect(d0.baseFreq).toBeCloseTo(1.0, 6);
    expect(d0.wavelengthNone).toBeCloseTo(2 * Math.PI, 5);
    // Linear PI stretches even j=0 by 32x, ruining local resolution
    expect(d0.wavelengthLinearPi).toBeCloseTo(2 * Math.PI * s, 4);
    // YaRN keeps high-frequency j=0 completely intact (ramp γ = 1)
    expect(d0.yarnRamp).toBe(1);
    expect(d0.wavelengthYarn).toBeCloseTo(d0.wavelengthNone, 5);

    // Highest pair j=63 (lowest frequency): YaRN interpolates fully by s (ramp γ = 0)
    const dLast = yarnRes.dimensions[yarnRes.pairCount - 1];
    expect(dLast.yarnRamp).toBe(0);
    expect(dLast.wavelengthYarn).toBeCloseTo(dLast.wavelengthLinearPi, 3);

    // YaRN temperature scaling formula: sqrt(1/t) = 0.1 * ln(s) + 1
    expect(yarnRes.yarnSqrtInvTemp).toBeCloseTo(0.1 * Math.log(s) + 1, 6);

    // YaRN beats Linear PI in local sharpness and beats None in OOD phase risk
    expect(yarnRes.localSharpness).toBeGreaterThan(piRes.localSharpness * 2);
    expect(noneRes.oodPhaseRiskPct).toBeGreaterThan(0);
    expect(yarnRes.oodPhaseRiskPct).toBe(0);
  });

  it('produces valid bounded decay curves [0, 1] across 4K to 1M contexts', () => {
    const res1M = analyzeRopeSpectrum({
      contextLength: 1048576,
      trainLength: 4096,
      baseTheta: 1_000_000,
      headDim: 128,
      strategy: 'ntk-aware',
    });
    expect(res1M.decayCurve.length).toBeGreaterThanOrEqual(32);
    expect(res1M.decayCurve[0].activeEnvelope).toBeCloseTo(1.0, 5);
    for (const pt of res1M.decayCurve) {
      expect(pt.activeEnvelope).toBeGreaterThanOrEqual(0);
      expect(pt.activeEnvelope).toBeLessThanOrEqual(1);
      expect(pt.noneEnvelope).toBeGreaterThanOrEqual(0);
      expect(pt.noneEnvelope).toBeLessThanOrEqual(1);
    }
  });
});

describe('Lens 3: DeepSeek 无辅助损失 MoE 专家负载均衡仿真', () => {
  it('reduces CV dramatically with zero gradient interference compared to unconstrained and aux-loss', () => {
    const sim = simulateMoeRouting({
      numExperts: 32,
      topK: 4,
      skewness: 1.6,
      biasUpdateRate: 0.05,
      steps: 40,
      tokensPerStep: 256,
    });

    const un = sim.strategies.unconstrained;
    const aux = sim.strategies['aux-loss'];
    const ds = sim.strategies['aux-free'];

    // Exact token conservation per step (256 * 4 = 1024 routed expert activations)
    const sumTokens = (arr: typeof ds.experts) => arr.reduce((a, e) => a + e.tokenCount, 0);
    expect(sumTokens(un.experts)).toBe(256 * 4);
    expect(sumTokens(aux.experts)).toBe(256 * 4);
    expect(sumTokens(ds.experts)).toBe(256 * 4);

    // DeepSeek Aux-Free beats unconstrained routing collapse decisively
    expect(ds.finalCv).toBeLessThan(un.finalCv * 0.4);
    expect(ds.deadExpertCount).toBeLessThanOrEqual(un.deadExpertCount);

    // Zero gradient interference for DeepSeek Aux-Free, positive interference for Aux Loss
    expect(ds.gradientInterferencePct).toBe(0);
    expect(aux.gradientInterferencePct).toBeGreaterThan(0);

    // Deterministic reproducibility check
    const simAgain = simulateMoeRouting({
      numExperts: 32,
      topK: 4,
      skewness: 1.6,
      biasUpdateRate: 0.05,
      steps: 40,
      tokensPerStep: 256,
    });
    expect(simAgain.strategies['aux-free'].finalCv).toBe(ds.finalCv);
  });
});

describe('Lens 4: Logits 解码采样截断分布仪（Temperature × Top-K × Top-P × Min-P）', () => {
  it('enforces exact probability renormalization and Shannon entropy monotonicity with Temperature', () => {
    const cold = analyzeSamplingDistribution({
      presetId: 'factual-qa',
      temperature: 0.25,
      topK: 12,
      topP: 1.0,
      minP: 0.0,
    });
    const hot = analyzeSamplingDistribution({
      presetId: 'factual-qa',
      temperature: 1.6,
      topK: 12,
      topP: 1.0,
      minP: 0.0,
    });

    const sumCold = cold.rows.reduce((a, r) => a + r.finalProb, 0);
    const sumHot = hot.rows.reduce((a, r) => a + r.finalProb, 0);
    expect(sumCold).toBeCloseTo(1.0, 6);
    expect(sumHot).toBeCloseTo(1.0, 6);
    expect(cold.finalEntropyBits).toBeLessThan(hot.finalEntropyBits);
  });

  it('prunes hallucination long-tail tokens with Min-P and Top-K/Top-P while preserving Rank 1', () => {
    const unguarded = analyzeSamplingDistribution({
      presetId: 'factual-qa',
      temperature: 1.5,
      topK: 12,
      topP: 1.0,
      minP: 0.0,
    });
    const minPGuarded = analyzeSamplingDistribution({
      presetId: 'factual-qa',
      temperature: 1.5,
      topK: 12,
      topP: 1.0,
      minP: 0.15,
    });

    expect(minPGuarded.keptCount).toBeLessThan(unguarded.keptCount);
    expect(minPGuarded.keptCount).toBeGreaterThanOrEqual(1);
    expect(minPGuarded.rows[0].status).toBe('kept');
    expect(minPGuarded.finalHallucinationProb).toBeLessThan(unguarded.finalHallucinationProb);
    expect(minPGuarded.rows.some((r) => r.status === 'filtered-minp')).toBe(true);

    // Every pruned row has exact 0 final probability; kept rows sum to 1.0
    for (const row of minPGuarded.rows) {
      if (row.status !== 'kept') {
        expect(row.finalProb).toBe(0);
      }
    }
    const renormalizedSum = minPGuarded.rows.reduce((a, r) => a + r.finalProb, 0);
    expect(renormalizedSum).toBeCloseTo(1.0, 6);

    // Top-K hard truncation check
    const topK3 = analyzeSamplingDistribution({
      presetId: SAMPLING_PRESETS[1].id,
      temperature: 1.0,
      topK: 3,
      topP: 1.0,
      minP: 0.0,
    });
    expect(topK3.keptCount).toBe(3);
    expect(topK3.rows[3].status).toBe('filtered-topk');
  });
});

describe('ModelInspector UI & 站内深文直达集成验证', () => {
  it('normalizes tab query params and includes required DeepSeek & FWEM citations', () => {
    expect(normalizeInspectorTab('bpe')).toBe('bpe');
    expect(normalizeInspectorTab('rope')).toBe('rope');
    expect(normalizeInspectorTab('moe')).toBe('moe');
    expect(normalizeInspectorTab('sampling')).toBe('sampling');
    expect(normalizeInspectorTab('unknown')).toBe('bpe');

    const urls = INSPECTOR_ARTICLE_CITATIONS.map((c) => c.url);
    expect(urls).toContain('/articles/136');
    expect(urls).toContain('/articles/139');
    expect(urls).toContain('/hotspots/1370');
  });

  it('renders static markup with all 4 lens tabs and direct citation links', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/inspector'] },
        React.createElement(ToastProvider, null, React.createElement(ModelInspector)),
      ),
    );
    expect(html).toContain('大模型内部机制可视化显微镜');
    expect(html).toContain('data-inspector-tab="bpe"');
    expect(html).toContain('data-inspector-tab="rope"');
    expect(html).toContain('data-inspector-tab="moe"');
    expect(html).toContain('data-inspector-tab="sampling"');
    expect(html).toContain('/articles/136');
    expect(html).toContain('/articles/139');
    expect(html).toContain('/hotspots/1370');
  });

  it('mounts interactively, sets page title, switches all 4 lenses, and dispatches poro-ask', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const poroSpy = vi.fn();
    window.addEventListener('poro-ask', poroSpy);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/inspector?tab=bpe'] },
          React.createElement(ToastProvider, null, React.createElement(ModelInspector)),
        ),
      );
    });

    expect(document.title).toBe('大模型内部机制显微镜 · DevLog');
    expect(container.querySelector('[data-inspector-panel="bpe"]')).not.toBeNull();

    // Switch BPE view mode to Token ID
    const idViewBtn = container.querySelector('[data-bpe-view="ids"]') as HTMLButtonElement;
    await act(async () => {
      idViewBtn.click();
    });
    expect(container.textContent).toContain('#');

    // Switch to RoPE lens
    const ropeTab = container.querySelector('[data-inspector-tab="rope"]') as HTMLButtonElement;
    await act(async () => {
      ropeTab.click();
    });
    expect(container.querySelector('[data-inspector-panel="rope"]')).not.toBeNull();

    // Switch to MoE lens
    const moeTab = container.querySelector('[data-inspector-tab="moe"]') as HTMLButtonElement;
    await act(async () => {
      moeTab.click();
    });
    expect(container.querySelector('[data-inspector-panel="moe"]')).not.toBeNull();
    expect(container.querySelector('[data-moe-card="aux-free"]')).not.toBeNull();

    // Switch to Sampling lens
    const samplingTab = container.querySelector('[data-inspector-tab="sampling"]') as HTMLButtonElement;
    await act(async () => {
      samplingTab.click();
    });
    expect(container.querySelector('[data-inspector-panel="sampling"]')).not.toBeNull();

    // Trigger Poro Ask
    const poroBtn = container.querySelector('[data-inspector-poro="1"]') as HTMLButtonElement;
    await act(async () => {
      poroBtn.click();
    });
    expect(poroSpy).toHaveBeenCalledTimes(1);

    // Report builder sanity check
    const report = buildInspectorReportMarkdown({
      bpe: analyzeBpeText(BPE_PRESETS[0].text, 'deepseek-v41'),
      ropeInput: { contextLength: 131072, trainLength: 4096, baseTheta: 500_000, headDim: 128, strategy: 'yarn' },
      rope: analyzeRopeSpectrum({ contextLength: 131072, trainLength: 4096, baseTheta: 500_000, headDim: 128, strategy: 'yarn' }),
      moeInput: { numExperts: 32, topK: 4, skewness: 1.4, biasUpdateRate: 0.05 },
      moe: simulateMoeRouting({ numExperts: 32, topK: 4, skewness: 1.4, biasUpdateRate: 0.05 }),
      samplingInput: { presetId: 'factual-qa', temperature: 1.1, topK: 10, topP: 0.9, minP: 0.06 },
      sampling: analyzeSamplingDistribution({ presetId: 'factual-qa', temperature: 1.1, topK: 10, topP: 0.9, minP: 0.06 }),
    });
    expect(report).toContain('/articles/136');
    expect(report).toContain('/articles/139');
    expect(report).toContain('/hotspots/1370');

    const prompt = buildInspectorPoroPrompt('moe', {
      bpe: analyzeBpeText(BPE_PRESETS[0].text, 'deepseek-v41'),
      ropeInput: { contextLength: 131072, trainLength: 4096, baseTheta: 500_000, headDim: 128, strategy: 'yarn' },
      rope: analyzeRopeSpectrum({ contextLength: 131072, trainLength: 4096, baseTheta: 500_000, headDim: 128, strategy: 'yarn' }),
      moeInput: { numExperts: 32, topK: 4, skewness: 1.4, biasUpdateRate: 0.05 },
      moe: simulateMoeRouting({ numExperts: 32, topK: 4, skewness: 1.4, biasUpdateRate: 0.05 }),
      samplingInput: { presetId: 'factual-qa', temperature: 1.1, topK: 10, topP: 0.9, minP: 0.06 },
      sampling: analyzeSamplingDistribution({ presetId: 'factual-qa', temperature: 1.1, topK: 10, topP: 0.9, minP: 0.06 }),
    });
    expect(prompt).toContain('/articles/136');

    window.removeEventListener('poro-ask', poroSpy);
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
