import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  BookOpen,
  Bot,
  Building2,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Cpu,
  ExternalLink,
  Flame,
  Inbox,
  Layers,
  MessageSquare,
  Radio,
  Search,
  Sparkles,
  Star,
  Users,
  X,
} from 'lucide-react';
import { ListSkeleton } from '../components/Skeleton';
import { lazyWithRetry } from '../utils/lazyWithRetry';

const LazyAiDaily = lazyWithRetry(() => import('./AiDaily'));
const LazyAiWeekly = lazyWithRetry(() => import('./AiWeekly'));
const LazyLeaderboard = lazyWithRetry(() => import('./Leaderboard'));
const LazyAiResets = lazyWithRetry(() => import('./AiResets'));

type HubTab = 'feed' | 'hot' | 'topics' | 'digest' | 'leaderboard' | 'resets';

const VALID_TABS: readonly HubTab[] = [
  'feed',
  'hot',
  'topics',
  'digest',
  'leaderboard',
  'resets',
] as const;

const TAB_CONFIG: {
  key: HubTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { key: 'feed', label: 'AI 动态流', shortLabel: '动态流', icon: Radio },
  { key: 'hot', label: '48h 热点榜', shortLabel: '48h 热点', icon: Flame },
  { key: 'topics', label: '主题追踪', shortLabel: '主题追踪', icon: Compass },
  { key: 'digest', label: '日报与周月报', shortLabel: '日报/周报', icon: BookOpen },
  { key: 'leaderboard', label: '模型榜', shortLabel: '模型榜', icon: BarChart3 },
  { key: 'resets', label: '额度重置', shortLabel: '额度重置', icon: Activity },
];

const READ_STORAGE_KEY = 'aihot-read-ids';
const MAX_READ_IDS = 500;
const STAR_STORAGE_KEY = 'aihot-starred-items';
const MAX_STARRED_ITEMS = 200;
const FEED_PAGE_SIZE = 24;

type FeedCategoryKey =
  | 'all'
  | 'firsthand'
  | 'model'
  | 'product'
  | 'industry'
  | 'paper'
  | 'tutorial'
  | 'opinion';

const FEED_CATEGORIES: { key: FeedCategoryKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'firsthand', label: '一手' },
  { key: 'model', label: '模型' },
  { key: 'product', label: '产品' },
  { key: 'industry', label: '行业' },
  { key: 'paper', label: '论文' },
  { key: 'tutorial', label: '教程' },
  { key: 'opinion', label: '观点' },
];

const CANONICAL_COMPANIES = [
  'OpenAI',
  'Anthropic',
  'Google',
  'DeepSeek',
  'Qwen',
  'Kimi',
  'MiniMax',
  'GLM',
  'Grok',
  'Meta',
  'Microsoft',
  'NVIDIA',
  'Hugging Face',
  'Cursor',
  'OpenRouter',
];

const CANONICAL_TECHNOLOGIES = [
  'Agent',
  'AI 编码',
  '推理能力',
  '多模态',
  '图像生成',
  'AI 视频',
  '语音与音频',
  '开源生态',
  '部署工程',
  '安全对齐',
  'MCP 与工具调用',
  'RAG 与搜索',
];

interface NormalizedFeedItem {
  id: string;
  title: string;
  originalTitle?: string;
  summary?: string;
  reason?: string;
  score?: number | null;
  categoryKey: Exclude<FeedCategoryKey, 'all'> | 'other';
  categoryLabel: string;
  sourceName?: string;
  publishedAt?: string;
  originalUrl?: string;
  aihotUrl?: string;
  selected?: boolean;
}

interface NormalizedStoryEvent {
  id: string;
  title: string;
  summary?: string;
  sourceName?: string;
  firstParty?: boolean;
  publishedAt?: string;
  originalUrl?: string;
  aihotUrl?: string;
  score?: number | null;
}

interface NormalizedHotStory {
  id: string;
  rank: number;
  title: string;
  sourceCount?: number | null;
  signalCount?: number | null;
  participantCount?: number | null;
  sourceNames: string[];
  latestAt?: string;
  originalUrl?: string;
  aihotUrl?: string;
  storyUrl?: string;
  digest?: string;
  keyPoints: string[];
  timeline: NormalizedStoryEvent[];
}

interface NormalizedTopic {
  id: string;
  name: string;
  group: 'companies' | 'technologies';
  count: number;
  latestAt?: string;
  items: NormalizedFeedItem[];
}

// ---------------------------------------------------------------------------
// Helpers & Defensive Normalizers
// ---------------------------------------------------------------------------

function normalizeCategory(raw?: string | null): {
  key: Exclude<FeedCategoryKey, 'all'> | 'other';
  label: string;
} {
  const val = (raw || '').trim().toLowerCase();
  if (!val) return { key: 'other', label: '综合' };
  if (val === 'hot-topic' || val === 'hot_topic') {
    return { key: 'other', label: '热点事件' };
  }

  if (
    val === 'firsthand' ||
    val === 'first-hand' ||
    val === 'first_hand' ||
    val === 'official' ||
    val === 'primary' ||
    val.includes('一手')
  ) {
    return { key: 'firsthand', label: '一手' };
  }
  if (
    val === 'model' ||
    val === 'models' ||
    val === 'ai-models' ||
    val === 'ai_models' ||
    val.includes('模型')
  ) {
    return { key: 'model', label: '模型' };
  }
  if (
    val === 'product' ||
    val === 'products' ||
    val === 'ai-products' ||
    val === 'ai_products' ||
    val === 'launch' ||
    val.includes('产品')
  ) {
    return { key: 'product', label: '产品' };
  }
  if (val === 'industry' || val === 'business' || val === 'market' || val.includes('行业')) {
    return { key: 'industry', label: '行业' };
  }
  if (val === 'paper' || val === 'papers' || val === 'research' || val.includes('论文')) {
    return { key: 'paper', label: '论文' };
  }
  if (
    val === 'tutorial' ||
    val === 'tutorials' ||
    val === 'tip' ||
    val === 'tips' ||
    val === 'guide' ||
    val === 'practice' ||
    val.includes('教程') ||
    val.includes('技巧') ||
    val.includes('实战')
  ) {
    return { key: 'tutorial', label: '教程' };
  }
  if (
    val === 'opinion' ||
    val === 'opinions' ||
    val === 'commentary' ||
    val === 'view' ||
    val.includes('观点')
  ) {
    return { key: 'opinion', label: '观点' };
  }
  return { key: 'other', label: raw?.trim() || '综合' };
}

function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && !Number.isNaN(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return null;
}

