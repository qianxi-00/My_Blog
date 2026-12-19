// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import ReadingOutline, { ReadingOutlineMobileDrawer } from '../components/ReadingOutline';
import {
  DEFAULT_MINDMAP_ZOOM,
  MINDMAP_ZOOM_PRESETS,
  buildMindMapStudioBridge,
  buildMindMapTree,
  clampMindMapZoom,
  collectCollapsibleIds,
  compileMarkmapMarkdown,
  compileMermaidMindmap,
  compileMindMapOpml,
  computeMindMapLayout,
  countMindMapNodes,
  encodeMindMapForStudio,
  escapeXml,
  sanitizeMindMapFilename,
  stepMindMapZoom,
} from '../utils/articleMindMap';
import type { MarkdownHeadingItem } from '../utils/headings';
import { decodeStudioSource } from '../utils/studioTemplates';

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

describe('Wave 20 AST safety, React #310 Rules-of-Hooks & zero-bloat guards', () => {
  const outlineSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components', 'ReadingOutline.tsx'),
    'utf8',
  );
  const engineSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'utils', 'articleMindMap.ts'),
    'utf8',
  );

  it('keeps 100% of React hooks strictly above early returns in every ReadingOutline component', () => {
    for (const name of [
      'OutlineMindMapModal',
      'ReadingOutline',
      'ReadingOutlineTrigger',
      'ReadingOutlineMobileDrawer',
    ]) {
      expect(findHooksAfterEarlyReturn('ReadingOutline.tsx', outlineSource, name)).toEqual([]);
    }
  });

  it('contains zero native alert() calls across ReadingOutline.tsx and articleMindMap.ts', () => {
    expect(scanForNativeAlertCalls('ReadingOutline.tsx', outlineSource)).toEqual([]);
    expect(scanForNativeAlertCalls('articleMindMap.ts', engineSource)).toEqual([]);
  });

  it('maintains zero-dependency bundle hygiene without importing mermaid/studioTemplates/xmind-embed-viewer', () => {
    for (const src of [outlineSource, engineSource]) {
      expect(src).not.toMatch(/^import\s+.*from\s+['"]mermaid['"]/m);
      expect(src).not.toMatch(/^import\s+.*from\s+['"][^'"]*MermaidChart['"]/m);
      expect(src).not.toMatch(/^import\s+.*from\s+['"][^'"]*studioTemplates['"]/m);
      expect(src).not.toMatch(/^import\s+.*from\s+['"]xmind-embed-viewer['"]/m);
    }
  });
});

describe('Wave 20 articleMindMap: tree construction & horizontal SVG Bezier layout', () => {
  const skippedHeadings: MarkdownHeadingItem[] = [
    { level: 2, text: '一、系统架构 (v5)', id: 'arch' },
    { level: 4, text: '跳级子节：只读沙箱 [Zero-Write]', id: 'sandbox' },
    { level: 3, text: '同级回拉：SAG2 倒排索引', id: 'sag2' },
    { level: 4, text: 'FTS5 增量锁 "flock"', id: 'flock' },
    { level: 2, text: '二、性能与实测', id: 'perf' },
    { level: 3, text: '首屏 Chunk 与 P99 延迟', id: 'latency' },
  ];

  it('gracefully merges skipped heading levels (H2 -> H4 -> H3 -> H4) with zero null pointers', () => {
    const tree = buildMindMapTree('DevLog v5 架构全景', skippedHeadings);

    expect(tree.text).toBe('DevLog v5 架构全景');
    expect(tree.depth).toBe(0);
    expect(tree.children).toHaveLength(2);

    const arch = tree.children[0];
    expect(arch.id).toBe('arch');
    expect(arch.depth).toBe(1);
    expect(arch.children.map((c) => c.id)).toEqual(['sandbox', 'sag2']);
    expect(arch.children[0].depth).toBe(2); // H4 directly under H2
    expect(arch.children[1].children.map((c) => c.id)).toEqual(['flock']);
    expect(arch.children[1].children[0].depth).toBe(3);

    const perf = tree.children[1];
    expect(perf.id).toBe('perf');
    expect(perf.branchIndex).toBe(1);
    expect(perf.children[0].id).toBe('latency');
    expect(perf.children[0].branchIndex).toBe(1);
    expect(countMindMapNodes(tree)).toBe(7);
  });

  it('handles chaotic leading H4 -> H2 jumps, duplicate IDs, and empty inputs safely', () => {
    const emptyTree = buildMindMapTree('   ', []);
    expect(emptyTree.text).toBe('文章脉络');
    expect(emptyTree.children).toEqual([]);

    const chaoticTree = buildMindMapTree('乱序测试', [
      { level: 4, text: '孤立四级标题', id: 'dup' },
      { level: 2, text: '回归二级标题', id: 'dup' },
      { level: Number.NaN, text: '异常层级标题', id: 'nan-lvl' },
    ]);
    expect(chaoticTree.children).toHaveLength(3);
    expect(chaoticTree.children[0].id).toBe('dup');
    expect(chaoticTree.children[1].id).toBe('dup__2');
    expect(chaoticTree.children[1].headingId).toBe('dup');
    expect(chaoticTree.children[2].level).toBe(2);
  });

  it('computes valid horizontal SVG coordinates, cubic Bezier curves, and supports branch folding', () => {
    const tree = buildMindMapTree('DevLog v5 架构全景', skippedHeadings);
    const expanded = computeMindMapLayout(tree);

    expect(expanded.totalNodeCount).toBe(7);
    expect(expanded.visibleNodeCount).toBe(7);
    expect(expanded.edges).toHaveLength(6);
    expect(expanded.width).toBeGreaterThan(360);
    expect(expanded.height).toBeGreaterThan(160);

    for (const node of expanded.nodes) {
      expect(Number.isFinite(node.x) && node.x >= 0).toBe(true);
      expect(Number.isFinite(node.y) && node.y >= 0).toBe(true);
      expect(node.width).toBeGreaterThan(0);
      expect(node.height).toBeGreaterThan(0);
    }

    for (const edge of expanded.edges) {
      expect(edge.x2).toBeGreaterThan(edge.x1);
      expect(edge.path).toMatch(/^M [\d.]+ [\d.]+ C [\d.]+ [\d.]+, [\d.]+ [\d.]+, [\d.]+ [\d.]+$/);
    }

    // 折叠第一个主分支后，其 3 个后代节点应被隐藏，但 totalNodeCount 与 descendantCount 保持准确
    const collapsed = computeMindMapLayout(tree, { collapsedIds: new Set(['arch']) });
    expect(collapsed.totalNodeCount).toBe(7);
    expect(collapsed.visibleNodeCount).toBe(4);
    expect(collapsed.edges).toHaveLength(3);
    const archNode = collapsed.nodes.find((n) => n.id === 'arch');
    expect(archNode?.collapsed).toBe(true);
    expect(archNode?.descendantCount).toBe(3);

    expect(collectCollapsibleIds(tree, 1)).toEqual(['arch', 'sag2', 'perf']);
    expect(clampMindMapZoom(2.5)).toBe(1.5);
    expect(clampMindMapZoom(0.2)).toBe(0.75);
    expect(stepMindMapZoom(DEFAULT_MINDMAP_ZOOM, 'in')).toBe(1.25);
    expect(stepMindMapZoom(DEFAULT_MINDMAP_ZOOM, 'out')).toBe(0.75);
    expect(MINDMAP_ZOOM_PRESETS).toEqual([0.75, 1, 1.25, 1.5]);
    expect(sanitizeMindMapFilename('Agent/RAG: 架构*指南?', 'opml')).toBe(
      'Agent-RAG-架构-指南-mindmap.opml',
    );
  });
});

describe('Wave 20 articleMindMap: Mermaid / Markmap / OPML 2.0 triple export & XML security', () => {
  const trickyHeadings: MarkdownHeadingItem[] = [
    { level: 2, text: '核心原理 (Attention & KV-Cache)', id: 'core' },
    { level: 3, text: '对比 ["FlashAttention-3"] 与 <PagedAttention>', id: 'compare' },
    { level: 4, text: '边界注入测试" /><script>alert(1)</script><outline text="x', id: 'xss' },
  ];

  it('compiles safe Mermaid mindmap syntax and round-trips losslessly with /studio u: encoding', () => {
    const tree = buildMindMapTree('LLM 推理加速 (2026) "实战"', trickyHeadings);
    const mermaidSrc = compileMermaidMindmap(tree);

    expect(mermaidSrc.startsWith('mindmap\n  root((')).toBe(true);
    // 内部双引号已转义为单引号，确保 Mermaid NSTR 双引号边界绝不提前闭合
    expect(mermaidSrc).toContain('root(("LLM 推理加速 (2026) \'实战\'"))');
    expect(mermaidSrc).toContain('n1("核心原理 (Attention & KV-Cache)")');
    expect(mermaidSrc).toContain('n2["对比 [\'FlashAttention-3\'] 与 <PagedAttention>"]');

    const encoded = encodeMindMapForStudio(mermaidSrc);
    expect(encoded.startsWith('u:')).toBe(true);
    expect(decodeStudioSource(encoded)).toBe(mermaidSrc);

    const bridge = buildMindMapStudioBridge(mermaidSrc);
    expect(bridge.tooLong).toBe(false);
    expect(bridge.url.startsWith('/studio?mode=mermaid&src=u%3A')).toBe(true);

    const tooLongBridge = buildMindMapStudioBridge(mermaidSrc, 40);
    expect(tooLongBridge.tooLong).toBe(true);
    expect(tooLongBridge.url).toBe('/studio?mode=mermaid');
  });

  it('compiles standard Markmap / Obsidian / XMind Markdown (# / ## / -) and blocks unsafe URLs', () => {
    const tree = buildMindMapTree('LLM 推理加速', trickyHeadings);
    const md = compileMarkmapMarkdown(tree, 'https://blog.qianxi7988.me/articles/42');

    expect(md).toContain('# LLM 推理加速');
    expect(md).toContain('> 原文链接：https://blog.qianxi7988.me/articles/42');
    expect(md).toContain('## 核心原理 (Attention & KV-Cache)');
    expect(md).toContain('- 对比 ["FlashAttention-3"] 与 <PagedAttention>');
    expect(md).toContain('  - 边界注入测试');

    const unsafeMd = compileMarkmapMarkdown(tree, 'javascript:alert(1)');
    expect(unsafeMd).not.toContain('javascript:');
  });

  it('compiles well-formed OPML 2.0 XML with strict entity escaping against XML injection', () => {
    const tree = buildMindMapTree('A & B <"Test\'s">', trickyHeadings);
    const opml = compileMindMapOpml(tree, 'https://blog.qianxi7988.me/hotspots/99#old-hash');

    expect(opml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">')).toBe(true);
    expect(opml).toContain('<title>A &amp; B &lt;&quot;Test&apos;s&quot;&gt;</title>');
    expect(opml).toContain('url="https://blog.qianxi7988.me/hotspots/99#core"');
    expect(opml).toContain('url="https://blog.qianxi7988.me/hotspots/99#xss"');

    // 严防 XML 注入：绝不能出现未转义的 <script> 标签或属性逃逸
    expect(opml).not.toContain('<script>');
    expect(opml).toContain('&quot; /&gt;&lt;script&gt;alert(1)&lt;/script&gt;&lt;outline text=&quot;x');

    // 控制字符清洗验证
    expect(escapeXml('ok\u0000\u0007&<>"\'')).toBe('ok&amp;&lt;&gt;&quot;&apos;');

    // 阻断非 http(s) 协议链接
    const blockedUrlOpml = compileMindMapOpml(tree, 'javascript:void(0)');
    expect(blockedUrlOpml).not.toContain('url="javascript:');

    // 用 DOMParser 验证生成的 OPML 是严格合法的 XML 文档
    const parsed = new DOMParser().parseFromString(opml, 'application/xml');
    expect(parsed.querySelector('parsererror')).toBeNull();
    expect(parsed.querySelector('opml')?.getAttribute('version')).toBe('2.0');
    expect(parsed.querySelectorAll('outline').length).toBe(4);
  });
});

describe('Wave 20 ReadingOutline interactive SVG mind map modal & jump behavior', () => {
  let container: HTMLDivElement;
  let root: Root;

  const sampleHeadings: MarkdownHeadingItem[] = [
    { level: 2, text: '背景与动机', id: 'sec-bg' },
    { level: 3, text: '核心痛点分析', id: 'sec-pain' },
    { level: 2, text: '架构实现', id: 'sec-impl' },
    { level: 4, text: '零依赖布局算法', id: 'sec-layout' },
  ];

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    document.title = 'Wave 20 测试文章 - DevLog';
    window.history.replaceState(null, '', '/articles/20');
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.querySelectorAll('[id^="sec-"]').forEach((el) => el.remove());
    document.body.style.overflow = '';
    vi.restoreAllMocks();
  });

  it('preserves existing ReadingOutline props/highlight, opens portal SVG mind map, folds branches, zooms, exports & jumps', async () => {
    const targetEl = document.createElement('h2');
    targetEl.id = 'sec-impl';
    const scrollIntoViewMock = vi.fn();
    targetEl.scrollIntoView = scrollIntoViewMock;
    document.body.appendChild(targetEl);

    const onSelect = vi.fn();
    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });
    const windowOpenMock = vi.spyOn(window, 'open').mockReturnValue(null);
    const createObjectUrlMock = vi.fn(() => 'blob:mock-opml');
    const revokeObjectUrlMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectUrlMock,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectUrlMock,
    });
    let downloadedName = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadedName = this.download;
    });

    await act(async () => {
      root.render(
        React.createElement(ReadingOutline, {
          headings: sampleHeadings,
          activeId: 'sec-bg',
          onSelect,
        }),
      );
    });

    // 1. 兼容原有高亮目录行为
    const activeLink = container.querySelector('a[aria-current="location"]');
    expect(activeLink?.getAttribute('href')).toBe('#sec-bg');

    // 2. 点击「🧠 脑图」弹出 createPortal role="dialog" 检视窗
    const trigger = container.querySelector('[data-testid="outline-mindmap-trigger"]') as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger.click();
    });

    const modal = document.body.querySelector('[data-testid="outline-mindmap-modal"]');
    expect(modal).not.toBeNull();
    expect(modal?.getAttribute('role')).toBe('dialog');
    const svg = modal?.querySelector('[data-testid="outline-mindmap-svg"]');
    expect(svg).not.toBeNull();
    expect(modal?.querySelector('[data-testid="mindmap-node-sec-pain"]')).not.toBeNull();

    // 3. 折叠分支（不触发跳转）
    const foldBtn = modal?.querySelector('[data-testid="mindmap-toggle-sec-bg"]') as SVGGElement;
    await act(async () => {
      foldBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(modal?.querySelector('[data-testid="mindmap-node-sec-pain"]')).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();

    // 4. 缩放 100% -> 125% -> 150%
    const zoomIn = modal?.querySelector('[data-testid="mindmap-zoom-in"]') as HTMLButtonElement;
    const zoomReset = modal?.querySelector('[data-testid="mindmap-zoom-reset"]') as HTMLButtonElement;
    expect(zoomReset.textContent).toBe('100%');
    await act(async () => {
      zoomIn.click();
    });
    expect(zoomReset.textContent).toBe('125%');

    // 5. 导出 OPML + 复制 Markmap + 打开 /studio
    const opmlBtn = modal?.querySelector('[data-testid="mindmap-export-opml"]') as HTMLButtonElement;
    const markmapBtn = modal?.querySelector('[data-testid="mindmap-copy-markmap"]') as HTMLButtonElement;
    const studioBtn = modal?.querySelector('[data-testid="mindmap-open-studio"]') as HTMLButtonElement;

    await act(async () => {
      opmlBtn.click();
    });
    expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
    expect(downloadedName).toBe('Wave-20-测试文章-mindmap.opml');

    await act(async () => {
      markmapBtn.click();
    });
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock.mock.calls[0][0]).toContain('# Wave 20 测试文章');
    expect(writeTextMock.mock.calls[0][0]).toContain('## 架构实现');

    await act(async () => {
      studioBtn.click();
    });
    expect(windowOpenMock).toHaveBeenCalledTimes(1);
    const openedUrl = String(windowOpenMock.mock.calls[0][0]);
    expect(openedUrl.startsWith('/studio?mode=mermaid&src=u%3A')).toBe(true);

    // 6. 点击脑图节点平滑滚动定位至正文对应 #sec-impl 并自动收起弹窗
    const implNode = modal?.querySelector('[data-testid="mindmap-node-sec-impl"]') as SVGGElement;
    await act(async () => {
      implNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('sec-impl');
    expect(window.location.hash).toBe('#sec-impl');
    expect(document.body.querySelector('[data-testid="outline-mindmap-modal"]')).toBeNull();
  });

  it('supports floating cruise mode (stay open on jump) and Escape close from mobile drawer trigger', async () => {
    const targetEl = document.createElement('h2');
    targetEl.id = 'sec-bg';
    targetEl.scrollIntoView = vi.fn();
    document.body.appendChild(targetEl);

    const onCloseDrawer = vi.fn();
    const onSelect = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(ReadingOutlineMobileDrawer, {
          open: true,
          onClose: onCloseDrawer,
          headings: sampleHeadings,
          activeId: 'sec-impl',
          onSelect,
        }),
      );
    });

    const mobileTrigger = container.querySelector(
      '[data-testid="mobile-outline-mindmap-trigger"]',
    ) as HTMLButtonElement;
    await act(async () => {
      mobileTrigger.click();
    });
    expect(onCloseDrawer).toHaveBeenCalledTimes(1);

    const modal = document.body.querySelector('[data-testid="outline-mindmap-modal"]');
    expect(modal).not.toBeNull();

    // 切换到「悬浮巡航模式」，点击节点不收起弹窗
    const cruiseBtn = modal?.querySelector('[data-testid="mindmap-cruise-toggle"]') as HTMLButtonElement;
    await act(async () => {
      cruiseBtn.click();
    });
    const bgNode = modal?.querySelector('[data-testid="mindmap-node-sec-bg"]') as SVGGElement;
    await act(async () => {
      bgNode.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onSelect).toHaveBeenCalledWith('sec-bg');
    expect(document.body.querySelector('[data-testid="outline-mindmap-modal"]')).not.toBeNull();

    // Escape 关闭弹窗
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.body.querySelector('[data-testid="outline-mindmap-modal"]')).toBeNull();
  });
});
