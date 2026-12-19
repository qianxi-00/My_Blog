import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockGetRandomPick = vi.fn();
const mockApiGet = vi.fn();

vi.mock('../api/stats', () => ({
  getRandomPick: (...args: unknown[]) => mockGetRandomPick(...args),
}));

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => mockApiGet(...args),
  },
}));

import { ToastProvider } from '../components/Toast';
import NotFoundPage, {
  extractQueryFromPath,
  suggestClosestRoute,
  suggestTopRoutes,
} from '../pages/NotFoundPage';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 19 Levenshtein & geek alias fuzzy route matcher', () => {
  it('resolves all Wave 19 typo/alias routes and preserves Wave 12 singular/plural contracts', () => {
    const cases: Array<[string, string]> = [
      // Wave 19 geek typos & aliases
      ['/radra', '/radar'],
      ['/tech-radar', '/radar'],
      ['/promtp', '/prompts'],
      ['/promtp/28', '/prompts/28'],
      ['/calcs', '/calculators'],
      ['/calc', '/calculators'],
      ['/bench', '/benchmarks'],
      ['/arena', '/benchmarks'],
      ['/paper', '/papers'],
      ['/arxiv', '/papers'],
      ['/exam', '/deck?mode=exam'],
      ['/cert', '/deck?mode=exam'],
      ['/book', '/collections'],
      ['/books', '/collections'],
      ['/monographs', '/collections'],
      ['/graph', '/constellation'],
      ['/stars', '/constellation'],
      ['/llm.txt', '/llms.txt'],
      ['/llms', '/llms.txt'],
      // Wave 12 zero-regression cases
      ['/hotspot/1370', '/hotspots/1370'],
      ['/hotspot/1370/', '/hotspots/1370'],
      ['/HOTSPOT/1370', '/hotspots/1370'],
      ['/prompt/28', '/prompts/28'],
      ['/forum/thread/42', '/forum/threads/42'],
      ['/hotspost/1370', '/hotspots/1370'],
      ['/promtps/28', '/prompts/28'],
      ['/glossry', '/glossary'],
      ['/calculater', '/calculators'],
    ];

    for (const [input, expected] of cases) {
      const hit = suggestClosestRoute(input);
      expect(hit, `Expected suggestion for ${input}`).not.toBeNull();
      expect(hit?.path).toBe(expected);
    }

    expect(suggestClosestRoute('/llm.txt')?.isStatic).toBe(true);
    expect(suggestClosestRoute('/llms')?.isStatic).toBe(true);
  });

  it('returns deduplicated ranked Top-N suggestions and rejects garbage inputs', () => {
    const topAi = suggestTopRoutes('/ai-hot', 3);
    expect(topAi.length).toBeGreaterThanOrEqual(1);
    expect(topAi.length).toBeLessThanOrEqual(3);
    expect(topAi[0].path).toBe('/aihot');
    const uniquePaths = new Set(topAi.map((s) => s.path));
    expect(uniquePaths.size).toBe(topAi.length);

    expect(suggestTopRoutes('/totally-unknown-xyz-404', 3)).toEqual([]);
    expect(suggestTopRoutes('/random/nothing', 3)).toEqual([]);
    expect(suggestTopRoutes('/zz', 3)).toEqual([]);
    expect(suggestTopRoutes('/', 3)).toEqual([]);
    expect(suggestClosestRoute('//evil.com/hotspot/1')).toBeNull();
    expect(suggestClosestRoute('/hotspot/%2e%2e/admin')?.path).toBe('/hotspots');
  });
});

describe('Wave 19 URL token extraction', () => {
  it('extracts clean search tokens from broken deep links', () => {
    expect(extractQueryFromPath('/blog/deepseek-mla-attention')).toBe('deepseek mla attention');
    expect(extractQueryFromPath('/articles/2026/05/kv-cache-quantization.html')).toBe(
      'kv cache quantization',
    );
    expect(extractQueryFromPath('/hotspot/1370')).toBe('');
    expect(extractQueryFromPath('/forum/threads/42')).toBe('');
    expect(extractQueryFromPath('/')).toBe('');
    expect(extractQueryFromPath('/posts/alpha-beta-gamma-delta-epsilon-zeta-alpha')).toBe(
      'alpha beta gamma delta epsilon',
    );
  });
});

