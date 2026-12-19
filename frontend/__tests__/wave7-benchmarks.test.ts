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
  const enriched = FALLBACK_BENCHMARK_MODELS.map((m) =>
    m.family === 'deepseek'
      ? {
          ...m,
          evidence: {
            family: 'deepseek',
            article_count: 2,
            hotspot_count: 8,
            total_docs: 10,
            avg_review_score: 93.5,
            top_articles: [
              {
                id: 142,
                title: 'DeepSeek MLA 低秩注意力与显存压缩工程手算',
                url: '/articles/142',
                category: 'AI基础设施',
                view_count: 3120,
              },
            ],
            top_hotspots: [
              {
                id: 1364,
                title: 'DeepSeek-V4.1 与 FlashMLA 推理内核深度精读',
                url: '/hotspots/1364',
                category: 'AI模型',
                series_title: '大模型架构与高吞吐推理',
                review_score: 95,
                heat_score: 98,
              },
            ],
          },
        }
      : m,
  );
  return {
    default: {
      get: vi.fn((url: string) => {
        if (url.includes('/benchmarks/matrix')) {
          return Promise.resolve({
            data: {
              summary: {
                total_models: enriched.length,
                open_models: enriched.filter((m) => m.license_type === 'open').length,
                closed_models: enriched.filter((m) => m.license_type === 'closed').length,
                families_count: 9,
                site_total_articles: 57,
                site_total_hotspots: 1044,
                linked_articles_count: 14,
                linked_hotspots_count: 86,
                top_overall_model: 'Claude Opus 4.1',
                top_open_model: 'DeepSeek-V4.1',
              },
              models: enriched,
              family_coverage: [],
              generated_at: '2026-12-19T00:00:00Z',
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
  FALLBACK_BENCHMARK_MODELS,
  HARDWARE_PROFILES,
  buildLabSandboxUrl,
  computeKvBytesPerToken,
  computeParetoFrontier,
  evaluateModelOnHardware,
  getHardwareById,
} from '../utils/hardwareMatcher';
import { isLabPresetId } from '../utils/labPresets';

describe('hardwareMatcher Pareto frontier & VRAM/KV-Cache/tok-s physics engine', () => {
  it('contains 18~24 flagship 2026 models and all 7 required hardware profiles', () => {
    expect(FALLBACK_BENCHMARK_MODELS.length).toBeGreaterThanOrEqual(18);
    expect(FALLBACK_BENCHMARK_MODELS.length).toBeLessThanOrEqual(24);
    expect(HARDWARE_PROFILES).toHaveLength(7);

    const hwIds = HARDWARE_PROFILES.map((h) => h.id);
    expect(hwIds).toContain('rtx-4090-24g');
    expect(hwIds).toContain('rtx-5090-32g');
    expect(hwIds).toContain('dual-4090-48g');
    expect(hwIds).toContain('mac-m4-max-128g');
    expect(hwIds).toContain('mac-m4-ultra-192g');
    expect(hwIds).toContain('a800-h800-80g');
    expect(hwIds).toContain('node-8xh800-640g');
  });

  it('computes strictly non-dominated Pareto optimal frontier across cost, FP8 VRAM, and active params', () => {
    const costFrontier = computeParetoFrontier(FALLBACK_BENCHMARK_MODELS, 'cost', 'overall');
    expect(costFrontier.points.length).toBe(FALLBACK_BENCHMARK_MODELS.length);
    expect(costFrontier.excludedCount).toBe(0);
    expect(costFrontier.frontierPoints.length).toBeGreaterThanOrEqual(4);

    // Frontier points must be strictly increasing in both X and Y
    for (let i = 1; i < costFrontier.frontierPoints.length; i += 1) {
      expect(costFrontier.frontierPoints[i].x).toBeGreaterThan(costFrontier.frontierPoints[i - 1].x);
      expect(costFrontier.frontierPoints[i].y).toBeGreaterThan(costFrontier.frontierPoints[i - 1].y);
    }

    // No dominated point may have both <= X and >= Y (strictly better in one) than any frontier point
    for (const fp of costFrontier.frontierPoints) {
      const dominated = costFrontier.points.some(
        (other) => other.model.id !== fp.model.id && other.x <= fp.x && other.y >= fp.y && (other.x < fp.x || other.y > fp.y),
      );
      expect(dominated).toBe(false);
    }

    // DeepSeek-V4.1 must sit on the cost vs overall Pareto frontier
    expect(costFrontier.frontierPoints.some((p) => p.model.id === 'deepseek-v4-1')).toBe(true);

    // Switching X to vram_fp8 excludes closed models cleanly
    const vramFrontier = computeParetoFrontier(FALLBACK_BENCHMARK_MODELS, 'vram_fp8', 'coding');
    expect(vramFrontier.excludedCount).toBeGreaterThanOrEqual(6);
    expect(vramFrontier.points.every((p) => p.model.license_type === 'open')).toBe(true);
    expect(vramFrontier.frontierPoints.length).toBeGreaterThanOrEqual(3);
  });

  it('accurately models MHA vs GQA vs DeepSeek MLA KV-Cache compression advantage', () => {
    const deepseek = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'deepseek-v4-1')!;
    const qwen32 = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'qwen3-8-32b')!;
    const phi14 = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'phi-4-14b')!;

    const mlaKv = computeKvBytesPerToken(deepseek, 1.0, 32768);
    const gqaKv = computeKvBytesPerToken(qwen32, 1.0, 32768);
    const mhaKv = computeKvBytesPerToken(phi14, 1.0, 32768);

    // MLA saves > 93% KV-Cache vs equivalent MHA
    const mlaSavings = (1 - mlaKv.actualBytes / mlaKv.mhaBytes) * 100;
    expect(mlaSavings).toBeGreaterThan(93);

    // GQA 8/64 saves 87.5% vs equivalent MHA
    const gqaSavings = (1 - gqaKv.actualBytes / gqaKv.mhaBytes) * 100;
    expect(gqaSavings).toBeCloseTo(87.5, 1);

    // Pure MHA has 0% savings
    expect(mhaKv.actualBytes).toBe(mhaKv.mhaBytes);
  });

  it('produces physically sound smooth / tight / oom verdicts and /lab URLs across hardware tiers', () => {
    const qwen8 = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'qwen3-8b')!;
    const qwen32 = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'qwen3-8-32b')!;
    const deepseekV4 = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'deepseek-v4-1')!;

    const rtx4090 = getHardwareById('rtx-4090-24g');
    const dual4090 = getHardwareById('dual-4090-48g');
    const node8xH800 = getHardwareById('node-8xh800-640g');

    // Qwen3-8B INT4 on RTX 4090 24GB -> smooth & fast
    const evSmall = evaluateModelOnHardware(qwen8, rtx4090, 'INT4_AWQ', 32, 1);
    expect(evSmall.verdict).toBe('smooth');
    expect(evSmall.estimatedToks).toBeGreaterThan(50);

    // DeepSeek-V4.1 671B on single RTX 4090 -> OOM
    const evOom = evaluateModelOnHardware(deepseekV4, rtx4090, 'INT4_AWQ', 32, 1);
    expect(evOom.verdict).toBe('oom');
    expect(evOom.recommendedFix).toBeTruthy();

    // Qwen3.8-32B FP8 on Dual 4090 48GB -> runnable (smooth or tight)
    const evDual = evaluateModelOnHardware(qwen32, dual4090, 'FP8', 32, 1);
    expect(evDual.verdict).not.toBe('oom');
    expect(evDual.kvSavingsVsMhaPct).toBeGreaterThan(80);

    // DeepSeek-V4.1 INT4 on 8xH800 640GB -> smooth with high MoE decode speed
    const evCluster = evaluateModelOnHardware(deepseekV4, node8xH800, 'INT4_AWQ', 32, 1);
    expect(evCluster.verdict).toBe('smooth');
    expect(evCluster.estimatedToks).toBeGreaterThan(80);
    expect(evCluster.kvSavingsVsMhaPct).toBeGreaterThan(93);

    // Deep-link URL points to valid /lab llm-memory-roofline preset
    const labUrl = buildLabSandboxUrl(deepseekV4, node8xH800, 'FP8', 128);
    const parsed = new URL(labUrl, 'https://blog.qianxi7988.me');
    expect(parsed.pathname).toBe('/lab');
    expect(isLabPresetId(parsed.searchParams.get('preset'))).toBe(true);
    expect(parsed.searchParams.get('preset')).toBe('llm-memory-roofline');
    expect(parsed.searchParams.get('ctx')).toBe('131072');
  });
});

describe('BenchmarkArena page rendering, interactivity & SEO meta', () => {
  it('renders native SVG Pareto frontier scatter chart and hardware matcher statically', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/benchmarks'] },
        React.createElement(ToastProvider, null, React.createElement(BenchmarkArena)),
      ),
    );
    expect(html).toContain('模型帕累托前沿');
    expect(html).toContain('data-pareto-svg="1"');
    expect(html).toContain('data-pareto-frontier-line="1"');
    expect(html).toContain('data-hardware-matcher="1"');
    expect(html).toContain('RTX 4090 24GB');
    expect(html).toContain('8×H800 640GB 节点');
    expect(html).toContain('/lab?preset=llm-memory-roofline');
  });

  it('sets usePageMeta title, hydrates live site links, switches axes/hardware & dispatches poro-ask', async () => {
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
          { initialEntries: ['/benchmarks?model=deepseek-v4-1&hw=rtx-4090-24g&quant=INT4_AWQ'] },
          React.createElement(ToastProvider, null, React.createElement(BenchmarkArena)),
        ),
      );
    });

    expect(document.title).toBe('模型帕累托榜与硬件匹配 · DevLog');
    // Live site article & hotspot links hydrated from mocked /api/v1/benchmarks/matrix
    expect(host.innerHTML).toContain('DeepSeek MLA 低秩注意力与显存压缩工程手算');
    expect(host.innerHTML).toContain('/articles/142');
    expect(host.innerHTML).toContain('/hotspots/1364');

    // Switch X axis to FP8 VRAM -> SVG updates and excludes closed models
    const vramBtn = host.querySelector('[data-x-axis-btn="vram_fp8"]') as HTMLButtonElement | null;
    expect(vramBtn).not.toBeNull();
    await act(async () => {
      vramBtn!.click();
    });
    expect(host.querySelector('[data-pareto-point="claude-opus-4-1"]')).toBeNull();
    expect(host.querySelector('[data-pareto-point="deepseek-v4-1"]')).not.toBeNull();

    // Switch hardware from RTX 4090 24GB (DeepSeek OOM) to 8xH800 640GB (DeepSeek smooth)
    const dsCardBefore = host.querySelector('[data-matcher-card="deepseek-v4-1"]');
    expect(dsCardBefore?.getAttribute('data-verdict')).toBe('oom');

    const clusterBtn = host.querySelector('[data-hardware-btn="node-8xh800-640g"]') as HTMLButtonElement | null;
    expect(clusterBtn).not.toBeNull();
    await act(async () => {
      clusterBtn!.click();
    });
    const dsCardAfter = host.querySelector('[data-matcher-card="deepseek-v4-1"]');
    expect(dsCardAfter?.getAttribute('data-verdict')).toBe('smooth');

    // Click poro-ask button -> dispatches CustomEvent with model & hardware details
    const poroBtn = host.querySelector('[data-benchmark-poro-ask="1"]') as HTMLButtonElement | null;
    expect(poroBtn).not.toBeNull();
    await act(async () => {
      poroBtn!.click();
    });
    expect(askedQuestion).toContain('DeepSeek-V4.1');
    expect(askedQuestion).toContain('8×H800 640GB 节点');

    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
