import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

import RouteTransitionBar from '../components/RouteTransitionBar';
import {
  DEFAULT_SITE_ORIGIN,
  DEFAULT_SITE_TITLE,
  isPrivateNoIndexRoute,
  syncRouteCanonicalAndRobots,
  usePageMeta,
} from '../utils/pageMeta';

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const PAGE_META_PATH = path.join(FRONTEND_ROOT, 'utils/pageMeta.ts');
const ROUTE_BAR_PATH = path.join(FRONTEND_ROOT, 'components/RouteTransitionBar.tsx');

const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useLayoutEffect',
  'useReducer',
  'useContext',
  'useLocation',
  'useNavigate',
  'usePageMeta',
]);

function getHookName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr) && GUARDED_HOOKS.has(expr.text)) {
    return expr.text;
  }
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

function findDirectHookCalls(
  node: ts.Node,
  sf: ts.SourceFile,
): Array<{ hook: string; line: number }> {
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

function unwrapComponentFn(
  expr: ts.Expression,
): ts.ArrowFunction | ts.FunctionExpression | null {
  if (
    ts.isParenthesizedExpression(expr) ||
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr)
  ) {
    return unwrapComponentFn(expr.expression);
  }
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
    return expr;
  }
  return null;
}

function collectHookViolations(filePath: string): string[] {
  const src = fs.readFileSync(filePath, 'utf-8');
  const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];

  const checkComponent = (name: string, body: ts.Block) => {
    let firstEarlyReturnLine: number | null = null;
    for (const stmt of body.statements) {
      if (ts.isReturnStatement(stmt)) {
        if (firstEarlyReturnLine === null) {
          firstEarlyReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        }
        continue;
      }

      if (ts.isIfStatement(stmt) || ts.isSwitchStatement(stmt) || ts.isForStatement(stmt)) {
        const ctrlLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        for (const call of findDirectHookCalls(stmt, sf)) {
          violations.push(`${name}: hook ${call.hook} inside branch at line ${call.line}`);
        }
        if (firstEarlyReturnLine === null && containsDirectReturn(stmt)) {
          firstEarlyReturnLine = ctrlLine;
        }
        continue;
      }

      if (firstEarlyReturnLine !== null) {
        for (const call of findDirectHookCalls(stmt, sf)) {
          violations.push(
            `${name}: hook ${call.hook} at line ${call.line} appears after early return at line ${firstEarlyReturnLine}`,
          );
        }
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isVariableStatement(node)) {
      for (const decl of node.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && /^[A-Z]/.test(decl.name.text) && decl.initializer) {
          const fn = unwrapComponentFn(decl.initializer);
          if (fn && ts.isBlock(fn.body)) {
            checkComponent(decl.name.text, fn.body);
          }
        }
      }
    } else if (ts.isFunctionDeclaration(node) && node.name && /^[A-Z]/.test(node.name.text)) {
      if (node.body) {
        checkComponent(node.name.text, node.body);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return violations;
}

function collectNativeDialogCalls(filePath: string): string[] {
  const src = fs.readFileSync(filePath, 'utf-8');
  const kind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, kind);
  const hits: string[] = [];
  const forbidden = new Set(['alert', 'confirm', 'prompt']);

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      if (ts.isIdentifier(expr) && forbidden.has(expr.text)) {
        hits.push(`${expr.text}() at line ${line}`);
      } else if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'window' || expr.expression.text === 'globalThis') &&
        forbidden.has(expr.name.text)
      ) {
        hits.push(`${expr.expression.text}.${expr.name.text}() at line ${line}`);
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return hits;
}

function seedRootCanonicalTags(): void {
  const canonical = document.createElement('link');
  canonical.setAttribute('rel', 'canonical');
  canonical.setAttribute('href', `${DEFAULT_SITE_ORIGIN}/`);
  document.head.appendChild(canonical);

  const ogUrl = document.createElement('meta');
  ogUrl.setAttribute('property', 'og:url');
  ogUrl.setAttribute('content', `${DEFAULT_SITE_ORIGIN}/`);
  document.head.appendChild(ogUrl);
}

