import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import PreRenderedArticle from '../components/PreRenderedArticle';
import MarkdownContent from '../components/MarkdownContent';
import {
  CODE_FOLD_LINE_THRESHOLD,
  CODE_FOLD_MAX_HEIGHT_CLASS,
  compareParsedCells,
  countCodeLines,
  escapeCsvCell,
  parseTableCellValue,
  serializeTableToCsv,
  shouldFoldCodeBlock,
} from '../utils/tableEnhancer';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeLines(count: number, prefix = 'const x'): string {
  return Array.from({ length: count }, (_, i) => `${prefix}_${i + 1} = ${i + 1};`).join('\n');
}

describe('tableEnhancer parsing & CSV helpers', () => {
  it('parses numbers, percentages, multipliers, latency/memory/param units, empty cells, and keeps dates as text', () => {
    expect(parseTableCellValue('1,234.5')).toEqual({ kind: 'number', num: 1234.5, text: '1,234.5' });
    expect(parseTableCellValue('-3.2%')).toEqual({ kind: 'number', num: -3.2, text: '-3.2%' });
    expect(parseTableCellValue('89.4%')).toEqual({ kind: 'number', num: 89.4, text: '89.4%' });
    expect(parseTableCellValue('2.5x')).toEqual({ kind: 'number', num: 2.5, text: '2.5x' });
    expect(parseTableCellValue('1.8×')).toEqual({ kind: 'number', num: 1.8, text: '1.8×' });

    // Time normalization to ms
    expect(parseTableCellValue('32.6ms').num).toBeLessThan(parseTableCellValue('1.2s').num);
    expect(parseTableCellValue('450us').num).toBeLessThan(parseTableCellValue('1ms').num);

    // Memory byteMode normalization
    expect(parseTableCellValue('512B', { byteMode: true }).num).toBeLessThan(
      parseTableCellValue('1KB', { byteMode: true }).num,
    );
    expect(parseTableCellValue('800MB', { byteMode: true }).num).toBeLessThan(
      parseTableCellValue('1.5GB', { byteMode: true }).num,
    );

    // Model parameter scale suffixes
    expect(parseTableCellValue('500M').num).toBeLessThan(parseTableCellValue('7B').num);
    expect(parseTableCellValue('7B').num).toBeLessThan(parseTableCellValue('70B').num);

    // Dates stay text, not misparsed as year integer
    expect(parseTableCellValue('2026-12-19').kind).toBe('text');
    expect(parseTableCellValue('Llama-3.1-70B').kind).toBe('text');

    // Empty / missing cells always sort to bottom in both directions
    const emptyVal = parseTableCellValue('—');
    const naVal = parseTableCellValue('N/A');
    const numVal = parseTableCellValue('42%');
    expect(emptyVal.kind).toBe('empty');
    expect(naVal.kind).toBe('empty');
    expect(compareParsedCells(emptyVal, numVal, 'asc')).toBeGreaterThan(0);
    expect(compareParsedCells(emptyVal, numVal, 'desc')).toBeGreaterThan(0);
    expect(compareParsedCells(numVal, emptyVal, 'asc')).toBeLessThan(0);
  });

  it('escapes RFC 4180 CSV cells and strips sort indicator arrows cleanly', () => {
    expect(escapeCsvCell('Muon (v2)')).toBe('Muon (v2)');
    expect(escapeCsvCell('a, b')).toBe('"a, b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');

    const table = document.createElement('table');
    table.innerHTML = `
      <thead><tr><th>模型<span data-sort-indicator="1">↑</span></th><th>备注</th></tr></thead>
      <tbody>
        <tr><td>A, Fast</td><td>89.4%</td></tr>
        <tr><td>B "Pro"</td><td>91.2%</td></tr>
      </tbody>
    `;
    expect(serializeTableToCsv(table)).toBe('模型,备注\n"A, Fast",89.4%\n"B ""Pro""",91.2%');
  });

  it('counts code lines accurately and applies > 36 threshold strictly', () => {
    expect(CODE_FOLD_LINE_THRESHOLD).toBe(36);
    expect(countCodeLines('')).toBe(0);
    expect(countCodeLines('a\nb\n')).toBe(2);
    expect(shouldFoldCodeBlock(makeLines(36))).toBe(false);
    expect(shouldFoldCodeBlock(makeLines(37))).toBe(true);
  });
});

