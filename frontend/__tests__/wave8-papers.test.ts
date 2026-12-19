import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPEN_CITATION_EVENT, CitationInput } from '../utils/citations';

const mockApiGet = vi.fn();

const MOCK_STATS = {
  total_published: 1268,
  with_code_count: 412,
  with_arxiv_count: 890,
  with_hf_count: 164,
  hall_of_fame_count: 325,
  high_score_88_count: 540,
  high_score_85_count: 980,
  total_sources_count: 7340,
  categories: [
    { name: 'AI模型', count: 480, with_code_count: 160, with_arxiv_count: 380 },
    { name: 'AI基础设施', count: 310, with_code_count: 125, with_arxiv_count: 210 },
    { name: 'AI应用', count: 260, with_code_count: 88, with_arxiv_count: 175 },
    { name: 'AI安全', count: 128, with_code_count: 24, with_arxiv_count: 95 },
    { name: 'AI产品', count: 90, with_code_count: 15, with_arxiv_count: 30 },
  ],
  top_tags: [
    { name: 'FlashMLA', count: 18 },
    { name: 'GRPO', count: 32 },
    { name: 'MCP', count: 27 },
  ],
};

const MOCK_ITEMS = [
  {
    id: 101,
    title: 'FlashMLA：Hopper GPU 变长序列低秩注意力解码内核实测',
    slug: 'flashmla-hopper-kernel',
    url: '/hotspots/101',
    original_title: 'FlashMLA: Efficient Multi-Head Latent Attention Decoding Kernel',
    summary: '深度拆解 DeepSeek Hopper GPU 变长序列 MLA 解码算子。',
    core_takeaway: '在 H800 上实现 3000 GB/s 显存带宽利用率，解码延迟较标准 GQA 降低 42%。',
    key_points: ['在 H800 上实现 3000 GB/s 显存带宽利用率，解码延迟较标准 GQA 降低 42%。'],
    arxiv_id: '2502.12345',
    arxiv_url: 'https://arxiv.org/abs/2502.12345',
    arxiv_pdf_url: 'https://arxiv.org/pdf/2502.12345',
    github_url: 'https://github.com/deepseek-ai/FlashMLA',
    github_repo: 'deepseek-ai/FlashMLA',
    hf_url: 'https://huggingface.co/deepseek-ai/DeepSeek-V3',
    hf_repo: 'deepseek-ai/DeepSeek-V3',
    has_code: true,
    has_arxiv: true,
    has_hf: true,
    review_score: 94,
    heat_score: 96.5,
    category: 'AI基础设施',
    primary_category: 'AI基础设施',
    topic_tag: '推理优化',
    tags: ['FlashMLA', 'Hopper', 'MLA'],
    series_key: 'llm-arch-inference',
    series_title: '大模型架构与高吞吐推理',
    lesson_order: 5,
    source_count: 4,
    sources: [
      { source_url: 'https://arxiv.org/abs/2502.12345', source_name: 'arXiv' },
      { source_url: 'https://github.com/deepseek-ai/FlashMLA', source_name: 'GitHub' },
    ],
    topic_date: '2026-12-18',
    published_at: '2026-12-18T10:00:00Z',
  },
  {
    id: 102,
    title: 'GRPO 可验证奖励与长思维链涌现机制拆解',
    slug: 'grpo-rlvr-emergence',
    url: '/hotspots/102',
    original_title: 'Group Relative Policy Optimization at Scale',
    summary: '零 Critic 组内相对优势估计让 32B 模型在 AIME 数学竞赛上突破 85%。',
    core_takeaway: '去除 Value Network 显存减半，组内归一化显著稳定长链强化学习收敛。',
    key_points: ['去除 Value Network 显存减半，组内归一化显著稳定长链强化学习收敛。'],
    arxiv_id: '2610.22588',
    arxiv_url: 'https://arxiv.org/abs/2610.22588',
    arxiv_pdf_url: 'https://arxiv.org/pdf/2610.22588',
    github_url: null,
    github_repo: null,
    hf_url: 'https://huggingface.co/datasets/open-r1/OpenR1-Math-220k',
    hf_repo: 'open-r1/OpenR1-Math-220k',
    has_code: false,
    has_arxiv: true,
    has_hf: true,
    review_score: 91,
    heat_score: 98.2,
    category: 'AI模型',
    primary_category: 'AI模型',
    topic_tag: '后训练',
    tags: ['GRPO', 'RLVR'],
    series_key: null,
    series_title: null,
    lesson_order: null,
    source_count: 3,
    sources: [{ source_url: 'https://arxiv.org/abs/2610.22588', source_name: 'arXiv' }],
    topic_date: '2026-12-19',
    published_at: '2026-12-19T08:00:00Z',
  },
];

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => mockApiGet(...args),
  },
}));

import { ToastProvider } from '../components/Toast';
import PaperExplorer from '../pages/PaperExplorer';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  mockApiGet.mockReset();
  mockApiGet.mockImplementation((url: string, config?: { params?: Record<string, unknown> }) => {
    if (url.includes('/papers/explorer')) {
      const p = config?.params || {};
      let filtered = [...MOCK_ITEMS];
      if (p.has_code) filtered = filtered.filter((it) => it.has_code);
      if (p.has_arxiv) filtered = filtered.filter((it) => it.has_arxiv);
      if (typeof p.min_score === 'number') {
        filtered = filtered.filter((it) => (it.review_score ?? 0) >= (p.min_score as number));
      }
      if (typeof p.category === 'string' && p.category) {
        filtered = filtered.filter((it) => it.category === p.category);
      }
      if (typeof p.q === 'string' && p.q) {
        const ql = p.q.toLowerCase();
        filtered = filtered.filter(
          (it) =>
            it.title.toLowerCase().includes(ql) ||
            (it.arxiv_id || '').toLowerCase().includes(ql) ||
            (it.github_repo || '').toLowerCase().includes(ql),
        );
      }
      return Promise.resolve({
        data: {
          stats: MOCK_STATS,
          items: filtered,
          total: filtered.length,
          page: Number(p.page || 1),
          page_size: Number(p.page_size || 18),
          total_pages: 1,
          generated_at: '2026-12-19T15:00:00Z',
        },
      });
    }
    return Promise.resolve({ data: {} });
  });
});

