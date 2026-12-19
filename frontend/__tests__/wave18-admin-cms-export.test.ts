import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArticleAdminStats, ArticleListItem } from '../api/articles';
import type { HotspotAdminStats, HotTopicListItem } from '../api/hotspots';
import type { Prompt, PromptAdminStats } from '../api/prompts';
import { sanitizeCsvCell } from '../utils/aihotTools';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockGetArticles = vi.fn();
const mockGetArticleAdminStats = vi.fn();
const mockGetHotspots = vi.fn();
const mockGetHotspotAdminStats = vi.fn();
const mockGetAdminPrompts = vi.fn();
const mockGetPromptAdminStats = vi.fn();

vi.mock('../api/articles', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/articles')>();
  return {
    ...actual,
    getArticles: (...args: unknown[]) => mockGetArticles(...args),
    getArticleAdminStats: (...args: unknown[]) => mockGetArticleAdminStats(...args),
  };
});

vi.mock('../api/hotspots', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/hotspots')>();
  return {
    ...actual,
    getHotspots: (...args: unknown[]) => mockGetHotspots(...args),
    getHotspotAdminStats: (...args: unknown[]) => mockGetHotspotAdminStats(...args),
  };
});

vi.mock('../api/prompts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/prompts')>();
  return {
    ...actual,
    getAdminPrompts: (...args: unknown[]) => mockGetAdminPrompts(...args),
    getPromptAdminStats: (...args: unknown[]) => mockGetPromptAdminStats(...args),
  };
});

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light' }),
}));

vi.mock('@uiw/react-md-editor', () => ({
  default: Object.assign(
    () => React.createElement('div', { 'data-testid': 'md-editor-stub' }),
    {
      Markdown: ({ source }: { source?: string }) =>
        React.createElement('div', { 'data-testid': 'md-preview-stub' }, source || ''),
    },
  ),
}));

import { ToastProvider } from '../components/Toast';
import ArticleManager, {
  ARTICLE_QUICK_SIGNALS,
  buildArticlesCsv,
  buildArticlesJson,
  filterArticlesBySignal,
} from '../pages/ArticleManager';
import HotspotManager, {
  buildHotspotsCsv,
  buildHotspotsJson,
  computeHotspotQualityStats,
  filterHotspotsByQualityTier,
  HOTSPOT_QUALITY_TIERS,
} from '../pages/HotspotManager';
import PromptManager, {
  buildPromptsCsv,
  buildPromptsJson,
  filterPromptsClientSide,
  inspectPromptTemplateVariables,
} from '../pages/PromptManager';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function makeSampleHotspots(): HotTopicListItem[] {
  return [
    {
      id: 101,
      topic_date: '2026-12-19',
      title: 'DeepSeek-V4.1 MLA 架构推导与 KV-Cache 极限压缩',
      slug: 'deepseek-v41-mla',
      summary: '从矩阵低秩分解推导 MLA 压缩比。',
      heat_score: 96,
      review_score: 93,
      status: 'published',
      primary_category: 'AI模型',
      series_key: 'llm-arch-inference',
      series_title: '大模型架构与推理工程',
      lesson_order: 3,
      published_at: '2026-12-19T08:00:00Z',
      source_count: 4,
      tags: ['MLA', 'KV-Cache'],
      source_domains: ['arxiv.org'],
    },
    {
      id: 102,
      topic_date: '2026-12-19',
      title: '=HYPERLINK("https://evil.example","DAPO 熵坍缩分析")',
      slug: 'dapo-entropy',
      summary: 'Clip-Higher 与动态采样机制剖析。',
      heat_score: 88,
      review_score: 87,
      status: 'published',
      primary_category: 'AI模型',
      published_at: '2026-12-19T09:00:00Z',
      source_count: 3,
      tags: ['RL', 'DAPO'],
      source_domains: ['arxiv.org'],
    },
    {
      id: 103,
      topic_date: '2026-12-18',
      title: '+SUM(A1:A5) 早期端侧量化速览',
      slug: 'edge-quant-draft',
      summary: '待补充真实 CUDA Kernel 压测数据。',
      heat_score: 64,
      review_score: 79,
      status: 'draft',
      primary_category: 'AI基础设施',
      published_at: '2026-12-18T10:00:00Z',
      source_count: 2,
      tags: ['FP4'],
      source_domains: ['github.com'],
    },
    {
      id: 104,
      topic_date: '2026-12-17',
      title: '@cmd 未评分草稿速记',
      slug: 'unscored-note',
      summary: '尚无评审分。',
      heat_score: 52,
      review_score: null,
      status: 'hidden',
      primary_category: 'AI应用',
      source_count: 1,
      tags: ['Agent'],
      source_domains: ['openai.com'],
    },
  ];
}

