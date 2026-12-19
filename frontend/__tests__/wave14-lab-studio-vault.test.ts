import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../components/Toast';
import CodeLab from '../pages/CodeLab';
import DiagramFormulaStudio from '../pages/DiagramFormulaStudio';
import {
  LAB_SNIPPETS_STORAGE_KEY,
  MAX_IMPORT_JSON_CHARS,
  MAX_SHARE_ENCODED_LEN,
  SHARE_PAYLOAD_PREFIX,
  STUDIO_BLUEPRINTS_STORAGE_KEY,
  VAULT_MAX_ITEMS,
  buildLabShareLink,
  buildStudioShareLink,
  clearLabSnippets,
  clearStudioBlueprints,
  decodeSharePayload,
  deleteLabSnippet,
  deleteStudioBlueprint,
  encodeSharePayload,
  exportVaultBundle,
  importVaultBundle,
  loadLabSnippets,
  loadStudioBlueprints,
  saveLabSnippet,
  saveStudioBlueprint,
  serializeVaultBundle,
  touchLabSnippet,
  touchStudioBlueprint,
} from '../utils/personalSnippets';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Wave 14 personalSnippets: dual-namespace LRU (cap 50) & corrupted JSON resilience', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('enforces LRU cap of 50 for devlog:lab-snippets:v1 and promotes touched entries', () => {
    const baseTs = 1_700_000_000_000;
    for (let i = 1; i <= 55; i += 1) {
      saveLabSnippet(
        {
          id: `lab-item-${i}`,
          title: `实验脚本 #${i}`,
          lang: i % 2 === 0 ? 'python' : 'javascript',
          code: `print("step ${i}")`,
          tags: ['Wave14', i % 2 === 0 ? 'Python' : 'JS'],
        },
        localStorage,
        baseTs + i * 1000,
      );
    }

    const items = loadLabSnippets(localStorage);
    expect(items).toHaveLength(VAULT_MAX_ITEMS);
    expect(items[0].id).toBe('lab-item-55');
    // 最旧的 1..5 必须被 LRU 淘汰
    expect(items.some((it) => it.id === 'lab-item-1')).toBe(false);
    expect(items.some((it) => it.id === 'lab-item-5')).toBe(false);
    expect(items.some((it) => it.id === 'lab-item-6')).toBe(true);

    // 触碰第 6 条后提升至队首，再插入 56 时第 7 条被淘汰、第 6 条保留
    const touched = touchLabSnippet('lab-item-6', localStorage, baseTs + 90_000);
    expect(touched[0].id).toBe('lab-item-6');

    saveLabSnippet(
      { id: 'lab-item-56', title: '实验脚本 #56', lang: 'python', code: 'print(56)' },
      localStorage,
      baseTs + 95_000,
    );
    const afterInsert = loadLabSnippets(localStorage);
    expect(afterInsert).toHaveLength(50);
    expect(afterInsert.some((it) => it.id === 'lab-item-6')).toBe(true);
    expect(afterInsert.some((it) => it.id === 'lab-item-7')).toBe(false);
  });

  it('enforces LRU cap of 50 for devlog:studio-blueprints:v1 and supports touch/delete/clear', () => {
    const baseTs = 1_700_100_000_000;
    for (let i = 1; i <= 52; i += 1) {
      saveStudioBlueprint(
        {
          id: `bp-${i}`,
          title: `蓝图 #${i}`,
          mode: i % 2 === 0 ? 'formula' : 'mermaid',
          mermaidCode: `flowchart LR\n  A["节点 ${i}"] --> B["输出"]`,
          formulaCode: `\\mathcal{L}_{${i}} = \\sum_{t=1}^T r_t`,
          pytorchCode: `import torch\n# [B, D]\nx = torch.randn(2, ${i})`,
        },
        localStorage,
        baseTs + i * 1000,
      );
    }

    let list = loadStudioBlueprints(localStorage);
    expect(list).toHaveLength(50);
    expect(list[0].id).toBe('bp-52');
    expect(list.some((it) => it.id === 'bp-1')).toBe(false);
    expect(list.some((it) => it.id === 'bp-2')).toBe(false);
    expect(list.some((it) => it.id === 'bp-3')).toBe(true);

    list = touchStudioBlueprint('bp-3', localStorage, baseTs + 80_000);
    expect(list[0].id).toBe('bp-3');

    list = deleteStudioBlueprint('bp-3', localStorage);
    expect(list).toHaveLength(49);
    expect(list.some((it) => it.id === 'bp-3')).toBe(false);

    expect(clearStudioBlueprints(localStorage)).toEqual([]);
    expect(loadStudioBlueprints(localStorage)).toEqual([]);
  });

  it('safely falls back to [] on corrupted JSON, wrong shapes, and filters invalid items', () => {
    localStorage.setItem(LAB_SNIPPETS_STORAGE_KEY, '{broken-json!!!');
    localStorage.setItem(STUDIO_BLUEPRINTS_STORAGE_KEY, 'not-even-json');
    expect(loadLabSnippets(localStorage)).toEqual([]);
    expect(loadStudioBlueprints(localStorage)).toEqual([]);

    localStorage.setItem(LAB_SNIPPETS_STORAGE_KEY, JSON.stringify({ not: 'an-array' }));
    localStorage.setItem(STUDIO_BLUEPRINTS_STORAGE_KEY, JSON.stringify(12345));
    expect(loadLabSnippets(localStorage)).toEqual([]);
    expect(loadStudioBlueprints(localStorage)).toEqual([]);

    // 混合有效项与非法项，仅保留合法记录
    localStorage.setItem(
      LAB_SNIPPETS_STORAGE_KEY,
      JSON.stringify([
        null,
        { id: 'bad-lang', lang: 'rust', code: 'fn main() {}' },
        { id: 'empty-code', lang: 'python', code: '   ' },
        { id: 'good-1', title: '有效脚本', lang: 'python', code: 'print("ok")', updatedAt: 1000 },
      ]),
    );
    const cleaned = loadLabSnippets(localStorage);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].id).toBe('good-1');
    expect(clearLabSnippets(localStorage)).toEqual([]);
  });
});

