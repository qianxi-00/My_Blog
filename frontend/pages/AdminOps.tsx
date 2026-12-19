import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import {
  Activity,
  AlertTriangle,
  Bot,
  Box,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  Database,
  Download,
  ExternalLink,
  FileCode2,
  HardDrive,
  Layers,
  Lock,
  Mail,
  Play,
  Radio,
  RefreshCw,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
  Zap,
} from 'lucide-react';
import api from '../api/config';
import {
  EmailStatusResponse,
  extractApiError,
  getEmailStatus,
  getSag2Status,
  getSystemHealth,
  rebuildSag2,
  refreshSiteCache,
  Sag2StatusResponse,
  sendTestEmail,
  SystemHealthResponse,
} from '../api/adminOps';
import {
  AdminBadge,
  AdminCard,
  AdminPageHeader,
  AdminStatCard,
} from '../components/admin/AdminPrimitives';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { Skeleton } from '../components/Skeleton';

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function calcCoverage(done: number, total: number): number {
  if (!total || total <= 0) return 100;
  return Math.min(100, Math.round((done / total) * 100));
}

function formatIsoTime(raw?: string | null): string {
  if (!raw) return '尚未构建';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('zh-CN');
}

const DOC_TYPE_LABELS: Record<string, string> = {
  articles: '原创文章',
  article: '原创文章',
  hotspots: '前沿热点',
  hotspot: '前沿热点',
  prompts: '提示词库',
  prompt: '提示词库',
  forum: '社区论坛',
  forum_threads: '社区论坛',
  comments: '精选评论',
  comment: '精选评论',
};

type ExtendedSag2Status = Sag2StatusResponse & {
  jev_model?: string;
};

interface StaticSubdirStat {
  count: number;
  gz_count: number;
  total_bytes: number;
  updated_at?: string | null;
}

interface StaticFileStat {
  exists: boolean;
  gz_exists: boolean;
  size_bytes: number;
  updated_at?: string | null;
}

interface Sag2DomainReconciliation {
  domain: 'article' | 'hotspot' | 'prompt' | 'forum' | string;
  label: string;
  main_count: number;
  sag2_count: number;
  diff: number;
  abs_diff: number;
  synced: boolean;
  sync_rate_pct: number;
  status: 'synced' | 'drift' | 'not_built' | string;
}

interface EcosystemStatusResponse {
  static_cache: {
    base_dir_exists: boolean;
    seo_articles: StaticSubdirStat;
    seo_hotspots: StaticSubdirStat;
    content_hotspots: StaticSubdirStat;
    content_articles: StaticSubdirStat;
    home_bootstrap: StaticFileStat;
    hotspots_meta: StaticFileStat;
    home_bootstrap_updated_at?: string | null;
    hotspots_meta_updated_at?: string | null;
    total_files: number;
  };
  sag2_reconciliation: {
    corpus_ready: boolean;
    readonly_mode: boolean;
    journal_mode?: string | null;
    updated_at?: string | null;
    total_passages: number;
    vocab_size: number;
    total_main: number;
    total_sag2: number;
    total_abs_diff: number;
    all_synced: boolean;
    overall_status: 'synced' | 'drift' | 'not_built' | string;
    domains: Sag2DomainReconciliation[];
  };
  research_os: {
    total_modules: number;
    healthy_modules: number;
    local_cache_entries: number;
    local_cache_bytes: number;
    modules: Array<{ key: string; label: string; route: string; healthy: boolean }>;
    open_protocols: Array<{ key: string; label: string; path: string; healthy: boolean }>;
  };
  generated_at?: string;
  scan_ms?: number;
}

interface RefreshStaticCacheResponse {
  checked: number;
  updated: number;
  created_from_bodies?: number;
  unchanged?: number;
  skipped_missing?: number;
  seo_refreshed?: number;
  errors?: number;
  globals_refreshed: boolean;
  local_cache_cleared?: boolean;
  elapsed_ms: number;
  refreshed_at?: string;
  message?: string;
}

// ============================================================================
// Wave 20: Pre-Flight Smoke Runner (7 Core Public Protocols & Health Probes)
// ============================================================================

export type PreFlightMode = 'concurrent' | 'sequential';

export interface PreFlightEndpointSpec {
  id: string;
  label: string;
  path: string;
  category: string;
  expectEtag: boolean;
}

export interface SecurityHeadersAudit {
  ok: boolean;
  score: number;
  total: number;
  present: string[];
  missing: string[];
  details: Record<string, string | null>;
}

export interface PreFlightProbeResult {
  id: string;
  label: string;
  path: string;
  category: string;
  expectEtag: boolean;
  state: 'idle' | 'running' | 'pass' | 'warn' | 'fail';
  status: number | null;
  ok: boolean;
  latencyMs: number | null;
  payloadBytes: number | null;
  etag: string | null;
  isWeakEtag: boolean;
  contentType: string | null;
  cacheControl: string | null;
  securityHeaders: SecurityHeadersAudit;
  checkedAt: string | null;
  error?: string | null;
}

export const PREFLIGHT_ENDPOINTS: ReadonlyArray<PreFlightEndpointSpec> = [
  {
    id: 'health',
    label: '核心 API 健康探针',
    path: '/api/v1/health',
    category: '核心链路',
    expectEtag: false,
  },
  {
    id: 'search',
    label: 'SAG2 BM25 全站检索',
    path: '/api/v1/search?q=MLA',
    category: '检索引擎',
    expectEtag: false,
  },
  {
    id: 'llms',
    label: 'LLMs 站点索引协议',
    path: '/llms.txt',
    category: '开放协议',
    expectEtag: true,
  },
  {
    id: 'llms-full',
    label: 'LLMs 全量知识语料',
    path: '/llms-full.txt',
    category: '开放协议',
    expectEtag: true,
  },
  {
    id: 'ai-manifest',
    label: 'AI Manifest 发现协议',
    path: '/api/v1/feeds/ai-manifest.json',
    category: '开放协议',
    expectEtag: true,
  },
  {
    id: 'rss',
    label: 'RSS 2.0 订阅源',
    path: '/rss.xml',
    category: '内容订阅',
    expectEtag: true,
  },
  {
    id: 'sitemap',
    label: 'SEO 站点地图',
    path: '/sitemap.xml',
    category: 'SEO 索引',
    expectEtag: true,
  },
];

const SECURITY_HEADER_KEYS = [
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'strict-transport-security',
] as const;

function readHeaderValue(
  headers: Headers | Record<string, string | null | undefined> | null | undefined,
  name: string,
): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === 'function') {
    const v = (headers as Headers).get(name);
    return v && v.trim() ? v.trim() : null;
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers as Record<string, string | null | undefined>)) {
    if (k.toLowerCase() === target && typeof v === 'string' && v.trim()) {
      return v.trim();
    }
  }
  return null;
}

