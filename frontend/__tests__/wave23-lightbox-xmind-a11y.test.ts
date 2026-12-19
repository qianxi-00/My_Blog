// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useState } from 'react';
import { createRoot, Root } from 'react-dom/client';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const xmindMocks = vi.hoisted(() => {
  const instances: Array<{
    load: ReturnType<typeof vi.fn>;
    setZoomScale: ReturnType<typeof vi.fn>;
    setFitMap: ReturnType<typeof vi.fn>;
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
  }> = [];

  class MockXMindEmbedViewer {
    load = vi.fn(async () => undefined);
    setZoomScale = vi.fn();
    setFitMap = vi.fn();
    addEventListener = vi.fn();
    removeEventListener = vi.fn();

    constructor(_args: { el: HTMLElement; region?: string }) {
      instances.push(this);
    }
  }

  return { instances, MockXMindEmbedViewer };
});

vi.mock('xmind-embed-viewer', () => ({
  XMindEmbedViewer: xmindMocks.MockXMindEmbedViewer,
}));

import MediaLightbox, { type MediaLightboxItem } from '../components/MediaLightbox';
import XmindViewer from '../components/XmindViewer';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const TARGET_FILES = [
  path.join(FRONTEND_ROOT, 'components', 'MediaLightbox.tsx'),
  path.join(FRONTEND_ROOT, 'components', 'XmindViewer.tsx'),
];

const ALERT_RECEIVERS = new Set(['window', 'globalThis', 'self']);
const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useCallback',
  'useMemo',
  'useRef',
  'useId',
  'useContext',
  'useReducer',
  'useLayoutEffect',
]);

