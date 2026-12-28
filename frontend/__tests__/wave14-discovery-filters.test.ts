import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockArticles = [
  {
    id: 11,
    title: 'FlashAttention-3 速览笔记',
    slug: 'flashattention-3-quick',
    status: 'published' as const,
    is_pinned: false,
    summary: '简洁梳理 WGMMA 与 TMA 异步流水线要点。',
    category: 'GPU 算子',
    published_at: '2026-12-16T08:00:00Z',
    read_time_minutes: 4,
    view_count: 320,
    like_count: 42,
    comment_count: 5,
    author: { id: 1, username: 'qianxi', display_name: '千禧' },
    tags: [{ id: 1, name: 'CUDA', slug: 'cuda' }],
  },
  {
    id: 12,
    title: 'GRPO 后训练优势估计深度精读',
    slug: 'grpo-deep-dive',
    status: 'published' as const,
    is_pinned: false,
    summary: '围绕组内归一化、KL 约束与奖励方差推导 RL 后训练工程落地。',
    category: '强化学习',
    published_at: '2026-12-17T08:00:00Z',
    read_time_minutes: 11,
    view_count: 680,
    like_count: 95,
    comment_count: 14,
    author: { id: 1, username: 'qianxi', display_name: '千禧' },
    tags: [{ id: 2, name: 'RLHF', slug: 'rlhf' }],
  },
  {
    id: 13,
    title: 'MoE 分布式通信与 EP 并行硬核专著',
    slug: 'moe-ep-monograph',
    status: 'published' as const,
    is_pinned: true,
    summary: '端到端拆解 All-to-All 拓扑调度、负载均衡损失与 FP8 量化训练实测。',
    category: '分布式系统',
    published_at: '2026-12-18T08:00:00Z',
    read_time_minutes: 22,
    view_count: 1120,
    like_count: 168,
    comment_count: 27,
    author: { id: 1, username: 'qianxi', display_name: '千禧' },
    tags: [{ id: 3, name: 'MoE', slug: 'moe' }],
  },
];

const mockHotspots = [
  {
    id: 201,
    topic_date: '2026-12-18',
    published_at: '2026-12-18T09:00:00Z',
    title: '速读：轻量级 Token 剪枝微调技巧',
    slug: 'token-pruning-quick',
    summary: '简短实验观察与速度对比。',
    heat_score: 76,
    review_score: 86,
    status: 'published' as const,
    primary_category: '推理优化',
    source_count: 1,
    tags: ['KV-Cache'],
    source_domains: ['arxiv.org'],
  },
  {
    id: 202,
    topic_date: '2026-12-18',
    published_at: '2026-12-18T10:00:00Z',
    title: 'Agentic-SAG2：零向量多跳超图检索精读',
    slug: 'agentic-sag2-deep',
    summary:
      '系统梳理 arXiv:2610.22588v2 的超图邻接索引、多跳验证与零向量检索架构，并对比传统稠密召回在长尾实体上的召回稳定性与延迟表现，给出工程部署建议。',
    heat_score: 98,
    review_score: 94,
    status: 'published' as const,
    primary_category: 'AI Agent',
    difficulty_level: 'intermediate',
    source_count: 4,
    tags: ['SAG2', 'RAG', 'Agent'],
    source_domains: ['arxiv.org', 'github.com'],
  },
  {
    id: 203,
    topic_date: '2026-12-17',
    published_at: '2026-12-17T12:00:00Z',
    title: '第 5 讲：vLLM PagedAttention 与连续批处理硬核全解',
    slug: 'vllm-paged-attention-monograph',
    summary:
      '从显存碎片化根因出发，逐层剖析物理块表映射、Copy-on-Write 前缀共享、Chunked Prefill 调度策略以及多卡张量并行通信重叠的完整数学与系统实现细节，附带完整基准对比与生产调参清单，覆盖高并发长上下文场景的尾延迟治理、显存水位预测、KV Cache 量化精度权衡、投机解码协同调度以及多机 PD 分离拓扑设计。'.repeat(2),
    heat_score: 95,
    review_score: 95,
    status: 'published' as const,
    primary_category: '大模型',
    series_key: 'llm-arch-inference',
    series_title: '大模型底层架构与推理优化',
    lesson_order: 5,
    difficulty_level: 'advanced',
    source_count: 6,
    tags: ['vLLM', 'PagedAttention', 'Inference', 'CUDA', 'Systems'],
    source_domains: ['arxiv.org', 'github.com'],
  },
];

