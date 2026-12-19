import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PAPER_BASKET_MAX_ITEMS,
  PAPER_BASKET_STORAGE_KEY,
  PaperBasketItem,
  addToPaperBasket,
  buildBasketBibtexFilename,
  buildBasketComparePath,
  buildBasketPoroPrompt,
  clearPaperBasket,
  exportBasketBibtexWithKeys,
  exportBasketRelatedWorkMarkdown,
  loadPaperBasket,
  removeFromPaperBasket,
  savePaperBasket,
  toPaperBasketItem,
  togglePaperBasketItem,
} from '../utils/paperBasket';

const mockApiGet = vi.fn();

const MOCK_STATS = {
  total_published: 1268,
  with_code_count: 512,
  with_arxiv_count: 920,
  with_hf_count: 184,
  hall_of_fame_count: 340,
  high_score_88_count: 560,
  high_score_85_count: 990,
  total_sources_count: 7520,
  categories: [
    { name: 'AI模型', count: 480, with_code_count: 180, with_arxiv_count: 380 },
    { name: 'AI基础设施', count: 310, with_code_count: 165, with_arxiv_count: 220 },
    { name: 'AI应用', count: 260, with_code_count: 112, with_arxiv_count: 185 },
    { name: 'AI安全', count: 128, with_code_count: 35, with_arxiv_count: 100 },
    { name: 'AI产品', count: 90, with_code_count: 20, with_arxiv_count: 35 },
  ],
  top_tags: [
    { name: 'FlashMLA', count: 18 },
    { name: 'GRPO', count: 32 },
  ],
};

const MOCK_TRENDS = {
  months: 12,
  category: null,
  series: [
    { month: '2026-01', label: '1月', total: 10, with_code_count: 3, with_arxiv_count: 8, with_hf_count: 2, hall_of_fame_count: 2, code_ratio: 30.0, hall_of_fame_ratio: 20.0, avg_score: 86.2 },
    { month: '2026-02', label: '2月', total: 12, with_code_count: 5, with_arxiv_count: 9, with_hf_count: 2, hall_of_fame_count: 3, code_ratio: 41.7, hall_of_fame_ratio: 25.0, avg_score: 87.1 },
    { month: '2026-03', label: '3月', total: 15, with_code_count: 6, with_arxiv_count: 11, with_hf_count: 3, hall_of_fame_count: 4, code_ratio: 40.0, hall_of_fame_ratio: 26.7, avg_score: 87.8 },
    { month: '2026-04', label: '4月', total: 18, with_code_count: 8, with_arxiv_count: 14, with_hf_count: 3, hall_of_fame_count: 5, code_ratio: 44.4, hall_of_fame_ratio: 27.8, avg_score: 88.0 },
    { month: '2026-05', label: '5月', total: 20, with_code_count: 9, with_arxiv_count: 16, with_hf_count: 4, hall_of_fame_count: 6, code_ratio: 45.0, hall_of_fame_ratio: 30.0, avg_score: 88.4 },
    { month: '2026-06', label: '6月', total: 22, with_code_count: 11, with_arxiv_count: 17, with_hf_count: 5, hall_of_fame_count: 6, code_ratio: 50.0, hall_of_fame_ratio: 27.3, avg_score: 88.7 },
    { month: '2026-07', label: '7月', total: 25, with_code_count: 13, with_arxiv_count: 20, with_hf_count: 6, hall_of_fame_count: 7, code_ratio: 52.0, hall_of_fame_ratio: 28.0, avg_score: 89.0 },
    { month: '2026-08', label: '8月', total: 24, with_code_count: 12, with_arxiv_count: 18, with_hf_count: 5, hall_of_fame_count: 8, code_ratio: 50.0, hall_of_fame_ratio: 33.3, avg_score: 89.2 },
    { month: '2026-09', label: '9月', total: 28, with_code_count: 15, with_arxiv_count: 22, with_hf_count: 6, hall_of_fame_count: 9, code_ratio: 53.6, hall_of_fame_ratio: 32.1, avg_score: 89.4 },
    { month: '2026-10', label: '10月', total: 30, with_code_count: 17, with_arxiv_count: 25, with_hf_count: 7, hall_of_fame_count: 10, code_ratio: 56.7, hall_of_fame_ratio: 33.3, avg_score: 89.5 },
    { month: '2026-11', label: '11月', total: 32, with_code_count: 18, with_arxiv_count: 26, with_hf_count: 8, hall_of_fame_count: 11, code_ratio: 56.3, hall_of_fame_ratio: 34.4, avg_score: 89.7 },
    { month: '2026-12', label: '12月', total: 36, with_code_count: 22, with_arxiv_count: 30, with_hf_count: 9, hall_of_fame_count: 13, code_ratio: 61.1, hall_of_fame_ratio: 36.1, avg_score: 90.1 },
  ],
  summary: {
    window_months: 12,
    window_total: 272,
    window_with_code: 139,
    window_with_arxiv: 216,
    window_hall_of_fame: 84,
    overall_code_ratio: 51.1,
    overall_hall_of_fame_ratio: 30.9,
    peak_month: '2026-12',
    peak_count: 36,
    latest_month: '2026-12',
    latest_count: 36,
    latest_code_ratio: 61.1,
    code_ratio_delta_pct: 4.8,
  },
  open_source_tags: [
    { name: 'vLLM', with_code_count: 28, total_count: 30, code_ratio: 93.3 },
    { name: 'FlashMLA', with_code_count: 16, total_count: 18, code_ratio: 88.9 },
  ],
};

