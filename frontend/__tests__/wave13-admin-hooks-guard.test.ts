import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const PAGES_DIR = path.join(FRONTEND_ROOT, 'pages');

const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useContext',
  'usePageMeta',
]);

export interface HookViolation {
  file: string;
  component: string;
  hook: string;
  kind: 'after-early-return' | 'inside-if' | 'inside-else' | 'inside-branch';
  line: number;
  controlLine: number;
}

function collectTsxFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results.sort();
}

function getGuardedHookName(expr: ts.Expression): string | null {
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

function findDirectHookCalls(node: ts.Node, sf: ts.SourceFile): Array<{ hook: string; line: number }> {
  const found: Array<{ hook: string; line: number }> = [];
  const visit = (cur: ts.Node) => {
    if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
    if (ts.isCallExpression(cur)) {
      const hook = getGuardedHookName(cur.expression);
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

function unwrapComponentFunction(expr: ts.Expression): ts.ArrowFunction | ts.FunctionExpression | null {
  if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) {
    return unwrapComponentFunction(expr.expression);
  }
  if (ts.isArrowFunction(expr) || ts.isFunctionExpression(expr)) {
    return expr;
  }
  if (ts.isCallExpression(expr) && expr.arguments.length > 0) {
    const callee = ts.isIdentifier(expr.expression)
      ? expr.expression.text
      : ts.isPropertyAccessExpression(expr.expression)
        ? expr.expression.name.text
        : '';
    if (callee === 'memo' || callee === 'forwardRef') {
      return unwrapComponentFunction(expr.arguments[0]);
    }
  }
  return null;
}

export function scanSourceForHookViolations(fileLabel: string, source: string): {
  componentsScanned: number;
  violations: HookViolation[];
} {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: HookViolation[] = [];
  let componentsScanned = 0;

  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const checkComponent = (component: string, fn: ts.FunctionLikeDeclarationBase, allowAnonymous = false) => {
    if (!fn.body || !ts.isBlock(fn.body)) return;
    if (!allowAnonymous && !/^[A-Z]/.test(component)) return;
    componentsScanned += 1;

    let earlyReturnLine: number | null = null;
    for (const stmt of fn.body.statements) {
      if (earlyReturnLine !== null) {
        for (const call of findDirectHookCalls(stmt, sf)) {
          violations.push({
            file: fileLabel,
            component,
            hook: call.hook,
            kind: 'after-early-return',
            line: call.line,
            controlLine: earlyReturnLine,
          });
        }
      }

      if (ts.isIfStatement(stmt)) {
        const ifLine = lineOf(stmt);
        for (const call of findDirectHookCalls(stmt.thenStatement, sf)) {
          violations.push({
            file: fileLabel,
            component,
            hook: call.hook,
            kind: 'inside-if',
            line: call.line,
            controlLine: ifLine,
          });
        }
        if (stmt.elseStatement) {
          for (const call of findDirectHookCalls(stmt.elseStatement, sf)) {
            violations.push({
              file: fileLabel,
              component,
              hook: call.hook,
              kind: 'inside-else',
              line: call.line,
              controlLine: ifLine,
            });
          }
        }
        if (earlyReturnLine === null && containsDirectReturn(stmt)) {
          earlyReturnLine = ifLine;
        }
      } else if (ts.isReturnStatement(stmt)) {
        if (earlyReturnLine === null) {
          earlyReturnLine = lineOf(stmt);
        }
      } else if (
        ts.isSwitchStatement(stmt) ||
        ts.isForStatement(stmt) ||
        ts.isForInStatement(stmt) ||
        ts.isForOfStatement(stmt) ||
        ts.isWhileStatement(stmt) ||
        ts.isDoStatement(stmt)
      ) {
        const ctrlLine = lineOf(stmt);
        for (const call of findDirectHookCalls(stmt, sf)) {
          violations.push({
            file: fileLabel,
            component,
            hook: call.hook,
            kind: 'inside-branch',
            line: call.line,
            controlLine: ctrlLine,
          });
        }
      }
    }
  };

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt)) {
      const isDefault = Boolean(stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword));
      checkComponent(stmt.name?.text ?? '<default>', stmt, isDefault);
    } else if (ts.isExportAssignment(stmt)) {
      const fn = unwrapComponentFunction(stmt.expression);
      if (fn) checkComponent('<default>', fn, true);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer) {
          const fn = unwrapComponentFunction(decl.initializer);
          if (fn) checkComponent(decl.name.text, fn);
        }
      }
    }
  }

  return { componentsScanned, violations };
}

