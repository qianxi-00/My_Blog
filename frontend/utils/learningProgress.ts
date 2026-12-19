/**
 * 56 讲 AI 系统教学专栏本地打卡与学习进度计算工具（localStorage 持久化）
 *
 * 设计约束：
 * - 零外部依赖，兼容 SSR / 隐私模式 / 损坏 JSON 自动自愈。
 * - 使用 `${seriesKey}:${lessonIndex}` 作为稳定幂等键，与后端 curriculum_tracks 对齐。
 */

export const LEARNING_PROGRESS_STORAGE_KEY = 'devlog:curriculum-progress:v1';
export const LEARNING_PROGRESS_EVENT = 'devlog-learning-progress-changed';

export interface TrackProgressSummary {
  seriesKey: string;
  completed: number;
  total: number;
  percent: number;
}

export interface OverallLearningProgress {
  completed: number;
  total: number;
  percent: number;
  completedTracks: number;
  totalTracks: number;
}

export function makeLessonProgressKey(seriesKey: string, lessonIndex: number): string {
  const cleanSeries = String(seriesKey || '').trim();
  const cleanOrder = Math.max(0, Math.floor(Number(lessonIndex) || 0));
  return `${cleanSeries}:${cleanOrder}`;
}

function isValidProgressKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const idx = value.lastIndexOf(':');
  if (idx <= 0 || idx >= value.length - 1) return false;
  const order = Number(value.slice(idx + 1));
  return Number.isInteger(order) && order > 0;
}

function safeWriteKeys(keys: string[]): string[] {
  const normalized = Array.from(new Set(keys.filter(isValidProgressKey))).sort();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LEARNING_PROGRESS_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(
        new CustomEvent(LEARNING_PROGRESS_EVENT, { detail: { keys: normalized } }),
      );
    }
  } catch {
    // 隐私模式或配额受限时静默降级，仅维持本次会话内存状态
  }
  return normalized;
}

export function readCompletedLessonKeys(): string[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(LEARNING_PROGRESS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.filter(isValidProgressKey))).sort();
  } catch {
    return [];
  }
}

export function isLessonCompleted(
  seriesKey: string,
  lessonIndex: number,
  completedKeys?: Iterable<string>,
): boolean {
  const key = makeLessonProgressKey(seriesKey, lessonIndex);
  if (completedKeys) {
    if (completedKeys instanceof Set) return completedKeys.has(key);
    for (const item of completedKeys) {
      if (item === key) return true;
    }
    return false;
  }
  return readCompletedLessonKeys().includes(key);
}

export function setLessonCompleted(
  seriesKey: string,
  lessonIndex: number,
  completed: boolean,
): string[] {
  const key = makeLessonProgressKey(seriesKey, lessonIndex);
  if (!isValidProgressKey(key)) return readCompletedLessonKeys();
  const next = new Set(readCompletedLessonKeys());
  if (completed) {
    next.add(key);
  } else {
    next.delete(key);
  }
  return safeWriteKeys(Array.from(next));
}

export function toggleLessonCompleted(seriesKey: string, lessonIndex: number): string[] {
  const key = makeLessonProgressKey(seriesKey, lessonIndex);
  if (!isValidProgressKey(key)) return readCompletedLessonKeys();
  const current = new Set(readCompletedLessonKeys());
  if (current.has(key)) {
    current.delete(key);
  } else {
    current.add(key);
  }
  return safeWriteKeys(Array.from(current));
}

export function clearLearningProgress(): string[] {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(LEARNING_PROGRESS_STORAGE_KEY);
      window.dispatchEvent(new CustomEvent(LEARNING_PROGRESS_EVENT, { detail: { keys: [] } }));
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

export function computeTrackProgress(
  seriesKey: string,
  totalLessons: number,
  completedKeys: Iterable<string>,
): TrackProgressSummary {
  const cleanSeries = String(seriesKey || '').trim();
  const total = Math.max(0, Math.floor(Number(totalLessons) || 0));
  if (!cleanSeries || total === 0) {
    return { seriesKey: cleanSeries, completed: 0, total, percent: 0 };
  }
  const prefix = `${cleanSeries}:`;
  const matchedOrders = new Set<number>();
  for (const key of completedKeys) {
    if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
    const order = Number(key.slice(prefix.length));
    if (Number.isInteger(order) && order >= 1 && order <= total) {
      matchedOrders.add(order);
    }
  }
  const completed = matchedOrders.size;
  const percent = Math.min(100, Math.round((completed / total) * 100));
  return { seriesKey: cleanSeries, completed, total, percent };
}

export function computeOverallLearningProgress(
  tracks: ReadonlyArray<{ series_key: string; total_lessons: number }>,
  completedKeys: Iterable<string>,
): OverallLearningProgress {
  const keySet = completedKeys instanceof Set ? completedKeys : new Set(completedKeys);
  let completed = 0;
  let total = 0;
  let completedTracks = 0;

  for (const track of tracks) {
    const summary = computeTrackProgress(track.series_key, track.total_lessons, keySet);
    completed += summary.completed;
    total += summary.total;
    if (summary.total > 0 && summary.completed >= summary.total) {
      completedTracks += 1;
    }
  }

  const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  return {
    completed,
    total,
    percent,
    completedTracks,
    totalTracks: tracks.length,
  };
}
