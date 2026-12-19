/**
 * 内容发现与多维阅读深度 / 阅读状态筛选引擎（Wave 14）
 *
 * 设计约束：
 * - 零后端改动、零外部依赖、纯 TypeScript，兼容 SSR / 隐私模式 / Vitest jsdom；
 * - 只读联动 localStorage 中的 learningProgress.ts、studyCalendar.ts 与 readingPosition.ts，绝不修改既有 schema；
 * - 复用 citations.ts 规范元数据与 GB/T 7714 / Markdown 引用格式。
 */

import {
  DEFAULT_SITE_ORIGIN,
  formatGbt7714,
  formatMarkdownFootnote,
  normalizeCitationMeta,
} from './citations';
import {
  LEARNING_PROGRESS_EVENT,
  makeLessonProgressKey,
  readCompletedLessonKeys,
} from './learningProgress';
import {
  makeReadingDocKey,
  readAllReadingPositions,
} from './readingPosition';
import {
  ROADMAP_PROGRESS_EVENT,
  readRoadmapExtraKeys,
} from './studyCalendar';

export type ReadingDepthFilter = 'all' | 'quick' | 'deep' | 'monograph';
export type ReadingDepthBucket = Exclude<ReadingDepthFilter, 'all'>;
export type ReadStateFilter = 'all' | 'unread' | 'mastered';
export type DiscoveryItemKind = 'article' | 'hotspot';
export type QuickCitationStyle = 'gbt7714' | 'markdown';

export interface ReadingDepthOption {
  value: ReadingDepthFilter;
  label: string;
  shortLabel: string;
  description: string;
}

export interface ReadStateOption {
  value: ReadStateFilter;
  label: string;
  shortLabel: string;
}

export const READING_DEPTH_OPTIONS: ReadonlyArray<ReadingDepthOption> = [
  { value: 'all', label: '全部时长', shortLabel: '全部', description: '显示全部阅读深度' },
  { value: 'quick', label: '⚡ ≤6分钟速读', shortLabel: '⚡≤6m', description: '预计阅读时长不超过 6 分钟' },
  { value: 'deep', label: '🔬 7–15分钟精读', shortLabel: '🔬7-15m', description: '预计阅读时长 7 至 15 分钟' },
  { value: 'monograph', label: '🏛️ 15分钟+硬核长文', shortLabel: '🏛️15m+', description: '预计阅读时长超过 15 分钟' },
];

export const READ_STATE_OPTIONS: ReadonlyArray<ReadStateOption> = [
  { value: 'all', label: '全部', shortLabel: '全部' },
  { value: 'unread', label: '🆕 未读', shortLabel: '未读' },
  { value: 'mastered', label: '✅ 已读/已通关', shortLabel: '已读' },
];

export interface DiscoveryReadableItem {
  id: number | string;
  title?: string | null;
  slug?: string | null;
  summary?: string | null;
  read_time_minutes?: number | null;
  reading_time?: number | null;
  reading_time_minutes?: number | null;
  read_time?: number | null;
  estimated_minutes?: number | null;
  word_count?: number | null;
  char_count?: number | null;
  content_length?: number | null;
  content_md?: string | null;
  analysis_md?: string | null;
  key_points?: unknown;
  key_points_json?: unknown;
  tags?: Array<string | { name?: string | null }> | null;
  source_count?: number | null;
  heat_score?: number | null;
  review_score?: number | null;
  difficulty_level?: string | null;
  series_key?: string | null;
  lesson_order?: number | null;
  primary_category?: string | null;
  category?: string | null;
  published_at?: string | null;
  topic_date?: string | null;
  author?: { display_name?: string | null; username?: string | null } | string | null;
  authors?: string[] | null;
  source_domains?: string[] | null;
  sources?: Array<{
    source_url?: string | null;
    url?: string | null;
    source_name?: string | null;
    original_title?: string | null;
  } | string> | null;
}

export interface DiscoveryProgressSnapshot {
  completedLessons: Set<string>;
  completedRoadmapNodes: Set<string>;
  readingPositions: Map<string, number>;
}

export interface DiscoveryItemReadStatus {
  isRead: boolean;
  isMastered: boolean;
  readingPercent: number | null;
  source: 'curriculum' | 'roadmap' | 'reading-position' | null;
}

export interface DiscoveryUrlFilters {
  depth: ReadingDepthFilter;
  readState: ReadStateFilter;
}

const CHARS_PER_MINUTE = 420;