function normalizeFeedItem(raw: any, fallbackIdx: number): NormalizedFeedItem {
  const sourceObj = raw?.source && typeof raw.source === 'object' ? raw.source : null;
  const linksObj = raw?.links && typeof raw.links === 'object' ? raw.links : null;

  const title = asString(raw?.title) || asString(raw?.originalTitle) || '未命名动态';
  const originalTitle =
    asString(raw?.originalTitle) ||
    asString(raw?.original_title) ||
    asString(raw?.titleEn) ||
    asString(raw?.title_en);

  const originalUrl =
    asString(linksObj?.original) ||
    asString(raw?.originalUrl) ||
    asString(raw?.original_url) ||
    asString(raw?.url) ||
    asString(raw?.sourceUrl);

  const aihotUrl =
    asString(linksObj?.aihot) ||
    asString(linksObj?.story) ||
    asString(raw?.aihotUrl) ||
    asString(raw?.aihot_url);

  const sourceName =
    asString(sourceObj?.name) ||
    asString(raw?.sourceName) ||
    asString(raw?.source_name) ||
    (typeof raw?.source === 'string' ? asString(raw.source) : undefined);

  const catRaw =
    asString(raw?.category) ||
    asString(raw?.categoryLabel) ||
    asString(raw?.category_label) ||
    asString(raw?.categoryName);
  const { key: categoryKey, label: categoryLabel } = normalizeCategory(catRaw);

  const score = asNumber(raw?.score ?? raw?.aiScore ?? raw?.ai_score);
  const id =
    asString(raw?.id) ||
    asString(raw?.publicId) ||
    asString(raw?.public_id) ||
    originalUrl ||
    `${title.slice(0, 24)}-${fallbackIdx}`;

  return {
    id,
    title,
    originalTitle: originalTitle && originalTitle !== title ? originalTitle : undefined,
    summary: asString(raw?.summary) || asString(raw?.digest) || asString(raw?.excerpt),
    reason:
      asString(raw?.reason) ||
      asString(raw?.recommendReason) ||
      asString(raw?.recommend_reason) ||
      asString(raw?.whyMatters) ||
      asString(raw?.why_matters),
    score,
    categoryKey,
    categoryLabel,
    sourceName,
    publishedAt:
      asString(raw?.publishedAt) ||
      asString(raw?.published_at) ||
      asString(raw?.createdAt) ||
      asString(raw?.latestAt),
    originalUrl,
    aihotUrl,
    selected: typeof raw?.selected === 'boolean' ? raw.selected : Boolean(raw?.isSelected),
  };
}

function normalizeHotStory(raw: any, index: number): NormalizedHotStory {
  const links = raw?.links && typeof raw.links === 'object' ? raw.links : {};
  const story = raw?.story && typeof raw.story === 'object' ? raw.story : null;
  const storyLinks = story?.links && typeof story.links === 'object' ? story.links : {};

  const rawSourceNames: string[] = [];
  const pushSource = (val: unknown) => {
    const s = asString(val);
    if (s && !rawSourceNames.includes(s)) rawSourceNames.push(s);
  };

  if (Array.isArray(raw?.sourceNames)) {
    raw.sourceNames.forEach((s: any) => pushSource(typeof s === 'string' ? s : s?.name));
  }
  if (Array.isArray(raw?.source_names)) {
    raw.source_names.forEach((s: any) => pushSource(typeof s === 'string' ? s : s?.name));
  }
  if (Array.isArray(raw?.sources)) {
    raw.sources.forEach((s: any) => pushSource(typeof s === 'string' ? s : s?.name));
  }
  if (Array.isArray(story?.sourceNames)) {
    story.sourceNames.forEach((s: any) => pushSource(typeof s === 'string' ? s : s?.name));
  }
  if (Array.isArray(story?.sources)) {
    story.sources.forEach((s: any) => pushSource(typeof s === 'string' ? s : s?.name));
  }
  pushSource(raw?.sourceName);
  pushSource(raw?.source?.name);

  // Digest & key points extraction
  let digest: string | undefined;
  const keyPoints: string[] = [];
  const digestSource =
    story?.digest ?? story?.summary ?? story?.overview ?? story?.latest ?? raw?.summary ?? raw?.digest;
  if (typeof digestSource === 'string') {
    digest = asString(digestSource);
  } else if (digestSource && typeof digestSource === 'object') {
    digest =
      asString(digestSource.summary) ||
      asString(digestSource.overview) ||
      asString(digestSource.text) ||
      asString(digestSource.lead);
    const pts = digestSource.keyPoints || digestSource.bullets || digestSource.highlights;
    if (Array.isArray(pts)) {
      pts.forEach((p: any) => {
        const str = typeof p === 'string' ? asString(p) : asString(p?.text || p?.title);
        if (str) keyPoints.push(str);
      });
    }
  }
  if (Array.isArray(story?.keyPoints)) {
    story.keyPoints.forEach((p: any) => {
      const str = typeof p === 'string' ? asString(p) : asString(p?.text || p?.title);
      if (str && !keyPoints.includes(str)) keyPoints.push(str);
    });
  }

  // Timeline / coverage extraction (AIHOT OpenAPI v2.0 uses `story.reports` / `story.storyline`)
  const pickNonEmptyArray = (...candidates: unknown[]): any[] => {
    for (const c of candidates) {
      if (Array.isArray(c) && c.length > 0) return c;
    }
    return [];
  };

  const rawTimeline: any[] = pickNonEmptyArray(
    story?.reports,
    story?.storyline,
    story?.timeline,
    story?.coverage,
    story?.events,
    story?.items,
    story?.signals,
    story?.articles,
  );

  const timeline: NormalizedStoryEvent[] = rawTimeline.map((ev: any, idx: number) => {
    const evLinks = ev?.links && typeof ev.links === 'object' ? ev.links : {};
    const evSource =
      asString(ev?.source?.name) ||
      asString(ev?.sourceName) ||
      asString(ev?.source_name) ||
      (typeof ev?.source === 'string' ? asString(ev.source) : undefined);
    if (evSource) pushSource(evSource);
    return {
      id: asString(ev?.id) || `${index}-ev-${idx}`,
      title: asString(ev?.title) || asString(ev?.headline) || asString(ev?.summary) || '相关报道',
      summary: asString(ev?.summary) || asString(ev?.snippet) || asString(ev?.excerpt),
      sourceName: evSource,
      firstParty: Boolean(ev?.source?.firstParty ?? ev?.firstParty),
      publishedAt:
        asString(ev?.publishedAt) ||
        asString(ev?.published_at) ||
        asString(ev?.time) ||
        asString(ev?.occurredAt) ||
        asString(ev?.createdAt),
      originalUrl:
        asString(evLinks?.original) ||
        asString(ev?.originalUrl) ||
        asString(ev?.url) ||
        asString(ev?.sourceUrl),
      aihotUrl: asString(evLinks?.aihot) || asString(ev?.aihotUrl),
      score: asNumber(ev?.score ?? ev?.aiScore),
    };
  });

  const rank = asNumber(raw?.rank) ?? index + 1;
  return {
    id:
      asString(raw?.storyPublicId) ||
      asString(raw?.story_public_id) ||
      asString(raw?.id) ||
      `hot-${rank}`,
    rank,
    title: asString(raw?.title) || asString(story?.title) || '热点事件',
    sourceCount: asNumber(raw?.sourceCount ?? raw?.source_count ?? story?.sourceCount),
    signalCount: asNumber(
      raw?.signalCount ?? raw?.signal_count ?? story?.reportCount ?? story?.signalCount,
    ),
    participantCount: asNumber(
      raw?.participantCount ?? raw?.participant_count ?? story?.participantCount,
    ),
    sourceNames: rawSourceNames.slice(0, 8),
    latestAt:
      asString(raw?.latestAt) ||
      asString(raw?.latest_at) ||
      asString(story?.latestAt) ||
      asString(story?.updatedAt),
    originalUrl:
      asString(links?.original) ||
      asString(storyLinks?.original) ||
      asString(raw?.originalUrl) ||
      asString(raw?.original_url),
    aihotUrl:
      asString(links?.aihot) ||
      asString(storyLinks?.aihot) ||
      asString(raw?.aihotUrl) ||
      asString(raw?.aihot_url),
    storyUrl:
      asString(links?.story) ||
      asString(storyLinks?.story) ||
      asString(raw?.storyUrl) ||
      asString(raw?.story_url),
    digest,
    keyPoints,
    timeline,
  };
}

