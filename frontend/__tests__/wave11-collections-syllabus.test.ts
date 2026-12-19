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
  MonographSyllabusResponse,
  MonographVolume,
  buildMonographGuideFilename,
  buildMonographSyllabusMarkdown,
} from '../pages/SeriesCollections';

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
    description: '完整收录站长手推强化学习核心系列。',
    discipline: 'Reinforcement Learning',
    accent: 'violet',
    cover_motif: 'lattice',
    difficulty: '入门 → 硬核',
    deck_track: 'rl-combo',
    roadmap_id: 'rl-post-training-mastery',
    chapter_count: 2,
    planned_chapters: 2,
    total_words: 11600,
    total_words_label: '1.2 万字',
    total_read_minutes: 30,
    total_estimated_hours: 0.5,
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
        word_count: 5400,
        read_time_minutes: 14,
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
        title: '【强化学习】11 从 PPO 到 GRPO 与 DPO 大模型后训练演进',
        slug: 'rl-11',
        summary: '无 Critic 组内相对优势与偏好对齐。',
        url: '/articles/102',
        category: '强化学习',
        tags: ['GRPO', 'PPO', 'DPO'],
        word_count: 6200,
        read_time_minutes: 16,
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

  return {
    summary: {
      total_monographs: 1,
      original_monographs: 1,
      curriculum_monographs: 0,
      total_chapters: 2,
      original_chapter_count: 2,
      curriculum_published_count: 0,
      curriculum_planned_count: 56,
      total_words: 11600,
      total_words_label: '1.2 万字',
      total_read_minutes: 30,
      total_estimated_hours: 0.5,
    },
    monographs: [rlBook],
    generated_at: '2026-12-19T16:00:00Z',
  };
}

function makeSampleSyllabus(): MonographSyllabusResponse {
  const { chapters: _omit, ...monographMeta } = makeSampleBookshelf().monographs[0];
  return {
    monograph: monographMeta,
    syllabus_stats: {
      chapter_count: 2,
      planned_chapters: 2,
      total_words: 11600,
      total_words_label: '1.2 万字',
      total_read_minutes: 30,
      total_estimated_hours: 0.5,
      enriched_chapters: 1,
      total_insights: 4,
      total_feynman_questions: 4,
      top_tags: ['强化学习', '贝尔曼方程', 'GRPO', 'PPO'],
    },
    chapters: [
      {
        chapter_id: 'article:101',
        entity_id: 101,
        kind: 'article',
        chapter_number: 1,
        lesson_index: 1,
        title: '【强化学习】1 马尔可夫决策过程与贝尔曼最优方程',
        slug: 'rl-01',
        url: '/articles/101',
        category: '强化学习',
        tags: ['强化学习', '贝尔曼方程'],
        word_count: 5400,
        word_count_label: '5,400 字',
        read_time_minutes: 14,
        difficulty_level: 'intermediate',
        review_score: null,
        series_key: null,
        progress_key: 'article:101',
        published_at: '2026-10-01T00:00:00Z',
        executive_summary:
          '以状态转移矩阵为核心刻画 MDP 五元组；通过压缩映射定理证明贝尔曼最优算子存在唯一不动点。',
        key_insights: [
          '以状态转移矩阵为核心刻画 MDP 五元组',
          '通过压缩映射定理证明贝尔曼最优算子存在唯一不动点',
        ],
        feynman_questions: [
          '为什么折扣因子 gamma < 1 是贝尔曼最优算子构成压缩映射的充分条件？',
          '状态价值函数 V*(s) 与动作价值函数 Q*(s,a) 如何互相转换？',
        ],
        intro_source: 'ai_intro',
        questions_source: 'ai_intro',
        learning_goal: null,
      },
      {
        chapter_id: 'article:102',
        entity_id: 102,
        kind: 'article',
        chapter_number: 2,
        lesson_index: 2,
        title: '【强化学习】11 从 PPO 到 GRPO 与 DPO 大模型后训练演进',
        slug: 'rl-11',
        url: '/articles/102',
        category: '强化学习',
        tags: ['GRPO', 'PPO', 'DPO'],
        word_count: 6200,
        word_count_label: '6,200 字',
        read_time_minutes: 16,
        difficulty_level: 'advanced',
        review_score: null,
        series_key: null,
        progress_key: 'article:102',
        published_at: '2026-11-12T00:00:00Z',
        executive_summary:
          'GRPO 用组内相对奖励均值基线替代独立 Critic 网络，将显存峰值近乎减半。',
        key_insights: [
          'GRPO 用组内相对奖励均值基线替代独立 Critic 网络',
          'DPO 将 RLHF 奖励最大化重参数化为闭式偏好对数似然',
        ],
        feynman_questions: [
          '不看原文推导，你能否讲清 GRPO 省去 Critic 网络后如何控制策略梯度方差？',
          '在 DPO 与在线 PPO/GRPO 之间，离线偏好数据的分布偏移会在什么场景下暴露短板？',
        ],
        intro_source: 'summary',
        questions_source: 'generated',
        learning_goal: null,
      },
    ],
    generated_at: '2026-12-19T16:00:00Z',
  };
}

