import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ToastProvider } from '../components/Toast';
import CodeLab from '../pages/CodeLab';
import {
  ALL_LAB_PRESETS,
  LAB_PRESETS,
  LAB_PRESETS_PRO,
  LORA_RANK_OPTIONS,
  buildCompositeLabExportSvg,
  expectedAcceptedTokens,
  formatLabMarkdownSummary,
  isLabPresetId,
  simulateAlignmentBoundary,
  simulateLoraSvdMemory,
  simulateSpeculativeDecoding,
  simulateTransformerNormFlow,
} from '../utils/labPresets';

describe('Wave 10 CodeLab Pro — 12-preset symmetric registry', () => {
  it('expands to 12 distinct presets while preserving legacy 8-item LAB_PRESETS compatibility', () => {
    expect(LAB_PRESETS).toHaveLength(8);
    expect(LAB_PRESETS_PRO).toHaveLength(4);
    expect(ALL_LAB_PRESETS).toHaveLength(12);

    const ids = new Set(ALL_LAB_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(12);

    for (const preset of ALL_LAB_PRESETS) {
      expect(isLabPresetId(preset.id)).toBe(true);
      expect(preset.relatedArticles.length).toBeGreaterThan(0);
      expect(preset.playgroundSnippet.trim().length).toBeGreaterThan(10);
    }
    expect(isLabPresetId('non-existent-preset')).toBe(false);
    expect(isLabPresetId(null)).toBe(false);
  });
});

describe('Wave 10 Lab Engines (#9 ~ #12)', () => {
  it('#9 Speculative Decoding matches exact closed-form E[tokens]=(1-α^(K+1))/(1-α) and break-even point', () => {
    const exact = expectedAcceptedTokens(0.8, 5);
    expect(exact).toBeCloseTo((1 - Math.pow(0.8, 6)) / (1 - 0.8), 8);
    expect(expectedAcceptedTokens(1.0, 5)).toBe(6);

    const fast = simulateSpeculativeDecoding({ gamma: 0.08, alpha: 0.8, lookaheadK: 5 });
    const slow = simulateSpeculativeDecoding({ gamma: 0.45, alpha: 0.35, lookaheadK: 8 });

    expect(fast.curveByK).toHaveLength(12);
    expect(fast.speedup).toBeCloseTo(exact / (5 * 0.08 + 1), 2);
    expect(fast.isProfitable).toBe(true);
    expect(fast.speedup).toBeGreaterThan(2.0);
    expect(fast.maxSpeedup).toBeGreaterThanOrEqual(fast.speedup);

    // 验证盈亏平衡接受率 α_be 处的加速比精确为 ~1.0x
    expect(fast.breakEvenAlpha).not.toBeNull();
    const beCheck = expectedAcceptedTokens(fast.breakEvenAlpha!, 5) / (5 * 0.08 + 1);
    expect(beCheck).toBeCloseTo(1.0, 2);

    // 高草稿耗时 + 低接受率必须触发负优化（< 1.0x）
    expect(slow.isProfitable).toBe(false);
    expect(slow.speedup).toBeLessThan(1.0);
  });

  it('#10 DPO vs IPO vs SimPO vs GRPO exhibits DPO over-optimization under deterministic preference & IPO/GRPO stability', () => {
    const det = simulateAlignmentBoundary({
      beta: 0.15,
      policyDeviation: 6.5,
      noiseRate: 0.0,
      simpoMargin: 1.0,
    });
    const noisy = simulateAlignmentBoundary({
      beta: 0.15,
      policyDeviation: 6.5,
      noiseRate: 0.25,
      simpoMargin: 1.0,
    });

    // IPO 理论不动点精确等于 (1 - 2η) / (2β)
    expect(det.ipoTargetMargin).toBeCloseTo(1 / (2 * 0.15), 2);
    expect(noisy.ipoTargetMargin).toBeCloseTo((1 - 0.5) / (2 * 0.15), 2);

    // 确定性偏好下 DPO 发生明显过优化回撤，且终态 KL 显著高于 IPO / GRPO
    expect(det.dpoOveroptDropPct).toBeGreaterThan(5);
    expect(det.dpoFinalKl).toBeGreaterThan(det.ipoFinalKl);
    expect(det.dpoFinalKl).toBeGreaterThan(det.grpoFinalKl);
    expect(det.grpoFinalGoldReward).toBeGreaterThan(det.dpoFinalGoldReward);

    // 超过 IPO 不动点后，IPO 梯度变为负值（二次正则拉回），而确定性 DPO 梯度始终 > 0
    const tail = det.marginCurve[det.marginCurve.length - 1];
    expect(tail.ipoGrad).toBeLessThan(0);
    expect(tail.dpoGrad).toBeGreaterThan(0);
  });

  it('#11 LoRA / DoRA / QLoRA singular value truncation and VRAM ranking hold monotonically across ranks', () => {
    const res16 = simulateLoraSvdMemory({
      rank: 16,
      alpha: 32,
      modelParamsB: 14,
      spectrumDecay: 1.05,
      adaptedModulesPerLayer: 7,
    });
    const resSteep = simulateLoraSvdMemory({
      rank: 8,
      alpha: 16,
      modelParamsB: 14,
      spectrumDecay: 1.5,
      adaptedModulesPerLayer: 7,
    });
    const resFlat = simulateLoraSvdMemory({
      rank: 8,
      alpha: 16,
      modelParamsB: 14,
      spectrumDecay: 0.55,
      adaptedModulesPerLayer: 7,
    });

    expect(res16.loraScaling).toBeCloseTo(2.0, 3);
    expect(res16.rsLoraScaling).toBeCloseTo(32 / Math.sqrt(16), 3);
    expect(res16.rankSweep).toHaveLength(LORA_RANK_OPTIONS.length);

    // 随 Rank 升高，保留能量与可训练参数严格单调递增
    for (let i = 1; i < res16.rankSweep.length; i += 1) {
      expect(res16.rankSweep[i].retainedEnergyPct).toBeGreaterThan(res16.rankSweep[i - 1].retainedEnergyPct);
      expect(res16.rankSweep[i].trainableParamsM).toBeGreaterThan(res16.rankSweep[i - 1].trainableParamsM);
    }

    // 显存排序：QLoRA < LoRA < DoRA < Full FT
    expect(res16.qloraVramGB).toBeLessThan(res16.loraVramGB);
    expect(res16.loraVramGB).toBeLessThan(res16.doraVramGB);
    expect(res16.doraVramGB).toBeLessThan(res16.fullFtVramGB);
    expect(res16.qloraVramSavedPct).toBeGreaterThan(75);

    // 谱衰减更陡时，小秩 r=8 即可捕获更高比例能量
    expect(resSteep.retainedEnergyPct).toBeGreaterThan(resFlat.retainedEnergyPct);
  });

  it('#12 Transformer Norm Flow shows Post-LN collapse at deep L while Pre-RMSNorm & DeepNorm stay stable', () => {
    const deep = simulateTransformerNormFlow({
      numLayers: 96,
      initScale: 1.0,
      sublayerGain: 1.0,
    });

    expect(deep.layers).toHaveLength(96);
    expect(deep.deepNormAlpha).toBeCloseTo(Math.pow(2 * 96, 0.25), 2);
    expect(deep.deepNormBeta).toBeCloseTo(Math.pow(8 * 96, -0.25), 2);

    // 百层深网中 Post-LN 第 1 层梯度发生严重消失，而 Pre-RMSNorm 与 DeepNorm 保持稳健
    expect(deep.postLnCollapsed).toBe(true);
    expect(deep.postLnBottomGrad).toBeLessThan(0.05);
    expect(deep.preRmsBottomGrad).toBeGreaterThan(0.9);
    expect(deep.deepNormBottomGrad).toBeGreaterThan(0.75);
    expect(deep.preRmsGradSpreadRatio).toBeLessThan(1.3);
    expect(deep.postLnGradSpreadRatio).toBeGreaterThan(20);

    // 深度缩放后的 Pre-RMSNorm 顶层前向激活方差显著低于未缩放的 Pre-LN
    expect(deep.preRmsTopActVar).toBeLessThan(deep.preLnTopActVar * 0.4);
  });
});

describe('Wave 10 Export Utilities & CodeLab 2.0 UI', () => {
  it('formats Markdown conclusion summary and builds XML-safe composite SVG watermark', () => {
    const snap = {
      presetId: 'speculative-decoding' as const,
      title: 'Speculative Decoding <Test & Demo>',
      badge: '投机推理',
      params: [
        { label: 'γ', value: '0.10' },
        { label: 'α', value: '0.75' },
        { label: 'K', value: '5' },
      ],
      metrics: [
        { label: '加速比', value: '2.20×' },
        { label: 'E[tokens]', value: '3.29' },
      ],
      takeaway: 'K=5 时加速比突破 2.20×，远超 1.0× 盈亏平衡线。',
    };

    const md = formatLabMarkdownSummary(snap, 'https://blog.qianxi7988.me/lab?preset=speculative-decoding');
    expect(md).toContain('### 🧪 DevLog Lab · Speculative Decoding <Test & Demo>');
    expect(md).toContain('- γ: `0.10`');
    expect(md).toContain('- **加速比**: `2.20×`');
    expect(md).toContain('https://blog.qianxi7988.me/lab?preset=speculative-decoding');

    const darkSvg = buildCompositeLabExportSvg('<path d="M0,0 L100,100" stroke="#0ea5e9"/>', { width: 520, height: 220 }, snap, true);
    expect(darkSvg.width).toBe(960);
    expect(darkSvg.height).toBeGreaterThan(300);
    expect(darkSvg.svgMarkup).toContain('&lt;Test &amp; Demo&gt;');
    expect(darkSvg.svgMarkup).toContain('PARAMS: γ=0.10');
    expect(darkSvg.svgMarkup).toContain('METRICS: 加速比: 2.20×');
    expect(darkSvg.svgMarkup).toContain('#0b1120');

    const lightSvg = buildCompositeLabExportSvg('<rect width="10" height="10"/>', { width: 520, height: 220 }, snap, false);
    expect(lightSvg.svgMarkup).toContain('#ffffff');
  });

  it('CodeLab renders 12-preset symmetric 4x3 matrix, PNG/Markdown export buttons, and all 4 new panels', () => {
    const renderPreset = (presetId: string) =>
      renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: [`/lab?preset=${presetId}`] },
          React.createElement(ToastProvider, null, React.createElement(CodeLab)),
        ),
      );

    const htmlSpec = renderPreset('speculative-decoding');
    expect(htmlSpec).toContain('data-lab-grid="12"');
    expect((htmlSpec.match(/data-lab-preset="/g) || []).length).toBe(12);
    expect(htmlSpec).toContain('data-lab-export-png="1"');
    expect(htmlSpec).toContain('data-lab-copy-md="1"');
    expect(htmlSpec).toContain('导出实验图表 PNG');
    expect(htmlSpec).toContain('复制当前实验结论摘要（Markdown）');
    expect(htmlSpec).toContain('Speculative Decoding 投机采样加速比推演器');
    expect(htmlSpec).toContain('data-lab-chart="1"');

    const htmlAlign = renderPreset('dpo-ipo-grpo');
    expect(htmlAlign).toContain('DPO vs IPO vs SimPO vs GRPO');
    expect(htmlAlign).toContain('data-lab-chart="1"');

    const htmlLora = renderPreset('lora-svd-memory');
    expect(htmlLora).toContain('LoRA / DoRA / QLoRA');
    expect(htmlLora).toContain('r = 128');
    expect(htmlLora).toContain('data-lab-chart="1"');

    const htmlNorm = renderPreset('transformer-norm-flow');
    expect(htmlNorm).toContain('Transformer 深层残差流稳定性');
    expect(htmlNorm).toContain('Pre-RMSNorm');
    expect(htmlNorm).toContain('data-lab-chart="1"');
  });
});