function normalizeTopicsPayload(data: any): NormalizedTopic[] {
  const list: NormalizedTopic[] = [];
  const seenIds = new Set<string>();

  const pushTopic = (raw: any, fallbackGroup: 'companies' | 'technologies', idx: number) => {
    const rawGroup = String(raw?.group || fallbackGroup).toLowerCase();
    const group: 'companies' | 'technologies' =
      rawGroup.includes('tech') || rawGroup.includes('方向') ? 'technologies' : 'companies';
    const items = Array.isArray(raw?.items)
      ? raw.items.map((item: any, i: number) => normalizeFeedItem(item, i))
      : [];
    const name = asString(raw?.name) || asString(raw?.label) || asString(raw?.id) || `主题 ${idx + 1}`;
    const id = asString(raw?.id) || `${group}-${name}`;
    if (seenIds.has(id)) return;
    seenIds.add(id);
    list.push({
      id,
      name,
      group,
      count: asNumber(raw?.count) ?? items.length,
      latestAt: asString(raw?.latest_at) || asString(raw?.latestAt) || items[0]?.publishedAt,
      items,
    });
  };

  if (Array.isArray(data?.companies)) {
    data.companies.forEach((t: any, i: number) => pushTopic(t, 'companies', i));
  }
  if (Array.isArray(data?.technologies)) {
    data.technologies.forEach((t: any, i: number) => pushTopic(t, 'technologies', i));
  }
  if (data?.groups && typeof data.groups === 'object') {
    if (Array.isArray(data.groups.companies)) {
      data.groups.companies.forEach((t: any, i: number) => pushTopic(t, 'companies', i));
    }
    if (Array.isArray(data.groups.technologies)) {
      data.groups.technologies.forEach((t: any, i: number) => pushTopic(t, 'technologies', i));
    }
  }
  if (Array.isArray(data?.topics)) {
    data.topics.forEach((t: any, i: number) => {
      const name = asString(t?.name) || '';
      const fallbackGroup = CANONICAL_TECHNOLOGIES.includes(name) ? 'technologies' : 'companies';
      pushTopic(t, fallbackGroup, i);
    });
  }
  return list;
}

function loadReadIds(): string[] {
  try {
    const raw = window.localStorage.getItem(READ_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string').slice(-MAX_READ_IDS);
  } catch {
    return [];
  }
}

function persistReadIds(ids: string[]): void {
  try {
    const capped = ids.slice(-MAX_READ_IDS);
    window.localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    /* ignore quota/private-mode errors */
  }
}

function loadStarredMap(): Record<string, NormalizedFeedItem> {
  try {
    const raw = window.localStorage.getItem(STAR_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, NormalizedFeedItem> = {};
    Object.entries(parsed).forEach(([k, v]) => {
      if (v && typeof v === 'object' && typeof (v as any).title === 'string') {
        out[k] = v as NormalizedFeedItem;
      }
    });
    return out;
  } catch {
    return {};
  }
}

function persistStarredMap(map: Record<string, NormalizedFeedItem>): void {
  try {
    const entries = Object.entries(map).slice(-MAX_STARRED_ITEMS);
    window.localStorage.setItem(STAR_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* ignore quota/private-mode errors */
  }
}

function formatRelativeTime(value?: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const diffMin = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay} 天前`;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatExactTime(value?: string | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function scoreBadgeTone(score?: number | null): string {
  if (typeof score !== 'number') {
    return 'bg-slate-100 text-slate-500 border-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700';
  }
  if (score >= 85) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25';
  }
  if (score >= 75) {
    return 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
}

// ---------------------------------------------------------------------------
// Shared Feed Card (used in Feed Tab & Topic Drill-Down)
// ---------------------------------------------------------------------------

const FeedItemCard: React.FC<{
  item: NormalizedFeedItem;
  isRead: boolean;
  isStarred: boolean;
  onMarkRead: (id: string) => void;
  onToggleStar: (item: NormalizedFeedItem) => void;
}> = ({ item, isRead, isStarred, onMarkRead, onToggleStar }) => {
  const primaryHref = item.originalUrl || item.aihotUrl;

  return (
    <article
      onClick={() => onMarkRead(item.id)}
      className={`cv-auto group min-w-0 rounded-xl border p-4 sm:p-5 transition-colors ${
        isRead
          ? 'border-slate-200/60 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-900/50'
          : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
      }`}
    >
      {/* Top Meta Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          {/* Unread / Read Indicator */}
          <span
            title={isRead ? '已读' : '未读'}
            className={`inline-flex h-2 w-2 rounded-full shrink-0 ${
              isRead ? 'bg-slate-300 dark:bg-slate-700' : 'bg-primary-500'
            }`}
          />
          {typeof item.score === 'number' && (
            <span
              title="AI 情报评分"
              className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${scoreBadgeTone(item.score)}`}
            >
              AI {Math.round(item.score)}
            </span>
          )}
          <span className="rounded-md border border-slate-200/80 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
            {item.categoryLabel}
          </span>
          {item.sourceName && (
            <span className="text-slate-500 dark:text-slate-400 truncate max-w-[14rem]">
              {item.sourceName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
          {isRead && (
            <span className="inline-flex items-center gap-0.5 text-slate-400 dark:text-slate-500">
              <Check className="w-3 h-3" /> 已读
            </span>
          )}
          <span>{formatRelativeTime(item.publishedAt)}</span>
        </div>
      </div>

      {/* Title + Original Title Tooltip */}
      <div className="mt-2.5">
        {primaryHref ? (
          <a
            href={primaryHref}
            target="_blank"
            rel="noreferrer noopener"
            title={item.originalTitle ? `原标题：${item.originalTitle}` : item.title}
            onClick={(e) => {
              e.stopPropagation();
              onMarkRead(item.id);
            }}
            className="no-underline hover:no-underline block"
          >
            <h3
              className={`text-base font-semibold leading-snug transition-colors group-hover:text-primary-600 dark:group-hover:text-primary-400 ${
                isRead
                  ? 'text-slate-600 dark:text-slate-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {item.title}
            </h3>
          </a>
        ) : (
          <h3
            title={item.originalTitle ? `原标题：${item.originalTitle}` : item.title}
            className={`text-base font-semibold leading-snug ${
              isRead ? 'text-slate-600 dark:text-slate-400' : 'text-slate-900 dark:text-white'
            }`}
          >
            {item.title}
          </h3>
        )}
        {item.originalTitle && (
          <p
            title={item.originalTitle}
            className="mt-0.5 text-xs text-slate-400 dark:text-slate-500 truncate"
          >
            {item.originalTitle}
          </p>
        )}
      </div>

      {/* Summary */}
      {item.summary && (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
          {item.summary}
        </p>
      )}

      {/* Recommendation Reason Left-Accent Quote Bar */}
      {item.reason && (
        <div className="mt-3 rounded-r-lg border-l-2 border-primary-500 bg-slate-50/90 dark:bg-slate-800/50 pl-3 pr-3 py-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <span className="font-semibold text-primary-700 dark:text-primary-300 mr-1.5">
            推荐理由
          </span>
          {item.reason}
        </div>
      )}

      {/* Footer Dual Links */}
      <div className="mt-3.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {item.originalUrl && (
            <a
              href={item.originalUrl}
              target="_blank"
              rel="noreferrer noopener"
              onClick={(e) => {
                e.stopPropagation();
                onMarkRead(item.id);
              }}
              className="inline-flex items-center gap-1 font-medium text-primary-600 dark:text-primary-400 hover:underline"
            >
              原文链接 <ExternalLink className="w-3 h-3" />
            </a>
          )}
          {item.aihotUrl && (
            <a
              href={item.aihotUrl}
              target="_blank"
              rel="noreferrer noopener"
              onClick={(e) => {
                e.stopPropagation();
                onMarkRead(item.id);
              }}
              className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:underline"
            >
              AIHOT 溯源 <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleStar(item);
            }}
            aria-pressed={isStarred}
            aria-label={isStarred ? '取消稍后精读收藏' : '收藏到稍后精读'}
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
              isStarred
                ? 'bg-amber-50 text-amber-700 border border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
                : 'text-slate-400 hover:text-amber-600 dark:hover:text-amber-400'
            }`}
          >
            <Star className={`w-3 h-3 ${isStarred ? 'fill-current' : ''}`} />
            <span>{isStarred ? '已收藏' : '精读'}</span>
          </button>
          {!isRead && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onMarkRead(item.id);
              }}
              className="text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
            >
              标为已读
            </button>
          )}
        </div>
      </div>
    </article>
  );
};

