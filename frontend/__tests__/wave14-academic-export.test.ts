import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCompareLatexBooktabs,
  buildCompareMarkdownReport,
  buildPapersLatexTable,
  buildPapersRisExport,
  escapeLatex,
  pinCompareToWorkspaceMemo,
  pinPapersToWorkspaceMemo,
} from '../utils/academicExport';
import {
  getComparePreset,
  type CompareMatrixItem,
} from '../utils/comparePresets';
import {
  exportBasketBibtexWithKeys,
  savePaperBasket,
  toPaperBasketItem,
  type PaperBasketItem,
} from '../utils/paperBasket';
import {
  WORKSPACE_MEMOS_CHANGED_EVENT,
  WORKSPACE_MEMOS_STORAGE_KEY,
  readWorkspaceMemos,
} from '../utils/workspaceAggregator';

const mockCopyToClipboard = vi.fn<(_text: string) => Promise<boolean>>(() =>
  Promise.resolve(true),
);
const mockApiGet = vi.fn();

vi.mock('../utils/helpers', async () => {
  const actual = await vi.importActual<typeof import('../utils/helpers')>('../utils/helpers');
  return {
    ...actual,
    copyToClipboard: (text: string) => mockCopyToClipboard(text),
  };
});

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => mockApiGet(...args),
  },
}));

import { ToastProvider } from '../components/Toast';
import PaperExplorer from '../pages/PaperExplorer';
import TechCompare from '../pages/TechCompare';

const SAMPLE_MATRIX_ITEMS: CompareMatrixItem[] = [
  {
    uid: 'a:101',
    kind: 'article',
    id: 101,
    title: 'MLA_v2 & FP8: 100% Speedup #1 {fast}',
    url: '/articles/101',
    category: 'AI基础设施',
    tags: ['MLA', 'FP8', 'KV_Cache'],
    summary: 'Cost drops to $0.15/1M tokens ~ near-lossless^2 \\kernel',
    key_conclusions: ['Saves 93% KV-Cache & maintains ~99.5% accuracy'],
    signals: {
      has_math: true,
      formula_count: 6,
      code_block_count: 2,
      code_languages: { python: 2 },
      mermaid_count: 1,
      table_count: 2,
      image_count: 1,
      heading_count: 5,
      outline_headings: ['Low-Rank Projection'],
    },
    metrics: {
      char_count: 5800,
      read_time_minutes: 12,
      info_density_score: 91,
      evidence_elements: 14,
      review_score: 94,
    },
    radar: { depth: 91, math: 88, code: 76, visual: 80, evidence: 85 },
    references: [
      {
        title: 'DeepSeek_V3',
        url: 'https://arxiv.org/abs/2412.19437',
        domain: 'arxiv.org',
        source_name: 'arXiv',
      },
    ],
  },
  {
    uid: 'h:202',
    kind: 'hotspot',
    id: 202,
    title: 'FlashAttention-3 & Async Pipeline',
    url: '/hotspots/202',
    category: 'AI基础设施',
    tags: ['FlashAttention', 'FP8'],
    summary: 'Exploits Hopper WGMMA & TMA overlap.',
    key_conclusions: ['Reaches 75% GPU utilization on H100'],
    signals: {
      has_math: true,
      formula_count: 4,
      code_block_count: 1,
      code_languages: { cuda: 1 },
      mermaid_count: 2,
      table_count: 2,
      image_count: 1,
      heading_count: 4,
      outline_headings: ['Warp Specialization'],
    },
    metrics: {
      char_count: 5200,
      read_time_minutes: 10,
      info_density_score: 86,
      evidence_elements: 12,
      review_score: 92,
    },
    radar: { depth: 86, math: 75, code: 70, visual: 84, evidence: 82 },
    references: [],
  },
];

