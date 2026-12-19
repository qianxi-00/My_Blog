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

const mockGetMyChatSessions = vi.fn();
const mockDeleteChatSession = vi.fn();
const mockBatchDeleteChatSessions = vi.fn();
const mockGetMyBookmarks = vi.fn();
const mockGetMyLikes = vi.fn();
const mockToggleBookmark = vi.fn();
const mockGetMyArticles = vi.fn();
const mockSubmitMyArticle = vi.fn();
const mockDeleteMyArticle = vi.fn();
const mockDownloadTextFile = vi.fn();

vi.mock('../api/chat', () => ({
  getMyChatSessions: (...args: unknown[]) => mockGetMyChatSessions(...args),
  deleteChatSession: (...args: unknown[]) => mockDeleteChatSession(...args),
  batchDeleteChatSessions: (...args: unknown[]) => mockBatchDeleteChatSessions(...args),
}));

vi.mock('../api/users', () => ({
  getMyBookmarks: (...args: unknown[]) => mockGetMyBookmarks(...args),
  getMyLikes: (...args: unknown[]) => mockGetMyLikes(...args),
  toggleBookmark: (...args: unknown[]) => mockToggleBookmark(...args),
  getMyArticles: (...args: unknown[]) => mockGetMyArticles(...args),
  submitMyArticle: (...args: unknown[]) => mockSubmitMyArticle(...args),
  deleteMyArticle: (...args: unknown[]) => mockDeleteMyArticle(...args),
}));

vi.mock('../utils/aihotTools', async () => {
  const actual = await vi.importActual<typeof import('../utils/aihotTools')>('../utils/aihotTools');
  return {
    ...actual,
    downloadTextFile: (...args: unknown[]) => mockDownloadTextFile(...args),
  };
});

import { ToastProvider } from '../components/Toast';
import AiChatsTab, {
  buildAiChatsArchiveMarkdown,
  buildAiChatsArchivePayload,
} from '../components/user/AiChatsTab';
import CollectionsTab, {
  buildBookmarksMarkdown,
  buildNetscapeBookmarksHtml,
  escapeHtmlAttr,
  filterBookmarks,
  sanitizeBookmarkHref,
} from '../components/user/CollectionsTab';
import ArticlesTab, {
  filterUserArticles,
  summarizeArticleMetrics,
  type UserArticleWithMetrics,
} from '../components/user/ArticlesTab';
import type { BookmarkItem } from '../api/users';
import type { SearchableChatSessionItem } from '../components/pet/PetHistoryPopover';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function makeBookmarks(): BookmarkItem[] {
  return [
    {
      id: 1,
      target_type: 'article',
      target_id: 101,
      title: 'DeepSeek MLA 架构精读',
      summary: '低秩联合压缩如何节省 KV Cache 显存',
      link: '/articles/101',
      extra: { category: '模型架构', available: true },
      created_at: '2026-12-10T08:00:00Z',
    },
    {
      id: 2,
      target_type: 'hotspot',
      target_id: 202,
      title: 'FlashAttention-3 <script>alert(1)</script> "基准" & 对比',
      summary: '<b>H100</b> 实测吞吐与 "FP8" 精度',
      link: 'https://arxiv.org/abs/2407.08608',
      extra: { category: '推理优化', available: true },
      created_at: '2026-12-11T09:30:00Z',
    },
    {
      id: 3,
      target_type: 'prompt',
      target_id: 303,
      title: '恶意脚本书签 javascript',
      summary: '应该被严格拦截',
      link: 'javascript:alert("xss")',
      extra: { category: '安全测试', available: true },
      created_at: '2026-12-12T10:00:00Z',
    },
    {
      id: 4,
      target_type: 'thread',
      target_id: 404,
      title: 'Data URI 测试',
      summary: '也必须被拦截',
      link: 'data:text/html,<script>alert(1)</script>',
      extra: { category: '安全测试', available: true },
      created_at: '2026-12-13T10:00:00Z',
    },
    {
      id: 5,
      target_type: 'prompt',
      target_id: 505,
      title: 'RAG 证据核查提示词',
      summary: '逐条核对引文编号与原始片段',
      link: '/#/prompts/505',
      extra: { category: 'Agent', available: true },
      created_at: '2026-12-14T11:00:00Z',
    },
  ];
}

