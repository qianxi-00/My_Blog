// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EASE_CHART,
  EASE_EDITORIAL,
  EASE_EXIT,
  EASE_SNAPPY,
  SPRING_BOUNCE,
  SPRING_CARD,
  SPRING_PANEL,
  SPRING_TABS,
  animateNumericValue,
  evalChartEase,
  evalEditorialEase,
  evalExitEase,
  evalSnappyEase,
  smoothScrollToY,
} from '../utils/motionTokens';
import {
  MOTION_LEVEL_STORAGE_KEY,
  MotionProvider,
  detectChromiumDesktop,
  resolveEffectiveMotionLevel,
  useMotion,
  type MotionContextValue,
} from '../contexts/MotionContext';
import { MotionRoot } from '../components/motion/MotionRoot';
import { LiquidGlassSurface } from '../components/motion/LiquidGlassSurface';
import { RollingNumber } from '../components/motion/RollingNumber';
import {
  AnimatedCopyButton,
  AnimatedSwitch,
  AnimatedTabs,
  BorderBeam,
  SpotlightCard,
  SpringCollapse,
  StatefulButton,
  type StatefulButtonStatus,
} from '../components/motion/AnimatedPrimitives';
import {
  EditorialAuroraBackdrop,
  ShinyText,
  SplitText,
} from '../components/motion/TextAndBackdrop';
import {
  DragHandleButton,
  SortableList,
  applyPersistedOrder,
  reorderByIds,
} from '../components/motion/SortablePrimitives';
import {
  DEFAULT_HOME_SECTION_ORDER,
  isCustomHomeSectionOrder,
  normalizeHomeSectionOrder,
} from '../components/home/HomeSortableSections';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

const MOTION_UPGRADE_FILES: readonly string[] = [
  // Phase 0: motion-foundation
  'vite.config.ts',
  'utils/motionTokens.ts',
  'contexts/MotionContext.tsx',
  'components/motion/motionFeatures.ts',
  'components/motion/MotionRoot.tsx',
  'components/motion/LiquidGlassSurface.tsx',
  'components/motion/RollingNumber.tsx',
  'components/motion/AnimatedPrimitives.tsx',
  'components/motion/TextAndBackdrop.tsx',
  'components/motion/SortablePrimitives.tsx',
  'components/motion/MotionLevelButton.tsx',
  'components/motion/index.ts',
  // Phase 1: motion-shell
  'App.tsx',
  'layouts/PublicLayout.tsx',
  'components/MobileBottomNav.tsx',
  'components/KeyboardShortcutsModal.tsx',
  'components/ReadingProgressBar.tsx',
  'components/FloatingActions.tsx',
  'components/HotspotFloatingToolbar.tsx',
  'components/ReaderStudioBar.tsx',
  'components/Shared.tsx',
  'components/CitationModal.tsx',
  'components/MarkdownContent.tsx',
  'components/PreRenderedArticle.tsx',
  // Phase 2: motion-home
  'components/home/HomeSortableEcosystemGrid.tsx',
  'components/home/HomeSortableSections.tsx',
  'pages/Home.tsx',
  'components/HomeNewsletterHub.tsx',
  'components/QuotaResetCards.tsx',
  // Phase 3: motion-labs-dnd
  'pages/PromptDetail.tsx',
  'pages/PaperExplorer.tsx',
  'pages/ResearchWorkspace.tsx',
  'pages/SystemsCalculator.tsx',
  'pages/BenchmarkArena.tsx',
  'pages/Observatory.tsx',
  'pages/KnowledgeDeck.tsx',
  'components/deck/CurriculumExamArena.tsx',
  'pages/KnowledgeConstellation.tsx',
  'pages/CodeLab.tsx',
  // Phase 4: motion-labs-pages
  'pages/ArticleList.tsx',
  'pages/HotspotsList.tsx',
  'pages/AiHotHub.tsx',
  'pages/Archives.tsx',
  'pages/PromptLibrary.tsx',
  'pages/ForumHome.tsx',
  'pages/TechCompare.tsx',
  'pages/TechRadar.tsx',
  'pages/PaperDeconstructor.tsx',
  'pages/TechGlossary.tsx',
  'pages/ResearchRoadmaps.tsx',
  'pages/DiagramFormulaStudio.tsx',
  'pages/SeriesCollections.tsx',
  'pages/ModelInspector.tsx',
  'pages/WeeklyBriefings.tsx',
  'pages/CustomDigest.tsx',
  'pages/AboutPlatform.tsx',
  // Phase 5: motion-admin
  'components/admin/AdminPrimitives.tsx',
  'layouts/AdminLayout.tsx',
  'pages/AdminDashboard.tsx',
  'components/pipeline/PipelineOverviewCards.tsx',
  'pages/Settings.tsx',
  'components/agent/AgentComposer.tsx',
  'components/chat/ChatComposerExtras.tsx',
];

function walkTsFiles(rootDir: string): string[] {
  const results: string[] = [];
  const skip = new Set(['node_modules', 'dist', '.git', '__tests__']);
  const visit = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
        results.push(full);
      }
    }
  };
  visit(rootDir);
  return results.sort();
}

function createMatchMediaMock(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mql = {
    get matches() {
      return matches;
    },
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: vi.fn((event: string, cb: (e: MediaQueryListEvent) => void) => {
      if (event === 'change') listeners.add(cb);
    }),
    removeEventListener: vi.fn((event: string, cb: (e: MediaQueryListEvent) => void) => {
      if (event === 'change') listeners.delete(cb);
    }),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };

  const matchMedia = vi.fn().mockImplementation((query: string) => ({
    ...mql,
    media: query,
    get matches() {
      return query === '(prefers-reduced-motion: reduce)' ? matches : false;
    },
  }));

  return {
    matchMedia,
    setReducedMotion(next: boolean) {
      matches = next;
      const evt = { matches: next, media: '(prefers-reduced-motion: reduce)' } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(evt);
      }
    },
  };
}

beforeAll(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
});

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactElement): HTMLDivElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(node);
  });
  return host;
}

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
}

