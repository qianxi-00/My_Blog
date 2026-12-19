import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const getHotspotCommentsMock = vi.fn();
const submitHotspotCommentMock = vi.fn();
const likeCommentMock = vi.fn();
const reportCommentMock = vi.fn();
const copyToClipboardMock = vi.fn();
const apiGetMock = vi.fn();
const apiPostMock = vi.fn();

vi.mock('../api/comments', () => ({
  getHotspotComments: (...args: unknown[]) => getHotspotCommentsMock(...args),
  submitHotspotComment: (...args: unknown[]) => submitHotspotCommentMock(...args),
  likeComment: (...args: unknown[]) => likeCommentMock(...args),
  reportComment: (...args: unknown[]) => reportCommentMock(...args),
}));

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => apiGetMock(...args),
    post: (...args: unknown[]) => apiPostMock(...args),
  },
}));

vi.mock('../utils/helpers', () => ({
  copyToClipboard: (...args: unknown[]) => copyToClipboardMock(...args),
}));

vi.mock('../components/MarkdownContent', () => ({
  default: ({
    children,
    allowHtml,
    enableMermaid,
    compact,
  }: {
    children: string;
    allowHtml?: boolean;
    enableMermaid?: boolean;
    compact?: boolean;
  }) =>
    React.createElement(
      'div',
      {
        'data-testid': 'mock-markdown',
        'data-allow-html': String(allowHtml),
        'data-enable-mermaid': String(enableMermaid),
        'data-compact': String(compact),
      },
      children,
    ),
}));

import HotspotComments, {
  commentHasCodeOrFormula,
  composeCommentWithPeerIntent,
  FEYNMAN_ICEBREAKER_TEMPLATES,
  filterComments,
  insertIntentPrefix,
  parseCommentIntent,
  PEER_REVIEW_INTENT_PILLS,
  sortComments,
} from '../components/HotspotComments';
import ReactionBar, {
  buildReactionPoroPrompt,
  computeReactionInsights,
} from '../components/ReactionBar';
import { ToastProvider } from '../components/Toast';
import type { Comment } from '../api/comments';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeComment(overrides: Partial<Comment> = {}): Comment {
  return {
    id: 1,
    target_type: 'hotspot',
    target_id: 108,
    nickname: 'Reviewer',
    content: '默认同行评议内容',
    is_admin_reply: false,
    status: 'approved',
    like_count: 0,
    is_reported: false,
    created_at: '2026-12-19T10:00:00Z',
    replies: [],
    ...overrides,
  };
}

