import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/config';
import CommandPalette, {
  DEEP_ACTION_PRESETS,
  scoreDeepActionMatch,
} from '../components/CommandPalette';
import KeyboardShortcutsModal, {
  CONTEXTUAL_SHORTCUT_GROUPS,
  DEEP_LENS_QUICK_LINKS,
  OPEN_SHORTCUTS_EVENT,
} from '../components/KeyboardShortcutsModal';
import { AuthProvider } from '../contexts/AuthContext';
import { ThemeProvider } from '../contexts/ThemeContext';
import { ToastProvider } from '../components/Toast';
import { normalizeInspectorLens } from '../utils/kvAndMtpSim';
import { normalizeExtendedCalculatorTab } from '../utils/pdAndQuantSim';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
});

function ensureMatchMedia() {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
}

const LocationProbe: React.FC<{ onChange: (full: string) => void }> = ({ onChange }) => {
  const location = useLocation();
  React.useEffect(() => {
    onChange(`${location.pathname}${location.search}${location.hash}`);
  }, [location, onChange]);
  return null;
};

function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )!.set!;
  act(() => {
    nativeSetter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function renderPalette(
  host: HTMLDivElement,
  onClose: () => void = vi.fn(),
  onLocationChange: (full: string) => void = vi.fn(),
) {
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
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/'] },
              React.createElement(LocationProbe, { onChange: onLocationChange }),
              React.createElement(CommandPalette, { open: true, onClose }),
            ),
          ),
        ),
      ),
    );
  });
  return root;
}

