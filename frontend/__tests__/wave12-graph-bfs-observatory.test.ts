import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(() => false),
      }),
    });
  }
});

const MOCK_NODES = [
  {
    id: 'domain:AI模型',
    kind: 'domain' as const,
    title: 'AI模型',
    url: '/hotspots?category=AI%E6%A8%A1%E5%9E%8B',
    domain: 'AI模型',
    color: '#0ea5e9',
    weight: 5,
  },
  {
    id: 'curr:bellman',
    kind: 'curriculum' as const,
    title: '贝尔曼最优公式',
    url: '/hotspots/101',
    domain: 'AI模型',
    series_key: 'rl-post-training',
    lesson_index: 1,
    color: '#8b5cf6',
    weight: 3,
  },
  {
    id: 'curr:ppo',
    kind: 'curriculum' as const,
    title: 'PPO 截断策略梯度',
    url: '/hotspots/102',
    domain: 'AI模型',
    series_key: 'rl-post-training',
    lesson_index: 2,
    color: '#8b5cf6',
    weight: 3,
  },
  {
    id: 'article:grpo',
    kind: 'article' as const,
    title: '手算 GRPO 组内优势',
    url: '/articles/201',
    domain: 'AI模型',
    color: '#0ea5e9',
    weight: 4,
  },
  {
    id: 'hotspot:dsv4',
    kind: 'hotspot' as const,
    title: 'DeepSeek-V4 架构解析',
    url: '/hotspots/301',
    domain: 'AI基础设施',
    color: '#10b981',
    weight: 3.5,
  },
  {
    id: 'island:orphan',
    kind: 'hotspot' as const,
    title: '孤立实验节点',
    url: '/hotspots/999',
    domain: 'AI行业',
    color: '#f59e0b',
    weight: 1,
  },
];

const MOCK_EDGES = [
  { source: 'curr:bellman', target: 'domain:AI模型', kind: 'belongs_domain', weight: 1 },
  { source: 'article:grpo', target: 'domain:AI模型', kind: 'belongs_domain', weight: 1 },
  { source: 'curr:bellman', target: 'curr:ppo', kind: 'curriculum_seq', weight: 3 },
  { source: 'curr:ppo', target: 'article:grpo', kind: 'semantic_link', weight: 2.5 },
  { source: 'article:grpo', target: 'hotspot:dsv4', kind: 'shared_tag', weight: 2 },
];

