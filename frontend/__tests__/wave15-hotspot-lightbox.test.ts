import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockHotspotWithFigures = {
  id: 888,
  topic_date: '2026-12-20',
  title: 'Wave 15 热点学术配图高清灯箱与章节深链测试',
  slug: 'wave15-hotspot-lightbox',
  summary: '验证热点精读页多图缩放巡航灯箱 2.0、复制原图链接、章节锚点深链复制与零原生 alert。',
  heat_score: 99,
  review_score: 95,
  status: 'published' as const,
  primary_category: '大模型',
  published_at: '2026-12-20T01:00:00Z',
  updated_at: '2026-12-20T01:30:00Z',
  source_count: 1,
  tags: ['DeepSeek', 'Attention'],
  analysis_md: '',
  rendered_html: [
    '<h2 id="sec-method">一、核心方法</h2>',
    '<figure><img src="https://img.example.com/paper-fig1.png" alt="图1：MLA 与 GQA 的显存占用对比" /><figcaption>图注1</figcaption></figure>',
    '<h3 id="sec-exp">1.1 消融实验结果</h3>',
    '<figure><img src="/uploads/paper-fig2.png" /><figcaption>图2：吞吐量与延迟 Pareto 曲线（figcaption 兜底）</figcaption></figure>',
    '<h2>无 ID 标题不应注入锚点</h2>',
    '<p><img src="https://img.example.com/badge.png" alt="跳过灯箱" class="no-lightbox" /></p>',
    '<p><span class="katex"><span class="katex-mathml">E=mc^2</span></span></p>',
    '<div class="mermaid-chart-container"><svg viewBox="0 0 100 40"><rect width="100" height="40" /></svg></div>',
  ].join('\n'),
  toc: [
    { id: 'sec-method', text: '一、核心方法', level: 2 },
    { id: 'sec-exp', text: '1.1 消融实验结果', level: 3 },
  ],
  sources: [
    {
      id: 1,
      source_type: 'arxiv',
      source_name: 'arXiv',
      source_url: 'https://arxiv.org/abs/2612.12345',
      original_title: 'Test Paper',
    },
  ],
  related_hotspots: [],
  prev: null,
  next: null,
};

vi.mock('../api/hotspots', () => ({
  getCachedHotspotDetail: vi.fn(() => undefined),
  getHotspotDetailFast: vi.fn(async () => mockHotspotWithFigures),
  getLearningPaths: vi.fn(async () => ({ tracks: [] })),
  prefetchHotspotDetail: vi.fn(),
}));

vi.mock('../api/stats', () => ({
  sendViewBeacon: vi.fn(),
}));

vi.mock('../components/HotspotComments', () => ({
  default: () => React.createElement('div', { id: 'hotspot-comments' }, 'mock-comments'),
}));

vi.mock('../components/ReactionBar', () => ({
  default: () => React.createElement('div', { 'data-testid': 'mock-reactions' }),
}));

import HotspotDetail, { buildHotspotSectionUrl } from '../pages/HotspotDetail';
import { ToastProvider } from '../components/Toast';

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

describe('Wave 15 HotspotDetail AST safety guards (React #310 & zero alert)', () => {
  const source = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', 'HotspotDetail.tsx'), 'utf8');

  it('keeps 100% of React hooks strictly above early returns and contains 0 native alert() calls', () => {
    expect(findHooksAfterEarlyReturn('HotspotDetail.tsx', source, 'HotspotDetail')).toEqual([]);
    expect(scanForNativeAlertCalls('HotspotDetail.tsx', source)).toEqual([]);
  });

  it('builds encoded section deep-link URLs cleanly', () => {
    const url = buildHotspotSectionUrl(888, 'sec-exp');
    expect(url).toBe(`${window.location.origin}/hotspots/888#sec-exp`);
    const zhUrl = buildHotspotSectionUrl(888, '实验-消融');
    expect(zhUrl).toBe(`${window.location.origin}/hotspots/888#${encodeURIComponent('实验-消融')}`);
  });
});