describe('Wave 14 personalSnippets: URL-safe Base64 share codec & security guards', () => {
  it('round-trips UTF-8 Chinese + LaTeX + PyTorch/Python code safely without + / =', () => {
    const labPayload = {
      kind: 'lab' as const,
      title: '中文注释 · GRPO 优势归一化 🧪',
      lang: 'python' as const,
      code: '# 组内相对优势 A_i = (r_i - μ) / σ\nrewards = [1.0, 0.2, 0.8]\nprint("均值:", sum(rewards)/len(rewards))',
      tags: ['GRPO', '强化学习'],
      note: '免后端同侪复现测试',
    };

    const encodedLab = encodeSharePayload(labPayload);
    expect(encodedLab).not.toBeNull();
    expect(encodedLab!.startsWith(SHARE_PAYLOAD_PREFIX)).toBe(true);
    const bodyLab = encodedLab!.slice(SHARE_PAYLOAD_PREFIX.length);
    expect(bodyLab).not.toMatch(/[+/=]/);

    const decodedLab = decodeSharePayload(encodedLab);
    expect(decodedLab).toEqual(labPayload);

    const studioPayload = {
      kind: 'studio' as const,
      title: 'MLA 压缩架构 + Softmax 公式 📐',
      mode: 'formula' as const,
      mermaidCode: 'flowchart LR\n  A["隐藏状态 h_t (d=4096)"] --> B["潜向量 c_KV (压缩 93%)"]',
      formulaCode: '\\mathrm{Attention}(Q,K,V) = \\mathrm{softmax}\\left(\\frac{QK^\\top}{\\sqrt{d_k}}\\right)V',
      pytorchCode: 'import torch\n# [B, H, L, D]\nscores = (q @ k.transpose(-2, -1)) * (d ** -0.5)',
    };

    const encodedStudio = encodeSharePayload(studioPayload);
    expect(encodedStudio).not.toBeNull();
    expect(decodeSharePayload(encodedStudio)).toEqual(studioPayload);

    const labLink = buildLabShareLink('https://blog.qianxi7988.me/', {
      lang: labPayload.lang,
      code: labPayload.code,
      title: labPayload.title,
      tags: labPayload.tags,
    });
    expect(labLink).not.toBeNull();
    expect(labLink!.url.startsWith('https://blog.qianxi7988.me/lab?share=')).toBe(true);

    const studioLink = buildStudioShareLink('https://blog.qianxi7988.me/', {
      mode: studioPayload.mode,
      title: studioPayload.title,
      mermaidCode: studioPayload.mermaidCode,
      formulaCode: studioPayload.formulaCode,
      pytorchCode: studioPayload.pytorchCode,
    });
    expect(studioLink).not.toBeNull();
    expect(studioLink!.url.startsWith('https://blog.qianxi7988.me/studio?share=')).toBe(true);
  });

  it('rejects oversized, malformed, wrong-kind payloads and strips non-whitelisted / proto-pollution keys', () => {
    // 1. 超大编码串前置拒绝
    const huge = `${SHARE_PAYLOAD_PREFIX}${'A'.repeat(MAX_SHARE_ENCODED_LEN + 20)}`;
    expect(decodeSharePayload(huge)).toBeNull();

    // 2. 超大源载荷在编码侧被截断/拒绝
    const hugeEncode = encodeSharePayload({
      kind: 'lab',
      lang: 'python',
      code: '中'.repeat(6000), // 18000 UTF-8 bytes > MAX_SHARE_JSON_BYTES
    });
    expect(hugeEncode).toBeNull();

    // 3. 畸形字符与非法 Base64
    expect(decodeSharePayload('')).toBeNull();
    expect(decodeSharePayload('v1.%%%not-base64%%%')).toBeNull();
    expect(decodeSharePayload('v1.abc')).toBeNull();

    // 4. 字段白名单与原型污染防御
    const maliciousJson = JSON.stringify({
      v: 1,
      kind: 'lab',
      lang: 'javascript',
      code: 'console.log(42);',
      title: '合法标题',
      evilScript: '<script>alert(1)</script>',
      isAdmin: true,
      __proto__: { polluted: true },
    });
    const b64u = Buffer.from(maliciousJson, 'utf-8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const decoded = decodeSharePayload(`${SHARE_PAYLOAD_PREFIX}${b64u}`);
    expect(decoded).not.toBeNull();
    expect(decoded).toEqual({
      kind: 'lab',
      lang: 'javascript',
      code: 'console.log(42);',
      title: '合法标题',
    });
    expect('evilScript' in (decoded as unknown as Record<string, unknown>)).toBe(false);
    expect('isAdmin' in (decoded as unknown as Record<string, unknown>)).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    // 5. 非法 kind 拒绝
    const badKind = Buffer.from(JSON.stringify({ v: 1, kind: 'shell', code: 'rm -rf /' }), 'utf-8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(decodeSharePayload(`${SHARE_PAYLOAD_PREFIX}${badKind}`)).toBeNull();
  });
});

describe('Wave 14 personalSnippets: combined JSON export & import merge', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('exports both namespaces and merges imported JSON with deduplication & newer-timestamp wins', () => {
    saveLabSnippet(
      { id: 'lab-shared', title: '旧版标题', lang: 'python', code: 'print("old")' },
      localStorage,
      10_000,
    );
    saveStudioBlueprint(
      {
        id: 'bp-local',
        title: '本地蓝图',
        mode: 'mermaid',
        mermaidCode: 'flowchart LR\n  A --> B',
        formulaCode: 'x^2',
      },
      localStorage,
      10_000,
    );

    const bundle = exportVaultBundle(localStorage);
    expect(bundle.version).toBe(1);
    expect(bundle.source).toBe('devlog-lab-studio-vault');
    expect(bundle.labSnippets).toHaveLength(1);
    expect(bundle.studioBlueprints).toHaveLength(1);

    const incomingJson = JSON.stringify({
      version: 1,
      source: 'devlog-lab-studio-vault',
      exportedAt: new Date().toISOString(),
      labSnippets: [
        { id: 'lab-shared', title: '新版标题', lang: 'python', code: 'print("new")', updatedAt: 20_000, createdAt: 10_000 },
        { id: 'lab-remote', title: '远端实验', lang: 'javascript', code: 'console.log("remote")', updatedAt: 15_000, createdAt: 15_000 },
      ],
      studioBlueprints: [
        {
          id: 'bp-remote',
          title: '远端公式蓝图',
          mode: 'formula',
          mermaidCode: 'flowchart TD\n  X --> Y',
          formulaCode: 'E = mc^2',
          pytorchCode: 'import torch\n# [B]\ne = m * c**2',
          updatedAt: 25_000,
          createdAt: 25_000,
        },
      ],
    });

    const merged = importVaultBundle(incomingJson, localStorage);
    expect(merged.ok).toBe(true);
    expect(merged.importedLab).toBe(2);
    expect(merged.importedStudio).toBe(1);
    expect(merged.labSnippets).toHaveLength(2);
    expect(merged.labSnippets.find((it) => it.id === 'lab-shared')?.title).toBe('新版标题');
    expect(merged.studioBlueprints).toHaveLength(2);
    expect(merged.studioBlueprints[0].id).toBe('bp-remote');

    // 验证导出序列化可再次导入
    const serialized = serializeVaultBundle(localStorage);
    expect(JSON.parse(serialized).labSnippets).toHaveLength(2);

    // 非法与超大 JSON 防御
    expect(importVaultBundle('{bad', localStorage).ok).toBe(false);
    expect(importVaultBundle('{"unrelated":true}', localStorage).ok).toBe(false);
    expect(importVaultBundle('x'.repeat(MAX_IMPORT_JSON_CHARS + 10), localStorage).ok).toBe(false);
  });
});

describe('Wave 14 DOM Interaction: CodeLab & DiagramFormulaStudio vault + ?share= hydration', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    localStorage.clear();
    host = document.createElement('div');
    document.body.appendChild(host);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  afterEach(() => {
    host.remove();
    vi.restoreAllMocks();
  });

  it('CodeLab: saves custom script to vault, reloads it after edit, deletes it, and hydrates /lab?share=...', async () => {
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/lab?preset=playground'] },
          React.createElement(ToastProvider, null, React.createElement(CodeLab)),
        ),
      );
    });

    // 1. 打开「💾 我的实验夹 (0)」
    const toggleBtn = host.querySelector('[data-testid="lab-vault-toggle-btn"]') as HTMLButtonElement;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn.textContent).toContain('我的实验夹 (0)');

    await act(async () => {
      toggleBtn.click();
    });
    expect(host.querySelector('[data-testid="lab-vault-panel"]')).not.toBeNull();

    // 2. 编辑代码并存入实验夹
    const editor = host.querySelector('textarea[aria-label="代码编辑器"]') as HTMLTextAreaElement;
    expect(editor).not.toBeNull();
    const customCode = 'const greeting = "Wave14 Vault";\nconsole.log(greeting);';
    await act(async () => {
      setInputValue(editor, customCode);
    });

    const titleInput = host.querySelector('[data-testid="lab-vault-title-input"]') as HTMLInputElement;
    const tagsInput = host.querySelector('[data-testid="lab-vault-tags-input"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(titleInput, '我的测试脚本');
      setInputValue(tagsInput, 'Wave14, 测试');
    });

    const saveBtn = host.querySelector('[data-testid="lab-vault-save-btn"]') as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    expect(toggleBtn.textContent).toContain('我的实验夹 (1)');
    expect(host.querySelectorAll('[data-testid="lab-vault-item"]').length).toBe(1);
    expect(loadLabSnippets(localStorage)[0].code).toBe(customCode);

    // 3. 修改编辑器为其他内容，点击「载入」验证秒级回填
    await act(async () => {
      setInputValue(editor, 'console.log("temporary edit");');
    });
    expect(editor.value).toBe('console.log("temporary edit");');

    const loadBtn = host.querySelector('[data-testid="lab-vault-load-btn"]') as HTMLButtonElement;
    await act(async () => {
      loadBtn.click();
    });
    expect(editor.value).toBe(customCode);

    // 4. 复制复现直链并验证 URL 可反解
    const shareBtn = host.querySelector('[data-testid="lab-copy-share-link-btn"]') as HTMLButtonElement;
    await act(async () => {
      shareBtn.click();
    });
    const writeTextMock = navigator.clipboard.writeText as ReturnType<typeof vi.fn>;
    expect(writeTextMock).toHaveBeenCalled();
    const copiedUrl = String(writeTextMock.mock.calls[writeTextMock.mock.calls.length - 1][0]);
    expect(copiedUrl).toContain('/lab?share=');
    const shareParam = new URL(copiedUrl).searchParams.get('share');
    expect(decodeSharePayload(shareParam)).toMatchObject({
      kind: 'lab',
      code: customCode,
    });

    // 5. 删除该条目
    const deleteBtn = host.querySelector('[data-testid="lab-vault-delete-btn"]') as HTMLButtonElement;
    await act(async () => {
      deleteBtn.click();
    });
    expect(toggleBtn.textContent).toContain('我的实验夹 (0)');
    expect(loadLabSnippets(localStorage)).toHaveLength(0);

    await act(async () => {
      root.unmount();
    });

    // 6. 打开 /lab?share=... 自动解码回填并弹出 Toast
    const directShare = encodeSharePayload({
      kind: 'lab',
      title: '同侪共享 Python 算法',
      lang: 'python',
      code: 'def fib(n):\n    return n if n < 2 else fib(n-1) + fib(n-2)\nprint(fib(8))',
      tags: ['Python', '递归'],
    })!;

    const root2 = createRoot(host);
    await act(async () => {
      root2.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [`/lab?share=${encodeURIComponent(directShare)}`] },
          React.createElement(ToastProvider, null, React.createElement(CodeLab)),
        ),
      );
    });

    const hydratedEditor = host.querySelector('textarea[aria-label="代码编辑器"]') as HTMLTextAreaElement;
    expect(hydratedEditor).not.toBeNull();
    expect(hydratedEditor.value).toContain('def fib(n):');
    expect(host.textContent).toContain('sandbox.py');
    expect(host.textContent).toContain('已从复现直链自动回填实验「同侪共享 Python 算法」');

    await act(async () => {
      root2.unmount();
    });
  });

  it('DiagramFormulaStudio: saves Mermaid+KaTeX+PyTorch draft, reloads & deletes it, and hydrates /studio?share=...', async () => {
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

    // 1. 打开「🗂️ 我的草稿夹 (0)」
    const toggleBtn = host.querySelector('[data-testid="studio-vault-toggle-btn"]') as HTMLButtonElement;
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn.textContent).toContain('我的草稿夹 (0)');

    await act(async () => {
      toggleBtn.click();
    });
    expect(host.querySelector('[data-testid="studio-vault-panel"]')).not.toBeNull();

    // 2. 编辑 Mermaid 源码并存入草稿夹
    const mermaidEditor = host.querySelector('[data-testid="mermaid-code-editor"]') as HTMLTextAreaElement;
    expect(mermaidEditor).not.toBeNull();
    const customMermaid = 'flowchart LR\n  IN["自定义输入"] --> OUT["Wave14 草稿输出"]';
    await act(async () => {
      setInputValue(mermaidEditor, customMermaid);
    });

    const titleInput = host.querySelector('[data-testid="studio-vault-title-input"]') as HTMLInputElement;
    await act(async () => {
      setInputValue(titleInput, '我的自定义架构蓝图');
    });

    const saveBtn = host.querySelector('[data-testid="studio-vault-save-btn"]') as HTMLButtonElement;
    await act(async () => {
      saveBtn.click();
    });

    expect(toggleBtn.textContent).toContain('我的草稿夹 (1)');
    expect(loadStudioBlueprints(localStorage)[0].mermaidCode).toBe(customMermaid);

    // 3. 篡改编辑器后点击「载入」验证恢复
    await act(async () => {
      setInputValue(mermaidEditor, 'flowchart TD\n  TEMP --> DISCARD');
    });
    expect(mermaidEditor.value).toContain('TEMP');

    const loadBtn = host.querySelector('[data-testid="studio-vault-load-btn"]') as HTMLButtonElement;
    await act(async () => {
      loadBtn.click();
    });
    expect(mermaidEditor.value).toBe(customMermaid);

    // 4. 点击「🔗 复制蓝图直链」生成 /studio?share=...
    const shareBtn = host.querySelector('[data-testid="studio-share-btn"]') as HTMLButtonElement;
    expect(shareBtn.textContent).toContain('复制蓝图直链');
    await act(async () => {
      shareBtn.click();
    });
    const writeTextMock = navigator.clipboard.writeText as ReturnType<typeof vi.fn>;
    const copiedUrl = String(writeTextMock.mock.calls[writeTextMock.mock.calls.length - 1][0]);
    expect(copiedUrl).toContain('/studio?share=');
    const shareParam = new URL(copiedUrl).searchParams.get('share');
    expect(decodeSharePayload(shareParam)).toMatchObject({
      kind: 'studio',
      mode: 'mermaid',
      mermaidCode: customMermaid,
    });

    // 5. 删除草稿
    const deleteBtn = host.querySelector('[data-testid="studio-vault-delete-btn"]') as HTMLButtonElement;
    await act(async () => {
      deleteBtn.click();
    });
    expect(toggleBtn.textContent).toContain('我的草稿夹 (0)');

    await act(async () => {
      root.unmount();
    });

    // 6. 打开 /studio?share=... 自动回填公式模式 + 自定义 PyTorch 对照代码 + Toast
    const studioShare = encodeSharePayload({
      kind: 'studio',
      title: '同侪共享 KL 散度蓝图',
      mode: 'formula',
      mermaidCode: 'flowchart LR\n  P["策略分布"] --> KL["D_KL"]',
      formulaCode: 'D_{\\mathrm{KL}}(p \\| q) = \\sum_x p(x) \\log \\frac{p(x)}{q(x)}',
      pytorchCode: 'import torch\n# [B, V]\nkl = (p * (p.log() - q.log())).sum(dim=-1)',
    })!;

    const root2 = createRoot(host);
    await act(async () => {
      root2.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [`/studio?share=${encodeURIComponent(studioShare)}`] },
          React.createElement(ToastProvider, null, React.createElement(DiagramFormulaStudio)),
        ),
      );
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60));
    });

    const formulaEditor = host.querySelector('[data-testid="formula-code-editor"]') as HTMLTextAreaElement;
    expect(formulaEditor).not.toBeNull();
    expect(formulaEditor.value).toContain('D_{\\mathrm{KL}}');
    expect(host.textContent).toContain('已从蓝图直链自动回填「同侪共享 KL 散度蓝图」');

    // 展开 PyTorch 对照面板验证自定义 pytorchCode 回填
    const toggleCompare = host.querySelector('[data-testid="toggle-pytorch-compare-btn"]') as HTMLButtonElement;
    await act(async () => {
      toggleCompare.click();
    });
    const codePreview = host.querySelector('[data-testid="formula-code-preview"]') as HTMLElement;
    expect(codePreview.textContent).toContain('p.log() - q.log()');

    await act(async () => {
      root2.unmount();
    });
  });

  it('enforces zero native alert(), zero static mermaid/katex imports, and React Hooks-before-early-return guard', () => {
    const files = [
      'utils/personalSnippets.ts',
      'pages/CodeLab.tsx',
      'pages/DiagramFormulaStudio.tsx',
    ];
    for (const rel of files) {
      const src = fs.readFileSync(path.join(FRONTEND_ROOT, rel), 'utf-8');
      expect(src, `${rel} must never call native alert()`).not.toMatch(/\b(?:window\.)?alert\s*\(/);
      expect(src, `${rel} must not statically import mermaid`).not.toMatch(/^import\s+.*from\s+['"]mermaid['"]/m);
      expect(src, `${rel} must not statically import katex`).not.toMatch(/^import\s+.*from\s+['"]katex(?:\/[^'"]*)?['"]/m);
    }

    // 核查 CodeLab 与 DiagramFormulaStudio 主组件均严格满足 React #310 Hooks 顶层调用铁律
    const hookTargets: Array<{ file: string; decl: RegExp }> = [
      { file: 'pages/CodeLab.tsx', decl: /^const\s+CodeLab\s*:\s*React\.FC/ },
      { file: 'pages/DiagramFormulaStudio.tsx', decl: /^const\s+DiagramFormulaStudio\s*:\s*React\.FC/ },
    ];
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|PageMeta|SearchParams|Toast)\s*(?:<[^>]*>)?\s*\(/;

    for (const target of hookTargets) {
      const lines = fs.readFileSync(path.join(FRONTEND_ROOT, target.file), 'utf-8').split(/\r?\n/);
      const compStart = lines.findIndex((line) => target.decl.test(line));
      expect(compStart, `missing component in ${target.file}`).toBeGreaterThanOrEqual(0);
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
          throw new Error(`React #310 violation in ${target.file}:${i + 1}: ${line.trim()}`);
        }
      }
    }
  });
});
