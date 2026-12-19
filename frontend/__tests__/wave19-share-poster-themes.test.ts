import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import SharePosterModal, {
  MAX_POSTER_QUOTE_LENGTH,
  OPEN_SHARE_POSTER_EVENT,
  POSTER_THEMES,
  POSTER_THEME_ORDER,
  POSTER_THEME_STORAGE_KEY,
  buildPosterSvg,
  clampPosterQuote,
  copyPosterImageBlobToClipboard,
  escapeXml,
  formatShortShareUrl,
  generateUrlFingerprintMatrix,
  loadSavedPosterTheme,
  normalizePosterThemeId,
  openSharePosterModal,
  resolveInitialPosterTheme,
  resolvePosterData,
  savePosterTheme,
  type SharePosterPayload,
} from '../components/SharePosterModal';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const SHARE_POSTER_PATH = path.join(FRONTEND_ROOT, 'components/SharePosterModal.tsx');

const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useLayoutEffect',
  'useReducer',
  'useContext',
]);

const ALERT_RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);

function scanNativeAlertCalls(fileLabel: string, source: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const isAlertCallee = (expr: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr)) {
      return isAlertCallee(expr.expression);
    }
    if (ts.isIdentifier(expr) && expr.text === 'alert') return true;
    if (
      ts.isPropertyAccessExpression(expr) &&
      expr.name.text === 'alert' &&
      ts.isIdentifier(expr.expression) &&
      ALERT_RECEIVERS.has(expr.expression.text)
    ) {
      return true;
    }
    if (
      ts.isElementAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      ALERT_RECEIVERS.has(expr.expression.text) &&
      ts.isStringLiteralLike(expr.argumentExpression) &&
      expr.argumentExpression.text === 'alert'
    ) {
      return true;
    }
    return false;
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isAlertCallee(node.expression)) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
      violations.push(`${fileLabel}:${line + 1} ${node.getText(sf)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

function scanHooksViolations(fileLabel: string, source: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const getHookName = (expr: ts.Expression): string | null => {
    if (ts.isIdentifier(expr) && GUARDED_HOOKS.has(expr.text)) return expr.text;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'React' &&
      GUARDED_HOOKS.has(expr.name.text)
    ) {
      return `React.${expr.name.text}`;
    }
    return null;
  };

  const containsDirectReturn = (node: ts.Node): boolean => {
    let found = false;
    const walk = (cur: ts.Node) => {
      if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isReturnStatement(cur)) {
        found = true;
        return;
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return found;
  };

  const findDirectHooks = (node: ts.Node): Array<{ hook: string; line: number }> => {
    const found: Array<{ hook: string; line: number }> = [];
    const walk = (cur: ts.Node) => {
      if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isCallExpression(cur)) {
        const hook = getHookName(cur.expression);
        if (hook) {
          const { line } = sf.getLineAndCharacterOfPosition(cur.getStart(sf));
          found.push({ hook, line: line + 1 });
        }
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return found;
  };

  const checkBlock = (componentName: string, body: ts.Block) => {
    let earlyReturnLine: number | null = null;
    for (const stmt of body.statements) {
      if (earlyReturnLine !== null) {
        for (const call of findDirectHooks(stmt)) {
          violations.push(
            `${componentName}: hook ${call.hook} at line ${call.line} appears after early return at line ${earlyReturnLine}`,
          );
        }
      }
      if (ts.isIfStatement(stmt)) {
        const ifLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        for (const call of findDirectHooks(stmt.thenStatement)) {
          violations.push(`${componentName}: hook ${call.hook} at line ${call.line} inside if at line ${ifLine}`);
        }
        if (stmt.elseStatement) {
          for (const call of findDirectHooks(stmt.elseStatement)) {
            violations.push(`${componentName}: hook ${call.hook} at line ${call.line} inside else at line ${ifLine}`);
          }
        }
        if (earlyReturnLine === null && containsDirectReturn(stmt)) {
          earlyReturnLine = ifLine;
        }
      } else if (ts.isReturnStatement(stmt)) {
        if (earlyReturnLine === null) {
          earlyReturnLine = sf.getLineAndCharacterOfPosition(stmt.getStart(sf)).line + 1;
        }
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /^[A-Z]/.test(node.name.text) && node.initializer) {
      if (ts.isArrowFunction(node.initializer) && ts.isBlock(node.initializer.body)) {
        checkBlock(node.name.text, node.initializer.body);
      }
    } else if (ts.isFunctionDeclaration(node) && node.name && /^[A-Z]/.test(node.name.text) && node.body) {
      checkBlock(node.name.text, node.body);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

describe('Wave 19 SharePosterModal 2.0: 4 Designer Themes & localStorage Persistence', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('defines all 4 canonical designer themes with distinct aesthetics and legacy alias compatibility', () => {
    expect(POSTER_THEME_ORDER).toEqual([
      'cyber-dark',
      'mit-paper',
      'emerald-matrix',
      'amber-keynote',
    ]);

    for (const id of POSTER_THEME_ORDER) {
      const spec = POSTER_THEMES[id];
      expect(spec.id).toBe(id);
      expect(spec.name.length).toBeGreaterThan(2);
      expect(spec.badge.length).toBeGreaterThan(2);
      expect(spec.bgTop).toMatch(/^#[0-9A-F]{6}$/i);
      expect(spec.bgBottom).toMatch(/^#[0-9A-F]{6}$/i);
    }

    expect(POSTER_THEMES['mit-paper'].isLight).toBe(true);
    expect(POSTER_THEMES['mit-paper'].titleFont).toContain('serif');
    expect(POSTER_THEMES['cyber-dark'].isLight).toBe(false);
    expect(POSTER_THEMES['emerald-matrix'].patternStyle).toBe('matrix-grid');
    expect(POSTER_THEMES['amber-keynote'].patternStyle).toBe('keynote-glow');

    // Legacy theme aliases map cleanly without breaking Wave 6/12/13 callers
    expect(normalizePosterThemeId('midnight')).toBe('cyber-dark');
    expect(normalizePosterThemeId('academic')).toBe('mit-paper');
    expect(normalizePosterThemeId('amber')).toBe('amber-keynote');
    expect(normalizePosterThemeId('emerald-matrix')).toBe('emerald-matrix');
    expect(normalizePosterThemeId('unknown-theme')).toBe('cyber-dark');
    expect(normalizePosterThemeId(undefined, 'mit-paper')).toBe('mit-paper');
  });

  it('persists theme preference under localStorage["devlog:poster-theme:v1"] with corrupt & throwing storage resilience', () => {
    expect(POSTER_THEME_STORAGE_KEY).toBe('devlog:poster-theme:v1');
    expect(loadSavedPosterTheme()).toBe('cyber-dark');

    savePosterTheme('mit-paper');
    expect(window.localStorage.getItem(POSTER_THEME_STORAGE_KEY)).toBe('mit-paper');
    expect(loadSavedPosterTheme()).toBe('mit-paper');

    // Legacy alias saved directly is still normalized safely
    window.localStorage.setItem(POSTER_THEME_STORAGE_KEY, 'amber');
    expect(loadSavedPosterTheme()).toBe('amber-keynote');

    // Corrupt value falls back safely to cyber-dark
    window.localStorage.setItem(POSTER_THEME_STORAGE_KEY, '{not-valid-theme');
    expect(loadSavedPosterTheme()).toBe('cyber-dark');

    // Throwing storage never crashes
    const brokenStorage = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(loadSavedPosterTheme(brokenStorage)).toBe('cyber-dark');
    expect(savePosterTheme('emerald-matrix', brokenStorage)).toBe('emerald-matrix');
    expect(resolveInitialPosterTheme('academic', brokenStorage)).toBe('mit-paper');
  });
});

describe('Wave 19 SharePosterModal 2.0: Vector SVG Generator & XML Injection Safety', () => {
  it('strictly escapes XML special characters and strips illegal XML control characters', () => {
    const raw = `<script>alert("xss" & 'evil')</script>\u0000\u0007`;
    const escaped = escapeXml(raw);
    expect(escaped).toBe('&lt;script&gt;alert(&quot;xss&quot; &amp; &apos;evil&apos;)&lt;/script&gt;');
    expect(escaped).not.toContain('<script>');
    expect(escaped).not.toContain('\u0000');
  });

  it('generates valid standalone SVG across all 4 themes with 100% XSS/XML escaping for hostile inputs', () => {
    const hostilePayload: SharePosterPayload = {
      title: `MLA & FlashAttention <script>alert(1)</script> "Benchmark"`,
      quote: `核心结论: O(N) & <img src=x onerror=alert(2)> 'zero-copy' 提速 3.4x`,
      category: `AI <Infra> & Lab`,
      tags: ['KV&Cache', '<script>x</script>', 'FP8"Quant'],
      author: `QianXi <Admin> & "Dev"`,
      publishedAt: '2026-12-19',
      url: 'https://blog.qianxi7988.me/articles/mla-bench?a=1&b=2',
      metrics: [
        { label: 'Speed<Up>', value: '3.4× & +' },
        { label: 'VRAM', value: '50%' },
      ],
    };

    const resolved = resolvePosterData(hostilePayload);
    expect(resolved.hashCode).toHaveLength(6);
    expect(generateUrlFingerprintMatrix(resolved.fullUrl, 11)).toHaveLength(11);
    expect(formatShortShareUrl(hostilePayload.url).shortDisplay).toContain('blog.qianxi7988.me');

    for (const themeId of POSTER_THEME_ORDER) {
      const svg = buildPosterSvg(resolved, themeId);
      expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
      expect(svg).toContain(`data-poster-theme="${themeId}"`);
      expect(svg).toContain(POSTER_THEMES[themeId].badge);

      // Zero raw unescaped <script> / <img> elements and escaped XML entities present
      expect(svg).not.toMatch(/<script\b/i);
      expect(svg).not.toMatch(/<img\b/i);
      expect(svg).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
      expect(svg).toContain('&lt;img src=x onerror=alert(2)&gt;');
      expect(svg).toContain('&amp;');

      // Verify well-formed XML via DOMParser & zero executable DOM elements/event-handler attributes
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      expect(doc.querySelector('parsererror')).toBeNull();
      expect(doc.documentElement.tagName.toLowerCase()).toBe('svg');
      expect(doc.documentElement.getAttribute('viewBox')).toBe('0 0 600 840');
      expect(doc.querySelectorAll('script, img, foreignObject')).toHaveLength(0);
      for (const el of Array.from(doc.querySelectorAll('*'))) {
        for (const attr of Array.from(el.attributes)) {
          expect(attr.name.toLowerCase().startsWith('on')).toBe(false);
        }
      }
    }
  });

  it('clamps custom quote length to prevent poster layout overflow', () => {
    const overlong = '深'.repeat(MAX_POSTER_QUOTE_LENGTH + 80);
    const clamped = clampPosterQuote(overlong);
    expect(clamped.length).toBe(MAX_POSTER_QUOTE_LENGTH);
  });
});

describe('Wave 19 SharePosterModal 2.0: Clipboard Image Copy & Graceful Fallback', () => {
  const originalClipboard = navigator.clipboard;
  const originalClipboardItem = (globalThis as unknown as { ClipboardItem?: unknown }).ClipboardItem;

  afterEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: originalClipboard,
      configurable: true,
      writable: true,
    });
    if (originalClipboardItem === undefined) {
      delete (globalThis as unknown as { ClipboardItem?: unknown }).ClipboardItem;
    } else {
      (globalThis as unknown as { ClipboardItem?: unknown }).ClipboardItem = originalClipboardItem;
    }
    vi.restoreAllMocks();
  });

  it('writes image/png ClipboardItem via navigator.clipboard.write when supported', async () => {
    const writeMock = vi.fn().mockResolvedValue(undefined);
    const createdItems: Array<Record<string, Blob>> = [];
    class FakeClipboardItem {
      data: Record<string, Blob>;
      constructor(data: Record<string, Blob>) {
        this.data = data;
        createdItems.push(data);
      }
    }

    Object.defineProperty(navigator, 'clipboard', {
      value: { write: writeMock, writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
      writable: true,
    });
    (globalThis as unknown as { ClipboardItem: unknown }).ClipboardItem = FakeClipboardItem;

    const pngBlob = new Blob(['png-bytes'], { type: 'image/png' });
    const result = await copyPosterImageBlobToClipboard(pngBlob, 'https://blog.qianxi7988.me/articles/1');

    expect(result).toBe('copied-img');
    expect(writeMock).toHaveBeenCalledTimes(1);
    expect(createdItems).toHaveLength(1);
    expect(createdItems[0]['image/png']).toBe(pngBlob);
  });

  it('gracefully degrades to URL copy when ClipboardItem is missing or clipboard.write rejects', async () => {
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true,
      writable: true,
    });
    delete (globalThis as unknown as { ClipboardItem?: unknown }).ClipboardItem;

    const pngBlob = new Blob(['png-bytes'], { type: 'image/png' });
    const statusMissing = await copyPosterImageBlobToClipboard(pngBlob, 'https://blog.qianxi7988.me/articles/2');
    expect(statusMissing).toBe('copy-fallback');
    expect(writeTextMock).toHaveBeenCalledWith('https://blog.qianxi7988.me/articles/2');

    // Now test rejection path
    const rejectingWrite = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    class FakeClipboardItem {
      constructor(public data: Record<string, Blob>) {}
    }
    Object.defineProperty(navigator, 'clipboard', {
      value: { write: rejectingWrite, writeText: writeTextMock },
      configurable: true,
      writable: true,
    });
    (globalThis as unknown as { ClipboardItem: unknown }).ClipboardItem = FakeClipboardItem;

    const statusRejected = await copyPosterImageBlobToClipboard(pngBlob, 'https://blog.qianxi7988.me/articles/3');
    expect(statusRejected).toBe('copy-fallback');
    expect(rejectingWrite).toHaveBeenCalledTimes(1);
    expect(writeTextMock).toHaveBeenCalledWith('https://blog.qianxi7988.me/articles/3');
  });
});

describe('Wave 19 SharePosterModal 2.0: Interactive DOM Flow (Event + Themes + Quote + SVG/PNG)', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    window.localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
  });

  it('opens via devlog:open-share-poster event, switches 4 themes with persistence, edits quote live, and exports SVG & PNG', async () => {
    const createdBlobs: Blob[] = [];
    const origCreateObjectURL = (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
    const origRevokeObjectURL = (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
    const createObjectURLSpy = vi.fn((blob: Blob | MediaSource) => {
      if (blob instanceof Blob) createdBlobs.push(blob);
      return 'blob:mock-poster';
    });
    const revokeObjectURLSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectURLSpy,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectURLSpy,
      configurable: true,
      writable: true,
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
      cb(new Blob(['fake-png-2x'], { type: 'image/png' }));
    });
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      await act(async () => {
        root.render(React.createElement(SharePosterModal));
      });
      expect(host.querySelector('[data-testid="share-poster-modal"]')).toBeNull();

      // Dispatch global event with legacy 'academic' theme -> resolves to 'mit-paper'
      await act(async () => {
        openSharePosterModal({
          title: 'DeepSeek-V4.1 推理引擎架构拆解',
          quote: 'MLA 与 FP8 融合内核将显存带宽瓶颈降低 62%。',
          category: 'LLM Infra',
          tags: ['MLA', 'FP8', 'vLLM'],
          url: 'https://blog.qianxi7988.me/articles/deepseek-v4',
          theme: 'academic',
        });
      });

      const modal = host.querySelector('[data-testid="share-poster-modal"]') as HTMLElement;
      expect(modal).not.toBeNull();
      expect(modal.getAttribute('data-poster-theme')).toBe('mit-paper');

      // Switch to emerald-matrix -> updates DOM & localStorage
      const emeraldBtn = host.querySelector('[data-testid="poster-theme-btn-emerald-matrix"]') as HTMLButtonElement;
      expect(emeraldBtn).not.toBeNull();
      await act(async () => {
        emeraldBtn.click();
      });
      expect(modal.getAttribute('data-poster-theme')).toBe('emerald-matrix');
      expect(emeraldBtn.getAttribute('aria-pressed')).toBe('true');
      expect(window.localStorage.getItem(POSTER_THEME_STORAGE_KEY)).toBe('emerald-matrix');

      // Edit custom quote live
      const quoteInput = host.querySelector('[data-testid="poster-quote-input"]') as HTMLTextAreaElement;
      expect(quoteInput.value).toContain('MLA 与 FP8');
      const customText = '批注：8×H800 Prefill 吞吐翻倍 & <script>safe</script>';
      const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      await act(async () => {
        nativeSetter?.call(quoteInput, customText);
        quoteInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(quoteInput.value).toBe(customText);
      expect(host.querySelector('[data-testid="poster-quote-counter"]')?.textContent).toBe(
        `${customText.length}/${MAX_POSTER_QUOTE_LENGTH}`,
      );

      // Export vector SVG -> verifies custom quote + emerald-matrix theme + escaped XML
      const svgBtn = host.querySelector('[data-testid="poster-download-svg-btn"]') as HTMLButtonElement;
      await act(async () => {
        svgBtn.click();
      });
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(createObjectURLSpy).toHaveBeenCalledTimes(1);
      expect(createdBlobs).toHaveLength(1);
      expect(createdBlobs[0].type).toContain('image/svg+xml');
      const svgText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(createdBlobs[0]);
      });
      expect(svgText).toContain('data-poster-theme="emerald-matrix"');
      expect(svgText).not.toContain('<script>');
      const svgDoc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
      expect(svgDoc.querySelector('parsererror')).toBeNull();
      const joinedSvgText = Array.from(svgDoc.querySelectorAll('text'))
        .map((n) => n.textContent || '')
        .join('');
      expect(joinedSvgText).toContain(customText);
      expect(host.querySelector('[data-testid="poster-action-status"]')?.textContent).toContain('SVG');

      // Export 2x Retina PNG
      const pngBtn = host.querySelector('[data-testid="poster-download-png-btn"]') as HTMLButtonElement;
      await act(async () => {
        pngBtn.click();
      });
      expect(anchorClickSpy).toHaveBeenCalledTimes(2);
      expect(createdBlobs).toHaveLength(2);
      expect(createdBlobs[1].type).toBe('image/png');

      // Reset quote button restores original quote
      const resetBtn = host.querySelector('[data-testid="poster-quote-reset-btn"]') as HTMLButtonElement;
      expect(resetBtn).not.toBeNull();
      await act(async () => {
        resetBtn.click();
      });
      expect(quoteInput.value).toBe('MLA 与 FP8 融合内核将显存带宽瓶颈降低 62%。');

      // Verify OPEN_SHARE_POSTER_EVENT constant unchanged
      expect(OPEN_SHARE_POSTER_EVENT).toBe('devlog:open-share-poster');
    } finally {
      Object.defineProperty(URL, 'createObjectURL', {
        value: origCreateObjectURL,
        configurable: true,
        writable: true,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        value: origRevokeObjectURL,
        configurable: true,
        writable: true,
      });
    }
  });
});

describe('Wave 19 Static Safety Guards: AST Rules-of-Hooks (#310) & Zero alert()', () => {
  it('enforces zero React hook calls after early returns or inside conditional branches in SharePosterModal.tsx', () => {
    const source = fs.readFileSync(SHARE_POSTER_PATH, 'utf-8');
    const hookViolations = scanHooksViolations('components/SharePosterModal.tsx', source);
    expect(hookViolations).toEqual([]);
  });

  it('enforces zero native alert() calls in SharePosterModal.tsx', () => {
    const source = fs.readFileSync(SHARE_POSTER_PATH, 'utf-8');
    const alertViolations = scanNativeAlertCalls('components/SharePosterModal.tsx', source);
    expect(alertViolations).toEqual([]);
  });
});
