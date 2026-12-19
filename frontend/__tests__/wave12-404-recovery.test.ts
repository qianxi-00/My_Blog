import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockGetRandomPick = vi.fn();

vi.mock('../api/stats', () => ({
  getRandomPick: (...args: unknown[]) => mockGetRandomPick(...args),
}));

import { ToastProvider } from '../components/Toast';
import NotFoundPage, { suggestClosestRoute } from '../pages/NotFoundPage';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

describe('Wave 12 suggestClosestRoute engine', () => {
  it('resolves all required singular/plural and alias routes accurately', () => {
    const cases: Array<[string, string]> = [
      ['/hotspot/1370', '/hotspots/1370'],
      ['/hotspot/1370/', '/hotspots/1370'],
      ['/HOTSPOT/1370', '/hotspots/1370'],
      ['/hotspot', '/hotspots'],
      ['/prompt/28', '/prompts/28'],
      ['/prompt', '/prompts'],
      ['/paper', '/papers'],
      ['/calc', '/calculators'],
      ['/calculator', '/calculators'],
      ['/book', '/collections'],
      ['/books', '/collections'],
      ['/graph', '/constellation'],
      ['/sandbox', '/lab'],
      ['/playground', '/lab'],
      ['/roadmap', '/roadmaps'],
      ['/benchmark', '/benchmarks'],
      ['/rss', '/digest'],
      ['/wiki', '/glossary'],
      ['/forum/thread/42', '/forum/threads/42'],
    ];

    for (const [input, expected] of cases) {
      const result = suggestClosestRoute(input);
      expect(result, `Expected suggestion for ${input}`).not.toBeNull();
      expect(result?.path).toBe(expected);
    }
  });

  it('infers fuzzy typo corrections while avoiding false positives', () => {
    expect(suggestClosestRoute('/hotspost/1370')?.path).toBe('/hotspots/1370');
    expect(suggestClosestRoute('/promtps/28')?.path).toBe('/prompts/28');
    expect(suggestClosestRoute('/glossry')?.path).toBe('/glossary');
    expect(suggestClosestRoute('/calculater')?.path).toBe('/calculators');

    // Unknown garbage paths should not fabricate suggestions
    expect(suggestClosestRoute('/totally-unknown-xyz-404')).toBeNull();
    expect(suggestClosestRoute('/random/nothing')).toBeNull();
    expect(suggestClosestRoute('/zz')).toBeNull();
    expect(suggestClosestRoute('/')).toBeNull();
  });

  it('sanitizes traversal and malformed protocol-like paths safely', () => {
    const traversal = suggestClosestRoute('/hotspot/%2e%2e/admin');
    expect(traversal?.path).toBe('/hotspots');
    expect(traversal?.path).not.toContain('..');

    const doubleSlash = suggestClosestRoute('//evil.com/hotspot/1');
    expect(doubleSlash).toBeNull();

    const withQuery = suggestClosestRoute('/calc?tab=kv');
    expect(withQuery?.path).toBe('/calculators');
  });

  it('converges extra nested segments under valid prefixes back to canonical route', () => {
    expect(suggestClosestRoute('/hotspots/1370/extra')?.path).toBe('/hotspots/1370');
    expect(suggestClosestRoute('/papers/unknown-sub')?.path).toBe('/papers');
  });
});

describe('Wave 12 NotFoundPage component', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    document.title = 'DevLog';
    mockGetRandomPick.mockReset();
  });

  afterEach(() => {
    container.remove();
  });

  it('displays suggestion banner, updates document.title, and restores on unmount', async () => {
    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/hotspot/1370'] },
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

    expect(document.title).toBe('页面未找到 (404) · DevLog');
    const banner = container.querySelector('[data-testid="route-suggestion-banner"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('你是不是想访问');
    expect(banner?.textContent).toContain('/hotspots/1370');
    const cta = banner?.querySelector('a[href="/hotspots/1370"]');
    expect(cta).not.toBeNull();

    for (const corePath of ['/articles', '/hotspots', '/prompts', '/papers']) {
      expect(container.querySelector(`a[href="${corePath}"]`)).not.toBeNull();
    }

    await act(async () => {
      root.unmount();
    });
    expect(document.title).toBe('DevLog');
  });

  it('dispatches cmd-palette-open event when search button is clicked', async () => {
    const root = createRoot(container);
    const listener = vi.fn();
    window.addEventListener('cmd-palette-open', listener);

    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/totally-unknown-xyz-404'] },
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

    expect(container.querySelector('[data-testid="route-suggestion-banner"]')).toBeNull();

    const searchBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('全站检索'),
    );
    expect(searchBtn).toBeDefined();

    await act(async () => {
      searchBtn?.click();
    });
    expect(listener).toHaveBeenCalledTimes(1);

    window.removeEventListener('cmd-palette-open', listener);
    await act(async () => {
      root.unmount();
    });
  });

  it('navigates via getRandomPick when clicking random roam button', async () => {
    mockGetRandomPick.mockResolvedValueOnce({
      type: 'article',
      id: 99,
      title: 'KV Cache 深度拆解',
      url: '/articles/99',
    });

    const LocationProbe: React.FC = () => {
      const loc = useLocation();
      return React.createElement('div', { 'data-testid': 'loc' }, loc.pathname);
    };

    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/unknown-route-abc'] },
            React.createElement(LocationProbe),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/articles/:id',
                element: React.createElement('div', null, 'article-99'),
              }),
              React.createElement(Route, {
                path: '*',
                element: React.createElement(NotFoundPage),
              }),
            ),
          ),
        ),
      );
    });

    const roamBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('随机漫游'),
    );
    expect(roamBtn).toBeDefined();

    await act(async () => {
      roamBtn?.click();
    });

    expect(mockGetRandomPick).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[data-testid="loc"]')?.textContent).toBe('/articles/99');

    await act(async () => {
      root.unmount();
    });
  });
});

describe('Wave 12 App routing & hygiene checks', () => {
  it('mounts lazy NotFoundPage on wildcard route inside PublicLayout', () => {
    const appSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'App.tsx'), 'utf-8');
    expect(appSrc).toContain("lazyWithRetry(() => import('./pages/NotFoundPage'))");
    expect(appSrc).toContain('<Route path="*" element={<NotFoundPage />} />');
    expect(appSrc).not.toContain('<Navigate to="/" replace />');
  });

  it('ensures zero React hooks after early return in NotFoundPage.tsx', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/NotFoundPage.tsx'), 'utf-8');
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
  });

  it('contains zero IPs, internal ports, private paths, or secret env names in NotFoundPage.tsx', () => {
    const src = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages/NotFoundPage.tsx'), 'utf-8');
    expect(src).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
    expect(src).not.toMatch(/:(?:7860|7865|8000|3425|3001)\b/);
    expect(src).not.toMatch(/\/data\/blog|\/var\/www|\/etc\/nginx|\/root\/|\/workspace\/corpus/);
    expect(src).not.toMatch(
      /JWT_SECRET_KEY|DEEPSEEK_API_KEY|ANYSEARCH_API_KEYS|SILICONFLOW_API_KEY|PADDLEOCR_API_TOKEN|X-Sandbox-Token|runtime\.env|coze\.env/,
    );
  });
});
