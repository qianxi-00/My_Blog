import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock('../api/config', async () => {
  const { FALLBACK_BENCHMARK_MODELS } = await import('../utils/hardwareMatcher');
  return {
    default: {
      get: vi.fn((url: string) => {
        if (url.includes('/benchmarks/matrix')) {
          return Promise.resolve({
            data: {
              summary: {
                total_models: FALLBACK_BENCHMARK_MODELS.length,
                open_models: FALLBACK_BENCHMARK_MODELS.filter((m) => m.license_type === 'open').length,
                closed_models: FALLBACK_BENCHMARK_MODELS.filter((m) => m.license_type === 'closed').length,
                families_count: 14,
                site_total_articles: 57,
                site_total_hotspots: 1266,
                linked_articles_count: 14,
                linked_hotspots_count: 86,
                top_overall_model: 'Claude Opus 5.6',
                top_open_model: 'DeepSeek-V4 Pro',
              },
              models: FALLBACK_BENCHMARK_MODELS,
              family_coverage: [],
              generated_at: '2026-12-22T00:00:00Z',
            },
          });
        }
        return Promise.resolve({ data: {} });
      }),
    },
  };
});

import { ToastProvider } from '../components/Toast';
import BenchmarkArena from '../pages/BenchmarkArena';
import {
  DEFAULT_DUEL_MODEL_IDS,
  DUEL_MAX_MODELS,
  DUEL_MIN_MODELS,
  FALLBACK_BENCHMARK_MODELS,
  RADAR_DIMENSIONS,
  buildDuelPoroPrompt,
  computeModelRadarProfile,
  computeRadarVertices,
  getPromptCacheReadMultiplier,
  simulateMonthlyApiBills,
} from '../utils/hardwareMatcher';

describe('Wave 13: 6D Radar Duel engine', () => {
  it('computes bounded [0, 100] 6D radar profiles for all 36 models with physically sound ordering', () => {
    expect(FALLBACK_BENCHMARK_MODELS).toHaveLength(36);
    expect(RADAR_DIMENSIONS).toHaveLength(6);

    const profiles = FALLBACK_BENCHMARK_MODELS.map((m) => computeModelRadarProfile(m));
    for (const p of profiles) {
      expect(p.averageScore).toBeGreaterThan(0);
      expect(p.averageScore).toBeLessThanOrEqual(100);
      for (const dim of RADAR_DIMENSIONS) {
        const val = p.dimensions[dim.key];
        expect(Number.isFinite(val)).toBe(true);
        expect(val).toBeGreaterThanOrEqual(0);
        expect(val).toBeLessThanOrEqual(100);
      }
    }

    const byId = (id: string) => profiles.find((p) => p.model.id === id)!;
    const ds = byId('deepseek-v4-1-flash');
    const qwen27 = byId('qwen3-8-27b');
    const gemmaE4b = byId('gemma-4-e4b');
    const sonnet = byId('claude-sonnet-5-6');
    const opus = byId('claude-opus-5-6');
    const geminiHydro = byId('gemini-4-hydrogen');

    // KV efficiency strictly reflects MLA > GQA > MHA
    expect(ds.dimensions.kv_memory_efficiency).toBeGreaterThan(qwen27.dimensions.kv_memory_efficiency);
    expect(qwen27.dimensions.kv_memory_efficiency).toBeGreaterThan(gemmaE4b.dimensions.kv_memory_efficiency);
    expect(ds.kvSavingsVsMhaPct).toBeGreaterThan(93);

    // Open deployability strictly ranks open weights above closed APIs, and small single-GPU above 671B cluster
    expect(gemmaE4b.dimensions.open_deployability).toBeGreaterThan(ds.dimensions.open_deployability);
    expect(ds.dimensions.open_deployability).toBeGreaterThan(sonnet.dimensions.open_deployability);

    // Long-context cost efficiency rewards huge context + cheap pricing
    expect(geminiHydro.dimensions.context_cost_efficiency).toBeGreaterThan(
      opus.dimensions.context_cost_efficiency,
    );
    expect(ds.dimensions.context_cost_efficiency).toBeGreaterThan(
      sonnet.dimensions.context_cost_efficiency,
    );
  });

  it('computes exact 6-vertex SVG radar polygon geometry and multi-model Poro prompt', () => {
    const vertices = computeRadarVertices([100, 50, 0, 100, 50, 100], 200, 150, 100);
    expect(vertices).toHaveLength(6);
    // Vertex 0 is 12-o'clock top tip at radius 100
    expect(vertices[0].x).toBeCloseTo(200, 2);
    expect(vertices[0].y).toBeCloseTo(50, 2);
    // Vertex 2 with value 0 collapses to center
    expect(vertices[2].x).toBeCloseTo(200, 2);
    expect(vertices[2].y).toBeCloseTo(150, 2);
    // Vertex 3 is 6-o'clock bottom tip at radius 100
    expect(vertices[3].x).toBeCloseTo(200, 2);
    expect(vertices[3].y).toBeCloseTo(250, 2);

    const prompt = buildDuelPoroPrompt(
      DEFAULT_DUEL_MODEL_IDS.map((id) =>
        computeModelRadarProfile(FALLBACK_BENCHMARK_MODELS.find((m) => m.id === id)!),
      ),
    );
    expect(prompt).toContain('DeepSeek-V4.1 Flash');
    expect(prompt).toContain('Qwen4-35B-A3B');
    expect(prompt).toContain('Claude Sonnet 5.6');
  });
});