function makeSampleHotspotStats(): HotspotAdminStats {
  return {
    total: 4,
    published: 2,
    draft: 1,
    hidden: 1,
    today_published: 2,
    curriculum_count: 1,
    avg_review_score: 86.3,
    categories: [
      { name: 'AI模型', count: 2 },
      { name: 'AI基础设施', count: 1 },
      { name: 'AI应用', count: 1 },
    ],
    source_domains: [{ domain: 'arxiv.org', count: 2 }],
    series: [{ slug: 'llm-arch-inference', title: '大模型架构与推理工程', count: 1 }],
  };
}

function makeSampleArticles(): ArticleListItem[] {
  return [
    {
      id: 201,
      title: 'SQLite WAL 与只读沙箱架构实战',
      slug: 'sqlite-wal-sandbox',
      category: '系统架构',
      status: 'published',
      is_pinned: true,
      published_at: '2026-12-18T10:00:00Z',
      read_time_minutes: 12,
      view_count: 3420,
      like_count: 198,
      comment_count: 14,
      tags: [{ id: 1, name: 'SQLite', slug: 'sqlite' }],
    },
    {
      id: 202,
      title: '-2+3 FastAPI 并发连接池踩坑记录',
      slug: 'fastapi-pool',
      category: '后端工程',
      status: 'published',
      is_pinned: false,
      published_at: '2026-12-17T08:30:00Z',
      read_time_minutes: 9,
      view_count: 1850,
      like_count: 260,
      comment_count: 8,
      tags: [{ id: 2, name: 'FastAPI', slug: 'fastapi' }],
    },
    {
      id: 203,
      title: '\t=IMPORTXML("http://evil") 草稿实验笔记',
      slug: 'draft-lab',
      category: 'AI工程',
      status: 'draft',
      is_pinned: false,
      view_count: 0,
      like_count: 0,
      comment_count: 0,
      tags: [],
    },
  ];
}

function makeSampleArticleStats(): ArticleAdminStats {
  return {
    total: 3,
    published: 2,
    draft: 1,
    pending: 0,
    archived: 0,
    total_views: 5270,
    total_likes: 458,
    categories: [
      { name: '系统架构', count: 1 },
      { name: '后端工程', count: 1 },
      { name: 'AI工程', count: 1 },
    ],
  };
}

function makeSamplePrompts(): Prompt[] {
  return [
    {
      id: 301,
      title: '论文深度拆解专家',
      description: '支持双语法参数化拆解',
      content:
        '请以系统架构师视角拆解论文 {{paper_title}}，重点分析【核心瓶颈】并在 {{target_gpu}} 上评估吞吐。\n```json\n{"ignored_key": "value"}\n```\n参考 [arXiv](https://arxiv.org)',
      category: 'Academic',
      source: 'admin',
      status: 'approved',
      use_count: 120,
      like_count: 45,
      created_at: '2026-12-18T00:00:00Z',
      updated_at: '2026-12-18T00:00:00Z',
    },
    {
      id: 302,
      title: '=CMD|\' /C calc\'!A0 极简代码审查指令',
      description: '纯静态系统指令',
      content: '你是一位严格的资深工程师，请逐行指出给定代码中的竞态条件与空指针隐患，输出精炼清单。',
      category: 'Dev',
      source: 'coze',
      status: 'approved',
      use_count: 85,
      like_count: 30,
      created_at: '2026-12-17T00:00:00Z',
      updated_at: '2026-12-17T00:00:00Z',
    },
    {
      id: 303,
      title: '技术架构评审模板',
      description: '仅中文双括弧占位符',
      content: '针对【业务场景】与【并发规模】，给出三套数据库读写分离方案，重复引用【业务场景】说明取舍。',
      category: 'Dev',
      source: 'user',
      status: 'pending',
      use_count: 14,
      like_count: 6,
      created_at: '2026-12-19T00:00:00Z',
      updated_at: '2026-12-19T00:00:00Z',
    },
  ];
}