function makeChatSessions(): SearchableChatSessionItem[] {
  const now = new Date();
  const isoToday = now.toISOString();
  const twoDaysAgo = new Date(now.getTime() - 2 * 86_400_000).toISOString();
  return [
    {
      id: 'sess-mla',
      title: 'DeepSeek MLA 显存公式推导',
      preview: '请结合 KV Cache 对比 MHA / GQA / MLA 的理论复杂度',
      message_count: 8,
      last_context_tokens: 18500,
      enable_thinking: true,
      enable_web_search: true,
      created_at: isoToday,
      updated_at: isoToday,
    },
    {
      id: 'sess-vla',
      title: '具身智能 VLA 动作分块复盘',
      preview: '总结 RT-2 与 OpenVLA 的 tokenizer 设计差异',
      message_count: 5,
      last_context_tokens: 9200,
      enable_thinking: false,
      enable_web_search: false,
      created_at: twoDaysAgo,
      updated_at: twoDaysAgo,
    },
  ];
}

function makeArticles(): UserArticleWithMetrics[] {
  return [
    {
      id: 11,
      title: 'vLLM PagedAttention 源码笔记',
      summary: '分析 BlockTable 与前缀缓存淘汰策略',
      category: '推理优化',
      tags: [{ id: 1, name: 'vLLM' }, 'CUDA'],
      status: 'published',
      view_count: 1200,
      like_count: 35,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-10T00:00:00Z',
    },
    {
      id: 12,
      title: 'GRPO 强化学习后训练草稿',
      summary: '组内相对优势估计避免 Critic 网络显存开销',
      category: 'RL',
      tags: ['GRPO', 'RLHF'],
      status: 'draft',
      view_count: 15,
      like_count: 2,
      created_at: '2026-12-12T00:00:00Z',
      updated_at: '2026-12-15T00:00:00Z',
    },
    {
      id: 13,
      title: '待审：Agentic RAG 超图检索设计',
      summary: '无向量倒排索引多跳扩展',
      category: 'Agent',
      tags: ['SAG2'],
      status: 'pending_review',
      view_count: 85,
      like_count: 8,
      created_at: '2026-12-13T00:00:00Z',
      updated_at: '2026-12-16T00:00:00Z',
    },
  ];
}

