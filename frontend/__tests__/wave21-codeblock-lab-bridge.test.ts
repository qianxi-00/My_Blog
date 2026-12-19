import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import PreRenderedArticle, {
  buildCodeBlockLabBridge,
  buildCodeDownloadMeta,
  detectCodeBlockLanguage,
  formatCodeMetaBadge,
  resolveCodeLanguageMeta,
} from '../components/PreRenderedArticle';
import { createMarkdownComponents, MarkdownCodeBlock } from '../components/MarkdownRenderer';
import { decodeSharePayload, MAX_SHARE_ENCODED_LEN } from '../utils/personalSnippets';
import { CODE_FOLD_MAX_HEIGHT_CLASS } from '../utils/tableEnhancer';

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

function findHooksAfterEarlyReturn(fileLabel: string, source: string, componentNames: string[]): string[] {
  const sf = ts.createSourceFile(fileLabel, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const targetNames = new Set(componentNames);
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

  const checkBody = (name: string, body: ts.Block) => {
    let seenEarlyReturn = false;
    for (const stmt of body.statements) {
      const walk = (cur: ts.Node) => {
        if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
        const hook = isHookCall(cur);
        if (hook && seenEarlyReturn) {
          const { line } = sf.getLineAndCharacterOfPosition(cur.getStart(sf));
          violations.push(`${name}:${line + 1} ${hook} after early return`);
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
      targetNames.has(node.name.text) &&
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
      ts.isBlock(node.initializer.body)
    ) {
      checkBody(node.name.text, node.initializer.body);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return violations;
}

function readBlobAsText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsText(blob);
    if (vi.isFakeTimers()) {
      vi.advanceTimersByTime(50);
    }
  });
}

describe('Wave 21 AST safety guards (React #310 & zero native alert)', () => {
  const preRenderedSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components', 'PreRenderedArticle.tsx'),
    'utf8',
  );
  const markdownRendererSource = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'components', 'MarkdownRenderer.tsx'),
    'utf8',
  );

  it('has zero hooks after early return and zero native alert() calls in PreRenderedArticle & MarkdownRenderer', () => {
    expect(
      findHooksAfterEarlyReturn('PreRenderedArticle.tsx', preRenderedSource, ['PreRenderedArticle']),
    ).toEqual([]);
    expect(
      findHooksAfterEarlyReturn('MarkdownRenderer.tsx', markdownRendererSource, [
        'ZoomableMarkdownImage',
        'CodeCopyButton',
        'MarkdownCodeBlock',
      ]),
    ).toEqual([]);
    expect(scanForNativeAlertCalls('PreRenderedArticle.tsx', preRenderedSource)).toEqual([]);
    expect(scanForNativeAlertCalls('MarkdownRenderer.tsx', markdownRendererSource)).toEqual([]);
  });

  it('keeps PreRenderedArticle free of static mermaid/MermaidChart/studioTemplates imports', () => {
    expect(preRenderedSource).not.toMatch(/^import\s+.*from\s+['"]mermaid['"]/m);
    expect(preRenderedSource).not.toMatch(/^import\s+.*from\s+['"][^'"]*MermaidChart['"]/m);
    expect(preRenderedSource).not.toMatch(/^import\s+.*from\s+['"][^'"]*studioTemplates['"]/m);
  });
});

describe('Wave 21 pure helpers: language detection, download extension & /lab?share bridge', () => {
  it('maps language identifiers to accurate display labels, line badges, and file extensions', () => {
    expect(resolveCodeLanguageMeta('language-python').ext).toBe('.py');
    expect(resolveCodeLanguageMeta('py').ext).toBe('.py');
    expect(resolveCodeLanguageMeta('javascript').ext).toBe('.js');
    expect(resolveCodeLanguageMeta('js').ext).toBe('.js');
    expect(resolveCodeLanguageMeta('typescript').ext).toBe('.ts');
    expect(resolveCodeLanguageMeta('ts').ext).toBe('.ts');
    expect(resolveCodeLanguageMeta('bash').ext).toBe('.sh');
    expect(resolveCodeLanguageMeta('sh').ext).toBe('.sh');
    expect(resolveCodeLanguageMeta('sql').ext).toBe('.sql');
    expect(resolveCodeLanguageMeta('json').ext).toBe('.json');
    expect(resolveCodeLanguageMeta('yaml').ext).toBe('.yaml');
    expect(resolveCodeLanguageMeta('rust').ext).toBe('.rs');
    expect(resolveCodeLanguageMeta('cpp').ext).toBe('.cpp');
    expect(resolveCodeLanguageMeta('unknown-dsl').ext).toBe('.txt');

    expect(formatCodeMetaBadge('python', 24)).toBe('PYTHON · 24 LINES');
    expect(formatCodeMetaBadge('bash', 1)).toBe('BASH · 1 LINE');
    expect(buildCodeDownloadMeta('py', 'print(1)').filename).toMatch(/^devlog-python-[0-9a-f]{6}\.py$/);
    expect(buildCodeDownloadMeta('bash', 'echo ok').filename).toMatch(/^devlog-shell-[0-9a-f]{6}\.sh$/);
    expect(buildCodeDownloadMeta('sql', 'SELECT 1;').filename).toMatch(/^devlog-query-[0-9a-f]{6}\.sql$/);

    const codeEl = document.createElement('code');
    codeEl.className = 'hljs language-c++';
    expect(detectCodeBlockLanguage(codeEl)).toBe('c++');
  });

  it('encodes Python/JS code via buildLabShareLink and round-trips 100% losslessly through decodeSharePayload', () => {
    const pytorchCode = [
      '# FlashAttention-3 缩放点积核心演示',
      'import math',
      '',
      'def scaled_dot_product(q, k):',
      '    scale = 1.0 / math.sqrt(len(q))',
      '    return sum(a * b for a, b in zip(q, k)) * scale',
      '',
      'print(round(scaled_dot_product([1.0, 2.0], [3.0, 4.0]), 4))',
    ].join('\n');

    const pyBridge = buildCodeBlockLabBridge(pytorchCode, 'py', 'FlashAttention-3 论文精读');
    expect(pyBridge).not.toBeNull();
    expect(pyBridge!.lang).toBe('python');
    expect(pyBridge!.tooLong).toBe(false);
    expect(pyBridge!.url.startsWith('/lab?share=v1.')).toBe(true);

    const parsedUrl = new URL(pyBridge!.url, 'https://blog.qianxi7988.me');
    const decoded = decodeSharePayload(parsedUrl.searchParams.get('share'));
    expect(decoded).not.toBeNull();
    expect(decoded!.kind).toBe('lab');
    if (decoded && decoded.kind === 'lab') {
      expect(decoded.lang).toBe('python');
      expect(decoded.code).toBe(pytorchCode);
      expect(decoded.title).toContain('FlashAttention-3 论文精读');
    }

    const tsCode = 'const lr: number = 3e-4;\nconsole.log("cosine_lr", lr);';
    const tsBridge = buildCodeBlockLabBridge(tsCode, 'ts', 'Muon 优化器');
    expect(tsBridge).not.toBeNull();
    expect(tsBridge!.lang).toBe('javascript');
    const decodedTs = decodeSharePayload(
      new URL(tsBridge!.url, 'https://blog.qianxi7988.me').searchParams.get('share'),
    );
    expect(decodedTs && decodedTs.kind === 'lab' ? decodedTs.code : '').toBe(tsCode);

    // Non-runnable & empty code must return null
    expect(buildCodeBlockLabBridge('echo hi', 'bash')).toBeNull();
    expect(buildCodeBlockLabBridge('SELECT 1;', 'sql')).toBeNull();
    expect(buildCodeBlockLabBridge('   \n  ', 'python')).toBeNull();
    expect(buildCodeBlockLabBridge('flowchart TD\nA-->B', 'mermaid')).toBeNull();

    // Oversize code exceeding MAX_SHARE_ENCODED_LEN gracefully degrades to /lab playground fallback
    const hugePy = Array.from(
      { length: 400 },
      (_, i) => `val_${i} = ${i} # padding_${'x'.repeat(28)}`,
    ).join('\n');
    expect(hugePy.length).toBeGreaterThan(MAX_SHARE_ENCODED_LEN);
    const hugeBridge = buildCodeBlockLabBridge(hugePy, 'python', '超长脚本');
    expect(hugeBridge).not.toBeNull();
    expect(hugeBridge!.tooLong).toBe(true);
    expect(hugeBridge!.encoded).toBeNull();
    expect(hugeBridge!.url).toBe('/lab?preset=playground&lang=python');
  });
});

describe('Wave 21 PreRenderedArticle & MarkdownRenderer DOM hydration, /lab bridge & downloads', () => {
  let host: HTMLDivElement;
  let root: Root;
  const writeTextMock = vi.fn(async () => {});
  const windowOpenMock = vi.fn(() => ({} as Window));
  const nativeAlertSpy = vi.fn();
  const createdBlobs: Blob[] = [];
  const createObjectUrlMock = vi.fn((blob: Blob) => {
    createdBlobs.push(blob);
    return 'blob:mock-wave21-code';
  });
  const revokeObjectUrlMock = vi.fn();

  const origCreateObjectUrl = URL.createObjectURL;
  const origRevokeObjectUrl = URL.revokeObjectURL;
  const origDocTitle = document.title;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    document.title = 'DeepSeek-V4 MLA 解构 · DevLog';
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
    vi.clearAllTimers();
    act(() => {
      root.unmount();
    });
    host.remove();
    document.title = origDocTitle;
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

  it('PreRenderedArticle bridges Python/JS to /lab?share=v1..., downloads .py/.sh/.sql, skips bash lab button & keeps Mermaid/folding intact', async () => {
    const pySource = [
      '# MLA 低秩压缩演示',
      'import math',
      'def compress(d_model, d_latent):',
      '    return round(d_latent / d_model, 4)',
      'print(compress(8192, 512))',
    ].join('\n');
    const jsSource = 'const batch = [1, 2, 3];\nconsole.log(batch.reduce((a, b) => a + b, 0));';
    const bashSource = 'uv run pytest -q\necho "done"';
    const sqlSource = 'SELECT id, title FROM articles LIMIT 5;';
    const longPySource = Array.from({ length: 40 }, (_, i) => `step_${i + 1} = ${i + 1} * 2`).join('\n');

    const html = `
      <div class="code-block-wrapper">
        <div class="bg-slate-900 text-slate-400 px-4 py-2 flex items-center justify-between">
          <span>python</span>
          <button type="button" class="code-copy-btn" data-code-copy="1">复制</button>
        </div>
        <pre><code class="hljs language-python">${pySource}</code></pre>
      </div>
      <pre><code class="language-javascript">${jsSource}</code></pre>
      <div class="code-block-wrapper">
        <div>
          <span>bash</span>
          <button type="button" class="code-copy-btn" data-code-copy="1">复制</button>
        </div>
        <pre><code class="hljs language-bash">${bashSource}</code></pre>
      </div>
      <pre><code class="language-sql">${sqlSource}</code></pre>
      <pre><code class="language-python">${longPySource}</code></pre>
      <div class="mermaid-chart-container" data-mermaid-source="flowchart LR&#10;  A --&gt; B">
        <pre class="mermaid-source" style="display:none"><code>flowchart LR\n  A --&gt; B</code></pre>
        <svg class="bm-mermaid-svg" viewBox="0 0 400 120"><text>Mermaid Intact</text></svg>
      </div>
    `;

    const parentClickSpy = vi.fn();
    const downloadedNames: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadedNames.push(this.download);
    });

    await act(async () => {
      root.render(
        React.createElement(
          React.StrictMode,
          null,
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(
              'div',
              { onClick: parentClickSpy },
              React.createElement(PreRenderedArticle, { html }),
            ),
          ),
        ),
      );
      await Promise.resolve();
    });

    // StrictMode idempotency: exactly 3 lab buttons (py + js + longPy; NOT bash, NOT sql, NOT mermaid)
    const labBtns = host.querySelectorAll<HTMLButtonElement>('[data-code-lab="1"]');
    expect(labBtns).toHaveLength(3);
    expect(labBtns[0].textContent).toContain('送入实验室运行');
    expect(labBtns[0].getAttribute('data-lab-lang')).toBe('python');
    expect(labBtns[1].getAttribute('data-lab-lang')).toBe('javascript');
    expect(labBtns[2].getAttribute('data-lab-lang')).toBe('python');

    // Exactly 5 download buttons (py, js, bash, sql, longPy; NOT mermaid)
    const downloadBtns = host.querySelectorAll<HTMLButtonElement>('[data-code-download="1"]');
    expect(downloadBtns).toHaveLength(5);
    expect(downloadBtns[0].getAttribute('data-download-ext')).toBe('.py');
    expect(downloadBtns[1].getAttribute('data-download-ext')).toBe('.js');
    expect(downloadBtns[2].getAttribute('data-download-ext')).toBe('.sh');
    expect(downloadBtns[3].getAttribute('data-download-ext')).toBe('.sql');
    expect(downloadBtns[4].getAttribute('data-download-ext')).toBe('.py');

    // Language + line count badges
    const badges = Array.from(host.querySelectorAll<HTMLElement>('[data-code-meta-badge="1"]')).map(
      (el) => el.textContent,
    );
    expect(badges).toEqual([
      'PYTHON · 5 LINES',
      'JAVASCRIPT · 2 LINES',
      'BASH · 2 LINES',
      'SQL · 1 LINE',
      'PYTHON · 40 LINES',
    ]);

    // Toolbars carry no-print & data-quote-ignore="true"
    const toolbars = host.querySelectorAll<HTMLElement>('[data-code-toolbar="1"]');
    expect(toolbars).toHaveLength(5);
    toolbars.forEach((bar) => {
      expect(bar.className).toContain('no-print');
      expect(bar.getAttribute('data-quote-ignore')).toBe('true');
    });

    // Click Python「🧪 送入实验室运行」-> opens /lab?share=v1... & 100% lossless decodeSharePayload
    await act(async () => {
      labBtns[0].click();
      await Promise.resolve();
    });
    expect(windowOpenMock).toHaveBeenCalledTimes(1);
    const [pyLabUrl, pyTarget, pyFeat] = windowOpenMock.mock.calls[0] as unknown as [string, string, string];
    expect(pyTarget).toBe('_blank');
    expect(pyFeat).toBe('noopener,noreferrer');
    const pyShare = new URL(pyLabUrl, 'https://blog.qianxi7988.me').searchParams.get('share');
    const decodedPy = decodeSharePayload(pyShare);
    expect(decodedPy).not.toBeNull();
    expect(decodedPy && decodedPy.kind === 'lab' ? decodedPy.code : '').toBe(pySource);
    expect(decodedPy && decodedPy.kind === 'lab' ? decodedPy.lang : '').toBe('python');
    expect(decodedPy && decodedPy.kind === 'lab' ? decodedPy.title : '').toContain('DeepSeek-V4 MLA 解构');

    // Click JS「🧪 送入实验室运行」
    await act(async () => {
      labBtns[1].click();
      await Promise.resolve();
    });
    const [jsLabUrl] = windowOpenMock.mock.calls[1] as unknown as [string];
    const decodedJs = decodeSharePayload(
      new URL(jsLabUrl, 'https://blog.qianxi7988.me').searchParams.get('share'),
    );
    expect(decodedJs && decodedJs.kind === 'lab' ? decodedJs.code : '').toBe(jsSource);
    expect(decodedJs && decodedJs.kind === 'lab' ? decodedJs.lang : '').toBe('javascript');

    // Wave 7 folding (>36 lines) preserved on 40-line python block, AND clicking lab still sends all 40 lines!
    const foldToggles = host.querySelectorAll<HTMLButtonElement>('[data-code-fold-toggle="1"]');
    expect(foldToggles).toHaveLength(1);
    expect(foldToggles[0].textContent).toBe('展开全部 40 行代码 ▾');
    const foldedPre = host.querySelectorAll('pre')[4];
    expect(foldedPre.classList.contains(CODE_FOLD_MAX_HEIGHT_CLASS)).toBe(true);

    await act(async () => {
      labBtns[2].click();
      await Promise.resolve();
    });
    const [longPyLabUrl] = windowOpenMock.mock.calls[2] as unknown as [string];
    const decodedLongPy = decodeSharePayload(
      new URL(longPyLabUrl, 'https://blog.qianxi7988.me').searchParams.get('share'),
    );
    expect(decodedLongPy && decodedLongPy.kind === 'lab' ? decodedLongPy.code : '').toBe(longPySource);

    // Download .py, .sh, .sql files and inspect Blob payload
    await act(async () => {
      downloadBtns[0].click();
      downloadBtns[2].click();
      downloadBtns[3].click();
    });
    expect(downloadedNames).toHaveLength(3);
    expect(downloadedNames[0]).toMatch(/\.py$/);
    expect(downloadedNames[1]).toMatch(/\.sh$/);
    expect(downloadedNames[2]).toMatch(/\.sql$/);
    expect(await readBlobAsText(createdBlobs[0])).toBe(pySource);
    expect(await readBlobAsText(createdBlobs[1])).toBe(bashSource);
    expect(await readBlobAsText(createdBlobs[2])).toBe(sqlSource);

    // Mermaid container completely untouched by codeblock hydration (Wave 19/20 zero regression)
    const mermaidBox = host.querySelector<HTMLElement>('.mermaid-chart-container')!;
    expect(mermaidBox.querySelector('[data-testid="prerender-mermaid-toolbar"]')).not.toBeNull();
    expect(mermaidBox.querySelector('[data-code-lab="1"]')).toBeNull();
    expect(mermaidBox.querySelector('[data-code-download="1"]')).toBeNull();
    expect(mermaidBox.querySelector('[data-code-toolbar="1"]')).toBeNull();

    // Zero bubbling to outer click handler and zero native alert()
    expect(parentClickSpy).not.toHaveBeenCalled();
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });

  it('PreRenderedArticle auto-copies oversize Python code (> MAX_SHARE_ENCODED_LEN) and opens /lab playground', async () => {
    const hugePython = Array.from(
      { length: 420 },
      (_, i) => `row_${i} = "${'a'.repeat(30)}_${i}"`,
    ).join('\n');
    const html = `<pre><code class="language-python">${hugePython}</code></pre>`;

    await act(async () => {
      root.render(React.createElement(PreRenderedArticle, { html }));
      await Promise.resolve();
    });

    const labBtn = host.querySelector<HTMLButtonElement>('[data-code-lab="1"]')!;
    expect(labBtn.getAttribute('data-lab-too-long')).toBe('true');

    await act(async () => {
      labBtn.click();
      await Promise.resolve();
    });

    expect(writeTextMock).toHaveBeenCalledWith(hugePython);
    expect(windowOpenMock).toHaveBeenCalledWith(
      '/lab?preset=playground&lang=python',
      '_blank',
      'noopener,noreferrer',
    );
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });

  it('MarkdownRenderer syncs /lab?share=v1... bridge & script downloads for Python/JS/Bash/SQL without bubbling', async () => {
    const pyCode = 'def relu(x):\n    return max(0.0, x)\nprint(relu(-3.5), relu(2.5))';
    const bashCode = 'curl -fsSL https://blog.qianxi7988.me/api/v1/health';
    const md = [
      '```python',
      pyCode,
      '```',
      '',
      '```bash',
      bashCode,
      '```',
    ].join('\n');

    const parentClickSpy = vi.fn();
    const downloadedNames: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloadedNames.push(this.download);
    });

    const components = createMarkdownComponents();
    await act(async () => {
      root.render(
        React.createElement(
          'div',
          { onClick: parentClickSpy },
          React.createElement(ReactMarkdown, { components: components as any }, md),
          React.createElement(
            MarkdownCodeBlock,
            { language: 'sql', codeText: 'SELECT count(*) FROM hot_topics;' },
            'SELECT count(*) FROM hot_topics;',
          ),
        ),
      );
      await Promise.resolve();
    });

    // Only Python gets [data-code-lab="1"]; bash and sql must NOT get a lab button
    const labBtns = host.querySelectorAll<HTMLButtonElement>('[data-code-lab="1"]');
    expect(labBtns).toHaveLength(1);
    expect(labBtns[0].getAttribute('data-lab-lang')).toBe('python');
    expect(labBtns[0].textContent).toContain('送入实验室运行');

    const downloadBtns = host.querySelectorAll<HTMLButtonElement>('[data-code-download="1"]');
    expect(downloadBtns).toHaveLength(3);
    expect(downloadBtns[0].getAttribute('data-download-ext')).toBe('.py');
    expect(downloadBtns[1].getAttribute('data-download-ext')).toBe('.sh');
    expect(downloadBtns[2].getAttribute('data-download-ext')).toBe('.sql');

    const badges = Array.from(host.querySelectorAll<HTMLElement>('[data-code-meta-badge="1"]')).map(
      (el) => el.textContent,
    );
    expect(badges).toEqual(['PYTHON · 3 LINES', 'BASH · 1 LINE', 'SQL · 1 LINE']);

    // Toolbars carry no-print & data-quote-ignore="true"
    host.querySelectorAll<HTMLElement>('[data-code-toolbar="1"]').forEach((bar) => {
      expect(bar.className).toContain('no-print');
      expect(bar.getAttribute('data-quote-ignore')).toBe('true');
    });

    // Click Python lab button -> valid /lab?share=v1... decoding back to pyCode
    await act(async () => {
      labBtns[0].click();
      await Promise.resolve();
    });
    expect(windowOpenMock).toHaveBeenCalledTimes(1);
    const [mdLabUrl] = windowOpenMock.mock.calls[0] as unknown as [string];
    const decoded = decodeSharePayload(
      new URL(mdLabUrl, 'https://blog.qianxi7988.me').searchParams.get('share'),
    );
    expect(decoded && decoded.kind === 'lab' ? decoded.code : '').toBe(pyCode);
    expect(decoded && decoded.kind === 'lab' ? decoded.lang : '').toBe('python');

    // Click download on python, bash & sql blocks
    await act(async () => {
      downloadBtns[0].click();
      downloadBtns[1].click();
      downloadBtns[2].click();
    });
    expect(downloadedNames[0]).toMatch(/\.py$/);
    expect(downloadedNames[1]).toMatch(/\.sh$/);
    expect(downloadedNames[2]).toMatch(/\.sql$/);
    expect(await readBlobAsText(createdBlobs[0])).toBe(pyCode);
    expect(await readBlobAsText(createdBlobs[1])).toBe(bashCode);
    expect(await readBlobAsText(createdBlobs[2])).toBe('SELECT count(*) FROM hot_topics;');

    // Zero bubbling & zero alert()
    expect(parentClickSpy).not.toHaveBeenCalled();
    expect(nativeAlertSpy).not.toHaveBeenCalled();
  });
});