describe('Wave 11 Monograph Executive Syllabus pure utilities & Markdown export', () => {
  it('builds sanitized guide filenames and complete Obsidian/Notion-ready Markdown study guides', () => {
    const syllabus = makeSampleSyllabus();
    const filename = buildMonographGuideFilename({
      volume_code: 'VOL. 01',
      title: '强化学习:数学基石/大模型后训练',
    });
    expect(filename).toBe('VOL01-强化学习-数学基石-大模型后训练-全书精读讲义.md');
    expect(filename.endsWith('.md')).toBe(true);

    const md = buildMonographSyllabusMarkdown(syllabus, {
      siteOrigin: 'https://blog.qianxi7988.me',
      extraKeys: new Set(['article:101']),
      checkedQuestionIds: new Set(['article:101::q0']),
      exportedAt: '2026-12-19T16:05:00Z',
    });

    // Frontmatter & Cover Metadata
    expect(md).toContain('---');
    expect(md).toContain('title: "《强化学习数学基石与大模型后训练》全书精华学习讲义"');
    expect(md).toContain('volume: "VOL. 01"');
    expect(md).toContain('estimated_hours: 0.5');
    expect(md).toContain('source_url: "https://blog.qianxi7988.me/collections?book=monograph-rl-foundations"');

    // TOC Tree with read state & permanent URLs
    expect(md).toContain('## 📑 全书章节知识递进目录树');
    expect(md).toContain('- [x] **CH. 01** 【强化学习】1 马尔可夫决策过程与贝尔曼最优方程');
    expect(md).toContain('[阅读完整原文](https://blog.qianxi7988.me/articles/101)');
    expect(md).toContain('- [ ] **CH. 02** 【强化学习】11 从 PPO 到 GRPO 与 DPO 大模型后训练演进');
    expect(md).toContain('[阅读完整原文](https://blog.qianxi7988.me/articles/102)');

    // 30s Executive Insights & Feynman Self-Check Questions
    expect(md).toContain('#### 30s 核心结论');
    expect(md).toContain('压缩映射定理');
    expect(md).toContain('GRPO 用组内相对奖励均值基线替代独立 Critic 网络');
    expect(md).toContain('#### 🧠 费曼自测思考题');
    expect(md).toContain('- [x] 为什么折扣因子 gamma < 1 是贝尔曼最优算子构成压缩映射的充分条件？');
    expect(md).toContain('- [ ] 状态价值函数 V*(s) 与动作价值函数 Q*(s,a) 如何互相转换？');

    // End-of-book consolidated Feynman self-check list
    expect(md).toContain('## ✅ 全书费曼终极自检清单');
    expect(md).toContain('- [x] **CH01-Q1**：为什么折扣因子 gamma < 1');
    expect(md).toContain('- [ ] **CH02-Q4**：在 DPO 与在线 PPO/GRPO 之间');
  });
});

