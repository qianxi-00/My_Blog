import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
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

vi.mock('../api/config', () => ({
  API_BASE_URL: '',
  default: {
    get: vi.fn((url: string) => {
      if (url.includes('/stats/observatory')) {
        return Promise.resolve({
          data: {
            sag2: {
              available: true,
              engine: {
                paper: 'arXiv:2610.22588v2',
                architecture: 'Agentic-SAG2',
                index_backend: 'SQLite FTS5',
                isolation: 'Physical Read-Only Sandbox (?mode=ro)',
              },
              journal_mode: 'DELETE',
              documents_count: 1350,
              passages_count: 9200,
              vocabulary_size: 46000,
              fts_indexed: true,
              overall_coverage_pct: 99.6,
              domains: [],
              last_indexed_at: '2026-12-20T00:00:00Z',
            },
            content_engine: {
              version: 'Anti-Slop v3',
              scored_total: 1240,
              avg_review_score: 91.1,
              pass_rate_85_pct: 99.1,
              score_histogram: [
                { bucket: '95-100', count: 320, pct: 25.8 },
                { bucket: '90-94', count: 640, pct: 51.6 },
              ],
              daily_7d: [{ date: '2026-12-20', label: '12-20', count: 42, avg_score: 91.4 }],
              avg_daily_output_7d: 45,
              avg_score_7d: 91.4,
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
                hotspots: 1280,
                prompts: 37,
                forum_threads: 14,
                comments: 42,
                total_assets: 1388,
              },
              protocols: [
                { id: 'rss', name: 'RSS 2.0 Feed', path: '/feed.xml', format: 'application/rss+xml', description: 'RSS', status: 'active' },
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

import { ToastProvider } from '../components/Toast';
import Observatory, {
  ETAG_BENCHMARK_ENDPOINTS,
  computeBandwidthSavedPct,
  computeLatencyDeltaPct,
  formatByteSize,
  probeSingleEtagEndpoint,
  runEtagBenchmarkMatrix,
  summarizeEtagBenchmark,
} from '../pages/Observatory';

afterEach(() => {
  vi.restoreAllMocks();
});

const OBSERVATORY_SOURCE_PATH = path.resolve(__dirname, '../pages/Observatory.tsx');
const GUARDED_HOOKS = new Set([
  'useState',
  'useEffect',
  'useMemo',
  'useCallback',
  'useRef',
  'useContext',
  'usePageMeta',
  'useToast',
]);
const ALERT_RECEIVERS = new Set(['window', 'globalThis', 'self', 'frames']);

function scanObservatoryAstGuards(source: string) {
  const sf = ts.createSourceFile(
    'Observatory.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const hookViolations: string[] = [];
  const alertViolations: string[] = [];

  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const getHookName = (expr: ts.Expression): string | null => {
    if (ts.isIdentifier(expr) && GUARDED_HOOKS.has(expr.text)) return expr.text;
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'React' &&
      GUARDED_HOOKS.has(expr.name.text)
    ) {
      return `React.${expr.name.text}`;
    }
    return null;
  };

  const hasDirectReturn = (node: ts.Node): boolean => {
    let found = false;
    const walk = (cur: ts.Node) => {
      if (found || ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isReturnStatement(cur)) {
        found = true;
        return;
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return found;
  };

  const collectDirectHooks = (node: ts.Node): Array<{ name: string; line: number }> => {
    const out: Array<{ name: string; line: number }> = [];
    const walk = (cur: ts.Node) => {
      if (ts.isFunctionLike(cur) || ts.isClassLike(cur)) return;
      if (ts.isCallExpression(cur)) {
        const h = getHookName(cur.expression);
        if (h) out.push({ name: h, line: lineOf(cur) });
      }
      ts.forEachChild(cur, walk);
    };
    walk(node);
    return out;
  };

  const checkComponentBlock = (name: string, body: ts.Block) => {
    let seenEarlyReturnLine: number | null = null;
    for (const stmt of body.statements) {
      const hooksInStmt = collectDirectHooks(stmt);
      if (seenEarlyReturnLine !== null && hooksInStmt.length > 0) {
        for (const h of hooksInStmt) {
          hookViolations.push(`${name}: ${h.name} at L${h.line} after early return at L${seenEarlyReturnLine}`);
        }
      }
      if (ts.isIfStatement(stmt) || ts.isSwitchStatement(stmt) || ts.isForStatement(stmt) || ts.isWhileStatement(stmt)) {
        for (const h of hooksInStmt) {
          hookViolations.push(`${name}: conditional/loop hook ${h.name} at L${h.line}`);
        }
      }
      if (seenEarlyReturnLine === null && (ts.isReturnStatement(stmt) || hasDirectReturn(stmt))) {
        seenEarlyReturnLine = lineOf(stmt);
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (ts.isIdentifier(callee) && callee.text === 'alert') {
        alertViolations.push(`alert() at L${lineOf(node)}`);
      } else if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === 'alert' &&
        ts.isIdentifier(callee.expression) &&
        ALERT_RECEIVERS.has(callee.expression.text)
      ) {
        alertViolations.push(`${callee.expression.text}.alert() at L${lineOf(node)}`);
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && /^[A-Z]/.test(node.name.text) && node.initializer) {
      if ((ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) && ts.isBlock(node.initializer.body)) {
        checkComponentBlock(node.name.text, node.initializer.body);
      }
    } else if (ts.isFunctionDeclaration(node) && node.name && /^[A-Z]/.test(node.name.text) && node.body) {
      checkComponentBlock(node.name.text, node.body);
    }
    ts.forEachChild(node, visit);
  };

  visit(sf);
  return { hookViolations, alertViolations };
}

describe('Wave 15: /observatory HTTP 304 Zero-Copy Cache Matrix Benchmark', () => {
  it('computes bandwidth savings, latency delta, byte labels, and aggregate summary accurately', () => {
    expect(computeBandwidthSavedPct(10000, 0)).toBe(100);
    expect(computeBandwidthSavedPct(10000, 100)).toBe(99);
    expect(computeBandwidthSavedPct(10000, 10000)).toBe(0);
    expect(computeBandwidthSavedPct(0, 0)).toBe(0);

    expect(computeLatencyDeltaPct(40, 10)).toBe(75);
    expect(computeLatencyDeltaPct(20, 25)).toBe(-25);
    expect(computeLatencyDeltaPct(0, 10)).toBeNull();
    expect(computeLatencyDeltaPct(20, null)).toBeNull();

    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(15360)).toBe('15.0 KB');
    expect(formatByteSize(2 * 1024 * 1024)).toBe('2.00 MB');

    expect(ETAG_BENCHMARK_ENDPOINTS.map((e) => e.path)).toEqual([
      '/api/v1/search?q=MLA',
      '/api/v1/hotspots?page=1&page_size=5',
      '/api/v1/articles/featured',
      '/api/v1/forum/leaderboard',
      '/api/v1/radar/overview',
      '/api/v1/stats/observatory',
    ]);
  });

  it('probes 200 OK -> If-None-Match 304 Not Modified cleanly and handles missing ETag / errors', async () => {
    const etagMap: Record<string, string> = {
      '/api/v1/radar/overview': 'W/"a1b2c3d4e5f60708"',
    };
    const mockFetch = vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      const inm = headers.get('if-none-match');

      if (url === '/api/v1/radar/overview') {
        if (inm === etagMap[url]) {
          return Promise.resolve(
            new Response(null, {
              status: 304,
              headers: {
                etag: etagMap[url],
                'cache-control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
              },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ summary: { total_blips: 32 }, payload: 'x'.repeat(2048) }), {
            status: 200,
            headers: {
              'content-type': 'application/json',
              etag: etagMap[url],
              'cache-control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=600',
            },
          }),
        );
      }

      if (url === '/api/v1/no-etag') {
        return Promise.resolve(new Response('{"ok":true}', { status: 200 }));
      }

      return Promise.reject(new TypeError('network down'));
    }) as unknown as typeof fetch;

    const okRow = await probeSingleEtagEndpoint(
      { id: 'radar', label: 'AI 技术雷达全景', path: '/api/v1/radar/overview', category: '趋势雷达' },
      mockFetch,
      '',
    );
    expect(okRow.coldStatus).toBe(200);
    expect(okRow.warmStatus).toBe(304);
    expect(okRow.is304).toBe(true);
    expect(okRow.coldBytes).toBeGreaterThan(2048);
    expect(okRow.warmBytes).toBe(0);
    expect(okRow.bandwidthSavedPct).toBe(100);
    expect(okRow.etag).toBe('W/"a1b2c3d4e5f60708"');

    const noEtagRow = await probeSingleEtagEndpoint(
      { id: 'no-etag', label: 'No ETag', path: '/api/v1/no-etag', category: 'Test' },
      mockFetch,
      '',
    );
    expect(noEtagRow.is304).toBe(false);
    expect(noEtagRow.error).toContain('ETag');

    const errRow = await probeSingleEtagEndpoint(
      { id: 'broken', label: 'Broken', path: '/api/v1/broken', category: 'Test' },
      mockFetch,
      '',
    );
    expect(errRow.is304).toBe(false);
    expect(errRow.coldStatus).toBe(0);
    expect(errRow.error).toContain('network down');

    const summary = summarizeEtagBenchmark([okRow, noEtagRow], 2);
    expect(summary).not.toBeNull();
    expect(summary!.hit304Count).toBe(1);
    expect(summary!.total).toBe(2);
    expect(summary!.overallBandwidthSavedPct).toBeGreaterThan(99);
  });

  it('renders 304 cache matrix in Observatory, transitions 200 -> 304 on click, and preserves Wave 9/12 probes', async () => {
    const requestLog: Array<{ url: string; inm: string | null }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        const inm = headers.get('if-none-match');
        requestLog.push({ url, inm });

        const tag = `W/"${Buffer.from(url).toString('hex').slice(0, 16)}"`;
        if (inm === tag) {
          return Promise.resolve(
            new Response(null, {
              status: 304,
              headers: {
                etag: tag,
                'cache-control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
              },
            }),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ endpoint: url, data: 'A'.repeat(4096) }), {
            status: 200,
            headers: {
              'content-type': 'application/json',
              etag: tag,
              'cache-control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
            },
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

    // Preserves Wave 9 FTS5 latency probe & Wave 12 6-protocol probe
    expect(container.querySelector('[data-observatory-probe="1"]')).not.toBeNull();
    expect(container.querySelector('[data-observatory-protocol-probe="1"]')).not.toBeNull();

    // Renders Wave 15 HTTP 304 benchmark matrix with all 6 endpoints
    const matrix = container.querySelector('[data-observatory-etag-matrix="1"]');
    expect(matrix).not.toBeNull();
    expect(matrix?.textContent).toContain('全站 HTTP 304 零拷贝缓存矩阵实时基准台');
    for (const ep of ETAG_BENCHMARK_ENDPOINTS) {
      expect(container.querySelector(`[data-etag-endpoint="${ep.path}"]`)).not.toBeNull();
    }

    const runBtn = container.querySelector('[data-observatory-etag-run="1"]') as HTMLButtonElement;
    expect(runBtn).not.toBeNull();

    await act(async () => {
      runBtn.click();
    });
    // Drain sequential promises across all 6 endpoints (12 fetches)
    for (let i = 0; i < 16; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }

    expect(requestLog).toHaveLength(12);
    for (const ep of ETAG_BENCHMARK_ENDPOINTS) {
      const pair = requestLog.filter((r) => r.url === ep.path);
      expect(pair).toHaveLength(2);
      expect(pair[0].inm).toBeNull();
      expect(pair[1].inm).toMatch(/^W\/"/);
    }

    const hitBadges = container.querySelectorAll('[data-etag-status="304"]');
    expect(hitBadges).toHaveLength(6);

    const summaryEl = container.querySelector('[data-observatory-etag-summary="1"]');
    expect(summaryEl).not.toBeNull();
    expect(summaryEl?.textContent).toContain('6/6');
    expect(container.querySelector('[data-observatory-etag-saved-pct="1"]')?.textContent).toBe('100%');

    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('passes TypeScript AST guards for React #310 top-level Hooks order and zero native alert()', () => {
    const source = fs.readFileSync(OBSERVATORY_SOURCE_PATH, 'utf-8');
    const { hookViolations, alertViolations } = scanObservatoryAstGuards(source);
    expect(hookViolations).toEqual([]);
    expect(alertViolations).toEqual([]);

    // Sanity check runEtagBenchmarkMatrix helper export directly
    expect(typeof runEtagBenchmarkMatrix).toBe('function');
  });
});
