import React from 'react';
import { Activity, BarChart3, BookOpen, Compass, Flame, Radio } from 'lucide-react';

export type HubTab = 'feed' | 'hot' | 'topics' | 'digest' | 'leaderboard' | 'resets';

export const VALID_TABS: readonly HubTab[] = [
  'feed',
  'hot',
  'topics',
  'digest',
  'leaderboard',
  'resets',
] as const;

export const TAB_CONFIG: {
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

export const READ_STORAGE_KEY = 'aihot-read-ids';
export const MAX_READ_IDS = 500;
export const STAR_STORAGE_KEY = 'aihot-starred-items';
export const MAX_STARRED_ITEMS = 200;
export const FEED_PAGE_SIZE = 24;

export type FeedCategoryKey =
  | 'all'
  | 'firsthand'
  | 'model'
  | 'product'
  | 'industry'
  | 'paper'
  | 'tutorial'
  | 'opinion';

export const FEED_CATEGORIES: { key: FeedCategoryKey; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'firsthand', label: '一手' },
  { key: 'model', label: '模型' },
  { key: 'product', label: '产品' },
  { key: 'industry', label: '行业' },
  { key: 'paper', label: '论文' },
  { key: 'tutorial', label: '教程' },
  { key: 'opinion', label: '观点' },
];

export const CANONICAL_COMPANIES = [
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

export const CANONICAL_TECHNOLOGIES = [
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

export interface NormalizedFeedItem {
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

export interface NormalizedStoryEvent {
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

export interface NormalizedHotStory {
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

export interface NormalizedTopic {
  id: string;
  name: string;
  group: 'companies' | 'technologies';
  count: number;
  latestAt?: string;
  items: NormalizedFeedItem[];
}

export function asString(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

export function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && !Number.isNaN(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v))) return Number(v);
  return null;
}

export function normalizeCategory(raw?: string | null): {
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

export function normalizeFeedItem(raw: any, fallbackIdx: number): NormalizedFeedItem {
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

export function normalizeHotStory(raw: any, index: number): NormalizedHotStory {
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
    story?.articles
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
      raw?.signalCount ?? raw?.signal_count ?? story?.reportCount ?? story?.signalCount
    ),
    participantCount: asNumber(
      raw?.participantCount ?? raw?.participant_count ?? story?.participantCount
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

export function normalizeTopicsPayload(data: any): NormalizedTopic[] {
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

export function loadReadIds(): string[] {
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

export function persistReadIds(ids: string[]): void {
  try {
    const capped = ids.slice(-MAX_READ_IDS);
    window.localStorage.setItem(READ_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    /* ignore quota/private-mode errors */
  }
}

export function loadStarredMap(): Record<string, NormalizedFeedItem> {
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

export function persistStarredMap(map: Record<string, NormalizedFeedItem>): void {
  try {
    const entries = Object.entries(map).slice(-MAX_STARRED_ITEMS);
    window.localStorage.setItem(STAR_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* ignore quota/private-mode errors */
  }
}

export function formatRelativeTime(value?: string | null): string {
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

export function formatExactTime(value?: string | null): string {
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

export function scoreBadgeTone(score?: number | null): string {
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

export function buildAiSummaryQuestion(headlines: string[]): string {
  if (headlines.length > 0) {
    return `请提炼以下今日 AI 情报的核心脉络、主要技术趋势与工程落地启示：\n${headlines.map((h, i) => `${i + 1}. ${h}`).join('\n')}`;
  }
  return '请提炼今日 AI 领域的核心情报脉络、关键模型/架构动态与工程落地启示。';
}