const MOCK_ITEMS = [
  {
    id: 201,
    title: 'FlashMLA：Hopper GPU 变长序列低秩注意力解码内核实测',
    slug: 'flashmla-hopper-kernel',
    url: '/hotspots/201',
    original_title: 'FlashMLA: Efficient Multi-Head Latent Attention Decoding Kernel',
    summary: '深度拆解 DeepSeek Hopper GPU 变长序列 MLA 解码算子。',
    core_takeaway: '在 H800 上实现 3000 GB/s 显存带宽利用率，解码延迟较标准 GQA 降低 42%。',
    arxiv_id: '2502.12345',
    arxiv_url: 'https://arxiv.org/abs/2502.12345',
    github_url: 'https://github.com/deepseek-ai/FlashMLA',
    github_repo: 'deepseek-ai/FlashMLA',
    hf_url: null,
    hf_repo: null,
    has_code: true,
    has_arxiv: true,
    has_hf: false,
    review_score: 94,
    heat_score: 96.5,
    category: 'AI基础设施',
    tags: ['FlashMLA', 'Hopper', 'MLA'],
    source_count: 2,
    sources: [{ source_url: 'https://arxiv.org/abs/2502.12345', source_name: 'arXiv' }],
    topic_date: '2026-12-18',
    published_at: '2026-12-18T10:00:00Z',
  },
  {
    id: 202,
    title: 'GRPO 可验证奖励与长思维链涌现机制拆解',
    slug: 'grpo-rlvr-emergence',
    url: '/hotspots/202',
    original_title: 'Group Relative Policy Optimization at Scale',
    summary: '零 Critic 组内相对优势估计让 32B 模型在 AIME 数学竞赛上突破 85%。',
    core_takeaway: '去除 Value Network 显存减半，组内归一化显著稳定长链强化学习收敛。',
    arxiv_id: '2610.22588',
    arxiv_url: 'https://arxiv.org/abs/2610.22588',
    github_url: 'https://github.com/open-r1/grpo',
    github_repo: 'open-r1/grpo',
    hf_url: null,
    hf_repo: null,
    has_code: true,
    has_arxiv: true,
    has_hf: false,
    review_score: 91,
    heat_score: 98.2,
    category: 'AI模型',
    tags: ['GRPO', 'RLVR'],
    source_count: 2,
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
  window.localStorage.clear();
  mockApiGet.mockReset();
  mockApiGet.mockImplementation((url: string) => {
    if (url.includes('/papers/trends')) {
      return Promise.resolve({ data: MOCK_TRENDS });
    }
    if (url.includes('/papers/explorer')) {
      return Promise.resolve({
        data: {
          stats: MOCK_STATS,
          items: MOCK_ITEMS,
          total: MOCK_ITEMS.length,
          page: 1,
          page_size: 18,
          total_pages: 1,
        },
      });
    }
    return Promise.resolve({ data: {} });
  });
});

