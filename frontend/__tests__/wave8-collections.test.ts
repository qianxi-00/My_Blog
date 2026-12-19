import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

import api from '../api/config';
import { ToastProvider } from '../components/Toast';
import SeriesCollections, {
  BookshelfApiResponse,
  MonographVolume,
  cacheMonographToOfflineVault,
  computeMonographProgress,
  formatWordCountLabel,
  getNextUnreadChapter,
  toggleChapterProgress,
} from '../pages/SeriesCollections';
import {
  LEARNING_PROGRESS_STORAGE_KEY,
  isLessonCompleted,
  readCompletedLessonKeys,
} from '../utils/learningProgress';
import { OFFLINE_VAULT_EVENT, OfflineVaultItemMeta } from '../utils/offlineVault';
import { ROADMAP_EXTRA_PROGRESS_KEY, readRoadmapExtraKeys } from '../utils/studyCalendar';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeSampleBookshelf(): BookshelfApiResponse {
  const rlBook: MonographVolume = {
    id: 'monograph-rl-foundations',
    volume_number: 1,
    volume_code: 'VOL. 01',
    edition_code: 'DEVLOG PRESS · MONOGRAPH I',
    kind: 'original',
    series_key: null,
    title: '强化学习数学基石与大模型后训练',
    english_title: 'Mathematical Foundations of Reinforcement Learning & LLM Post-Training',
    subtitle: '从马尔可夫决策、贝尔曼方程到 PPO→GRPO 与 DPO 完整推导',
    description: '站长原创强化学习系列成册专著。',
    discipline: 'Reinforcement Learning',
    accent: 'violet',
    cover_motif: 'lattice',
    difficulty: '入门 → 硬核',
    deck_track: 'rl-combo',
    roadmap_id: 'rl-post-training-mastery',
    chapter_count: 2,
    planned_chapters: 2,
    total_words: 184000,
    total_words_label: '18.4 万字',
    total_read_minutes: 42,
    total_estimated_hours: 0.7,
    avg_review_score: null,
    chapters: [
      {
        chapter_id: 'article:101',
        entity_id: 101,
        kind: 'article',
        chapter_number: 1,
        lesson_index: 1,
        title: '【强化学习】1 马尔可夫决策过程与贝尔曼最优方程',
        slug: 'rl-01',
        summary: 'MDP 五元组与状态价值迭代基础推导。',
        url: '/articles/101',
        category: '强化学习',
        tags: ['强化学习', '贝尔曼方程'],
        word_count: 92000,
        read_time_minutes: 20,
        difficulty_level: 'intermediate',
        review_score: null,
        view_count: 3100,
        like_count: 112,
        series_key: null,
        progress_key: 'article:101',
        published_at: '2026-10-01T00:00:00Z',
      },
      {
        chapter_id: 'article:102',
        entity_id: 102,
        kind: 'article',
        chapter_number: 2,
        lesson_index: 2,
        title: '【强化学习】11 从 PPO 到 GRPO 与 DPO 后训练演进',
        slug: 'rl-11',
        summary: '无 Critic 组内相对优势与偏好对齐。',
        url: '/articles/102',
        category: '强化学习',
        tags: ['GRPO', 'PPO'],
        word_count: 92000,
        read_time_minutes: 22,
        difficulty_level: 'advanced',
        review_score: null,
        view_count: 2800,
        like_count: 98,
        series_key: null,
        progress_key: 'article:102',
        published_at: '2026-11-12T00:00:00Z',
      },
    ],
  };

  const embodiedBook: MonographVolume = {
    id: 'curriculum-embodied-zero-to-vla',
    volume_number: 5,
    volume_code: 'VOL. 05',
    edition_code: 'CURRICULUM SERIES · TRACK I',
    kind: 'curriculum',
    series_key: 'embodied-zero-to-vla',
    title: '具身智能与机器人从零入门',
    english_title: 'Embodied Intelligence & Robotics: Zero to VLA',
    subtitle: '零机器人基础直通 VLA 与世界模型',
    description: '系统化 12 讲具身智能教学专栏。',
    discipline: 'Embodied AI & VLA',
    accent: 'rose',
    cover_motif: 'rings',
    difficulty: '零基础 → 进阶',
    deck_track: 'embodied-zero-to-vla',
    roadmap_id: 'embodied-zero-to-vla-path',
    chapter_count: 2,
    planned_chapters: 12,
    total_words: 12600,
    total_words_label: '1.3 万字',
    total_read_minutes: 29,
    total_estimated_hours: 0.5,
    avg_review_score: 94.0,
    chapters: [
      {
        chapter_id: 'hotspot:501',
        entity_id: 501,
        kind: 'hotspot',
        chapter_number: 1,
        lesson_index: 1,
        title: '具身智能到底在做什么：感知-规划-控制闭环与生活类比',
        slug: 'emb-01',
        summary: '10Hz 端水杯闭环走查。',
        url: '/hotspots/501',
        category: 'AI模型',
        tags: ['具身智能'],
        word_count: 6800,
        read_time_minutes: 16,
        difficulty_level: 'beginner',
        review_score: 95,
        view_count: null,
        like_count: null,
        series_key: 'embodied-zero-to-vla',
        progress_key: 'embodied-zero-to-vla:1',
        published_at: '2026-12-10T00:00:00Z',
      },
      {
        chapter_id: 'hotspot:502',
        entity_id: 502,
        kind: 'hotspot',
        chapter_number: 2,
        lesson_index: 2,
        title: '机器人如何感知世界：RGB-D 相机、力矩传感器与 6-DoF',
        slug: 'emb-02',
        summary: '6-DoF 机械臂观测向量手算。',
        url: '/hotspots/502',
        category: 'AI模型',
        tags: ['具身智能'],
        word_count: 5800,
        read_time_minutes: 13,
        difficulty_level: 'beginner',
        review_score: 93,
        view_count: null,
        like_count: null,
        series_key: 'embodied-zero-to-vla',
        progress_key: 'embodied-zero-to-vla:2',
        published_at: '2026-12-11T00:00:00Z',
      },
    ],
  };

  return {
    summary: {
      total_monographs: 2,
      original_monographs: 1,
      curriculum_monographs: 1,
      total_chapters: 4,
      original_chapter_count: 2,
      curriculum_published_count: 2,
      curriculum_planned_count: 56,
      total_words: 196600,
      total_words_label: '19.7 万字',
      total_read_minutes: 71,
      total_estimated_hours: 1.2,
    },
    monographs: [rlBook, embodiedBook],
    generated_at: '2026-12-19T15:00:00Z',
  };
}