const SAMPLE_PAPERS: PaperBasketItem[] = [
  toPaperBasketItem({
    id: 301,
    title: 'FlashMLA：变长序列解码内核 & 90% 带宽实测',
    original_title: 'FlashMLA: Efficient MLA Decoding #1 (100% H800_BW)',
    slug: 'flashmla-kernel',
    url: '/hotspots/301',
    arxiv_id: '2502.12345',
    github_url: 'https://github.com/deepseek-ai/FlashMLA',
    github_repo: 'deepseek-ai/FlashMLA',
    review_score: 94,
    category: 'AI基础设施',
    tags: ['MLA', 'CUDA'],
    core_takeaway: 'Cuts cost by $0.20 & saves ~40% latency^1 {tile_opt} \\vec{k}',
    published_at: '2026-12-10T08:00:00Z',
  }),
  toPaperBasketItem({
    id: 302,
    title: 'GRPO 可验证奖励机制拆解',
    original_title: 'Group Relative Policy Optimization',
    slug: 'grpo-rlvr',
    url: '/hotspots/302',
    arxiv_id: '2610.22588',
    github_url: 'https://github.com/open-r1/grpo',
    github_repo: 'open-r1/grpo',
    review_score: 91,
    category: 'AI模型',
    tags: ['GRPO', 'RLVR'],
    core_takeaway: 'Removes critic network and halves RL training VRAM.',
    published_at: '2026-12-15T10:00:00Z',
  }),
];

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  window.localStorage.clear();
  mockCopyToClipboard.mockReset();
  mockCopyToClipboard.mockResolvedValue(true);
  mockApiGet.mockReset();
  mockApiGet.mockImplementation((url: string) => {
    if (url.includes('/compare/catalog')) {
      return Promise.resolve({
        data: {
          items: [],
          counts: { total: 0, article: 0, curriculum: 0, hotspot: 0 },
        },
      });
    }
    if (url.includes('/compare/matrix')) {
      return Promise.resolve({
        data: {
          items: SAMPLE_MATRIX_ITEMS,
          missing_ids: [],
          comparison: {
            shared_tags: ['FP8'],
            unique_tags_by_uid: {
              'a:101': ['MLA', 'KV_Cache'],
              'h:202': ['FlashAttention'],
            },
            all_tags: ['MLA', 'FP8', 'KV_Cache', 'FlashAttention'],
            radar_scores_by_uid: {},
          },
          generated_at: '2026-12-19T00:00:00Z',
        },
      });
    }
    if (url.includes('/papers/trends')) {
      return Promise.resolve({ data: { series: [], summary: null, open_source_tags: [] } });
    }
    if (url.includes('/papers/explorer')) {
      return Promise.resolve({
        data: {
          stats: {
            total_published: 2,
            with_code_count: 2,
            with_arxiv_count: 2,
            with_hf_count: 0,
            hall_of_fame_count: 2,
            high_score_88_count: 2,
            high_score_85_count: 2,
            total_sources_count: 4,
            categories: [],
            top_tags: [],
          },
          items: SAMPLE_PAPERS.map((p) => ({
            ...p,
            has_code: Boolean(p.github_url),
            has_arxiv: Boolean(p.arxiv_id),
            has_hf: Boolean(p.hf_url),
            heat_score: 90,
            source_count: 2,
          })),
          total: 2,
          page: 1,
          page_size: 18,
          total_pages: 1,
        },
      });
    }
    return Promise.resolve({ data: {} });
  });
});