vi.mock('../api/articles', () => ({
  getArticles: vi.fn(async () => ({
    data: mockArticles,
    total: mockArticles.length,
    total_pages: 1,
  })),
  getTags: vi.fn(async () => [
    { id: 1, name: 'CUDA', slug: 'cuda' },
    { id: 2, name: 'RLHF', slug: 'rlhf' },
    { id: 3, name: 'MoE', slug: 'moe' },
  ]),
  prefetchArticleDetail: vi.fn(),
}));

vi.mock('../api/hotspots', () => ({
  getHotspots: vi.fn(async () => ({
    data: mockHotspots,
    total: mockHotspots.length,
    total_pages: 1,
  })),
  getHotspotsMeta: vi.fn(async () => ({
    total_published: mockHotspots.length,
    featured_ids: [202],
    category_counts: [
      { name: 'AI Agent', count: 1 },
      { name: '大模型', count: 1 },
      { name: '推理优化', count: 1 },
    ],
    tag_counts: [],
    source_type_counts: [],
    source_domain_counts: [{ name: 'arxiv.org', count: 3 }],
    archive_month_counts: [
      { month: '2026-12', count: 3 },
      { month: '2026-02', count: 48 },
      { month: '2026-01', count: 51 },
      { month: '2025-12', count: 10 },
    ],
  })),
  getFeaturedHotspots: vi.fn(async () => []),
  getLearningPaths: vi.fn(async () => ({
    phase: 'phase1',
    total_tracks: 1,
    total_lessons: 11,
    published_lessons: 11,
    phase1_completed: true,
    tracks: [
      {
        series_key: 'llm-arch-inference',
        title: '大模型底层架构与推理优化',
        description: '11 讲硬核系统课',
        difficulty_level: 'advanced',
        total_lessons: 11,
        published_count: 11,
        completed: true,
        lessons: [],
      },
    ],
  })),
  prefetchHotspotDetail: vi.fn(),
}));

import { ToastProvider } from '../components/Toast';
import ArticleList from '../pages/ArticleList';
import HotspotsList from '../pages/HotspotsList';
import {
  LEARNING_PROGRESS_STORAGE_KEY,
  setLessonCompleted,
  toggleLessonCompleted,
} from '../utils/learningProgress';
import {
  READING_POS_STORAGE_KEY,
  makeReadingDocKey,
  saveReadingPosition,
} from '../utils/readingPosition';
import {
  ROADMAP_EXTRA_PROGRESS_KEY,
  toggleRoadmapNodeCompleted,
} from '../utils/studyCalendar';
import {
  applyDiscoveryFiltersToSearchParams,
  buildQuickCitationText,
  buildShareableFilterUrl,
  classifyReadingDepth,
  estimateDiscoveryReadMinutes,
  filterDiscoveryItems,
  formatDepthBadgeLabel,
  getDiscoveryItemReadStatus,
  matchesReadState,
  matchesReadingDepth,
  parseReadStateParam,
  parseReadingDepthParam,
  readDiscoveryFiltersFromSearchParams,
  readDiscoveryProgressSnapshot,
} from '../utils/discoveryFilters';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function LocationProbe() {
  const loc = useLocation();
  return React.createElement('div', { 'data-testid': 'location-probe' }, `${loc.pathname}${loc.search}`);
}

