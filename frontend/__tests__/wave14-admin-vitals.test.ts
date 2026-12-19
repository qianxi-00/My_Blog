import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockApiGet = vi.fn();
const mockApiPost = vi.fn();

vi.mock('../api/config', () => ({
  default: {
    get: (...args: unknown[]) => mockApiGet(...args),
    post: (...args: unknown[]) => mockApiPost(...args),
  },
}));

vi.mock('../api/stats', () => ({
  getStatsOverview: vi.fn().mockResolvedValue({
    total_articles: 57,
    published_articles: 57,
    draft_articles: 0,
    total_views: 12000,
    today_views: 320,
    today_visitors: 180,
    pending_comments: 0,
    total_ai_calls: 940,
    today_ai_calls: 42,
  }),
  getDailyStats: vi.fn().mockResolvedValue([
    { date: '2026-12-19', total_views: 320, unique_visitors: 180, ai_api_calls: 42 },
  ]),
  getPopularArticles: vi.fn().mockResolvedValue([
    { id: 1, title: 'SAG2 零向量超图检索架构', view_count: 1500 },
  ]),
}));

vi.mock('../api/adminOps', () => ({
  extractApiError: (err: unknown, fallback = '操作失败') =>
    err instanceof Error && err.message ? err.message : fallback,
  getAdminPendingSummary: vi.fn().mockResolvedValue({
    pending_comments: 0,
    pending_articles: 0,
    pending_prompts: 0,
    pending_forum_reports: 0,
    total_pending: 0,
  }),
  getPipelineOverview: vi.fn().mockResolvedValue({
    today_cst: '2026-12-20',
    daily_quota: 50,
    today_counts: { pending: 5, running: 1, done: 44, failed: 0, total: 50 },
    all_job_counts: { pending: 5, running: 1, done: 1000, failed: 3 },
    bank_counts: { pending: 120, used: 900, skipped: 10, total: 1030 },
    daily_7d: [{ date: '2026-12-20', done: 44, failed: 0 }],
    recent_jobs: [],
  }),
  getPublicOverviewCounts: vi.fn().mockResolvedValue({
    articles_count: 57,
    hotspots_count: 1044,
    prompts_count: 37,
    threads_count: 18,
  }),
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    admin: { id: 1, username: 'qianxi', display_name: '千禧', role: 'super_admin' },
  }),
}));

vi.mock('../contexts/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light' }),
}));

vi.mock('../pages/admin/QualityRadarPanel', () => ({
  default: () => React.createElement('div', { 'data-testid': 'mock-quality-radar' }, 'Radar'),
}));

vi.mock('../components/UserAdminPanels', () => ({
  UserArticleReviewPanel: () => React.createElement('div', null, 'UserArticleReviewPanel'),
}));

vi.mock('recharts', () => {
  const EmptyStub = () => React.createElement('div', { 'data-testid': 'recharts-stub' });
  const WrapStub = ({ children }: { children?: React.ReactNode }) =>
    React.createElement('div', null, children);
  return {
    ResponsiveContainer: WrapStub,
    AreaChart: EmptyStub,
    Area: EmptyStub,
    BarChart: EmptyStub,
    Bar: EmptyStub,
    CartesianGrid: EmptyStub,
    Tooltip: EmptyStub,
    XAxis: EmptyStub,
    YAxis: EmptyStub,
  };
});

