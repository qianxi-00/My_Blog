import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockHotspotDetail = {
  id: 2026,
  topic_date: '2026-12-19',
  title: 'FlashAttention-4 异步分块与片上调度全解析',
  slug: 'flash-attention-4',
  summary: '从 TMA 与 WGMMA 重叠角度拆解新一代注意力算子工程。',
  heat_score: 96,
  review_score: 93,
  status: 'published' as const,
  primary_category: '大模型',
  series_key: 'llm-arch-inference',
  series_title: '大模型架构与推理工程',
  lesson_order: 5,
  difficulty_level: 'advanced',
  published_at: '2026-12-19T08:00:00Z',
  updated_at: '2026-12-19T09:00:00Z',
  source_count: 1,
  tags: ['FlashAttention', 'CUDA'],
  analysis_md:
    '## 一、背景动机\n\n' +
    '注意力算子在长上下文场景下受限于 HBM 带宽瓶颈。'.repeat(40) +
    '\n\n## 二、流水线设计\n\n' +
    '通过异步拷贝与张量核心计算重叠提升利用率。'.repeat(40) +
    '\n\n## 三、实测基准\n\n' +
    '端到端吞吐提升显著且显存占用稳定。'.repeat(20),
  rendered_html: '',
  toc: [
    { id: 'sec-1', text: '一、背景动机', level: 2 },
    { id: 'sec-2', text: '二、流水线设计', level: 2 },
    { id: 'sec-3', text: '三、实测基准', level: 2 },
  ],
  sources: [
    {
      id: 1,
      source_type: 'arxiv',
      source_name: 'arXiv',
      source_url: 'https://arxiv.org/abs/2612.00001',
      original_title: 'FlashAttention-4 Paper',
    },
  ],
  series_info: {
    series_key: 'llm-arch-inference',
    series_title: '大模型架构与推理工程',
    total_lessons: 11,
    published_count: 5,
    current_order: 5,
    lessons: [
      { id: 2026, title: 'FlashAttention-4', slug: 'flash-attention-4', lesson_order: 5 },
    ],
    prev_lesson: null,
    next_lesson: null,
  },
  related_hotspots: [],
  prev: null,
  next: null,
};

vi.mock('../api/hotspots', () => ({
  getCachedHotspotDetail: vi.fn(() => undefined),
  getHotspotDetailFast: vi.fn(async () => mockHotspotDetail),
  getLearningPaths: vi.fn(async () => ({ tracks: [] })),
  prefetchHotspotDetail: vi.fn(),
}));

vi.mock('../api/stats', () => ({
  sendViewBeacon: vi.fn(),
}));

vi.mock('../components/HotspotComments', () => ({
  default: () => React.createElement('div', { id: 'hotspot-comments' }, 'mock-comments'),
}));

vi.mock('../components/ReactionBar', () => ({
  default: () => React.createElement('div', { 'data-testid': 'mock-reactions' }),
}));

vi.mock('../components/MarkdownContent', () => ({
  default: ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', { 'data-testid': 'mock-md' }, children),
}));

