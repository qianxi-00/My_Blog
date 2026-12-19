import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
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
  default: ({
    children,
    allowHtml,
    allowCompactComponents,
  }: {
    children: string;
    allowHtml?: boolean;
    allowCompactComponents?: boolean;
  }) =>
    React.createElement(
      'div',
      {
        'data-testid': 'mock-markdown',
        'data-allow-html': String(allowHtml),
        'data-compact-components': String(Boolean(allowCompactComponents)),
      },
      children,
    ),
}));

import { ToastProvider } from '../components/Toast';
import ForumHome from '../pages/ForumHome';
import ForumThreadDetailPage, {
  buildForumCitationMarkdown,
  buildForumSharePosterPayload,
  FORUM_TRACKED_STORAGE_KEY,
  ForumThreadDetailV2,
  getLeadingPollSummary,
  isPostOpAuthor,
  isSiteAuthorRole,
  readTrackedThreadsFromStorage,
  toggleTrackedThreadInStorage,
} from '../pages/ForumThreadDetail';
import ForumNewThread, { THREAD_KIND_TEMPLATES } from '../pages/ForumNewThread';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeSampleThread(overrides: Partial<ForumThreadDetailV2> = {}): ForumThreadDetailV2 {
  return {
    id: 42,
    category_id: 1,
    category_name: 'LLM 推理与架构',
    title: 'MLA 与 GQA 在 128K 长上下文下的 KV Cache 显存权衡',
    reply_count: 3,
    view_count: 1280,
    like_count: 27,
    viewer_liked: false,
    is_pinned: false,
    is_locked: false,
    is_featured: true,
    is_solved: true,
    accepted_post_id: 202,
    thread_kind: '架构思辨',
    user_id: 101,
    username: 'alice',
    author_nickname: 'alice',
    author_display_name: 'Alice',
    author_role: 'user',
    created_at: '2026-12-18T10:00:00Z',
    last_post_at: '2026-12-19T12:00:00Z',
    poll: {
      question: '128K 生产部署你更偏好哪种注意力缓存路线？',
      total_votes: 50,
      viewer_vote: 0,
      options: [
        { index: 0, label: 'MLA 低秩压缩', votes: 34, percent: 68.0 },
        { index: 1, label: 'GQA + FP8 KV Cache', votes: 16, percent: 32.0 },
      ],
    },
    ...overrides,
  };
}

describe('Wave 10 Forum 3.0 security hygiene & React Hook ordering', () => {
  const TARGET_FILES = [
    'pages/ForumHome.tsx',
    'pages/ForumThreadDetail.tsx',
    'pages/ForumNewThread.tsx',
  ];

  it('contains ZERO real IPs, internal ports, private paths, or secret env names', () => {
    for (const rel of TARGET_FILES) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), 'utf-8');
      expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
      expect(src).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
      expect(src).not.toMatch(/\/data\/blog|\/var\/www|\/etc\/nginx|\/root\/|\/workspace\/corpus/);
      expect(src).not.toMatch(
        /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
      );
    }
  });

  it('strictly enforces allowHtml={false} on all Markdown renders (XSS redline)', () => {
    for (const rel of ['pages/ForumThreadDetail.tsx', 'pages/ForumNewThread.tsx']) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), 'utf-8');
      const matches = src.match(/<LazyMarkdownContent[\s\S]*?>/g) || [];
      expect(matches.length).toBeGreaterThan(0);
      for (const tag of matches) {
        expect(tag).toContain('allowHtml={false}');
      }
    }
  });

  it('ensures NO React hook appears after any early return in all 3 forum pages', () => {
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|Navigate|Params|SearchParams|Toast|Auth|Confirm)\s*(?:<[^>]*>)?\s*\(/;

    for (const rel of TARGET_FILES) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), 'utf-8');
      const lines = src.split(/\r?\n/);
      const compStart = lines.findIndex((line) => /^const\s+Forum\w+\s*:\s*React\.FC/.test(line));
      expect(compStart).toBeGreaterThanOrEqual(0);

      let firstEarlyReturnLine = -1;
      for (let i = compStart + 1; i < lines.length; i += 1) {
        const line = lines[i];
        if (/^};/.test(line)) break;
        if (firstEarlyReturnLine === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(line)) {
          const snippet = lines.slice(i, i + 4).join('\n');
          if (/\breturn\s*(?:\(|<|null\b)/.test(snippet)) {
            firstEarlyReturnLine = i;
            continue;
          }
        }
        if (firstEarlyReturnLine !== -1 && HOOK_CALL_RE.test(line)) {
          throw new Error(
            `React Error #310 hazard in ${rel}:${i + 1}: Hook "${line.trim()}" appears after early return at line ${firstEarlyReturnLine + 1}`,
          );
        }
      }
    }
  });
});

