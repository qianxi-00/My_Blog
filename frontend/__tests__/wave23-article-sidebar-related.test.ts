import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Article, ArticleListItem } from '../api/articles';

const mockApiGet = vi.fn();
const mockPrefetchArticleDetail = vi.fn();
const mockCopyToClipboard = vi.fn(async (_text: string) => true);

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => mockApiGet(...args),
  },
  getFileUrl: (url?: string) => url || '',
}));

vi.mock('../api/articles', async () => {
  const actual = await vi.importActual<typeof import('../api/articles')>('../api/articles');
  return {
    ...actual,
    prefetchArticleDetail: (...args: unknown[]) => mockPrefetchArticleDetail(...args),
  };
});

vi.mock('../utils/helpers', () => ({
  copyToClipboard: (text: string) => mockCopyToClipboard(text),
}));

vi.mock('../components/SeriesDirectory', () => ({
  default: ({ currentArticleId, category }: { currentArticleId: number; category: string }) =>
    React.createElement(
      'div',
      { 'data-testid': 'mock-series-directory' },
      `${category}#${currentArticleId}`,
    ),
}));

import ArticleSidebar, {
  RESEARCH_TOOL_SHORTCUTS,
  SIDEBAR_TAG_COLLAPSE_THRESHOLD,
  filterSidebarTags,
  mergeRelatedArticles,
  normalizeRelatedHotspots,
  resolveSidebarArticleId,
  type ArticleRelatedResponse,
} from '../components/ArticleSidebar';
import { ToastProvider } from '../components/Toast';
import { invalidateCache } from '../utils/swrCache';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useContext',
  'useId',
  'useReducer',
  'useLayoutEffect',
]);

function getHookName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr) && GUARDED_HOOKS.has(expr.text)) return expr.text;
  if (
    ts.isPropertyAccessExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === 'React' &&
    GUARDED_HOOKS.has(expr.name.text)
  ) {
    return `React.${expr.name.text}`;
  }
  return null;
}

function containsDirectReturn(node: ts.Node): boolean {
  let found = false;
  const visit = (cur: ts.Node) => {
    if (found) return;
    if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
    if (ts.isReturnStatement(cur)) {
      found = true;
      return;
    }
    ts.forEachChild(cur, visit);
  };
  visit(node);
  return found;
}

function findDirectHookCalls(node: ts.Node, sf: ts.SourceFile): Array<{ hook: string; line: number }> {
  const found: Array<{ hook: string; line: number }> = [];
  const visit = (cur: ts.Node) => {
    if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
    if (ts.isCallExpression(cur)) {
      const hook = getHookName(cur.expression);
      if (hook) {
        found.push({
          hook,
          line: sf.getLineAndCharacterOfPosition(cur.getStart(sf)).line + 1,
        });
      }
    }
    ts.forEachChild(cur, visit);
  };
  visit(node);
  return found;
}

function isBranchingNode(stmt: ts.Statement): boolean {
  return (
    ts.isIfStatement(stmt) ||
    ts.isSwitchStatement(stmt) ||
    ts.isForStatement(stmt) ||
    ts.isForInStatement(stmt) ||
    ts.isForOfStatement(stmt) ||
    ts.isWhileStatement(stmt) ||
    ts.isDoStatement(stmt) ||
    ts.isTryStatement(stmt)
  );
}

function unwrapComponentFn(expr: ts.Expression): ts.FunctionLikeDeclarationBase | null {
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) return expr;
  if (ts.isParenthesizedExpression(expr)) return unwrapComponentFn(expr.expression);
  if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) return unwrapComponentFn(expr.expression);
  return null;
}

function scanHookViolations(fileLabel: string, source: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const checkComponent = (name: string, fn: ts.FunctionLikeDeclarationBase) => {
    if (!/^[A-Z]/.test(name) || !fn.body || !ts.isBlock(fn.body)) return;
    let seenEarlyReturnLine: number | null = null;
    for (const stmt of fn.body.statements) {
      if (seenEarlyReturnLine !== null) {
        for (const call of findDirectHookCalls(stmt, sf)) {
          violations.push(`${fileLabel}:${name}:${call.hook}@L${call.line} after early return L${seenEarlyReturnLine}`);
        }
        continue;
      }
      if (ts.isReturnStatement(stmt)) {
        seenEarlyReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        continue;
      }
      if (isBranchingNode(stmt)) {
        const ctrlLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        for (const call of findDirectHookCalls(stmt, sf)) {
          violations.push(`${fileLabel}:${name}:${call.hook}@L${call.line} inside branch L${ctrlLine}`);
        }
        if (containsDirectReturn(stmt)) {
          seenEarlyReturnLine = ctrlLine;
        }
      }
    }
  };

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name) {
      checkComponent(stmt.name.text, stmt);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          const fn = unwrapComponentFn(decl.initializer);
          if (fn) checkComponent(decl.name.text, fn);
        }
      }
    }
  }
  return violations;
}