import HotspotDetail, {
  computeReadingProgressPercent,
  estimateReadingMinutes,
  formatReadingStatusLabel,
} from '../pages/HotspotDetail';
import { ToastProvider } from '../components/Toast';
import {
  LEARNING_PROGRESS_EVENT,
  LEARNING_PROGRESS_STORAGE_KEY,
  readCompletedLessonKeys,
} from '../utils/learningProgress';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 8 HotspotDetail pure reading progress helpers', () => {
  it('estimates reading minutes from markdown/HTML while stripping code, tags, and links', () => {
    expect(estimateReadingMinutes('')).toBe(1);
    expect(estimateReadingMinutes(null)).toBe(1);

    const fencedOnly = '```python\n' + 'x = 1\n'.repeat(300) + '```';
    expect(estimateReadingMinutes(fencedOnly)).toBe(1);

    const longChinese = '大模型推理优化。'.repeat(210); // ~1680 chars -> ceil(1680/420) = 4 min
    expect(estimateReadingMinutes(longChinese)).toBe(4);
    expect(estimateReadingMinutes(`<div>${longChinese}</div>`)).toBe(4);
  });

  it('normalizes reading progress percent safely between 0 and 100', () => {
    expect(computeReadingProgressPercent(0, 1000, 1000)).toBe(100);
    expect(computeReadingProgressPercent(0, 500, 800)).toBe(100);
    expect(computeReadingProgressPercent(-50, 2000, 1000)).toBe(0);
    expect(computeReadingProgressPercent(420, 2000, 1000)).toBe(42);
    expect(computeReadingProgressPercent(1500, 2000, 1000)).toBe(100);
  });

  it('formats live remaining reading time and completion badge copy accurately', () => {
    expect(formatReadingStatusLabel(0, 6)).toEqual({
      text: '已读 0% · 预计约 6 分钟',
      remainingMinutes: 6,
      completed: false,
    });
    expect(formatReadingStatusLabel(42, 6)).toEqual({
      text: '已读 42% · 剩余约 4 分钟',
      remainingMinutes: 4,
      completed: false,
    });
    expect(formatReadingStatusLabel(98, 6)).toEqual({
      text: '✓ 全文已读完',
      remainingMinutes: 0,
      completed: true,
    });
    expect(formatReadingStatusLabel(100, 6)).toEqual({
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

describe('Wave 8 HotspotDetail Rules of Hooks & viewport clearance guards', () => {
  const source = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/HotspotDetail.tsx'), 'utf-8');
  const toolbarSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components/HotspotFloatingToolbar.tsx'),
    'utf-8',
  );

  it('keeps 100% of React hooks before every early return statement', () => {
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context)\s*(?:<[^>]*>)?\s*\(/;
    const lines = source.split(/\r?\n/);
    const start = lines.findIndex((l) => /^const\s+HotspotDetail\s*:\s*React\.FC/.test(l));
    expect(start).toBeGreaterThanOrEqual(0);

    let earlyReturnLine = -1;
    for (let i = start + 1; i < lines.length; i += 1) {
      if (/^};/.test(lines[i])) break;
      if (earlyReturnLine === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(lines[i])) {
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

  it('preserves zero-overlap 1280/1440/1920px rail clearance with internal sticky scrolling', () => {
    expect(source).toContain('max-w-screen-2xl mx-auto flex gap-0');
    expect(source).toContain('hidden xl:block w-60 flex-shrink-0 pt-8 ml-6 no-print');
    expect(source).toContain('hidden xl:block w-72 flex-shrink-0 pt-8 pr-6 no-print');
    expect(source).toContain('max-h-[calc(100vh-7rem)] overflow-y-auto pb-20');
    expect(toolbarSource).toContain('hidden lg:flex min-[1720px]:hidden fixed bottom-5 left-1/2');
    expect(toolbarSource).toContain('hidden min-[1720px]:flex fixed right-4 top-1/2');
  });
});

describe('Wave 8 HotspotDetail interactive gauge, learningProgress check-in, print & tool links', () => {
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
      cb(0);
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
  });

  it('renders TOC progress gauge, toggles series completion in localStorage, triggers print PDF, and exposes compare/deconstruct/collections links', async () => {
    const progressEvents: Array<string[]> = [];
    const onProgressEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{ keys: string[] }>;
      progressEvents.push(custom.detail?.keys || []);
    };
    window.addEventListener(LEARNING_PROGRESS_EVENT, onProgressEvent);

    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/hotspots/2026'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/hotspots/:id',
                element: React.createElement(HotspotDetail),
              }),
            ),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const gauge = host.querySelector('[data-testid="toc-reading-gauge"]');
    expect(gauge).not.toBeNull();
    expect(gauge?.querySelector('[role="progressbar"]')).not.toBeNull();
    expect(gauge?.textContent).toMatch(/已读 \d+%|全文已读完/);

    // Series link to /collections bookshelf
    const collectionsLink = gauge?.querySelector('a[href="/collections"]');
    expect(collectionsLink).not.toBeNull();
    expect(collectionsLink?.textContent).toContain('专著书架');

    // Toggle series lesson check-in button
    const checkInBtn = Array.from(gauge?.querySelectorAll('button') || []).find((btn) =>
      btn.textContent?.includes('标记本讲已学完'),
    );
    expect(checkInBtn).toBeDefined();
    expect(checkInBtn?.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      checkInBtn?.click();
    });

    expect(readCompletedLessonKeys()).toEqual(['llm-arch-inference:5']);
    expect(localStorage.getItem(LEARNING_PROGRESS_STORAGE_KEY)).toBe('["llm-arch-inference:5"]');
    expect(progressEvents.length).toBeGreaterThanOrEqual(1);
    expect(gauge?.textContent).toContain('第 5 讲已学完');

    // Export PDF buttons call window.print() and header button is hidden in print
    const printButtons = Array.from(host.querySelectorAll('button')).filter((btn) =>
      btn.textContent?.includes('导出 PDF'),
    );
    expect(printButtons.length).toBeGreaterThanOrEqual(2);
    expect(printButtons[0].className).toContain('no-print');

    await act(async () => {
      printButtons[0].click();
      printButtons[1].click();
    });
    expect(window.print).toHaveBeenCalledTimes(2);

    // Quick links to /compare and /deconstruct
    const compareLink = host.querySelector('a[href="/compare?ids=h:2026"]');
    expect(compareLink).not.toBeNull();
    expect(compareLink?.textContent).toContain('送入架构对比台');

    const deconstructLink = host.querySelector('a[href="/deconstruct?hotspot_id=2026"]');
    expect(deconstructLink).not.toBeNull();
    expect(deconstructLink?.textContent).toContain('四棱镜复核');

    window.removeEventListener(LEARNING_PROGRESS_EVENT, onProgressEvent);
  });
});
