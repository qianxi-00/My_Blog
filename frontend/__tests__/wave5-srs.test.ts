import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/config';
import { ToastProvider } from '../components/Toast';
import KnowledgeDeck from '../pages/KnowledgeDeck';
import {
  AGAIN_DELAY_MINUTES,
  DAY_MS,
  DEFAULT_EASINESS_FACTOR,
  FlashcardItem,
  MIN_EASINESS_FACTOR,
  MINUTE_MS,
  SRS_PROGRESS_STORAGE_KEY,
  addCustomCard,
  computeDeckMetrics,
  deleteCustomCard,
  emptyDailyStats,
  exportDeckToAnkiTsv,
  exportDeckToObsidianMarkdown,
  isCardDue,
  previewNextIntervals,
  readCustomCards,
  readSrsProgress,
  recordStudyActivity,
  resetAllSrsProgress,
  reviewCard,
  scheduleSm2,
} from '../utils/srsScheduler';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

const SAMPLE_CARDS: FlashcardItem[] = [
  {
    id: 'foundation:bellman-optimality',
    deck_track: 'foundations',
    deck_track_label: '核心基石公式',
    question: '写出贝尔曼最优方程的核心递归形式？',
    answer: '$$V^*(s) = \\max_a [R(s,a) + \\gamma \\sum P(s\'|s,a)V^*(s\')]$$',
    key_insight: '压缩映射保证价值迭代唯一收敛。',
    source_type: 'foundation',
    source_id: null,
    source_title: '强化学习基石：贝尔曼最优方程',
    source_url: '/lab?preset=gridworld-rl',
    tags: ['强化学习', 'MDP'],
    difficulty: 'beginner',
  },
  {
    id: 'curriculum:llm-arch-inference:l03',
    deck_track: 'llm-arch-inference',
    deck_track_label: '大模型架构与推理',
    question: 'DeepSeek MLA 矩阵吸收为何免除解码期 KV 解压？',
    answer: '利用结合律将 W_UK 吸收进 W_Q，解码直算低秩潜向量 c_KV。',
    key_insight: 'KV Cache 压缩 90% 以上突破 Decode 带宽墙。',
    source_type: 'curriculum',
    source_id: 42,
    source_title: '注意力机制演进史：从 MHA 到 MLA',
    source_url: '/hotspots/42',
    tags: ['大模型推理', 'MLA'],
    difficulty: 'intermediate',
  },
];

