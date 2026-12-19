// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import SelectionQuoteToolbar, {
  MAX_GLOSSARY_QUERY_CHARS,
  SELECTION_WORKSPACE_MEMOS_EVENT,
  SELECTION_WORKSPACE_MEMOS_KEY,
  buildSelectionGlossaryUrl,
  formatSelectionMarkdownQuote,
  pinSelectionToWorkspaceMemo,
  resolveSelectionSourceUrl,
} from '../components/SelectionQuoteToolbar';
import { ToastProvider } from '../components/Toast';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function scanHooksAndAlerts(sourcePath: string) {
  const source = fs.readFileSync(sourcePath, 'utf8');
  const sf = ts.createSourceFile(
    path.basename(sourcePath),
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const guardedHooks = new Set([
    'useState',
    'useEffect',
    'useMemo',
    'useCallback',
    'useRef',
    'useContext',
    'useLayoutEffect',
    'useToast',
  ]);
  const hookViolations: string[] = [];
  const alertViolations: string[] = [];

  const getHookName = (expr: ts.Expression): string | null => {
    if (ts.isIdentifier(expr) && guardedHooks.has(expr.text)) return expr.text;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'React' &&
      guardedHooks.has(expr.name.text)
    ) {
      return `React.${expr.name.text}`;
    }
    return null;
  };

  const containsReturn = (node: ts.Node): boolean => {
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

  const findDirectHooks = (node: ts.Node): string[] => {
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

  const checkComponentBody = (compName: string, body: ts.Block) => {
    let earlyReturnLine: number | null = null;
    for (const stmt of body.statements) {
      if (ts.isIfStatement(stmt)) {
        const branchHooks = [...findDirectHooks(stmt.thenStatement)];
        if (stmt.elseStatement) {
          branchHooks.push(...findDirectHooks(stmt.elseStatement));
        }
        if (branchHooks.length > 0) {
          hookViolations.push(`${compName}: conditional hook(s) ${branchHooks.join(', ')}`);
        }
        if (earlyReturnLine === null && containsReturn(stmt)) {
          earlyReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        }
        continue;
      }
      if (ts.isReturnStatement(stmt)) {
        if (earlyReturnLine === null) {
          earlyReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        }
        continue;
      }
      if (earlyReturnLine !== null) {
        const lateHooks = findDirectHooks(stmt);
        if (lateHooks.length > 0) {
          hookViolations.push(
            `${compName}: hook(s) ${lateHooks.join(', ')} after early return @L${earlyReturnLine}`,
          );
        }
      }
    }
  };

  const visitAll = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (
        /^[A-Z]/.test(node.name.text) &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
        ts.isBlock(node.initializer.body)
      ) {
        checkComponentBody(node.name.text, node.initializer.body);
      }
    }
    if (
      ts.isFunctionDeclaration(node) &&
      node.name &&
      /^[A-Z]/.test(node.name.text) &&
      node.body
    ) {
      checkComponentBody(node.name.text, node.body);
    }
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const isBareAlert = ts.isIdentifier(expr) && expr.text === 'alert';
      const isGlobalAlert =
        ts.isPropertyAccessExpression(expr) &&
        expr.name.text === 'alert' &&
        ts.isIdentifier(expr.expression) &&
        ['window', 'globalThis', 'self', 'frames'].includes(expr.expression.text);
      if (isBareAlert || isGlobalAlert) {
        const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
        alertViolations.push(`alert()@L${line}`);
      }
    }
    ts.forEachChild(node, visitAll);
  };

  visitAll(sf);
  return { hookViolations, alertViolations };
}