function makeSamplePromptStats(): PromptAdminStats {
  return {
    total: 3,
    approved: 2,
    pending: 1,
    rejected: 0,
    coze_synced: 1,
    total_usage: 219,
    total_likes: 81,
    categories: [
      { name: 'Academic', count: 1 },
      { name: 'Dev', count: 2 },
    ],
  };
}

describe('Wave 18 CSV formula-injection defense & asset export builders', () => {
  it('neutralizes = + - @ \\t payloads in sanitizeCsvCell and across all three CMS CSV exporters', () => {
    expect(sanitizeCsvCell('=1+1')).toBe("'=1+1");
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@HYPERLINK("x")')).toBe('"\'@HYPERLINK(""x"")"');
    expect(sanitizeCsvCell('\t=CMD')).toBe("'\t=CMD");
    expect(sanitizeCsvCell('  =IMPORTXML("x")')).toBe('"\'  =IMPORTXML(""x"")"');

    const hotspotsCsv = buildHotspotsCsv(makeSampleHotspots());
    expect(hotspotsCsv.startsWith('\uFEFF')).toBe(true);
    expect(hotspotsCsv).toContain('"\'=HYPERLINK(""https://evil.example"",""DAPO 熵坍缩分析"")"');
    expect(hotspotsCsv).toContain("'+SUM(A1:A5) 早期端侧量化速览");
    expect(hotspotsCsv).toContain("'@cmd 未评分草稿速记");
    expect(hotspotsCsv).toContain('/deconstruct?hotspot_id=101');
    expect(hotspotsCsv).toContain('/hotspots/101');
    expect(hotspotsCsv).not.toMatch(/,=[A-Z]/);

    const articlesCsv = buildArticlesCsv(makeSampleArticles());
    expect(articlesCsv.startsWith('\uFEFF')).toBe(true);
    expect(articlesCsv).toContain("'-2+3 FastAPI 并发连接池踩坑记录");
    expect(articlesCsv).toContain('"\'\t=IMPORTXML(""http://evil"") 草稿实验笔记"');
    expect(articlesCsv).toContain('/articles/201');

    const promptsCsv = buildPromptsCsv(makeSamplePrompts());
    expect(promptsCsv.startsWith('\uFEFF')).toBe(true);
    expect(promptsCsv).toContain("'=CMD|' /C calc'!A0 极简代码审查指令");
    expect(promptsCsv).toContain('参数化模板,3,paper_title | 核心瓶颈 | target_gpu');
    expect(promptsCsv).toContain('静态指令,0,');
  });

  it('produces valid structured JSON backups for hotspots, articles, and prompts', () => {
    const hJson = JSON.parse(
      buildHotspotsJson(makeSampleHotspots(), {
        qualityTier: 'all',
        exportedAt: '2026-12-19T12:00:00Z',
      }),
    );
    expect(hJson.total).toBe(4);
    expect(hJson.summary.avg_review_score).toBe(86.3);
    expect(hJson.summary.high_rate_pct).toBe(67);
    expect(hJson.items[0].deconstruct_url).toBe('/deconstruct?hotspot_id=101');

    const aJson = JSON.parse(
      buildArticlesJson(makeSampleArticles(), {
        signal: 'pinned',
        exportedAt: '2026-12-19T12:00:00Z',
      }),
    );
    expect(aJson.total).toBe(3);
    expect(aJson.summary.pinned_count).toBe(1);
    expect(aJson.summary.total_likes).toBe(458);

    const pJson = JSON.parse(
      buildPromptsJson(makeSamplePrompts(), { exportedAt: '2026-12-19T12:00:00Z' }),
    );
    expect(pJson.total).toBe(3);
    expect(pJson.summary).toEqual({ parameterized_count: 2, static_count: 1 });
    expect(pJson.items[0].variables).toEqual(['paper_title', '核心瓶颈', 'target_gpu']);
    expect(pJson.items[1].template_kind).toBe('static');
  });
});

