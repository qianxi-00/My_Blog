import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import PreRenderedArticle, {
  DEFAULT_PRERENDER_MERMAID_ZOOM,
  MAX_PRERENDER_STUDIO_URL_LENGTH,
  PRERENDER_MERMAID_ZOOM_PRESETS,
  buildPreRenderedStandaloneSvg,
  buildPreRenderedStudioBridge,
  detectPreRenderedDiagramMeta,
  encodePreRenderedMermaidForStudio,
} from '../components/PreRenderedArticle';
import { decodeStudioSource, normalizeStudioMode } from '../utils/studioTemplates';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const ALERT_RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);
const GUARDED_HOOKS = new Set([
  'useToast',
  'useState',
  'useEffect',
  'useCallback',
  'useMemo',
  'useRef',
  'useLayoutEffect',
  'useReducer',
  'useContext',
  'useInRouterContext',
  'useNavigate',
]);

function scanForNativeAlertCalls(fileLabel: string, source: string): string[] {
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

function findHooksAfterEarlyReturn(fileLabel: string, source: string, componentName: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const isHookCall = (node: ts.Node): string | null => {
    if (!ts.isCallExpression(node)) return null;
    if (ts.isIdentifier(node.expression) && GUARDED_HOOKS.has(node.expression.text)) {
      return node.expression.text;
    }
    if (
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === 'React' &&
      GUARDED_HOOKS.has(node.expression.name.text)
    ) {
      return `React.${node.expression.name.text}`;
    }
    return null;
  };

  const containsReturn = (node: ts.Node): boolean => {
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

  const checkBody = (body: ts.Block) => {
    let seenEarlyReturn = false;
    for (const stmt of body.statements) {
      const walk = (cur: ts.Node) => {
        if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        const hook = isHookCall(cur);
        if (hook && seenEarlyReturn) {
          const { line } = sf.getLineAndCharacterOfPosition(cur.getStart(sf));
          violations.push(`${componentName}:${line + 1} ${hook} after early return`);
        }
        ts.forEachChild(cur, walk);
      };
      walk(stmt);
      if (ts.isIfStatement(stmt) && containsReturn(stmt)) {
        seenEarlyReturn = true;
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === componentName &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
      ts.isBlock(node.initializer.body)
    ) {
      checkBody(node.initializer.body);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

describe('Wave 19 PreRenderedArticle AST safety & bundle-hygiene guards', () => {
  const source = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components', 'PreRenderedArticle.tsx'),
    'utf8',
  );

  it('keeps 100% of React hooks strictly above early returns (React #310) and has 0 native alert() calls', () => {
    expect(findHooksAfterEarlyReturn('PreRenderedArticle.tsx', source, 'PreRenderedArticle')).toEqual([]);
    expect(scanForNativeAlertCalls('PreRenderedArticle.tsx', source)).toEqual([]);
  });

  it('avoids static imports of mermaid, MermaidChart, and studioTemplates to preserve zero-bloat initial bundle', () => {
    expect(source).not.toMatch(/^import\s+.*from\s+['"]mermaid['"]/m);
    expect(source).not.toMatch(/^import\s+.*from\s+['"][^'"]*MermaidChart['"]/m);
    expect(source).not.toMatch(/^import\s+.*from\s+['"][^'"]*studioTemplates['"]/m);
  });
});

describe('Wave 19 PreRenderedArticle pure helpers: /studio bridge & standalone SVG export', () => {
  it('encodes UTF-8 Mermaid sources into /studio URLs that decode 100% identically via decodeStudioSource', () => {
    const sample = [
      'flowchart LR',
      '  A["用户提问 (中文 & 符号)"] --> B["SAG2 倒排检索"]',
      '  B --> C["只读证据合成"]',
    ].join('\n');

    const encoded = encodePreRenderedMermaidForStudio(sample);
    expect(encoded.startsWith('u:')).toBe(true);
    expect(decodeStudioSource(encoded)).toBe(sample);

    const bridge = buildPreRenderedStudioBridge(sample);
    expect(bridge.hasSource).toBe(true);
    expect(bridge.tooLong).toBe(false);

    const parsed = new URL(bridge.url, 'https://blog.qianxi7988.me');
    expect(parsed.pathname).toBe('/studio');
    expect(normalizeStudioMode(parsed.searchParams.get('mode'))).toBe('mermaid');
    expect(decodeStudioSource(parsed.searchParams.get('src') || '')).toBe(sample);

    expect(buildPreRenderedStudioBridge('')).toEqual({
      url: '/studio?mode=mermaid',
      tooLong: false,
      hasSource: false,
      encodedLength: 0,
    });
  });

  it('produces standalone XML SVG payloads with xmlns, viewBox, and theme background rect', () => {
    const rawSvg = '<svg class="bm-mermaid-svg" viewBox="0 0 900 300"><path d="M0 0 L900 300" /></svg>';
    const light = buildPreRenderedStandaloneSvg(rawSvg, { isDark: false });
    expect(light.svgText.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(light.svgText).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(light.svgText).toContain('viewBox="0 0 900 300"');
    expect(light.svgText).toContain('<rect x="0" y="0" width="900" height="300" fill="#ffffff" />');
    expect(light.filename).toMatch(/^devlog-mermaid-diagram-[0-9a-f]{6}\.svg$/);

    const dark = buildPreRenderedStandaloneSvg(rawSvg, {
      isDark: true,
      chartSource: 'sequenceDiagram\n  Client->>Server: Request',
    });
    expect(dark.svgText).toContain('fill="#0f172a"');
    expect(dark.filename).toMatch(/^devlog-mermaid-sequence-[0-9a-f]{6}\.svg$/);
    expect(detectPreRenderedDiagramMeta('flowchart TD\n  A --> B')).toEqual({
      label: 'Flowchart',
      slug: 'flowchart',
    });
    expect(PRERENDER_MERMAID_ZOOM_PRESETS).toEqual([0.75, 1, 1.5, 2]);
    expect(DEFAULT_PRERENDER_MERMAID_ZOOM).toBe(1);
  });
});

describe('Wave 19 PreRenderedArticle Mermaid toolbar hydration (legacy SSR & new data-mermaid-source)', () => {
  let host: HTMLDivElement;
  let root: Root;
  const writeTextMock = vi.fn(async () => {});
  const windowOpenMock = vi.fn(() => ({} as Window));
  const nativeAlertSpy = vi.fn();
  const createdBlobs: Blob[] = [];
  const createObjectUrlMock = vi.fn((blob: Blob) => {
    createdBlobs.push(blob);
    return 'blob:mock-prerender-mermaid-svg';
  });
  const revokeObjectUrlMock = vi.fn();

  const origCreateObjectUrl = URL.createObjectURL;
  const origRevokeObjectUrl = URL.revokeObjectURL;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    document.documentElement.classList.remove('dark');
    createdBlobs.length = 0;

    writeTextMock.mockClear();
    windowOpenMock.mockClear();
    nativeAlertSpy.mockClear();
    createObjectUrlMock.mockClear();
    revokeObjectUrlMock.mockClear();

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    vi.stubGlobal('open', windowOpenMock);
    vi.stubGlobal('alert', nativeAlertSpy);
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectUrlMock,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectUrlMock,
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    document.documentElement.classList.remove('dark');
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: origCreateObjectUrl,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: origRevokeObjectUrl,
    });
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderHtml(
    html: string,
    options?: { onParentClick?: () => void; strictMode?: boolean },
  ) {
    const inner = React.createElement(
      'div',
      { onClick: options?.onParentClick },
      React.createElement(PreRenderedArticle, { html }),
    );
    const tree = options?.strictMode ? React.createElement(React.StrictMode, null, inner) : inner;

    await act(async () => {
      root.render(tree);
      await Promise.resolve();
    });
  }

  it('hydrates legacy production SSR HTML (/hotspots/1376 shape without data-mermaid-source) with zoom, SVG export, /studio launch, fullscreen lightbox, and zero bubbling', async () => {
    const legacySsrHtml = `
      <h2 id="arch">系统架构</h2>
      <div class="flex justify-center my-8 p-6 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-x-auto mermaid-chart-container">
        <svg class="bm-mermaid-svg" viewBox="0 0 1200 220">
          <defs><marker id="bm-d1-arrow"></marker></defs>
          <path d="M10 110 L1190 110" marker-end="url(#bm-d1-arrow)" />
          <text x="60" y="90">存量预渲染 10Hz 闭环</text>
        </svg>
      </div>
    `;
    const parentClickSpy = vi.fn();
    let downloadedFilename = '';
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloadedFilename = this.download;
      });

    await renderHtml(legacySsrHtml, { onParentClick: parentClickSpy });

    const box = host.querySelector<HTMLElement>('.mermaid-chart-container')!;
    expect(box.getAttribute('data-mermaid-toolbar-hydrated')).toBe('1');

    const toolbar = box.querySelector<HTMLElement>('[data-testid="prerender-mermaid-toolbar"]')!;
    expect(toolbar).not.toBeNull();
    expect(toolbar.className).toContain('no-print');
    expect(toolbar.className).toContain('flex-wrap');
    expect(toolbar.getAttribute('data-quote-ignore')).toBe('true');

    // Copy source button must NOT appear when data-mermaid-source is absent
    expect(box.querySelector('[data-testid="prerender-mermaid-copy-source"]')).toBeNull();

    // Studio button falls back gracefully to「🎨 打开图表工坊」-> /studio?mode=mermaid
    const studioBtn = box.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-open-studio"]')!;
    expect(studioBtn.textContent).toContain('打开图表工坊');
    expect(studioBtn.getAttribute('data-studio-has-source')).toBe('false');
    await act(async () => {
      studioBtn.click();
      await Promise.resolve();
    });
    expect(windowOpenMock).toHaveBeenCalledWith('/studio?mode=mermaid', '_blank', 'noopener,noreferrer');
    expect(document.querySelector('[data-testid="media-lightbox"]')).toBeNull();

    // Multi-level zoom 75% -> 150% -> 200% -> reset 100%
    const stage = box.querySelector<HTMLElement>('[data-testid="prerender-mermaid-zoom-stage"]')!;
    const zoom75 = box.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-zoom-75"]')!;
    const zoom100 = box.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-zoom-100"]')!;
    const zoom150 = box.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-zoom-150"]')!;
    const zoom200 = box.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-zoom-200"]')!;
    const resetBtn = box.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-zoom-reset"]')!;

    expect(stage.getAttribute('data-zoom')).toBe('1');
    expect(zoom100.getAttribute('aria-pressed')).toBe('true');
    expect(resetBtn.disabled).toBe(true);

    await act(async () => {
      zoom75.click();
    });
    expect(stage.getAttribute('data-zoom')).toBe('0.75');
    expect(stage.style.transform).toBe('scale(0.75)');
    expect(zoom75.getAttribute('aria-pressed')).toBe('true');
    expect(resetBtn.disabled).toBe(false);

    await act(async () => {
      zoom150.click();
    });
    expect(stage.getAttribute('data-zoom')).toBe('1.5');
    expect(stage.style.transform).toBe('scale(1.5)');
    expect(stage.style.transformOrigin).toBe('top left');

    await act(async () => {
      zoom200.click();
    });
    expect(stage.getAttribute('data-zoom')).toBe('2');
    expect(stage.style.transform).toBe('scale(2)');

    await act(async () => {
      resetBtn.click();
    });
    expect(stage.getAttribute('data-zoom')).toBe('1');
    expect(zoom100.getAttribute('aria-pressed')).toBe('true');
    expect(resetBtn.disabled).toBe(true);
    expect(document.querySelector('[data-testid="media-lightbox"]')).toBeNull();

    // Export SVG works 100% on legacy pure SVG container
    const exportBtn = box.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-export-svg"]')!;
    expect(exportBtn.textContent).toContain('导出 SVG');
    await act(async () => {
      exportBtn.click();
    });
    expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(downloadedFilename).toMatch(/^devlog-mermaid-diagram-[0-9a-f]{6}\.svg$/);
    expect(createdBlobs[0].type).toBe('image/svg+xml;charset=utf-8');

    const readBlobPromise = new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('read failed'));
      reader.readAsText(createdBlobs[0]);
    });
    vi.advanceTimersByTime(50);
    const exportedSvg = await readBlobPromise;
    expect(exportedSvg).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(exportedSvg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(exportedSvg).toContain('viewBox="0 0 1200 220"');
    expect(exportedSvg).toContain('fill="#ffffff"');
    expect(exportedSvg).toContain('存量预渲染 10Hz 闭环');
    expect(document.querySelector('[data-testid="media-lightbox"]')).toBeNull();

    // Clicking toolbar background must NOT bubble or open lightbox
    await act(async () => {
      toolbar.click();
    });
    expect(document.querySelector('[data-testid="media-lightbox"]')).toBeNull();

    // Fullscreen button [data-media-zoom="svg"] opens MediaLightbox with REAL diagram SVG (not icon SVG)
    const fullscreenBtn = box.querySelector<HTMLButtonElement>('[data-media-zoom="svg"]')!;
    expect(fullscreenBtn).not.toBeNull();
    await act(async () => {
      fullscreenBtn.click();
    });
    const lightbox = document.querySelector<HTMLElement>('[data-testid="media-lightbox"]');
    expect(lightbox).not.toBeNull();
    expect(lightbox!.querySelector('svg #lb-bm-d1-arrow')).not.toBeNull();
    expect(lightbox!.textContent).toContain('存量预渲染 10Hz 闭环');

    // Zero toolbar click leaks to outer parent handler & zero native alert()
    expect(parentClickSpy).not.toHaveBeenCalled();
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });

  it('hydrates new SSR HTML carrying data-mermaid-source with u: Base64 /studio remix, copy source feedback, and oversize guard', async () => {
    const rawSource = 'flowchart LR\n  A["检索 & <过滤>"] --> B["生成答案"]';
    const escapedAttr = rawSource
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '&#10;');

    const newSsrHtml = `
      <div class="mermaid-chart-container" data-mermaid-source="${escapedAttr}">
        <svg class="bm-mermaid-svg" viewBox="0 0 640 240"><text>Flow</text></svg>
      </div>
    `;
    const parentClickSpy = vi.fn();
    await renderHtml(newSsrHtml, { onParentClick: parentClickSpy });

    const box = host.querySelector<HTMLElement>('.mermaid-chart-container')!;
    const studioBtn = box.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-open-studio"]')!;
    const copyBtn = box.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-copy-source"]')!;

    expect(studioBtn.textContent).toContain('在工坊二创');
    expect(studioBtn.getAttribute('data-studio-has-source')).toBe('true');
    expect(studioBtn.getAttribute('data-studio-too-long')).toBe('false');
    expect(copyBtn).not.toBeNull();

    // 1) Open /studio?mode=mermaid&src=u:... and verify 100% lossless round-trip
    await act(async () => {
      studioBtn.click();
      await Promise.resolve();
    });
    expect(windowOpenMock).toHaveBeenCalledTimes(1);
    const [openedUrl, target, features] = windowOpenMock.mock.calls[0] as unknown as [string, string, string];
    expect(target).toBe('_blank');
    expect(features).toBe('noopener,noreferrer');
    const parsed = new URL(openedUrl, 'https://blog.qianxi7988.me');
    expect(parsed.pathname).toBe('/studio');
    expect(parsed.searchParams.get('mode')).toBe('mermaid');
    expect(decodeStudioSource(parsed.searchParams.get('src') || '')).toBe(rawSource);

    // 2) Copy source button copies exact raw Mermaid code and shows ✓ 已复制
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(writeTextMock).toHaveBeenCalledWith(rawSource);
    expect(copyBtn.textContent).toContain('✓ 已复制');

    await act(async () => {
      vi.advanceTimersByTime(1900);
    });
    expect(copyBtn.textContent).toContain('复制源码');
    expect(parentClickSpy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="media-lightbox"]')).toBeNull();

    // 3) Oversize data-mermaid-source falls back to clipboard copy + blank /studio
    const hugeLines = ['flowchart TD'];
    for (let i = 0; i < 180; i += 1) {
      hugeLines.push(`  Node${i}["超长架构图节点描述_${i}_KV_Cache"] --> Node${i + 1}`);
    }
    const hugeSource = hugeLines.join('\n');
    expect(buildPreRenderedStudioBridge(hugeSource).encodedLength).toBeGreaterThan(
      MAX_PRERENDER_STUDIO_URL_LENGTH,
    );
    const hugeEscaped = hugeSource
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/\n/g, '&#10;');

    windowOpenMock.mockClear();
    writeTextMock.mockClear();
    await renderHtml(
      `<div class="mermaid-chart-container" data-mermaid-source="${hugeEscaped}"><svg viewBox="0 0 400 200"><rect width="400" height="200"/></svg></div>`,
    );

    const hugeStudioBtn = host.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-open-studio"]')!;
    expect(hugeStudioBtn.getAttribute('data-studio-too-long')).toBe('true');
    await act(async () => {
      hugeStudioBtn.click();
      await Promise.resolve();
    });
    expect(writeTextMock).toHaveBeenCalledWith(hugeSource);
    expect(windowOpenMock).toHaveBeenCalledWith('/studio?mode=mermaid', '_blank', 'noopener,noreferrer');
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });

  it('is 100% idempotent under React.StrictMode double-effect invocation and keeps controls interactive without duplicate toolbars', async () => {
    const html = `
      <div class="mermaid-chart-container" data-mermaid-source="flowchart TD&#10;  A --&gt; B">
        <svg class="bm-mermaid-svg" viewBox="0 0 500 180"><text>StrictMode</text></svg>
      </div>
    `;

    await renderHtml(html, { strictMode: true });

    expect(host.querySelectorAll('[data-mermaid-toolbar="1"]').length).toBe(1);
    expect(host.querySelectorAll('[data-mermaid-zoom-stage="1"]').length).toBe(1);
    expect(host.querySelectorAll('[data-media-zoom="svg"]').length).toBe(1);

    // Controls must remain live after StrictMode mount -> cleanup -> remount!
    const zoom150 = host.querySelector<HTMLButtonElement>('[data-testid="prerender-mermaid-zoom-150"]')!;
    const stage = host.querySelector<HTMLElement>('[data-testid="prerender-mermaid-zoom-stage"]')!;
    await act(async () => {
      zoom150.click();
    });
    expect(stage.getAttribute('data-zoom')).toBe('1.5');
    expect(stage.style.transform).toBe('scale(1.5)');
  });
});
