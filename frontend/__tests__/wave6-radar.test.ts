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
      if (url.includes('/radar/overview')) {
        return Promise.resolve({
          data: {
            summary: {
              total_blips: 36,
              total_articles: 57,
              total_hotspots: 1264,
              recent_30d_total: 148,
              avg_review_score: 90.4,
              ring_counts: { adopt: 12, trial: 12, assess: 8, hold: 4 },
              quadrant_stats: {
                architecture: { doc_count: 320, article_count: 16, hotspot_count: 304, recent_30d: 40, blip_count: 9, avg_review_score: 91.0 },
                inference: { doc_count: 295, article_count: 14, hotspot_count: 281, recent_30d: 35, blip_count: 9, avg_review_score: 90.5 },
                alignment: { doc_count: 310, article_count: 12, hotspot_count: 298, recent_30d: 36, blip_count: 9, avg_review_score: 90.2 },
                agents: { doc_count: 396, article_count: 15, hotspot_count: 381, recent_30d: 37, blip_count: 9, avg_review_score: 89.9 },
              },
            },
            blips: {
              'gqa-mla': {
                id: 'gqa-mla',
                quadrant: 'architecture',
                ring: 'adopt',
                matched_article_count: 3,
                matched_hotspot_count: 18,
                total_evidence_count: 21,
                recent_30d_count: 5,
                prev_30d_count: 3,
                momentum_pct: 66.7,
                avg_review_score: 92.6,
                top_articles: [
                  {
                    id: 142,
                    title: 'DeepSeek MLA 低秩注意力工程拆解',
                    url: '/articles/142',
                    category: 'AI基础设施',
                    view_count: 1820,
                  },
                ],
                top_hotspots: [
                  {
                    id: 1364,
                    title: 'FlashMLA 与低秩 KV-Cache 协同优化',
                    url: '/hotspots/1364',
                    category: 'AI基础设施',
                    review_score: 94,
                  },
                ],
              },
              'muon-optimizer': {
                id: 'muon-optimizer',
                quadrant: 'architecture',
                ring: 'trial',
                matched_article_count: 2,
                matched_hotspot_count: 9,
                total_evidence_count: 11,
                recent_30d_count: 4,
                prev_30d_count: 2,
                momentum_pct: 100,
                avg_review_score: 91.5,
                top_articles: [
                  {
                    id: 141,
                    title: 'Muon 优化器与 Newton-Schulz 正交化实战',
                    url: '/articles/141',
                    category: 'AI模型',
                    view_count: 1250,
                  },
                ],
                top_hotspots: [],
              },
            },
            monthly_trends: [
              { month: '2026-10', total: 112, architecture: 28, inference: 24, alignment: 29, agents: 31, articles: 6, hotspots: 106, avg_review_score: 89.2 },
              { month: '2026-11', total: 138, architecture: 34, inference: 31, alignment: 33, agents: 40, articles: 8, hotspots: 130, avg_review_score: 90.1 },
              { month: '2026-12', total: 148, architecture: 39, inference: 35, alignment: 36, agents: 38, articles: 9, hotspots: 139, avg_review_score: 90.8 },
            ],
            milestone_links: {
              'opt-muon': [
                {
                  kind: 'article',
                  id: 141,
                  title: 'Muon 优化器与 Newton-Schulz 正交化实战',
                  url: '/articles/141',
                  badge: '原创',
                  review_score: null,
                },
              ],
              'rl-grpo': [
                {
                  kind: 'hotspot',
                  id: 1200,
                  title: 'DeepSeek-R1 与 GRPO 可验证奖励精读',
                  url: '/hotspots/1200',
                  badge: '专栏',
                  review_score: 94,
                },
              ],
            },
            top_tags: [{ name: 'MLA', count: 24 }],
            generated_at: '2026-12-19T00:00:00Z',
          },
        });
      }
      return Promise.resolve({ data: {} });
    }),
  },
}));

import { ToastProvider } from '../components/Toast';
import TechRadar from '../pages/TechRadar';
import {
  EVOLUTION_TRACKS,
  QUADRANT_MAP,
  RADAR_BLIPS,
  RADAR_QUADRANTS,
  RADAR_RINGS,
  RING_MAP,
  buildBlipPoroPrompt,
  computeBlipPositions,
  filterBlips,
  getQuadrantViewBox,
  mergeBlipsWithLive,
} from '../utils/radarData';