describe('Wave 17 global route canonical, og:url & private robots guard', () => {
  const originalTitle = document.title;
  let host: HTMLDivElement;

  beforeEach(() => {
    document.head.innerHTML = '';
    document.title = DEFAULT_SITE_TITLE;
    window.history.replaceState(null, '', '/');
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    host.remove();
    if (typeof document !== 'undefined') {
      document.title = originalTitle;
    }
  });

  it('syncs canonical and og:url in real time across routes that do not call usePageMeta', async () => {
    seedRootCanonicalTags();

    let go!: (to: string) => void;
    const NavProbe: React.FC = () => {
      go = useNavigate();
      return null;
    };

    const TitleOnlyPage: React.FC<{ title: string }> = ({ title }) => {
      React.useEffect(() => {
        document.title = title;
      }, [title]);
      return React.createElement('div', null, title);
    };

    const AboutWithExplicitMeta: React.FC = () => {
      usePageMeta({
        title: '关于站长与系统架构',
        description: 'DevLog v6 architecture',
        canonicalPath: '/about',
      });
      return React.createElement('div', null, 'about');
    };

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/prompts'] },
          React.createElement(RouteTransitionBar),
          React.createElement(NavProbe),
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/',
              element: React.createElement(TitleOnlyPage, { title: DEFAULT_SITE_TITLE }),
            }),
            React.createElement(Route, {
              path: '/about',
              element: React.createElement(AboutWithExplicitMeta),
            }),
            React.createElement(Route, {
              path: '/prompts',
              element: React.createElement(TitleOnlyPage, { title: '提示词工作台 · DevLog' }),
            }),
            React.createElement(Route, {
              path: '/prompts/:id',
              element: React.createElement(TitleOnlyPage, { title: 'Prompt #28 · DevLog' }),
            }),
            React.createElement(Route, {
              path: '/deconstruct',
              element: React.createElement(TitleOnlyPage, { title: '论文拆解 · DevLog' }),
            }),
            React.createElement(Route, {
              path: '/forum/threads/:id',
              element: React.createElement(TitleOnlyPage, { title: '思辨帖 #1 · DevLog' }),
            }),
            React.createElement(Route, {
              path: '/admin/dashboard',
              element: React.createElement(TitleOnlyPage, { title: '仪表盘 · DevLog 后台' }),
            }),
            React.createElement(Route, {
              path: '/hotspots',
              element: React.createElement(TitleOnlyPage, { title: 'AI 热点 · DevLog' }),
            }),
          ),
        ),
      );
    });

    const routeChecks: Array<[string, string]> = [
      ['/prompts', 'https://blog.qianxi7988.me/prompts'],
      ['/prompts/28', 'https://blog.qianxi7988.me/prompts/28'],
      ['/deconstruct', 'https://blog.qianxi7988.me/deconstruct'],
      ['/forum/threads/1', 'https://blog.qianxi7988.me/forum/threads/1'],
      ['/', 'https://blog.qianxi7988.me/'],
      ['/about', 'https://blog.qianxi7988.me/about'],
      ['/prompts', 'https://blog.qianxi7988.me/prompts'],
    ];

    for (const [target, expectedUrl] of routeChecks) {
      await act(async () => {
        go(target);
      });
      const canonicals = document.head.querySelectorAll('link[rel="canonical"]');
      const ogUrls = document.head.querySelectorAll('meta[property="og:url"]');
      expect(canonicals).toHaveLength(1);
      expect(ogUrls).toHaveLength(1);
      expect(canonicals[0].getAttribute('href')).toBe(expectedUrl);
      expect(ogUrls[0].getAttribute('content')).toBe(expectedUrl);
    }

    await act(async () => {
      root.unmount();
    });
  });

  it('derives canonical from window.location when canonicalPath is omitted and lets explicit canonicalPath win', async () => {
    seedRootCanonicalTags();
    window.history.replaceState(null, '', '/deconstruct/?utm_source=wechat#sec');

    const AutoMetaPage: React.FC = () => {
      usePageMeta({
        title: '论文拆解',
        description: '反 Slop 拆解',
      });
      return React.createElement('div', null, 'auto');
    };

    const ExplicitMetaPage: React.FC = () => {
      usePageMeta({
        title: '精读周刊 #15',
        description: 'Weekly Briefing',
        canonicalPath: '/briefings?issue=2026-W51&fbclid=xyz',
      });
      return React.createElement('div', null, 'explicit');
    };

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(AutoMetaPage));
    });

    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/deconstruct',
    );
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://blog.qianxi7988.me/deconstruct',
    );

    // Parent baseline sync + child explicit canonicalPath: child override wins
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/briefings'] },
          React.createElement(RouteTransitionBar),
          React.createElement(ExplicitMetaPage),
        ),
      );
    });

    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/briefings?issue=2026-W51',
    );
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://blog.qianxi7988.me/briefings?issue=2026-W51',
    );

    await act(async () => {
      root.unmount();
    });
  });

  it('adds noindex, nofollow on private/admin routes and removes noindex when returning to public routes', async () => {
    expect(isPrivateNoIndexRoute('/admin')).toBe(true);
    expect(isPrivateNoIndexRoute('/admin/dashboard')).toBe(true);
    expect(isPrivateNoIndexRoute('/ADMIN//users/')).toBe(true);
    expect(isPrivateNoIndexRoute('/write')).toBe(true);
    expect(isPrivateNoIndexRoute('/write/new')).toBe(true);
    expect(isPrivateNoIndexRoute('/login')).toBe(true);
    expect(isPrivateNoIndexRoute('/register')).toBe(true);
    expect(isPrivateNoIndexRoute('/forgot-password')).toBe(true);
    expect(isPrivateNoIndexRoute('/unsubscribe/tok-123')).toBe(true);
    expect(isPrivateNoIndexRoute('/user')).toBe(true);

    // Public routes must remain indexable
    expect(isPrivateNoIndexRoute('/user/qianxi')).toBe(false);
    expect(isPrivateNoIndexRoute('/hotspots')).toBe(false);
    expect(isPrivateNoIndexRoute('/prompts/28')).toBe(false);
    expect(isPrivateNoIndexRoute('/admin-guide')).toBe(false);
    expect(isPrivateNoIndexRoute('/')).toBe(false);

    let go!: (to: string) => void;
    const NavProbe: React.FC = () => {
      go = useNavigate();
      return null;
    };

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/dashboard'] },
          React.createElement(RouteTransitionBar),
          React.createElement(NavProbe),
        ),
      );
    });

    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex, nofollow',
    );
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/admin/dashboard',
    );

    await act(async () => {
      go('/hotspots');
    });
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/hotspots',
    );

    // Non-noindex public robots tag is preserved untouched when navigating to public route
    const publicRobots = document.createElement('meta');
    publicRobots.setAttribute('name', 'robots');
    publicRobots.setAttribute('content', 'index, follow');
    document.head.appendChild(publicRobots);
    const res = syncRouteCanonicalAndRobots('/deconstruct');
    expect(res).toEqual({
      canonicalUrl: 'https://blog.qianxi7988.me/deconstruct',
      robots: null,
    });
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'index, follow',
    );

    await act(async () => {
      root.unmount();
    });
  });

  it('no-ops safely without document/window (SSR)', () => {
    vi.stubGlobal('document', undefined);
    vi.stubGlobal('window', undefined);

    expect(syncRouteCanonicalAndRobots('/admin/dashboard')).toEqual({
      canonicalUrl: 'https://blog.qianxi7988.me/admin/dashboard',
      robots: 'noindex, nofollow',
    });
    expect(syncRouteCanonicalAndRobots('/prompts/28')).toEqual({
      canonicalUrl: 'https://blog.qianxi7988.me/prompts/28',
      robots: null,
    });
  });

  it('passes AST Rules-of-Hooks (#310), zero native dialogs, and zero secret/IP checks', () => {
    for (const filePath of [PAGE_META_PATH, ROUTE_BAR_PATH]) {
      expect(collectHookViolations(filePath)).toEqual([]);
      expect(collectNativeDialogCalls(filePath)).toEqual([]);
      const src = fs.readFileSync(filePath, 'utf-8');
      expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
      expect(src).not.toMatch(
        /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token/,
      );
    }
  });
});