describe('Wave 19 NotFoundPage embedded SAG2 rescue search', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    mockGetRandomPick.mockReset();
    mockApiGet.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    container.remove();
  });

  const renderAt = async (initialEntry: string) => {
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: [initialEntry] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '*',
                element: React.createElement(NotFoundPage),
              }),
            ),
          ),
        ),
      );
    });
    return root;
  };

  it('prefills query from URL, calls GET /search?q=...&limit=5, and renders sanitized rescue cards', async () => {
    mockApiGet.mockResolvedValueOnce({
      data: {
        engine: 'sag2_fts5',
        took_ms: 11.8,
        articles: [
          {
            id: 77,
            title: 'DeepSeek MLA 注意力机制拆解',
            url: '/articles/77',
            snippet: '低秩键值联合压缩可将 KV Cache 显著降低。',
            score: 12.5,
          },
          {
            id: 88,
            title: '恶意 URL 兜底测试',
            url: 'javascript:alert(1)',
            snippet: '不安全链接必须回退至站内安全相对路径。',
            score: 5.0,
          },
        ],
        hotspots: [
          {
            id: 1370,
            title: 'FlashAttention-3 论文精读',
            url: '/hotspots/1370',
            snippet: '面向 Hopper GPU 的异步流水线优化。',
            score: 9.2,
          },
        ],
        prompts: [
          {
            id: 12,
            title: 'MLA 源码导读提示词',
            url: '/prompts/12',
            snippet: '逐行分析 Multi-Head Latent Attention 实现。',
            score: 4.1,
          },
        ],
        threads: [],
      },
    });

    const root = await renderAt('/blog/deepseek-mla-attention');
    const input = container.querySelector('[data-testid="rescue-search-input"]') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.value).toBe('deepseek mla attention');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(mockApiGet).toHaveBeenCalledTimes(1);
    expect(mockApiGet).toHaveBeenCalledWith(
      '/search',
      expect.objectContaining({
        params: { q: 'deepseek mla attention', limit: 5 },
      }),
    );

    const results = container.querySelector('[data-testid="rescue-search-results"]');
    expect(results).not.toBeNull();
    expect(results?.textContent).toContain('DeepSeek MLA 注意力机制拆解');
    expect(results?.textContent).toContain('FlashAttention-3 论文精读');
    expect(results?.textContent).toContain('MLA 源码导读提示词');
    expect(container.textContent).toContain('11.8ms');
    expect(container.textContent).toContain('sag2_fts5');

    // Verify javascript: URL was sanitized to /articles/88 fallback
    const links = Array.from(results?.querySelectorAll('a') ?? []).map((a) =>
      a.getAttribute('href'),
    );
    expect(links).toContain('/articles/77');
    expect(links).toContain('/hotspots/1370');
    expect(links).toContain('/articles/88');
    expect(links.some((href) => href?.startsWith('javascript:'))).toBe(false);

    await act(async () => {
      root.unmount();
    });
  });

  it('degrades gracefully to offline notice when rescue search fails', async () => {
    mockApiGet.mockRejectedValueOnce(new Error('Network Error'));

    const root = await renderAt('/blog/kv-cache-oom');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });

    expect(container.querySelector('[data-testid="rescue-search-offline"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="rescue-search-results"]')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it('renders empty hint when search succeeds with zero hits and renders static anchor for /llms.txt', async () => {
    mockApiGet.mockResolvedValueOnce({
      data: {
        engine: 'sag2_fts5',
        took_ms: 3.1,
        articles: [],
        hotspots: [],
        prompts: [],
        threads: [],
      },
    });

    const root = await renderAt('/llm.txt');
    const banner = container.querySelector('[data-testid="route-suggestion-banner"]');
    expect(banner).not.toBeNull();
    const staticLink = banner?.querySelector('a[href="/llms.txt"]');
    expect(staticLink).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(container.querySelector('[data-testid="rescue-search-empty"]')).not.toBeNull();

    await act(async () => {
      root.unmount();
    });
  });
});

describe('Wave 19 NotFoundPage hygiene & Rules-of-Hooks guards', () => {
  const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/NotFoundPage.tsx'), 'utf-8');

  it('keeps all React hooks strictly before any early return and bans alert()/dangerouslySetInnerHTML', () => {
    const lines = src.split(/\r?\n/);
    const HOOK_CALL_RE =
      /\buse(?:State|Effect|Memo|Callback|Ref|LayoutEffect|Reducer|Context|Location|Navigate|Toast)\s*(?:<[^>]*>)?\s*\(/;
    const compStart = lines.findIndex((line) =>
      /^const\s+NotFoundPage\s*:\s*React\.FC/.test(line),
    );
    expect(compStart).toBeGreaterThanOrEqual(0);
    let firstEarlyReturnLine = -1;
    for (let i = compStart + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^};/.test(line)) break;
      if (firstEarlyReturnLine === -1 && /^  if\s*\([^)]*\)\s*(?:\{\s*$|return\b)/.test(line)) {
        const snippet = lines.slice(i, i + 4).join('\n');
        if (/\breturn\s*(?:\(|<|null\b)/.test(snippet)) {
          firstEarlyReturnLine = i;
          continue;
        }
      }
      if (firstEarlyReturnLine !== -1 && HOOK_CALL_RE.test(line)) {
        throw new Error(`Hook after early return at line ${i + 1}: ${line.trim()}`);
      }
    }

    expect(src).not.toMatch(/\balert\s*\(/);
    expect(src).not.toContain('dangerouslySetInnerHTML');
  });

  it('contains zero hardcoded server IPs, internal ports, private paths, or secret env names', () => {
    expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(src).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
    expect(src).not.toMatch(/\/data\/blog|\/var\/www|\/etc\/nginx|\/root\/|\/workspace\/corpus/);
    expect(src).not.toMatch(
      /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
    );
  });
});
