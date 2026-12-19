import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = vi.fn();
});

const apiGetMock = vi.fn();
const apiPostMock = vi.fn();
const getForumCategoriesMock = vi.fn();
const getForumThreadPostsMock = vi.fn();

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => apiGetMock(...args),
    post: (...args: unknown[]) => apiPostMock(...args),
    put: vi.fn(),
    delete: vi.fn(),
  },
  getFileUrl: (u: string) => u,
}));

vi.mock('../api/forum', () => ({
  getForumCategories: (...args: unknown[]) => getForumCategoriesMock(...args),
  getForumThreadPosts: (...args: unknown[]) => getForumThreadPostsMock(...args),
  acceptBestAnswer: vi.fn(),
  adminHideForumPost: vi.fn(),
  adminHideForumThread: vi.fn(),
  adminUpdateForumThread: vi.fn(),
  deleteForumPost: vi.fn(),
  deleteForumThread: vi.fn(),
  replyForumThread: vi.fn(),
  reportPost: vi.fn(),
  reportThread: vi.fn(),
  togglePostLike: vi.fn(),
  toggleThreadLike: vi.fn(),
  updateForumPost: vi.fn(),
  updateForumThread: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 101, username: 'alice', display_name: 'Alice', role: 'user' },
    isAuthenticated: true,
    isAdmin: false,
  }),
}));

vi.mock('../components/ReactionBar', () => ({
  default: () => React.createElement('div', { 'data-testid': 'reaction-bar' }),
}));

vi.mock('../components/MarkdownContent', () => ({
  default: ({ children, allowHtml }: { children: string; allowHtml?: boolean }) =>
    React.createElement(
      'div',
      { 'data-testid': 'mock-markdown', 'data-allow-html': String(allowHtml) },
      children,
    ),
}));

import { ToastProvider } from '../components/Toast';
import type { ForumPost } from '../api/forum';
import ForumThreadDetailPage, {
  buildForumPostDeepLink,
  buildForumRfcFilename,
  buildForumRfcMinutesMarkdown,
  filterForumReplies,
  formatPollProgressBar,
  FORUM_WORKSPACE_PIN_PREFIX,
  ForumThreadDetailV2,
  getHighLikeThreshold,
  isForumThreadPinnedInWorkspace,
  isHighLikeInsightPost,
  pinForumThreadToWorkspaceMemo,
  postHasCodeOrFormula,
} from '../pages/ForumThreadDetail';
import {
  WORKSPACE_MEMOS_CHANGED_EVENT,
  WORKSPACE_MEMOS_STORAGE_KEY,
  readWorkspaceMemos,
} from '../utils/workspaceAggregator';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeThread(overrides: Partial<ForumThreadDetailV2> = {}): ForumThreadDetailV2 {
  return {
    id: 88,
    category_id: 2,
    category_name: 'LLM 推理架构',
    title: 'Prefill-Decode 分离集群下 KV Cache 传输带宽与尾延迟权衡 RFC',
    reply_count: 4,
    view_count: 2048,
    like_count: 41,
    viewer_liked: false,
    is_pinned: false,
    is_locked: false,
    is_featured: true,
    is_solved: true,
    accepted_post_id: 302,
    thread_kind: '架构思辨',
    ref_type: 'hotspot',
    ref_id: 719,
    ref_title: 'DeepSeek-V3 PD 分离推理架构深度拆解',
    user_id: 101,
    username: 'alice',
    author_nickname: 'alice',
    author_display_name: 'Alice',
    author_role: 'user',
    created_at: '2026-12-18T10:00:00Z',
    last_post_at: '2026-12-19T14:30:00Z',
    poll: {
      question: '128K 长上下文 PD 分离部署你会优先选择哪种 KV 传输方案？',
      total_votes: 50,
      viewer_vote: 0,
      options: [
        { index: 0, label: 'RDMA Mooncake 零拷贝直传', votes: 34, percent: 68.0 },
        { index: 1, label: 'FP8 压缩后走 RoCEv2', votes: 12, percent: 24.0 },
        { index: 2, label: '暂不分离，维持混合调度', votes: 4, percent: 8.0 },
      ],
    },
    ...overrides,
  };
}

