import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(() => false),
      }),
    });
  }
});

vi.mock('../api/config', async () => {
  const { FALLBACK_BENCHMARK_MODELS } = await import('../utils/hardwareMatcher');
  return {
    API_BASE_URL: '',
    default: {
      get: vi.fn((url: string) => {
        if (url.includes('/benchmarks/matrix')) {
          return Promise.resolve({
            data: {
              summary: {
                total_models: FALLBACK_BENCHMARK_MODELS.length,
                open_models: FALLBACK_BENCHMARK_MODELS.filter((m) => m.license_type === 'open').length,
                closed_models: FALLBACK_BENCHMARK_MODELS.filter((m) => m.license_type === 'closed').length,
                families_count: 9,
                site_total_articles: 57,
                site_total_hotspots: 1044,
                linked_articles_count: 14,
                linked_hotspots_count: 86,
                top_overall_model: 'Claude Opus 5.6',
                top_open_model: 'DeepSeek-V4 Pro',
              },
              models: FALLBACK_BENCHMARK_MODELS,
              family_coverage: [],
              generated_at: '2026-12-19T00:00:00Z',
            },
          });
        }
        if (url.includes('/stats/knowledge-graph')) {
          return Promise.resolve({
            data: {
              nodes: [
                {
                  id: 'domain:AI模型',
                  kind: 'domain',
                  title: 'AI模型',
                  url: '/hotspots?category=AI%E6%A8%A1%E5%9E%8B',
                  domain: 'AI模型',
                  color: '#0ea5e9',
                  weight: 5,
                },
                {
                  id: 'article:1',
                  kind: 'article',
                  title: 'DeepSeek MLA 低秩注意力',
                  url: '/articles/1',
                  domain: 'AI模型',
                  color: '#0ea5e9',
                  weight: 2.5,
                },
              ],
              edges: [
                {
                  source: 'article:1',
                  target: 'domain:AI模型',
                  kind: 'belongs_domain',
                  weight: 1,
                },
              ],
              domains: [
                {
                  key: 'AI模型',
                  label: 'AI模型',
                  color: '#0ea5e9',
                  description: '基础模型与推理优化',
                },
              ],
              curriculum_tracks: [],
              meta: {
                total_nodes: 2,
                total_edges: 1,
                counts: { domain: 1, article: 1 },
                curriculum_total_planned: 56,
                curriculum_total_published: 56,
                generated_at: '2026-12-19T00:00:00Z',
              },
            },
          });
        }
        if (url.includes('/stats/observatory')) {
          return Promise.resolve({
            data: {
              sag2: {
                available: true,
                engine: {
                  paper: 'arXiv:2610.22588v2',
                  architecture: 'Agentic-SAG2',
                  index_backend: 'SQLite FTS5',
                  isolation: 'read-only',
                },
                journal_mode: 'DELETE',
                documents_count: 1300,
                passages_count: 8500,
                vocabulary_size: 42000,
                fts_indexed: true,
                overall_coverage_pct: 99.4,
                domains: [],
                last_indexed_at: '2026-12-19T00:00:00Z',
              },
              content_engine: {
                version: 'v3',
                scored_total: 1200,
                avg_review_score: 90.2,
                pass_rate_85_pct: 98.5,
                score_histogram: [],
                daily_7d: [],
                avg_daily_output_7d: 48,
                avg_score_7d: 91.1,
                category_distribution: [],
                topic_tag_distribution: [],
                curriculum_progress: {
                  total_published: 56,
                  total_planned: 56,
                  overall_pct: 100,
                  tracks: [],
                },
              },
              ecosystem: {
                counts: {
                  articles: 57,
                  hotspots: 1264,
                  prompts: 37,
                  forum_threads: 12,
                  comments: 42,
                  total_assets: 1370,
                },
                protocols: [],
              },
              generated_at: '2026-12-19T00:00:00Z',
            },
          });
        }
        return Promise.resolve({ data: {} });
      }),
    },
  };
});

import { ThemeProvider } from '../contexts/ThemeContext';
import { ToastProvider } from '../components/Toast';
import BenchmarkArena from '../pages/BenchmarkArena';
import KnowledgeConstellation, { exportConstellationSnapshotCanvas } from '../pages/KnowledgeConstellation';
import Observatory, { detectCacheStatus } from '../pages/Observatory';
import {
  FALLBACK_BENCHMARK_MODELS,
  ParetoXAxis,
  ParetoYAxis,
  computeParetoFrontier,
  resolveScatterLabelLayout,
  scatterLabelBoxesOverlap,
} from '../utils/hardwareMatcher';

const CHART_BOUNDS = {
  plotLeft: 62,
  plotRight: 692,
  plotTop: 28,
  plotBottom: 368,
};

