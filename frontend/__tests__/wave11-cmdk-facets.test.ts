import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/config';
import CommandPalette, { SEARCH_FACET_TABS } from '../components/CommandPalette';
import { AuthProvider } from '../contexts/AuthContext';
import { ThemeProvider } from '../contexts/ThemeContext';
import { ToastProvider } from '../components/Toast';

beforeAll(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
  if (!window.matchMedia) {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  }
});

const MOCK_SEARCH_PAYLOAD = {
  query: 'Muon',
  engine: 'sag2_fts5',
  took_ms: 8.4,
  doc_type: 'all',
  facets: {
    all: 21,
    article: 2,
    hotspot: 15,
    prompt: 3,
    forum: 1,
  },
  articles: [
    {
      id: 101,
      title: 'Muon 优化器原理与万亿参数训练实战',
      slug: 'muon-optimizer-guide',
      url: '/articles/muon-optimizer-guide',
      summary: '深入剖析 Newton-Schulz 正交化与 Muon 工程细节',
      snippet: '深入剖析 Newton-Schulz 正交化与 Muon 优化器。',
      category: '大模型训练',
      score: 65.4,
      title_hit: true,
      doc_type: 'article',
      is_original: true,
    },
    {
      id: 102,
      title: '分布式训练优化器全览',
      slug: 'dist-optimizers',
      url: '/articles/dist-optimizers',
      summary: '横向对比 Muon 与 AdamW',
      snippet: '在万亿参数规模下评估 Muon 吞吐。',
      category: '大模型训练',
      score: 14.2,
      title_hit: false,
      doc_type: 'article',
      is_original: true,
    },
  ],
  hotspots: [
    {
      id: 201,
      title: 'Muon Optimizer 论文速览与基准对比',
      url: '/hotspots/201',
      summary: '对比 AdamW 收敛曲线',
      snippet: 'Muon 论文精读要点',
      primary_category: 'AI模型',
      heat_score: 96,
      score: 41.2,
      title_hit: true,
      doc_type: 'hotspot',
    },
  ],
  prompts: [
    {
      id: 301,
      title: 'Muon 超参配置审查模板',
      url: '/prompts/301',
      description: '审查训练脚本中的 Muon 超参',
      snippet: '检查 Newton-Schulz 步数与权重衰减',
      category: 'Dev',
      score: 37.5,
      title_hit: true,
      doc_type: 'prompt',
    },
  ],
  threads: [
    {
      id: 401,
      title: '8 卡 A100 跑 Muon + ZeRO 实测心得',
      url: '/forum/threads/401',
      snippet: '8 卡 A100 跑 Muon + ZeRO 实测心得',
      category_name: '算法讨论',
      reply_count: 9,
      score: 36.1,
      title_hit: true,
      doc_type: 'forum',
    },
  ],
};

function renderPalette(host: HTMLDivElement, onClose = vi.fn()) {
  const root = createRoot(host);
  act(() => {
    root.render(
      React.createElement(
        ThemeProvider,
        null,
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              MemoryRouter,
              null,
              React.createElement(CommandPalette, { open: true, onClose }),
            ),
          ),
        ),
      ),
    );
  });
  return root;
}

