import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import AiHotFeedTab from '../components/aihot/AiHotFeedTab';
import { NormalizedFeedItem } from '../components/aihot/aihotUtils';
import AiDaily from '../pages/AiDaily';
import AiWeekly from '../pages/AiWeekly';
import Leaderboard from '../pages/Leaderboard';
import AiResets from '../pages/AiResets';

vi.mock('../api/aiDaily', () => ({
  getAiDaily: vi.fn().mockResolvedValue({
    date: '2026-12-19',
    fetchedAt: '2026-12-19T10:00:00Z',
    sections: [
      {
        label: '模型动态',
        items: [
          {
            title: '测试日报条目',
            summary: '测试摘要',
            sourceName: 'AIHOT',
            sourceUrl: 'https://example.com/daily',
          },
        ],
      },
    ],
    flashes: [],
  }),
  getAiDailyIndex: vi.fn().mockResolvedValue({
    total: 1,
    months: [
      {
        month: '2026-12',
        label: '2026 年 12 月',
        count: 1,
        days: [{ date: '2026-12-19', label: '12-19', path: '/data/ai-daily.json' }],
      },
    ],
  }),
  getAiSelected: vi.fn().mockResolvedValue({
    total: 2,
    fetchedAt: '2026-12-19T10:00:00Z',
    items: [
      {
        id: 'sel-1',
        title: '模型发布',
        url: 'https://example.com/1',
        category: 'ai-models',
      },
      {
        id: 'sel-2',
        title: '行业新闻',
        url: 'https://example.com/2',
        category: 'industry',
      },
    ],
    categories: [
      { key: 'all', count: 2, items: [] },
      { key: 'ai-models', count: 1, items: [] },
      { key: 'ai-products', count: 0, items: [] },
      { key: 'industry', count: 1, items: [] },
      { key: 'paper', count: 0, items: [] },
      { key: 'tip', count: 0, items: [] },
      { key: 'opinion', count: 0, items: [] },
    ],
  }),
}));

vi.mock('../api/aiExtras', () => ({
  getAiWeekly: vi.fn().mockResolvedValue({
    updatedAt: '2026-12-19T10:00:00Z',
    latest: {
      key: '2026-W51',
      periodStart: '2026-12-14',
      periodEnd: '2026-12-20',
      headline: '本周 AI 要闻汇总',
      sections: [],
    },
    issues: [
      {
        key: '2026-W51',
        periodStart: '2026-12-14',
        periodEnd: '2026-12-20',
        headline: '本周 AI 要闻汇总',
      },
    ],
  }),
  getAiMonthly: vi.fn().mockResolvedValue({
    updatedAt: '2026-12-19T10:00:00Z',
    latest: {
      key: '2026-12',
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      headline: '本月 AI 趋势复盘',
      sections: [],
    },
    issues: [
      {
        key: '2026-12',
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        headline: '本月 AI 趋势复盘',
      },
    ],
  }),
  getAiResets: vi.fn().mockResolvedValue({
    updatedAt: '2026-12-19T10:00:00Z',
    sourceUrl: 'https://aihot.news/codex-reset',
    sources: [
      {
        key: 'codex',
        label: 'Codex',
        checkedAt: '2026-12-19T10:00:00Z',
        events: [],
      },
    ],
  }),
}));

