import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockArticle = {
  id: 123,
  title: 'GRPO 与 PPO 优势估计方差收敛分析',
  slug: 'grpo-vs-ppo-variance',
  status: 'published' as const,
  is_pinned: false,
  summary: '从组内归一化与价值网络消除两条路线推导强化学习后训练稳定性。',
  category: '强化学习',
  read_time_minutes: 8,
  view_count: 512,
  like_count: 64,
  created_at: '2026-12-18T08:00:00Z',
  published_at: '2026-12-18T08:00:00Z',
  author: {
    id: 1,
    username: 'qianxi',
    display_name: '千禧',
  },
  tags: [
    { id: 1, name: 'GRPO', slug: 'grpo' },
    { id: 2, name: 'RLHF', slug: 'rlhf' },
  ],
  content_md:
    '## 一、问题背景\n\n' +
    '在推理模型后训练中，价值网络的显存与偏差问题日益突出。'.repeat(30) +
    '\n\n## 二、数学推导\n\n' +
    '$$A_i = \\frac{r_i - \\mu_G}{\\sigma_G + \\epsilon}$$' +
    '\n\n## 三、工程实验\n\n' +
    '通过对比方差曲线验证收敛速度与最终准确率。'.repeat(20),
  rendered_html: '',
  toc: [
    { id: 'sec-1', text: '一、问题背景', level: 2 },
    { id: 'sec-2', text: '二、数学推导', level: 2 },
    { id: 'sec-3', text: '三、工程实验', level: 2 },
  ],
  prev: { id: 122, title: '上一篇：Reward Hacking 诊断' },
  next: { id: 124, title: '下一篇：DPO 隐式奖励分析' },
};

vi.mock('../api/articles', () => ({
  getCachedArticleDetail: vi.fn(() => undefined),
  getArticleFast: vi.fn(async () => mockArticle),
  getArticleBySlug: vi.fn(async () => mockArticle),
  getArticleLikeStatus: vi.fn(async () => ({ liked: false })),
  likeArticle: vi.fn(async () => ({ liked: true, like_count: 65 })),
  prefetchArticleDetail: vi.fn(),
  getArticles: vi.fn(async () => ({ data: [], total: 0, total_pages: 1 })),
}));

vi.mock('../api/comments', () => ({
  getArticleComments: vi.fn(async () => []),
  submitComment: vi.fn(),
  likeComment: vi.fn(),
  reportComment: vi.fn(),
}));

vi.mock('../api/stats', () => ({
  sendViewBeacon: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: false, user: null }),
}));

vi.mock('../components/ReactionBar', () => ({
  default: () => React.createElement('div', { 'data-testid': 'mock-reactions' }),
}));

vi.mock('../components/MarkdownContent', () => ({
  default: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'mock-md' }, children),
}));

vi.mock('../components/ArticleSidebar', () => ({
  default: () => React.createElement('aside', { 'data-testid': 'mock-sidebar' }, 'sidebar'),
}));

import ArticleDetail, {
  computeReadingProgressPercent,
  estimateReadingMinutes,
  formatReadingStatusLabel,
} from '../pages/ArticleDetail';
import { ToastProvider } from '../components/Toast';
import {
  ROADMAP_EXTRA_PROGRESS_KEY,
  ROADMAP_PROGRESS_EVENT,
  readRoadmapExtraKeys,
  toggleRoadmapNodeCompleted,
} from '../utils/studyCalendar';
import { makeReadingDocKey, saveReadingPosition } from '../utils/readingPosition';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 13 ArticleDetail pure reading progress helpers', () => {
  it('estimates reading minutes from markdown/HTML while stripping code, tags, and links', () => {
    expect(estimateReadingMinutes('')).toBe(1);
    expect(estimateReadingMinutes(null)).toBe(1);

    const fencedOnly = '```python\n' + 'x = 1\n'.repeat(300) + '```';
    expect(estimateReadingMinutes(fencedOnly)).toBe(1);

    const longChinese = '强化学习后训练优化。'.repeat(210); // ~2100 chars -> ceil(2100/420) = 5 min
    expect(estimateReadingMinutes(longChinese)).toBe(5);
    expect(estimateReadingMinutes(`<div>${longChinese}</div>`)).toBe(5);
  });

  it('normalizes reading progress percent safely between 0 and 100', () => {
    expect(computeReadingProgressPercent(0, 1000, 1000)).toBe(100);
    expect(computeReadingProgressPercent(0, 500, 800)).toBe(100);
    expect(computeReadingProgressPercent(-50, 2000, 1000)).toBe(0);
    expect(computeReadingProgressPercent(420, 2000, 1000)).toBe(42);
    expect(computeReadingProgressPercent(1500, 2000, 1000)).toBe(100);
  });

  it('formats live remaining reading time and completion badge copy accurately', () => {
    expect(formatReadingStatusLabel(0, 8)).toEqual({
      text: '已读 0% · 预计约 8 分钟',
      remainingMinutes: 8,
      completed: false,
    });
    expect(formatReadingStatusLabel(50, 8)).toEqual({
      text: '已读 50% · 剩余约 4 分钟',
      remainingMinutes: 4,
      completed: false,
    });
    expect(formatReadingStatusLabel(98, 8)).toEqual({
      text: '✓ 全文已读完',
      remainingMinutes: 0,
      completed: true,
    });
    expect(formatReadingStatusLabel(100, 8)).toEqual({
      text: '✓ 全文已读完',
      remainingMinutes: 0,
      completed: true,
    });
    expect(formatReadingStatusLabel(Number.NaN, Number.NaN)).toEqual({
      text: '已读 0% · 预计约 1 分钟',
      remainingMinutes: 1,
      completed: false,
    });
  });
});

