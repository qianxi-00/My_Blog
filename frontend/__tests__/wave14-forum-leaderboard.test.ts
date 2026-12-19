import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.scrollTo = vi.fn();
});

const apiGetMock = vi.fn();
const getForumCategoriesMock = vi.fn();

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => apiGetMock(...args),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
  getFileUrl: (u: string) => u,
}));

vi.mock('../api/forum', () => ({
  getForumCategories: (...args: unknown[]) => getForumCategoriesMock(...args),
  toggleThreadLike: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: null,
    isAuthenticated: false,
    isAdmin: false,
  }),
}));

import { ToastProvider } from '../components/Toast';
import ForumHome, { type ForumLeaderboard } from '../pages/ForumHome';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeLeaderboardSample(): ForumLeaderboard {
  return {
    contributors: [
      {
        username: 'dr_mla',
        nickname: 'MLA 研究员',
        avatar: '/uploads/mla.png',
        role: 'admin',
        thread_count: 5,
        reply_count: 14,
        solved_count: 4,
        likes_received: 38,
        impact_score: 280,
      },
      {
        username: 'grpo_hacker',
        nickname: 'GRPO 极客',
        avatar: null,
        role: 'user',
        thread_count: 3,
        reply_count: 8,
        solved_count: 2,
        likes_received: 19,
        impact_score: 149,
      },
    ],
    hot_polls: [
      {
        thread_id: 42,
        title: 'MLA 与 GQA 在 128K 长上下文下的显存权衡',
        thread_url: '/forum/threads/42',
        thread_kind: '架构思辨',
        question: '128K 生产推理集群你更偏向哪种 KV 压缩路线？',
        total_votes: 50,
        reply_count: 12,
        is_solved: true,
        leading_option: 'MLA 低秩压缩',
        leading_percent: 68.0,
        runner_up_option: 'GQA + FP8 KV Cache',
        runner_up_percent: 32.0,
        options: [
          { index: 0, label: 'MLA 低秩压缩', votes: 34, percent: 68.0 },
          { index: 1, label: 'GQA + FP8 KV Cache', votes: 16, percent: 32.0 },
        ],
      },
      {
        thread_id: 58,
        title: 'GRPO 无 Critic 后训练在数学推理上的收敛稳定性',
        thread_url: '/forum/threads/58',
        thread_kind: '论文复现',
        question: '中小算力团队后训练你会首选哪种算法？',
        total_votes: 30,
        reply_count: 7,
        is_solved: false,
        leading_option: 'GRPO',
        leading_percent: 60.0,
        runner_up_option: 'PPO + Critic',
        runner_up_percent: 40.0,
        options: [
          { index: 0, label: 'GRPO', votes: 18, percent: 60.0 },
          { index: 1, label: 'PPO + Critic', votes: 12, percent: 40.0 },
        ],
      },
    ],
    summary: {
      total_threads: 24,
      solved_threads: 15,
      solve_rate: 62.5,
      poll_threads: 6,
      total_poll_votes: 138,
      total_replies: 96,
      active_contributors: 11,
    },
  };
}

