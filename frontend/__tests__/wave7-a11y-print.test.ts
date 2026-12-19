import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import JsonLdSchema, {
  buildCollectionPageJsonLd,
  buildCourseJsonLd,
  buildItemListJsonLd,
  buildWebSiteJsonLd,
  escapeJsonLd,
} from '../components/JsonLdSchema';

vi.mock('../api/articles', () => ({
  getArticles: vi.fn().mockResolvedValue({
    data: [
      {
        id: 42,
        title: 'FlashAttention-3 异步流水线精读',
        summary: '深入解析 WGMMA 与 TMA 异步重叠设计',
        published_at: '2026-12-10T08:00:00Z',
        view_count: 320,
        like_count: 45,
        comment_count: 6,
        tags: [{ id: 1, name: 'CUDA' }],
      },
    ],
    total: 1,
    total_pages: 1,
  }),
  getTags: vi.fn().mockResolvedValue([{ id: 1, name: 'CUDA', article_count: 3 }]),
  prefetchArticleDetail: vi.fn(),
}));

vi.mock('../api/hotspots', () => ({
  getHotspots: vi.fn().mockResolvedValue({
    data: [
      {
        id: 101,
        topic_date: '2026-12-18',
        title: '高分殿堂论文：Agentic-SAG2',
        slug: 'agentic-sag2',
        summary: '零向量多跳超图检索',
        heat_score: 98,
        review_score: 94,
        status: 'published',
        primary_category: 'AI Agent',
        source_count: 3,
        tags: ['SAG2'],
      },
      {
        id: 102,
        topic_date: '2026-12-17',
        title: '普通论文：常规微调观察',
        slug: 'sft-note',
        summary: '常规实验报告',
        heat_score: 70,
        review_score: 86,
        status: 'published',
        primary_category: '大模型',
        source_count: 2,
        tags: ['SFT'],
      },
    ],
    total: 2,
    total_pages: 1,
  }),
  getHotspotsMeta: vi.fn().mockResolvedValue({
    total_published: 2,
    featured_ids: [101],
    category_counts: [{ name: 'AI Agent', count: 1 }],
    tag_counts: [],
    source_type_counts: [],
    source_domain_counts: [{ name: 'arxiv.org', count: 2 }],
    archive_month_counts: [{ month: '2026-12', count: 2 }],
  }),
  getFeaturedHotspots: vi.fn().mockResolvedValue([]),
  getLearningPaths: vi.fn().mockResolvedValue({
    phase: 'phase1',
    total_tracks: 1,
    total_lessons: 12,
    published_lessons: 12,
    phase1_completed: true,
    tracks: [
      {
        series_key: 'agent-engineering',
        title: 'Agent 工程实战',
        description: '从零构建可靠智能体系统',
        difficulty_level: 'intermediate',
        total_lessons: 12,
        published_count: 12,
        completed: true,
        lessons: [],
      },
    ],
  }),
  prefetchHotspotDetail: vi.fn(),
}));

