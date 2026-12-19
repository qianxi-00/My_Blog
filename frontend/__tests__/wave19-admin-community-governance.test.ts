import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminForumCategory, ForumReportedTarget } from '../api/adminOps';
import type { Comment, CommentAdminStats, ReportedComment } from '../api/comments';
import { sanitizeCsvCell } from '../utils/aihotTools';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockGetAdminForumThreads = vi.fn();
const mockGetForumReports = vi.fn();
const mockGetAdminForumCategories = vi.fn();

const mockGetCommentAdminStats = vi.fn();
const mockGetReportedComments = vi.fn();
const mockGetPendingComments = vi.fn();
const mockGetApprovedComments = vi.fn();

const mockApiGet = vi.fn();

vi.mock('../api/adminOps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/adminOps')>();
  return {
    ...actual,
    getAdminForumThreads: (...args: unknown[]) => mockGetAdminForumThreads(...args),
    getForumReports: (...args: unknown[]) => mockGetForumReports(...args),
    getAdminForumCategories: (...args: unknown[]) => mockGetAdminForumCategories(...args),
  };
});

vi.mock('../api/comments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/comments')>();
  return {
    ...actual,
    getCommentAdminStats: (...args: unknown[]) => mockGetCommentAdminStats(...args),
    getReportedComments: (...args: unknown[]) => mockGetReportedComments(...args),
    getPendingComments: (...args: unknown[]) => mockGetPendingComments(...args),
    getApprovedComments: (...args: unknown[]) => mockGetApprovedComments(...args),
  };
});

vi.mock('../api/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/config')>();
  return {
    ...actual,
    default: {
      ...actual.default,
      get: (...args: unknown[]) => mockApiGet(...args),
      put: vi.fn(),
      delete: vi.fn(),
      post: vi.fn(),
    },
  };
});

import { ToastProvider } from '../components/Toast';
import ForumManager, {
  AdminForumThreadWithSignals,
  buildForumThreadsCsv,
  buildForumThreadsJson,
  computeForumViewStats,
  filterForumThreads,
  FORUM_THREAD_SIGNALS,
  isForumThreadWithPoll,
} from '../pages/ForumManager';
import CommentManager, {
  buildCommentsAuditCsv,
  buildCommentsAuditJson,
  classifyCommentAuditSignals,
  COMMENT_AUDIT_SIGNALS,
  filterCommentsByAuditSignal,
  hasCodeOrFormulaSignal,
} from '../pages/CommentManager';
import SubscriberManager, {
  buildActiveSubscribersCsv,
  buildActiveSubscribersJson,
  computeSubscriberHealth,
  extractEmailDomain,
  filterSubscribers,
  Subscriber,
} from '../pages/SubscriberManager';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function makeSampleForumThreads(): AdminForumThreadWithSignals[] {
  return [
    {
      id: 401,
      category_id: 1,
      category_name: '系统架构',
      title: 'MLA vs GQA：长上下文推理显存瓶颈如何选型？',
      reply_count: 14,
      view_count: 820,
      like_count: 42,
      is_pinned: true,
      is_locked: false,
      is_featured: true,
      is_solved: true,
      is_hidden: false,
      has_poll: true,
      poll_total_votes: 56,
      author_nickname: 'alice_arch',
      author_display_name: 'Alice',
      created_at: '2026-12-18T10:00:00Z',
    },
    {
      id: 402,
      category_id: 2,
      category_name: '工程排错',
      title: '=HYPERLINK("https://evil.example","vLLM FP8 吞吐抖动排查")',
      reply_count: 6,
      view_count: 310,
      like_count: 15,
      is_pinned: false,
      is_locked: false,
      is_featured: false,
      is_solved: false,
      is_hidden: false,
      has_poll: false,
      poll_total_votes: 0,
      author_nickname: 'bob_cuda',
      author_display_name: 'Bob',
      created_at: '2026-12-19T08:00:00Z',
    },
    {
      id: 403,
      category_id: 1,
      category_name: '系统架构',
      title: '+SUM(A1:A9) 关于 MoE 路由均衡的立场讨论',
      reply_count: 10,
      view_count: 540,
      like_count: 28,
      is_pinned: false,
      is_locked: false,
      is_featured: true,
      is_solved: false,
      is_hidden: false,
      thread_kind: 'poll',
      poll_total_votes: 24,
      author_nickname: 'carol_ml',
      author_display_name: 'Carol',
      created_at: '2026-12-19T11:00:00Z',
    },
    {
      id: 404,
      category_id: 2,
      category_name: '工程排错',
      title: '@cmd SQLite WAL 只读沙箱挂载报错已修复',
      reply_count: 2,
      view_count: 120,
      like_count: 5,
      is_pinned: false,
      is_locked: true,
      is_featured: false,
      is_solved: true,
      is_hidden: false,
      has_poll: false,
      poll_total_votes: 0,
      author_nickname: 'dave_ops',
      author_display_name: 'Dave',
      created_at: '2026-12-17T06:00:00Z',
    },
  ];
}

