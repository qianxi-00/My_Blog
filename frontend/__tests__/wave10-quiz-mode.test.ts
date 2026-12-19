import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/config';
import { ToastProvider } from '../components/Toast';
import KnowledgeDeck from '../pages/KnowledgeDeck';
import TechGlossary from '../pages/TechGlossary';
import {
  FlashcardItem,
  extractCardCoreConclusion,
  generateQuizRound,
  readSrsProgress,
} from '../utils/srsScheduler';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function makeCard(
  id: string,
  track: string,
  question: string,
  insight: string,
  tags: string[],
  sourceUrl: string = `/hotspots/${id}`,
  difficulty: FlashcardItem['difficulty'] = 'intermediate',
): FlashcardItem {
  return {
    id,
    deck_track: track,
    deck_track_label: track,
    question,
    answer: `详细解析：${insight}`,
    key_insight: insight,
    source_type: 'curriculum',
    source_id: null,
    source_title: `来源-${id}`,
    source_url: sourceUrl,
    tags,
    difficulty,
  };
}

const QUIZ_POOL: FlashcardItem[] = [
  makeCard('rl-1', 'rl-post-training', 'GRPO 如何去除 Critic 网络？', '用组内相对回报均值与标准差归一化优势函数。', ['RL', 'GRPO'], '/hotspots/101'),
  makeCard('rl-2', 'rl-post-training', 'PPO 为何需要 clip 比率？', '限制策略更新步长避免信任域崩塌。', ['RL', 'PPO'], '/hotspots/102'),
  makeCard('rl-3', 'rl-post-training', 'DPO 的核心数学等价是什么？', '直接以策略对数比隐式参数化奖励模型。', ['RL', 'DPO'], '/hotspots/103'),
  makeCard('rl-4', 'rl-post-training', 'RLOO 与 GRPO 的关键差异？', '使用留一基线无偏降低策略梯度方差。', ['RL', 'RLOO'], '/hotspots/104'),
  makeCard('rl-5', 'rl-post-training', '贝尔曼最优算子为何唯一收敛？', '折扣因子小于一构成严格压缩映射。', ['RL', 'MDP'], '/hotspots/105'),
  makeCard('llm-1', 'llm-arch-inference', 'DeepSeek MLA 为何节省 KV 显存？', '低秩联合压缩并将上投影吸收进查询权重。', ['MLA', 'KV-Cache'], '/hotspots/201'),
  makeCard('llm-2', 'llm-arch-inference', 'FlashAttention 如何突破带宽墙？', '分块在线 Softmax 将读写留在高速 SRAM。', ['CUDA', 'FlashAttention'], '/hotspots/202'),
  makeCard('llm-3', 'llm-arch-inference', 'Chunked Prefill 解决了什么问题？', '切分长提示词避免阻塞正在解码的请求。', ['推理', '调度'], '/hotspots/203'),
  makeCard('llm-4', 'llm-arch-inference', 'Speculative Decoding 为何无损加速？', '小模型起草大模型并行校验严格保分布。', ['推理', '解码'], '/hotspots/204'),
  makeCard('emb-1', 'embodied-zero-to-vla', 'ACT 动作分块有何优势？', '一次预测多步动作降低累积漂移与误差。', ['VLA', 'ACT'], '/hotspots/301'),
  makeCard('emb-2', 'embodied-zero-to-vla', 'Diffusion Policy 为何适配多模态动作？', '用去噪过程建模非高斯双峰分布。', ['VLA', '扩散'], '/hotspots/302'),
  makeCard('emb-3', 'embodied-zero-to-vla', 'Sim-to-Real 的核心域随机化策略？', '在仿真中随机扰动纹理物理参数提升泛化。', ['具身', '仿真'], '/hotspots/303'),
];