function makePosts(): ForumPost[] {
  return [
    {
      id: 301,
      thread_id: 88,
      floor: 1,
      user_id: 101,
      username: 'alice',
      nickname: 'alice',
      author_display_name: 'Alice',
      author_role: 'user',
      content: '背景：当输入长度达到 128K 时，Prefill 与 Decode 互相抢占计算与显存带宽。',
      is_admin_post: false,
      like_count: 18,
      created_at: '2026-12-18T10:00:00Z',
    },
    {
      id: 302,
      thread_id: 88,
      floor: 2,
      user_id: 1,
      username: 'qianxi',
      nickname: '千禧',
      author_display_name: '千禧',
      author_role: 'super_admin',
      content:
        '建议按层流水线异步传输 KV Block：\n```python\nasync def transfer_kv_layer(layer_id, kv_tensor):\n    await rdma_write(kv_tensor, stream=layer_id % 4)\n```',
      is_admin_post: true,
      like_count: 26,
      created_at: '2026-12-18T11:00:00Z',
    },
    {
      id: 303,
      thread_id: 88,
      floor: 3,
      user_id: 205,
      username: 'bob',
      nickname: 'bob',
      author_display_name: 'Bob',
      author_role: 'user',
      content: '补充理论带宽下界：$$T_{\\text{xfer}} = \\frac{2 L H d \\cdot S \\cdot b}{B_{\\text{RDMA}}}$$',
      is_admin_post: false,
      like_count: 9,
      created_at: '2026-12-18T12:00:00Z',
    },
    {
      id: 304,
      thread_id: 88,
      floor: 4,
      user_id: 101,
      username: 'alice',
      nickname: 'alice',
      author_display_name: 'Alice',
      author_role: 'user',
      content: '楼主结论：结合 #2 与 #3 压测验证，RDMA 按层流水线使 P99 TTFT 下降 37%，正式采纳。',
      is_admin_post: false,
      like_count: 5,
      created_at: '2026-12-18T13:00:00Z',
    },
    {
      id: 305,
      thread_id: 88,
      floor: 5,
      user_id: 309,
      nickname: 'charlie',
      author_display_name: 'Charlie',
      author_role: 'user',
      content: '纯文本路过学习，预算大概 $50 左右的小实验也可以借鉴思路。',
      is_admin_post: false,
      like_count: 0,
      created_at: '2026-12-18T14:00:00Z',
    },
  ];
}

describe('Wave 16 ForumThreadDetail AST guards (Rules-of-Hooks, zero alert(), security)', () => {
  const TARGET_PATH = path.join(FRONTEND_ROOT, 'pages', 'ForumThreadDetail.tsx');

  it('has ZERO hooks after early returns or inside conditional/loop branches (AST check)', () => {
    const source = fs.readFileSync(TARGET_PATH, 'utf-8');
    const sf = ts.createSourceFile('ForumThreadDetail.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const GUARDED_HOOKS = new Set([
      'useState',
      'useEffect',
      'useMemo',
      'useCallback',
      'useRef',
      'useContext',
      'useLayoutEffect',
      'useReducer',
      'useParams',
      'useNavigate',
      'useToast',
      'useAuth',
      'useConfirm',
    ]);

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

    const containsDirectReturn = (node: ts.Node): boolean => {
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

    const findDirectHooks = (node: ts.Node): Array<{ hook: string; line: number }> => {
      const hits: Array<{ hook: string; line: number }> = [];
      const walk = (cur: ts.Node) => {
        if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        if (ts.isCallExpression(cur)) {
          const h = getHookName(cur.expression);
          if (h) {
            hits.push({ hook: h, line: sf.getLineAndCharacterOfPosition(cur.getStart(sf)).line + 1 });
          }
        }
        ts.forEachChild(cur, walk);
      };
      walk(node);
      return hits;
    };

    const violations: string[] = [];
    let scanned = 0;

    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          /^[A-Z]/.test(decl.name.text) &&
          decl.initializer &&
          ts.isArrowFunction(decl.initializer) &&
          ts.isBlock(decl.initializer.body)
        ) {
          scanned += 1;
          let earlyReturnLine: number | null = null;
          for (const bodyStmt of decl.initializer.body.statements) {
            if (earlyReturnLine !== null) {
              for (const h of findDirectHooks(bodyStmt)) {
                violations.push(`${decl.name.text}:${h.line} ${h.hook} after early return L${earlyReturnLine}`);
              }
            }
            if (ts.isIfStatement(bodyStmt)) {
              for (const h of findDirectHooks(bodyStmt.thenStatement)) {
                violations.push(`${decl.name.text}:${h.line} ${h.hook} inside if`);
              }
              if (bodyStmt.elseStatement) {
                for (const h of findDirectHooks(bodyStmt.elseStatement)) {
                  violations.push(`${decl.name.text}:${h.line} ${h.hook} inside else`);
                }
              }
              if (earlyReturnLine === null && containsDirectReturn(bodyStmt)) {
                earlyReturnLine = sf.getLineAndCharacterOfPosition(bodyStmt.getStart(sf)).line + 1;
              }
            } else if (ts.isReturnStatement(bodyStmt) && earlyReturnLine === null) {
              earlyReturnLine = sf.getLineAndCharacterOfPosition(bodyStmt.getStart(sf)).line + 1;
            }
          }
        }
      }
    }

    expect(scanned).toBeGreaterThanOrEqual(1);
    expect(violations).toEqual([]);
  });

  it('has ZERO native alert() / window.alert() / globalThis.alert() calls (AST check)', () => {
    const source = fs.readFileSync(TARGET_PATH, 'utf-8');
    const sf = ts.createSourceFile('ForumThreadDetail.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);
    const hits: string[] = [];

    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        if (ts.isIdentifier(expr) && expr.text === 'alert') {
          hits.push(node.getText(sf));
        } else if (
          ts.isPropertyAccessExpression(expr) &&
          expr.name.text === 'alert' &&
          ts.isIdentifier(expr.expression) &&
          RECEIVERS.has(expr.expression.text)
        ) {
          hits.push(node.getText(sf));
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
    expect(hits).toEqual([]);
  });

  it('keeps allowHtml={false}, flex-wrap header actions, and zero secret/IP leakage', () => {
    const source = fs.readFileSync(TARGET_PATH, 'utf-8');
    expect(source).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(source).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
    expect(source).not.toMatch(/JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|runtime\.env/);
    const mdTags = source.match(/<LazyMarkdownContent[\s\S]*?>/g) || [];
    expect(mdTags.length).toBeGreaterThan(0);
    for (const tag of mdTags) {
      expect(tag).toContain('allowHtml={false}');
    }
    expect(source).toContain('flex flex-wrap items-center gap-1.5');
  });
});

