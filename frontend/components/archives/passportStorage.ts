/**
 * 个人极客知识护照（Geek Learning Passport）本地足迹聚合与跨设备 JSON 备份/迁移工具
 *
 * 严格安全与容错约束：
 * - 零外部依赖，兼容 SSR / 隐私模式 / 损坏 JSON 自愈。
 * - 导入时仅读写白名单内的 9 个学习足迹 localStorage 键，绝不触碰认证令牌或任意键。
 * - 默认 merge（无损合并）导入，保护当前设备已有进度与随文笔记不丢失。
 */

import {
  RECENT_SEARCHES_KEY,
  RECENT_VISITS_KEY,
  RecentVisitItem,
  readRecentSearches,
  readRecentVisits,
} from '../../utils/commandHistory';
import {
  LEARNING_PROGRESS_EVENT,
  LEARNING_PROGRESS_STORAGE_KEY,
  readCompletedLessonKeys,
} from '../../utils/learningProgress';
import {
  PROMPT_FORKS_STORAGE_KEY,
  PromptFork,
  readPromptForks,
} from '../../utils/promptTemplates';
import {
  READER_NOTES_STORAGE_KEY,
  READER_PREFS_STORAGE_KEY,
  ReaderNoteItem,
  ReaderPreferences,
  readReaderPrefs,
} from '../../utils/readerNotes';

export const PASSPORT_SCHEMA = 'devlog.geek_passport.v1';
export const AIHOT_STARRED_STORAGE_KEY = 'aihot-starred-items';
export const AIHOT_READ_IDS_STORAGE_KEY = 'aihot-read-ids';
export const PROMPT_FAVORITES_STORAGE_KEY = 'prompt_favorites';
export const TOTAL_CURRICULUM_LESSONS_DEFAULT = 56;

export interface StarredItemSnapshot {
  id?: string;
  title: string;
  url?: string;
  source?: string;
  summary?: string;
  published_at?: string;
  [key: string]: unknown;
}

export interface GeekPassportSummary {
  completedLessons: number;
  totalLessons: number;
  curriculumPercent: number;
  notedDocsCount: number;
  totalNotesCount: number;
  promptForksCount: number;
  promptFavoritesCount: number;
  starredItemsCount: number;
  readFeedCount: number;
  recentVisitsCount: number;
  recentVisits: RecentVisitItem[];
  geekScore: number;
  rankLabel: string;
}

export interface GeekPassportBackupPayload {
  schema: typeof PASSPORT_SCHEMA;
  version: 1;
  exported_at: string;
  summary: {
    completed_lessons: number;
    noted_docs: number;
    total_notes: number;
    prompt_forks: number;
    prompt_favorites: number;
    starred_items: number;
    recent_visits: number;
  };
  data: {
    curriculum_progress: string[];
    reader_notes: Record<string, ReaderNoteItem[]>;
    reader_prefs: ReaderPreferences;
    prompt_forks: PromptFork[];
    prompt_favorites: number[];
    aihot_starred: Record<string, StarredItemSnapshot>;
    aihot_read_ids: string[];
    recent_visits: RecentVisitItem[];
    recent_searches: string[];
  };
}

export interface PassportImportStats {
  lessons: number;
  notedDocs: number;
  notes: number;
  promptForks: number;
  promptFavorites: number;
  starredItems: number;
  recentVisits: number;
}

export interface PassportImportResult {
  ok: boolean;
  error?: string;
  stats?: PassportImportStats;
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore privacy mode
  }
  return null;
}

function isValidLessonKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const idx = value.lastIndexOf(':');
  if (idx <= 0 || idx >= value.length - 1) return false;
  const order = Number(value.slice(idx + 1));
  return Number.isInteger(order) && order > 0;
}

function isValidReaderNoteItem(val: unknown): val is ReaderNoteItem {
  if (!val || typeof val !== 'object') return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    (r.kind === 'note' || r.kind === 'quote') &&
    typeof r.content === 'string'
  );
}

function isValidPromptFork(val: unknown): val is PromptFork {
  if (!val || typeof val !== 'object') return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.length > 0 &&
    typeof r.sourcePromptId === 'number' &&
    typeof r.title === 'string' &&
    typeof r.content === 'string'
  );
}