describe('Wave 20 CollectionsTab Netscape Bookmark HTML & XSS sanitization', () => {
  it('escapes HTML special chars and strips ASCII control chars', () => {
    expect(escapeHtmlAttr('<script>alert("x\'&")</script>\u0007\n')).toBe(
      '&lt;script&gt;alert(&quot;x&#39;&amp;&quot;)&lt;/script&gt; ',
    );
  });

  it('allows only http(s) and single-slash site-relative paths while blocking XSS schemes', () => {
    const origin = 'https://blog.qianxi7988.me';
    expect(sanitizeBookmarkHref('/articles/42', origin)).toBe('https://blog.qianxi7988.me/articles/42');
    expect(sanitizeBookmarkHref('/#/prompts/9', origin)).toBe('https://blog.qianxi7988.me/prompts/9');
    expect(sanitizeBookmarkHref('#/hotspots/7', origin)).toBe('https://blog.qianxi7988.me/hotspots/7');
    expect(sanitizeBookmarkHref('https://arxiv.org/abs/2501.00001', origin)).toBe(
      'https://arxiv.org/abs/2501.00001',
    );
    expect(sanitizeBookmarkHref('http://example.org/a?b=1', origin)).toBe(
      'http://example.org/a?b=1',
    );

    // Strictly blocked vectors
    for (const bad of [
      'javascript:alert(1)',
      'JaVaScRiPt:void(0)',
      'java\tscript:alert(1)',
      ' javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'blob:https://blog.qianxi7988.me/abc',
      '//evil.example/phish',
      'articles/42',
      '',
      '   ',
    ]) {
      expect(sanitizeBookmarkHref(bad, origin), `should block: ${JSON.stringify(bad)}`).toBeNull();
    }
  });

  it('builds valid Netscape Bookmark File Format with grouped folders and 100% XSS escaping', () => {
    const fixedDate = new Date('2026-12-19T12:00:00Z');
    const result = buildNetscapeBookmarksHtml(makeBookmarks(), {
      origin: 'https://blog.qianxi7988.me',
      folderName: 'DevLog <"研究"> & 收藏',
      exportedAt: fixedDate,
    });

    expect(result.exportedCount).toBe(3);
    expect(result.skippedCount).toBe(2);
    expect(result.html.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>')).toBe(true);
    expect(result.html).toContain('<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">');
    expect(result.html).toContain('<DL><p>');
    expect(result.html).toContain('DevLog &lt;&quot;研究&quot;&gt; &amp; 收藏');
    expect(result.html).toContain('HREF="https://blog.qianxi7988.me/articles/101"');
    expect(result.html).toContain('HREF="https://arxiv.org/abs/2407.08608"');
    expect(result.html).toContain('HREF="https://blog.qianxi7988.me/prompts/505"');

    // Escaped payloads must NOT contain raw HTML tags or executable schemes
    expect(result.html).not.toContain('<script>');
    expect(result.html).not.toContain('<b>H100</b>');
    expect(result.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(result.html).toContain('&lt;b&gt;H100&lt;/b&gt;');
    expect(result.html.toLowerCase()).not.toContain('javascript:');
    expect(result.html.toLowerCase()).not.toContain('data:text/html');
  });

  it('builds safe Markdown reading list omitting unsafe links', () => {
    const mdResult = buildBookmarksMarkdown(makeBookmarks(), {
      origin: 'https://blog.qianxi7988.me',
      exportedAt: new Date('2026-12-19T12:00:00Z'),
    });
    expect(mdResult.exportedCount).toBe(3);
    expect(mdResult.skippedCount).toBe(2);
    expect(mdResult.markdown).toContain('[DeepSeek MLA 架构精读](https://blog.qianxi7988.me/articles/101)');
    expect(mdResult.markdown).toContain('已跳过 2 条不安全或无效链接');
    expect(mdResult.markdown.toLowerCase()).not.toContain('javascript:');
    expect(mdResult.markdown).not.toContain('<script>');
  });

  it('filters bookmarks by keyword and category pill', () => {
    const list = makeBookmarks();
    expect(filterBookmarks(list, 'mla').map((i) => i.id)).toEqual([1]);
    expect(filterBookmarks(list, 'rag', 'Agent').map((i) => i.id)).toEqual([5]);
    expect(filterBookmarks(list, '', '推理优化').map((i) => i.id)).toEqual([2]);
  });
});

describe('Wave 20 AiChatsTab, CollectionsTab, and ArticlesTab interactive behavior', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    mockDownloadTextFile.mockReset();
    mockDownloadTextFile.mockReturnValue(true);
    mockGetMyChatSessions.mockReset();
    mockGetMyBookmarks.mockReset();
    mockGetMyLikes.mockReset();
    mockGetMyArticles.mockReset();
    mockGetMyChatSessions.mockResolvedValue(makeChatSessions());
    mockGetMyBookmarks.mockResolvedValue({
      data: makeBookmarks(),
      total: 5,
      page: 1,
      page_size: 12,
      total_pages: 1,
    });
    mockGetMyLikes.mockResolvedValue({
      threads: [],
      posts: [],
      total_threads: 0,
      total_posts: 0,
    });
    mockGetMyArticles.mockResolvedValue({
      data: makeArticles(),
      total: 3,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });
  });

  afterEach(() => {
    container.remove();
  });

  it('AiChatsTab supports 0ms search by title/preview and exports .md / .json archives', async () => {
    const sessions = makeChatSessions();
    const fixed = new Date('2026-12-19T12:00:00Z');
    const md = buildAiChatsArchiveMarkdown(sessions, fixed);
    expect(md).toContain('# 我的 AI 研究会话归档');
    expect(md).toContain('DeepSeek MLA 显存公式推导');
    expect(md).toContain('消息累计：13 条');
    const payload = buildAiChatsArchivePayload(sessions, fixed);
    expect(payload.schema).toBe('devlog.ai_chats.archive/v1');
    expect(payload.total_sessions).toBe(2);
    expect(payload.total_messages).toBe(13);

    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(AiChatsTab, { onAuthError: () => false }),
        ),
      );
    });

    expect(container.querySelector('[data-testid="ai-chat-item-sess-mla"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="ai-chat-item-sess-vla"]')).not.toBeNull();

    const searchInput = container.querySelector<HTMLInputElement>('[data-testid="ai-chats-search-input"]');
    expect(searchInput).not.toBeNull();
    await act(async () => {
      setInputValue(searchInput!, 'tokenizer');
    });

    expect(container.querySelector('[data-testid="ai-chat-item-sess-mla"]')).toBeNull();
    expect(container.querySelector('[data-testid="ai-chat-item-sess-vla"]')).not.toBeNull();

    const exportMdBtn = container.querySelector<HTMLButtonElement>('[data-testid="ai-chats-export-md"]');
    await act(async () => {
      exportMdBtn?.click();
    });
    expect(mockDownloadTextFile).toHaveBeenCalledTimes(1);
    const [mdFile, mdContent, mdMime] = mockDownloadTextFile.mock.calls[0];
    expect(String(mdFile)).toMatch(/^devlog-ai-chats-archive-\d{8}\.md$/);
    expect(String(mdContent)).toContain('具身智能 VLA 动作分块复盘');
    expect(String(mdContent)).not.toContain('DeepSeek MLA 显存公式推导');
    expect(mdMime).toBe('text/markdown;charset=utf-8');

    const exportJsonBtn = container.querySelector<HTMLButtonElement>('[data-testid="ai-chats-export-json"]');
    await act(async () => {
      exportJsonBtn?.click();
    });
    expect(mockDownloadTextFile).toHaveBeenCalledTimes(2);
    const [jsonFile, jsonContent, jsonMime] = mockDownloadTextFile.mock.calls[1];
    expect(String(jsonFile)).toMatch(/^devlog-ai-chats-archive-\d{8}\.json$/);
    expect(JSON.parse(String(jsonContent)).total_sessions).toBe(1);
    expect(jsonMime).toBe('application/json;charset=utf-8');

    await act(async () => {
      root.unmount();
    });
  });

  it('CollectionsTab exports sanitized Netscape .html and .md reading list for filtered bookmarks', async () => {
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(CollectionsTab, { onAuthError: () => false }),
          ),
        ),
      );
    });

    const htmlBtn = container.querySelector<HTMLButtonElement>('[data-testid="collections-export-html"]');
    expect(htmlBtn).not.toBeNull();
    await act(async () => {
      htmlBtn?.click();
    });

    expect(mockDownloadTextFile).toHaveBeenCalledTimes(1);
    const [htmlFile, htmlContent, htmlMime] = mockDownloadTextFile.mock.calls[0];
    expect(String(htmlFile)).toMatch(/^devlog-bookmarks-\d{8}\.html$/);
    expect(htmlMime).toBe('text/html;charset=utf-8');
    expect(String(htmlContent)).toContain('<!DOCTYPE NETSCAPE-Bookmark-file-1>');
    expect(String(htmlContent)).not.toContain('<script>');
    expect(String(htmlContent).toLowerCase()).not.toContain('javascript:');

    const searchInput = container.querySelector<HTMLInputElement>('[data-testid="collections-search-input"]');
    await act(async () => {
      setInputValue(searchInput!, 'MLA');
    });
    expect(container.querySelector('[data-testid="bookmark-item-1"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="bookmark-item-2"]')).toBeNull();

    const mdBtn = container.querySelector<HTMLButtonElement>('[data-testid="collections-export-md"]');
    await act(async () => {
      mdBtn?.click();
    });
    expect(mockDownloadTextFile).toHaveBeenCalledTimes(2);
    expect(String(mockDownloadTextFile.mock.calls[1][1])).toContain('DeepSeek MLA 架构精读');

    await act(async () => {
      root.unmount();
    });
  });

  it('ArticlesTab computes live view/like summary pills, supports instant filtering, and links to /deconstruct', async () => {
    const articles = makeArticles();
    expect(filterUserArticles(articles, 'CUDA').map((a) => a.id)).toEqual([11]);
    expect(summarizeArticleMetrics(articles)).toEqual({
      count: 3,
      publishedCount: 1,
      totalViews: 1300,
      totalLikes: 45,
    });

    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(ArticlesTab, { onAuthError: () => false }),
          ),
        ),
      );
    });

    expect(container.querySelector<HTMLAnchorElement>('[data-testid="articles-deconstruct-entry"]')?.getAttribute('href')).toBe('/deconstruct');
    expect(container.querySelector<HTMLAnchorElement>('[data-testid="article-deconstruct-11"]')?.getAttribute('href')).toBe('/deconstruct?article_id=11');
    expect(container.querySelector('[data-testid="articles-total-views"]')?.textContent).toContain('1,300');
    expect(container.querySelector('[data-testid="articles-total-likes"]')?.textContent).toContain('45');

    const searchInput = container.querySelector<HTMLInputElement>('[data-testid="articles-search-input"]');
    await act(async () => {
      setInputValue(searchInput!, 'GRPO');
    });

    expect(container.querySelector('[data-testid="article-item-11"]')).toBeNull();
    expect(container.querySelector('[data-testid="article-item-12"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="articles-total-views"]')?.textContent).toContain('15');
    expect(container.querySelector('[data-testid="articles-total-likes"]')?.textContent).toContain('2');

    await act(async () => {
      root.unmount();
    });
  });
});