describe('academicExport pure generators & security escaping', () => {
  it('escapes all 10 LaTeX special characters in a single pass without double-escaping', () => {
    const raw = 'a% b& c$ d# e_ f{ g} h~ i^ j\\';
    const escaped = escapeLatex(raw);
    expect(escaped).toBe(
      'a\\% b\\& c\\$ d\\# e\\_ f\\{ g\\} h\\textasciitilde{} i\\textasciicircum{} j\\textbackslash{}',
    );
    expect(escapeLatex('line1\r\nline2')).toBe('line1 line2');
    expect(escapeLatex('')).toBe('');
  });

  it('builds complete Overleaf booktabs LaTeX table for /compare presets and matrices', () => {
    const preset = getComparePreset('attention-kv');
    const presetTex = buildCompareLatexBooktabs({ mode: 'preset', preset });
    expect(presetTex).toContain('\\usepackage{booktabs}');
    expect(presetTex).toContain('\\begin{table*}[t]');
    expect(presetTex).toContain('\\centering');
    expect(presetTex).toContain('\\begin{tabular}');
    expect(presetTex).toContain('\\toprule');
    expect(presetTex).toContain('\\midrule');
    expect(presetTex).toContain('\\bottomrule');
    expect(presetTex).toContain('\\caption{');
    expect(presetTex).toContain('\\label{tab:compare-attention-kv}');
    expect(presetTex).toContain('\\end{tabular}');
    expect(presetTex).toContain('\\end{table*}');

    const matrixTex = buildCompareLatexBooktabs({
      mode: 'matrix',
      items: SAMPLE_MATRIX_ITEMS,
      comparison: {
        shared_tags: ['FP8'],
        unique_tags_by_uid: {},
        all_tags: ['FP8'],
        radar_scores_by_uid: {},
      },
    });
    expect(matrixTex).toContain('\\label{tab:compare-matrix-a-101-h-202}');
    expect(matrixTex).toContain('MLA\\_v2 \\& FP8: 100\\% Speedup \\#1 \\{fast\\}');
    expect(matrixTex).toContain('Saves 93\\% KV-Cache \\& maintains \\textasciitilde{}99.5\\% accuracy');
    // Also verify all 10 chars escape in a matrix cell via summary-fallback item
    const fallbackTex = buildCompareLatexBooktabs({
      mode: 'matrix',
      items: [{ ...SAMPLE_MATRIX_ITEMS[0], key_conclusions: [] }],
    });
    expect(fallbackTex).toContain('\\$0.15/1M');
    expect(fallbackTex).toContain('\\textasciitilde{}');
    expect(fallbackTex).toContain('\\textasciicircum{}2');
    expect(fallbackTex).toContain('\\textbackslash{}kernel');
    // No unescaped bare % inside data rows (header comments start with %)
    const nonCommentLines = matrixTex.split('\n').filter((line) => !line.trim().startsWith('%'));
    for (const line of nonCommentLines) {
      expect(line).not.toMatch(/(?<!\\)%/);
    }

    expect(buildCompareLatexBooktabs({ mode: 'matrix', items: [] })).toBe('');
  });

  it('builds GFM Markdown comparison report with conclusion summary', () => {
    const preset = getComparePreset('optimizers');
    const presetMd = buildCompareMarkdownReport({ mode: 'preset', preset });
    expect(presetMd).toContain('| 对比维度 |');
    expect(presetMd).toContain('## 选型结论摘要');
    expect(presetMd).toContain(preset.verdict);

    const matrixMd = buildCompareMarkdownReport({
      mode: 'matrix',
      items: SAMPLE_MATRIX_ITEMS,
      comparison: {
        shared_tags: ['FP8'],
        unique_tags_by_uid: {},
        all_tags: ['FP8'],
        radar_scores_by_uid: {},
      },
    });
    expect(matrixMd).toContain('## 选型结论摘要');
    expect(matrixMd).toContain('最高信息密度');
    expect(matrixMd).toContain('共性交集');
    expect(buildCompareMarkdownReport({ mode: 'matrix', items: [] })).toBe('');
  });

  it('exports standard Zotero/EndNote RIS records and sanitizes line breaks', () => {
    const ris = buildPapersRisExport(SAMPLE_PAPERS, '2026-12-19');
    expect(ris).toContain('TY  - JOUR');
    expect(ris).toContain('TI  - FlashMLA: Efficient MLA Decoding #1 (100% H800_BW)');
    expect(ris).toContain('AU  - ');
    expect(ris).toContain('PY  - 2026');
    expect(ris).toContain('UR  - https://arxiv.org/abs/2502.12345');
    expect(ris).toContain('KW  - GRPO');
    expect(ris).toContain('ER  - ');
    expect(ris.split('ER  - ').length - 1).toBe(2);
    expect(buildPapersRisExport([])).toBe('');
  });

  it('builds Overleaf Related-Work booktabs table with unique \\cite keys and escaped cells', () => {
    const { keys } = exportBasketBibtexWithKeys(SAMPLE_PAPERS, '2026-12-19');
    const tex = buildPapersLatexTable(SAMPLE_PAPERS, { accessedAt: '2026-12-19' });
    expect(tex).toContain('\\begin{table*}[t]');
    expect(tex).toContain('\\toprule');
    expect(tex).toContain('\\midrule');
    expect(tex).toContain('\\bottomrule');
    expect(tex).toContain(`\\cite{${keys[0]}}`);
    expect(tex).toContain(`\\cite{${keys[1]}}`);
    expect(tex).toContain('FlashMLA: Efficient MLA Decoding \\#1 (100\\% H800\\_BW)');
    expect(tex).toContain('\\$0.20 \\& saves \\textasciitilde{}40\\% latency\\textasciicircum{}1');
    expect(tex).toContain('\\{tile\\_opt\\}');
    expect(tex).toContain('\\textbackslash{}vec\\{k\\}');
    expect(buildPapersLatexTable([])).toBe('');
  });

  it('pins compare/papers notes into devlog:workspace-memos:v1 idempotently and recovers from corrupted JSON', () => {
    const events: string[] = [];
    const onMemoEvent = () => events.push('changed');
    window.addEventListener(WORKSPACE_MEMOS_CHANGED_EVENT, onMemoEvent);

    // Corrupted JSON must not crash and should recover cleanly
    window.localStorage.setItem(WORKSPACE_MEMOS_STORAGE_KEY, '{corrupted-json');
    const preset = getComparePreset('low-precision-quant');
    const first = pinCompareToWorkspaceMemo({ mode: 'preset', preset });
    expect(first.status).toBe('added');
    expect(first.memo?.content).toContain(preset.title);
    expect(readWorkspaceMemos()).toHaveLength(1);
    expect(events).toHaveLength(1);

    // Second pin is idempotent duplicate
    const second = pinCompareToWorkspaceMemo({ mode: 'preset', preset });
    expect(second.status).toBe('duplicate');
    expect(readWorkspaceMemos()).toHaveLength(1);
    expect(events).toHaveLength(1);

    // Pin papers basket
    const pFirst = pinPapersToWorkspaceMemo(SAMPLE_PAPERS);
    expect(pFirst.status).toBe('added');
    expect(readWorkspaceMemos()).toHaveLength(2);
    const pDup = pinPapersToWorkspaceMemo([...SAMPLE_PAPERS].reverse());
    expect(pDup.status).toBe('duplicate');
    expect(readWorkspaceMemos()).toHaveLength(2);

    // Empty guards
    expect(pinCompareToWorkspaceMemo({ mode: 'matrix', items: [] }).status).toBe('empty');
    expect(pinPapersToWorkspaceMemo([]).status).toBe('empty');

    window.removeEventListener(WORKSPACE_MEMOS_CHANGED_EVENT, onMemoEvent);
  });
});