function isValidRecentVisit(val: unknown): val is RecentVisitItem {
  if (!val || typeof val !== 'object') return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r.path === 'string' &&
    r.path.startsWith('/') &&
    !r.path.startsWith('//') &&
    typeof r.title === 'string' &&
    r.title.trim().length > 0
  );
}

export function readReaderNotesMap(): Record<string, ReaderNoteItem[]> {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(READER_NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, ReaderNoteItem[]> = {};
    for (const [docKey, val] of Object.entries(parsed as Record<string, unknown>)) {
      if (!Array.isArray(val)) continue;
      const valid = val.filter(isValidReaderNoteItem);
      if (valid.length > 0) out[docKey] = valid;
    }
    return out;
  } catch {
    return {};
  }
}

export function readStarredItemsMap(): Record<string, StarredItemSnapshot> {
  const storage = getStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(AIHOT_STARRED_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, StarredItemSnapshot> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v && typeof v === 'object' && typeof (v as StarredItemSnapshot).title === 'string') {
        out[k] = v as StarredItemSnapshot;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function readAihotReadIds(): string[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(AIHOT_READ_IDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.filter((x): x is string => typeof x === 'string' && x.length > 0)));
  } catch {
    return [];
  }
}

export function readPromptFavorites(): number[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(PROMPT_FAVORITES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0)),
    );
  } catch {
    return [];
  }
}

export function computeGeekRank(score: number): string {
  if (score >= 120) return '极客学者';
  if (score >= 50) return '架构研读者';
  if (score >= 15) return '技术探索者';
  return '新晋旅人';
}

/**
 * 汇总当前浏览器读者的跨模块本地成长足迹快照。
 */
export function readGeekPassportSummary(totalLessons = TOTAL_CURRICULUM_LESSONS_DEFAULT): GeekPassportSummary {
  const completedKeys = readCompletedLessonKeys();
  const notesMap = readReaderNotesMap();
  const notedDocsCount = Object.keys(notesMap).length;
  const totalNotesCount = Object.values(notesMap).reduce((sum, list) => sum + list.length, 0);
  const forks = readPromptForks();
  const promptFavorites = readPromptFavorites();
  const starredMap = readStarredItemsMap();
  const starredItemsCount = Object.keys(starredMap).length;
  const readFeedCount = readAihotReadIds().length;
  const recentVisits = readRecentVisits();

  const safeTotal = Math.max(1, Math.floor(totalLessons || TOTAL_CURRICULUM_LESSONS_DEFAULT));
  const completedLessons = completedKeys.length;
  const curriculumPercent = Math.min(100, Math.round((completedLessons / safeTotal) * 100));

  const geekScore =
    completedLessons * 4 +
    totalNotesCount * 5 +
    forks.length * 4 +
    starredItemsCount * 2 +
    recentVisits.length;

  return {
    completedLessons,
    totalLessons: safeTotal,
    curriculumPercent,
    notedDocsCount,
    totalNotesCount,
    promptForksCount: forks.length,
    promptFavoritesCount: promptFavorites.length,
    starredItemsCount,
    readFeedCount,
    recentVisitsCount: recentVisits.length,
    recentVisits,
    geekScore,
    rankLabel: computeGeekRank(geekScore),
  };
}

/**
 * 导出当前设备全站本地学习档案为规范 JSON 字符串（可直接跨设备迁移）。
 */
