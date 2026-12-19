import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = vi.fn();
  }
});

vi.mock('../api/stats', () => ({
  getArchivesOverview: vi.fn().mockResolvedValue({
    counts: {
      articles: 57,
      hotspots: 1266,
      curriculum_lessons: 56,
      prompts: 60,
      forum_threads: 12,
      ai_daily_days: 30,
      total: 1481,
    },
    heatmap: [],
    years: [{ year: 2026, total: 1323, articles: 57, hotspots: 1266 }],
    streak_days: 10,
    active_days_365: 300,
  }),
  getRandomPick: vi.fn(),
}));

vi.mock('../api/articles', () => ({
  getArticles: vi.fn().mockResolvedValue({
    success: true,
    data: [],
    total: 0,
    page: 1,
    page_size: 100,
    total_pages: 0,
  }),
  getTags: vi.fn().mockResolvedValue([]),
}));

vi.mock('../api/hotspots', () => ({
  getHotspotsMeta: vi.fn().mockResolvedValue({
    total_published: 0,
    category_counts: [],
    topic_tag_counts: [],
    archive_month_counts: [],
  }),
  getHotspots: vi.fn().mockResolvedValue({
    success: true,
    data: [],
    total: 0,
    page: 1,
    page_size: 30,
    total_pages: 0,
  }),
  getLearningPaths: vi.fn().mockResolvedValue({
    total_lessons: 56,
    tracks: [],
  }),
}));

vi.mock('../api/aiDaily', () => ({
  getAiDailyIndex: vi.fn().mockResolvedValue(null),
  getAiDailyTopics: vi.fn().mockResolvedValue(null),
}));

vi.mock('../api/prompts', () => ({
  getPrompts: vi.fn().mockResolvedValue({ success: true, data: [], total: 0 }),
  recordPromptUsage: vi.fn(),
}));

vi.mock('../api/forum', () => ({
  getForumCategories: vi.fn().mockResolvedValue([]),
  getForumThreads: vi.fn().mockResolvedValue({ items: [], total: 0 }),
}));

vi.mock('../api/aiExtras', () => ({
  getAiResets: vi.fn().mockResolvedValue({
    updatedAt: '2026-12-19T09:00:00Z',
    sourceUrl: 'https://aihot.news/codex-reset',
    sources: [
      {
        key: 'claude',
        label: 'Claude',
        checkedAt: '2026-12-19T09:00:00Z',
        events: [
          {
            id: 'evt-1',
            status: 'confirmed',
            title: 'Claude Code 周度配额重置确认',
            updatedAt: '2026-12-19T08:30:00Z',
            url: 'https://aihot.news/claude-reset',
          },
        ],
      },
    ],
  }),
}));

vi.mock('../api/config', () => ({
  default: {
    get: vi.fn().mockResolvedValue({
      data: {
        version: 'https://jsonfeed.org/version/1.1',
        title: 'DevLog Custom Digest',
        home_page_url: 'https://blog.qianxi7988.me',
        feed_url: 'https://blog.qianxi7988.me/api/v1/feeds/custom.json',
        description: 'Custom digest',
        items: [],
      },
    }),
  },
}));

import { getAiResets } from '../api/aiExtras';
import { ToastProvider } from '../components/Toast';
import Archives from '../pages/Archives';
import AiResets from '../pages/AiResets';
import CustomDigest from '../pages/CustomDigest';
import AiHotHub from '../pages/AiHotHub';

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const LONG_HOME_BIO_TITLE = 'QianXi - 你好，我是一名专注于大模型推理与 Agent 工程的开发者';

function getMeta(attr: 'name' | 'property', key: string): string | null {
  return document.head.querySelector(`meta[${attr}="${key}"]`)?.getAttribute('content') ?? null;
}