vi.mock('../api/aiLeaderboard', () => ({
  getLeaderboard: vi.fn().mockResolvedValue({
    updatedAt: '2026-12-19T10:00:00Z',
    sourceUrl: 'https://aihot.news/leaderboard',
    run: { generatedAt: '2026-12-19T10:00:00Z' },
    models: {
      'm-alpha': {
        name: 'Alpha-70B',
        provider: 'TestLab',
        contextWindowTokens: 128000,
        price: { inputCny: 2, outputCny: 6 },
      },
    },
    boards: [
      {
        key: 'overall',
        name: '综合榜',
        entries: [{ slug: 'm-alpha', rank: 1, score: 92.5 }],
      },
    ],
  }),
}));

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Wave 8 AIHOT polish suite', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    document.title = 'Initial Title';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
  });

  async function flushAsync() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('hides zero-count secondary category pills in AiHotFeedTab unless actively selected', async () => {
    const selectedItems: NormalizedFeedItem[] = [
      {
        id: 'f-model-1',
        title: 'Model Item 1',
        categoryKey: 'model',
        categoryLabel: '模型',
      },
      {
        id: 'f-paper-1',
        title: 'Paper Item 1',
        categoryKey: 'paper',
        categoryLabel: '论文',
      },
    ];
    const allItems: NormalizedFeedItem[] = [
      ...selectedItems,
      {
        id: 'f-firsthand-1',
        title: 'Firsthand Item 1',
        categoryKey: 'firsthand',
        categoryLabel: '一手',
      },
    ];

    await act(async () => {
      root!.render(
        React.createElement(AiHotFeedTab, {
          feedSelected: selectedItems,
          feedAll: allItems,
          starredItems: [],
          starredMap: {},
          readSet: new Set<string>(),
          loading: false,
          unavailable: false,
          onMarkRead: () => {},
          onMarkManyRead: () => {},
          onToggleStar: () => {},
        })
      );
    });

    const getPillLabels = () =>
      Array.from(container!.querySelectorAll('button')).map((b) => (b.textContent || '').trim());

    // In selected mode: 一手 has 0 items -> hidden; 模型 & 论文 have 1 -> visible; 全部 -> visible
    let labels = getPillLabels();
    expect(labels.some((t) => t.startsWith('全部'))).toBe(true);
    expect(labels.some((t) => t.startsWith('模型'))).toBe(true);
    expect(labels.some((t) => t.startsWith('论文'))).toBe(true);
    expect(labels.some((t) => t.startsWith('一手'))).toBe(false);
    expect(labels.some((t) => t.startsWith('教程'))).toBe(false);
    expect(labels.some((t) => t.startsWith('观点'))).toBe(false);

    // Switch to 'all' mode -> 一手 now has 1 item and becomes visible
    const allModeBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      (b.textContent || '').trim().startsWith('全部') && (b.textContent || '').includes('3')
    );
    expect(allModeBtn).toBeTruthy();
    await act(async () => {
      allModeBtn!.click();
    });

    const firsthandBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      (b.textContent || '').trim().startsWith('一手')
    );
    expect(firsthandBtn).toBeTruthy();

    // Activate 一手, then switch back to 'selected' where count is 0 -> active 一手 pill MUST remain visible
    await act(async () => {
      firsthandBtn!.click();
    });
    const selectedModeBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      (b.textContent || '').trim().startsWith('精选')
    );
    expect(selectedModeBtn).toBeTruthy();
    await act(async () => {
      selectedModeBtn!.click();
    });

    labels = getPillLabels();
    expect(labels.some((t) => t.startsWith('一手') && t.endsWith('0'))).toBe(true);
  });

  it('sets dynamic SEO title, quick capsules (/digest, /radar), and hides empty selected tabs on AiDaily', async () => {
    await act(async () => {
      root!.render(
        React.createElement(MemoryRouter, null, React.createElement(AiDaily, { embedded: false }))
      );
    });
    await flushAsync();

    expect(document.title).toBe('AI 每日情报日报 · DevLog');

    const links = Array.from(container!.querySelectorAll('a')).map((a) => ({
      href: a.getAttribute('href'),
      text: (a.textContent || '').trim(),
    }));
    expect(links.some((l) => l.href === '/digest' && l.text.includes('定制专属高信噪比 RSS'))).toBe(true);
    expect(links.some((l) => l.href === '/radar' && l.text.includes('AI 技术雷达'))).toBe(true);

    // Switch to standalone '实时精选' tab and verify 0-count secondary tabs are hidden
    const selectedTabBtn = Array.from(container!.querySelectorAll('button')).find(
      (b) => (b.textContent || '').trim() === '实时精选'
    );
    expect(selectedTabBtn).toBeTruthy();
    await act(async () => {
      selectedTabBtn!.click();
    });
    await flushAsync();

    const pillTexts = Array.from(container!.querySelectorAll('#ai-selected button')).map((b) =>
      (b.textContent || '').trim()
    );
    expect(pillTexts.some((t) => t.startsWith('全部'))).toBe(true);
    expect(pillTexts.some((t) => t.startsWith('模型'))).toBe(true);
    expect(pillTexts.some((t) => t.startsWith('行业'))).toBe(true);
    expect(pillTexts.some((t) => t.startsWith('论文'))).toBe(false);
    expect(pillTexts.some((t) => t.startsWith('技巧'))).toBe(false);
  });

  it('sets dynamic SEO title and quick capsules (/digest, /radar) on AiWeekly', async () => {
    await act(async () => {
      root!.render(
        React.createElement(MemoryRouter, null, React.createElement(AiWeekly, { embedded: false }))
      );
    });
    await flushAsync();

    expect(document.title).toBe('AI 周报与月度趋势 · DevLog');
    const links = Array.from(container!.querySelectorAll('a')).map((a) => ({
      href: a.getAttribute('href'),
      text: (a.textContent || '').trim(),
    }));
    expect(links.some((l) => l.href === '/digest' && l.text.includes('定制专属高信噪比 RSS'))).toBe(true);
    expect(links.some((l) => l.href === '/radar' && l.text.includes('AI 技术雷达'))).toBe(true);
  });

  it('sets dynamic SEO title and renders /benchmarks VRAM matcher CTA banner on Leaderboard', async () => {
    await act(async () => {
      root!.render(
        React.createElement(MemoryRouter, null, React.createElement(Leaderboard, { embedded: false }))
      );
    });
    await flushAsync();

    expect(document.title).toBe('AI 模型综合排行榜 · DevLog');
    const bannerLink = container!.querySelector('a[href="/benchmarks"]');
    expect(bannerLink).toBeTruthy();
    expect(bannerLink!.textContent).toContain('RTX 4090 / H800');
    expect(bannerLink!.textContent).toContain('2026 帕累托前沿与显卡显存匹配器');
  });

  it('sets dynamic SEO title on AiResets', async () => {
    await act(async () => {
      root!.render(
        React.createElement(MemoryRouter, null, React.createElement(AiResets, { embedded: false }))
      );
    });
    await flushAsync();

    expect(document.title).toBe('大模型额度重置监控 · DevLog');
  });

  it('preserves hub title when sub-pages are mounted with embedded=true', async () => {
    document.title = 'AI 实时情报中枢 · DevLog';

    const pages = [AiDaily, AiWeekly, Leaderboard, AiResets];
    for (const Page of pages) {
      await act(async () => {
        root!.render(
          React.createElement(MemoryRouter, null, React.createElement(Page, { embedded: true }))
        );
      });
      await flushAsync();
      expect(document.title).toBe('AI 实时情报中枢 · DevLog');
    }
  });

  it('keeps usePageMeta before any early return across all four AIHOT sub-pages and respects line budget', () => {
    const pagesDir = path.resolve(__dirname, '../pages');
    for (const file of ['AiDaily.tsx', 'AiWeekly.tsx', 'Leaderboard.tsx', 'AiResets.tsx']) {
      const src = fs.readFileSync(path.join(pagesDir, file), 'utf8');
      const hookIdx = src.indexOf('usePageMeta(');
      expect(hookIdx).toBeGreaterThan(-1);
      const loadingReturnIdx = src.indexOf('if (loading)');
      if (loadingReturnIdx !== -1) {
        expect(hookIdx).toBeLessThan(loadingReturnIdx);
      }
    }

    const aihotLines = fs.readFileSync(path.join(pagesDir, 'AiHotHub.tsx'), 'utf8').split('\n').length;
    expect(aihotLines).toBeLessThan(400);
  });
});
