import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockArticleWithImages = {
  id: 248,
  title: 'Wave 14 学术配图灯箱与零弹窗测试文章',
  slug: 'wave14-academic-figure-lightbox',
  status: 'published' as const,
  is_pinned: false,
  summary: '验证原创深文多图灯箱巡航、缩放、复制原图链接与零原生 alert 弹窗。',
  category: '工程实践',
  read_time_minutes: 6,
  view_count: 1024,
  like_count: 88,
  created_at: '2026-12-19T08:00:00Z',
  published_at: '2026-12-19T08:00:00Z',
  author: {
    id: 1,
    username: 'qianxi',
    display_name: '千禧',
  },
  tags: [{ id: 1, name: 'AI', slug: 'ai' }],
  content_md: '',
  rendered_html: [
    '<h2>实验图表</h2>',
    '<figure><img src="https://img.example.com/fig1.png" alt="图1：MLA 与 GQA 的 KV Cache 占用对比" /><figcaption>KV Cache 实测</figcaption></figure>',
    '<figure><img src="/uploads/fig2.png" alt="图2：吞吐量随批次大小变化曲线" /></figure>',
    '<p><img src="https://img.example.com/badge.png" alt="跳过灯箱" class="no-lightbox" /></p>',
    '<p><span class="katex"><span class="katex-mathml">E=mc^2</span></span></p>',
  ].join('\n'),
  toc: [{ id: 'sec-1', text: '实验图表', level: 2 }],
  prev: null,
  next: null,
};

vi.mock('../api/articles', () => ({
  getCachedArticleDetail: vi.fn(() => undefined),
  getArticleFast: vi.fn(async () => mockArticleWithImages),
  getArticleBySlug: vi.fn(async () => mockArticleWithImages),
  getArticleLikeStatus: vi.fn(async () => ({ liked: false })),
  likeArticle: vi.fn(async () => ({ liked: true, like_count: 89 })),
  prefetchArticleDetail: vi.fn(),
  getArticles: vi.fn(async () => ({ data: [], total: 0, total_pages: 1 })),
}));

vi.mock('../api/comments', () => ({
  getArticleComments: vi.fn(async () => []),
  submitComment: vi.fn(),
  likeComment: vi.fn(),
  reportComment: vi.fn(),
}));

vi.mock('../api/stats', () => ({
  sendViewBeacon: vi.fn(),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ isAuthenticated: false, user: null }),
}));

vi.mock('../components/ReactionBar', () => ({
  default: () => React.createElement('div', { 'data-testid': 'mock-reactions' }),
}));

vi.mock('../components/ArticleSidebar', () => ({
  default: () => React.createElement('aside', { 'data-testid': 'mock-sidebar' }, 'sidebar'),
}));

import ArticleDetail from '../pages/ArticleDetail';
import { ToastProvider } from '../components/Toast';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['__tests__', 'node_modules', 'dist']);
const ALERT_RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);

interface AlertCallViolation {
  file: string;
  line: number;
  text: string;
}

function collectFrontendSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFrontendSourceFiles(full));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

function scanSourceForNativeAlertCalls(fileLabel: string, source: string): AlertCallViolation[] {
  const kind = fileLabel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, kind);
  const violations: AlertCallViolation[] = [];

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
      violations.push({
        file: fileLabel,
        line: line + 1,
        text: node.getText(sf),
      });
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return violations;
}

const GUARDED_HOOKS = new Set([
  'useToast',
  'useState',
  'useEffect',
  'useCallback',
  'useMemo',
  'useRef',
  'useContext',
]);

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

describe('Wave 14 zero native alert() AST guard', () => {
  it('detects alert() / window.alert() / globalThis.alert() accurately while ignoring comments and strings', () => {
    const sample = [
      '// alert("ignored comment")',
      'const label = "window.alert(ignored)";',
      'alert("boom");',
      'window.alert("boom2");',
      'globalThis.alert("boom3");',
      'self["alert"]("boom4");',
      'obj.alert("safe method");',
    ].join('\n');

    const hits = scanSourceForNativeAlertCalls('synthetic.tsx', sample);
    expect(hits.map((h) => h.text)).toEqual([
      'alert("boom")',
      'window.alert("boom2")',
      'globalThis.alert("boom3")',
      'self["alert"]("boom4")',
    ]);
  });

  it('guarantees 0 native alert() calls across all non-test frontend .ts/.tsx files', () => {
    const files = collectFrontendSourceFiles(FRONTEND_ROOT);
    expect(files.length).toBeGreaterThan(100);

    const violations: AlertCallViolation[] = [];
    for (const file of files) {
      const rel = path.relative(FRONTEND_ROOT, file).replace(/\\/g, '/');
      const source = fs.readFileSync(file, 'utf8');
      violations.push(...scanSourceForNativeAlertCalls(rel, source));
    }

    expect(violations).toEqual([]);
  });

  it('keeps all React hooks strictly above early returns in ArticleDetail and CoverCropper', () => {
    const articleSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', 'ArticleDetail.tsx'), 'utf8');
    const cropperSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'components', 'CoverCropper.tsx'), 'utf8');

    expect(findHooksAfterEarlyReturn('ArticleDetail.tsx', articleSrc, 'ArticleDetail')).toEqual([]);
    expect(findHooksAfterEarlyReturn('CoverCropper.tsx', cropperSrc, 'CoverCropper')).toEqual([]);
  });
});