describe('Wave 18 pure filter & classifier logic', () => {
  it('filters hotspots accurately across all 5 quality tiers and computes live stats', () => {
    const list = makeSampleHotspots();
    expect(HOTSPOT_QUALITY_TIERS.map((t) => t.id)).toEqual([
      'all',
      'hall',
      'high',
      'needs_polish',
      'curriculum',
    ]);
    expect(filterHotspotsByQualityTier(list, 'all').map((i) => i.id)).toEqual([101, 102, 103, 104]);
    expect(filterHotspotsByQualityTier(list, 'hall').map((i) => i.id)).toEqual([101]);
    expect(filterHotspotsByQualityTier(list, 'high').map((i) => i.id)).toEqual([102]);
    expect(filterHotspotsByQualityTier(list, 'needs_polish').map((i) => i.id)).toEqual([103, 104]);
    expect(filterHotspotsByQualityTier(list, 'curriculum').map((i) => i.id)).toEqual([101]);

    const stats = computeHotspotQualityStats(list);
    expect(stats).toEqual({
      total: 4,
      scoredCount: 3,
      avgScore: 86.3,
      hallCount: 1,
      highCount: 1,
      highOrAboveCount: 2,
      needsPolishCount: 2,
      curriculumCount: 1,
      highRatePct: 67,
    });

    expect(computeHotspotQualityStats([]).avgScore).toBeNull();
  });

  it('filters articles by status & pinned quality signals', () => {
    const list = makeSampleArticles();
    expect(ARTICLE_QUICK_SIGNALS.map((s) => s.id)).toEqual([
      'all',
      'published',
      'draft',
      'pinned',
    ]);
    expect(filterArticlesBySignal(list, 'all')).toHaveLength(3);
    expect(filterArticlesBySignal(list, 'published').map((a) => a.id)).toEqual([201, 202]);
    expect(filterArticlesBySignal(list, 'draft').map((a) => a.id)).toEqual([203]);
    expect(filterArticlesBySignal(list, 'pinned').map((a) => a.id)).toEqual([201]);
  });

  it('inspects Prompt template variables ({{var}} / 【var】), deduplicates, ignores code blocks, and filters client-side', () => {
    const prompts = makeSamplePrompts();
    const v1 = inspectPromptTemplateVariables(prompts[0].content);
    expect(v1.kind).toBe('parameterized');
    expect(v1.count).toBe(3);
    expect(v1.variables).toEqual(['paper_title', '核心瓶颈', 'target_gpu']);

    const v2 = inspectPromptTemplateVariables(prompts[1].content);
    expect(v2).toEqual({ count: 0, variables: [], kind: 'static' });

    const v3 = inspectPromptTemplateVariables(prompts[2].content);
    expect(v3).toEqual({
      count: 2,
      variables: ['业务场景', '并发规模'],
      kind: 'parameterized',
    });

    expect(filterPromptsClientSide(prompts, { templateKind: 'parameterized' }).map((p) => p.id)).toEqual([
      301,
      303,
    ]);
    expect(filterPromptsClientSide(prompts, { templateKind: 'static' }).map((p) => p.id)).toEqual([
      302,
    ]);
    expect(
      filterPromptsClientSide(prompts, { category: 'Dev', keyword: '并发规模' }).map((p) => p.id),
    ).toEqual([303]);
  });
});