function pickPositiveNumber(...candidates: Array<number | null | undefined>): number | null {
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      return val;
    }
  }
  return null;
}

function stripMarkdownToPlainLength(raw: string): number {
  const cleaned = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, '');
  return cleaned.length;
}

function measureKeyPointsSignal(keyPoints: unknown): { count: number; chars: number } {
  if (!keyPoints) return { count: 0, chars: 0 };

  if (typeof keyPoints === 'string') {
    const trimmed = keyPoints.trim();
    if (!trimmed) return { count: 0, chars: 0 };
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') {
        return measureKeyPointsSignal(parsed);
      }
    } catch {
      // treat as plain text
    }
    return { count: 1, chars: trimmed.replace(/\s+/g, '').length };
  }

  if (Array.isArray(keyPoints)) {
    let count = 0;
    let chars = 0;
    for (const entry of keyPoints) {
      if (typeof entry === 'string' && entry.trim()) {
        count += 1;
        chars += entry.replace(/\s+/g, '').length;
      } else if (entry && typeof entry === 'object') {
        const values = Object.values(entry as Record<string, unknown>)
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
        if (values.length > 0) {
          count += 1;
          chars += values.join('').replace(/\s+/g, '').length;
        }
      }
    }
    return { count, chars };
  }

  if (typeof keyPoints === 'object') {
    let count = 0;
    let chars = 0;
    for (const val of Object.values(keyPoints as Record<string, unknown>)) {
      const sub = measureKeyPointsSignal(val);
      count += sub.count;
      chars += sub.chars;
    }
    return { count, chars };
  }

  return { count: 0, chars: 0 };
}

/**
 * 稳健推导列表条目的预计阅读分钟数：
 * 1. 优先采用显式时长字段（read_time_minutes / reading_time / reading_time_minutes / read_time / estimated_minutes）；
 * 2. 其次采用显式字数/长度字段（word_count / char_count / content_length，按 420 字/分钟折算）；
 * 3. 再次由正文（content_md / analysis_md）去噪估算；
 * 4. 列表接口无正文字段时，由 summary + key_points + 多源/专栏/难度/审稿深度信号稳健推导。
 */
export function estimateDiscoveryReadMinutes(
  item: DiscoveryReadableItem,
  kind: DiscoveryItemKind = 'hotspot',
): number {
  const explicitMinutes = pickPositiveNumber(
    item.read_time_minutes,
    item.reading_time,
    item.reading_time_minutes,
    item.read_time,
    item.estimated_minutes,
  );
  if (explicitMinutes !== null) {
    return Math.max(1, Math.round(explicitMinutes));
  }

  const explicitLength = pickPositiveNumber(item.word_count, item.char_count, item.content_length);
  if (explicitLength !== null) {
    return Math.max(1, Math.ceil(explicitLength / CHARS_PER_MINUTE));
  }

  const rawBody = (item.content_md || item.analysis_md || '').trim();
  if (rawBody.length > 0) {
    const plainLen = stripMarkdownToPlainLength(rawBody);
    return Math.max(1, Math.ceil(plainLen / CHARS_PER_MINUTE));
  }

  const summaryChars = (item.summary || '').replace(/\s+/g, '').length;
  const kp = measureKeyPointsSignal(item.key_points ?? item.key_points_json);
  const tagCount = Array.isArray(item.tags) ? Math.min(item.tags.length, 6) : 0;

  if (kind === 'article') {
    const base = 3;
    const summaryAdd = summaryChars / 55;
    const kpAdd = kp.count * 1.1 + kp.chars / 120;
    const tagAdd = tagCount * 0.35;
    return Math.max(2, Math.min(25, Math.round(base + summaryAdd + kpAdd + tagAdd)));
  }

  // hotspot 列表元数据综合深度估算
  const sourceCount = Math.max(0, Math.min(8, Number(item.source_count || 0)));
  const isLesson = item.lesson_order != null && Number(item.lesson_order) > 0;
  const diffKey = (item.difficulty_level || '').toLowerCase();
  const diffAdd = diffKey === 'advanced' ? 3 : diffKey === 'intermediate' ? 1 : 0;
  const reviewScore = Number(item.review_score || 0);
  const reviewAdd = reviewScore >= 92 ? 2 : reviewScore >= 88 ? 1 : 0;

  const estimated =
    2 +
    summaryChars / 55 +
    kp.count * 1.2 +
    kp.chars / 110 +
    sourceCount * 0.8 +
    (isLesson ? 3 : 0) +
    diffAdd +
    reviewAdd +
    tagCount * 0.35;

  return Math.max(3, Math.min(25, Math.round(estimated)));
}