describe('Wave 14 discoveryFilters pure engine', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('derives reading minutes accurately from explicit reading_time, word_count, content_length, and summary+key_points fallback', () => {
    expect(estimateDiscoveryReadMinutes({ id: 1, reading_time: 5 }, 'article')).toBe(5);
    expect(estimateDiscoveryReadMinutes({ id: 2, read_time_minutes: 14.6 }, 'article')).toBe(15);
    expect(estimateDiscoveryReadMinutes({ id: 3, word_count: 1680 }, 'hotspot')).toBe(4);
    expect(estimateDiscoveryReadMinutes({ id: 4, content_length: 4200 }, 'hotspot')).toBe(10);
    expect(estimateDiscoveryReadMinutes({ id: 5, word_count: 7560 }, 'hotspot')).toBe(18);

    // Fallback from summary + key_points
    const shortItem = estimateDiscoveryReadMinutes(
      { id: 6, summary: '简短摘要', source_count: 1, tags: ['AI'] },
      'hotspot',
    );
    const richItem = estimateDiscoveryReadMinutes(
      {
        id: 7,
        summary: '深入探讨大模型长上下文推理显存优化与硬件调度原理。'.repeat(6),
        key_points: [
          '核心机制：PagedAttention 物理块虚拟映射',
          '工程优化：Chunked Prefill 降低 TTFT',
          '多卡并行：Ring Attention 与 FP8 KV 量化',
          '生产压测：吞吐提升与尾延迟收敛',
        ],
        source_count: 5,
        lesson_order: 5,
        difficulty_level: 'advanced',
        review_score: 94,
      },
      'hotspot',
    );
    expect(shortItem).toBeLessThanOrEqual(6);
    expect(richItem).toBeGreaterThan(15);

    expect(classifyReadingDepth(1)).toBe('quick');
    expect(classifyReadingDepth(6)).toBe('quick');
    expect(classifyReadingDepth(7)).toBe('deep');
    expect(classifyReadingDepth(15)).toBe('deep');
    expect(classifyReadingDepth(16)).toBe('monograph');
    expect(matchesReadingDepth(6, 'quick')).toBe(true);
    expect(matchesReadingDepth(7, 'quick')).toBe(false);
    expect(matchesReadingDepth(12, 'deep')).toBe(true);
    expect(matchesReadingDepth(18, 'monograph')).toBe(true);
    expect(matchesReadingDepth(18, 'all')).toBe(true);
    expect(formatDepthBadgeLabel(5)).toBe('⚡ 5 分钟');
    expect(formatDepthBadgeLabel(11)).toBe('🔬 11 分钟');
    expect(formatDepthBadgeLabel(20)).toBe('🏛️ 20 分钟');
  });

  it('reads learningProgress, roadmap extra progress, and readingPosition read-only without mutating schemas', () => {
    setLessonCompleted('llm-arch-inference', 5, true);
    toggleRoadmapNodeCompleted({
      node_id: 'article:12',
      kind: 'article',
      series_key: null,
      lesson_order: null,
    });
    saveReadingPosition(makeReadingDocKey('article', 11), 45, { scrollY: 420 });

    const beforeCurriculum = localStorage.getItem(LEARNING_PROGRESS_STORAGE_KEY);
    const beforeRoadmap = localStorage.getItem(ROADMAP_EXTRA_PROGRESS_KEY);
    const beforeReadingPos = localStorage.getItem(READING_POS_STORAGE_KEY);

    const snapshot = readDiscoveryProgressSnapshot();
    const lessonStatus = getDiscoveryItemReadStatus(mockHotspots[2], 'hotspot', snapshot);
    const unreadHotspotStatus = getDiscoveryItemReadStatus(mockHotspots[0], 'hotspot', snapshot);
    const masteredArticleStatus = getDiscoveryItemReadStatus(mockArticles[1], 'article', snapshot);
    const inProgressArticleStatus = getDiscoveryItemReadStatus(mockArticles[0], 'article', snapshot);
    const unreadArticleStatus = getDiscoveryItemReadStatus(mockArticles[2], 'article', snapshot);

    expect(lessonStatus).toEqual({
      isRead: true,
      isMastered: true,
      readingPercent: null,
      source: 'curriculum',
    });
    expect(unreadHotspotStatus.isRead).toBe(false);
    expect(masteredArticleStatus).toEqual({
      isRead: true,
      isMastered: true,
      readingPercent: null,
      source: 'roadmap',
    });
    expect(inProgressArticleStatus).toEqual({
      isRead: true,
      isMastered: false,
      readingPercent: 45,
      source: 'reading-position',
    });
    expect(unreadArticleStatus.isRead).toBe(false);

    expect(matchesReadState(lessonStatus, 'mastered')).toBe(true);
    expect(matchesReadState(lessonStatus, 'unread')).toBe(false);
    expect(matchesReadState(unreadArticleStatus, 'unread')).toBe(true);
    expect(matchesReadState(unreadArticleStatus, 'mastered')).toBe(false);

    const onlyUnreadArticles = filterDiscoveryItems(mockArticles, {
      kind: 'article',
      depth: 'all',
      readState: 'unread',
      snapshot,
    });
    expect(onlyUnreadArticles.map((a) => a.id)).toEqual([13]);

    const onlyMasteredDeepArticles = filterDiscoveryItems(mockArticles, {
      kind: 'article',
      depth: 'deep',
      readState: 'mastered',
      snapshot,
    });
    expect(onlyMasteredDeepArticles.map((a) => a.id)).toEqual([12]);

    // Schema integrity: read-only functions never alter localStorage
    expect(localStorage.getItem(LEARNING_PROGRESS_STORAGE_KEY)).toBe(beforeCurriculum);
    expect(localStorage.getItem(ROADMAP_EXTRA_PROGRESS_KEY)).toBe(beforeRoadmap);
    expect(localStorage.getItem(READING_POS_STORAGE_KEY)).toBe(beforeReadingPos);

    // Resilience against corrupted JSON
    localStorage.setItem(LEARNING_PROGRESS_STORAGE_KEY, '{broken');
    localStorage.setItem(ROADMAP_EXTRA_PROGRESS_KEY, 'not-array');
    localStorage.setItem(READING_POS_STORAGE_KEY, '{bad');
    const brokenSnap = readDiscoveryProgressSnapshot();
    expect(brokenSnap.completedLessons.size).toBe(0);
    expect(brokenSnap.completedRoadmapNodes.size).toBe(0);
    expect(brokenSnap.readingPositions.size).toBe(0);
  });

  it('parses, syncs, and serializes URL query parameters and shareable filter links', () => {
    expect(parseReadingDepthParam('quick')).toBe('quick');
    expect(parseReadingDepthParam('DEEP')).toBe('deep');
    expect(parseReadingDepthParam('monograph')).toBe('monograph');
    expect(parseReadingDepthParam('invalid')).toBe('all');
    expect(parseReadingDepthParam(null)).toBe('all');

    expect(parseReadStateParam('unread')).toBe('unread');
    expect(parseReadStateParam('mastered')).toBe('mastered');
    expect(parseReadStateParam('read')).toBe('mastered');
    expect(parseReadStateParam('unknown')).toBe('all');

    const initial = new URLSearchParams('quality=90plus&depth=deep&read_state=unread');
    expect(readDiscoveryFiltersFromSearchParams(initial)).toEqual({
      depth: 'deep',
      readState: 'unread',
    });

    const updated = applyDiscoveryFiltersToSearchParams(initial, {
      depth: 'monograph',
      readState: 'mastered',
    });
    expect(updated.get('quality')).toBe('90plus');
    expect(updated.get('depth')).toBe('monograph');
    expect(updated.get('readState')).toBe('mastered');
    expect(updated.has('read_state')).toBe(false);

    const shareUrl = buildShareableFilterUrl('/hotspots', updated, 'https://blog.qianxi7988.me');
    expect(shareUrl).toBe(
      'https://blog.qianxi7988.me/hotspots?quality=90plus&depth=monograph&readState=mastered',
    );

    const cleared = applyDiscoveryFiltersToSearchParams(updated, {
      depth: 'all',
      readState: 'all',
    });
    expect(cleared.has('depth')).toBe(false);
    expect(cleared.has('readState')).toBe(false);
    expect(cleared.get('quality')).toBe('90plus');
  });

  it('builds single-line GB/T 7714 and Markdown quick citations with automatic arXiv detection', () => {
    const hotspotCite = buildQuickCitationText(mockHotspots[1], 'hotspot', {
      style: 'gbt7714',
      accessedAt: '2026-12-19',
      origin: 'https://blog.qianxi7988.me',
    });
    expect(hotspotCite).not.toContain('\n');
    expect(hotspotCite).toContain('[1] QianXi. Agentic-SAG2：零向量多跳超图检索精读[J/OL].');
    expect(hotspotCite).toContain('arXiv:2610.22588v2');
    expect(hotspotCite).toContain('https://blog.qianxi7988.me/hotspots/202');

    const articleCiteGbt = buildQuickCitationText(mockArticles[1], 'article', {
      style: 'gbt7714',
      accessedAt: '2026-12-19',
      origin: 'https://blog.qianxi7988.me',
    });
    expect(articleCiteGbt).not.toContain('\n');
    expect(articleCiteGbt).toContain('[1] 千禧. GRPO 后训练优势估计深度精读[EB/OL].');
    expect(articleCiteGbt).toContain('(2026-12-17)[2026-12-19]');
    expect(articleCiteGbt).toContain('https://blog.qianxi7988.me/articles/12');

    const articleCiteMd = buildQuickCitationText(mockArticles[1], 'article', {
      style: 'markdown',
      accessedAt: '2026-12-19',
      origin: 'https://blog.qianxi7988.me',
    });
    expect(articleCiteMd).not.toContain('\n');
    expect(articleCiteMd).toContain('*GRPO 后训练优势估计深度精读*');
    expect(articleCiteMd).toContain('[原文链接](https://blog.qianxi7988.me/articles/12)');
  });
});