function setHardwareConcurrency(cores: number | undefined) {
  Object.defineProperty(navigator, 'hardwareConcurrency', {
    configurable: true,
    value: cores,
  });
}

const originalInnerWidth = window.innerWidth;
const originalMatchMedia = window.matchMedia;
const originalHardwareConcurrency = navigator.hardwareConcurrency;

beforeEach(() => {
  window.localStorage.clear();
  delete document.documentElement.dataset.motionLevel;
  setViewportWidth(1280);
  setHardwareConcurrency(8);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: createMatchMediaMock(false).matchMedia,
  });
});

afterEach(() => {
  if (root) {
    act(() => root!.unmount());
    root = null;
  }
  if (host) {
    host.remove();
    host = null;
  }
  window.localStorage.clear();
  delete document.documentElement.dataset.motionLevel;
  setViewportWidth(originalInnerWidth);
  setHardwareConcurrency(originalHardwareConcurrency);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: originalMatchMedia,
  });
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/* ============================================================================
 * 1. utils/motionTokens.ts — bezier-easing & SPRING_* tokens
 * ========================================================================== */
describe('Wave 23 Motion Tokens: bezier-easing monotonicity, boundaries & spring configs', () => {
  it('enforces exact boundaries f(0)===0, f(1)===1, 0<f(0.5)<1 and monotonic non-decreasing curves across all 4 easings', () => {
    const evaluators = [
      { name: 'evalEditorialEase', tuple: EASE_EDITORIAL, fn: evalEditorialEase },
      { name: 'evalSnappyEase', tuple: EASE_SNAPPY, fn: evalSnappyEase },
      { name: 'evalExitEase', tuple: EASE_EXIT, fn: evalExitEase },
      { name: 'evalChartEase', tuple: EASE_CHART, fn: evalChartEase },
    ];

    for (const { name, tuple, fn } of evaluators) {
      expect(tuple, `${name} tuple length`).toHaveLength(4);
      expect(fn(0), `${name}(0)`).toBe(0);
      expect(fn(1), `${name}(1)`).toBe(1);

      const mid = fn(0.5);
      expect(mid, `${name}(0.5) > 0`).toBeGreaterThan(0);
      expect(mid, `${name}(0.5) < 1`).toBeLessThan(1);

      // Verify strict monotonicity across 20 evenly spaced steps in [0, 1]
      let prev = fn(0);
      for (let step = 1; step <= 20; step += 1) {
        const t = step / 20;
        const cur = fn(t);
        expect(cur, `${name}(${t}) >= prev`).toBeGreaterThanOrEqual(prev);
        expect(cur, `${name}(${t}) > prev`).toBeGreaterThan(prev);
        expect(cur).toBeGreaterThanOrEqual(0);
        expect(cur).toBeLessThanOrEqual(1);
        prev = cur;
      }
    }

    // Editorial / Chart curves ease-out fast (f(0.5) > 0.5), while Exit accelerates out (f(0.5) < 0.5)
    expect(evalEditorialEase(0.5)).toBeGreaterThan(0.5);
    expect(evalChartEase(0.5)).toBeGreaterThan(0.5);
    expect(evalExitEase(0.5)).toBeLessThan(0.5);
  });

  it('defines valid positive spring physics parameters for SPRING_TABS, SPRING_PANEL, SPRING_BOUNCE, and SPRING_CARD', () => {
    const springs = {
      SPRING_TABS,
      SPRING_PANEL,
      SPRING_BOUNCE,
      SPRING_CARD,
    };

    for (const [name, cfg] of Object.entries(springs)) {
      expect(cfg.type, `${name}.type`).toBe('spring');
      expect(Number.isFinite(cfg.stiffness) && cfg.stiffness > 0, `${name}.stiffness`).toBe(true);
      expect(Number.isFinite(cfg.damping) && cfg.damping > 0, `${name}.damping`).toBe(true);
      expect(Number.isFinite(cfg.mass) && cfg.mass > 0, `${name}.mass`).toBe(true);
    }
  });

  it('snaps immediately in smoothScrollToY and animateNumericValue when motionLevel is off or durationMs <= 0', () => {
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    document.documentElement.dataset.motionLevel = 'off';

    const cancelScroll = smoothScrollToY(480, 420, evalEditorialEase);
    expect(scrollSpy).toHaveBeenCalledWith(0, 480);
    expect(typeof cancelScroll).toBe('function');
    cancelScroll();

    const updates: number[] = [];
    const cancelNum = animateNumericValue(10, 95, 300, (v) => updates.push(v), evalChartEase);
    expect(updates).toEqual([95]);
    expect(typeof cancelNum).toBe('function');
    cancelNum();

    delete document.documentElement.dataset.motionLevel;
    const instantUpdates: number[] = [];
    animateNumericValue(0, 42, 0, (v) => instantUpdates.push(v));
    expect(instantUpdates).toEqual([42]);
  });
});

/* ============================================================================
 * 2. contexts/MotionContext.tsx — 3-tier resolution, persistence, reduced-motion, mobile & Alt+M
 * ========================================================================== */
