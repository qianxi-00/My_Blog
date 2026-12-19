import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import ts from 'typescript';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

beforeAll(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const mockGetSystemHealth = vi.fn();
const mockGetEmailStatus = vi.fn();
const mockGetSag2Status = vi.fn();
const mockApiGet = vi.fn();
const mockGetAllSettings = vi.fn();
const mockGetAdminUsers = vi.fn();
const mockGetAdmins = vi.fn();
const mockGetAdminUsersStats = vi.fn();

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({
    admin: {
      id: 1,
      username: 'qianxi',
      display_name: 'Qian Xi',
      email: 'admin@example.com',
      role: 'super_admin',
    },
    isAuthenticated: true,
    loading: false,
  }),
}));

vi.mock('../api/adminOps', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/adminOps')>();
  return {
    ...actual,
    getSystemHealth: (...args: unknown[]) => mockGetSystemHealth(...args),
    getEmailStatus: (...args: unknown[]) => mockGetEmailStatus(...args),
    getSag2Status: (...args: unknown[]) => mockGetSag2Status(...args),
  };
});

vi.mock('../api/config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/config')>();
  return {
    ...actual,
    default: {
      ...actual.default,
      get: (...args: unknown[]) => mockApiGet(...args),
      post: vi.fn(),
      put: vi.fn(),
      delete: vi.fn(),
    },
  };
});

vi.mock('../api/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/settings')>();
  return {
    ...actual,
    getAllSettings: (...args: unknown[]) => mockGetAllSettings(...args),
    updateSettingsBatch: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock('../api/users', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/users')>();
  return {
    ...actual,
    getAdminUsers: (...args: unknown[]) => mockGetAdminUsers(...args),
    getAdmins: (...args: unknown[]) => mockGetAdmins(...args),
    getAdminUsersStats: (...args: unknown[]) => mockGetAdminUsersStats(...args),
  };
});

import { ToastProvider } from '../components/Toast';
import AdminOps, {
  buildPreflightMarkdownReport,
  evaluateSecurityHeaders,
  PREFLIGHT_ENDPOINTS,
  runPreflightSuite,
} from '../pages/AdminOps';
import AdminAccounts, {
  AuditAccountRecord,
  buildAccountsAuditCsv,
  buildAccountsAuditJson,
  filterAuditAccounts,
  stripSensitiveAccountFields,
  toSafeAuditAccount,
} from '../pages/AdminAccounts';
import Settings, {
  buildRedactedSettingsSnapshot,
  REDACTED_PLACEHOLDER,
  redactSensitiveConfig,
} from '../pages/Settings';
import type { SiteSetting } from '../api/settings';

const FRONTEND_ROOT = path.resolve(__dirname, '..');

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function makeMockResponse(
  body: string,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  const status = init.status ?? 200;
  const headers = new Headers(init.headers || {});
  return {
    ok: status >= 200 && status < 300,
    status,
    headers,
    text: async () => body,
  } as unknown as Response;
}

function makeSampleAccounts(): AuditAccountRecord[] {
  return [
    {
      id: 1,
      username: 'qianxi_root',
      display_name: 'Qian Xi',
      email: 'root@example.com',
      role: 'super_admin',
      is_active: true,
      email_verified: true,
      created_at: '2026-01-01T00:00:00Z',
      last_login_at: '2026-12-19T12:00:00Z',
      // Deliberate sensitive properties that MUST be stripped before export
      access_token: 'jwt-super-secret-token-123',
      password_hash: '$2b$12$hashedpasswordvalue',
      api_secret: 'sk-must-never-leak',
    },
    {
      id: 2,
      username: 'ops_admin',
      display_name: '=HYPERLINK("https://evil.example","Ops Lead")',
      email: '+SUM(A1:A9)@example.com',
      role: 'admin',
      is_active: true,
      email_verified: true,
      created_at: '2026-06-15T08:00:00Z',
      refresh_token: 'refresh-tok-999',
      password: 'plain-password-leak-check',
    },
    {
      id: 3,
      username: 'alice_ml',
      display_name: 'Alice Researcher',
      email: 'alice@research.org',
      role: 'user',
      is_active: true,
      email_verified: true,
      created_at: '2026-10-02T10:30:00Z',
    },
    {
      id: 4,
      username: '@banned_bot',
      display_name: '-2+3 Spammer',
      email: '\t=CMD("calc")@spam.invalid',
      role: 'user',
      is_active: false,
      status: 'banned',
      email_verified: false,
      created_at: '2026-11-11T09:00:00Z',
      secret_key: 'bot-secret-value',
    },
  ];
}