describe('Wave 14 Rules-of-Hooks (React #310) & zero native alert() guards', () => {
  const GUARDED_HOOKS = new Set([
    'useState',
    'useEffect',
    'useMemo',
    'useCallback',
    'useRef',
    'useContext',
    'useToast',
    'useSafeToast',
  ]);

  function scanComponentHooks(fileLabel: string, source: string): string[] {
    const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const checkBody = (name: string, body: ts.Block) => {
      let earlyReturn = false;
      const visitHooks = (node: ts.Node, reason: string) => {
        if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
        if (ts.isCallExpression(node)) {
          const expr = node.expression;
          const hookName = ts.isIdentifier(expr)
            ? expr.text
            : ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression) && expr.expression.text === 'React'
              ? expr.name.text
              : null;
          if (hookName && GUARDED_HOOKS.has(hookName)) {
            violations.push(`${name}:${hookName}:${reason}`);
          }
        }
        ts.forEachChild(node, (child) => visitHooks(child, reason));
      };

      const hasDirectReturn = (node: ts.Node): boolean => {
        if (ts.isFunctionLike(node) || ts.isClassLike(node)) return false;
        if (ts.isReturnStatement(node)) return true;
        let found = false;
        ts.forEachChild(node, (c) => {
          if (!found && hasDirectReturn(c)) found = true;
        });
        return found;
      };

      for (const stmt of body.statements) {
        if (earlyReturn) visitHooks(stmt, 'after-early-return');
        if (ts.isIfStatement(stmt)) {
          visitHooks(stmt.thenStatement, 'inside-if');
          if (stmt.elseStatement) visitHooks(stmt.elseStatement, 'inside-else');
          if (!earlyReturn && hasDirectReturn(stmt)) earlyReturn = true;
        } else if (ts.isReturnStatement(stmt)) {
          earlyReturn = true;
        }
      }
    };

    for (const stmt of sf.statements) {
      if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations) {
          if (
            ts.isIdentifier(decl.name) &&
            /^[A-Z]/.test(decl.name.text) &&
            decl.initializer &&
            (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer)) &&
            ts.isBlock(decl.initializer.body)
          ) {
            checkBody(decl.name.text, decl.initializer.body);
          }
        }
      }
    }
    return violations;
  }

  it('has zero Rules-of-Hooks violations and zero alert() calls in HotspotsList, ArticleList, and discoveryFilters', () => {
    for (const rel of ['pages/HotspotsList.tsx', 'pages/ArticleList.tsx']) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), 'utf-8');
      expect(scanComponentHooks(rel, src)).toEqual([]);
      expect(src).not.toMatch(/\b(?:window\.)?alert\s*\(/);
      expect(src).toContain('useToast');
    }
    const utilSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'utils/discoveryFilters.ts'), 'utf-8');
    expect(utilSrc).not.toMatch(/\b(?:window\.)?alert\s*\(/);
  });

  it('SSR renders HotspotsList and ArticleList cleanly without throwing', () => {
    const hotspotsHtml = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(MemoryRouter, { initialEntries: ['/hotspots?depth=deep&readState=unread'] }, React.createElement(HotspotsList)),
      ),
    );
    expect(hotspotsHtml).toContain('data-discovery-toolbar="hotspots"');
    expect(hotspotsHtml).toContain('⚡≤6m');
    expect(hotspotsHtml).toContain('🔬7-15m');
    expect(hotspotsHtml).toContain('🏛️15m+');
    expect(hotspotsHtml).toContain('复制视图链接');

    const articlesHtml = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(MemoryRouter, { initialEntries: ['/articles?depth=monograph'] }, React.createElement(ArticleList)),
      ),
    );
    expect(articlesHtml).toContain('data-discovery-toolbar="articles"');
    expect(articlesHtml).toContain('⚡≤6m');
    expect(articlesHtml).toContain('复制视图链接');
  });
});

