import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Cpu,
  Database,
  ExternalLink,
  FileCode2,
  FileText,
  Flame,
  GraduationCap,
  Layers,
  MessageSquare,
  Network,
  Radio,
  RefreshCw,
  Rss,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import api, { API_BASE_URL } from '../api/config';
import { useToast } from '../components/Toast';
import { RollingNumber, SpotlightCard } from '../components/motion';
import { Skeleton } from '../components/Skeleton';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import {
  LEARNING_PROGRESS_EVENT,
  computeTrackProgress,
  readCompletedLessonKeys,
} from '../utils/learningProgress';
import { usePageMeta } from '../utils/pageMeta';

interface Sag2DomainCoverage {
  doc_type: string;
  label: string;
  indexed_documents: number;
  expected_documents: number;
  passages: number;
  coverage_pct: number;
}

interface ObservatoryPayload {
  sag2: {
    available: boolean;
    engine: {
      paper: string;
      architecture: string;
      index_backend: string;
      isolation: string;
    };
    journal_mode: string | null;
    documents_count: number;
    passages_count: number;
    vocabulary_size: number;
    fts_indexed: boolean;
    overall_coverage_pct: number;
    domains: Sag2DomainCoverage[];
    last_indexed_at: string | null;
  };
  content_engine: {
    version: string;
    scored_total: number;
    avg_review_score: number;
    pass_rate_85_pct: number;
    score_histogram: Array<{ bucket: string; count: number; pct: number }>;
    daily_7d: Array<{ date: string; label: string; count: number; avg_score: number | null }>;
    avg_daily_output_7d: number;
    avg_score_7d: number;
    category_distribution: Array<{
      key: string;
      label: string;
      color: string;
      count: number;
      pct: number;
    }>;
    topic_tag_distribution: Array<{ tag: string; count: number; pct: number }>;
    curriculum_progress: {
      total_published: number;
      total_planned: number;
      overall_pct: number;
      tracks: Array<{
        series_key: string;
        series_title: string;
        primary_category: string;
        beginner_friendly: boolean;
        published_lessons: number;
        total_lessons: number;
        completion_pct: number;
      }>;
    };
  };
  ecosystem: {
    counts: {
      articles: number;
      hotspots: number;
      prompts: number;
      forum_threads: number;
      comments: number;
      total_assets: number;
    };
    protocols: Array<{
      id: string;
      name: string;
      path: string;
      format: string;
      description: string;
      status: string;
    }>;
  };
  generated_at: string;
}

const DOMAIN_COLORS: Record<string, string> = {
  AI模型: '#0ea5e9',
  AI应用: '#8b5cf6',
  AI基础设施: '#10b981',
  AI行业: '#f59e0b',
  AI政策与安全: '#f43f5e',
};

const BUCKET_BAR_STYLE: Record<string, string> = {
  '95-100': 'bg-emerald-500',
  '90-94': 'bg-sky-500',
  '85-89': 'bg-indigo-500',
  '80-84': 'bg-amber-500',
  '<80': 'bg-slate-400 dark:bg-slate-600',
};

/**
 * 轻量原生 SVG 环形进度仪表（零图表库依赖）
 */
const ProgressRing: React.FC<{
  percent: number;
  secondaryPercent?: number;
  color: string;
  size?: number;
  strokeWidth?: number;
}> = ({ percent, secondaryPercent, color, size = 76, strokeWidth = 6 }) => {
  const clamped = Math.min(100, Math.max(0, percent));
  const r = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - clamped / 100);

  const innerR = r - strokeWidth - 2;
  const innerCirc = 2 * Math.PI * innerR;
  const secClamped =
    typeof secondaryPercent === 'number' ? Math.min(100, Math.max(0, secondaryPercent)) : null;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        className="text-slate-100 dark:text-slate-800"
        strokeWidth={strokeWidth}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        className="transition-all duration-500"
      />
      {secClamped !== null && innerR > 8 && (
        <>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={innerR}
            fill="none"
            stroke="currentColor"
            className="text-slate-100 dark:text-slate-800/80"
            strokeWidth={3.5}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={innerR}
            fill="none"
            stroke="#22c55e"
            strokeWidth={3.5}
            strokeLinecap="round"
            strokeDasharray={innerCirc}
            strokeDashoffset={innerCirc * (1 - secClamped / 100)}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
            className="transition-all duration-500"
          />
        </>
      )}
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        className="fill-slate-900 dark:fill-white font-mono font-bold"
        style={{ fontSize: '13px' }}
      >
        {Math.round(clamped)}%
      </text>
    </svg>
  );
};

export type ProbeCacheStatus = 'HIT' | 'MISS' | 'REVALIDATED' | 'BYPASS';

export interface LatencyProbeResult {
  query: string;
  searchRttMs: number;
  healthRttMs: number;
  searchTookMs: number | null;
  searchEngine: string;
  hitCount: number;
  cacheStatus: ProbeCacheStatus;
  searchStatus: number;
  healthStatus: number;
  probedAt: string;
}

interface SearchProbeResponse {
  query?: string;
  engine?: string;
  took_ms?: number;
  articles?: unknown[];
  hotspots?: unknown[];
  prompts?: unknown[];
  threads?: unknown[];
}

/**
 * 解析 CDN / 代理 / 浏览器缓存命中状态（cf-cache-status > x-cache > age > transferSize）
 */
export function detectCacheStatus(
  headers: Pick<Headers, 'get'>,
  transferSize?: number,
): ProbeCacheStatus {
  const cfStatus = (headers.get('cf-cache-status') || '').toUpperCase().trim();
  if (cfStatus === 'HIT') return 'HIT';
  if (cfStatus === 'REVALIDATED' || cfStatus === 'UPDATING' || cfStatus === 'STALE') {
    return 'REVALIDATED';
  }
  if (cfStatus === 'MISS' || cfStatus === 'EXPIRED') return 'MISS';

  const xCache = (headers.get('x-cache') || '').toUpperCase().trim();
  if (xCache.includes('HIT')) return 'HIT';
  if (xCache.includes('MISS')) return 'MISS';

  const ageRaw = headers.get('age');
  if (ageRaw !== null) {
    const ageNum = Number(ageRaw);
    if (Number.isFinite(ageNum) && ageNum > 0) return 'HIT';
  }

  if (typeof transferSize === 'number' && transferSize === 0) {
    return 'HIT';
  }

  return cfStatus === 'BYPASS' || cfStatus === 'DYNAMIC' ? 'BYPASS' : 'MISS';
}

const CACHE_BADGE_META: Record<ProbeCacheStatus, { label: string; cls: string }> = {
  HIT: {
    label: 'HIT',
    cls: 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/30',
  },
  REVALIDATED: {
    label: 'REVALIDATED',
    cls: 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/30',
  },
  MISS: {
    label: 'MISS',
    cls: 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/30',
  },
  BYPASS: {
    label: 'BYPASS',
    cls: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700',
  },
};

export interface OpenProtocolSpec {
  id: string;
  name: string;
  path: string;
  format: string;
  description: string;
  status: string;
}