describe('Wave 14 ArticleDetail Academic Figure Lightbox 2.0 & Toast feedback', () => {
  let host: HTMLDivElement;
  let root: Root;
  const writeTextMock = vi.fn(async () => {});
  const nativeAlertSpy = vi.fn();

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    document.body.style.overflow = '';
    writeTextMock.mockClear();
    nativeAlertSpy.mockClear();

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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function renderArticle() {
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/articles/248'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/articles/:id',
                element: React.createElement(ArticleDetail),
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

  it('opens single academic lightbox on .prose img click, supports 1x/2x/2.5x zoom, arrow navigation, copy link, backdrop/Esc close, and skips .no-lightbox', async () => {
    await renderArticle();

    const prose = host.querySelector('article');
    expect(prose).not.toBeNull();
    const imgs = Array.from(prose!.querySelectorAll<HTMLImageElement>('img'));
    expect(imgs.length).toBe(3);

    // Clicking .no-lightbox image must not open lightbox
    await act(async () => {
      imgs[2].click();
    });
    expect(document.querySelector('[data-testid="academic-figure-lightbox"]')).toBeNull();

    // Clicking first prose image opens ONLY our single academic lightbox (no duplicate MediaLightbox)
    await act(async () => {
      imgs[0].click();
    });

    const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
    expect(dialogs.length).toBe(1);

    const dialog = document.querySelector('[data-testid="academic-figure-lightbox"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.body.style.overflow).toBe('hidden');
    expect(dialog.querySelector('[data-testid="lightbox-counter"]')?.textContent).toContain('图 1 / 2');
    expect(dialog.querySelector('[data-testid="lightbox-caption"]')?.textContent).toContain('MLA 与 GQA');

    const imgEl = dialog.querySelector('[data-testid="lightbox-image"]') as HTMLImageElement;
    expect(imgEl.getAttribute('data-zoom')).toBe('1');
    expect(imgEl.style.transform).toBe('scale(1)');

    // Zoom switching: 1x -> 2x -> 2.5x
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

    // ArrowRight switches to figure 2/2 and resets zoom to 1x
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(dialog.querySelector('[data-testid="lightbox-counter"]')?.textContent).toContain('图 2 / 2');
    expect(dialog.querySelector('[data-testid="lightbox-caption"]')?.textContent).toContain('吞吐量');
    expect(imgEl.getAttribute('data-zoom')).toBe('1');

    // Open in new tab link is resolved to absolute URL with safe rel
    const openLink = dialog.querySelector('[data-testid="lightbox-open-new-tab"]') as HTMLAnchorElement;
    expect(openLink.getAttribute('target')).toBe('_blank');
    expect(openLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(openLink.href).toMatch(/^https?:\/\/.+\/uploads\/fig2\.png$/);

    // Copy original link uses clipboard + Toast
    const copyBtn = dialog.querySelector('[data-testid="lightbox-copy-link"]') as HTMLButtonElement;
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(writeTextMock).toHaveBeenCalledWith(openLink.href);
    expect(document.body.textContent).toContain('原图链接已复制');

    // ArrowLeft cycles back to figure 1/2
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    });
    expect(dialog.querySelector('[data-testid="lightbox-counter"]')?.textContent).toContain('图 1 / 2');

    // Esc closes lightbox and restores body overflow
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[data-testid="academic-figure-lightbox"]')).toBeNull();
    expect(document.body.style.overflow).toBe('');

    // Opening via PreRenderedArticle's injected [data-media-zoom="img"] button also opens single academic lightbox
    const zoomOverlayBtn = prose!.querySelector('[data-media-zoom="img"]') as HTMLButtonElement;
    expect(zoomOverlayBtn).not.toBeNull();
    await act(async () => {
      zoomOverlayBtn.click();
    });
    expect(document.querySelectorAll('[role="dialog"][aria-modal="true"]').length).toBe(1);
    const reopened = document.querySelector('[data-testid="academic-figure-lightbox"]') as HTMLElement;
    expect(reopened).not.toBeNull();

    // Clicking backdrop closes lightbox
    await act(async () => {
      reopened.click();
    });
    expect(document.querySelector('[data-testid="academic-figure-lightbox"]')).toBeNull();
  });

  it('replaces comment validation alert() with Toast notification', async () => {
    await renderArticle();

    const submitBtn = Array.from(host.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('发布评论'),
    );
    expect(submitBtn).toBeDefined();

    await act(async () => {
      submitBtn!.click();
    });

    expect(nativeAlertSpy).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('请填写评论内容');
  });
});
