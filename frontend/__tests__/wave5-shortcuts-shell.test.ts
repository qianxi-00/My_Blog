import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../contexts/ThemeContext';
import { ToastProvider } from '../components/Toast';
import { AuthProvider } from '../contexts/AuthContext';
import PublicLayout from '../layouts/PublicLayout';
import CommandPalette from '../components/CommandPalette';
import Home from '../pages/Home';
import { SiteBootstrapProvider } from '../contexts/SiteBootstrapContext';
import KeyboardShortcutsModal, {
  GEEK_NAV_SHORTCUTS,
  G_SEQUENCE_TIMEOUT_MS,
  OPEN_OFFLINE_VAULT_EVENT,
  OPEN_SHORTCUTS_EVENT,
  isEditableElement,
  resolveGSequenceRoute,
} from '../components/KeyboardShortcutsModal';
import {
  supportsViewTransitions,
  withViewTransition,
} from '../utils/viewTransitions';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
});

describe('viewTransitions progressive enhancement & reduced motion', () => {
  let originalStartVT: unknown;
  let originalMatchMedia: typeof window.matchMedia;

  beforeEach(() => {
    originalStartVT = (document as any).startViewTransition;
    originalMatchMedia = window.matchMedia;
  });

  afterEach(() => {
    if (originalStartVT === undefined) {
      delete (document as any).startViewTransition;
    } else {
      (document as any).startViewTransition = originalStartVT;
    }
    window.matchMedia = originalMatchMedia;
  });

  it('runs callback directly when startViewTransition is unavailable', async () => {
    delete (document as any).startViewTransition;
    expect(supportsViewTransitions()).toBe(false);
    const fn = vi.fn();
    const used = await withViewTransition(fn);
    expect(used).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('skips startViewTransition when prefers-reduced-motion: reduce is active', async () => {
    const startMock = vi.fn();
    (document as any).startViewTransition = startMock;
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as any;

    const fn = vi.fn();
    const used = await withViewTransition(fn);
    expect(used).toBe(false);
    expect(startMock).not.toHaveBeenCalled();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('uses native startViewTransition and swallows AbortError on finished rejection', async () => {
    const startMock = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.reject(new DOMException('aborted', 'AbortError')) };
    });
    (document as any).startViewTransition = startMock;
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as any;

    const fn = vi.fn();
    const used = await withViewTransition(fn);
    expect(used).toBe(true);
    expect(startMock).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('falls back cleanly when startViewTransition throws synchronously', async () => {
    (document as any).startViewTransition = vi.fn(() => {
      throw new Error('unsupported state');
    });
    window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as any;

    const fn = vi.fn();
    const used = await withViewTransition(fn);
    expect(used).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('KeyboardShortcutsModal routing, guards, and HUD', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    delete (document as any).startViewTransition;
  });

  afterEach(() => {
    host.remove();
    vi.useRealTimers();
    document.body.style.overflow = '';
  });

  const LocationProbe: React.FC<{ onChange: (path: string) => void }> = ({ onChange }) => {
    const { pathname } = useLocation();
    React.useEffect(() => {
      onChange(pathname);
    }, [pathname, onChange]);
    return null;
  };

  it('registers all 24 g-sequence routes accurately with zero conflicts', () => {
    expect(GEEK_NAV_SHORTCUTS).toHaveLength(24);
    const expected: Record<string, string> = {
      h: '/',
      a: '/articles',
      r: '/hotspots',
      c: '/constellation',
      l: '/lab',
      m: '/compare',
      d: '/deck',
      p: '/prompts',
      f: '/forum',
      o: '/observatory',
      s: '/digest',
      t: '/radar',
      x: '/deconstruct',
      w: '/glossary',
      k: '/roadmaps',
      b: '/benchmarks',
      u: '/studio',
      e: '/papers',
      v: '/calculators',
      z: '/collections',
      y: '/workspace',
      i: '/inspector',
      n: '/briefings',
      j: '/about',
    };
    const keys = GEEK_NAV_SHORTCUTS.map((item) => item.key);
    expect(new Set(keys).size).toBe(24);
    for (const [key, route] of Object.entries(expected)) {
      expect(resolveGSequenceRoute(key)).toBe(route);
      expect(resolveGSequenceRoute(key.toUpperCase())).toBe(route);
    }
    expect(resolveGSequenceRoute('q')).toBeNull();
  });

  it('identifies editable DOM elements accurately', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    const childInEditable = document.createElement('span');
    editable.appendChild(childInEditable);
    const button = document.createElement('button');

    expect(isEditableElement(input)).toBe(true);
    expect(isEditableElement(textarea)).toBe(true);
    expect(isEditableElement(select)).toBe(true);
    expect(isEditableElement(editable)).toBe(true);
    expect(isEditableElement(childInEditable)).toBe(true);
    expect(isEditableElement(button)).toBe(false);
    expect(isEditableElement(null)).toBe(false);
  });

  it('toggles HUD on ?, opens via custom event, and closes on Escape', () => {
    const root = createRoot(host);
    act(() => {
      root.render(
        React.createElement(MemoryRouter, null, React.createElement(KeyboardShortcutsModal)),
      );
    });

    expect(host.querySelector('[data-testid="keyboard-shortcuts-modal"]')).toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true }));
    });
    expect(host.querySelector('[data-testid="keyboard-shortcuts-modal"]')).not.toBeNull();
    expect(host.textContent).toContain('DevLog 极客键盘快捷键面板');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('[data-testid="keyboard-shortcuts-modal"]')).toBeNull();

    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT));
    });
    expect(host.querySelector('[data-testid="keyboard-shortcuts-modal"]')).not.toBeNull();

    act(() => root.unmount());
  });

  it('handles g-chords (including g->o vs single o) and ignores editable/modifier conflicts', () => {
    let currentPath = '/';
    const vaultHandler = vi.fn();
    window.addEventListener(OPEN_OFFLINE_VAULT_EVENT, vaultHandler);

    const root = createRoot(host);
    act(() => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(LocationProbe, { onChange: (p) => (currentPath = p) }),
          React.createElement(KeyboardShortcutsModal),
        ),
      );
    });

    // Single `o` dispatches offline vault event
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true }));
    });
    expect(vaultHandler).toHaveBeenCalledTimes(1);
    expect(currentPath).toBe('/');

    // `g` -> `o` navigates to /observatory WITHOUT opening offline vault
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
    });
    expect(host.querySelector('[data-testid="g-sequence-indicator"]')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true }));
    });
    expect(currentPath).toBe('/observatory');
    expect(vaultHandler).toHaveBeenCalledTimes(1);

    // `g` -> `m` navigates to /compare
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', bubbles: true }));
    });
    expect(currentPath).toBe('/compare');

    // `g` -> `d` navigates to /deck
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true }));
    });
    expect(currentPath).toBe('/deck');

    // `g` -> `s` navigates to /digest
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', bubbles: true }));
    });
    expect(currentPath).toBe('/digest');

    // `g` -> `k` navigates to /roadmaps
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', bubbles: true }));
    });
    expect(currentPath).toBe('/roadmaps');

    // `g` -> `b` navigates to /benchmarks
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', bubbles: true }));
    });
    expect(currentPath).toBe('/benchmarks');

    // `g` -> `u` navigates to /studio
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', bubbles: true }));
    });
    expect(currentPath).toBe('/studio');

    // `g` -> `e` navigates to /papers
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'e', bubbles: true }));
    });
    expect(currentPath).toBe('/papers');

    // `g` -> `v` navigates to /calculators
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'v', bubbles: true }));
    });
    expect(currentPath).toBe('/calculators');

    // `g` -> `z` navigates to /collections
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true }));
    });
    expect(currentPath).toBe('/collections');

    // `g` -> `y` navigates to /workspace
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true }));
    });
    expect(currentPath).toBe('/workspace');

    // `g` -> `i` navigates to /inspector
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'i', bubbles: true }));
    });
    expect(currentPath).toBe('/inspector');

    // `g` -> `n` navigates to /briefings
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', bubbles: true }));
    });
    expect(currentPath).toBe('/briefings');

    // `g` -> `j` navigates to /about
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', bubbles: true }));
    });
    expect(currentPath).toBe('/about');

    // Chord timeout expires cleanly
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(G_SEQUENCE_TIMEOUT_MS + 50);
    });
    expect(host.querySelector('[data-testid="g-sequence-indicator"]')).toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
    });
    expect(currentPath).toBe('/about');

    // Input element strictly suppresses shortcuts
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: '?', shiftKey: true, bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', bubbles: true }));
    });
    expect(host.querySelector('[data-testid="keyboard-shortcuts-modal"]')).toBeNull();
    expect(vaultHandler).toHaveBeenCalledTimes(1);
    input.remove();

    // Modifier keys strictly suppress shortcuts
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', ctrlKey: true, bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'o', metaKey: true, bubbles: true }));
    });
    expect(vaultHandler).toHaveBeenCalledTimes(1);

    window.removeEventListener(OPEN_OFFLINE_VAULT_EVENT, vaultHandler);
    act(() => root.unmount());
  });
});