describe('Wave 10 Forum 3.0 pure helpers & posting templates', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('accurately identifies OP authors and site-author/admin roles', () => {
    expect(isPostOpAuthor({ user_id: 101 }, { floor: 1, user_id: 101 }, true)).toBe(true);
    expect(isPostOpAuthor({ user_id: 101 }, { floor: 3, user_id: 101 }, false)).toBe(true);
    expect(isPostOpAuthor({ user_id: 101 }, { floor: 2, user_id: 202 }, false)).toBe(false);
    expect(isPostOpAuthor({ user_id: null }, { floor: 2, user_id: null }, false)).toBe(false);

    expect(isSiteAuthorRole('super_admin', false)).toBe(true);
    expect(isSiteAuthorRole('admin', false)).toBe(true);
    expect(isSiteAuthorRole('user', true)).toBe(true);
    expect(isSiteAuthorRole('user', false)).toBe(false);
  });

  it('builds share poster payload & citation including leading poll conclusion and canonical URL', () => {
    const thread = makeSampleThread();
    const firstPost = {
      id: 201,
      thread_id: 42,
      floor: 1,
      user_id: 101,
      nickname: 'alice',
      content: '对比 MLA 与 GQA 在 128K 序列下的显存占用与解码带宽。',
      is_admin_post: false,
      like_count: 10,
      created_at: '2026-12-18T10:00:00Z',
    };
    const url = 'https://blog.qianxi7988.me/forum/threads/42';

    const leading = getLeadingPollSummary(thread.poll);
    expect(leading).toContain('MLA 低秩压缩');
    expect(leading).toContain('68.0%');
    expect(leading).toContain('34/50');

    const payload = buildForumSharePosterPayload(thread, firstPost, url);
    expect(payload.title).toBe(thread.title);
    expect(payload.category).toBe('架构思辨');
    expect(payload.url).toBe(url);
    expect(payload.subtitle).toContain('MLA 低秩压缩');
    expect(payload.quote).toContain('MLA 低秩压缩');
    expect(payload.metrics.some((m) => m.label === '投票' && m.value === 50)).toBe(true);

    const citation = buildForumCitationMarkdown(thread, url);
    expect(citation).toContain(`[${thread.title}](${url})`);
    expect(citation).toContain('MLA 低秩压缩');
  });

  it('persists and toggles tracked forum threads in localStorage', () => {
    const snap = {
      id: 42,
      category_id: 1,
      title: 'MLA vs GQA',
      reply_count: 3,
      view_count: 120,
      like_count: 8,
      author_nickname: 'alice',
      created_at: '2026-12-18T10:00:00Z',
      tracked_at: '2026-12-19T10:00:00Z',
    };
    const added = toggleTrackedThreadInStorage(snap);
    expect(added.tracked).toBe(true);
    expect(readTrackedThreadsFromStorage().map((t) => t.id)).toEqual([42]);

    const removed = toggleTrackedThreadInStorage(snap);
    expect(removed.tracked).toBe(false);
    expect(readTrackedThreadsFromStorage()).toEqual([]);
  });

  it('defines structured Markdown skeletons for all 4 thread kinds', () => {
    const kinds = ['架构思辨', '论文复现', '性能调优', '开源Show'] as const;
    for (const kind of kinds) {
      const tpl = THREAD_KIND_TEMPLATES[kind];
      expect(tpl).toBeDefined();
      expect(tpl.body.length).toBeGreaterThan(80);
      expect(tpl.body).toContain('## ');
    }
    expect(THREAD_KIND_TEMPLATES['论文复现'].body).toContain('复现环境');
    expect(THREAD_KIND_TEMPLATES['论文复现'].body).toContain('超参配置');
    expect(THREAD_KIND_TEMPLATES['论文复现'].body).toContain('观察到的异常指标');
    expect(THREAD_KIND_TEMPLATES['论文复现'].body).toContain('核心疑问');
    expect(THREAD_KIND_TEMPLATES['性能调优'].body).toContain('TTFT');
  });
});