describe('Wave 18: Public hub pages SEO titles, OpenGraph metadata & .ics typography polish', () => {
  let host: HTMLDivElement;
  let root: Root | null = null;
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    document.head.innerHTML = '';
    document.title = LONG_HOME_BIO_TITLE;
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    vi.mocked(getAiResets).mockResolvedValue({
      updatedAt: '2026-12-19T09:00:00Z',
      sourceUrl: 'https://aihot.news/codex-reset',
      sources: [
        {
          key: 'claude',
          label: 'Claude',
          checkedAt: '2026-12-19T09:00:00Z',
          events: [
            {
              id: 'evt-1',
              status: 'confirmed',
              title: 'Claude Code 周度配额重置确认',
              updatedAt: '2026-12-19T08:30:00Z',
              url: 'https://aihot.news/claude-reset',
            },
          ],
        },
      ],
    });

    fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ selected: [], all: [], stories: [], topics: [] }),
    } as Response);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    fetchSpy.mockRestore();
    host.remove();
  });

  async function flushAsync() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('sets dedicated title, og:title, and description on Archives instead of home bio fallback', async () => {
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/archives'] },
          React.createElement(ToastProvider, null, React.createElement(Archives)),
        ),
      );
    });
    await flushAsync();

    expect(document.title).toBe('知识档案馆与编年总目 · DevLog');
    expect(document.title).not.toBe(LONG_HOME_BIO_TITLE);
    expect(getMeta('property', 'og:title')).toBe('知识档案馆与编年总目 · DevLog');
    expect(getMeta('name', 'twitter:title')).toBe('知识档案馆与编年总目 · DevLog');
    expect(getMeta('property', 'og:description')).toContain('1260+');
    expect(getMeta('name', 'description')).toContain('DevLog 原创深文');
  });

  it('sets dedicated title/og:title on AiResets and renders semantic <code>.ics</code> without raw backticks', async () => {
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/ai-resets'] },
          React.createElement(ToastProvider, null, React.createElement(AiResets, { embedded: false })),
        ),
      );
    });
    await flushAsync();

    expect(document.title).toBe('大模型额度重置监控 · DevLog');
    expect(document.title).not.toBe(LONG_HOME_BIO_TITLE);
    expect(getMeta('property', 'og:title')).toBe('大模型额度重置监控 · DevLog');
    expect(getMeta('property', 'og:description')).toContain('.ics');

    const calendarPanel = host.querySelector('[data-resets-calendar-panel="1"]');
    expect(calendarPanel).not.toBeNull();
    expect(calendarPanel!.textContent).not.toContain('`.ics`');
    expect(calendarPanel!.textContent).not.toContain('`');
    expect(host.textContent).not.toContain('`.ics`');

    const icsCode = Array.from(calendarPanel!.querySelectorAll('code')).find(
      (el) => el.textContent?.trim() === '.ics',
    );
    expect(icsCode).toBeDefined();
  });

  it('preserves hub title when AiResets is mounted with embedded=true', async () => {
    document.title = 'AI 实时情报中枢 · DevLog';
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/aihot/resets'] },
          React.createElement(ToastProvider, null, React.createElement(AiResets, { embedded: true })),
        ),
      );
    });
    await flushAsync();

    expect(document.title).toBe('AI 实时情报中枢 · DevLog');
    expect(getMeta('property', 'og:title')).toBe('AI 实时情报中枢 · DevLog');
  });

  it('sets dedicated title, og:title, and description on CustomDigest', async () => {
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/digest'] },
          React.createElement(ToastProvider, null, React.createElement(CustomDigest)),
        ),
      );
    });
    await flushAsync();

    expect(document.title).toBe('定制 RSS 与高信噪比订阅源 · DevLog');
    expect(document.title).not.toBe(LONG_HOME_BIO_TITLE);
    expect(getMeta('property', 'og:title')).toBe('定制 RSS 与高信噪比订阅源 · DevLog');
    expect(getMeta('property', 'og:description')).toContain('RSS 2.0');
  });

  it('sets dedicated title, og:title, and description on AiHotHub', async () => {
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/aihot/feed'] },
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/aihot/:tab',
                element: React.createElement(AiHotHub),
              }),
            ),
          ),
        ),
      );
    });
    await flushAsync();

    expect(document.title).toBe('AI 实时情报中枢 · DevLog');
    expect(document.title).not.toBe(LONG_HOME_BIO_TITLE);
    expect(getMeta('property', 'og:title')).toBe('AI 实时情报中枢 · DevLog');
    expect(getMeta('property', 'og:description')).toContain('AI 实时动态流');
  });
});