describe('Wave 8 SeriesCollections pure utilities: progress sync & batch offline vault caching', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('formats word counts cleanly and syncs curriculum vs original chapter progress bidirectionally', () => {
    expect(formatWordCountLabel(184000)).toBe('18.4 万字');
    expect(formatWordCountLabel(6500)).toBe('6,500 字');

    const bookshelf = makeSampleBookshelf();
    const [rlBook, embBook] = bookshelf.monographs;

    // Toggle curriculum chapter -> stored in learningProgress.ts
    const r1 = toggleChapterProgress(embBook.chapters[0]);
    expect(r1.completed).toBe(true);
    expect(isLessonCompleted('embodied-zero-to-vla', 1)).toBe(true);
    expect(readCompletedLessonKeys()).toEqual(['embodied-zero-to-vla:1']);

    // Toggle original article chapter -> stored in ROADMAP_EXTRA_PROGRESS_KEY, NOT curriculum storage
    const r2 = toggleChapterProgress(rlBook.chapters[0]);
    expect(r2.completed).toBe(true);
    expect(localStorage.getItem(LEARNING_PROGRESS_STORAGE_KEY)).toBe(
      JSON.stringify(['embodied-zero-to-vla:1']),
    );
    expect(localStorage.getItem(ROADMAP_EXTRA_PROGRESS_KEY)).toBe(JSON.stringify(['article:101']));

    // Progress percentage & next unread chapter calculation
    const currSet = new Set(readCompletedLessonKeys());
    const extraSet = new Set(readRoadmapExtraKeys());
    const rlProg = computeMonographProgress(rlBook, currSet, extraSet);
    expect(rlProg).toEqual({ completed: 1, total: 2, percent: 50 });
    expect(getNextUnreadChapter(rlBook, currSet, extraSet)?.chapter_id).toBe('article:102');

    const embProg = computeMonographProgress(embBook, currSet, extraSet);
    expect(embProg).toEqual({ completed: 1, total: 2, percent: 50 });
    expect(getNextUnreadChapter(embBook, currSet, extraSet)?.chapter_id).toBe('hotspot:502');
  });

  it('batches an entire monograph into Offline Vault with progress callbacks', async () => {
    const bookshelf = makeSampleBookshelf();
    const rlBook = bookshelf.monographs[0];
    const progressEvents: number[] = [];

    const mockSaver = vi.fn(async (input) => {
      const meta: OfflineVaultItemMeta = {
        key: `${input.kind}:${input.id}`,
        kind: input.kind,
        id: input.id,
        title: input.title || 'untitled',
        savedAt: '2026-12-19T15:00:00Z',
        sizeBytes: 12000,
        imageUrls: [],
        routePath: input.kind === 'article' ? `/articles/${input.id}` : `/hotspots/${input.id}`,
        cacheUrls: [],
      };
      return meta;
    });

    const result = await cacheMonographToOfflineVault(rlBook, {
      concurrency: 2,
      saver: mockSaver,
      onProgress: (p) => progressEvents.push(p.completed),
    });

    expect(result.cancelled).toBe(false);
    expect(result.failedIds).toEqual([]);
    expect(result.saved).toHaveLength(2);
    expect(mockSaver).toHaveBeenCalledTimes(2);
    expect(progressEvents[progressEvents.length - 1]).toBe(2);
  });
});

