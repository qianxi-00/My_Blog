import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mermaidInitializeMock, mermaidRenderMock } = vi.hoisted(() => ({
  mermaidInitializeMock: vi.fn(),
  mermaidRenderMock: vi.fn(async (id: string, code: string) => ({
    svg: `<svg id="${id}" viewBox="0 0 640 320"><g><text>${code.slice(0, 24)}</text></g></svg>`,
  })),
}));

vi.mock('mermaid', () => ({
  default: {
    initialize: mermaidInitializeMock,
    render: mermaidRenderMock,
  },
}));

import MermaidChart, {
  DEFAULT_MERMAID_ZOOM,
  MAX_STUDIO_BRIDGE_URL_LENGTH,
  MERMAID_ZOOM_PRESETS,
  buildMermaidStudioBridge,
  buildStandaloneMermaidSvg,
  detectMermaidDiagramType,
  encodeMermaidForStudio,
  formatZoomPercent,
  getNextMermaidZoom,
} from '../components/MermaidChart';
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

describe('Wave 18 MermaidChart AST safety & bundle-hygiene guards', () => {
  const source = fs.readFileSync(path.join(FRONTEND_ROOT, 'components', 'MermaidChart.tsx'), 'utf8');

  it('keeps 100% of React hooks strictly above early returns (React #310) and has 0 native alert() calls', () => {
    expect(findHooksAfterEarlyReturn('MermaidChart.tsx', source, 'MermaidChart')).toEqual([]);
    expect(scanForNativeAlertCalls('MermaidChart.tsx', source)).toEqual([]);
  });

  it('preserves lazy dynamic import("mermaid") and avoids static heavy studioTemplates import', () => {
    expect(source).not.toMatch(/^import\s+.*from\s+['"]mermaid['"]/m);
    expect(source).toContain("import('mermaid')");
    expect(source).not.toMatch(/from\s+['"][^'"]*studioTemplates['"]/);
  });
});

describe('Wave 18 pure helpers: /studio bridge, SVG export, and zoom presets', () => {
  it('encodes UTF-8 Chinese Mermaid diagrams into /studio URLs that decode 100% identically via decodeStudioSource', () => {
    const sample = [
      'flowchart LR',
      '  A["用户请求 (UTF-8 中文)"] --> B["Agentic-SAG2 只读检索"]',
      '  B --> C["输出带引用答案"]',
    ].join('\n');

    const encoded = encodeMermaidForStudio(sample);
    expect(encoded.startsWith('u:')).toBe(true);
    expect(decodeStudioSource(encoded)).toBe(sample);

    const bridge = buildMermaidStudioBridge(sample);
    expect(bridge.tooLong).toBe(false);
    expect(bridge.url.startsWith('/studio?')).toBe(true);

    const parsed = new URL(bridge.url, 'https://blog.qianxi7988.me');
    expect(parsed.pathname).toBe('/studio');
    expect(normalizeStudioMode(parsed.searchParams.get('mode'))).toBe('mermaid');
    expect(decodeStudioSource(parsed.searchParams.get('src') || '')).toBe(sample);
  });

  it('guards against oversize Mermaid source exceeding safe URL threshold', () => {
    const hugeLines = ['flowchart TD'];
    for (let i = 0; i < 180; i += 1) {
      hugeLines.push(`  N${i}["超长分布式推理节点描述_${i}_KV_Cache_Routing"] --> N${i + 1}`);
    }
    const hugeChart = hugeLines.join('\n');

    const bridge = buildMermaidStudioBridge(hugeChart);
    expect(bridge.tooLong).toBe(true);
    expect(bridge.encodedLength).toBeGreaterThan(MAX_STUDIO_BRIDGE_URL_LENGTH);
    expect(bridge.url).toBe('/studio?mode=mermaid');

    const emptyBridge = buildMermaidStudioBridge('   ');
    expect(emptyBridge).toEqual({ url: '/studio?mode=mermaid', tooLong: false, encodedLength: 0 });
  });

  it('constructs standalone XML .svg payloads with namespaces, explicit dimensions, theme background, and safe filenames', () => {
    const rawSvg = '<svg viewBox="0 0 820 410"><path d="M0 0 L820 410" /></svg>';
    const lightExport = buildStandaloneMermaidSvg(rawSvg, {
      isDark: false,
      chartSource: 'sequenceDiagram\n  Alice->>Bob: Hello',
    });

    expect(lightExport.svgText.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(lightExport.svgText).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(lightExport.svgText).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(lightExport.svgText).toContain('width="820"');
    expect(lightExport.svgText).toContain('height="410"');
    expect(lightExport.svgText).toContain('<rect x="0" y="0" width="820" height="410" fill="#ffffff" />');
    expect(lightExport.filename).toMatch(/^devlog-mermaid-sequence-[0-9a-f]{6}\.svg$/);

    const darkExport = buildStandaloneMermaidSvg(rawSvg, {
      isDark: true,
      chartSource: 'flowchart LR\n  A --> B',
    });
    expect(darkExport.svgText).toContain('fill="#0f172a"');
    expect(darkExport.filename).toMatch(/^devlog-mermaid-flowchart-[0-9a-f]{6}\.svg$/);

    expect(buildStandaloneMermaidSvg('')).toMatchObject({ svgText: '', width: 960, height: 540 });
    expect(detectMermaidDiagramType('%% comment\nstateDiagram-v2\n  [*] --> Active')).toEqual({
      label: 'State',
      slug: 'state',
    });
  });

  it('steps and formats zoom presets cleanly across 75% / 100% / 150% / 200%', () => {
    expect(MERMAID_ZOOM_PRESETS).toEqual([0.75, 1, 1.5, 2]);
    expect(DEFAULT_MERMAID_ZOOM).toBe(1);
    expect(getNextMermaidZoom(0.75, 'out')).toBe(0.75);
    expect(getNextMermaidZoom(0.75, 'in')).toBe(1);
    expect(getNextMermaidZoom(1, 'in')).toBe(1.5);
    expect(getNextMermaidZoom(1.5, 'in')).toBe(2);
    expect(getNextMermaidZoom(2, 'in')).toBe(2);
    expect(getNextMermaidZoom(2, 'out')).toBe(1.5);
    expect(formatZoomPercent(0.75)).toBe('75%');
    expect(formatZoomPercent(1.5)).toBe('150%');
  });
});

describe('Wave 18 MermaidChart interactive workstation component', () => {
  let host: HTMLDivElement;
  let root: Root;
  const writeTextMock = vi.fn(async () => {});
  const windowOpenMock = vi.fn(() => ({} as Window));
  const nativeAlertSpy = vi.fn();
  const createdBlobs: Blob[] = [];
  const createObjectUrlMock = vi.fn((blob: Blob) => {
    createdBlobs.push(blob);
    return 'blob:mock-mermaid-svg';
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

    mermaidInitializeMock.mockClear();
    mermaidRenderMock.mockClear();
    mermaidRenderMock.mockImplementation(async (id: string, code: string) => ({
      svg: `<svg id="${id}" viewBox="0 0 640 320"><g><text>${code.slice(0, 24)}</text></g></svg>`,
    }));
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

  async function renderMermaid(chart: string, onParentClick?: () => void) {
    await act(async () => {
      root.render(
        React.createElement(
          'div',
          { onClick: onParentClick },
          React.createElement(MermaidChart, { chart }),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('supports 75%/100%/150%/200% zoom & reset, copy source, SVG export, /studio bridge, and zero bubbling to parent lightbox', async () => {
    const sampleChart = 'flowchart LR\n  Q["提问"] --> R["SAG2 检索"] --> A["答案"]';
    const parentClickSpy = vi.fn();
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await renderMermaid(sampleChart, parentClickSpy);

    // Toolbar exists with print-hide and quote-ignore safeguards
    const toolbar = host.querySelector<HTMLElement>('[data-testid="mermaid-toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar!.className).toContain('no-print');
    expect(toolbar!.getAttribute('data-quote-ignore')).toBe('true');

    // 1) Zoom switching (75% -> 150% -> 200% -> reset to 100%)
    const stage = host.querySelector<HTMLElement>('[data-testid="mermaid-zoom-stage"]')!;
    const zoom75 = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-zoom-75"]')!;
    const zoom100 = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-zoom-100"]')!;
    const zoom150 = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-zoom-150"]')!;
    const zoom200 = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-zoom-200"]')!;
    const resetBtn = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-zoom-reset"]')!;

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

    // 2) Copy Mermaid source
    const copyBtn = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-copy-source"]')!;
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(writeTextMock).toHaveBeenCalledWith(sampleChart);
    expect(copyBtn.textContent).toContain('已复制');
    expect(host.querySelector('[data-testid="mermaid-toolbar-notice"]')?.textContent).toContain(
      '已复制 Mermaid 源码',
    );

    // 3) Export standalone SVG file
    let downloadedName = '';
    anchorClickSpy.mockImplementation(function (this: HTMLAnchorElement) {
      downloadedName = this.download;
    });
    const exportBtn = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-export-svg"]')!;
    await act(async () => {
      exportBtn.click();
    });
    expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(downloadedName).toMatch(/^devlog-mermaid-flowchart-[0-9a-f]{6}\.svg$/);
    expect(createdBlobs[0].type).toBe('image/svg+xml;charset=utf-8');
    const readBlobPromise = new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
      reader.readAsText(createdBlobs[0]);
    });
    vi.advanceTimersByTime(50);
    const exportedText = await readBlobPromise;
    expect(exportedText).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(exportedText).toContain('fill="#ffffff"');

    // 4) Bridge to /studio?mode=mermaid&src=...
    const studioBtn = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-open-studio"]')!;
    expect(studioBtn.getAttribute('data-studio-too-long')).toBe('false');
    await act(async () => {
      studioBtn.click();
      await Promise.resolve();
    });
    expect(windowOpenMock).toHaveBeenCalledTimes(1);
    const [openedUrl, target, features] = windowOpenMock.mock.calls[0] as unknown as [string, string, string];
    expect(target).toBe('_blank');
    expect(features).toBe('noopener,noreferrer');
    const parsedStudio = new URL(openedUrl, 'https://blog.qianxi7988.me');
    expect(parsedStudio.pathname).toBe('/studio');
    expect(parsedStudio.searchParams.get('mode')).toBe('mermaid');
    expect(decodeStudioSource(parsedStudio.searchParams.get('src') || '')).toBe(sampleChart);

    // 5) Fullscreen vector lightbox works without bubbling to outer prose click handlers
    const fullscreenBtn = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-fullscreen"]')!;
    expect(fullscreenBtn.getAttribute('data-media-zoom')).toBe('svg');
    await act(async () => {
      fullscreenBtn.click();
    });
    expect(document.querySelector('[data-testid="media-lightbox"]')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-testid="media-lightbox"]')).toBeNull();

    // Clicking diagram canvas also opens lightbox without bubbling
    const canvas = host.querySelector<HTMLElement>('[data-testid="mermaid-canvas"]')!;
    await act(async () => {
      canvas.click();
    });
    expect(document.querySelector('[data-testid="media-lightbox"]')).not.toBeNull();

    // Zero click leaks to parent container & zero native alert()
    expect(parentClickSpy).not.toHaveBeenCalled();
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });

  it('auto-copies source and opens blank /studio with inline notice when Mermaid diagram exceeds safe URL length', async () => {
    const lines = ['flowchart TD'];
    for (let i = 0; i < 180; i += 1) {
      lines.push(`  Node${i}["复杂多跳推理子图节点_${i}_长标签内容"] --> Node${i + 1}`);
    }
    const hugeChart = lines.join('\n');

    await renderMermaid(hugeChart);

    const studioBtn = host.querySelector<HTMLButtonElement>('[data-testid="mermaid-open-studio"]')!;
    expect(studioBtn.getAttribute('data-studio-too-long')).toBe('true');

    await act(async () => {
      studioBtn.click();
      await Promise.resolve();
    });

    expect(writeTextMock).toHaveBeenCalledWith(hugeChart);
    expect(windowOpenMock).toHaveBeenCalledWith('/studio?mode=mermaid', '_blank', 'noopener,noreferrer');
    expect(host.querySelector('[data-testid="mermaid-toolbar-notice"]')?.textContent).toContain(
      '源码超长已自动复制到剪贴板',
    );
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });

  it('adapts Mermaid theme dynamically when document dark class toggles and falls back cleanly on parse error', async () => {
    await renderMermaid('flowchart LR\n  A --> B');

    // Toggle dark class -> MutationObserver triggers re-initialize with theme: 'dark'
    await act(async () => {
      document.documentElement.classList.add('dark');
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      mermaidInitializeMock.mock.calls.some(
        (call) => (call[0] as { theme?: string })?.theme === 'dark',
      ),
    ).toBe(true);

    // Syntax error fallback shows raw code cleanly without alert()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mermaidRenderMock.mockRejectedValueOnce(new Error('Syntax error in graph'));
    await renderMermaid('invalid %%% mermaid syntax');
    expect(host.textContent).toContain('invalid %%% mermaid syntax');
    expect(nativeAlertSpy).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });
});