describe('Wave 20 AST Rules-of-Hooks & zero native alert() hygiene guards', () => {
  const TARGET_COMPONENTS = [
    'components/user/AiChatsTab.tsx',
    'components/user/CollectionsTab.tsx',
    'components/user/ArticlesTab.tsx',
  ];

  function assertNoHooksAfterReturnOrInBranches(filePath: string): void {
    const code = fs.readFileSync(filePath, 'utf-8');
    const sourceFile = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const isHookCall = (node: ts.Node): boolean =>
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      /^use[A-Z]/.test(node.expression.text);

    const checkComponentBody = (fnName: string, body: ts.Block) => {
      let seenReturn = false;
      const walkNestedForIllegalHooks = (node: ts.Node) => {
        if (ts.isFunctionLike(node)) return;
        if (isHookCall(node)) {
          throw new Error(`${path.basename(filePath)} (${fnName}): hook call inside branch/loop`);
        }
        ts.forEachChild(node, walkNestedForIllegalHooks);
      };

      for (const stmt of body.statements) {
        if (ts.isReturnStatement(stmt)) {
          seenReturn = true;
          continue;
        }
        if (seenReturn) {
          walkNestedForIllegalHooks(stmt);
        } else if (
          ts.isIfStatement(stmt) ||
          ts.isForStatement(stmt) ||
          ts.isForOfStatement(stmt) ||
          ts.isForInStatement(stmt) ||
          ts.isWhileStatement(stmt) ||
          ts.isSwitchStatement(stmt)
        ) {
          walkNestedForIllegalHooks(stmt);
        }
      }
    };

    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const name = node.name.text;
        if (
          /^[A-Z]/.test(name) &&
          (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
          ts.isBlock(node.initializer.body)
        ) {
          checkComponentBody(name, node.initializer.body);
        }
      }
      if (ts.isFunctionDeclaration(node) && node.name && /^[A-Z]/.test(node.name.text) && node.body) {
        checkComponentBody(node.name.text, node.body);
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
  }

  it('keeps all React hooks strictly at top level before early returns across all 3 tabs', () => {
    for (const rel of TARGET_COMPONENTS) {
      expect(() => assertNoHooksAfterReturnOrInBranches(path.join(FRONTEND_ROOT, rel))).not.toThrow();
    }
  });

  it('contains zero native alert()/window.confirm()/window.prompt() calls and preserves onAuthError prop', () => {
    for (const rel of TARGET_COMPONENTS) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), 'utf-8');
      expect(src, `${rel} must not call alert()`).not.toMatch(/\b(?:window\.)?alert\s*\(/);
      expect(src, `${rel} must not call window.confirm()`).not.toMatch(/\bwindow\.confirm\s*\(/);
      expect(src, `${rel} must not call window.prompt()`).not.toMatch(/\bwindow\.prompt\s*\(/);
      expect(src, `${rel} must preserve onAuthError prop`).toContain('onAuthError: (e: any) => boolean');
    }
  });
});