describe('Wave 10 Forum 3.0 UI integration', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    apiGetMock.mockReset();
    apiPostMock.mockReset();
    getForumCategoriesMock.mockReset();
    getForumThreadPostsMock.mockReset();
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
  });

  it('renders OP / Site Author badges, accepted answer jump anchor, share poster event & track toggle in ForumThreadDetail', async () => {
    const thread = makeSampleThread();
    apiGetMock.mockResolvedValue({ data: thread });
    getForumThreadPostsMock.mockResolvedValue({
      data: [
        {
          id: 201,
          thread_id: 42,
          floor: 1,
          user_id: 101,
          username: 'alice',
          nickname: 'alice',
          author_display_name: 'Alice',
          author_role: 'user',
          content: '主帖问题：$$\\text{KV}_{\\text{MLA}} \\ll \\text{KV}_{\\text{GQA}}$$',
          is_admin_post: false,
          like_count: 12,
          created_at: '2026-12-18T10:00:00Z',
        },
        {
          id: 202,
          thread_id: 42,
          floor: 2,
          user_id: 1,
          username: 'qianxi',
          nickname: '千禧',
          author_display_name: '千禧',
          author_role: 'super_admin',
          content: '```python\nprint("MLA projection")\n```',
          is_admin_post: true,
          like_count: 25,
          created_at: '2026-12-18T11:00:00Z',
        },
        {
          id: 203,
          thread_id: 42,
          floor: 3,
          user_id: 101,
          username: 'alice',
          nickname: 'alice',
          author_display_name: 'Alice',
          author_role: 'user',
          content: '感谢站长回复，补充一下压测日志！',
          is_admin_post: false,
          like_count: 4,
          created_at: '2026-12-18T12:00:00Z',
        },
      ],
      total: 3,
      total_pages: 1,
    });

    const posterEvents: CustomEvent[] = [];
    const onPoster = (ev: Event) => posterEvents.push(ev as CustomEvent);
    window.addEventListener('devlog:open-share-poster', onPoster);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/forum/threads/42'] },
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
    });

    // 1. OP badge on floor #1 and OP reply floor #3, Site Author badge on floor #2
    const opBadges = host.querySelectorAll('[data-badge="op"]');
    expect(opBadges.length).toBe(2);
    expect(opBadges[0].textContent).toContain('楼主 OP');

    const siteAuthorBadges = host.querySelectorAll('[data-badge="site-author"]');
    expect(siteAuthorBadges.length).toBeGreaterThanOrEqual(1);
    expect(siteAuthorBadges[0].textContent).toContain('站长 · Author');

    // 2. Accepted answer smooth jump button
    const jumpLink = Array.from(host.querySelectorAll('a')).find((el) =>
      el.textContent?.includes('✅ 查看已采纳最佳解答 ↓'),
    );
    expect(jumpLink).toBeTruthy();
    const acceptedEl = host.querySelector('#post-202') as HTMLElement;
    expect(acceptedEl).toBeTruthy();
    const scrollSpy = vi.fn();
    acceptedEl.scrollIntoView = scrollSpy;
    await act(async () => {
      jumpLink!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(scrollSpy).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });

    // 3. Reply floors enable full Markdown custom components while keeping allowHtml=false
    const markdownNodes = Array.from(host.querySelectorAll('[data-testid="mock-markdown"]'));
    expect(markdownNodes.length).toBe(3);
    for (const node of markdownNodes) {
      expect(node.getAttribute('data-allow-html')).toBe('false');
      expect(node.getAttribute('data-compact-components')).toBe('true');
    }

    // 4. Share poster button dispatches devlog:open-share-poster with poll leader & URL
    const posterBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('生成思辨海报'),
    );
    expect(posterBtn).toBeTruthy();
    await act(async () => {
      posterBtn!.click();
    });
    expect(posterEvents.length).toBe(1);
    expect(posterEvents[0].detail.title).toBe(thread.title);
    expect(posterEvents[0].detail.category).toBe('架构思辨');
    expect(posterEvents[0].detail.quote).toContain('MLA 低秩压缩');
    expect(posterEvents[0].detail.url).toContain('/forum/threads/42');

    // 5. Track toggle button persists to localStorage
    const trackBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('追踪此议题'),
    );
    expect(trackBtn).toBeTruthy();
    await act(async () => {
      trackBtn!.click();
    });
    expect(readTrackedThreadsFromStorage().map((t) => t.id)).toEqual([42]);
    expect(host.textContent).toContain('已追踪议题');

    window.removeEventListener('devlog:open-share-poster', onPoster);
    await act(async () => {
      root.unmount();
    });
  });

  it('filters locally tracked threads in ForumHome via "⭐ 我追踪的议题"', async () => {
    window.localStorage.setItem(
      FORUM_TRACKED_STORAGE_KEY,
      JSON.stringify([
        {
          id: 999,
          category_id: 2,
          category_name: '强化学习',
          title: 'GRPO 无 Critic 训练不稳定排查清单',
          reply_count: 8,
          view_count: 512,
          like_count: 19,
          is_solved: true,
          thread_kind: '论文复现',
          author_nickname: '千禧',
          author_display_name: '千禧',
          author_role: 'super_admin',
          created_at: '2026-12-17T08:00:00Z',
          last_post_at: '2026-12-19T09:00:00Z',
          tracked_at: '2026-12-19T10:00:00Z',
        },
      ]),
    );

    getForumCategoriesMock.mockResolvedValue([
      { id: 1, name: 'LLM 架构', thread_count: 5 },
      { id: 2, name: '强化学习', thread_count: 3 },
    ]);
    apiGetMock.mockImplementation((url: string) => {
      if (url === '/forum/pulse') {
        return Promise.resolve({
          data: {
            total_threads: 8,
            solved_threads: 4,
            unanswered_threads: 1,
            poll_threads: 2,
            active_categories: 2,
            total_replies: 24,
            kind_counts: { 论文复现: 3 },
          },
        });
      }
      return Promise.resolve({
        data: {
          data: [
            {
              id: 100,
              category_id: 1,
              category_name: 'LLM 架构',
              title: '普通未追踪的首页讨论帖',
              reply_count: 1,
              view_count: 30,
              like_count: 2,
              author_nickname: 'bob',
              author_role: 'user',
              created_at: '2026-12-19T08:00:00Z',
            },
          ],
          total: 1,
          total_pages: 1,
        },
      });
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/forum'] },
          React.createElement(ToastProvider, null, React.createElement(ForumHome)),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(host.textContent).toContain('普通未追踪的首页讨论帖');
    const trackedFilterBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('⭐ 我追踪的议题'),
    );
    expect(trackedFilterBtn).toBeTruthy();

    await act(async () => {
      trackedFilterBtn!.click();
    });

    expect(host.textContent).toContain('GRPO 无 Critic 训练不稳定排查清单');
    expect(host.textContent).not.toContain('普通未追踪的首页讨论帖');
    expect(host.textContent).toContain('站长 · Author');

    await act(async () => {
      root.unmount();
    });
  });

  it('fills structured Markdown skeleton on one click and protects custom content in ForumNewThread', async () => {
    getForumCategoriesMock.mockResolvedValue([
      { id: 1, name: '技术讨论', is_default: true, thread_count: 10 },
    ]);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/forum/new'] },
          React.createElement(ToastProvider, null, React.createElement(ForumNewThread)),
        ),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    // Click quick template pill for 论文复现
    const reproBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('论文复现骨架'),
    );
    expect(reproBtn).toBeTruthy();
    await act(async () => {
      reproBtn!.click();
    });

    const textarea = host.querySelector('#thread-content') as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    expect(textarea.value).toContain('## 2. 复现环境');
    expect(textarea.value).toContain('## 3. 超参配置');
    expect(textarea.value).toContain('## 4. 观察到的异常指标');

    // Type custom content and click fill again -> should show non-destructive prompt instead of overwriting silently
    const nativeValueSetter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      nativeValueSetter?.call(textarea, '我手写的实验日志');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const fillSelectedBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('一键填充「论文复现」发帖骨架'),
    );
    expect(fillSelectedBtn).toBeTruthy();
    await act(async () => {
      fillSelectedBtn!.click();
    });

    expect(host.textContent).toContain('正文已有自定义内容');
    const appendBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('追加到末尾'),
    );
    expect(appendBtn).toBeTruthy();
    await act(async () => {
      appendBtn!.click();
    });

    expect(textarea.value).toContain('我手写的实验日志');
    expect(textarea.value).toContain('## 2. 复现环境');

    await act(async () => {
      root.unmount();
    });
  });
});
