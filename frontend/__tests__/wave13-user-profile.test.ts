import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockGetPublicUser = vi.fn();
const mockGetMyArticles = vi.fn();
const mockAuthState = {
  user: {
    id: 1,
    username: 'qianxi',
    display_name: '千禧',
    email: 'private@example.com',
    avatar_url: '',
    bio: '大模型与推理引擎研究者',
    role: 'super_admin' as const,
    email_verified: true,
    has_password: true,
    username_customized: true,
    created_at: '2026-01-01T00:00:00Z',
  },
  isAuthenticated: true,
  isLoading: false,
  refreshAdmin: vi.fn().mockResolvedValue(undefined),
  login: vi.fn(),
  logout: vi.fn(),
};

vi.mock('../api/users', () => ({
  getPublicUser: (...args: unknown[]) => mockGetPublicUser(...args),
  getMyArticles: (...args: unknown[]) => mockGetMyArticles(...args),
  updateCurrentUser: vi.fn().mockResolvedValue({}),
  uploadAvatar: vi.fn().mockResolvedValue({ url: '/uploads/avatar.png', filename: 'avatar.png', size: 100 }),
  deleteMyArticle: vi.fn().mockResolvedValue(undefined),
  submitMyArticle: vi.fn().mockResolvedValue({}),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => mockAuthState,
}));

import { ToastProvider } from '../components/Toast';
import AuthorPage from '../pages/AuthorPage';
import UserCenter from '../pages/UserCenter';
import {
  PII_FIELD_DENYLIST,
  buildResearcherSharePosterPayload,
  computeResearcherImpact,
  filterAndSortArticles,
  filterThreads,
  normalizeSocialLinks,
  redactPiiText,
  sanitizePublicProfile,
} from '../components/user/researcherProfile';
import type { SharePosterPayload } from '../components/SharePosterModal';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function buildMockRawProfile(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    username: 'dr_tensor',
    display_name: '张量研究员',
    avatar_url: '',
    bio: '专注 LLM 推理优化、KV Cache 压缩与分布式训练系统。',
    role: 'admin',
    github: 'dr-tensor',
    bilibili: '12345678',
    website: 'https://tensor.example.org',
    created_at: '2026-02-14T08:00:00Z',
    // 模拟恶意/遗留响应意外夹带 PII 字段，测试零 PII 守卫是否彻底剥离
    email: 'secret-leak@internal.example.com',
    qq: '987654321',
    wechat: 'wx_secret_id_99',
    phone: '13800138000',
    password_hash: '$2b$12$fakehash',
    last_login_at: '2026-12-19T12:00:00Z',
    articles: [
      {
        id: 101,
        title: 'PagedAttention 源码精读与显存碎片治理',
        summary: '深入分析 vLLM 的 Block Manager 与 KV Cache 零拷贝机制。',
        category: '推理优化',
        tags: [{ id: 1, name: 'vLLM' }, { id: 2, name: 'KV-Cache' }],
        published_at: '2026-11-10T10:00:00Z',
        read_time_minutes: 12,
        view_count: 1850,
        like_count: 42,
        comment_count: 9,
      },
      {
        id: 102,
        title: 'DeepSeek MLA 架构数学推导与工程落地',
        summary: '低秩键值联合压缩如何在长上下文场景将显存占用降低 80%。',
        category: '模型架构',
        tags: [{ id: 3, name: 'MLA' }, { id: 4, name: 'Attention' }],
        published_at: '2026-12-05T10:00:00Z',
        read_time_minutes: 15,
        view_count: 620,
        like_count: 88,
        comment_count: 14,
      },
      {
        id: 103,
        title: 'FP8 量化在 H100 Tensor Core 的吞吐基准实测',
        summary: '对比 FP16 / BF16 / FP8 W8A8 在不同 Batch Size 下的端到端延迟。',
        category: '推理优化',
        tags: ['FP8', 'CUDA'],
        published_at: '2026-10-01T10:00:00Z',
        read_time_minutes: 8,
        view_count: 3400,
        like_count: 65,
        comment_count: 6,
      },
    ],
    threads: [
      {
        id: 201,
        category_id: 2,
        category_name: '工程排坑',
        title: 'NCCL AllReduce 在多机 InfiniBand 下偶发超时排查记录',
        reply_count: 11,
        view_count: 430,
        like_count: 19,
        is_solved: true,
        created_at: '2026-12-01T09:00:00Z',
        last_post_at: '2026-12-02T14:00:00Z',
      },
      {
        id: 202,
        category_id: 3,
        category_name: '论文精读',
        title: '关于 Speculative Decoding 树状草稿验证接受率的讨论',
        reply_count: 5,
        view_count: 210,
        like_count: 8,
        is_solved: false,
        created_at: '2026-12-10T09:00:00Z',
        last_post_at: '2026-12-11T10:00:00Z',
      },
    ],
    prompts: [
      {
        id: 301,
        title: 'CUDA Kernel 性能瓶颈逐行诊断提示词',
        description: '从 Warp Divergence 与 Bank Conflict 角度给出优化建议',
        category: '工程代码',
        use_count: 120,
        like_count: 15,
        created_at: '2026-11-20T08:00:00Z',
      },
    ],
    stats: {
      articles: 3,
      threads: 2,
      prompts: 1,
    },
    ...overrides,
  };
}