describe('Wave 15 HotspotDetail Academic Figure Lightbox 2.0 & Section Anchor Deep-Links', () => {
  let host: HTMLDivElement;
  let root: Root;
  const writeTextMock = vi.fn(async () => {});
  const nativeAlertSpy = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    document.body.style.overflow = '';
    writeTextMock.mockClear();
    nativeAlertSpy.mockClear();
    window.history.replaceState(null, '', '/hotspots/888');

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    vi.stubGlobal('alert', nativeAlertSpy);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      Promise.resolve().then(() => cb(0));
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    host.remove();
    document.body.style.overflow = '';
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderHotspot() {
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/hotspots/888'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/hotspots/:id',
                element: React.createElement(HotspotDetail),
              }),
            ),
          ),
        ),
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it('intercepts .prose img & [data-media-zoom="img"] with single portal lightbox, zoom 1x/2x/2.5x, arrow & button cycling, figcaption fallback, copy link, and Esc/backdrop close', async () => {
    await renderHotspot();

    const prose = host.querySelector('article');
    expect(prose).not.toBeNull();
    const imgs = Array.from(prose!.querySelectorAll<HTMLImageElement>('img'));
    expect(imgs.length).toBe(3);

    // .no-lightbox image must not open hotspot lightbox
    await act(async () => {
      imgs[2].click();
    });
    expect(document.querySelector('[data-testid="hotspot-figure-lightbox"]')).toBeNull();

    // KaTeX element must not trigger hotspot lightbox
    const katexEl = prose!.querySelector('.katex') as HTMLElement;
    await act(async () => {
      katexEl.click();
    });
    expect(document.querySelector('[data-testid="hotspot-figure-lightbox"]')).toBeNull();

    // Mermaid SVG zoom button must bypass hotspot figure lightbox and still open PreRenderedArticle's SVG lightbox
    const svgZoomBtn = prose!.querySelector('[data-media-zoom="svg"]') as HTMLElement | null;
    expect(svgZoomBtn).not.toBeNull();
    await act(async () => {
      svgZoomBtn!.click();
    });
    expect(document.querySelector('[data-testid="hotspot-figure-lightbox"]')).toBeNull();
    expect(document.querySelectorAll('[role="dialog"][aria-modal="true"]').length).toBe(1);
    // Close the Mermaid SVG lightbox before testing the prose image lightbox
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelectorAll('[role="dialog"][aria-modal="true"]').length).toBe(0);

    // Click first prose image -> opens ONLY our hotspot figure lightbox (no duplicate MediaLightbox)
    await act(async () => {
      imgs[0].click();
    });

    const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    expect(dialogs.length).toBe(1);

    const dialog = document.querySelector('[data-testid="hotspot-figure-lightbox"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(document.body.style.overflow).toBe('hidden');
    expect(dialog.querySelector('[data-testid="lightbox-counter"]')?.textContent).toContain('图 1 / 2');
    expect(dialog.querySelector('[data-testid="lightbox-caption"]')?.textContent).toContain('MLA 与 GQA');

    const imgEl = dialog.querySelector('[data-testid="lightbox-image"]') as HTMLImageElement;
    expect(imgEl.getAttribute('data-zoom')).toBe('1');

    // Zoom: 1x -> 2x -> 2.5x -> 1x
    const zoom1Btn = dialog.querySelector('[data-testid="lightbox-zoom-1"]') as HTMLButtonElement;
    const zoom2Btn = dialog.querySelector('[data-testid="lightbox-zoom-2"]') as HTMLButtonElement;
    const zoom25Btn = dialog.querySelector('[data-testid="lightbox-zoom-2.5"]') as HTMLButtonElement;

    await act(async () => {
      zoom2Btn.click();
    });
    expect(zoom2Btn.getAttribute('aria-pressed')).toBe('true');
    expect(imgEl.getAttribute('data-zoom')).toBe('2');
    expect(imgEl.style.transform).toBe('scale(2)');

    await act(async () => {
      zoom25Btn.click();
    });
    expect(zoom25Btn.getAttribute('aria-pressed')).toBe('true');
    expect(imgEl.getAttribute('data-zoom')).toBe('2.5');
    expect(imgEl.style.transform).toBe('scale(2.5)');

    await act(async () => {
      zoom1Btn.click();
    });
    expect(imgEl.getAttribute('data-zoom')).toBe('1');

    // Keyboard ArrowRight cycles to figure 2/2 with figcaption fallback & resets zoom
    await act(async () => {
      zoom2Btn.click();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(dialog.querySelector('[data-testid="lightbox-counter"]')?.textContent).toContain('图 2 / 2');
    expect(dialog.querySelector('[data-testid="lightbox-caption"]')?.textContent).toContain('figcaption 兜底');
    expect(imgEl.getAttribute('data-zoom')).toBe('1');

    // Safe new-tab link points to resolved absolute URL
    const openLink = dialog.querySelector('[data-testid="lightbox-open-new-tab"]') as HTMLAnchorElement;
    expect(openLink.getAttribute('target')).toBe('_blank');
    expect(openLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(openLink.href).toBe(`${window.location.origin}/uploads/paper-fig2.png`);

    // Copy original image link button triggers clipboard + Toast
    const copyBtn = dialog.querySelector('[data-testid="lightbox-copy-link"]') as HTMLButtonElement;
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(writeTextMock).toHaveBeenCalledWith(`${window.location.origin}/uploads/paper-fig2.png`);
    expect(document.body.textContent).toContain('原图链接已复制');

    // Next button wraps circularly 2/2 -> 1/2
    const nextBtn = dialog.querySelector('[data-testid="lightbox-next"]') as HTMLButtonElement;
    await act(async () => {
      nextBtn.click();
    });
    expect(dialog.querySelector('[data-testid="lightbox-counter"]')?.textContent).toContain('图 1 / 2');

    // Prev button wraps circularly 1/2 -> 2/2
    const prevBtn = dialog.querySelector('[data-testid="lightbox-prev"]') as HTMLButtonElement;
    await act(async () => {
      prevBtn.click();
    });
    expect(dialog.querySelector('[data-testid="lightbox-counter"]')?.textContent).toContain('图 2 / 2');

    // ArrowLeft navigates back to 1/2
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(dialog.querySelector('[data-testid="lightbox-counter"]')?.textContent).toContain('图 1 / 2');

    // Escape closes dialog and restores body overflow
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-testid="hotspot-figure-lightbox"]')).toBeNull();
    expect(document.body.style.overflow).toBe('');

    // Triggering via PreRenderedArticle's [data-media-zoom="img"] button also opens our lightbox
    const zoomOverlayBtn = prose!.querySelector<HTMLButtonElement>('[data-media-zoom="img"]');
    expect(zoomOverlayBtn).not.toBeNull();
    await act(async () => {
      zoomOverlayBtn!.click();
    });
    expect(document.querySelectorAll('[role="dialog"][aria-modal="true"]').length).toBe(1);
    const reopened = document.querySelector('[data-testid="hotspot-figure-lightbox"]') as HTMLElement;
    expect(reopened).not.toBeNull();

    // Backdrop click closes dialog
    await act(async () => {
      reopened.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(document.querySelector('[data-testid="hotspot-figure-lightbox"]')).toBeNull();
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });

  it('injects section deep-link anchor buttons on h2[id]/h3[id], skips headings without id, and copies exact #hash URL with Toast', async () => {
    await renderHotspot();

    const h2Btn = host.querySelector<HTMLButtonElement>('[data-testid="section-anchor-sec-method"]');
    const h3Btn = host.querySelector<HTMLButtonElement>('[data-testid="section-anchor-sec-exp"]');
    expect(h2Btn).not.toBeNull();
    expect(h3Btn).not.toBeNull();

    // Only 2 headings have ids, so exactly 2 anchor buttons should exist
    const allAnchorBtns = host.querySelectorAll('[data-section-anchor]');
    expect(allAnchorBtns.length).toBe(2);
    expect(h2Btn!.getAttribute('data-quote-ignore')).toBe('true');

    await act(async () => {
      h3Btn!.click();
      await Promise.resolve();
    });

    expect(writeTextMock).toHaveBeenCalledWith(`${window.location.origin}/hotspots/888#sec-exp`);
    expect(window.location.hash).toBe('#sec-exp');
    expect(document.body.textContent).toContain('章节直链已复制');
    expect(document.querySelector('[data-testid="hotspot-figure-lightbox"]')).toBeNull();
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });
});
