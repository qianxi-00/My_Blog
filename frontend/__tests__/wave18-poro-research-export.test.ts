import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import DesktopPet, {
  buildPoroExportFilename,
  compilePoroSessionMarkdown,
} from '../components/DesktopPet';
import {
  PORO_WORKSPACE_MEMOS_EVENT,
  PORO_WORKSPACE_MEMOS_KEY,
  PetChatBubble,
  findPrecedingUserPrompt,
  formatPoroWorkspaceMemoContent,
  pinPoroAnswerToWorkspaceMemo,
} from '../components/pet/PetChatBubble';
import {
  PetHistoryPopover,
  SearchableChatSessionItem,
  filterHistorySessions,
} from '../components/pet/PetHistoryPopover';
import { PET_THEMES, PetChatMessage } from '../components/pet/petConfig';
import { ToastProvider } from '../components/Toast';
import { readWorkspaceMemos } from '../utils/workspaceAggregator';

const mockCreateChatSession = vi.fn().mockResolvedValue({
  id: 'sess-wave18',
  title: 'Wave 18 Research Memo',
  created_at: '2026-12-19T10:00:00Z',
});
const mockStreamAgenticChat = vi.fn().mockImplementation(
  async (_sid: string, _msg: string, onEvent: (ev: any) => void) => {
    onEvent({ type: 'reasoning', content: '先检索站内 MLA 与 KV Cache 相关剖析文章' });
    onEvent({
      type: 'text',
      content: 'MLA 通过低秩键值联合压缩显著降低显存，推荐参考 [DeepSeek MLA 剖析](/hotspots/1059)。',
    });
    onEvent({ type: 'done' });
  },
);

vi.mock('../api/chat', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/chat')>();
  return {
    ...actual,
    createChatSession: (...args: unknown[]) => mockCreateChatSession(...args),
    streamAgenticChat: (...args: unknown[]) => mockStreamAgenticChat(...args),
    getChatHistory: vi.fn().mockRejectedValue(new Error('no session')),
    getMyChatSessions: vi.fn().mockResolvedValue([]),
  };
});

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    isAuthenticated: false,
    user: null,
    loading: false,
  }),
}));

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
});

