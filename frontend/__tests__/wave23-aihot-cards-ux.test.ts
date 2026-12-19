// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AiResetsPayload, AiResetSource } from '../api/aiExtras';

const mockGetAiResets = vi.fn<() => Promise<AiResetsPayload>>();

vi.mock('../api/aiExtras', () => ({
  getAiResets: (...args: unknown[]) => mockGetAiResets(...(args as [])),
}));

import FeedItemCard, {
  buildFeedPoroQuestion,
  formatFeedMarkdownCitation,
} from '../components/aihot/FeedItemCard';
import type { NormalizedFeedItem } from '../components/aihot/aihotUtils';
import {
  getResetFreshness,
  HomeQuotaResetsSection,
  QuotaResetCardGrid,
} from '../components/QuotaResetCards';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

const HOOK_NAMES = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useContext',
  'useId',
  'useReducer',
  'useLayoutEffect',
  'usePageMeta',
]);

function checkAstHooksAndZeroAlert(relPath: string): {
  hookViolations: string[];
  alertViolations: string[];
} {
  const fullPath = path.join(FRONTEND_ROOT, relPath);
  const code = fs.readFileSync(fullPath, 'utf-8');
  const sf = ts.createSourceFile(fullPath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  const hookViolations: string[] = [];
  const alertViolations: string[] = [];

  const getHookName = (expr: ts.Expression): string | null => {
    if (ts.isIdentifier(expr) && HOOK_NAMES.has(expr.text)) return expr.text;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'React' &&
      HOOK_NAMES.has(expr.name.text)
    ) {
      return `React.${expr.name.text}`;
    }
    return null;
  };

  const isAlertCall = (expr: ts.Expression): boolean => {
    if (ts.isIdentifier(expr) && expr.text === 'alert') return true;
    if (
      ts.isPropertyAccessExpression(expr) &&
      (ts.isIdentifier(expr.expression) &&
        (expr.expression.text === 'window' || expr.expression.text === 'globalThis')) &&
      expr.name.text === 'alert'
    ) {
      return true;
    }
    return false;
  };

  const containsDirectReturn = (node: ts.Node): boolean => {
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
  };

  const checkBlock = (body: ts.Block, fnLabel: string) => {
    let earlyReturnLine: number | null = null;
    for (const stmt of body.statements) {
      const stmtLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
      const scanInside = (cur: ts.Node, inBranch: boolean) => {
        if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        if (ts.isCallExpression(cur)) {
          const hook = getHookName(cur.expression);
          if (hook) {
            const line = sf.getLineAndCharacterOfPosition(cur.getStart(sf)).line + 1;
            if (inBranch) {
              hookViolations.push(`${relPath}:${line} ${fnLabel} hook ${hook} inside branch`);
            } else if (earlyReturnLine !== null) {
              hookViolations.push(
                `${relPath}:${line} ${fnLabel} hook ${hook} after early return at L${earlyReturnLine}`,
              );
            }
          }
        }
        const nextBranch =
          inBranch ||
          ts.isIfStatement(cur) ||
          ts.isForStatement(cur) ||
          ts.isForOfStatement(cur) ||
          ts.isForInStatement(cur) ||
          ts.isWhileStatement(cur) ||
          ts.isDoStatement(cur) ||
          ts.isSwitchStatement(cur) ||
          ts.isConditionalExpression(cur) ||
          (ts.isBinaryExpression(cur) &&
            (cur.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
              cur.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
              cur.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken));
        ts.forEachChild(cur, (child) => scanInside(child, nextBranch));
      };
      scanInside(stmt, false);
      if (earlyReturnLine === null && containsDirectReturn(stmt) && stmt !== body.statements[body.statements.length - 1]) {
        earlyReturnLine = stmtLine;
      }
    }
  };

  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isAlertCall(node.expression)) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      alertViolations.push(`${relPath}:${line} forbidden alert() call`);
    }
    if (
      (ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) &&
      node.body &&
      ts.isBlock(node.body)
    ) {
      let name = '';
      if (ts.isFunctionDeclaration(node) && node.name) {
        name = node.name.text;
      } else if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
        name = node.parent.name.text;
      } else if (
        ts.isCallExpression(node.parent) &&
        ts.isVariableDeclaration(node.parent.parent) &&
        ts.isIdentifier(node.parent.parent.name)
      ) {
        name = node.parent.parent.name.text;
      }
      if (name && /^[A-Z]/.test(name)) {
        checkBlock(node.body, name);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);

  return { hookViolations, alertViolations };
}