export function evaluateSecurityHeaders(
  headers: Headers | Record<string, string | null | undefined> | null | undefined,
): SecurityHeadersAudit {
  const details: Record<string, string | null> = {};
  const present: string[] = [];
  const missing: string[] = [];

  const csp = readHeaderValue(headers, 'content-security-policy');
  for (const key of SECURITY_HEADER_KEYS) {
    let val = readHeaderValue(headers, key);
    if (!val && key === 'x-frame-options' && csp && /frame-ancestors/i.test(csp)) {
      val = 'CSP frame-ancestors';
    }
    details[key] = val;
    if (val) {
      present.push(key);
    } else {
      missing.push(key);
    }
  }

  const nosniffOk = (details['x-content-type-options'] || '').toLowerCase().includes('nosniff');
  const ok = nosniffOk && present.length >= 2;

  return {
    ok,
    score: present.length,
    total: SECURITY_HEADER_KEYS.length,
    present,
    missing,
    details,
  };
}

export function createInitialPreflightResults(
  endpoints: ReadonlyArray<PreFlightEndpointSpec> = PREFLIGHT_ENDPOINTS,
): PreFlightProbeResult[] {
  return endpoints.map((spec) => ({
    ...spec,
    state: 'idle',
    status: null,
    ok: false,
    latencyMs: null,
    payloadBytes: null,
    etag: null,
    isWeakEtag: false,
    contentType: null,
    cacheControl: null,
    securityHeaders: {
      ok: false,
      score: 0,
      total: SECURITY_HEADER_KEYS.length,
      present: [],
      missing: [...SECURITY_HEADER_KEYS],
      details: {},
    },
    checkedAt: null,
    error: null,
  }));
}