describe('Wave 13 researcherProfile pure engine (Zero-PII Guard, Social Links, Impact, Filter/Sort, Poster)', () => {
  it('strips all PII fields from raw profile payload while preserving safe public data', () => {
    const raw = buildMockRawProfile();
    const sanitized = sanitizePublicProfile(raw as unknown as Parameters<typeof sanitizePublicProfile>[0]);
    const sanitizedRecord = sanitized as unknown as Record<string, unknown>;

    for (const key of PII_FIELD_DENYLIST) {
      expect(sanitizedRecord[key]).toBeUndefined();
    }
    expect(sanitized.username).toBe('dr_tensor');
    expect(sanitized.display_name).toBe('张量研究员');
    expect(sanitized.articles).toHaveLength(3);
    expect(sanitized.threads).toHaveLength(2);
    expect(sanitized.prompts).toHaveLength(1);
    expect(sanitized.stats).toEqual({ articles: 3, threads: 2, prompts: 1 });
  });

  it('normalizes valid social handles/URLs and blocks XSS protocols', () => {
    const safe = normalizeSocialLinks({
      github: 'dr-tensor',
      bilibili: '12345678',
      website: 'https://tensor.example.org/lab',
    });
    expect(safe).toEqual([
      {
        key: 'github',
        label: 'GitHub',
        href: 'https://github.com/dr-tensor',
        display: 'dr-tensor',
      },
      {
        key: 'bilibili',
        label: 'Bilibili',
        href: 'https://space.bilibili.com/12345678',
        display: 'UID 12345678',
      },
      {
        key: 'website',
        label: '个人站点',
        href: 'https://tensor.example.org/lab',
        display: 'tensor.example.org/lab',
      },
    ]);

    const unsafe = normalizeSocialLinks({
      github: 'javascript:alert(1)',
      bilibili: 'data:text/html,<script>alert(1)</script>',
      website: 'vbscript:msgbox(1)',
    });
    expect(unsafe).toHaveLength(0);
  });

  it('computes researcher impact metrics and top domains accurately', () => {
    const profile = sanitizePublicProfile(
      buildMockRawProfile() as unknown as Parameters<typeof sanitizePublicProfile>[0],
    );
    const impact = computeResearcherImpact(profile);

    expect(impact.articleCount).toBe(3);
    expect(impact.threadCount).toBe(2);
    expect(impact.promptCount).toBe(1);
    expect(impact.solvedThreadCount).toBe(1);
    expect(impact.totalViews).toBe(1850 + 620 + 3400 + 430 + 210);
    expect(impact.totalLikes).toBe(42 + 88 + 65 + 19 + 8 + 15);
    expect(impact.totalReplies).toBe(16);
    expect(impact.promptUses).toBe(120);
    expect(impact.roleLabel).toBe('核心编委');
    expect(impact.topCategories[0]).toBe('推理优化');
  });

  it('filters and sorts articles by keyword, category, latest/popular/likes, and filters threads', () => {
    const profile = sanitizePublicProfile(
      buildMockRawProfile() as unknown as Parameters<typeof sanitizePublicProfile>[0],
    );

    const byLatest = filterAndSortArticles(profile.articles, { sort: 'latest' });
    expect(byLatest.map((a) => a.id)).toEqual([102, 101, 103]);

    const byPopular = filterAndSortArticles(profile.articles, { sort: 'popular' });
    expect(byPopular.map((a) => a.id)).toEqual([103, 101, 102]);

    const byLikes = filterAndSortArticles(profile.articles, { sort: 'likes' });
    expect(byLikes.map((a) => a.id)).toEqual([102, 103, 101]);

    const byTag = filterAndSortArticles(profile.articles, { query: 'kv-cache' });
    expect(byTag.map((a) => a.id)).toEqual([101]);

    const byCategory = filterAndSortArticles(profile.articles, { category: '推理优化', sort: 'popular' });
    expect(byCategory.map((a) => a.id)).toEqual([103, 101]);

    const solvedThreads = filterThreads(profile.threads, { filter: 'solved' });
    expect(solvedThreads.map((t) => t.id)).toEqual([201]);
  });

  it('builds a zero-PII researcher share poster payload and redacts accidental email/mobile in bio', () => {
    const profile = sanitizePublicProfile(
      buildMockRawProfile({
        bio: '联系邮箱 leak@foo.com 或电话 13912345678，研究 LLM 推理架构。',
      }) as unknown as Parameters<typeof sanitizePublicProfile>[0],
    );
    const impact = computeResearcherImpact(profile);
    const payload = buildResearcherSharePosterPayload(
      profile,
      impact,
      'https://blog.qianxi7988.me/user/dr_tensor',
    );

    expect(payload.title).toContain('张量研究员');
    expect(payload.subtitle).toContain('@dr_tensor');
    expect(payload.url).toBe('https://blog.qianxi7988.me/user/dr_tensor');
    expect(payload.quote).not.toContain('leak@foo.com');
    expect(payload.quote).not.toContain('13912345678');
    expect(payload.quote).toContain('LLM 推理架构');
    expect(redactPiiText('mail a@b.co 13800138000')).not.toMatch(/a@b\.co|13800138000/);
  });
});