vi.mock('../api/config', () => ({
  API_BASE_URL: '',
  default: {
    get: vi.fn((url: string) => {
      if (url.includes('/stats/knowledge-graph')) {
        return Promise.resolve({
          data: {
            nodes: MOCK_NODES,
            edges: MOCK_EDGES,
            domains: [
              { key: 'AI模型', label: 'AI模型', color: '#0ea5e9', description: '模型与算法' },
              { key: 'AI基础设施', label: 'AI基础设施', color: '#10b981', description: '算力与推理' },
            ],
            curriculum_tracks: [],
            meta: {
              total_nodes: MOCK_NODES.length,
              total_edges: MOCK_EDGES.length,
              counts: { domain: 1, curriculum: 2, article: 1, hotspot: 2 },
              curriculum_total_planned: 56,
              curriculum_total_published: 56,
              generated_at: '2026-12-20T00:00:00Z',
            },
          },
        });
      }
      if (url.includes('/stats/observatory')) {
        return Promise.resolve({
          data: {
            sag2: {
              available: true,
              engine: {
                paper: 'arXiv:2610.22588v2',
                architecture: 'Agentic-SAG2',
                index_backend: 'SQLite FTS5',
                isolation: 'read-only',
              },
              journal_mode: 'DELETE',
              documents_count: 1300,
              passages_count: 8500,
              vocabulary_size: 42000,
              fts_indexed: true,
              overall_coverage_pct: 99.4,
              domains: [],
              last_indexed_at: '2026-12-20T00:00:00Z',
            },
            content_engine: {
              version: 'Anti-Slop v3',
              scored_total: 1200,
              avg_review_score: 90.5,
              pass_rate_85_pct: 98.7,
              score_histogram: [],
              daily_7d: [],
              avg_daily_output_7d: 48,
              avg_score_7d: 91.2,
              category_distribution: [],
              topic_tag_distribution: [],
              curriculum_progress: {
                total_published: 56,
                total_planned: 56,
                overall_pct: 100,
                tracks: [],
              },
            },
            ecosystem: {
              counts: {
                articles: 57,
                hotspots: 1264,
                prompts: 37,
                forum_threads: 12,
                comments: 42,
                total_assets: 1370,
              },
              protocols: [
                { id: 'rss', name: 'RSS 2.0 Feed', path: '/feed.xml', format: 'application/rss+xml', description: 'RSS', status: 'active' },
                { id: 'rss-alias', name: 'RSS 兼容入口', path: '/rss.xml', format: 'application/rss+xml', description: 'RSS Alias', status: 'active' },
                { id: 'atom', name: 'Atom 1.0 Feed', path: '/atom.xml', format: 'application/atom+xml', description: 'Atom', status: 'active' },
                { id: 'json-feed', name: 'JSON Feed 1.1', path: '/feed.json', format: 'application/feed+json', description: 'JSON Feed', status: 'active' },
                { id: 'sitemap', name: 'XML Sitemap', path: '/sitemap.xml', format: 'application/xml', description: 'Sitemap', status: 'active' },
                { id: 'llms-txt', name: 'llms.txt Agent 发现协议', path: '/llms.txt', format: 'text/markdown', description: 'llms.txt', status: 'active' },
              ],
            },
            generated_at: '2026-12-20T00:00:00Z',
          },
        });
      }
      return Promise.resolve({ data: {} });
    }),
  },
}));