describe('Wave 11 SeriesCollections.tsx Executive Syllabus UI & Export Integration', () => {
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

  it('switches into Executive Syllabus view, caches syllabus API, toggles Feynman self-check, and exports .md file', async () => {
    const bookshelfResp = makeSampleBookshelf();
    const syllabusResp = makeSampleSyllabus();

    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/collections/bookshelf') {
        return { data: bookshelfResp } as never;
      }
      if (url === '/collections/bookshelf/monograph-rl-foundations/syllabus') {
        return { data: syllabusResp } as never;
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const createdBlobs: Blob[] = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob) => {
      createdBlobs.push(blob);
      return 'blob:mock-study-guide';
    }) as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = vi.fn();

    let downloadedName = '';
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === 'a') {
        vi.spyOn(el as HTMLAnchorElement, 'click').mockImplementation(() => {
          downloadedName = (el as HTMLAnchorElement).download;
        });
      }
      return el;
    }) as typeof document.createElement);

    try {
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

      // 1. Click card shortcut "精华大纲" to open drawer straight in Syllabus mode
      const openSyllabusBtn = host.querySelector(
        '[data-open-syllabus="monograph-rl-foundations"]',
      ) as HTMLButtonElement;
      expect(openSyllabusBtn).not.toBeNull();

      await act(async () => {
        openSyllabusBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
      });

      const syllabusPanel = host.querySelector('[data-testid="monograph-syllabus-panel"]');
      expect(syllabusPanel).not.toBeNull();
      expect(syllabusPanel?.textContent).toContain('压缩映射定理');
      expect(syllabusPanel?.textContent).toContain('为什么折扣因子 gamma < 1');
      expect(syllabusPanel?.textContent).toContain('GRPO 用组内相对奖励均值基线替代独立 Critic 网络');
      expect(host.querySelectorAll('[data-syllabus-chapter]').length).toBe(2);

      // 2. Toggle a Feynman self-check question
      const feynmanBtn = host.querySelector(
        '[data-feynman-toggle="article:101::q0"]',
      ) as HTMLButtonElement;
      expect(feynmanBtn).not.toBeNull();
      await act(async () => {
        feynmanBtn.click();
      });

      // 3. Switch to TOC and back to Syllabus -> should use client cache (no extra syllabus fetch)
      const tocTab = host.querySelector('[data-testid="drawer-tab-toc"]') as HTMLButtonElement;
      const sylTab = host.querySelector('[data-testid="drawer-tab-syllabus"]') as HTMLButtonElement;
      await act(async () => {
        tocTab.click();
      });
      expect(host.querySelector('[data-testid="monograph-syllabus-panel"]')).toBeNull();
      await act(async () => {
        sylTab.click();
      });
      expect(host.querySelector('[data-testid="monograph-syllabus-panel"]')).not.toBeNull();

      const syllabusCalls = getSpy.mock.calls.filter(
        ([url]) => url === '/collections/bookshelf/monograph-rl-foundations/syllabus',
      );
      expect(syllabusCalls).toHaveLength(1);

      // 4. Click "一键导出《全书精华学习讲义 (.md)》" and inspect generated Markdown Blob
      const exportBtn = host.querySelector(
        '[data-testid="drawer-export-syllabus-md"]',
      ) as HTMLButtonElement;
      expect(exportBtn).not.toBeNull();
      await act(async () => {
        exportBtn.click();
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(downloadedName).toBe('VOL01-强化学习数学基石与大模型后训练-全书精读讲义.md');
      expect(createdBlobs.length).toBe(1);
      const exportedText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(createdBlobs[0]);
      });
      expect(exportedText).toContain('# 《强化学习数学基石与大模型后训练》全书精华学习讲义');
      expect(exportedText).toContain('- [x] 为什么折扣因子 gamma < 1');
      expect(exportedText).toContain('## ✅ 全书费曼终极自检清单');

      await act(async () => {
        root.unmount();
      });
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('enforces React Error #310 Hooks-Order Guard across all hooks in SeriesCollections.tsx', () => {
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