describe('Wave 18 AST guard: usePageMeta adoption, Rules-of-Hooks, zero alert() & zero raw JSX backticks', () => {
  const TARGETS: ReadonlyArray<readonly [string, string]> = [
    ['pages/Archives.tsx', 'Archives'],
    ['pages/AiResets.tsx', 'AiResets'],
    ['pages/CustomDigest.tsx', 'CustomDigest'],
    ['pages/AiHotHub.tsx', 'AiHotHub'],
  ];

  const getHookName = (expr: ts.Expression): string | null => {
    if (ts.isIdentifier(expr) && /^use[A-Z]/.test(expr.text)) return expr.text;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'React' &&
      /^use[A-Z]/.test(expr.name.text)
    ) {
      return `React.${expr.name.text}`;
    }
    return null;
  };

  const containsDirectReturn = (node: ts.Node): boolean => {
    let found = false;
    const walk = (cur: ts.Node) => {
      if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isReturnStatement(cur)) {
        found = true;
        return;
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return found;
  };

  const findHooksInSubtree = (node: ts.Node, sf: ts.SourceFile): string[] => {
    const hits: string[] = [];
    const walk = (cur: ts.Node) => {
      if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isCallExpression(cur)) {
        const name = getHookName(cur.expression);
        if (name) {
          const line = sf.getLineAndCharacterOfPosition(cur.getStart(sf)).line + 1;
          hits.push(`${name}@L${line}`);
        }
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return hits;
  };

  for (const [relPath, compName] of TARGETS) {
    it(`verifies ${relPath} uses top-level usePageMeta before any return, zero alert(), and zero raw JSX backticks`, () => {
      const fullPath = path.join(FRONTEND_ROOT, relPath);
      const src = fs.readFileSync(fullPath, 'utf-8');
      const sf = ts.createSourceFile(relPath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

      // 1. Zero native alert / confirm / prompt
      const alertViolations: string[] = [];
      const rawBacktickViolations: string[] = [];

      const scan = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
          const expr = node.expression;
          if (ts.isIdentifier(expr) && /^(?:alert|confirm|prompt)$/.test(expr.text)) {
            alertViolations.push(expr.text);
          }
          if (
            ts.isPropertyAccessExpression(expr) &&
            /^(?:alert|confirm|prompt)$/.test(expr.name.text) &&
            ts.isIdentifier(expr.expression) &&
            (expr.expression.text === 'window' || expr.expression.text === 'globalThis')
          ) {
            alertViolations.push(`${expr.expression.text}.${expr.name.text}`);
          }
        }
        if (ts.isJsxText(node) && node.text.includes('`')) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          rawBacktickViolations.push(`L${line}: ${node.text.trim()}`);
        }
        ts.forEachChild(node, scan);
      };
      scan(sf);

      expect(alertViolations).toEqual([]);
      expect(rawBacktickViolations).toEqual([]);

      // 2. Find component body and verify top-level hooks & usePageMeta presence
      let compBody: ts.Block | null = null;
      sf.forEachChild((node) => {
        if (!ts.isVariableStatement(node)) return;
        for (const decl of node.declarationList.declarations) {
          if (
            ts.isIdentifier(decl.name) &&
            decl.name.text === compName &&
            decl.initializer &&
            ts.isArrowFunction(decl.initializer) &&
            ts.isBlock(decl.initializer.body)
          ) {
            compBody = decl.initializer.body;
          }
        }
      });

      expect(compBody).not.toBeNull();
      const hookViolations: string[] = [];
      let sawReturn = false;
      let sawUsePageMeta = false;

      for (const stmt of compBody!.statements) {
        const directHooks = findHooksInSubtree(stmt, sf);
        if (directHooks.some((h) => h.startsWith('usePageMeta@'))) {
          sawUsePageMeta = true;
        }
        if (sawReturn && directHooks.length > 0) {
          hookViolations.push(`after-early-return:${directHooks.join(',')}`);
        }
        if (ts.isIfStatement(stmt)) {
          const thenHooks = findHooksInSubtree(stmt.thenStatement, sf);
          if (thenHooks.length > 0) {
            hookViolations.push(`inside-if:${thenHooks.join(',')}`);
          }
          if (stmt.elseStatement) {
            const elseHooks = findHooksInSubtree(stmt.elseStatement, sf);
            if (elseHooks.length > 0) {
              hookViolations.push(`inside-else:${elseHooks.join(',')}`);
            }
          }
        }
        if (ts.isReturnStatement(stmt) || containsDirectReturn(stmt)) {
          sawReturn = true;
        }
      }

      expect(sawUsePageMeta).toBe(true);
      expect(hookViolations).toEqual([]);
    });
  }
});