describe('Wave 23 MotionContext: 3-tier resolution, storage persistence, auto-downgrades & Alt+M', () => {
  it('resolves explicit & auto tiers accurately via resolveEffectiveMotionLevel()', () => {
    expect(resolveEffectiveMotionLevel('full', true, 390, 2)).toBe('full');
    expect(resolveEffectiveMotionLevel('lite', true, 1440, 16)).toBe('lite');
    expect(resolveEffectiveMotionLevel('off', false, 1440, 16)).toBe('off');

    // auto mode rules
    expect(resolveEffectiveMotionLevel('auto', true, 1440, 16)).toBe('off');
    expect(resolveEffectiveMotionLevel('auto', false, 390, 8)).toBe('lite');
    expect(resolveEffectiveMotionLevel('auto', false, 767, 8)).toBe('lite');
    expect(resolveEffectiveMotionLevel('auto', false, 768, 4)).toBe('lite');
    expect(resolveEffectiveMotionLevel('auto', false, 768, 8)).toBe('full');
    expect(resolveEffectiveMotionLevel('auto', false, 1280, undefined)).toBe('full');

    // jsdom is never treated as Chromium desktop for optical liquid glass
    expect(detectChromiumDesktop()).toBe(false);
  });

  it('persists preference to localStorage["devlog:motion-level:v1"], syncs html[data-motion-level], and rehydrates on remount', () => {
    expect(MOTION_LEVEL_STORAGE_KEY).toBe('devlog:motion-level:v1');

    let latest: MotionContextValue | null = null;
    const Probe: React.FC = () => {
      latest = useMotion();
      return React.createElement('div', { 'data-testid': 'level' }, latest.effectiveLevel);
    };

    mount(React.createElement(MotionProvider, null, React.createElement(Probe)));
    expect(latest!.preference).toBe('auto');
    expect(latest!.effectiveLevel).toBe('full');
    expect(document.documentElement.dataset.motionLevel).toBe('full');
    expect(latest!.allowAmbientLoop).toBe(true);
    expect(latest!.allowGlassRefraction).toBe(false);

    act(() => {
      latest!.setPreference('lite');
    });
    expect(window.localStorage.getItem(MOTION_LEVEL_STORAGE_KEY)).toBe('lite');
    expect(latest!.effectiveLevel).toBe('lite');
    expect(document.documentElement.dataset.motionLevel).toBe('lite');
    expect(latest!.allowAmbientLoop).toBe(false);
    expect(latest!.allowSpringLayout).toBe(true);

    // Remount and verify persistence rehydration
    act(() => root!.unmount());
    host!.remove();
    root = null;
    host = null;

    mount(React.createElement(MotionProvider, null, React.createElement(Probe)));
    expect(latest!.preference).toBe('lite');
    expect(latest!.effectiveLevel).toBe('lite');
    expect(document.documentElement.dataset.motionLevel).toBe('lite');
  });

  it('auto-downgrades to "off" when prefers-reduced-motion: reduce matches', () => {
    const mockMq = createMatchMediaMock(true);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: mockMq.matchMedia,
    });

    let latest: MotionContextValue | null = null;
    const Probe: React.FC = () => {
      latest = useMotion();
      return React.createElement('span', null, latest.effectiveLevel);
    };

    mount(React.createElement(MotionProvider, null, React.createElement(Probe)));
    expect(latest!.preference).toBe('auto');
    expect(latest!.effectiveLevel).toBe('off');
    expect(document.documentElement.dataset.motionLevel).toBe('off');
    expect(latest!.allowGlassRefraction).toBe(false);
    expect(latest!.allowAmbientLoop).toBe(false);
    expect(latest!.allowSpotlight).toBe(false);
    expect(latest!.allowSpringLayout).toBe(false);
    expect(latest!.allowNumberFlow).toBe(false);

    // Live system toggle back to no-preference upgrades auto back to full on desktop
    act(() => {
      mockMq.setReducedMotion(false);
    });
    expect(latest!.effectiveLevel).toBe('full');
    expect(document.documentElement.dataset.motionLevel).toBe('full');
  });

  it('auto-downgrades to "lite" on mobile viewports (<768px)', () => {
    setViewportWidth(390);
    setHardwareConcurrency(8);

    let latest: MotionContextValue | null = null;
    const Probe: React.FC = () => {
      latest = useMotion();
      return React.createElement('span', null, latest.effectiveLevel);
    };

    mount(React.createElement(MotionProvider, null, React.createElement(Probe)));
    expect(latest!.preference).toBe('auto');
    expect(latest!.effectiveLevel).toBe('lite');
    expect(document.documentElement.dataset.motionLevel).toBe('lite');
    expect(latest!.allowGlassRefraction).toBe(false);
    expect(latest!.allowAmbientLoop).toBe(false);
    expect(latest!.allowSpotlight).toBe(true);
    expect(latest!.allowSpringLayout).toBe(true);
    expect(latest!.allowNumberFlow).toBe(true);
  });

  it('cycles full -> lite -> off -> full on Alt+M while ignoring editable inputs', () => {
    let latest: MotionContextValue | null = null;
    const Probe: React.FC = () => {
      latest = useMotion();
      return React.createElement(
        'div',
        null,
        React.createElement('input', { 'data-testid': 'text-input', type: 'text' }),
        React.createElement('textarea', { 'data-testid': 'text-area' }),
        React.createElement('select', { 'data-testid': 'select-input' }),
        React.createElement('div', {
          'data-testid': 'editable-div',
          contentEditable: true,
          suppressContentEditableWarning: true,
        }),
      );
    };

    const el = mount(React.createElement(MotionProvider, null, React.createElement(Probe)));
    expect(latest!.effectiveLevel).toBe('full');

    const fireAltM = (target: EventTarget = window) => {
      act(() => {
        target.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'm',
            code: 'KeyM',
            altKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
    };

    // Editable targets must ignore Alt+M
    for (const testId of ['text-input', 'text-area', 'select-input', 'editable-div']) {
      const target = el.querySelector(`[data-testid="${testId}"]`)!;
      fireAltM(target);
      expect(latest!.effectiveLevel, `Alt+M inside ${testId} must be ignored`).toBe('full');
      expect(window.localStorage.getItem(MOTION_LEVEL_STORAGE_KEY)).toBeNull();
    }

    // Non-editable Alt+M cycles full -> lite -> off -> full
    fireAltM(window);
    expect(latest!.effectiveLevel).toBe('lite');
    expect(window.localStorage.getItem(MOTION_LEVEL_STORAGE_KEY)).toBe('lite');
    expect(document.documentElement.dataset.motionLevel).toBe('lite');

    fireAltM(window);
    expect(latest!.effectiveLevel).toBe('off');
    expect(window.localStorage.getItem(MOTION_LEVEL_STORAGE_KEY)).toBe('off');
    expect(document.documentElement.dataset.motionLevel).toBe('off');

    fireAltM(window);
    expect(latest!.effectiveLevel).toBe('full');
    expect(window.localStorage.getItem(MOTION_LEVEL_STORAGE_KEY)).toBe('full');
    expect(document.documentElement.dataset.motionLevel).toBe('full');
  });

  it('returns safe non-throwing defaults when useMotion() is called outside MotionProvider', () => {
    let snapshot: MotionContextValue | null = null;
    const Standalone: React.FC = () => {
      snapshot = useMotion();
      return React.createElement('span', null, snapshot.effectiveLevel);
    };

    mount(React.createElement(Standalone));
    expect(snapshot).not.toBeNull();
    expect(snapshot!.effectiveLevel).toBe('lite');
    expect(snapshot!.allowGlassRefraction).toBe(false);
    expect(() => snapshot!.setPreference('off')).not.toThrow();
    expect(() => snapshot!.cycleMotionLevel()).not.toThrow();
  });
});

