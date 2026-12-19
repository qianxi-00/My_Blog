import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompareMatrixItem } from '../utils/comparePresets';
import type { FlashcardItem } from '../utils/srsScheduler';

const mockCopyToClipboard = vi.fn<(_text: string) => Promise<boolean>>(() =>
  Promise.resolve(true),
);
const mockApiGet = vi.fn();

vi.mock('../utils/helpers', async () => {
  const actual = await vi.importActual<typeof import('../utils/helpers')>('../utils/helpers');
  return {
    ...actual,
    copyToClipboard: (text: string) => mockCopyToClipboard(text),
  };
});

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => mockApiGet(...args),
  },
}));

import { ToastProvider } from '../components/Toast';
import KnowledgeDeck from '../pages/KnowledgeDeck';
import TechCompare from '../pages/TechCompare';

const SAMPLE_MATRIX_ITEMS: CompareMatrixItem[] = [
  {
    uid: 'a:101',
    kind: 'article',
    id: 101,
    title: 'MLA_v2 低秩压缩实测',
    url: '/articles/101',
    category: 'AI基础设施',
    tags: ['MLA', 'KV_Cache'],
    summary: '压降 KV-Cache 显存占用。',
    key_conclusions: ['节省 93% KV-Cache 显存'],
    signals: {
      has_math: true,
      formula_count: 4,
      code_block_count: 1,
      code_languages: { python: 1 },
      mermaid_count: 1,
      table_count: 2,
      image_count: 1,
      heading_count: 4,
      outline_headings: ['低秩投影'],
    },
    metrics: {
      char_count: 5200,
      read_time_minutes: 10,
      info_density_score: 90,
      evidence_elements: 10,
      review_score: 92,
    },
    radar: { depth: 90, math: 84, code: 72, visual: 78, evidence: 85 },
    references: [],
  },
  {
    uid: 'h:202',
    kind: 'hotspot',
    id: 202,
    title: 'FlashAttention-3 异步流水线',
    url: '/hotspots/202',
    category: 'AI基础设施',
    tags: ['FlashAttention', 'CUDA'],
    summary: '充分利用 Hopper 异步指令。',
    key_conclusions: ['H100 算力利用率显著提升'],
    signals: {
      has_math: true,
      formula_count: 3,
      code_block_count: 1,
      code_languages: { cuda: 1 },
      mermaid_count: 1,
      table_count: 2,
      image_count: 1,
      heading_count: 4,
      outline_headings: ['Warp 特化'],
    },
    metrics: {
      char_count: 4900,
      read_time_minutes: 9,
      info_density_score: 86,
      evidence_elements: 9,
      review_score: 91,
    },
    radar: { depth: 86, math: 76, code: 70, visual: 80, evidence: 82 },
    references: [],
  },
];

const SAMPLE_CARDS: FlashcardItem[] = [
  {
    id: 'w15-c1',
    deck_track: 'llm-arch-inference',
    deck_track_label: '大模型推理',
    question: '为什么 GQA 能兼顾显存与效果？',
    answer: '多组 KV 头折中了 MHA 的容量与 MQA 的压缩率。',
    key_insight: '按组共享键值头大幅压缩长文本 KV Cache。',
    source_type: 'curriculum',
    source_id: null,
    source_title: '推理优化专栏',
    source_url: '/hotspots/1',
    tags: ['GQA', 'Attention'],
    difficulty: 'intermediate',
  },
  {
    id: 'w15-c2',
    deck_track: 'rl-post-training',
    deck_track_label: 'RL 后训练',
    question: 'GRPO 为何可以省去 Critic 网络？',
    answer: '使用同组采样奖励的归一化相对值作为基线。',
    key_insight: '组内均值与标准差取代了独立价值网络。',
    source_type: 'curriculum',
    source_id: null,
    source_title: 'RL 后训练专栏',
    source_url: '/hotspots/2',
    tags: ['GRPO', 'RL'],
    difficulty: 'intermediate',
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
  'usePageMeta',
]);