function measureUtf8Bytes(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

export async function probePreflightEndpoint(
  spec: PreFlightEndpointSpec,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 12000,
): Promise<PreFlightProbeResult> {
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(spec.path, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: '*/*' },
      signal: controller?.signal,
    });

    let bodyText = '';
    try {
      bodyText = await res.text();
    } catch {
      bodyText = '';
    }

    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(0, Math.round(end - start));

    const headerLenRaw = readHeaderValue(res.headers, 'content-length');
    const headerLen = headerLenRaw ? Number.parseInt(headerLenRaw, 10) : Number.NaN;
    const measuredBytes = measureUtf8Bytes(bodyText);
    const payloadBytes =
      measuredBytes > 0
        ? measuredBytes
        : Number.isFinite(headerLen) && headerLen >= 0
          ? headerLen
          : 0;

    const etag = readHeaderValue(res.headers, 'etag');
    const isWeakEtag = Boolean(etag && /^W\//i.test(etag));
    const securityHeaders = evaluateSecurityHeaders(res.headers);
    const httpOk = Boolean(res.ok && res.status >= 200 && res.status < 300);

    const state: PreFlightProbeResult['state'] = !httpOk
      ? 'fail'
      : securityHeaders.ok
        ? 'pass'
        : 'warn';

    return {
      ...spec,
      state,
      status: res.status,
      ok: httpOk,
      latencyMs,
      payloadBytes,
      etag,
      isWeakEtag,
      contentType: readHeaderValue(res.headers, 'content-type'),
      cacheControl: readHeaderValue(res.headers, 'cache-control'),
      securityHeaders,
      checkedAt: new Date().toISOString(),
      error: httpOk ? null : `HTTP ${res.status}`,
    };
  } catch (err) {
    const end = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const latencyMs = Math.max(0, Math.round(end - start));
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `请求超时 (>${timeoutMs}ms)`
          : err.message
        : '网络请求失败';

    return {
      ...spec,
      state: 'fail',
      status: null,
      ok: false,
      latencyMs,
      payloadBytes: null,
      etag: null,
      isWeakEtag: false,
      contentType: null,
      cacheControl: null,
      securityHeaders: evaluateSecurityHeaders(null),
      checkedAt: new Date().toISOString(),
      error: message,
    };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function runPreflightSuite(
  mode: PreFlightMode = 'concurrent',
  options?: {
    endpoints?: ReadonlyArray<PreFlightEndpointSpec>;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    onProgress?: (result: PreFlightProbeResult) => void;
  },
): Promise<PreFlightProbeResult[]> {
  const endpoints = options?.endpoints ?? PREFLIGHT_ENDPOINTS;
  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? 12000;
  const onProgress = options?.onProgress;

  if (mode === 'sequential') {
    const results: PreFlightProbeResult[] = [];
    for (const spec of endpoints) {
      const res = await probePreflightEndpoint(spec, fetchImpl, timeoutMs);
      results.push(res);
      onProgress?.(res);
    }
    return results;
  }

  return Promise.all(
    endpoints.map(async (spec) => {
      const res = await probePreflightEndpoint(spec, fetchImpl, timeoutMs);
      onProgress?.(res);
      return res;
    }),
  );
}

function escapeMdCell(value: string): string {
  return value.replace(/\r?\n+/g, ' ').replace(/\|/g, '\\|').trim();
}

export function buildPreflightMarkdownReport(
  results: ReadonlyArray<PreFlightProbeResult>,
  meta?: {
    generatedAt?: string;
    mode?: PreFlightMode;
    siteOrigin?: string;
    health?: SystemHealthResponse | null;
    sag2?: Sag2StatusResponse | null;
  },
): string {
  const generatedAt = meta?.generatedAt || new Date().toISOString();
  const modeLabel = meta?.mode === 'sequential' ? '顺序逐项探测' : '并发全量探测';
  const origin = meta?.siteOrigin || 'https://blog.qianxi7988.me';

  const completed = results.filter((r) => r.state !== 'idle' && r.state !== 'running');
  const httpPassed = completed.filter((r) => r.ok).length;
  const securityPassed = completed.filter((r) => r.securityHeaders.ok).length;
  const weakEtagCount = completed.filter((r) => r.isWeakEtag).length;
  const latencies = completed
    .map((r) => r.latencyMs)
    .filter((ms): ms is number => typeof ms === 'number');
  const avgLatency =
    latencies.length > 0
      ? Math.round(latencies.reduce((sum, ms) => sum + ms, 0) / latencies.length)
      : 0;
  const maxLatency = latencies.length > 0 ? Math.max(...latencies) : 0;
  const totalBytes = completed.reduce((sum, r) => sum + (r.payloadBytes || 0), 0);

  const lines: string[] = [
    '# DevLog 全站开放协议与核心链路巡检报告 (Pre-Flight Smoke Report)',
    '',
    `- **巡检时间 (ISO)**：${generatedAt}`,
    `- **目标站点**：${origin}`,
    `- **探测模式**：${modeLabel}`,
    `- **HTTP 2xx 达标**：${httpPassed} / ${results.length}`,
    `- **安全响应头达标**：${securityPassed} / ${results.length}`,
    `- **Weak ETag 命中**：${weakEtagCount} 项`,
    `- **响应耗时统计**：均值 ${avgLatency} ms · 峰值 ${maxLatency} ms`,
    `- **探测总载荷**：${formatBytes(totalBytes)}`,
    '',
    '## 1. 七大核心端点巡检明细',
    '',
    '| 分类 | 端点名称 | 路径 | HTTP 状态 | 耗时 (ms) | 载荷大小 | ETag | 安全头 | 结论 |',
    '| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |',
  ];

  for (const r of results) {
    const statusText = r.status !== null ? String(r.status) : r.error ? 'ERR' : '—';
    const latencyText = r.latencyMs !== null ? `${r.latencyMs} ms` : '—';
    const sizeText = r.payloadBytes !== null ? formatBytes(r.payloadBytes) : '—';
    const etagText = r.etag
      ? `${r.isWeakEtag ? 'Weak ' : ''}\`${escapeMdCell(r.etag.slice(0, 28))}\``
      : '—';
    const secText =
      r.state === 'idle' || r.state === 'running'
        ? '—'
        : r.securityHeaders.ok
          ? `✅ 达标 (${r.securityHeaders.score}/${r.securityHeaders.total})`
          : `⚠️ 缺失 (${r.securityHeaders.score}/${r.securityHeaders.total})`;
    const verdict =
      r.state === 'pass'
        ? '✅ PASS'
        : r.state === 'warn'
          ? '⚠️ HTTP OK / 安全头待补'
          : r.state === 'fail'
            ? `❌ FAIL (${escapeMdCell(r.error || '异常')})`
            : '⏳ 未探测';

    lines.push(
      `| ${escapeMdCell(r.category)} | ${escapeMdCell(r.label)} | \`${escapeMdCell(r.path)}\` | ${statusText} | ${latencyText} | ${sizeText} | ${etagText} | ${secText} | ${verdict} |`,
    );
  }

  if (meta?.health || meta?.sag2) {
    lines.push('', '## 2. 宿主基础设施与 SAG2 语料快照（已脱敏）', '');
    if (meta.health) {
      lines.push(
        `- **SQLite 主库**：${formatBytes(meta.health.db_size_bytes)}（\`journal_mode=${meta.health.db_journal_mode || 'unknown'}\`）`,
        `- **缓存后端**：\`${meta.health.cache_backend || 'memory'}\``,
        `- **静态预渲染覆盖**：文章 ${meta.health.prerendered_articles}/${meta.health.total_published_articles} · 热点 ${meta.health.prerendered_hotspots}/${meta.health.total_published_hotspots}`,
      );
    }
    if (meta.sag2) {
      lines.push(
        `- **SAG2 零向量语料**：${(meta.sag2.passage_count || 0).toLocaleString()} Passages · ${(meta.sag2.term_count || 0).toLocaleString()} Terms · ${(meta.sag2.db_size_mb || 0).toFixed(2)} MB`,
        `- **只读沙箱健康**：${meta.sag2.sandbox_healthy ? 'Healthy' : 'Fallback'}`,
      );
    }
  }

  const issues = completed.filter((r) => r.state === 'fail' || r.state === 'warn');
  if (issues.length > 0) {
    lines.push('', '## 3. 异常与安全头加固建议', '');
    for (const item of issues) {
      if (item.state === 'fail') {
        lines.push(`- **${item.path}**：请求失败（${item.error || `HTTP ${item.status}`}），请核对 nginx 反代、路由配置与后端容器日志。`);
      } else if (!item.securityHeaders.ok) {
        lines.push(
          `- **${item.path}**：HTTP ${item.status} 正常，但缺少安全响应头：\`${item.securityHeaders.missing.join(', ')}\`。`,
        );
      }
    }
  } else if (completed.length === results.length && results.length > 0) {
    lines.push('', '## 3. 巡检结论', '', '全部 7 大核心公开协议与健康端点 HTTP 2xx 且安全响应头达标，无阻塞项。');
  }

  return `${lines.join('\n')}\n`;
}

function triggerOpsBlobDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const AdminOps: React.FC = () => {
  const { admin } = useAuth();
  const { showToast } = useToast();

  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [emailStatus, setEmailStatus] = useState<EmailStatusResponse | null>(null);
  const [emailForbidden, setEmailForbidden] = useState(false);
  const [sag2Status, setSag2Status] = useState<ExtendedSag2Status | null>(null);
  const [sag2Error, setSag2Error] = useState<string | null>(null);
  const [ecosystemStatus, setEcosystemStatus] = useState<EcosystemStatusResponse | null>(null);
  const [ecosystemError, setEcosystemError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Static cache & bootstrap one-click refresh state
  const [refreshingStaticCache, setRefreshingStaticCache] = useState(false);
  const [lastStaticRefresh, setLastStaticRefresh] = useState<RefreshStaticCacheResponse | null>(null);

  // SAG2 rebuild state
  const [rebuildingSag2, setRebuildingSag2] = useState(false);
  const [lastSag2ElapsedMs, setLastSag2ElapsedMs] = useState<number | null>(null);

  // Cache refresh action state
  const [purgingCache, setPurgingCache] = useState(false);
  const [lastCacheRefresh, setLastCacheRefresh] = useState<string | null>(null);

  // Test email form state
  const [testEmail, setTestEmail] = useState(admin?.email || '');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  // Wave 20: Pre-Flight Smoke Runner state
  const [preflightMode, setPreflightMode] = useState<PreFlightMode>('concurrent');
  const [preflightRunning, setPreflightRunning] = useState(false);
  const [preflightResults, setPreflightResults] = useState<PreFlightProbeResult[]>(() =>
    createInitialPreflightResults(),
  );
  const [lastPreflightAt, setLastPreflightAt] = useState<string | null>(null);

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '运维与系统诊断 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  useEffect(() => {
    if (admin?.email && !testEmail) {
      setTestEmail(admin.email);
    }
  }, [admin?.email, testEmail]);

  const fetchDiagnostics = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);

      const [healthRes, emailRes, sag2Res, ecoRes] = await Promise.allSettled([
        getSystemHealth(),
        getEmailStatus(),
        getSag2Status(),
        api.get<EcosystemStatusResponse>('/admin/ops/ecosystem-status').then((r) => r.data),
      ]);

      let fallbackSmtp: EmailStatusResponse | null = null;
      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value);
        if (healthRes.value.smtp) {
          fallbackSmtp = healthRes.value.smtp;
        }
      } else if (!silent) {
        showToast(extractApiError(healthRes.reason, '获取系统健康状态失败'), 'error');
      }

      if (emailRes.status === 'fulfilled') {
        setEmailStatus(emailRes.value);
        setEmailForbidden(false);
      } else {
        const is403 =
          axios.isAxiosError(emailRes.reason) && emailRes.reason.response?.status === 403;
        setEmailForbidden(is403);
        if (fallbackSmtp) {
          setEmailStatus(fallbackSmtp);
        }
      }

      if (sag2Res.status === 'fulfilled') {
        setSag2Status(sag2Res.value as ExtendedSag2Status);
        setSag2Error(null);
      } else {
        setSag2Error(extractApiError(sag2Res.reason, '读取 SAG2 知识库状态失败'));
      }

      if (ecoRes.status === 'fulfilled') {
        setEcosystemStatus(ecoRes.value);
        setEcosystemError(null);
      } else {
        setEcosystemError(extractApiError(ecoRes.reason, '读取静态缓存与生态对账状态失败'));
      }

      setLoading(false);
      setRefreshing(false);
    },
    [showToast],
  );

  useEffect(() => {
    void fetchDiagnostics(false);
  }, [fetchDiagnostics]);

  const handleRefreshStaticCache = async () => {
    setRefreshingStaticCache(true);
    try {
      const res = await api
        .post<RefreshStaticCacheResponse>(
          '/admin/ops/refresh-static-cache',
          {},
          { timeout: 60000 },
        )
        .then((r) => r.data);
      setLastStaticRefresh(res);
      showToast(
        res.message ||
          `静态元数据与首页快照已刷新：校验 ${res.checked} 篇、更新 ${res.updated} 篇（耗时 ${res.elapsed_ms} ms）`,
        'success',
      );
      await fetchDiagnostics(true);
    } catch (err) {
      showToast(extractApiError(err, '刷新静态元数据与首页快照失败'), 'error');
    } finally {
      setRefreshingStaticCache(false);
    }
  };

  const handleRebuildSag2 = async () => {
    setRebuildingSag2(true);
    try {
      const res = await rebuildSag2();
      setSag2Status(res as ExtendedSag2Status);
      setSag2Error(null);
      if (typeof res.elapsed_ms === 'number') {
        setLastSag2ElapsedMs(res.elapsed_ms);
      }
      showToast(
        res.message ||
          `SAG2 知识库已原子重建（${(res.passage_count || 0).toLocaleString()} 个证据块）`,
        'success',
      );
    } catch (err) {
      showToast(extractApiError(err, '重建 SAG2 知识库失败'), 'error');
    } finally {
      setRebuildingSag2(false);
    }
  };

  const handleRefreshCache = async () => {
    setPurgingCache(true);
    try {
      const res = await refreshSiteCache();
      setLastCacheRefresh(res.refreshed_at || new Date().toISOString());
      showToast(res.message || '全站缓存与首页快照已刷新', 'success');
      await fetchDiagnostics(true);
    } catch (err) {
      showToast(extractApiError(err, '刷新全站缓存失败'), 'error');
    } finally {
      setPurgingCache(false);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = testEmail.trim();
    if (!target) {
      showToast('请输入接收测试邮件的邮箱地址', 'error');
      return;
    }
    setSendingEmail(true);
    setEmailFeedback(null);
    try {
      const res = await sendTestEmail(target);
      const msg = res.message || `测试邮件已发送至 ${target}`;
      setEmailFeedback({ type: 'success', text: msg });
      showToast('测试邮件发送成功', 'success');
    } catch (err) {
      const msg = extractApiError(err, '测试邮件发送失败');
      setEmailFeedback({ type: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setSendingEmail(false);
    }
  };

  const preflightSummary = useMemo(() => {
    const completed = preflightResults.filter((r) => r.state !== 'idle' && r.state !== 'running');
    const httpOkCount = completed.filter((r) => r.ok).length;
    const securityOkCount = completed.filter((r) => r.securityHeaders.ok).length;
    const weakEtagCount = completed.filter((r) => r.isWeakEtag).length;
    const failCount = completed.filter((r) => r.state === 'fail').length;
    const latencies = completed
      .map((r) => r.latencyMs)
      .filter((ms): ms is number => typeof ms === 'number');
    const avgLatencyMs =
      latencies.length > 0
        ? Math.round(latencies.reduce((sum, ms) => sum + ms, 0) / latencies.length)
        : null;
    const totalBytes = completed.reduce((sum, r) => sum + (r.payloadBytes || 0), 0);

    return {
      total: preflightResults.length,
      completedCount: completed.length,
      httpOkCount,
      securityOkCount,
      weakEtagCount,
      failCount,
      avgLatencyMs,
      totalBytes,
    };
  }, [preflightResults]);

  const handleRunPreflight = useCallback(
    async (modeOverride?: PreFlightMode) => {
      const activeMode = modeOverride ?? preflightMode;
      setPreflightRunning(true);
      setPreflightResults((prev) =>
        prev.map((item) => ({
          ...item,
          state: activeMode === 'concurrent' ? 'running' : 'idle',
          error: null,
        })),
      );

      try {
        const finalResults = await runPreflightSuite(activeMode, {
          endpoints: PREFLIGHT_ENDPOINTS,
          onProgress: (probe) => {
            setPreflightResults((prev) =>
              prev.map((item) => (item.id === probe.id ? probe : item)),
            );
          },
        });
        setPreflightResults(finalResults);
        setLastPreflightAt(new Date().toISOString());

        const okCount = finalResults.filter((r) => r.ok).length;
        const secCount = finalResults.filter((r) => r.securityHeaders.ok).length;
        if (okCount === finalResults.length) {
          showToast(
            `全站 7 项核心链路自检完成：HTTP ${okCount}/${finalResults.length} 绿灯 · 安全头 ${secCount}/${finalResults.length}`,
            'success',
          );
        } else {
          showToast(
            `自检完成：${finalResults.length - okCount} 项存在异常（HTTP 通过 ${okCount}/${finalResults.length}）`,
            'error',
          );
        }
      } catch (err) {
        showToast(extractApiError(err, '执行全站自检失败'), 'error');
      } finally {
        setPreflightRunning(false);
      }
    },
    [preflightMode, showToast],
  );

  const handleProbeSingleEndpoint = useCallback(
    async (spec: PreFlightEndpointSpec) => {
      setPreflightResults((prev) =>
        prev.map((item) =>
          item.id === spec.id ? { ...item, state: 'running', error: null } : item,
        ),
      );
      const res = await probePreflightEndpoint(spec);
      setPreflightResults((prev) => prev.map((item) => (item.id === spec.id ? res : item)));
      setLastPreflightAt(new Date().toISOString());
      showToast(
        res.ok
          ? `${spec.path} 探测通过（HTTP ${res.status} · ${res.latencyMs ?? 0} ms）`
          : `${spec.path} 探测异常（${res.error || `HTTP ${res.status}`}）`,
        res.ok ? 'success' : 'error',
      );
    },
    [showToast],
  );

  const handleExportPreflightReport = useCallback(() => {
    const md = buildPreflightMarkdownReport(preflightResults, {
      mode: preflightMode,
      siteOrigin: typeof window !== 'undefined' ? window.location.origin : 'https://blog.qianxi7988.me',
      health,
      sag2: sag2Status,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerOpsBlobDownload(
      md,
      `devlog-ops-preflight-${stamp}.md`,
      'text/markdown;charset=utf-8',
    );
    showToast('运维巡检报告 (.md) 已导出', 'success');
  }, [health, preflightMode, preflightResults, sag2Status, showToast]);

  const articleCoverage = health
    ? calcCoverage(health.prerendered_articles, health.total_published_articles)
    : 0;
  const hotspotCoverage = health
    ? calcCoverage(health.prerendered_hotspots, health.total_published_hotspots)
    : 0;

  const isWal = (health?.db_journal_mode || '').toLowerCase() === 'wal';
  const isSuperAdmin = admin?.role === 'super_admin';

  const docBreakdownEntries = Object.entries(sag2Status?.doc_counts || {});
  const totalIndexedDocs = docBreakdownEntries.reduce((sum, [, count]) => sum + (count || 0), 0);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <AdminPageHeader
        title="运维与系统诊断"
        subtitle="SQLite 存储状态、SAG2 零向量知识库与只读沙箱健康度、静态预渲染覆盖率及 SMTP 邮件通道诊断"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="ops-header-preflight-btn"
              onClick={() => void handleRunPreflight()}
              disabled={preflightRunning}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
            >
              <Play className={`w-3.5 h-3.5 ${preflightRunning ? 'animate-pulse' : ''}`} />
              {preflightRunning ? '自检探测中…' : '一键 7 端点自检'}
            </button>
            <button
              type="button"
              onClick={() => void fetchDiagnostics(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              重新检测
            </button>
          </div>
        }
      />

      {loading ? (
        <div className="space-y-5" aria-busy="true" aria-label="系统诊断加载中">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-xl" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        </div>
      ) : (
        <>
          {/* Top 4 System Health Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <AdminStatCard
              label="SQLite 数据库体积"
              value={formatBytes(health?.db_size_bytes)}
              subtext={
                <span className="inline-flex items-center gap-1.5">
                  <AdminBadge tone={isWal ? 'emerald' : 'amber'} size="xs">
                    {health?.db_journal_mode || 'unknown'}
                  </AdminBadge>
                  <span>journal_mode</span>
                </span>
              }
              icon={<Database className="w-4 h-4" />}
              tone="sky"
            />

            <AdminStatCard
              label="缓存后端状态"
              value={
                <span className="capitalize">{health?.cache_backend || 'memory'}</span>
              }
              subtext="响应头与首页静态快照协同缓存"
              icon={<Server className="w-4 h-4" />}
              tone="default"
            />

            <AdminCard padding="md" className="flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  文章预渲染覆盖率
                </span>
                <span className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <FileCode2 className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums">
                    {articleCoverage}%
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {health?.prerendered_articles ?? 0} / {health?.total_published_articles ?? 0}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sky-500 transition-[width] duration-300 motion-reduce:transition-none"
                    style={{ width: `${articleCoverage}%` }}
                  />
                </div>
              </div>
            </AdminCard>

            <AdminCard padding="md" className="flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  热点预渲染覆盖率
                </span>
                <span className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <HardDrive className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums">
                    {hotspotCoverage}%
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {health?.prerendered_hotspots ?? 0} / {health?.total_published_hotspots ?? 0}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-[width] duration-300 motion-reduce:transition-none"
                    style={{ width: `${hotspotCoverage}%` }}
                  />
                </div>
              </div>
            </AdminCard>
          </div>

          {/* Wave 20: Pre-Flight Smoke Runner (7 Core Public Protocols & Health Endpoints) */}
          <section data-testid="ops-preflight-runner">
          <AdminCard padding="md" className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <Radio className="w-4 h-4" />
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    🚦 全站开放协议与核心链路一键自检舱 (Pre-Flight Smoke Runner)
                  </h3>
                  {preflightSummary.completedCount > 0 && (
                    <AdminBadge
                      tone={
                        preflightSummary.failCount === 0 &&
                        preflightSummary.securityOkCount === preflightSummary.total
                          ? 'emerald'
                          : preflightSummary.failCount > 0
                            ? 'rose'
                            : 'amber'
                      }
                      dot
                      size="xs"
                    >
                      HTTP {preflightSummary.httpOkCount}/{preflightSummary.total} · 安全头{' '}
                      {preflightSummary.securityOkCount}/{preflightSummary.total}
                    </AdminBadge>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  在浏览器内一键并发或顺序探测 7 大核心公开协议与健康端点，实时检验 HTTP 状态码、响应耗时、载荷体积、Weak ETag 与安全响应头达标状态
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <div
                  className="inline-flex rounded-lg border border-slate-200/85 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-0.5"
                  role="group"
                  aria-label="探测执行模式"
                >
                  <button
                    type="button"
                    data-testid="preflight-mode-concurrent"
                    onClick={() => setPreflightMode('concurrent')}
                    disabled={preflightRunning}
                    className={`h-8 px-2.5 rounded-md text-xs font-medium transition-colors ${
                      preflightMode === 'concurrent'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    并发探测
                  </button>
                  <button
                    type="button"
                    data-testid="preflight-mode-sequential"
                    onClick={() => setPreflightMode('sequential')}
                    disabled={preflightRunning}
                    className={`h-8 px-2.5 rounded-md text-xs font-medium transition-colors ${
                      preflightMode === 'sequential'
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    顺序逐项
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="preflight-run-btn"
                  onClick={() => void handleRunPreflight()}
                  disabled={preflightRunning}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
                >
                  {preflightRunning ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  {preflightRunning ? '探测进行中…' : '开始全站自检 (7 项)'}
                </button>

                <button
                  type="button"
                  data-testid="preflight-export-md-btn"
                  onClick={handleExportPreflightReport}
                  disabled={preflightRunning}
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 disabled:opacity-50 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  📋 导出运维巡检报告 (.md)
                </button>
              </div>
            </div>

            {/* Summary Strip */}
            <div
              className="grid grid-cols-2 sm:grid-cols-4 gap-2.5"
              data-testid="preflight-summary-strip"
            >
              <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 px-3 py-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">HTTP 2xx 通过率</div>
                <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                  {preflightSummary.httpOkCount} / {preflightSummary.total}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 px-3 py-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">平均响应耗时</div>
                <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                  {preflightSummary.avgLatencyMs !== null ? `${preflightSummary.avgLatencyMs} ms` : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 px-3 py-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Weak ETag 命中</div>
                <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                  {preflightSummary.weakEtagCount} 项
                </div>
              </div>
              <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 px-3 py-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">安全响应头绿灯</div>
                <div className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                  {preflightSummary.securityOkCount} / {preflightSummary.total}
                </div>
              </div>
            </div>

            {/* 7-Endpoint Probe Matrix Table */}
            <div className="overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800">
              <table className="w-full min-w-[760px] text-left border-collapse text-xs">
                <thead className="bg-slate-50/90 dark:bg-slate-900/80 border-b border-slate-200/80 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">协议与核心端点</th>
                    <th className="py-2.5 px-3 font-medium">HTTP 状态</th>
                    <th className="py-2.5 px-3 font-medium">耗时</th>
                    <th className="py-2.5 px-3 font-medium">载荷体积</th>
                    <th className="py-2.5 px-3 font-medium">Weak ETag</th>
                    <th className="py-2.5 px-3 font-medium">安全响应头</th>
                    <th className="py-2.5 px-3 font-medium text-right">单测</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {preflightResults.map((item) => (
                    <tr
                      key={item.id}
                      data-testid={`preflight-row-${item.id}`}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/35 transition-colors"
                    >
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-medium text-slate-900 dark:text-slate-100">
                            {item.label}
                          </span>
                          <AdminBadge tone="slate" size="xs">
                            {item.category}
                          </AdminBadge>
                        </div>
                        <a
                          href={item.path}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
                        >
                          {item.path}
                          <ExternalLink className="w-2.5 h-2.5" />
                        </a>
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap tabular-nums">
                        {item.state === 'idle' ? (
                          <AdminBadge tone="slate" size="xs">
                            待探测
                          </AdminBadge>
                        ) : item.state === 'running' ? (
                          <AdminBadge tone="sky" dot size="xs">
                            探测中…
                          </AdminBadge>
                        ) : item.ok ? (
                          <AdminBadge tone="emerald" dot size="xs">
                            HTTP {item.status}
                          </AdminBadge>
                        ) : (
                          <AdminBadge tone="rose" dot size="xs">
                            <XCircle className="w-3 h-3" />
                            {item.status ? `HTTP ${item.status}` : item.error || '失败'}
                          </AdminBadge>
                        )}
                      </td>

                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {item.latencyMs !== null ? `${item.latencyMs} ms` : '—'}
                      </td>

                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {item.payloadBytes !== null ? formatBytes(item.payloadBytes) : '—'}
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {item.etag ? (
                          <div className="inline-flex items-center gap-1.5">
                            <AdminBadge tone={item.isWeakEtag ? 'emerald' : 'sky'} size="xs">
                              {item.isWeakEtag ? 'Weak ETag' : 'ETag'}
                            </AdminBadge>
                            <span
                              className="font-mono text-[10px] text-slate-400 dark:text-slate-500 max-w-[110px] truncate"
                              title={item.etag}
                            >
                              {item.etag}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">—</span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {item.state === 'idle' || item.state === 'running' ? (
                          <span className="text-slate-400 dark:text-slate-500">—</span>
                        ) : item.securityHeaders.ok ? (
                          <AdminBadge tone="emerald" size="xs">
                            <ShieldCheck className="w-3 h-3" />
                            达标 ({item.securityHeaders.score}/{item.securityHeaders.total})
                          </AdminBadge>
                        ) : (
                          <span
                            title={
                              item.securityHeaders.missing.length > 0
                                ? `缺失: ${item.securityHeaders.missing.join(', ')}`
                                : undefined
                            }
                          >
                            <AdminBadge tone="amber" size="xs">
                              <ShieldAlert className="w-3 h-3" />
                              缺失 ({item.securityHeaders.score}/{item.securityHeaders.total})
                            </AdminBadge>
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void handleProbeSingleEndpoint(item)}
                          disabled={preflightRunning || item.state === 'running'}
                          className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200/85 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 disabled:opacity-50 transition-colors"
                        >
                          <ClipboardCheck className="w-3 h-3" />
                          重测
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {lastPreflightAt && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                <span>
                  累计接收载荷：{formatBytes(preflightSummary.totalBytes)} · 模式：
                  {preflightMode === 'concurrent' ? '并发探测' : '顺序逐项'}
                </span>
                <span>最近探测：{formatIsoTime(lastPreflightAt)}</span>
              </div>
            )}
          </AdminCard>
          </section>

          {/* Wave 10: Static Prerender Cache & SAG2 4-Domain Real-Time Reconciliation Console */}
          <AdminCard padding="md" className="space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                    <Zap className="w-4 h-4" />
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    ⚡ 静态预渲染缓存与 SAG2 实时对账控制台
                  </h3>
                  {ecosystemStatus && (
                    <AdminBadge
                      tone={ecosystemStatus.sag2_reconciliation.all_synced ? 'emerald' : 'amber'}
                      dot
                      size="xs"
                    >
                      {ecosystemStatus.sag2_reconciliation.all_synced
                        ? '100% 同步'
                        : ecosystemStatus.sag2_reconciliation.corpus_ready
                          ? `待对账（差值 ${ecosystemStatus.sag2_reconciliation.total_abs_diff}）`
                          : '待对账（语料未构建）'}
                    </AdminBadge>
                  )}
                  {ecosystemStatus?.sag2_reconciliation.journal_mode && (
                    <AdminBadge
                      tone={
                        ecosystemStatus.sag2_reconciliation.journal_mode === 'delete'
                          ? 'emerald'
                          : 'amber'
                      }
                      size="xs"
                    >
                      SAG2: {ecosystemStatus.sag2_reconciliation.journal_mode.toUpperCase()} · ?mode=ro
                    </AdminBadge>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  零 SSH 一键刷新 Scheme A 静态元数据与首页快照、清空进程字节缓存，并实时对账主库与只读 SAG2 四域文档数及 Research OS 模块健康度
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleRefreshStaticCache()}
                  disabled={refreshingStaticCache}
                  className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${refreshingStaticCache ? 'animate-spin' : ''}`}
                  />
                  {refreshingStaticCache
                    ? '刷新静态元数据与快照中…'
                    : '🔄 一键秒级刷新全站静态元数据 & 首页快照'}
                </button>
              </div>
            </div>

            {lastStaticRefresh && (
              <div className="rounded-lg bg-emerald-50/80 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200 flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  校验 {lastStaticRefresh.checked} 篇 · 更新 {lastStaticRefresh.updated} 篇 · 全局快照
                  {lastStaticRefresh.globals_refreshed ? '已重建' : '降级'}
                </span>
                <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                  耗时 {lastStaticRefresh.elapsed_ms} ms
                </span>
              </div>
            )}

            {ecosystemError && !ecosystemStatus ? (
              <div className="rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 px-4 py-3 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{ecosystemError}</span>
              </div>
            ) : ecosystemStatus ? (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Left: blog.db vs ?mode=ro sag2_corpus.db 4-Domain Matrix */}
                <div className="lg:col-span-6 space-y-3 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      主库 vs 只读 SAG2 四域实时对账
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      主库 {ecosystemStatus.sag2_reconciliation.total_main.toLocaleString()} · SAG2{' '}
                      {ecosystemStatus.sag2_reconciliation.total_sag2.toLocaleString()}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {ecosystemStatus.sag2_reconciliation.domains.map((item) => (
                      <div
                        key={item.domain}
                        className={`rounded-xl border p-3 transition-colors ${
                          item.synced
                            ? 'bg-emerald-50/40 dark:bg-emerald-500/5 border-emerald-200/75 dark:border-emerald-500/20'
                            : 'bg-amber-50/50 dark:bg-amber-500/5 border-amber-200/80 dark:border-amber-500/25'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                              {item.label}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                              {item.domain}
                            </div>
                          </div>
                          <AdminBadge
                            tone={item.synced ? 'emerald' : 'amber'}
                            dot
                            size="xs"
                          >
                            {item.synced ? '100% 同步' : '待对账'}
                          </AdminBadge>
                        </div>

                        <div className="mt-2.5 flex items-baseline justify-between gap-2 text-xs tabular-nums">
                          <span className="text-slate-500 dark:text-slate-400">
                            主库{' '}
                            <strong className="text-slate-900 dark:text-slate-100">
                              {item.main_count.toLocaleString()}
                            </strong>
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            SAG2{' '}
                            <strong className="text-slate-900 dark:text-slate-100">
                              {item.sag2_count.toLocaleString()}
                            </strong>
                          </span>
                          <span
                            className={`font-mono text-[11px] font-medium ${
                              item.diff === 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            Δ {item.diff > 0 ? `+${item.diff}` : item.diff}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Right: Scheme A Static Cache Counts & Research OS Module Health */}
                <div className="lg:col-span-6 space-y-3 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Scheme A 静态快照产物 & Research OS 健康矩阵
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      共 {ecosystemStatus.static_cache.total_files.toLocaleString()} 份产物 · 扫描{' '}
                      {ecosystemStatus.scan_ms ?? 0} ms
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3">
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        seo/articles
                      </div>
                      <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                        {ecosystemStatus.static_cache.seo_articles.count.toLocaleString()}
                        <span className="ml-1 text-[11px] font-normal text-slate-400">HTML</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500 truncate tabular-nums">
                        更新：{formatIsoTime(ecosystemStatus.static_cache.seo_articles.updated_at)}
                      </div>
                    </div>

                    <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3">
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        seo/hotspots
                      </div>
                      <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                        {ecosystemStatus.static_cache.seo_hotspots.count.toLocaleString()}
                        <span className="ml-1 text-[11px] font-normal text-slate-400">HTML</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500 truncate tabular-nums">
                        更新：{formatIsoTime(ecosystemStatus.static_cache.seo_hotspots.updated_at)}
                      </div>
                    </div>

                    <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3">
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        content/hotspots
                      </div>
                      <div className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                        {ecosystemStatus.static_cache.content_hotspots.count.toLocaleString()}
                        <span className="ml-1 text-[11px] font-normal text-slate-400">JSON</span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500 truncate tabular-nums">
                        更新：{formatIsoTime(ecosystemStatus.static_cache.content_hotspots.updated_at)}
                      </div>
                    </div>

                    <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          home-bootstrap.json
                        </span>
                        <AdminBadge
                          tone={ecosystemStatus.static_cache.home_bootstrap.exists ? 'emerald' : 'amber'}
                          size="xs"
                        >
                          {ecosystemStatus.static_cache.home_bootstrap.exists ? '已就绪' : '待生成'}
                        </AdminBadge>
                      </div>
                      <div className="mt-1 text-sm font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                        {formatBytes(ecosystemStatus.static_cache.home_bootstrap.size_bytes)}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500 truncate tabular-nums">
                        更新：{formatIsoTime(ecosystemStatus.static_cache.home_bootstrap_updated_at)}
                      </div>
                    </div>
                  </div>

                  {/* Research OS Core Modules Health Strip */}
                  <div className="rounded-xl bg-slate-50/60 dark:bg-slate-950/40 border border-slate-200/75 dark:border-slate-800 px-3 py-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-semibold text-slate-600 dark:text-slate-300">
                        Research OS 核心模块健康快照
                      </span>
                      <span className="tabular-nums text-slate-500 dark:text-slate-400">
                        {ecosystemStatus.research_os.healthy_modules} /{' '}
                        {ecosystemStatus.research_os.total_modules} 就绪 · 字节缓存{' '}
                        {ecosystemStatus.research_os.local_cache_entries} 条（
                        {formatBytes(ecosystemStatus.research_os.local_cache_bytes)}）
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ecosystemStatus.research_os.modules.map((mod) => (
                        <span
                          key={mod.key}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border ${
                            mod.healthy
                              ? 'bg-white dark:bg-slate-900 border-emerald-200/80 dark:border-emerald-500/25 text-slate-700 dark:text-slate-200'
                              : 'bg-amber-50/60 dark:bg-amber-500/10 border-amber-200/80 dark:border-amber-500/25 text-amber-700 dark:text-amber-300'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              mod.healthy ? 'bg-emerald-500' : 'bg-amber-500'
                            }`}
                          />
                          {mod.label}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </AdminCard>

          {/* Dedicated SAG2 Zero-Vector Corpus & Read-Only Sandbox Health Panel */}
          <AdminCard padding="md" className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                    <Cpu className="w-4 h-4" />
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    SAG2 零向量知识库 & 只读沙箱健康面板
                  </h3>
                  {sag2Status && (
                    <>
                      <AdminBadge
                        tone={sag2Status.corpus_ready ? 'emerald' : 'amber'}
                        dot
                        size="xs"
                      >
                        {sag2Status.corpus_ready ? '语料索引已就绪' : '语料尚未构建'}
                      </AdminBadge>
                      <AdminBadge
                        tone={sag2Status.sandbox_healthy ? 'sky' : 'amber'}
                        dot
                        size="xs"
                      >
                        {sag2Status.sandbox_healthy
                          ? '只读沙箱健康在线'
                          : '沙箱离线（进程内降级）'}
                      </AdminBadge>
                    </>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  arXiv:2610.22588v2 SQLite FTS5 + 局部超图多跳检索语料库，物理隔离主库并仅挂载公开脱敏数据
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  to="/admin/ai-agent"
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 transition-colors no-underline hover:no-underline"
                >
                  <Bot className="w-3.5 h-3.5" />
                  打开 AI 工作台
                </Link>
                <button
                  type="button"
                  onClick={() => void handleRebuildSag2()}
                  disabled={rebuildingSag2}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${rebuildingSag2 ? 'animate-spin' : ''}`} />
                  {rebuildingSag2 ? '原子重建中…' : '一键原子重建知识库'}
                </button>
              </div>
            </div>

            {sag2Error && !sag2Status ? (
              <div className="rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 px-4 py-3 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{sag2Error}</span>
              </div>
            ) : (
              <>
                {/* 5 Core SAG2 Metrics */}
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>证据块总数 (Passages)</span>
                      <Layers className="w-3.5 h-3.5 text-sky-500" />
                    </div>
                    <div className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                      {(sag2Status?.passage_count ?? 0).toLocaleString()}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      覆盖 {totalIndexedDocs.toLocaleString()} 篇公开文档
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>倒排词表 (Terms)</span>
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                    </div>
                    <div className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                      {(sag2Status?.term_count ?? 0).toLocaleString()}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                      预计算 BM25 IDF 词项
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>FTS5 索引体积</span>
                      <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                    </div>
                    <div className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                      {typeof sag2Status?.db_size_mb === 'number'
                        ? `${sag2Status.db_size_mb.toFixed(2)} MB`
                        : '0.00 MB'}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                      sag2_corpus.db (?mode=ro)
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Jev 1.13 Free 决策器</span>
                      <Zap className="w-3.5 h-3.5 text-emerald-500" />
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <AdminBadge
                        tone={sag2Status?.jev_configured ? 'emerald' : 'amber'}
                        dot
                        size="sm"
                      >
                        {sag2Status?.jev_configured ? '已配置直连' : '降级 Output-Rank'}
                      </AdminBadge>
                    </div>
                    <div className="mt-1.5 text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                      {sag2Status?.jev_model || 'jev-1.13-free'}
                    </div>
                  </div>

                  <div className="col-span-2 lg:col-span-1 rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>只读沙箱容器</span>
                      <Lock className="w-3.5 h-3.5 text-sky-500" />
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <AdminBadge
                        tone={sag2Status?.sandbox_healthy ? 'emerald' : 'amber'}
                        dot
                        size="sm"
                      >
                        {sag2Status?.sandbox_healthy ? 'Healthy' : 'Fallback'}
                      </AdminBadge>
                    </div>
                    <div
                      className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500 truncate"
                      title={sag2Status?.sandbox_detail || ''}
                    >
                      {sag2Status?.sandbox_detail || 'qianxi-agent-sandbox (:ro)'}
                    </div>
                  </div>
                </div>

                {/* Doc Breakdown + Rebuild Timestamp Bar */}
                <div className="rounded-xl bg-slate-50/60 dark:bg-slate-950/40 border border-slate-200/75 dark:border-slate-800 px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mr-1">
                      <Box className="w-3.5 h-3.5" />
                      文档分布
                    </span>
                    {docBreakdownEntries.length > 0 ? (
                      docBreakdownEntries.map(([key, count]) => (
                        <span
                          key={key}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 tabular-nums"
                        >
                          <span className="text-slate-500 dark:text-slate-400">
                            {DOC_TYPE_LABELS[key] || key}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-50">
                            {(count || 0).toLocaleString()}
                          </span>
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-400 dark:text-slate-500">
                        暂无已索引文档明细，请点击「一键原子重建知识库」
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    最近构建：{formatIsoTime(sag2Status?.last_rebuilt_at)}
                    {lastSag2ElapsedMs !== null && (
                      <span className="ml-2 text-emerald-600 dark:text-emerald-400 font-medium">
                        (耗时 {lastSag2ElapsedMs} ms)
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}
          </AdminCard>

          {/* Operational Panels: Cache Refresh + SMTP Diagnostics */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Cache & Global Snapshot Card */}
            <AdminCard padding="md" className="flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <Zap className="w-4 h-4 text-sky-500" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    全站缓存与首页静态快照
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  清空公开配置缓存、首页启动聚合缓存（home-bootstrap）及公开指标计数缓存，并尝试重新物化全局静态快照文件，适用于批量改库或希望首页即时生效的场景。
                </p>

                <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      立即刷新缓存与快照
                    </div>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 tabular-nums font-mono">
                      {lastCacheRefresh
                        ? `上次刷新：${new Date(lastCacheRefresh).toLocaleString('zh-CN')}`
                        : 'POST /api/v1/admin/ops/cache/refresh'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRefreshCache()}
                    disabled={purgingCache}
                    className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${purgingCache ? 'animate-spin' : ''}`} />
                    {purgingCache ? '刷新中…' : '一键刷新全站缓存'}
                  </button>
                </div>
              </div>

              {/* 公开端点与运维快链 */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  开放订阅与关联面板
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="/feed.xml"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    RSS Feed (/feed.xml)
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="/sitemap.xml"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    Sitemap (/sitemap.xml)
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="/llms.txt"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    llms.txt
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <Link
                    to="/admin/pipeline"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    <Activity className="w-3 h-3" />
                    高产流水线
                  </Link>
                  <Link
                    to="/admin/settings"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    <Sparkles className="w-3 h-3" />
                    站点设置
                  </Link>
                </div>
              </div>
            </AdminCard>

            {/* SMTP Email Channel Diagnostics Card */}
            <AdminCard padding="md" className="flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-sky-500" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      SMTP 邮件通道诊断
                    </h3>
                  </div>
                  {emailStatus && (
                    <AdminBadge
                      tone={emailStatus.configured ? 'emerald' : 'amber'}
                      size="xs"
                    >
                      {emailStatus.configured ? (
                        <>
                          <ShieldCheck className="w-3 h-3" /> 已配置
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3 h-3" /> 未配置
                        </>
                      )}
                    </AdminBadge>
                  )}
                </div>

                {emailStatus ? (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5 text-xs">
                    <div>
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">SMTP 主机</dt>
                      <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate">
                        {emailStatus.host || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">端口 / 加密模式</dt>
                      <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 tabular-nums">
                        {emailStatus.port || '—'} · {emailStatus.mode || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">发件人邮箱</dt>
                      <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate">
                        {emailStatus.from_email || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">发件人名称</dt>
                      <dd className="mt-0.5 text-slate-800 dark:text-slate-200 truncate">
                        {emailStatus.from_name || '—'}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">
                        脱敏认证账号（不含任何明文密钥）
                      </dt>
                      <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate">
                        {emailStatus.user_masked || '—'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
                    {emailForbidden
                      ? '当前账号非超级管理员，无法读取容器 SMTP 详细状态。'
                      : '暂无 SMTP 状态信息。'}
                  </div>
                )}
              </div>

              {/* 发送测试邮件 */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="ops-test-email"
                    className="text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    发送连通性测试邮件
                  </label>
                  {!isSuperAdmin && (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">
                      需超级管理员权限
                    </span>
                  )}
                </div>

                <form onSubmit={(e) => void handleSendTestEmail(e)} className="flex gap-2">
                  <input
                    id="ops-test-email"
                    type="email"
                    required
                    value={testEmail}
                    onChange={(e) => setTestEmail(e.target.value)}
                    placeholder="输入测试收件邮箱，如 admin@example.com"
                    className="flex-1 h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={sendingEmail || !isSuperAdmin}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingEmail ? '发送中…' : '发送测试邮件'}
                  </button>
                </form>

                {emailFeedback && (
                  <div
                    className={`rounded-lg px-3 py-2 text-xs flex items-start gap-2 border ${
                      emailFeedback.type === 'success'
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200/80 dark:border-rose-500/25 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {emailFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{emailFeedback.text}</span>
                  </div>
                )}
              </div>
            </AdminCard>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminOps;