describe('paperBasket utility (persistence, Overleaf .bib, Related Work Markdown, compare & poro-ask)', () => {
  it('persists to localStorage[devlog:paper-basket:v1], deduplicates, and enforces max 30 items', () => {
    let basket: PaperBasketItem[] = [];
    for (let i = 1; i <= PAPER_BASKET_MAX_ITEMS; i += 1) {
      const res = addToPaperBasket(basket, {
        id: i,
        title: `Frontier Paper #${i}`,
        arxiv_id: `2612.${String(10000 + i)}`,
      });
      expect(res.added).toBe(true);
      expect(res.limitReached).toBe(false);
      basket = res.items;
    }
    expect(basket).toHaveLength(PAPER_BASKET_MAX_ITEMS);

    // 31st item rejected with limitReached=true
    const overflow = addToPaperBasket(basket, { id: 999, title: 'Overflow Paper' });
    expect(overflow.added).toBe(false);
    expect(overflow.limitReached).toBe(true);
    expect(overflow.items).toHaveLength(PAPER_BASKET_MAX_ITEMS);

    // Duplicate item ignored without error
    const dup = addToPaperBasket(basket, { id: 1, title: 'Duplicate' });
    expect(dup.added).toBe(false);
    expect(dup.limitReached).toBe(false);

    // Save & reload from localStorage
    expect(savePaperBasket(basket)).toBe(true);
    expect(window.localStorage.getItem(PAPER_BASKET_STORAGE_KEY)).toBeTruthy();
    const reloaded = loadPaperBasket();
    expect(reloaded).toHaveLength(PAPER_BASKET_MAX_ITEMS);
    expect(reloaded[0].id).toBe(1);

    // Corrupted JSON recovers safely to []
    window.localStorage.setItem(PAPER_BASKET_STORAGE_KEY, '{not-json');
    expect(loadPaperBasket()).toEqual([]);

    // Remove & clear
    const removed = removeFromPaperBasket(basket, 1);
    expect(removed).toHaveLength(PAPER_BASKET_MAX_ITEMS - 1);
    expect(clearPaperBasket()).toEqual([]);
  });

  it('exports Overleaf-compatible .bib bundle with 100% unique citation keys even on colliding titles', () => {
    const collidingItems: PaperBasketItem[] = [
      toPaperBasketItem({
        id: 301,
        title: 'Attention Scaling Laws',
        arxiv_id: '2612.00001',
        published_at: '2026-12-01',
        category: 'AI模型',
      }),
      toPaperBasketItem({
        id: 302,
        title: 'Attention Scaling Laws',
        arxiv_id: '2612.00002',
        published_at: '2026-12-02',
        category: 'AI模型',
      }),
      toPaperBasketItem({
        id: 303,
        title: 'Attention Scaling Laws',
        published_at: '2026-12-03',
        category: 'AI模型',
      }),
    ];

    const res = exportBasketBibtexWithKeys(collidingItems, '2026-12-19');
    expect(res.count).toBe(3);
    expect(res.keys).toHaveLength(3);
    expect(new Set(res.keys).size).toBe(3);
    expect(res.content).toContain('% DevLog Literature Review Basket — 3 entries');
    expect(res.content).toContain('eprint       = {2612.00001}');
    expect(res.content).toContain('eprint       = {2612.00002}');
    for (const k of res.keys) {
      expect(res.content).toMatch(new RegExp(`@(?:article|misc)\\{${k},`));
    }
    expect(buildBasketBibtexFilename(3, '2026-12-19')).toBe('devlog-related-work-3papers-20261219.bib');
  });

  it('generates Related Work Markdown comparison table, /compare top-4 path, and poro-ask prompt', () => {
    const items = [101, 102, 103, 104, 105].map((id) =>
      toPaperBasketItem({
        id,
        title: `Method | Variant ${id}`,
        arxiv_id: `2612.10${id}`,
        github_url: `https://github.com/org/repo-${id}`,
        github_repo: `org/repo-${id}`,
        core_takeaway: `Takeaway | line ${id}`,
        tags: ['MLA', 'CUDA'],
        review_score: 92,
      }),
    );

    const md = exportBasketRelatedWorkMarkdown(items);
    expect(md).toContain('| # | 标题 | ArXiv ID | GitHub 仓库 | 核心结论 | 标签 |');
    expect(md).toContain('Method \\| Variant 101');
    expect(md).toContain('[arXiv:2612.10101](https://arxiv.org/abs/2612.10101)');
    expect(md).toContain('[org/repo-101](https://github.com/org/repo-101)');
    expect(md).toContain('`MLA` `CUDA`');

    // Only first 4 items sent to /compare
    expect(buildBasketComparePath(items)).toBe('/compare?ids=h:101,h:102,h:103,h:104');

    const prompt = buildBasketPoroPrompt(items);
    expect(prompt).toContain('Related Work');
    expect(prompt).toContain('arXiv:2612.10101');
    expect(prompt).toContain('org/repo-101');
    expect(prompt).toContain('方法演进脉络');

    // Toggle helper sanity
    const toggledOff = togglePaperBasketItem(items, items[0]);
    expect(toggledOff.inBasket).toBe(false);
    expect(toggledOff.items).toHaveLength(4);
  });
});

