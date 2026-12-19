import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  extractPageSubjectTitle,
  getContextStarterPrompts,
} from '../components/pet/contextPrompts';
import {
  cleanMarkdownForCopy,
  extractInternalCitations,
  resolveInternalSitePath,
} from '../components/pet/petLinks';
import { PetChatBubble } from '../components/pet/PetChatBubble';
import { PET_THEMES, PetChatMessage } from '../components/pet/petConfig';
import DesktopPet from '../components/DesktopPet';
import { ToastProvider } from '../components/Toast';

const mockCreateChatSession = vi.fn().mockResolvedValue({
  id: 'sess-wave10',
  title: 'Wave 10 Session',
});
const mockStreamAgenticChat = vi.fn().mockImplementation(
  async (_sid: string, _msg: string, onEvent: (ev: any) => void) => {
    onEvent({ type: 'text', content: '这是流式测试回复，参考 [FlashAttention](/hotspots/1059)' });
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
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
});

describe('Wave 10 Pet Context-Aware Starter Prompts (20+ routes)', () => {
  it('extracts clean page subject title by stripping site suffixes and rejecting generic titles', () => {
    expect(extractPageSubjectTitle('FlashAttention-4 源码拆解 · DevLog')).toBe('FlashAttention-4 源码拆解');
    expect(extractPageSubjectTitle('DeepSeek MLA 显存分析 - 千禧博客')).toBe('DeepSeek MLA 显存分析');
    expect(extractPageSubjectTitle('GRPO 后训练实践 | DevLog')).toBe('GRPO 后训练实践');
    expect(extractPageSubjectTitle('DevLog')).toBe('');
    expect(extractPageSubjectTitle('首页')).toBe('');
    expect(extractPageSubjectTitle('')).toBe('');
  });

  it('generates article-title-aware Feynman, bottleneck, and related-reading prompts on /articles/:id and /hotspots/:id', () => {
    const hotspotSet = getContextStarterPrompts(
      '/hotspots/1059',
      'Agentic-SAG2 超图检索架构深度拆解 · DevLog',
    );
    expect(hotspotSet.sceneId).toBe('reading-detail');
    expect(hotspotSet.articleTitle).toBe('Agentic-SAG2 超图检索架构深度拆解');
    expect(hotspotSet.prompts).toHaveLength(3);
    expect(hotspotSet.prompts[0].prompt).toContain('费曼学习法');
    expect(hotspotSet.prompts[0].prompt).toContain('Agentic-SAG2 超图检索架构深度拆解');
    expect(hotspotSet.prompts[1].prompt).toContain('生产落地有哪些隐性瓶颈或失效边界');
    expect(hotspotSet.prompts[2].prompt).toContain('互补的进阶论文值得连读');

    const articleSet = getContextStarterPrompts('/articles/142', 'DevLog');
    expect(articleSet.sceneId).toBe('reading-detail');
    expect(articleSet.articleTitle).toBeUndefined();
    expect(articleSet.prompts[0].prompt).toBe('用费曼学习法提炼本文最核心的 1 个数学/工程洞见');
    expect(articleSet.prompts[1].prompt).toBe('本文方法在生产落地有哪些隐性瓶颈或失效边界？');
    expect(articleSet.prompts[2].prompt).toBe('站内还有哪些与本文互补的进阶论文值得连读？');
  });

  it('tailors algorithm tuning & VRAM/MoE diagnostics on /lab, /calculators, /inspector', () => {
    const lab = getContextStarterPrompts('/lab');
    expect(lab.sceneId).toBe('codelab');
    expect(lab.prompts.map((p) => p.prompt).join(' ')).toMatch(/调优|显存|瓶颈/);

    const calc = getContextStarterPrompts('/calculators');
    expect(calc.sceneId).toBe('calculators');
    expect(calc.prompts.map((p) => p.prompt).join(' ')).toMatch(/KV Cache|MoE|显存/);

    const insp = getContextStarterPrompts('/inspector');
    expect(insp.sceneId).toBe('inspector');
    expect(insp.prompts.map((p) => p.prompt).join(' ')).toMatch(/MoE|显存|瓶颈/);
  });

  it('tailors stack/model verdict comparisons on /benchmarks, /compare, /radar, /leaderboard', () => {
    for (const route of ['/benchmarks', '/compare', '/radar', '/leaderboard']) {
      const set = getContextStarterPrompts(route);
      expect(set.prompts).toHaveLength(3);
      expect(set.prompts.map((p) => p.prompt).join(' ')).toMatch(/选型|对比|裁决/);
    }
  });

  it('tailors learning roadmap & self-test quiz prompts on /roadmaps, /collections, /deck', () => {
    for (const route of ['/roadmaps', '/collections', '/deck']) {
      const set = getContextStarterPrompts(route);
      expect(set.prompts).toHaveLength(3);
      expect(set.prompts.map((p) => p.prompt).join(' ')).toMatch(/路线|专栏|自测|闪卡/);
    }
  });

  it('covers 20+ distinct site scenes with 3 unique non-empty prompts each', () => {
    const routes = [
      '/',
      '/articles',
      '/articles/10',
      '/article/slug-demo',
      '/hotspots',
      '/hotspots/1059',
      '/lab',
      '/calculators',
      '/inspector',
      '/benchmarks',
      '/compare',
      '/radar',
      '/roadmaps',
      '/collections',
      '/deck',
      '/papers',
      '/deconstruct',
      '/prompts',
      '/prompts/12',
      '/aihot',
      '/ai-daily',
      '/leaderboard',
      '/forum',
      '/constellation',
      '/studio',
      '/glossary',
      '/workspace',
      '/about',
    ];

    const sceneIds = new Set<string>();
    for (const route of routes) {
      const set = getContextStarterPrompts(route, '示例标题 · DevLog');
      sceneIds.add(set.sceneId);
      expect(set.sceneLabel.trim().length).toBeGreaterThan(0);
      expect(set.prompts).toHaveLength(3);
      const uniquePrompts = new Set(set.prompts.map((p) => p.prompt));
      expect(uniquePrompts.size).toBe(3);
      for (const p of set.prompts) {
        expect(p.label.trim().length).toBeGreaterThan(0);
        expect(p.prompt.trim().length).toBeGreaterThan(10);
      }
    }
    expect(sceneIds.size).toBeGreaterThanOrEqual(20);
  });
});