import { ToastProvider } from '../components/Toast';
import AdminDashboard, {
  DashboardSystemVitals,
  formatBytesCompact,
} from '../pages/AdminDashboard';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function buildMockVitals(overrides: Partial<DashboardSystemVitals> = {}): DashboardSystemVitals {
  return {
    storage: {
      main_db: {
        size_bytes: 52 * 1024 * 1024,
        size_mb: 52.0,
        wal_size_bytes: 4 * 1024 * 1024,
        wal_size_mb: 4.0,
        journal_mode: 'wal',
      },
      sag2: {
        available: true,
        readonly_mode: true,
        size_bytes: 18 * 1024 * 1024,
        size_mb: 18.0,
        journal_mode: 'delete',
        journal_mode_delete_compliant: true,
        documents_count: 1150,
        passages_count: 8920,
        updated_at: '2026-12-20T01:00:00Z',
      },
    },
    quality: {
      hotspot_score_buckets: {
        hall_of_fame_90_plus: 400,
        high_85_89: 350,
        pass_80_84: 150,
        legacy_below_80: 100,
        unscored_count: 20,
        total_published: 1000,
        avg_score: 88.4,
      },
      articles_ai_intro: {
        total_published: 57,
        covered_count: 54,
        coverage_pct: 94.7,
      },
      prompts_purity: {
        total_approved: 37,
        other_count: 0,
        purity_pct: 100.0,
        zero_other_clean: true,
      },
    },
    pipeline_24h: {
      available: true,
      jobs_24h: {
        pending: 6,
        running: 1,
        done: 40,
        polish_pending: 3,
        failed: 0,
        total: 50,
      },
      rework_queue_pending: 2,
      topic_bank: {
        pending: 128,
        used: 920,
        skipped: 12,
        total: 1060,
      },
    },
    static_cache: {
      available: true,
      seo_html_count: 1101,
      seo_articles_count: 57,
      seo_hotspots_count: 1044,
      static_json_count: 1046,
      total_files: 2147,
      home_bootstrap_exists: true,
      hotspots_meta_exists: true,
      latest_updated_at: '2026-12-20T01:10:00Z',
    },
    generated_at: '2026-12-20T09:15:00+08:00',
    scan_ms: 14.2,
    ...overrides,
  };
}