function makeSampleForumCategories(): AdminForumCategory[] {
  return [
    {
      id: 1,
      name: '系统架构',
      slug: 'architecture',
      is_default: true,
      sort_order: 0,
      is_active: true,
      thread_count: 2,
    },
    {
      id: 2,
      name: '工程排错',
      slug: 'troubleshooting',
      is_default: false,
      sort_order: 1,
      is_active: true,
      thread_count: 2,
    },
  ];
}

function makeSampleComments(): Comment[] {
  return [
    {
      id: 501,
      target_type: 'hotspot',
      target_id: 101,
      target_title: 'DeepSeek MLA 架构推导',
      nickname: 'Lin',
      email: 'lin@example.com',
      content:
        '这个低秩投影推导非常清晰，补充一点：在 KV Cache 压缩后注意力分数计算依然可以通过吸收矩阵权重 $W_{UK}^T W_{UQ}$ 避免显式解压，在 H800 上吞吐能提升约 35%。',
      is_admin_reply: false,
      status: 'approved',
      like_count: 12,
      is_reported: false,
      created_at: '2026-12-19T08:00:00Z',
    },
    {
      id: 502,
      target_type: 'article',
      target_id: 201,
      target_title: 'FastAPI 连接池调优',
      nickname: 'Max',
      email: 'max@gmail.com',
      content: '写得真好！收藏了',
      is_admin_reply: false,
      status: 'approved',
      like_count: 1,
      is_reported: false,
      created_at: '2026-12-19T09:00:00Z',
    },
    {
      id: 503,
      target_type: 'article',
      target_id: 202,
      target_title: 'PyTorch CUDA Graph 实践',
      nickname: '=CMD("calc")',
      email: 'dev@github.com',
      content: '实测需要 `torch.cuda.synchronize()` 并在 warmup 后录制：\n```python\ndef capture(fn):\n  return fn()\n```',
      is_admin_reply: false,
      status: 'approved',
      like_count: 3,
      is_reported: false,
      created_at: '2026-12-19T10:00:00Z',
    },
    {
      id: 504,
      target_type: 'hotspot',
      target_id: 102,
      target_title: '端侧模型价格对比',
      nickname: '-2+3',
      email: '\t=IMPORTXML("http://evil")',
      content: '官方定价 $19 每月性价比还不错，但是延迟波动略大需要再观察。',
      is_admin_reply: false,
      status: 'approved',
      like_count: 7,
      is_reported: false,
      created_at: '2026-12-19T11:00:00Z',
    },
  ];
}

function makeSampleSubscribers(): Subscriber[] {
  const recentIso = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
  const oldIso = '2026-09-01T08:00:00Z';
  return [
    {
      id: 601,
      email: 'alice@gmail.com',
      is_active: true,
      is_frozen: false,
      subscribed_at: recentIso,
    },
    {
      id: 602,
      email: 'bob@qq.com',
      is_active: true,
      is_frozen: false,
      subscribed_at: recentIso,
    },
    {
      id: 603,
      email: '=1+1@qq.com',
      is_active: true,
      is_frozen: false,
      subscribed_at: oldIso,
    },
    {
      id: 604,
      email: '+SUM(A1)@gmail.com',
      is_active: true,
      is_frozen: false,
      subscribed_at: oldIso,
    },
    {
      id: 605,
      email: 'frozen.user@outlook.com',
      is_active: true,
      is_frozen: true,
      subscribed_at: oldIso,
      frozen_at: recentIso,
    },
    {
      id: 606,
      email: 'left.user@qq.com',
      is_active: false,
      is_frozen: false,
      subscribed_at: oldIso,
      unsubscribed_at: recentIso,
    },
  ];
}