describe('PreRenderedArticle table sorting, CSV copy & long code folding', () => {
  let host: HTMLDivElement;
  let root: Root;
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('sorts experiment table columns asc -> desc -> original with %, ms, x, B/KB/MB and copies CSV cleanly', async () => {
    const html = `
      <div class="table-wrapper">
        <table>
          <thead>
            <tr>
              <th>模型</th>
              <th>准确率</th>
              <th>延迟</th>
              <th>显存</th>
              <th>加速比</th>
            </tr>
          </thead>
          <tbody>
            <tr><td>Baseline</td><td>72.1%</td><td>1.2s</td><td>2MB</td><td>1.0x</td></tr>
            <tr><td>Muon-Fast</td><td>89.4%</td><td>32.6ms</td><td>512KB</td><td>2.4x</td></tr>
            <tr><td>Draft</td><td>—</td><td>450us</td><td>512B</td><td>1.5×</td></tr>
            <tr><td>Pro</td><td>91.0%</td><td>180ms</td><td>1.5GB</td><td>1.8x</td></tr>
          </tbody>
        </table>
      </div>
    `;

    await act(async () => {
      root.render(React.createElement(PreRenderedArticle, { html }));
    });

    const table = host.querySelector('table') as HTMLTableElement;
    const ths = Array.from(table.querySelectorAll('thead th')) as HTMLTableCellElement[];
    const getFirstColOrder = () =>
      Array.from(table.querySelectorAll('tbody tr')).map((r) => r.children[0].textContent);

    expect(getFirstColOrder()).toEqual(['Baseline', 'Muon-Fast', 'Draft', 'Pro']);
    expect(host.querySelector('[data-table-toolbar="1"]')).not.toBeNull();

    // Accuracy (%): asc -> empty at bottom; desc -> Pro(91), Muon-Fast(89.4), Baseline(72.1), Draft(—)
    await act(async () => ths[1].click());
    expect(ths[1].getAttribute('aria-sort')).toBe('ascending');
    expect(getFirstColOrder()).toEqual(['Baseline', 'Muon-Fast', 'Pro', 'Draft']);

    await act(async () => ths[1].click());
    expect(ths[1].getAttribute('aria-sort')).toBe('descending');
    expect(getFirstColOrder()).toEqual(['Pro', 'Muon-Fast', 'Baseline', 'Draft']);

    // Third click restores original order
    await act(async () => ths[1].click());
    expect(ths[1].getAttribute('aria-sort')).toBe('none');
    expect(getFirstColOrder()).toEqual(['Baseline', 'Muon-Fast', 'Draft', 'Pro']);

    // Latency (us / ms / s): asc -> Draft(450us), Muon-Fast(32.6ms), Pro(180ms), Baseline(1.2s)
    await act(async () => ths[2].click());
    expect(getFirstColOrder()).toEqual(['Draft', 'Muon-Fast', 'Pro', 'Baseline']);

    // Memory (B / KB / MB / GB byteMode): asc -> Draft(512B), Muon-Fast(512KB), Baseline(2MB), Pro(1.5GB)
    await act(async () => ths[3].click());
    expect(getFirstColOrder()).toEqual(['Draft', 'Muon-Fast', 'Baseline', 'Pro']);

    // Copy CSV button ignores injected sort indicator glyphs
    const csvBtn = host.querySelector<HTMLButtonElement>('[data-csv-copy="1"]')!;
    expect(csvBtn.textContent).toContain('复制 CSV');
    await act(async () => {
      csvBtn.click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    const copiedCsv = writeText.mock.calls[0][0] as string;
    expect(copiedCsv.startsWith('模型,准确率,延迟,显存,加速比\n')).toBe(true);
    expect(copiedCsv).not.toContain('↑');
    expect(copiedCsv).not.toContain('↓');
    expect(copiedCsv).not.toContain('↕');
    expect(csvBtn.textContent).toContain('已复制 CSV');
  });

  it('folds code blocks > 36 lines, preserves full code for copy/lab/print, and toggles smoothly', async () => {
    const shortCode = makeLines(10, 'short_var');
    const longCode = makeLines(42, 'long_var');
    const html = `
      <div class="code-block-wrapper">
        <div><button type="button" class="code-copy-btn" data-code-copy="1">复制</button></div>
        <pre><code class="language-python">${shortCode}</code></pre>
      </div>
      <div class="code-block-wrapper">
        <div><button type="button" class="code-copy-btn" data-code-copy="1">复制</button></div>
        <pre><code class="language-python">${longCode}</code></pre>
      </div>
    `;

    await act(async () => {
      root.render(
        React.createElement(MemoryRouter, null, React.createElement(PreRenderedArticle, { html })),
      );
    });

    // Both runnable blocks preserve 🧪 实验 button
    expect(host.querySelectorAll('[data-code-lab="1"]')).toHaveLength(2);

    // Only the 42-line block gets a fold toggle
    const toggles = host.querySelectorAll<HTMLButtonElement>('[data-code-fold-toggle="1"]');
    expect(toggles).toHaveLength(1);
    expect(toggles[0].textContent).toBe('展开全部 42 行代码 ▾');
    expect(toggles[0].getAttribute('aria-expanded')).toBe('false');

    const longPre = host.querySelectorAll('pre')[1];
    expect(longPre.classList.contains(CODE_FOLD_MAX_HEIGHT_CLASS)).toBe(true);
    expect(longPre.className).toContain('print:!max-h-none');

    // Copy still retrieves ALL 42 lines while collapsed
    const copyBtns = host.querySelectorAll<HTMLButtonElement>('[data-code-copy="1"]');
    await act(async () => {
      copyBtns[1].click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(longCode);

    // Expand -> collapses cleanly back
    await act(async () => toggles[0].click());
    expect(toggles[0].getAttribute('aria-expanded')).toBe('true');
    expect(toggles[0].textContent).toBe('收起代码 ▴');
    expect(longPre.classList.contains(CODE_FOLD_MAX_HEIGHT_CLASS)).toBe(false);

    await act(async () => toggles[0].click());
    expect(toggles[0].getAttribute('aria-expanded')).toBe('false');
    expect(toggles[0].textContent).toBe('展开全部 42 行代码 ▾');
    expect(longPre.classList.contains(CODE_FOLD_MAX_HEIGHT_CLASS)).toBe(true);
  });
});

describe('MarkdownContent enhancement & chat/compact isolation', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('enhances GFM table and folds long python + bash blocks in article mode, skipping chat/compact', async () => {
    const md = [
      '| 方法 | 得分 | 延迟 |',
      '| --- | --- | --- |',
      '| A | 81.2% | 22ms |',
      '| B | 92.5% | 15ms |',
      '',
      '```python',
      makeLines(40, 'py_line'),
      '```',
      '',
      '```bash',
      makeLines(39, 'echo line'),
      '```',
    ].join('\n');

    await act(async () => {
      root.render(React.createElement(MemoryRouter, null, React.createElement(MarkdownContent, null, md)));
    });

    expect(host.querySelector('[data-csv-copy="1"]')).not.toBeNull();
    expect(host.querySelector('thead th')?.getAttribute('aria-sort')).toBe('none');
    expect(host.querySelector('[data-code-lab="1"]')).not.toBeNull();

    const toggles = host.querySelectorAll<HTMLButtonElement>('[data-code-fold-toggle="1"]');
    expect(toggles).toHaveLength(2);
    expect(toggles[0].textContent).toBe('展开全部 40 行代码 ▾');
    expect(toggles[1].textContent).toBe('展开全部 39 行代码 ▾');

    // Expand React-managed python block
    await act(async () => toggles[0].click());
    expect(toggles[0].textContent).toBe('收起代码 ▴');

    // Chat variant stays lightweight (no CSV toolbar / fold bar)
    await act(async () => {
      root.render(
        React.createElement(MemoryRouter, null, React.createElement(MarkdownContent, { variant: 'chat', children: md })),
      );
    });
    expect(host.querySelector('[data-csv-copy="1"]')).toBeNull();
    expect(host.querySelector('[data-code-fold-toggle="1"]')).toBeNull();
  });
});

describe('ArticleDetail 1440px FloatingActions clearance (#84)', () => {
  it('reserves right gutter clearance between 1280px and 1679px and drops padding at >=1680px', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/ArticleDetail.tsx'), 'utf-8');
    expect(src).toContain('data-article-sidebar-rail="true"');
    expect(src).toContain('xl:pr-16 min-[1680px]:pr-0');
    expect(src).toContain('w-56 2xl:w-60 flex-shrink-0 pt-8 ml-4 2xl:ml-6');
    // Existing detail actions must stay intact
    expect(src).toContain('devlog:open-share-poster');
    expect(src).toContain('devlog:open-offline-vault');
    expect(src).toContain('devlog:open-citation');
    expect(src).toContain('<ConceptGlossaryPopover');
  });
});