describe('Wave 20 AdminOps 7-endpoint Pre-Flight Smoke Runner & Markdown report', () => {
  it('defines all 7 required public protocol and health endpoints', () => {
    expect(PREFLIGHT_ENDPOINTS.map((e) => e.path)).toEqual([
      '/api/v1/health',
      '/api/v1/search?q=MLA',
      '/llms.txt',
      '/llms-full.txt',
      '/api/v1/feeds/ai-manifest.json',
      '/rss.xml',
      '/sitemap.xml',
    ]);
  });

  it('evaluates security headers accurately including CSP frame-ancestors fallback', () => {
    const strong = evaluateSecurityHeaders({
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'strict-origin-when-cross-origin',
      'strict-transport-security': 'max-age=31536000',
    });
    expect(strong.ok).toBe(true);
    expect(strong.score).toBe(4);
    expect(strong.missing).toEqual([]);

    const cspFallback = evaluateSecurityHeaders({
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
    });
    expect(cspFallback.ok).toBe(true);
    expect(cspFallback.present).toContain('x-frame-options');

    const weak = evaluateSecurityHeaders({
      'referrer-policy': 'no-referrer',
    });
    expect(weak.ok).toBe(false);
    expect(weak.missing).toContain('x-content-type-options');
  });

  it('runs concurrent & sequential 7-endpoint probes capturing status, latency, payload, Weak ETag & failures', async () => {
    const callOrder: string[] = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      callOrder.push(url);

      if (url === '/rss.xml') {
        return makeMockResponse('<rss><channel><title>DevLog</title></channel></rss>', {
          status: 503,
          headers: { 'x-content-type-options': 'nosniff' },
        });
      }
      if (url === '/sitemap.xml') {
        throw new Error('ECONNRESET');
      }
      return makeMockResponse(`payload-for-${url}`, {
        status: 200,
        headers: {
          etag: url.includes('health') ? '"strong-123"' : 'W/"weak-etag-abc123"',
          'content-type': 'text/plain; charset=utf-8',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'SAMEORIGIN',
          'referrer-policy': 'strict-origin-when-cross-origin',
        },
      });
    }) as unknown as typeof fetch;

    const seqProgress: string[] = [];
    const seqResults = await runPreflightSuite('sequential', {
      fetchImpl: mockFetch,
      onProgress: (r) => seqProgress.push(r.path),
    });

    expect(seqResults).toHaveLength(7);
    expect(callOrder).toEqual(PREFLIGHT_ENDPOINTS.map((e) => e.path));
    expect(seqProgress).toEqual(PREFLIGHT_ENDPOINTS.map((e) => e.path));

    const llmsRes = seqResults.find((r) => r.path === '/llms.txt')!;
    expect(llmsRes.ok).toBe(true);
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.isWeakEtag).toBe(true);
    expect(llmsRes.etag).toBe('W/"weak-etag-abc123"');
    expect(llmsRes.payloadBytes).toBeGreaterThan(0);
    expect(llmsRes.latencyMs).toBeGreaterThanOrEqual(0);
    expect(llmsRes.securityHeaders.ok).toBe(true);
    expect(llmsRes.state).toBe('pass');

    const rssRes = seqResults.find((r) => r.path === '/rss.xml')!;
    expect(rssRes.ok).toBe(false);
    expect(rssRes.status).toBe(503);
    expect(rssRes.state).toBe('fail');

    const sitemapRes = seqResults.find((r) => r.path === '/sitemap.xml')!;
    expect(sitemapRes.ok).toBe(false);
    expect(sitemapRes.status).toBeNull();
    expect(sitemapRes.error).toContain('ECONNRESET');
    expect(sitemapRes.state).toBe('fail');

    const md = buildPreflightMarkdownReport(seqResults, {
      generatedAt: '2026-12-20T05:00:00Z',
      mode: 'sequential',
      siteOrigin: 'https://blog.qianxi7988.me',
      health: {
        db_size_bytes: 12 * 1024 * 1024,
        db_journal_mode: 'wal',
        prerendered_articles: 57,
        total_published_articles: 57,
        prerendered_hotspots: 1050,
        total_published_hotspots: 1050,
        cache_backend: 'memory',
      },
    });
    expect(md).toContain('# DevLog 全站开放协议与核心链路巡检报告');
    expect(md).toContain('HTTP 2xx 达标**：5 / 7');
    expect(md).toContain('/api/v1/search?q=MLA');
    expect(md).toContain('/api/v1/feeds/ai-manifest.json');
    expect(md).toContain('Weak `W/"weak-etag-abc123"`');
    expect(md).toContain('❌ FAIL (HTTP 503)');
    expect(md).toContain('ECONNRESET');
    expect(md).toContain('异常与安全头加固建议');
  });
});