describe('Wave 19 CSV formula-injection defense & governance ledger builders', () => {
  it('neutralizes = + - @ \\t payloads in sanitizeCsvCell and across Forum, Comment, and Subscriber CSV exporters', () => {
    expect(sanitizeCsvCell('=1+1')).toBe("'=1+1");
    expect(sanitizeCsvCell('+SUM(A1:A2)')).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@HYPERLINK("x")')).toBe('"\'@HYPERLINK(""x"")"');
    expect(sanitizeCsvCell('\t=CMD')).toBe("'\t=CMD");

    const forumCsv = buildForumThreadsCsv(makeSampleForumThreads());
    expect(forumCsv.startsWith('\uFEFF')).toBe(true);
    expect(forumCsv).toContain('"\'=HYPERLINK(""https://evil.example"",""vLLM FP8 吞吐抖动排查"")"');
    expect(forumCsv).toContain("'+SUM(A1:A9) 关于 MoE 路由均衡的立场讨论");
    expect(forumCsv).toContain("'@cmd SQLite WAL 只读沙箱挂载报错已修复");
    expect(forumCsv).toContain('/forum/threads/401');
    expect(forumCsv).not.toMatch(/,=[A-Z]/);

    const commentCsv = buildCommentsAuditCsv(makeSampleComments(), { tab: 'approved' });
    expect(commentCsv.startsWith('\uFEFF')).toBe(true);
    expect(commentCsv).toContain('"\'=CMD(""calc"")"');
    expect(commentCsv).toContain("'-2+3");
    expect(commentCsv).toContain('"\'\t=IMPORTXML(""http://evil"")"');
    expect(commentCsv).toContain('/hotspots/101');
    expect(commentCsv).toContain('/articles/201');

    const subscriberCsv = buildActiveSubscribersCsv(makeSampleSubscribers());
    expect(subscriberCsv.startsWith('\uFEFF')).toBe(true);
    expect(subscriberCsv).toContain("'=1+1@qq.com");
    expect(subscriberCsv).toContain("'+SUM(A1)@gmail.com");
    // Must only include active & non-frozen subscribers
    expect(subscriberCsv).not.toContain('frozen.user@outlook.com');
    expect(subscriberCsv).not.toContain('left.user@qq.com');
  });

  it('produces structured JSON backups for forum threads, comment audits, and active subscribers', () => {
    const fJson = JSON.parse(
      buildForumThreadsJson(makeSampleForumThreads(), {
        signal: 'poll',
        exportedAt: '2026-12-19T12:00:00Z',
      }),
    );
    expect(fJson.total).toBe(4);
    expect(fJson.summary.solve_rate_pct).toBe(50);
    expect(fJson.summary.avg_replies).toBe(8);
    expect(fJson.summary.poll_count).toBe(2);
    expect(fJson.items[0].frontend_url).toBe('/forum/threads/401');

    const cJson = JSON.parse(
      buildCommentsAuditJson(makeSampleComments(), {
        tab: 'approved',
        signal: 'code_math',
        exportedAt: '2026-12-19T12:00:00Z',
      }),
    );
    expect(cJson.total).toBe(4);
    expect(cJson.summary.deep_count).toBe(3);
    expect(cJson.summary.brief_count).toBe(1);
    expect(cJson.summary.code_math_count).toBe(2);

    const sJson = JSON.parse(
      buildActiveSubscribersJson(makeSampleSubscribers(), {
        exportedAt: '2026-12-19T12:00:00Z',
      }),
    );
    expect(sJson.total).toBe(4);
    expect(sJson.items.every((i: { status: string }) => i.status === 'active')).toBe(true);
    expect(sJson.top_domains[0].count).toBe(2);
  });
});

