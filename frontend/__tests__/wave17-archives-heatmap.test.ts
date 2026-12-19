import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = vi.fn();
  }
});

vi.mock('../api/stats', () => ({
  getArchivesOverview: vi.fn(),
  getRandomPick: vi.fn(),
}));

vi.mock('../api/articles', () => ({
  getArticles: vi.fn(),
  getTags: vi.fn(),
}));

vi.mock('../api/hotspots', () => ({
  getHotspotsMeta: vi.fn(),
  getHotspots: vi.fn(),
  getLearningPaths: vi.fn(),
}));

vi.mock('../api/aiDaily', () => ({
  getAiDailyIndex: vi.fn(),
  getAiDailyTopics: vi.fn(),
}));

vi.mock('../api/prompts', () => ({
  getPrompts: vi.fn(),
  recordPromptUsage: vi.fn(),
}));

vi.mock('../api/forum', () => ({
  getForumCategories: vi.fn(),
  getForumThreads: vi.fn(),
}));

import { getAiDailyIndex } from '../api/aiDaily';
import { getArticles, getTags } from '../api/articles';
import { getHotspots, getHotspotsMeta } from '../api/hotspots';
import { getArchivesOverview } from '../api/stats';
import { ToastProvider } from '../components/Toast';
import Archives from '../pages/Archives';
import {
  ArchiveChronicleItem,
  buildArchiveBibliographyMarkdown,
  buildArchiveBibtexBundle,
  buildArchiveScopeLabel,
  buildBibliographyFilename,
  buildContributionHeatmap,
  computeDensityLevel,
  filterArchiveItemsByWindow,
  parseArchiveYmd,
} from '../utils/archiveInsights';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 17 archiveInsights pure engine: 52-week heatmap, drill-down & bibliography compiler', () => {
  it('handles empty input safely and builds a full 365-day zero-density grid', () => {
    const model = buildContributionHeatmap({ endDate: '2026-12-19' });

    expect(model.startDate).toBe('2025-12-20');
    expect(model.endDate).toBe('2026-12-19');
    expect(model.totalCount).toBe(0);
    expect(model.totalArticles).toBe(0);
    expect(model.totalHotspots).toBe(0);
    expect(model.activeDays).toBe(0);
    expect(model.longestStreak).toBe(0);
    expect(model.currentStreak).toBe(0);
    expect(model.peakDay).toBeNull();
    expect(model.peakMonth).toBeNull();
    expect(model.originalRatio).toBe(0);
    expect(model.hotspotRatio).toBe(0);
    expect(model.originalPercent).toBe(0);
    expect(model.hotspotPercent).toBe(0);

    const flatCells = model.weeks.flat().filter((c): c is NonNullable<typeof c> => c !== null);
    expect(flatCells).toHaveLength(365);
    expect(flatCells.every((c) => c.level === 0 && c.count === 0)).toBe(true);
    expect(model.weeks.length).toBeGreaterThanOrEqual(52);
  });

  it('parses cross-year & leap-year dates strictly and rejects impossible calendar dates', () => {
    expect(parseArchiveYmd('2024-02-29')).toBe('2024-02-29');
    expect(parseArchiveYmd('2024-02-29T18:45:00Z')).toBe('2024-02-29');
    expect(parseArchiveYmd('2025/1/9')).toBe('2025-01-09');
    expect(parseArchiveYmd('2026-12-31')).toBe('2026-12-31');

    // Non-leap Feb 29 & out-of-range dates MUST be rejected
    expect(parseArchiveYmd('2025-02-29')).toBe('');
    expect(parseArchiveYmd('2026-02-30')).toBe('');
    expect(parseArchiveYmd('2026-13-01')).toBe('');
    expect(parseArchiveYmd('2026-04-31')).toBe('');
    expect(parseArchiveYmd('not-a-date')).toBe('');
    expect(parseArchiveYmd('')).toBe('');
    expect(parseArchiveYmd(null)).toBe('');
    expect(parseArchiveYmd(undefined)).toBe('');

    const leapWindow = buildContributionHeatmap({
      endDate: '2024-03-05',
      items: [
        { kind: 'article', publishedAt: '2024-02-29T10:00:00Z' },
        { kind: 'hotspot', publishedAt: '2023-12-31' },
        { kind: 'hotspot', publishedAt: '2025-02-29' }, // invalid, ignored
        { kind: 'article', publishedAt: 'broken-date' }, // invalid, ignored
      ],
    });

    const flatCells = leapWindow.weeks.flat().filter((c): c is NonNullable<typeof c> => c !== null);
    expect(flatCells).toHaveLength(365);
    const feb29 = flatCells.find((c) => c.date === '2024-02-29');
    expect(feb29).toBeDefined();
    expect(feb29?.articles).toBe(1);
    expect(feb29?.count).toBe(1);
    expect(leapWindow.totalCount).toBe(2);
    expect(leapWindow.activeDays).toBe(2);
  });

  it('guarantees monotonic 0..4 density level scaling across arbitrary maxCount values', () => {
    for (const maxCount of [1, 3, 4, 8, 20, 50, 120]) {
      expect(computeDensityLevel(0, maxCount)).toBe(0);
      expect(computeDensityLevel(-3, maxCount)).toBe(0);
      let prev = 0;
      for (let c = 1; c <= maxCount; c += 1) {
        const lvl = computeDensityLevel(c, maxCount);
        expect(lvl).toBeGreaterThanOrEqual(1);
        expect(lvl).toBeLessThanOrEqual(4);
        expect(lvl).toBeGreaterThanOrEqual(prev);
        prev = lvl;
      }
      if (maxCount >= 4) {
        expect(computeDensityLevel(maxCount, maxCount)).toBe(4);
      }
    }
  });

  it('computes longest/current streak, peak month, original vs hotspot ratio, and avoids double counting', () => {
    const model = buildContributionHeatmap({
      endDate: '2026-12-19',
      heatmapDays: [
        // 4-day streak in Nov
        { date: '2026-11-10', count: 6, articles: 1, hotspots: 5 },
        { date: '2026-11-11', count: 8, articles: 2, hotspots: 6 },
        { date: '2026-11-12', count: 10, articles: 1, hotspots: 9 },
        { date: '2026-11-13', count: 4, articles: 0, hotspots: 4 },
        // 2-day current streak at end of window
        { date: '2026-12-18', count: 3, articles: 1, hotspots: 2 },
        { date: '2026-12-19', count: 5, articles: 1, hotspots: 4 },
      ],
      // Overlapping item on 2026-12-18 must NOT double-count existing heatmapDays
      items: [
        { kind: 'article', publishedAt: '2026-12-18T08:00:00Z' },
        { kind: 'hotspot', publishedAt: '2026-12-18T09:00:00Z' },
      ],
    });

    expect(model.totalArticles).toBe(6);
    expect(model.totalHotspots).toBe(30);
    expect(model.totalCount).toBe(36);
    expect(model.activeDays).toBe(6);
    expect(model.longestStreak).toBe(4);
    expect(model.currentStreak).toBe(2);
    expect(model.peakDay?.date).toBe('2026-11-12');
    expect(model.peakDay?.count).toBe(10);
    expect(model.peakMonth?.month).toBe('2026-11');
    expect(model.peakMonth?.count).toBe(28);
    expect(model.originalPercent + model.hotspotPercent).toBe(100);
    expect(model.originalPercent).toBe(17);
    expect(model.hotspotPercent).toBe(83);
  });

  it('filters chronicle items accurately by day, week, month, and year windows', () => {
    const sample = [
      { id: 1, publishedAt: '2026-12-18T10:00:00Z' },
      { id: 2, publishedAt: '2026-12-15' },
      { id: 3, publishedAt: '2026-11-28' },
      { id: 4, publishedAt: '2025-12-18' },
      { id: 5, publishedAt: 'invalid' },
    ];

    expect(filterArchiveItemsByWindow(sample, null).map((i) => i.id)).toEqual([1, 2, 3, 4, 5]);
    expect(
      filterArchiveItemsByWindow(sample, { mode: 'day', date: '2026-12-18' }).map((i) => i.id),
    ).toEqual([1]);
    expect(
      filterArchiveItemsByWindow(sample, {
        mode: 'week',
        startDate: '2026-12-14',
        endDate: '2026-12-20',
      }).map((i) => i.id),
    ).toEqual([1, 2]);
    expect(
      filterArchiveItemsByWindow(sample, { mode: 'month', month: '2026-12' }).map((i) => i.id),
    ).toEqual([1, 2]);
    expect(
      filterArchiveItemsByWindow(sample, { mode: 'year', year: 2025 }).map((i) => i.id),
    ).toEqual([4]);

    expect(buildArchiveScopeLabel({ mode: 'month', month: '2026-12' }, 'GRPO')).toBe(
      '2026-12 月度专题 · 关键词「GRPO」',
    );
  });

  it('compiles structured Markdown bibliography and collision-free Overleaf BibTeX bundle', () => {
    const items: ArchiveChronicleItem[] = [
      {
        id: 101,
        kind: 'article',
        title: 'MLA [Deep Dive] 推理内存带宽剖析',
        publishedAt: '2026-12-18T12:00:00Z',
        url: '/articles/101',
        category: 'AI基础设施',
        tags: ['MLA', 'DeepSeek'],
        summary: '量化 KV-Cache 压缩收益与矩阵吸收边界。',
      },
      {
        id: 501,
        kind: 'hotspot',
        title: 'Agentic-SAG2: Zero-Vector Hypergraph Retrieval',
        publishedAt: '2026-12-16T08:00:00Z',
        url: '/hotspots/501',
        category: 'Agent与工具',
        tags: ['SAG2', 'BM25'],
        reviewScore: 95,
        arxivId: '2610.22588v2',
        summary: '零向量超图多跳检索论文精读。',
      },
      // Deliberate citeKey collision with item 501 (same author/year/title first token)
      {
        id: 502,
        kind: 'hotspot',
        title: 'Agentic-SAG2: Follow-up Benchmark Report',
        publishedAt: '2026-11-20T08:00:00Z',
        url: '/hotspots/502',
        category: 'Agent与工具',
        arxivId: '2611.10001',
      },
    ];

    const md = buildArchiveBibliographyMarkdown(items, {
      scopeLabel: '2026 年度',
      generatedAt: '2026-12-19',
      siteOrigin: 'https://blog.qianxi7988.me',
    });

    expect(md).toContain('# DevLog 学术文献编年总目 · 2026 年度');
    expect(md).toContain('收录条目：**3** 篇（原创文章 1 篇 · AI 热点精读 2 篇）');
    expect(md).toContain('## 2026-12（2 篇）');
    expect(md).toContain('## 2026-11（1 篇）');
    expect(md).toContain('[MLA \\[Deep Dive\\] 推理内存带宽剖析](https://blog.qianxi7988.me/articles/101)');
    expect(md).toContain('[arXiv:2610.22588v2](https://arxiv.org/abs/2610.22588v2)');
    expect(md).toContain('审稿 95 分');
    expect(md).toContain('## 规范引用速查（Markdown 学术脚注）');

    const bib = buildArchiveBibtexBundle(items, {
      scopeLabel: '2026 年度',
      generatedAt: '2026-12-19',
      siteOrigin: 'https://blog.qianxi7988.me',
    });

    expect(bib).toContain('% DevLog Academic Bibliography Bundle (.bib)');
    expect(bib).toContain('% Entries   : 3');
    expect(bib).toContain('@misc{');
    expect(bib).toContain('@article{');
    expect(bib).toContain('eprint       = {2610.22588v2}');

    // Ensure ALL BibTeX citeKeys are strictly unique (no Overleaf duplicate key error)
    const keys = Array.from(bib.matchAll(/^@(?:article|misc)\{([^,]+),/gm)).map((m) => m[1]);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);

    // Empty inputs remain safe
    const emptyMd = buildArchiveBibliographyMarkdown([], { generatedAt: '2026-12-19' });
    expect(emptyMd).toContain('暂无可导出的已加载文献条目');
    const emptyBib = buildArchiveBibtexBundle([], { generatedAt: '2026-12-19' });
    expect(emptyBib).toContain('0 entries');

    expect(buildBibliographyFilename('2026-12 月度专题', 'bib', '2026-12-19')).toMatch(
      /^devlog-bibliography-.*2026-12-19\.bib$/,
    );
  });
});