describe('Wave 14 ForumHome Leaderboard & Stance Clash UI', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    window.localStorage.clear();
    apiGetMock.mockReset();
    getForumCategoriesMock.mockReset();
    host = document.createElement('div');
    document.body.appendChild(host);

    getForumCategoriesMock.mockResolvedValue([
      { id: 1, name: 'LLM 推理架构', thread_count: 14 },
      { id: 2, name: '强化学习', thread_count: 10 },
    ]);
  });

  afterEach(() => {
    host.remove();
  });

  it('renders leaderboard contributors, /user/:username links, stance clash bars & collapse toggle', async () => {
    const sample = makeLeaderboardSample();
    apiGetMock.mockImplementation((url: string) => {
      if (url === '/forum/pulse') {
        return Promise.resolve({
          data: {
            total_threads: 24,
            solved_threads: 15,
            unanswered_threads: 9,
            poll_threads: 6,
            active_categories: 2,
            total_replies: 96,
            kind_counts: { 架构思辨: 12 },
          },
        });
      }
      if (url === '/forum/leaderboard') {
        return Promise.resolve({ data: sample });
      }
      return Promise.resolve({
        data: {
          data: [
            {
              id: 42,
              category_id: 1,
              category_name: 'LLM 推理架构',
              title: 'MLA 与 GQA 在 128K 长上下文下的显存权衡',
              reply_count: 12,
              view_count: 520,
              like_count: 25,
              author_nickname: 'MLA 研究员',
              username: 'dr_mla',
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

    // 1. Panel & summary capsules rendered
    const panel = host.querySelector('[data-testid="forum-leaderboard-panel"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('极客思辨榜 & 焦点立场交锋');

    const summaryEl = host.querySelector('[data-testid="forum-leaderboard-summary"]');
    expect(summaryEl?.textContent).toContain('62.5%');
    expect(summaryEl?.textContent).toContain('15/24');
    expect(summaryEl?.textContent).toContain('138');

    // 2. Contributor cards link directly to /user/:username
    const contributorItems = host.querySelectorAll('[data-testid="forum-leaderboard-contributor-item"]');
    expect(contributorItems).toHaveLength(2);
    const firstUserLink = contributorItems[0].querySelector('a');
    expect(firstUserLink?.getAttribute('href')).toBe('/user/dr_mla');
    expect(contributorItems[0].textContent).toContain('MLA 研究员');
    expect(contributorItems[0].textContent).toContain('280');
    expect(contributorItems[0].textContent).toContain('4 采纳');

    const secondUserLink = contributorItems[1].querySelector('a');
    expect(secondUserLink?.getAttribute('href')).toBe('/user/grpo_hacker');

    // 3. Hot stance poll clash items link to /forum/threads/:id and show percentages
    const pollLinks = Array.from(
      host.querySelectorAll<HTMLAnchorElement>('[data-testid="forum-leaderboard-poll-item"]'),
    );
    expect(pollLinks).toHaveLength(2);
    expect(pollLinks[0].getAttribute('href')).toBe('/forum/threads/42');
    expect(pollLinks[0].textContent).toContain('50 票');
    expect(pollLinks[0].textContent).toContain('MLA 低秩压缩');
    expect(pollLinks[0].textContent).toContain('68%');
    expect(pollLinks[0].textContent).toContain('32%');
    expect(pollLinks[1].getAttribute('href')).toBe('/forum/threads/58');

    // 4. Collapse & re-expand interaction
    const toggleBtn = host.querySelector<HTMLButtonElement>('[data-testid="forum-leaderboard-toggle"]');
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('[data-testid="forum-leaderboard-body"]')).not.toBeNull();

    await act(async () => {
      toggleBtn!.click();
    });
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('[data-testid="forum-leaderboard-body"]')).toBeNull();

    await act(async () => {
      toggleBtn!.click();
    });
    expect(toggleBtn?.getAttribute('aria-expanded')).toBe('true');
    expect(host.querySelector('[data-testid="forum-leaderboard-body"]')).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it('degrades gracefully without crashing when /forum/leaderboard fails', async () => {
    apiGetMock.mockImplementation((url: string) => {
      if (url === '/forum/leaderboard') {
        return Promise.reject(new Error('Network Error'));
      }
      if (url === '/forum/pulse') {
        return Promise.resolve({
          data: {
            total_threads: 1,
            solved_threads: 0,
            unanswered_threads: 1,
            poll_threads: 0,
            active_categories: 1,
            total_replies: 0,
            kind_counts: {},
          },
        });
      }
      return Promise.resolve({
        data: {
          data: [
            {
              id: 77,
              category_id: 1,
              category_name: 'LLM 推理架构',
              title: '榜单接口异常时主讨论流仍正常展示',
              reply_count: 2,
              view_count: 88,
              like_count: 3,
              author_nickname: 'dev',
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

    expect(host.querySelector('[data-testid="forum-leaderboard-panel"]')).toBeNull();
    expect(host.textContent).toContain('榜单接口异常时主讨论流仍正常展示');

    await act(async () => {
      root.unmount();
    });
  });
});

describe('Wave 14 ForumHome React #310 Hook order & security hygiene guard', () => {
  it('places ALL React hooks before any early return and forbids native alert/confirm/prompt', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/ForumHome.tsx'), 'utf-8');
    expect(src).not.toMatch(/\b(?:window\.)?alert\s*\(/);
    expect(src).not.toMatch(/\bwindow\.confirm\s*\(/);
    expect(src).not.toMatch(/\bwindow\.prompt\s*\(/);
    expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);

    const lines = src.split(/\r?\n/);
    const compStart = lines.findIndex((line) => /^const\s+ForumHome\s*:\s*React\.FC/.test(line));
    expect(compStart).toBeGreaterThanOrEqual(0);

    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|Navigate|Params|SearchParams|Toast|Auth|Confirm)\s*(?:<[^>]*>)?\s*\(/;
    const returnIdx = lines.findIndex((line, i) => i > compStart && /^  return\s*\(/.test(line));
    expect(returnIdx).toBeGreaterThan(compStart);

    for (let i = returnIdx; i < lines.length; i += 1) {
      if (/^};/.test(lines[i])) break;
      expect(HOOK_CALL_RE.test(lines[i])).toBe(false);
    }
  });
});