describe('Wave 16 pure helpers: reply filtering, deep links, RFC Markdown & workspace pin', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('accurately detects code blocks, inline code, and LaTeX formulas without currency false positives', () => {
    expect(postHasCodeOrFormula('```python\nprint(1)\n```')).toBe(true);
    expect(postHasCodeOrFormula('~~~\nexport CUDA_VISIBLE_DEVICES=0\n~~~')).toBe(true);
    expect(postHasCodeOrFormula('公式：$$E = mc^2$$')).toBe(true);
    expect(postHasCodeOrFormula('行内公式 $\\alpha + \\beta = 1$ 推导')).toBe(true);
    expect(postHasCodeOrFormula('调用 `torch.compile(mode="reduce-overhead")` 提速')).toBe(true);
    expect(postHasCodeOrFormula('纯文字讨论，没有代码也没有公式')).toBe(false);
    expect(postHasCodeOrFormula('这套方案大概花费 $50 到 $120 左右的算力成本')).toBe(false);
    expect(postHasCodeOrFormula('')).toBe(false);
  });

  it('filters replies across all / top / code / op modes accurately', () => {
    const thread = makeThread();
    const replies = makePosts().filter((p) => p.floor !== 1);

    expect(getHighLikeThreshold(replies)).toBe(3);
    expect(isHighLikeInsightPost(replies[0], thread.accepted_post_id, 3)).toBe(true);
    expect(isHighLikeInsightPost(replies[3], thread.accepted_post_id, 3)).toBe(false);

    expect(filterForumReplies(replies, 'all', thread).map((p) => p.id)).toEqual([302, 303, 304, 305]);
    expect(filterForumReplies(replies, 'top', thread).map((p) => p.id)).toEqual([302, 303, 304]);
    expect(filterForumReplies(replies, 'code', thread).map((p) => p.id)).toEqual([302, 303]);
    expect(filterForumReplies(replies, 'op', thread).map((p) => p.id)).toEqual([304]);

    // Low-engagement thread gracefully degrades high-like threshold to 1
    const lowReplies: ForumPost[] = [
      { ...replies[0], id: 401, like_count: 1 },
      { ...replies[3], id: 402, like_count: 0 },
    ];
    expect(getHighLikeThreshold(lowReplies)).toBe(1);
    expect(filterForumReplies(lowReplies, 'top', { accepted_post_id: null }).map((p) => p.id)).toEqual([401]);
  });

  it('builds exact #post-<id> deep links stripping any prior fragment', () => {
    expect(buildForumPostDeepLink('https://blog.qianxi7988.me/forum/threads/88', 302)).toBe(
      'https://blog.qianxi7988.me/forum/threads/88#post-302',
    );
    expect(buildForumPostDeepLink('https://blog.qianxi7988.me/forum/threads/88#post-301', 304)).toBe(
      'https://blog.qianxi7988.me/forum/threads/88#post-304',
    );
  });

  it('generates structured RFC minutes Markdown with poll percentage progress bars, top insights & OP conclusion', () => {
    const thread = makeThread();
    const posts = makePosts();
    const firstPost = posts[0];
    const replies = posts.slice(1);
    const url = 'https://blog.qianxi7988.me/forum/threads/88';

    expect(formatPollProgressBar(68.0, 20)).toBe('██████████████░░░░░░');
    expect(formatPollProgressBar(0, 10)).toBe('░░░░░░░░░░');
    expect(formatPollProgressBar(150, 10)).toBe('██████████');
    expect(buildForumRfcFilename(thread, '2026-12-20T08:00:00Z')).toBe('devlog-rfc-thread-88-20261220.md');

    const md = buildForumRfcMinutesMarkdown({
      thread,
      firstPost,
      replies,
      canonicalUrl: url,
      exportedAt: '2026-12-20T08:00:00Z',
    });

    expect(md).toContain(`# 极客社区技术 RFC 思辨纪要：${thread.title}`);
    expect(md).toContain('## 1. 核心议题与背景（#1 楼主陈述）');
    expect(md).toContain('Prefill 与 Decode 互相抢占计算与显存带宽');
    expect(md).toContain('## 2. 技术立场投票分布');
    expect(md).toContain('**[A] RDMA Mooncake 零拷贝直传** `██████████████░░░░░░` **68.0%**（34/50 票） 🏆 领先');
    expect(md).toContain('**[B] FP8 压缩后走 RoCEv2** `█████░░░░░░░░░░░░░░░` **24.0%**（12/50 票）');
    expect(md).toContain('## 3. 高赞核心洞见与权威方案');
    expect(md).toContain('✅ 已采纳最佳解答');
    expect(md).toContain(`${url}#post-302`);
    expect(md).toContain('## 4. 楼主（OP）补充与结论');
    expect(md).toContain('P99 TTFT 下降 37%');
    expect(md).toContain(`关联原文**：《${thread.ref_title}》`);
  });

  it('pins forum thread idempotently to localStorage["devlog:workspace-memos:v1"] and self-heals corrupted JSON', () => {
    const thread = makeThread();
    const firstPost = makePosts()[0];
    const url = 'https://blog.qianxi7988.me/forum/threads/88';

    // Simulate corrupted JSON in localStorage before pinning
    window.localStorage.setItem(WORKSPACE_MEMOS_STORAGE_KEY, '{corrupted-json!!!');
    expect(isForumThreadPinnedInWorkspace(thread.id)).toBe(false);

    const changedEvents: Event[] = [];
    const onChanged = (e: Event) => changedEvents.push(e);
    window.addEventListener(WORKSPACE_MEMOS_CHANGED_EVENT, onChanged);

    const first = pinForumThreadToWorkspaceMemo({ thread, firstPost, canonicalUrl: url });
    expect(first.status).toBe('added');
    expect(first.dedupeKey).toBe(`${FORUM_WORKSPACE_PIN_PREFIX}88`);
    expect(first.memo).not.toBeNull();
    expect(first.memo!.content).toContain(thread.title);
    expect(first.memo!.content).toContain('/forum/threads/88');
    expect(first.memo!.content).toContain('[ref:forum:thread:88]');
    expect(isForumThreadPinnedInWorkspace(thread.id)).toBe(true);
    expect(readWorkspaceMemos().length).toBe(1);
    expect(changedEvents.length).toBe(1);

    // Second pin must be idempotent (duplicate status, no second record created)
    const second = pinForumThreadToWorkspaceMemo({ thread, firstPost, canonicalUrl: url });
    expect(second.status).toBe('duplicate');
    expect(readWorkspaceMemos().length).toBe(1);

    window.removeEventListener(WORKSPACE_MEMOS_CHANGED_EVENT, onChanged);
  });
});

