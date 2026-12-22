import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

import { ToastProvider } from '../components/Toast';
import SystemsCalculator from '../pages/SystemsCalculator';
import {
  PD_INTERCONNECT_SPECS,
  PD_MODEL_PRESETS,
  PdDisaggInput,
  QUANT_COMBO_PRESETS,
  QUANT_GPU_SPECS,
  QuantCompareInput,
  buildPdAndQuantReportMarkdown,
  buildPdQuantPoroPrompt,
  calculatePdDisaggregation,
  calculateQuantPareto,
  normalizeExtendedCalculatorTab,
} from '../utils/pdAndQuantSim';

const BASE_PD_INPUT: PdDisaggInput = {
  modelId: 'deepseek-v4.1-671b',
  avgPromptTokens: 4096,
  avgOutputTokens: 512,
  targetQps: 40,
  interconnectId: 'ib-ndr-400',
  kvPrecision: 'bf16',
  gpuComputeTflops: 1979,
  gpuHbmBwGBs: 4800,
  gpuVramGB: 141,
};

const BASE_QUANT_INPUT: QuantCompareInput = {
  paramsB: 70,
  comboId: 'w8a8-fp8',
  batchSize: 32,
  seqLength: 4096,
  gpuId: 'h800-sxm',
};

describe('Engine A: PD Disaggregation & Cross-Node KV Transfer Simulator', () => {
  it('provides all 4 2026-12 model presets (MLA/GQA/Hybrid-GQA) and 4 interconnect presets', () => {
    expect(PD_MODEL_PRESETS.map((m) => m.id)).toEqual([
      'deepseek-v4.1-671b',
      'kimi-k31-pro',
      'qwen4-35b-a3b',
      'gemma4-31b',
    ]);
    expect(PD_INTERCONNECT_SPECS.map((c) => c.id)).toEqual([
      'nvlink-900',
      'pcie-gen5-64',
      'ib-ndr-400',
      'roce-200',
    ]);
  });

  it('demonstrates >90% KV transfer compression for MLA vs equivalent MHA and monotonic MLA < GQA-4 < Hybrid-GQA ordering', () => {
    const mla = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'deepseek-v4.1-671b', avgPromptTokens: 8192 });
    const gqa = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'qwen4-35b-a3b', avgPromptTokens: 8192 });
    const wideGqa = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'gemma4-31b', avgPromptTokens: 8192 });

    // MLA shrinks KV transfer by >98% vs equivalent MHA
    expect(mla.mlaVsMhaReductionPct).toBeGreaterThan(95);
    expect(mla.kvReductionVsMhaPct).toBeGreaterThan(95);

    // Per-token & total KV transfer strictly ordered: MLA < GQA-4 < Hybrid-GQA (d_head=256)
    expect(mla.kvBytesPerToken).toBeLessThan(gqa.kvBytesPerToken);
    expect(gqa.kvBytesPerToken).toBeLessThan(wideGqa.kvBytesPerToken);
    expect(mla.kvTransferBytes).toBeLessThan(gqa.kvTransferBytes);
    expect(gqa.kvTransferBytes).toBeLessThan(wideGqa.kvTransferBytes);
    expect(mla.kvTransferTimeMs).toBeLessThan(gqa.kvTransferTimeMs);
    expect(gqa.kvTransferTimeMs).toBeLessThan(wideGqa.kvTransferTimeMs);

    // FP8 KV halves transfer bytes relative to BF16 KV
    const mlaFp8 = calculatePdDisaggregation({
      ...BASE_PD_INPUT,
      modelId: 'deepseek-v4.1-671b',
      avgPromptTokens: 8192,
      kvPrecision: 'fp8',
    });
    expect(mlaFp8.kvTransferBytes).toBeCloseTo(mla.kvTransferBytes / 2, 4);
    expect(mlaFp8.kvTransferTimeMs).toBeLessThan(mla.kvTransferTimeMs);
  });

  it('enforces monotonic KV transfer latency across prompt lengths and interconnect bandwidth tiers', () => {
    const shortPrompt = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'qwen4-35b-a3b', avgPromptTokens: 1024 });
    const midPrompt = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'qwen4-35b-a3b', avgPromptTokens: 8192 });
    const longPrompt = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'qwen4-35b-a3b', avgPromptTokens: 32768 });

    expect(shortPrompt.kvTransferBytes).toBeLessThan(midPrompt.kvTransferBytes);
    expect(midPrompt.kvTransferBytes).toBeLessThan(longPrompt.kvTransferBytes);
    expect(shortPrompt.kvTransferTimeMs).toBeLessThan(midPrompt.kvTransferTimeMs);
    expect(midPrompt.kvTransferTimeMs).toBeLessThan(longPrompt.kvTransferTimeMs);

    // Faster interconnects produce strictly lower KV transfer latency
    const nvlink = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'gemma4-31b', interconnectId: 'nvlink-900' });
    const pcie = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'gemma4-31b', interconnectId: 'pcie-gen5-64' });
    const ib = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'gemma4-31b', interconnectId: 'ib-ndr-400' });
    const roce = calculatePdDisaggregation({ ...BASE_PD_INPUT, modelId: 'gemma4-31b', interconnectId: 'roce-200' });

    expect(nvlink.kvTransferTimeMs).toBeLessThan(pcie.kvTransferTimeMs);
    expect(pcie.kvTransferTimeMs).toBeLessThan(ib.kvTransferTimeMs);
    expect(ib.kvTransferTimeMs).toBeLessThan(roce.kvTransferTimeMs);
  });

  it('detects KV-Transfer-bound, Compute-bound, and HBM-Bandwidth-bound regimes accurately', () => {
    // Gemma-4-31B Hybrid-GQA + 16K prompt + RoCE 200G -> KV-Transfer-bound
    const transferBound = calculatePdDisaggregation({
      ...BASE_PD_INPUT,
      modelId: 'gemma4-31b',
      avgPromptTokens: 16384,
      avgOutputTokens: 256,
      targetQps: 30,
      interconnectId: 'roce-200',
    });
    expect(transferBound.bottleneck).toBe('kv-transfer-bound');

    // DeepSeek MLA + very long prompt + very short output + NVLink -> Compute-bound
    const computeBound = calculatePdDisaggregation({
      ...BASE_PD_INPUT,
      modelId: 'deepseek-v4.1-671b',
      avgPromptTokens: 32768,
      avgOutputTokens: 64,
      targetQps: 20,
      interconnectId: 'nvlink-900',
    });
    expect(computeBound.bottleneck).toBe('compute-bound');
    expect(computeBound.prefillNodes).toBeGreaterThan(computeBound.decodeNodes);

    // Gemma-4-31B Dense + short prompt + long output + NVLink -> HBM-Bandwidth-bound
    const hbmBound = calculatePdDisaggregation({
      ...BASE_PD_INPUT,
      modelId: 'gemma4-31b',
      avgPromptTokens: 512,
      avgOutputTokens: 2048,
      targetQps: 30,
      interconnectId: 'nvlink-900',
    });
    expect(hbmBound.bottleneck).toBe('hbm-bandwidth-bound');
    expect(hbmBound.disaggregated.tpotMs).toBeLessThan(hbmBound.colocated.tpotMs);
    expect(hbmBound.goodputGainMultiplier).toBeGreaterThan(1);
  });
});