describe('SM-2 SRS scheduler core math & edge cases', () => {
  const T0 = Date.UTC(2026, 11, 19, 10, 0, 0);

  it('schedules 4-tier ratings (Again <10m, Hard 1d, Good 3->7->EF, Easy 6->14->2x+)', () => {
    const again = scheduleSm2(undefined, 1, T0, 'c1');
    expect(again.repetitions).toBe(0);
    expect(again.intervalDays).toBe(0);
    expect(again.lapses).toBe(1);
    expect(again.nextReviewAt).toBe(T0 + AGAIN_DELAY_MINUTES * MINUTE_MS);
    expect(again.easinessFactor).toBeCloseTo(DEFAULT_EASINESS_FACTOR - 0.2, 2);

    const hard = scheduleSm2(undefined, 2, T0, 'c1');
    expect(hard.intervalDays).toBe(1);
    expect(hard.nextReviewAt).toBe(T0 + 1 * DAY_MS);
    expect(hard.easinessFactor).toBeLessThan(DEFAULT_EASINESS_FACTOR);

    const good1 = scheduleSm2(undefined, 3, T0, 'c1');
    expect(good1.repetitions).toBe(1);
    expect(good1.intervalDays).toBe(3);

    const good2 = scheduleSm2(good1, 3, T0 + 3 * DAY_MS, 'c1');
    expect(good2.repetitions).toBe(2);
    expect(good2.intervalDays).toBe(7);

    const good3 = scheduleSm2(good2, 3, T0 + 10 * DAY_MS, 'c1');
    expect(good3.repetitions).toBe(3);
    expect(good3.intervalDays).toBeGreaterThanOrEqual(17);

    const easy1 = scheduleSm2(undefined, 4, T0, 'c2');
    expect(easy1.intervalDays).toBe(6);
    expect(easy1.easinessFactor).toBeGreaterThan(DEFAULT_EASINESS_FACTOR);

    const easy2 = scheduleSm2(easy1, 4, T0 + 6 * DAY_MS, 'c2');
    expect(easy2.intervalDays).toBe(14);

    const easy3 = scheduleSm2(easy2, 4, T0 + 20 * DAY_MS, 'c2');
    expect(easy3.intervalDays).toBeGreaterThanOrEqual(28);
  });

  it('clamps easinessFactor at MIN_EASINESS_FACTOR=1.3 after repeated lapses', () => {
    let state = scheduleSm2(undefined, 1, T0, 'c-hard');
    for (let i = 0; i < 15; i += 1) {
      state = scheduleSm2(state, 1, T0 + i * MINUTE_MS, 'c-hard');
    }
    expect(state.easinessFactor).toBe(MIN_EASINESS_FACTOR);
    expect(state.lapses).toBe(16);
    expect(state.repetitions).toBe(0);
  });

  it('computes preview labels, due status, streak days, and deck mastery metrics', () => {
    const previews = previewNextIntervals(undefined, T0);
    expect(previews[1]).toBe('<10m');
    expect(previews[2]).toBe('1天');
    expect(previews[3]).toBe('3天');
    expect(previews[4]).toBe('6天');

    const masteredProg = scheduleSm2(scheduleSm2(undefined, 3, T0, SAMPLE_CARDS[0].id), 3, T0 + 3 * DAY_MS, SAMPLE_CARDS[0].id);
    expect(isCardDue(masteredProg, T0 + 4 * DAY_MS)).toBe(false);
    expect(isCardDue(masteredProg, T0 + 11 * DAY_MS)).toBe(true);

    let stats = emptyDailyStats();
    stats = recordStudyActivity(stats, T0);
    stats = recordStudyActivity(stats, T0 + 1 * DAY_MS);
    stats = recordStudyActivity(stats, T0 + 2 * DAY_MS);
    expect(stats.streakDays).toBe(3);
    expect(stats.totalReviews).toBe(3);
    expect(stats.reviewedToday).toBe(1);

    const metrics = computeDeckMetrics(
      SAMPLE_CARDS,
      { [SAMPLE_CARDS[0].id]: masteredProg },
      stats,
      T0 + 3 * DAY_MS,
    );
    expect(metrics.total).toBe(2);
    expect(metrics.masteredCount).toBe(1);
    expect(metrics.dueCount).toBe(1);
    expect(metrics.masteryPct).toBe(50);
    expect(metrics.streakDays).toBe(3);
  });
});