describe('Wave 16 ForumThreadDetail UI integration', () => {
  let host: HTMLDivElement;
  let root: Root;
  const writeTextMock = vi.fn(async () => {});
  const nativeAlertSpy = vi.fn();

  beforeEach(() => {
    window.localStorage.clear();
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    getForumCategoriesMock.mockReset();
    getForumThreadPostsMock.mockReset();
    writeTextMock.mockClear();
    nativeAlertSpy.mockClear();

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    vi.stubGlobal('alert', nativeAlertSpy);

    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function mountThread(thread = makeThread(), posts = makePosts()) {
    apiGetMock.mockResolvedValue({ data: thread });
    getForumThreadPostsMock.mockResolvedValue({
      data: posts,
      total: posts.length,
      total_pages: 1,
    });

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [`/forum/threads/${thread.id}`] },
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/forum/threads/:id',
                element: React.createElement(ForumThreadDetailPage),
              }),
            ),
          ),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('supports reply quick filters, insight locator jump, floor #post-<id> deep link copy, RFC .md export, and idempotent /workspace pin', async () => {
    const createObjectUrlSpy = vi.fn(() => 'blob:mock-rfc');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectUrlSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectUrlSpy });
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await mountThread();

    // 1. All 4 replies + main post = 5 articles rendered initially
    expect(host.querySelectorAll('article[id^="post-"]').length).toBe(5);
    expect(host.querySelector('[data-testid="reply-filter-all"]')?.textContent).toContain('(4)');
    expect(host.querySelector('[data-testid="reply-filter-top"]')?.textContent).toContain('(3)');
    expect(host.querySelector('[data-testid="reply-filter-code"]')?.textContent).toContain('(2)');
    expect(host.querySelector('[data-testid="reply-filter-op"]')?.textContent).toContain('(1)');

    // 2. Switch to "💻 含代码/公式方案" -> only #1 main + #2 (code) + #3 (formula)
    const codeBtn = host.querySelector('[data-testid="reply-filter-code"]') as HTMLButtonElement;
    await act(async () => {
      codeBtn.click();
    });
    expect(codeBtn.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('#post-302')).not.toBeNull();
    expect(host.querySelector('#post-303')).not.toBeNull();
    expect(host.querySelector('#post-304')).toBeNull();
    expect(host.querySelector('#post-305')).toBeNull();

    // 3. Switch to "👑 楼主发言" -> only #1 main + #4 OP reply
    const opBtn = host.querySelector('[data-testid="reply-filter-op"]') as HTMLButtonElement;
    await act(async () => {
      opBtn.click();
    });
    expect(host.querySelector('#post-304')).not.toBeNull();
    expect(host.querySelector('#post-302')).toBeNull();

    // 4. Switch to "🔥 高赞洞见" -> #2, #3, #4 (excludes 0-like #5)
    const topBtn = host.querySelector('[data-testid="reply-filter-top"]') as HTMLButtonElement;
    await act(async () => {
      topBtn.click();
    });
    expect(host.querySelector('#post-302')).not.toBeNull();
    expect(host.querySelector('#post-303')).not.toBeNull();
    expect(host.querySelector('#post-304')).not.toBeNull();
    expect(host.querySelector('#post-305')).toBeNull();

    // 5. High-like insight locator bar jumps smoothly to target floor
    const insightBar = host.querySelector('[data-testid="high-like-insight-bar"]');
    expect(insightBar).not.toBeNull();
    const post302El = host.querySelector('#post-302') as HTMLElement;
    const scrollSpy = vi.fn();
    post302El.scrollIntoView = scrollSpy;
    const jump302Btn = host.querySelector('[data-testid="insight-jump-302"]') as HTMLButtonElement;
    await act(async () => {
      jump302Btn.click();
    });
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });

    // 6. Floor #post-302 deep-link one-click copy + Toast feedback
    const copyLinkBtn = host.querySelector('[data-testid="copy-floor-link-302"]') as HTMLButtonElement;
    expect(copyLinkBtn).not.toBeNull();
    await act(async () => {
      copyLinkBtn.click();
      await Promise.resolve();
    });
    expect(writeTextMock).toHaveBeenCalledWith(expect.stringMatching(/\/forum\/threads\/88#post-302$/));
    expect(document.body.textContent).toContain('已复制 #2 楼直链（#post-302）');

    // 7. Export RFC minutes (.md) button triggers Markdown file download + Toast
    const exportBtn = host.querySelector('[data-testid="export-rfc-md-btn"]') as HTMLButtonElement;
    expect(exportBtn).not.toBeNull();
    await act(async () => {
      exportBtn.click();
      await Promise.resolve();
    });
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain('已导出技术思辨纪要');

    // 8. Pin to /workspace research memo button writes idempotently + Toast
    const pinBtn = host.querySelector('[data-testid="pin-workspace-memo-btn"]') as HTMLButtonElement;
    expect(pinBtn).not.toBeNull();
    await act(async () => {
      pinBtn.click();
    });
    expect(pinBtn.getAttribute('aria-pressed')).toBe('true');
    expect(readWorkspaceMemos().length).toBe(1);
    expect(document.body.textContent).toContain('已钉入 /workspace 研究备忘');

    // Second click deduplicates cleanly
    await act(async () => {
      pinBtn.click();
    });
    expect(readWorkspaceMemos().length).toBe(1);
    expect(document.body.textContent).toContain('已自动去重');

    // Zero native alert() calls throughout
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });
});