import { ThemeProvider } from '../contexts/ThemeContext';
import { ToastProvider } from '../components/Toast';
import KnowledgeConstellation, {
  buildBridgePoroPrompt,
  findShortestKnowledgePath,
  makeUndirectedEdgeKey,
  pickDefaultBridgePair,
} from '../pages/KnowledgeConstellation';
import Observatory, {
  DEFAULT_OPEN_PROTOCOLS,
  probeAllProtocols,
  probeSingleProtocol,
} from '../pages/Observatory';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Wave 12: /constellation BFS shortest knowledge bridge', () => {
  it('finds shortest undirected path across mixed edge directions and prefers semantic ties', () => {
    const res = findShortestKnowledgePath(MOCK_NODES, MOCK_EDGES, 'curr:bellman', 'article:grpo');
    expect(res.found).toBe(true);
    expect(res.hops).toBe(2);
    // 同为 2 跳时，BFS 应优先走 curriculum_seq + semantic_link 而非泛化的 belongs_domain 枢纽
    expect(res.nodeIds).toEqual(['curr:bellman', 'curr:ppo', 'article:grpo']);
    expect(res.edgeKeys.has(makeUndirectedEdgeKey('curr:bellman', 'curr:ppo'))).toBe(true);
    expect(res.edgeKeys.has(makeUndirectedEdgeKey('curr:ppo', 'article:grpo'))).toBe(true);

    // 反向寻路同样连通且步数一致（无向图）
    const rev = findShortestKnowledgePath(MOCK_NODES, MOCK_EDGES, 'hotspot:dsv4', 'curr:bellman');
    expect(rev.found).toBe(true);
    expect(rev.hops).toBe(3);
    expect(rev.nodeIds[0]).toBe('hotspot:dsv4');
    expect(rev.nodeIds[rev.nodeIds.length - 1]).toBe('curr:bellman');
  });

  it('handles same-node, disconnected, and invalid endpoints cleanly', () => {
    const same = findShortestKnowledgePath(MOCK_NODES, MOCK_EDGES, 'curr:bellman', 'curr:bellman');
    expect(same.found).toBe(true);
    expect(same.hops).toBe(0);
    expect(same.nodeIds).toEqual(['curr:bellman']);

    const orphan = findShortestKnowledgePath(MOCK_NODES, MOCK_EDGES, 'curr:bellman', 'island:orphan');
    expect(orphan.found).toBe(false);
    expect(orphan.hops).toBe(-1);
    expect(orphan.nodeIds).toEqual([]);

    const missing = findShortestKnowledgePath(MOCK_NODES, MOCK_EDGES, 'nope', 'article:grpo');
    expect(missing.found).toBe(false);
    expect(missing.nodes).toEqual([]);
  });

  it('picks Bellman/GRPO demo pair and builds clear Poro prompt', () => {
    const pair = pickDefaultBridgePair(MOCK_NODES, MOCK_EDGES);
    expect(pair).toEqual(['curr:bellman', 'article:grpo']);
    const path = findShortestKnowledgePath(MOCK_NODES, MOCK_EDGES, pair![0], pair![1]);
    const prompt = buildBridgePoroPrompt(path.nodes);
    expect(prompt).toContain('贝尔曼最优公式');
    expect(prompt).toContain('PPO 截断策略梯度');
    expect(prompt).toContain('手算 GRPO 组内优势');
    expect(prompt).toContain('2 步跃迁');
  });

  it('renders bridge toolbar while preserving Wave 9 PNG export, and dispatches poro-ask from ladder', async () => {
    const staticHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(ToastProvider, null, React.createElement(KnowledgeConstellation)),
        ),
      ),
    );
    expect(staticHtml).toContain('data-bridge-toolbar="1"');
    expect(staticHtml).toContain('data-bridge-start="1"');
    expect(staticHtml).toContain('data-bridge-end="1"');
    expect(staticHtml).toContain('data-export-constellation-png="1"');

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            ThemeProvider,
            null,
            React.createElement(ToastProvider, null, React.createElement(KnowledgeConstellation)),
          ),
        ),
      );
    });

    const startSel = container.querySelector('[data-bridge-start="1"]') as HTMLSelectElement;
    const endSel = container.querySelector('[data-bridge-end="1"]') as HTMLSelectElement;
    expect(startSel).not.toBeNull();
    expect(endSel).not.toBeNull();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(startSel, 'curr:bellman');
      startSel.dispatchEvent(new Event('change', { bubbles: true }));
      setter.call(endSel, 'hotspot:dsv4');
      endSel.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const panel = container.querySelector('[data-bridge-panel="1"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('3 步跃迁');
    expect(panel?.textContent).toContain('贝尔曼最优公式');
    expect(panel?.textContent).toContain('PPO 截断策略梯度');
    expect(panel?.textContent).toContain('手算 GRPO 组内优势');
    expect(panel?.textContent).toContain('DeepSeek-V4 架构解析');

    const poroEvents: string[] = [];
    const listener = (ev: Event) => {
      poroEvents.push((ev as CustomEvent<{ question: string }>).detail.question);
    };
    window.addEventListener('poro-ask', listener);

    const askBtn = container.querySelector('[data-bridge-ask-poro="1"]') as HTMLButtonElement;
    expect(askBtn).not.toBeNull();
    await act(async () => {
      askBtn.click();
    });

    window.removeEventListener('poro-ask', listener);
    expect(poroEvents).toHaveLength(1);
    expect(poroEvents[0]).toContain('贝尔曼最优公式');
    expect(poroEvents[0]).toContain('DeepSeek-V4 架构解析');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});

