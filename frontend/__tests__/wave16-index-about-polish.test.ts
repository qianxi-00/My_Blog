import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

vi.mock('../contexts/SiteBootstrapContext', () => ({
  useSiteBootstrap: () => ({
    settings: {
      site_title: 'DevLog',
      site_description: 'AI 与大模型实战笔记',
      admin_bio: '专注强化学习、训练动力学与单机高可靠 AI 系统工程。',
      contact: {
        github: 'https://github.com/qianxi-00/My_Blog',
      },
    },
    articles: [],
    hotspots: [],
    tags: [],
    counts: {
      articles: 57,
      hotspots: 1265,
      curriculum_lessons: 56,
      prompts: 60,
    },
    loading: false,
  }),
}));

import { ToastProvider } from '../components/Toast';
import AboutPlatform, { formatArchitectureBlueprintMarkdown } from '../pages/AboutPlatform';
import { applyPageMeta } from '../utils/pageMeta';

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const INDEX_HTML_PATH = path.join(FRONTEND_ROOT, 'index.html');
const ABOUT_PATH = path.join(FRONTEND_ROOT, 'pages/AboutPlatform.tsx');

const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useLayoutEffect',
  'useReducer',
  'useContext',
  'usePageMeta',
  'useToast',
  'useSiteBootstrap',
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
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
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
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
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

describe('Wave 16 index.html root canonical & og:url baseline', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    window.history.replaceState(null, '', '/');
  });

  it('declares exact root canonical and og:url pointing to https://blog.qianxi7988.me/', () => {
    const html = fs.readFileSync(INDEX_HTML_PATH, 'utf-8');
    const canonicalMatches = html.match(
      /<link\s+rel=["']canonical["']\s+href=["']https:\/\/blog\.qianxi7988\.me\/["']\s*\/?>/g,
    );
    const ogUrlMatches = html.match(
      /<meta\s+property=["']og:url["']\s+content=["']https:\/\/blog\.qianxi7988\.me\/["']\s*\/?>/g,
    );

    expect(canonicalMatches).not.toBeNull();
    expect(canonicalMatches).toHaveLength(1);
    expect(ogUrlMatches).not.toBeNull();
    expect(ogUrlMatches).toHaveLength(1);
  });

  it('reuses existing root tags in pageMeta.ts and restores https://blog.qianxi7988.me/ on unmount', () => {
    const canonical = document.createElement('link');
    canonical.setAttribute('rel', 'canonical');
    canonical.setAttribute('href', 'https://blog.qianxi7988.me/');
    document.head.appendChild(canonical);

    const ogUrl = document.createElement('meta');
    ogUrl.setAttribute('property', 'og:url');
    ogUrl.setAttribute('content', 'https://blog.qianxi7988.me/');
    document.head.appendChild(ogUrl);

    const cleanup = applyPageMeta({
      title: '关于站长与系统架构 · DevLog',
      description: 'DevLog v6 architecture',
      canonicalPath: '/about',
    });

    expect(document.head.querySelectorAll('link[rel="canonical"]')).toHaveLength(1);
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/about',
    );
    expect(document.head.querySelectorAll('meta[property="og:url"]')).toHaveLength(1);
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://blog.qianxi7988.me/about',
    );

    cleanup();

    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(
      'https://blog.qianxi7988.me/',
    );
    expect(document.head.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(
      'https://blog.qianxi7988.me/',
    );
  });
});

describe('Wave 16 AboutPlatform hero orphan fix, Mermaid blueprint export & AST guards', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    document.head.innerHTML = '';
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    host.remove();
  });

  it('generates valid Mermaid flowchart TB architecture blueprint with 0 IP, 0 private paths, and 0 secrets', () => {
    const md = formatArchitectureBlueprintMarkdown();

    expect(md).toContain('```mermaid');
    expect(md).toContain('flowchart TB');
    expect(md).toContain('Weak ETag 304');
    expect(md).toContain('Agentic-SAG2');
    expect(md).toContain('Anti-Slop v3');
    expect(md).toContain('Layer 01');
    expect(md).toContain('Layer 02');
    expect(md).toContain('Layer 03');
    expect(md).toContain('Layer 04');
    expect(md).toContain('Layer 05');

    // Verify all 16 module nodes are present in the Mermaid block
    const mermaidMatch = md.match(/```mermaid\r?\n([\s\S]*?)\r?\n```/);
    expect(mermaidMatch).not.toBeNull();
    const diagram = mermaidMatch![1];
    const subgraphCount = (diagram.match(/^\s*subgraph\s+/gm) || []).length;
    const endCount = (diagram.match(/^\s*end\s*$/gm) || []).length;
    expect(subgraphCount).toBe(6);
    expect(endCount).toBe(subgraphCount);

    for (let i = 1; i <= 16; i += 1) {
      const id = `M${String(i).padStart(2, '0')}`;
      expect(diagram).toContain(`${id}["`);
    }

    // Strict zero-leakage check
    expect(md).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(md).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
    expect(md).not.toMatch(/\/data\/blog|\/var\/www|\/etc\/nginx|\/root\/|\/workspace\/corpus/);
    expect(md).not.toMatch(
      /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
    );
  });

  it('protects the Hero h1 from single-character orphan wrapping and copies Mermaid blueprint with Toast feedback', async () => {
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
          { initialEntries: ['/about'] },
          React.createElement(ToastProvider, null, React.createElement(AboutPlatform)),
        ),
      );
    });

    const h1 = host.querySelector('h1');
    expect(h1).not.toBeNull();
    expect(h1?.className).toContain('text-balance');

    const nowrapPhrase = h1?.querySelector('span.whitespace-nowrap');
    expect(nowrapPhrase).not.toBeNull();
    expect(nowrapPhrase?.textContent).toBe('AI 研究操作系统');

    const copyBtn = host.querySelector(
      '[data-testid="copy-architecture-mermaid"]',
    ) as HTMLButtonElement | null;
    expect(copyBtn).not.toBeNull();
    expect(copyBtn?.textContent).toContain('复制 DevLog v6 全栈架构 Mermaid 蓝图 (.md)');

    await act(async () => {
      copyBtn?.click();
    });

    expect(writeTextMock).toHaveBeenCalledTimes(1);
    const copied = writeTextMock.mock.calls[0][0] as string;
    expect(copied).toContain('```mermaid');
    expect(copied).toContain('flowchart TB');
    expect(copied).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(copyBtn?.textContent).toContain('已复制 Mermaid 蓝图 (.md)');
    expect(document.body.textContent).toContain('已复制 DevLog v6 全栈架构 Mermaid 蓝图 (.md)');

    await act(async () => {
      root.unmount();
    });
  });

  it('passes TypeScript AST Rules-of-Hooks (#310) and zero native alert/confirm/prompt guards', () => {
    expect(collectHookViolations(ABOUT_PATH)).toEqual([]);
    expect(collectNativeDialogCalls(ABOUT_PATH)).toEqual([]);
  });
});