describe('Wave 20 Settings recursive redaction snapshot export (.json)', () => {
  it('recursively masks api_key, smtp_password, secret_token, pat and nested objects as [REDACTED]', () => {
    const rawConfig = {
      site_title: 'DevLog',
      api_key: 'sk-super-secret-001',
      smtp_password: 'mail-pass-xyz',
      secret_token: 'tok-987654321',
      coze_pat: 'pat_abcdefg',
      nested: {
        public_host: 'blog.qianxi7988.me',
        DeepSeek_API_Key: 'sk-nested-key',
        smtpConfig: {
          user: 'noreply@example.com',
          pass: 'still-hidden-by-parent-smtp-key',
        },
        credentials: [
          { label: 'primary', access_token: 'tok-arr-1', safe_note: 'keep-me' },
          { label: 'backup', clientSecret: 'sec-arr-2' },
        ],
      },
    };

    const redacted = redactSensitiveConfig(rawConfig);
    expect(redacted.site_title).toBe('DevLog');
    expect(redacted.api_key).toBe(REDACTED_PLACEHOLDER);
    expect(redacted.smtp_password).toBe(REDACTED_PLACEHOLDER);
    expect(redacted.secret_token).toBe(REDACTED_PLACEHOLDER);
    expect(redacted.coze_pat).toBe(REDACTED_PLACEHOLDER);
    expect(redacted.nested.public_host).toBe('blog.qianxi7988.me');
    expect(redacted.nested.DeepSeek_API_Key).toBe(REDACTED_PLACEHOLDER);
    expect(redacted.nested.smtpConfig).toBe(REDACTED_PLACEHOLDER);
    expect(redacted.nested.credentials[0].access_token).toBe(REDACTED_PLACEHOLDER);
    expect(redacted.nested.credentials[0].safe_note).toBe('keep-me');
    expect(redacted.nested.credentials[1].clientSecret).toBe(REDACTED_PLACEHOLDER);

    const serialized = JSON.stringify(redacted);
    expect(serialized).not.toContain('sk-super-secret-001');
    expect(serialized).not.toContain('mail-pass-xyz');
    expect(serialized).not.toContain('tok-987654321');
    expect(serialized).not.toContain('pat_abcdefg');
    expect(serialized).not.toContain('sk-nested-key');
    expect(serialized).not.toContain('tok-arr-1');
    expect(serialized).not.toContain('sec-arr-2');
  });

  it('builds a clean snapshot redacting both flat settings and embedded JSON-string secrets', () => {
    const values: Record<string, string> = {
      site_title: 'DevLog 技术博客',
      allow_comments: 'true',
      api_key: 'sk-top-level-key',
      smtp_password: 'smtp-raw-password',
      secret_token: 'secret-raw-token',
      webhook_json: JSON.stringify({
        endpoint: 'https://hooks.example.com/notify',
        api_key: 'sk-inner-json-key',
        secret_token: 'inner-json-token',
        smtp_password: 'inner-json-smtp-pwd',
      }),
    };
    const rawSettings: SiteSetting[] = [
      { key: 'site_title', value: 'DevLog 技术博客', type: 'string', description: '站点标题' },
      { key: 'api_key', value: 'sk-top-level-key', type: 'string' },
      { key: 'smtp_password', value: 'smtp-raw-password', type: 'string' },
      { key: 'secret_token', value: 'secret-raw-token', type: 'string' },
      { key: 'webhook_json', value: values.webhook_json, type: 'json' },
    ];

    const snapshot = buildRedactedSettingsSnapshot(values, rawSettings, {
      exportedAt: '2026-12-20T05:10:00Z',
      hasUnsavedChanges: false,
    });

    expect(snapshot.settings.site_title).toBe('DevLog 技术博客');
    expect(snapshot.settings.api_key).toBe('[REDACTED]');
    expect(snapshot.settings.smtp_password).toBe('[REDACTED]');
    expect(snapshot.settings.secret_token).toBe('[REDACTED]');
    expect(snapshot.settings.webhook_json).toEqual({
      endpoint: 'https://hooks.example.com/notify',
      api_key: '[REDACTED]',
      secret_token: '[REDACTED]',
      smtp_password: '[REDACTED]',
    });
    expect(snapshot.redacted_count).toBeGreaterThanOrEqual(6);

    const dump = JSON.stringify(snapshot);
    expect(dump).not.toContain('sk-top-level-key');
    expect(dump).not.toContain('smtp-raw-password');
    expect(dump).not.toContain('secret-raw-token');
    expect(dump).not.toContain('sk-inner-json-key');
    expect(dump).not.toContain('inner-json-token');
    expect(dump).not.toContain('inner-json-smtp-pwd');
  });
});