describe('Wave 14 formatBytesCompact helper', () => {
  it('formats byte counts cleanly across B, KB, MB, and GB', () => {
    expect(formatBytesCompact(0)).toBe('0 B');
    expect(formatBytesCompact(512)).toBe('512 B');
    expect(formatBytesCompact(2048)).toBe('2.0 KB');
    expect(formatBytesCompact(5 * 1024 * 1024)).toBe('5.00 MB');
    expect(formatBytesCompact(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');
  });
});

describe('Wave 14 AdminDashboard System Vitals Cockpit', () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    document.title = 'DevLog';
    mockApiGet.mockReset();
    mockApiPost.mockReset();
  });

  afterEach(() => {
    container.remove();
  });

  it('renders telemetry cockpit, SAG2 DELETE green light, 4-tier quality bar, quick links, and supports manual refresh', async () => {
    const initialVitals = buildMockVitals();
    const refreshedVitals = buildMockVitals({
      storage: {
        ...initialVitals.storage,
        sag2: {
          ...initialVitals.storage.sag2,
          journal_mode: 'wal',
          journal_mode_delete_compliant: false,
        },
      },
      quality: {
        ...initialVitals.quality,
        hotspot_score_buckets: {
          hall_of_fame_90_plus: 500,
          high_85_89: 300,
          pass_80_84: 100,
          legacy_below_80: 100,
          unscored_count: 10,
          total_published: 1000,
          avg_score: 89.2,
        },
      },
      pipeline_24h: {
        ...initialVitals.pipeline_24h,
        jobs_24h: {
          ...initialVitals.pipeline_24h.jobs_24h,
          polish_pending: 7,
        },
      },
      scan_ms: 9.8,
    });

    let vitalsCalls = 0;
    mockApiGet.mockImplementation((url: string) => {
      if (url === '/admin/ops/system-vitals') {
        vitalsCalls += 1;
        return Promise.resolve({ data: vitalsCalls === 1 ? initialVitals : refreshedVitals });
      }
      if (url === '/admin/ops/ecosystem-status') {
        return Promise.resolve({
          data: {
            static_cache: {
              seo_articles: { count: 57 },
              seo_hotspots: { count: 1044 },
              content_hotspots: { count: 1044 },
              home_bootstrap: { exists: true, updated_at: '2026-12-20T01:00:00Z' },
              home_bootstrap_updated_at: '2026-12-20T01:00:00Z',
              total_files: 2147,
            },
            sag2_reconciliation: {
              corpus_ready: true,
              total_main: 1150,
              total_sag2: 1150,
              total_abs_diff: 0,
              all_synced: true,
              domains: [],
            },
            research_os: { total_modules: 11, healthy_modules: 11 },
          },
        });
      }
      return Promise.resolve({ data: {} });
    });

    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(MemoryRouter, null, React.createElement(AdminDashboard)),
        ),
      );
    });

    // Dynamic page title via usePageMeta
    expect(document.title).toBe('工作台概览 · 后台管理 · DevLog');

    // Telemetry cockpit rendered
    const cockpit = container.querySelector('[data-testid="system-vitals-cockpit"]');
    expect(cockpit).not.toBeNull();
    expect(cockpit?.textContent).toContain('Research OS 全栈体征与安全红线遥测舱');

    // SAG2 journal_mode=DELETE green badge
    const badge = container.querySelector('[data-testid="sag2-security-badge"]');
    expect(badge?.textContent).toContain('SAG2 journal_mode=DELETE');
    expect(badge?.textContent).toContain('物理只读绿灯');

    // Storage & WAL watermark
    const storageCard = container.querySelector('[data-testid="vitals-storage-card"]');
    expect(storageCard?.textContent).toContain('52.00 MB');
    expect(storageCard?.textContent).toContain('WAL 4.00 MB');
    expect(storageCard?.textContent).toContain('1150 文档');

    // 4-tier quality histogram
    const histogram = container.querySelector('[data-testid="vitals-quality-histogram"]');
    expect(histogram).not.toBeNull();
    expect(container.querySelector('[data-testid="quality-bar-hall_of_fame_90_plus"]')?.getAttribute('style')).toContain('40%');
    expect(container.querySelector('[data-testid="quality-bar-high_85_89"]')?.getAttribute('style')).toContain('35%');
    expect(container.querySelector('[data-testid="quality-bar-pass_80_84"]')?.getAttribute('style')).toContain('15%');
    expect(container.querySelector('[data-testid="quality-bar-legacy_below_80"]')?.getAttribute('style')).toContain('10%');
    expect(container.querySelector('[data-testid="quality-pill-hall_of_fame_90_plus"]')?.textContent).toContain('90+ 殿堂');
    expect(container.querySelector('[data-testid="quality-pill-hall_of_fame_90_plus"]')?.textContent).toContain('400');

    // Pipeline 24h & polish_pending + Static cache
    const pipeCard = container.querySelector('[data-testid="vitals-pipeline-card"]');
    expect(pipeCard?.textContent).toContain('polish_pending 3');
    expect(pipeCard?.textContent).toContain('完成 40');

    const staticCard = container.querySelector('[data-testid="vitals-static-cache-card"]');
    expect(staticCard?.textContent).toContain('2,147 产物');

    // Quick links to /admin/pipeline and /admin/ai-agent
    expect(
      container.querySelector<HTMLAnchorElement>('[data-testid="vitals-link-pipeline"]')?.getAttribute('href'),
    ).toBe('/admin/pipeline');
    expect(
      container.querySelector<HTMLAnchorElement>('[data-testid="vitals-link-ai-agent"]')?.getAttribute('href'),
    ).toBe('/admin/ai-agent');

    // Click manual refresh button -> triggers second GET /admin/ops/system-vitals & updates UI
    const refreshBtn = container.querySelector<HTMLButtonElement>('[data-testid="vitals-refresh-btn"]');
    expect(refreshBtn).not.toBeNull();
    await act(async () => {
      refreshBtn!.click();
    });

    expect(vitalsCalls).toBe(2);
    expect(container.querySelector('[data-testid="vitals-pipeline-card"]')?.textContent).toContain(
      'polish_pending 7',
    );
    expect(
      container.querySelector('[data-testid="quality-bar-hall_of_fame_90_plus"]')?.getAttribute('style'),
    ).toContain('50%');
    // Non-DELETE mode warning renders clearly
    expect(container.querySelector('[data-testid="sag2-security-badge"]')?.textContent).toContain(
      '需切回 DELETE',
    );

    await act(async () => {
      root.unmount();
    });
  });

  it('degrades gracefully when /admin/ops/system-vitals fails without breaking dashboard', async () => {
    mockApiGet.mockImplementation((url: string) => {
      if (url === '/admin/ops/system-vitals') {
        return Promise.reject(new Error('Vitals service temporarily unavailable'));
      }
      return Promise.reject(new Error('offline'));
    });

    const root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          ToastProvider,
          null,
          React.createElement(MemoryRouter, null, React.createElement(AdminDashboard)),
        ),
      );
    });

    const fallback = container.querySelector('[data-testid="vitals-fallback"]');
    expect(fallback).not.toBeNull();
    expect(fallback?.textContent).toContain('Vitals service temporarily unavailable');
    // Top dashboard header still renders cleanly
    expect(container.textContent).toContain('工作台概览');

    await act(async () => {
      root.unmount();
    });
  });
});

