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
import type { LearningPath } from '../api/hotspots';
import type { BookmarkItem } from '../api/users';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
import {
  AIHOT_STARRED_STORAGE_KEY,
  PASSPORT_SCHEMA,
} from '../components/archives/passportStorage';
import { recordRecentVisit } from '../utils/commandHistory';
import {
  LEARNING_PROGRESS_STORAGE_KEY,
  setLessonCompleted,
} from '../utils/learningProgress';
import {
  OFFLINE_VAULT_INDEX_KEY,
  writeVaultIndex,
} from '../utils/offlineVault';
import {
  PROMPT_FORKS_STORAGE_KEY,
  savePromptFork,
} from '../utils/promptTemplates';
import {
  READER_NOTES_STORAGE_KEY,
  addDocNote,
} from '../utils/readerNotes';
import {
  DAY_MS,
  SRS_CUSTOM_CARDS_STORAGE_KEY,
  SRS_PROGRESS_STORAGE_KEY,
  SRS_STATS_STORAGE_KEY,
  addCustomCard,
  reviewCard,
  writeSrsProgress,
} from '../utils/srsScheduler';
import {
  ROADMAP_EXTRA_PROGRESS_KEY,
  type RoadmapTrack,
} from '../utils/studyCalendar';
import {
  WORKSPACE_MEMOS_STORAGE_KEY,
  addWorkspaceMemo,
  aggregateWorkspaceSnapshot,
  buildObsidianKnowledgeBundleMarkdown,
  computeNextStudyRecommendation,
  deleteWorkspaceNoteEntry,
  exportWorkspaceBackupJson,
  extractMemoTags,
  importWorkspaceBackupJson,
  parseReaderDocKey,
  readWorkspaceMemos,
  removeStarredItem,
  searchWorkspaceNotes,
  togglePinWorkspaceMemo,
  updateWorkspaceNoteEntry,
} from '../utils/workspaceAggregator';

const MOCK_ROADMAP_TRACKS: RoadmapTrack[] = [
  {
    id: 'llm-inference',
    code: 'R1',
    title: '大模型推理引擎通关路线',
    subtitle: '从 KV Cache 到 FlashAttention',
    description: '系统掌握 LLM 推理优化',
    icon: 'cpu',
    accent: 'sky',
    difficulty: '进阶',
    badge: { id: 'b1', title: '推理架构师', icon: 'cpu', description: '完成推理路线' },
    series_keys: ['llm-arch-inference'],
    stats: {
      total_nodes: 3,
      article_count: 1,
      curriculum_count: 2,
      curriculum_published: 2,
      hotspot_count: 0,
      lab_count: 0,
      forum_count: 0,
      estimated_minutes: 60,
      estimated_hours: 1,
    },
    stages: [
      {
        stage_id: 's1',
        stage_number: 1,
        stage_key: 'foundations',
        title: '核心原理',
        subtitle: 'KV Cache 基础',
        node_count: 2,
        estimated_minutes: 40,
        nodes: [
          {
            node_id: 'article:10',
            kind: 'article',
            entity_id: 10,
            title: 'KV Cache 显存推导详解',
            summary: '显存公式拆解',
            url: '/articles/10',
            badge: '原创',
            category: 'AI基础设施',
            tags: ['KV Cache'],
            published: true,
            estimated_minutes: 20,
            difficulty_level: '进阶',
            progress_key: 'article:10',
          },
          {
            node_id: 'curriculum:llm-arch-inference:1',
            kind: 'curriculum',
            entity_id: 101,
            title: '第 1 讲：MLA 与 GQA 对比',
            summary: '注意力压缩',
            url: '/hotspots/101',
            badge: '专栏',
            category: 'AI基础设施',
            tags: ['MLA'],
            published: true,
            estimated_minutes: 20,
            difficulty_level: '进阶',
            series_key: 'llm-arch-inference',
            lesson_order: 1,
            progress_key: 'llm-arch-inference:1',
          },
        ],
      },
      {
        stage_id: 's2',
        stage_number: 2,
        stage_key: 'advanced',
        title: '工程实践',
        subtitle: 'PagedAttention',
        node_count: 1,
        estimated_minutes: 20,
        nodes: [
          {
            node_id: 'curriculum:llm-arch-inference:2',
            kind: 'curriculum',
            entity_id: 102,
            title: '第 2 讲：PagedAttention 内存管理',
            summary: 'vLLM 核心设计',
            url: '/hotspots/102',
            badge: '专栏',
            category: 'AI基础设施',
            tags: ['vLLM'],
            published: true,
            estimated_minutes: 20,
            difficulty_level: '硬核',
            series_key: 'llm-arch-inference',
            lesson_order: 2,
            progress_key: 'llm-arch-inference:2',
          },
        ],
      },
    ],
  },
];

