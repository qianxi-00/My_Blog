import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import katex from 'katex';
import mermaid from 'mermaid';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import DiagramFormulaStudio from '../pages/DiagramFormulaStudio';
import { decodeCodeFromUrl } from '../utils/codeSandboxWorker';
import {
  FORMULA_PRESETS,
  MERMAID_TEMPLATES,
  buildFormulaLabUrl,
  getFormulaPresetById,
  getMermaidTemplateById,
} from '../utils/studioTemplates';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'neutral',
  });
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 12 /studio 2.0: 3x4=12 Mermaid & Formula symmetry + strict parsers', () => {
  it('provides exactly 12 unique Mermaid architecture templates including #11 MoE & #12 RLHF/DPO/GRPO and ALL pass strict mermaid.parse()', async () => {
    expect(MERMAID_TEMPLATES).toHaveLength(12);

    const ids = new Set<string>();
    for (const tpl of MERMAID_TEMPLATES) {
      expect(ids.has(tpl.id), `duplicate mermaid template id: ${tpl.id}`).toBe(false);
      ids.add(tpl.id);

      const parsed = await mermaid.parse(tpl.code);
      expect(parsed, `mermaid.parse failed for ${tpl.id}`).toBeTruthy();
    }

    const moe = getMermaidTemplateById('deepseek-aux-free-moe');
    const postTrain = getMermaidTemplateById('post-training-rlhf-dpo-grpo');
    expect(moe).toBeDefined();
    expect(moe?.title).toContain('MoE');
    expect(postTrain).toBeDefined();
    expect(postTrain?.title).toContain('GRPO');
  });

  it('provides exactly 12 unique KaTeX formula presets including #9-#12 and ALL compile cleanly with strict KaTeX', () => {
    expect(FORMULA_PRESETS).toHaveLength(12);

    const ids = new Set<string>();
    for (const preset of FORMULA_PRESETS) {
      expect(ids.has(preset.id), `duplicate formula preset id: ${preset.id}`).toBe(false);
      ids.add(preset.id);

      const html = katex.renderToString(preset.latex, {
        displayMode: true,
        throwOnError: true,
        strict: 'ignore',
        trust: false,
      });
      expect(html).toContain('katex');
    }

    const wave12Ids = [
      'rope-complex-rotation',
      'lora-rslora-scaling',
      'dpo-implicit-reward',
      'speculative-expected-steps',
    ];
    for (const id of wave12Ids) {
      expect(getFormulaPresetById(id), `missing Wave 12 formula preset: ${id}`).toBeDefined();
    }
  });

  it('equips ALL 12 formulas with Tensor Shape-annotated PyTorch code & pure Python /lab scripts that fit direct URL handoff', () => {
    const tensorShapeCommentRe = /#[^\n]*\[[^\]]+\]/;

    for (const preset of FORMULA_PRESETS) {
      expect(preset.tensorShapes.length, `${preset.id} tensorShapes`).toBeGreaterThanOrEqual(2);
      expect(preset.pytorchCode, `${preset.id} pytorchCode`).toContain('import torch');
      expect(
        tensorShapeCommentRe.test(preset.pytorchCode),
        `${preset.id} pytorchCode must include Tensor Shape comments like # [B, H, L, D]`,
      ).toBe(true);

      // Pure Python script must not rely on torch/numpy so Pyodide runs immediately
      expect(preset.labPythonCode, `${preset.id} labPythonCode`).not.toMatch(/\bimport\s+(?:torch|numpy|scipy)\b/);
      expect(preset.labPythonCode, `${preset.id} labPythonCode`).toContain('print(');
      expect(
        tensorShapeCommentRe.test(preset.labPythonCode),
        `${preset.id} labPythonCode should document tensor shapes`,
      ).toBe(true);

      const labUrl = buildFormulaLabUrl(preset);
      expect(labUrl.startsWith('/lab?')).toBe(true);
      const parsed = new URL(labUrl, 'https://blog.qianxi7988.me');
      expect(parsed.searchParams.get('lang')).toBe('python');
      const encodedCode = parsed.searchParams.get('code');
      expect(encodedCode, `${preset.id} should pass code directly in URL without sid overflow`).toBeTruthy();
      expect(decodeCodeFromUrl(encodedCode!)).toBe(preset.labPythonCode.replace(/\r\n/g, '\n').trim());
    }
  });
});

