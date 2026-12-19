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

const mockGetMyPrompts = vi.fn();
const mockUpdateMyPrompt = vi.fn();
const mockDeleteMyPrompt = vi.fn();
const mockGetMyThreads = vi.fn();
const mockUpdateCurrentUser = vi.fn();
const mockUpdateMyUsername = vi.fn();
const mockDownloadTextFile = vi.fn();

vi.mock('../api/users', () => ({
  getMyPrompts: (...args: unknown[]) => mockGetMyPrompts(...args),
  updateMyPrompt: (...args: unknown[]) => mockUpdateMyPrompt(...args),
  deleteMyPrompt: (...args: unknown[]) => mockDeleteMyPrompt(...args),
  getMyThreads: (...args: unknown[]) => mockGetMyThreads(...args),
  updateCurrentUser: (...args: unknown[]) => mockUpdateCurrentUser(...args),
  updateMyUsername: (...args: unknown[]) => mockUpdateMyUsername(...args),
}));

vi.mock('../utils/aihotTools', async () => {
  const actual = await vi.importActual<typeof import('../utils/aihotTools')>('../utils/aihotTools');
  return {
    ...actual,
    downloadTextFile: (...args: unknown[]) => mockDownloadTextFile(...args),
  };
});

import { ToastProvider } from '../components/Toast';
import PromptsTab, { filterMyPrompts } from '../components/user/PromptsTab';
import ThreadsTab, {
  buildThreadsArchiveMarkdown,
  filterMyThreads,
  summarizeThreadMetrics,
} from '../components/user/ThreadsTab';
import ProfileTab from '../components/user/ProfileTab';
import type { MyForumThread, MyPrompt } from '../api/users';
import type { UserSession } from '../contexts/AuthContext';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
  descriptor?.set?.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function makePrompts(): MyPrompt[] {
  return [
    {
      id: 1,
      title: '代码审查架构顾问',
      description: '针对 {{language}} PR 做根因级代码审查',
      content: '请审查以下 {{language}} 模块：【代码片段】\n参考 [规范](https://example.com)',
      category: 'Dev',
      status: 'approved',
      created_at: '2026-12-10T08:00:00Z',
    },
    {
      id: 2,
      title: 'arXiv 论文批判性精读',
      description: '拆解实验局限与复现要点',
      content: '精读论文 {{paper_title}}，重点分析消融实验与基线对比。',
      category: 'Academic',
      status: 'pending',
      created_at: '2026-12-12T10:00:00Z',
    },
    {
      id: 3,
      title: '纯即用会议纪要模板',
      description: '无需占位符直接粘贴使用',
      content: '请将以下文本整理为决议、风险与行动项清单。',
      category: 'Business',
      status: 'rejected',
      created_at: '2026-12-14T12:00:00Z',
    },
  ];
}

function makeThreads(): MyForumThread[] {
  return [
    {
      id: 101,
      category_id: 1,
      category_name: '推理优化',
      title: 'vLLM Prefix Caching | 命中率骤降排查',
      reply_count: 12,
      view_count: 340,
      like_count: 25,
      is_pinned: false,
      is_locked: false,
      is_featured: false,
      is_solved: true,
      is_hidden: false,
      created_at: '2026-12-08T09:00:00Z',
    },
    {
      id: 102,
      category_id: 2,
      category_name: 'Agent 工程',
      title: 'MCP 工具超长返回值的分页策略讨论',
      reply_count: 6,
      view_count: 150,
      like_count: 9,
      is_pinned: true,
      is_locked: false,
      is_featured: false,
      is_solved: false,
      is_hidden: false,
      created_at: '2026-12-15T11:30:00Z',
    },
    {
      id: 103,
      category_id: 1,
      category_name: '推理优化',
      title: 'FP8 KV Cache 量化精度回退复盘',
      reply_count: 4,
      view_count: 98,
      like_count: 7,
      is_pinned: false,
      is_locked: false,
      is_featured: false,
      is_solved: true,
      is_hidden: false,
      created_at: '2026-12-17T14:20:00Z',
    },
  ];
}