function checkFileAstIntegrity(relPath: string): { hookViolations: string[]; alertCalls: string[] } {
  const fullPath = path.join(FRONTEND_ROOT, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const sf = ts.createSourceFile(relPath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hookViolations: string[] = [];
  const alertCalls: string[] = [];

  const getHookName = (expr: ts.Expression): string | null => {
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
  };

  const containsReturn = (node: ts.Node): boolean => {
    let found = false;
    const visit = (cur: ts.Node) => {
      if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isReturnStatement(cur)) {
        found = true;
        return;
      }
      ts.forEachChild(cur, visit);
    };
    visit(node);
    return found;
  };

  const visitHooksInBlock = (stmts: readonly ts.Statement[], fnName: string) => {
    let sawEarlyReturn = false;
    for (const stmt of stmts) {
      const scanDirect = (cur: ts.Node, conditional: boolean) => {
        if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        if (ts.isCallExpression(cur)) {
          const h = getHookName(cur.expression);
          if (h) {
            if (conditional) {
              hookViolations.push(`${relPath}:${fnName} conditional hook ${h}`);
            } else if (sawEarlyReturn) {
              hookViolations.push(`${relPath}:${fnName} hook ${h} after early return`);
            }
          }
        }
        if (
          ts.isIfStatement(cur) ||
          ts.isForStatement(cur) ||
          ts.isForInStatement(cur) ||
          ts.isForOfStatement(cur) ||
          ts.isWhileStatement(cur) ||
          ts.isSwitchStatement(cur)
        ) {
          ts.forEachChild(cur, (child) => scanDirect(child, true));
          return;
        }
        ts.forEachChild(cur, (child) => scanDirect(child, conditional));
      };
      scanDirect(stmt, false);
      if (containsReturn(stmt)) {
        sawEarlyReturn = true;
      }
    }
  };

  const walk = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const isBareAlert = ts.isIdentifier(expr) && expr.text === 'alert';
      const isWindowAlert =
        ts.isPropertyAccessExpression(expr) &&
        expr.name.text === 'alert' &&
        ts.isIdentifier(expr.expression) &&
        ['window', 'globalThis', 'self', 'frames'].includes(expr.expression.text);
      if (isBareAlert || isWindowAlert) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        alertCalls.push(`${relPath}:${line}`);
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
      visitHooksInBlock(node.initializer.body.statements, node.name.text);
    }

    if (
      ts.isFunctionDeclaration(node) &&
      node.name &&
      /^[A-Z]/.test(node.name.text) &&
      node.body
    ) {
      visitHooksInBlock(node.body.statements, node.name.text);
    }

    ts.forEachChild(node, walk);
  };

  walk(sf);
  return { hookViolations, alertCalls };
}

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('Wave 15 header layout anti-squeeze fixes', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    mockCopyToClipboard.mockReset();
    mockCopyToClipboard.mockResolvedValue(true);
    mockApiGet.mockReset();
    mockApiGet.mockImplementation((url: string) => {
      if (url.includes('/compare/catalog')) {
        return Promise.resolve({
          data: {
            items: [],
            counts: { total: 0, article: 0, curriculum: 0, hotspot: 0 },
          },
        });
      }
      if (url.includes('/compare/matrix')) {
        return Promise.resolve({
          data: {
            items: SAMPLE_MATRIX_ITEMS,
            missing_ids: [],
            comparison: {
              shared_tags: [],
              unique_tags_by_uid: {
                'a:101': ['MLA', 'KV_Cache'],
                'h:202': ['FlashAttention', 'CUDA'],
              },
              all_tags: ['MLA', 'KV_Cache', 'FlashAttention', 'CUDA'],
              radar_scores_by_uid: {},
            },
            generated_at: '2026-12-19T18:00:00Z',
          },
        });
      }
      if (url.includes('/deck/cards')) {
        return Promise.resolve({
          data: {
            cards: SAMPLE_CARDS,
            tracks: [],
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('stacks /compare preset header title above wrapped action buttons with zero squeezing', async () => {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/compare?preset=optimizers'] },
          React.createElement(ToastProvider, null, React.createElement(TechCompare)),
        ),
      );
    });

    const heading = container.querySelector('h2');
    expect(heading?.textContent).toContain('大模型优化器对决');
    expect(heading?.className).toContain('min-w-0');
    expect(heading?.className).toContain('break-words');

    const titleWrap = heading?.parentElement;
    const headerContainer = titleWrap?.parentElement;
    expect(headerContainer?.className).toContain('flex-col');
    expect(headerContainer?.className).not.toContain('lg:flex-row');

    const latexBtn = container.querySelector<HTMLButtonElement>('[data-compare-action="copy-latex"]');
    const downloadMdBtn = container.querySelector<HTMLButtonElement>('[data-compare-action="download-md"]');
    const pinBtn = container.querySelector<HTMLButtonElement>('[data-compare-action="pin-workspace"]');
    const poroBtn = container.querySelector<HTMLButtonElement>('[data-poro-verdict="1"]');
    expect(latexBtn).toBeTruthy();
    expect(downloadMdBtn).toBeTruthy();
    expect(pinBtn).toBeTruthy();
    expect(poroBtn).toBeTruthy();

    const buttonBar = latexBtn?.parentElement;
    expect(buttonBar?.className).toContain('flex-wrap');
    expect(buttonBar?.className).toContain('w-full');
    expect(buttonBar?.className).not.toContain('shrink-0');

    await act(async () => {
      latexBtn!.click();
    });
    expect(mockCopyToClipboard).toHaveBeenCalledTimes(1);
    expect(mockCopyToClipboard.mock.calls[0][0]).toContain('\\toprule');
  });

  it('stacks /compare free-PK selector and matrix export toolbar cleanly', async () => {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/compare?ids=a:101,h:202'] },
          React.createElement(ToastProvider, null, React.createElement(TechCompare)),
        ),
      );
    });

    const pkHeading = Array.from(container.querySelectorAll('h2')).find((el) =>
      el.textContent?.includes('站内文章自由 PK 选台'),
    );
    expect(pkHeading).toBeTruthy();
    expect(pkHeading?.parentElement?.parentElement?.className).toContain('flex-col');

    const latexBtn = container.querySelector<HTMLButtonElement>('[data-compare-action="copy-latex"]');
    expect(latexBtn).toBeTruthy();
    const toolbarRow = latexBtn?.parentElement;
    const toolbarOuter = toolbarRow?.parentElement;
    expect(toolbarOuter?.className).toContain('flex-col');
    expect(toolbarRow?.className).toContain('flex-wrap');
    expect(toolbarRow?.className).toContain('w-full');

    await act(async () => {
      latexBtn!.click();
    });
    expect(mockCopyToClipboard).toHaveBeenCalledTimes(1);
  });

  it('separates /deck 3-mode tab bar onto its own full-width row below the Hero title', async () => {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/deck?mode=exam'] },
          React.createElement(ToastProvider, null, React.createElement(KnowledgeDeck)),
        ),
      );
    });

    const h1 = container.querySelector('h1');
    expect(h1?.textContent).toContain('AI 知识闪卡与主动回忆训练营');
    expect(h1?.className).toContain('min-w-0');
    expect(h1?.className).toContain('break-words');

    const heroTitleCol = h1?.parentElement;
    expect(heroTitleCol?.className).toContain('flex-1');
    const heroTopRow = heroTitleCol?.parentElement;

    const tablist = container.querySelector('[role="tablist"][aria-label="学习与考核模式切换"]');
    expect(tablist).toBeTruthy();
    expect(tablist?.className).toContain('flex-wrap');
    expect(tablist?.className).toContain('max-w-full');
    // Crucial: tab bar must NOT be inside the same flex row as the H1 title
    expect(heroTopRow?.contains(tablist!)).toBe(false);

    // Lightweight action buttons stay in the hero top-right with responsive shrink
    const createBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('新建闪卡'),
    );
    expect(createBtn).toBeTruthy();
    expect(heroTopRow?.contains(createBtn!)).toBe(true);
    expect(createBtn?.parentElement?.className).toContain('flex-wrap');
    expect(createBtn?.parentElement?.className).toContain('lg:shrink-0');

    // All 3 mode tabs remain interactive
    const studyTab = container.querySelector<HTMLButtonElement>('[data-testid="study-mode-toggle"]');
    const quizTab = container.querySelector<HTMLButtonElement>('[data-testid="quiz-mode-toggle"]');
    const examTab = container.querySelector<HTMLButtonElement>('[data-testid="exam-mode-toggle"]');
    expect(examTab?.getAttribute('aria-selected')).toBe('true');

    await act(async () => {
      studyTab!.click();
    });
    expect(studyTab?.getAttribute('aria-selected')).toBe('true');

    await act(async () => {
      quizTab!.click();
    });
    expect(quizTab?.getAttribute('aria-selected')).toBe('true');

    await act(async () => {
      examTab!.click();
    });
    expect(examTab?.getAttribute('aria-selected')).toBe('true');
  });

  it('passes AST Rules-of-Hooks and zero native alert() checks on both modified pages', () => {
    for (const file of ['pages/TechCompare.tsx', 'pages/KnowledgeDeck.tsx']) {
      const result = checkFileAstIntegrity(file);
      expect(result.hookViolations).toEqual([]);
      expect(result.alertCalls).toEqual([]);
    }
  });
});