describe('Wave 8 SeriesCollections.tsx UI integration & React Error #310 Hooks-Order Guard', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    host.remove();
  });

  it('renders SVG geometric monograph covers, sets exact SEO title, opens TOC drawer, syncs learningProgress, and dispatches offline vault event', async () => {
    const mockResp = makeSampleBookshelf();
    vi.spyOn(api, 'get').mockResolvedValueOnce({ data: mockResp } as never);

    const vaultDispatched: CustomEvent[] = [];
    const onVaultEvent = (e: Event) => vaultDispatched.push(e as CustomEvent);
    window.addEventListener(OFFLINE_VAULT_EVENT, onVaultEvent);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/collections'] },
          React.createElement(ToastProvider, null, React.createElement(SeriesCollections)),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    // 1. Exact page title & SVG academic covers rendered
    expect(document.title).toBe('技术专著与专栏书架 · DevLog');
    expect(host.textContent).toContain('强化学习数学基石与大模型后训练');
    expect(host.textContent).toContain('18.4 万字');
    expect(
      host.querySelector('[data-testid="monograph-cover-svg-monograph-rl-foundations"]'),
    ).not.toBeNull();
    expect(
      host.querySelector('[data-testid="monograph-cover-svg-curriculum-embodied-zero-to-vla"]'),
    ).not.toBeNull();

    // 2. Open curriculum monograph drawer & verify TOC + sequential reading + /deck link
    const openEmbBtn = host.querySelector(
      '[data-open-monograph="curriculum-embodied-zero-to-vla"]',
    ) as HTMLButtonElement;
    expect(openEmbBtn).not.toBeNull();
    await act(async () => {
      openEmbBtn.click();
    });

    const drawer = host.querySelector('[data-testid="monograph-toc-drawer"]');
    expect(drawer).not.toBeNull();
    const startLink = host.querySelector(
      '[data-testid="drawer-start-reading"]',
    ) as HTMLAnchorElement;
    expect(startLink?.getAttribute('href')).toBe('/hotspots/501');

    const deckLink = host.querySelector('[data-testid="drawer-jump-deck"]') as HTMLAnchorElement;
    expect(deckLink?.getAttribute('href')).toBe('/deck');

    // 3. Toggle lesson 1 check-in -> immediately reflected in learningProgress.ts & advances next unread to Lesson 2
    const toggleBtn = host.querySelector(
      '[data-toggle-chapter="hotspot:501"]',
    ) as HTMLButtonElement;
    expect(toggleBtn).not.toBeNull();
    await act(async () => {
      toggleBtn.click();
    });
    expect(isLessonCompleted('embodied-zero-to-vla', 1)).toBe(true);
    expect(startLink?.getAttribute('href')).toBe('/hotspots/502');

    // 4. Open Offline Vault modal event dispatched cleanly
    const openVaultBtn = host.querySelector(
      '[data-testid="drawer-open-vault-modal"]',
    ) as HTMLButtonElement;
    expect(openVaultBtn).not.toBeNull();
    await act(async () => {
      openVaultBtn.click();
    });
    expect(vaultDispatched.length).toBeGreaterThanOrEqual(1);
    expect(vaultDispatched[0].detail).toEqual({
      tab: 'packs',
      trackKey: 'embodied-zero-to-vla',
    });

    window.removeEventListener(OFFLINE_VAULT_EVENT, onVaultEvent);
    await act(async () => {
      root.unmount();
    });
  });

  it('ensures NO top-level React hook appears after any early return in SeriesCollections.tsx', () => {
    const fullPath = path.join(FRONTEND_ROOT, 'pages/SeriesCollections.tsx');
    const src = fs.readFileSync(fullPath, 'utf-8');
    const lines = src.split(/\r?\n/);

    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta|Toast|SearchParams)\s*(?:<[^>]*>)?\s*\(/;

    const mainCompStart = lines.findIndex((line) =>
      /^const\s+SeriesCollections\s*:\s*React\.FC/.test(line),
    );
    expect(mainCompStart).toBeGreaterThanOrEqual(0);

    let firstEarlyReturnLine = -1;
    for (let i = mainCompStart + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^};/.test(line)) break;

      if (firstEarlyReturnLine === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(line)) {
        const snippet = lines.slice(i, i + 4).join('\n');
        if (/\breturn\s*(?:\(|<|null\b)/.test(snippet)) {
          firstEarlyReturnLine = i;
          continue;
        }
      }

      if (firstEarlyReturnLine !== -1 && HOOK_CALL_RE.test(line)) {
        throw new Error(
          `React Error #310 hazard in SeriesCollections.tsx:${i + 1}: Hook "${line.trim()}" appears after early return at line ${firstEarlyReturnLine + 1}`,
        );
      }
    }
  });
});