function mapPlotCoords(
  frontier: ReturnType<typeof computeParetoFrontier>,
) {
  const rawMinX = Math.max(0.01, frontier.xMin * 0.78);
  const rawMaxX = Math.max(rawMinX * 1.5, frontier.xMax * 1.24);
  const logMinX = Math.log10(rawMinX);
  const logMaxX = Math.log10(rawMaxX);
  const loY = Math.max(0, Math.floor((frontier.yMin - 2.5) / 5) * 5);
  const hiY = Math.max(loY + 5, Math.min(100, Math.ceil((frontier.yMax + 2.5) / 5) * 5));
  const plotW = CHART_BOUNDS.plotRight - CHART_BOUNDS.plotLeft;
  const plotH = CHART_BOUNDS.plotBottom - CHART_BOUNDS.plotTop;

  return frontier.points.map((pt) => {
    const cx =
      CHART_BOUNDS.plotLeft +
      ((Math.log10(Math.max(rawMinX, Math.min(rawMaxX, pt.x))) - logMinX) /
        Math.max(1e-6, logMaxX - logMinX)) *
        plotW;
    const cy =
      CHART_BOUNDS.plotTop +
      (1 - (Math.max(loY, Math.min(hiY, pt.y)) - loY) / Math.max(1e-6, hiY - loY)) * plotH;
    return {
      id: pt.model.id,
      label: pt.model.name.replace(/\s*\([^)]*\)$/, ''),
      cx,
      cy,
      radius: pt.isFrontier ? 6.8 : 5.4,
      isFrontier: pt.isFrontier,
    };
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Wave 9: /benchmarks scatter label collision resolution (#125)', () => {
  const xAxes: ParetoXAxis[] = ['cost', 'vram_fp8', 'active_params'];
  const yAxes: ParetoYAxis[] = ['overall', 'coding', 'math_reasoning', 'agent_tooling'];

  it('produces zero overlapping label boxes across all 12 X/Y axis combinations', () => {
    for (const xAxis of xAxes) {
      for (const yAxis of yAxes) {
        const frontier = computeParetoFrontier(FALLBACK_BENCHMARK_MODELS, xAxis, yAxis);
        const inputs = mapPlotCoords(frontier);
        const placements = resolveScatterLabelLayout(inputs, CHART_BOUNDS);

        // Every frontier point must receive a label
        for (const fp of frontier.frontierPoints) {
          expect(
            placements.some((p) => p.id === fp.model.id),
            `Frontier model ${fp.model.id} missing label on (${xAxis}, ${yAxis})`,
          ).toBe(true);
        }

        // Strict zero pairwise overlap between all rendered labels
        for (let i = 0; i < placements.length; i += 1) {
          const a = placements[i];
          expect(a.box.left).toBeGreaterThanOrEqual(CHART_BOUNDS.plotLeft);
          expect(a.box.right).toBeLessThanOrEqual(CHART_BOUNDS.plotRight);
          expect(a.box.top).toBeGreaterThanOrEqual(CHART_BOUNDS.plotTop);
          expect(a.box.bottom).toBeLessThanOrEqual(CHART_BOUNDS.plotBottom);

          for (let j = i + 1; j < placements.length; j += 1) {
            const b = placements[j];
            expect(
              scatterLabelBoxesOverlap(a.box, b.box),
              `Overlap on (${xAxis}, ${yAxis}) between ${a.id} and ${b.id}`,
            ).toBe(false);
          }
        }
      }
    }
  });

  it('separates closely clustered frontier models (Qwen4-35B-A3B and Gemma-4-26B-A4B) on (cost, overall) with clean non-overlapping boxes', () => {
    const frontier = computeParetoFrontier(FALLBACK_BENCHMARK_MODELS, 'cost', 'overall');
    const placements = resolveScatterLabelLayout(mapPlotCoords(frontier), CHART_BOUNDS);
    const qwen35b = placements.find((p) => p.id === 'qwen4-35b-a3b');
    const gemma26b = placements.find((p) => p.id === 'gemma-4-26b-a4b');

    expect(qwen35b).toBeDefined();
    expect(gemma26b).toBeDefined();
    expect(scatterLabelBoxesOverlap(qwen35b!.box, gemma26b!.box)).toBe(false);
    expect(qwen35b!.needsLeader || gemma26b!.needsLeader).toBe(true);
  });

  it('handles 5 identical stacked frontier points without any text overlap', () => {
    const stacked = Array.from({ length: 5 }, (_, idx) => ({
      id: `stacked-${idx}`,
      label: `Model-Cluster-${idx}`,
      cx: 180,
      cy: 220,
      radius: 6.8,
      isFrontier: true,
    }));
    const placements = resolveScatterLabelLayout(stacked, CHART_BOUNDS);
    expect(placements).toHaveLength(5);
    for (let i = 0; i < placements.length; i += 1) {
      for (let j = i + 1; j < placements.length; j += 1) {
        expect(scatterLabelBoxesOverlap(placements[i].box, placements[j].box)).toBe(false);
      }
    }
  });

  it('renders BenchmarkArena with dedicated label and leader layers', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(ToastProvider, null, React.createElement(BenchmarkArena)),
      ),
    );
    expect(html).toContain('data-pareto-labels="1"');
    expect(html).toContain('data-pareto-leaders="1"');
    expect(html).toContain('data-pareto-label="qwen4-35b-a3b"');
    expect(html).toContain('data-pareto-label="deepseek-v4-1-flash"');
  });
});