describe('radarData 36 blips, 5 evolution rivers & polar geometry', () => {
  it('defines 36 unique blips balanced across 4 quadrants (9 each) and 4 rings', () => {
    expect(RADAR_BLIPS).toHaveLength(36);
    expect(RADAR_QUADRANTS).toHaveLength(4);
    expect(RADAR_RINGS).toHaveLength(4);

    const ids = new Set(RADAR_BLIPS.map((b) => b.id));
    expect(ids.size).toBe(36);

    // Every quadrant has strictly 9 blips
    for (const q of RADAR_QUADRANTS) {
      const qCount = RADAR_BLIPS.filter((b) => b.quadrant === q.id).length;
      expect(qCount).toBe(9);
    }

    // Required benchmark blips from spec exist in proper rings (including 4 late-2026 blips)
    const byId = Object.fromEntries(RADAR_BLIPS.map((b) => [b.id, b]));
    expect(byId['flash-attention'].ring).toBe('adopt');
    expect(byId['gqa-mla'].ring).toBe('adopt');
    expect(byId['sparse-small-moe'].quadrant).toBe('architecture');
    expect(byId['sparse-small-moe'].ring).toBe('adopt');
    expect(byId['sparse-small-moe'].isNew).toBe(true);
    expect(byId['continuous-batching-chunked-prefill'].ring).toBe('adopt');
    expect(byId['nvfp4-microscaling'].quadrant).toBe('inference');
    expect(byId['nvfp4-microscaling'].ring).toBe('trial');
    expect(byId['nvfp4-microscaling'].isNew).toBe(true);
    expect(byId['grpo-rlvr'].ring).toBe('adopt');
    expect(byId['reasoning-effort-tiers'].quadrant).toBe('alignment');
    expect(byId['reasoning-effort-tiers'].ring).toBe('adopt');
    expect(byId['reasoning-effort-tiers'].isNew).toBe(true);
    expect(byId['autonomous-swe-agents'].quadrant).toBe('agents');
    expect(byId['autonomous-swe-agents'].ring).toBe('trial');
    expect(byId['autonomous-swe-agents'].isNew).toBe(true);
    expect(byId['sqlite-wal-fts5'].ring).toBe('adopt');
    expect(byId['muon-optimizer'].ring).toBe('trial');
    expect(byId['agentic-sag2'].ring).toBe('trial');
    expect(byId['fp8-mixed-precision'].ring).toBe('trial');
    expect(byId['vla-action-chunking'].ring).toBe('trial');
    expect(byId['test-time-lora'].ring).toBe('assess');
    expect(byId['diffusion-world-models'].ring).toBe('assess');
    expect(byId['critic-free-long-cot-rl'].ring).toBe('assess');
    expect(byId['dense-vector-db-bloat'].ring).toBe('hold');
    expect(byId['unconstrained-multi-agent-chat'].ring).toBe('hold');
    expect(byId['unpruned-prompt-stuffing'].ring).toBe('hold');
  });

  it('defines 5 paradigm evolution tracks with valid milestones', () => {
    expect(EVOLUTION_TRACKS).toHaveLength(5);
    const msIds = new Set<string>();
    for (const track of EVOLUTION_TRACKS) {
      expect(track.milestones.length).toBeGreaterThanOrEqual(4);
      for (const ms of track.milestones) {
        expect(msIds.has(ms.id)).toBe(false);
        msIds.add(ms.id);
      }
    }
  });

  it('places all 36 blips deterministically inside their quadrant & ring without overlapping', () => {
    const cx = 320;
    const cy = 320;
    const maxR = 264;
    const posA = computeBlipPositions(RADAR_BLIPS, cx, cy, maxR);
    const posB = computeBlipPositions(RADAR_BLIPS, cx, cy, maxR);

    expect(Object.keys(posA)).toHaveLength(36);
    expect(posA).toEqual(posB);

    for (const blip of RADAR_BLIPS) {
      const p = posA[blip.id];
      const q = QUADRANT_MAP[blip.quadrant];
      const r = RING_MAP[blip.ring];
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(p.radius).toBeGreaterThanOrEqual(r.innerRatio * maxR);
      expect(p.radius).toBeLessThanOrEqual(r.outerRatio * maxR);
      expect(p.angleDeg).toBeGreaterThanOrEqual(q.startDeg);
      expect(p.angleDeg).toBeLessThanOrEqual(q.endDeg);
    }

    // Verify no two blips overlap (min Euclidean distance >= 20px)
    const list = Object.values(posA);
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const dist = Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y);
        expect(dist).toBeGreaterThanOrEqual(20);
      }
    }
  });

  it('computes zoomed quadrant viewBox, filters blips & builds poro-ask prompt', () => {
    expect(getQuadrantViewBox('all', 640)).toBe('0 0 640 640');
    expect(getQuadrantViewBox('architecture', 640)).not.toBe('0 0 640 640');
    expect(getQuadrantViewBox('agents', 640)).not.toBe(getQuadrantViewBox('inference', 640));

    const muonHits = filterBlips(RADAR_BLIPS, { quadrant: 'all', ring: 'trial', query: 'Muon' });
    expect(muonHits.map((b) => b.id)).toEqual(['muon-optimizer']);

    const merged = mergeBlipsWithLive(RADAR_BLIPS, null);
    const prompt = buildBlipPoroPrompt(merged[0]);
    expect(prompt).toContain('FlashAttention-2/3');
    expect(prompt).toContain('ADOPT 主力采纳');
  });
});