describe('Wave 10 Internal Site Link Resolver & Citation Extractor', () => {
  it('resolves relative, legacy hash, and blog.qianxi7988.me URLs to clean SPA paths', () => {
    expect(resolveInternalSitePath('/articles/142')).toBe('/articles/142');
    expect(resolveInternalSitePath('/hotspots/1059?tab=1#sec-2')).toBe('/hotspots/1059?tab=1#sec-2');
    expect(resolveInternalSitePath('/#/hotspots/1059')).toBe('/hotspots/1059');
    expect(resolveInternalSitePath('#/articles/42')).toBe('/articles/42');
    expect(resolveInternalSitePath('https://blog.qianxi7988.me/articles/88')).toBe('/articles/88');
    expect(resolveInternalSitePath('https://blog.qianxi7988.me/#/prompts/7')).toBe('/prompts/7');
    expect(resolveInternalSitePath('http://localhost:5173/benchmarks', 'http://localhost:5173')).toBe(
      '/benchmarks',
    );
  });

  it('rejects external domains, dangerous protocols, and non-SPA static/API paths', () => {
    expect(resolveInternalSitePath('https://arxiv.org/abs/2610.22588')).toBeNull();
    expect(resolveInternalSitePath('https://github.com/qianxi-00/My_Blog')).toBeNull();
    expect(resolveInternalSitePath('javascript:alert(1)')).toBeNull();
    expect(resolveInternalSitePath('data:text/html,boom')).toBeNull();
    expect(resolveInternalSitePath('mailto:test@example.com')).toBeNull();
    expect(resolveInternalSitePath('//evil.example/articles/1')).toBeNull();
    expect(resolveInternalSitePath('/api/v1/search')).toBeNull();
    expect(resolveInternalSitePath('/uploads/demo.png')).toBeNull();
    expect(resolveInternalSitePath('#section-only')).toBeNull();
  });

  it('extracts deduplicated internal citations while ignoring code blocks, images, and external URLs', () => {
    const md = [
      '核心分析见 [SAG2 检索剖析](/hotspots/1059) 与 [原创实践](https://blog.qianxi7988.me/articles/42)。',
      '外部论文参考 [arXiv 原文](https://arxiv.org/abs/2610.22588)，图片 ![封面](/images/cover.webp)。',
      '```python\nurl = "https://blog.qianxi7988.me/articles/999"\n```',
      '行内代码 `/hotspots/888` 不应提取。',
      '也可直达 https://blog.qianxi7988.me/prompts/12，以及重复链接 [再看一次](/hotspots/1059)。',
    ].join('\n');

    const citations = extractInternalCitations(md);
    expect(citations).toEqual([
      { path: '/hotspots/1059', label: 'SAG2 检索剖析', kindLabel: '热点' },
      { path: '/articles/42', label: '原创实践', kindLabel: '文章' },
      { path: '/prompts/12', label: '打开提示词模板', kindLabel: 'Prompt' },
    ]);
  });

  it('normalizes CRLF and excessive blank lines for clean Markdown copy', () => {
    expect(cleanMarkdownForCopy('  ## 结论\r\n\r\n\r\n- 要点 1  \r\n')).toBe('## 结论\n\n- 要点 1');
  });
});