describe('Wave 13: Monthly API Bill & Prompt Cache Simulator engine', () => {
  it('ranks all 36 models accurately and verifies exact Prompt Cache arithmetic', () => {
    // 10,000 req/day * 30 days = 300,000 req/month
    // Input: 300,000 * 10,000 = 3,000M tokens; Output: 300,000 * 1,000 = 300M tokens
    const sim80 = simulateMonthlyApiBills(
      FALLBACK_BENCHMARK_MODELS,
      {
        dailyRequests: 10000,
        avgInputTokens: 10000,
        cacheHitRatioPct: 80,
        avgOutputTokens: 1000,
        daysPerMonth: 30,
      },
      'claude-sonnet-5-6',
    );

    expect(sim80.rankedBills).toHaveLength(36);
    for (let i = 0; i < sim80.rankedBills.length; i += 1) {
      expect(sim80.rankedBills[i].rank).toBe(i + 1);
      if (i > 0) {
        expect(sim80.rankedBills[i].monthlyTotalUsd).toBeGreaterThanOrEqual(
          sim80.rankedBills[i - 1].monthlyTotalUsd,
        );
      }
    }

    // Claude Sonnet 5.6: input $3/M (cached $0.30/M = 0.1x), output $15/M
    // Uncached input: 3000 * 0.2 * 3 = 1800; Cached input: 3000 * 0.8 * 0.30 = 720 -> input 2520
    // Output: 300 * 15 = 4500 -> Total = 7020; No-cache total = 3000*3 + 4500 = 13500 -> Saved = 6480
    expect(getPromptCacheReadMultiplier({ family: 'claude' })).toBe(0.1);
    expect(sim80.baselineBill.model.id).toBe('claude-sonnet-5-6');
    expect(sim80.baselineBill.inputCostUsd).toBeCloseTo(2520, 2);
    expect(sim80.baselineBill.outputCostUsd).toBeCloseTo(4500, 2);
    expect(sim80.baselineBill.monthlyTotalUsd).toBeCloseTo(7020, 2);
    expect(sim80.baselineBill.noCacheMonthlyTotalUsd).toBeCloseTo(13500, 2);
    expect(sim80.baselineBill.cacheSavedUsd).toBeCloseTo(6480, 2);

    // DeepSeek-V4.1 Flash: input $0.28/M (cached $0.028/M = 0.1x), output $1.10/M
    // Uncached: 3000*0.2*0.28 = 168; Cached: 3000*0.8*0.028 = 67.2 -> input 235.2; Output: 330 -> total 565.2
    const dsBill = sim80.rankedBills.find((b) => b.model.id === 'deepseek-v4-1-flash')!;
    expect(dsBill.monthlyTotalUsd).toBeCloseTo(565.2, 2);
    expect(dsBill.savingsVsBaselineUsd).toBeCloseTo(7020 - 565.2, 2);
    expect(dsBill.savingsVsBaselinePct).toBeGreaterThan(90);

    // Best value high-tier recommendation dynamically scales with top score (overall >= max(60, max*0.85))
    expect(sim80.highTierThreshold).toBeGreaterThanOrEqual(60);
    expect(sim80.bestValueHighTierBill.model.scores.overall).toBeGreaterThanOrEqual(
      sim80.highTierThreshold,
    );
    expect(sim80.bestValueHighTierBill.savingsVsBaselineUsd).toBeGreaterThan(6000);
  });

  it('enforces monotonic Prompt Cache savings (0% -> 50% -> 90%) and clamps out-of-range inputs', () => {
    const base = { dailyRequests: 2000, avgInputTokens: 8000, avgOutputTokens: 1000 };
    const sim0 = simulateMonthlyApiBills(FALLBACK_BENCHMARK_MODELS, { ...base, cacheHitRatioPct: 0 });
    const sim50 = simulateMonthlyApiBills(FALLBACK_BENCHMARK_MODELS, { ...base, cacheHitRatioPct: 50 });
    const sim90 = simulateMonthlyApiBills(FALLBACK_BENCHMARK_MODELS, { ...base, cacheHitRatioPct: 90 });
    const simOver = simulateMonthlyApiBills(FALLBACK_BENCHMARK_MODELS, { ...base, cacheHitRatioPct: 140 });

    // Clamped to 90%
    expect(simOver.workload.cacheHitRatioPct).toBe(90);
    expect(simOver.baselineBill.monthlyTotalUsd).toBe(sim90.baselineBill.monthlyTotalUsd);

    for (const m of FALLBACK_BENCHMARK_MODELS) {
      const b0 = sim0.rankedBills.find((b) => b.model.id === m.id)!;
      const b50 = sim50.rankedBills.find((b) => b.model.id === m.id)!;
      const b90 = sim90.rankedBills.find((b) => b.model.id === m.id)!;

      expect(b0.cacheSavedUsd).toBe(0);
      expect(b0.monthlyTotalUsd).toBe(b0.noCacheMonthlyTotalUsd);
      expect(b50.monthlyTotalUsd).toBeLessThan(b0.monthlyTotalUsd);
      expect(b90.monthlyTotalUsd).toBeLessThan(b50.monthlyTotalUsd);
      expect(b90.cacheSavedUsd).toBeGreaterThan(b50.cacheSavedUsd);
    }
  });
});