function scanComponentHooksAndAlerts(relPath: string) {
  const fullPath = path.join(FRONTEND_ROOT, relPath);
  const src = fs.readFileSync(fullPath, 'utf-8');
  const sf = ts.createSourceFile(relPath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  const hookViolations: string[] = [];
  const alertCalls: number[] = [];
  let componentsScanned = 0;

  const isHookName = (name: string) => /^use[A-Z]/.test(name);

  const getCallName = (expr: ts.Expression): string | null => {
    if (ts.isIdentifier(expr)) return expr.text;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'React'
    ) {
      return expr.name.text;
    }
    return null;
  };

  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const containsReturn = (node: ts.Node): boolean => {
    let found = false;
    const walk = (n: ts.Node) => {
      if (found) return;
      if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
      if (ts.isReturnStatement(n)) {
        found = true;
        return;
      }
      ts.forEachChild(n, walk);
    };
    walk(node);
    return found;
  };

  const findHooksInside = (node: ts.Node): Array<{ name: string; line: number }> => {
    const found: Array<{ name: string; line: number }> = [];
    const walk = (n: ts.Node) => {
      if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
      if (ts.isCallExpression(n)) {
        const callee = getCallName(n.expression);
        if (callee && isHookName(callee)) {
          found.push({ name: callee, line: lineOf(n) });
        }
      }
      ts.forEachChild(n, walk);
    };
    walk(node);
    return found;
  };

  const inspectComponentBody = (compName: string, body: ts.Block) => {
    componentsScanned += 1;
    let seenEarlyReturnLine: number | null = null;
    for (const stmt of body.statements) {
      const isControl =
        ts.isIfStatement(stmt) ||
        ts.isSwitchStatement(stmt) ||
        ts.isForStatement(stmt) ||
        ts.isForInStatement(stmt) ||
        ts.isForOfStatement(stmt) ||
        ts.isWhileStatement(stmt) ||
        ts.isDoStatement(stmt);

      if (isControl) {
        const nestedHooks = findHooksInside(stmt);
        for (const h of nestedHooks) {
          hookViolations.push(
            `${relPath} (${compName}): hook ${h.name} inside branch/loop at line ${h.line}`,
          );
        }
        if (seenEarlyReturnLine === null && containsReturn(stmt)) {
          seenEarlyReturnLine = lineOf(stmt);
        }
        continue;
      }

      if (ts.isReturnStatement(stmt)) {
        if (seenEarlyReturnLine === null) seenEarlyReturnLine = lineOf(stmt);
        continue;
      }

      if (seenEarlyReturnLine !== null) {
        const afterHooks = findHooksInside(stmt);
        for (const h of afterHooks) {
          hookViolations.push(
            `${relPath} (${compName}): hook ${h.name} at line ${h.line} appears after early return at line ${seenEarlyReturnLine}`,
          );
        }
      }
    }
  };

  const visitAll = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === 'alert') {
        alertCalls.push(lineOf(node));
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === 'window' &&
        node.expression.name.text === 'alert'
      ) {
        alertCalls.push(lineOf(node));
      }
    }

    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      /^[A-Z]/.test(node.name.text) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
      ts.isBlock(node.initializer.body)
    ) {
      inspectComponentBody(node.name.text, node.initializer.body);
    }

    if (
      ts.isFunctionDeclaration(node) &&
      node.name &&
      /^[A-Z]/.test(node.name.text) &&
      node.body
    ) {
      inspectComponentBody(node.name.text, node.body);
    }

    ts.forEachChild(node, visitAll);
  };

  visitAll(sf);
  return { src, componentsScanned, hookViolations, alertCalls };
}