const MOCK_LEARNING_PATHS: LearningPath[] = [
  {
    series_key: 'agent-engineering',
    title: 'AI Agent 工程实战体系',
    subtitle: '工具调用与多智能体',
    total_lessons: 3,
    published_count: 3,
    completed: false,
    primary_category: 'AI开发',
    lessons: [
      { id: 201, title: '第 1 讲：ReAct 与工具调用协议', slug: 'agent-1', lesson_order: 1 },
      { id: 202, title: '第 2 讲：长程记忆与上下文工程', slug: 'agent-2', lesson_order: 2 },
      { id: 203, title: '第 3 讲：多智能体编排与只读沙箱', slug: 'agent-3', lesson_order: 3 },
    ],
  },
];

describe('Wave 9 Personal Research Workspace Aggregator (workspaceAggregator.ts)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('recovers gracefully from corrupted JSON across all localStorage keys without throwing', () => {
    const corruptedKeys = [
      READER_NOTES_STORAGE_KEY,
      SRS_PROGRESS_STORAGE_KEY,
      SRS_CUSTOM_CARDS_STORAGE_KEY,
      SRS_STATS_STORAGE_KEY,
      LEARNING_PROGRESS_STORAGE_KEY,
      ROADMAP_EXTRA_PROGRESS_KEY,
      PROMPT_FORKS_STORAGE_KEY,
      AIHOT_STARRED_STORAGE_KEY,
      OFFLINE_VAULT_INDEX_KEY,
      WORKSPACE_MEMOS_STORAGE_KEY,
    ];
    for (const key of corruptedKeys) {
      window.localStorage.setItem(key, '{broken-json:::[}');
    }

    const snap = aggregateWorkspaceSnapshot();
    expect(snap.srs.dueCount).toBe(0);
    expect(snap.srs.customCardsCount).toBe(0);
    expect(snap.learning.completedLessons).toBe(0);
    expect(snap.learning.totalLessons).toBe(56);
    expect(snap.notes).toEqual([]);
    expect(snap.promptForks).toEqual([]);
    expect(snap.reading.starredItems).toEqual([]);
    expect(snap.reading.vaultItems).toEqual([]);
    expect(snap.learning.nextRecommendation.url).toContain('/constellation');
  });

  it('calculates SM-2 due count accurately for tracked due cards, mastered cards, and new custom cards', () => {
    const baseTime = Date.UTC(2026, 11, 19, 10, 0, 0);

    // 1. Add two custom cards: one reviewed as Easy (mastered/future), one brand new (due)
    const { created: customReviewed } = addCustomCard(
      { question: '什么是 RoPE 旋转位置编码？', answer: '通过复数旋转注入相对位置' },
      baseTime,
    );
    addCustomCard(
      { question: 'GRPO 相比 PPO 省去了什么模块？', answer: '省去了独立的 Critic/Value 网络' },
      baseTime,
    );
    reviewCard(customReviewed.id, 4, baseTime); // interval = 6 days -> not due at baseTime + 1 day

    // 2. Add one overdue tracked card
    const currentProgress = JSON.parse(
      window.localStorage.getItem(SRS_PROGRESS_STORAGE_KEY) || '{}',
    );
    currentProgress['foundation:kv-cache'] = {
      cardId: 'foundation:kv-cache',
      easinessFactor: 2.5,
      intervalDays: 3,
      repetitions: 1,
      nextReviewAt: baseTime - 1000, // already due
      lastReviewedAt: baseTime - 3 * DAY_MS,
      lapses: 0,
      lastRating: 3,
    };
    writeSrsProgress(currentProgress);

    const snap = aggregateWorkspaceSnapshot({ nowMs: baseTime + 60_000 });
    // due = 1 overdue tracked card + 1 brand new custom card = 2
    expect(snap.srs.dueCount).toBe(2);
    expect(snap.srs.customCardsCount).toBe(2);
    expect(snap.srs.newCustomCount).toBe(1);
    expect(snap.srs.totalCards).toBe(3);
    expect(snap.srs.reviewedToday).toBe(1);
    expect(snap.srs.streakDays).toBe(1);
  });

  it('recommends the exact next uncompleted roadmap node or curriculum lesson based on user progress', () => {
    // Case 1: Partially completed roadmap -> recommends next uncompleted node in that roadmap
    const recRoadmap = computeNextStudyRecommendation({
      curriculumKeys: new Set(['llm-arch-inference:1']),
      roadmapExtraKeys: new Set(['article:10']),
      roadmapTracks: MOCK_ROADMAP_TRACKS,
      learningPaths: MOCK_LEARNING_PATHS,
    });
    expect(recRoadmap.source).toBe('roadmap');
    expect(recRoadmap.title).toContain('PagedAttention');
    expect(recRoadmap.url).toBe('/hotspots/102');
    expect(recRoadmap.completedCount).toBe(2);
    expect(recRoadmap.totalCount).toBe(3);

    // Case 2: All roadmap nodes completed -> celebrates completion and routes to /deck
    const recAllDone = computeNextStudyRecommendation({
      curriculumKeys: new Set(['llm-arch-inference:1', 'llm-arch-inference:2']),
      roadmapExtraKeys: new Set(['article:10']),
      roadmapTracks: MOCK_ROADMAP_TRACKS,
    });
    expect(recAllDone.source).toBe('completed');
    expect(recAllDone.url).toBe('/deck');
    expect(recAllDone.progressPercent).toBe(100);

    // Case 3: No roadmap data, partial curriculum -> recommends exact published lesson ID
    const recCurriculum = computeNextStudyRecommendation({
      curriculumKeys: new Set(['agent-engineering:1']),
      roadmapExtraKeys: new Set(),
      learningPaths: MOCK_LEARNING_PATHS,
    });
    expect(recCurriculum.source).toBe('curriculum');
    expect(recCurriculum.title).toContain('第 2 讲');
    expect(recCurriculum.url).toBe('/hotspots/202');
  });

  it('aggregates cross-document reader notes, quotes, and quick capture memos with full-text search & in-place edit/delete', () => {
    // Seed local doc titles via recent visits & offline vault
    recordRecentVisit({
      path: '/articles/42',
      title: 'FlashAttention-3 异步流水线剖析',
      type: 'article',
    });
    writeVaultIndex([
      {
        key: 'hotspot:88',
        kind: 'hotspot',
        id: 88,
        title: 'DeepSeek-V4 MLA 架构深潜',
        savedAt: '2026-12-19T08:00:00.000Z',
        sizeBytes: 24576,
        imageUrls: [],
        routePath: '/hotspots/88',
        cacheUrls: [],
      },
    ]);

    addDocNote('article', 42, {
      kind: 'note',
      heading: 'Warp Specialization',
      content: 'Producer 与 Consumer Warp 分离后显著掩盖了 TMA 访存延迟。',
    });
    addDocNote('hotspot', 88, {
      kind: 'quote',
      heading: '低秩键值压缩',
      quote: 'MLA 将 KV 投影到低维潜在空间，显存占用降至标准 MHA 的 7%。',
      content: '需结合吸收矩阵推导解码阶段 FLOPs。',
    });

    const { created: memo } = addWorkspaceMemo({
      content: '明天复现一下 #GRPO 组内归一化梯度方差实验 #RL',
      tags: ['实验待办'],
    });
    expect(memo).not.toBeNull();
    expect(extractMemoTags('测试 #RAG 与 #Agent-Ops 标签')).toEqual(['RAG', 'Agent-Ops']);

    const snap = aggregateWorkspaceSnapshot();
    expect(snap.notedDocsCount).toBe(2);
    expect(snap.readerNotesCount).toBe(1);
    expect(snap.quotesCount).toBe(1);
    expect(snap.memosCount).toBe(1);
    expect(snap.notes.length).toBe(3);

    // Verify resolved doc titles
    const articleNote = snap.notes.find((n) => n.docKey === 'article:42');
    const hotspotQuote = snap.notes.find((n) => n.docKey === 'hotspot:88');
    expect(articleNote?.docTitle).toBe('FlashAttention-3 异步流水线剖析');
    expect(hotspotQuote?.docTitle).toBe('DeepSeek-V4 MLA 架构深潜');

    // Full-text multi-token search
    expect(searchWorkspaceNotes(snap.notes, 'TMA 延迟', 'all')).toHaveLength(1);
    expect(searchWorkspaceNotes(snap.notes, 'MLA', 'quote')).toHaveLength(1);
    expect(searchWorkspaceNotes(snap.notes, 'MLA', 'memo')).toHaveLength(0);
    expect(searchWorkspaceNotes(snap.notes, 'GRPO 实验待办', 'memo')).toHaveLength(1);

    // Pin memo moves it to top
    togglePinWorkspaceMemo(memo!.id);
    expect(readWorkspaceMemos()[0].pinned).toBe(true);

    // In-place update & delete
    updateWorkspaceNoteEntry(articleNote!, '已补充 Warp 调度实测数据');
    const afterUpdate = aggregateWorkspaceSnapshot();
    expect(
      afterUpdate.notes.find((n) => n.id === articleNote!.id)?.content,
    ).toBe('已补充 Warp 调度实测数据');

    deleteWorkspaceNoteEntry(articleNote!);
    deleteWorkspaceNoteEntry(afterUpdate.notes.find((n) => n.source === 'memo')!);
    const afterDelete = aggregateWorkspaceSnapshot();
    expect(afterDelete.notes).toHaveLength(1);
    expect(afterDelete.memosCount).toBe(0);
  });

  it('merges cloud bookmarks, AIHot starred items, offline vault, and supports unstarring', () => {
    window.localStorage.setItem(
      AIHOT_STARRED_STORAGE_KEY,
      JSON.stringify({
        'item-1': {
          id: 'item-1',
          title: 'OpenAI 发布新推理基准',
          originalUrl: 'https://example.com/news/1',
          sourceName: 'HackerNews',
          categoryLabel: '模型',
          publishedAt: '2026-12-19T06:00:00Z',
        },
      }),
    );

    const cloudBookmarks: BookmarkItem[] = [
      {
        id: 1,
        target_type: 'article',
        target_id: 7,
        title: 'Triton 算子融合实战手册',
        summary: '从零写出高吞吐 fused kernel',
        link: '/articles/7',
        created_at: '2026-12-18T12:00:00Z',
      },
    ];

    const snap = aggregateWorkspaceSnapshot({ cloudBookmarks });
    expect(snap.reading.cloudBookmarks).toHaveLength(1);
    expect(snap.reading.starredItems).toHaveLength(1);
    expect(snap.reading.starredItems[0].url).toBe('https://example.com/news/1');
    expect(snap.reading.totalSavedCount).toBe(2);

    removeStarredItem('item-1');
    const afterUnstar = aggregateWorkspaceSnapshot({ cloudBookmarks });
    expect(afterUnstar.reading.starredItems).toHaveLength(0);
    expect(afterUnstar.reading.totalSavedCount).toBe(1);
  });

  it('generates structured Obsidian/Logseq Markdown bundle with YAML frontmatter and callouts', () => {
    setLessonCompleted('agent-engineering', 1, true);
    addDocNote('hotspot', 301, {
      kind: 'quote',
      heading: '核心架构',
      quote: 'Agentic-SAG2 通过零向量超图实现多跳证据检索。',
      content: '适合低内存边缘部署。',
    });
    addWorkspaceMemo({ content: '对比 #SAG2 与传统向量库召回率' });
    savePromptFork({
      sourcePromptId: 9,
      sourceTitle: '论文精读助手',
      sourceCategory: 'Research',
      sourceContent: '请总结 {{paper}}',
      title: '论文精读助手 · 硬核公式版',
      content: '请提取 {{paper}} 的核心定理、边界假设与消融实验表。',
      note: '强调消融实验细节',
    });

    const snap = aggregateWorkspaceSnapshot({
      titleLookup: { 'hotspot:301': 'Agentic-SAG2 论文精读' },
    });
    const md = buildObsidianKnowledgeBundleMarkdown(snap, {
      exportedAt: '2026-12-19T12:00:00.000Z',
    });

    expect(md.startsWith('---\n')).toBe(true);
    expect(md).toContain('schema: "devlog.obsidian_bundle.v1"');
    expect(md).toContain('completed_lessons: 1');
    expect(md).toContain('> [!summary] 知识资产全景快照');
    expect(md).toContain('## 💡 全局科研灵感闪念');
    expect(md).toContain('#SAG2');
    expect(md).toContain('### [Agentic-SAG2 论文精读](https://blog.qianxi7988.me/hotspots/301)');
    expect(md).toContain('> [!quote] 划词摘录 · 核心架构');
    expect(md).toContain('## 🍴 我的派生 Prompt 模板仓');
    expect(md).toContain('论文精读助手 · 硬核公式版');
    expect(md).not.toContain('undefined');
  });

  it('exports and imports full workspace JSON backup with Geek Passport v1 compatibility and lossless merge', () => {
    setLessonCompleted('embodied-zero-to-vla', 1, true);
    addDocNote('article', 5, { kind: 'note', content: '设备 A 的原始笔记' });
    addWorkspaceMemo({ content: '设备 A 的研究闪念 #VLA' });
    addCustomCard({ question: 'VLA 全称是什么？', answer: 'Vision-Language-Action' });
    window.localStorage.setItem(ROADMAP_EXTRA_PROGRESS_KEY, JSON.stringify(['article:5']));

    const backupJson = exportWorkspaceBackupJson();
    const parsed = JSON.parse(backupJson);
    expect(parsed.schema).toBe(PASSPORT_SCHEMA);
    expect(parsed.workspace_extensions.workspace_memos).toHaveLength(1);
    expect(parsed.workspace_extensions.srs_custom_cards).toHaveLength(1);

    // Simulate another device with its own data, then lossless merge
    window.localStorage.clear();
    setLessonCompleted('rl-post-training', 2, true);
    addWorkspaceMemo({ content: '设备 B 已有闪念 #RL' });

    const mergeRes = importWorkspaceBackupJson(backupJson, 'merge');
    expect(mergeRes.ok).toBe(true);
    expect(mergeRes.stats?.lessons).toBe(2);
    expect(mergeRes.workspaceStats?.memos).toBe(2);
    expect(mergeRes.workspaceStats?.customCards).toBe(1);
    expect(mergeRes.workspaceStats?.roadmapExtra).toBe(1);

    // Replace mode overwrites device B data with backup
    const replaceRes = importWorkspaceBackupJson(backupJson, 'replace');
    expect(replaceRes.ok).toBe(true);
    expect(replaceRes.stats?.lessons).toBe(1);
    expect(replaceRes.workspaceStats?.memos).toBe(1);

    // Invalid JSON / wrong schema rejected safely
    expect(importWorkspaceBackupJson('{bad').ok).toBe(false);
    expect(importWorkspaceBackupJson(JSON.stringify({ schema: 'wrong.v9', data: {} })).ok).toBe(
      false,
    );
  });

  it('validates parseReaderDocKey and ResearchWorkspace component structure (usePageMeta & hooks discipline)', () => {
    expect(parseReaderDocKey('article:12')).toEqual({ docType: 'article', docId: 12 });
    expect(parseReaderDocKey('hotspot:999')).toEqual({ docType: 'hotspot', docId: 999 });
    expect(parseReaderDocKey('article:0')).toBeNull();
    expect(parseReaderDocKey('invalid:12')).toBeNull();
    expect(parseReaderDocKey('article:abc')).toBeNull();

    const pageSource = readFileSync(
      resolve(__dirname, '../pages/ResearchWorkspace.tsx'),
      'utf-8',
    );
    expect(pageSource).toContain("title: '个人科研工作台 · DevLog'");
    expect(pageSource).toContain('export default ResearchWorkspace;');
    expect(pageSource).not.toMatch(/\balert\s*\(/);
    expect(pageSource).not.toMatch(/\bwindow\.confirm\s*\(/);
  });
});