describe('PaperExplorer Wave 10 UI: SVG trend pulse chart + floating Literature Review Basket dock', () => {
  it('renders native SVG trends pulse chart and wires basket toggle, dock expansion, compare link & poro-ask', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    let capturedQuestion = '';
    const onPoroAsk = (ev: Event) => {
      capturedQuestion = (ev as CustomEvent<{ question: string }>).detail?.question || '';
    };
    window.addEventListener('poro-ask', onPoroAsk);

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/papers'] },
          React.createElement(ToastProvider, null, React.createElement(PaperExplorer)),
        ),
      );
    });

    // 1. Native SVG trend pulse chart + open-source tags
    const svg = host.querySelector('[data-paper-trends-svg="1"]');
    expect(svg).not.toBeNull();
    expect(host.querySelector('[data-trend-active-summary="1"]')?.textContent).toContain('2026-12');
    expect(host.querySelector('[data-trend-os-tags="1"]')?.textContent).toContain('#vLLM');

    // 2. Initially basket dock is hidden
    expect(host.querySelector('[data-paper-basket-dock="1"]')).toBeNull();

    // 3. Click "+ 加入综述篮" on both paper cards
    const btn201 = host.querySelector('[data-action-basket="201"]') as HTMLButtonElement | null;
    const btn202 = host.querySelector('[data-action-basket="202"]') as HTMLButtonElement | null;
    expect(btn201).not.toBeNull();
    expect(btn202).not.toBeNull();

    await act(async () => {
      btn201!.click();
    });
    await act(async () => {
      btn202!.click();
    });

    // Persisted in localStorage['devlog:paper-basket:v1']
    const stored = loadPaperBasket();
    expect(stored.map((it) => it.id)).toEqual([201, 202]);

    // 4. Floating dock appears with all 4 actions
    const dock = host.querySelector('[data-paper-basket-dock="1"]');
    expect(dock).not.toBeNull();
    expect(dock?.textContent).toContain('2 / 30');

    const compareLink = dock?.querySelector('[data-basket-action="compare"]') as HTMLAnchorElement | null;
    expect(compareLink?.getAttribute('href')).toBe('/compare?ids=h:201,h:202');

    // Copy .bib
    const copyBibBtn = dock?.querySelector('[data-basket-action="copy-bib"]') as HTMLButtonElement | null;
    await act(async () => {
      copyBibBtn!.click();
    });
    expect(writeTextMock).toHaveBeenCalled();
    const lastBibCopied = writeTextMock.mock.calls[writeTextMock.mock.calls.length - 1][0] as string;
    expect(lastBibCopied).toContain('2502.12345');
    expect(lastBibCopied).toContain('2610.22588');

    // Copy Related Work Markdown table
    const mdBtn = dock?.querySelector('[data-basket-action="export-markdown"]') as HTMLButtonElement | null;
    await act(async () => {
      mdBtn!.click();
    });
    const lastMdCopied = writeTextMock.mock.calls[writeTextMock.mock.calls.length - 1][0] as string;
    expect(lastMdCopied).toContain('| # | 标题 | ArXiv ID | GitHub 仓库 | 核心结论 | 标签 |');
    expect(lastMdCopied).toContain('deepseek-ai/FlashMLA');

    // Dispatch poro-ask
    const poroBtn = dock?.querySelector('[data-basket-action="poro-ask"]') as HTMLButtonElement | null;
    await act(async () => {
      poroBtn!.click();
    });
    expect(capturedQuestion).toContain('Related Work');
    expect(capturedQuestion).toContain('FlashMLA');
    expect(capturedQuestion).toContain('GRPO');

    // Expand basket drawer & remove item 201
    const toggleBtn = dock?.querySelector('[data-basket-toggle="1"]') as HTMLButtonElement | null;
    await act(async () => {
      toggleBtn!.click();
    });
    expect(host.querySelector('[data-paper-basket-list="1"]')).not.toBeNull();

    const remove201 = host.querySelector('[data-basket-remove="201"]') as HTMLButtonElement | null;
    await act(async () => {
      remove201!.click();
    });
    expect(loadPaperBasket().map((it) => it.id)).toEqual([202]);

    window.removeEventListener('poro-ask', onPoroAsk);
    await act(async () => {
      root.unmount();
    });
    host.remove();
  });
});