describe('Shell integration: PublicLayout, Home, CommandPalette', () => {
  it('PublicLayout renders collapsible 极客实验室 menu and Wave 5 footer links', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              AuthProvider,
              null,
              React.createElement(MemoryRouter, null, React.createElement(PublicLayout)),
            ),
          ),
        ),
      );
    });

    const skipLink = host.querySelector('a[href="#main-content"]');
    expect(skipLink).not.toBeNull();
    expect(skipLink?.textContent).toContain('跳至主要内容');
    expect(host.querySelector('main#main-content')).not.toBeNull();

    const workspacePill = host.querySelector('[data-testid="header-workspace-pill"]');
    expect(workspacePill).not.toBeNull();
    expect(workspacePill?.getAttribute('href')).toBe('/workspace');
    expect(workspacePill?.textContent).toContain('我的工作台');

    const nav = host.querySelector('nav[aria-label="主导航"]');
    expect(nav?.textContent).toContain('极客实验室');
    expect(nav?.textContent).toContain('AI 情报');
    // Footer includes Wave 5/7/8/9 links and shortcuts trigger
    const footer = host.querySelector('footer');
    expect(footer?.textContent).toContain('架构对决');
    expect(footer?.textContent).toContain('记忆闪卡');
    expect(footer?.textContent).toContain('定制 RSS');
    expect(footer?.textContent).toContain('通关路线图');
    expect(footer?.textContent).toContain('帕累托榜');
    expect(footer?.textContent).toContain('图与公式工坊');
    expect(footer?.textContent).toContain('论文代码库');
    expect(footer?.textContent).toContain('系统计算器');
    expect(footer?.textContent).toContain('专著书架');
    expect(footer?.textContent).toContain('科研工作台');
    expect(footer?.textContent).toContain('机制显微镜');
    expect(footer?.textContent).toContain('精读周刊');
    expect(footer?.textContent).toContain('关于与架构');
    expect(footer?.textContent).toContain('快捷键 ?');

    // Clicking dropdown reveals 3-column Research OS menu entries and actions
    const labTrigger = Array.from(nav?.querySelectorAll('button') || []).find((b) =>
      b.textContent?.includes('极客实验室'),
    );
    expect(labTrigger).toBeTruthy();
    act(() => {
      labTrigger!.click();
    });
    expect(nav?.textContent).toContain('① 交互沙盒与计算器');
    expect(nav?.textContent).toContain('② 评测、雷达与论文库');
    expect(nav?.textContent).toContain('③ 体系专著、星图与助记');
    expect(nav?.textContent).toContain('个人科研工作台');
    expect(nav?.textContent).toContain('LLM 内部机制显微镜');
    expect(nav?.textContent).toContain('AI 工程精读周刊');
    expect(nav?.textContent).toContain('关于与系统架构');
    expect(nav?.textContent).toContain('系统与显存计算器');
    expect(nav?.textContent).toContain('论文与代码探索器');
    expect(nav?.textContent).toContain('技术专著书架');
    expect(nav?.textContent).toContain('架构对决矩阵');
    expect(nav?.textContent).toContain('SM-2 记忆闪卡');
    expect(nav?.textContent).toContain('AI 技术雷达与演进史');
    expect(nav?.textContent).toContain('论文拆解与反 Slop 体检');
    expect(nav?.textContent).toContain('核心概念词典');
    expect(nav?.textContent).toContain('模型帕累托与显卡匹配');
    expect(nav?.textContent).toContain('架构图与公式工坊');
    expect(nav?.textContent).toContain('六大通关路线图');
    expect(nav?.textContent).toContain('专属订阅定制');
    expect(nav?.textContent).toContain('离线阅读仓');
    expect(nav?.textContent).toContain('快捷键');
    expect(nav?.textContent).toContain('DevLog Research OS · 二十大研究操作系统');

    act(() => root.unmount());
    host.remove();
  });

  it('Home renders 4x4=16 Research OS matrix, balanced 4x4 filters, companion links, and collapsible sections persisted in localStorage', () => {
    window.localStorage.removeItem('devlog:home-sections:v1');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const vaultHandler = vi.fn();
    window.addEventListener(OPEN_OFFLINE_VAULT_EVENT, vaultHandler);

    act(() => {
      root.render(
        React.createElement(
          SiteBootstrapProvider,
          null,
          React.createElement(MemoryRouter, null, React.createElement(Home)),
        ),
      );
    });

    const section = host.querySelector('section[aria-label="DevLog 2026 十六大极客能力生态"]');
    expect(section).not.toBeNull();
    const grid = section?.querySelector('.lg\\:grid-cols-4');
    expect(grid?.querySelectorAll('a')).toHaveLength(16);

    // Core 16 cards + companion strip
    expect(section?.textContent).toContain('算法与显存实验室');
    expect(section?.textContent).toContain('系统与显存计算器');
    expect(section?.textContent).toContain('LLM 内部机制显微镜');
    expect(section?.textContent).toContain('架构图与公式工坊');
    expect(section?.textContent).toContain('论文与代码探索器');
    expect(section?.textContent).toContain('模型帕累托与显卡匹配');
    expect(section?.textContent).toContain('架构对决矩阵');
    expect(section?.textContent).toContain('论文拆解与反 Slop 体检');
    expect(section?.textContent).toContain('神经知识星图');
    expect(section?.textContent).toContain('AI 技术雷达与演进史');
    expect(section?.textContent).toContain('六大通关路线图');
    expect(section?.textContent).toContain('技术专著书架');
    expect(section?.textContent).toContain('个人科研工作台');
    expect(section?.textContent).toContain('Prompt A/B 竞技场');
    expect(section?.textContent).toContain('间隔重复闪卡');
    expect(section?.textContent).toContain('定制 RSS 订阅');
    // Companion links & offline vault
    expect(section?.textContent).toContain('AI 工程精读周刊');
    expect(section?.textContent).toContain('透明观测台');
    expect(section?.textContent).toContain('核心概念词典');
    expect(section?.textContent).toContain('关于与系统架构');
    expect(section?.textContent).toContain('离线飞行阅读仓');

    // 5 balanced category filter tabs: 全部(16) + 4 categories × 4 cards each
    const tabs = Array.from(section?.querySelectorAll<HTMLButtonElement>('button[role="tab"]') || []);
    expect(tabs).toHaveLength(5);
    const allTab = tabs.find((b) => b.textContent?.includes('全部'));
    const sandboxTab = tabs.find((b) => b.textContent?.includes('交互沙盒与计算'));
    const researchTab = tabs.find((b) => b.textContent?.includes('论文评测与拆解'));
    const knowledgeTab = tabs.find((b) => b.textContent?.includes('图谱雷达与专著'));
    const workbenchTab = tabs.find((b) => b.textContent?.includes('工作台与助记订阅'));
    expect(allTab?.textContent).toContain('16');
    expect(sandboxTab?.textContent).toContain('4');
    expect(researchTab?.textContent).toContain('4');
    expect(knowledgeTab?.textContent).toContain('4');
    expect(workbenchTab?.textContent).toContain('4');

    act(() => {
      sandboxTab!.click();
    });
    expect(section?.querySelector('.lg\\:grid-cols-4')?.querySelectorAll('a')).toHaveLength(4);
    expect(section?.textContent).toContain('LLM 内部机制显微镜');
    expect(section?.textContent).not.toContain('论文与代码探索器');

    act(() => {
      workbenchTab!.click();
    });
    expect(section?.querySelector('.lg\\:grid-cols-4')?.querySelectorAll('a')).toHaveLength(4);
    expect(section?.textContent).toContain('个人科研工作台');
    expect(section?.textContent).not.toContain('算法与显存实验室');

    // Switch back to all and test compact 1-row toggle (4 cards)
    act(() => {
      allTab!.click();
    });
    expect(section?.querySelector('.lg\\:grid-cols-4')?.querySelectorAll('a')).toHaveLength(16);
    const compactBtn = section?.querySelector<HTMLButtonElement>('[data-testid="toggle-ecosystem-compact"]');
    expect(compactBtn).not.toBeNull();
    act(() => {
      compactBtn!.click();
    });
    expect(section?.querySelector('.lg\\:grid-cols-4')?.querySelectorAll('a')).toHaveLength(4);

    // Offline vault action
    const vaultBtn = Array.from(section?.querySelectorAll('button') || []).find((b) =>
      b.textContent?.includes('离线飞行阅读仓'),
    );
    expect(vaultBtn).toBeTruthy();
    act(() => {
      vaultBtn!.click();
    });
    expect(vaultHandler).toHaveBeenCalledTimes(1);

    // Global collapse all / expand all + localStorage persistence
    const toggleAllBtn = host.querySelector<HTMLButtonElement>('[data-testid="toggle-all-sections-btn"]');
    expect(toggleAllBtn).not.toBeNull();
    act(() => {
      toggleAllBtn!.click();
    });
    expect(toggleAllBtn?.textContent).toContain('展开全部模块');
    expect(section?.querySelector('.lg\\:grid-cols-4')).toBeNull();
    const persisted = JSON.parse(window.localStorage.getItem('devlog:home-sections:v1') || '{}');
    expect(persisted.ecosystemCompact).toBe(true);
    expect(persisted.collapsed.ecosystem).toBe(true);
    expect(persisted.collapsed.aihot).toBe(true);
    expect(persisted.collapsed.articles).toBe(true);
    expect(persisted.collapsed.hotspots).toBe(true);
    expect(persisted.collapsed.bottom).toBe(true);

    // Individual section expand works
    const ecoToggle = host.querySelector<HTMLButtonElement>('[data-testid="toggle-section-ecosystem"]');
    act(() => {
      ecoToggle!.click();
    });
    expect(ecoToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(section?.querySelector('.lg\\:grid-cols-4')).not.toBeNull();

    window.localStorage.removeItem('devlog:home-sections:v1');
    window.removeEventListener(OPEN_OFFLINE_VAULT_EVENT, vaultHandler);
    act(() => root.unmount());
    host.remove();
  });

  it('CommandPalette includes Wave 5 quick actions and dispatches offline vault / shortcuts', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onClose = vi.fn();
    const vaultHandler = vi.fn();
    window.addEventListener(OPEN_OFFLINE_VAULT_EVENT, vaultHandler);

    act(() => {
      root.render(
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              AuthProvider,
              null,
              React.createElement(
                MemoryRouter,
                null,
                React.createElement(CommandPalette, { open: true, onClose }),
              ),
            ),
          ),
        ),
      );
    });

    expect(host.textContent).toContain('打开架构对决矩阵');
    expect(host.textContent).toContain('打开间隔重复闪卡');
    expect(host.textContent).toContain('打开定制 RSS 订阅');
    expect(host.textContent).toContain('打开六大通关路线图');
    expect(host.textContent).toContain('打开模型帕累托与显卡匹配');
    expect(host.textContent).toContain('打开架构图与公式工坊');
    expect(host.textContent).toContain('打开论文与代码探索器');
    expect(host.textContent).toContain('打开 AI 系统与显存计算器');
    expect(host.textContent).toContain('打开技术专著书架');
    expect(host.textContent).toContain('打开个人科研工作台');
    expect(host.textContent).toContain('打开 LLM 内部机制显微镜');
    expect(host.textContent).toContain('打开 AI 工程精读周刊');
    expect(host.textContent).toContain('打开关于与系统架构');
    expect(host.textContent).toContain('打开离线飞行阅读仓');
    expect(host.textContent).toContain('查看键盘快捷键指南');

    const vaultAction = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('打开离线飞行阅读仓'),
    );
    expect(vaultAction).toBeTruthy();
    act(() => {
      vaultAction!.click();
    });
    expect(vaultHandler).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();

    window.removeEventListener(OPEN_OFFLINE_VAULT_EVENT, vaultHandler);
    act(() => root.unmount());
    host.remove();
  });

  it('CommandPalette renders instant 0.2ms local concept card synchronously for technical terms', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onClose = vi.fn();

    act(() => {
      root.render(
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              AuthProvider,
              null,
              React.createElement(
                MemoryRouter,
                null,
                React.createElement(CommandPalette, { open: true, onClose }),
              ),
            ),
          ),
        ),
      );
    });

    const input = host.querySelector('input') as HTMLInputElement;
    expect(input).not.toBeNull();
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )!.set!;

    for (const term of ['Muon', 'GRPO', 'MLA', 'FlashAttention', 'SAG2', 'PPO', 'Bellman']) {
      act(() => {
        nativeSetter.call(input, term);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const card = host.querySelector('[data-testid="instant-concept-card"]');
      expect(card, `expected instant card for "${term}"`).not.toBeNull();
      expect(card?.textContent).toContain('概念直答');
      expect(card?.textContent).toContain('查看词典');
      expect(card?.textContent?.toLowerCase()).toContain(term.toLowerCase());
    }

    // Non-concept Chinese action query should not trigger noisy concept card
    act(() => {
      nativeSetter.call(input, '切换主题');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="instant-concept-card"]')).toBeNull();

    act(() => root.unmount());
    host.remove();
  });
});