describe('localStorage persistence, custom cards & Anki/Obsidian exporters', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('persists review history, custom cards, and recovers gracefully from corrupted JSON', () => {
    localStorage.setItem(SRS_PROGRESS_STORAGE_KEY, '{corrupted_json');
    expect(readSrsProgress()).toEqual({});

    const res = reviewCard('foundation:bellman-optimality', 3, Date.UTC(2026, 11, 19, 12, 0, 0));
    expect(res.updated.intervalDays).toBe(3);
    expect(readSrsProgress()['foundation:bellman-optimality'].intervalDays).toBe(3);

    const { created } = addCustomCard({
      question: '什么是 Roofline 拐点？',
      answer: '峰值算力除以显存带宽。',
      key_insight: '算术强度低于拐点即为带宽受限。',
      tags: ['GPU', '推理'],
    });
    expect(readCustomCards()).toHaveLength(1);
    expect(readCustomCards()[0].id).toBe(created.id);

    deleteCustomCard(created.id);
    expect(readCustomCards()).toHaveLength(0);

    resetAllSrsProgress();
    expect(readSrsProgress()).toEqual({});
  });

  it('exports valid Anki TSV (sanitizing tabs/newlines) and Obsidian Flashcards Markdown', () => {
    const cardsWithBreaks: FlashcardItem[] = [
      {
        ...SAMPLE_CARDS[0],
        question: 'Line1\tTabbed\nLine2',
        answer: 'Step 1\nStep 2\tValue',
      },
      SAMPLE_CARDS[1],
    ];

    const tsv = exportDeckToAnkiTsv(cardsWithBreaks);
    const lines = tsv.trim().split('\n');
    expect(lines[0]).toBe('#separator:tab');
    expect(lines[1]).toBe('#html:true');
    expect(lines[2]).toBe('#tags column:3');
    expect(lines).toHaveLength(5);

    // Every data row must have strictly 3 tab-separated columns (2 tabs)
    for (const row of lines.slice(3)) {
      const cols = row.split('\t');
      expect(cols).toHaveLength(3);
      expect(cols[0].length).toBeGreaterThan(0);
      expect(cols[1]).toContain('核心直觉');
      expect(cols[2]).toContain('devlog::');
    }
    expect(lines[3]).toContain('<br>');

    const md = exportDeckToObsidianMarkdown(SAMPLE_CARDS, '测试卡组');
    expect(md).toContain('#flashcards/devlog');
    expect(md).toContain('\n?\n');
    expect(md).toContain('https://blog.qianxi7988.me/hotspots/42');
    expect(md).toContain('核心直觉');
  });
});

describe('KnowledgeDeck page 3D flip, keyboard flow & poro-ask integration', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders cleanly in SSR static markup with core branding & dashboard', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(ToastProvider, null, React.createElement(KnowledgeDeck)),
      ),
    );
    expect(html).toContain('AI 知识闪卡与主动回忆训练营');
    expect(html).toContain('SM-2 间隔重复引擎');
    expect(html).toContain('Anki .tsv');
    expect(html).toContain('Obsidian .md');
  });

  it('supports Space flip, 1-4 SM-2 keyboard grading, source link, and poro-ask Feynman dispatch', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        cards: SAMPLE_CARDS,
        tracks: [],
        stats: { total: 2, foundations: 1, articles: 0, curriculum: 1 },
      },
    } as any);

    const poroEvents: string[] = [];
    const onPoroAsk = (e: Event) => {
      poroEvents.push((e as CustomEvent).detail?.question || '');
    };
    window.addEventListener('poro-ask', onPoroAsk);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(ToastProvider, null, React.createElement(KnowledgeDeck)),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const stage = host.querySelector('[data-testid="flashcard-3d-stage"]') as HTMLElement;
    expect(stage).toBeTruthy();
    expect(stage.getAttribute('data-flipped')).toBe('false');
    expect(host.textContent).toContain('写出贝尔曼最优方程的核心递归形式');

    // Space flips the card to reveal back face
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }));
    });
    expect(stage.getAttribute('data-flipped')).toBe('true');
    expect(host.textContent).toContain('回到原文深读');
    expect(host.textContent).toContain('让小魄罗举例追问我');

    // Clicking "让小魄罗举例追问我" dispatches poro-ask custom event
    const poroBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('让小魄罗举例追问我'),
    );
    expect(poroBtn).toBeTruthy();
    await act(async () => {
      poroBtn!.click();
    });
    expect(poroEvents).toHaveLength(1);
    expect(poroEvents[0]).toContain('贝尔曼最优方程');

    // Pressing '3' grades the card as Good and persists SM-2 progress to localStorage
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '3', bubbles: true }));
    });
    const saved = readSrsProgress();
    expect(saved['foundation:bellman-optimality']).toBeTruthy();
    expect(saved['foundation:bellman-optimality'].intervalDays).toBe(3);

    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