/* ============================================================================
 * 3. LiquidGlassSurface — zero-crash jsdom fallback & normal-flow children
 * ========================================================================== */
describe('Wave 23 LiquidGlassSurface: jsdom fallback mode & normal-flow child rendering', () => {
  it('renders data-glass-mode="fallback" with normal-flow interactive children and zero optical backdrop in jsdom', () => {
    const onClick = vi.fn();
    const el = mount(
      React.createElement(
        MotionRoot,
        null,
        React.createElement(LiquidGlassSurface, {
          'data-testid': 'glass-card',
          className: 'rounded-2xl p-4',
          children: React.createElement(
            React.Fragment,
            null,
            React.createElement('p', { 'data-testid': 'glass-copy' }, 'DevLog Optical Panel'),
            React.createElement('button', { type: 'button', onClick }, '触发操作'),
          ),
        } as React.ComponentProps<typeof LiquidGlassSurface> & { 'data-testid': string }),
      ),
    );

    const surface = el.querySelector<HTMLDivElement>('[data-testid="glass-card"]');
    expect(surface).not.toBeNull();
    expect(surface!.getAttribute('data-glass-mode')).toBe('fallback');
    expect(surface!.className).toContain('liquid-glass-fallback');
    expect(surface!.querySelector('[aria-hidden="true"]')).toBeNull();

    const inner = surface!.firstElementChild as HTMLElement;
    expect(inner.className).toContain('relative');
    expect(inner.className).toContain('z-10');
    expect(el.querySelector('[data-testid="glass-copy"]')?.textContent).toBe('DevLog Optical Panel');

    const btn = el.querySelector<HTMLButtonElement>('button')!;
    act(() => btn.click());
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

/* ============================================================================
 * 4. RollingNumber — jsdom tabular-nums, prefix/suffix, percent & decimal formatting
 * ========================================================================== */
describe('Wave 23 RollingNumber: jsdom formatted text rendering', () => {
  it('renders tabular-nums span with prefix, suffix, percent, decimal, ungrouped, and non-finite fallback', () => {
    const el = mount(
      React.createElement(
        MotionProvider,
        null,
        React.createElement(RollingNumber, {
          value: 1280,
          prefix: '$',
          suffix: ' / mo',
          locales: 'en-US',
          'data-testid': 'rn-currency',
        }),
        React.createElement(RollingNumber, {
          value: 0.874,
          format: { style: 'percent', maximumFractionDigits: 1 },
          locales: 'en-US',
          'data-testid': 'rn-percent',
        }),
        React.createElement(RollingNumber, {
          value: 3.14159,
          format: { minimumFractionDigits: 2, maximumFractionDigits: 2 },
          locales: 'en-US',
          suffix: 'ms',
          'data-testid': 'rn-decimal',
        }),
        React.createElement(RollingNumber, {
          value: 1266,
          format: { useGrouping: false },
          'data-testid': 'rn-raw',
        }),
        React.createElement(RollingNumber, {
          value: Number.NaN,
          'data-testid': 'rn-nan',
        }),
      ),
    );

    const currency = el.querySelector('[data-testid="rn-currency"]')!;
    expect(currency.tagName).toBe('SPAN');
    expect(currency.className).toContain('tabular-nums');
    expect(currency.textContent).toBe('$1,280 / mo');

    const percent = el.querySelector('[data-testid="rn-percent"]')!;
    expect(percent.className).toContain('tabular-nums');
    expect(percent.textContent).toBe('87.4%');

    const decimal = el.querySelector('[data-testid="rn-decimal"]')!;
    expect(decimal.textContent).toBe('3.14ms');

    const raw = el.querySelector('[data-testid="rn-raw"]')!;
    expect(raw.textContent).toBe('1266');

    const nan = el.querySelector('[data-testid="rn-nan"]')!;
    expect(nan.textContent).toBe('0');
  });
});

/* ============================================================================
 * 5. AnimatedPrimitives — Switch, StatefulButton, CopyButton, Tabs, SpotlightCard, SpringCollapse
 * ========================================================================== */
describe('Wave 23 AnimatedPrimitives: a11y, state transitions & interactions', () => {
  it('AnimatedSwitch renders role="switch", aria-checked, toggles on click, and respects disabled', () => {
    const onChange = vi.fn();
    const Harness: React.FC<{ disabled?: boolean }> = ({ disabled }) => {
      const [checked, setChecked] = React.useState(false);
      return React.createElement(AnimatedSwitch, {
        checked,
        disabled,
        ariaLabel: '开启深色护眼模式',
        testId: 'motion-switch',
        onChange: (next) => {
          setChecked(next);
          onChange(next);
        },
      });
    };

    const el = mount(React.createElement(MotionProvider, null, React.createElement(Harness)));
    const sw = el.querySelector<HTMLButtonElement>('[data-testid="motion-switch"]')!;
    expect(sw.getAttribute('role')).toBe('switch');
    expect(sw.getAttribute('aria-checked')).toBe('false');
    expect(sw.getAttribute('aria-label')).toBe('开启深色护眼模式');

    act(() => sw.click());
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(sw.getAttribute('aria-checked')).toBe('true');

    act(() => sw.click());
    expect(onChange).toHaveBeenLastCalledWith(false);
    expect(sw.getAttribute('aria-checked')).toBe('false');

    // Disabled switch ignores clicks
    act(() => {
      root!.render(
        React.createElement(MotionProvider, null, React.createElement(Harness, { disabled: true })),
      );
    });
    const disabledSw = el.querySelector<HTMLButtonElement>('[data-testid="motion-switch"]')!;
    expect(disabledSw.disabled).toBe(true);
    onChange.mockClear();
    act(() => disabledSw.click());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('StatefulButton renders idle, loading (disabled + aria-busy), success, and error states cleanly', () => {
    const renderStatus = (status: StatefulButtonStatus) =>
      React.createElement(
        MotionProvider,
        null,
        React.createElement(StatefulButton, {
          status,
          loadingLabel: '提交中…',
          successLabel: '已保存',
          errorLabel: '保存失败',
          children: '保存修改',
        }),
      );

    const el = mount(renderStatus('idle'));
    let btn = el.querySelector<HTMLButtonElement>('button')!;
    expect(btn.textContent).toContain('保存修改');
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute('aria-busy')).toBe('false');

    act(() => root!.render(renderStatus('loading')));
    btn = el.querySelector<HTMLButtonElement>('button')!;
    expect(btn.textContent).toContain('提交中…');
    expect(btn.disabled).toBe(true);
    expect(btn.getAttribute('aria-busy')).toBe('true');

    act(() => root!.render(renderStatus('success')));
    btn = el.querySelector<HTMLButtonElement>('button')!;
    expect(btn.textContent).toContain('已保存');
    expect(btn.className).toContain('bg-emerald-600');

    act(() => root!.render(renderStatus('error')));
    btn = el.querySelector<HTMLButtonElement>('button')!;
    expect(btn.textContent).toContain('保存失败');
    expect(btn.className).toContain('bg-rose-600');
  });

  it('AnimatedCopyButton copies text to clipboard, transitions data-copied="true", and resets after resetMs', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const onCopied = vi.fn();

    const el = mount(
      React.createElement(
        MotionProvider,
        null,
        React.createElement(AnimatedCopyButton, {
          text: 'curl -s https://blog.qianxi7988.me/llms.txt',
          label: '复制命令',
          copiedLabel: '已复制',
          resetMs: 1200,
          onCopied,
          testId: 'copy-btn',
        }),
      ),
    );

    const btn = el.querySelector<HTMLButtonElement>('[data-testid="copy-btn"]')!;
    expect(btn.getAttribute('data-copied')).toBe('false');
    expect(btn.textContent).toContain('复制命令');

    await act(async () => {
      btn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith('curl -s https://blog.qianxi7988.me/llms.txt');
    expect(onCopied).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('data-copied')).toBe('true');
    expect(btn.textContent).toContain('已复制');

    act(() => {
      vi.advanceTimersByTime(1250);
    });
    expect(btn.getAttribute('data-copied')).toBe('false');
    expect(btn.textContent).toContain('复制命令');
  });

  it('AnimatedTabs renders role="tablist"/role="tab", switches selection, displays counts, and respects disabled tabs', () => {
    const onChange = vi.fn();
    const items = [
      { key: 'all', label: '全部', count: 16, testId: 'tab-all' },
      { key: 'sandbox', label: '沙盒', count: 4, testId: 'tab-sandbox' },
      { key: 'locked', label: '禁用', disabled: true, testId: 'tab-locked' },
    ] as const;

    const Harness: React.FC = () => {
      const [val, setVal] = React.useState<'all' | 'sandbox' | 'locked'>('all');
      return React.createElement(AnimatedTabs<'all' | 'sandbox' | 'locked'>, {
        items,
        value: val,
        variant: 'segmented',
        ariaLabel: '模块筛选',
        onChange: (next) => {
          setVal(next);
          onChange(next);
        },
      });
    };

    const el = mount(React.createElement(MotionProvider, null, React.createElement(Harness)));
    const tablist = el.querySelector('[role="tablist"]');
    expect(tablist?.getAttribute('aria-label')).toBe('模块筛选');

    const tabs = Array.from(el.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs).toHaveLength(3);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[0].textContent).toContain('16');
    expect(tabs[1].getAttribute('aria-selected')).toBe('false');

    act(() => tabs[1].click());
    expect(onChange).toHaveBeenCalledWith('sandbox');
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(tabs[0].getAttribute('aria-selected')).toBe('false');

    onChange.mockClear();
    act(() => tabs[2].click());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('SpotlightCard tracks --mx/--my via CSS custom properties and disables cleanly when off or disabled', () => {
    const el = mount(
      React.createElement(
        MotionProvider,
        null,
        React.createElement(SpotlightCard, {
          as: 'article',
          spotlightColor: 'rgba(14,165,233,0.16)',
          'data-testid': 'spot-card',
          children: 'Spotlight Content',
        } as React.ComponentProps<typeof SpotlightCard> & { 'data-testid': string }),
        React.createElement(SpotlightCard, {
          disabled: true,
          'data-testid': 'spot-disabled',
          children: 'Disabled Spotlight',
        } as React.ComponentProps<typeof SpotlightCard> & { 'data-testid': string }),
      ),
    );

    const card = el.querySelector<HTMLElement>('[data-testid="spot-card"]')!;
    expect(card.tagName).toBe('ARTICLE');
    expect(card.className).toContain('spotlight-card');

    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
      left: 20,
      top: 10,
      right: 220,
      bottom: 110,
      width: 200,
      height: 100,
      x: 20,
      y: 10,
      toJSON: () => {},
    });

    act(() => {
      card.dispatchEvent(
        new MouseEvent('pointermove', { bubbles: true, clientX: 105, clientY: 55 }),
      );
    });
    expect(card.style.getPropertyValue('--mx')).toBe('85px');
    expect(card.style.getPropertyValue('--my')).toBe('45px');

    const disabledCard = el.querySelector<HTMLElement>('[data-testid="spot-disabled"]')!;
    expect(disabledCard.className).not.toContain('spotlight-card');
  });

  it('SpringCollapse mounts children when open=true and hides them when open=false (including BorderBeam off suppression)', () => {
    window.localStorage.setItem(MOTION_LEVEL_STORAGE_KEY, 'off');

    const renderPanel = (open: boolean) =>
      React.createElement(
        MotionProvider,
        null,
        React.createElement(BorderBeam, null),
        React.createElement(SpringCollapse, {
          open,
          id: 'collapse-1',
          children: React.createElement('p', { 'data-testid': 'collapse-body' }, '展开详情内容'),
        }),
      );

    const el = mount(renderPanel(false));
    expect(el.querySelector('[data-testid="collapse-body"]')).toBeNull();
    // BorderBeam must not render in off mode
    expect(el.querySelector('.border-beam')).toBeNull();

    act(() => root!.render(renderPanel(true)));
    expect(el.querySelector('[data-testid="collapse-body"]')?.textContent).toBe('展开详情内容');
    expect(el.querySelector('#collapse-1')).not.toBeNull();

    act(() => root!.render(renderPanel(false)));
    expect(el.querySelector('[data-testid="collapse-body"]')).toBeNull();
  });
});

/* ============================================================================
 * 6. TextAndBackdrop — SplitText, ShinyText, EditorialAuroraBackdrop
 * ========================================================================== */
describe('Wave 23 TextAndBackdrop: SplitText accessibility & EditorialAuroraBackdrop lifecycle', () => {
  it('SplitText preserves full aria-label and visible text across CJK, English words, and off mode', () => {
    const cjkTitle = '极客科研操作系统';
    const enTitle = 'Personal AI Engineering Lab';

    const el = mount(
      React.createElement(
        MotionProvider,
        null,
        React.createElement(SplitText, { text: cjkTitle, as: 'h1', className: 'hero-title' }),
        React.createElement(SplitText, { text: enTitle, as: 'h2', segmentBy: 'words' }),
        React.createElement(ShinyText, null, 'DevLog v6'),
      ),
    );

    const h1 = el.querySelector('h1')!;
    expect(h1.getAttribute('aria-label')).toBe(cjkTitle);
    expect(h1.textContent).toBe(cjkTitle);

    const h2 = el.querySelector('h2')!;
    expect(h2.getAttribute('aria-label')).toBe(enTitle);
    expect(h2.textContent).toBe(enTitle);
    expect(el.querySelector('.shiny-text')?.textContent).toBe('DevLog v6');

    // Under off mode, SplitText renders plain text without per-char spans while retaining aria-label
    window.localStorage.setItem(MOTION_LEVEL_STORAGE_KEY, 'off');
    act(() => root!.unmount());
    host!.remove();
    root = null;
    host = null;

    const offEl = mount(
      React.createElement(
        MotionProvider,
        null,
        React.createElement(SplitText, { text: cjkTitle, as: 'h1' }),
      ),
    );
    const offH1 = offEl.querySelector('h1')!;
    expect(offH1.getAttribute('aria-label')).toBe(cjkTitle);
    expect(offH1.textContent).toBe(cjkTitle);
    expect(offH1.querySelectorAll('span').length).toBe(0);
  });

  it('EditorialAuroraBackdrop renders aria-hidden blobs/grid, pauses in lite, and unmounts in off mode', () => {
    // Full desktop mode -> active (data-paused="false")
    const el = mount(
      React.createElement(
        MotionProvider,
        null,
        React.createElement(EditorialAuroraBackdrop, { intensity: 'vivid', showGrid: true }),
      ),
    );
    const backdrop = el.querySelector<HTMLDivElement>('.editorial-aurora-backdrop')!;
    expect(backdrop).not.toBeNull();
    expect(backdrop.getAttribute('aria-hidden')).toBe('true');
    expect(backdrop.getAttribute('data-paused')).toBe('false');
    expect(backdrop.querySelector('.editorial-aurora-blob--primary')).not.toBeNull();
    expect(backdrop.querySelector('.editorial-aurora-blob--secondary')).not.toBeNull();
    expect(backdrop.querySelector('.editorial-aurora-grid')).not.toBeNull();

    // showGrid=false hides grid
    act(() => {
      root!.render(
        React.createElement(
          MotionProvider,
          null,
          React.createElement(EditorialAuroraBackdrop, { showGrid: false }),
        ),
      );
    });
    expect(el.querySelector('.editorial-aurora-grid')).toBeNull();

    // lite mode -> paused
    window.localStorage.setItem(MOTION_LEVEL_STORAGE_KEY, 'lite');
    act(() => root!.unmount());
    host!.remove();
    root = null;
    host = null;

    const liteEl = mount(
      React.createElement(MotionProvider, null, React.createElement(EditorialAuroraBackdrop)),
    );
    expect(
      liteEl.querySelector('.editorial-aurora-backdrop')?.getAttribute('data-paused'),
    ).toBe('true');

    // off mode -> returns null
    window.localStorage.setItem(MOTION_LEVEL_STORAGE_KEY, 'off');
    act(() => root!.unmount());
    host!.remove();
    root = null;
    host = null;

    const offEl = mount(
      React.createElement(MotionProvider, null, React.createElement(EditorialAuroraBackdrop)),
    );
    expect(offEl.querySelector('.editorial-aurora-backdrop')).toBeNull();
  });
});

/* ============================================================================
 * 7. SortablePrimitives — reorderByIds & applyPersistedOrder across all 5 DnD scenarios
 * ========================================================================== */
describe('Wave 23 SortablePrimitives: reorderByIds & applyPersistedOrder across all 5 DnD scenarios', () => {
  it('Scenario 1 (Home 5 sections): reorders sections immutably, normalizes stale IDs, and detects custom order', () => {
    const initial = [...DEFAULT_HOME_SECTION_ORDER];
    const reordered = reorderByIds(initial, (k) => k, 'hotspots', 'ecosystem');

    expect(reordered).toEqual(['hotspots', 'ecosystem', 'aihot', 'articles', 'bottom']);
    // Original array untouched
    expect(initial).toEqual(['ecosystem', 'aihot', 'articles', 'hotspots', 'bottom']);

    // Stale/duplicate persisted keys ignored; missing sections appended in original order
    const normalized = normalizeHomeSectionOrder([
      'articles',
      'deleted-legacy-section',
      'articles',
      'bottom',
    ]);
    expect(normalized).toEqual(['articles', 'bottom', 'ecosystem', 'aihot', 'hotspots']);
    expect(isCustomHomeSectionOrder(normalized)).toBe(true);
    expect(isCustomHomeSectionOrder(DEFAULT_HOME_SECTION_ORDER)).toBe(false);
  });

  it('Scenario 2 (Home 16 ecosystem cards): preserves all 16 cards across reorder, deduplication, and newly added cards', () => {
    const cards16 = Array.from({ length: 16 }, (_, i) => ({
      key: `eco-${i + 1}`,
      title: `Module ${i + 1}`,
    }));

    const moved = reorderByIds(cards16, (c) => c.key, 'eco-16', 'eco-1');
    expect(moved).toHaveLength(16);
    expect(moved[0].key).toBe('eco-16');
    expect(moved[1].key).toBe('eco-1');
    expect(moved[15].key).toBe('eco-15');

    // Saved order has only a subset + a removed key + a duplicate; all remaining cards append in order
    const persisted = ['eco-9', 'eco-2', 'removed-card', 'eco-9'];
    const restored = applyPersistedOrder(cards16, (c) => c.key, persisted);
    expect(restored).toHaveLength(16);
    expect(restored.slice(0, 3).map((c) => c.key)).toEqual(['eco-9', 'eco-2', 'eco-1']);
    expect(new Set(restored.map((c) => c.key)).size).toBe(16);
  });

  it('Scenario 3 (Prompt chain steps): reorders multi-step chain preserving step payloads & handles no-op edge cases', () => {
    const chainSteps = [
      { id: 'step-extract', title: '抽取要点', template: '{{input}}' },
      { id: 'step-critique', title: '反例审查', template: '{{prev_output}}' },
      { id: 'step-synthesize', title: '结构化输出', template: '{{prev_output}}' },
    ];

    const swapped = reorderByIds(chainSteps, (s) => s.id, 'step-synthesize', 'step-extract');
    expect(swapped.map((s) => s.id)).toEqual([
      'step-synthesize',
      'step-extract',
      'step-critique',
    ]);
    expect(swapped[0].template).toBe('{{prev_output}}');

    // No-op edge cases return shallow copy with identical order
    expect(reorderByIds(chainSteps, (s) => s.id, 'step-extract', 'step-extract')).toEqual(
      chainSteps,
    );
    expect(reorderByIds(chainSteps, (s) => s.id, 'missing', 'step-extract')).toEqual(chainSteps);
    expect(reorderByIds(chainSteps, (s) => s.id, 'step-extract', 'missing')).toEqual(chainSteps);
  });

  it('Scenario 4 (PaperExplorer basket): reorders paper basket so BibTeX / LaTeX / Markdown export follows drag order', () => {
    const basket = [
      { arxivId: '2501.00101', title: 'DeepSeek-R1' },
      { arxivId: '2502.00202', title: 'FlashMLA' },
      { arxivId: '2503.00303', title: 'NSA Attention' },
      { arxivId: '2504.00404', title: 'GRPO++' },
    ];

    const dragged = reorderByIds(basket, (p) => p.arxivId, '2504.00404', '2502.00202');
    expect(dragged.map((p) => p.arxivId)).toEqual([
      '2501.00101',
      '2504.00404',
      '2502.00202',
      '2503.00303',
    ]);

    const restored = applyPersistedOrder(
      basket,
      (p) => p.arxivId,
      dragged.map((p) => p.arxivId),
    );
    expect(restored.map((p) => p.arxivId)).toEqual(dragged.map((p) => p.arxivId));
  });

  it('Scenario 5 (ResearchWorkspace reading queue): merges persisted order with newly added cloud/starred/vault entries', () => {
    const queue = [
      { id: 'cloud:101', source: 'cloud' },
      { id: 'starred:202', source: 'starred' },
      { id: 'vault:303', source: 'vault' },
      { id: 'cloud:404', source: 'cloud' },
    ];

    const persistedIds = ['vault:303', 'stale:999', 'cloud:101'];
    const restored = applyPersistedOrder(queue, (q) => q.id, persistedIds);
    expect(restored.map((q) => q.id)).toEqual([
      'vault:303',
      'cloud:101',
      'starred:202',
      'cloud:404',
    ]);

    // Empty or null persisted order preserves original order cleanly
    expect(applyPersistedOrder(queue, (q) => q.id, null)).toEqual(queue);
    expect(applyPersistedOrder(queue, (q) => q.id, [])).toEqual(queue);
  });

  it('mounts SortableList + DragHandleButton cleanly in jsdom with accessible handles', () => {
    const items = [
      { id: 'a', label: '步骤 A' },
      { id: 'b', label: '步骤 B' },
    ];
    const onReorder = vi.fn();

    const el = mount(
      React.createElement(
        MotionProvider,
        null,
        React.createElement(SortableList<{ id: string; label: string }>, {
          items,
          getId: (item) => item.id,
          onReorder,
          renderItem: (item) =>
            React.createElement(
              'div',
              { className: 'flex items-center gap-2' },
              React.createElement(DragHandleButton, { ariaLabel: `拖拽 ${item.label}` }),
              React.createElement('span', null, item.label),
            ),
        }),
      ),
    );

    const rows = el.querySelectorAll('[data-sortable-id]');
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('data-sortable-id')).toBe('a');
    expect(rows[1].getAttribute('data-sortable-id')).toBe('b');

    const handles = el.querySelectorAll<HTMLButtonElement>('button[aria-label^="拖拽 "]');
    expect(handles).toHaveLength(2);
    expect(handles[0].getAttribute('aria-label')).toBe('拖拽 步骤 A');
  });
});

/* ============================================================================
 * 8. Static AST & Repo-Wide Hygiene Guards
 * ========================================================================== */
describe('Wave 23 Static AST & Bundle Hygiene Guards', () => {
  it('guarantees ZERO `motion` binding imports from "motion/react" or "framer-motion" across pages/, components/, layouts/, contexts/, and App.tsx', () => {
    const targetFiles = [
      ...walkTsFiles(path.join(FRONTEND_ROOT, 'pages')),
      ...walkTsFiles(path.join(FRONTEND_ROOT, 'components')),
      ...walkTsFiles(path.join(FRONTEND_ROOT, 'layouts')),
      ...walkTsFiles(path.join(FRONTEND_ROOT, 'contexts')),
      path.join(FRONTEND_ROOT, 'App.tsx'),
    ];

    expect(targetFiles.length).toBeGreaterThan(80);
    const violations: string[] = [];

    for (const absPath of targetFiles) {
      const rel = path.relative(FRONTEND_ROOT, absPath).replace(/\\/g, '/');
      const source = fs.readFileSync(absPath, 'utf8');
      if (!source.includes('motion/react') && !source.includes('framer-motion')) continue;

      const kind = absPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true, kind);

      for (const stmt of sf.statements) {
        if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
        const spec = stmt.moduleSpecifier.text;
        if (spec !== 'motion/react' && spec !== 'framer-motion') continue;

        const clause = stmt.importClause;
        if (!clause || clause.isTypeOnly) continue;
        const line = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;

        // Default import (`import motion from 'motion/react'`)
        if (clause.name) {
          violations.push(`${rel}:${line} forbidden default import '${clause.name.text}' from '${spec}'`);
        }
        // Namespace import (`import * as motion from 'motion/react'`)
        if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
          violations.push(
            `${rel}:${line} forbidden namespace import '* as ${clause.namedBindings.name.text}' from '${spec}'`,
          );
        }
        // Named import binding `motion` (or `motion as ...`)
        if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            if (el.isTypeOnly) continue;
            const importedName = el.propertyName ? el.propertyName.text : el.name.text;
            if (importedName === 'motion' || importedName === 'm') {
              violations.push(
                `${rel}:${line} forbidden named import '${importedName}' from '${spec}' (must use 'motion/react-m' for <LazyMotion strict>)`,
              );
            }
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it('guarantees ZERO native alert() / confirm() / prompt() calls across all modified & newly created motion upgrade files', () => {
    const FORBIDDEN_DIALOGS = new Set(['alert', 'confirm', 'prompt']);
    const GLOBAL_RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);
    const violations: string[] = [];

    const unwrap = (expr: ts.Expression): ts.Expression => {
      let cur = expr;
      while (
        ts.isParenthesizedExpression(cur) ||
        ts.isAsExpression(cur) ||
        ts.isNonNullExpression(cur)
      ) {
        cur = cur.expression;
      }
      return cur;
    };

    const getForbiddenDialogName = (rawExpr: ts.Expression): string | null => {
      const expr = unwrap(rawExpr);
      if (ts.isIdentifier(expr) && FORBIDDEN_DIALOGS.has(expr.text)) {
        return expr.text;
      }
      if (
        ts.isPropertyAccessExpression(expr) &&
        FORBIDDEN_DIALOGS.has(expr.name.text) &&
        ts.isIdentifier(expr.expression) &&
        GLOBAL_RECEIVERS.has(expr.expression.text)
      ) {
        return `${expr.expression.text}.${expr.name.text}`;
      }
      if (
        ts.isElementAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        GLOBAL_RECEIVERS.has(expr.expression.text) &&
        ts.isStringLiteralLike(expr.argumentExpression) &&
        FORBIDDEN_DIALOGS.has(expr.argumentExpression.text)
      ) {
        return `${expr.expression.text}["${expr.argumentExpression.text}"]`;
      }
      return null;
    };

    for (const rel of MOTION_UPGRADE_FILES) {
      const fullPath = path.join(FRONTEND_ROOT, rel);
      expect(fs.existsSync(fullPath), `Expected upgraded file ${rel} to exist`).toBe(true);
      const source = fs.readFileSync(fullPath, 'utf8');
      const kind = rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
      const sf = ts.createSourceFile(rel, source, ts.ScriptTarget.Latest, true, kind);

      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node)) {
          const hit = getForbiddenDialogName(node.expression);
          if (hit) {
            const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
            violations.push(`${rel}:${line} forbidden ${hit}() call`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(violations).toEqual([]);
  });

  it('confirms vite.config.ts splits motion-vendor, dnd-vendor, liquid-glass-vendor, and number-flow-vendor cleanly', () => {
    const viteSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'vite.config.ts'), 'utf8');

    expect(viteSrc).toContain('manualChunks');
    expect(viteSrc).toContain("'motion-vendor'");
    expect(viteSrc).toContain("'dnd-vendor'");
    expect(viteSrc).toContain("'liquid-glass-vendor'");
    expect(viteSrc).toContain("'number-flow-vendor'");
    expect(viteSrc).toContain("'react-vendor'");
    expect(viteSrc).toContain("'icons'");
    expect(viteSrc).toContain("'admin-charts'");
    expect(viteSrc).toContain("'markdown-heavy'");
    expect(viteSrc).toContain('gzipStaticPlugin()');
  });

  it('confirms components/motion/index.ts barrel excludes static domMax (motionFeatures) and SortablePrimitives (@dnd-kit)', () => {
    const barrelSrc = fs.readFileSync(
      path.join(FRONTEND_ROOT, 'components/motion/index.ts'),
      'utf8',
    );
    const sf = ts.createSourceFile(
      'components/motion/index.ts',
      barrelSrc,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );

    const exportedSpecifiers: string[] = [];
    for (const stmt of sf.statements) {
      if (
        (ts.isExportDeclaration(stmt) || ts.isImportDeclaration(stmt)) &&
        stmt.moduleSpecifier &&
        ts.isStringLiteral(stmt.moduleSpecifier)
      ) {
        exportedSpecifiers.push(stmt.moduleSpecifier.text);
      }
    }

    expect(exportedSpecifiers.some((s) => s.includes('motionFeatures'))).toBe(false);
    expect(exportedSpecifiers.some((s) => s.includes('SortablePrimitives'))).toBe(false);
    expect(exportedSpecifiers.some((s) => s.includes('@dnd-kit'))).toBe(false);
  });
});
