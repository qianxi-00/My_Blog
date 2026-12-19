/**
 * Cmd+K 命令面板的本地历史存储（最近浏览 + 最近搜索）
 * 零外部依赖，纯 localStorage 封装，隐私模式或配额溢出时静默降级。
 */

export type RecentVisitType = 'article' | 'hotspot' | 'prompt' | 'page';

export interface RecentVisitItem {
  path: string;
  title: string;
  type: RecentVisitType;
  category?: string;
  visitedAt: number;
}

export const RECENT_VISITS_KEY = 'devlog_cmd_recent_visits';
export const RECENT_SEARCHES_KEY = 'devlog_cmd_recent_searches';

const MAX_RECENT_VISITS = 6;
const MAX_RECENT_SEARCHES = 6;

export const readRecentVisits = (): RecentVisitItem[] => {
  try {
    const raw = localStorage.getItem(RECENT_VISITS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentVisitItem =>
          Boolean(item) &&
          typeof item.path === 'string' &&
          item.path.startsWith('/') &&
          typeof item.title === 'string' &&
          item.title.trim().length > 0,
      )
      .slice(0, MAX_RECENT_VISITS);
  } catch {
    return [];
  }
};

export const recordRecentVisit = (entry: Omit<RecentVisitItem, 'visitedAt'> & { visitedAt?: number }): RecentVisitItem[] => {
  const path = (entry.path || '').trim();
  const title = (entry.title || '').trim();
  if (!path.startsWith('/') || !title) return readRecentVisits();

  const nextItem: RecentVisitItem = {
    path,
    title: title.slice(0, 120),
    type: entry.type,
    category: entry.category ? entry.category.slice(0, 40) : undefined,
    visitedAt: entry.visitedAt ?? Date.now(),
  };

  const prev = readRecentVisits().filter((item) => item.path !== path);
  const next = [nextItem, ...prev].slice(0, MAX_RECENT_VISITS);
  try {
    localStorage.setItem(RECENT_VISITS_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota / privacy mode errors
  }
  return next;
};

export const clearRecentVisits = (): void => {
  try {
    localStorage.removeItem(RECENT_VISITS_KEY);
  } catch {
    // ignore
  }
};

export const readRecentSearches = (): string[] => {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
      .map((q) => q.trim())
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
};

export const recordRecentSearch = (query: string): string[] => {
  const trimmed = (query || '').trim();
  if (trimmed.length < 2) return readRecentSearches();
  const lower = trimmed.toLowerCase();
  const prev = readRecentSearches().filter((q) => q.toLowerCase() !== lower);
  const next = [trimmed.slice(0, 80), ...prev].slice(0, MAX_RECENT_SEARCHES);
  try {
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
};

export const clearRecentSearches = (): void => {
  try {
    localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // ignore
  }
};