describe('Wave 14 HotspotsList & ArticleList interactive DOM tests', () => {
  let host: HTMLDivElement;
  let root: Root;
  let clipboardWriteText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    clipboardWriteText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboardWriteText },
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('HotspotsList filters by depth and readState, syncs URL, shows read badges, and copies citations + filter link with Toast', async () => {
    setLessonCompleted('llm-arch-inference', 5, true);

    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/hotspots'] },
            React.createElement(React.Fragment, null, React.createElement(LocationProbe), React.createElement(HotspotsList)),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Preserves Wave 7 quick pills
    expect(host.textContent).toContain('🏆 90+ 殿堂高分');
    expect(host.textContent).toContain('📚 五维教学专栏');

    // Renders full monthly archive history including months earlier than 2026-03
    const archiveText = host.querySelector('#hotspot-archive')?.textContent || '';
    expect(archiveText).toContain('2026 年 12 月');
    expect(archiveText).toContain('2026 年 02 月');
    expect(archiveText).toContain('2026 年 01 月');
    expect(archiveText).toContain('2025 年 12 月');

    // Shows reading minutes capsules and ✅ 已读 badge on completed lesson
    expect(host.querySelectorAll('[data-testid="card-read-minutes"]').length).toBe(3);
    const readBadges = host.querySelectorAll('[data-testid="card-read-badge"]');
    expect(readBadges.length).toBe(1);
    expect(readBadges[0].textContent).toContain('✅ 已读');

    // Filter by quick depth (<= 6 min)
    const quickBtn = host.querySelector('[data-depth-option="quick"]') as HTMLButtonElement | null;
    expect(quickBtn).not.toBeNull();
    await act(async () => {
      quickBtn?.click();
      await Promise.resolve();
    });
    expect(host.textContent).toContain('速读：轻量级 Token 剪枝微调技巧');
    expect(host.textContent).not.toContain('第 5 讲：vLLM PagedAttention');
    expect(host.querySelector('[data-testid="location-probe"]')?.textContent).toContain('depth=quick');

    // Switch depth back to all, then filter mastered
    const allDepthBtn = host.querySelector('[data-depth-option="all"]') as HTMLButtonElement | null;
    const masteredBtn = host.querySelector('[data-read-state-option="mastered"]') as HTMLButtonElement | null;
    await act(async () => {
      allDepthBtn?.click();
      await Promise.resolve();
    });
    await act(async () => {
      masteredBtn?.click();
      await Promise.resolve();
    });
    expect(host.textContent).toContain('第 5 讲：vLLM PagedAttention');
    expect(host.textContent).not.toContain('速读：轻量级 Token 剪枝微调技巧');
    expect(host.querySelector('[data-testid="location-probe"]')?.textContent).toContain('readState=mastered');

    // Live reactivity: unchecking lesson removes it from mastered view immediately
    await act(async () => {
      toggleLessonCompleted('llm-arch-inference', 5);
      await Promise.resolve();
    });
    expect(host.textContent).toContain('本页暂无符合当前深度/阅读状态的热点');

    // Switch back to all and test card quick citation + copy filter view link
    const allStateBtn = host.querySelector('[data-read-state-option="all"]') as HTMLButtonElement | null;
    await act(async () => {
      allStateBtn?.click();
      await Promise.resolve();
    });
    const citeButtons = host.querySelectorAll('[data-action="quick-cite"]');
    expect(citeButtons.length).toBe(3);
    await act(async () => {
      (citeButtons[1] as HTMLButtonElement).click();
      await Promise.resolve();
    });
    expect(clipboardWriteText).toHaveBeenCalledTimes(1);
    expect(clipboardWriteText.mock.calls[0][0]).toContain('Agentic-SAG2：零向量多跳超图检索精读');
    expect(clipboardWriteText.mock.calls[0][0]).toContain('/hotspots/202');
    expect(host.textContent).toContain('已复制 GB/T 7714 学术引用');

    // Copy shareable filter link
    const copyLinkBtn = host.querySelector('[data-action="copy-filter-link"]') as HTMLButtonElement | null;
    expect(copyLinkBtn).not.toBeNull();
    await act(async () => {
      copyLinkBtn?.click();
      await Promise.resolve();
    });
    expect(clipboardWriteText).toHaveBeenCalledTimes(2);
    expect(clipboardWriteText.mock.calls[1][0]).toContain('/hotspots');
    expect(host.textContent).toContain('已复制当前筛选视图链接');
  });

  it('ArticleList filters by reading depth and readState, renders read badges, and supports quick citation copy with Toast', async () => {
    toggleRoadmapNodeCompleted({
      node_id: 'article:12',
      kind: 'article',
      series_key: null,
      lesson_order: null,
    });
    saveReadingPosition(makeReadingDocKey('article', 11), 52, { scrollY: 320 });

    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/articles'] },
            React.createElement(React.Fragment, null, React.createElement(LocationProbe), React.createElement(ArticleList)),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Preserves existing quick sort pills
    expect(host.textContent).toContain('🔥 热读精选');
    expect(host.textContent).toContain('❤️ 高赞口碑');

    // Card reading minutes and read badges
    expect(host.querySelectorAll('[data-testid="card-read-minutes"]').length).toBe(3);
    const readBadges = host.querySelectorAll('[data-testid="card-read-badge"]');
    expect(readBadges.length).toBe(2);
    expect(readBadges[0].textContent).toContain('✅ 已读 · 52%');
    expect(readBadges[1].textContent).toContain('✅ 已读');

    // Filter monograph (>15 min) -> only article 13 (22 min)
    const monoBtn = host.querySelector('[data-depth-option="monograph"]') as HTMLButtonElement | null;
    await act(async () => {
      monoBtn?.click();
      await Promise.resolve();
    });
    const monoCardsText = Array.from(host.querySelectorAll('article')).map((el) => el.textContent || '');
    expect(monoCardsText.length).toBe(1);
    expect(monoCardsText[0]).toContain('MoE 分布式通信与 EP 并行硬核专著');
    expect(monoCardsText[0]).not.toContain('FlashAttention-3 速览笔记');
    expect(host.querySelector('[data-testid="location-probe"]')?.textContent).toContain('depth=monograph');

    // Filter unread + all depth -> only article 13 (since 11 has reading pos and 12 is mastered)
    const allDepthBtn = host.querySelector('[data-depth-option="all"]') as HTMLButtonElement | null;
    const unreadBtn = host.querySelector('[data-read-state-option="unread"]') as HTMLButtonElement | null;
    await act(async () => {
      allDepthBtn?.click();
      await Promise.resolve();
    });
    await act(async () => {
      unreadBtn?.click();
      await Promise.resolve();
    });
    const unreadCardsText = Array.from(host.querySelectorAll('article')).map((el) => el.textContent || '');
    expect(unreadCardsText.length).toBe(1);
    expect(unreadCardsText[0]).toContain('MoE 分布式通信与 EP 并行硬核专著');
    expect(unreadCardsText[0]).not.toContain('GRPO 后训练优势估计深度精读');
    expect(host.querySelector('[data-testid="location-probe"]')?.textContent).toContain('readState=unread');

    // Copy quick citation from remaining card
    const citeBtn = host.querySelector('[data-action="quick-cite"]') as HTMLButtonElement | null;
    expect(citeBtn).not.toBeNull();
    await act(async () => {
      citeBtn?.click();
      await Promise.resolve();
    });
    expect(clipboardWriteText).toHaveBeenCalledTimes(1);
    expect(clipboardWriteText.mock.calls[0][0]).toContain('MoE 分布式通信与 EP 并行硬核专著');
    expect(clipboardWriteText.mock.calls[0][0]).toContain('/articles/13');
    expect(host.textContent).toContain('已复制 GB/T 7714 学术引用');

    // Copy filter view link preserves readState=unread
    const copyLinkBtn = host.querySelector('[data-action="copy-filter-link"]') as HTMLButtonElement | null;
    await act(async () => {
      copyLinkBtn?.click();
      await Promise.resolve();
    });
    expect(clipboardWriteText).toHaveBeenCalledTimes(2);
    expect(clipboardWriteText.mock.calls[1][0]).toContain('/articles?readState=unread');
    expect(host.textContent).toContain('已复制当前筛选视图链接');
  });
});