describe('Wave 13 AuthorPage (/user/:username) component integration', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    document.title = 'DevLog';
    mockGetPublicUser.mockReset();
    window.scrollTo = vi.fn();
  });

  afterEach(() => {
    container.remove();
  });

  it('renders researcher card, sets dynamic SEO title, enforces zero PII, filters/sorts articles, and dispatches share poster event', async () => {
    mockGetPublicUser.mockResolvedValue(buildMockRawProfile());

    const capturedEvents: SharePosterPayload[] = [];
    const onPoster = (evt: Event) => {
      capturedEvents.push((evt as CustomEvent<SharePosterPayload>).detail);
    };
    window.addEventListener('devlog:open-share-poster', onPoster);

    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/user/dr_tensor'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/user/:username',
                element: React.createElement(AuthorPage),
              }),
            ),
          ),
        );
      });

      // 1. Dynamic SEO title matches `${displayName} 的研究者主页 · DevLog`
      expect(document.title).toBe('张量研究员 的研究者主页 · DevLog');

      // 2. Zero PII rendered anywhere in DOM
      const text = container.textContent || '';
      expect(text).toContain('张量研究员');
      expect(text).toContain('@dr_tensor');
      expect(text).toContain('PagedAttention 源码精读与显存碎片治理');
      expect(text).toContain('NCCL AllReduce 在多机 InfiniBand 下偶发超时排查记录');
      expect(text).toContain('CUDA Kernel 性能瓶颈逐行诊断提示词');
      expect(text).not.toContain('secret-leak@internal.example.com');
      expect(text).not.toContain('987654321');
      expect(text).not.toContain('wx_secret_id_99');
      expect(text).not.toContain('13800138000');

      // 3. Impact capsules rendered
      const capsules = container.querySelector('[data-testid="academic-impact-capsules"]');
      expect(capsules).not.toBeNull();
      expect(capsules?.textContent).toContain('原创文章');
      expect(capsules?.textContent).toContain('极客讨论');

      // 4. Sort articles by popular (views desc: 103 -> 101 -> 102)
      const popularBtn = container.querySelector<HTMLButtonElement>('[data-sort-mode="popular"]');
      expect(popularBtn).not.toBeNull();
      await act(async () => {
        popularBtn!.click();
      });
      const cardsAfterPopular = Array.from(
        container.querySelectorAll('[data-testid="researcher-article-card"] h3'),
      ).map((el) => el.textContent?.trim());
      expect(cardsAfterPopular[0]).toContain('FP8 量化');

      // 5. Keyword filter narrows down articles
      const searchInput = container.querySelector<HTMLInputElement>(
        'input[aria-label="过滤研究者文章与讨论"]',
      );
      expect(searchInput).not.toBeNull();
      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(searchInput, 'MLA');
        searchInput!.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const filteredCards = container.querySelectorAll('[data-testid="researcher-article-card"]');
      expect(filteredCards).toHaveLength(1);
      expect(filteredCards[0].textContent).toContain('DeepSeek MLA');

      // 6. Clicking share poster button dispatches devlog:open-share-poster with zero PII
      const posterBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="generate-researcher-poster-btn"]',
      );
      expect(posterBtn).not.toBeNull();
      expect(posterBtn?.textContent).toContain('生成研究者学术名片海报');
      await act(async () => {
        posterBtn!.click();
      });
      expect(capturedEvents).toHaveLength(1);
      expect(capturedEvents[0].title).toContain('张量研究员');
      expect(capturedEvents[0].url).toContain('/user/dr_tensor');
      expect(JSON.stringify(capturedEvents[0])).not.toContain('secret-leak@internal.example.com');

      // 7. Unmount restores document.title
      await act(async () => {
        root.unmount();
      });
      expect(document.title).toBe('DevLog');
    } finally {
      window.removeEventListener('devlog:open-share-poster', onPoster);
    }
  });

  it('handles missing/error researcher cleanly without crashing hooks', async () => {
    mockGetPublicUser.mockRejectedValue(new Error('Not Found'));
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/user/nobody_here'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/user/:username',
              element: React.createElement(AuthorPage),
            }),
          ),
        ),
      );
    });

    expect(document.title).toBe('nobody_here 的研究者主页 · DevLog');
    expect(container.textContent).toContain('返回文章列表');

    await act(async () => {
      root.unmount();
    });
  });
});