function findBlockingBrowserAlertCalls(fileLabel: string, source: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      if (ts.isIdentifier(expr) && (expr.text === 'alert' || expr.text === 'confirm' || expr.text === 'prompt')) {
        hits.push(`${fileLabel}:${expr.text}()@L${line}`);
      } else if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'window' || expr.expression.text === 'globalThis') &&
        (expr.name.text === 'alert' || expr.name.text === 'confirm' || expr.name.text === 'prompt')
      ) {
        hits.push(`${fileLabel}:${expr.expression.text}.${expr.name.text}()@L${line}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

function makeSampleArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: 42,
    title: '【强化学习】GRPO 组内归一化与方差收敛分析',
    slug: 'grpo-variance-analysis',
    status: 'published',
    is_pinned: false,
    category: '强化学习',
    read_time_minutes: 10,
    view_count: 1024,
    like_count: 88,
    created_at: '2026-12-18T08:00:00Z',
    updated_at: '2026-12-19T08:00:00Z',
    author: {
      id: 1,
      username: 'qianxi',
      display_name: '千禧',
      email: 'hi@example.com',
      github: 'qianxi-00',
    },
    tags: [
      { id: 1, name: 'GRPO', slug: 'grpo' },
      { id: 2, name: 'RLHF', slug: 'rlhf' },
    ],
    content_md: '强化学习后训练推导正文。',
    ...overrides,
  };
}

const LEGACY_RELATED_ITEMS: ArticleListItem[] = [
  {
    id: 43,
    title: 'PPO 截断目标与 KL 惩罚工程调优',
    slug: 'ppo-clip-kl',
    status: 'published',
    is_pinned: false,
    published_at: '2026-12-15T08:00:00Z',
    view_count: 600,
    like_count: 35,
    tags: [],
  },
  {
    id: 44,
    title: 'DPO 隐式奖励与偏好数据去噪',
    slug: 'dpo-implicit-reward',
    status: 'published',
    is_pinned: false,
    published_at: '2026-12-12T08:00:00Z',
    view_count: 420,
    like_count: 21,
    tags: [],
  },
];

const CROSS_CORPUS_PAYLOAD: ArticleRelatedResponse = {
  article_id: 42,
  series_prefix: '强化学习',
  articles: [
    {
      id: 101,
      title: '【强化学习】DAPO 动态采样与熵崩塌修复',
      slug: 'dapo-entropy',
      category: '强化学习',
      published_at: '2026-12-19T08:00:00Z',
      match_reasons: ['同系列·强化学习', '共同标签·GRPO'],
      score: 48.2,
    },
    {
      id: 102,
      title: '【强化学习】Verifiable Reward 在代码推理中的稳定性',
      slug: 'rlvr-code',
      category: '强化学习',
      published_at: '2026-12-17T08:00:00Z',
      match_reasons: ['同系列·强化学习'],
      score: 40.5,
    },
  ],
  hotspots: [
    {
      id: 901,
      title: 'DeepSeek-R1-Zero 演进：无监督冷启动 RLVR 实证复盘',
      slug: 'deepseek-r1-zero-rlvr',
      primary_category: '强化学习',
      topic_tag: 'GRPO',
      review_score: 94,
      heat_score: 91.5,
      match_reasons: ['共同标签·GRPO', '高分精读·94分'],
      score: 52.1,
    },
    {
      id: 902,
      title: '长思维链验证器奖励漂移诊断与截断策略',
      slug: 'long-cot-reward-drift',
      primary_category: '大模型推理',
      topic_tag: 'RLHF',
      review_score: 89,
      heat_score: 82.0,
      match_reasons: ['前沿技术互补', '高分精读·89分'],
      score: 44.0,
    },
  ],
  total_articles: 2,
  total_hotspots: 2,
};

describe('Wave 23 ArticleSidebar pure helpers', () => {
  it('safely resolves positive integer articleId and ignores invalid inputs', () => {
    expect(resolveSidebarArticleId({ id: 42 })).toBe(42);
    expect(resolveSidebarArticleId({ id: 42 }, 99)).toBe(99);
    expect(resolveSidebarArticleId({ id: 0 })).toBeNull();
    expect(resolveSidebarArticleId({ id: -5 })).toBeNull();
    expect(resolveSidebarArticleId({ id: Number.NaN })).toBeNull();
    expect(resolveSidebarArticleId(null, undefined)).toBeNull();
  });

  it('filters sidebar tags case-insensitively in 0ms', () => {
    const tags = [
      { id: 1, name: 'GRPO' },
      { id: 2, name: 'KV Cache' },
      { id: 3, name: 'FlashAttention-3' },
    ];
    expect(filterSidebarTags(tags, '')).toHaveLength(3);
    expect(filterSidebarTags(tags, '  kv ')).toEqual([{ id: 2, name: 'KV Cache' }]);
    expect(filterSidebarTags(tags, 'flash')).toEqual([{ id: 3, name: 'FlashAttention-3' }]);
    expect(filterSidebarTags(tags, 'nonexistent')).toEqual([]);
  });

  it('prefers API cross-corpus Top 4 articles and silently falls back to legacy prop list', () => {
    const fromApi = mergeRelatedArticles(LEGACY_RELATED_ITEMS, CROSS_CORPUS_PAYLOAD.articles, 42);
    expect(fromApi.map((item) => item.id)).toEqual([101, 102]);
    expect(fromApi[0].match_reasons).toEqual(['同系列·强化学习', '共同标签·GRPO']);

    const fallback = mergeRelatedArticles(LEGACY_RELATED_ITEMS, [], 42);
    expect(fallback.map((item) => item.id)).toEqual([43, 44]);
  });

  it('deduplicates and caps complementary hotspots to Top 2', () => {
    const normalized = normalizeRelatedHotspots([
      ...CROSS_CORPUS_PAYLOAD.hotspots,
      CROSS_CORPUS_PAYLOAD.hotspots[0],
      { id: 903, title: '第三篇热点应被截断' },
      { id: 0, title: '非法 ID 应被忽略' },
    ]);
    expect(normalized.map((h) => h.id)).toEqual([901, 902]);
  });
});

describe('Wave 23 ArticleSidebar rendering, shortcuts, cross-corpus recs, and tag filtering', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    invalidateCache();
    mockApiGet.mockReset();
    mockPrefetchArticleDetail.mockReset();
    mockCopyToClipboard.mockClear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
  });

  it('preserves legacy Props rendering, w-72 width rail, and renders all 3 research tool shortcut capsules', async () => {
    mockApiGet.mockRejectedValueOnce(new Error('offline'));

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(ArticleSidebar, {
              article: makeSampleArticle(),
              relatedArticles: LEGACY_RELATED_ITEMS,
            }),
          ),
        ),
      );
      await Promise.resolve();
    });

    const aside = container.querySelector('aside');
    expect(aside).not.toBeNull();
    expect(aside?.className).toContain('w-72');

    // Legacy cards intact
    expect(container.textContent).toContain('千禧');
    expect(container.textContent).toContain('1024');
    expect(container.textContent).toContain('10 分钟');
    expect(container.textContent).toContain('PPO 截断目标与 KL 惩罚工程调优');
    expect(container.textContent).toContain('DPO 隐式奖励与偏好数据去噪');
    expect(container.querySelector('[data-testid="mock-series-directory"]')?.textContent).toBe('强化学习#42');

    // Research tool shortcuts present with exact routes
    const shortcutBox = container.querySelector('[data-testid="research-tool-shortcuts"]');
    expect(shortcutBox).not.toBeNull();
    const shortcutLinks = Array.from(shortcutBox!.querySelectorAll('a')).map((a) => ({
      href: a.getAttribute('href'),
      text: a.textContent?.trim(),
    }));
    expect(shortcutLinks).toEqual([
      { href: '/collections', text: '专著书架' },
      { href: '/roadmaps', text: '通关路线图' },
      { href: '/constellation', text: '知识星图' },
    ]);
    expect(RESEARCH_TOOL_SHORTCUTS).toHaveLength(3);

    // Small tag count (2 <= 12) should not show filter input or expand toggle
    expect(container.querySelector('input[aria-label="筛选文章标签"]')).toBeNull();
  });

  it('integrates GET /api/v1/articles/{id}/related cross-corpus articles and Top 2 complementary hotspots', async () => {
    mockApiGet.mockResolvedValueOnce({ data: CROSS_CORPUS_PAYLOAD });

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(ArticleSidebar, {
              article: makeSampleArticle(),
              relatedArticles: LEGACY_RELATED_ITEMS,
            }),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockApiGet).toHaveBeenCalledWith('/articles/42/related', {
      params: { article_limit: 4, hotspot_limit: 2 },
    });

    expect(container.textContent).toContain('【强化学习】DAPO 动态采样与熵崩塌修复');
    expect(container.textContent).toContain('同系列·强化学习');

    const hotspotSection = container.querySelector('[data-testid="cross-corpus-hotspots"]');
    expect(hotspotSection).not.toBeNull();
    expect(hotspotSection?.textContent).toContain('前沿热点互补');
    expect(hotspotSection?.textContent).toContain('94分');
    expect(hotspotSection?.textContent).toContain('DeepSeek-R1-Zero 演进');

    const hotspotHrefs = Array.from(hotspotSection!.querySelectorAll('a')).map((a) =>
      a.getAttribute('href'),
    );
    expect(hotspotHrefs).toEqual(['/hotspots/901', '/hotspots/902']);
  });

  it('skips network request silently when articleId is missing or invalid', async () => {
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(ArticleSidebar, {
              article: makeSampleArticle({ id: 0 }),
              relatedArticles: LEGACY_RELATED_ITEMS,
            }),
          ),
        ),
      );
      await Promise.resolve();
    });

    expect(mockApiGet).not.toHaveBeenCalled();
    expect(container.textContent).toContain('PPO 截断目标与 KL 惩罚工程调优');
    expect(container.querySelector('[data-testid="cross-corpus-hotspots"]')).toBeNull();
  });

  it('supports smooth expand/collapse and 0ms tag filtering when tag count exceeds 12', async () => {
    mockApiGet.mockRejectedValueOnce(new Error('offline'));
    const manyTags = Array.from({ length: 15 }, (_, idx) => ({
      id: idx + 1,
      name: idx === 13 ? 'Speculative-Decoding' : `Tag-${String(idx + 1).padStart(2, '0')}`,
      slug: `tag-${idx + 1}`,
    }));

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(ArticleSidebar, {
              article: makeSampleArticle({ tags: manyTags }),
              relatedArticles: [],
            }),
          ),
        ),
      );
      await Promise.resolve();
    });

    const tagCard = container.querySelector('[data-testid="article-sidebar-tags"]');
    expect(tagCard).not.toBeNull();

    // Collapsed by default to 12 tags
    const initialTagLinks = tagCard!.querySelectorAll('a');
    expect(initialTagLinks).toHaveLength(SIDEBAR_TAG_COLLAPSE_THRESHOLD);
    const toggleBtn = Array.from(tagCard!.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('展开全部 15 个标签'),
    );
    expect(toggleBtn).toBeDefined();
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');

    // Expand all 15 tags
    await act(async () => {
      toggleBtn!.click();
    });
    expect(tagCard!.querySelectorAll('a')).toHaveLength(15);
    const collapseBtn = Array.from(tagCard!.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('收起标签'),
    );
    expect(collapseBtn).toBeDefined();
    expect(collapseBtn?.getAttribute('aria-expanded')).toBe('true');

    // Collapse back to 12
    await act(async () => {
      collapseBtn!.click();
    });
    expect(tagCard!.querySelectorAll('a')).toHaveLength(12);

    // 0ms tag quick filter finds tag beyond index 12 immediately
    const filterInput = tagCard!.querySelector('input[aria-label="筛选文章标签"]') as HTMLInputElement;
    expect(filterInput).not.toBeNull();

    const setNativeValue = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set;

    await act(async () => {
      setNativeValue?.call(filterInput, 'speculative');
      filterInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const matchedLinks = Array.from(tagCard!.querySelectorAll('a')).map((a) => a.textContent?.trim());
    expect(matchedLinks).toEqual(['#Speculative-Decoding']);

    // Unmatched keyword shows empty hint + reset button
    await act(async () => {
      setNativeValue?.call(filterInput, 'zzzz-no-match');
      filterInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(tagCard!.querySelectorAll('a')).toHaveLength(0);
    expect(tagCard!.textContent).toContain('未找到匹配标签');

    const resetBtn = Array.from(tagCard!.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === '重置',
    );
    expect(resetBtn).toBeDefined();
    await act(async () => {
      resetBtn!.click();
    });
    expect(tagCard!.querySelectorAll('a')).toHaveLength(12);
  });
});

describe('Wave 23 ArticleSidebar AST Rules-of-Hooks (React #310) & Zero alert() guards', () => {
  const sidebarPath = path.join(FRONTEND_ROOT, 'components/ArticleSidebar.tsx');
  const source = fs.readFileSync(sidebarPath, 'utf-8');

  it('keeps all React hooks strictly top-level and before any return statement', () => {
    expect(scanHookViolations('components/ArticleSidebar.tsx', source)).toEqual([]);
  });

  it('contains zero blocking browser alert()/confirm()/prompt() calls', () => {
    expect(findBlockingBrowserAlertCalls('components/ArticleSidebar.tsx', source)).toEqual([]);
  });
});