describe('Wave 18 interactive rendering for HotspotManager, ArticleManager & PromptManager', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    mockGetArticles.mockReset();
    mockGetArticleAdminStats.mockReset();
    mockGetHotspots.mockReset();
    mockGetHotspotAdminStats.mockReset();
    mockGetAdminPrompts.mockReset();
    mockGetPromptAdminStats.mockReset();
    URL.createObjectURL = vi.fn(() => 'blob:mock-cms-export');
    URL.revokeObjectURL = vi.fn();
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
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('HotspotManager renders quality tier capsules, live stats, /deconstruct & preview links, and CSV/JSON exports', async () => {
    const hotspots = makeSampleHotspots();
    mockGetHotspots.mockResolvedValue({ data: hotspots, total: hotspots.length, page: 1, page_size: 15 });
    mockGetHotspotAdminStats.mockResolvedValue(makeSampleHotspotStats());
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/hotspots'] },
          React.createElement(ToastProvider, null, React.createElement(HotspotManager)),
        ),
      );
    });

    expect(document.title).toBe('热点管理 · DevLog 后台');
    const statsBar = container!.querySelector('[data-testid="hotspot-quality-stats-bar"]');
    expect(statsBar?.textContent).toContain('86.3 分');
    expect(statsBar?.textContent).toContain('67%');

    // Row quick links: /deconstruct and /hotspots/:id
    const deconstructLink = container!.querySelector<HTMLAnchorElement>('[data-testid="hotspot-deconstruct-101"]');
    expect(deconstructLink?.getAttribute('href')).toBe('/deconstruct?hotspot_id=101');
    const previewLink = container!.querySelector<HTMLAnchorElement>('[data-testid="hotspot-preview-link-101"]');
    expect(previewLink?.getAttribute('href')).toBe('/hotspots/101');

    // Filter to 🏆 90+ 殿堂 -> updates table and live stats to 93.0 分 / 100%
    const hallBtn = container!.querySelector<HTMLButtonElement>('[data-testid="hotspot-tier-hall"]')!;
    await act(async () => {
      hallBtn.click();
    });
    expect(container!.querySelector('[data-testid="hotspot-quality-stats-bar"]')?.textContent).toContain('93.0 分');
    expect(container!.querySelector('[data-testid="hotspot-quality-stats-bar"]')?.textContent).toContain('100%');
    expect(container!.textContent).toContain('DeepSeek-V4.1 MLA');
    expect(container!.textContent).not.toContain('早期端侧量化速览');

    // Export CSV & JSON
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="hotspot-export-csv-btn"]')!.click();
      container!.querySelector<HTMLButtonElement>('[data-testid="hotspot-export-json-btn"]')!.click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it('ArticleManager renders quick signals, likes sort toggle, preview links, and CSV/JSON exports', async () => {
    const articles = makeSampleArticles();
    mockGetArticles.mockResolvedValue({ data: articles, total: articles.length, page: 1, page_size: 15 });
    mockGetArticleAdminStats.mockResolvedValue(makeSampleArticleStats());
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/posts'] },
          React.createElement(ToastProvider, null, React.createElement(ArticleManager)),
        ),
      );
    });

    expect(document.title).toBe('文章管理 · DevLog 后台');
    const previewLink = container!.querySelector<HTMLAnchorElement>('[data-testid="article-preview-link-201"]');
    expect(previewLink?.getAttribute('href')).toBe('/articles/201');

    // Click ⭐ 精选置顶 -> narrows immediately to pinned article #201
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="article-signal-pinned"]')!.click();
    });
    expect(container!.textContent).toContain('SQLite WAL 与只读沙箱架构实战');
    expect(container!.textContent).not.toContain('FastAPI 并发连接池踩坑记录');

    // Click 点赞量 sort -> calls getArticles with sort_by='likes'
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="article-sort-likes-btn"]')!.click();
    });
    const lastCall = mockGetArticles.mock.calls[mockGetArticles.mock.calls.length - 1]?.[0] as Record<string, unknown>;
    expect(lastCall.sort_by).toBe('likes');
    expect(lastCall.sort_order).toBe('desc');

    // Export CSV & JSON
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="article-export-csv-btn"]')!.click();
      container!.querySelector<HTMLButtonElement>('[data-testid="article-export-json-btn"]')!.click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it('PromptManager renders variable count badges, client-side keyword/kind filtering, and JSON/CSV exports', async () => {
    const prompts = makeSamplePrompts();
    mockGetAdminPrompts.mockResolvedValue({ data: prompts, total: prompts.length, page: 1, page_size: 18 });
    mockGetPromptAdminStats.mockResolvedValue(makeSamplePromptStats());
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/prompts'] },
          React.createElement(ToastProvider, null, React.createElement(PromptManager)),
        ),
      );
    });

    expect(document.title).toBe('提示词管理 · DevLog 后台');
    expect(container!.querySelector('[data-testid="prompt-var-badge-301"]')?.textContent).toContain('3 变量');
    expect(container!.querySelector('[data-testid="prompt-var-badge-302"]')?.textContent).toContain('静态指令');
    expect(container!.querySelector('[data-testid="prompt-var-badge-303"]')?.textContent).toContain('2 变量');

    // Filter to static-only prompts
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="prompt-kind-static"]')!.click();
    });
    expect(container!.textContent).toContain('极简代码审查指令');
    expect(container!.textContent).not.toContain('论文深度拆解专家');

    // Reset back to all and instant keyword filter
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="prompt-kind-all"]')!.click();
    });
    const searchInput = container!.querySelector<HTMLInputElement>('input[placeholder*="搜索标题"]')!;
    await act(async () => {
      setInputValue(searchInput, 'paper_title');
    });
    expect(container!.textContent).toContain('论文深度拆解专家');
    expect(container!.textContent).not.toContain('技术架构评审模板');

    // Export JSON & CSV
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="prompt-export-json-btn"]')!.click();
      container!.querySelector<HTMLButtonElement>('[data-testid="prompt-export-csv-btn"]')!.click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });
});