import ArticleList from '../pages/ArticleList';
import HotspotsList from '../pages/HotspotsList';
import * as hotspotsApi from '../api/hotspots';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 7 CSS: Publication @media print & WCAG 2.2 AA Focus', () => {
  const css = fs.readFileSync(path.join(FRONTEND_ROOT, 'index.css'), 'utf-8');

  it('defines clear WCAG 2.2 AA :focus-visible outline and .skip-to-content styles', () => {
    expect(css).toContain('.skip-to-content');
    expect(css).toContain('.skip-to-content:focus-visible');
    expect(css).toContain(':focus-visible');
    expect(css).toMatch(/outline:\s*2px solid #0284c7/);
    expect(css).toMatch(/outline-color:\s*#38bdf8/);
  });

  it('defines publication-grade @media print rules hiding chrome, forcing white ink, expanding code, and preventing breaks', () => {
    const printIdx = css.indexOf('@media print');
    expect(printIdx).toBeGreaterThan(-1);
    const printBlock = css.slice(printIdx);

    // Page setup & high-contrast paper
    expect(printBlock).toContain('@page');
    expect(printBlock).toContain('size: A4');
    expect(printBlock).toContain('background: #ffffff !important');
    expect(printBlock).toContain('color: #0f172a !important');

    // Chrome hidden
    for (const selector of [
      'header:not(article header)',
      'nav',
      'footer',
      'aside',
      'form',
      '[aria-label="移动端底部导航"]',
      '[aria-label="沉浸式科研阅读工作室"]',
      '[aria-label="小魄罗 AI 助手"]',
      '[data-testid="pet-detail-capsule"]',
      '#comments-section',
      '#hotspot-comments',
      '.fixed',
    ]) {
      expect(printBlock, `missing print hide selector: ${selector}`).toContain(selector);
    }

    // Auto-expand collapsed/scrollable code blocks
    expect(printBlock).toContain('.code-collapsed');
    expect(printBlock).toContain('max-height: none !important');
    expect(printBlock).toContain('overflow: visible !important');
    expect(printBlock).toContain('white-space: pre-wrap !important');

    // Pagination break protection & content-visibility override
    expect(printBlock).toContain('break-inside: avoid');
    expect(printBlock).toContain('.katex-display');
    expect(printBlock).toContain('.mermaid-chart-container');
    expect(printBlock).toContain('content-visibility: visible !important');
  });
});

describe('Wave 7 JsonLdSchema XSS safety & Schema.org builders', () => {
  it('escapes </script>, angle brackets, ampersands, and line separators to prevent XSS breakout', () => {
    const payload = {
      '@type': 'ItemList',
      name: '</script><script>alert("xss")</script> & test\u2028\u2029',
    };
    const escaped = escapeJsonLd(payload);
    expect(escaped).not.toContain('</script>');
    expect(escaped).not.toContain('<script>');
    expect(escaped).toContain('\\u003c/script\\u003e');
    expect(escaped).toContain('\\u0026');
    expect(escaped).toContain('\\u2028');
    expect(escaped).toContain('\\u2029');
    expect(JSON.parse(escaped)).toEqual(payload);

    const html = renderToStaticMarkup(React.createElement(JsonLdSchema, { data: payload, id: 'xss-check' }));
    expect(html).toContain('type="application/ld+json"');
    expect(html).toContain('id="xss-check"');
    expect(html.toLowerCase()).not.toContain('</script><script>');
  });

  it('builds valid WebSite+SearchAction, Course, ItemList, and CollectionPage schemas', () => {
    const site = buildWebSiteJsonLd({ url: 'https://blog.qianxi7988.me' });
    expect(site['@type']).toBe('WebSite');
    expect((site.potentialAction as Record<string, unknown>)['@type']).toBe('SearchAction');

    const course = buildCourseJsonLd({
      name: 'Agent 工程实战',
      description: '12 讲系统专栏',
      url: 'https://blog.qianxi7988.me/hotspots?series_key=agent-engineering',
      numberOfLessons: 12,
    });
    expect(course['@type']).toBe('Course');
    expect((course.hasCourseInstance as Record<string, unknown>)['@type']).toBe('CourseInstance');

    const list = buildItemListJsonLd({
      name: '精选文章',
      items: [
        { name: 'A', url: 'https://blog.qianxi7988.me/articles/1' },
        { name: 'B', url: 'https://blog.qianxi7988.me/articles/2' },
      ],
    });
    expect(list['@type']).toBe('ItemList');
    expect(list.numberOfItems).toBe(2);
    expect((list.itemListElement as unknown as Array<{ position: number }>)[1].position).toBe(2);

    const col = buildCollectionPageJsonLd({
      name: '原创深度长文 · DevLog',
      url: 'https://blog.qianxi7988.me/articles',
      description: '技术长文目录',
      items: [{ name: 'A', url: 'https://blog.qianxi7988.me/articles/1' }],
    });
    expect(col['@type']).toBe('CollectionPage');
    expect((col.mainEntity as Record<string, unknown>)['@type']).toBe('ItemList');
  });
});

