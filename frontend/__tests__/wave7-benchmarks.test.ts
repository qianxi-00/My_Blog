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
                families_count: 14,
                site_total_articles: 57,
                site_total_hotspots: 1266,
                linked_articles_count: 14,
                linked_hotspots_count: 86,
                top_overall_model: 'Claude Opus 5.6',
                top_open_model: 'DeepSeek-V4 Pro',
              },
              models: enriched,
              family_coverage: [],
              generated_at: '2026-12-22T00:00:00Z',
              sync_meta: {
                sources_active: ['aihot', 'openrouter-models', 'artificial-analysis'],
                synced_at: '2026-12-22T02:30:00Z',
                aihot_updated_at: '2026-12-22T02:00:00Z',
                aa_index_version: '5.1',
                aa_enabled: true,
                auto_admitted_count: 2,
                live_snapshot_loaded: true,
              },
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
  it('contains all 36 curated 2026-12 models (14 frontier / 12 open-large / 10 small-edge) and all 11 hardware profiles', () => {
    expect(FALLBACK_BENCHMARK_MODELS).toHaveLength(36);
    expect(FALLBACK_BENCHMARK_MODELS.filter((m) => m.model_tier === 'frontier')).toHaveLength(14);
    expect(FALLBACK_BENCHMARK_MODELS.filter((m) => m.model_tier === 'open-large')).toHaveLength(12);
    expect(FALLBACK_BENCHMARK_MODELS.filter((m) => m.model_tier === 'small-edge')).toHaveLength(10);
    expect(HARDWARE_PROFILES).toHaveLength(11);

    const hwIds = HARDWARE_PROFILES.map((h) => h.id);
    expect(hwIds).toContain('rtx-4090-24g');
    expect(hwIds).toContain('rtx-5090-32g');
    expect(hwIds).toContain('dual-4090-48g');
    expect(hwIds).toContain('dual-5090-64g');
    expect(hwIds).toContain('mac-m4-max-128g');
    expect(hwIds).toContain('mac-m4-ultra-192g');
    expect(hwIds).toContain('a800-h800-80g');
    expect(hwIds).toContain('h200-141g');
    expect(hwIds).toContain('node-8xh800-640g');
    expect(hwIds).toContain('node-8xh200-1128g');
    expect(hwIds).toContain('node-8xb200-1536g');
  });

  it('computes strictly non-dominated Pareto optimal frontier across cost, FP8 VRAM, and active params', () => {
    const costFrontier = computeParetoFrontier(FALLBACK_BENCHMARK_MODELS, 'cost', 'overall');
    expect(costFrontier.points.length).toBe(FALLBACK_BENCHMARK_MODELS.length);
    expect(costFrontier.excludedCount).toBe(0);
    expect(costFrontier.frontierPoints.length).toBeGreaterThanOrEqual(5);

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

    // DeepSeek-V4.1 Flash and Claude Opus 5.6 must sit on the cost vs overall Pareto frontier
    expect(costFrontier.frontierPoints.some((p) => p.model.id === 'deepseek-v4-1-flash')).toBe(true);
    expect(costFrontier.frontierPoints.some((p) => p.model.id === 'claude-opus-5-6')).toBe(true);

    // Switching X to vram_fp8 excludes all 14 closed frontier models cleanly
    const vramFrontier = computeParetoFrontier(FALLBACK_BENCHMARK_MODELS, 'vram_fp8', 'coding');
    expect(vramFrontier.excludedCount).toBe(14);
    expect(vramFrontier.points.every((p) => p.model.license_type === 'open')).toBe(true);
    expect(vramFrontier.frontierPoints.length).toBeGreaterThanOrEqual(3);
  });

  it('accurately models MHA vs GQA vs DeepSeek MLA KV-Cache compression advantage', () => {
    const deepseek = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'deepseek-v4-1-flash')!;
    const qwen27 = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'qwen3-8-27b')!;
    const gemmaE4b = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'gemma-4-e4b')!;

    const mlaKv = computeKvBytesPerToken(deepseek, 1.0, 32768);
    const gqaKv = computeKvBytesPerToken(qwen27, 1.0, 32768);
    const mhaKv = computeKvBytesPerToken(gemmaE4b, 1.0, 32768);

    // MLA saves > 93% KV-Cache vs equivalent MHA
    const mlaSavings = (1 - mlaKv.actualBytes / mlaKv.mhaBytes) * 100;
    expect(mlaSavings).toBeGreaterThan(93);

    // GQA 8/64 saves 87.5% vs equivalent MHA
    const gqaSavings = (1 - gqaKv.actualBytes / gqaKv.mhaBytes) * 100;
    expect(gqaSavings).toBeCloseTo(87.5, 1);

    // Pure MHA on gemma-4-e4b has 0% savings
    expect(gemmaE4b.attention_type).toBe('MHA');
    expect(mhaKv.actualBytes).toBe(mhaKv.mhaBytes);
  });

  it('produces physically sound smooth / tight / oom verdicts and /lab URLs across hardware tiers', () => {
    const gemmaE4b = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'gemma-4-e4b')!;
    const qwen27 = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'qwen3-8-27b')!;
    const deepseekV4 = FALLBACK_BENCHMARK_MODELS.find((m) => m.id === 'deepseek-v4-1-flash')!;

    const rtx4090 = getHardwareById('rtx-4090-24g');
    const dual5090 = getHardwareById('dual-5090-64g');
    const node8xH800 = getHardwareById('node-8xh800-640g');
    const node8xB200 = getHardwareById('node-8xb200-1536g');

    // Gemma-4-E4B INT4 on RTX 4090 24GB -> smooth & fast
    const evSmall = evaluateModelOnHardware(gemmaE4b, rtx4090, 'INT4_AWQ', 32, 1);
    expect(evSmall.verdict).toBe('smooth');
    expect(evSmall.estimatedToks).toBeGreaterThan(50);

    // DeepSeek-V4.1 Flash 671B on single RTX 4090 -> OOM
    const evOom = evaluateModelOnHardware(deepseekV4, rtx4090, 'INT4_AWQ', 32, 1);
    expect(evOom.verdict).toBe('oom');
    expect(evOom.recommendedFix).toBeTruthy();

    // Qwen3.8-27B FP8 on Dual 5090 64GB -> smooth with high GQA KV savings
    const evDual = evaluateModelOnHardware(qwen27, dual5090, 'FP8', 32, 1);
    expect(evDual.verdict).toBe('smooth');
    expect(evDual.kvSavingsVsMhaPct).toBeGreaterThan(80);

    // DeepSeek-V4.1 Flash INT4 on 8xH800 640GB -> smooth with high MoE decode speed
    const evCluster = evaluateModelOnHardware(deepseekV4, node8xH800, 'INT4_AWQ', 32, 1);
    expect(evCluster.verdict).toBe('smooth');
    expect(evCluster.estimatedToks).toBeGreaterThan(80);
    expect(evCluster.kvSavingsVsMhaPct).toBeGreaterThan(93);

    // DeepSeek-V4.1 Flash FP8 on 8xB200 1536GB -> smooth & ultra-fast
    const evB200 = evaluateModelOnHardware(deepseekV4, node8xB200, 'FP8', 128, 1);
    expect(evB200.verdict).toBe('smooth');
    expect(evB200.estimatedToks).toBeGreaterThan(evCluster.estimatedToks);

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
  it('renders native SVG Pareto frontier scatter chart, sync banner, tier pills and hardware matcher statically', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/benchmarks'] },
        React.createElement(ToastProvider, null, React.createElement(BenchmarkArena)),
      ),
    );
    expect(html).toContain('模型帕累托前沿');
    expect(html).toContain('data-sync-status-banner="1"');
    expect(html).toContain('data-tier-filter="frontier"');
    expect(html).toContain('data-tier-filter="open-large"');
    expect(html).toContain('data-tier-filter="small-edge"');
    expect(html).toContain('data-pareto-svg="1"');
    expect(html).toContain('data-pareto-frontier-line="1"');
    expect(html).toContain('data-hardware-matcher="1"');
    expect(html).toContain('RTX 4090 24GB');
    expect(html).toContain('8×H800 640GB 节点');
    expect(html).toContain('8×B200 1536GB NVL');
    expect(html).toContain('/lab?preset=llm-memory-roofline');
  });

  it('sets usePageMeta title, hydrates live sync banner & site links, filters tiers/axes/hardware & dispatches poro-ask', async () => {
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
          { initialEntries: ['/benchmarks?model=deepseek-v4-1-flash&hw=rtx-4090-24g&quant=INT4_AWQ'] },
          React.createElement(ToastProvider, null, React.createElement(BenchmarkArena)),
        ),
      );
    });

    expect(document.title).toBe('模型帕累托榜与硬件匹配 · DevLog');
    // Live sync banner hydrated from mocked /api/v1/benchmarks/matrix sync_meta
    const banner = host.querySelector('[data-sync-status-banner="1"]');
    expect(banner?.textContent).toContain('AIHOT 实测榜');
    expect(banner?.textContent).toContain('Artificial Analysis v5.1');
    expect(banner?.textContent).toContain('OpenRouter');
    expect(banner?.textContent).toContain('+2 新星自动入榜');

    // Live site article & hotspot links hydrated from mocked /api/v1/benchmarks/matrix
    expect(host.innerHTML).toContain('DeepSeek MLA 低秩注意力与显存压缩工程手算');
    expect(host.innerHTML).toContain('/articles/142');
    expect(host.innerHTML).toContain('/hotspots/1364');

    // Tier filter pill filters scatter points cleanly
    const smallEdgeBtn = host.querySelector('[data-tier-filter="small-edge"]') as HTMLButtonElement | null;
    expect(smallEdgeBtn).not.toBeNull();
    await act(async () => {
      smallEdgeBtn!.click();
    });
    expect(host.querySelector('[data-pareto-point="qwen4-35b-a3b"]')).not.toBeNull();
    expect(host.querySelector('[data-pareto-point="claude-opus-5-6"]')).toBeNull();

    const allTierBtn = host.querySelector('[data-tier-filter="all"]') as HTMLButtonElement | null;
    await act(async () => {
      allTierBtn!.click();
    });

    // Switch X axis to FP8 VRAM -> SVG updates and excludes closed models
    const vramBtn = host.querySelector('[data-x-axis-btn="vram_fp8"]') as HTMLButtonElement | null;
    expect(vramBtn).not.toBeNull();
    await act(async () => {
      vramBtn!.click();
    });
    expect(host.querySelector('[data-pareto-point="claude-opus-5-6"]')).toBeNull();
    expect(host.querySelector('[data-pareto-point="deepseek-v4-1-flash"]')).not.toBeNull();

    // Switch hardware from RTX 4090 24GB (DeepSeek OOM) to 8xH800 640GB (DeepSeek smooth)
    const dsCardBefore = host.querySelector('[data-matcher-card="deepseek-v4-1-flash"]');
    expect(dsCardBefore?.getAttribute('data-verdict')).toBe('oom');

    const clusterBtn = host.querySelector('[data-hardware-btn="node-8xh800-640g"]') as HTMLButtonElement | null;
    expect(clusterBtn).not.toBeNull();
    await act(async () => {
      clusterBtn!.click();
    });
    const dsCardAfter = host.querySelector('[data-matcher-card="deepseek-v4-1-flash"]');
    expect(dsCardAfter?.getAttribute('data-verdict')).toBe('smooth');

    // Click poro-ask button -> dispatches CustomEvent with model & hardware details
    const poroBtn = host.querySelector('[data-benchmark-poro-ask="1"]') as HTMLButtonElement | null;
    expect(poroBtn).not.toBeNull();
    await act(async () => {
      poroBtn!.click();
    });
    expect(askedQuestion).toContain('DeepSeek-V4.1 Flash');
    expect(askedQuestion).toContain('8×H800 640GB 节点');

    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
