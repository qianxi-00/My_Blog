import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../api/config', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: {} })),
  },
}));

import { ToastProvider } from '../components/Toast';
import TechCompare from '../pages/TechCompare';
import TechRadar, { resolveRadarBlipComparePreset } from '../pages/TechRadar';
import {
  ALL_COMPARE_PRESETS,
  COMPARE_PRESETS,
  RADAR_AXES,
  WAVE11_EXTRA_PRESETS,
  buildPoroVerdictPrompt,
  exportPresetToMarkdown,
  getComparePreset,
  isComparePresetId,
} from '../utils/comparePresets';
import { RADAR_BLIPS } from '../utils/radarData';

describe('Wave 11 symmetric 2x4 (8) compare presets', () => {
  it('keeps COMPARE_PRESETS at 6 for Wave 5 compatibility and exposes 8 unique presets via ALL_COMPARE_PRESETS', () => {
    expect(COMPARE_PRESETS).toHaveLength(6);
    expect(WAVE11_EXTRA_PRESETS).toHaveLength(2);
    expect(ALL_COMPARE_PRESETS).toHaveLength(8);
    expect(new Set(ALL_COMPARE_PRESETS.map((p) => p.id)).size).toBe(8);

    for (const preset of ALL_COMPARE_PRESETS) {
      expect(isComparePresetId(preset.id)).toBe(true);
      expect(preset.contenders.length).toBeGreaterThanOrEqual(3);
      expect(preset.contenders.length).toBeLessThanOrEqual(4);
      expect(preset.dimensions.length).toBeGreaterThanOrEqual(5);

      for (const contender of preset.contenders) {
        for (const axis of RADAR_AXES) {
          const score = contender.radar[axis.key];
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(100);
        }
      }

      for (const dim of preset.dimensions) {
        for (const contender of preset.contenders) {
          expect((dim.values[contender.id] || '').trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('defines preset #7 low-precision-quant with 4 contenders and /inspector link', () => {
    const preset = getComparePreset('low-precision-quant');
    expect(preset.id).toBe('low-precision-quant');
    expect(preset.contenders).toHaveLength(4);
    expect(preset.contenders.map((c) => c.id)).toEqual([
      'bf16',
      'fp8-block',
      'int4-awq',
      'kv-quant',
    ]);
    expect(preset.ctaLink?.to).toBe('/inspector');

    const md = exportPresetToMarkdown(preset);
    expect(md).toContain('大模型低精度训练与推理量化对决');
    expect(md).toContain('FP8');
    expect(md).toContain('AWQ/GPTQ');
    expect(md).toContain('/compare?preset=low-precision-quant');

    const prompt = buildPoroVerdictPrompt('preset', { preset });
    expect(prompt).toContain('BF16');
    expect(prompt).toContain('KV-Cache');
  });

  it('defines preset #8 agent-security-harness with 3 contenders and /about link', () => {
    const preset = getComparePreset('agent-security-harness');
    expect(preset.id).toBe('agent-security-harness');
    expect(preset.contenders).toHaveLength(3);
    expect(preset.contenders.map((c) => c.id)).toEqual([
      'raw-fc',
      'langgraph-harness',
      'mcp-ro-sandbox',
    ]);
    expect(preset.ctaLink?.to).toBe('/about');

    const md = exportPresetToMarkdown(preset);
    expect(md).toContain('生产级 AI Agent 工具安全与编排架构对决');
    expect(md).toContain('LangGraph');
    expect(md).toContain('MCP');
    expect(md).toContain('/compare?preset=agent-security-harness');

    const prompt = buildPoroVerdictPrompt('preset', { preset });
    expect(prompt).toContain('Function Calling');
    expect(prompt).toContain('DevLog');
  });
});

describe('TechCompare 2x4 grid & CTA rendering', () => {
  it('renders 2x4 preset grid with all 8 cards and low-precision-quant details', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/compare?preset=low-precision-quant'] },
        React.createElement(ToastProvider, null, React.createElement(TechCompare)),
      ),
    );

    expect(html).toContain('8 大巅峰路线对决');
    expect(html).toContain('data-compare-preset-grid="2x4"');
    expect(html).toContain('07');
    expect(html).toContain('08');
    expect(html).toContain('大模型低精度训练与推理量化对决');
    expect(html).toContain('BF16 全精度基线');
    expect(html).toContain('INT4 (AWQ/GPTQ 激活感知权重量化)');
    expect(html).toContain('KV-Cache FP8/INT4 动态量化');
    expect(html).toContain('href="/inspector"');
    expect(html).toContain('data-compare-radar="1"');
  });

  it('renders agent-security-harness preset with /about blueprint link', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/compare?preset=agent-security-harness'] },
        React.createElement(ToastProvider, null, React.createElement(TechCompare)),
      ),
    );

    expect(html).toContain('生产级 AI Agent 工具安全与编排架构对决');
    expect(html).toContain('裸 LLM Function Calling');
    expect(html).toContain('LangGraph 有状态图编排 Harness');
    expect(html).toContain('MCP 协议 + 四层物理只读容器沙箱');
    expect(html).toContain('href="/about"');
  });
});

describe('TechRadar deep links to Wave 11 compare presets', () => {
  it('maps quantization and agent sandbox blips accurately while preserving existing mappings', () => {
    const byId = Object.fromEntries(RADAR_BLIPS.map((b) => [b.id, b]));
    expect(resolveRadarBlipComparePreset(byId['fp8-mixed-precision'])).toBe('low-precision-quant');
    expect(resolveRadarBlipComparePreset(byId['kv-cache-quant-prefix'])).toBe('low-precision-quant');
    expect(resolveRadarBlipComparePreset(byId['edge-npu-gguf'])).toBe('low-precision-quant');
    expect(resolveRadarBlipComparePreset(byId['mcp-tool-protocol'])).toBe('agent-security-harness');
    expect(resolveRadarBlipComparePreset(byId['structured-agent-harness'])).toBe(
      'agent-security-harness',
    );
    expect(resolveRadarBlipComparePreset(byId['computer-use-gui-agent'])).toBe(
      'agent-security-harness',
    );
    expect(resolveRadarBlipComparePreset(byId['unconstrained-multi-agent-chat'])).toBe(
      'agent-security-harness',
    );
    expect(resolveRadarBlipComparePreset(byId['muon-optimizer'])).toBe('optimizers');
    expect(resolveRadarBlipComparePreset(byId['gqa-mla'])).toBe('attention-kv');
  });

  it('renders /compare?preset=low-precision-quant link on fp8-mixed-precision verdict card', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/radar?blip=fp8-mixed-precision'] },
        React.createElement(ToastProvider, null, React.createElement(TechRadar)),
      ),
    );
    expect(html).toContain('href="/compare?preset=low-precision-quant"');
    expect(html).toContain('data-radar-compare-link="1"');
  });

  it('renders /compare?preset=agent-security-harness link on mcp-tool-protocol and structured-agent-harness verdict cards', () => {
    for (const blipId of ['mcp-tool-protocol', 'structured-agent-harness']) {
      const html = renderToStaticMarkup(
        React.createElement(
          MemoryRouter,
          { initialEntries: [`/radar?blip=${blipId}`] },
          React.createElement(ToastProvider, null, React.createElement(TechRadar)),
        ),
      );
      expect(html).toContain('href="/compare?preset=agent-security-harness"');
    }
  });
});