/**
 * 将阅读分钟数映射到三档阅读深度：
 * - `<= 6`  -> `quick`（⚡ ≤6分钟速读）
 * - `7..15` -> `deep`（🔬 7–15分钟精读）
 * - `> 15`  -> `monograph`（🏛️ 15分钟+硬核长文）
 */
export function classifyReadingDepth(minutes: number): ReadingDepthBucket {
  const safe = Number.isFinite(minutes) ? Math.max(1, Math.round(minutes)) : 5;
  if (safe <= 6) return 'quick';
  if (safe <= 15) return 'deep';
  return 'monograph';
}

export function matchesReadingDepth(minutes: number, filter: ReadingDepthFilter): boolean {
  if (filter === 'all') return true;
  return classifyReadingDepth(minutes) === filter;
}

export function formatDepthBadgeLabel(minutes: number): string {
  const safe = Number.isFinite(minutes) ? Math.max(1, Math.round(minutes)) : 5;
  const bucket = classifyReadingDepth(safe);
  if (bucket === 'quick') return `⚡ ${safe} 分钟`;
  if (bucket === 'monograph') return `🏛️ ${safe} 分钟`;
  return `🔬 ${safe} 分钟`;
}

/**
 * 只读聚合本地学习通关与阅读进度快照（绝不写回或修改任何 localStorage schema）。
 */
export function readDiscoveryProgressSnapshot(): DiscoveryProgressSnapshot {
  const completedLessons = new Set<string>(readCompletedLessonKeys());
  const completedRoadmapNodes = new Set<string>(readRoadmapExtraKeys());
  const readingPositions = new Map<string, number>();

  for (const entry of readAllReadingPositions()) {
    if (entry.key && Number.isFinite(entry.percent)) {
      readingPositions.set(entry.key, entry.percent);
    }
  }

  return {
    completedLessons,
    completedRoadmapNodes,
    readingPositions,
  };
}

/**
 * 计算单条文章/热点的阅读/通关状态（联动 56 讲专栏打卡、路线图通关与阅读续读进度）。
 */
export function getDiscoveryItemReadStatus(
  item: Pick<DiscoveryReadableItem, 'id' | 'series_key' | 'lesson_order'>,
  kind: DiscoveryItemKind,
  snapshot?: DiscoveryProgressSnapshot,
): DiscoveryItemReadStatus {
  const snap = snapshot ?? readDiscoveryProgressSnapshot();
  const docKey = makeReadingDocKey(kind, item.id);
  const readingPercent = snap.readingPositions.has(docKey)
    ? (snap.readingPositions.get(docKey) ?? null)
    : null;

  if (kind === 'hotspot' && item.series_key && item.lesson_order != null && item.lesson_order > 0) {
    const lessonKey = makeLessonProgressKey(item.series_key, item.lesson_order);
    if (snap.completedLessons.has(lessonKey)) {
      return {
        isRead: true,
        isMastered: true,
        readingPercent,
        source: 'curriculum',
      };
    }
  }

  if (snap.completedRoadmapNodes.has(docKey)) {
    return {
      isRead: true,
      isMastered: true,
      readingPercent,
      source: 'roadmap',
    };
  }

  if (readingPercent !== null) {
    return {
      isRead: true,
      isMastered: false,
      readingPercent,
      source: 'reading-position',
    };
  }

  return {
    isRead: false,
    isMastered: false,
    readingPercent: null,
    source: null,
  };
}

export function matchesReadState(
  status: DiscoveryItemReadStatus,
  filter: ReadStateFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'unread') return !status.isRead;
  return status.isRead;
}

export function filterDiscoveryItems<T extends DiscoveryReadableItem>(
  items: ReadonlyArray<T>,
  options: {
    kind: DiscoveryItemKind;
    depth: ReadingDepthFilter;
    readState: ReadStateFilter;
    snapshot?: DiscoveryProgressSnapshot;
  },
): T[] {
  const { kind, depth, readState, snapshot } = options;
  if (depth === 'all' && readState === 'all') {
    return items.slice();
  }
  const snap = snapshot ?? readDiscoveryProgressSnapshot();
  return items.filter((item) => {
    if (depth !== 'all') {
      const minutes = estimateDiscoveryReadMinutes(item, kind);
      if (!matchesReadingDepth(minutes, depth)) return false;
    }
    if (readState !== 'all') {
      const status = getDiscoveryItemReadStatus(item, kind, snap);
      if (!matchesReadState(status, readState)) return false;
    }
    return true;
  });
}