describe('Wave 18 AST Rules-of-Hooks (React #310), zero-alert, title & flex-wrap guards', () => {
  const TARGETS: Array<{ file: string; title: string }> = [
    { file: 'ArticleManager.tsx', title: '文章管理 · DevLog 后台' },
    { file: 'HotspotManager.tsx', title: '热点管理 · DevLog 后台' },
    { file: 'PromptManager.tsx', title: '提示词管理 · DevLog 后台' },
  ];
  const HOOK_NAMES = new Set([
    'useState',
    'useEffect',
    'useMemo',
    'useCallback',
    'useRef',
    'useContext',
    'usePageMeta',
  ]);

  function scanHooksAst(fileName: string, source: string): string[] {
    const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const collectDirectHooks = (node: ts.Node, out: string[]) => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        if (ts.isIdentifier(expr) && HOOK_NAMES.has(expr.text)) out.push(expr.text);
      }
      ts.forEachChild(node, (child) => collectDirectHooks(child, out));
    };

    const hasDirectReturn = (node: ts.Node): boolean => {
      let found = false;
      const walk = (n: ts.Node) => {
        if (found || ts.isFunctionLike(n) || ts.isClassLike(n)) return;
        if (ts.isReturnStatement(n)) {
          found = true;
          return;
        }
        ts.forEachChild(n, walk);
      };
      walk(node);
      return found;
    };

    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !/^[A-Z]/.test(decl.name.text) || !decl.initializer) continue;
        if (!ts.isArrowFunction(decl.initializer) || !ts.isBlock(decl.initializer.body)) continue;
        let seenReturn = false;
        for (const s of decl.initializer.body.statements) {
          if (seenReturn) {
            const hooks: string[] = [];
            collectDirectHooks(s, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:after-return:${h}`);
          }
          if (ts.isIfStatement(s)) {
            const hooks: string[] = [];
            collectDirectHooks(s.thenStatement, hooks);
            if (s.elseStatement) collectDirectHooks(s.elseStatement, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:inside-if:${h}`);
            if (hasDirectReturn(s)) seenReturn = true;
          } else if (ts.isReturnStatement(s)) {
            seenReturn = true;
          }
        }
      }
    }
    return violations;
  }

  for (const { file, title } of TARGETS) {
    it(`${file} obeys Rules-of-Hooks, has zero native alert/confirm/prompt, keeps dynamic title & uses flex-wrap actions`, () => {
      const source = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', file), 'utf8');
      expect(scanHooksAst(file, source)).toEqual([]);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)?alert\s*\(/);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)confirm\s*\(/);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)prompt\s*\(/);
      expect(source).toContain(`document.title = '${title}'`);
      expect(source).toContain('document.title = prevTitle');
      expect(source).toContain('flex flex-wrap items-center gap-2');
    });
  }
});