describe('Wave 14 AdminDashboard React #310 Hook order & Zero-Alert guards', () => {
  it('has zero Rules-of-Hooks violations, places usePageMeta before return, and zero native alert()', () => {
    const filePath = path.join(FRONTEND_ROOT, 'pages', 'AdminDashboard.tsx');
    const source = fs.readFileSync(filePath, 'utf-8');

    const sf = ts.createSourceFile('AdminDashboard.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const guardedHooks = new Set([
      'useState',
      'useEffect',
      'useMemo',
      'useCallback',
      'useRef',
      'useContext',
      'usePageMeta',
    ]);
    const violations: string[] = [];

    const findHooks = (node: ts.Node, out: string[]) => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        if (ts.isIdentifier(expr) && guardedHooks.has(expr.text)) {
          out.push(expr.text);
        }
      }
      ts.forEachChild(node, (child) => findHooks(child, out));
    };

    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || decl.name.text !== 'AdminDashboard' || !decl.initializer) continue;
        if (!ts.isArrowFunction(decl.initializer) || !ts.isBlock(decl.initializer.body)) continue;
        let seenReturn = false;
        for (const bodyStmt of decl.initializer.body.statements) {
          if (seenReturn) {
            const lateHooks: string[] = [];
            findHooks(bodyStmt, lateHooks);
            for (const h of lateHooks) violations.push(`after-return:${h}`);
          }
          if (ts.isIfStatement(bodyStmt)) {
            const condHooks: string[] = [];
            findHooks(bodyStmt.thenStatement, condHooks);
            if (bodyStmt.elseStatement) findHooks(bodyStmt.elseStatement, condHooks);
            for (const h of condHooks) violations.push(`inside-if:${h}`);
          }
          if (ts.isReturnStatement(bodyStmt)) {
            seenReturn = true;
          }
        }
      }
    }

    expect(violations).toEqual([]);

    const metaIdx = source.indexOf('usePageMeta(');
    const firstReturnIdx = source.search(/\breturn\s*\(/);
    expect(metaIdx).toBeGreaterThan(-1);
    expect(firstReturnIdx).toBeGreaterThan(-1);
    expect(metaIdx).toBeLessThan(firstReturnIdx);

    expect(source).not.toMatch(/\b(?:window\.)?alert\s*\(/);
    expect(source).not.toMatch(/\bwindow\.confirm\s*\(/);
    expect(source).not.toMatch(/\bwindow\.prompt\s*\(/);
  });
});
