import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockGetRandomPick = vi.fn();
const mockApiGet = vi.fn();

vi.mock('../api/stats', () => ({
  getRandomPick: (...args: unknown[]) => mockGetRandomPick(...args),
}));

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => mockApiGet(...args),
  },
}));

import { ToastProvider } from '../components/Toast';
import PreRenderedArticle, {
  buildPreRenderedStudioBridge,
  extractPreRenderedMermaidSource,
} from '../components/PreRenderedArticle';
import NotFoundPage, { renderHighlightedSnippet } from '../pages/NotFoundPage';

const FRONTEND_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(FRONTEND_ROOT, '..');
const RENDER_MJS_PATH = path.join(REPO_ROOT, 'backend', 'scripts', 'render_markdown.mjs');
const RENDER_MJS_NODE_MODULES = path.join(REPO_ROOT, 'backend', 'scripts', 'node_modules');

function extractEscaperSourceFromMjs(mjsSrc: string): string {
  const escapeHtmlMatch = mjsSrc.match(/function escapeHtml\([\s\S]*?\n\}/);
  const escapeAttrMatch = mjsSrc.match(/function escapeMermaidSourceAttr\([\s\S]*?\n\}/);
  if (!escapeHtmlMatch || !escapeAttrMatch) {
    throw new Error('Could not find escapeHtml/escapeMermaidSourceAttr in render_markdown.mjs');
  }
  return `${escapeHtmlMatch[0]}\n${escapeAttrMatch[0]}`;
}

function runMjsEscapeViaNode(input: string): string {
  const mjsSrc = fs.readFileSync(RENDER_MJS_PATH, 'utf-8');
  const escaperSrc = extractEscaperSourceFromMjs(mjsSrc);
  const script = `${escaperSrc}\nprocess.stdout.write(JSON.stringify(escapeMermaidSourceAttr(${JSON.stringify(input)})));`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf-8',
  });
  return JSON.parse(out) as string;
}