describe('Wave 10 deterministic quiz engine (generateQuizRound)', () => {
  it('produces identical question order and ABCD options for the same input', () => {
    const roundA = generateQuizRound(QUIZ_POOL, 10);
    const roundB = generateQuizRound(QUIZ_POOL, 10);

    expect(roundA).toHaveLength(10);
    expect(roundA.map((q) => q.card.id)).toEqual(roundB.map((q) => q.card.id));
    expect(roundA.map((q) => q.options.map((o) => o.text))).toEqual(
      roundB.map((q) => q.options.map((o) => o.text)),
    );

    const uniqueTargetIds = new Set(roundA.map((q) => q.card.id));
    expect(uniqueTargetIds.size).toBe(10);

    for (const q of roundA) {
      expect(q.options).toHaveLength(4);
      expect(q.options.map((o) => o.label)).toEqual(['A', 'B', 'C', 'D']);
      expect(q.options.filter((o) => o.isCorrect)).toHaveLength(1);
      expect(q.options[q.correctIndex].isCorrect).toBe(true);
      expect(new Set(q.options.map((o) => o.text)).size).toBe(4);
    }
  });

  it('prioritizes same-track and overlapping-tag distractors', () => {
    const round = generateQuizRound([QUIZ_POOL[0]], 1, 'fixed-seed', QUIZ_POOL);
    expect(round).toHaveLength(1);
    const q = round[0];
    expect(q.card.id).toBe('rl-1');

    const distractorIds = q.options.filter((o) => !o.isCorrect).map((o) => o.cardId);
    expect(distractorIds).toHaveLength(3);
    // All 3 distractors must be chosen from rl-post-training (same domain) instead of llm/embodied
    for (const did of distractorIds) {
      expect(did.startsWith('rl-')).toBe(true);
    }
  });

  it('handles edge cases (<2 distinct conclusions, missing key_insight fallback)', () => {
    expect(generateQuizRound([], 10)).toEqual([]);
    expect(generateQuizRound([QUIZ_POOL[0]], 10)).toEqual([]);

    const dupA = makeCard('d1', 'foundations', '问题 A', '完全相同的结论', ['tag']);
    const dupB = makeCard('d2', 'foundations', '问题 B', '完全相同的结论', ['tag']);
    expect(generateQuizRound([dupA, dupB], 10)).toEqual([]);

    const noInsight: FlashcardItem = {
      ...QUIZ_POOL[0],
      id: 'no-insight',
      key_insight: '',
      answer: '**核心公式**：将策略梯度方差降至最低。',
    };
    expect(extractCardCoreConclusion(noInsight)).toContain('核心公式');
  });
});