describe('Wave 9 ResearchWorkspace React DOM Integration', () => {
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

  it('renders /workspace focus cabin, sets page title, switches all 4 tabs, and captures a live memo', async () => {
    setLessonCompleted('agent-engineering', 1, true);
    addDocNote('article', 77, {
      kind: 'note',
      content: '工作台端到端渲染测试批注',
    });
    savePromptFork({
      sourcePromptId: 3,
      sourceTitle: '系统架构评审',
      sourceCategory: 'Dev',
      sourceContent: '请评审 {{arch}}',
      title: '系统架构评审 · 极简版',
      content: '请用三点总结 {{arch}} 的瓶颈。',
    });

    vi.spyOn(api, 'get').mockImplementation(async (url: string) => {
      if (url === '/hotspots/paths') {
        return {
          data: {
            phase: 'phase1',
            total_tracks: 1,
            total_lessons: 3,
            published_lessons: 3,
            phase1_completed: true,
            tracks: MOCK_LEARNING_PATHS,
          },
        } as never;
      }
      if (url === '/roadmaps/tracks') {
        return {
          data: {
            summary: {
              total_tracks: 1,
              total_nodes: 3,
              total_articles_in_corpus: 1,
              fused_article_count: 1,
              fused_curriculum_count: 2,
              published_curriculum_count: 2,
              fused_hotspot_count: 0,
              fused_forum_count: 0,
              total_hotspots_in_corpus: 0,
              total_estimated_hours: 1,
            },
            tracks: MOCK_ROADMAP_TRACKS,
            generated_at: '2026-12-19T12:00:00Z',
          },
        } as never;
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

    // Wait a microtask for background promises to settle
    await act(async () => {
      await Promise.resolve();
    });

    expect(document.title).toBe('个人科研工作台 · DevLog');
    expect(container.textContent).toContain('个人 AI 研究工作台');
    expect(container.textContent).toContain('SM-2 今日待复习');
    expect(container.textContent).toContain('工作台端到端渲染测试批注');

    // Capture a live quick memo via form submission
    const textarea = container.querySelector('textarea');
    expect(textarea).not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        'value',
      )?.set;
      setter?.call(textarea, '实时端到端闪念测试 #SecondBrain');
      textarea!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submitBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('记入脑库'),
    );
    expect(submitBtn).toBeDefined();
    await act(async () => {
      submitBtn!.click();
    });
    expect(container.textContent).toContain('实时端到端闪念测试 #SecondBrain');

    // Switch to Tab 2 (Reading), Tab 3 (Prompts), Tab 4 (Export)
    const clickTab = async (label: string) => {
      const btn = Array.from(container.querySelectorAll<HTMLButtonElement>('nav button')).find(
        (b) => b.textContent?.includes(label),
      );
      expect(btn).toBeDefined();
      await act(async () => {
        btn!.click();
      });
    };

    await clickTab('稍后精读与云端书签');
    expect(container.textContent).toContain('离线飞行阅读仓');

    await clickTab('我的派生 Prompt 仓');
    expect(container.textContent).toContain('系统架构评审 · 极简版');

    await clickTab('知识库导出与备份');
    expect(container.textContent).toContain('Obsidian / Logseq 整库知识包');
    expect(container.textContent).toContain('跨设备完整 JSON 档案备份与导入');

    await act(async () => {
      root.unmount();
    });
  });
});