describe('Wave 20 render_markdown.mjs data-mermaid-source passthrough', () => {
  const mjsSrc = fs.readFileSync(RENDER_MJS_PATH, 'utf-8');

  it('wires escaped data-mermaid-source and data-mermaid onto mermaid containers and exports escaper', () => {
    expect(mjsSrc).toContain('function escapeMermaidSourceAttr(');
    expect(mjsSrc).toContain(
      'mermaid-chart-container" data-mermaid-source="${escapedSrc}" data-mermaid="${escapedSrc}"',
    );
    expect(mjsSrc).toContain(
      '<div class="mermaid-fallback my-8" data-mermaid="${escapedSrc}"></div>',
    );
    expect(mjsSrc).toMatch(/export\s*\{[\s\S]*\bescapeMermaidSourceAttr\b[\s\S]*\}/);
  });

  it('strictly escapes quotes, angle brackets, ampersands, CR, and LF via Node subprocess', () => {
    const rawMermaid =
      'flowchart LR\r\n' +
      '  A["报价 & <script>alert(1)</script> \\" onclick=\\"evil()"] --> B[\'单引号 & <b>bold</b>\']\r\n' +
      '  B --> C["结束节点"]';
    const expectedDecoded =
      'flowchart LR\n' +
      '  A["报价 & <script>alert(1)</script> \\" onclick=\\"evil()"] --> B[\'单引号 & <b>bold</b>\']\n' +
      '  B --> C["结束节点"]';

    const escaped = runMjsEscapeViaNode(rawMermaid);
    expect(escaped).not.toContain('\r');
    expect(escaped).not.toContain('\n');
    expect(escaped).not.toContain('<');
    expect(escaped).not.toContain('>');
    expect(escaped).not.toContain('"');
    expect(escaped).not.toContain("'");
    expect(escaped).toContain('&amp;');
    expect(escaped).toContain('&lt;script&gt;');
    expect(escaped).toContain('&gt;');
    expect(escaped).toContain('&quot;');
    expect(escaped).toContain('&#39;');
    expect(escaped).toContain('&#10;');

    const wrapper = document.createElement('div');
    wrapper.innerHTML = `<div class="mermaid-chart-container" data-mermaid-source="${escaped}" data-mermaid="${escaped}"><svg class="bm-mermaid-svg" viewBox="0 0 120 60"><rect width="120" height="60"/></svg></div>`;
    expect(wrapper.querySelector('script')).toBeNull();
    const box = wrapper.querySelector<HTMLElement>('.mermaid-chart-container');
    expect(box).not.toBeNull();
    expect(box?.hasAttribute('onclick')).toBe(false);
    expect(box?.hasAttribute('onerror')).toBe(false);
    expect(extractPreRenderedMermaidSource(box!)).toBe(expectedDecoded);

    const bridge = buildPreRenderedStudioBridge(extractPreRenderedMermaidSource(box!));
    expect(bridge.hasSource).toBe(true);
    expect(bridge.url).toMatch(/^\/studio\?mode=mermaid&src=u(%3A|:)/);
    const parsedUrl = new URL(bridge.url, 'https://example.test');
    const encodedSrc = parsedUrl.searchParams.get('src') || '';
    expect(encodedSrc.startsWith('u:')).toBe(true);
    const b64 = encodedSrc.slice(2).replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(b64, 'base64').toString('utf-8');
    expect(decoded).toBe(expectedDecoded);
  });

  it('hydrates copy-source and studio remix controls in PreRenderedArticle from escaped output', async () => {
    const rawMermaid = 'flowchart LR\r\n  A["Input & Q"] --> B["Output <ok>"]';
    const expectedDecoded = 'flowchart LR\n  A["Input & Q"] --> B["Output <ok>"]';
    const escaped = runMjsEscapeViaNode(rawMermaid);
    const html = `<div class="flex justify-center my-8 p-6 bg-white rounded-xl mermaid-chart-container" data-mermaid-source="${escaped}" data-mermaid="${escaped}"><svg class="bm-mermaid-svg" viewBox="0 0 240 80"><text x="10" y="20">Demo</text></svg></div>`;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(PreRenderedArticle, { html }));
      });

      const box = container.querySelector<HTMLElement>('.mermaid-chart-container');
      expect(box).not.toBeNull();
      expect(extractPreRenderedMermaidSource(box!)).toBe(expectedDecoded);

      const copyBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="prerender-mermaid-copy-source"]',
      );
      expect(copyBtn).not.toBeNull();
      expect(copyBtn?.textContent).toContain('复制源码');

      const studioBtn = container.querySelector<HTMLButtonElement>(
        '[data-testid="prerender-mermaid-open-studio"]',
      );
      expect(studioBtn).not.toBeNull();
      expect(studioBtn?.textContent).toContain('在工坊二创');
      expect(studioBtn?.getAttribute('data-studio-has-source')).toBe('true');
      expect(studioBtn?.getAttribute('data-studio-url')).toMatch(/^\/studio\?mode=mermaid&src=u(%3A|:)/);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });

  it.skipIf(!fs.existsSync(RENDER_MJS_NODE_MODULES))(
    'renders full Markdown via node render_markdown.mjs subprocess with zero XSS breakout',
    () => {
      const rawMermaid =
        'flowchart LR\n' +
        '  A["报价 & <script>alert(1)</script>"] --> B["结果 \'ok\'"]';
      const payload = JSON.stringify({
        md: `# 架构\n\n\`\`\`mermaid\n${rawMermaid}\n\`\`\`\n`,
        allow_html: false,
      });

      const rawOut = execFileSync(process.execPath, [RENDER_MJS_PATH], {
        input: payload,
        encoding: 'utf-8',
      });
      const parsed = JSON.parse(rawOut) as { ok: boolean; html: string };
      expect(parsed.ok).toBe(true);
      expect(parsed.html.toLowerCase()).not.toContain('<script>');
      expect(parsed.html).toContain('data-mermaid-source="');
      expect(parsed.html).toContain('data-mermaid="');

      const host = document.createElement('div');
      host.innerHTML = parsed.html;
      expect(host.querySelector('script')).toBeNull();
      const box = host.querySelector<HTMLElement>('.mermaid-chart-container');
      expect(box).not.toBeNull();
      expect(box?.getAttribute('data-mermaid-source')).toBe(rawMermaid);
      expect(box?.getAttribute('data-mermaid')).toBe(rawMermaid);
      expect(extractPreRenderedMermaidSource(box!)).toBe(rawMermaid);
    },
  );
});