describe('Wave 19 SelectionQuoteToolbar 2.0 pure helpers', () => {
  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('formats standard academic Markdown blockquote with exact source link', () => {
    const md = formatSelectionMarkdownQuote(
      'FlashAttention-3 通过异步 TMA 与 WGMMA 重叠计算与访存。',
      'GPU 算子优化实战',
      'https://blog.qianxi7988.me/hotspots/1376#kernel-overlap',
    );
    expect(md).toBe(
      '> "FlashAttention-3 通过异步 TMA 与 WGMMA 重叠计算与访存。"\n> — 出自 [GPU 算子优化实战](https://blog.qianxi7988.me/hotspots/1376#kernel-overlap)',
    );

    const multiLine = formatSelectionMarkdownQuote(
      '第一行公式\n第二行推导',
      '论文精读\n附注',
      'https://blog.qianxi7988.me/articles/42',
    );
    expect(multiLine).toBe(
      '> "第一行公式\n> 第二行推导"\n> — 出自 [论文精读 附注](https://blog.qianxi7988.me/articles/42)',
    );
  });

  it('resolves exact source URL preserving or appending #section hash', () => {
    window.history.replaceState({}, '', '/hotspots/88#kv-cache');
    expect(resolveSelectionSourceUrl('https://blog.qianxi7988.me/hotspots/88')).toBe(
      'https://blog.qianxi7988.me/hotspots/88#kv-cache',
    );
    expect(resolveSelectionSourceUrl('https://blog.qianxi7988.me/hotspots/88#explicit')).toBe(
      'https://blog.qianxi7988.me/hotspots/88#explicit',
    );
    expect(resolveSelectionSourceUrl()).toBe(window.location.href);
  });

  it('builds /glossary?q= link for short terms (<= 48 chars) and hides for longer text', () => {
    expect(buildSelectionGlossaryUrl('KV Cache')).toBe('/glossary?q=KV%20Cache');
    expect(buildSelectionGlossaryUrl('  Multi-Head Latent Attention  ')).toBe(
      '/glossary?q=Multi-Head%20Latent%20Attention',
    );

    const exact48 = 'A'.repeat(MAX_GLOSSARY_QUERY_CHARS);
    const over48 = 'A'.repeat(MAX_GLOSSARY_QUERY_CHARS + 1);
    expect(buildSelectionGlossaryUrl(exact48)).toBe(`/glossary?q=${exact48}`);
    expect(buildSelectionGlossaryUrl(over48)).toBeNull();
    expect(buildSelectionGlossaryUrl('   ')).toBeNull();
  });

  it('pins excerpt idempotently to devlog:workspace-memos:v1 and dispatches change event', () => {
    const storage = createMemoryStorage();
    const events: CustomEvent[] = [];
    const listener = (ev: Event) => events.push(ev as CustomEvent);
    window.addEventListener(SELECTION_WORKSPACE_MEMOS_EVENT, listener);

    try {
      const first = pinSelectionToWorkspaceMemo({
        text: 'GRPO 去除了独立 Critic 网络，改用组内相对优势归一化。',
        title: 'DeepSeek-R1 后训练剖析',
        url: 'https://blog.qianxi7988.me/hotspots/999#grpo',
        storage,
      });
      expect(first.status).toBe('added');
      expect(first.healed).toBe(false);
      expect(first.item).not.toBeNull();
      expect(first.item?.tags).toContain('划词摘录');
      expect(first.item?.content).toBe(
        '> "GRPO 去除了独立 Critic 网络，改用组内相对优势归一化。"\n> — 出自 [DeepSeek-R1 后训练剖析](https://blog.qianxi7988.me/hotspots/999#grpo)',
      );
      expect(events).toHaveLength(1);

      const stored = JSON.parse(storage.getItem(SELECTION_WORKSPACE_MEMOS_KEY) || '[]');
      expect(stored).toHaveLength(1);
      expect(stored[0].id).toBe(first.item?.id);
      expect(typeof stored[0].createdAt).toBe('string');
      expect(typeof stored[0].updatedAt).toBe('string');

      // Duplicate pin must be idempotent and not emit another write event
      const second = pinSelectionToWorkspaceMemo({
        text: 'GRPO 去除了独立 Critic 网络，改用组内相对优势归一化。',
        title: 'DeepSeek-R1 后训练剖析',
        url: 'https://blog.qianxi7988.me/hotspots/999#grpo',
        storage,
      });
      expect(second.status).toBe('duplicate');
      expect(second.memos).toHaveLength(1);
      expect(events).toHaveLength(1);
    } finally {
      window.removeEventListener(SELECTION_WORKSPACE_MEMOS_EVENT, listener);
    }
  });

  it('self-heals corrupted JSON, non-array payloads, and malformed entries in devlog:workspace-memos:v1', () => {
    const corruptedStorage = createMemoryStorage({
      [SELECTION_WORKSPACE_MEMOS_KEY]: '{broken-json',
    });
    const r1 = pinSelectionToWorkspaceMemo({
      text: 'RoPE 通过复数旋转编码注入相对位置信息。',
      title: 'Transformer 位置编码',
      url: 'https://blog.qianxi7988.me/articles/12#rope',
      storage: corruptedStorage,
    });
    expect(r1.status).toBe('added');
    expect(r1.healed).toBe(true);
    expect(JSON.parse(corruptedStorage.getItem(SELECTION_WORKSPACE_MEMOS_KEY) || '[]')).toHaveLength(1);

    const nonArrayStorage = createMemoryStorage({
      [SELECTION_WORKSPACE_MEMOS_KEY]: JSON.stringify({ oops: true }),
    });
    const r2 = pinSelectionToWorkspaceMemo({
      text: 'PagedAttention 借鉴操作系统虚拟内存分页管理 KV Cache。',
      title: 'vLLM 推理引擎',
      url: 'https://blog.qianxi7988.me/articles/15#paged',
      storage: nonArrayStorage,
    });
    expect(r2.status).toBe('added');
    expect(r2.healed).toBe(true);
    expect(JSON.parse(nonArrayStorage.getItem(SELECTION_WORKSPACE_MEMOS_KEY) || '[]')).toHaveLength(1);

    const mixedStorage = createMemoryStorage({
      [SELECTION_WORKSPACE_MEMOS_KEY]: JSON.stringify([
        null,
        { id: '', content: 'missing id' },
        { id: 'memo_ok', content: 'valid existing memo', tags: ['旧笔记'], createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z' },
      ]),
    });
    const r3 = pinSelectionToWorkspaceMemo({
      text: 'Speculative Decoding 保证输出分布数学无损。',
      title: '投机采样解析',
      url: 'https://blog.qianxi7988.me/articles/18#spec',
      storage: mixedStorage,
    });
    expect(r3.status).toBe('added');
    expect(r3.healed).toBe(true);
    expect(r3.memos).toHaveLength(2);
    expect(r3.memos.some((m) => m.id === 'memo_ok')).toBe(true);
  });

  it('handles empty text and storage errors cleanly without throwing', () => {
    const emptyRes = pinSelectionToWorkspaceMemo({
      text: '   ',
      title: 't',
      url: 'https://blog.qianxi7988.me/articles/1',
      storage: createMemoryStorage(),
    });
    expect(emptyRes.status).toBe('invalid');

    const failingStorage: Storage = {
      ...createMemoryStorage(),
      setItem() {
        throw new Error('QuotaExceededError');
      },
    };
    const failRes = pinSelectionToWorkspaceMemo({
      text: '有效摘录文本超过八个字符',
      title: 't',
      url: 'https://blog.qianxi7988.me/articles/1',
      storage: failingStorage,
    });
    expect(failRes.status).toBe('error');
  });
});

describe('Wave 19 SelectionQuoteToolbar component interactions & AST guards', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    window.history.replaceState({}, '', '/hotspots/1376#attention-sink');
    Object.defineProperty(window, 'innerWidth', { value: 1280, configurable: true });
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.history.replaceState({}, '', '/');
  });

  function mountWithSelection(selectedText: string, onQuote = vi.fn()) {
    const containerRef = React.createRef<HTMLElement | null>();
    act(() => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            'div',
            null,
            React.createElement(
              'article',
              { ref: containerRef as React.RefObject<HTMLElement> },
              React.createElement('p', null, selectedText),
            ),
            React.createElement(SelectionQuoteToolbar, {
              containerRef,
              title: 'Wave 19 精读文章',
              url: 'https://blog.qianxi7988.me/hotspots/1376',
              onQuoteToComment: onQuote,
            }),
          ),
        ),
      );
    });

    const textNode = host.querySelector('article p')?.firstChild;
    expect(textNode).toBeTruthy();

    const mockRange = {
      getBoundingClientRect: () => ({
        left: 20,
        top: 120,
        right: 220,
        bottom: 144,
        width: 200,
        height: 24,
        x: 20,
        y: 120,
        toJSON: () => ({}),
      }),
    };
    const mockSelection = {
      isCollapsed: false,
      rangeCount: 1,
      anchorNode: textNode,
      focusNode: textNode,
      toString: () => selectedText,
      getRangeAt: () => mockRange,
      removeAllRanges: vi.fn(),
    };
    vi.spyOn(window, 'getSelection').mockReturnValue(mockSelection as unknown as Selection);

    act(() => {
      document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      vi.advanceTimersByTime(60);
    });

    return { onQuote, mockSelection };
  }

  it('shows glossary lookup link for short terms (<= 48 chars) and wires pin, copy, quote, and AI actions', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const poroEvents: CustomEvent[] = [];
    const onPoro = (ev: Event) => poroEvents.push(ev as CustomEvent);
    window.addEventListener('poro-ask', onPoro);

    const memoEvents: CustomEvent[] = [];
    const onMemo = (ev: Event) => memoEvents.push(ev as CustomEvent);
    window.addEventListener(SELECTION_WORKSPACE_MEMOS_EVENT, onMemo);

    try {
      const term = 'FlashAttention-3';
      const { onQuote } = mountWithSelection(term);

      const toolbar = host.querySelector('[role="toolbar"]');
      expect(toolbar).not.toBeNull();

      const glossaryLink = toolbar?.querySelector('a[data-action="glossary-lookup"]') as HTMLAnchorElement | null;
      expect(glossaryLink).not.toBeNull();
      expect(glossaryLink?.getAttribute('href')).toBe('/glossary?q=FlashAttention-3');
      expect(glossaryLink?.getAttribute('target')).toBe('_blank');

      // Pin to workspace memo with #section hash preserved
      const pinBtn = toolbar?.querySelector('button[data-action="pin-workspace"]') as HTMLButtonElement | null;
      expect(pinBtn).not.toBeNull();
      act(() => {
        pinBtn?.click();
      });

      const saved = JSON.parse(localStorage.getItem(SELECTION_WORKSPACE_MEMOS_KEY) || '[]');
      expect(saved).toHaveLength(1);
      expect(saved[0].content).toBe(
        '> "FlashAttention-3"\n> — 出自 [Wave 19 精读文章](https://blog.qianxi7988.me/hotspots/1376#attention-sink)',
      );
      expect(memoEvents).toHaveLength(1);

      // Re-open and copy Markdown citation
      mountWithSelection(term);
      const copyBtn = host.querySelector('button[data-action="copy-markdown"]') as HTMLButtonElement | null;
      expect(copyBtn).not.toBeNull();
      await act(async () => {
        copyBtn?.click();
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledWith(
        '> "FlashAttention-3"\n> — 出自 [Wave 19 精读文章](https://blog.qianxi7988.me/hotspots/1376#attention-sink)',
      );

      // Existing zero-regression buttons: 引用探讨 & 追问 AI
      mountWithSelection(term, onQuote);
      const quoteBtn = Array.from(host.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('引用探讨'),
      );
      expect(quoteBtn).toBeTruthy();
      act(() => {
        quoteBtn?.click();
      });
      expect(onQuote).toHaveBeenCalledWith(term);

      mountWithSelection(term);
      const aiBtn = Array.from(host.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('追问 AI'),
      );
      expect(aiBtn).toBeTruthy();
      act(() => {
        aiBtn?.click();
      });
      expect(poroEvents).toHaveLength(1);
      expect(poroEvents[0].detail.question).toContain(term);
    } finally {
      window.removeEventListener('poro-ask', onPoro);
      window.removeEventListener(SELECTION_WORKSPACE_MEMOS_EVENT, onMemo);
    }
  });

  it('automatically hides glossary lookup link for passages longer than 48 characters', () => {
    const longPassage =
      '这一段技术分析的长度明显超过四十八个字符，用来验证工具条在长段落划选场景下会自动隐藏词典直查入口。';
    expect(longPassage.length).toBeGreaterThan(MAX_GLOSSARY_QUERY_CHARS);

    mountWithSelection(longPassage);

    const toolbar = host.querySelector('[role="toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar?.querySelector('a[data-action="glossary-lookup"]')).toBeNull();
    expect(toolbar?.querySelector('button[data-action="pin-workspace"]')).not.toBeNull();
    expect(toolbar?.querySelector('button[data-action="copy-markdown"]')).not.toBeNull();
  });

  it('passes AST Rules-of-Hooks and zero native alert() guards on SelectionQuoteToolbar.tsx', () => {
    const target = path.resolve(__dirname, '..', 'components', 'SelectionQuoteToolbar.tsx');
    const { hookViolations, alertViolations } = scanHooksAndAlerts(target);
    expect(hookViolations).toEqual([]);
    expect(alertViolations).toEqual([]);
  });
});