describe('Wave 10 PetChatBubble Copy Markdown & SPA Internal Navigation', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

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

  it('copies clean Markdown with checkmark & toast feedback and navigates internal citations via SPA without reload', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const onToast = vi.fn();
    const onNavigate = vi.fn();
    let currentLocation = '/';

    const LocationProbe: React.FC = () => {
      const loc = useLocation();
      currentLocation = `${loc.pathname}${loc.search}${loc.hash}`;
      return React.createElement('span', { 'data-testid': 'loc-probe' }, currentLocation);
    };

    const aiMsg: PetChatMessage = {
      id: 'ai-w10',
      role: 'assistant',
      content:
        '## 核心结论\n\n推荐精读 [FlashAttention 实战](https://blog.qianxi7988.me/articles/42) 与 [MLA 热点](/hotspots/1059)，外链 [arXiv](https://arxiv.org/abs/2501.00001)。',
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
          { initialEntries: ['/'] },
          React.createElement(LocationProbe),
          React.createElement(PetChatBubble, {
            msg: aiMsg,
            theme: PET_THEMES.minimal,
            avatarSrc: '/images/codex-pets/guga/poster.webp',
            currentVariantSrc: '/images/codex-pets/guga/poster.webp',
            failedImages: { current: new Set<string>() },
            onAvatarError: () => {},
            messages: [aiMsg],
            onNavigate,
            onToast,
          }),
        ),
      );
    });

    // 1. Copy Markdown button exists and copies clean Markdown
    const copyBtn = container.querySelector('[data-testid="pet-copy-markdown-btn"]') as HTMLButtonElement;
    expect(copyBtn).not.toBeNull();
    expect(copyBtn.textContent).toContain('复制 Markdown');

    await act(async () => {
      copyBtn.click();
    });

    expect(writeText).toHaveBeenCalledWith(cleanMarkdownForCopy(aiMsg.content));
    expect(copyBtn.textContent).toContain('已复制 Markdown');
    expect(onToast).toHaveBeenCalledWith('已复制 Markdown 内容', 'success');

    // 2. Internal citation SPA capsules render and navigate seamlessly
    const capsuleBox = container.querySelector('[data-testid="pet-internal-citations"]');
    expect(capsuleBox).not.toBeNull();
    const capsuleLinks = Array.from(capsuleBox!.querySelectorAll('a'));
    expect(capsuleLinks.map((a) => a.getAttribute('href'))).toEqual(['/articles/42', '/hotspots/1059']);

    await act(async () => {
      capsuleLinks[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });
    expect(currentLocation).toBe('/articles/42');
    expect(onNavigate).toHaveBeenCalledTimes(1);

    // 3. Direct click on same-domain blog.qianxi7988.me link inside Markdown body also triggers SPA navigate
    await act(async () => {
      await Promise.resolve();
    });
    const inlineHotspotLink = Array.from(container.querySelectorAll('a')).find(
      (a) => a.getAttribute('href') === '/hotspots/1059' && !capsuleBox!.contains(a),
    );
    if (inlineHotspotLink) {
      await act(async () => {
        inlineHotspotLink.dispatchEvent(
          new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }),
        );
      });
      expect(currentLocation).toBe('/hotspots/1059');
      expect(onNavigate).toHaveBeenCalledTimes(2);
    }
  });
});

