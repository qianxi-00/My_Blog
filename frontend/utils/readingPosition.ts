/**
 * 长文阅读位置自动记忆与优雅续读（Resume Reading）工具（Wave 10）
 *
 * - 进度落在 10% ~ 92% 区间时写入 `localStorage['devlog:reading-pos:v1']`（环形 LRU，最多保留 60 篇）；
 * - 读至 > 93% 自动清除该篇记录，避免重复打扰；
 * - 再次打开未读完长文时，可优雅弹出非打扰续读提示胶囊并在 6 秒后自动淡出。
 */

export const READING_POS_STORAGE_KEY = 'devlog:reading-pos:v1';
export const READING_POS_MAX_ITEMS = 60;
export const READING_POS_MIN_PERCENT = 10;
export const READING_POS_MAX_PERCENT = 92;
export const READING_POS_CLEAR_PERCENT = 93;
export const RESUME_BANNER_AUTO_DISMISS_MS = 6000;

export type ReadingDocKind = 'article' | 'hotspot';

export interface ReadingPositionEntry {
  key: string;
  percent: number;
  scrollY: number;
  headingId?: string;
  title?: string;
  updatedAt: number;
}

export type SaveReadingPositionResult = 'saved' | 'cleared' | 'ignored';

export function makeReadingDocKey(kind: ReadingDocKind, id: number | string): string {
  return `${kind}:${String(id).trim()}`;
}

function writeAllReadingPositions(entries: ReadingPositionEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const trimmed = entries.slice(0, READING_POS_MAX_ITEMS);
    if (trimmed.length === 0) {
      window.localStorage.removeItem(READING_POS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(READING_POS_STORAGE_KEY, JSON.stringify(trimmed));
    }
  } catch {
    // 隐私模式或存储配额耗尽时静默降级
  }
}

export function readAllReadingPositions(): ReadingPositionEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(READING_POS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: ReadingPositionEntry[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const key = typeof item.key === 'string' ? item.key.trim() : '';
      const percent = typeof item.percent === 'number' && Number.isFinite(item.percent)
        ? Math.round(item.percent)
        : NaN;
      const scrollY = typeof item.scrollY === 'number' && Number.isFinite(item.scrollY)
        ? Math.max(0, Math.round(item.scrollY))
        : 0;
      const updatedAt = typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt)
        ? item.updatedAt
        : 0;
      if (
        !key ||
        seen.has(key) ||
        Number.isNaN(percent) ||
        percent < READING_POS_MIN_PERCENT ||
        percent > READING_POS_MAX_PERCENT
      ) {
        continue;
      }
      seen.add(key);
      valid.push({
        key,
        percent,
        scrollY,
        headingId: typeof item.headingId === 'string' && item.headingId ? item.headingId : undefined,
        title: typeof item.title === 'string' && item.title ? item.title : undefined,
        updatedAt,
      });
      if (valid.length >= READING_POS_MAX_ITEMS) break;
    }
    return valid;
  } catch {
    return [];
  }
}

export function getReadingPosition(docKey: string): ReadingPositionEntry | null {
  const cleanKey = (docKey || '').trim();
  if (!cleanKey) return null;
  const entries = readAllReadingPositions();
  return entries.find((item) => item.key === cleanKey) ?? null;
}

export function clearReadingPosition(docKey: string): void {
  const cleanKey = (docKey || '').trim();
  if (!cleanKey) return;
  const entries = readAllReadingPositions();
  const next = entries.filter((item) => item.key !== cleanKey);
  if (next.length !== entries.length) {
    writeAllReadingPositions(next);
  }
}

/**
 * 根据阅读百分比更新环形 LRU：
 * - `percent > 93`：自动清除该篇记录，返回 `'cleared'`；
 * - `10 <= percent <= 92`：写入/刷新到 LRU 头部并保留最多 60 篇，返回 `'saved'`；
 * - 其余区间（`< 10` 或 `(92, 93]`）：忽略不写入，返回 `'ignored'`。
 */
export function saveReadingPosition(
  docKey: string,
  percent: number,
  meta?: { scrollY?: number; headingId?: string; title?: string; now?: number },
): SaveReadingPositionResult {
  const cleanKey = (docKey || '').trim();
  if (!cleanKey || !Number.isFinite(percent)) return 'ignored';

  if (percent > READING_POS_CLEAR_PERCENT) {
    clearReadingPosition(cleanKey);
    return 'cleared';
  }

  if (percent < READING_POS_MIN_PERCENT || percent > READING_POS_MAX_PERCENT) {
    return 'ignored';
  }

  const roundedPct = Math.min(
    READING_POS_MAX_PERCENT,
    Math.max(READING_POS_MIN_PERCENT, Math.round(percent)),
  );
  const existing = readAllReadingPositions().filter((item) => item.key !== cleanKey);
  const nextEntry: ReadingPositionEntry = {
    key: cleanKey,
    percent: roundedPct,
    scrollY: Math.max(0, Math.round(meta?.scrollY ?? 0)),
    headingId: meta?.headingId || undefined,
    title: meta?.title || undefined,
    updatedAt: meta?.now ?? Date.now(),
  };

  writeAllReadingPositions([nextEntry, ...existing].slice(0, READING_POS_MAX_ITEMS));
  return 'saved';
}

/** 计算文档当前垂直滚动进度百分比（0 ~ 100）。 */
export function computeDocumentScrollPercent(
  scrollY: number,
  scrollHeight: number,
  viewportHeight: number,
): number {
  const scrollable = scrollHeight - viewportHeight;
  if (!Number.isFinite(scrollable) || scrollable <= 0) return 0;
  const ratio = Math.max(0, scrollY) / scrollable;
  return Math.min(100, Math.max(0, ratio * 100));
}

/** 将保存的阅读百分比反算为当前文档布局下的目标 `scrollY`。 */
export function computeScrollYForPercent(
  percent: number,
  scrollHeight: number,
  viewportHeight: number,
  fallbackScrollY = 0,
): number {
  const scrollable = scrollHeight - viewportHeight;
  if (!Number.isFinite(scrollable) || scrollable <= 0) {
    return Math.max(0, Math.round(fallbackScrollY));
  }
  const clamped = Math.min(100, Math.max(0, percent));
  return Math.max(0, Math.round((scrollable * clamped) / 100));
}

/** 判断页面是否达到长文门槛（避免极短页面无意义弹出续读）。 */
export function isEligibleLongRead(scrollHeight: number, viewportHeight: number): boolean {
  const scrollable = scrollHeight - viewportHeight;
  return Number.isFinite(scrollable) && scrollable >= Math.max(360, viewportHeight * 0.5);
}