describe('Wave 18 Poro Research Markdown Compiler', () => {
  const sampleMessages: PetChatMessage[] = [
    {
      id: '1',
      role: 'assistant',
      content: '嗨！我是咕嘎～ 有什么可以帮你的吗？',
      timestamp: new Date('2026-12-19T09:59:00Z'),
    },
    {
      id: 'u-1',
      role: 'user',
      content: 'MLA 相比 GQA 在 KV Cache 显存上省了多少？',
      timestamp: new Date('2026-12-19T10:00:00Z'),
      attachments: [
        {
          id: 'att-1',
          kind: 'image',
          filename: 'kv-cache-chart.png',
          parse_status: 'ready',
        },
      ],
    },
    {
      id: 'a-1',
      role: 'assistant',
      content:
        '核心收益来自低秩潜变量投影。\r\n\r\n推荐延伸阅读 [MLA 架构精读](/hotspots/1059) 与 [推理算力手册](https://blog.qianxi7988.me/articles/42)。',
      thinking: '先核对 d_c=512 与多头注意力的压缩比，再补充站内引用。',
      webResults: [
        {
          title: 'DeepSeek-V2 Paper',
          url: 'https://arxiv.org/abs/2405.04434',
        },
      ],
      timestamp: new Date('2026-12-19T10:00:12Z'),
    },
  ];

  it('compiles multi-turn Poro Q&A into Obsidian-ready Markdown with frontmatter, collapsible thinking, timestamps & deduplicated citations', () => {
    const exportedAt = new Date('2026-12-19T10:05:00.000Z');
    const md = compilePoroSessionMarkdown({
      messages: sampleMessages,
      sessionTitle: 'MLA KV Cache 研究纪要',
      sourcePath: '/hotspots/1059',
      sourceTitle: 'DeepSeek MLA 剖析 · DevLog',
      includeThinking: true,
      exportedAt,
    });

    // YAML Frontmatter
    expect(md).toContain('---');
    expect(md).toContain('title: "MLA KV Cache 研究纪要"');
    expect(md).toContain('source: "/hotspots/1059"');
    expect(md).toContain('exported_at: "2026-12-19T10:05:00.000Z"');
    expect(md).toContain('turns: 1');

    // Skips synthetic default greeting id='1' when user turns exist
    expect(md).not.toContain('嗨！我是咕嘎～');

    // Includes Q/A sections, attachment label, collapsible thinking chain & citations
    expect(md).toContain('## Q1 · 提问 · ');
    expect(md).toContain('📎 附件：kv-cache-chart.png');
    expect(md).toContain('## A1 · 小魄罗解答 · ');
    expect(md).toContain('<details>\n<summary>🧠 思考链路（点击展开）</summary>');
    expect(md).toContain('先核对 d_c=512 与多头注意力的压缩比');
    expect(md).toContain('## 🔗 本次对话引用汇总');
    expect(md).toContain('[MLA 架构精读](/hotspots/1059)（热点）');
    expect(md).toContain('[推理算力手册](/articles/42)（文章）');
    expect(md).toContain('[DeepSeek-V2 Paper](https://arxiv.org/abs/2405.04434)（外链）');
  });

  it('omits thinking <details> block when includeThinking is false', () => {
    const md = compilePoroSessionMarkdown({
      messages: sampleMessages,
      includeThinking: false,
    });
    expect(md).not.toContain('<details>');
    expect(md).not.toContain('先核对 d_c=512');
    expect(md).toContain('核心收益来自低秩潜变量投影');
  });

  it('sanitizes unsafe characters in exported .md filenames', () => {
    const filename = buildPoroExportFilename(
      'FlashAttention: v4 / 显存?*剖析 · DevLog',
      new Date(2026, 11, 19),
    );
    expect(filename).toBe('poro-memo-FlashAttention-v4-显存剖析-2026-12-19.md');
    expect(filename).not.toMatch(/[\\/:*?"<>|]/);
    expect(buildPoroExportFilename('', new Date(2026, 11, 19))).toBe('poro-memo-2026-12-19.md');
  });
});

describe('Wave 18 Pin Poro Answer to /workspace Memos (Idempotent & Corrupt-JSON Safe)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('writes schema-compatible pinned memo to devlog:workspace-memos:v1, dispatches event, and deduplicates repeat pins', () => {
    const events: unknown[] = [];
    const onChanged = (e: Event) => {
      events.push((e as CustomEvent).detail);
    };
    window.addEventListener(PORO_WORKSPACE_MEMOS_EVENT, onChanged);

    const first = pinPoroAnswerToWorkspaceMemo({
      question: 'SAG2 如何实现零向量多跳检索？',
      answer: '通过 FTS5 召回种子段落后沿超图实体桥接二跳扩展 #SAG2 #检索',
      sourcePath: '/hotspots/1059',
      sourceTitle: 'Agentic-SAG2 超图架构 · DevLog',
    });

    expect(first.status).toBe('added');
    expect(first.item?.pinned).toBe(true);
    expect(first.item?.content).toContain('**提问**：SAG2 如何实现零向量多跳检索？');
    expect(first.item?.content).toContain('来源：[Agentic-SAG2 超图架构](/hotspots/1059)');
    expect(first.item?.tags).toEqual(expect.arrayContaining(['小魄罗', 'SAG2', '检索']));
    expect(events).toHaveLength(1);

    // Readable seamlessly by workspaceAggregator's readWorkspaceMemos()
    const aggregatedMemos = readWorkspaceMemos();
    expect(aggregatedMemos).toHaveLength(1);
    expect(aggregatedMemos[0].id).toBe(first.item?.id);
    expect(aggregatedMemos[0].pinned).toBe(true);

    // Second identical call is strictly idempotent (no duplicate entry)
    const second = pinPoroAnswerToWorkspaceMemo({
      question: 'SAG2 如何实现零向量多跳检索？',
      answer: '通过 FTS5 召回种子段落后沿超图实体桥接二跳扩展 #SAG2 #检索',
      sourcePath: '/hotspots/1059',
      sourceTitle: 'Agentic-SAG2 超图架构 · DevLog',
    });
    expect(second.status).toBe('duplicate');
    expect(readWorkspaceMemos()).toHaveLength(1);
    expect(events).toHaveLength(1);

    window.removeEventListener(PORO_WORKSPACE_MEMOS_EVENT, onChanged);
  });

  it('recovers gracefully from corrupted JSON, non-array payloads, and malformed entries', () => {
    window.localStorage.setItem(PORO_WORKSPACE_MEMOS_KEY, '{not-valid-json[[[');
    const res1 = pinPoroAnswerToWorkspaceMemo({
      question: '什么是 Muon 优化器？',
      answer: '基于 Newton-Schulz 正交化的矩阵动量优化器。',
      sourcePath: '/lab',
    });
    expect(res1.status).toBe('added');
    expect(readWorkspaceMemos()).toHaveLength(1);

    // Non-array JSON value
    window.localStorage.setItem(PORO_WORKSPACE_MEMOS_KEY, JSON.stringify({ broken: true }));
    const res2 = pinPoroAnswerToWorkspaceMemo({
      question: 'GRPO 为什么去掉 Critic？',
      answer: '改用组内相对奖励均值与标准差计算优势。',
    });
    expect(res2.status).toBe('added');
    expect(readWorkspaceMemos()).toHaveLength(1);

    // Array containing invalid/partial records mixed with one valid record
    window.localStorage.setItem(
      PORO_WORKSPACE_MEMOS_KEY,
      JSON.stringify([
        null,
        { id: '', content: 'empty id' },
        { id: 'memo_valid_1', content: '已有合法笔记', tags: ['旧笔记'], createdAt: '2026-12-18T00:00:00Z', updatedAt: '2026-12-18T00:00:00Z' },
      ]),
    );
    const res3 = pinPoroAnswerToWorkspaceMemo({
      question: 'FlashAttention-4 亮点？',
      answer: '针对 Blackwell 异步流水线重排 TMEM 与 softmax。',
    });
    expect(res3.status).toBe('added');
    expect(readWorkspaceMemos()).toHaveLength(2);

    // Empty answer rejected cleanly
    const invalid = pinPoroAnswerToWorkspaceMemo({ answer: '   \n  ' });
    expect(invalid.status).toBe('invalid');
  });

  it('finds preceding user prompt and enforces 4000-char limit preserving source footer', () => {
    const msgs: PetChatMessage[] = [
      { id: 'u1', role: 'user', content: '第一个问题', timestamp: new Date() },
      { id: 'a1', role: 'assistant', content: '第一个回答', timestamp: new Date() },
      { id: 'u2', role: 'user', content: '第二个问题', timestamp: new Date() },
      { id: 'a2', role: 'assistant', content: '第二个回答', timestamp: new Date() },
    ];
    expect(findPrecedingUserPrompt(msgs, 'a2')).toBe('第二个问题');
    expect(findPrecedingUserPrompt(msgs, 'a1')).toBe('第一个问题');

    const longMemo = formatPoroWorkspaceMemoContent({
      question: '超长回答截断验证',
      answer: 'A'.repeat(5000),
      sourcePath: '/articles/99',
      sourceTitle: '超长测试文 · DevLog',
    });
    expect(longMemo.length).toBeLessThanOrEqual(4000);
    expect(longMemo).toContain('来源：[超长测试文](/articles/99)');
  });
});