beforeAll(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactElement) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(node);
  });
  return container;
}

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  if (container) {
    container.remove();
    container = null;
  }
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const sampleFeedItem: NormalizedFeedItem = {
  id: 'feed-42',
  title: 'FlashAttention-4 推理内核开源',
  originalTitle: 'FlashAttention-4 Kernel Release',
  summary: '在 Blackwell 架构上实现更高的 Tensor Core 利用率与异步调度流水线。',
  reason: '直接降低长上下文 Prefill 延迟与显存带宽瓶颈。',
  score: 92,
  categoryKey: 'model',
  categoryLabel: '模型',
  sourceName: 'Tri Dao Lab',
  publishedAt: '2026-12-20T04:00:00Z',
  originalUrl: 'https://example.org/fa4',
  aihotUrl: 'https://example.org/aihot/fa4',
};

describe('Wave 23 FeedItemCard Markdown citation & poro-ask', () => {
  it('formats Markdown citation as [标题](链接) — 来源 with clean fallbacks', () => {
    expect(formatFeedMarkdownCitation(sampleFeedItem)).toBe(
      '[FlashAttention-4 推理内核开源](https://example.org/fa4) — Tri Dao Lab',
    );
    expect(
      formatFeedMarkdownCitation({
        ...sampleFeedItem,
        title: '标题\n换行',
        originalUrl: undefined,
        sourceName: undefined,
      }),
    ).toBe('[标题 换行](https://example.org/aihot/fa4)');
    expect(
      formatFeedMarkdownCitation({
        ...sampleFeedItem,
        originalUrl: undefined,
        aihotUrl: undefined,
      }),
    ).toBe('FlashAttention-4 推理内核开源 — Tri Dao Lab');
  });

  it('builds structured poro-ask question containing title, source, summary, reason and link', () => {
    const q = buildFeedPoroQuestion(sampleFeedItem);
    expect(q).toContain(sampleFeedItem.title);
    expect(q).toContain('Tri Dao Lab');
    expect(q).toContain('Blackwell');
    expect(q).toContain('Prefill');
    expect(q).toContain('https://example.org/fa4');
  });

  it('copies Markdown citation on click, shows inline feedback, and keeps external links safe', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const onMarkRead = vi.fn();
    const onToggleStar = vi.fn();

    const el = mount(
      React.createElement(FeedItemCard, {
        item: sampleFeedItem,
        isRead: false,
        isStarred: false,
        onMarkRead,
        onToggleStar,
      }),
    );

    const externalLinks = Array.from(el.querySelectorAll('a[target="_blank"]'));
    expect(externalLinks.length).toBeGreaterThanOrEqual(3);
    for (const a of externalLinks) {
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }

    const copyBtn = el.querySelector<HTMLButtonElement>('[data-feed-action="copy-markdown"]');
    expect(copyBtn).not.toBeNull();
    await act(async () => {
      copyBtn!.click();
    });

    expect(writeText).toHaveBeenCalledWith(
      '[FlashAttention-4 推理内核开源](https://example.org/fa4) — Tri Dao Lab',
    );
    expect(copyBtn!.textContent).toContain('已复制');
    expect(onMarkRead).not.toHaveBeenCalled();
  });

  it('dispatches poro-ask event with technical insight prompt without triggering card click', () => {
    const onMarkRead = vi.fn();
    const onPoroAsk = vi.fn();
    window.addEventListener('poro-ask', onPoroAsk);

    try {
      const el = mount(
        React.createElement(FeedItemCard, {
          item: sampleFeedItem,
          isRead: false,
          isStarred: false,
          onMarkRead,
          onToggleStar: vi.fn(),
        }),
      );

      const askBtn = el.querySelector<HTMLButtonElement>('[data-feed-action="poro-ask"]');
      expect(askBtn).not.toBeNull();
      act(() => {
        askBtn!.click();
      });

      expect(onPoroAsk).toHaveBeenCalledTimes(1);
      const evt = onPoroAsk.mock.calls[0][0] as CustomEvent<{ question?: string }>;
      expect(evt.detail?.question).toContain('FlashAttention-4 推理内核开源');
      expect(evt.detail?.question).toContain('Tri Dao Lab');
      expect(onMarkRead).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('poro-ask', onPoroAsk);
    }
  });
});

