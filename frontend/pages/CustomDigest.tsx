/**
 * 个性化高信噪比 AI 订阅流定制台（/digest）
 * - 自由组合原创深度长文、5 大 AI 领域、细分技术标签、一至四期 20 条教学专栏与反 Slop 质量分滑块（80~93 分）
 * - 右侧实时预览 /api/v1/feeds/custom.json 命中的最新精读流
 * - 一键复制专属 RSS 2.0 / JSON Feed 1.1 订阅地址，一键导出标准 OPML 2.0 订阅包
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  BookOpen,
  Bot,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Filter,
  Flame,
  GraduationCap,
  RefreshCw,
  RotateCcw,
  Rss,
  Search,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Terminal,
  WifiOff,
  X,
} from 'lucide-react';
import api from '../api/config';
import {
  HotTopicMeta,
  LearningPath,
  getHotspotsMeta,
  getLearningPaths,
} from '../api/hotspots';
import { ListSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { copyToClipboard } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';

interface DigestConfig {
  includeOriginals: boolean;
  includeHotspots: boolean;
  curriculumOnly: boolean;
  categories: string[];
  topicTags: string[];
  seriesKeys: string[];
  scoreEnabled: boolean;
  minScore: number;
  q: string;
  limit: number;
}

interface CustomFeedItemMeta {
  kind: 'article' | 'hotspot';
  item_id: number;
  category?: string | null;
  topic_tag?: string | null;
  review_score?: number | null;
  series_key?: string | null;
  series_title?: string | null;
  lesson_order?: number | null;
}

interface CustomFeedItem {
  id: string;
  url: string;
  title: string;
  summary?: string;
  date_published?: string;
  tags?: string[];
  _devlog?: CustomFeedItemMeta;
}

interface CustomFeedResponse {
  version: string;
  title: string;
  home_page_url: string;
  feed_url: string;
  description: string;
  items: CustomFeedItem[];
  _devlog_meta?: {
    total_items: number;
    filter_summary: string;
    rss_url?: string;
    json_url?: string;
    generated_at?: string;
  };
}

interface DigestPreset {
  id: string;
  label: string;
  hint: string;
  config: Partial<DigestConfig>;
}

const STORAGE_KEY = 'devlog:custom-digest:v1';

const DEFAULT_CONFIG: DigestConfig = {
  includeOriginals: true,
  includeHotspots: true,
  curriculumOnly: false,
  categories: [],
  topicTags: [],
  seriesKeys: [],
  scoreEnabled: true,
  minScore: 88,
  q: '',
  limit: 30,
};

const STANDARD_CATEGORIES: Array<{ key: string; desc: string }> = [
  { key: 'AI模型', desc: '架构 / 多模态 / 后训练' },
  { key: 'AI基础设施', desc: '推理引擎 / GPU 内核 / 系统' },
  { key: 'AI应用', desc: 'Agent / RAG / 编码工程' },
  { key: 'AI行业', desc: '开源生态 / 论文动向' },
  { key: 'AI政策与安全', desc: '对齐评测 / 安全护栏' },
];

const FALLBACK_TOPIC_TAGS = [
  '推理与部署',
  '大模型架构',
  '强化学习',
  'Agent与工具',
  '多模态',
  '开源生态',
  '安全与对齐',
];

const FALLBACK_TRACKS: Array<{
  series_key: string;
  title: string;
  total_lessons: number;
  published_count: number;
}> = [
  { series_key: 'embodied-zero-to-vla', title: '具身智能与机器人从零入门', total_lessons: 12, published_count: 0 },
  { series_key: 'agent-engineering', title: 'Agent 智能体工程实战', total_lessons: 12, published_count: 0 },
  { series_key: 'llm-arch-inference', title: '大模型架构与高效推理', total_lessons: 11, published_count: 0 },
  { series_key: 'rl-post-training', title: 'RL 与大模型后训练', total_lessons: 11, published_count: 0 },
  { series_key: 'multimodal-world-models', title: '多模态与世界模型前沿', total_lessons: 10, published_count: 0 },
];

const DIGEST_PRESETS: DigestPreset[] = [
  {
    id: 'high-snr',
    label: '全站高分精选 (≥88分)',
    hint: '原创深度 + 反 Slop ≥88 分论文精读',
    config: {
      includeOriginals: true,
      includeHotspots: true,
      curriculumOnly: false,
      categories: [],
      topicTags: [],
      seriesKeys: [],
      scoreEnabled: true,
      minScore: 88,
      q: '',
      limit: 30,
    },
  },
  {
    id: 'infra-90',
    label: '原创 + ≥90分推理架构',
    hint: '聚焦 AI基础设施 与推理内核硬核长文',
    config: {
      includeOriginals: true,
      includeHotspots: true,
      curriculumOnly: false,
      categories: ['AI基础设施'],
      topicTags: ['推理与部署'],
      seriesKeys: [],
      scoreEnabled: true,
      minScore: 90,
      q: '',
      limit: 30,
    },
  },
  {
    id: 'rl-track',
    label: '强化学习专栏 + 原创',
    hint: 'RL 后训练系统讲义与站长原创文章',
    config: {
      includeOriginals: true,
      includeHotspots: true,
      curriculumOnly: true,
      categories: [],
      topicTags: [],
      seriesKeys: ['rl-post-training'],
      scoreEnabled: false,
      minScore: 85,
      q: '',
      limit: 30,
    },
  },
  {
    id: 'all-curriculum',
    label: 'AI 系统教学课（一至四期）',
    hint: '仅订阅 20 条结构化教学专栏（236 讲）更新',
    config: {
      includeOriginals: false,
      includeHotspots: true,
      curriculumOnly: true,
      categories: [],
      topicTags: [],
      seriesKeys: [],
      scoreEnabled: false,
      minScore: 85,
      q: '',
      limit: 50,
    },
  },
  {
    id: 'agent-multimodal',
    label: 'Agent × 多模态前沿',
    hint: 'AI应用与 AI模型高分深度拆解',
    config: {
      includeOriginals: true,
      includeHotspots: true,
      curriculumOnly: false,
      categories: ['AI应用', 'AI模型'],
      topicTags: [],
      seriesKeys: [],
      scoreEnabled: true,
      minScore: 86,
      q: '',
      limit: 30,
    },
  },
];

const LIMIT_OPTIONS = [15, 30, 50, 80];
const SCORE_MARKS = [80, 85, 88, 90, 93];

const escapeXml = (str: string): string =>
  str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const parseCsv = (val: string | null): string[] => {
  if (!val) return [];
  return Array.from(
    new Set(
      val
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );
};

const parseInitialConfig = (searchParams: URLSearchParams): DigestConfig => {
  const hasUrlParams = [
    'include_originals',
    'include_hotspots',
    'curriculum_only',
    'categories',
    'topic_tag',
    'series_key',
    'min_score',
    'q',
    'limit',
  ].some((k) => searchParams.has(k));

  if (hasUrlParams) {
    const rawScore = searchParams.get('min_score');
    const parsedScore = rawScore !== null ? Number(rawScore) : null;
    const validScore =
      parsedScore !== null && Number.isFinite(parsedScore) && parsedScore >= 80 && parsedScore <= 93;
    const rawLimit = Number(searchParams.get('limit') || 30);
    return {
      includeOriginals: searchParams.get('include_originals') !== 'false',
      includeHotspots: searchParams.get('include_hotspots') !== 'false',
      curriculumOnly: searchParams.get('curriculum_only') === 'true',
      categories: parseCsv(searchParams.get('categories')),
      topicTags: parseCsv(searchParams.get('topic_tag')),
      seriesKeys: parseCsv(searchParams.get('series_key')),
      scoreEnabled: validScore,
      minScore: validScore ? Math.round(parsedScore!) : 88,
      q: (searchParams.get('q') || '').trim().slice(0, 80),
      limit: Number.isFinite(rawLimit) ? Math.max(5, Math.min(100, Math.round(rawLimit))) : 30,
    };
  }

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<DigestConfig>;
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        categories: Array.isArray(parsed.categories) ? parsed.categories : [],
        topicTags: Array.isArray(parsed.topicTags) ? parsed.topicTags : [],
        seriesKeys: Array.isArray(parsed.seriesKeys) ? parsed.seriesKeys : [],
        minScore:
          typeof parsed.minScore === 'number' && parsed.minScore >= 80 && parsed.minScore <= 93
            ? Math.round(parsed.minScore)
            : 88,
        limit:
          typeof parsed.limit === 'number' && parsed.limit >= 5 && parsed.limit <= 100
            ? Math.round(parsed.limit)
            : 30,
      };
    }
  } catch {
    // ignore storage errors
  }

  return DEFAULT_CONFIG;
};

const buildQueryRecord = (cfg: DigestConfig): Record<string, string> => {
  const q: Record<string, string> = {};
  if (!cfg.includeOriginals) q.include_originals = 'false';
  if (!cfg.includeHotspots) q.include_hotspots = 'false';
  if (cfg.includeHotspots && cfg.curriculumOnly) q.curriculum_only = 'true';
  if (cfg.categories.length > 0) q.categories = cfg.categories.join(',');
  if (cfg.includeHotspots && cfg.topicTags.length > 0) q.topic_tag = cfg.topicTags.join(',');
  if (cfg.includeHotspots && cfg.seriesKeys.length > 0) q.series_key = cfg.seriesKeys.join(',');
  if (cfg.includeHotspots && cfg.scoreEnabled && cfg.minScore > 0) {
    q.min_score = String(cfg.minScore);
  }
  if (cfg.q.trim()) q.q = cfg.q.trim();
  if (cfg.limit !== 30) q.limit = String(cfg.limit);
  return q;
};

const getScoreTier = (score: number): { label: string; className: string } => {
  if (score >= 90) {
    return {
      label: '硬核严选 · 顶级精读',
      className:
        'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    };
  }
  if (score >= 85) {
    return {
      label: '高信噪比 · 推荐档',
      className:
        'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
    };
  }
  return {
    label: '全量覆盖 · 基础过审',
    className:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  };
};

const formatDateLabel = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric', year: 'numeric' });
};

// ============================================================================
// 主流阅读器一键订阅深链 & 开发者 JSON Feed 拉流代码生成器（导出供单测验证）
// ============================================================================

export interface ReaderDeepLink {
  id: 'follow' | 'feedly' | 'inoreader' | 'netnewswire';
  name: string;
  badge: string;
  href: string;
  externalWeb: boolean;
}

export type DigestCodeLang = 'curl' | 'bot' | 'python' | 'github-actions';

export interface SnippetBuildOptions {
  rssUrl?: string;
  limit?: number;
  minScore?: number | null;
  categories?: string[];
}

export function deriveRssUrlFromJsonFeed(jsonFeedUrl: string): string {
  const cleanUrl = (jsonFeedUrl || '').trim();
  if (/\/custom\.json(\?|$)/i.test(cleanUrl)) {
    return cleanUrl.replace(/\/custom\.json(\?|$)/i, '/custom.xml$1');
  }
  return cleanUrl;
}

export function pickTopSignalItems(items: CustomFeedItem[], maxCount = 5): CustomFeedItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  return [...items]
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const sa = typeof a.item._devlog?.review_score === 'number' ? a.item._devlog.review_score : -1;
      const sb = typeof b.item._devlog?.review_score === 'number' ? b.item._devlog.review_score : -1;
      if (sb !== sa) return sb - sa;
      return a.idx - b.idx;
    })
    .slice(0, Math.max(1, maxCount))
    .map((entry) => entry.item);
}

export function buildReaderDeepLinks(rssUrl: string): ReaderDeepLink[] {
  const cleanUrl = (rssUrl || '').trim();
  const encoded = encodeURIComponent(cleanUrl);
  const netNewsWireHref = /^feed:/i.test(cleanUrl) ? cleanUrl : `feed:${cleanUrl}`;

  return [
    {
      id: 'follow',
      name: 'Follow / Folo',
      badge: 'follow://',
      href: `follow://add?url=${encoded}`,
      externalWeb: false,
    },
    {
      id: 'feedly',
      name: 'Feedly',
      badge: 'Web / App',
      href: `https://feedly.com/i/subscription/feed/${encoded}`,
      externalWeb: true,
    },
    {
      id: 'inoreader',
      name: 'Inoreader',
      badge: 'Web / App',
      href: `https://www.inoreader.com/?add_feed=${encoded}`,
      externalWeb: true,
    },
    {
      id: 'netnewswire',
      name: 'NetNewsWire',
      badge: 'feed:',
      href: netNewsWireHref,
      externalWeb: false,
    },
  ];
}

export function buildFeedPollingSnippet(
  jsonFeedUrl: string,
  lang: DigestCodeLang,
  options?: SnippetBuildOptions,
): string {
  const cleanUrl = (jsonFeedUrl || '').trim();
  const rssUrl = (options?.rssUrl || deriveRssUrlFromJsonFeed(cleanUrl)).trim();
  const escapedShell = cleanUrl.replace(/'/g, "'\\''");
  const escapedPy = cleanUrl.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const limitLabel =
    typeof options?.limit === 'number' && options.limit > 0 ? options.limit : 30;
  const scoreHint =
    typeof options?.minScore === 'number' && options.minScore > 0
      ? `≥${options.minScore}分`
      : '全量质量分';
  const categoryHint =
    options?.categories && options.categories.length > 0
      ? options.categories.join(' / ')
      : '全部领域';

  if (lang === 'bot') {
    return [
      `# Slack / Mattermost RSS Bot 一键订阅（${categoryHint} · ${scoreHint} · 上限 ${limitLabel}）`,
      `/feed subscribe ${rssUrl}`,
      '',
      '# Discord（MonitoRSS / Feed Bot）绑定命令示例',
      `/rss add url:${rssUrl}`,
    ].join('\n');
  }

  if (lang === 'python') {
    return [
      `# Python httpx / Agent 定时拉取 JSON Feed（${categoryHint} · ${scoreHint} · 上限 ${limitLabel}）`,
      'import json',
      'import urllib.request',
      '',
      `FEED_URL = "${escapedPy}"`,
      'HEADERS = {"Accept": "application/json", "User-Agent": "DevLog-Agent/1.0"}',
      '',
      'try:',
      '    import httpx',
      '',
      '    resp = httpx.get(FEED_URL, headers=HEADERS, timeout=15.0, follow_redirects=True)',
      '    resp.raise_for_status()',
      '    feed = resp.json()',
      'except ImportError:',
      '    req = urllib.request.Request(FEED_URL, headers=HEADERS)',
      '    with urllib.request.urlopen(req, timeout=15) as resp:',
      '        feed = json.loads(resp.read().decode("utf-8"))',
      '',
      'for item in feed.get("items", [])[:5]:',
      '    score = (item.get("_devlog") or {}).get("review_score")',
      '    badge = f"[{score}分] " if score is not None else ""',
      '    print(f"- {badge}{item[\'title\']} -> {item[\'url\']}")',
    ].join('\n');
  }

  if (lang === 'github-actions') {
    return [
      `# .github/workflows/devlog-digest.yml（${categoryHint} · ${scoreHint} · 上限 ${limitLabel}）`,
      'name: DevLog Daily Digest',
      'on:',
      '  schedule:',
      "    - cron: '0 1 * * *' # 每日 09:00 CST",
      '  workflow_dispatch:',
      '',
      'jobs:',
      '  digest:',
      '    runs-on: ubuntu-latest',
      '    steps:',
      '      - name: Pull custom JSON Feed & write summary',
      '        run: |',
      `          echo "### DevLog 每日高信噪比摘要 (${scoreHint})" >> "$GITHUB_STEP_SUMMARY"`,
      `          curl -fsSL '${escapedShell}' -H 'Accept: application/json' \\`,
      `            | jq -r '.items[:5] | .[] | "- [" + .title + "](" + .url + ") (" + (.date_published // "" | .[0:10]) + ")"' \\`,
      '            >> "$GITHUB_STEP_SUMMARY"',
    ].join('\n');
  }

  return [
    '# cURL 定时拉取最新定制 JSON Feed（可接 jq / 飞书 / Slack Webhook）',
    `curl -sSL '${escapedShell}' \\`,
    "  -H 'Accept: application/json' \\",
    "  | jq '.items[:5] | .[] | {title, url, date_published}'",
  ].join('\n');
}

const CustomDigest: React.FC = () => {
  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [config, setConfig] = useState<DigestConfig>(() => parseInitialConfig(searchParams));
  const [meta, setMeta] = useState<HotTopicMeta | null>(null);
  const [tracks, setTracks] = useState<LearningPath[]>([]);
  const [includeCompanionOpml, setIncludeCompanionOpml] = useState(true);
  const [codeLang, setCodeLang] = useState<DigestCodeLang>('curl');

  // Live preview state
  const [preview, setPreview] = useState<CustomFeedResponse | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [signalPreviewOpen, setSignalPreviewOpen] = useState(false);
  const [signalCheckedAt, setSignalCheckedAt] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const debounceTimerRef = useRef<number | null>(null);

  usePageMeta({
    title: '定制 RSS 与高信噪比订阅源 · DevLog',
    description:
      '自由组合原创深度长文、五大 AI 领域、细分技术标签、一至四期 236 讲教学专栏与反 Slop 质量分门槛，一键生成专属 RSS 2.0、JSON Feed 1.1 与 OPML 2.0 订阅包。',
  });

  // Load metadata facets & learning paths
  useEffect(() => {
    let alive = true;
    void Promise.allSettled([getHotspotsMeta(), getLearningPaths()]).then(([metaRes, pathsRes]) => {
      if (!alive) return;
      if (metaRes.status === 'fulfilled' && metaRes.value) {
        setMeta(metaRes.value);
      }
      if (pathsRes.status === 'fulfilled' && pathsRes.value?.tracks) {
        setTracks(pathsRes.value.tracks);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  // Persist config & reflect cleanly in URL
  const queryRecord = useMemo(() => buildQueryRecord(config), [config]);
  const queryString = useMemo(() => new URLSearchParams(queryRecord).toString(), [queryRecord]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {
      // ignore storage quota errors
    }
    const currentQs = searchParams.toString();
    if (currentQs !== queryString) {
      setSearchParams(queryRecord, { replace: true });
    }
  }, [config, queryRecord, queryString, searchParams, setSearchParams]);

  // Live preview fetch (debounced 220ms)
  const fetchPreview = useCallback(
    async (record: Record<string, string>) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoadingPreview(true);
      setPreviewError(null);
      const t0 = performance.now();
      try {
        const res = await api.get<CustomFeedResponse>('/feeds/custom.json', {
          params: record,
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        setPreview(res.data);
        setLatencyMs(Math.max(1, Math.round(performance.now() - t0)));
        setSignalCheckedAt(
          new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
        );
      } catch (err: any) {
        if (ctrl.signal.aborted || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
          return;
        }
        setPreviewError(err?.response?.data?.detail || err?.message || '预览加载失败，请稍后重试');
      } finally {
        if (!ctrl.signal.aborted) {
          setLoadingPreview(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchPreview(queryRecord);
    }, 220);
    debounceTimerRef.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (debounceTimerRef.current === timer) {
        debounceTimerRef.current = null;
      }
    };
  }, [queryRecord, fetchPreview]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
      }
      abortRef.current?.abort();
    };
  }, []);

  const handlePreviewSignalSamples = useCallback(() => {
    setSignalPreviewOpen(true);
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    void fetchPreview(queryRecord);
  }, [fetchPreview, queryRecord]);

  // Derived origins & URLs (API aliases work directly through nginx /api/ without reload)
  const siteOrigin = useMemo(() => {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return window.location.origin.replace(/\/$/, '');
    }
    return 'https://blog.qianxi7988.me';
  }, []);

  const rssUrl = useMemo(
    () => `${siteOrigin}/api/v1/feeds/custom.xml${queryString ? `?${queryString}` : ''}`,
    [siteOrigin, queryString]
  );
  const jsonFeedUrl = useMemo(
    () => `${siteOrigin}/api/v1/feeds/custom.json${queryString ? `?${queryString}` : ''}`,
    [siteOrigin, queryString]
  );
  const shareUrl = useMemo(
    () => `${siteOrigin}/digest${queryString ? `?${queryString}` : ''}`,
    [siteOrigin, queryString]
  );
  const readerLinks = useMemo(() => buildReaderDeepLinks(rssUrl), [rssUrl]);
  const developerSnippet = useMemo(
    () =>
      buildFeedPollingSnippet(jsonFeedUrl, codeLang, {
        rssUrl,
        limit: config.limit,
        minScore: config.includeHotspots && config.scoreEnabled ? config.minScore : null,
        categories: config.categories,
      }),
    [
      jsonFeedUrl,
      codeLang,
      rssUrl,
      config.limit,
      config.includeHotspots,
      config.scoreEnabled,
      config.minScore,
      config.categories,
    ],
  );
  const topSignalItems = useMemo(() => pickTopSignalItems(preview?.items || [], 5), [preview]);
  const snippetLabelMap: Record<DigestCodeLang, string> = {
    curl: 'cURL + jq 终端速览命令',
    bot: 'Slack / Mattermost / Discord Bot 订阅指令',
    python: 'Python httpx / Agent 拉流脚本',
    'github-actions': 'GitHub Actions 每日摘要 YAML',
  };
  const activeFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (config.categories.length > 0) parts.push(`领域: ${config.categories.join('/')}`);
    if (config.includeHotspots && config.scoreEnabled) parts.push(`评分 ≥${config.minScore}`);
    parts.push(`上限 ${config.limit} 条`);
    if (config.q.trim()) parts.push(`关键词 "${config.q.trim()}"`);
    return parts.join(' · ');
  }, [config.categories, config.includeHotspots, config.scoreEnabled, config.minScore, config.limit, config.q]);

  // Facet data enriched with live counts
  const categoryCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of meta?.category_counts || []) {
      map.set(item.name, item.count);
    }
    return map;
  }, [meta]);

  const topicTagOptions = useMemo(() => {
    const dynamic = (meta?.topic_tag_counts || [])
      .filter((t) => t.name && t.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, 14);
    if (dynamic.length > 0) return dynamic;
    return FALLBACK_TOPIC_TAGS.map((name) => ({ name, count: 0 }));
  }, [meta]);

  const trackOptions = useMemo(() => {
    if (tracks.length > 0) {
      return tracks.map((t) => ({
        series_key: t.series_key,
        title: t.title,
        total_lessons: t.total_lessons,
        published_count: t.published_count,
      }));
    }
    return FALLBACK_TRACKS;
  }, [tracks]);

  const toggleItem = (list: string[], value: string): string[] =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

  const handleCopy = async (key: string, value: string, label: string) => {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopiedKey(key);
      showToast(`已复制 ${label}`, 'success');
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } else {
      showToast('复制失败，请手动选中复制', 'error');
    }
  };

  const handleDownloadOpml = () => {
    const feedTitle = preview?.title || 'DevLog · 定制高信噪比技术订阅流';
    const createdRfc = new Date().toUTCString();
    const outlines: string[] = [
      `      <outline type="rss" text="${escapeXml(feedTitle)}" title="${escapeXml(feedTitle)}" xmlUrl="${escapeXml(rssUrl)}" htmlUrl="${escapeXml(shareUrl)}" />`,
    ];

    if (includeCompanionOpml) {
      outlines.push(
        `      <outline type="rss" text="DevLog · 全站精选主订阅" title="DevLog · 全站精选主订阅" xmlUrl="${escapeXml(`${siteOrigin}/api/v1/feeds/custom.xml?min_score=85`)}" htmlUrl="${escapeXml(`${siteOrigin}/`)}" />`
      );
      for (const skey of config.seriesKeys) {
        const track = trackOptions.find((t) => t.series_key === skey);
        const tTitle = `DevLog 专栏 · ${track?.title || skey}`;
        const tUrl = `${siteOrigin}/api/v1/feeds/custom.xml?include_originals=false&curriculum_only=true&series_key=${encodeURIComponent(skey)}`;
        outlines.push(
          `      <outline type="rss" text="${escapeXml(tTitle)}" title="${escapeXml(tTitle)}" xmlUrl="${escapeXml(tUrl)}" htmlUrl="${escapeXml(`${siteOrigin}/hotspots?series_key=${encodeURIComponent(skey)}`)}" />`
        );
      }
    }

    const opmlXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<opml version="2.0">',
      '  <head>',
      `    <title>${escapeXml(feedTitle)}</title>`,
      `    <dateCreated>${escapeXml(createdRfc)}</dateCreated>`,
      '    <ownerName>DevLog Custom Digest</ownerName>',
      '  </head>',
      '  <body>',
      '    <outline text="DevLog AI 技术情报" title="DevLog AI 技术情报">',
      ...outlines,
      '    </outline>',
      '  </body>',
      '</opml>',
      '',
    ].join('\n');

    const blob = new Blob([opmlXml], { type: 'text/x-opml+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'devlog-custom-digest.opml';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('已导出 devlog-custom-digest.opml，可直接导入阅读器', 'success');
  };

  const applyPreset = (preset: DigestPreset) => {
    setConfig((prev) => ({ ...prev, ...preset.config }));
    showToast(`已切换方案：${preset.label}`, 'success');
  };

  const resetAll = () => {
    setConfig(DEFAULT_CONFIG);
    showToast('已恢复默认高信噪比配置', 'success');
  };

  const scoreTier = getScoreTier(config.minScore);
  const items = preview?.items || [];
  const hasAnySource = config.includeOriginals || config.includeHotspots;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6">
      {/* 顶部 Hero + 快捷方案条 */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-sm space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25">
                <Rss className="w-3 h-3" />
                RSS 2.0 · JSON Feed 1.1 · OPML 2.0
              </span>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
                <ShieldCheck className="w-3 h-3" />
                反 Slop 质量分门控
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              专属极客情报订阅流定制台
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              拒绝低质噪音与标题党。按你的技术兴趣自由组合站长原创长文、五大 AI 领域、细分主题标签、一至四期 236 讲教学专栏与反 Slop 质量门槛，实时预览并一键导出到 Follow / Feedly / Inoreader / NetNewsWire / Readwise Reader。
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => void handleCopy('share', shareUrl, '当前定制台分享链接')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
            >
              {copiedKey === 'share' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Share2 className="w-3.5 h-3.5" />}
              分享此配置
            </button>
            <button
              type="button"
              onClick={handleDownloadOpml}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出 .opml 订阅包
            </button>
          </div>
        </div>

        {/* 快捷订阅方案 */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800/80 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              极客快捷预设
            </span>
            <button
              type="button"
              onClick={resetAll}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              重置默认
            </button>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {DIGEST_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyPreset(preset)}
                title={preset.hint}
                className="px-3 py-1.5 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 hover:bg-sky-50 hover:border-sky-300 dark:bg-slate-950/70 dark:hover:bg-sky-500/10 dark:hover:border-sky-500/40 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 主工作区：左侧规则配置 & 导出，右侧实时流预览 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* 左栏：筛选控制台 + 订阅地址导出 */}
        <div className="lg:col-span-5 space-y-5">
          {/* 1. 内容源与质量门控 */}
          <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-sky-500" />
                1. 内容源与反 Slop 质量门槛
              </h2>
              <span className="text-[11px] font-mono text-slate-400">120s 边缘缓存</span>
            </div>

            {/* 内容源开关 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({ ...prev, includeOriginals: !prev.includeOriginals }))
                }
                className={`flex items-start gap-2.5 p-3 rounded-xl border text-left transition-colors ${
                  config.includeOriginals
                    ? 'border-indigo-400/80 bg-indigo-50/60 dark:border-indigo-500/50 dark:bg-indigo-500/10'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 opacity-70 hover:opacity-100'
                }`}
              >
                <FileText
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    config.includeOriginals ? 'text-indigo-600 dark:text-indigo-400' : 'text-slate-400'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    原创深度长文
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    站长手写架构实战与复盘
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({ ...prev, includeHotspots: !prev.includeHotspots }))
                }
                className={`flex items-start gap-2.5 p-3 rounded-xl border text-left transition-colors ${
                  config.includeHotspots
                    ? 'border-sky-400/80 bg-sky-50/60 dark:border-sky-500/50 dark:bg-sky-500/10'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 opacity-70 hover:opacity-100'
                }`}
              >
                <Flame
                  className={`w-4 h-4 mt-0.5 shrink-0 ${
                    config.includeHotspots ? 'text-sky-600 dark:text-sky-400' : 'text-slate-400'
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    AI 论文与热点精读
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    arXiv 精读与系统教学专栏
                  </div>
                </div>
              </button>
            </div>

            {config.includeHotspots && (
              <>
                {/* 仅限教学专栏切换 */}
                <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 px-3.5 py-2.5 cursor-pointer">
                  <div className="flex items-center gap-2 min-w-0">
                    <GraduationCap className="w-4 h-4 text-violet-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-800 dark:text-slate-100">
                        AI 精读部分仅保留系统教学专栏
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        聚焦 {tracks.length || 20} 条结构化学习路径（
                        {tracks.length > 0
                          ? tracks.reduce((sum, t) => sum + t.total_lessons, 0)
                          : 236}{' '}
                        讲体系课）
                      </div>
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={config.curriculumOnly}
                    onChange={(e) =>
                      setConfig((prev) => ({ ...prev, curriculumOnly: e.target.checked }))
                    }
                    className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500 shrink-0"
                  />
                </label>

                {/* 反 Slop 质量分滑块 */}
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.scoreEnabled}
                        onChange={(e) =>
                          setConfig((prev) => ({ ...prev, scoreEnabled: e.target.checked }))
                        }
                        className="h-4 w-4 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                      />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                        反 Slop 最低质量分
                      </span>
                    </label>
                    {config.scoreEnabled ? (
                      <div className="flex items-center gap-2">
                        <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${scoreTier.className}`}>
                          {scoreTier.label}
                        </span>
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-50 tabular-nums">
                          ≥ {config.minScore}
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">不限分数</span>
                    )}
                  </div>

                  <div className={config.scoreEnabled ? 'space-y-2' : 'space-y-2 opacity-45 pointer-events-none'}>
                    <input
                      type="range"
                      min={80}
                      max={93}
                      step={1}
                      aria-label="最低质量分阈值"
                      value={config.minScore}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          scoreEnabled: true,
                          minScore: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-sky-600 dark:accent-sky-400 cursor-pointer"
                    />
                    <div className="flex items-center justify-between gap-1">
                      {SCORE_MARKS.map((mark) => (
                        <button
                          key={mark}
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({ ...prev, scoreEnabled: true, minScore: mark }))
                          }
                          className={`px-2 py-0.5 rounded text-[11px] font-mono tabular-nums transition-colors ${
                            config.scoreEnabled && config.minScore === mark
                              ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950 font-semibold'
                              : 'text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-800'
                          }`}
                        >
                          {mark}分
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}
          </section>

          {/* 2. 领域 / 细分标签 / 教学专栏 / 关键词 */}
          <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Filter className="w-4 h-4 text-sky-500" />
              2. 领域、标签与专栏定向
            </h2>

            {/* 5 大标准分类 */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  核心技术领域（多选，留空为全部）
                </span>
                {config.categories.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, categories: [] }))}
                    className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    清空
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {STANDARD_CATEGORIES.map((cat) => {
                  const active = config.categories.includes(cat.key);
                  const cnt = categoryCountMap.get(cat.key);
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      title={cat.desc}
                      onClick={() =>
                        setConfig((prev) => ({
                          ...prev,
                          categories: toggleItem(prev.categories, cat.key),
                        }))
                      }
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <span>{cat.key}</span>
                      {typeof cnt === 'number' && cnt > 0 && (
                        <span className="text-[10.5px] font-mono opacity-70 tabular-nums">{cnt}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 细分 topic_tag */}
            {config.includeHotspots && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1">
                    <Tag className="w-3.5 h-3.5 text-slate-400" />
                    细分技术主题标签
                  </span>
                  {config.topicTags.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, topicTags: [] }))}
                      className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      清空
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {topicTagOptions.map((tag) => {
                    const active = config.topicTags.includes(tag.name);
                    return (
                      <button
                        key={tag.name}
                        type="button"
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            topicTags: toggleItem(prev.topicTags, tag.name),
                          }))
                        }
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border text-[11.5px] font-medium transition-colors ${
                          active
                            ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200'
                            : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/50 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <span>#{tag.name}</span>
                        {tag.count > 0 && (
                          <span className="font-mono text-[10px] opacity-65 tabular-nums">
                            {tag.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 指定教学专栏 */}
            {config.includeHotspots && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1">
                    <BookOpen className="w-3.5 h-3.5 text-slate-400" />
                    定向追踪教学专栏
                  </span>
                  {config.seriesKeys.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, seriesKeys: [] }))}
                      className="text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
                    >
                      清空
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {trackOptions.map((track) => {
                    const active = config.seriesKeys.includes(track.series_key);
                    return (
                      <button
                        key={track.series_key}
                        type="button"
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            seriesKeys: toggleItem(prev.seriesKeys, track.series_key),
                          }))
                        }
                        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-left text-xs transition-colors ${
                          active
                            ? 'border-violet-400 bg-violet-50/70 text-violet-900 dark:border-violet-500/50 dark:bg-violet-500/15 dark:text-violet-200'
                            : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <span className="font-medium truncate">{track.title}</span>
                        <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                          {track.published_count > 0
                            ? `${track.published_count}/${track.total_lessons} 讲`
                            : `${track.total_lessons} 讲`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 关键词 & 条数上限 */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
              <div className="sm:col-span-8 space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  关键词过滤（可选）
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    maxLength={80}
                    value={config.q}
                    onChange={(e) => setConfig((prev) => ({ ...prev, q: e.target.value }))}
                    placeholder="如 MLA / vLLM / GRPO / VLA…"
                    className="w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 pl-8 pr-8 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20"
                  />
                  {config.q && (
                    <button
                      type="button"
                      aria-label="清空关键词"
                      onClick={() => setConfig((prev) => ({ ...prev, q: '' }))}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="sm:col-span-4 space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  返回条数
                </label>
                <div className="grid grid-cols-4 gap-1">
                  {LIMIT_OPTIONS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, limit: n }))}
                      className={`py-2 rounded-lg border text-xs font-mono tabular-nums transition-colors ${
                        config.limit === n
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-sky-400 dark:bg-sky-500 dark:text-slate-950 font-semibold'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 3. 专属订阅地址 & OPML 导出 */}
          <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Rss className="w-4 h-4 text-orange-500" />
              3. 一键订阅与 OPML 导出
            </h2>

            {/* RSS 2.0 URL */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  RSS 2.0 专属订阅链接
                </span>
                <a
                  href={rssUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
                >
                  打开 XML
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={rssUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-[11.5px] text-slate-700 dark:text-slate-300 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy('rss', rssUrl, 'RSS 2.0 订阅链接')}
                  className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors"
                >
                  {copiedKey === 'rss' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  复制
                </button>
              </div>
            </div>

            {/* JSON Feed 1.1 URL */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300 flex items-center gap-1">
                  <FileCode2 className="w-3.5 h-3.5 text-emerald-500" />
                  JSON Feed 1.1 链接（程序/Agent 消费）
                </span>
                <a
                  href={jsonFeedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-sky-600 dark:text-sky-400 hover:underline"
                >
                  查看 JSON
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={jsonFeedUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-[11.5px] text-slate-700 dark:text-slate-300 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy('json', jsonFeedUrl, 'JSON Feed 1.1 链接')}
                  className="shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors"
                >
                  {copiedKey === 'json' ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                  复制
                </button>
              </div>
            </div>

            {/* 主流阅读器一键唤起订阅 */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  主流阅读器一键唤起订阅
                </span>
                <span className="text-[11px] text-slate-400">同步当前定制 RSS 链接</span>
              </div>
              <div
                data-testid="reader-deeplink-group"
                className="grid grid-cols-2 gap-2"
              >
                {readerLinks.map((reader) => (
                  <a
                    key={reader.id}
                    href={reader.href}
                    data-reader-link={reader.id}
                    target={reader.externalWeb ? '_blank' : undefined}
                    rel={reader.externalWeb ? 'noopener noreferrer' : undefined}
                    className="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 hover:bg-sky-50/70 hover:border-sky-300 dark:bg-slate-950/60 dark:hover:bg-sky-500/10 dark:hover:border-sky-500/40 transition-colors min-w-0"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {reader.name}
                      </div>
                      <div className="text-[10.5px] font-mono text-slate-400 truncate">
                        {reader.badge}
                      </div>
                    </div>
                    <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-slate-400 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors" />
                  </a>
                ))}
              </div>
            </div>

            {/* OPML 打包导出 */}
            <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCompanionOpml}
                  onChange={(e) => setIncludeCompanionOpml(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                />
                <span>OPML 同步附带全站主精选源与已选专栏独立源</span>
              </label>
              <button
                type="button"
                onClick={handleDownloadOpml}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-100 transition-colors"
              >
                <Download className="w-4 h-4 text-sky-500" />
                下载 devlog-custom-digest.opml
              </button>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
                兼容 Follow / Folo · Feedly · Inoreader · NetNewsWire · Readwise Reader · Reeder，直接导入即可自动建立分组订阅夹。
              </p>
            </div>
          </section>

          {/* 4. 开发者 / Agent 自动化订阅集成台 */}
          <section
            data-testid="developer-snippet-card"
            className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-3.5"
          >
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div className="space-y-1">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-emerald-500" />
                  4. 开发者 / Bot 自动化接入代码
                </h2>
                <p className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                  {activeFilterSummary}
                </p>
              </div>
              <button
                type="button"
                data-testid="copy-snippet-btn"
                onClick={() =>
                  void handleCopy(
                    `snippet-${codeLang}`,
                    developerSnippet,
                    snippetLabelMap[codeLang],
                  )
                }
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-[11px] font-medium transition-colors"
              >
                {copiedKey === `snippet-${codeLang}` ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                一键复制
              </button>
            </div>

            <div
              role="tablist"
              aria-label="自动化接入代码示例"
              className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-1"
            >
              {(
                [
                  { id: 'curl', label: 'cURL + jq' },
                  { id: 'bot', label: 'Slack / Bot' },
                  { id: 'python', label: 'Python httpx' },
                  { id: 'github-actions', label: 'GitHub Actions' },
                ] as const
              ).map((tab) => {
                const active = codeLang === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-snippet-tab={tab.id}
                    onClick={() => setCodeLang(tab.id)}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-mono font-medium transition-colors ${
                      active
                        ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {tab.id === 'bot' && <Bot className="w-3 h-3" />}
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950 text-slate-100 p-3.5 overflow-x-auto">
              <pre
                data-testid="developer-snippet-code"
                className="text-[11.5px] font-mono leading-relaxed whitespace-pre"
              >
                <code>{developerSnippet}</code>
              </pre>
            </div>
            <p className="text-[11px] text-slate-400 dark:text-slate-500 leading-relaxed">
              4 套代码片段均实时同步左侧主题、质量分阈值与条目上限，可直接接入终端、群聊机器人、AI Agent 或 GitHub Actions 定时晨报。
            </p>
          </section>
        </div>

        {/* 右栏：实时命中流预览 */}
        <section className="lg:col-span-7 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-slate-100 dark:border-slate-800">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
                  实时命中精读流预览
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 tabular-nums">
                  {loadingPreview ? '…' : `${items.length} 篇`}
                </span>
                {latencyMs !== null && !loadingPreview && (
                  <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {latencyMs}ms
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {preview?._devlog_meta?.filter_summary || '根据左侧配置实时渲染你的专属订阅内容'}
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              <button
                type="button"
                data-testid="preview-signal-btn"
                disabled={loadingPreview && signalPreviewOpen}
                onClick={handlePreviewSignalSamples}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-semibold disabled:opacity-60 transition-colors"
              >
                <Search className="w-3.5 h-3.5" />
                预览当前过滤条件命中样本
              </button>
              <button
                type="button"
                disabled={loadingPreview}
                onClick={() => void fetchPreview(queryRecord)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingPreview ? 'animate-spin' : ''}`} />
                刷新预览
              </button>
            </div>
          </div>

          {/* 实时订阅信号预览窗（Live Feed Signal Preview，Top 5 高分命中样本） */}
          {signalPreviewOpen && (
            <div
              data-testid="live-signal-preview"
              className="rounded-xl border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/40 dark:bg-sky-950/20 p-3.5 sm:p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-900 dark:text-sky-200">
                  <Sparkles className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>实时订阅信号预览窗 · Top 5 高分命中样本</span>
                  {signalCheckedAt && !loadingPreview && !previewError && (
                    <span className="font-mono text-[10.5px] font-normal text-sky-600/80 dark:text-sky-300/80 tabular-nums">
                      快照 {signalCheckedAt}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSignalPreviewOpen(false)}
                  aria-label="收起信号预览窗"
                  className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {loadingPreview ? (
                <div className="text-xs text-sky-700 dark:text-sky-300 flex items-center gap-2 py-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  正在拉取 /api/v1/feeds/custom.json 最新命中样本…
                </div>
              ) : previewError ? (
                <div
                  data-testid="live-signal-offline"
                  className="rounded-lg border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2.5 text-xs text-amber-800 dark:text-amber-200 space-y-1"
                >
                  <div className="font-medium flex items-center gap-1.5">
                    <WifiOff className="w-3.5 h-3.5 shrink-0" />
                    当前网络离线或接口暂不可达，已优雅降级
                  </div>
                  <p className="text-[11px] opacity-85 leading-relaxed">
                    订阅规则已保存在本地（{activeFilterSummary}），复制上方 RSS / cURL / Bot 片段仍可在联网环境直接拉流。原因：{previewError}
                  </p>
                </div>
              ) : topSignalItems.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-1">
                  当前过滤条件暂无命中样本，请适当放宽质量分阈值或清空关键词后再试。
                </p>
              ) : (
                <ol className="space-y-1.5 m-0 p-0 list-none">
                  {topSignalItems.map((sig, idx) => {
                    const sd = sig._devlog;
                    const sTarget =
                      sd?.item_id != null
                        ? sd.kind === 'article'
                          ? `/articles/${sd.item_id}`
                          : `/hotspots/${sd.item_id}`
                        : sig.url;
                    return (
                      <li
                        key={`sig-${sig.id}`}
                        data-testid="live-signal-item"
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/80 px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span className="font-mono text-[10.5px] font-bold text-sky-600 dark:text-sky-400 tabular-nums shrink-0">
                            0{idx + 1}
                          </span>
                          <Link
                            to={sTarget}
                            className="truncate font-medium text-slate-800 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400"
                          >
                            {sig.title}
                          </Link>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 tabular-nums">
                          {typeof sd?.review_score === 'number' && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30 font-mono text-[10.5px] font-semibold">
                              {sd.review_score}分
                            </span>
                          )}
                          {sig.date_published && (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 hidden sm:inline">
                              {formatDateLabel(sig.date_published)}
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          )}

          {!hasAnySource ? (
            <div className="rounded-xl border border-dashed border-amber-300/80 dark:border-amber-500/30 bg-amber-50/40 dark:bg-amber-500/5 py-14 px-4 text-center space-y-3">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                当前未启用任何内容源
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                请至少在左侧开启「原创深度长文」或「AI 论文与热点精读」
              </p>
              <button
                type="button"
                onClick={() =>
                  setConfig((prev) => ({
                    ...prev,
                    includeOriginals: true,
                    includeHotspots: true,
                  }))
                }
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 text-xs font-medium"
              >
                同时开启双内容源
              </button>
            </div>
          ) : loadingPreview ? (
            <ListSkeleton rows={5} />
          ) : previewError ? (
            <div className="rounded-xl border border-rose-200/80 dark:border-rose-900/50 bg-rose-50/50 dark:bg-rose-950/30 p-6 text-center space-y-2.5">
              <p className="text-sm font-medium text-rose-700 dark:text-rose-300">{previewError}</p>
              <button
                type="button"
                onClick={() => void fetchPreview(queryRecord)}
                className="px-3.5 py-1.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-xs font-medium text-rose-600 dark:text-rose-300"
              >
                重新加载
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 px-4 text-center space-y-3">
              <Rss className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                当前严苛条件下暂无命中文章
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                订阅链接依然有效——一旦有新文章满足你的门槛将自动推入你的阅读器；或适当放宽分数/标签条件即时预览。
              </p>
              <button
                type="button"
                onClick={resetAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 text-xs font-medium"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                放宽为默认高分流
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {items.map((item) => {
                const d = item._devlog;
                const isArticle = d?.kind === 'article';
                const targetPath =
                  d?.item_id != null
                    ? isArticle
                      ? `/articles/${d.item_id}`
                      : `/hotspots/${d.item_id}`
                    : item.url;
                const score = d?.review_score;

                return (
                  <article
                    key={item.id}
                    className="cv-auto-compact group rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 hover:border-sky-400/70 dark:hover:border-sky-500/50 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10.5px] font-semibold ${
                              isArticle
                                ? 'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30'
                                : 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30'
                            }`}
                          >
                            {isArticle ? '原创深度' : 'AI 精读'}
                          </span>
                          {typeof score === 'number' && (
                            <span className="px-2 py-0.5 rounded-md border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/15 text-[10.5px] font-mono font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                              {score}分
                            </span>
                          )}
                          {d?.category && (
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                              {d.category}
                            </span>
                          )}
                          {d?.topic_tag && (
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              #{d.topic_tag}
                            </span>
                          )}
                          {d?.series_title && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-500/15 text-[10.5px] font-medium text-violet-700 dark:text-violet-300">
                              <GraduationCap className="w-3 h-3" />
                              {d.series_title}
                              {d.lesson_order ? ` · 第${d.lesson_order}讲` : ''}
                            </span>
                          )}
                          {item.date_published && (
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums ml-auto">
                              {formatDateLabel(item.date_published)}
                            </span>
                          )}
                        </div>

                        <Link
                          to={targetPath}
                          className="block text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors leading-snug"
                        >
                          {item.title}
                        </Link>

                        {item.summary && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                            {item.summary}
                          </p>
                        )}
                      </div>

                      <Link
                        to={targetPath}
                        aria-label={`阅读 ${item.title}`}
                        className="shrink-0 p-1.5 rounded-lg text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-white dark:hover:bg-slate-900 transition-colors"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default CustomDigest;