describe('Wave 13 UserCenter (/user) dynamic SEO & /workspace quick card', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    document.title = 'DevLog';
    mockGetMyArticles.mockReset();
    mockGetMyArticles.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 10, total_pages: 1 });
  });

  afterEach(() => {
    container.remove();
  });

  it('sets dynamic usePageMeta title and renders direct /workspace second-brain shortcut card', async () => {
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/user?tab=articles'] },
            React.createElement(UserCenter),
          ),
        ),
      );
    });

    expect(document.title).toBe('千禧 · 我的创作 · 个人中心 · DevLog');

    const workspaceCard = container.querySelector<HTMLAnchorElement>(
      '[data-testid="usercenter-workspace-card"]',
    );
    expect(workspaceCard).not.toBeNull();
    expect(workspaceCard?.getAttribute('href')).toBe('/workspace');
    expect(workspaceCard?.textContent).toContain('第二大脑工作台');

    await act(async () => {
      root.unmount();
    });
    expect(document.title).toBe('DevLog');
  });
});

describe('Wave 13 structural & security hygiene guards', () => {
  it('places usePageMeta strictly before any early return in AuthorPage and UserCenter', () => {
    for (const rel of ['pages/AuthorPage.tsx', 'pages/UserCenter.tsx']) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), 'utf-8');
      const hookIdx = src.indexOf('usePageMeta(');
      const firstReturnIdx = src.search(/\breturn\s*(?:\(|<)/);
      expect(hookIdx, `${rel} must call usePageMeta`).toBeGreaterThan(-1);
      expect(firstReturnIdx, `${rel} must contain JSX return`).toBeGreaterThan(-1);
      expect(hookIdx, `${rel} must call usePageMeta before early returns`).toBeLessThan(firstReturnIdx);
    }
  });

  it('has zero native alert/confirm/prompt dialogs and wires devlog:open-share-poster in AuthorPage', () => {
    const authorSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/AuthorPage.tsx'), 'utf-8');
    expect(authorSrc).toContain('devlog:open-share-poster');

    const userDir = path.join(FRONTEND_ROOT, 'components/user');
    const filesToScan = [
      path.join(FRONTEND_ROOT, 'pages/AuthorPage.tsx'),
      path.join(FRONTEND_ROOT, 'pages/UserCenter.tsx'),
      ...fs.readdirSync(userDir).map((f) => path.join(userDir, f)),
    ];

    for (const filePath of filesToScan) {
      const src = fs.readFileSync(filePath, 'utf-8');
      expect(src, `${path.basename(filePath)} must not call native alert()`).not.toMatch(
        /\b(?:window\.)?alert\s*\(/,
      );
      expect(src, `${path.basename(filePath)} must not call window.confirm()`).not.toMatch(
        /\bwindow\.confirm\s*\(/,
      );
      expect(src, `${path.basename(filePath)} must not call window.prompt()`).not.toMatch(
        /\bwindow\.prompt\s*\(/,
      );
    }
  });
});