describe('Wave 10 KnowledgeDeck Active Quiz Arena & SM-2 integration', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs a full quiz round with 1-4 keyboard answers, SM-2 Good/Again updates, streak tracking, report card, and share poster event', async () => {
    const miniDeck = QUIZ_POOL.slice(0, 4);
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        cards: miniDeck,
        tracks: [],
        stats: { total: miniDeck.length, foundations: 0, articles: 0, curriculum: miniDeck.length },
      },
    } as never);

    const posterEvents: Record<string, unknown>[] = [];
    const onPoster = (e: Event) => {
      posterEvents.push((e as CustomEvent).detail);
    };
    window.addEventListener('devlog:open-share-poster', onPoster);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/deck'] },
          React.createElement(ToastProvider, null, React.createElement(KnowledgeDeck)),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Switch into Quiz Arena via header button
    const quizToggle = host.querySelector('[data-testid="quiz-mode-toggle"]') as HTMLButtonElement;
    expect(quizToggle).toBeTruthy();
    expect(quizToggle.textContent).toContain('10 题极速闯关测验');

    await act(async () => {
      quizToggle.click();
    });

    expect(host.querySelector('[data-testid="quiz-arena-stage"]')).toBeTruthy();

    // Expected order matches generateQuizRound with default seed 'quiz-round-1'
    const expectedRound = generateQuizRound(miniDeck, 10, 'quiz-round-1', miniDeck);
    expect(expectedRound).toHaveLength(4);

    // Q1: answer CORRECT via keyboard '1'..'4'
    const q1CorrectKey = String(expectedRound[0].correctIndex + 1);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: q1CorrectKey, bubbles: true }));
    });
    expect(host.querySelector('[data-testid="quiz-feedback-panel"]')?.textContent).toContain('回答正确');
    expect(host.querySelector('[data-testid="quiz-streak-badge"]')?.textContent).toContain('连击 1');
    expect(readSrsProgress()[expectedRound[0].card.id]?.intervalDays).toBe(3);
    expect(readSrsProgress()[expectedRound[0].card.id]?.lastRating).toBe(3);

    // Advance Q1 -> Q2 with Enter
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    // Q2: answer CORRECT to hit Streak 2
    const q2CorrectKey = String(expectedRound[1].correctIndex + 1);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: q2CorrectKey, bubbles: true }));
    });
    expect(host.querySelector('[data-testid="quiz-streak-badge"]')?.textContent).toContain('连击 2');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    // Q3: answer WRONG -> streak resets to 0 & SM-2 marks Again (1)
    const q3WrongIdx = (expectedRound[2].correctIndex + 1) % 4;
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: String(q3WrongIdx + 1), bubbles: true }));
    });
    expect(host.querySelector('[data-testid="quiz-feedback-panel"]')?.textContent).toContain('回答有误');
    expect(host.querySelector('[data-testid="quiz-streak-badge"]')?.textContent).toContain('连击 0');
    const wrongProg = readSrsProgress()[expectedRound[2].card.id];
    expect(wrongProg?.lastRating).toBe(1);
    expect(wrongProg?.intervalDays).toBe(0);
    expect(wrongProg?.lapses).toBe(1);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });

    // Q4: answer CORRECT and advance to Report Card
    const q4CorrectKey = String(expectedRound[3].correctIndex + 1);
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: q4CorrectKey, bubbles: true }));
    });
    await act(async () => {
      (host.querySelector('[data-testid="quiz-next-btn"]') as HTMLButtonElement).click();
    });

    // Verify Report Card contents
    const report = host.querySelector('[data-testid="quiz-report-card"]') as HTMLElement;
    expect(report).toBeTruthy();
    expect(report.textContent).toContain('本轮极客认知测验战报卡');
    expect(report.textContent).toContain('75%');
    expect(report.textContent).toContain('🔥 2');
    expect(report.textContent).toContain(expectedRound[2].prompt);
    expect(report.textContent).toContain('直达原文精读');

    // Trigger share poster dispatch
    await act(async () => {
      (host.querySelector('[data-testid="quiz-share-poster-btn"]') as HTMLButtonElement).click();
    });
    expect(posterEvents).toHaveLength(1);
    expect(String(posterEvents[0].title)).toContain('75%');
    expect(Array.isArray(posterEvents[0].metrics)).toBe(true);

    window.removeEventListener('devlog:open-share-poster', onPoster);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it('auto-starts Quiz Arena when landing on /deck?mode=quiz&filter=rl-combo', async () => {
    vi.spyOn(api, 'get').mockResolvedValueOnce({
      data: {
        cards: QUIZ_POOL,
        tracks: [],
        stats: { total: QUIZ_POOL.length, foundations: 0, articles: 0, curriculum: QUIZ_POOL.length },
      },
    } as never);

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/deck?mode=quiz&filter=rl-combo'] },
          React.createElement(ToastProvider, null, React.createElement(KnowledgeDeck)),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const stage = host.querySelector('[data-testid="quiz-arena-stage"]');
    expect(stage).toBeTruthy();
    expect(stage?.textContent).toContain('强化学习');
    expect(stage?.textContent).toContain('第 1 / 5 题');

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});

describe('Wave 10 TechGlossary quiz shortcut linkage', () => {
  it('renders /deck?mode=quiz shortcut and forwards mapped filter when selecting a cluster', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/glossary'] },
          React.createElement(ToastProvider, null, React.createElement(TechGlossary)),
        ),
      );
    });

    const link = host.querySelector('[data-testid="glossary-quiz-link"]') as HTMLAnchorElement;
    expect(link).toBeTruthy();
    expect(link.textContent).toContain('随机抽考本领域核心概念');
    expect(link.getAttribute('href')).toBe('/deck?mode=quiz');

    // Selecting RL cluster maps to filter=rl-combo
    const rlTab = Array.from(host.querySelectorAll('button[role="tab"]')).find((b) =>
      b.textContent?.includes('RL 与后训练'),
    ) as HTMLButtonElement;
    expect(rlTab).toBeTruthy();

    await act(async () => {
      rlTab.click();
    });
    expect(link.getAttribute('href')).toBe('/deck?mode=quiz&filter=rl-combo');

    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