export const DEFAULT_OPEN_PROTOCOLS: ReadonlyArray<OpenProtocolSpec> = [
  {
    id: 'rss',
    name: 'RSS 2.0 Feed',
    path: '/feed.xml',
    format: 'application/rss+xml',
    description: '标准全站 RSS 订阅流，含原创长文与前沿热点精读',
    status: 'active',
  },
  {
    id: 'rss-alias',
    name: 'RSS 兼容入口',
    path: '/rss.xml',
    format: 'application/rss+xml',
    description: '兼容主流阅读器自动发现的 RSS 别名路径',
    status: 'active',
  },
  {
    id: 'atom',
    name: 'Atom 1.0 Feed',
    path: '/atom.xml',
    format: 'application/atom+xml',
    description: '符合 RFC 4287 的 Atom 订阅源，支持精确更新时间',
    status: 'active',
  },
  {
    id: 'json-feed',
    name: 'JSON Feed 1.1',
    path: '/feed.json',
    format: 'application/feed+json',
    description: '面向开发者与自动化流水线的结构化 JSON 订阅协议',
    status: 'active',
  },
  {
    id: 'sitemap',
    name: 'XML Sitemap',
    path: '/sitemap.xml',
    format: 'application/xml',
    description: '全站规范 BrowserRouter 路由索引，助力搜索引擎实时收录',
    status: 'active',
  },
  {
    id: 'llms-txt',
    name: 'llms.txt Agent 发现协议',
    path: '/llms.txt',
    format: 'text/markdown',
    description: '面向 AI Coding / Research Agent 的结构化站点地图与知识目录',
    status: 'active',
  },
];

export interface ProtocolProbeResult {
  path: string;
  ok: boolean;
  status: number;
  statusText: string;
  method: 'HEAD' | 'GET';
  contentType: string;
  latencyMs: number;
  error?: string;
  checkedAt: string;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * 在线探活单个开放协议端点：优先使用 HEAD，遇 403/405/501 或网络拒绝时自动回退 GET。
 */
export async function probeSingleProtocol(
  path: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ProtocolProbeResult> {
  const checkedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });

  const runAttempt = async (method: 'HEAD' | 'GET'): Promise<Response> =>
    fetchImpl(path, { method, credentials: 'omit', cache: 'no-store' });

  const startedAt = nowMs();
  let usedMethod: 'HEAD' | 'GET' = 'HEAD';
  let res: Response | null = null;
  let lastError: string | undefined;

  try {
    res = await runAttempt('HEAD');
    if (res.status === 405 || res.status === 501 || res.status === 403) {
      usedMethod = 'GET';
      res = await runAttempt('GET');
    }
  } catch (err) {
    try {
      usedMethod = 'GET';
      res = await runAttempt('GET');
    } catch (fallbackErr) {
      lastError =
        fallbackErr instanceof Error
          ? fallbackErr.message
          : err instanceof Error
            ? err.message
            : '网络不可达';
    }
  }

  const latencyMs = Number(Math.max(0, nowMs() - startedAt).toFixed(1));

  if (!res) {
    return {
      path,
      ok: false,
      status: 0,
      statusText: 'NETWORK_ERROR',
      method: usedMethod,
      contentType: '—',
      latencyMs,
      error: lastError || '连接失败',
      checkedAt,
    };
  }

  // 若走了 GET 回退，立即释放响应体避免下载大 XML/JSON
  if (usedMethod === 'GET' && res.body && typeof res.body.cancel === 'function') {
    void res.body.cancel().catch(() => {});
  }

  const rawContentType = res.headers.get('content-type') || '';
  const contentType = rawContentType.split(';')[0]?.trim() || '—';

  return {
    path,
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    statusText: res.statusText || (res.ok ? 'OK' : 'ERROR'),
    method: usedMethod,
    contentType,
    latencyMs,
    checkedAt,
  };
}

/**
 * 并发探活全部开放协议端点（单项异常绝不阻断其余协议）。
 */
