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
  MLA_PRESETS,
  NF4_QUANT_TABLE,
  analyzeAttentionMask,
  analyzeBpeText,
  analyzeMlaCompression,
  analyzePrecisionFormats,
  analyzeRopeSpectrum,
  analyzeSamplingDistribution,
  buildInspectorPoroPrompt,
  buildInspectorReportMarkdown,
  decodeFormatBits,
  encodeFloatFormat,
  flipFormatBit,
  normalizeInspectorTab,
  simulateMoeRouting,
} from '../utils/inspectorMath';

describe('Lens 5: 注意力掩码拓扑与 DeepSeek MLA 低秩潜空间压缩', () => {
  it('enforces exact 12x12 mask topology and row-wise softmax sum = 1.0 across all 4 modes', () => {
    const causal = analyzeAttentionMask({
      mode: 'causal',
      windowSize: 4,
      sinkTokens: 2,
      prefixLength: 4,
    });
    const swa = analyzeAttentionMask({
      mode: 'swa',
      windowSize: 4,
      sinkTokens: 2,
      prefixLength: 4,
    });
    const sink = analyzeAttentionMask({
      mode: 'streaming-sink',
      windowSize: 4,
      sinkTokens: 2,
      prefixLength: 4,
    });
    const prefix = analyzeAttentionMask({
      mode: 'prefix-lm',
      windowSize: 4,
      sinkTokens: 2,
      prefixLength: 4,
    });

    // Causal: exact lower triangle 12*13/2 = 78
    expect(causal.activeEdges).toBe(78);
    expect(causal.lastTokenKvSlots).toBe(12);
    for (let q = 0; q < 12; q += 1) {
      for (let k = 0; k < 12; k += 1) {
        expect(causal.cells[q][k].allowed).toBe(k <= q);
      }
    }

    // SWA (W=4): drops old tokens including <bos> once q >= 4
    expect(swa.lastTokenKvSlots).toBe(4);
    expect(swa.cells[11][0].allowed).toBe(false);
    expect(swa.cells[11][8].allowed).toBe(true);
    expect(swa.cells[11][7].allowed).toBe(false);

    // StreamingLLM Attention Sink (S=2, W=4): preserves initial sink tokens + recent window
    expect(sink.lastTokenKvSlots).toBe(6);
    expect(sink.cells[11][0].allowed).toBe(true);
    expect(sink.cells[11][1].allowed).toBe(true);
    expect(sink.cells[11][2].allowed).toBe(false);
    expect(sink.cells[11][8].allowed).toBe(true);
    expect(sink.avgSinkMassPct).toBeGreaterThan(swa.avgSinkMassPct);

    // Prefix-LM (P=4): upper-triangle inside [0..3] is bidirectional (+6 edges over causal)
    expect(prefix.activeEdges).toBe(78 + 6);
    expect(prefix.cells[0][3].allowed).toBe(true);
    expect(prefix.cells[0][3].isPrefixBidirectional).toBe(true);
    expect(prefix.cells[0][4].allowed).toBe(false);
    expect(prefix.kvEdgeSavingsVsCausalPct).toBeLessThan(0);

    // Row-wise Softmax normalization = 1.0 for every row in every mode
    for (const analysis of [causal, swa, sink, prefix]) {
      expect(analysis.seqLen).toBe(12);
      for (let q = 0; q < 12; q += 1) {
        const sum = analysis.cells[q].reduce((acc, c) => acc + c.weight, 0);
        expect(sum).toBeCloseTo(1.0, 6);
        for (const c of analysis.cells[q]) {
          if (!c.allowed) expect(c.weight).toBe(0);
        }
      }
    }
  });

  it('computes exact DeepSeek-V3 MLA compression vs MHA and GQA', () => {
    const v3 = analyzeMlaCompression(MLA_PRESETS[0].config);
    // MHA: 2 * 128 * 128 = 32768
    expect(v3.mha.elementsPerTokenPerLayer).toBe(32768);
    // GQA-8: 2 * 8 * 128 = 2048
    expect(v3.gqa.elementsPerTokenPerLayer).toBe(2048);
    // MLA: d_c (512) + d_h^R (64) = 576
    expect(v3.mla.elementsPerTokenPerLayer).toBe(576);
    expect(v3.mlaVsMhaRatio).toBeCloseTo(32768 / 576, 5);
    expect(v3.mlaVsGqaRatio).toBeCloseTo(2048 / 576, 5);
    expect(v3.equivalentGqaKvHeads).toBeCloseTo(2.25, 5);
    expect(v3.mla.savingsVsMhaPct).toBeGreaterThan(98);
    expect(v3.mla.kvCacheBf16Gb).toBeLessThan(v3.gqa.kvCacheBf16Gb);
    expect(v3.gqa.kvCacheBf16Gb).toBeLessThan(v3.mha.kvCacheBf16Gb);
  });
});

