import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import MobileBottomNav, { shouldHideMobileBottomNav } from '../components/MobileBottomNav';
import FloatingActions, {
  PROGRESS_RING_CIRCUMFERENCE,
  computeScrollProgress,
  getProgressRingDashOffset,
} from '../components/FloatingActions';
import HotspotFloatingToolbar from '../components/HotspotFloatingToolbar';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 20 MobileBottomNav WCAG landmark, aria-current & safe-area print guards', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
  });

  it('renders semantic <nav aria-label="移动端主导航"> with safe-area padding, no-print/print:hidden, and exact single aria-current="page"', () => {
    const cases: Array<{ route: string; expectedLabel: string | null }> = [
      { route: '/', expectedLabel: '首页' },
      { route: '/hotspots', expectedLabel: '热点' },
      { route: '/hotspots/1370', expectedLabel: '热点' },
      { route: '/aihot', expectedLabel: 'AI 情报' },
      { route: '/ai-daily', expectedLabel: 'AI 情报' },
      { route: '/ai-weekly', expectedLabel: 'AI 情报' },
      { route: '/leaderboard', expectedLabel: 'AI 情报' },
      { route: '/ai-resets', expectedLabel: 'AI 情报' },
      { route: '/prompts', expectedLabel: '提示词' },
      { route: '/prompts/42', expectedLabel: '提示词' },
      { route: '/archives', expectedLabel: '归档' },
      { route: '/articles/99', expectedLabel: null },
    ];

    for (const { route, expectedLabel } of cases) {
      act(() => {
        root.render(
          React.createElement(
            MemoryRouter,
            { key: route, initialEntries: [route] },
            React.createElement(MobileBottomNav),
          ),
        );
      });

      const nav = host.querySelector('nav[aria-label="移动端主导航"]');
      expect(nav, `missing nav landmark on ${route}`).not.toBeNull();
      expect(nav!.className).toContain('pb-[env(safe-area-inset-bottom)]');
      expect(nav!.className).toContain('no-print');
      expect(nav!.className).toContain('print:hidden');
      expect(nav!.className).toContain('overflow-x-hidden');

      const activeLinks = Array.from(nav!.querySelectorAll('a[aria-current="page"]'));
      if (expectedLabel === null) {
        expect(activeLinks, `expected 0 active tabs on ${route}`).toHaveLength(0);
      } else {
        expect(activeLinks, `expected exactly 1 active tab on ${route}`).toHaveLength(1);
        expect(activeLinks[0].textContent?.trim()).toBe(expectedLabel);
      }
    }
  });

  it('hides MobileBottomNav on auth, write, and admin routes', () => {
    for (const route of ['/login', '/register', '/forgot-password', '/write', '/write/12', '/admin', '/admin/ai-agent']) {
      expect(shouldHideMobileBottomNav(route), `should hide on ${route}`).toBe(true);
      act(() => {
        root.render(
          React.createElement(
            MemoryRouter,
            { key: route, initialEntries: [route] },
            React.createElement(MobileBottomNav),
          ),
        );
      });
      expect(host.querySelector('nav')).toBeNull();
    }
  });
});

describe('Wave 20 FloatingActions SVG scroll progress ring, Cmd+K trigger & back-to-top', () => {
  let host: HTMLDivElement;
  let root: Root;
  let scrollToMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    scrollToMock = vi.fn();

    Object.defineProperty(window, 'scrollTo', {
      configurable: true,
      writable: true,
      value: scrollToMock,
    });
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      writable: true,
      value: 0,
    });
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      writable: true,
      value: 800,
    });
    Object.defineProperty(document.documentElement, 'scrollHeight', {
      configurable: true,
      writable: true,
      value: 2800,
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('computes clamped reading progress percentage and stroke-dashoffset accurately', () => {
    expect(computeScrollProgress(0, 2800, 800)).toBe(0);
    expect(computeScrollProgress(1000, 2800, 800)).toBe(50);
    expect(computeScrollProgress(2000, 2800, 800)).toBe(100);
    expect(computeScrollProgress(5000, 2800, 800)).toBe(100);
    expect(computeScrollProgress(-100, 2800, 800)).toBe(0);
    // Short page where content fits inside viewport
    expect(computeScrollProgress(0, 600, 800)).toBe(0);
    expect(computeScrollProgress(0, 0, 800)).toBe(0);

    expect(getProgressRingDashOffset(0)).toBeCloseTo(PROGRESS_RING_CIRCUMFERENCE, 6);
    expect(getProgressRingDashOffset(50)).toBeCloseTo(PROGRESS_RING_CIRCUMFERENCE / 2, 6);
    expect(getProgressRingDashOffset(100)).toBeCloseTo(0, 6);
    expect(getProgressRingDashOffset(Number.NaN)).toBeCloseTo(PROGRESS_RING_CIRCUMFERENCE, 6);
  });

  it('updates SVG stroke-dashoffset on passive scroll, scrolls smoothly to top, and dispatches cmd-palette-open', () => {
    const cmdSpy = vi.fn();
    window.addEventListener('cmd-palette-open', cmdSpy);

    const onLike = vi.fn();
    const onScrollToComments = vi.fn();

    act(() => {
      root.render(
        React.createElement(FloatingActions, {
          likeCount: 12,
          liked: false,
          commentCount: 3,
          onLike,
          onScrollToComments,
        }),
      );
    });

    const desktopBar = host.querySelector('[role="toolbar"][aria-label="文章快捷操作"]');
    expect(desktopBar).not.toBeNull();
    expect(desktopBar!.className).toContain('no-print');
    expect(desktopBar!.className).toContain('print:hidden');

    // Simulate scrolling halfway down (scrollY=1000 of 2000 scrollable => 50%)
    act(() => {
      Object.defineProperty(window, 'scrollY', { configurable: true, writable: true, value: 1000 });
      window.dispatchEvent(new Event('scroll'));
    });

    const topButtons = Array.from(host.querySelectorAll('button[data-progress]'));
    // Desktop + mobile buttons both rendered when scrollY > 600
    expect(topButtons).toHaveLength(2);
    for (const btn of topButtons) {
      expect(btn.getAttribute('data-progress')).toBe('50');
      expect(btn.getAttribute('aria-label')).toContain('返回顶部');
      expect(btn.getAttribute('aria-label')).toContain('50%');
      const circles = btn.querySelectorAll('svg circle');
      expect(circles).toHaveLength(2);
      expect(Number(circles[1].getAttribute('stroke-dashoffset'))).toBeCloseTo(
        PROGRESS_RING_CIRCUMFERENCE / 2,
        4,
      );
    }

    const mobileGroup = host.querySelector('[role="group"][aria-label="快捷搜索与返回顶部"]');
    expect(mobileGroup).not.toBeNull();
    expect(mobileGroup!.className).toContain('no-print');
    expect(mobileGroup!.className).toContain('print:hidden');
    expect(mobileGroup!.className).toContain('env(safe-area-inset-bottom)');
    expect(mobileGroup!.className).toContain('md:bottom-20');

    // Trigger scroll to top
    act(() => {
      (topButtons[0] as HTMLButtonElement).click();
    });
    expect(scrollToMock).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });

    // Trigger global Cmd+K search from both desktop & mobile buttons
    const searchButtons = Array.from(host.querySelectorAll('button[aria-label="打开全局搜索 (Cmd+K)"]'));
    expect(searchButtons).toHaveLength(2);
    act(() => {
      (searchButtons[0] as HTMLButtonElement).click();
      (searchButtons[1] as HTMLButtonElement).click();
    });
    expect(cmdSpy).toHaveBeenCalledTimes(2);

    window.removeEventListener('cmd-palette-open', cmdSpy);
  });
});