// ---------------------------------------------------------------------------
// Main Unified Hub Component
// ---------------------------------------------------------------------------

const AiHotHub: React.FC = () => {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();

  const activeTab: HubTab = VALID_TABS.includes(tab as HubTab) ? (tab as HubTab) : 'feed';

  useEffect(() => {
    if (tab && !VALID_TABS.includes(tab as HubTab)) {
      navigate('/aihot/feed', { replace: true });
    }
  }, [tab, navigate]);

  const switchTab = (next: HubTab) => {
    navigate(`/aihot/${next}`);
  };

  // Read IDs persisted in localStorage['aihot-read-ids'] (capped at 500)
  const [readIds, setReadIds] = useState<string[]>(() => loadReadIds());
  const readSet = useMemo(() => new Set(readIds), [readIds]);

  // Starred ("稍后精读") bookmarks persisted locally with lightweight snapshot
  const [starredMap, setStarredMap] = useState<Record<string, NormalizedFeedItem>>(() =>
    loadStarredMap(),
  );
  const starredItems = useMemo(() => Object.values(starredMap).reverse(), [starredMap]);
  const [starredOnly, setStarredOnly] = useState(false);
  const [summarizingAi, setSummarizingAi] = useState(false);

  const toggleStar = useCallback((item: NormalizedFeedItem) => {
    setStarredMap((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = item;
      }
      persistStarredMap(next);
      return next;
    });
  }, []);

  const markRead = useCallback((id: string) => {
    setReadIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id].slice(-MAX_READ_IDS);
      persistReadIds(next);
      return next;
    });
  }, []);

  const markManyRead = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setReadIds((prev) => {
      const existing = new Set(prev);
      const additions = ids.filter((id) => !existing.has(id));
      if (!additions.length) return prev;
      const next = [...prev, ...additions].slice(-MAX_READ_IDS);
      persistReadIds(next);
      return next;
    });
  }, []);

  // Tab 1: Feed State
  const [feedMode, setFeedMode] = useState<'selected' | 'all'>('selected');
  const [feedCategory, setFeedCategory] = useState<FeedCategoryKey>('all');
  const [feedQuery, setFeedQuery] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [feedPage, setFeedPage] = useState(1);
  const [feedSelected, setFeedSelected] = useState<NormalizedFeedItem[]>([]);
  const [feedAll, setFeedAll] = useState<NormalizedFeedItem[]>([]);
  const [feedUpdatedAt, setFeedUpdatedAt] = useState<string | null>(null);
  const [feedLoading, setFeedLoading] = useState(false);
  const [feedLoaded, setFeedLoaded] = useState(false);
  const [feedUnavailable, setFeedUnavailable] = useState(false);

  // Tab 2: 48h Hot Stories State
  const [hotStories, setHotStories] = useState<NormalizedHotStory[]>([]);
  const [hotUpdatedAt, setHotUpdatedAt] = useState<string | null>(null);
  const [hotLoading, setHotLoading] = useState(false);
  const [hotLoaded, setHotLoaded] = useState(false);
  const [hotUnavailable, setHotUnavailable] = useState(false);
  const [expandedHotId, setExpandedHotId] = useState<string | null>(null);
  const [hotQuery, setHotQuery] = useState('');
  const [showAllReportsByStory, setShowAllReportsByStory] = useState<Record<string, boolean>>({});

  // Tab 3: Topics State
  const [topics, setTopics] = useState<NormalizedTopic[]>([]);
  const [topicsUpdatedAt, setTopicsUpdatedAt] = useState<string | null>(null);
  const [topicsLoading, setTopicsLoading] = useState(false);
  const [topicsLoaded, setTopicsLoaded] = useState(false);
  const [topicsUnavailable, setTopicsUnavailable] = useState(false);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
  const [topicSearch, setTopicSearch] = useState('');

  // Tab 4: Digest Sub-Toggle
  const [digestKind, setDigestKind] = useState<'daily' | 'weekly'>('daily');

  // Load Feed Data
  useEffect(() => {
    if (activeTab !== 'feed' || feedLoaded) return;
    let alive = true;
    setFeedLoading(true);
    setFeedUnavailable(false);

    const load = async () => {
      try {
        const res = await fetch('/data/ai-feed.json', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (!alive) return;
          const sel = Array.isArray(data?.selected)
            ? data.selected.map((it: any, i: number) => normalizeFeedItem(it, i))
            : [];
          const all = Array.isArray(data?.all)
            ? data.all.map((it: any, i: number) => normalizeFeedItem(it, i))
            : sel;
          setFeedSelected(sel);
          setFeedAll(all.length ? all : sel);
          setFeedUpdatedAt(asString(data?.updated_at) || asString(data?.updatedAt) || null);
          setFeedLoaded(true);
          return;
        }
      } catch {
        /* fallback below */
      }

      // Graceful fallback to legacy ai-selected.json before ai-feed.json is first generated
      try {
        const res = await fetch('/data/ai-selected.json', { cache: 'no-store' });
        if (res.ok) {
          const data = await res.json();
          if (!alive) return;
          const items = Array.isArray(data?.items)
            ? data.items.map((it: any, i: number) => normalizeFeedItem(it, i))
            : [];
          setFeedSelected(items);
          setFeedAll(items);
          setFeedUpdatedAt(asString(data?.fetchedAt) || null);
          setFeedLoaded(true);
          return;
        }
      } catch {
        /* handled by unavailable state */
      }

      if (alive) {
        setFeedUnavailable(true);
        setFeedLoaded(true);
      }
    };

    load().finally(() => {
      if (alive) setFeedLoading(false);
    });

    return () => {
      alive = false;
    };
  }, [activeTab, feedLoaded]);

  // Load 48h Hot Stories
  useEffect(() => {
    if (activeTab !== 'hot' || hotLoaded) return;
    let alive = true;
    setHotLoading(true);
    setHotUnavailable(false);

    const load = async () => {
      for (const path of ['/data/ai-hot-stories.json', '/data/ai-hot.json']) {
        try {
          const res = await fetch(path, { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            if (!alive) return;
            const rawItems = Array.isArray(data?.items) ? data.items : [];
            const normalized = rawItems.slice(0, 10).map((it: any, i: number) => normalizeHotStory(it, i));
            setHotStories(normalized);
            setHotUpdatedAt(asString(data?.updated_at) || asString(data?.updatedAt) || null);
            setHotLoaded(true);
            return;
          }
        } catch {
          /* try next fallback */
        }
      }
      if (alive) {
        setHotUnavailable(true);
        setHotLoaded(true);
      }
    };

    load().finally(() => {
      if (alive) setHotLoading(false);
    });

    return () => {
      alive = false;
    };
  }, [activeTab, hotLoaded]);

  // Load Topics Data
  useEffect(() => {
    if (activeTab !== 'topics' || topicsLoaded) return;
    let alive = true;
    setTopicsLoading(true);
    setTopicsUnavailable(false);

    fetch('/data/ai-topics.json', { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error('topics_missing');
        const data = await res.json();
        if (!alive) return;
        setTopics(normalizeTopicsPayload(data));
        setTopicsUpdatedAt(asString(data?.updated_at) || asString(data?.updatedAt) || null);
        setTopicsLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        setTopicsUnavailable(true);
        setTopicsLoaded(true);
      })
      .finally(() => {
        if (alive) setTopicsLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [activeTab, topicsLoaded]);

  // Reset pagination when feed filters change
  useEffect(() => {
    setFeedPage(1);
  }, [feedMode, feedCategory, feedQuery, unreadOnly, starredOnly]);

  const activeFeedPool = useMemo(
    () => (starredOnly ? starredItems : feedMode === 'selected' ? feedSelected : feedAll),
    [starredOnly, starredItems, feedMode, feedSelected, feedAll],
  );

  const feedCategoryCounts = useMemo(() => {
    const counts: Record<FeedCategoryKey, number> = {
      all: activeFeedPool.length,
      firsthand: 0,
      model: 0,
      product: 0,
      industry: 0,
      paper: 0,
      tutorial: 0,
      opinion: 0,
    };
    activeFeedPool.forEach((item) => {
      if (item.categoryKey !== 'other') {
        counts[item.categoryKey] += 1;
      }
    });
    return counts;
  }, [activeFeedPool]);

  const unreadCountInPool = useMemo(
    () => activeFeedPool.filter((item) => !readSet.has(item.id)).length,
    [activeFeedPool, readSet],
  );

  const filteredFeedItems = useMemo(() => {
    const kw = feedQuery.trim().toLowerCase();
    return activeFeedPool.filter((item) => {
      if (feedCategory !== 'all' && item.categoryKey !== feedCategory) return false;
      if (unreadOnly && readSet.has(item.id)) return false;
      if (kw) {
        const hay =
          `${item.title} ${item.originalTitle || ''} ${item.summary || ''} ${item.reason || ''} ${item.sourceName || ''} ${item.categoryLabel}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [activeFeedPool, feedCategory, unreadOnly, readSet, feedQuery]);

  const feedTotalPages = Math.max(1, Math.ceil(filteredFeedItems.length / FEED_PAGE_SIZE));
  const pagedFeedItems = filteredFeedItems.slice(
    (feedPage - 1) * FEED_PAGE_SIZE,
    feedPage * FEED_PAGE_SIZE,
  );

  const filteredHotStories = useMemo(() => {
    const kw = hotQuery.trim().toLowerCase();
    if (!kw) return hotStories;
    return hotStories.filter((story) => {
      const timelineText = story.timeline
        .slice(0, 8)
        .map((ev) => `${ev.title} ${ev.sourceName || ''} ${ev.summary || ''}`)
        .join(' ');
      const hay =
        `${story.title} ${story.digest || ''} ${story.sourceNames.join(' ')} ${story.keyPoints.join(' ')} ${timelineText}`.toLowerCase();
      return hay.includes(kw);
    });
  }, [hotStories, hotQuery]);

  const handleSummarizeWithAi = useCallback(async () => {
    if (summarizingAi) return;
    setSummarizingAi(true);
    try {
      let headlines: string[] = [];
      if (activeTab === 'hot' && filteredHotStories.length > 0) {
        headlines = filteredHotStories
          .slice(0, 8)
          .map((s) => `${s.title}${s.sourceNames.length ? `（${s.sourceNames.slice(0, 2).join('/')}）` : ''}`);
      } else if (filteredFeedItems.length > 0) {
        headlines = filteredFeedItems
          .slice(0, 8)
          .map((it) => `${it.title}${it.sourceName ? `（${it.sourceName}）` : ''}`);
      } else if (feedSelected.length > 0) {
        headlines = feedSelected
          .slice(0, 8)
          .map((it) => `${it.title}${it.sourceName ? `（${it.sourceName}）` : ''}`);
      } else if (hotStories.length > 0) {
        headlines = hotStories.slice(0, 8).map((s) => s.title);
      } else {
        try {
          const res = await fetch('/data/ai-feed.json', { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            const list = Array.isArray(data?.selected) && data.selected.length > 0
              ? data.selected
              : Array.isArray(data?.all)
                ? data.all
                : [];
            headlines = list
              .slice(0, 8)
              .map((raw: any, i: number) => normalizeFeedItem(raw, i))
              .map((it: NormalizedFeedItem) => `${it.title}${it.sourceName ? `（${it.sourceName}）` : ''}`);
          }
        } catch {
          /* graceful fallback prompt below */
        }
      }

      const question = headlines.length > 0
        ? `请提炼以下今日 AI 情报的核心脉络、主要技术趋势与工程落地启示：\n${headlines.map((h, i) => `${i + 1}. ${h}`).join('\n')}`
        : '请提炼今日 AI 领域的核心情报脉络、关键模型/架构动态与工程落地启示。';

      window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    } finally {
      setSummarizingAi(false);
    }
  }, [activeTab, feedSelected, filteredFeedItems, filteredHotStories, hotStories, summarizingAi]);

  // Topics grouping preserving canonical order
  const { companyTopics, techTopics } = useMemo(() => {
    const kw = topicSearch.trim().toLowerCase();
    const matchTopic = (t: NormalizedTopic) =>
      !kw ||
      t.name.toLowerCase().includes(kw) ||
      (t.items[0]?.title || '').toLowerCase().includes(kw);

    const sortByCanonical = (arr: NormalizedTopic[], canonical: string[]) =>
      [...arr].sort((a, b) => {
        const ia = canonical.indexOf(a.name);
        const ib = canonical.indexOf(b.name);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return b.count - a.count;
      });

    return {
      companyTopics: sortByCanonical(
        topics.filter((t) => t.group === 'companies' && matchTopic(t)),
        CANONICAL_COMPANIES,
      ),
      techTopics: sortByCanonical(
        topics.filter((t) => t.group === 'technologies' && matchTopic(t)),
        CANONICAL_TECHNOLOGIES,
      ),
    };
  }, [topics, topicSearch]);

  const activeTopic = useMemo(
    () => (selectedTopicId ? topics.find((t) => t.id === selectedTopicId) || null : null),
    [topics, selectedTopicId],
  );

  const liveTimestamp =
    (activeTab === 'feed' && feedUpdatedAt) ||
    (activeTab === 'hot' && hotUpdatedAt) ||
    (activeTab === 'topics' && topicsUpdatedAt) ||
    feedUpdatedAt ||
    hotUpdatedAt ||
    topicsUpdatedAt;

  return (
    <div className="min-h-screen transition-colors">
      {/* Unified Linear Intelligence Hub Header */}
      <header className="border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                <span>AI Intelligence Hub</span>
                {liveTimestamp && (
                  <span className="tabular-nums text-slate-400 dark:text-slate-500">
                    · 更新于 {formatExactTime(liveTimestamp)}
                  </span>
                )}
              </div>
              <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                AI 情报中心
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                一站聚合实时动态流、48h 热点事件时间线、公司/技术主题追踪、日报周月报、模型实测榜与额度重置监控。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => void handleSummarizeWithAi()}
                disabled={summarizingAi}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white dark:bg-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 shadow-sm whitespace-nowrap"
              >
                <Bot className="w-3.5 h-3.5 shrink-0" />
                <span>{summarizingAi ? '正在提取…' : 'AI 提炼今日情报脉络'}</span>
              </button>
              <a
                href="https://aihot.news"
                target="_blank"
                rel="noreferrer noopener"
                className="no-underline hover:no-underline inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap"
              >
                <span>Data source: AIHOT</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {/* Clean Segmented 6-Tab Navigation */}
          <nav
            aria-label="AI 情报中心导航"
            className="mt-5 flex items-center gap-1 overflow-x-auto pb-1 -mx-1 px-1"
          >
            <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-950/60 p-1 min-w-max">
              {TAB_CONFIG.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => switchTab(item.key)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm ring-1 ring-slate-200/80 dark:ring-slate-700'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon
                      className={`w-3.5 h-3.5 ${
                        isActive ? 'text-primary-500' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <span className="hidden sm:inline">{item.label}</span>
                    <span className="sm:hidden">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      </header>

      {/* Main Tab Body */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 md:py-8">
        <div key={activeTab} className="tab-enter">
        {/* ================================================================ */}
        {/* TAB 1: FEED                                                      */}
        {/* ================================================================ */}
        {activeTab === 'feed' && (
          <div className="space-y-5">
            {/* Feed Controls Panel */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                {/* Selected / All Segmented Toggle */}
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="inline-flex rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-0.5 tabular-nums">
                    <button
                      type="button"
                      onClick={() => setFeedMode('selected')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                        feedMode === 'selected'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      <Sparkles className="w-3.5 h-3.5 text-primary-500" />
                      精选
                      <span className="text-[11px] opacity-65">{feedSelected.length}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFeedMode('all')}
                      className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                        feedMode === 'all'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      全部
                      <span className="text-[11px] opacity-65">{feedAll.length}</span>
                    </button>
                  </div>

                  {/* Unread Toggle & Mark All Read */}
                  <button
                    type="button"
                    onClick={() => setUnreadOnly((prev) => !prev)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors tabular-nums ${
                      unreadOnly
                        ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        unreadOnly ? 'bg-primary-500' : 'bg-slate-400'
                      }`}
                    />
                    只看未读 ({unreadCountInPool})
                  </button>

                  <button
                    type="button"
                    onClick={() => setStarredOnly((prev) => !prev)}
                    aria-pressed={starredOnly}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors tabular-nums ${
                      starredOnly
                        ? 'border-amber-400 bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40'
                        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <Star className={`w-3.5 h-3.5 ${starredOnly ? 'fill-current' : 'text-amber-500'}`} />
                    稍后精读 ({starredItems.length})
                  </button>

                  <button
                    type="button"
                    disabled={unreadCountInPool === 0}
                    onClick={() => markManyRead(filteredFeedItems.map((i) => i.id))}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    全部标为已读
                  </button>
                </div>

                {/* Live Search */}
                <div className="relative w-full lg:w-72">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    value={feedQuery}
                    onChange={(e) => setFeedQuery(e.target.value)}
                    placeholder="搜索标题、摘要、推荐理由或信源..."
                    className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 pl-8 pr-8 py-1.5 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-primary-500"
                  />
                  {feedQuery && (
                    <button
                      type="button"
                      onClick={() => setFeedQuery('')}
                      aria-label="清空搜索"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Category Pills */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                {FEED_CATEGORIES.map((cat) => {
                  const active = feedCategory === cat.key;
                  const count = feedCategoryCounts[cat.key];
                  return (
                    <button
                      key={cat.key}
                      type="button"
                      onClick={() => setFeedCategory(cat.key)}
                      className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors tabular-nums ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                          : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <span>{cat.label}</span>
                      <span className="text-[11px] opacity-65">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {feedLoading && <ListSkeleton rows={4} />}

            {!feedLoading && feedUnavailable && (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-16 px-4 text-center">
                <Inbox className="w-8 h-8 text-slate-400 mx-auto mb-3" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  AI 动态流数据同步中
                </h2>
                <p className="mt-1.5 max-w-md mx-auto text-sm text-slate-500 dark:text-slate-400">
                  静态数据文件尚未生成或正在首次拉取，请稍后刷新；你也可以先查看「日报与周月报」或「模型榜」。
                </p>
              </div>
            )}

            {!feedLoading && !feedUnavailable && filteredFeedItems.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-14 px-4 text-center">
                <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  {starredOnly
                    ? starredItems.length === 0
                      ? '尚未收藏任何稍后精读情报'
                      : '收藏夹中暂无匹配当前筛选的情报'
                    : unreadOnly
                      ? '当前筛选下的动态已全部读完'
                      : '暂无匹配的 AI 动态'}
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  {starredOnly
                    ? '点击任意情报卡片右下角的「精读」星标，即可加入本地稍后精读清单。'
                    : unreadOnly
                      ? '关闭「只看未读」即可回看已读条目。'
                      : '尝试切换「全部」模式、放宽分类或清空搜索关键词。'}
                </p>
                {(unreadOnly || starredOnly || feedCategory !== 'all' || feedQuery) && (
                  <button
                    type="button"
                    onClick={() => {
                      setUnreadOnly(false);
                      setStarredOnly(false);
                      setFeedCategory('all');
                      setFeedQuery('');
                    }}
                    className="mt-3 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-primary-600 dark:text-primary-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    重置筛选条件
                  </button>
                )}
              </div>
            )}

            {!feedLoading && !feedUnavailable && pagedFeedItems.length > 0 && (
              <>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                  {pagedFeedItems.map((item) => (
                    <FeedItemCard
                      key={item.id}
                      item={item}
                      isRead={readSet.has(item.id)}
                      isStarred={Boolean(starredMap[item.id])}
                      onMarkRead={markRead}
                      onToggleStar={toggleStar}
                    />
                  ))}
                </div>

                {feedTotalPages > 1 && (
                  <div className="flex items-center justify-center gap-2 pt-2 tabular-nums">
                    <button
                      type="button"
                      disabled={feedPage <= 1}
                      onClick={() => {
                        setFeedPage((p) => Math.max(1, p - 1));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      上一页
                    </button>
                    <span className="px-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                      第 {feedPage} / {feedTotalPages} 页（共 {filteredFeedItems.length} 条）
                    </span>
                    <button
                      type="button"
                      disabled={feedPage >= feedTotalPages}
                      onClick={() => {
                        setFeedPage((p) => Math.min(feedTotalPages, p + 1));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      下一页
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 2: 48H HOT STORIES & TIMELINE                                */}
        {/* ================================================================ */}
        {activeTab === 'hot' && (
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white min-w-0">
                <Flame className="w-4 h-4 text-primary-500 shrink-0" />
                <span>48 小时实时热点 Top 10</span>
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400 tabular-nums">
                  {hotQuery.trim()
                    ? `匹配 ${filteredHotStories.length} / ${hotStories.length}`
                    : '点击展开 AI 摘要与多源时间线'}
                </span>
              </div>
              <div className="relative w-full sm:w-64 shrink-0">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={hotQuery}
                  onChange={(e) => setHotQuery(e.target.value)}
                  placeholder="过滤热点标题、信源或摘要..."
                  className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 pl-8 pr-8 py-1.5 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-primary-500"
                />
                {hotQuery && (
                  <button
                    type="button"
                    onClick={() => setHotQuery('')}
                    aria-label="清空热点过滤"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {hotLoading && <ListSkeleton rows={4} />}

            {!hotLoading && (hotUnavailable || hotStories.length === 0) && (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-16 px-4 text-center">
                <Flame className="w-8 h-8 text-slate-400 mx-auto mb-3" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  48h 热点数据暂未就绪
                </h2>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  等待定时同步生成热点与事件时间线后自动展示。
                </p>
              </div>
            )}

            {!hotLoading && !hotUnavailable && hotStories.length > 0 && filteredHotStories.length === 0 && (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-12 px-4 text-center">
                <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  未匹配到包含「{hotQuery.trim()}」的热点事件
                </div>
                <button
                  type="button"
                  onClick={() => setHotQuery('')}
                  className="mt-3 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-primary-600 dark:text-primary-400 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  清空过滤词
                </button>
              </div>
            )}

            {!hotLoading && !hotUnavailable && filteredHotStories.length > 0 && (
              <div className="space-y-3">
                {filteredHotStories.map((story) => {
                  const isOpen = expandedHotId === story.id;
                  const rankStr = String(story.rank).padStart(2, '0');
                  const topThree = story.rank <= 3;

                  return (
                    <section
                      key={story.id}
                      className={`cv-auto rounded-xl border bg-white dark:bg-slate-900 transition-colors min-w-0 ${
                        isOpen
                          ? 'border-primary-500/80 ring-1 ring-primary-500/15'
                          : 'border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedHotId((prev) => (prev === story.id ? null : story.id))}
                        aria-expanded={isOpen}
                        className="w-full text-left p-4 sm:p-5"
                      >
                        <div className="flex items-start gap-3 sm:gap-4">
                          {/* Rank Number */}
                          <span
                            className={`inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border font-mono text-xs sm:text-sm font-bold tabular-nums ${
                              topThree
                                ? 'border-primary-200/90 bg-primary-50 text-primary-700 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300'
                                : 'border-slate-200/80 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {rankStr}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2 sm:gap-3">
                              <h2 className="text-sm sm:text-lg font-semibold text-slate-900 dark:text-white leading-snug break-words min-w-0">
                                {story.title}
                              </h2>
                              <span className="shrink-0 inline-flex items-center gap-1 rounded-md border border-slate-200/80 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {isOpen ? '收起' : '时间线'}
                                <ChevronDown
                                  className={`w-3.5 h-3.5 transition-transform ${
                                    isOpen ? 'rotate-180' : ''
                                  }`}
                                />
                              </span>
                            </div>

                            {/* Metrics Row */}
                            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              {typeof story.sourceCount === 'number' && (
                                <span className="inline-flex items-center gap-1">
                                  <Layers className="w-3.5 h-3.5 text-primary-500" />
                                  <strong className="font-semibold text-slate-800 dark:text-slate-200">
                                    {story.sourceCount}
                                  </strong>{' '}
                                  家信源
                                </span>
                              )}
                              {typeof story.signalCount === 'number' && (
                                <span className="inline-flex items-center gap-1">
                                  <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                                  <strong className="font-semibold text-slate-800 dark:text-slate-200">
                                    {story.signalCount}
                                  </strong>{' '}
                                  条信号
                                </span>
                              )}
                              {typeof story.participantCount === 'number' && (
                                <span className="inline-flex items-center gap-1">
                                  <Users className="w-3.5 h-3.5 text-slate-400" />
                                  <strong className="font-semibold text-slate-800 dark:text-slate-200">
                                    {story.participantCount}
                                  </strong>{' '}
                                  参与度
                                </span>
                              )}
                              {story.latestAt && (
                                <span className="inline-flex items-center gap-1 sm:ml-auto text-[11px] text-slate-400 dark:text-slate-500">
                                  <Clock className="w-3 h-3" />
                                  {formatRelativeTime(story.latestAt)}
                                </span>
                              )}
                            </div>

                            {/* Source Chips */}
                            {story.sourceNames.length > 0 && (
                              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                                {story.sourceNames.map((src) => (
                                  <span
                                    key={src}
                                    className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300"
                                  >
                                    {src}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </button>

                      {/* Expanded Story Timeline & AI Digest Panel */}
                      {isOpen && (
                        <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 px-4 sm:px-6 py-5 space-y-5 rounded-b-xl">
                          {/* AI Digest */}
                          {(story.digest || story.keyPoints.length > 0) && (
                            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary-600 dark:text-primary-400">
                                <Sparkles className="w-3.5 h-3.5" />
                                AI 事件摘要
                              </div>
                              {story.digest && (
                                <p className="mt-2 text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line break-words">
                                  {story.digest}
                                </p>
                              )}
                              {story.keyPoints.length > 0 && (
                                <ul className="mt-2.5 space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 m-0 pl-4 list-disc">
                                  {story.keyPoints.map((pt, idx) => (
                                    <li key={idx} className="m-0 leading-relaxed break-words">
                                      {pt}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}

                          {/* Coverage Timeline */}
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                多源报道时间线 ({story.timeline.length})
                              </h3>
                              <div className="flex flex-wrap items-center gap-3 text-xs">
                                {story.originalUrl && (
                                  <a
                                    href={story.originalUrl}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    className="inline-flex items-center gap-1 font-medium text-primary-600 dark:text-primary-400 hover:underline"
                                  >
                                    代表原文 <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                                {(story.storyUrl || story.aihotUrl) && (
                                  <a
                                    href={story.storyUrl || story.aihotUrl}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:underline"
                                  >
                                    AIHOT 事件页 <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                            </div>

                            {story.timeline.length > 0 ? (() => {
                              const showAll = Boolean(showAllReportsByStory[story.id]);
                              const visibleReports = showAll
                                ? story.timeline
                                : story.timeline.slice(0, 10);
                              const hiddenReports = story.timeline.length - visibleReports.length;
                              return (
                                <>
                                  <div className="relative pl-5">
                                    <div
                                      aria-hidden
                                      className="absolute left-1.5 top-2 bottom-2 w-px bg-slate-200 dark:bg-slate-800"
                                    />
                                    <ol className="space-y-2.5 m-0 p-0 list-none">
                                      {visibleReports.map((ev) => (
                                        <li
                                          key={ev.id}
                                          className="relative m-0 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5"
                                        >
                                          <span
                                            aria-hidden
                                            className={`absolute -left-[17px] top-4 h-2 w-2 rounded-full ring-4 ring-slate-50 dark:ring-slate-950 ${
                                              ev.firstParty ? 'bg-emerald-500' : 'bg-primary-500'
                                            }`}
                                          />
                                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                            <div className="flex items-center gap-1.5">
                                              {ev.firstParty && (
                                                <span className="rounded bg-emerald-50 dark:bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                                  一手
                                                </span>
                                              )}
                                              <span className="font-medium text-slate-600 dark:text-slate-300">
                                                {ev.sourceName || 'AIHOT 信源'}
                                              </span>
                                            </div>
                                            <span>{formatRelativeTime(ev.publishedAt)}</span>
                                          </div>
                                          {ev.originalUrl || ev.aihotUrl ? (
                                            <a
                                              href={ev.originalUrl || ev.aihotUrl}
                                              target="_blank"
                                              rel="noreferrer noopener"
                                              className="mt-1 inline-flex items-start gap-1 text-sm font-medium text-slate-900 dark:text-white hover:text-primary-600 dark:hover:text-primary-400 leading-snug break-words"
                                            >
                                              <span>{ev.title}</span>
                                              <ExternalLink className="w-3 h-3 mt-1 shrink-0 opacity-60" />
                                            </a>
                                          ) : (
                                            <div className="mt-1 text-sm font-medium text-slate-900 dark:text-white leading-snug break-words">
                                              {ev.title}
                                            </div>
                                          )}
                                          {ev.summary && (
                                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                                              {ev.summary}
                                            </p>
                                          )}
                                        </li>
                                      ))}
                                    </ol>
                                  </div>
                                  {story.timeline.length > 10 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setShowAllReportsByStory((prev) => ({
                                          ...prev,
                                          [story.id]: !prev[story.id],
                                        }))
                                      }
                                      className="mt-3 w-full rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors tabular-nums"
                                    >
                                      {showAll
                                        ? '收起部分报道'
                                        : `展开其余 ${hiddenReports} 条报道（共 ${story.timeline.length} 条）`}
                                    </button>
                                  )}
                                </>
                              );
                            })() : (
                              <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-500 dark:text-slate-400">
                                该热点暂未展开多源子报道时间线，可点击上方「代表原文」或「AIHOT 事件页」查看完整进展。
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 3: TOPICS TRACKER                                            */}
        {/* ================================================================ */}
        {activeTab === 'topics' && (
          <div className="space-y-6">
            {topicsLoading && <ListSkeleton rows={4} />}

            {!topicsLoading && (topicsUnavailable || topics.length === 0) && (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-16 px-4 text-center">
                <Compass className="w-8 h-8 text-slate-400 mx-auto mb-3" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  公司与技术主题索引尚未生成
                </h2>
                <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
                  待定时任务生成 <code className="font-mono text-xs">/data/ai-topics.json</code> 后自动呈现公司与技术方向聚合视图。
                </p>
              </div>
            )}

            {!topicsLoading && !topicsUnavailable && topics.length > 0 && activeTopic && (
              <div className="space-y-4">
                {/* Back-to-Topics Breadcrumb */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm min-w-0">
                    <button
                      type="button"
                      onClick={() => setSelectedTopicId(null)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors shrink-0"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      全部主题
                    </button>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-bold text-slate-900 dark:text-white truncate">
                      {activeTopic.name}
                    </span>
                    <span className="rounded-md bg-primary-50 dark:bg-primary-500/15 px-2 py-0.5 text-xs font-semibold text-primary-700 dark:text-primary-300 tabular-nums shrink-0">
                      {activeTopic.count} 条匹配
                    </span>
                  </div>
                  {activeTopic.latestAt && (
                    <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                      最新 {formatRelativeTime(activeTopic.latestAt)}
                    </span>
                  )}
                </div>

                {activeTopic.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-14 text-center text-sm text-slate-500 dark:text-slate-400">
                    最近窗口内暂无与 {activeTopic.name} 直接相关的动态。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                    {activeTopic.items.map((item) => (
                      <FeedItemCard
                        key={`${activeTopic.id}-${item.id}`}
                        item={item}
                        isRead={readSet.has(item.id)}
                        isStarred={Boolean(starredMap[item.id])}
                        onMarkRead={markRead}
                        onToggleStar={toggleStar}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {!topicsLoading && !topicsUnavailable && topics.length > 0 && !activeTopic && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    共追踪 <strong className="text-slate-900 dark:text-white">{topics.length}</strong>{' '}
                    个核心主题（点击卡片进入专题动态流）
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      value={topicSearch}
                      onChange={(e) => setTopicSearch(e.target.value)}
                      placeholder="快速查找公司或技术方向..."
                      className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 pl-8 pr-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-primary-500"
                    />
                  </div>
                </div>

                {/* Group 1: Companies & Models */}
                <section className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-primary-500" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      公司与模型
                    </h2>
                    <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                      ({companyTopics.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {companyTopics.map((topic) => (
                      <button
                        key={topic.id}
                        type="button"
                        onClick={() => setSelectedTopicId(topic.id)}
                        className="cv-auto-compact group min-w-0 text-left rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-primary-400/80 dark:hover:border-primary-500/60 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                            {topic.name}
                          </span>
                          <span
                            className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                              topic.count > 0
                                ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                                : 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                            }`}
                          >
                            {topic.count} 条
                          </span>
                        </div>
                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 line-clamp-2 min-h-[2rem] leading-relaxed">
                          {topic.items[0]?.title || '当前窗口暂无最新匹配动态'}
                        </p>
                        <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                          <span>{topic.latestAt ? formatRelativeTime(topic.latestAt) : '静默'}</span>
                          <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover:translate-x-0.5 transition-transform" />
                        </div>
                      </button>
                    ))}
                  </div>
                </section>

                {/* Group 2: Technology Directions */}
                <section className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-primary-500" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      技术方向
                    </h2>
                    <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                      ({techTopics.length})
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {techTopics.map((topic) => (
                      <button
                        key={topic.id}
                        type="button"
                        onClick={() => setSelectedTopicId(topic.id)}
                        className="cv-auto-compact group min-w-0 text-left rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-primary-400/80 dark:hover:border-primary-500/60 transition-colors"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-sm text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
                            {topic.name}
                          </span>
                          <span
                            className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                              topic.count > 0
                                ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                                : 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
                            }`}
                          >
                            {topic.count} 条
                          </span>
                        </div>
                        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 line-clamp-2 min-h-[2rem] leading-relaxed">
                          {topic.items[0]?.title || '当前窗口暂无最新匹配动态'}
                        </p>
                        <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                          <span>{topic.latestAt ? formatRelativeTime(topic.latestAt) : '静默'}</span>
                          <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover:translate-x-0.5 transition-transform" />
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              </>
            )}
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 4: DIGEST (AI DAILY / WEEKLY & MONTHLY)                      */}
        {/* ================================================================ */}
        {activeTab === 'digest' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
                <button
                  type="button"
                  onClick={() => setDigestKind('daily')}
                  className={`rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                    digestKind === 'daily'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  AI 日报
                </button>
                <button
                  type="button"
                  onClick={() => setDigestKind('weekly')}
                  className={`rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                    digestKind === 'weekly'
                      ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  AI 周报 / 月报
                </button>
              </div>
            </div>

            <div key={digestKind} className="tab-enter">
              <Suspense fallback={<ListSkeleton rows={3} />}>
                {digestKind === 'daily' ? <LazyAiDaily embedded /> : <LazyAiWeekly embedded />}
              </Suspense>
            </div>
          </div>
        )}

        {/* ================================================================ */}
        {/* TAB 5: LEADERBOARD                                               */}
        {/* ================================================================ */}
        {activeTab === 'leaderboard' && (
          <Suspense fallback={<ListSkeleton rows={4} />}>
            <LazyLeaderboard embedded />
          </Suspense>
        )}

        {/* ================================================================ */}
        {/* TAB 6: RESETS                                                    */}
        {/* ================================================================ */}
        {activeTab === 'resets' && (
          <Suspense fallback={<ListSkeleton rows={3} />}>
            <LazyAiResets embedded />
          </Suspense>
        )}
        </div>
      </main>
    </div>
  );
};

export default AiHotHub;