describe('Lens 6: 低精度浮点与 NF4 位级解剖仪（FP32/BF16/FP16/FP8-E4M3/E5M2/NF4）', () => {
  it('reproduces exact IEEE/OCP boundary values: 65504, 70000, 448, 57344, 1e-5, and PI', () => {
    // 1. 65504: FP16 exact max normal, BF16 rounds to 65536, E5M2 overflows to +Inf, E4M3 overflows
    const at65504 = analyzePrecisionFormats(65504, 65536);
    const bf16_65504 = at65504.lowPrecisionFormats.find((f) => f.formatId === 'bf16')!;
    const fp16_65504 = at65504.lowPrecisionFormats.find((f) => f.formatId === 'fp16')!;
    const e4m3_65504 = at65504.lowPrecisionFormats.find((f) => f.formatId === 'fp8-e4m3')!;
    const e5m2_65504 = at65504.lowPrecisionFormats.find((f) => f.formatId === 'fp8-e5m2')!;

    expect(fp16_65504.status).toBe('normal');
    expect(fp16_65504.decodedValue).toBe(65504);
    expect(fp16_65504.bitStringGrouped).toBe('0 11110 1111111111');
    expect(fp16_65504.relErrorPct).toBe(0);

    expect(bf16_65504.status).toBe('normal');
    expect(bf16_65504.decodedValue).toBe(65536);

    expect(e5m2_65504.status).toBe('overflow');
    expect(e5m2_65504.decodedValue).toBe(Number.POSITIVE_INFINITY);
    expect(e5m2_65504.bitStringGrouped).toBe('0 11111 00');

    expect(e4m3_65504.status).toBe('overflow');

    // 2. 70000: FP16 overflows to +Inf while BF16 stays finite normal
    const fp16_70000 = encodeFloatFormat(70000, 'fp16');
    const bf16_70000 = encodeFloatFormat(70000, 'bf16');
    expect(fp16_70000.status).toBe('overflow');
    expect(fp16_70000.decodedValue).toBe(Number.POSITIVE_INFINITY);
    expect(bf16_70000.status).toBe('normal');
    expect(Number.isFinite(bf16_70000.decodedValue)).toBe(true);

    // 3. 448: exact max finite OCP FP8-E4M3FN (0 1111 110)
    const e4m3_448 = encodeFloatFormat(448, 'fp8-e4m3');
    expect(e4m3_448.status).toBe('normal');
    expect(e4m3_448.decodedValue).toBe(448);
    expect(e4m3_448.bitStringGrouped).toBe('0 1111 110');
    expect(e4m3_448.relErrorPct).toBe(0);

    // 4. 57344: exact max finite OCP FP8-E5M2 (0 11110 11), overflows E4M3
    const e5m2_57344 = encodeFloatFormat(57344, 'fp8-e5m2');
    const e4m3_57344 = encodeFloatFormat(57344, 'fp8-e4m3');
    expect(e5m2_57344.status).toBe('normal');
    expect(e5m2_57344.decodedValue).toBe(57344);
    expect(e5m2_57344.bitStringGrouped).toBe('0 11110 11');
    expect(e4m3_57344.status).toBe('overflow');

    // 5. 1e-5: gradient underflow demonstration
    const atGrad = analyzePrecisionFormats(1e-5, 1.0);
    const bf16_g = atGrad.lowPrecisionFormats.find((f) => f.formatId === 'bf16')!;
    const fp16_g = atGrad.lowPrecisionFormats.find((f) => f.formatId === 'fp16')!;
    const e4m3_g = atGrad.lowPrecisionFormats.find((f) => f.formatId === 'fp8-e4m3')!;
    const e5m2_g = atGrad.lowPrecisionFormats.find((f) => f.formatId === 'fp8-e5m2')!;

    expect(bf16_g.status).toBe('normal');
    expect(fp16_g.status).toBe('subnormal');
    expect(e5m2_g.status).toBe('subnormal');
    expect(e4m3_g.status).toBe('underflow');
    expect(e4m3_g.decodedValue).toBe(0);
    expect(e4m3_g.relErrorPct).toBe(100);

    // 6. PI: E4M3 (3.25) has strictly lower quantization error than E5M2 (3.0)
    const atPi = analyzePrecisionFormats(Math.PI, 4.0);
    const e4m3_pi = atPi.lowPrecisionFormats.find((f) => f.formatId === 'fp8-e4m3')!;
    const e5m2_pi = atPi.lowPrecisionFormats.find((f) => f.formatId === 'fp8-e5m2')!;
    expect(e4m3_pi.decodedValue).toBe(3.25);
    expect(e5m2_pi.decodedValue).toBe(3.0);
    expect(e4m3_pi.relErrorPct).toBeLessThan(e5m2_pi.relErrorPct);
  });

  it('flips interactive binary bits accurately across float formats and NF4', () => {
    // Flip sign bit on FP8-E4M3 448 -> -448
    const e4m3_448 = encodeFloatFormat(448, 'fp8-e4m3');
    const flippedSign = flipFormatBit('fp8-e4m3', e4m3_448.rawBits, 0);
    expect(flippedSign.nextValue).toBe(-448);

    // Flip LSB on FP8-E4M3 448 (0 1111 110 -> 0 1111 111) -> NaN (OCP E4M3FN has no Inf)
    const flippedToNan = flipFormatBit('fp8-e4m3', e4m3_448.rawBits, 7);
    expect(Number.isNaN(flippedToNan.nextValue)).toBe(true);

    // Flip sign bit on FP32 and back
    const fp32_pi = encodeFloatFormat(Math.PI, 'fp32');
    const negPi = flipFormatBit('fp32', fp32_pi.rawBits, 0);
    expect(negPi.nextValue).toBeCloseTo(-Math.PI, 5);
    const restored = flipFormatBit('fp32', negPi.nextBits, 0);
    expect(restored.nextValue).toBeCloseTo(Math.PI, 5);

    // NF4 bit flip maps directly to exact QLoRA quantile table * scale
    const nf4Zero = encodeFloatFormat(0, 'nf4', 4.0);
    expect(nf4Zero.rawBits).toBe(7); // 0111 -> 0.0
    const flippedNf4 = flipFormatBit('nf4', nf4Zero.rawBits, 0, 4.0); // 1111 -> 15 -> 1.0 * 4.0
    expect(flippedNf4.nextBits).toBe(15);
    expect(flippedNf4.nextValue).toBeCloseTo(NF4_QUANT_TABLE[15] * 4.0, 6);
    expect(decodeFormatBits('nf4', 0, 2.0)).toBeCloseTo(-2.0, 6);
  });
});