describe('Engine B: Post-Training Quantization Pareto Trade-Off Calculator', () => {
  it('provides all 4 GPU presets and 6 precision combos, outputting 7 quantization formats', () => {
    expect(QUANT_GPU_SPECS.map((g) => g.id)).toEqual(['h200-sxm', 'h800-sxm', 'rtx-5090', 'a100-80g']);
    expect(QUANT_COMBO_PRESETS).toHaveLength(6);

    const res = calculateQuantPareto(BASE_QUANT_INPUT);
    expect(res.rows.map((r) => r.id)).toEqual([
      'bf16',
      'fp8-e4m3',
      'int8-sq',
      'awq-int4',
      'w4a8-qoq',
      'nf4',
      'bitnet-b1.58',
    ]);
  });

  it('maintains strict physical consistency across weight VRAM, GPU count, speedup, and accuracy drift', () => {
    const lowBatch = calculateQuantPareto({
      paramsB: 70,
      comboId: 'w8a8-fp8',
      batchSize: 1,
      seqLength: 4096,
      gpuId: 'h800-sxm',
    });
    const byId = new Map(lowBatch.rows.map((r) => [r.id, r]));

    const bf16 = byId.get('bf16')!;
    const fp8 = byId.get('fp8-e4m3')!;
    const awq = byId.get('awq-int4')!;
    const nf4 = byId.get('nf4')!;
    const bitnet = byId.get('bitnet-b1.58')!;

    // Strict weight VRAM ordering: BF16 > FP8 > AWQ > BitNet-1.58
    expect(bf16.weightVramGB).toBeGreaterThan(fp8.weightVramGB * 1.8);
    expect(fp8.weightVramGB).toBeGreaterThan(awq.weightVramGB * 1.7);
    expect(awq.weightVramGB).toBeGreaterThan(bitnet.weightVramGB * 2.0);

    // Minimum GPU count monotonically non-increasing with lower bit-width
    expect(bf16.minGpus).toBeGreaterThanOrEqual(fp8.minGpus);
    expect(fp8.minGpus).toBeGreaterThanOrEqual(awq.minGpus);
    expect(awq.minGpus).toBeGreaterThanOrEqual(bitnet.minGpus);

    // Memory-bound B=1 Decode speedup: BitNet > AWQ > FP8 > BF16 (1.0x)
    expect(bf16.relativeDecodeSpeedup).toBeCloseTo(1.0, 2);
    expect(fp8.relativeDecodeSpeedup).toBeGreaterThan(1.5);
    expect(awq.relativeDecodeSpeedup).toBeGreaterThan(fp8.relativeDecodeSpeedup);
    expect(bitnet.relativeDecodeSpeedup).toBeGreaterThan(awq.relativeDecodeSpeedup);

    // Baseline accuracy & monotonic PPL drift
    expect(bf16.deltaPpl).toBe(0);
    expect(bf16.codeMathRetentionPct).toBe(100);
    expect(fp8.deltaPpl).toBeLessThan(awq.deltaPpl);
    expect(awq.deltaPpl).toBeLessThan(nf4.deltaPpl);
    expect(nf4.deltaPpl).toBeLessThan(bitnet.deltaPpl);
    expect(fp8.codeMathRetentionPct).toBeGreaterThan(bitnet.codeMathRetentionPct);
  });

  it('captures Roofline high-batch compute transition and A100 lack of native FP8', () => {
    // At high batch on H200, W8A8-FP8 / W4A8-QoQ enter compute-bound / outperform W4A16-AWQ
    const highBatch = calculateQuantPareto({
      paramsB: 70,
      comboId: 'w4a8-qoq',
      batchSize: 512,
      seqLength: 2048,
      gpuId: 'h200-sxm',
    });
    const byId = new Map(highBatch.rows.map((r) => [r.id, r]));
    expect(byId.get('awq-int4')!.rooflineRegime).toBe('compute-bound');
    expect(byId.get('w4a8-qoq')!.relativeDecodeSpeedup).toBeGreaterThan(
      byId.get('awq-int4')!.relativeDecodeSpeedup,
    );

    // Ampere A100 has no native FP8 -> should not recommend fp8-e4m3
    const a100Res = calculateQuantPareto({
      paramsB: 70,
      comboId: 'w8a8-fp8',
      batchSize: 64,
      seqLength: 4096,
      gpuId: 'a100-80g',
    });
    expect(a100Res.recommendedRow.id).not.toBe('fp8-e4m3');
    expect(a100Res.recommendedRow.id).toBe('int8-sq');

    // Monotonic scaling from 7B -> 671B
    const small = calculateQuantPareto({ ...BASE_QUANT_INPUT, paramsB: 7 });
    const giant = calculateQuantPareto({ ...BASE_QUANT_INPUT, paramsB: 671 });
    expect(giant.selectedRow.weightVramGB).toBeGreaterThan(small.selectedRow.weightVramGB * 80);
    expect(giant.selectedRow.minGpus).toBeGreaterThan(small.selectedRow.minGpus);
  });
});