export function exportGeekPassportJson(): string {
  const curriculumProgress = readCompletedLessonKeys();
  const readerNotes = readReaderNotesMap();
  const readerPrefs = readReaderPrefs();
  const promptForks = readPromptForks();
  const promptFavorites = readPromptFavorites();
  const aihotStarred = readStarredItemsMap();
  const aihotReadIds = readAihotReadIds();
  const recentVisits = readRecentVisits();
  const recentSearches = readRecentSearches();

  const totalNotes = Object.values(readerNotes).reduce((sum, list) => sum + list.length, 0);

  const payload: GeekPassportBackupPayload = {
    schema: PASSPORT_SCHEMA,
    version: 1,
    exported_at: new Date().toISOString(),
    summary: {
      completed_lessons: curriculumProgress.length,
      noted_docs: Object.keys(readerNotes).length,
      total_notes: totalNotes,
      prompt_forks: promptForks.length,
      prompt_favorites: promptFavorites.length,
      starred_items: Object.keys(aihotStarred).length,
      recent_visits: recentVisits.length,
    },
    data: {
      curriculum_progress: curriculumProgress,
      reader_notes: readerNotes,
      reader_prefs: readerPrefs,
      prompt_forks: promptForks,
      prompt_favorites: promptFavorites,
      aihot_starred: aihotStarred,
      aihot_read_ids: aihotReadIds,
      recent_visits: recentVisits,
      recent_searches: recentSearches,
    },
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * 导入并安全校验/合并极客学习档案 JSON（默认无损合并，避免覆盖本机已有笔记和打卡）。
 */
export function importGeekPassportJson(
  rawJson: string,
  mode: 'merge' | 'replace' = 'merge',
): PassportImportResult {
  const storage = getStorage();
  if (!storage) {
    return { ok: false, error: '当前浏览器环境不支持本地存储（localStorage）' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { ok: false, error: '备份文件不是有效的 JSON 格式' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: '备份文件结构无效' };
  }

  const root = parsed as Record<string, unknown>;
  if (root.schema !== PASSPORT_SCHEMA) {
    return { ok: false, error: `不支持的档案格式（期望 ${PASSPORT_SCHEMA}）` };
  }

  const data = root.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: '备份文件缺少有效 data 字段' };
  }

  const incoming = data as Record<string, unknown>;

  // 1. 56 讲专栏打卡
  const incomingLessons = Array.isArray(incoming.curriculum_progress)
    ? incoming.curriculum_progress.filter(isValidLessonKey)
    : [];
  const mergedLessons = Array.from(
    new Set(mode === 'merge' ? [...readCompletedLessonKeys(), ...incomingLessons] : incomingLessons),
  ).sort();

  // 2. 随文研究笔记（按 docKey + note.id 去重合并）
  const incomingNotesRaw =
    incoming.reader_notes && typeof incoming.reader_notes === 'object' && !Array.isArray(incoming.reader_notes)
      ? (incoming.reader_notes as Record<string, unknown>)
      : {};
  const baseNotes = mode === 'merge' ? readReaderNotesMap() : {};
  const mergedNotes: Record<string, ReaderNoteItem[]> = { ...baseNotes };
  for (const [docKey, list] of Object.entries(incomingNotesRaw)) {
    if (!Array.isArray(list)) continue;
    const validIncoming = list.filter(isValidReaderNoteItem);
    if (validIncoming.length === 0) continue;
    const existing = mergedNotes[docKey] || [];
    const byId = new Map<string, ReaderNoteItem>();
    for (const item of existing) byId.set(item.id, item);
    for (const item of validIncoming) {
      const prev = byId.get(item.id);
      if (!prev || (item.updatedAt || '') >= (prev.updatedAt || '')) {
        byId.set(item.id, item);
      }
    }
    mergedNotes[docKey] = Array.from(byId.values()).sort((a, b) =>
      (b.createdAt || '').localeCompare(a.createdAt || ''),
    );
  }

  // 3. 阅读器偏好
  const incomingPrefs =
    incoming.reader_prefs && typeof incoming.reader_prefs === 'object'
      ? (incoming.reader_prefs as Partial<ReaderPreferences>)
      : null;

  // 4. Prompt 本地派生 Fork
  const incomingForks = Array.isArray(incoming.prompt_forks)
    ? incoming.prompt_forks.filter(isValidPromptFork)
    : [];
  const forkMap = new Map<string, PromptFork>();
  if (mode === 'merge') {
    for (const f of readPromptForks()) forkMap.set(f.id, f);
  }
  for (const f of incomingForks) {
    const prev = forkMap.get(f.id);
    if (!prev || (f.updatedAt || '') >= (prev.updatedAt || '')) {
      forkMap.set(f.id, f);
    }
  }
  const mergedForks = Array.from(forkMap.values())
    .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''))
    .slice(0, 60);

  // 5. Prompt 收藏 ID
  const incomingFavs = Array.isArray(incoming.prompt_favorites)
    ? incoming.prompt_favorites.filter((x): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0)
    : [];
  const mergedFavs = Array.from(
    new Set(mode === 'merge' ? [...readPromptFavorites(), ...incomingFavs] : incomingFavs),
  );

  // 6. 稍后精读星标（AIHotHub）
  const incomingStarredRaw =
    incoming.aihot_starred && typeof incoming.aihot_starred === 'object' && !Array.isArray(incoming.aihot_starred)
      ? (incoming.aihot_starred as Record<string, unknown>)
      : {};
  const mergedStarred: Record<string, StarredItemSnapshot> = mode === 'merge' ? { ...readStarredItemsMap() } : {};
  for (const [k, v] of Object.entries(incomingStarredRaw)) {
    if (v && typeof v === 'object' && typeof (v as StarredItemSnapshot).title === 'string') {
      mergedStarred[k] = v as StarredItemSnapshot;
    }
  }

  // 7. 已读快讯 ID
  const incomingReadIds = Array.isArray(incoming.aihot_read_ids)
    ? incoming.aihot_read_ids.filter((x): x is string => typeof x === 'string' && x.length > 0)
    : [];
  const mergedReadIds = Array.from(
    new Set(mode === 'merge' ? [...readAihotReadIds(), ...incomingReadIds] : incomingReadIds),
  ).slice(-500);

  // 8. 最近浏览足迹（按 path 去重，仅保留站内相对路径）
  const incomingVisits = Array.isArray(incoming.recent_visits)
    ? incoming.recent_visits.filter(isValidRecentVisit)
    : [];
  const visitMap = new Map<string, RecentVisitItem>();
  if (mode === 'merge') {
    for (const v of readRecentVisits()) visitMap.set(v.path, v);
  }
  for (const v of incomingVisits) {
    const prev = visitMap.get(v.path);
    if (!prev || (v.visitedAt || 0) >= (prev.visitedAt || 0)) {
      visitMap.set(v.path, v);
    }
  }
  const mergedVisits = Array.from(visitMap.values())
    .sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0))
    .slice(0, 6);

  // 9. 最近搜索词
  const incomingSearches = Array.isArray(incoming.recent_searches)
    ? incoming.recent_searches.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    : [];
  const mergedSearches = Array.from(
    new Set(mode === 'merge' ? [...readRecentSearches(), ...incomingSearches] : incomingSearches),
  ).slice(0, 6);

  try {
    storage.setItem(LEARNING_PROGRESS_STORAGE_KEY, JSON.stringify(mergedLessons));
    storage.setItem(READER_NOTES_STORAGE_KEY, JSON.stringify(mergedNotes));
    if (incomingPrefs && (incomingPrefs.fontSize || incomingPrefs.paperTheme)) {
      const currentPrefs = readReaderPrefs();
      const validFonts = new Set(['standard', 'comfortable', 'large']);
      const validThemes = new Set(['default', 'sepia', 'oled']);
      storage.setItem(
        READER_PREFS_STORAGE_KEY,
        JSON.stringify({
          fontSize: validFonts.has(String(incomingPrefs.fontSize))
            ? incomingPrefs.fontSize
            : currentPrefs.fontSize,
          paperTheme: validThemes.has(String(incomingPrefs.paperTheme))
            ? incomingPrefs.paperTheme
            : currentPrefs.paperTheme,
        }),
      );
    }
    storage.setItem(PROMPT_FORKS_STORAGE_KEY, JSON.stringify(mergedForks));
    storage.setItem(PROMPT_FAVORITES_STORAGE_KEY, JSON.stringify(mergedFavs));
    storage.setItem(AIHOT_STARRED_STORAGE_KEY, JSON.stringify(mergedStarred));
    storage.setItem(AIHOT_READ_IDS_STORAGE_KEY, JSON.stringify(mergedReadIds));
    storage.setItem(RECENT_VISITS_KEY, JSON.stringify(mergedVisits));
    storage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(mergedSearches));

    window.dispatchEvent(
      new CustomEvent(LEARNING_PROGRESS_EVENT, { detail: { keys: mergedLessons } }),
    );
  } catch {
    return { ok: false, error: '写入本地存储失败（可能是浏览器隐私模式或空间已满）' };
  }

  const totalNotes = Object.values(mergedNotes).reduce((sum, list) => sum + list.length, 0);
  return {
    ok: true,
    stats: {
      lessons: mergedLessons.length,
      notedDocs: Object.keys(mergedNotes).length,
      notes: totalNotes,
      promptForks: mergedForks.length,
      promptFavorites: mergedFavs.length,
      starredItems: Object.keys(mergedStarred).length,
      recentVisits: mergedVisits.length,
    },
  };
}

export function downloadPassportJsonFile(jsonContent: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = `devlog-geek-passport-${today}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return true;
  } catch {
    return false;
  }
}
