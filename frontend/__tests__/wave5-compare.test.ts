import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock('../api/config', () => ({
  default: {
    get: vi.fn((url: string) => {
      if (url.includes('/compare/catalog')) {
        return Promise.resolve({
          data: {
            items: [
              {
                uid: 'a:142',
                kind: 'article',
                id: 142,
                title: 'DeepSeek MLA 低秩注意力深度拆解',
                summary: '手算 MLA 权重吸收与 KV-Cache 压缩。',
                url: '/articles/142',
                category: 'AI基础设施',
                tags: ['MLA', 'KV-Cache'],
                word_count: 6800,
                read_time_minutes: 14,
              },
              {
                uid: 'h:1364',
                kind: 'hotspot',
                id: 1364,
                title: 'FlashAttention-3 异步流水线解析',
                summary: '突破 Hopper 访存与计算瓶颈。',
                url: '/hotspots/1364',
                category: 'AI基础设施',
                tags: ['FlashAttention', 'KV-Cache'],
                review_score: 95,
                word_count: 5400,
                read_time_minutes: 11,
              },
            ],
            counts: { total: 2, article: 1, curriculum: 0, hotspot: 1 },
          },
        });
      }
      if (url.includes('/compare/matrix')) {
        return Promise.resolve({
          data: {
            items: [
              {
                uid: 'a:142',
                kind: 'article',
                id: 142,
                title: 'DeepSeek MLA 低秩注意力深度拆解',
                url: '/articles/142',
                category: 'AI基础设施',
                tags: ['MLA', 'KV-Cache'],
                summary: '手算 MLA 权重吸收与 KV-Cache 压缩。',
                key_conclusions: ['KV-Cache 压缩超 93%'],
                signals: {
                  has_math: true,
                  formula_count: 8,
                  code_block_count: 3,
                  code_languages: { python: 2, cuda: 1 },
                  mermaid_count: 2,
                  table_count: 2,
                  image_count: 1,
                  heading_count: 6,
                  outline_headings: ['低秩下投影', '权重吸收'],
                },
                metrics: {
                  char_count: 6800,
                  read_time_minutes: 14,
                  info_density_score: 88.5,
                  evidence_elements: 16,
                  review_score: null,
                  heat_score: null,
                  view_count: 1500,
                  like_count: 42,
                },
                radar: { depth: 89, math: 85, code: 72, visual: 78, evidence: 84 },
                references: [
                  {
                    title: 'DeepSeek-V2',
                    url: 'https://arxiv.org/abs/2405.04434',
                    domain: 'arxiv.org',
                    source_name: 'arXiv',
                  },
                ],
              },
            ],
            missing_ids: [],
            comparison: {
              shared_tags: ['KV-Cache'],
              unique_tags_by_uid: { 'a:142': ['MLA'] },
              all_tags: ['KV-Cache', 'MLA'],
              radar_scores_by_uid: {
                'a:142': { depth: 89, math: 85, code: 72, visual: 78, evidence: 84 },
              },
            },
            generated_at: '2026-12-19T00:00:00Z',
          },
        });
      }
      return Promise.resolve({ data: {} });
    }),
  },
}));

import { ToastProvider } from '../components/Toast';
import TechCompare from '../pages/TechCompare';
import {
  COMPARE_PRESETS,
  RADAR_AXES,
  buildPoroVerdictPrompt,
  computeRadarPolygonPoints,
  exportMatrixToMarkdown,
  exportPresetToMarkdown,
  getComparePreset,
  isComparePresetId,
  parseCompareIdsParam,
  pointsToSvgString,
  serializeCompareIdsParam,
} from '../utils/comparePresets';

