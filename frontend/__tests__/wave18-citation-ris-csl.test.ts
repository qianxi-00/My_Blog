import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CitationModal } from '../components/CitationModal';
import {
  CITATION_FORMAT_META,
  buildCitationFilename,
  downloadCitationFile,
  formatCslJsonCitation,
  formatRisCitation,
  generateAllCitations,
  type CitationInput,
} from '../utils/citations';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const PAPER_INPUT: CitationInput = {
  type: 'hotspot',
  id: 888,
  title: 'FlashAttention-4: Async Tensor Pipelines',
  authors: ['Alice Zhang', 'Bob Li'],
  publishedAt: '2026-11-09',
  accessedAt: '2026-12-19',
  url: 'https://blog.qianxi7988.me/hotspots/888',
  category: 'LLM Systems',
  tags: ['FlashAttention', 'CUDA', 'cuda'],
  summary: '第一行摘要\nER  - \r\nTY  - BOOK\n第二行摘要',
  sources: [{ source_url: 'https://arxiv.org/abs/2611.12345v1', source_name: 'arXiv' }],
  content: 'DOI: https://doi.org/10.1145/3600006.3613165.',
};

const ARTICLE_INPUT: CitationInput = {
  type: 'article',
  id: 42,
  title: 'Rust 异步运行时\r\n剖析 & 实战',
  author: 'QianXi',
  publishedAt: '2026-08',
  accessedAt: '2026-12-19',
  url: 'https://blog.qianxi7988.me/articles/42',
  category: 'Systems',
  tags: ['Rust', 'Tokio'],
  summary: '深入 Tokio 调度器。\n无伪造标签。',
};