describe('Wave 12: /observatory live 6-protocol online probe', () => {
  it('probes via HEAD first and cleanly falls back to GET on 405 or network error', async () => {
    const cancelSpy = vi.fn(() => Promise.resolve());
    const mockFetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = init?.method || 'GET';
      if (target === '/feed.xml' && method === 'HEAD') {
        return Promise.resolve(new Response(null, { status: 405 }));
      }
      if (target === '/feed.xml' && method === 'GET') {
        const res = new Response('<rss/>', {
          status: 200,
          headers: { 'content-type': 'application/rss+xml; charset=utf-8' },
        });
        Object.defineProperty(res, 'body', { value: { cancel: cancelSpy } });
        return Promise.resolve(res);
      }
      if (target === '/llms.txt' && method === 'HEAD') {
        return Promise.reject(new TypeError('HEAD blocked'));
      }
      return Promise.resolve(
        new Response(null, {
          status: 200,
          headers: { 'content-type': 'text/markdown; charset=utf-8' },
        }),
      );
    }) as unknown as typeof fetch;

    const rss = await probeSingleProtocol('/feed.xml', mockFetch);
    expect(rss.ok).toBe(true);
    expect(rss.method).toBe('GET');
    expect(rss.status).toBe(200);
    expect(rss.contentType).toBe('application/rss+xml');
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    const llms = await probeSingleProtocol('/llms.txt', mockFetch);
    expect(llms.ok).toBe(true);
    expect(llms.method).toBe('GET');
    expect(llms.contentType).toBe('text/markdown');
  });

  it('probes all 6 canonical protocols concurrently and tolerates partial failure', async () => {
    const paths = DEFAULT_OPEN_PROTOCOLS.map((p) => p.path);
    expect(paths).toEqual([
      '/feed.xml',
      '/rss.xml',
      '/atom.xml',
      '/feed.json',
      '/sitemap.xml',
      '/llms.txt',
    ]);

    const mockFetch = vi.fn((url: string | URL | Request) => {
      const target = String(url);
      if (target === '/atom.xml') {
        return Promise.resolve(new Response(null, { status: 503, statusText: 'Service Unavailable' }));
      }
      return Promise.resolve(
        new Response(null, {
          status: 200,
          headers: { 'content-type': 'application/xml; charset=utf-8' },
        }),
      );
    }) as unknown as typeof fetch;

    const results = await probeAllProtocols(paths, mockFetch);
    expect(Object.keys(results)).toHaveLength(6);
    expect(results['/feed.xml'].ok).toBe(true);
    expect(results['/atom.xml'].ok).toBe(false);
    expect(results['/atom.xml'].status).toBe(503);
  });

  it('renders protocol probe button, runs all 6 checks on click, and preserves Wave 9 FTS5 probe', async () => {
    const calledPaths: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL) => {
        const url = String(input);
        calledPaths.push(url);
        const typeMap: Record<string, string> = {
          '/feed.xml': 'application/rss+xml; charset=utf-8',
          '/rss.xml': 'application/rss+xml; charset=utf-8',
          '/atom.xml': 'application/atom+xml; charset=utf-8',
          '/feed.json': 'application/feed+json; charset=utf-8',
          '/sitemap.xml': 'application/xml; charset=utf-8',
          '/llms.txt': 'text/markdown; charset=utf-8',
        };
        return Promise.resolve(
          new Response(null, {
            status: 200,
            statusText: 'OK',
            headers: { 'content-type': typeMap[url] || 'text/plain' },
          }),
        );
      }),
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(ToastProvider, null, React.createElement(Observatory)),
        ),
      );
    });

    expect(container.querySelector('[data-observatory-probe="1"]')).not.toBeNull();
    const protoBtn = container.querySelector('[data-observatory-protocol-probe="1"]') as HTMLButtonElement;
    expect(protoBtn).not.toBeNull();
    expect(protoBtn.textContent).toContain('一键在线实测全部协议');

    await act(async () => {
      protoBtn.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(calledPaths.sort()).toEqual([
      '/atom.xml',
      '/feed.json',
      '/feed.xml',
      '/llms.txt',
      '/rss.xml',
      '/sitemap.xml',
    ]);
    expect(container.querySelectorAll('[data-protocol-status="ok"]')).toHaveLength(6);
    expect(container.querySelector('[data-observatory-protocol-summary="1"]')?.textContent).toContain('6/6 绿灯');
    expect(container.querySelector('[data-protocol-telemetry="/llms.txt"]')?.textContent).toContain('text/markdown');
    expect(container.querySelector('[data-protocol-telemetry="/feed.json"]')?.textContent).toContain('application/feed+json');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });
});