describe('Wave 9: /constellation PNG snapshot export & quick nav pills', () => {
  it('composes an upscaled HD snapshot canvas with title and site watermark', () => {
    const fillTextCalls: string[] = [];
    const drawImageCalls: number[] = [];
    const mockCtx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'top',
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      drawImage: vi.fn((_img: unknown, _x: number, _y: number, w: number, h: number) => {
        drawImageCalls.push(w, h);
      }),
      beginPath: vi.fn(),
      rect: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
      fillText: vi.fn((text: string) => {
        fillTextCalls.push(text);
      }),
    };

    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const el = origCreateElement(tag);
      if (tag === 'canvas') {
        vi.spyOn(el as HTMLCanvasElement, 'getContext').mockReturnValue(
          mockCtx as unknown as CanvasRenderingContext2D,
        );
      }
      return el;
    });

    const src = origCreateElement('canvas');
    src.width = 1000;
    src.height = 600;

    const out = exportConstellationSnapshotCanvas(src, {
      title: 'DevLog · 神经知识星图',
      domainLabel: '全部 5 大星系',
      visibleCount: 120,
      isDark: true,
      dateLabel: '2026-12-19',
    });

    expect(out.width).toBe(2000);
    expect(out.height).toBe(1200);
    expect(drawImageCalls).toEqual([2000, 1200]);
    expect(fillTextCalls.some((t) => t.includes('DevLog'))).toBe(true);
    expect(fillTextCalls.some((t) => t.includes('120 个知识节点'))).toBe(true);
    expect(fillTextCalls.some((t) => t.includes('blog.qianxi7988.me/constellation'))).toBe(true);
  });

  it('renders /collections and /roadmaps quick pills and PNG export button on /constellation', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(ToastProvider, null, React.createElement(KnowledgeConstellation)),
        ),
      ),
    );
    expect(html).toContain('href="/collections"');
    expect(html).toContain('专著书架');
    expect(html).toContain('href="/roadmaps"');
    expect(html).toContain('通关路线图');
    expect(html).toContain('data-export-constellation-png="1"');
    expect(html).toContain('导出高清星系快照 (.png)');
  });
});

describe('Wave 9: /observatory live terminal-to-origin FTS5 latency probe', () => {
  it('detects cache status cleanly from Cloudflare, x-cache, age, and browser transferSize', () => {
    expect(detectCacheStatus(new Headers({ 'cf-cache-status': 'HIT' }))).toBe('HIT');
    expect(detectCacheStatus(new Headers({ 'cf-cache-status': 'MISS' }))).toBe('MISS');
    expect(detectCacheStatus(new Headers({ 'cf-cache-status': 'REVALIDATED' }))).toBe('REVALIDATED');
    expect(detectCacheStatus(new Headers({ 'x-cache': 'HIT from edge' }))).toBe('HIT');
    expect(detectCacheStatus(new Headers({ age: '24' }))).toBe('HIT');
    expect(detectCacheStatus(new Headers({}), 0)).toBe('HIT');
    expect(detectCacheStatus(new Headers({ 'cf-cache-status': 'DYNAMIC' }))).toBe('BYPASS');
  });

  it('runs sequential /api/v1/health and /api/v1/search?q=Muon probes on click and displays RTT/took_ms/HIT', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL) => {
        const url = String(input);
        calls.push(url);
        if (url.includes('/api/v1/health')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok' }), {
              status: 200,
              headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
            }),
          );
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              query: 'Muon',
              engine: 'sag2_fts5',
              took_ms: 1.42,
              articles: [{ id: 1 }, { id: 2 }],
              hotspots: [{ id: 10 }, { id: 11 }],
              prompts: [],
              threads: [],
            }),
            {
              status: 200,
              headers: {
                'content-type': 'application/json',
                'cf-cache-status': 'HIT',
              },
            },
          ),
        );
      }),
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(ToastProvider, null, React.createElement(Observatory)),
        ),
      );
    });

    const probeBtn = container.querySelector('[data-observatory-probe="1"]') as HTMLButtonElement | null;
    expect(probeBtn).not.toBeNull();
    expect(probeBtn?.textContent).toContain('实测检索延迟');

    await act(async () => {
      probeBtn!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(calls).toEqual(['/api/v1/health', '/api/v1/search?q=Muon']);
    const panel = container.querySelector('[data-observatory-probe-panel="1"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('1.42 ms');
    expect(panel?.textContent).toContain('sag2_fts5');
    expect(panel?.textContent).toContain('命中 4 条结果');
    expect(container.querySelector('[data-observatory-cache-status="HIT"]')?.textContent).toBe('HIT');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