describe('Wave 10 DesktopPet Detail Capsule & Dynamic Context Starters Integration', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    window.localStorage.clear();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    mockCreateChatSession.mockReset().mockResolvedValue({
      id: 'sess-wave10',
      title: 'Wave 10 Session',
    });
    mockStreamAgenticChat.mockReset().mockImplementation(
      async (_sid: string, _msg: string, onEvent: (ev: any) => void) => {
        onEvent({ type: 'text', content: '这是流式测试回复，参考 [FlashAttention](/hotspots/1059)' });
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
  });

  it('keeps bottom-right AI 伴读 capsule on detail page, syncs document.title starters, and sends starter on click', async () => {
    document.title = 'FlashAttention-4 源码拆解 · DevLog';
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

    // Detail capsule remains intact
    const capsule = container.querySelector('[data-testid="pet-detail-capsule"]') as HTMLButtonElement;
    expect(capsule).not.toBeNull();
    expect(capsule.textContent).toContain('AI 伴读');

    // Open pet panel
    await act(async () => {
      capsule.click();
    });

    const starters = container.querySelector('[data-testid="pet-context-starters"]');
    expect(starters).not.toBeNull();
    expect(starters!.textContent).toContain('FlashAttention-4 源码拆解');
    expect(starters!.textContent).toContain('费曼提炼核心洞见');

    // Dynamic document.title update reflects immediately via MutationObserver
    await act(async () => {
      document.title = 'DeepSeek-V4 MoE 路由解析 · DevLog';
      await Promise.resolve();
    });
    expect(container.querySelector('[data-testid="pet-context-starters"]')!.textContent).toContain(
      'DeepSeek-V4 MoE 路由解析',
    );

    // Clicking a starter prompt dispatches it directly to streamAgenticChat
    const firstBtn = container.querySelector(
      '[data-testid="starter-prompt-detail-feynman"]',
    ) as HTMLButtonElement;
    expect(firstBtn).not.toBeNull();

    await act(async () => {
      firstBtn.click();
      await Promise.resolve();
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mockCreateChatSession).toHaveBeenCalledTimes(1);
    expect(mockStreamAgenticChat).toHaveBeenCalledTimes(1);
    const sentPrompt = mockStreamAgenticChat.mock.calls[0][1] as string;
    expect(sentPrompt).toContain('DeepSeek-V4 MoE 路由解析');
    expect(sentPrompt).toContain('费曼学习法');

    // Once conversation has messages, compact bottom quick strip appears above input
    const strip = container.querySelector('[data-testid="pet-quick-prompt-strip"]');
    expect(strip).not.toBeNull();
  });
});
