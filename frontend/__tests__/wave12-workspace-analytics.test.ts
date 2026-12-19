import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import api from '../api/config';
import { AuthProvider } from '../contexts/AuthContext';
import { ToastProvider } from '../components/Toast';
import ResearchWorkspace from '../pages/ResearchWorkspace';
import { setLessonCompleted } from '../utils/learningProgress';
import { addDocNote } from '../utils/readerNotes';
import {
  DAY_MS,
  MINUTE_MS,
  SRS_CUSTOM_CARDS_STORAGE_KEY,
  addCustomCard,
  readCustomCards,
  reviewCard,
  writeSrsProgress,
} from '../utils/srsScheduler';
import {
  addWorkspaceMemo,
  aggregateWorkspaceSnapshot,
  buildFlashcardDraftFromNote,
  classifyTextToRadarDimensions,
  computeFiveDimKnowledgeRadar,
  computeSrsSevenDayForecast,
  convertWorkspaceNoteToFlashcard,
  extractWorkspaceTagCloud,
  searchWorkspaceNotes,
} from '../utils/workspaceAggregator';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Wave 12 Workspace Analytics Engine (SM-2 7-Day Forecast, 5D Radar, Tag Cloud, Note->Flashcard)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('computes 7-day SM-2 due forecast accurately across overdue, later-today, +1d/+3d/+6d, custom new, and >7d cards', () => {
    // Fixed local noon so +/- hours stay within expected local day windows
    const baseTime = new Date(2026, 11, 19, 12, 0, 0).getTime();

    // Empty state check
    const emptyForecast = computeSrsSevenDayForecast({
      progressMap: {},
      customCards: [],
      nowMs: baseTime,
    });
    expect(emptyForecast.days).toHaveLength(7);
    expect(emptyForecast.totalNext7Days).toBe(0);
    expect(emptyForecast.maxDailyDue).toBe(0);
    expect(emptyForecast.peakDay).toBeNull();
    expect(emptyForecast.beyond7DaysCount).toBe(0);
    expect(emptyForecast.days[0].label).toBe('今日');
    expect(emptyForecast.days[1].label).toBe('明日');

    // Seed mixed schedule
    const progressMap = {
      'card:overdue': {
        cardId: 'card:overdue',
        easinessFactor: 2.5,
        intervalDays: 3,
        repetitions: 1,
        nextReviewAt: baseTime - 2 * DAY_MS,
        lastReviewedAt: baseTime - 5 * DAY_MS,
        lapses: 0,
        lastRating: 3 as const,
      },
      'card:again-today': {
        cardId: 'card:again-today',
        easinessFactor: 2.3,
        intervalDays: 0,
        repetitions: 0,
        nextReviewAt: baseTime + 10 * MINUTE_MS,
        lastReviewedAt: baseTime,
        lapses: 1,
        lastRating: 1 as const,
      },
      'card:tomorrow': {
        cardId: 'card:tomorrow',
        easinessFactor: 2.36,
        intervalDays: 1,
        repetitions: 1,
        nextReviewAt: baseTime + 1 * DAY_MS,
        lastReviewedAt: baseTime,
        lapses: 0,
        lastRating: 2 as const,
      },
      'card:day3-a': {
        cardId: 'card:day3-a',
        easinessFactor: 2.5,
        intervalDays: 3,
        repetitions: 1,
        nextReviewAt: baseTime + 3 * DAY_MS,
        lastReviewedAt: baseTime,
        lapses: 0,
        lastRating: 3 as const,
      },
      'card:day3-b': {
        cardId: 'card:day3-b',
        easinessFactor: 2.5,
        intervalDays: 3,
        repetitions: 1,
        nextReviewAt: baseTime + 3 * DAY_MS + 60_000,
        lastReviewedAt: baseTime,
        lapses: 0,
        lastRating: 3 as const,
      },
      'card:day6': {
        cardId: 'card:day6',
        easinessFactor: 2.6,
        intervalDays: 6,
        repetitions: 1,
        nextReviewAt: baseTime + 6 * DAY_MS,
        lastReviewedAt: baseTime,
        lapses: 0,
        lastRating: 4 as const,
      },
      'card:beyond-14d': {
        cardId: 'card:beyond-14d',
        easinessFactor: 2.7,
        intervalDays: 14,
        repetitions: 2,
        nextReviewAt: baseTime + 14 * DAY_MS,
        lastReviewedAt: baseTime,
        lapses: 0,
        lastRating: 4 as const,
      },
    };

    const { created: customNew } = addCustomCard(
      { question: 'GRPO 的优势估计如何计算？', answer: '基于同组采样回报的均值与标准差归一化' },
      baseTime,
    );

    const forecast = computeSrsSevenDayForecast({
      progressMap,
      customCards: [customNew],
      nowMs: baseTime,
    });

    // Day 0: 1 overdue + 1 later-today (again) + 1 unreviewed custom card = 3
    expect(forecast.days[0].dueCount).toBe(3);
    expect(forecast.days[0].overdueCount).toBe(2);
    expect(forecast.days[0].scheduledCount).toBe(1);
    // Day 1: 1, Day 2: 0, Day 3: 2, Day 4: 0, Day 5: 0, Day 6: 1
    expect(forecast.days[1].dueCount).toBe(1);
    expect(forecast.days[2].dueCount).toBe(0);
    expect(forecast.days[3].dueCount).toBe(2);
    expect(forecast.days[4].dueCount).toBe(0);
    expect(forecast.days[5].dueCount).toBe(0);
    expect(forecast.days[6].dueCount).toBe(1);

    expect(forecast.totalNext7Days).toBe(7);
    expect(forecast.maxDailyDue).toBe(3);
    expect(forecast.peakDay?.dayOffset).toBe(0);
    expect(forecast.beyond7DaysCount).toBe(1);
  });

  it('classifies texts safely with ASCII word boundaries and builds 5-dim AI knowledge radar', () => {
    // Word-boundary safety: "world" should not match "rl", "edit" should not match "dit"
    expect(classifyTextToRadarDimensions('hello world edit text')).toEqual([]);
    expect(classifyTextToRadarDimensions('GRPO 与 PPO 奖励模型对齐')).toContain('rl-alignment');
    expect(classifyTextToRadarDimensions('MLA 与 FlashAttention KV Cache 优化')).toContain(
      'arch-inference',
    );
    expect(classifyTextToRadarDimensions('Muon Newton-Schulz 优化器与 FSDP 分布式训练')).toContain(
      'optim-training',
    );
    expect(classifyTextToRadarDimensions('Agentic-SAG2 超图检索与 MCP 沙箱')).toContain(
      'agent-retrieval',
    );
    expect(classifyTextToRadarDimensions('具身智能 VLA 与 V-JEPA 世界模型')).toContain(
      'multimodal-embodied',
    );

    // Seed real workspace signals across multiple dimensions
    setLessonCompleted('rl-post-training', 1, true);
    setLessonCompleted('rl-post-training', 2, true);
    setLessonCompleted('rl-post-training', 3, true);
    setLessonCompleted('llm-arch-inference', 1, true);

    addWorkspaceMemo({
      content: '对比 #GRPO 与 #PPO 在 RLVR 任务下的梯度方差表现',
      tags: ['强化学习'],
    });
    addWorkspaceMemo({
      content: '记录 #Muon 优化器 Newton-Schulz 迭代步数对显存的影响 #FSDP',
    });
    addDocNote('hotspot', 301, {
      kind: 'note',
      heading: '零向量超图',
      content: 'Agentic-SAG2 通过 BM25 与超图扩展实现多跳检索 #SAG2',
    });

    const baseTime = new Date(2026, 11, 19, 12, 0, 0).getTime();
    const { created: rlCard } = addCustomCard(
      {
        question: 'GRPO 如何去除 Critic 网络？',
        answer: '使用组内相对回报均值和标准差归一化优势',
        deck_track: 'rl-post-training',
        tags: ['GRPO', 'RL'],
      },
      baseTime,
    );
    // Review twice with Good/Easy so it becomes mastered
    reviewCard(rlCard.id, 3, baseTime - 10 * DAY_MS);
    reviewCard(rlCard.id, 4, baseTime - 1 * DAY_MS);

    const snap = aggregateWorkspaceSnapshot({ nowMs: baseTime });
    const radar = snap.knowledgeRadar;

    expect(radar.dimensions.map((d) => d.label)).toEqual([
      '强化学习与对齐',
      '架构与推理',
      '优化器与训练',
      '智能体与检索',
      '多模态与具身',
    ]);

    const rlDim = radar.dimensions.find((d) => d.id === 'rl-alignment')!;
    const optimDim = radar.dimensions.find((d) => d.id === 'optim-training')!;
    const agentDim = radar.dimensions.find((d) => d.id === 'agent-retrieval')!;
    const mmDim = radar.dimensions.find((d) => d.id === 'multimodal-embodied')!;

    expect(rlDim.courseCompleted).toBe(3);
    expect(rlDim.notesCount).toBe(1);
    expect(rlDim.cardsTracked).toBe(1);
    expect(rlDim.cardsMastered).toBe(1);
    expect(rlDim.score).toBeGreaterThan(25);
    expect(optimDim.notesCount).toBe(1);
    expect(optimDim.score).toBeGreaterThan(0);
    expect(agentDim.notesCount).toBe(1);
    expect(mmDim.score).toBe(0);
    expect(radar.strongestDimension?.id).toBe('rl-alignment');
    expect(radar.weakestDimension?.id).toBe('multimodal-embodied');
    expect(radar.overallScore).toBeGreaterThan(0);

    // Direct zero-signal call produces all zeros
    const emptyRadar = computeFiveDimKnowledgeRadar({
      curriculumTracks: [],
      roadmapSummaries: [],
      notes: [],
      progressMap: {},
      customCards: [],
      nowMs: baseTime,
    });
    expect(emptyRadar.overallScore).toBe(0);
    expect(emptyRadar.strongestDimension).toBeNull();
    expect(emptyRadar.dimensions.every((d) => d.score === 0)).toBe(true);
  });

  it('converts reader notes and quick memos into /deck custom flashcards seamlessly and extracts #tag cloud', () => {
    const baseTime = new Date(2026, 11, 19, 12, 0, 0).getTime();

    addDocNote('hotspot', 88, {
      kind: 'quote',
      heading: 'MLA 低秩压缩',
      quote: 'MLA 将 KV 投影到低维潜在向量，推理显存压缩超过 90%。',
      content: '吸收矩阵将上投影并入权重，减少解码访存 #MLA #KV缓存',
    });
    addWorkspaceMemo({
      content: '复盘 #MLA 与 #GRPO 在长上下文推理中的协同优化',
    });

    const beforeSnap = aggregateWorkspaceSnapshot({ nowMs: baseTime });
    expect(beforeSnap.srs.customCardsCount).toBe(0);
    expect(beforeSnap.srsForecast.days[0].dueCount).toBe(0);

    // Tag cloud extracts inline #tags from both reader notes and memos
    const tagCloud = extractWorkspaceTagCloud(beforeSnap.notes);
    const mlaTag = tagCloud.find((t) => t.tag === 'MLA');
    expect(mlaTag?.count).toBe(2);

    // Tag filter works together with searchWorkspaceNotes
    expect(searchWorkspaceNotes(beforeSnap.notes, '', 'all', 'MLA')).toHaveLength(2);
    expect(searchWorkspaceNotes(beforeSnap.notes, '', 'quote', 'MLA')).toHaveLength(1);
    expect(searchWorkspaceNotes(beforeSnap.notes, '', 'all', 'GRPO')).toHaveLength(1);
    expect(searchWorkspaceNotes(beforeSnap.notes, '', 'all', '不存在标签')).toHaveLength(0);

    // Build draft from reader quote entry & convert to /deck custom flashcard
    const quoteEntry = beforeSnap.notes.find((n) => n.kind === 'quote')!;
    const draft = buildFlashcardDraftFromNote(quoteEntry);
    expect(draft.question).toContain('MLA 低秩压缩');
    expect(draft.answer).toContain('> MLA 将 KV 投影到低维潜在向量');
    expect(draft.answer).toContain('吸收矩阵');
    expect(draft.deckTrack).toBe('llm-arch-inference');
    expect(draft.tags).toContain('笔记转卡');

    const { created } = convertWorkspaceNoteToFlashcard(
      {
        ...draft,
        question: 'MLA 如何实现推理显存压缩 90% 以上？',
      },
      baseTime,
    );
    expect(created.source_type).toBe('custom');
    expect(created.deck_track).toBe('llm-arch-inference');
    expect(created.source_url).toBe('/hotspots/88');

    // Persisted directly to devlog:srs-custom-cards:v1 & readable by /deck
    const rawStored = window.localStorage.getItem(SRS_CUSTOM_CARDS_STORAGE_KEY);
    expect(rawStored).toContain('MLA 如何实现推理显存压缩 90% 以上？');
    const deckCards = readCustomCards();
    expect(deckCards).toHaveLength(1);
    expect(deckCards[0].id).toBe(created.id);

    // Immediately reflected in workspace snapshot & Day 0 forecast
    const afterSnap = aggregateWorkspaceSnapshot({ nowMs: baseTime });
    expect(afterSnap.srs.customCardsCount).toBe(1);
    expect(afterSnap.srs.dueCount).toBe(1);
    expect(afterSnap.srsForecast.days[0].dueCount).toBe(1);
  });
});

