import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import katex from 'katex';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import DiagramFormulaStudio from '../pages/DiagramFormulaStudio';
import {
  FORMULA_PRESETS,
  FORMULA_SNIPPETS,
  MAX_SHARE_URL_LENGTH,
  MERMAID_TEMPLATES,
  buildPoroDiagramPrompt,
  buildPoroFormulaPrompt,
  buildStudioShareUrl,
  decodeStudioSource,
  encodeStudioSource,
  getFormulaPresetById,
  getMermaidTemplateById,
  normalizeStudioMode,
  parseMermaidError,
  prepareStandaloneSvg,
  wrapLatexMarkdown,
  wrapMermaidMarkdown,
} from '../utils/studioTemplates';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 7 studioTemplates catalog & KaTeX verification', () => {
  it('provides 10 unique AI systems Mermaid templates covering all required architectures', () => {
    expect(MERMAID_TEMPLATES.length).toBeGreaterThanOrEqual(10);

    const ids = new Set<string>();
    const validHeaders = /^(flowchart\s+(?:LR|TD|TB|RL)|sequenceDiagram|stateDiagram-v2)\b/;

    for (const tpl of MERMAID_TEMPLATES) {
      expect(ids.has(tpl.id), `duplicate template id: ${tpl.id}`).toBe(false);
      ids.add(tpl.id);
      expect(tpl.title.trim().length).toBeGreaterThan(3);
      expect(tpl.code.trim()).toMatch(validHeaders);
      expect(tpl.tags.length).toBeGreaterThanOrEqual(2);
      expect(tpl.poroPrompt.trim().length).toBeGreaterThan(10);
    }

    const requiredIds = [
      'mla-kv-compression',
      'grpo-rl-loop',
      'sag2-readonly-sandbox',
      'pd-disagg-chunked-prefill',
      'muon-ns-pipeline',
      'vla-control-sequence',
      'zero-memory-sharding',
    ];
    for (const id of requiredIds) {
      expect(getMermaidTemplateById(id), `missing required template: ${id}`).toBeDefined();
    }
  });

  it('provides 8 classic formula presets & ML/RL snippets that ALL compile cleanly with strict KaTeX', () => {
    expect(FORMULA_PRESETS.length).toBeGreaterThanOrEqual(8);
    expect(FORMULA_SNIPPETS.length).toBeGreaterThanOrEqual(18);

    const ids = new Set<string>();
    for (const preset of FORMULA_PRESETS) {
      expect(ids.has(preset.id)).toBe(false);
      ids.add(preset.id);

      const html = katex.renderToString(preset.latex, {
        displayMode: true,
        throwOnError: true,
        strict: 'ignore',
        trust: false,
      });
      expect(html).toContain('katex');

      const mathml = katex.renderToString(preset.latex, {
        displayMode: true,
        output: 'mathml',
        throwOnError: true,
        strict: 'ignore',
        trust: false,
      });
      expect(mathml).toContain('<math');
    }

    const requiredPresets = [
      'bellman-optimality',
      'ppo-clip',
      'grpo-objective',
      'muon-ns5',
      'online-softmax',
      'bm25-score',
    ];
    for (const id of requiredPresets) {
      expect(getFormulaPresetById(id), `missing required formula preset: ${id}`).toBeDefined();
    }

    for (const snippet of FORMULA_SNIPPETS) {
      const rendered = katex.renderToString(snippet.latex, {
        displayMode: true,
        throwOnError: true,
        strict: 'ignore',
        trust: false,
      });
      expect(rendered.length).toBeGreaterThan(10);
    }
  });

  it('encodes/decodes UTF-8 URL share links, parses Mermaid errors, and normalizes standalone SVG', () => {
    const sample = 'flowchart LR\n  A["深求 MLA 压缩 (93%)"] --> B["低秩潜向量 c_KV"]';
    const encoded = encodeStudioSource(sample);
    expect(encoded.startsWith('u:')).toBe(true);
    expect(decodeStudioSource(encoded)).toBe(sample);
    // Plain unencoded fallback
    expect(decodeStudioSource('E = mc^2')).toBe('E = mc^2');

    const { url, tooLong } = buildStudioShareUrl('https://blog.qianxi7988.me/', 'formula', '\\nabla_\\theta J');
    expect(url).toContain('https://blog.qianxi7988.me/studio?');
    expect(url).toContain('mode=formula');
    expect(tooLong).toBe(false);

    const longRes = buildStudioShareUrl(
      'https://blog.qianxi7988.me',
      'mermaid',
      'A --> B\n'.repeat(Math.ceil(MAX_SHARE_URL_LENGTH / 4)),
    );
    expect(longRes.tooLong).toBe(true);

    expect(normalizeStudioMode('formula')).toBe('formula');
    expect(normalizeStudioMode('mermaid')).toBe('mermaid');
    expect(normalizeStudioMode('unknown')).toBe('mermaid');

    const parsedErr = parseMermaidError(new Error('Parse error on line 7:\n  A -->\nExpecting NODE_STRING'));
    expect(parsedErr.line).toBe(7);
    expect(parsedErr.message).toContain('Parse error on line 7');

    const rawSvg = '<svg viewBox="0 0 640 360"><g><rect width="100" height="50"/></g></svg>';
    const lightSvg = prepareStandaloneSvg(rawSvg, 'light');
    expect(lightSvg.width).toBe(640);
    expect(lightSvg.height).toBe(360);
    expect(lightSvg.svgText).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(lightSvg.svgText).toContain('fill="#ffffff"');

    const darkSvg = prepareStandaloneSvg(rawSvg, 'dark');
    expect(darkSvg.svgText).toContain('fill="#0f172a"');

    expect(wrapMermaidMarkdown('flowchart LR\nA-->B')).toBe('```mermaid\nflowchart LR\nA-->B\n```');
    expect(wrapLatexMarkdown('a^2 + b^2 = c^2')).toBe('$$\na^2 + b^2 = c^2\n$$');
    expect(buildPoroDiagramPrompt('画一个双活网关架构', '')).toContain('双活网关架构');
    expect(buildPoroFormulaPrompt('V^*(s) = \\max_a Q^*(s,a)', '贝尔曼方程')).toContain('贝尔曼方程');
  });
});