describe('Wave 18 PetChatBubble Pin UI & DesktopPet Export Integration', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    mockCreateChatSession.mockReset().mockResolvedValue({
      id: 'sess-wave18',
      title: 'Wave 18 Research Memo',
      created_at: '2026-12-19T10:00:00Z',
    });
    mockStreamAgenticChat.mockReset().mockImplementation(
      async (_sid: string, _msg: string, onEvent: (ev: any) => void) => {
        onEvent({ type: 'reasoning', content: '先检索站内 MLA 与 KV Cache 相关剖析文章' });
        onEvent({
          type: 'text',
          content: 'MLA 通过低秩键值联合压缩显著降低显存，推荐参考 [DeepSeek MLA 剖析](/hotspots/1059)。',
        });
        onEvent({ type: 'done' });
      },
    );
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
    vi.restoreAllMocks();
  });

  it('pins single AI answer to /workspace from PetChatBubble next to Copy Markdown button with checkmark & toast', async () => {
    const onToast = vi.fn();
    const userMsg: PetChatMessage = {
      id: 'u-18',
      role: 'user',
      content: '解释 DeepSeek MLA 压缩比',
      timestamp: new Date(),
    };
    const aiMsg: PetChatMessage = {
      id: 'a-18',
      role: 'assistant',
      content: 'MLA 将 KV 联合映射到 512 维潜空间，大幅节省显存。',
      timestamp: new Date(),
      streaming: false,
    };

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/hotspots/1059'] },
          React.createElement(PetChatBubble, {
            msg: aiMsg,
            theme: PET_THEMES.minimal,
            avatarSrc: '/images/codex-pets/guga/poster.webp',
            currentVariantSrc: '/images/codex-pets/guga/poster.webp',
            failedImages: { current: new Set<string>() },
            onAvatarError: () => {},
            messages: [userMsg, aiMsg],
            sourcePath: '/hotspots/1059',
            sourceTitle: 'MLA 深度拆解 · DevLog',
            onToast,
          }),
        ),
      );
    });

    const copyBtn = container.querySelector('[data-testid="pet-copy-markdown-btn"]');
    const pinBtn = container.querySelector('[data-testid="pet-pin-workspace-btn"]') as HTMLButtonElement;
    expect(copyBtn).not.toBeNull();
    expect(pinBtn).not.toBeNull();
    expect(pinBtn.textContent).toContain('存入工作台');

    await act(async () => {
      pinBtn.click();
    });

    expect(pinBtn.textContent).toContain('已存入工作台');
    expect(onToast).toHaveBeenCalledWith('已钉入 /workspace 研究备忘', 'success');
    const saved = readWorkspaceMemos();
    expect(saved).toHaveLength(1);
    expect(saved[0].content).toContain('解释 DeepSeek MLA 压缩比');
    expect(saved[0].content).toContain('/hotspots/1059');

    // Second click stays idempotent
    await act(async () => {
      pinBtn.click();
    });
    expect(readWorkspaceMemos()).toHaveLength(1);
    expect(onToast).toHaveBeenCalledWith('该条回答已在 /workspace 研究备忘中', 'info');
  });

  it('exports full DesktopPet session to .md file and supports Shift+click copy without breaking poro-ask', async () => {
    document.title = 'MLA 深度拆解 · DevLog';
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const createObjectURL = vi.fn(() => 'blob:wave18-memo');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/hotspots/1059'] },
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/hotspots/:id',
                element: React.createElement(DesktopPet),
              }),
            ),
          ),
        ),
      );
    });

    // Trigger existing poro-ask custom event (regression check)
    await act(async () => {
      window.dispatchEvent(
        new CustomEvent('poro-ask', {
          detail: { question: '请总结 MLA 的核心优势' },
        }),
      );
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });

    const exportBtn = container.querySelector(
      '[data-testid="pet-export-markdown-btn"]',
    ) as HTMLButtonElement;
    expect(exportBtn).not.toBeNull();

    // Normal click -> triggers .md file download
    vi.useFakeTimers();
    try {
      await act(async () => {
        exportBtn.click();
        await Promise.resolve();
      });
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);

      // Shift+click -> copies compiled Markdown directly to clipboard
      await act(async () => {
        exportBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
        await Promise.resolve();
      });
      expect(writeText).toHaveBeenCalledTimes(1);
      const copiedMd = writeText.mock.calls[0][0] as string;
      expect(copiedMd).toContain('请总结 MLA 的核心优势');
      expect(copiedMd).toContain('<details>');
      expect(copiedMd).toContain('/hotspots/1059');

      // Flush ToastProvider (2000ms+190ms) and revokeObjectURL (1000ms) timers cleanly before teardown
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:wave18-memo');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Wave 18 PetHistoryPopover Instant Keyword Search & Time Buckets', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  const now = new Date();
  const todayIso = now.toISOString();
  const threeDaysAgoIso = new Date(now.getTime() - 3 * 86_400_000).toISOString();
  const twoYearsAgoIso = new Date(now.getTime() - 500 * 86_400_000).toISOString();

  const mockSessions: SearchableChatSessionItem[] = [
    {
      id: 's-today-1',
      title: 'FlashAttention-4 流水线剖析',
      first_message: '如何优化 Blackwell TMEM 访存？',
      message_count: 6,
      created_at: todayIso,
      updated_at: todayIso,
    },
    {
      id: 's-week-1',
      title: 'DeepSeek MLA 与 GQA 对比',
      first_message: 'KV Cache 压缩比计算',
      message_count: 4,
      created_at: threeDaysAgoIso,
      updated_at: threeDaysAgoIso,
    },
    {
      id: 's-old-1',
      title: 'Agentic SAG2 超图索引',
      first_message: '零向量多跳检索原理',
      message_count: 8,
      created_at: twoYearsAgoIso,
      updated_at: twoYearsAgoIso,
    },
  ];

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
  });

  it('filters sessions instantaneously by title, first_message, and multi-token queries while preserving all items on blank keyword', () => {
    expect(filterHistorySessions(mockSessions, '')).toHaveLength(3);
    expect(filterHistorySessions(mockSessions, '   ')).toHaveLength(3);
    expect(filterHistorySessions(mockSessions, 'mla').map((s) => s.id)).toEqual(['s-week-1']);
    expect(filterHistorySessions(mockSessions, 'Blackwell TMEM').map((s) => s.id)).toEqual(['s-today-1']);
    expect(filterHistorySessions(mockSessions, '多跳 检索').map((s) => s.id)).toEqual(['s-old-1']);
    expect(filterHistorySessions(mockSessions, '不存在的关键词')).toHaveLength(0);
  });

  it('renders search input at top of PetHistoryPopover, filters in 0ms, and restores today/7d/older buckets on clear', async () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(PetHistoryPopover, {
            isAuthenticated: true,
            historyLoading: false,
            historyList: mockSessions,
            activeSession: null,
            theme: PET_THEMES.minimal,
            onCloseHistory: vi.fn(),
            onClosePanel: vi.fn(),
            onResumeSession: vi.fn(),
            onDeleteItem: vi.fn(),
            onBatchDeleteBucket: vi.fn(),
          }),
        ),
      );
    });

    // Empty query preserves original time buckets & batch-delete controls
    expect(container.textContent).toContain('今天 · 1');
    expect(container.textContent).toContain('近 7 天 · 1');
    expect(container.textContent).toContain('更早 · 1');
    expect(container.textContent).toContain('清空本组');

    const input = container.querySelector('[data-testid="pet-history-search-input"]') as HTMLInputElement;
    expect(input).not.toBeNull();

    const setInputValue = async (val: string) => {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(input, val);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    // Instant keyword filter matches across title/first_message & hides bucket batch-delete for safety
    await setInputValue('SAG2');
    expect(container.textContent).toContain('Agentic SAG2 超图索引');
    expect(container.textContent).not.toContain('FlashAttention-4 流水线剖析');
    expect(container.textContent).toContain('命中 1 / 3 条会话');
    expect(container.textContent).not.toContain('清空本组');

    // Non-matching query displays empty search hint instead of "暂无同步历史对话"
    await setInputValue('NoSuchTopicXYZ');
    expect(container.querySelector('[data-testid="pet-history-search-empty"]')).not.toBeNull();
    expect(container.textContent).toContain('未找到包含「NoSuchTopicXYZ」的会话');

    // Clear button restores all three time buckets immediately
    const clearBtn = container.querySelector('[data-testid="pet-history-search-clear"]') as HTMLButtonElement;
    expect(clearBtn).not.toBeNull();
    await act(async () => {
      clearBtn.click();
    });
    expect(container.textContent).toContain('今天 · 1');
    expect(container.textContent).toContain('近 7 天 · 1');
    expect(container.textContent).toContain('更早 · 1');
    expect(container.textContent).toContain('清空本组');
  });
});