describe('Wave 12 DiagramFormulaStudio 2.0 UI: 3x4 grids, PyTorch dual-view & /lab handoff', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    host.remove();
    vi.restoreAllMocks();
  });

  it('renders symmetric 3x4 (lg:grid-cols-4) grids for 12 Mermaid templates & 12 formulas, expands PyTorch/Python dual-view, and links to /lab?lang=python&code=...', async () => {
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/studio'] },
          React.createElement(ToastProvider, null, React.createElement(DiagramFormulaStudio)),
        ),
      );
    });

    // 1. Mermaid 3x4 = 12 symmetric grid
    const mermaidGrid = host.querySelector('[data-testid="mermaid-template-grid"]') as HTMLElement;
    expect(mermaidGrid).not.toBeNull();
    expect(mermaidGrid.className).toContain('lg:grid-cols-4');
    expect(mermaidGrid.querySelectorAll('[data-template-id]').length).toBe(12);
    expect(mermaidGrid.querySelector('[data-template-id="deepseek-aux-free-moe"]')).not.toBeNull();
    expect(mermaidGrid.querySelector('[data-template-id="post-training-rlhf-dpo-grpo"]')).not.toBeNull();

    // 2. Switch to Formula mode: 3x4 = 12 symmetric grid
    const formulaTab = host.querySelector('[data-testid="studio-tab-formula"]') as HTMLButtonElement;
    await act(async () => {
      formulaTab.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    const formulaGrid = host.querySelector('[data-testid="formula-preset-grid"]') as HTMLElement;
    expect(formulaGrid).not.toBeNull();
    expect(formulaGrid.className).toContain('lg:grid-cols-4');
    expect(formulaGrid.querySelectorAll('[data-formula-id]').length).toBe(12);

    // 3. Select #9 RoPE formula preset and expand PyTorch/Python dual-view
    const ropeBtn = host.querySelector('[data-formula-id="rope-complex-rotation"]') as HTMLButtonElement;
    expect(ropeBtn).not.toBeNull();
    await act(async () => {
      ropeBtn.click();
    });

    const toggleBtn = host.querySelector('[data-testid="toggle-pytorch-compare-btn"]') as HTMLButtonElement;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn.textContent).toContain('对照 PyTorch/Python 张量实现');
    expect(host.querySelector('[data-testid="formula-pytorch-compare-panel"]')).toBeNull();

    await act(async () => {
      toggleBtn.click();
    });

    const comparePanel = host.querySelector('[data-testid="formula-pytorch-compare-panel"]') as HTMLElement;
    expect(comparePanel).not.toBeNull();

    // Default tab shows PyTorch tensor shape annotated code
    const codePreview = host.querySelector('[data-testid="formula-code-preview"]') as HTMLElement;
    expect(codePreview.textContent).toContain('def apply_rope');
    expect(codePreview.textContent).toContain('[B, H, L, D]');

    // Switch tab to pure Python (/lab runnable script)
    const pyTab = host.querySelector('[data-testid="code-tab-python"]') as HTMLButtonElement;
    await act(async () => {
      pyTab.click();
    });
    expect(codePreview.textContent).toContain('Shift-invariance diff');

    // Verify one-click /lab CTA href carries lang=python & decodable pure Python script
    const labLink = host.querySelector('[data-testid="studio-send-to-lab-btn"]') as HTMLAnchorElement;
    expect(labLink).not.toBeNull();
    expect(labLink.textContent).toContain('一键将此算法送入 /lab 沙箱运行');
    const href = labLink.getAttribute('href') || '';
    const parsedUrl = new URL(href, 'https://blog.qianxi7988.me');
    expect(parsedUrl.pathname).toBe('/lab');
    expect(parsedUrl.searchParams.get('lang')).toBe('python');
    const decoded = decodeCodeFromUrl(parsedUrl.searchParams.get('code') || '');
    expect(decoded).toContain('def rope(');

    await act(async () => {
      root.unmount();
    });
  });

  it('maintains strict React Hooks-before-early-return and zero static mermaid/katex imports', () => {
    const pageSrc = fs.readFileSync(
      path.join(FRONTEND_ROOT, 'pages/DiagramFormulaStudio.tsx'),
      'utf-8',
    );
    expect(pageSrc).not.toMatch(/^import\s+.*from\s+['"]mermaid['"]/m);
    expect(pageSrc).not.toMatch(/^import\s+.*from\s+['"]katex(?:\/[^'"]*)?['"]/m);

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