describe('Wave 12 ResearchWorkspace 2.0 React DOM Integration', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (container && container.parentNode) {
      container.parentNode.removeChild(container);
    }
  });

  it('renders 7-day SM-2 SVG bar chart, 5D radar SVG, #tag cloud filter, and converts a note to /deck flashcard live', async () => {
    const nowMs = Date.now();
    setLessonCompleted('rl-post-training', 1, true);
    addDocNote('article', 55, {
      kind: 'note',
      heading: 'GRPO 组内优势',
      content: '组内采样无需 Critic 网络，显存直接减半 #GRPO #强化学习',
    });
    addWorkspaceMemo({
      content: '整理 #Agentic-SAG2 多跳超图扩展与 BM25 召回实验 #RAG',
    });
    writeSrsProgress({
      'foundation:kv-cache': {
        cardId: 'foundation:kv-cache',
        easinessFactor: 2.5,
        intervalDays: 2,
        repetitions: 1,
        nextReviewAt: nowMs + 2 * DAY_MS,
        lastReviewedAt: nowMs,
        lapses: 0,
        lastRating: 3,
      },
    });

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/hotspots/paths') {
        return { data: { tracks: [] } } as never;
      }
      if (url === '/roadmaps/tracks') {
        return { data: { tracks: [] } } as never;
      }
      if (url === '/deck/cards') {
        return { data: { cards: [] } } as never;
      }
      return { data: {} } as never;
    });

    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/workspace'] },
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              ToastProvider,
              null,
              React.createElement(ResearchWorkspace),
            ),
          ),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Verify native SVG charts exist
    const forecastSvg = container.querySelector(
      'svg[aria-label="未来 7 日 SM-2 记忆复习负载预测柱状图"]',
    );
    const radarSvg = container.querySelector('svg[aria-label="个人五维 AI 学科积淀雷达图"]');
    expect(forecastSvg).not.toBeNull();
    expect(radarSvg).not.toBeNull();
    expect(forecastSvg!.querySelectorAll('[data-forecast-day]').length).toBe(7);
    expect(radarSvg!.querySelector('[data-radar-polygon="true"]')).not.toBeNull();
    expect(radarSvg!.querySelectorAll('[data-radar-dim]').length).toBe(5);

    const day0Before = forecastSvg!
      .querySelector('[data-forecast-day="0"]')
      ?.getAttribute('data-due-count');
    expect(day0Before).toBe('0');

    // 2. Verify #tag cloud filter works
    const tagBar = container.querySelector('[aria-label="笔记标签速筛"]');
    expect(tagBar).not.toBeNull();
    const grpoPill = Array.from(tagBar!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('#GRPO'),
    );
    expect(grpoPill).toBeDefined();
    await act(async () => {
      grpoPill!.click();
    });
    expect(container.textContent).toContain('组内采样无需 Critic 网络');
    expect(container.textContent).not.toContain('Agentic-SAG2 多跳超图扩展');

    // Reset tag filter
    const allTagsBtn = Array.from(tagBar!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('全部标签'),
    );
    await act(async () => {
      allTagsBtn!.click();
    });
    expect(container.textContent).toContain('Agentic-SAG2 多跳超图扩展');

    // 3. Click 「⚡ 一键转为记忆闪卡」, tweak question, and save to /deck
    const convertBtns = Array.from(container.querySelectorAll('button')).filter((b) =>
      b.textContent?.includes('⚡ 一键转为记忆闪卡'),
    );
    expect(convertBtns.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      convertBtns[0].click();
    });

    const questionInput = container.querySelector<HTMLInputElement>(
      'input[aria-label="闪卡正面问题提示"]',
    );
    expect(questionInput).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )?.set;
      setter?.call(questionInput, '自定义微调：SAG2 多跳检索的核心机制是什么？');
      questionInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const saveCardBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('存入 /deck 闪卡库'),
    );
    expect(saveCardBtn).toBeDefined();
    await act(async () => {
      saveCardBtn!.click();
    });

    // Verify written to localStorage & Day 0 SM-2 forecast bar incremented to 1
    const savedCards = readCustomCards();
    expect(savedCards).toHaveLength(1);
    expect(savedCards[0].question).toBe('自定义微调：SAG2 多跳检索的核心机制是什么？');

    const day0After = forecastSvg!
      .querySelector('[data-forecast-day="0"]')
      ?.getAttribute('data-due-count');
    expect(day0After).toBe('1');
    expect(container.textContent).toContain('✓ 已转闪卡');

    // 4. Static discipline checks
    const source = readFileSync(resolve(__dirname, '../pages/ResearchWorkspace.tsx'), 'utf-8');
    expect(source).not.toMatch(/\balert\s*\(/);
    expect(source).not.toMatch(/\bwindow\.confirm\s*\(/);

    await act(async () => {
      root.unmount();
    });
  });
});