describe('Wave 19 pure classifiers, stats & domain aggregation logic', () => {
  it('filters forum threads by all 5 signals + 0ms local keyword and computes solve rate & avg replies', () => {
    const threads = makeSampleForumThreads();
    expect(FORUM_THREAD_SIGNALS.map((s) => s.id)).toEqual([
      'all',
      'solved',
      'unsolved',
      'pinned_featured',
      'poll',
    ]);
    expect(isForumThreadWithPoll(threads[0])).toBe(true);
    expect(isForumThreadWithPoll(threads[1])).toBe(false);
    expect(isForumThreadWithPoll(threads[2])).toBe(true);

    expect(filterForumThreads(threads, { signal: 'solved' }).map((t) => t.id)).toEqual([401, 404]);
    expect(filterForumThreads(threads, { signal: 'unsolved' }).map((t) => t.id)).toEqual([402, 403]);
    expect(filterForumThreads(threads, { signal: 'pinned_featured' }).map((t) => t.id)).toEqual([401, 403]);
    expect(filterForumThreads(threads, { signal: 'poll' }).map((t) => t.id)).toEqual([401, 403]);
    expect(filterForumThreads(threads, { keyword: 'carol' }).map((t) => t.id)).toEqual([403]);
    expect(filterForumThreads(threads, { keyword: 'MLA' }).map((t) => t.id)).toEqual([401]);

    const stats = computeForumViewStats(threads);
    expect(stats).toEqual({
      total: 4,
      solvedCount: 2,
      unsolvedCount: 2,
      pinnedFeaturedCount: 2,
      pollCount: 2,
      solveRatePct: 50,
      avgReplies: 8,
      totalReplies: 32,
      totalViews: 1790,
      totalLikes: 90,
    });
    expect(computeForumViewStats([]).solveRatePct).toBe(0);
    expect(computeForumViewStats([]).avgReplies).toBe(0);
  });

  it('classifies comments into deep (>=40 chars or high likes), brief (<15 chars), and code/formula without currency false positives', () => {
    const comments = makeSampleComments();
    expect(COMMENT_AUDIT_SIGNALS.map((s) => s.id)).toEqual(['all', 'deep', 'brief', 'code_math']);

    // Comment 501: long + high likes + LaTeX math
    expect(classifyCommentAuditSignals(comments[0])).toMatchObject({
      deep: true,
      brief: false,
      codeMath: true,
    });
    // Comment 502: short (<15 chars), plain text
    expect(classifyCommentAuditSignals(comments[1])).toMatchObject({
      deep: false,
      brief: true,
      codeMath: false,
    });
    // Comment 503: fenced python + inline code
    expect(classifyCommentAuditSignals(comments[2])).toMatchObject({
      deep: true,
      brief: false,
      codeMath: true,
    });
    // Comment 504: high likes (7 >= 5), plain "$19" price should NOT trigger code_math
    expect(hasCodeOrFormulaSignal(comments[3].content)).toBe(false);
    expect(classifyCommentAuditSignals(comments[3])).toMatchObject({
      deep: true,
      brief: false,
      codeMath: false,
    });

    expect(filterCommentsByAuditSignal(comments, 'deep').map((c) => c.id)).toEqual([501, 503, 504]);
    expect(filterCommentsByAuditSignal(comments, 'brief').map((c) => c.id)).toEqual([502]);
    expect(filterCommentsByAuditSignal(comments, 'code_math').map((c) => c.id)).toEqual([501, 503]);
  });

  it('aggregates subscriber health rates and Top email domain distribution accurately', () => {
    expect(extractEmailDomain('User@GMAIL.COM ')).toBe('gmail.com');
    expect(extractEmailDomain('invalid-email')).toBe('unknown');

    const subs = makeSampleSubscribers();
    const health = computeSubscriberHealth(subs, 5);
    expect(health.total).toBe(6);
    expect(health.active).toBe(4);
    expect(health.frozen).toBe(1);
    expect(health.inactive).toBe(1);
    expect(health.activeRatePct).toBe(67);
    expect(health.unsubscribeRatePct).toBe(17);
    expect(health.topDomains).toEqual([
      { domain: 'qq.com', count: 3, pct: 50 },
      { domain: 'gmail.com', count: 2, pct: 33 },
      { domain: 'outlook.com', count: 1, pct: 17 },
    ]);

    expect(filterSubscribers(subs, { filter: 'active', domain: 'qq.com' }).map((s) => s.id)).toEqual([
      602,
      603,
    ]);
    expect(filterSubscribers(subs, { filter: 'inactive' }).map((s) => s.id)).toEqual([606]);
    expect(filterSubscribers(subs, { keyword: 'alice' }).map((s) => s.id)).toEqual([601]);
  });
});