function makeUser(overrides: Partial<UserSession> = {}): UserSession {
  return {
    id: 42,
    username: 'qianxi_lab',
    display_name: '千禧研究员',
    email: 'secret-private@example.com',
    bio: '关注推理优化与 Agentic RAG 系统',
    github: 'qianxi-00',
    bilibili: '',
    website: 'https://blog.qianxi7988.me',
    role: 'user',
    email_verified: true,
    has_password: true,
    username_customized: true,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('Wave 21 pure helpers (PromptsTab & ThreadsTab)', () => {
  it('filters prompts by multi-token keyword and category', () => {
    const list = makePrompts();
    expect(filterMyPrompts(list, '审查', 'all').map((p) => p.id)).toEqual([1]);
    expect(filterMyPrompts(list, '消融', 'Academic').map((p) => p.id)).toEqual([2]);
    expect(filterMyPrompts(list, '消融', 'Dev')).toEqual([]);
    expect(filterMyPrompts(list, '', 'Business').map((p) => p.id)).toEqual([3]);
  });

  it('filters threads by status pill and keyword, summarizes metrics, and builds safe Markdown archive', () => {
    const list = makeThreads();
    expect(filterMyThreads(list, '', 'all').map((t) => t.id)).toEqual([101, 102, 103]);
    expect(filterMyThreads(list, '', 'solved').map((t) => t.id)).toEqual([101, 103]);
    expect(filterMyThreads(list, '', 'open').map((t) => t.id)).toEqual([102]);
    expect(filterMyThreads(list, 'fp8', 'solved').map((t) => t.id)).toEqual([103]);

    expect(summarizeThreadMetrics(list)).toEqual({
      count: 3,
      solvedCount: 2,
      totalLikes: 41,
      totalReplies: 22,
      totalViews: 588,
    });

    const md = buildThreadsArchiveMarkdown(list, {
      origin: 'https://blog.qianxi7988.me',
      statusFilter: 'all',
      keyword: '',
      exportedAt: new Date('2026-12-19T12:00:00Z'),
    });
    expect(md).toContain('# 我的技术思辨归档');
    expect(md).toContain('导出篇数：3 篇（已解决 2）');
    expect(md).toContain('累计获赞：41');
    expect(md).toContain('累计回复：22');
    // Pipe inside thread title must be escaped so Markdown table stays intact
    expect(md).toContain('vLLM Prefix Caching \\| 命中率骤降排查');
    expect(md).toContain('(https://blog.qianxi7988.me/forum/threads/101)');
    expect(md).toContain('✅ 已解决');
    expect(md).toContain('💬 讨论中');
  });
});

describe('Wave 21 PromptsTab, ThreadsTab, and ProfileTab interactive behavior', () => {
  let container: HTMLDivElement;
  let clipboardWriteText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    mockDownloadTextFile.mockReset();
    mockDownloadTextFile.mockReturnValue(true);
    mockGetMyPrompts.mockReset();
    mockGetMyPrompts.mockResolvedValue(makePrompts());
    mockGetMyThreads.mockReset();
    mockGetMyThreads.mockResolvedValue({
      data: makeThreads(),
      total: 3,
      page: 1,
      page_size: 10,
      total_pages: 1,
    });

    clipboardWriteText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: clipboardWriteText },
    });
  });

  afterEach(() => {
    container.remove();
  });

  it('PromptsTab shows variable count badges, filters in 0ms, copies SKILL.md, and exports .md/.json playbook', async () => {
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(PromptsTab, { onAuthError: () => false }),
          ),
        ),
      );
    });

    // Variable badges accurately ignore Markdown links `[规范](https://...)`
    expect(container.querySelector('[data-testid="prompt-var-count-1"]')?.textContent).toContain('2 变量');
    expect(container.querySelector('[data-testid="prompt-var-count-2"]')?.textContent).toContain('1 变量');
    expect(container.querySelector('[data-testid="prompt-var-count-3"]')?.textContent).toContain('即用');

    // Single-item copy as SKILL.md
    const copyBtn = container.querySelector<HTMLButtonElement>('[data-testid="prompt-copy-skill-1"]');
    expect(copyBtn).not.toBeNull();
    await act(async () => {
      copyBtn?.click();
    });
    expect(clipboardWriteText).toHaveBeenCalledTimes(1);
    const copiedSkill = String(clipboardWriteText.mock.calls[0][0]);
    expect(copiedSkill).toMatch(/^---\nname: /);
    expect(copiedSkill).toContain('# 代码审查架构顾问');
    expect(copiedSkill).toContain('## 输入变量契约 (Input Variables)');
    expect(copiedSkill).toContain('{{language}}');
    expect(copiedSkill).toContain('【代码片段】');

    // 0ms category + keyword filter
    const categorySelect = container.querySelector<HTMLSelectElement>('[data-testid="prompts-category-filter"]');
    await act(async () => {
      setSelectValue(categorySelect!, 'Academic');
    });
    expect(container.querySelector('[data-testid="prompt-item-1"]')).toBeNull();
    expect(container.querySelector('[data-testid="prompt-item-2"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="prompt-item-3"]')).toBeNull();

    const searchInput = container.querySelector<HTMLInputElement>('[data-testid="prompts-search-input"]');
    await act(async () => {
      setInputValue(searchInput!, '论文');
    });
    expect(container.querySelector('[data-testid="prompt-item-2"]')).not.toBeNull();

    // Export filtered playbook as .md and .json
    const exportMdBtn = container.querySelector<HTMLButtonElement>('[data-testid="prompts-export-md"]');
    await act(async () => {
      exportMdBtn?.click();
    });
    expect(mockDownloadTextFile).toHaveBeenCalledTimes(1);
    const [mdFile, mdContent, mdMime] = mockDownloadTextFile.mock.calls[0];
    expect(String(mdFile)).toMatch(/^devlog-my-prompts-playbook-\d{8}\.md$/);
    expect(mdMime).toBe('text/markdown;charset=utf-8');
    expect(String(mdContent)).toContain('arXiv 论文批判性精读');
    expect(String(mdContent)).not.toContain('代码审查架构顾问');

    const exportJsonBtn = container.querySelector<HTMLButtonElement>('[data-testid="prompts-export-json"]');
    await act(async () => {
      exportJsonBtn?.click();
    });
    expect(mockDownloadTextFile).toHaveBeenCalledTimes(2);
    const [jsonFile, jsonContent, jsonMime] = mockDownloadTextFile.mock.calls[1];
    expect(String(jsonFile)).toMatch(/^devlog-my-prompts-playbook-\d{8}\.json$/);
    expect(jsonMime).toBe('application/json;charset=utf-8');
    const parsed = JSON.parse(String(jsonContent));
    expect(parsed.schema).toBe('devlog.agent_skill_playbook.v1');
    expect(parsed.count).toBe(1);
    expect(parsed.items[0].title).toBe('arXiv 论文批判性精读');

    await act(async () => {
      root.unmount();
    });
  });

  it('ThreadsTab supports solved/open pills, 0ms title search, live metrics, and .md archive export', async () => {
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(ThreadsTab, { onAuthError: () => false }),
          ),
        ),
      );
    });

    expect(container.querySelector('[data-testid="threads-total-likes"]')?.textContent).toContain('41');
    expect(container.querySelector('[data-testid="threads-total-replies"]')?.textContent).toContain('22');

    // Switch to solved pill
    const solvedBtn = container.querySelector<HTMLButtonElement>('[data-testid="threads-filter-solved"]');
    await act(async () => {
      solvedBtn?.click();
    });
    expect(container.querySelector('[data-testid="thread-item-101"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="thread-item-102"]')).toBeNull();
    expect(container.querySelector('[data-testid="thread-item-103"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="threads-total-likes"]')?.textContent).toContain('32');
    expect(container.querySelector('[data-testid="threads-total-replies"]')?.textContent).toContain('16');

    // Filter by keyword within solved
    const searchInput = container.querySelector<HTMLInputElement>('[data-testid="threads-search-input"]');
    await act(async () => {
      setInputValue(searchInput!, 'FP8');
    });
    expect(container.querySelector('[data-testid="thread-item-101"]')).toBeNull();
    expect(container.querySelector('[data-testid="thread-item-103"]')).not.toBeNull();

    // Export Markdown archive of filtered threads
    const exportBtn = container.querySelector<HTMLButtonElement>('[data-testid="threads-export-md"]');
    await act(async () => {
      exportBtn?.click();
    });
    expect(mockDownloadTextFile).toHaveBeenCalledTimes(1);
    const [file, content, mime] = mockDownloadTextFile.mock.calls[0];
    expect(String(file)).toMatch(/^devlog-my-threads-archive-\d{8}\.md$/);
    expect(mime).toBe('text/markdown;charset=utf-8');
    expect(String(content)).toContain('FP8 KV Cache 量化精度回退复盘');
    expect(String(content)).not.toContain('MCP 工具超长返回值的分页策略讨论');

    await act(async () => {
      root.unmount();
    });
  });

  it('ProfileTab renders /user/:username public academic card link and zero-PII privacy notice without leaking email', async () => {
    const user = makeUser({ username: 'qianxi lab', email: 'topsecret@private.dev' });
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(ProfileTab, {
              user,
              onAuthError: () => false,
              onSaved: async () => {},
            }),
          ),
        ),
      );
    });

    const link = container.querySelector<HTMLAnchorElement>('[data-testid="profile-public-card-link"]');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('/user/qianxi%20lab');

    const notice = container.querySelector('[data-testid="profile-zero-pii-notice"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain('零 PII 隐私保护说明');
    expect(notice?.textContent).toContain('仅对你本人可见');
    expect(notice?.textContent).toContain('绝不会出现在公开研究者主页');

    // Private email must NEVER appear in ProfileTab DOM
    expect(container.textContent).not.toContain('topsecret@private.dev');

    await act(async () => {
      root.unmount();
    });
  });
});

describe('Wave 21 AST Rules-of-Hooks & zero native alert() hygiene guards', () => {
  const TARGET_COMPONENTS = [
    'components/user/PromptsTab.tsx',
    'components/user/ThreadsTab.tsx',
    'components/user/ProfileTab.tsx',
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

  it('contains zero native alert()/window.confirm()/window.prompt() calls and preserves Props signatures', () => {
    for (const rel of TARGET_COMPONENTS) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), 'utf-8');
      expect(src, `${rel} must not call alert()`).not.toMatch(/\b(?:window\.)?alert\s*\(/);
      expect(src, `${rel} must not call window.confirm()`).not.toMatch(/\bwindow\.confirm\s*\(/);
      expect(src, `${rel} must not call window.prompt()`).not.toMatch(/\bwindow\.prompt\s*\(/);
      expect(src, `${rel} must preserve onAuthError prop`).toContain('onAuthError: (e: any) => boolean');
    }
    const profileSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'components/user/ProfileTab.tsx'), 'utf-8');
    expect(profileSrc).toContain('user: UserSession;');
    expect(profileSrc).toContain('onSaved: () => Promise<void>;');
  });
});