describe('Wave 20 AdminAccounts 0ms instant filter & formula-safe sanitized audit export', () => {
  it('filters accounts instantaneously by keyword, role, and banned status', () => {
    const accounts = makeSampleAccounts();

    expect(filterAuditAccounts(accounts, { role: 'super_admin' }).map((a) => a.id)).toEqual([1]);
    expect(filterAuditAccounts(accounts, { role: 'admin' }).map((a) => a.id)).toEqual([2]);
    expect(filterAuditAccounts(accounts, { role: 'user' }).map((a) => a.id)).toEqual([3, 4]);
    expect(filterAuditAccounts(accounts, { status: 'banned' }).map((a) => a.id)).toEqual([4]);
    expect(filterAuditAccounts(accounts, { status: 'active' }).map((a) => a.id)).toEqual([1, 2, 3]);
    expect(filterAuditAccounts(accounts, { keyword: 'alice' }).map((a) => a.id)).toEqual([3]);
    expect(filterAuditAccounts(accounts, { keyword: '#2' }).map((a) => a.id)).toEqual([2]);
    expect(filterAuditAccounts(accounts, { keyword: '超级管理员' }).map((a) => a.id)).toEqual([1]);
  });

  it('strictly strips token/password/secret fields and neutralizes CSV formula injection payloads', () => {
    const accounts = makeSampleAccounts();

    const stripped = stripSensitiveAccountFields(accounts[0]);
    expect('access_token' in stripped).toBe(false);
    expect('password_hash' in stripped).toBe(false);
    expect('api_secret' in stripped).toBe(false);

    const safe = toSafeAuditAccount(accounts[1]);
    expect(safe.role).toBe('admin');
    expect(safe.role_label).toBe('管理员');
    expect('password' in (safe as unknown as Record<string, unknown>)).toBe(false);
    expect('refresh_token' in (safe as unknown as Record<string, unknown>)).toBe(false);

    const csv = buildAccountsAuditCsv(accounts);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"\'=HYPERLINK(""https://evil.example"",""Ops Lead"")"');
    expect(csv).toContain("'+SUM(A1:A9)@example.com");
    expect(csv).toContain("'@banned_bot");
    expect(csv).toContain("'-2+3 Spammer");
    expect(csv).toContain('"\'\t=CMD(""calc"")@spam.invalid"');
    expect(csv).not.toContain('jwt-super-secret-token-123');
    expect(csv).not.toContain('$2b$12$hashedpasswordvalue');
    expect(csv).not.toContain('sk-must-never-leak');
    expect(csv).not.toContain('plain-password-leak-check');
    expect(csv).not.toContain('refresh-tok-999');
    expect(csv).not.toContain('bot-secret-value');

    const jsonStr = buildAccountsAuditJson(accounts, {
      exportedAt: '2026-12-20T05:15:00Z',
      roleFilter: 'all',
    });
    expect(jsonStr).not.toContain('jwt-super-secret-token-123');
    expect(jsonStr).not.toContain('hashedpasswordvalue');
    expect(jsonStr).not.toContain('plain-password-leak-check');
    expect(jsonStr).not.toContain('refresh-tok-999');
    expect(jsonStr).not.toContain('bot-secret-value');

    const parsed = JSON.parse(jsonStr);
    expect(parsed.summary).toMatchObject({
      total: 4,
      super_admin: 1,
      admin: 1,
      user: 2,
      active: 3,
      banned: 1,
    });
    expect(parsed.accounts).toHaveLength(4);
  });
});