describe('Wave 19 interactive DOM rendering for ForumManager, CommentManager & SubscriberManager', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    mockGetAdminForumThreads.mockReset();
    mockGetForumReports.mockReset();
    mockGetAdminForumCategories.mockReset();
    mockGetCommentAdminStats.mockReset();
    mockGetReportedComments.mockReset();
    mockGetPendingComments.mockReset();
    mockGetApprovedComments.mockReset();
    mockApiGet.mockReset();

    URL.createObjectURL = vi.fn(() => 'blob:mock-governance-export');
    URL.revokeObjectURL = vi.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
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
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('ForumManager renders signal capsules, solve rate & avg replies stats, 0ms search, inspect links & exports', async () => {
    const threads = makeSampleForumThreads();
    const reports: ForumReportedTarget[] = [];
    mockGetForumReports.mockResolvedValue(reports);
    mockGetAdminForumCategories.mockResolvedValue(makeSampleForumCategories());
    mockGetAdminForumThreads.mockResolvedValue({
      data: threads,
      total: threads.length,
      page: 1,
      page_size: 20,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/forum?tab=threads'] },
          React.createElement(ToastProvider, null, React.createElement(ForumManager)),
        ),
      );
    });

    expect(document.title).toBe('论坛管理 · DevLog 后台');

    // View stats bar shows 50% solve rate and 8.0 avg replies
    const statsBar = container!.querySelector('[data-testid="forum-view-stats-bar"]');
    expect(statsBar?.textContent).toContain('解决率 50%');
    expect(statsBar?.textContent).toContain('均回复 8.0');

    // Quick inspect link to /forum/threads/401
    const inspectLink = container!.querySelector<HTMLAnchorElement>('[data-testid="forum-inspect-link-401"]');
    expect(inspectLink?.getAttribute('href')).toBe('/forum/threads/401');
    expect(inspectLink?.getAttribute('target')).toBe('_blank');

    // Click 📊 含立场投票 -> narrows to #401 and #403 (avg replies = (14+10)/2 = 12.0)
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="forum-signal-poll"]')!.click();
    });
    expect(container!.querySelector('[data-testid="forum-view-stats-bar"]')?.textContent).toContain('均回复 12.0');
    expect(container!.textContent).toContain('MLA vs GQA');
    expect(container!.textContent).toContain('MoE 路由均衡');
    expect(container!.textContent).not.toContain('vLLM FP8 吞吐抖动排查');

    // 0ms local instant filter by author "Carol"
    const searchInput = container!.querySelector<HTMLInputElement>('input[placeholder*="瞬时检索"]')!;
    await act(async () => {
      setInputValue(searchInput, 'Carol');
    });
    expect(container!.textContent).toContain('MoE 路由均衡');
    expect(container!.textContent).not.toContain('MLA vs GQA');

    // Export CSV & JSON
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="forum-export-csv-btn"]')!.click();
      container!.querySelector<HTMLButtonElement>('[data-testid="forum-export-json-btn"]')!.click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it('CommentManager renders multi-dimensional audit signals, 0ms keyword filter, and CSV/JSON exports', async () => {
    const comments = makeSampleComments();
    const stats: CommentAdminStats = { total: 4, approved: 4, pending: 0, reported: 0 };
    const reported: ReportedComment[] = [];
    mockGetCommentAdminStats.mockResolvedValue(stats);
    mockGetReportedComments.mockResolvedValue(reported);
    mockGetPendingComments.mockResolvedValue({ data: [], total: 0, page: 1, page_size: 100 });
    mockGetApprovedComments.mockResolvedValue({
      data: comments,
      total: comments.length,
      page: 1,
      page_size: 100,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/comments'] },
          React.createElement(ToastProvider, null, React.createElement(CommentManager)),
        ),
      );
    });

    expect(document.title).toBe('评论管理 · DevLog 后台');

    // Switch to 已通过 tab
    const approvedTabBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('已通过'),
    )!;
    await act(async () => {
      approvedTabBtn.click();
    });

    // Click 💻 含代码/公式探讨
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="comment-signal-code_math"]')!.click();
    });
    expect(container!.textContent).toContain('DeepSeek MLA 架构推导');
    expect(container!.textContent).toContain('PyTorch CUDA Graph 实践');
    expect(container!.textContent).not.toContain('写得真好！收藏了');

    // Switch to ⚡ 简短互动 (<15字)
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="comment-signal-brief"]')!.click();
    });
    expect(container!.textContent).toContain('写得真好！收藏了');
    expect(container!.textContent).not.toContain('PyTorch CUDA Graph 实践');

    // Reset to all & 0ms search
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="comment-signal-all"]')!.click();
    });
    const searchInput = container!.querySelector<HTMLInputElement>('input[placeholder*="搜索昵称"]')!;
    await act(async () => {
      setInputValue(searchInput, 'CUDA');
    });
    expect(container!.textContent).toContain('PyTorch CUDA Graph 实践');
    expect(container!.textContent).not.toContain('写得真好！收藏了');

    // Export CSV & JSON
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="comment-export-csv-btn"]')!.click();
      container!.querySelector<HTMLButtonElement>('[data-testid="comment-export-json-btn"]')!.click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it('SubscriberManager renders health strip, Top email domains, domain & status filtering, and CSV/JSON exports', async () => {
    mockApiGet.mockResolvedValue({ data: makeSampleSubscribers() });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/subscribers'] },
          React.createElement(ToastProvider, null, React.createElement(SubscriberManager)),
        ),
      );
    });

    expect(document.title).toBe('订阅管理 · DevLog 后台');

    const healthBar = container!.querySelector('[data-testid="subscriber-health-bar"]');
    expect(healthBar?.textContent).toContain('活跃 4 (67%)');
    expect(healthBar?.textContent).toContain('退订 1 (17%)');
    expect(healthBar?.textContent).toContain('@qq.com');
    expect(healthBar?.textContent).toContain('@gmail.com');

    // Click @gmail.com domain capsule -> narrows table to gmail subscribers
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="subscriber-domain-gmail.com"]')!.click();
    });
    expect(container!.textContent).toContain('alice@gmail.com');
    expect(container!.textContent).not.toContain('bob@qq.com');

    // Clear domain filter and click inactive health pill -> shows unsubscribed user
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="subscriber-domain-clear-btn"]')!.click();
      container!.querySelector<HTMLButtonElement>('[data-testid="subscriber-health-inactive-btn"]')!.click();
    });
    expect(container!.textContent).toContain('left.user@qq.com');
    expect(container!.textContent).not.toContain('alice@gmail.com');

    // Export active CSV & JSON
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="subscriber-export-csv-btn"]')!.click();
      container!.querySelector<HTMLButtonElement>('[data-testid="subscriber-export-json-btn"]')!.click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });
});