export async function probeAllProtocols(
  paths: ReadonlyArray<string>,
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, ProtocolProbeResult>> {
  const entries = await Promise.all(
    paths.map(async (p) => [p, await probeSingleProtocol(p, fetchImpl)] as const),
  );
  const map: Record<string, ProtocolProbeResult> = {};
  for (const [p, result] of entries) {
    map[p] = result;
  }
  return map;
}

export interface EtagBenchmarkEndpointSpec {
  id: string;
  label: string;
  path: string;
  category: string;
}

export const ETAG_BENCHMARK_ENDPOINTS: ReadonlyArray<EtagBenchmarkEndpointSpec> = [
  {
    id: 'search',
    label: '统一 BM25 搜索',
    path: '/api/v1/search?q=MLA',
    category: 'SAG2 FTS5',
  },
  {
    id: 'hotspots',
    label: 'AI 热点列表',
    path: '/api/v1/hotspots?page=1&page_size=5',
    category: '热点流',
  },
  {
    id: 'articles-featured',
    label: '精选原创文章',
    path: '/api/v1/articles/featured',
    category: '原创长文',
  },
  {
    id: 'forum-leaderboard',
    label: '社区思辨榜',
    path: '/api/v1/forum/leaderboard',
    category: '技术论坛',
  },
  {
    id: 'radar-overview',
    label: 'AI 技术雷达全景',
    path: '/api/v1/radar/overview',
    category: '趋势雷达',
  },
  {
    id: 'stats-observatory',
    label: '工程观测台遥测',
    path: '/api/v1/stats/observatory',
    category: '观测遥测',
  },
];

export interface EtagBenchmarkRowResult {
  id: string;
  label: string;
  path: string;
  category: string;
  coldStatus: number;
  coldMs: number;
  coldBytes: number;
  etag: string | null;
  cacheControl: string | null;
  warmStatus: number | null;
  warmMs: number | null;
  warmBytes: number;
  is304: boolean;
  latencyDeltaPct: number | null;
  bandwidthSavedPct: number;
  error?: string;
  probedAt: string;
}

export interface EtagBenchmarkSummary {
  total: number;
  probedCount: number;
  hit304Count: number;
  totalColdBytes: number;
  totalWarmBytes: number;
  overallBandwidthSavedPct: number;
  avgColdMs: number;
  avgWarmMs: number;
  avgLatencyDeltaPct: number | null;
}

/**
 * 计算二次协商相对首次 200 OK 载荷的带宽节省百分比（0~100）。
 */
export function computeBandwidthSavedPct(coldBytes: number, warmBytes: number): number {
  if (!Number.isFinite(coldBytes) || coldBytes <= 0) return 0;
  const safeWarm = Number.isFinite(warmBytes) && warmBytes > 0 ? warmBytes : 0;
  const pct = ((coldBytes - safeWarm) / coldBytes) * 100;
  return Number(Math.max(0, Math.min(100, pct)).toFixed(1));
}

/**
 * 计算往返延迟下降比例（正数代表延迟下降 X%，负数代表抖动略升）。
 */
export function computeLatencyDeltaPct(coldMs: number, warmMs: number | null): number | null {
  if (warmMs === null || !Number.isFinite(coldMs) || coldMs <= 0 || !Number.isFinite(warmMs)) {
    return null;
  }
  return Number((((coldMs - warmMs) / coldMs) * 100).toFixed(1));
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function measureUtf8Bytes(text: string): number {
  if (!text) return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length;
}

/**
 * 实测单个公开端点的 200 OK → If-None-Match 304 Not Modified 零拷贝协商闭环。
 */
export async function probeSingleEtagEndpoint(
  spec: EtagBenchmarkEndpointSpec,
  fetchImpl: typeof fetch = fetch,
  apiBaseUrl: string = API_BASE_URL,
): Promise<EtagBenchmarkRowResult> {
  const probedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  const targetUrl = `${apiBaseUrl}${spec.path}`;

  try {
    const coldStart = nowMs();
    const res1 = await fetchImpl(targetUrl, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
    });
    const coldText = await res1.text().catch(() => '');
    const coldMs = Number(Math.max(0.1, nowMs() - coldStart).toFixed(1));

    const headerLen1 = Number(res1.headers.get('content-length') || 0);
    const measured1 = measureUtf8Bytes(coldText);
    const coldBytes =
      measured1 > 0 ? measured1 : Number.isFinite(headerLen1) && headerLen1 > 0 ? headerLen1 : 0;
    const etag = res1.headers.get('etag');
    const cacheControl = res1.headers.get('cache-control');

    if (res1.status < 200 || res1.status >= 300 || !etag) {
      return {
        ...spec,
        coldStatus: res1.status,
        coldMs,
        coldBytes,
        etag,
        cacheControl,
        warmStatus: null,
        warmMs: null,
        warmBytes: coldBytes,
        is304: false,
        latencyDeltaPct: null,
        bandwidthSavedPct: 0,
        error: res1.status >= 200 && res1.status < 300 ? '未返回 ETag 响应头' : `HTTP ${res1.status}`,
        probedAt,
      };
    }

    const warmStart = nowMs();
    const res2 = await fetchImpl(targetUrl, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      headers: { 'If-None-Match': etag },
    });
    let warmBytes = 0;
    if (res2.status !== 304) {
      const warmText = await res2.text().catch(() => '');
      const headerLen2 = Number(res2.headers.get('content-length') || 0);
      const measured2 = measureUtf8Bytes(warmText);
      warmBytes =
        measured2 > 0 ? measured2 : Number.isFinite(headerLen2) && headerLen2 > 0 ? headerLen2 : 0;
    }
    const warmMs = Number(Math.max(0.1, nowMs() - warmStart).toFixed(1));
    const is304 = res2.status === 304;

    return {
      ...spec,
      coldStatus: res1.status,
      coldMs,
      coldBytes,
      etag,
      cacheControl,
      warmStatus: res2.status,
      warmMs,
      warmBytes,
      is304,
      latencyDeltaPct: computeLatencyDeltaPct(coldMs, warmMs),
      bandwidthSavedPct: computeBandwidthSavedPct(coldBytes, warmBytes),
      probedAt,
    };
  } catch (err) {
    return {
      ...spec,
      coldStatus: 0,
      coldMs: 0,
      coldBytes: 0,
      etag: null,
      cacheControl: null,
      warmStatus: null,
      warmMs: null,
      warmBytes: 0,
      is304: false,
      latencyDeltaPct: null,
      bandwidthSavedPct: 0,
      error: err instanceof Error ? err.message : '网络请求失败',
      probedAt,
    };
  }
}

/**
 * 顺序实测全部核心公开端点的 200 → 304 协商，避免浏览器同域连接池竞争污染延迟读数。
 */
export async function runEtagBenchmarkMatrix(
  endpoints: ReadonlyArray<EtagBenchmarkEndpointSpec> = ETAG_BENCHMARK_ENDPOINTS,
  fetchImpl: typeof fetch = fetch,
  apiBaseUrl: string = API_BASE_URL,
  onProgress?: (result: EtagBenchmarkRowResult) => void,
): Promise<Record<string, EtagBenchmarkRowResult>> {
  const map: Record<string, EtagBenchmarkRowResult> = {};
  for (const spec of endpoints) {
    const row = await probeSingleEtagEndpoint(spec, fetchImpl, apiBaseUrl);
    map[spec.path] = row;
    onProgress?.(row);
  }
  return map;
}

export function summarizeEtagBenchmark(
  results: ReadonlyArray<EtagBenchmarkRowResult>,
  totalEndpoints: number = ETAG_BENCHMARK_ENDPOINTS.length,
): EtagBenchmarkSummary | null {
  if (results.length === 0) return null;
  const hit304Count = results.filter((r) => r.is304).length;
  const totalColdBytes = results.reduce((acc, r) => acc + r.coldBytes, 0);
  const totalWarmBytes = results.reduce((acc, r) => acc + r.warmBytes, 0);
  const validCold = results.filter((r) => r.coldMs > 0);
  const validWarm = results.filter((r) => r.warmMs !== null && r.warmMs > 0);
  const avgColdMs =
    validCold.length > 0
      ? Number((validCold.reduce((acc, r) => acc + r.coldMs, 0) / validCold.length).toFixed(1))
      : 0;
  const avgWarmMs =
    validWarm.length > 0
      ? Number(
          (validWarm.reduce((acc, r) => acc + (r.warmMs ?? 0), 0) / validWarm.length).toFixed(1),
        )
      : 0;
  return {
    total: totalEndpoints,
    probedCount: results.length,
    hit304Count,
    totalColdBytes,
    totalWarmBytes,
    overallBandwidthSavedPct: computeBandwidthSavedPct(totalColdBytes, totalWarmBytes),
    avgColdMs,
    avgWarmMs,
    avgLatencyDeltaPct:
      validWarm.length > 0 ? computeLatencyDeltaPct(avgColdMs, avgWarmMs) : null,
  };
}