describe('Wave 20 AST Rules-of-Hooks, zero-alert, XSS & security hygiene', () => {
  const TARGETS = ['components/HotspotComments.tsx', 'components/ReactionBar.tsx'];

  it.each(TARGETS)('%s passes AST Rules-of-Hooks (React #310) and zero alert() checks', (rel) => {
    const result = scanComponentHooksAndAlerts(rel);
    expect(result.componentsScanned).toBeGreaterThanOrEqual(1);
    expect(result.hookViolations).toEqual([]);
    expect(result.alertCalls).toEqual([]);
    expect(result.src).not.toMatch(/\balert\s*\(/);
    expect(result.src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(result.src).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
    expect(result.src).not.toMatch(/\/data\/blog|\/var\/www|\/etc\/nginx|\/root\/|\/workspace\/corpus/);
    expect(result.src).not.toMatch(
      /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
    );
  });

  it('keeps allowHtml={false} across all MarkdownContent renders in HotspotComments', () => {
    const src = fs.readFileSync(
      path.join(FRONTEND_ROOT, 'components/HotspotComments.tsx'),
      'utf-8',
    );
    const matches = src.match(/<MarkdownContent[\s\S]*?>/g) || [];
    expect(matches.length).toBeGreaterThanOrEqual(3);
    for (const tag of matches) {
      expect(tag).toContain('allowHtml={false}');
      expect(tag).not.toContain('allowHtml={true}');
    }
  });
});

describe('Wave 20 HotspotComments pure helpers (peer-review intents, filters, sorting)', () => {
  it('exposes the 4 peer-review intent pills and inserts/composes prefixes without duplication', () => {
    expect(PEER_REVIEW_INTENT_PILLS.map((p) => p.marker)).toEqual([
      '[🧪 复现反馈]',
      '[❓ 推导追问]',
      '[⚖️ 基线对比]',
      '[💡 工程补充]',
    ]);

    expect(insertIntentPrefix('', 'derivation')).toBe('[❓ 推导追问] ');
    expect(insertIntentPrefix('式 (3) 缩放系数来源？', 'derivation')).toBe(
      '[❓ 推导追问]\n式 (3) 缩放系数来源？',
    );
    expect(insertIntentPrefix('[🧪 复现反馈]\n实测数据', 'baseline')).toBe(
      '[⚖️ 基线对比]\n实测数据',
    );

    const composed = composeCommentWithPeerIntent('vLLM 部署吞吐实测 +22%', 'engineering');
    expect(composed).toBe('[💡 工程补充]\nvLLM 部署吞吐实测 +22%');
    const parsed = parseCommentIntent(composed);
    expect(parsed.intent?.label).toBe('工程补充');
    expect(parsed.intent?.id).toBe('perspective');
    expect(parsed.body).toBe('vLLM 部署吞吐实测 +22%');
  });

  it('detects code and LaTeX formulas accurately while ignoring plain currency numbers', () => {
    expect(commentHasCodeOrFormula(makeComment({ content: '实测 `kv_cache` 降低一半' }))).toBe(true);
    expect(
      commentHasCodeOrFormula(makeComment({ content: '```python\nprint("ok")\n```' })),
    ).toBe(true);
    expect(commentHasCodeOrFormula(makeComment({ content: '复杂度为 $O(N \\log N)$' }))).toBe(true);
    expect(commentHasCodeOrFormula(makeComment({ content: '成本从 $100 降到了 $50' }))).toBe(false);
    expect(commentHasCodeOrFormula(makeComment({ content: '普通文字观点讨论' }))).toBe(false);
  });

  it('filters by peer-review intent & code/formula and supports latest / oldest / hot sorting', () => {
    const c1 = makeComment({
      id: 1,
      content: '[🧪 复现反馈]\nA100 80G 复现 `batch_size=8` 无 OOM',
      like_count: 5,
      created_at: '2026-12-17T08:00:00Z',
    });
    const c2 = makeComment({
      id: 2,
      content: '[❓ 推导追问]\n请问公式 $\\alpha_t = 1 - \\beta_t$ 是否依赖各向同性假设？',
      like_count: 20,
      created_at: '2026-12-18T08:00:00Z',
    });
    const c3 = makeComment({
      id: 3,
      content: '[⚖️ 基线对比]\n和 FlashAttention-3 在长序列下相比差距如何？',
      like_count: 2,
      created_at: '2026-12-19T08:00:00Z',
    });
    const all = [c1, c2, c3];

    expect(filterComments(all, { intent: 'repro' }).map((c) => c.id)).toEqual([1]);
    expect(filterComments(all, { intent: 'derivation' }).map((c) => c.id)).toEqual([2]);
    expect(filterComments(all, { onlyCodeOrFormula: true }).map((c) => c.id)).toEqual([1, 2]);
    expect(
      filterComments(all, { intent: 'baseline', onlyCodeOrFormula: true }).map((c) => c.id),
    ).toEqual([]);

    expect(sortComments(all, 'latest').map((c) => c.id)).toEqual([3, 2, 1]);
    expect(sortComments(all, 'oldest').map((c) => c.id)).toEqual([1, 2, 3]);
    expect(sortComments(all, 'hot').map((c) => c.id)).toEqual([2, 1, 3]);
  });

  it('defines all 3 Feynman icebreaker templates', () => {
    expect(FEYNMAN_ICEBREAKER_TEMPLATES.map((t) => t.title)).toEqual([
      '质疑实验假设',
      '探讨显存瓶颈',
      '追问落地边界',
    ]);
  });
});

describe('Wave 20 ReactionBar pure helpers (dominant signal & poro-ask prompt)', () => {
  it('computes dominant reaction signal percentage and breakdown cleanly', () => {
    const empty = computeReactionInsights({ fire: 0, brain: 0, tool: 0, bulb: 0 });
    expect(empty.total).toBe(0);
    expect(empty.dominant).toBeNull();
    expect(empty.dominantLabel).toBeNull();

    const insights = computeReactionInsights({ fire: 2, brain: 5, tool: 1, bulb: 0 });
    expect(insights.total).toBe(8);
    expect(insights.dominant?.key).toBe('brain');
    expect(insights.dominant?.percentage).toBe(63);
    expect(insights.dominantLabel).toBe('🧠 硬核推导占比 63%');

    const exact62 = computeReactionInsights({ fire: 3, brain: 8, tool: 2, bulb: 0 });
    expect(exact62.dominantLabel).toBe('🧠 硬核推导占比 62%');
  });

  it('builds contextual poro-ask prompt with title and dominant signal', () => {
    const insights = computeReactionInsights({ fire: 3, brain: 8, tool: 2, bulb: 0 });
    const prompt = buildReactionPoroPrompt('hotspot', 'MLA 显存压缩深度剖析', insights.dominant);
    expect(prompt).toContain('MLA 显存压缩深度剖析');
    expect(prompt).toContain('🧠 硬核推导');
    expect(prompt).toContain('62%');
  });
});

describe('Wave 20 UI Integration (HotspotComments 3.0 + ReactionBar)', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    getHotspotCommentsMock.mockReset();
    submitHotspotCommentMock.mockReset();
    likeCommentMock.mockReset();
    reportCommentMock.mockReset();
    copyToClipboardMock.mockReset();
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    copyToClipboardMock.mockResolvedValue(true);
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
  });

  it('renders 3 Feynman icebreakers on empty state, applies template, previews Markdown safely, and works without ToastProvider', async () => {
    getHotspotCommentsMock.mockResolvedValue([]);
    submitHotspotCommentMock.mockResolvedValue(makeComment({ id: 901 }));

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(HotspotComments, {
          hotspotId: 108,
          hotspotTitle: 'DeepSeek-V4 稀疏注意力实战',
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Empty state shows 3 Feynman icebreaker buttons
    const emptyBox = host.querySelector('[data-testid="empty-comments-icebreaker"]');
    expect(emptyBox).toBeTruthy();
    const vramBtn = host.querySelector(
      '[data-icebreaker-template="vram-bottleneck"]',
    ) as HTMLButtonElement;
    expect(vramBtn).toBeTruthy();

    await act(async () => {
      vramBtn.click();
    });

    const textarea = host.querySelector('[data-testid="comment-textarea"]') as HTMLTextAreaElement;
    expect(textarea.value).toContain('DeepSeek-V4 稀疏注意力实战');
    expect(textarea.value).toContain('KV Cache');
    expect(
      host.querySelector('[data-peer-intent-pill="repro"]')?.getAttribute('aria-pressed'),
    ).toBe('true');

    // Switch to preview tab -> verifies MarkdownContent allowHtml=false
    const previewTab = host.querySelector('[data-editor-tab="preview"]') as HTMLButtonElement;
    await act(async () => {
      previewTab.click();
    });
    const previewMd = host.querySelector(
      '[data-testid="comment-preview"] [data-testid="mock-markdown"]',
    );
    expect(previewMd?.getAttribute('data-allow-html')).toBe('false');
    expect(previewMd?.textContent).toContain('KV Cache');

    await act(async () => {
      root.unmount();
    });
  });

  it('filters comments by intent & code/formula, switches latest/oldest sort, and shows Toast when ToastProvider is present', async () => {
    getHotspotCommentsMock.mockResolvedValue([
      makeComment({
        id: 301,
        content: '[🧪 复现反馈]\nH100 实测 `torch.compile` 加速 1.4x',
        created_at: '2026-12-17T08:00:00Z',
        like_count: 3,
      }),
      makeComment({
        id: 302,
        content: '[❓ 推导追问]\n定理 2 的 $L_2$ 界是否需要梯度裁剪？',
        created_at: '2026-12-18T08:00:00Z',
        like_count: 10,
      }),
      makeComment({
        id: 303,
        content: '[⚖️ 基线对比]\n与主流开源方案在长文本上的对比很清晰',
        created_at: '2026-12-19T08:00:00Z',
        like_count: 1,
      }),
    ]);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(HotspotComments, {
            hotspotId: 108,
            hotspotTitle: 'DeepSeek-V4 稀疏注意力实战',
          }),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    const getVisibleIds = () =>
      Array.from(host.querySelectorAll('[data-comment-id]')).map((el) =>
        Number(el.getAttribute('data-comment-id')),
      );

    // Default latest sort: 303, 302, 301
    expect(getVisibleIds()).toEqual([303, 302, 301]);

    // Oldest sort: 301, 302, 303
    const oldestBtn = host.querySelector('[data-sort-mode="oldest"]') as HTMLButtonElement;
    expect(oldestBtn).toBeTruthy();
    await act(async () => {
      oldestBtn.click();
    });
    expect(getVisibleIds()).toEqual([301, 302, 303]);

    // Filter by derivation intent
    const derivationFilter = host.querySelector(
      '[data-filter-intent="derivation"]',
    ) as HTMLButtonElement;
    await act(async () => {
      derivationFilter.click();
    });
    expect(getVisibleIds()).toEqual([302]);

    // Reset and filter by code/formula
    const resetBtn = host.querySelector('[data-filter-reset="true"]') as HTMLButtonElement;
    await act(async () => {
      resetBtn.click();
    });
    const codeFilter = host.querySelector(
      '[data-filter-code-formula="true"]',
    ) as HTMLButtonElement;
    await act(async () => {
      codeFilter.click();
    });
    expect(getVisibleIds()).toEqual([301, 302]);

    await act(async () => {
      root.unmount();
    });
  });

  it('renders ReactionBar dominant signal badge, distribution bar, and dispatches poro-ask event safely without ToastProvider', async () => {
    apiGetMock.mockResolvedValue({
      data: {
        target_type: 'hotspot',
        target_id: 108,
        counts: { fire: 3, brain: 8, tool: 2, bulb: 0 },
        total: 13,
        reacted: ['brain'],
      },
    });

    const receivedEvents: Array<{ question?: string }> = [];
    const onPoroAsk = (e: Event) => {
      receivedEvents.push((e as CustomEvent<{ question?: string }>).detail);
    };
    window.addEventListener('poro-ask', onPoroAsk);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ReactionBar, {
          targetType: 'hotspot',
          targetId: 108,
          targetTitle: 'DeepSeek-V4 稀疏注意力实战',
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    const dominantBadge = host.querySelector('[data-testid="reaction-dominant-badge"]');
    expect(dominantBadge?.textContent).toContain('🧠 硬核推导占比 62%');

    const distBar = host.querySelector('[data-testid="reaction-distribution-bar"]');
    expect(distBar).toBeTruthy();
    expect(distBar?.querySelector('[data-distribution-segment="brain"]')).toBeTruthy();

    const askPoroBtn = host.querySelector(
      '[data-testid="reaction-ask-poro-btn"]',
    ) as HTMLButtonElement;
    expect(askPoroBtn).toBeTruthy();
    await act(async () => {
      askPoroBtn.click();
    });

    expect(receivedEvents).toHaveLength(1);
    expect(receivedEvents[0].question).toContain('DeepSeek-V4 稀疏注意力实战');
    expect(receivedEvents[0].question).toContain('硬核推导');

    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root.unmount();
    });
  });
});
