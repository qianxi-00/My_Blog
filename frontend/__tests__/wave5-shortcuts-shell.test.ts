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

  it('registers all 14 g-sequence routes accurately', () => {
    expect(GEEK_NAV_SHORTCUTS).toHaveLength(14);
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
    };
    for (const [key, route] of Object.entries(expected)) {
      expect(resolveGSequenceRoute(key)).toBe(route);
      expect(resolveGSequenceRoute(key.toUpperCase())).toBe(route);
    }
    expect(resolveGSequenceRoute('z')).toBeNull();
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
    expect(currentPath).toBe('/digest');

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

    const nav = host.querySelector('nav[aria-label="主导航"]');
    expect(nav?.textContent).toContain('极客实验室');
    expect(nav?.textContent).toContain('AI 情报');
    // Footer includes Wave 5 links and shortcuts trigger
    const footer = host.querySelector('footer');
    expect(footer?.textContent).toContain('架构对决');
    expect(footer?.textContent).toContain('记忆闪卡');
    expect(footer?.textContent).toContain('定制 RSS');
    expect(footer?.textContent).toContain('快捷键 ?');

    // Clicking dropdown reveals Wave 5 entries and actions
    const labTrigger = Array.from(nav?.querySelectorAll('button') || []).find((b) =>
      b.textContent?.includes('极客实验室'),
    );
    expect(labTrigger).toBeTruthy();
    act(() => {
      labTrigger!.click();
    });
    expect(nav?.textContent).toContain('架构对决矩阵');
    expect(nav?.textContent).toContain('SM-2 记忆闪卡');
    expect(nav?.textContent).toContain('AI 技术雷达与演进史');
    expect(nav?.textContent).toContain('论文拆解与反 Slop 体检');
    expect(nav?.textContent).toContain('核心概念词典');
    expect(nav?.textContent).toContain('专属订阅定制');
    expect(nav?.textContent).toContain('离线阅读仓');
    expect(nav?.textContent).toContain('快捷键');

    act(() => root.unmount());
    host.remove();
  });

  it('Home renders all 8 geek ecosystem cards and offline vault action', () => {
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

    const section = host.querySelector('section[aria-label="DevLog 2026 十一大极客能力生态"]');
    expect(section).not.toBeNull();
    expect(section?.textContent).toContain('架构对决矩阵');
    expect(section?.textContent).toContain('间隔重复闪卡');
    expect(section?.textContent).toContain('定制 RSS 订阅');
    expect(section?.textContent).toContain('离线飞行阅读仓');

    const vaultBtn = Array.from(section?.querySelectorAll('button') || []).find((b) =>
      b.textContent?.includes('离线飞行阅读仓'),
    );
    expect(vaultBtn).toBeTruthy();
    act(() => {
      vaultBtn!.click();
    });
    expect(vaultHandler).toHaveBeenCalledTimes(1);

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
});