describe('PaperExplorer (/papers) rendering, filters & station-wide actions', () => {
  it('renders hero, quick-filter capsules and five standard categories statically', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/papers'] },
        React.createElement(ToastProvider, null, React.createElement(PaperExplorer)),
      ),
    );
    expect(html).toContain('前沿论文与开源代码检索库');
    expect(html).toContain('附 GitHub 开源代码');
    expect(html).toContain('90+ 殿堂高分');
    expect(html).toContain('ArXiv 预印本');
    for (const cat of ['AI模型', 'AI基础设施', 'AI应用', 'AI安全', 'AI产品']) {
      expect(html).toContain(cat);
    }
  });

  it('sets usePageMeta title, hydrates ArXiv/GitHub/HF cards, and wires all 4 station actions including devlog:open-citation', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    let capturedCitation: CitationInput | null = null;
    const onCitation = (ev: Event) => {
      capturedCitation = (ev as CustomEvent<CitationInput>).detail;
    };
    window.addEventListener(OPEN_CITATION_EVENT, onCitation);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/papers'] },
          React.createElement(ToastProvider, null, React.createElement(PaperExplorer)),
        ),
      );
    });

    // 1. SEO meta title
    expect(document.title).toBe('前沿论文与开源代码库 · DevLog');

    // 2. Cards, ArXiv, GitHub, HF, score badge, and 30s core takeaway
    const card101 = host.querySelector('[data-paper-card="101"]');
    expect(card101).not.toBeNull();
    expect(card101?.innerHTML).toContain('arXiv:2502.12345');
    expect(card101?.innerHTML).toContain('https://arxiv.org/abs/2502.12345');
    expect(card101?.innerHTML).toContain('deepseek-ai/FlashMLA');
    expect(card101?.innerHTML).toContain('https://github.com/deepseek-ai/FlashMLA');
    expect(card101?.innerHTML).toContain('https://huggingface.co/deepseek-ai/DeepSeek-V3');
    expect(card101?.innerHTML).toContain('94 分');
    expect(card101?.innerHTML).toContain('3000 GB/s 显存带宽利用率');

    // 3. Four station-wide action links/buttons
    const readLink = card101?.querySelector('[data-action-read="101"]') as HTMLAnchorElement | null;
    const compareLink = card101?.querySelector('[data-action-compare="101"]') as HTMLAnchorElement | null;
    const deconstructLink = card101?.querySelector('[data-action-deconstruct="101"]') as HTMLAnchorElement | null;
    const citeBtn = card101?.querySelector('[data-action-cite="101"]') as HTMLButtonElement | null;

    expect(readLink?.getAttribute('href')).toBe('/hotspots/101');
    expect(compareLink?.getAttribute('href')).toBe('/compare?ids=h:101');
    expect(deconstructLink?.getAttribute('href')).toBe('/deconstruct?hotspot_id=101');
    expect(citeBtn).not.toBeNull();

    // 4. Click BibTeX citation button -> dispatches devlog:open-citation with arxivId
    await act(async () => {
      citeBtn!.click();
    });
    expect(capturedCitation).not.toBeNull();
    expect(capturedCitation!.id).toBe(101);
    expect(capturedCitation!.type).toBe('hotspot');
    expect(capturedCitation!.arxivId).toBe('2502.12345');
    expect(capturedCitation!.title).toContain('FlashMLA');

    // 5. Toggle "附 GitHub 开源代码" -> re-queries API with has_code: true & hides non-code card 102
    const hasCodeBtn = host.querySelector('[data-filter-pill="has_code"]') as HTMLButtonElement | null;
    expect(hasCodeBtn).not.toBeNull();
    await act(async () => {
      hasCodeBtn!.click();
    });
    expect(host.querySelector('[data-paper-card="101"]')).not.toBeNull();
    expect(host.querySelector('[data-paper-card="102"]')).toBeNull();

    const lastCallParams = mockApiGet.mock.calls[mockApiGet.mock.calls.length - 1]?.[1]?.params;
    expect(lastCallParams?.has_code).toBe(true);

    // 6. Toggle 90+ & category filter
    const score90Btn = host.querySelector('[data-filter-pill="min_score_90"]') as HTMLButtonElement | null;
    await act(async () => {
      score90Btn!.click();
    });
    const after90Params = mockApiGet.mock.calls[mockApiGet.mock.calls.length - 1]?.[1]?.params;
    expect(after90Params?.min_score).toBe(90);

    const catInfraBtn = host.querySelector('[data-category-btn="AI基础设施"]') as HTMLButtonElement | null;
    await act(async () => {
      catInfraBtn!.click();
    });
    const afterCatParams = mockApiGet.mock.calls[mockApiGet.mock.calls.length - 1]?.[1]?.params;
    expect(afterCatParams?.category).toBe('AI基础设施');

    window.removeEventListener(OPEN_CITATION_EVENT, onCitation);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