describe('Wave 7 DiagramFormulaStudio UI behavior & static guards', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
    vi.restoreAllMocks();
  });

  it('sets dynamic DevLog page title, decodes ?mode=formula&src=..., preserves last valid KaTeX frame on syntax error, and fires poro-ask', async () => {
    const encodedTex = encodeStudioSource('\\mathcal{L}(\\theta) = \\mathbb{E}[r_t(\\theta) \\hat{A}_t]');
    const initialEntry = `/studio?mode=formula&src=${encodeURIComponent(encodedTex)}`;

    const poroEvents: string[] = [];
    const onPoroAsk = (ev: Event) => {
      const detail = (ev as CustomEvent<{ question?: string }>).detail;
      if (detail?.question) poroEvents.push(detail.question);
    };
    window.addEventListener('poro-ask', onPoroAsk);

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(ToastProvider, null, React.createElement(DiagramFormulaStudio)),
        ),
      );
    });

    // Wait for dynamic import('katex') to resolve
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });

    expect(document.title).toBe('架构图与公式工坊 · DevLog');

    const formulaCanvas = host.querySelector('[data-testid="formula-preview-canvas"]') as HTMLElement;
    expect(formulaCanvas).not.toBeNull();
    expect(formulaCanvas.innerHTML).toContain('katex');

    // Simulate half-typed broken LaTeX: must show friendly alert AND keep previous valid KaTeX HTML!
    const formulaEditor = host.querySelector('[data-testid="formula-code-editor"]') as HTMLTextAreaElement;
    expect(formulaEditor.value).toContain('\\mathcal{L}(\\theta)');

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        'value',
      )?.set;
      setter?.call(formulaEditor, '\\frac{1}{');
      formulaEditor.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const errBanner = host.querySelector('[data-testid="formula-error-banner"]');
    expect(errBanner).not.toBeNull();
    expect(formulaCanvas.innerHTML).toContain('katex');

    // Switch to Mermaid studio tab and test poro-ask custom architecture generation event
    const mermaidTab = host.querySelector('[data-testid="studio-tab-mermaid"]') as HTMLButtonElement;
    await act(async () => {
      mermaidTab.click();
    });

    const ideaInput = host.querySelector('#studio-poro-idea') as HTMLInputElement;
    expect(ideaInput).not.toBeNull();
    await act(async () => {
      const inputSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )?.set;
      inputSetter?.call(ideaInput, '设计一个支持异步队列与死信重试的日志采集拓扑');
      ideaInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const poroBtn = host.querySelector('[data-testid="studio-poro-diagram-btn"]') as HTMLButtonElement;
    await act(async () => {
      poroBtn.click();
    });

    expect(poroEvents.length).toBe(1);
    expect(poroEvents[0]).toContain('日志采集拓扑');
    expect(poroEvents[0]).toContain('Mermaid');

    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root.unmount();
    });
  });

  it('enforces zero static heavy imports (mermaid/katex) and strict React Hooks-before-early-return guard', () => {
    const pageSrc = fs.readFileSync(
      path.join(FRONTEND_ROOT, 'pages/DiagramFormulaStudio.tsx'),
      'utf-8',
    );
    const utilSrc = fs.readFileSync(
      path.join(FRONTEND_ROOT, 'utils/studioTemplates.ts'),
      'utf-8',
    );

    // 0 bytes added to initial bundle: only dynamic import('mermaid') / import('katex') allowed
    expect(pageSrc).not.toMatch(/^import\s+.*from\s+['"]mermaid['"]/m);
    expect(pageSrc).not.toMatch(/^import\s+.*from\s+['"]katex(?:\/[^'"]*)?['"]/m);
    expect(utilSrc).not.toMatch(/from\s+['"](?:mermaid|katex)['"]/);
    expect(pageSrc).toContain("import('mermaid')");
    expect(pageSrc).toContain("import('katex')");
    expect(pageSrc).toContain('usePageMeta');

    // React Error #310 hooks-order static check
    const lines = pageSrc.split(/\r?\n/);
    const compStart = lines.findIndex((line) =>
      /^const\s+DiagramFormulaStudio\s*:\s*React\.FC/.test(line),
    );
    expect(compStart).toBeGreaterThanOrEqual(0);

    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta)\s*(?:<[^>]*>)?\s*\(/;
    let firstEarlyReturn = -1;
    for (let i = compStart + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^};/.test(line)) break;
      if (firstEarlyReturn === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(line)) {
        const snippet = lines.slice(i, i + 4).join('\n');
        if (/\breturn\s*(?:\(|<|null\b)/.test(snippet)) {
          firstEarlyReturn = i;
          continue;
        }
      }
      if (firstEarlyReturn !== -1 && HOOK_CALL_RE.test(line)) {
        throw new Error(`Hook after early return at line ${i + 1}: ${line.trim()}`);
      }
    }
  });
});