describe('Wave 20 interactive DOM rendering for AdminOps, AdminAccounts & Settings', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;
  const origFetch = globalThis.fetch;
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  beforeEach(() => {
    mockGetSystemHealth.mockReset();
    mockGetEmailStatus.mockReset();
    mockGetSag2Status.mockReset();
    mockApiGet.mockReset();
    mockGetAllSettings.mockReset();
    mockGetAdminUsers.mockReset();
    mockGetAdmins.mockReset();
    mockGetAdminUsersStats.mockReset();

    URL.createObjectURL = vi.fn(() => 'blob:mock-wave20-download');
    URL.revokeObjectURL = vi.fn();

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
    globalThis.fetch = origFetch;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    vi.restoreAllMocks();
  });

  it('AdminOps renders Pre-Flight Smoke Runner, probes 7 endpoints, and exports .md report', async () => {
    mockGetSystemHealth.mockResolvedValue({
      db_size_bytes: 8 * 1024 * 1024,
      db_journal_mode: 'wal',
      prerendered_articles: 50,
      total_published_articles: 50,
      prerendered_hotspots: 900,
      total_published_hotspots: 900,
      cache_backend: 'memory',
    });
    mockGetEmailStatus.mockResolvedValue({
      configured: true,
      host: 'smtp.example.com',
      port: 465,
      from_email: 'noreply@example.com',
      from_name: 'DevLog',
      mode: 'SSL',
      user_masked: 'no***@example.com',
    });
    mockGetSag2Status.mockResolvedValue({
      corpus_ready: true,
      passage_count: 12000,
      doc_counts: { articles: 57, hotspots: 1050 },
      term_count: 85000,
      db_size_mb: 14.5,
      jev_configured: true,
      sandbox_healthy: true,
    });
    mockApiGet.mockRejectedValue(new Error('optional eco'));

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      return makeMockResponse(`ok:${url}`, {
        status: 200,
        headers: {
          etag: 'W/"etag-v20"',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'DENY',
          'referrer-policy': 'strict-origin-when-cross-origin',
        },
      });
    }) as unknown as typeof fetch;

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/ops'] },
          React.createElement(ToastProvider, null, React.createElement(AdminOps)),
        ),
      );
    });

    expect(document.title).toBe('运维与系统诊断 · DevLog 后台');
    const runner = container!.querySelector('[data-testid="ops-preflight-runner"]');
    expect(runner).toBeTruthy();

    await act(async () => {
      container!.querySelector<HTMLButtonElement>('[data-testid="preflight-run-btn"]')!.click();
    });

    expect(globalThis.fetch).toHaveBeenCalledTimes(7);
    const summaryStrip = container!.querySelector('[data-testid="preflight-summary-strip"]');
    expect(summaryStrip?.textContent).toContain('7 / 7');
    expect(summaryStrip?.textContent).toContain('7 项');

    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>('[data-testid="preflight-export-md-btn"]')!
        .click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  it('AdminAccounts filters accounts in 0ms by keyword & role and triggers sanitized CSV/JSON exports', async () => {
    const accounts = makeSampleAccounts();
    mockGetAdminUsers.mockResolvedValue({
      data: accounts,
      total: accounts.length,
      total_pages: 1,
    });
    mockGetAdmins.mockResolvedValue(accounts.slice(0, 2));
    mockGetAdminUsersStats.mockResolvedValue({
      total: 4,
      regular: 2,
      admins: 2,
      banned: 1,
      today_new: 0,
      pending_articles: 0,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/accounts'] },
          React.createElement(ToastProvider, null, React.createElement(AdminAccounts)),
        ),
      );
    });

    expect(document.title).toBe('用户与权限 · DevLog 后台');

    // Filter by role=admin -> shows Ops Lead, hides Alice Researcher
    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>('[data-testid="accounts-role-filter-admin"]')!
        .click();
    });
    const preview = container!.querySelector('[data-testid="accounts-audit-preview-table"]');
    expect(preview?.textContent).toContain('ops_admin');
    expect(preview?.textContent).not.toContain('alice_ml');

    // Reset and search by keyword "alice"
    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>('[data-testid="accounts-instant-reset-btn"]')!
        .click();
    });
    const searchInput = container!.querySelector<HTMLInputElement>(
      '[data-testid="accounts-instant-search"]',
    )!;
    await act(async () => {
      setInputValue(searchInput, 'alice');
    });
    expect(container!.querySelector('[data-testid="accounts-audit-preview-table"]')?.textContent).toContain(
      'alice_ml',
    );

    // Export CSV & JSON
    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>('[data-testid="accounts-export-csv-btn"]')!
        .click();
      container!
        .querySelector<HTMLButtonElement>('[data-testid="accounts-export-json-btn"]')!
        .click();
    });
    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it('Settings exports redacted configuration snapshot (.json) masking sensitive keys', async () => {
    mockGetAllSettings.mockResolvedValue([
      { key: 'site_title', value: 'DevLog', type: 'string' },
      { key: 'api_key', value: 'sk-do-not-expose', type: 'string' },
      { key: 'smtp_password', value: 'smtp-secret-999', type: 'string' },
      { key: 'secret_token', value: 'tok-secret-888', type: 'string' },
    ]);

    let capturedBlob: Blob | null = null;
    URL.createObjectURL = vi.fn((obj: Blob | MediaSource) => {
      if (obj instanceof Blob) capturedBlob = obj;
      return 'blob:mock-settings-snapshot';
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/admin/settings'] },
          React.createElement(ToastProvider, null, React.createElement(Settings)),
        ),
      );
    });

    expect(document.title).toBe('站点设置 · DevLog 后台');

    await act(async () => {
      container!
        .querySelector<HTMLButtonElement>('[data-testid="settings-export-snapshot-btn"]')!
        .click();
    });

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(capturedBlob).not.toBeNull();
    const capturedBlobText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
      reader.readAsText(capturedBlob!);
    });
    const parsed = JSON.parse(capturedBlobText);
    expect(parsed.settings.site_title).toBe('DevLog');
    expect(parsed.settings.api_key).toBe('[REDACTED]');
    expect(parsed.settings.smtp_password).toBe('[REDACTED]');
    expect(parsed.settings.secret_token).toBe('[REDACTED]');
    expect(capturedBlobText).not.toContain('sk-do-not-expose');
    expect(capturedBlobText).not.toContain('smtp-secret-999');
    expect(capturedBlobText).not.toContain('tok-secret-888');
  });
});