describe('Wave 7 ArticleList & HotspotsList SEO, JSON-LD, Quick Filters & Hooks Guard', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.clearAllMocks();
    document.title = 'initial-title';
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
  });

  it('guards against React hooks appearing after early return statements in ArticleList and HotspotsList', () => {
    const HOOK_CALL_RE = /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context)\s*(?:<[^>]*>)?\s*\(/;
    for (const relPath of ['pages/ArticleList.tsx', 'pages/HotspotsList.tsx']) {
      const lines = fs.readFileSync(path.join(FRONTEND_ROOT, relPath), 'utf-8').split(/\r?\n/);
      const start = lines.findIndex((l) => /^const\s+(ArticleList|HotspotsList)\s*:\s*React\.FC/.test(l));
      expect(start).toBeGreaterThanOrEqual(0);
      let earlyReturn = -1;
      for (let i = start + 1; i < lines.length; i++) {
        if (/^};/.test(lines[i])) break;
        if (earlyReturn === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(lines[i])) {
          if (/\breturn\s*(?:\(|<|null\b)/.test(lines.slice(i, i + 4).join('\n'))) {
            earlyReturn = i;
            continue;
          }
        }
        if (earlyReturn !== -1 && HOOK_CALL_RE.test(lines[i])) {
          throw new Error(`Hook after early return in ${relPath}:${i + 1}`);
        }
      }
    }
  });

  it('ArticleList updates document.title, mounts CollectionPage JSON-LD, and renders quick filter pills', async () => {
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(MemoryRouter, { initialEntries: ['/articles'] }, React.createElement(ArticleList)),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(document.title).toBe('原创深度长文 · DevLog');
    const ldNode = host.querySelector('script[type="application/ld+json"]#articles-collection-jsonld');
    expect(ldNode).not.toBeNull();
    const parsed = JSON.parse(ldNode?.textContent || '{}');
    expect(parsed['@type']).toBe('CollectionPage');
    expect(parsed.mainEntity.itemListElement[0].name).toBe('FlashAttention-3 异步流水线精读');

    expect(host.textContent).toContain('🔥 热读精选');
    expect(host.textContent).toContain('❤️ 高赞口碑');

    await act(async () => {
      root.unmount();
    });
    expect(document.title).toBe('initial-title');
  });

  it('HotspotsList updates document.title, mounts JSON-LD, and supports 90+ & curriculum quick pills', async () => {
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(MemoryRouter, { initialEntries: ['/hotspots'] }, React.createElement(HotspotsList)),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(document.title).toBe('AI 前沿论文精读 · DevLog');
    const ldNode = host.querySelector('script[type="application/ld+json"]#hotspots-collection-jsonld');
    expect(ldNode).not.toBeNull();
    expect(JSON.parse(ldNode?.textContent || '{}')['@type']).toBe('CollectionPage');
    expect(host.textContent).toContain('审稿 94');

    // Click 90+ hall of fame capsule
    const highScoreBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('90+ 殿堂高分'),
    );
    expect(highScoreBtn).toBeDefined();
    await act(async () => {
      highScoreBtn?.click();
      await Promise.resolve();
    });

    expect(document.title).toBe('90+ 殿堂高分 · AI 前沿论文精读 · DevLog');
    expect(hotspotsApi.getHotspots).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sort_by: 'review_score',
        sort_order: 'desc',
      }),
    );
    // Only >=90 item remains visible on client side
    expect(host.textContent).toContain('高分殿堂论文：Agentic-SAG2');
    expect(host.textContent).not.toContain('普通论文：常规微调观察');

    // Click 五维教学专栏 capsule
    const curriculumBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('五维教学专栏'),
    );
    expect(curriculumBtn).toBeDefined();
    await act(async () => {
      curriculumBtn?.click();
      await Promise.resolve();
    });
    expect(hotspotsApi.getHotspots).toHaveBeenLastCalledWith(
      expect.objectContaining({
        curriculum_only: true,
      }),
    );

    await act(async () => {
      root.unmount();
    });
    expect(document.title).toBe('initial-title');
  });
});