describe('Wave 18 AST Guards: Rules of Hooks (React #310) & Zero Native alert()', () => {
  const TARGET_FILES = [
    path.resolve(__dirname, '../components/DesktopPet.tsx'),
    path.resolve(__dirname, '../components/pet/PetChatBubble.tsx'),
    path.resolve(__dirname, '../components/pet/PetHistoryPopover.tsx'),
  ];

  const HOOK_NAME_RE = /^use[A-Z]/;
  const ALERT_RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);

  function getHookName(expr: ts.Expression): string | null {
    if (ts.isIdentifier(expr) && HOOK_NAME_RE.test(expr.text)) return expr.text;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'React' &&
      HOOK_NAME_RE.test(expr.name.text)
    ) {
      return `React.${expr.name.text}`;
    }
    return null;
  }

  function hasDirectReturn(node: ts.Node): boolean {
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

  function findHooksInNode(node: ts.Node, sf: ts.SourceFile): Array<{ hook: string; line: number }> {
    const out: Array<{ hook: string; line: number }> = [];
    const visit = (cur: ts.Node) => {
      if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isCallExpression(cur)) {
        const hook = getHookName(cur.expression);
        if (hook) {
          out.push({
            hook,
            line: sf.getLineAndCharacterOfPosition(cur.getStart(sf)).line + 1,
          });
        }
      }
      ts.forEachChild(cur, visit);
    };
    visit(node);
    return out;
  }

  function scanHooks(filePath: string): string[] {
    const src = fs.readFileSync(filePath, 'utf8');
    const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const checkFn = (name: string, fn: ts.FunctionLikeDeclarationBase) => {
      if (!fn.body || !ts.isBlock(fn.body)) return;
      if (!/^[A-Z]/.test(name) && !HOOK_NAME_RE.test(name)) return;
      let sawEarlyReturnLine: number | null = null;

      for (const stmt of fn.body.statements) {
        if (
          ts.isIfStatement(stmt) ||
          ts.isSwitchStatement(stmt) ||
          ts.isForStatement(stmt) ||
          ts.isForInStatement(stmt) ||
          ts.isForOfStatement(stmt) ||
          ts.isWhileStatement(stmt)
        ) {
          for (const h of findHooksInNode(stmt, sf)) {
            violations.push(`${path.basename(filePath)}:${h.line} ${name} calls ${h.hook} inside branch/loop`);
          }
          if (hasDirectReturn(stmt) && sawEarlyReturnLine === null) {
            sawEarlyReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
          }
          continue;
        }

        if (sawEarlyReturnLine !== null) {
          for (const h of findHooksInNode(stmt, sf)) {
            violations.push(
              `${path.basename(filePath)}:${h.line} ${name} calls ${h.hook} after early return (L${sawEarlyReturnLine})`,
            );
          }
        }
      }
    };

    const walk = (node: ts.Node) => {
      if (ts.isFunctionDeclaration(node) && node.name) {
        checkFn(node.name.text, node);
      } else if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        if (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) {
          checkFn(node.name.text, node.initializer);
        }
      }
      ts.forEachChild(node, walk);
    };
    walk(sf);
    return violations;
  }

  function scanNativeAlerts(filePath: string): string[] {
    const src = fs.readFileSync(filePath, 'utf8');
    const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const walk = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        const isAlert =
          (ts.isIdentifier(expr) && expr.text === 'alert') ||
          (ts.isPropertyAccessExpression(expr) &&
            expr.name.text === 'alert' &&
            ts.isIdentifier(expr.expression) &&
            ALERT_RECEIVERS.has(expr.expression.text));
        if (isAlert) {
          const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
          violations.push(`${path.basename(filePath)}:${line} calls native alert()`);
        }
      }
      ts.forEachChild(node, walk);
    };
    walk(sf);
    return violations;
  }

  it('has zero Rules-of-Hooks violations across DesktopPet, PetChatBubble, and PetHistoryPopover', () => {
    const allViolations = TARGET_FILES.flatMap(scanHooks);
    expect(allViolations).toEqual([]);
  });

  it('has zero native alert() calls across DesktopPet, PetChatBubble, and PetHistoryPopover', () => {
    const allAlerts = TARGET_FILES.flatMap(scanNativeAlerts);
    expect(allAlerts).toEqual([]);
  });
});