describe('Wave 20 AST Rules-of-Hooks (React #310), zero-alert, title & flex-wrap guards', () => {
  const TARGETS: Array<{ file: string; title: string }> = [
    { file: 'AdminOps.tsx', title: '运维与系统诊断 · DevLog 后台' },
    { file: 'AdminAccounts.tsx', title: '用户与权限 · DevLog 后台' },
    { file: 'Settings.tsx', title: '站点设置 · DevLog 后台' },
  ];
  const HOOK_NAMES = new Set([
    'useState',
    'useEffect',
    'useMemo',
    'useCallback',
    'useRef',
    'useContext',
    'usePageMeta',
  ]);

  function scanHooksAst(fileName: string, source: string): string[] {
    const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const violations: string[] = [];

    const collectDirectHooks = (node: ts.Node, out: string[]) => {
      if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
      if (ts.isCallExpression(node)) {
        const expr = node.expression;
        if (ts.isIdentifier(expr) && HOOK_NAMES.has(expr.text)) out.push(expr.text);
      }
      ts.forEachChild(node, (child) => collectDirectHooks(child, out));
    };

    const hasDirectReturn = (node: ts.Node): boolean => {
      let found = false;
      const walk = (n: ts.Node) => {
        if (found || ts.isFunctionLike(n) || ts.isClassLike(n)) return;
        if (ts.isReturnStatement(n)) {
          found = true;
          return;
        }
        ts.forEachChild(n, walk);
      };
      walk(node);
      return found;
    };

    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      for (const decl of stmt.declarationList.declarations) {
        if (!ts.isIdentifier(decl.name) || !/^[A-Z]/.test(decl.name.text) || !decl.initializer) continue;
        if (!ts.isArrowFunction(decl.initializer) || !ts.isBlock(decl.initializer.body)) continue;
        let seenReturn = false;
        for (const s of decl.initializer.body.statements) {
          if (seenReturn) {
            const hooks: string[] = [];
            collectDirectHooks(s, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:after-return:${h}`);
          }
          if (ts.isIfStatement(s)) {
            const hooks: string[] = [];
            collectDirectHooks(s.thenStatement, hooks);
            if (s.elseStatement) collectDirectHooks(s.elseStatement, hooks);
            for (const h of hooks) violations.push(`${decl.name.text}:inside-if:${h}`);
            if (hasDirectReturn(s)) seenReturn = true;
          } else if (ts.isReturnStatement(s)) {
            seenReturn = true;
          }
        }
      }
    }
    return violations;
  }

  for (const { file, title } of TARGETS) {
    it(`${file} obeys Rules-of-Hooks, has zero native alert/confirm/prompt, keeps dynamic title & flex-wrap actions`, () => {
      const source = fs.readFileSync(path.join(FRONTEND_ROOT, 'pages', file), 'utf8');
      expect(scanHooksAst(file, source)).toEqual([]);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)?alert\s*\(/);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)confirm\s*\(/);
      expect(source).not.toMatch(/\b(?:window\.|globalThis\.)prompt\s*\(/);
      expect(source).toContain(`document.title = '${title}'`);
      expect(source).toContain('document.title = prevTitle');
      expect(source).toContain('flex flex-wrap items-center gap-2');
    });
  }
});
