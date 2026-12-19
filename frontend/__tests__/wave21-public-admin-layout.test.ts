import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
});

const mockLogout = vi.fn().mockResolvedValue(undefined);
const mockGetAdminPendingSummary = vi.fn().mockResolvedValue({
  pending_comments: 2,
  pending_articles: 1,
  pending_prompts: 0,
  pending_forum_reports: 0,
  total_pending: 3,
});
const mockGetStatsOverview = vi.fn().mockResolvedValue({ pending_comments: 0 });
const mockSendViewBeacon = vi.fn();

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: {
      id: 1,
      username: 'qianxi',
      display_name: 'Qian Xi',
      email: 'admin@example.com',
      role: 'super_admin',
    },
    admin: {
      id: 1,
      username: 'qianxi',
      display_name: 'Qian Xi',
      email: 'admin@example.com',
      role: 'super_admin',
    },
    isAuthenticated: true,
    isAdmin: true,
    isLoading: false,
    logout: mockLogout,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('../api/adminOps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/adminOps')>();
  return {
    ...actual,
    getAdminPendingSummary: (...args: unknown[]) => mockGetAdminPendingSummary(...args),
    refreshSiteCache: vi.fn().mockResolvedValue({ message: 'ok' }),
    rebuildSag2: vi.fn().mockResolvedValue({ message: 'ok', passage_count: 100 }),
  };
});

vi.mock('../api/stats', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/stats')>();
  return {
    ...actual,
    getStatsOverview: (...args: unknown[]) => mockGetStatsOverview(...args),
    sendViewBeacon: (...args: unknown[]) => mockSendViewBeacon(...args),
  };
});

vi.mock('../contexts/SiteBootstrapContext', () => ({
  SiteBootstrapProvider: ({ children }: { children: React.ReactNode }) => children,
  useSiteBootstrap: () => ({
    settings: {
      site_title: '千禧的个人博客',
      site_description: '专注 AI 大模型研发、论文精读与工程实践',
      contact: {},
    },
  }),
}));

vi.mock('../components/NotificationBell', () => ({
  default: () => null,
}));

import { ThemeProvider } from '../contexts/ThemeContext';
import { ToastProvider } from '../components/Toast';
import PublicLayout from '../layouts/PublicLayout';
import AdminLayout from '../layouts/AdminLayout';

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const LAYOUTS_TO_GUARD = ['layouts/PublicLayout.tsx', 'layouts/AdminLayout.tsx'] as const;

const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useContext',
  'usePageMeta',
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

function scanLayoutHookViolations(fileLabel: string, source: string): string[] {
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

describe('Wave 21 PublicLayout footer clearance & AI-Native protocol matrix', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('reserves bottom clearance above floating reading capsule on desktop and bottom nav on mobile', () => {
    for (const route of ['/', '/hotspots/1370', '/login']) {
      act(() => {
        root.render(
          React.createElement(
            ThemeProvider,
            null,
            React.createElement(
              ToastProvider,
              null,
              React.createElement(
                MemoryRouter,
                { key: route, initialEntries: [route] },
                React.createElement(PublicLayout),
              ),
            ),
          ),
        );
      });

      const footer = host.querySelector('footer');
      expect(footer, `missing footer on ${route}`).not.toBeNull();
      expect(footer!.className).toContain('md:pb-20');
      if (route === '/login') {
        expect(footer!.className).toContain('pb-24');
      } else {
        expect(footer!.className).toContain('pb-[calc(6rem+env(safe-area-inset-bottom))]');
      }
    }
  });

  it('renders flex-wrapped 2026 AI-Native open protocol links and shortcut HUD trigger', () => {
    const shortcutSpy = vi.fn();
    window.addEventListener('devlog:open-shortcuts', shortcutSpy);

    act(() => {
      root.render(
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/'] },
              React.createElement(PublicLayout),
            ),
          ),
        ),
      );
    });

    const footer = host.querySelector('footer');
    expect(footer).not.toBeNull();

    const protocolBar = footer!.querySelector('[aria-label="开放知识协议"]');
    expect(protocolBar).not.toBeNull();
    expect(protocolBar!.className).toContain('flex-wrap');

    const expectedHrefs = [
      '/feed.xml',
      '/atom.xml',
      '/feed.json',
      '/sitemap.xml',
      '/llms.txt',
      '/llms-full.txt',
      '/api/v1/feeds/ai-manifest.json',
    ];
    for (const href of expectedHrefs) {
      const link = protocolBar!.querySelector(`a[href="${href}"]`);
      expect(link, `missing protocol link ${href}`).not.toBeNull();
    }

    const shortcutBtn = Array.from(footer!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('快捷键 ?'),
    );
    expect(shortcutBtn).toBeTruthy();
    act(() => {
      shortcutBtn!.click();
    });
    expect(shortcutSpy).toHaveBeenCalledTimes(1);

    window.removeEventListener('devlog:open-shortcuts', shortcutSpy);
  });
});

