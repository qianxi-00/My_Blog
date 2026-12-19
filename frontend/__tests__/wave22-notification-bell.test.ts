import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotificationItem } from '../api/notifications';

const mockGetNotifications = vi.fn();
const mockGetUnreadNotificationCount = vi.fn();
const mockMarkAllNotificationsRead = vi.fn();
const mockMarkNotificationRead = vi.fn();

vi.mock('../api/notifications', () => ({
  getNotifications: (...args: unknown[]) => mockGetNotifications(...args),
  getUnreadNotificationCount: (...args: unknown[]) => mockGetUnreadNotificationCount(...args),
  markAllNotificationsRead: (...args: unknown[]) => mockMarkAllNotificationsRead(...args),
  markNotificationRead: (...args: unknown[]) => mockMarkNotificationRead(...args),
}));

import NotificationBell, {
  classifyNotification,
  filterNotifications,
  formatNotificationsToMarkdown,
} from '../components/NotificationBell';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const SAMPLE_ITEMS: NotificationItem[] = [
  {
    id: 101,
    actor_id: 2,
    actor_name: 'Alice',
    type: 'comment_reply',
    title: 'Alice 回复了你在《SAG2 检索》下的评论',
    snippet: '这个 BM25 融合策略很实用！',
    link: '/articles/42',
    is_read: false,
    created_at: '2026-12-19T12:00:00Z',
  },
  {
    id: 102,
    actor_id: 3,
    actor_name: 'Bob',
    type: 'forum_reply',
    title: 'Bob 回复了你的主题「推理优化讨论」',
    snippet: 'KV Cache 量化可以省一半显存',
    link: '/forum/threads/8',
    is_read: true,
    created_at: '2026-12-19T10:00:00Z',
  },
  {
    id: 103,
    actor_id: null,
    actor_name: null,
    type: 'article_review',
    title: '你的投稿文章《Prompt 工程实践》已审核通过并发布',
    snippet: '点击查看已发布的文章',
    link: '/articles/99',
    is_read: false,
    created_at: '2026-12-19T08:00:00Z',
  },
  {
    id: 104,
    actor_id: null,
    actor_name: null,
    type: 'forum_accepted',
    title: '你在主题「Agent 沙箱隔离」的回复被采纳为最佳回答',
    snippet: '只读挂载 + seccomp 很稳',
    link: '/forum/threads/12',
    is_read: true,
    created_at: '2026-12-18T18:00:00Z',
  },
];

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

describe('Wave 22 NotificationBell pure helpers (classification, 0ms filtering, Markdown export)', () => {
  it('classifies backend notification types accurately into comment vs system', () => {
    expect(classifyNotification(SAMPLE_ITEMS[0])).toBe('comment');
    expect(classifyNotification(SAMPLE_ITEMS[1])).toBe('comment');
    expect(classifyNotification(SAMPLE_ITEMS[2])).toBe('system');
    expect(classifyNotification(SAMPLE_ITEMS[3])).toBe('system');
    expect(classifyNotification({ type: 'prompt_review', title: '提示词已审核通过' })).toBe('system');
    expect(classifyNotification({ type: 'unknown', title: '小王 评论了你的文章' })).toBe('comment');
  });

  it('filters by unread, category, and case-insensitive keyword in 0ms', () => {
    expect(filterNotifications(SAMPLE_ITEMS, 'all')).toHaveLength(4);
    expect(filterNotifications(SAMPLE_ITEMS, 'unread').map((i) => i.id)).toEqual([101, 103]);
    expect(filterNotifications(SAMPLE_ITEMS, 'comment').map((i) => i.id)).toEqual([101, 102]);
    expect(filterNotifications(SAMPLE_ITEMS, 'system').map((i) => i.id)).toEqual([103, 104]);
    expect(filterNotifications(SAMPLE_ITEMS, 'all', 'kv cache').map((i) => i.id)).toEqual([102]);
    expect(filterNotifications(SAMPLE_ITEMS, 'unread', 'alice').map((i) => i.id)).toEqual([101]);
  });

  it('formats notifications into structured Markdown archive', () => {
    const md = formatNotificationsToMarkdown(SAMPLE_ITEMS.slice(0, 2), {
      filterLabel: '💬 评论/回复',
      keyword: '评论',
      exportedAt: new Date('2026-12-19T12:30:00.000Z'),
    });

    expect(md).toContain('# 站内通知记录');
    expect(md).toContain('2026-12-19T12:30:00.000Z');
    expect(md).toContain('筛选视图：💬 评论/回复（关键词：评论）');
    expect(md).toContain('导出条数：2（未读 1）');
    expect(md).toContain('## 1. [未读] [评论/回复] Alice 回复了你在《SAG2 检索》下的评论');
    expect(md).toContain('> 这个 BM25 融合策略很实用！');
    expect(md).toContain('链接：/articles/42');
    expect(md).toContain('## 2. [已读] [评论/回复] Bob 回复了你的主题「推理优化讨论」');
  });
});