describe('Wave 20 HotspotFloatingToolbar a11y labels, safe-area clearance & print hiding', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    vi.unstubAllGlobals();
  });

  it('adds no-print print:hidden to all 3 responsive shells and gives every button an aria-label', () => {
    act(() => {
      root.render(
        React.createElement(HotspotFloatingToolbar, {
          title: 'Test Hotspot',
          onBackToList: vi.fn(),
          onScrollToTop: vi.fn(),
          onScrollToComments: vi.fn(),
          onCopyLink: vi.fn(),
          previousItem: { label: 'Prev', title: '上一篇标题', onClick: vi.fn() },
          nextItem: null,
        }),
      );
    });

    const toolbars = Array.from(host.querySelectorAll('[role="toolbar"][aria-label="热点阅读快捷工具栏"]'));
    expect(toolbars).toHaveLength(3);
    for (const tb of toolbars) {
      expect(tb.className).toContain('no-print');
      expect(tb.className).toContain('print:hidden');
    }

    // Mobile bar must clear MobileBottomNav + iOS safe-area
    expect(toolbars[0].className).toContain('env(safe-area-inset-bottom)');
    expect(toolbars[0].className).toContain('md:bottom-4');

    // Every single button across mobile, desktop dock, and ultrawide rail must have a non-empty aria-label
    const buttons = Array.from(host.querySelectorAll('button'));
    expect(buttons.length).toBeGreaterThanOrEqual(18);
    for (const btn of buttons) {
      expect((btn.getAttribute('aria-label') || '').trim().length, `missing aria-label on "${btn.textContent}"`).toBeGreaterThan(0);
    }
  });
});

describe('Wave 20 Rules-of-Hooks & Zero alert() guards across target components', () => {
  const targetFiles = [
    'components/MobileBottomNav.tsx',
    'components/FloatingActions.tsx',
    'components/HotspotFloatingToolbar.tsx',
  ];

  const HOOK_CALL_RE =
    /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|Location)\s*(?:<[^>]*>)?\s*\(/;

  it('keeps all React hooks before any early return and forbids alert() calls', () => {
    for (const relPath of targetFiles) {
      const source = fs.readFileSync(path.join(FRONTEND_ROOT, relPath), 'utf-8');
      expect(source, `forbidden alert() in ${relPath}`).not.toMatch(/\balert\s*\(/);

      const lines = source.split(/\r?\n/);
      const compStart = lines.findIndex((l) => /^const\s+(?:MobileBottomNav|FloatingActions|HotspotFloatingToolbar)\s*:\s*React\.FC/.test(l));
      expect(compStart, `component definition not found in ${relPath}`).toBeGreaterThanOrEqual(0);

      let earlyReturnLine = -1;
      for (let i = compStart + 1; i < lines.length; i += 1) {
        if (/^};/.test(lines[i])) break;
        if (earlyReturnLine === -1 && /^\s{2,4}if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(lines[i])) {
          if (/\breturn\s*(?:\(|<|null\b)/.test(lines.slice(i, i + 4).join('\n'))) {
            earlyReturnLine = i;
            continue;
          }
        }
        if (earlyReturnLine !== -1 && HOOK_CALL_RE.test(lines[i])) {
          throw new Error(`Hook called after early return in ${relPath}:${i + 1}: ${lines[i]}`);
        }
      }
    }
  });
});