describe('Wave 13 ArticleDetail Rules of Hooks, chunk hygiene, and Wave 7/10 guards', () => {
  const source = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/ArticleDetail.tsx'), 'utf-8');

  it('keeps ALL React hooks before every early return statement', () => {
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context)\s*(?:<[^>]*>)?\s*\(/;
    const lines = source.split(/\r?\n/);
    const start = lines.findIndex((l) => /^const\s+ArticleDetail\s*:\s*React\.FC/.test(l));
    expect(start).toBeGreaterThanOrEqual(0);

    let earlyReturnLine = -1;
    for (let i = start + 1; i < lines.length; i += 1) {
      if (/^};/.test(lines[i])) break;
      if (earlyReturnLine === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(lineSafe(lines[i]))) {
        if (/\breturn\s*(?:\(|<|null\b)/.test(lines.slice(i, i + 4).join('\n'))) {
          earlyReturnLine = i;
          continue;
        }
      }
      if (earlyReturnLine !== -1) {
        expect(
          HOOK_CALL_RE.test(lines[i]),
          `Hook found after early return on line ${i + 1}: ${lines[i]}`,
        ).toBe(false);
      }
    }
    expect(earlyReturnLine).toBeGreaterThan(start);
  });

  it('avoids static dependency on HotspotDetail and preserves Wave 7/10 UX guarantees', () => {
    expect(source).not.toMatch(/from\s+['"]\.\/HotspotDetail['"]/);
    expect(source).toContain('data-article-sidebar-rail="true"');
    expect(source).toContain('xl:pr-16 min-[1680px]:pr-0');
    expect(source).toContain('resume-reading-banner');
    expect(source).toContain('<ReaderStudioBar');
    expect(source).toContain('<ConceptGlossaryPopover');
    expect(source).toContain('<SelectionQuoteToolbar');
    expect(source).toContain('devlog:open-share-poster');
    expect(source).toContain('devlog:open-offline-vault');
    expect(source).toContain('devlog:open-citation');
  });
});

function lineSafe(s: string | undefined): string {
  return s ?? '';
}

describe('Wave 13 ArticleDetail interactive gauge, roadmap extra sync, PDF print, and tool links', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    Object.defineProperty(window, 'print', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      Promise.resolve().then(() => cb(0));
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('renders TOC progress gauge, syncs article check-in bidirectionally via ROADMAP_EXTRA_PROGRESS_KEY, triggers print PDF, exposes compare/deconstruct/collections links, and keeps resume banner', async () => {
    saveReadingPosition(makeReadingDocKey('article', 123), 46, {
      scrollY: 640,
      title: mockArticle.title,
    });

    const events: Array<string[]> = [];
    const onRoadmapEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{ keys: string[] }>;
      events.push(custom.detail?.keys || []);
    };
    window.addEventListener(ROADMAP_PROGRESS_EVENT, onRoadmapEvent);

    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/articles/123'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/articles/:id',
                element: React.createElement(ArticleDetail),
              }),
            ),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Wave 10 Resume Reading capsule preserved
    const resumeBanner = host.querySelector('[data-testid="resume-reading-banner"]');
    expect(resumeBanner).not.toBeNull();
    expect(resumeBanner?.textContent).toContain('上次读到 46%');

    // Wave 7 1440px right sidebar clearance preserved
    const rightRail = host.querySelector('[data-article-sidebar-rail="true"]');
    expect(rightRail?.className).toContain('xl:pr-16 min-[1680px]:pr-0');

    // TOC reading progress gauge
    const gauge = host.querySelector('[data-testid="toc-reading-gauge"]');
    expect(gauge).not.toBeNull();
    expect(gauge?.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(gauge?.textContent).toMatch(/已读 \d+%|全文已读完/);

    // Scroll simulation on prose container updates progress % and remaining minutes
    const prose = host.querySelector('article');
    expect(prose).not.toBeNull();
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 1000 });
    if (prose) {
      prose.getBoundingClientRect = () =>
        ({
          top: -650,
          bottom: 2000,
          height: 2650,
          left: 0,
          right: 800,
          width: 800,
          x: 0,
          y: -650,
          toJSON: () => ({}),
        }) as DOMRect;
    }
    await act(async () => {
      window.dispatchEvent(new Event('scroll'));
      await Promise.resolve();
    });
    // scrolledIntoProse = 350 - (-650) = 1000; readableSpan = 2650 - 650 = 2000 -> 50%, 8min * 50% = 4min
    expect(gauge?.textContent).toContain('已读 50% · 剩余约 4 分钟');
    expect(gauge?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('50');

    // Scroll to bottom -> completed label
    if (prose) {
      prose.getBoundingClientRect = () =>
        ({
          top: -1700,
          bottom: 950,
          height: 2650,
          left: 0,
          right: 800,
          width: 800,
          x: 0,
          y: -1700,
          toJSON: () => ({}),
        }) as DOMRect;
    }
    await act(async () => {
      window.dispatchEvent(new Event('scroll'));
      await Promise.resolve();
    });
    expect(gauge?.textContent).toContain('✓ 全文已读完');

    // /collections bookshelf link inside gauge
    const collectionsLink = gauge?.querySelector('a[href="/collections"]');
    expect(collectionsLink).not.toBeNull();
    expect(collectionsLink?.textContent).toContain('专著书架');

    // Toggle article check-in button -> syncs to ROADMAP_EXTRA_PROGRESS_KEY
    const checkInBtn = Array.from(gauge?.querySelectorAll('button') || []).find((btn) =>
      btn.textContent?.includes('标记已通关研读'),
    );
    expect(checkInBtn).toBeDefined();
    expect(checkInBtn?.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      checkInBtn?.click();
    });
    expect(readRoadmapExtraKeys()).toEqual(['article:123']);
    expect(localStorage.getItem(ROADMAP_EXTRA_PROGRESS_KEY)).toBe('["article:123"]');
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(checkInBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(gauge?.textContent).toContain('已通关研读');

    // External toggle (e.g., from /roadmaps or /collections) reflects immediately
    await act(async () => {
      toggleRoadmapNodeCompleted({
        node_id: 'article:123',
        kind: 'article',
        series_key: null,
        lesson_order: null,
      });
    });
    expect(readRoadmapExtraKeys()).toEqual([]);
    expect(checkInBtn?.getAttribute('aria-pressed')).toBe('false');
    expect(gauge?.textContent).toContain('标记已通关研读');

    // Export PDF buttons call window.print() and are hidden in print media
    const printButtons = Array.from(host.querySelectorAll('button')).filter((btn) =>
      btn.textContent?.includes('导出 PDF'),
    );
    expect(printButtons.length).toBeGreaterThanOrEqual(2);
    expect(printButtons[0].className).toContain('no-print');
    expect(printButtons[1].className).toContain('no-print');

    await act(async () => {
      printButtons[0].click();
      printButtons[1].click();
    });
    expect(window.print).toHaveBeenCalledTimes(2);

    // Quick action links to /compare, /deconstruct, and /collections
    const compareLink = host.querySelector('a[href="/compare?ids=a:123"]');
    expect(compareLink).not.toBeNull();
    expect(compareLink?.textContent).toContain('加入对比');

    const deconstructLink = host.querySelector('a[href="/deconstruct?article_id=123"]');
    expect(deconstructLink).not.toBeNull();
    expect(deconstructLink?.textContent).toContain('四棱镜拆解');

    const allCollectionsLinks = host.querySelectorAll('a[href="/collections"]');
    expect(allCollectionsLinks.length).toBeGreaterThanOrEqual(2);

    window.removeEventListener(ROADMAP_PROGRESS_EVENT, onRoadmapEvent);
  });
});