function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value',
  )!.set!;
  act(() => {
    nativeSetter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Wave 11 CommandPalette 2.0: Four-Domain Facets, Tab Cycling & Original Article Badge', () => {
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ selected: [], all: [], items: [] }),
    } as any);
  });

  afterEach(() => {
    host.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.style.overflow = '';
  });

  it('renders 4-domain facet pills with counts, highlights ★ 原创深文 badge, and filters by click', async () => {
    const getSpy = vi.spyOn(api, 'get').mockImplementation(async (url: string, config?: any) => {
      if (url === '/search') {
        if (config?.params?.doc_type === 'hotspot') {
          return {
            data: {
              ...MOCK_SEARCH_PAYLOAD,
              doc_type: 'hotspot',
              articles: [],
              prompts: [],
              threads: [],
              hotspots: [
                ...MOCK_SEARCH_PAYLOAD.hotspots,
                {
                  id: 202,
                  title: 'Muon 第二篇扩展精读',
                  url: '/hotspots/202',
                  summary: '扩展加载验证',
                  primary_category: 'AI模型',
                },
              ],
            },
          } as any;
        }
        return { data: MOCK_SEARCH_PAYLOAD } as any;
      }
      return { data: [] } as any;
    });

    const root = renderPalette(host);
    const input = host.querySelector('input') as HTMLInputElement;
    expect(input).not.toBeNull();

    // Before query -> no facets bar
    expect(host.querySelector('[data-testid="search-facets-bar"]')).toBeNull();

    // Type "Muon" -> instant concept card appears immediately, then after 200ms debounce facets bar renders
    setInputValue(input, 'Muon');
    expect(host.querySelector('[data-testid="instant-concept-card"]')).not.toBeNull();

    await act(async () => {
      vi.advanceTimersByTime(220);
      await Promise.resolve();
    });

    const facetsBar = host.querySelector('[data-testid="search-facets-bar"]');
    expect(facetsBar).not.toBeNull();
    expect(SEARCH_FACET_TABS.map((t) => t.key)).toEqual(['all', 'article', 'hotspot', 'prompt', 'forum']);

    const allTab = host.querySelector<HTMLButtonElement>('[data-testid="search-facet-all"]');
    const artTab = host.querySelector<HTMLButtonElement>('[data-testid="search-facet-article"]');
    const hotTab = host.querySelector<HTMLButtonElement>('[data-testid="search-facet-hotspot"]');
    const prmTab = host.querySelector<HTMLButtonElement>('[data-testid="search-facet-prompt"]');
    const frmTab = host.querySelector<HTMLButtonElement>('[data-testid="search-facet-forum"]');

    expect(allTab?.textContent).toContain('全部');
    expect(allTab?.textContent).toContain('(21)');
    expect(allTab?.getAttribute('aria-selected')).toBe('true');
    expect(artTab?.textContent).toContain('★ 原创长文');
    expect(artTab?.textContent).toContain('(2)');
    expect(hotTab?.textContent).toContain('论文精读');
    expect(hotTab?.textContent).toContain('(15)');
    expect(prmTab?.textContent).toContain('Prompt');
    expect(prmTab?.textContent).toContain('(3)');
    expect(frmTab?.textContent).toContain('极客论坛');
    expect(frmTab?.textContent).toContain('(1)');

    // Original articles carry prominent ★ 原创深文 badges and appear at the very top of results
    const badges = host.querySelectorAll('[data-testid="original-article-badge"]');
    expect(badges.length).toBe(2);
    expect(badges[0].textContent).toContain('★ 原创深文');
    const firstResult = host.querySelector('[data-cmd-index="0"]');
    expect(firstResult?.textContent).toContain('Muon 优化器原理与万亿参数训练实战');

    // Click ★ 原创长文 -> immediately shows ONLY original articles
    act(() => {
      artTab!.click();
    });
    expect(artTab?.getAttribute('aria-selected')).toBe('true');
    expect(host.textContent).toContain('Muon 优化器原理与万亿参数训练实战');
    expect(host.textContent).not.toContain('Muon Optimizer 论文速览与基准对比');
    expect(host.textContent).not.toContain('Muon 超参配置审查模板');
    expect(host.textContent).not.toContain('8 卡 A100 跑 Muon + ZeRO 实测心得');

    // Click Prompt -> shows ONLY prompts
    act(() => {
      prmTab!.click();
    });
    expect(prmTab?.getAttribute('aria-selected')).toBe('true');
    expect(host.textContent).toContain('Muon 超参配置审查模板');
    expect(host.textContent).not.toContain('Muon 优化器原理与万亿参数训练实战');

    // Click 极客论坛 -> shows ONLY forum threads
    act(() => {
      frmTab!.click();
    });
    expect(frmTab?.getAttribute('aria-selected')).toBe('true');
    expect(host.textContent).toContain('8 卡 A100 跑 Muon + ZeRO 实测心得');
    expect(host.textContent).not.toContain('Muon 超参配置审查模板');

    // Click 论文精读 -> immediately filters to hotspots AND expands via doc_type=hotspot since 15 > 1 loaded
    act(() => {
      hotTab!.click();
    });
    expect(host.textContent).toContain('Muon Optimizer 论文速览与基准对比');
    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
    });
    expect(getSpy).toHaveBeenCalledWith(
      '/search',
      expect.objectContaining({
        params: expect.objectContaining({ q: 'Muon', doc_type: 'hotspot', limit: 12 }),
      }),
    );
    expect(host.textContent).toContain('Muon 第二篇扩展精读');

    // Click 全部 -> restores combined results
    act(() => {
      allTab!.click();
    });
    expect(allTab?.getAttribute('aria-selected')).toBe('true');
    expect(host.textContent).toContain('Muon 优化器原理与万亿参数训练实战');
    expect(host.textContent).toContain('Muon Optimizer 论文速览与基准对比');

    act(() => root.unmount());
  });

  it('cycles through all 5 facets via Tab / Shift+Tab and resets to all when query changes', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: MOCK_SEARCH_PAYLOAD } as any);

    const root = renderPalette(host);
    const input = host.querySelector('input') as HTMLInputElement;

    setInputValue(input, 'Muon');
    await act(async () => {
      vi.advanceTimersByTime(220);
      await Promise.resolve();
    });

    const expectSelected = (key: string) => {
      for (const tab of SEARCH_FACET_TABS) {
        const btn = host.querySelector(`[data-testid="search-facet-${tab.key}"]`);
        expect(btn?.getAttribute('aria-selected')).toBe(tab.key === key ? 'true' : 'false');
      }
    };

    expectSelected('all');

    // Forward Tab cycling: all -> article -> hotspot -> prompt -> forum -> all
    for (const expectedKey of ['article', 'hotspot', 'prompt', 'forum', 'all']) {
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
      });
      expectSelected(expectedKey);
    }

    // Backward Shift+Tab cycling: all -> forum -> prompt
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    });
    expectSelected('forum');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    });
    expectSelected('prompt');

    // Editing query resets active facet back to 'all'
    setInputValue(input, 'GRPO');
    await act(async () => {
      vi.advanceTimersByTime(220);
      await Promise.resolve();
    });
    expectSelected('all');

    act(() => root.unmount());
  });
});