describe('Wave 20 NotFoundPage safe <mark> snippet highlight rendering', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    mockGetRandomPick.mockReset();
    mockApiGet.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    container.remove();
  });

  it('decodes basic HTML entities in a single pass and wraps only <mark> segments safely', async () => {
    const snippet =
      '... <mark>Muon</mark> &amp; &lt;img onerror=alert(1)&gt; &amp;lt;x&amp;gt; &quot;ok&quot; &#39;a&#39; &#x27;b&#x27; <MARK>&lt;script&gt;evil()&lt;/script&gt;</MARK> ...';
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement('p', null, renderHighlightedSnippet(snippet)));
      });

      const marks = Array.from(container.querySelectorAll('mark'));
      expect(marks).toHaveLength(2);
      expect(marks[0].textContent).toBe('Muon');
      expect(marks[1].textContent).toBe('<script>evil()</script>');

      expect(container.querySelector('img')).toBeNull();
      expect(container.querySelector('script')).toBeNull();
      expect(container.textContent).not.toContain('<mark>');
      expect(container.textContent).not.toContain('</mark>');
      expect(container.textContent).toContain('& <img onerror=alert(1)>');
      expect(container.textContent).toContain('&lt;x&gt;');
      expect(container.textContent).toContain('"ok"');
      expect(container.textContent).toContain("'a' 'b'");
    } finally {
      await act(async () => {
        root.unmount();
      });
    }
  });

  it('renders real <mark> in NotFoundPage rescue results with zero literal tags or XSS elements', async () => {
    mockApiGet.mockResolvedValueOnce({
      data: {
        engine: 'sag2_fts5',
        took_ms: 12.3,
        articles: [],
        hotspots: [
          {
            id: 1370,
            title: 'Muon 优化器深度解析',
            url: '/hotspots/1370',
            snippet:
              '... <mark>Muon</mark> &amp; &lt;img onerror=alert(1)&gt; <script>alert(2)</script> ...',
            score: 14.2,
          },
        ],
        prompts: [],
        threads: [],
      },
    });

    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          React.createElement(
            ToastProvider,
            null,
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/blog/muon-optimizer'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '*',
                  element: React.createElement(NotFoundPage),
                }),
              ),
            ),
          ),
        );
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });

      const results = container.querySelector('[data-testid="rescue-search-results"]');
      expect(results).not.toBeNull();

      const markEls = results?.querySelectorAll('mark') ?? [];
      expect(markEls.length).toBe(1);
      expect(markEls[0].textContent).toBe('Muon');

      expect(results?.textContent).not.toContain('<mark>');
      expect(results?.textContent).not.toContain('</mark>');
      expect(results?.textContent).toContain('Muon & <img onerror=alert(1)>');
      expect(results?.querySelector('img')).toBeNull();
      expect(results?.querySelector('script')).toBeNull();
    } finally {
      await act(async () => {
        root.unmount();
      });
    }
  });

  it('keeps NotFoundPage.tsx free of dangerouslySetInnerHTML and alert()', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', 'NotFoundPage.tsx'), 'utf-8');
    expect(src).not.toContain('dangerouslySetInnerHTML');
    expect(src).not.toMatch(/\balert\s*\(/);
  });
});