describe('Wave 16 CommandPalette v6 deep-link actions & KeyboardShortcutsModal HUD', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    ensureMatchMedia();
    host = document.createElement('div');
    document.body.appendChild(host);
    delete (document as any).startViewTransition;
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ selected: [], all: [], items: [] }),
    } as any);
    vi.spyOn(api, 'get').mockResolvedValue({
      data: {
        articles: [],
        hotspots: [],
        prompts: [],
        threads: [],
        facets: { all: 0, article: 0, hotspot: 0, prompt: 0, forum: 0 },
      },
    } as any);
  });

  afterEach(() => {
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.style.overflow = '';
  });

  it('registers 16 unique deep-action presets whose calculator/inspector params pass real normalizers', () => {
    expect(DEEP_ACTION_PRESETS.length).toBeGreaterThanOrEqual(14);
    expect(DEEP_ACTION_PRESETS.length).toBe(16);

    const ids = new Set(DEEP_ACTION_PRESETS.map((p) => p.id));
    const paths = new Set(DEEP_ACTION_PRESETS.map((p) => p.path));
    expect(ids.size).toBe(DEEP_ACTION_PRESETS.length);
    expect(paths.size).toBe(DEEP_ACTION_PRESETS.length);

    for (const preset of DEEP_ACTION_PRESETS) {
      if (preset.path.startsWith('/calculators?tab=')) {
        const tab = new URL(preset.path, 'https://example.test').searchParams.get('tab');
        expect(normalizeExtendedCalculatorTab(tab)).toBe(tab);
      }
      if (preset.path.startsWith('/inspector?lens=')) {
        const lens = new URL(preset.path, 'https://example.test').searchParams.get('lens');
        expect(normalizeInspectorLens(lens)).toBe(lens);
      }
    }
  });

  it('matches all core v6 queries at 0ms as index 0 without waiting for remote search', () => {
    const cases: Array<{ query: string; expectedRoute: string }> = [
      { query: 'PD', expectedRoute: '/calculators?tab=pd-disagg' },
      { query: 'MTP', expectedRoute: '/inspector?lens=mtp-tree' },
      { query: '证书', expectedRoute: '/deck?mode=exam' },
      { query: '304', expectedRoute: '/observatory' },
      { query: 'ADR', expectedRoute: '/radar#radar-stack-builder' },
      { query: '账单', expectedRoute: '/benchmarks#api-bill-simulator' },
      { query: 'quiz', expectedRoute: '/deck?mode=quiz' },
      { query: 'quant', expectedRoute: '/calculators?tab=quant' },
      { query: 'vllm', expectedRoute: '/calculators?tab=serving' },
      { query: 'paged', expectedRoute: '/inspector?lens=paged-kv' },
      { query: 'attention', expectedRoute: '/inspector?lens=attention' },
      { query: 'fp8-bits', expectedRoute: '/inspector?lens=precision' },
      { query: 'duel', expectedRoute: '/benchmarks#radar-duel' },
      { query: 'passport', expectedRoute: '/workspace' },
    ];

    const root = renderPalette(host);
    const input = host.querySelector('input') as HTMLInputElement;
    expect(input).not.toBeNull();

    for (const { query, expectedRoute } of cases) {
      setInputValue(input, query);
      const top = host.querySelector('[data-cmd-index="0"]') as HTMLButtonElement | null;
      expect(top, `expected instant match at index 0 for "${query}"`).not.toBeNull();
      expect(top?.getAttribute('data-testid')).toBe('cmdk-deep-action');
      expect(top?.getAttribute('data-deep-route'), `query="${query}"`).toBe(expectedRoute);
    }

    // Remote API should NOT have been called yet (still inside 200ms debounce)
    expect(api.get).not.toHaveBeenCalled();

    // Pure scoring helper should never leak false positives for unrelated terms
    const pdPreset = DEEP_ACTION_PRESETS.find((p) => p.id === 'deep-calc-pd-disagg')!;
    expect(scoreDeepActionMatch(pdPreset, 'PD')).toBe(100);
    expect(scoreDeepActionMatch(pdPreset, 'muon')).toBe(0);

    act(() => root.unmount());
  });

  it('navigates cleanly on Enter key and click for deep-action commands', () => {
    let currentLocation = '/';
    const onClose = vi.fn();
    const root = renderPalette(host, onClose, (loc) => {
      currentLocation = loc;
    });
    const input = host.querySelector('input') as HTMLInputElement;

    // Enter navigation for "PD"
    setInputValue(input, 'PD');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(currentLocation).toBe('/calculators?tab=pd-disagg');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Click navigation for "账单"
    setInputValue(input, '账单');
    const billBtn = host.querySelector('[data-cmd-index="0"]') as HTMLButtonElement;
    expect(billBtn?.getAttribute('data-deep-route')).toBe('/benchmarks#api-bill-simulator');
    act(() => {
      billBtn.click();
    });
    expect(currentLocation).toBe('/benchmarks#api-bill-simulator');
    expect(onClose).toHaveBeenCalledTimes(2);

    act(() => root.unmount());
  });

  it('renders upgraded KeyboardShortcutsModal HUD with contextual shortcuts and clickable deep-lens pills', () => {
    let currentLocation = '/';
    const root = createRoot(host);
    act(() => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(LocationProbe, { onChange: (loc) => (currentLocation = loc) }),
          React.createElement(KeyboardShortcutsModal),
        ),
      );
    });

    act(() => {
      window.dispatchEvent(new CustomEvent(OPEN_SHORTCUTS_EVENT));
    });

    expect(CONTEXTUAL_SHORTCUT_GROUPS).toHaveLength(4);
    expect(DEEP_LENS_QUICK_LINKS.length).toBeGreaterThanOrEqual(8);

    const ctxSection = host.querySelector('[data-testid="contextual-shortcuts-section"]');
    expect(ctxSection).not.toBeNull();
    expect(ctxSection?.textContent).toContain('Alt');
    expect(ctxSection?.textContent).toContain('Z');
    expect(ctxSection?.textContent).toContain('灯箱');
    expect(ctxSection?.textContent).toContain('统考');
    expect(ctxSection?.textContent).toContain('Tab');

    const deepSection = host.querySelector('[data-testid="deep-lens-shortcuts-section"]');
    expect(deepSection).not.toBeNull();
    const examPill = Array.from(deepSection?.querySelectorAll('button') || []).find((btn) =>
      btn.textContent?.includes('通关统考与证书'),
    );
    expect(examPill).toBeTruthy();
    act(() => {
      examPill!.click();
    });
    expect(currentLocation).toBe('/deck?mode=exam');
    expect(host.querySelector('[data-testid="keyboard-shortcuts-modal"]')).toBeNull();

    act(() => root.unmount());
  });

  it('passes static hygiene & safety checks on both modified components', () => {
    const componentsDir = path.resolve(__dirname, '../components');
    for (const fileName of ['CommandPalette.tsx', 'KeyboardShortcutsModal.tsx']) {
      const source = fs.readFileSync(path.join(componentsDir, fileName), 'utf8');
      expect(source).not.toMatch(/\b(alert|confirm|prompt)\s*\(/);
      expect(source).not.toMatch(/dangerouslySetInnerHTML/);
      expect(source).not.toMatch(/\beval\s*\(|new\s+Function\s*\(/);
      expect(source).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    }
  });
});