describe('Markdown Report Export, Poro Prompts & Extended URL Tab Normalization', () => {
  it('normalizes new pd-disagg / quant tabs while preserving all 4 legacy tabs', () => {
    expect(normalizeExtendedCalculatorTab('pd-disagg')).toBe('pd-disagg');
    expect(normalizeExtendedCalculatorTab('mooncake')).toBe('pd-disagg');
    expect(normalizeExtendedCalculatorTab('dynamo')).toBe('pd-disagg');
    expect(normalizeExtendedCalculatorTab('quant')).toBe('quant');
    expect(normalizeExtendedCalculatorTab('bitnet')).toBe('quant');
    expect(normalizeExtendedCalculatorTab('awq')).toBe('quant');
    expect(normalizeExtendedCalculatorTab('serving')).toBe('serving');
    expect(normalizeExtendedCalculatorTab('collective')).toBe('collective');
    expect(normalizeExtendedCalculatorTab('tco')).toBe('tco');
    expect(normalizeExtendedCalculatorTab('training')).toBe('training');
  });

  it('builds complete 2026 PD & Quant Markdown assessment report and Poro prompts', () => {
    const pdResult = calculatePdDisaggregation(BASE_PD_INPUT);
    const quantResult = calculateQuantPareto(BASE_QUANT_INPUT);

    const md = buildPdAndQuantReportMarkdown({
      pdInput: BASE_PD_INPUT,
      pdResult,
      quantInput: BASE_QUANT_INPUT,
      quantResult,
      generatedDate: '2026-12-20',
    });

    expect(md).toContain('# 2026 推理集群 PD 分离与量化选型评估报告');
    expect(md).toContain('DeepSeek-V4.1 671B');
    expect(md).toContain(pdResult.goldenRatioLabel);
    expect(md).toContain('FP8-E4M3');
    expect(md).toContain('BitNet-b1.58');
    expect(md).toContain('AWQ-INT4');

    const pdPrompt = buildPdQuantPoroPrompt('pd-disagg', {
      pdInput: BASE_PD_INPUT,
      pdResult,
      quantInput: BASE_QUANT_INPUT,
      quantResult,
    });
    expect(pdPrompt).toContain('Mooncake');
    expect(pdPrompt).toContain(pdResult.goldenRatioLabel);

    const quantPrompt = buildPdQuantPoroPrompt('quant', {
      pdInput: BASE_PD_INPUT,
      pdResult,
      quantInput: BASE_QUANT_INPUT,
      quantResult,
    });
    expect(quantPrompt).toContain('Roofline');
    expect(quantPrompt).toContain('H800');
  });
});