describe('Wave 22 NotificationBell 2.0 interactive UI, WCAG a11y, Esc focus restore & .md export', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);

    mockGetUnreadNotificationCount.mockReset().mockResolvedValue({ unread_count: 2 });
    mockGetNotifications.mockReset().mockResolvedValue({ data: SAMPLE_ITEMS });
    mockMarkAllNotificationsRead.mockReset().mockResolvedValue({ message: 'ok' });
    mockMarkNotificationRead.mockReset().mockResolvedValue({ message: 'ok', id: 101 });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
  });

  const renderBell = async () => {
    await act(async () => {
      root.render(
        React.createElement(MemoryRouter, null, React.createElement(NotificationBell)),
      );
      await Promise.resolve();
    });
  };

  const openPanel = async () => {
    const trigger = host.querySelector('button[aria-haspopup="dialog"]') as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger.click();
      await Promise.resolve();
    });
    return trigger;
  };

  it('announces unread count via aria-label, toggles aria-expanded, and restores focus on Esc', async () => {
    await renderBell();

    const trigger = host.querySelector('button[aria-haspopup="dialog"]') as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-label')).toBe('站内通知，2 条未读');

    await openPanel();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const dialog = host.querySelector('[role="dialog"]') as HTMLDivElement;
    expect(dialog).not.toBeNull();
    expect(trigger.getAttribute('aria-controls')).toBe(dialog.id);
    // 移动端防越界宽度适配类守卫
    expect(dialog.className).toContain('max-w-[calc(100vw-1rem)]');
    expect(dialog.className).toContain('inset-x-2');

    // 将焦点移入弹窗内的搜索框，随后按 Esc 关闭并验证焦点归位到铃铛按钮
    const searchInput = dialog.querySelector('input[aria-label="筛选通知关键词"]') as HTMLInputElement;
    expect(searchInput).not.toBeNull();
    searchInput.focus();
    expect(document.activeElement).toBe(searchInput);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await Promise.resolve();
    });

    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('filters by category, unread-only, and keyword in 0ms without redundant fetches', async () => {
    await renderBell();
    await openPanel();

    expect(mockGetNotifications).toHaveBeenCalledTimes(1);
    const dialog = host.querySelector('[role="dialog"]') as HTMLDivElement;
    expect(dialog.textContent).toContain('Alice 回复了你在《SAG2 检索》下的评论');
    expect(dialog.textContent).toContain('你的投稿文章《Prompt 工程实践》已审核通过并发布');

    const getFilterBtn = (label: string) =>
      Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent?.includes(label)) as HTMLButtonElement;

    // 切到“未读”
    await act(async () => {
      getFilterBtn('未读').click();
      await Promise.resolve();
    });
    expect(dialog.textContent).toContain('Alice 回复了你在《SAG2 检索》下的评论');
    expect(dialog.textContent).toContain('你的投稿文章《Prompt 工程实践》已审核通过并发布');
    expect(dialog.textContent).not.toContain('Bob 回复了你的主题');
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);

    // 切到“💬 评论/回复”
    await act(async () => {
      getFilterBtn('💬 评论/回复').click();
      await Promise.resolve();
    });
    expect(dialog.textContent).toContain('Alice 回复了你在《SAG2 检索》下的评论');
    expect(dialog.textContent).toContain('Bob 回复了你的主题');
    expect(dialog.textContent).not.toContain('已审核通过并发布');

    // 切到“🔔 系统/社区”
    await act(async () => {
      getFilterBtn('🔔 系统/社区').click();
      await Promise.resolve();
    });
    expect(dialog.textContent).toContain('已审核通过并发布');
    expect(dialog.textContent).toContain('被采纳为最佳回答');
    expect(dialog.textContent).not.toContain('Alice 回复了你在《SAG2 检索》下的评论');

    // 关键词过滤
    const input = dialog.querySelector('input[aria-label="筛选通知关键词"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(input, '沙箱');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
    expect(dialog.textContent).toContain('Agent 沙箱隔离');
    expect(dialog.textContent).not.toContain('Prompt 工程实践');
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);
  });

  it('exports visible notifications to .md file & clipboard when non-empty, and hides button when empty', async () => {
    const createObjectURLSpy = vi.fn().mockReturnValue('blob:mock-notifications');
    const revokeObjectURLSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectURLSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeObjectURLSpy });

    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextSpy },
    });

    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await renderBell();
    await openPanel();

    const dialog = host.querySelector('[role="dialog"]') as HTMLDivElement;
    const exportBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('导出消息记录 (.md)'),
    ) as HTMLButtonElement;
    expect(exportBtn).toBeDefined();

    await act(async () => {
      exportBtn.click();
      await Promise.resolve();
    });

    expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURLSpy).toHaveBeenCalledWith('blob:mock-notifications');
    expect(writeTextSpy).toHaveBeenCalledTimes(1);
    const copiedMd = writeTextSpy.mock.calls[0][0] as string;
    expect(copiedMd).toContain('# 站内通知记录');
    expect(copiedMd).toContain('Alice 回复了你在《SAG2 检索》下的评论');
    expect(dialog.textContent).toContain('已导出 (.md)');

    // 过滤为空时隐藏导出按钮
    const input = dialog.querySelector('input[aria-label="筛选通知关键词"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setter?.call(input, '不存在的关键词XYZ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });
    const exportBtnWhenEmpty = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('导出消息记录') || b.textContent?.includes('已导出 (.md)'),
    );
    expect(exportBtnWhenEmpty).toBeUndefined();
  });

  it('preserves mark-all-read API contract and updates unread aria-label', async () => {
    await renderBell();
    const trigger = await openPanel();
    const dialog = host.querySelector('[role="dialog"]') as HTMLDivElement;
    const markAllBtn = Array.from(dialog.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('全部已读'),
    ) as HTMLButtonElement;

    await act(async () => {
      markAllBtn.click();
      await Promise.resolve();
    });

    expect(mockMarkAllNotificationsRead).toHaveBeenCalledTimes(1);
    expect(trigger.getAttribute('aria-label')).toBe('站内通知');
  });
});

describe('Wave 22 NotificationBell AST static guards (Rules of Hooks & zero alert())', () => {
  it('has zero conditional/post-return hook violations (React #310 guard) and zero blocking alert/confirm/prompt calls', () => {
    const targetFile = path.join(FRONTEND_ROOT, 'components/NotificationBell.tsx');
    const source = fs.readFileSync(targetFile, 'utf8');

    expect(scanHookViolations('components/NotificationBell.tsx', source)).toEqual([]);
    expect(findBlockingBrowserAlertCalls('components/NotificationBell.tsx', source)).toEqual([]);
  });
});