describe('Wave 19 AST Rules-of-Hooks (React #310), zero-alert, title & flex-wrap guards', () => {
  const TARGETS: Array<{ file: string; title: string }> = [
    { file: 'ForumManager.tsx', title: '论坛管理 · DevLog 后台' },
    { file: 'CommentManager.tsx', title: '评论管理 · DevLog 后台' },
    { file: 'SubscriberManager.tsx', title: '订阅管理 · DevLog 后台' },
  ];
  const HOOK_NAMES = new Set([
    'useState',
    'useEffect',
    'useMemo',
    'useCallback',
    'useRef',
    'useContext',
    'usePageMeta',
  ]);

  function scanHooksAst(fileName: string, source: string): string[] {
    const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const collectDirectHooks = (node: ts.Node, out: string[]) => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        if (ts.isIdentifier(expr) && HOOK_NAMES.has(expr.text)) out.push(expr.text);
      }
      ts.forEachChild(node, (child) => collectDirectHooks(child, out));
    };

    const hasDirectReturn = (node: ts.Node): boolean => {
      let found = false;
      const walk = (n: ts.Node) => {
        if (found || ts.isFunctionLike(n) || ts.isClassLike(n)) return;
        if (ts.isReturnStatement(n)) {
          found = true;
          return;
        }
        ts.forEachChild(n, walk);
      };
      walk(node);
      return found;
    };

    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !/^[A-Z]/.test(decl.name.text) || !decl.initializer) continue;
        if (!ts.isArrowFunction(decl.initializer) || !ts.isBlock(decl.initializer.body)) continue;
        let seenReturn = false;
        for (const s of decl.initializer.body.statements) {
          if (seenReturn) {
            const hooks: string[] = [];
            collectDirectHooks(s, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:after-return:${h}`);
          }
          if (ts.isIfStatement(s)) {
            const hooks: string[] = [];
            collectDirectHooks(s.thenStatement, hooks);
            if (s.elseStatement) collectDirectHooks(s.elseStatement, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:inside-if:${h}`);
            if (hasDirectReturn(s)) seenReturn = true;
          } else if (ts.isReturnStatement(s)) {
            seenReturn = true;
          }
        }
      }
    }
    return violations;
  }

  for (const { file, title } of TARGETS) {
    it(`${file} obeys Rules-of-Hooks, has zero native alert/confirm/prompt, keeps dynamic title & uses flex-wrap actions`, () => {
      const source = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', file), 'utf8');
      expect(scanHooksAst(file, source)).toEqual([]);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)?alert\s*\(/);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)confirm\s*\(/);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)prompt\s*\(/);
      expect(source).toContain(`document.title = '${title}'`);
      expect(source).toContain('document.title = prevTitle');
      expect(source).toContain('flex flex-wrap items-center gap-2');
    });
  }
});