describe('TechRadar page rendering, view switching & poro-ask integration', () => {
  it('renders View A polar SVG radar with verdict card and cross-links', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/radar?blip=muon-optimizer'] },
        React.createElement(ToastProvider, null, React.createElement(TechRadar)),
      ),
    );
    expect(html).toContain('2026 AI 技术雷达与范式演进编年史');
    expect(html).toContain('data-tech-radar-svg="1"');
    expect(html).toContain('data-verdict-card="1"');
    expect(html).toContain('Muon 正交化优化器');
    expect(html).toContain('/compare?preset=optimizers');
    expect(html).toContain('/lab?preset=muon-vs-adamw');
  });

  it('renders View B Paradigm Evolution River when initialized with ?view=river', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/radar?view=river&track=rl-alignment-river'] },
        React.createElement(ToastProvider, null, React.createElement(TechRadar)),
      ),
    );
    expect(html).toContain('data-evolution-river="1"');
    expect(html).toContain('强化学习与后训练对齐脉络');
    expect(html).toContain('GRPO / RLVR');
  });

  it('sets document.title, hydrates live API evidence, zooms quadrant & dispatches poro-ask', async () => {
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
          { initialEntries: ['/radar?blip=gqa-mla'] },
          React.createElement(ToastProvider, null, React.createElement(TechRadar)),
        ),
      );
    });

    expect(document.title).toBe('AI 技术雷达与演进史 · DevLog');
    // Live matched article from mocked /radar/overview should render inside verdict card
    expect(host.innerHTML).toContain('DeepSeek MLA 低秩注意力工程拆解');
    expect(host.innerHTML).toContain('data-radar-trend-chart="1"');

    // Focus architecture quadrant -> SVG viewBox zooms in
    const archBtn = host.querySelector('[data-quadrant-btn="architecture"]') as HTMLButtonElement | null;
    expect(archBtn).not.toBeNull();
    await act(async () => {
      archBtn!.click();
    });
    const svg = host.querySelector('[data-tech-radar-svg="1"]');
    expect(svg?.getAttribute('viewBox')).not.toBe('0 0 640 640');

    // Click poro-ask button -> dispatches CustomEvent with blip details
    const poroBtn = host.querySelector('[data-radar-poro-ask="1"]') as HTMLButtonElement | null;
    expect(poroBtn).not.toBeNull();
    await act(async () => {
      poroBtn!.click();
    });
    expect(askedQuestion).toContain('GQA / DeepSeek MLA');
    expect(askedQuestion).toContain('ADOPT 主力采纳');

    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