function findBlockingBrowserAlertCalls(fileLabel: string, source: string): Array<{ name: string; line: number }> {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: Array<{ name: string; line: number }> = [];

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      if (ts.isIdentifier(expr) && expr.text === 'alert') {
        hits.push({
          name: 'alert()',
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        });
      } else if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'window' || expr.expression.text === 'globalThis') &&
        (expr.name.text === 'alert' || expr.name.text === 'confirm' || expr.name.text === 'prompt')
      ) {
        hits.push({
          name: `${expr.expression.text}.${expr.name.text}()`,
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
        });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return hits;
}

const ADMIN_PAGE_TITLES: Record<string, string> = {
  'AdminAccounts.tsx': '用户与权限 · DevLog 后台',
  'AdminLogin.tsx': '后台登录 · DevLog 后台',
  'AdminProfile.tsx': '个人资料 · DevLog 后台',
  'ArticleManager.tsx': '文章管理 · DevLog 后台',
  'CommentManager.tsx': '评论管理 · DevLog 后台',
  'ForumManager.tsx': '论坛管理 · DevLog 后台',
  'HotspotEditor.tsx': '热点编辑 · DevLog 后台',
  'HotspotManager.tsx': '热点管理 · DevLog 后台',
  'HotspotUploadPage.tsx': '热点上传 · DevLog 后台',
  'PromptManager.tsx': '提示词管理 · DevLog 后台',
  'Settings.tsx': '站点设置 · DevLog 后台',
  'SubscriberManager.tsx': '订阅管理 · DevLog 后台',
};

describe('Wave 13 Rules-of-Hooks AST scanner self-test', () => {
  it('catches hooks called after early returns and inside conditional branches', () => {
    const bad = `
      import React, { memo, forwardRef, useState, useEffect } from 'react';
      function BadPage({ loading }: { loading: boolean }) {
        if (loading) return <div>loading</div>;
        const [value, setValue] = useState(0);
        React.useEffect(() => {}, [value]);
        usePageMeta({ title: 'bad' });
        return <div>{value}</div>;
      }
      const BadWrapped = memo(forwardRef((props: { ok: boolean }, _ref) => {
        if (!props.ok) {
          useRef(null);
          return null;
        }
        useMemo(() => 1, []);
        return <div />;
      }));
    `;
    const result = scanSourceForHookViolations('BadPage.tsx', bad);
    expect(result.componentsScanned).toBe(2);
    expect(result.violations.map((v) => `${v.component}:${v.hook}:${v.kind}`)).toEqual([
      'BadPage:useState:after-early-return',
      'BadPage:React.useEffect:after-early-return',
      'BadPage:usePageMeta:after-early-return',
      'BadWrapped:useRef:inside-if',
      'BadWrapped:useMemo:after-early-return',
    ]);
  });

  it('ignores nested returns, callbacks, comments, and strings', () => {
    const good = `
      function GoodPage({ ready }: { ready: boolean }) {
        const [count, setCount] = useState(0);
        useEffect(() => {
          if (!ready) return;
          const timer = () => {
            if (count > 0) return;
            // useState(0) inside comment
          };
          timer();
        }, [ready, count]);
        const hint = "if (x) return; useState(1)";
        if (!ready) return <div>{hint}</div>;
        return <button onClick={() => setCount(c => c + 1)}>{count}</button>;
      }
    `;
    const result = scanSourceForHookViolations('GoodPage.tsx', good);
    expect(result.componentsScanned).toBe(1);
    expect(result.violations).toEqual([]);
  });
});

describe('Wave 13 full-site frontend/pages React #310 guard', () => {
  it('ensures zero top-level hook calls after early returns or inside branches across all pages', () => {
    const files = collectTsxFiles(PAGES_DIR);
    expect(files.length).toBeGreaterThanOrEqual(50);

    let totalComponents = 0;
    const allViolations: HookViolation[] = [];

    for (const file of files) {
      const rel = path.relative(PAGES_DIR, file).replace(/\\/g, '/');
      const source = fs.readFileSync(file, 'utf8');
      const { componentsScanned, violations } = scanSourceForHookViolations(rel, source);
      totalComponents += componentsScanned;
      allViolations.push(...violations);
    }

    expect(totalComponents).toBeGreaterThanOrEqual(50);
    expect(allViolations).toEqual([]);
  });
});

describe('Wave 13 admin management pages polish guard', () => {
  for (const [filename, expectedTitle] of Object.entries(ADMIN_PAGE_TITLES)) {
    it(`${filename} sets dynamic document.title and contains no blocking window.alert`, () => {
      const filePath = path.join(PAGES_DIR, filename);
      const source = fs.readFileSync(filePath, 'utf8');

      expect(source).toContain(`document.title = '${expectedTitle}'`);
      expect(source).toContain('document.title = prevTitle');

      const alertHits = findBlockingBrowserAlertCalls(filename, source);
      expect(alertHits).toEqual([]);
    });
  }
});