function scanNativeAlertCalls(fileLabel: string, source: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const isAlertCallee = (expr: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(expr) || ts.isAsExpression(expr) || ts.isNonNullExpression(expr)) {
      return isAlertCallee(expr.expression);
    }
    if (ts.isIdentifier(expr) && expr.text === 'alert') {
      return true;
    }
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

function scanComponentHooksSafety(fileLabel: string, source: string, componentName: string): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const violations: string[] = [];

  const getHookName = (node: ts.Node): string | null => {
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

  const checkBlock = (body: ts.Block) => {
    let seenEarlyReturn = false;
    for (const stmt of body.statements) {
      const walk = (cur: ts.Node, nestedControl: boolean) => {
        if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        const hook = getHookName(cur);
        if (hook) {
          const { line } = sf.getLineAndCharacterOfPosition(cur.getStart(sf));
          if (seenEarlyReturn) {
            violations.push(`${componentName}:${line + 1} ${hook} after early return`);
          }
          if (nestedControl) {
            violations.push(`${componentName}:${line + 1} ${hook} inside conditional/loop`);
          }
        }
        const nextNested =
          nestedControl ||
          ts.isIfStatement(cur) ||
          ts.isForStatement(cur) ||
          ts.isForOfStatement(cur) ||
          ts.isForInStatement(cur) ||
          ts.isWhileStatement(cur) ||
          ts.isDoStatement(cur) ||
          ts.isSwitchStatement(cur) ||
          ts.isConditionalExpression(cur);
        ts.forEachChild(cur, (child) => walk(child, nextNested));
      };
      walk(stmt, false);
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
      checkBlock(node.initializer.body);
    }
    if (
      ts.isFunctionDeclaration(node) &&
      node.name?.text === componentName &&
      node.body
    ) {
      checkBlock(node.body);
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return violations;
}

describe('Wave 23: MediaLightbox & XmindViewer keyboard, zoom & a11y', () => {
  let host: HTMLDivElement;
  let root: Root;
  let nativeAlertSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    xmindMocks.instances.length = 0;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    nativeAlertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    document.body.style.overflow = '';
    nativeAlertSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it('MediaLightbox supports dialog a11y, +/-/=/0/Esc shortcuts, focus restore and Tab trap', async () => {
    const svgItem: MediaLightboxItem = {
      type: 'svg',
      title: '架构总览图',
      naturalWidth: 1600,
      naturalHeight: 400,
      svgHtml: '<svg viewBox="0 0 1600 400"><rect width="100" height="50" /></svg>',
    };

    const Harness: React.FC = () => {
      const [item, setItem] = useState<MediaLightboxItem | null>(null);
      return React.createElement(
        'div',
        null,
        React.createElement(
          'button',
          { type: 'button', 'data-testid': 'opener', onClick: () => setItem(svgItem) },
          '打开预览',
        ),
        React.createElement('input', {
          type: 'text',
          'data-testid': 'outside-input',
          'aria-label': '输入框',
        }),
        React.createElement(MediaLightbox, { item, onClose: () => setItem(null) }),
      );
    };

    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const opener = host.querySelector<HTMLButtonElement>('[data-testid="opener"]')!;
    opener.focus();
    expect(document.activeElement).toBe(opener);

    await act(async () => {
      opener.click();
    });

    const dialog = document.body.querySelector<HTMLElement>('[data-testid="media-lightbox"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)?.textContent).toBe('架构总览图');

    const badgeBtn = dialog.querySelector<HTMLButtonElement>('[data-testid="media-lightbox-zoom-badge"]')!;
    const liveStatus = badgeBtn.querySelector('[role="status"][aria-live="polite"]');
    expect(liveStatus).not.toBeNull();

    const getPct = () => Number.parseInt((badgeBtn.textContent || '').replace('%', ''), 10);
    const initialPct = getPct();

    // "+" zooms in, "=" also zooms in
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+' }));
    });
    expect(getPct()).toBe(initialPct + 25);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '=' }));
    });
    expect(getPct()).toBe(initialPct + 50);

    // "-" zooms out
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }));
    });
    expect(getPct()).toBe(initialPct + 25);

    // Ctrl+"+" must NOT hijack browser zoom
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '+', ctrlKey: true }));
    });
    expect(getPct()).toBe(initialPct + 25);

    // Key inside editable input must NOT trigger lightbox zoom
    const outsideInput = host.querySelector<HTMLInputElement>('[data-testid="outside-input"]')!;
    await act(async () => {
      outsideInput.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }));
    });
    expect(getPct()).toBe(initialPct + 25);

    // "0" resets deterministically to 100%
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '0' }));
    });
    expect(badgeBtn.textContent?.trim()).toBe('100%');

    // Tab trap keeps focus inside dialog
    const focusableButtons = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
    const firstBtn = focusableButtons[0];
    const lastBtn = focusableButtons[focusableButtons.length - 1];
    lastBtn.focus();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }));
    });
    expect(document.activeElement).toBe(firstBtn);

    // Escape closes dialog and restores focus back to opener
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
    expect(document.body.querySelector('[data-testid="media-lightbox"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });

  it('MediaLightbox exports SVG download and copies SVG/image link without alert()', async () => {
    const createdBlobs: Blob[] = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURLMock = vi.fn((blob: Blob) => {
      createdBlobs.push(blob);
      return 'blob:mock-svg-url';
    });
    const revokeObjectURLMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURLMock });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURLMock });

    const writeTextMock = vi.fn<(text: string) => Promise<void>>(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    let clickedDownload = '';
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      clickedDownload = this.download;
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(MediaLightbox, {
            item: {
              type: 'svg',
              title: 'RAG 流水线: 2026',
              svgHtml: '<svg viewBox="0 0 200 100"><text>RAG</text></svg>',
            },
            onClose: vi.fn(),
          }),
        );
      });

      const downloadBtn = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="media-lightbox-download-svg"]',
      )!;
      const copySvgBtn = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="media-lightbox-copy-svg"]',
      )!;
      expect(downloadBtn).not.toBeNull();
      expect(copySvgBtn).not.toBeNull();

      await act(async () => {
        downloadBtn.click();
      });
      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(createdBlobs[0].type).toBe('image/svg+xml;charset=utf-8');
      expect(clickedDownload.endsWith('.svg')).toBe(true);
      expect(downloadBtn.textContent).toContain('已下载');
      const blobText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(createdBlobs[0]);
      });
      expect(blobText).toContain('<?xml version="1.0" encoding="UTF-8"?>');
      expect(blobText).toContain('xmlns="http://www.w3.org/2000/svg"');

      await act(async () => {
        copySvgBtn.click();
        await Promise.resolve();
      });
      expect(writeTextMock).toHaveBeenCalledTimes(1);
      expect(writeTextMock.mock.calls[0][0]).toContain('<svg');
      expect(copySvgBtn.textContent).toContain('已复制');

      // Switch to image mode -> copy link button available
      await act(async () => {
        root.render(
          React.createElement(MediaLightbox, {
            item: {
              type: 'image',
              src: 'https://example.com/figure.png',
              alt: '实验结果',
            },
            onClose: vi.fn(),
          }),
        );
      });
      const copyLinkBtn = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="media-lightbox-copy-link"]',
      )!;
      expect(copyLinkBtn).not.toBeNull();
      await act(async () => {
        copyLinkBtn.click();
        await Promise.resolve();
      });
      expect(writeTextMock).toHaveBeenLastCalledWith('https://example.com/figure.png');
      expect(nativeAlertSpy).not.toHaveBeenCalled();
    } finally {
      HTMLAnchorElement.prototype.click = origClick;
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: origCreateObjectURL });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: origRevokeObjectURL });
    }
  });

  it('XmindViewer renders empty fallback safely for blank or unsafe URLs', async () => {
    await act(async () => {
      root.render(React.createElement(XmindViewer, { fileUrl: '   ', title: '空导图' }));
    });
    expect(host.querySelector('[data-testid="xmind-empty-state"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="xmind-loading-state"]')).toBeNull();
    expect(host.querySelector('a[download]')).toBeNull();

    await act(async () => {
      root.render(React.createElement(XmindViewer, { fileUrl: 'javascript:alert(1)', title: '非法协议' }));
    });
    expect(host.querySelector('[data-testid="xmind-empty-state"]')).not.toBeNull();
    expect(host.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });

  it('XmindViewer loads map, exposes accessible zoom/fit toolbar, supports +/-/0/F keys, and retries on failure', async () => {
    let shouldFail = true;
    const fetchMock = vi.fn(async () => {
      if (shouldFail) {
        return { ok: false, status: 502, statusText: 'Bad Gateway' };
      }
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        arrayBuffer: async () => new ArrayBuffer(16),
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await act(async () => {
        root.render(React.createElement(XmindViewer, { fileUrl: 'https://example.com/map.xmind', title: '系统架构导图' }));
        await Promise.resolve();
      });

      const region = host.querySelector<HTMLElement>('[data-testid="xmind-viewer"]')!;
      expect(region.getAttribute('role')).toBe('region');
      expect(host.querySelector('[data-testid="xmind-toolbar"]')?.getAttribute('role')).toBe('toolbar');

      const errorState = host.querySelector<HTMLElement>('[data-testid="xmind-error-state"]')!;
      expect(errorState).not.toBeNull();
      expect(errorState.getAttribute('role')).toBe('alert');
      expect(errorState.textContent).toContain('HTTP 502');

      // Retry succeeds
      shouldFail = false;
      const retryBtn = host.querySelector<HTMLButtonElement>('[data-testid="xmind-retry-btn"]')!;
      await act(async () => {
        retryBtn.click();
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(host.querySelector('[data-testid="xmind-error-state"]')).toBeNull();
      expect(host.querySelector('[data-testid="xmind-loading-state"]')).toBeNull();
      const viewer = xmindMocks.instances[xmindMocks.instances.length - 1];
      expect(viewer.load).toHaveBeenCalledTimes(1);

      const zoomBadge = host.querySelector<HTMLButtonElement>('[data-testid="xmind-zoom-value"]')!;
      expect(zoomBadge.textContent?.trim()).toBe('100%');

      await act(async () => {
        region.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }));
      });
      expect(zoomBadge.textContent?.trim()).toBe('125%');
      expect(viewer.setZoomScale).toHaveBeenLastCalledWith(125);

      await act(async () => {
        region.dispatchEvent(new KeyboardEvent('keydown', { key: '-', bubbles: true }));
      });
      expect(zoomBadge.textContent?.trim()).toBe('100%');

      await act(async () => {
        region.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true }));
        region.dispatchEvent(new KeyboardEvent('keydown', { key: '0', bubbles: true }));
      });
      expect(zoomBadge.textContent?.trim()).toBe('100%');
      expect(viewer.setZoomScale).toHaveBeenLastCalledWith(100);

      await act(async () => {
        region.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
      });
      expect(viewer.setFitMap).toHaveBeenCalledTimes(1);
      expect(nativeAlertSpy).not.toHaveBeenCalled();
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('AST guards: MediaLightbox.tsx and XmindViewer.tsx obey Rules of Hooks and zero native alert()', () => {
    const alertViolations: string[] = [];
    const hookViolations: string[] = [];

    for (const filePath of TARGET_FILES) {
      const label = path.relative(FRONTEND_ROOT, filePath).replace(/\\/g, '/');
      const source = fs.readFileSync(filePath, 'utf8');
      alertViolations.push(...scanNativeAlertCalls(label, source));
      const compName = path.basename(filePath, '.tsx');
      hookViolations.push(...scanComponentHooksSafety(label, source, compName));
    }

    expect(alertViolations).toEqual([]);
    expect(hookViolations).toEqual([]);
  });
});