describe('Wave 18 RIS & CSL-JSON Citation Formats (citations.ts)', () => {
  it('registers all 7 citation formats in the requested order', () => {
    expect(CITATION_FORMAT_META.map((item) => item.key)).toEqual([
      'bibtex',
      'gbt7714',
      'apa',
      'ieee',
      'ris',
      'csljson',
      'markdown',
    ]);
    expect(CITATION_FORMAT_META.map((item) => item.shortLabel)).toEqual([
      'BibTeX',
      'GB/T 7714',
      'APA',
      'IEEE',
      'RIS (Zotero)',
      'CSL-JSON (Pandoc/Typst)',
      'Markdown',
    ]);
  });

  it('formats scholarly paper entries as RIS JOUR with full metadata and sanitized lines', () => {
    const ris = formatRisCitation(PAPER_INPUT);
    const lines = ris.split('\n');

    expect(lines[0]).toBe('TY  - JOUR');
    expect(lines[lines.length - 1]).toBe('ER  - ');
    // No injected ER / TY lines from summary
    expect(lines.filter((line) => line.startsWith('ER  -'))).toHaveLength(1);
    expect(lines.filter((line) => line.startsWith('TY  -'))).toHaveLength(1);

    expect(ris).toContain('ID  - zhang2026flashattention');
    expect(ris).toContain('TI  - FlashAttention-4: Async Tensor Pipelines');
    expect(ris).toContain('AU  - Alice Zhang');
    expect(ris).toContain('AU  - Bob Li');
    expect(ris).toContain('PY  - 2026');
    expect(ris).toContain('DA  - 2026/11/09');
    expect(ris).toContain('T2  - DevLog AI Research OS');
    expect(ris).toContain('DO  - 10.1145/3600006.3613165');
    expect(ris).toContain('UR  - https://blog.qianxi7988.me/hotspots/888');
    expect(ris).toContain('AB  - 第一行摘要 ER - TY - BOOK 第二行摘要');
    expect(lines.filter((line) => line.startsWith('KW  - '))).toEqual([
      'KW  - FlashAttention',
      'KW  - CUDA',
      'KW  - LLM Systems',
    ]);
    expect(ris).toContain('N1  - arXiv:2611.12345v1');
  });

  it('formats standard blog articles as RIS ELEC and strips CRLF injection in title and summary', () => {
    const ris = formatRisCitation(ARTICLE_INPUT);
    const lines = ris.split('\n');

    expect(lines[0]).toBe('TY  - ELEC');
    expect(lines[lines.length - 1]).toBe('ER  - ');
    expect(ris).toContain('TI  - Rust 异步运行时 剖析 & 实战');
    expect(ris).toContain('AU  - QianXi');
    expect(ris).toContain('PY  - 2026');
    expect(ris).toContain('DA  - 2026/08');
    expect(ris).toContain('T2  - DevLog AI Research OS');
    expect(ris).toContain('AB  - 深入 Tokio 调度器。 无伪造标签。');
    expect(ris).toContain('KW  - Rust');
    expect(ris).toContain('KW  - Tokio');
    expect(ris).toContain('KW  - Systems');
  });

  it('generates valid CSL-JSON arrays with numeric date-parts for Pandoc, Quarto, Typst, and Zotero', () => {
    const paperJson = formatCslJsonCitation(PAPER_INPUT);
    const parsedPaper = JSON.parse(paperJson) as Array<Record<string, unknown>>;

    expect(Array.isArray(parsedPaper)).toBe(true);
    expect(parsedPaper).toHaveLength(1);
    expect(parsedPaper[0]).toMatchObject({
      id: 'zhang2026flashattention',
      type: 'article-journal',
      title: 'FlashAttention-4: Async Tensor Pipelines',
      author: [{ literal: 'Alice Zhang' }, { literal: 'Bob Li' }],
      issued: { 'date-parts': [[2026, 11, 9]] },
      accessed: { 'date-parts': [[2026, 12, 19]] },
      'container-title': 'DevLog',
      URL: 'https://blog.qianxi7988.me/hotspots/888',
      DOI: '10.1145/3600006.3613165',
      note: 'arXiv:2611.12345v1',
      keyword: 'FlashAttention, CUDA, LLM Systems',
    });
    expect(parsedPaper[0].abstract).toBe('第一行摘要 ER - TY - BOOK 第二行摘要');

    const articleJson = formatCslJsonCitation(ARTICLE_INPUT);
    const parsedArticle = JSON.parse(articleJson) as Array<Record<string, unknown>>;

    expect(parsedArticle).toHaveLength(1);
    expect(parsedArticle[0]).toMatchObject({
      type: 'webpage',
      author: [{ literal: 'QianXi' }],
      issued: { 'date-parts': [[2026, 8]] },
      'container-title': 'DevLog',
      URL: 'https://blog.qianxi7988.me/articles/42',
    });

    const yearOnly = JSON.parse(
      formatCslJsonCitation({ title: 'Year Only Post', publishedAt: '2025' }),
    ) as Array<Record<string, unknown>>;
    expect(yearOnly[0].issued).toEqual({ 'date-parts': [[2025]] });
  });

  it('includes matching RIS and CSL-JSON outputs in generateAllCitations and builds safe filenames', () => {
    const bundle = generateAllCitations(PAPER_INPUT);
    expect(bundle.formats.ris).toBe(formatRisCitation(PAPER_INPUT));
    expect(bundle.formats.csljson).toBe(formatCslJsonCitation(PAPER_INPUT));

    expect(buildCitationFilename(bundle.meta, 'bibtex')).toBe(`${bundle.meta.citeKey}.bib`);
    expect(buildCitationFilename(bundle.meta, 'ris')).toBe(`${bundle.meta.citeKey}.ris`);
    expect(buildCitationFilename(bundle.meta, 'csljson')).toBe(`${bundle.meta.citeKey}.json`);
  });

  it('downloads citation files with expected extension and MIME type', () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn((_blob: Blob) => 'blob:mock-url');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const appendSpy = vi.spyOn(document.body, 'appendChild');

    expect(downloadCitationFile('paper-ref', 'TY  - JOUR\nER  - ', 'ris')).toBe(true);
    expect(downloadCitationFile('paper-ref', '[{"id":"a"}]', 'csljson')).toBe(true);
    expect(downloadCitationFile('paper-ref', '@article{a,}', 'bibtex')).toBe(true);

    const anchors = appendSpy.mock.calls
      .map((args) => args[0])
      .filter((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
    expect(anchors.map((a) => a.download)).toEqual([
      'paper-ref.ris',
      'paper-ref.json',
      'paper-ref.bib',
    ]);

    const blobs = createObjectURL.mock.calls.map((args) => args[0] as Blob);
    expect(blobs.map((b) => b.type)).toEqual([
      'application/x-research-info-systems;charset=utf-8',
      'application/vnd.citationstyles.csl+json;charset=utf-8',
      'application/x-bibtex;charset=utf-8',
    ]);

    expect(clickSpy).toHaveBeenCalledTimes(3);
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledTimes(3);

    clickSpy.mockRestore();
    appendSpy.mockRestore();
    vi.useRealTimers();
  });
});

describe('Wave 18 CitationModal 7-format UI', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('switches across all 7 tabs with flex-wrap, copies active format, and toggles file downloads', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const createObjectURL = vi.fn(() => 'blob:modal-download');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true });

    const downloads: string[] = [];
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloads.push(this.download);
      });

    // Render closed first, then open, then close to verify hook order safety (React #310)
    await act(async () => {
      root.render(React.createElement(CitationModal, { isOpen: false, source: PAPER_INPUT }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => {
      root.render(React.createElement(CitationModal, { isOpen: true, source: PAPER_INPUT }));
    });

    const tablist = container.querySelector('[role="tablist"]');
    expect(tablist).not.toBeNull();
    expect(tablist?.className).toContain('flex-wrap');

    const tabs = Array.from(container.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      'BibTeX',
      'GB/T 7714',
      'APA',
      'IEEE',
      'RIS (Zotero)',
      'CSL-JSON (Pandoc/Typst)',
      'Markdown',
    ]);

    const bundle = generateAllCitations(PAPER_INPUT);
    const findButton = (text: string) =>
      Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes(text),
      ) as HTMLButtonElement | undefined;

    // 1. Default BibTeX has .bib download
    expect(findButton('下载 .bib 文件')).toBeDefined();
    await act(async () => {
      findButton('下载 .bib 文件')?.click();
    });
    expect(downloads).toEqual([`${bundle.meta.citeKey}.bib`]);

    // 2. Non-downloadable tabs hide download button
    for (const label of ['GB/T 7714', 'APA', 'IEEE', 'Markdown']) {
      const tab = tabs.find((t) => t.textContent?.trim() === label)!;
      await act(async () => {
        tab.click();
      });
      expect(tab.getAttribute('aria-selected')).toBe('true');
      expect(findButton('下载 .')).toBeUndefined();
    }

    // 3. RIS tab shows preview, copies RIS, and downloads .ris
    const risTab = tabs.find((t) => t.textContent?.trim() === 'RIS (Zotero)')!;
    await act(async () => {
      risTab.click();
    });
    expect(container.querySelector('pre')?.textContent).toBe(bundle.formats.ris);
    expect(findButton('下载 .ris 文件')).toBeDefined();
    await act(async () => {
      findButton('复制 RIS (Zotero)')?.click();
    });
    expect(writeText).toHaveBeenCalledWith(bundle.formats.ris);
    await act(async () => {
      findButton('下载 .ris 文件')?.click();
    });
    expect(downloads).toEqual([`${bundle.meta.citeKey}.bib`, `${bundle.meta.citeKey}.ris`]);

    // 4. CSL-JSON tab shows valid JSON preview, copies CSL-JSON, and downloads .json
    const cslTab = tabs.find((t) => t.textContent?.trim() === 'CSL-JSON (Pandoc/Typst)')!;
    await act(async () => {
      cslTab.click();
    });
    const previewJson = container.querySelector('pre')?.textContent || '';
    expect(previewJson).toBe(bundle.formats.csljson);
    expect(() => JSON.parse(previewJson)).not.toThrow();
    expect(findButton('下载 .json 文件')).toBeDefined();
    await act(async () => {
      findButton('复制 CSL-JSON (Pandoc/Typst)')?.click();
    });
    expect(writeText).toHaveBeenCalledWith(bundle.formats.csljson);
    await act(async () => {
      findButton('下载 .json 文件')?.click();
    });
    expect(downloads).toEqual([
      `${bundle.meta.citeKey}.bib`,
      `${bundle.meta.citeKey}.ris`,
      `${bundle.meta.citeKey}.json`,
    ]);

    clickSpy.mockRestore();

    // Closing back to null must not throw hook errors
    await act(async () => {
      root.render(React.createElement(CitationModal, { isOpen: false, source: null }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });
});