describe('SystemsCalculator 3×2 (6-Tab) Deep Links, DOM Interactions & AST Safety Guards', () => {
  it('renders /calculators?tab=pd-disagg and /calculators?tab=quant cleanly via SSR', () => {
    const htmlPd = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/calculators?tab=pd-disagg'] },
        React.createElement(ToastProvider, null, React.createElement(SystemsCalculator)),
      ),
    );
    expect(htmlPd).toContain('data-calc-tab="pd-disagg"');
    expect(htmlPd).toContain('data-calc-tab="quant"');
    expect(htmlPd).toContain('data-calc-panel="pd-disagg"');
    expect(htmlPd).toContain('data-pd-disagg-svg="1"');
    expect(htmlPd).toContain('DeepSeek MLA');

    const htmlQuant = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/calculators?tab=quant'] },
        React.createElement(ToastProvider, null, React.createElement(SystemsCalculator)),
      ),
    );
    expect(htmlQuant).toContain('data-calc-panel="quant"');
    expect(htmlQuant).toContain('data-quant-roofline-svg="1"');
    expect(htmlQuant).toContain('data-quant-table="1"');
    expect(htmlQuant).toContain('BitNet-1.58');
  });

  it('supports interactive 6-tab switching, PD & Quant controls, and poro-ask events', async () => {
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

    // Symmetric 3x2 = 6 tabs
    const tabs = container.querySelectorAll('[role="tab"]');
    expect(tabs.length).toBe(6);

    // Switch to Tab 5 (PD Disaggregation)
    const pdTab = container.querySelector('[data-calc-tab="pd-disagg"]') as HTMLButtonElement;
    await act(async () => {
      pdTab.click();
    });
    expect(container.querySelector('[data-calc-panel="pd-disagg"]')).not.toBeNull();
    const initialKvText = container.querySelector('[data-pd-kv-transfer="1"]')?.textContent;

    // Switch model from MLA (DeepSeek-V4.1) to Hybrid-GQA (Gemma-4-31B) -> KV volume jumps dramatically
    const wideGqaBtn = container.querySelector('[data-pd-model="gemma4-31b"]') as HTMLButtonElement;
    await act(async () => {
      wideGqaBtn.click();
    });
    const mhaKvText = container.querySelector('[data-pd-kv-transfer="1"]')?.textContent;
    expect(mhaKvText).not.toBe(initialKvText);

    // Trigger poro-ask on PD tab
    const pdPoroBtn = container.querySelector('[data-pd-poro-ask="1"]') as HTMLButtonElement;
    await act(async () => {
      pdPoroBtn.click();
    });
    expect(poroSpy).toHaveBeenCalledTimes(1);
    expect(poroSpy.mock.calls[0][0].question).toContain('PD 分离');

    // Switch to Tab 6 (Quantization Pareto)
    const quantTab = container.querySelector('[data-calc-tab="quant"]') as HTMLButtonElement;
    await act(async () => {
      quantTab.click();
    });
    expect(container.querySelector('[data-calc-panel="quant"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-quant-row]').length).toBe(7);

    // Switch GPU to A100 -> recommendation switches away from FP8
    const a100Btn = container.querySelector('[data-quant-gpu="a100-80g"]') as HTMLButtonElement;
    await act(async () => {
      a100Btn.click();
    });
    const recAttr = container
      .querySelector('[data-quant-recommended]')
      ?.getAttribute('data-quant-recommended');
    expect(recAttr).not.toBe('fp8-e4m3');

    // Trigger poro-ask on Quant tab
    const quantPoroBtn = container.querySelector('[data-quant-poro-ask="1"]') as HTMLButtonElement;
    await act(async () => {
      quantPoroBtn.click();
    });
    expect(poroSpy).toHaveBeenCalledTimes(2);
    expect(poroSpy.mock.calls[1][0].question).toContain('Roofline');

    window.removeEventListener('poro-ask', handler);
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('passes AST guards: zero native alert() calls and zero Hooks after early return (React #310)', () => {
    const filesToCheck = [
      path.resolve(__dirname, '../pages/SystemsCalculator.tsx'),
      path.resolve(__dirname, '../utils/pdAndQuantSim.ts'),
    ];

    const alertViolations: string[] = [];
    for (const filePath of filesToCheck) {
      const source = fs.readFileSync(filePath, 'utf8');
      const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, kind);

      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
          const expr = node.expression;
          if (ts.isIdentifier(expr) && expr.text === 'alert') {
            alertViolations.push(`${path.basename(filePath)}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
          }
          if (
            ts.isPropertyAccessExpression(expr) &&
            expr.name.text === 'alert' &&
            ts.isIdentifier(expr.expression) &&
            ['window', 'globalThis', 'self'].includes(expr.expression.text)
          ) {
            alertViolations.push(`${path.basename(filePath)}:${sf.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    expect(alertViolations).toEqual([]);

    // React #310 top-level Hook order check on SystemsCalculator
    const calcPath = path.resolve(__dirname, '../pages/SystemsCalculator.tsx');
    const calcSource = fs.readFileSync(calcPath, 'utf8');
    const calcSf = ts.createSourceFile(calcPath, calcSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let foundComponent = false;
    const hookViolations: string[] = [];

    const checkBody = (block: ts.Block) => {
      let seenReturn = false;
      for (const stmt of block.statements) {
        if (ts.isReturnStatement(stmt)) {
          seenReturn = true;
          continue;
        }
        if (seenReturn) {
          const scanHooks = (n: ts.Node) => {
            if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && /^use[A-Z]/.test(n.expression.text)) {
              hookViolations.push(n.expression.text);
            }
            ts.forEachChild(n, scanHooks);
          };
          scanHooks(stmt);
        }
      }
    };

    const findComp = (node: ts.Node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === 'SystemsCalculator' &&
        node.initializer &&
        ts.isArrowFunction(node.initializer) &&
        ts.isBlock(node.initializer.body)
      ) {
        foundComponent = true;
        checkBody(node.initializer.body);
      }
      ts.forEachChild(node, findComp);
    };
    findComp(calcSf);

    expect(foundComponent).toBe(true);
    expect(hookViolations).toEqual([]);
  });
});