describe('ModelInspector 2.0 UI: 6大(3×2对称)透镜交互与诊断报告集成', () => {
  it('recognizes all 6 tab IDs and renders 3x2 symmetric tablist in static markup', () => {
    expect(normalizeInspectorTab('attention')).toBe('attention');
    expect(normalizeInspectorTab('precision')).toBe('precision');

    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/inspector'] },
        React.createElement(ToastProvider, null, React.createElement(ModelInspector)),
      ),
    );
    expect(html).toContain('lg:grid-cols-3');
    expect(html).toContain('data-inspector-tab="bpe"');
    expect(html).toContain('data-inspector-tab="rope"');
    expect(html).toContain('data-inspector-tab="moe"');
    expect(html).toContain('data-inspector-tab="sampling"');
    expect(html).toContain('data-inspector-tab="attention"');
    expect(html).toContain('data-inspector-tab="precision"');
  });

  it('mounts interactively, switches to Lens 5 & Lens 6, flips binary bits, and builds 6-lens reports', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    const poroSpy = vi.fn();
    window.addEventListener('poro-ask', poroSpy);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/inspector?tab=attention'] },
          React.createElement(ToastProvider, null, React.createElement(ModelInspector)),
        ),
      );
    });

    // Lens 5 mounted (strictly single instance)
    expect(container.querySelectorAll('[data-inspector-panel="attention"]').length).toBe(1);
    expect(container.querySelector('[data-attn-cell="11-0"]')).not.toBeNull();

    // Switch attention mask mode to prefix-lm
    const prefixBtn = container.querySelector('[data-attn-mode="prefix-lm"]') as HTMLButtonElement;
    await act(async () => {
      prefixBtn.click();
    });
    expect(container.textContent).toContain('Prefix-LM');

    // Click heatmap cell (0, 3) to update probe
    const cell03 = container.querySelector('[data-attn-cell="0-3"]') as SVGGElement;
    await act(async () => {
      cell03.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(container.querySelector('[data-attn-probe="1"]')?.textContent).toContain('Q[0:');

    // Switch MLA preset
    const kimiPreset = container.querySelector('[data-mla-preset="kimi-k31-pro"]') as HTMLButtonElement;
    expect(kimiPreset).not.toBeNull();
    await act(async () => {
      kimiPreset.click();
    });

    // Trigger Poro Ask on Lens 5
    const poroBtn = container.querySelector('[data-inspector-poro="1"]') as HTMLButtonElement;
    await act(async () => {
      poroBtn.click();
    });
    expect(poroSpy).toHaveBeenCalledTimes(1);

    // Switch to Lens 6: Precision Bit Dissector
    const precTab = container.querySelector('[data-inspector-tab="precision"]') as HTMLButtonElement;
    await act(async () => {
      precTab.click();
    });
    expect(container.querySelectorAll('[data-inspector-panel="precision"]').length).toBe(1);
    expect(container.querySelector('[data-precision-card="bf16"]')).not.toBeNull();
    expect(container.querySelector('[data-precision-card="fp16"]')).not.toBeNull();
    expect(container.querySelector('[data-precision-card="fp8-e4m3"]')).not.toBeNull();
    expect(container.querySelector('[data-precision-card="fp8-e5m2"]')).not.toBeNull();
    expect(container.querySelector('[data-precision-card="nf4"]')).not.toBeNull();

    // Select 65504 preset
    const preset65504 = container.querySelector('[data-precision-preset="fp16-max"]') as HTMLButtonElement;
    await act(async () => {
      preset65504.click();
    });
    const numInput = container.querySelector('[data-precision-input="1"]') as HTMLInputElement;
    expect(numInput.value).toBe('65504');
    expect(container.querySelector('[data-precision-card="fp8-e5m2"]')?.textContent).toContain('上溢');

    // Click sign bit of FP16 (index 0) to flip 65504 -> -65504
    const fp16SignBit = container.querySelector('[data-bit-cell="fp16-0"]') as HTMLButtonElement;
    await act(async () => {
      fp16SignBit.click();
    });
    expect(numInput.value).toBe('-65504');

    // Full 6-lens Markdown report & Poro prompt check
    const attention = analyzeAttentionMask({
      mode: 'streaming-sink',
      windowSize: 4,
      sinkTokens: 2,
      prefixLength: 4,
    });
    const mla = analyzeMlaCompression(MLA_PRESETS[0].config);
    const precision = analyzePrecisionFormats(65504, 4);
    const fullArgs = {
      bpe: analyzeBpeText(BPE_PRESETS[0].text, 'deepseek-v41'),
      ropeInput: { contextLength: 131072, trainLength: 4096, baseTheta: 500_000, headDim: 128, strategy: 'yarn' as const },
      rope: analyzeRopeSpectrum({ contextLength: 131072, trainLength: 4096, baseTheta: 500_000, headDim: 128, strategy: 'yarn' }),
      moeInput: { numExperts: 32, topK: 4, skewness: 1.4, biasUpdateRate: 0.05 },
      moe: simulateMoeRouting({ numExperts: 32, topK: 4, skewness: 1.4, biasUpdateRate: 0.05 }),
      samplingInput: { presetId: 'factual-qa' as const, temperature: 1.1, topK: 10, topP: 0.9, minP: 0.06 },
      sampling: analyzeSamplingDistribution({ presetId: 'factual-qa', temperature: 1.1, topK: 10, topP: 0.9, minP: 0.06 }),
      attention,
      mla,
      precision,
    };

    const report = buildInspectorReportMarkdown(fullArgs);
    expect(report).toContain('## 5. 注意力掩码拓扑与 DeepSeek MLA 低秩潜空间压缩');
    expect(report).toContain('## 6. 低精度浮点与 NF4 位级解剖');
    expect(report).toContain('576');

    const attnPrompt = buildInspectorPoroPrompt('attention', fullArgs);
    expect(attnPrompt).toContain('MLA');
    expect(attnPrompt).toContain('/articles/136');

    const precPrompt = buildInspectorPoroPrompt('precision', fullArgs);
    expect(precPrompt).toContain('E4M3');
    expect(precPrompt).toContain('/articles/139');

    window.removeEventListener('poro-ask', poroSpy);
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