describe('DOM interactions for TechCompare & PaperExplorer Wave 14 buttons', () => {
  it('handles LaTeX copy, .md download, and /workspace memo pin in TechCompare', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createObjectUrlMock = vi.fn(() => 'blob:mock-md');
    const revokeObjectUrlMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectUrlMock });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeObjectUrlMock });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/compare?preset=attention-kv'] },
            React.createElement(ToastProvider, null, React.createElement(TechCompare)),
          ),
        );
      });

      const latexBtn = container.querySelector('[data-compare-action="copy-latex"]') as HTMLButtonElement;
      const mdBtn = container.querySelector('[data-compare-action="download-md"]') as HTMLButtonElement;
      const pinBtn = container.querySelector('[data-compare-action="pin-workspace"]') as HTMLButtonElement;
      expect(latexBtn).toBeTruthy();
      expect(mdBtn).toBeTruthy();
      expect(pinBtn).toBeTruthy();

      await act(async () => {
        latexBtn.click();
      });
      expect(mockCopyToClipboard).toHaveBeenCalledTimes(1);
      expect(mockCopyToClipboard.mock.calls[0][0]).toContain('\\begin{table*}[t]');
      expect(mockCopyToClipboard.mock.calls[0][0]).toContain('\\toprule');

      await act(async () => {
        mdBtn.click();
      });
      expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        pinBtn.click();
        pinBtn.click();
      });
      expect(readWorkspaceMemos()).toHaveLength(1);
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: origCreate });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: origRevoke });
      clickSpy.mockRestore();
    }
  });

  it('handles LaTeX literature table copy, Zotero .ris download, and /workspace pin in PaperExplorer basket dock', async () => {
    savePaperBasket(SAMPLE_PAPERS);

    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createObjectUrlMock = vi.fn(() => 'blob:mock-ris');
    const revokeObjectUrlMock = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createObjectUrlMock });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeObjectUrlMock });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/papers'] },
            React.createElement(ToastProvider, null, React.createElement(PaperExplorer)),
          ),
        );
      });

      const latexBtn = container.querySelector('[data-basket-action="copy-latex"]') as HTMLButtonElement;
      const risBtn = container.querySelector('[data-basket-action="export-ris"]') as HTMLButtonElement;
      const pinBtn = container.querySelector('[data-basket-action="pin-workspace"]') as HTMLButtonElement;
      expect(latexBtn).toBeTruthy();
      expect(risBtn).toBeTruthy();
      expect(pinBtn).toBeTruthy();

      await act(async () => {
        latexBtn.click();
      });
      expect(mockCopyToClipboard).toHaveBeenCalledTimes(1);
      expect(mockCopyToClipboard.mock.calls[0][0]).toContain('\\cite{');
      expect(mockCopyToClipboard.mock.calls[0][0]).toContain('\\bottomrule');

      await act(async () => {
        risBtn.click();
      });
      expect(createObjectUrlMock).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);

      await act(async () => {
        pinBtn.click();
        pinBtn.click();
      });
      expect(readWorkspaceMemos()).toHaveLength(1);
      expect(readWorkspaceMemos()[0].content).toContain('文献综述篮备忘');
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: origCreate });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: origRevoke });
      clickSpy.mockRestore();
    }
  });
});