describe('Wave 21 AdminLayout aria-current uniqueness, Cmd+K dispatch & home pill', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('marks exactly one active sidebar link with aria-current="page" across admin routes and drawer toggle', async () => {
    for (const route of ['/admin', '/admin/posts', '/admin/settings']) {
      await act(async () => {
        root.render(
          React.createElement(
            ThemeProvider,
            null,
            React.createElement(
              ToastProvider,
              null,
              React.createElement(
                MemoryRouter,
                { key: route, initialEntries: [route] },
                React.createElement(AdminLayout),
              ),
            ),
          ),
        );
      });

      const activeLinks = host.querySelectorAll('a[aria-current="page"]');
      expect(activeLinks, `expected single aria-current="page" on ${route}`).toHaveLength(1);
      expect(activeLinks[0].getAttribute('href')).toBe(route);
    }

    // Opening mobile drawer transfers aria-current="page" so active count stays strictly 1
    const menuBtn = host.querySelector('button[aria-label="打开导航菜单"]') as HTMLButtonElement | null;
    expect(menuBtn).not.toBeNull();
    act(() => {
      menuBtn!.click();
    });
    const drawerActiveLinks = host.querySelectorAll('a[aria-current="page"]');
    expect(drawerActiveLinks).toHaveLength(1);
    expect(drawerActiveLinks[0].getAttribute('href')).toBe('/admin/settings');
  });

  it('dispatches cmd-palette-open from topbar global search button and links to public home', async () => {
    const cmdSpy = vi.fn();
    window.addEventListener('cmd-palette-open', cmdSpy);

    await act(async () => {
      root.render(
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/admin'] },
              React.createElement(AdminLayout),
            ),
          ),
        ),
      );
    });

    const searchBtn = host.querySelector('button[aria-label="打开全局检索 (Cmd+K)"]') as HTMLButtonElement | null;
    expect(searchBtn).not.toBeNull();
    expect(searchBtn!.textContent).toContain('全局检索');

    act(() => {
      searchBtn!.click();
    });

    expect(cmdSpy).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('[role="dialog"][aria-label="后台快速跳转"]')).not.toBeNull();

    const homePill = host.querySelector('[data-testid="admin-go-home-pill"]');
    expect(homePill).not.toBeNull();
    expect(homePill!.getAttribute('href')).toBe('/');
    expect(homePill!.textContent).toContain('前台首页');

    window.removeEventListener('cmd-palette-open', cmdSpy);
  });
});

describe('Wave 21 AST Rules-of-Hooks & zero alert() guards', () => {
  it('enforces top-level hooks before early returns and forbids blocking alert/confirm/prompt', () => {
    for (const rel of LAYOUTS_TO_GUARD) {
      const fullPath = path.join(FRONTEND_ROOT, rel);
      const source = fs.readFileSync(fullPath, 'utf8');
      expect(scanLayoutHookViolations(rel, source), `hook violation in ${rel}`).toEqual([]);
      expect(findBlockingBrowserAlertCalls(rel, source), `blocking alert call in ${rel}`).toEqual([]);
    }
  });
});