const Observatory: React.FC = () => {
  const { showToast } = useToast();
  usePageMeta({
    title: 'AI 工程透明观测台',
    description:
      '公开透明展示 Agentic-SAG2 零向量检索语料覆盖率、Anti-Slop v3 审稿质量分布、一至四期 20 条教学专栏进度与站内开放订阅协议状态。',
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<ObservatoryPayload | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [completedKeys, setCompletedKeys] = useState<string[]>(() => readCompletedLessonKeys());
  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probeResult, setProbeResult] = useState<LatencyProbeResult | null>(null);
  const [probingProtocols, setProbingProtocols] = useState(false);
  const [protocolProbes, setProtocolProbes] = useState<Record<string, ProtocolProbeResult>>({});
  const [protocolProbedAt, setProtocolProbedAt] = useState<string | null>(null);
  const [probingEtagMatrix, setProbingEtagMatrix] = useState(false);
  const [etagResults, setEtagResults] = useState<Record<string, EtagBenchmarkRowResult>>({});
  const [etagBenchmarkedAt, setEtagBenchmarkedAt] = useState<string | null>(null);

  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await api.get<ObservatoryPayload>('/stats/observatory');
      setData(res.data);
    } catch {
      setError('工程观测台遥测数据加载失败，请稍后重试');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  useEffect(() => {
    const sync = () => setCompletedKeys(readCompletedLessonKeys());
    window.addEventListener(LEARNING_PROGRESS_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(LEARNING_PROGRESS_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const completedKeySet = useMemo(() => new Set(completedKeys), [completedKeys]);

  const handleCopyProtocol = async (protoId: string, path: string, name: string) => {
    const fullUrl = `${window.location.origin}${path}`;
    const ok = await copyToClipboard(fullUrl);
    if (ok) {
      setCopiedId(protoId);
      showToast(`已复制 ${name} 地址：${fullUrl}`, 'success');
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === protoId ? null : cur));
      }, 2200);
    } else {
      showToast('复制失败，请点击右侧打开链接后手动复制', 'error');
    }
  };

  const maxDailyCount = useMemo(() => {
    const days = data?.content_engine.daily_7d || [];
    return Math.max(1, ...days.map((d) => d.count));
  }, [data]);

  const maxHistogramCount = useMemo(() => {
    const hist = data?.content_engine.score_histogram || [];
    return Math.max(1, ...hist.map((b) => b.count));
  }, [data]);

  const handleRunLatencyProbe = useCallback(async () => {
    if (probing) return;
    setProbing(true);
    setProbeError(null);
    const probeQuery = 'Muon';
    const healthUrl = `${API_BASE_URL}/api/v1/health`;
    const searchUrl = `${API_BASE_URL}/api/v1/search?q=${encodeURIComponent(probeQuery)}`;

    try {
      const healthStart = performance.now();
      const healthRes = await fetch(healthUrl, { method: 'GET', credentials: 'omit' });
      const healthRttMs = Number((performance.now() - healthStart).toFixed(1));

      const searchStart = performance.now();
      const searchRes = await fetch(searchUrl, { method: 'GET', credentials: 'omit' });
      const searchJson = (await searchRes.json().catch(() => ({}))) as SearchProbeResponse;
      const searchRttMs = Number((performance.now() - searchStart).toFixed(1));

      let transferSize: number | undefined;
      if (typeof performance.getEntriesByName === 'function') {
        const entries = performance.getEntriesByName(
          new URL(searchUrl, window.location.origin).href,
        ) as PerformanceResourceTiming[];
        const latest = entries.length > 0 ? entries[entries.length - 1] : undefined;
        if (latest && typeof latest.transferSize === 'number' && latest.encodedBodySize > 0) {
          transferSize = latest.transferSize;
        }
      }

      const hitCount =
        (Array.isArray(searchJson.articles) ? searchJson.articles.length : 0) +
        (Array.isArray(searchJson.hotspots) ? searchJson.hotspots.length : 0) +
        (Array.isArray(searchJson.prompts) ? searchJson.prompts.length : 0) +
        (Array.isArray(searchJson.threads) ? searchJson.threads.length : 0);

      const result: LatencyProbeResult = {
        query: probeQuery,
        searchRttMs,
        healthRttMs,
        searchTookMs: typeof searchJson.took_ms === 'number' ? Number(searchJson.took_ms.toFixed(2)) : null,
        searchEngine: searchJson.engine || 'sag2_fts5',
        hitCount,
        cacheStatus: detectCacheStatus(searchRes.headers, transferSize),
        searchStatus: searchRes.status,
        healthStatus: healthRes.status,
        probedAt: new Date().toLocaleTimeString('zh-CN', { hour12: false }),
      };

      setProbeResult(result);
      showToast(
        `实测完成：RTT ${result.searchRttMs}ms · FTS5 ${result.searchTookMs ?? '—'}ms (${result.cacheStatus})`,
        'success',
      );
    } catch {
      setProbeError('实时延迟探针请求失败，请检查网络连接后重试');
      showToast('延迟探针测速失败', 'error');
    } finally {
      setProbing(false);
    }
  }, [probing, showToast]);

  const generatedTimeText = useMemo(() => {
    if (!data?.generated_at) return '—';
    const d = new Date(data.generated_at);
    if (Number.isNaN(d.getTime())) return data.generated_at;
    return d.toLocaleString('zh-CN', { hour12: false });
  }, [data?.generated_at]);

  const protocolList = useMemo<ReadonlyArray<OpenProtocolSpec>>(() => {
    const remote = data?.ecosystem.protocols;
    return remote && remote.length > 0 ? remote : DEFAULT_OPEN_PROTOCOLS;
  }, [data?.ecosystem.protocols]);

  const protocolProbeSummary = useMemo(() => {
    const results = protocolList
      .map((p) => protocolProbes[p.path])
      .filter((r): r is ProtocolProbeResult => Boolean(r));
    if (results.length === 0) return null;
    const okCount = results.filter((r) => r.ok).length;
    const avgMs = Math.round(results.reduce((acc, r) => acc + r.latencyMs, 0) / results.length);
    return { okCount, total: protocolList.length, avgMs };
  }, [protocolList, protocolProbes]);

  const etagSummary = useMemo(() => {
    const ordered = ETAG_BENCHMARK_ENDPOINTS.map((ep) => etagResults[ep.path]).filter(
      (r): r is EtagBenchmarkRowResult => Boolean(r),
    );
    return summarizeEtagBenchmark(ordered, ETAG_BENCHMARK_ENDPOINTS.length);
  }, [etagResults]);

  const handleRunEtagBenchmark = useCallback(async () => {
    if (probingEtagMatrix) return;
    setProbingEtagMatrix(true);
    setEtagResults({});
    try {
      const results = await runEtagBenchmarkMatrix(
        ETAG_BENCHMARK_ENDPOINTS,
        fetch,
        API_BASE_URL,
        (row) => {
          setEtagResults((prev) => ({ ...prev, [row.path]: row }));
        },
      );
      setEtagResults(results);
      setEtagBenchmarkedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
      const rows = Object.values(results);
      const hits = rows.filter((r) => r.is304).length;
      const summary = summarizeEtagBenchmark(rows, ETAG_BENCHMARK_ENDPOINTS.length);
      showToast(
        `304 基准完成：${hits}/${ETAG_BENCHMARK_ENDPOINTS.length} 端点命中 304 · 载荷节省 ${summary?.overallBandwidthSavedPct ?? 0}%`,
        hits === ETAG_BENCHMARK_ENDPOINTS.length ? 'success' : 'info',
      );
    } catch {
      showToast('HTTP 304 缓存矩阵基准测试失败，请稍后重试', 'error');
    } finally {
      setProbingEtagMatrix(false);
    }
  }, [probingEtagMatrix, showToast]);

  const handleProbeAllProtocols = useCallback(async () => {
    if (probingProtocols) return;
    setProbingProtocols(true);
    try {
      const paths = protocolList.map((p) => p.path);
      const results = await probeAllProtocols(paths);
      setProtocolProbes(results);
      const checkedAt = new Date().toLocaleTimeString('zh-CN', { hour12: false });
      setProtocolProbedAt(checkedAt);
      const okCount = Object.values(results).filter((r) => r.ok).length;
      showToast(
        `开放协议在线巡检完成：${okCount}/${paths.length} 项绿灯可达`,
        okCount === paths.length ? 'success' : 'info',
      );
    } catch {
      showToast('开放协议在线巡检失败，请稍后重试', 'error');
    } finally {
      setProbingProtocols(false);
    }
  }, [probingProtocols, protocolList, showToast]);

  return (
    <div className="w-full max-w-6xl mx-auto px-3.5 sm:px-6 lg:px-8 py-5 sm:py-8 space-y-6 overflow-x-clip">
      {/* ===== 刊头：2026 极客工程透明观测台 ===== */}
      <header className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-[#0B0F17] editorial-grid-bg p-4 sm:p-6 min-w-0">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 min-w-0">
          <div className="space-y-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-[11px] font-mono font-semibold tracking-wider uppercase">
                <Activity className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
                ENGINEERING OBSERVATORY
              </span>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                PUBLIC TELEMETRY · READ-ONLY
              </span>
            </div>

            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight break-words">
              AI 工程透明观测台
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
              实时公开 DevLog 的 Agentic-SAG2 零向量只读语料引擎、Anti-Slop v3 内容质量闸门、一至四期 236 讲课程建设进度与开放协议矩阵。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-observatory-probe="1"
              onClick={() => void handleRunLatencyProbe()}
              disabled={probing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300/80 dark:border-amber-500/40 bg-amber-50/90 dark:bg-amber-500/10 hover:bg-amber-100/90 dark:hover:bg-amber-500/20 text-xs font-semibold text-amber-800 dark:text-amber-300 transition-colors disabled:opacity-60"
            >
              <Zap className={`w-3.5 h-3.5 text-amber-500 ${probing ? 'animate-pulse' : ''}`} />
              <span>{probing ? '测速中...' : '实测检索延迟'}</span>
            </button>
            <button
              type="button"
              onClick={() => void loadData(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>刷新遥测</span>
            </button>
            <Link
              to="/constellation"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 text-xs font-semibold no-underline hover:no-underline transition-colors"
            >
              <Network className="w-3.5 h-3.5 text-sky-400 dark:text-sky-600" />
              <span>探索神经星图</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
          </div>
        </div>

        {(probeResult || probeError) && (
          <div
            data-observatory-probe-panel="1"
            className={`mt-4 rounded-xl border p-3.5 space-y-2.5 ${
              probeError
                ? 'border-rose-200/80 dark:border-rose-500/30 bg-rose-50/60 dark:bg-rose-500/10'
                : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/70'
            }`}
          >
            {probeError ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300">
                <span>{probeError}</span>
                <button
                  type="button"
                  onClick={() => void handleRunLatencyProbe()}
                  className="font-semibold underline hover:opacity-80"
                >
                  重新测速
                </button>
              </div>
            ) : probeResult ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                  <div className="flex flex-wrap items-center gap-2 text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-white">
                      <Zap className="w-3.5 h-3.5 text-amber-500" />
                      终端 → 源站实时探针
                    </span>
                    <span className="text-slate-400">
                      /api/v1/search?q={probeResult.query}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-[10px] text-slate-600 dark:text-slate-300">
                      {probeResult.searchEngine}
                    </span>
                  </div>
                  <span className="text-slate-400 tabular-nums">
                    实测于 {probeResult.probedAt}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 flex items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">网络往返 RTT</div>
                      <div className="text-[10px] font-mono text-slate-400 truncate tabular-nums">
                        /health 基线 {probeResult.healthRttMs} ms
                      </div>
                    </div>
                    <RollingNumber
                      value={probeResult.searchRttMs}
                      suffix=" ms"
                      className="text-base font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400 shrink-0"
                    />
                  </div>

                  <div className="rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 flex items-baseline justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">源站 FTS5 耗时</div>
                      <div className="text-[10px] font-mono text-slate-400 truncate tabular-nums">
                        命中 {probeResult.hitCount} 条结果
                      </div>
                    </div>
                    <span className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                      {probeResult.searchTookMs !== null ? (
                        <RollingNumber value={probeResult.searchTookMs} suffix=" ms" />
                      ) : (
                        '—'
                      )}
                    </span>
                  </div>

                  <div className="rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] text-slate-500 dark:text-slate-400">缓存命中状态</div>
                      <div className="text-[10px] font-mono text-slate-400 truncate tabular-nums">
                        HTTP {probeResult.searchStatus} / {probeResult.healthStatus}
                      </div>
                    </div>
                    <span
                      data-observatory-cache-status={probeResult.cacheStatus}
                      className={`px-2 py-0.5 rounded-md border text-xs font-mono font-bold shrink-0 ${
                        CACHE_BADGE_META[probeResult.cacheStatus].cls
                      }`}
                    >
                      {CACHE_BADGE_META[probeResult.cacheStatus].label}
                    </span>
                  </div>
                </div>

                {probeResult.searchTookMs !== null && probeResult.searchRttMs > 0 && (
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-sky-100 dark:bg-sky-950/60 overflow-hidden flex">
                      <div
                        className="h-full bg-emerald-500"
                        style={{
                          width: `${Math.min(100, Math.max(2, (probeResult.searchTookMs / probeResult.searchRttMs) * 100))}%`,
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
                      <span>绿色：源站 FTS5 计算（took_ms）</span>
                      <span>
                        计算占比{' '}
                        {Math.min(100, Math.round((probeResult.searchTookMs / probeResult.searchRttMs) * 100))}%
                      </span>
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}

        <div className="mt-4 pt-3 border-t border-slate-200/70 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
          <span>零密钥 · 零 PII · 60s 边缘缓存 + ETag</span>
          <span className="tabular-nums">快照生成：{generatedTimeText}</span>
        </div>
      </header>

      {error && (
        <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 p-4 flex items-center justify-between gap-3">
          <span className="text-sm text-rose-700 dark:text-rose-300">{error}</span>
          <button
            type="button"
            onClick={() => void loadData(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 text-white hover:bg-rose-500"
          >
            重试
          </button>
        </div>
      )}

      {/* ===== 模块 1：Agentic-SAG2 零向量只读检索引擎状态卡 ===== */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-500/10 border border-sky-200/70 dark:border-sky-500/25 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  Agentic-SAG2 零向量检索引擎
                </h2>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {data?.sag2.engine.paper || 'arXiv:2610.22588v2'}
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                基于 SQLite FTS5 + BM25 IDF 的无嵌入多跳超图语料库，物理只读隔离（?mode=ro）。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-semibold border ${
                data?.sag2.available
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/30'
                  : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/30'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {loading
                ? '探测中...'
                : data?.sag2.available
                  ? `在线 · ${data.sag2.journal_mode || 'DELETE'}`
                  : '语料待构建'}
            </span>
          </div>
        </div>

        {/* 4 项核心指标 */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              label: '已索引脱敏文档',
              value: data?.sag2.documents_count ?? 0,
              unit: '篇',
              suffix: undefined as string | undefined,
              format: undefined as Intl.NumberFormatOptions | undefined,
              sub: '覆盖全站 4 类公开内容',
            },
            {
              label: '段落分片数（Passages）',
              value: data?.sag2.passages_count ?? 0,
              unit: '片',
              suffix: undefined as string | undefined,
              format: undefined as Intl.NumberFormatOptions | undefined,
              sub: '950~1200 字结构化切片',
            },
            {
              label: 'BM25 IDF 词表规模',
              value: data?.sag2.vocabulary_size ?? 0,
              unit: '词项',
              suffix: undefined as string | undefined,
              format: undefined as Intl.NumberFormatOptions | undefined,
              sub: '技术复合词保留分词器',
            },
            {
              label: '语料综合覆盖率',
              value: data?.sag2.overall_coverage_pct ?? 0,
              unit: '',
              suffix: '%',
              format: { maximumFractionDigits: 1 } as Intl.NumberFormatOptions,
              sub: data?.sag2.fts_indexed ? 'FTS5 倒排索引就绪' : '按需同步中',
            },
          ].map((kpi) => (
            <SpotlightCard
              key={kpi.label}
              className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 min-w-0"
            >
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{kpi.label}</div>
              <div className="mt-1.5 flex items-baseline gap-1">
                {loading ? (
                  <Skeleton className="h-6 w-20" />
                ) : (
                  <>
                    <RollingNumber
                      value={kpi.value}
                      suffix={kpi.suffix}
                      format={kpi.format}
                      locales="zh-CN"
                      className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white"
                    />
                    {kpi.unit && (
                      <span className="text-xs text-slate-400 dark:text-slate-500">{kpi.unit}</span>
                    )}
                  </>
                )}
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500 truncate">{kpi.sub}</div>
            </SpotlightCard>
          ))}
        </div>

        {/* 4 域覆盖率条 */}
        {data?.sag2.domains && data.sag2.domains.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            {data.sag2.domains.map((dom) => (
              <div
                key={dom.doc_type}
                className="rounded-xl border border-slate-200/70 dark:border-slate-800/90 p-3 space-y-2 min-w-0"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {dom.label}
                  </span>
                  <span className="font-mono font-semibold text-sky-600 dark:text-sky-400 tabular-nums shrink-0">
                    {dom.coverage_pct}%
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sky-500 transition-all duration-500"
                    style={{ width: `${Math.min(100, dom.coverage_pct)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
                  <span>
                    {dom.indexed_documents}/{dom.expected_documents} 篇
                  </span>
                  <span>{dom.passages} 分片</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* ===== 模块 2（Wave 15）：全站 HTTP 304 零拷贝缓存矩阵实时基准台 ===== */}
      <section
        data-observatory-etag-matrix="1"
        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5 min-w-0"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/25 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <Zap className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  ⚡ 全站 HTTP 304 零拷贝缓存矩阵实时基准台
                </h2>
                <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  Weak ETag · PRAGMA data_version
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                实时顺序对比 6 大公开接口首次 <span className="font-mono">200 OK</span> 完整载荷与二次携带{' '}
                <span className="font-mono">If-None-Match</span> 的 <span className="font-mono">304 Not Modified</span> 零体返回。
              </p>
            </div>
          </div>

          <button
            type="button"
            data-observatory-etag-run="1"
            onClick={() => void handleRunEtagBenchmark()}
            disabled={probingEtagMatrix}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-amber-300/80 dark:border-amber-500/40 bg-amber-50/90 dark:bg-amber-500/10 hover:bg-amber-100/90 dark:hover:bg-amber-500/20 text-xs font-semibold text-amber-800 dark:text-amber-300 transition-colors disabled:opacity-60 shrink-0"
          >
            <Zap className={`w-3.5 h-3.5 text-amber-500 ${probingEtagMatrix ? 'animate-pulse' : ''}`} />
            <span>{probingEtagMatrix ? '基准实测中...' : '一键实测 6 端点 200 → 304'}</span>
          </button>
        </div>

        {etagSummary && (
          <SpotlightCard
            data-observatory-etag-summary="1"
            className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-3.5"
          >
            <div className="min-w-0">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">304 协商命中率</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  <RollingNumber value={etagSummary.hit304Count} />/{etagSummary.total}
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {etagBenchmarkedAt ? `实测于 ${etagBenchmarkedAt}` : '进行中'}
                </span>
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">载荷带宽节省比例</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span
                  data-observatory-etag-saved-pct="1"
                  className="text-lg font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400"
                >
                  <RollingNumber value={etagSummary.overallBandwidthSavedPct} suffix="%" />
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums truncate">
                  {formatByteSize(etagSummary.totalColdBytes)} → {formatByteSize(etagSummary.totalWarmBytes)}
                </span>
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">平均往返延迟对比</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  <RollingNumber value={etagSummary.avgColdMs} suffix="ms" /> →{' '}
                  <RollingNumber value={etagSummary.avgWarmMs} suffix="ms" />
                </span>
                {etagSummary.avgLatencyDeltaPct !== null && (
                  <span
                    className={`text-[11px] font-mono font-semibold tabular-nums ${
                      etagSummary.avgLatencyDeltaPct >= 0
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {etagSummary.avgLatencyDeltaPct >= 0
                      ? `↓${etagSummary.avgLatencyDeltaPct}%`
                      : `↑${Math.abs(etagSummary.avgLatencyDeltaPct)}%`}
                  </span>
                )}
              </div>
            </div>
          </SpotlightCard>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {ETAG_BENCHMARK_ENDPOINTS.map((spec) => {
            const row = etagResults[spec.path];
            return (
              <div
                key={spec.id}
                data-etag-endpoint={spec.path}
                className={`rounded-xl border p-3.5 space-y-2.5 min-w-0 transition-colors ${
                  row
                    ? row.is304
                      ? 'border-emerald-200/90 dark:border-emerald-500/35 bg-emerald-50/20 dark:bg-emerald-500/[0.04]'
                      : 'border-amber-200/90 dark:border-amber-500/35 bg-amber-50/20 dark:bg-amber-500/[0.04]'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40'
                }`}
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {spec.label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
                        {spec.category}
                      </span>
                    </div>
                    <div
                      className="mt-0.5 font-mono text-[11px] text-primary-600 dark:text-primary-400 truncate"
                      title={spec.path}
                    >
                      {spec.path}
                    </div>
                  </div>

                  {row ? (
                    <span
                      data-etag-status={row.is304 ? '304' : String(row.warmStatus ?? row.coldStatus)}
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 tabular-nums ${
                        row.is304
                          ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                          : 'bg-amber-100 dark:bg-amber-500/20 text-amber-800 dark:text-amber-200'
                      }`}
                    >
                      {row.coldStatus} → {row.warmStatus ?? 'ERR'}
                    </span>
                  ) : probingEtagMatrix ? (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                      排队中...
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
                      待实测
                    </span>
                  )}
                </div>

                {row ? (
                  row.error ? (
                    <div className="text-[11px] font-mono text-rose-600 dark:text-rose-400 truncate">
                      {row.error}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                        <div className="rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 px-2.5 py-1.5 min-w-0">
                          <div className="text-[10px] text-slate-400">首次 200 OK</div>
                          <div className="font-semibold text-slate-800 dark:text-slate-100 tabular-nums truncate">
                            {formatByteSize(row.coldBytes)} · {row.coldMs}ms
                          </div>
                        </div>
                        <div className="rounded-lg border border-emerald-200/70 dark:border-emerald-500/30 bg-white/80 dark:bg-slate-900/80 px-2.5 py-1.5 min-w-0">
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400">
                            二次 If-None-Match
                          </div>
                          <div className="font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums truncate">
                            {formatByteSize(row.warmBytes)} · {row.warmMs ?? '—'}ms
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono">
                        <span
                          data-etag-saved={row.path}
                          className="px-1.5 py-0.5 rounded bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 font-semibold tabular-nums"
                        >
                          节省带宽 {row.bandwidthSavedPct}%{row.is304 ? ' (~99%)' : ''}
                        </span>
                        {row.latencyDeltaPct !== null && (
                          <span
                            className={`font-semibold tabular-nums ${
                              row.latencyDeltaPct >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            耗时 {row.latencyDeltaPct >= 0 ? `-${row.latencyDeltaPct}%` : `+${Math.abs(row.latencyDeltaPct)}%`}
                          </span>
                        )}
                      </div>

                      {row.etag && (
                        <div
                          className="text-[10px] font-mono text-slate-400 dark:text-slate-500 truncate"
                          title={row.etag}
                        >
                          ETag: {row.etag}
                        </div>
                      )}
                    </div>
                  )
                ) : (
                  <div className="text-[11px] text-slate-400 dark:text-slate-500">
                    点击右上角按钮触发冷热两轮请求，校验 Weak ETag 304 零拷贝返回。
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ===== 模块 2：Anti-Slop v3 内容质量遥测 & 7 日产出 ===== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 min-w-0">
        {/* 左 7 列：审稿评分分档直方图 + 近 7 日产出柱状图 */}
        <SpotlightCard className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Flame className="w-4 h-4 text-amber-500" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Anti-Slop v3 质量审稿分布
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                独立评审 Agent 打分门禁（≥85 分直接放行，75–84 分入精修池）。
              </p>
            </div>

            <div className="flex items-center gap-3 text-right">
              <div>
                <div className="text-[10px] font-mono text-slate-400 uppercase">全库均分</div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {loading || !data ? (
                    '—'
                  ) : (
                    <RollingNumber
                      value={data.content_engine.avg_review_score}
                      format={{ minimumFractionDigits: 1, maximumFractionDigits: 1 }}
                    />
                  )}
                </div>
              </div>
              <div className="w-px h-8 bg-slate-200 dark:bg-slate-800" />
              <div>
                <div className="text-[10px] font-mono text-slate-400 uppercase">≥85 过审率</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {loading ? (
                    '—'
                  ) : (
                    <RollingNumber
                      value={data?.content_engine.pass_rate_85_pct ?? 0}
                      suffix="%"
                      format={{ maximumFractionDigits: 1 }}
                    />
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* 水平分档条形图 */}
          <div className="space-y-2.5">
            {(data?.content_engine.score_histogram || []).map((row) => {
              const barPct = Math.max(row.count > 0 ? 4 : 0, (row.count / maxHistogramCount) * 100);
              return (
                <div key={row.bucket} className="grid grid-cols-12 items-center gap-2.5 text-xs">
                  <span className="col-span-3 sm:col-span-2 font-mono font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                    {row.bucket}
                  </span>
                  <div className="col-span-6 sm:col-span-7 h-2.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        BUCKET_BAR_STYLE[row.bucket] || 'bg-sky-500'
                      }`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                  <span className="col-span-3 text-right font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {row.count} ({row.pct}%)
                  </span>
                </div>
              );
            })}
          </div>

          {/* 近 7 日产出与平均分紧凑柱状图 */}
          <div className="pt-4 border-t border-slate-100 dark:border-slate-800/80 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                近 7 日 CST 产出节奏
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                日均 {data?.content_engine.avg_daily_output_7d ?? 0} 篇 · 7 日均分{' '}
                {data?.content_engine.avg_score_7d ?? 0}
              </span>
            </div>

            <div className="grid grid-cols-7 gap-2 items-end h-28 pt-2">
              {(data?.content_engine.daily_7d || []).map((day) => {
                const heightPct = day.count > 0 ? Math.max(14, (day.count / maxDailyCount) * 100) : 6;
                return (
                  <div
                    key={day.date}
                    title={`${day.date}：产出 ${day.count} 篇${day.avg_score ? `，均分 ${day.avg_score}` : ''}`}
                    className="flex flex-col items-center justify-end gap-1.5 h-full min-w-0"
                  >
                    <span className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {day.count}
                    </span>
                    <div className="w-full max-w-[28px] flex-1 flex items-end">
                      <div
                        className={`w-full rounded-t-md transition-all duration-500 ${
                          day.count > 0
                            ? 'bg-gradient-to-t from-sky-600 to-sky-400 dark:from-sky-500 dark:to-cyan-300'
                            : 'bg-slate-200 dark:bg-slate-800'
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 truncate">
                      {day.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </SpotlightCard>

        {/* 右 5 列：5 大标准分类占比 + topic_tag 高频胶囊 */}
        <SpotlightCard className="lg:col-span-5 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 flex flex-col justify-between gap-5 min-w-0">
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-violet-500" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                5 大技术领域分布
              </h2>
            </div>

            <div className="space-y-3">
              {(data?.content_engine.category_distribution || []).map((cat) => (
                <div key={cat.key} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      {cat.label}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {cat.count} 篇 ({cat.pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${Math.max(cat.count > 0 ? 3 : 0, cat.pct)}%`,
                        backgroundColor: cat.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800/80 space-y-2.5">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              高频主题标签（Top 10）
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(data?.content_engine.topic_tag_distribution || []).length > 0 ? (
                data!.content_engine.topic_tag_distribution.map((item) => (
                  <Link
                    key={item.tag}
                    to={`/hotspots?topic_tag=${encodeURIComponent(item.tag)}`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-primary-400 text-[11px] font-medium text-slate-700 dark:text-slate-300 no-underline hover:no-underline transition-colors"
                  >
                    <span>#{item.tag}</span>
                    <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {item.count}
                    </span>
                  </Link>
                ))
              ) : (
                <span className="text-xs text-slate-400">暂无标签统计</span>
              )}
            </div>
          </div>
        </SpotlightCard>
      </section>

      {/* ===== 模块 3：AI 教学专栏建设进度环 ===== */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-violet-500" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                AI 教学专栏建设进度环（一至四期）
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              外环为全站上线进度（已发{' '}
              <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                {data?.content_engine.curriculum_progress.total_published ?? 0} /{' '}
                {data?.content_engine.curriculum_progress.total_planned ?? 236}
              </span>{' '}
              讲），绿色内环为你的本地学习打卡进度。
            </p>
          </div>
          <Link
            to="/constellation?view=curriculum"
            className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline shrink-0"
          >
            <span>打开 {data?.content_engine.curriculum_progress.total_planned ?? 236} 讲打卡矩阵</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {(data?.content_engine.curriculum_progress.tracks || []).map((track) => {
            const color = DOMAIN_COLORS[track.primary_category] || '#0ea5e9';
            const userProg = computeTrackProgress(
              track.series_key,
              track.total_lessons,
              completedKeySet,
            );
            return (
              <Link
                key={track.series_key}
                to={`/constellation?view=curriculum&track=${encodeURIComponent(track.series_key)}`}
                className="group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50 hover:border-primary-400 dark:hover:border-primary-500/50 hover:bg-white dark:hover:bg-slate-900 p-4 flex flex-col items-center text-center gap-3 no-underline hover:no-underline transition-all min-w-0"
              >
                <ProgressRing
                  percent={track.completion_pct}
                  secondaryPercent={userProg.percent}
                  color={color}
                />
                <div className="space-y-1 min-w-0 w-full">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white line-clamp-2 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                    {track.series_title}
                  </h3>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    已上线 {track.published_lessons}/{track.total_lessons} 讲
                  </div>
                  <div className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                    已学完 {userProg.completed}/{userProg.total} ({userProg.percent}%)
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* ===== 模块 4：开放协议与生态矩阵健康度 ===== */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Rss className="w-4 h-4 text-primary-500" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                开放协议与生态资产矩阵
              </h2>
              {protocolProbeSummary && (
                <span
                  data-observatory-protocol-summary="1"
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border tabular-nums ${
                    protocolProbeSummary.okCount === protocolProbeSummary.total
                      ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/30'
                      : 'bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/30'
                  }`}
                >
                  <Radio className="w-3 h-3" />
                  <span>
                    {protocolProbeSummary.okCount}/{protocolProbeSummary.total} 绿灯 · 均耗{' '}
                    {protocolProbeSummary.avgMs}ms
                    {protocolProbedAt ? ` · ${protocolProbedAt}` : ''}
                  </span>
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              支持标准 RSS / Atom / JSON Feed 订阅、Sitemap 索引与面向 AI Agent 的 llms.txt 发现协议，一键复制或实时在线巡检。
            </p>
          </div>

          <button
            type="button"
            data-observatory-protocol-probe="1"
            onClick={() => void handleProbeAllProtocols()}
            disabled={probingProtocols}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-300/80 dark:border-emerald-500/40 bg-emerald-50/90 dark:bg-emerald-500/10 hover:bg-emerald-100/90 dark:hover:bg-emerald-500/20 text-xs font-semibold text-emerald-800 dark:text-emerald-300 transition-colors disabled:opacity-60 shrink-0"
          >
            <Zap className={`w-3.5 h-3.5 text-emerald-500 ${probingProtocols ? 'animate-pulse' : ''}`} />
            <span>{probingProtocols ? '并发巡检中...' : '一键在线实测全部协议'}</span>
          </button>
        </div>

        {/* 生态资产 4 格总览 */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: '原创深度长文', val: data?.ecosystem.counts.articles ?? 0, icon: BookOpen, to: '/articles' },
            { label: '前沿热点精读', val: data?.ecosystem.counts.hotspots ?? 0, icon: Cpu, to: '/hotspots' },
            { label: '精选 Prompt 库', val: data?.ecosystem.counts.prompts ?? 0, icon: Sparkles, to: '/prompts' },
            { label: '硬核技术讨论', val: data?.ecosystem.counts.forum_threads ?? 0, icon: MessageSquare, to: '/forum' },
          ].map((asset) => {
            const IconComp = asset.icon;
            return (
              <Link
                key={asset.label}
                to={asset.to}
                className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/60 hover:border-primary-300 dark:hover:border-primary-500/40 p-3.5 flex items-center justify-between gap-2 no-underline hover:no-underline transition-colors min-w-0"
              >
                <div className="min-w-0">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {asset.label}
                  </div>
                  <div className="mt-0.5 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {loading ? '—' : formatCompactNumber(asset.val)}
                  </div>
                </div>
                <IconComp className="w-4 h-4 text-primary-500 shrink-0" />
              </Link>
            );
          })}
        </div>

        {/* 开放协议卡片 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {protocolList.map((proto) => {
            const isCopied = copiedId === proto.id;
            const probe = protocolProbes[proto.path];
            const latencyCls =
              probe && probe.ok
                ? probe.latencyMs < 250
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : probe.latencyMs < 800
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'
                : 'text-rose-600 dark:text-rose-400';
            return (
              <div
                key={proto.id}
                data-protocol-card={proto.path}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-3 min-w-0 transition-colors ${
                  probe
                    ? probe.ok
                      ? 'border-emerald-200/90 dark:border-emerald-500/35 bg-emerald-50/25 dark:bg-emerald-500/[0.04]'
                      : 'border-rose-200/90 dark:border-rose-500/35 bg-rose-50/30 dark:bg-rose-500/[0.05]'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40'
                }`}
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white truncate">
                      {proto.id === 'llms-txt' ? (
                        <FileCode2 className="w-3.5 h-3.5 text-violet-500 shrink-0" />
                      ) : proto.id === 'sitemap' ? (
                        <FileText className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      ) : (
                        <Rss className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                      )}
                      <span className="truncate">{proto.name}</span>
                    </span>
                    {probingProtocols ? (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-ping" />
                        PROBE...
                      </span>
                    ) : probe ? (
                      <span
                        data-protocol-status={probe.ok ? 'ok' : 'fail'}
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold shrink-0 tabular-nums ${
                          probe.ok
                            ? 'bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200'
                            : 'bg-rose-100 dark:bg-rose-500/20 text-rose-800 dark:text-rose-200'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            probe.ok ? 'bg-emerald-500' : 'bg-rose-500'
                          }`}
                        />
                        {probe.status > 0
                          ? `HTTP ${probe.status}${probe.ok ? ' OK' : ''}`
                          : 'ERR'}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        ACTIVE
                      </span>
                    )}
                  </div>

                  <div className="font-mono text-xs text-primary-600 dark:text-primary-400 truncate">
                    {proto.path}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    {proto.description}
                  </p>

                  {probe && (
                    <div
                      data-protocol-telemetry={proto.path}
                      className="mt-2 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white/80 dark:bg-slate-900/80 px-2.5 py-1.5 flex items-center justify-between gap-2 text-[10px] font-mono"
                    >
                      <span
                        className="text-slate-500 dark:text-slate-400 truncate"
                        title={probe.contentType}
                      >
                        {probe.error ? probe.error : `${probe.method} · ${probe.contentType}`}
                      </span>
                      <span className={`font-bold tabular-nums shrink-0 ${latencyCls}`}>
                        {probe.latencyMs} ms
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/80">
                  <span className="text-[10px] font-mono text-slate-400 truncate">{proto.format}</span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyProtocol(proto.id, proto.path, proto.name)}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-400 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-500" />
                          <span>已复制</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>复制</span>
                        </>
                      )}
                    </button>
                    <a
                      href={proto.path}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`打开 ${proto.name}`}
                      className="inline-flex items-center justify-center p-1.5 rounded-md border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-400 text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default Observatory;