describe('Wave 23 QuotaResetCards freshness badge, a11y & /ai-resets .ics shortcut', () => {
  const sampleSources: AiResetSource[] = [
    {
      key: 'codex',
      label: 'Codex',
      checkedAt: '2026-12-20T05:00:00Z',
      count: 3,
      events: [
        {
          id: 'ev-1',
          title: 'Codex 配额窗口已刷新',
          status: 'confirmed',
          updatedAt: new Date(Date.now() - 2 * 3_600_000).toISOString(),
        },
      ],
    },
    {
      key: 'claude',
      label: 'Claude',
      checkedAt: '2026-12-20T05:00:00Z',
      count: 2,
      events: [
        {
          id: 'ev-2',
          title: '历史 Claude 重置公告',
          status: 'expired_unconfirmed',
          updatedAt: new Date(Date.now() - 20 * 24 * 3_600_000).toISOString(),
        },
      ],
    },
  ];

  it('preserves Wave 2 honest freshness classifications', () => {
    const now = new Date('2026-12-20T12:00:00Z').getTime();
    expect(getResetFreshness('2026-12-20T08:00:00Z', now).label).toBe('实时同步');
    expect(getResetFreshness('2026-12-17T08:00:00Z', now).label).toBe('3天前更新');
    expect(getResetFreshness('2026-12-01T00:00:00Z', now).label).toBe('历史快照');
  });

  it('renders /ai-resets .ics shortcut, freshness badges, and focus-visible states in HomeQuotaResetsSection', async () => {
    mockGetAiResets.mockResolvedValueOnce({
      updatedAt: '2026-12-20T05:00:00Z',
      sources: sampleSources,
    });

    const el = mount(
      React.createElement(MemoryRouter, null, React.createElement(HomeQuotaResetsSection)),
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(el.textContent).toContain('实时同步');
    expect(el.textContent).toContain('历史快照');

    const icsLink = el.querySelector<HTMLAnchorElement>('[data-resets-ics-link="1"]');
    expect(icsLink).not.toBeNull();
    expect(icsLink!.getAttribute('href')).toBe('/ai-resets');
    expect(icsLink!.className).toContain('focus-visible:ring-2');

    const timelineLink = Array.from(el.querySelectorAll('a')).find(
      (a) => a.getAttribute('href') === '/aihot/resets',
    );
    expect(timelineLink).toBeDefined();
    expect(timelineLink!.className).toContain('focus-visible:ring-2');

    // No nested anchor tags inside link cards
    expect(el.querySelectorAll('a a').length).toBe(0);
  });

  it('adds focus-visible and aria-pressed semantics in interactive QuotaResetCardGrid', () => {
    const onSelect = vi.fn();
    const el = mount(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(QuotaResetCardGrid, {
          sources: sampleSources,
          mode: 'interactive',
          selectedSource: 'codex',
          onSelect,
        }),
      ),
    );

    const buttons = Array.from(el.querySelectorAll('button'));
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');
    expect(buttons[1].getAttribute('aria-pressed')).toBe('false');
    expect(buttons[0].className).toContain('focus-visible:ring-2');

    act(() => {
      buttons[1].click();
    });
    expect(onSelect).toHaveBeenCalledWith('claude');
  });
});

describe('Wave 23 AST Rules-of-Hooks & zero alert() guards', () => {
  it('enforces top-level hooks and zero alert() in FeedItemCard and QuotaResetCards', () => {
    for (const rel of [
      'components/aihot/FeedItemCard.tsx',
      'components/QuotaResetCards.tsx',
    ]) {
      const { hookViolations, alertViolations } = checkAstHooksAndZeroAlert(rel);
      expect(hookViolations, `Hooks violations in ${rel}`).toEqual([]);
      expect(alertViolations, `alert() violations in ${rel}`).toEqual([]);
    }
  });
});