// ============================================================================
// URL 查询参数双向同步与可分享视图链接
// ============================================================================

export function parseReadingDepthParam(value: string | null | undefined): ReadingDepthFilter {
  const clean = (value || '').trim().toLowerCase();
  if (clean === 'quick' || clean === 'deep' || clean === 'monograph') {
    return clean;
  }
  return 'all';
}

export function parseReadStateParam(value: string | null | undefined): ReadStateFilter {
  const clean = (value || '').trim().toLowerCase();
  if (clean === 'unread') return 'unread';
  if (clean === 'mastered' || clean === 'read' || clean === 'done') return 'mastered';
  return 'all';
}

export function readDiscoveryFiltersFromSearchParams(params: URLSearchParams): DiscoveryUrlFilters {
  return {
    depth: parseReadingDepthParam(params.get('depth')),
    readState: parseReadStateParam(params.get('readState') ?? params.get('read_state')),
  };
}

export function applyDiscoveryFiltersToSearchParams(
  current: URLSearchParams,
  patch: Partial<{ depth: ReadingDepthFilter | null; readState: ReadStateFilter | null }>,
): URLSearchParams {
  const next = new URLSearchParams(current);

  if (Object.prototype.hasOwnProperty.call(patch, 'depth')) {
    const val = patch.depth ? parseReadingDepthParam(patch.depth) : 'all';
    if (val === 'all') {
      next.delete('depth');
    } else {
      next.set('depth', val);
    }
  }

  if (Object.prototype.hasOwnProperty.call(patch, 'readState')) {
    next.delete('read_state');
    const val = patch.readState ? parseReadStateParam(patch.readState) : 'all';
    if (val === 'all') {
      next.delete('readState');
    } else {
      next.set('readState', val);
    }
  }

  return next;
}

export function buildShareableFilterUrl(
  pathname: string,
  searchParams: URLSearchParams,
  origin?: string,
): string {
  const resolvedOrigin =
    (origin && origin.trim().replace(/\/+$/, '')) ||
    (typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
      ? window.location.origin.replace(/\/+$/, '')
      : DEFAULT_SITE_ORIGIN);
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const query = searchParams.toString();
  return query ? `${resolvedOrigin}${cleanPath}?${query}` : `${resolvedOrigin}${cleanPath}`;
}

// ============================================================================
// 列表卡片一键学术引用文本构造器（GB/T 7714-2015 / Markdown 单行引用）
// ============================================================================

function resolveAuthorName(item: DiscoveryReadableItem): string | undefined {
  if (typeof item.author === 'string' && item.author.trim()) {
    return item.author.trim();
  }
  if (item.author && typeof item.author === 'object') {
    const name = item.author.display_name || item.author.username;
    if (name && name.trim()) return name.trim();
  }
  return undefined;
}

export function buildQuickCitationText(
  item: DiscoveryReadableItem,
  kind: DiscoveryItemKind,
  options?: {
    style?: QuickCitationStyle;
    accessedAt?: string;
    origin?: string;
  },
): string {
  const style: QuickCitationStyle = options?.style ?? 'gbt7714';
  const cleanOrigin = (options?.origin || '').trim().replace(/\/+$/, '');
  const canonicalPath =
    kind === 'hotspot'
      ? `/hotspots/${encodeURIComponent(String(item.id))}`
      : `/articles/${encodeURIComponent(String(item.id))}`;
  const explicitUrl = cleanOrigin ? `${cleanOrigin}${canonicalPath}` : undefined;

  const meta = normalizeCitationMeta({
    id: item.id,
    title: (item.title || 'Untitled').trim(),
    type: kind,
    author: resolveAuthorName(item),
    authors: item.authors ?? undefined,
    publishedAt: item.published_at || item.topic_date || undefined,
    category: item.primary_category || item.category || undefined,
    summary: item.summary || undefined,
    sources: item.sources ?? undefined,
    url: explicitUrl,
    accessedAt: options?.accessedAt,
  });

  const raw = style === 'markdown' ? formatMarkdownFootnote(meta) : formatGbt7714(meta);
  return raw.replace(/\s*\r?\n\s*/g, ' ').trim();
}

/**
 * 剪贴板写入工具（Clipboard API + execCommand 降级，零原生 alert）。
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 降级到 textarea 复制
  }

  try {
    if (typeof document === 'undefined' || !document.body) return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export { LEARNING_PROGRESS_EVENT, ROADMAP_PROGRESS_EVENT };