describe('Wave 17 Archives.tsx UI integration & zero-violation static guards', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);

    vi.mocked(getArchivesOverview).mockResolvedValue({
      counts: {
        articles: 2,
        hotspots: 12,
        curriculum_lessons: 56,
        prompts: 37,
        forum_threads: 10,
        ai_daily_days: 30,
        total: 147,
      },
      heatmap: [
        { date: '2026-12-17', count: 2, articles: 0, hotspots: 2 },
        { date: '2026-12-18', count: 4, articles: 1, hotspots: 3 },
        { date: '2026-12-19', count: 3, articles: 0, hotspots: 3 },
        { date: '2026-11-15', count: 5, articles: 1, hotspots: 4 },
      ],
      years: [{ year: 2026, total: 14, articles: 2, hotspots: 12 }],
      streak_days: 3,
      active_days_365: 4,
    });

    vi.mocked(getTags).mockResolvedValue([
      { id: 1, name: 'MLA', slug: 'mla' },
      { id: 2, name: 'RLVR', slug: 'rlvr' },
    ]);

    vi.mocked(getArticles).mockResolvedValue({
      data: [
        {
          id: 101,
          title: 'DeepSeek MLA 推理内核实践',
          slug: 'deepseek-mla',
          summary: '围绕 FlashMLA 与 Decode 带宽上限展开。',
          category: 'AI基础设施',
          status: 'published',
          is_pinned: false,
          published_at: '2026-12-18T09:00:00Z',
          view_count: 500,
          like_count: 20,
          tags: [{ id: 1, name: 'MLA', slug: 'mla' }],
        },
        {
          id: 102,
          title: 'GRPO 组内相对优势后训练笔记',
          slug: 'grpo-notes',
          summary: '可验证奖励强化学习训练稳定性分析。',
          category: 'AI模型',
          status: 'published',
          is_pinned: false,
          published_at: '2026-11-15T09:00:00Z',
          view_count: 420,
          like_count: 18,
          tags: [{ id: 2, name: 'RLVR', slug: 'rlvr' }],
        },
      ],
      success: true,
      total: 2,
      page: 1,
      page_size: 100,
      total_pages: 1,
    });

    vi.mocked(getHotspotsMeta).mockResolvedValue({
      total_published: 12,
      topic_tag_counts: [{ name: '推理与部署', count: 8 }],
      archive_month_counts: [
        { month: '2026-12', count: 8 },
        { month: '2026-11', count: 4 },
      ],
    } as never);

    vi.mocked(getAiDailyIndex).mockResolvedValue(null as never);
    vi.mocked(getHotspots).mockResolvedValue({
      success: true,
      data: [],
      total: 0,
      page: 1,
      page_size: 30,
      total_pages: 0,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    host.remove();
  });

  it('renders SVG 52-week heatmap cockpit, drills down by month & day, collapses, and exports .md/.bib', async () => {
    const createUrlMock = vi.fn().mockReturnValue('blob:mock-archive');
    const revokeUrlMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createUrlMock,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeUrlMock,
    });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/archives'] },
          React.createElement(ToastProvider, null, React.createElement(Archives)),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    // 1. Cockpit + 365-cell SVG heatmap rendered with computed stats
    const cockpit = host.querySelector('[data-testid="research-evolution-cockpit"]');
    expect(cockpit).not.toBeNull();
    const svg = host.querySelector('[data-testid="research-heatmap-svg"]');
    expect(svg).not.toBeNull();
    const cells = svg?.querySelectorAll('rect[data-heatmap-date]') || [];
    expect(cells.length).toBe(365);

    const statsText = host.querySelector('[data-testid="research-cockpit-stats"]')?.textContent || '';
    expect(statsText).toContain('14');
    expect(statsText).toContain('2026-12');
    expect(statsText).toContain('3');

    // 2. Click month capsule -> filters to 2026-12 and shows clear button
    const decPill = host.querySelector('[data-month-pill="2026-12"]') as HTMLButtonElement;
    expect(decPill).not.toBeNull();
    await act(async () => {
      decPill.click();
    });
    expect(host.textContent).toContain('已按月份筛选：2026-12');
    expect(host.textContent).toContain('DeepSeek MLA 推理内核实践');
    expect(host.textContent).not.toContain('GRPO 组内相对优势后训练笔记');

    // Clear filter restores both articles
    const clearBtn = host.querySelector('[data-testid="cockpit-clear-filter"]') as HTMLButtonElement;
    expect(clearBtn).not.toBeNull();
    await act(async () => {
      clearBtn.click();
    });
    expect(host.textContent).toContain('GRPO 组内相对优势后训练笔记');

    // 3. Click SVG day cell -> sets day filter
    const dayRect = host.querySelector('rect[data-heatmap-date="2026-12-18"]') as SVGRectElement;
    expect(dayRect).not.toBeNull();
    await act(async () => {
      dayRect.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(host.textContent).toContain('已按日期筛选：2026-12-18');

    // Clear before exporting full set
    const clearBtn2 = host.querySelector('[data-testid="cockpit-clear-filter"]') as HTMLButtonElement;
    await act(async () => {
      clearBtn2.click();
    });

    // 4. Export .md, export .bib, and copy .bib
    const mdBtn = host.querySelector('[data-testid="export-chronicle-md"]') as HTMLButtonElement;
    const bibBtn = host.querySelector('[data-testid="export-chronicle-bib"]') as HTMLButtonElement;
    const copyBtn = host.querySelector('[data-testid="copy-chronicle-bib"]') as HTMLButtonElement;

    await act(async () => {
      mdBtn.click();
    });
    await act(async () => {
      bibBtn.click();
    });
    await act(async () => {
      copyBtn.click();
    });

    expect(createUrlMock).toHaveBeenCalledTimes(2);
    expect(anchorClickSpy).toHaveBeenCalledTimes(2);
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock.mock.calls[0][0]).toContain('@misc{');
    expect(writeTextMock.mock.calls[0][0]).toContain('DeepSeek MLA 推理内核实践');

    // 5. Collapse and re-expand cockpit
    const toggleBtn = host.querySelector(
      '[data-testid="toggle-research-cockpit"]',
    ) as HTMLButtonElement;
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    await act(async () => {
      toggleBtn.click();
    });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[data-testid="research-heatmap-svg"]')).toBeNull();

    await act(async () => {
      toggleBtn.click();
    });
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('[data-testid="research-heatmap-svg"]')).not.toBeNull();

    expect(revokeUrlMock).toBeDefined();

    await act(async () => {
      root.unmount();
    });
  });

  it('enforces React #310 hook-order safety, zero native alert(), and zero secret/IP leaks', () => {
    const targetFiles = [
      path.join(FRONTEND_ROOT, 'pages/Archives.tsx'),
      path.join(FRONTEND_ROOT, 'utils/archiveInsights.ts'),
    ];

    for (const filePath of targetFiles) {
      const src = fs.readFileSync(filePath, 'utf-8');
      // Zero native blocking dialogs
      expect(src).not.toMatch(/\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/);
      // Zero IPv4 / internal ports / secret env keys
      expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
      expect(src).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
      expect(src).not.toMatch(
        /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
      );
    }

    // React Error #310 guard on Archives.tsx: NO hook after any early return
    const archivesSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/Archives.tsx'), 'utf-8');
    const lines = archivesSrc.split(/\r?\n/);
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta|Toast|ArchivesData)\s*(?:<[^>]*>)?\s*\(/;

    const compStart = lines.findIndex((line) => /^const\s+Archives\s*:\s*React\.FC/.test(line));
    expect(compStart).toBeGreaterThanOrEqual(0);

    let firstEarlyReturnLine = -1;
    for (let i = compStart + 1; i < lines.length; i += 1) {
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
          `React Error #310 hazard in Archives.tsx:${i + 1}: Hook "${line.trim()}" appears after early return at line ${firstEarlyReturnLine + 1}`,
        );
      }
    }
  });
});
