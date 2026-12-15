/**
 * AI 会话时间分组与筛选工具（参考 DeepSeek 官网：今天 / 近 7 天 / 近一个月 / 近一年 / 更早）
 * 与后端 _classify_session_time_bucket / _classify_chat_time_bucket 按本地自然日严格对齐。
 */

export type SessionTimeBucket = 'today' | 'last_7_days' | 'last_30_days' | 'last_year' | 'older';
export type SessionTimeFilter = 'all' | SessionTimeBucket;
export type SessionBatchDeleteBucket = SessionTimeBucket | 'empty_or_untitled' | 'all';

export interface SessionBucketMeta {
  key: SessionTimeBucket;
  label: string;
  shortLabel: string;
}

export const SESSION_TIME_BUCKETS: SessionBucketMeta[] = [
  { key: 'today', label: '今天', shortLabel: '今天' },
  { key: 'last_7_days', label: '近 7 天', shortLabel: '近7天' },
  { key: 'last_30_days', label: '近一个月', shortLabel: '近1月' },
  { key: 'last_year', label: '近一年', shortLabel: '近1年' },
  { key: 'older', label: '更早', shortLabel: '更早' },
];

export const SESSION_FILTER_OPTIONS: Array<{ key: SessionTimeFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'today', label: '今天' },
  { key: 'last_7_days', label: '近7天' },
  { key: 'last_30_days', label: '近1月' },
  { key: 'last_year', label: '近1年' },
];

export const SESSION_BUCKET_LABELS: Record<SessionBatchDeleteBucket, string> = {
  today: '今天',
  last_7_days: '近 7 天',
  last_30_days: '近一个月',
  last_year: '近一年',
  older: '更早',
  empty_or_untitled: '无用/空会话',
  all: '全部会话',
};

/** 获取当前浏览器相对 UTC 的分钟偏移（如东八区返回 +480） */
export function getLocalTzOffsetMinutes(): number {
  return -new Date().getTimezoneOffset();
}

/** 兼容后端返回无时区后缀的 UTC ISO 字符串，统一按 UTC 解析 */
export function parseSessionDate(iso?: string | null): Date | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  if (!trimmed) return null;
  const hasTz = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed);
  const normalized = hasTz ? trimmed : `${trimmed.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date(trimmed);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }
  return d;
}

/** 将会话时间映射到 today / last_7_days / last_30_days / last_year / older */
export function classifySessionTimeBucket(iso?: string | null, now = new Date()): SessionTimeBucket {
  const dt = parseSessionDate(iso);
  if (!dt) return 'older';
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfItemDay = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfItemDay) / 86_400_000);
  if (diffDays <= 0) return 'today';
  if (diffDays <= 7) return 'last_7_days';
  if (diffDays <= 30) return 'last_30_days';
  if (diffDays <= 365) return 'last_year';
  return 'older';
}

export interface SessionBucketGroup<T> {
  key: SessionTimeBucket;
  label: string;
  items: T[];
}

export function groupSessionsByTime<T extends { created_at?: string | null; updated_at?: string | null }>(
  items: T[],
  filter: SessionTimeFilter = 'all'
): SessionBucketGroup<T>[] {
  const now = new Date();
  const map: Record<SessionTimeBucket, T[]> = {
    today: [],
    last_7_days: [],
    last_30_days: [],
    last_year: [],
    older: [],
  };

  for (const item of items) {
    const bucket = classifySessionTimeBucket(item.updated_at || item.created_at, now);
    if (filter !== 'all' && bucket !== filter) continue;
    map[bucket].push(item);
  }

  return SESSION_TIME_BUCKETS
    .map((meta) => ({
      key: meta.key,
      label: meta.label,
      items: map[meta.key],
    }))
    .filter((group) => group.items.length > 0);
}