describe('Wave 13: BenchmarkArena 6D Radar Duel & Monthly API Bill UI integration', () => {
  it('renders 6D radar duel SVG, side-by-side spec table, and all 36 API bill rows statically', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/benchmarks'] },
        React.createElement(ToastProvider, null, React.createElement(BenchmarkArena)),
      ),
    );

    expect(html).toContain('data-radar-duel="1"');
    expect(html).toContain('data-radar-duel-svg="1"');
    expect(html).toContain('data-duel-spec-table="1"');
    expect(html).toContain('data-radar-polygon="deepseek-v4-1-flash"');
    expect(html).toContain('data-radar-polygon="qwen4-35b-a3b"');
    expect(html).toContain('data-radar-polygon="claude-sonnet-5-6"');

    expect(html).toContain('data-api-bill-simulator="1"');
    expect(html).toContain('data-api-bill-ranking="1"');
    // All 36 models rendered in the bill ranking table
    for (const m of FALLBACK_BENCHMARK_MODELS) {
      expect(html).toContain(`data-bill-row="${m.id}"`);
    }
    // Existing Wave 7 / Wave 9 sections remain intact
    expect(html).toContain('data-pareto-svg="1"');
    expect(html).toContain('data-pareto-labels="1"');
    expect(html).toContain('data-hardware-matcher="1"');
  });

  it('enforces 2~4 model duel selection bounds, updates bills on Prompt Cache toggle & dispatches poro-ask', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    let askedQuestion = '';
    const onPoroAsk = (ev: Event) => {
      askedQuestion = (ev as CustomEvent<{ question: string }>).detail?.question || '';
    };
    window.addEventListener('poro-ask', onPoroAsk);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/benchmarks'] },
          React.createElement(ToastProvider, null, React.createElement(BenchmarkArena)),
        ),
      );
    });

    // Initially 3 default polygons
    expect(host.querySelectorAll('[data-radar-polygon]').length).toBe(3);

    // Check 4th model (gpt-6-3-astra) via spec table checkbox -> 4 polygons
    const astraCheck = host.querySelector('[data-duel-checkbox="gpt-6-3-astra"]') as HTMLInputElement | null;
    expect(astraCheck).not.toBeNull();
    await act(async () => {
      astraCheck!.click();
    });
    expect(host.querySelectorAll('[data-radar-polygon]').length).toBe(DUEL_MAX_MODELS);
    expect(host.querySelector('[data-radar-polygon="gpt-6-3-astra"]')).not.toBeNull();

    // Attempt to check 5th model (gemini-4-neon) -> stays capped at 4
    const gemCheck = host.querySelector('[data-duel-checkbox="gemini-4-neon"]') as HTMLInputElement | null;
    expect(gemCheck).not.toBeNull();
    await act(async () => {
      gemCheck!.click();
    });
    expect(host.querySelectorAll('[data-radar-polygon]').length).toBe(DUEL_MAX_MODELS);

    // Remove down to 2 models, then verify min-2 guard blocks removing below 2
    for (const id of ['gpt-6-3-astra', 'claude-sonnet-5-6']) {
      const rmBtn = host.querySelector(`[data-duel-remove="${id}"]`) as HTMLButtonElement | null;
      expect(rmBtn).not.toBeNull();
      await act(async () => {
        rmBtn!.click();
      });
    }
    expect(host.querySelectorAll('[data-radar-polygon]').length).toBe(DUEL_MIN_MODELS);

    const rmLastAttempt = host.querySelector('[data-duel-remove="deepseek-v4-1-flash"]') as HTMLButtonElement | null;
    await act(async () => {
      rmLastAttempt!.click();
    });
    expect(host.querySelectorAll('[data-radar-polygon]').length).toBe(DUEL_MIN_MODELS);

    // Apply single-GPU quartet preset -> 4 polygons
    const presetBtn = host.querySelector('[data-duel-preset="single-gpu-quartet"]') as HTMLButtonElement | null;
    expect(presetBtn).not.toBeNull();
    await act(async () => {
      presetBtn!.click();
    });
    expect(host.querySelectorAll('[data-radar-polygon]').length).toBe(4);
    expect(host.querySelector('[data-radar-polygon="qwen4-35b-a3b"]')).not.toBeNull();

    // Prompt Cache quick buttons: 0% vs 90% strictly reduces baseline monthly total
    const parseUsd = (txt: string | null | undefined) =>
      Number((txt || '').replace(/[^0-9.]/g, ''));

    const cache0Btn = host.querySelector('[data-cache-quick="0"]') as HTMLButtonElement | null;
    const cache90Btn = host.querySelector('[data-cache-quick="90"]') as HTMLButtonElement | null;
    expect(cache0Btn).not.toBeNull();
    expect(cache90Btn).not.toBeNull();

    await act(async () => {
      cache0Btn!.click();
    });
    expect(host.querySelector('[data-cache-hit-display="1"]')?.textContent).toBe('0%');
    const billAt0 = parseUsd(host.querySelector('[data-bill-baseline-total="1"]')?.textContent);

    await act(async () => {
      cache90Btn!.click();
    });
    expect(host.querySelector('[data-cache-hit-display="1"]')?.textContent).toBe('90%');
    const billAt90 = parseUsd(host.querySelector('[data-bill-baseline-total="1"]')?.textContent);

    expect(billAt0).toBeGreaterThan(0);
    expect(billAt90).toBeLessThan(billAt0);

    // Click duel Poro button -> dispatches CustomEvent with active duel models
    const duelPoroBtn = host.querySelector('[data-duel-poro-ask="1"]') as HTMLButtonElement | null;
    expect(duelPoroBtn).not.toBeNull();
    await act(async () => {
      duelPoroBtn!.click();
    });
    expect(askedQuestion).toContain('Qwen4-35B-A3B');
    expect(askedQuestion).toContain('Gemma-4-26B-A4B');

    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