describe('comparePresets 6 iconic 2026 architecture battles & pure helpers', () => {
  it('registers all 6 distinct presets with 3 contenders and valid 5-axis radar scores', () => {
    expect(COMPARE_PRESETS).toHaveLength(6);
    const ids = new Set(COMPARE_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(6);

    for (const preset of COMPARE_PRESETS) {
      expect(isComparePresetId(preset.id)).toBe(true);
      expect(preset.contenders).toHaveLength(3);
      expect(preset.dimensions.length).toBeGreaterThanOrEqual(5);
      for (const contender of preset.contenders) {
        for (const axis of RADAR_AXES) {
          const score = contender.radar[axis.key];
          expect(score).toBeGreaterThanOrEqual(0);
          expect(score).toBeLessThanOrEqual(100);
        }
      }
    }
    expect(isComparePresetId('unknown-preset')).toBe(false);
    expect(getComparePreset('unknown-preset').id).toBe(COMPARE_PRESETS[0].id);
  });

  it('computes deterministic finite SVG radar polygon coordinates', () => {
    const pts = computeRadarPolygonPoints([100, 80, 60, 40, 20], 160, 160, 100);
    expect(pts).toHaveLength(5);
    // First axis points straight up (-PI/2): (160, 60)
    expect(pts[0].x).toBeCloseTo(160, 1);
    expect(pts[0].y).toBeCloseTo(60, 1);
    for (const pt of pts) {
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
    }
    const svgStr = pointsToSvgString(pts);
    expect(svgStr.split(' ')).toHaveLength(5);
  });

  it('parses, deduplicates, validates, and caps URL ?ids= param to 4 items', () => {
    expect(parseCompareIdsParam('a:142, A:142, h:1364, invalid, a:0, h:10, a:20, h:30')).toEqual([
      'a:142',
      'h:1364',
      'h:10',
      'a:20',
    ]);
    expect(serializeCompareIdsParam(['a:142', 'h:1364', 'a:142'])).toBe('a:142,h:1364');
    expect(parseCompareIdsParam('')).toEqual([]);
  });

  it('exports clean GFM Markdown tables for both presets and article matrices', () => {
    const presetMd = exportPresetToMarkdown(getComparePreset('attention-kv'));
    expect(presetMd).toContain('# 注意力与 KV-Cache 压缩');
    expect(presetMd).toContain('DeepSeek MLA');
    expect(presetMd).toContain('| 能力维度 |');
    expect(presetMd).toContain('/compare?preset=attention-kv');

    const matrixMd = exportMatrixToMarkdown(
      [
        {
          uid: 'a:142',
          kind: 'article',
          id: 142,
          title: 'MLA 深度解析',
          url: '/articles/142',
          category: 'AI基础设施',
          tags: ['MLA', 'KV-Cache'],
          summary: '低秩联合压缩。',
          key_conclusions: ['压缩 93% KV-Cache'],
          signals: {
            has_math: true,
            formula_count: 5,
            code_block_count: 2,
            code_languages: { python: 2 },
            mermaid_count: 1,
            table_count: 2,
            image_count: 1,
            heading_count: 5,
            outline_headings: ['低秩投影'],
          },
          metrics: {
            char_count: 6200,
            read_time_minutes: 12,
            info_density_score: 86,
            evidence_elements: 11,
          },
          radar: { depth: 86, math: 82, code: 70, visual: 76, evidence: 80 },
          references: [
            {
              title: 'DeepSeek-V2',
              url: 'https://arxiv.org/abs/2405.04434',
              domain: 'arxiv.org',
              source_name: 'arXiv',
            },
          ],
        },
      ],
      {
        shared_tags: ['KV-Cache'],
        unique_tags_by_uid: { 'a:142': ['MLA'] },
        all_tags: ['KV-Cache', 'MLA'],
        radar_scores_by_uid: {
          'a:142': { depth: 86, math: 82, code: 70, visual: 76, evidence: 80 },
        },
      },
    );
    expect(matrixMd).toContain('# 站内文章横向 PK 矩阵');
    expect(matrixMd).toContain('python×2');
    expect(matrixMd).toContain('https://arxiv.org/abs/2405.04434');
  });

  it('builds structured poro-ask verdict prompts', () => {
    const prompt = buildPoroVerdictPrompt('preset', { preset: getComparePreset('optimizers') });
    expect(prompt).toContain('Muon');
    expect(prompt).toContain('AdamW');
    expect(prompt).toContain('SGD Momentum');
  });
});

describe('TechCompare page rendering & poro-ask interaction', () => {
  it('renders selected preset via URL ?preset=attention-kv with SVG radar and contenders', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/compare?preset=attention-kv'] },
        React.createElement(
          ToastProvider,
          null,
          React.createElement(TechCompare),
        ),
      ),
    );
    expect(html).toContain('AI 架构与论文横向对决引擎');
    expect(html).toContain('注意力与 KV-Cache 压缩');
    expect(html).toContain('DeepSeek MLA');
    expect(html).toContain('data-compare-radar="1"');
    expect(html).toContain('让小魄罗深度裁决选型边界');
  });

  it('dispatches poro-ask CustomEvent when clicking AI verdict button', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    let receivedQuestion = '';
    const onPoroAsk = (ev: Event) => {
      receivedQuestion = (ev as CustomEvent<{ question: string }>).detail?.question || '';
    };
    window.addEventListener('poro-ask', onPoroAsk);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/compare?preset=enterprise-retrieval'] },
          React.createElement(
            ToastProvider,
            null,
            React.createElement(TechCompare),
          ),
        ),
      );
    });

    const btn = host.querySelector('[data-poro-verdict="1"]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    await act(async () => {
      btn!.click();
    });

    expect(receivedQuestion).toContain('Agentic-SAG2');
    expect(receivedQuestion).toContain('GraphRAG');

    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('renders Free PK matrix mode when initialized with ?ids=a:142,h:1364', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/compare?ids=a:142,h:1364'] },
        React.createElement(
          ToastProvider,
          null,
          React.createElement(TechCompare),
        ),
      ),
    );
    expect(html).toContain('站内文章自由 PK 选台');
    expect(html).toContain('a:142');
    expect(html).toContain('h:1364');
  });
});
