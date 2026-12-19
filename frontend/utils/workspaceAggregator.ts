/**
 * DevLog 个人 AI 研究工作台 & 第二大脑中枢聚合引擎（Local-First）
 *
 * 职责：
 * 1. 零网络阻塞读取全站本地学习与研究资产（SM-2 闪卡、56 讲专栏、6 大路线图、
 *    全站随文研究笔记与金句摘录、全局科研灵感闪念、本地派生 Prompt、AIHot 稍后精读星标、
 *    离线飞行阅读仓索引），对损坏 JSON 与隐私模式自动自愈。
 * 2. 支持并发合流云端书签（/api/v1/users/me/bookmarks）、实时专栏目录与路线图进度，
 *    自动推荐「下一节待攻坚课程/章节」。
 * 3. 提供一键整库 Obsidian / Logseq Markdown 知识包导出，以及向后兼容
 *    `devlog.geek_passport.v1` 的全量 JSON 档案备份与无损合并导入。
 */

import type { LearningPath } from '../api/hotspots';
import type { BookmarkItem } from '../api/users';
import {
  AIHOT_STARRED_STORAGE_KEY,
  PASSPORT_SCHEMA,
  PassportImportResult,
  StarredItemSnapshot,
  downloadPassportJsonFile,
  exportGeekPassportJson,
  importGeekPassportJson,
  readReaderNotesMap,
  readStarredItemsMap,
} from '../components/archives/passportStorage';
import { readRecentVisits } from './commandHistory';
import {
  LEARNING_PROGRESS_EVENT,
  computeOverallLearningProgress,
  computeTrackProgress,
  readCompletedLessonKeys,
} from './learningProgress';
import {
  FALLBACK_CURRICULUM_TRACKS,
  OfflineVaultItemMeta,
  OfflineVaultStats,
  formatBytes,
  getVaultStats,
  readVaultIndex,
} from './offlineVault';
import {
  PromptFork,
  deletePromptFork,
  readPromptForks,
} from './promptTemplates';
import {
  ReaderDocType,
  ReaderNoteItem,
  deleteDocNote,
  downloadMarkdownFile,
  updateDocNote,
} from './readerNotes';
import {
  FlashcardItem,
  SRS_CUSTOM_CARDS_STORAGE_KEY,
  SRS_PROGRESS_STORAGE_KEY,
  SRS_STATS_STORAGE_KEY,
  SrsDailyStats,
  SrsProgressMap,
  computeDeckMetrics,
  getCardStatus,
  getEffectiveStreak,
  formatLocalDateKey,
  readCustomCards,
  readSrsProgress,
  readSrsStats,
  writeCustomCards,
  writeSrsProgress,
  writeSrsStats,
} from './srsScheduler';
import {
  DEFAULT_SITE_ORIGIN,
  ROADMAP_EXTRA_PROGRESS_KEY,
  ROADMAP_PROGRESS_EVENT,
  RoadmapNode,
  RoadmapTrack,
  RoadmapTrackProgress,
  computeRoadmapTrackProgress,
  isRoadmapNodeCompleted,
  readRoadmapExtraKeys,
} from './studyCalendar';

export const WORKSPACE_MEMOS_STORAGE_KEY = 'devlog:workspace-memos:v1';
export const WORKSPACE_MEMOS_CHANGED_EVENT = 'devlog-workspace-memos-changed';

const MAX_WORKSPACE_MEMOS = 200;

export interface WorkspaceMemoItem {
  id: string;
  content: string;
  tags: string[];
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export type WorkspaceNoteKindFilter = 'all' | 'note' | 'quote' | 'memo';

export interface WorkspaceNoteEntry {
  id: string;
  source: 'reader' | 'memo';
  kind: 'note' | 'quote' | 'memo';
  docKey: string;
  docType?: ReaderDocType;
  docId?: number;
  docTitle: string;
  docUrl: string | null;
  content: string;
  quote?: string;
  heading?: string;
  tags: string[];
  pinned?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceSrsSummary {
  trackedCount: number;
  customCardsCount: number;
  totalCards: number;
  dueCount: number;
  learningCount: number;
  masteredCount: number;
  newCustomCount: number;
  reviewedToday: number;
  totalReviews: number;
  streakDays: number;
  customCards: FlashcardItem[];
}

export interface WorkspaceCurriculumTrackSummary {
  seriesKey: string;
  title: string;
  subtitle?: string | null;
  category?: string | null;
  completed: number;
  total: number;
  percent: number;
}

export interface WorkspaceRoadmapSummary {
  trackId: string;
  code: string;
  title: string;
  subtitle: string;
  completed: number;
  total: number;
  percent: number;
  badgeTier: RoadmapTrackProgress['badgeTier'];
}

export interface NextStudyRecommendation {
  source: 'roadmap' | 'curriculum' | 'completed';
  title: string;
  trackTitle: string;
  stageOrLessonLabel: string;
  url: string;
  estimatedMinutes?: number;
  progressPercent: number;
  completedCount: number;
  totalCount: number;
  reason: string;
}

export interface WorkspaceLearningSummary {
  completedLessons: number;
  totalLessons: number;
  curriculumPercent: number;
  completedTracks: number;
  totalTracks: number;
  roadmapExtraCompleted: number;
  curriculumTracks: WorkspaceCurriculumTrackSummary[];
  roadmapSummaries: WorkspaceRoadmapSummary[];
  nextRecommendation: NextStudyRecommendation;
}

export interface WorkspaceStarredItem {
  key: string;
  title: string;
  url?: string;
  source?: string;
  summary?: string;
  categoryLabel?: string;
  publishedAt?: string;
}

export interface WorkspaceReadingSummary {
  starredItems: WorkspaceStarredItem[];
  cloudBookmarks: BookmarkItem[];
  vaultItems: OfflineVaultItemMeta[];
  vaultStats: OfflineVaultStats;
  vaultFormattedSize: string;
  totalSavedCount: number;
}

export interface WorkspaceSnapshot {
  generatedAt: string;
  srs: WorkspaceSrsSummary;
  learning: WorkspaceLearningSummary;
  notes: WorkspaceNoteEntry[];
  readerNotesCount: number;
  quotesCount: number;
  memosCount: number;
  notedDocsCount: number;
  promptForks: PromptFork[];
  reading: WorkspaceReadingSummary;
}

export interface AggregateWorkspaceOptions {
  nowMs?: number;
  learningPaths?: ReadonlyArray<LearningPath> | null;
  roadmapTracks?: ReadonlyArray<RoadmapTrack> | null;
  remoteDeckCards?: ReadonlyArray<FlashcardItem> | null;
  cloudBookmarks?: ReadonlyArray<BookmarkItem> | null;
  titleLookup?: Record<string, string>;
}

// ============================================================================
// 1. 全局科研灵感闪念（Quick Capture Memo）CRUD
// ============================================================================

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // 隐私模式或受限环境静默降级
  }
  return null;
}

function generateMemoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `memo_${crypto.randomUUID()}`;
  }
  return `memo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/** 从正文或传入数组中提取归一化标签（如 `#RAG`、`#论文`） */
export function extractMemoTags(content: string, extraTags?: string[]): string[] {
  const found = new Set<string>();
  const addTag = (raw: string) => {
    const clean = String(raw || '')
      .trim()
      .replace(/^#+/, '')
      .slice(0, 24);
    if (clean) found.add(clean);
  };

  for (const t of extraTags || []) {
    addTag(t);
  }

  const hashTagRe = /(?:^|[\s，。；、])#([\u4e00-\u9fffA-Za-z0-9_-]{1,24})/g;
  let m: RegExpExecArray | null;
  while ((m = hashTagRe.exec(content || '')) !== null) {
    if (m[1]) addTag(m[1]);
    if (found.size >= 8) break;
  }

  return Array.from(found).slice(0, 8);
}

function isValidMemoRecord(val: unknown): val is WorkspaceMemoItem {
  if (!val || typeof val !== 'object') return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.trim().length > 0 &&
    typeof r.content === 'string' &&
    r.content.trim().length > 0
  );
}

function sortMemos(memos: WorkspaceMemoItem[]): WorkspaceMemoItem[] {
  return [...memos].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1;
    }
    return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
  });
}

export function readWorkspaceMemos(): WorkspaceMemoItem[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(WORKSPACE_MEMOS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean: WorkspaceMemoItem[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!isValidMemoRecord(item)) continue;
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const createdAt = typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : new Date().toISOString();
      const updatedAt = typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : createdAt;
      clean.push({
        id: item.id,
        content: item.content.trim(),
        tags: Array.isArray(item.tags)
          ? item.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 8)
          : [],
        pinned: Boolean(item.pinned),
        createdAt,
        updatedAt,
      });
    }
    return sortMemos(clean).slice(0, MAX_WORKSPACE_MEMOS);
  } catch {
    return [];
  }
}

export function writeWorkspaceMemos(memos: WorkspaceMemoItem[]): WorkspaceMemoItem[] {
  const normalized = sortMemos(memos.filter(isValidMemoRecord)).slice(0, MAX_WORKSPACE_MEMOS);
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(WORKSPACE_MEMOS_STORAGE_KEY, JSON.stringify(normalized));
      window.dispatchEvent(
        new CustomEvent(WORKSPACE_MEMOS_CHANGED_EVENT, { detail: { memos: normalized } }),
      );
    } catch {
      // ignore storage quota errors
    }
  }
  return normalized;
}

export function addWorkspaceMemo(input: {
  content: string;
  tags?: string[];
  pinned?: boolean;
}): { memos: WorkspaceMemoItem[]; created: WorkspaceMemoItem | null } {
  const trimmed = (input.content || '').trim();
  if (!trimmed) {
    return { memos: readWorkspaceMemos(), created: null };
  }
  const now = new Date().toISOString();
  const created: WorkspaceMemoItem = {
    id: generateMemoId(),
    content: trimmed.slice(0, 4000),
    tags: extractMemoTags(trimmed, input.tags),
    pinned: Boolean(input.pinned),
    createdAt: now,
    updatedAt: now,
  };
  const next = writeWorkspaceMemos([created, ...readWorkspaceMemos()]);
  return { memos: next, created };
}

export function updateWorkspaceMemo(id: string, content: string): WorkspaceMemoItem[] {
  const trimmed = (content || '').trim();
  if (!trimmed) return readWorkspaceMemos();
  const now = new Date().toISOString();
  const next = readWorkspaceMemos().map((item) =>
    item.id === id
      ? {
          ...item,
          content: trimmed.slice(0, 4000),
          tags: extractMemoTags(trimmed, item.tags),
          updatedAt: now,
        }
      : item,
  );
  return writeWorkspaceMemos(next);
}

export function togglePinWorkspaceMemo(id: string): WorkspaceMemoItem[] {
  const next = readWorkspaceMemos().map((item) =>
    item.id === id ? { ...item, pinned: !item.pinned } : item,
  );
  return writeWorkspaceMemos(next);
}

export function deleteWorkspaceMemo(id: string): WorkspaceMemoItem[] {
  const next = readWorkspaceMemos().filter((item) => item.id !== id);
  return writeWorkspaceMemos(next);
}

// ============================================================================
// 2. AIHot 星标与随文笔记原地操作桥接
// ============================================================================

export function removeStarredItem(key: string): Record<string, StarredItemSnapshot> {
  const current = readStarredItemsMap();
  if (!(key in current)) return current;
  const next = { ...current };
  delete next[key];
  const storage = getStorage();
  if (storage) {
    try {
      storage.setItem(AIHOT_STARRED_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return next;
}

export function deleteWorkspaceNoteEntry(entry: WorkspaceNoteEntry): void {
  if (entry.source === 'memo') {
    deleteWorkspaceMemo(entry.id);
    return;
  }
  if (entry.docType && typeof entry.docId === 'number' && entry.docId > 0) {
    deleteDocNote(entry.docType, entry.docId, entry.id);
  }
}

export function updateWorkspaceNoteEntry(entry: WorkspaceNoteEntry, nextContent: string): void {
  if (entry.source === 'memo') {
    updateWorkspaceMemo(entry.id, nextContent);
    return;
  }
  if (entry.docType && typeof entry.docId === 'number' && entry.docId > 0) {
    updateDocNote(entry.docType, entry.docId, entry.id, nextContent);
  }
}

export function removeWorkspacePromptFork(forkId: string): PromptFork[] {
  return deletePromptFork(forkId);
}

// ============================================================================
// 3. 跨模块聚合核心算法（SM-2 / 专栏与路线图推荐 / 全站笔记 / 阅读仓）
// ============================================================================

export function parseReaderDocKey(docKey: string): { docType: ReaderDocType; docId: number } | null {
  const match = /^(article|hotspot):(\d+)$/.exec((docKey || '').trim());
  if (!match) return null;
  const docType = match[1] as ReaderDocType;
  const docId = Number(match[2]);
  if (!Number.isInteger(docId) || docId <= 0) return null;
  return { docType, docId };
}

function buildLocalDocTitleMap(
  vaultItems: ReadonlyArray<OfflineVaultItemMeta>,
  cloudBookmarks: ReadonlyArray<BookmarkItem>,
  extraLookup?: Record<string, string>,
): Map<string, string> {
  const map = new Map<string, string>();

  // 1. 最近浏览足迹（/articles/12 或 /hotspots/34）
  for (const visit of readRecentVisits()) {
    const m = /^\/(articles|hotspots)\/(\d+)/.exec(visit.path);
    if (m) {
      const kind: ReaderDocType = m[1] === 'articles' ? 'article' : 'hotspot';
      map.set(`${kind}:${Number(m[2])}`, visit.title);
    }
  }

  // 2. 离线阅读仓元数据
  for (const item of vaultItems) {
    if (item.title) {
      map.set(`${item.kind}:${item.id}`, item.title);
    }
  }

  // 3. 云端书签
  for (const bm of cloudBookmarks) {
    if ((bm.target_type === 'article' || bm.target_type === 'hotspot') && bm.title) {
      map.set(`${bm.target_type}:${bm.target_id}`, bm.title);
    }
  }

  // 4. 调用方显式标题映射（最高优先级）
  if (extraLookup) {
    for (const [k, v] of Object.entries(extraLookup)) {
      if (v && v.trim()) map.set(k, v.trim());
    }
  }

  return map;
}

function computeSrsSummary(
  nowMs: number,
  remoteDeckCards?: ReadonlyArray<FlashcardItem> | null,
): WorkspaceSrsSummary {
  const progressMap = readSrsProgress();
  const customCards = readCustomCards();
  const stats = readSrsStats();
  const todayKey = formatLocalDateKey(nowMs);

  // 若外部已异步拉取完整卡池，则按完整卡池与本地自建卡合并计算精确指标
  if (remoteDeckCards && remoteDeckCards.length > 0) {
    const seen = new Set<string>();
    const mergedCards: FlashcardItem[] = [];
    for (const c of [...customCards, ...remoteDeckCards]) {
      if (!seen.has(c.id)) {
        seen.add(c.id);
        mergedCards.push(c);
      }
    }
    const metrics = computeDeckMetrics(mergedCards, progressMap, stats, nowMs);
    const newCustomCount = customCards.filter((c) => !progressMap[c.id]).length;
    return {
      trackedCount: Object.keys(progressMap).length,
      customCardsCount: customCards.length,
      totalCards: metrics.total,
      dueCount: metrics.dueCount,
      learningCount: metrics.learningCount,
      masteredCount: metrics.masteredCount,
      newCustomCount,
      reviewedToday: metrics.reviewedToday,
      totalReviews: metrics.totalReviews,
      streakDays: metrics.streakDays,
      customCards,
    };
  }

  // 零网络阻塞纯本地模式：统计所有已追踪卡片 + 尚未复习过的本地自建卡
  let dueCount = 0;
  let learningCount = 0;
  let masteredCount = 0;
  let newCustomCount = 0;

  const progressEntries = Object.values(progressMap);
  for (const p of progressEntries) {
    const st = getCardStatus(p, nowMs);
    if (st === 'due') {
      dueCount += 1;
    } else if (st === 'mastered') {
      masteredCount += 1;
    } else {
      learningCount += 1;
    }
  }

  for (const card of customCards) {
    if (!progressMap[card.id]) {
      newCustomCount += 1;
      dueCount += 1;
    }
  }

  const uniqueCardIds = new Set<string>([
    ...Object.keys(progressMap),
    ...customCards.map((c) => c.id),
  ]);

  return {
    trackedCount: progressEntries.length,
    customCardsCount: customCards.length,
    totalCards: uniqueCardIds.size,
    dueCount,
    learningCount,
    masteredCount,
    newCustomCount,
    reviewedToday: stats.reviewedTodayDate === todayKey ? stats.reviewedToday : 0,
    totalReviews: stats.totalReviews,
    streakDays: getEffectiveStreak(stats, nowMs),
    customCards,
  };
}

/**
 * 自动推荐「下一节待攻坚课程/章节」：
 * 1. 优先续学已开启但未通关的 6 大路线图（按完成度高者优先，快速收口成就感）；
 * 2. 其次续学已开启但未通关的 56 讲教学专栏（优先已发布且带直达链接的下一讲）；
 * 3. 若尚未开始学习，推荐首条路线图第一关或第一条教学专栏第 1 讲；
 * 4. 若全部通关，返回通关祝贺并引导前往闪卡复习。
 */
export function computeNextStudyRecommendation(params: {
  curriculumKeys: ReadonlySet<string>;
  roadmapExtraKeys: ReadonlySet<string>;
  learningPaths?: ReadonlyArray<LearningPath> | null;
  roadmapTracks?: ReadonlyArray<RoadmapTrack> | null;
}): NextStudyRecommendation {
  const { curriculumKeys, roadmapExtraKeys, learningPaths, roadmapTracks } = params;

  // 1. 检查 6 大路线图（若有数据）
  if (roadmapTracks && roadmapTracks.length > 0) {
    const trackProgressList = roadmapTracks.map((track) => ({
      track,
      progress: computeRoadmapTrackProgress(track, curriculumKeys, roadmapExtraKeys),
    }));

    // 优先找「已开始但未完成」中进度最高的路线图
    const inProgressRoadmaps = trackProgressList
      .filter((t) => t.progress.completed > 0 && t.progress.completed < t.progress.total)
      .sort((a, b) => b.progress.percent - a.progress.percent);

    const findFirstPendingNode = (
      track: RoadmapTrack,
    ): { node: RoadmapNode; stageNumber: number; stageTitle: string } | null => {
      for (const stage of track.stages) {
        for (const node of stage.nodes) {
          if (!isRoadmapNodeCompleted(node, curriculumKeys, roadmapExtraKeys)) {
            return { node, stageNumber: stage.stage_number, stageTitle: stage.title };
          }
        }
      }
      return null;
    };

    if (inProgressRoadmaps.length > 0) {
      const target = inProgressRoadmaps[0];
      const pending = findFirstPendingNode(target.track);
      if (pending) {
        return {
          source: 'roadmap',
          title: pending.node.title,
          trackTitle: target.track.title,
          stageOrLessonLabel: `Stage ${pending.stageNumber} · ${pending.stageTitle}`,
          url: pending.node.url || `/roadmaps?track=${encodeURIComponent(target.track.id)}`,
          estimatedMinutes: pending.node.estimated_minutes,
          progressPercent: target.progress.percent,
          completedCount: target.progress.completed,
          totalCount: target.progress.total,
          reason: `该路线图已推进 ${target.progress.percent}%，继续攻克下一节点`,
        };
      }
    }

    // 检查是否全部路线图已完成
    const allRoadmapsDone =
      trackProgressList.length > 0 &&
      trackProgressList.every((t) => t.progress.total > 0 && t.progress.completed >= t.progress.total);

    if (allRoadmapsDone) {
      const totalAll = trackProgressList.reduce((sum, t) => sum + t.progress.total, 0);
      return {
        source: 'completed',
        title: '全站路线图已全部通关！去刷今日主动回忆闪卡巩固记忆',
        trackTitle: 'AI 系统研究路线图',
        stageOrLessonLabel: 'ALL CLEAR',
        url: '/deck',
        progressPercent: 100,
        completedCount: totalAll,
        totalCount: totalAll,
        reason: '你已完成全部路线图节点，建议进入间隔重复闪卡保持长期留存',
      };
    }

    // 如果尚未开启任何路线图，先看看是不是已经开启了 56 讲专栏；若专栏也未开，推荐第一条路线图首节点
    if (curriculumKeys.size === 0) {
      const firstTrack = trackProgressList[0];
      const pending = firstTrack ? findFirstPendingNode(firstTrack.track) : null;
      if (firstTrack && pending) {
        return {
          source: 'roadmap',
          title: pending.node.title,
          trackTitle: firstTrack.track.title,
          stageOrLessonLabel: `Stage ${pending.stageNumber} · ${pending.stageTitle}`,
          url: pending.node.url || `/roadmaps?track=${encodeURIComponent(firstTrack.track.id)}`,
          estimatedMinutes: pending.node.estimated_minutes,
          progressPercent: firstTrack.progress.percent,
          completedCount: firstTrack.progress.completed,
          totalCount: firstTrack.progress.total,
          reason: '推荐从首条研究路线图的基石节点启程',
        };
      }
    }
  }

  // 2. 检查 56 讲教学专栏（实时 API 或本地兜底 5 条目录）
  const tracks =
    learningPaths && learningPaths.length > 0
      ? learningPaths
      : FALLBACK_CURRICULUM_TRACKS.map((t) => ({
          ...t,
          published_count: t.total_lessons,
          completed: false,
          lessons: [],
        }));

  const trackSummaries = tracks.map((track) => ({
    track,
    summary: computeTrackProgress(track.series_key, track.total_lessons, curriculumKeys),
  }));

  const inProgressCurriculum = trackSummaries
    .filter((t) => t.summary.completed > 0 && t.summary.completed < t.summary.total)
    .sort((a, b) => b.summary.percent - a.summary.percent);

  const pickNextLesson = (
    item: (typeof trackSummaries)[number],
    reason: string,
  ): NextStudyRecommendation => {
    const { track, summary } = item;
    let nextOrder = 1;
    for (let order = 1; order <= track.total_lessons; order += 1) {
      if (!curriculumKeys.has(`${track.series_key}:${order}`)) {
        nextOrder = order;
        break;
      }
    }
    const matchedLesson = (track.lessons || []).find(
      (l) => Number(l.lesson_order) === nextOrder,
    );
    return {
      source: 'curriculum',
      title: matchedLesson?.title || `${track.title} · 第 ${nextOrder} 讲`,
      trackTitle: track.title,
      stageOrLessonLabel: `第 ${nextOrder} / ${track.total_lessons} 讲`,
      url: matchedLesson?.id
        ? `/hotspots/${matchedLesson.id}`
        : `/constellation?track=${encodeURIComponent(track.series_key)}`,
      estimatedMinutes: 15,
      progressPercent: summary.percent,
      completedCount: summary.completed,
      totalCount: summary.total,
      reason,
    };
  };

  if (inProgressCurriculum.length > 0) {
    return pickNextLesson(
      inProgressCurriculum[0],
      `该专栏已完成 ${inProgressCurriculum[0].summary.completed}/${inProgressCurriculum[0].summary.total} 讲，衔接下一讲`,
    );
  }

  const unstarted = trackSummaries.find((t) => t.summary.completed < t.summary.total);
  if (unstarted) {
    return pickNextLesson(unstarted, '开启 56 讲 AI 系统教学专栏，构建底层认知框架');
  }

  const overall = computeOverallLearningProgress(tracks, curriculumKeys);
  return {
    source: 'completed',
    title: '56 讲教学专栏已全部打卡通关！前往知识闪卡强化记忆',
    trackTitle: 'AI 系统教学专栏',
    stageOrLessonLabel: `${overall.completed}/${overall.total} 讲`,
    url: '/deck',
    progressPercent: 100,
    completedCount: overall.completed,
    totalCount: overall.total,
    reason: '恭喜完成全部系统课程，推荐通过间隔重复闪卡或实验室巩固',
  };
}

function buildWorkspaceNoteEntries(
  titleMap: Map<string, string>,
): {
  entries: WorkspaceNoteEntry[];
  readerNotesCount: number;
  quotesCount: number;
  memosCount: number;
  notedDocsCount: number;
} {
  const entries: WorkspaceNoteEntry[] = [];
  const readerMap = readReaderNotesMap();
  let readerNotesCount = 0;
  let quotesCount = 0;
  let notedDocsCount = 0;

  for (const [docKey, list] of Object.entries(readerMap)) {
    if (!Array.isArray(list) || list.length === 0) continue;
    const parsed = parseReaderDocKey(docKey);
    if (!parsed) continue;
    notedDocsCount += 1;

    const docUrl =
      parsed.docType === 'article'
        ? `/articles/${parsed.docId}`
        : `/hotspots/${parsed.docId}`;
    const fallbackTitle =
      parsed.docType === 'article'
        ? `原创文章 #${parsed.docId}`
        : `AI 热点 #${parsed.docId}`;
    const docTitle = titleMap.get(docKey) || fallbackTitle;

    for (const item of list) {
      if (item.kind === 'quote') {
        quotesCount += 1;
      } else {
        readerNotesCount += 1;
      }
      const createdAt = item.createdAt || new Date(0).toISOString();
      const updatedAt = item.updatedAt || createdAt;
      entries.push({
        id: item.id,
        source: 'reader',
        kind: item.kind,
        docKey,
        docType: parsed.docType,
        docId: parsed.docId,
        docTitle,
        docUrl,
        content: item.content,
        quote: item.quote,
        heading: item.heading,
        tags: [parsed.docType === 'article' ? '原创文章' : 'AI热点'],
        createdAt,
        updatedAt,
      });
    }
  }

  const memos = readWorkspaceMemos();
  for (const memo of memos) {
    entries.push({
      id: memo.id,
      source: 'memo',
      kind: 'memo',
      docKey: 'workspace:memo',
      docTitle: '全局科研灵感闪念',
      docUrl: null,
      content: memo.content,
      tags: memo.tags,
      pinned: memo.pinned,
      createdAt: memo.createdAt,
      updatedAt: memo.updatedAt,
    });
  }

  entries.sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1;
    }
    return (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt);
  });

  return {
    entries,
    readerNotesCount,
    quotesCount,
    memosCount: memos.length,
    notedDocsCount,
  };
}

/**
 * 跨文章、跨热点、跨全局闪念的多词全文检索与类型筛选。
 */
export function searchWorkspaceNotes(
  entries: ReadonlyArray<WorkspaceNoteEntry>,
  query: string,
  kindFilter: WorkspaceNoteKindFilter = 'all',
): WorkspaceNoteEntry[] {
  const tokens = (query || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return entries.filter((entry) => {
    if (kindFilter !== 'all' && entry.kind !== kindFilter) {
      return false;
    }
    if (tokens.length === 0) return true;
    const haystack = [
      entry.docTitle,
      entry.content,
      entry.quote || '',
      entry.heading || '',
      entry.docKey,
      ...entry.tags,
    ]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

function normalizeStarredItems(): WorkspaceStarredItem[] {
  const map = readStarredItemsMap();
  const items: WorkspaceStarredItem[] = [];
  for (const [key, raw] of Object.entries(map)) {
    const anyRaw = raw as Record<string, unknown>;
    const url =
      typeof anyRaw.originalUrl === 'string' && anyRaw.originalUrl
        ? anyRaw.originalUrl
        : typeof raw.url === 'string'
          ? raw.url
          : undefined;
    const source =
      typeof anyRaw.sourceName === 'string' && anyRaw.sourceName
        ? anyRaw.sourceName
        : typeof raw.source === 'string'
          ? raw.source
          : undefined;
    const publishedAt =
      typeof anyRaw.publishedAt === 'string' && anyRaw.publishedAt
        ? anyRaw.publishedAt
        : typeof raw.published_at === 'string'
          ? raw.published_at
          : undefined;
    const categoryLabel =
      typeof anyRaw.categoryLabel === 'string' ? anyRaw.categoryLabel : undefined;

    items.push({
      key,
      title: raw.title,
      url,
      source,
      summary: typeof raw.summary === 'string' ? raw.summary : undefined,
      categoryLabel,
      publishedAt,
    });
  }
  return items.sort((a, b) => (b.publishedAt || '').localeCompare(a.publishedAt || ''));
}

/**
 * 一站式聚合全站本地研究资产与可选远端增强数据（同步返回，零网络阻塞）。
 */
export function aggregateWorkspaceSnapshot(
  options: AggregateWorkspaceOptions = {},
): WorkspaceSnapshot {
  const nowMs = options.nowMs ?? Date.now();
  const cloudBookmarks = Array.isArray(options.cloudBookmarks)
    ? [...options.cloudBookmarks]
    : [];
  const vaultItems = readVaultIndex();
  const vaultStats = getVaultStats(vaultItems);
  const titleMap = buildLocalDocTitleMap(vaultItems, cloudBookmarks, options.titleLookup);

  // 1. SM-2 闪卡统计
  const srs = computeSrsSummary(nowMs, options.remoteDeckCards);

  // 2. 56 讲专栏 & 6 大路线图进度与推荐
  const completedLessonKeys = readCompletedLessonKeys();
  const curriculumKeySet = new Set(completedLessonKeys);
  const roadmapExtraKeys = readRoadmapExtraKeys();
  const roadmapExtraSet = new Set(roadmapExtraKeys);

  const curriculumSource =
    options.learningPaths && options.learningPaths.length > 0
      ? options.learningPaths
      : FALLBACK_CURRICULUM_TRACKS;

  const overallCurriculum = computeOverallLearningProgress(curriculumSource, curriculumKeySet);
  const curriculumTracks: WorkspaceCurriculumTrackSummary[] = curriculumSource.map((track) => {
    const progress = computeTrackProgress(track.series_key, track.total_lessons, curriculumKeySet);
    return {
      seriesKey: track.series_key,
      title: track.title,
      subtitle: track.subtitle,
      category: track.primary_category,
      completed: progress.completed,
      total: progress.total,
      percent: progress.percent,
    };
  });

  const roadmapSummaries: WorkspaceRoadmapSummary[] = (options.roadmapTracks || []).map((track) => {
    const progress = computeRoadmapTrackProgress(track, curriculumKeySet, roadmapExtraSet);
    return {
      trackId: track.id,
      code: track.code,
      title: track.title,
      subtitle: track.subtitle,
      completed: progress.completed,
      total: progress.total,
      percent: progress.percent,
      badgeTier: progress.badgeTier,
    };
  });

  const nextRecommendation = computeNextStudyRecommendation({
    curriculumKeys: curriculumKeySet,
    roadmapExtraKeys: roadmapExtraSet,
    learningPaths: options.learningPaths,
    roadmapTracks: options.roadmapTracks,
  });

  // 3. 全站随文笔记 + 高亮摘录 + 全局科研灵感闪念
  const notesBundle = buildWorkspaceNoteEntries(titleMap);

  // 4. 本地派生 Prompt
  const promptForks = readPromptForks();

  // 5. 稍后精读星标 + 云端书签 + 离线飞行阅读仓
  const starredItems = normalizeStarredItems();

  return {
    generatedAt: new Date(nowMs).toISOString(),
    srs,
    learning: {
      completedLessons: overallCurriculum.completed,
      totalLessons: overallCurriculum.total,
      curriculumPercent: overallCurriculum.percent,
      completedTracks: overallCurriculum.completedTracks,
      totalTracks: overallCurriculum.totalTracks,
      roadmapExtraCompleted: roadmapExtraKeys.length,
      curriculumTracks,
      roadmapSummaries,
      nextRecommendation,
    },
    notes: notesBundle.entries,
    readerNotesCount: notesBundle.readerNotesCount,
    quotesCount: notesBundle.quotesCount,
    memosCount: notesBundle.memosCount,
    notedDocsCount: notesBundle.notedDocsCount,
    promptForks,
    reading: {
      starredItems,
      cloudBookmarks,
      vaultItems,
      vaultStats,
      vaultFormattedSize: formatBytes(vaultStats.totalBytes),
      totalSavedCount: starredItems.length + cloudBookmarks.length + vaultItems.length,
    },
  };
}

// ============================================================================
// 4. 整库 Obsidian / Logseq Markdown 知识包导出
// ============================================================================

function escapeYaml(val: string): string {
  const clean = String(val || '')
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim();
  return `"${clean}"`;
}

function formatReadableTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd} ${hh}:${mi}`;
  } catch {
    return iso;
  }
}

function toAbsoluteSiteUrl(pathOrUrl?: string | null, origin = DEFAULT_SITE_ORIGIN): string {
  if (!pathOrUrl) return origin;
  if (/^https?:\/\//i.test(pathOrUrl)) return pathOrUrl;
  const cleanOrigin = origin.replace(/\/+$/, '');
  const cleanPath = pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`;
  return `${cleanOrigin}${cleanPath}`;
}

/**
 * 将全站研究笔记、金句摘录、灵感闪念、派生 Prompt 与精读清单打包为
 * Obsidian / Logseq 原生兼容的结构化 Markdown 知识包（含 YAML Frontmatter 与 Callouts）。
 */
export function buildObsidianKnowledgeBundleMarkdown(
  snapshot: WorkspaceSnapshot,
  options?: { siteOrigin?: string; exportedAt?: string },
): string {
  const origin = options?.siteOrigin || DEFAULT_SITE_ORIGIN;
  const exportedAt = options?.exportedAt || snapshot.generatedAt || new Date().toISOString();

  const memos = snapshot.notes.filter((n) => n.source === 'memo');
  const readerNotes = snapshot.notes.filter((n) => n.source === 'reader');

  // 按文档分组随文笔记
  const groupedDocs = new Map<
    string,
    { docTitle: string; docUrl: string | null; docType?: ReaderDocType; items: WorkspaceNoteEntry[] }
  >();
  for (const item of readerNotes) {
    const existing = groupedDocs.get(item.docKey);
    if (existing) {
      existing.items.push(item);
    } else {
      groupedDocs.set(item.docKey, {
        docTitle: item.docTitle,
        docUrl: item.docUrl,
        docType: item.docType,
        items: [item],
      });
    }
  }

  const frontmatter = [
    '---',
    `title: ${escapeYaml('DevLog 个人 AI 第二大脑知识库')}`,
    `schema: ${escapeYaml('devlog.obsidian_bundle.v1')}`,
    `exported_at: ${escapeYaml(exportedAt)}`,
    `source: ${escapeYaml(origin)}`,
    'tags:',
    '  - "devlog"',
    '  - "second-brain"',
    '  - "ai-research"',
    `memos_count: ${memos.length}`,
    `reader_notes_count: ${snapshot.readerNotesCount}`,
    `quotes_count: ${snapshot.quotesCount}`,
    `prompt_forks_count: ${snapshot.promptForks.length}`,
    `starred_items_count: ${snapshot.reading.starredItems.length}`,
    `cloud_bookmarks_count: ${snapshot.reading.cloudBookmarks.length}`,
    `completed_lessons: ${snapshot.learning.completedLessons}`,
    `srs_due_count: ${snapshot.srs.dueCount}`,
    '---',
  ];

  const body: string[] = [
    '',
    '# DevLog 个人 AI 第二大脑知识库',
    '',
    '> [!summary] 知识资产全景快照',
    `> - **导出时间**：${formatReadableTime(exportedAt)}`,
    `> - **系统教学进度**：${snapshot.learning.completedLessons} / ${snapshot.learning.totalLessons} 讲（${snapshot.learning.curriculumPercent}%）`,
    `> - **SM-2 主动回忆**：待复习 ${snapshot.srs.dueCount} 张 · 累计复习 ${snapshot.srs.totalReviews} 次 · 连续打卡 ${snapshot.srs.streakDays} 天`,
    `> - **研究笔记总库**：${snapshot.notedDocsCount} 篇文献 · ${snapshot.readerNotesCount} 条批注 · ${snapshot.quotesCount} 条金句 · ${memos.length} 条灵感闪念`,
    `> - **派生 Prompt / 精读清单**：${snapshot.promptForks.length} 个派生模板 · ${snapshot.reading.cloudBookmarks.length} 条云端书签 · ${snapshot.reading.starredItems.length} 条星标快讯 · ${snapshot.reading.vaultStats.count} 篇离线缓存`,
  ];

  // 1. 全局科研灵感闪念
  body.push('', '## 💡 全局科研灵感闪念');
  if (memos.length === 0) {
    body.push('', '*暂无全局灵感闪念，可在 `/workspace` 顶部焦点舱随时速记。*');
  } else {
    memos.forEach((memo) => {
      const pinPrefix = memo.pinned ? '📌 ' : '';
      const tagStr = memo.tags.length > 0 ? ` ${memo.tags.map((t) => `#${t}`).join(' ')}` : '';
      body.push(
        '',
        `- ${pinPrefix}${memo.content.replace(/\r?\n/g, '\n  ')}${tagStr}`,
        `  - *记录于 ${formatReadableTime(memo.updatedAt || memo.createdAt)}*`,
      );
    });
  }

  // 2. 全站随文研究笔记与金句摘录
  body.push('', '## 📓 全站随文研究笔记与金句摘录');
  if (groupedDocs.size === 0) {
    body.push('', '*暂无随文批注或划词摘录，阅读任意文章或 AI 热点时均可随手记录。*');
  } else {
    for (const [, doc] of groupedDocs) {
      const fullUrl = toAbsoluteSiteUrl(doc.docUrl, origin);
      const typeLabel = doc.docType === 'article' ? '原创文章' : 'AI 热点';
      body.push('', `### [${doc.docTitle}](${fullUrl}) · ${typeLabel}`);
      for (const note of doc.items) {
        const headingSuffix = note.heading ? ` · ${note.heading}` : '';
        if (note.kind === 'quote') {
          body.push('', `> [!quote] 划词摘录${headingSuffix}`);
          if (note.quote) {
            note.quote.split(/\r?\n/).forEach((line) => body.push(`> ${line}`));
          }
          if (note.content) {
            body.push('', `**个人批注**：${note.content}`);
          }
          body.push(`*${formatReadableTime(note.updatedAt || note.createdAt)}*`);
        } else {
          body.push(
            '',
            `#### 批注${headingSuffix}`,
            '',
            note.content,
            '',
            `*${formatReadableTime(note.updatedAt || note.createdAt)}*`,
          );
        }
      }
    }
  }

  // 3. 本地派生 Prompt 仓
  if (snapshot.promptForks.length > 0) {
    body.push('', '## 🍴 我的派生 Prompt 模板仓');
    for (const fork of snapshot.promptForks) {
      const sourceUrl = toAbsoluteSiteUrl(`/prompts/${fork.sourcePromptId}`, origin);
      body.push(
        '',
        `### ${fork.title}`,
        `- 源自模板：[${fork.sourceTitle}](${sourceUrl}) · 分类：\`${fork.sourceCategory}\``,
        ...(fork.note ? [`- 改写备注：${fork.note}`] : []),
        `- 更新于：${formatReadableTime(fork.updatedAt || fork.createdAt)}`,
        '',
        '```markdown',
        fork.content.trim(),
        '```',
      );
    }
  }

  // 4. 稍后精读与云端书签
  if (snapshot.reading.cloudBookmarks.length > 0 || snapshot.reading.starredItems.length > 0) {
    body.push('', '## ⭐ 稍后精读与云端书签');
    if (snapshot.reading.cloudBookmarks.length > 0) {
      body.push('', '### 云端书签');
      for (const bm of snapshot.reading.cloudBookmarks) {
        body.push(`- [ ] [${bm.title}](${toAbsoluteSiteUrl(bm.link, origin)}) \`${bm.target_type}\``);
      }
    }
    if (snapshot.reading.starredItems.length > 0) {
      body.push('', '### AIHot 稍后精读星标');
      for (const item of snapshot.reading.starredItems) {
        const linkPart = item.url ? `[${item.title}](${item.url})` : item.title;
        const metaPart = item.source ? ` — ${item.source}` : '';
        body.push(`- [ ] ${linkPart}${metaPart}`);
      }
    }
  }

  // 5. 离线飞行阅读仓索引
  if (snapshot.reading.vaultItems.length > 0) {
    body.push('', '## ✈️ 离线飞行阅读仓索引');
    for (const item of snapshot.reading.vaultItems) {
      body.push(
        `- [${item.title}](${toAbsoluteSiteUrl(item.routePath, origin)})（${item.kind === 'article' ? '原创' : '热点'} · ${formatBytes(item.sizeBytes)}）`,
      );
    }
  }

  return `${frontmatter.join('\n')}\n${body.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`;
}

export function downloadObsidianKnowledgeBundle(snapshot: WorkspaceSnapshot): boolean {
  const md = buildObsidianKnowledgeBundleMarkdown(snapshot);
  const today = new Date().toISOString().slice(0, 10);
  return downloadMarkdownFile(`devlog-second-brain-${today}.md`, md);
}

// ============================================================================
// 5. 全量 JSON 档案备份与无损合并导入（完全兼容 devlog.geek_passport.v1）
// ============================================================================

export interface WorkspaceBackupImportResult extends PassportImportResult {
  workspaceStats?: {
    memos: number;
    srsTracked: number;
    customCards: number;
    roadmapExtra: number;
  };
}

/**
 * 导出全量 JSON 备份：
 * - 保持 `schema: devlog.geek_passport.v1` 主体不变，100% 兼容 `/archives` 极客护照导入器；
 * - 附加 `workspace_extensions` 块以完整保留全局灵感闪念、SM-2 闪卡进度与自建卡、路线图扩展进度。
 */
export function exportWorkspaceBackupJson(): string {
  const baseObj = JSON.parse(exportGeekPassportJson()) as Record<string, unknown>;
  const memos = readWorkspaceMemos();
  const srsProgress = readSrsProgress();
  const srsCustomCards = readCustomCards();
  const srsStats = readSrsStats();
  const roadmapExtra = readRoadmapExtraKeys();

  const extended = {
    ...baseObj,
    workspace_extensions: {
      workspace_memos: memos,
      srs_progress: srsProgress,
      srs_custom_cards: srsCustomCards,
      srs_stats: srsStats,
      roadmap_extra_progress: roadmapExtra,
    },
  };
  return JSON.stringify(extended, null, 2);
}

export function downloadWorkspaceBackupJson(): boolean {
  return downloadPassportJsonFile(exportWorkspaceBackupJson());
}

/**
 * 导入全量 JSON 备份（兼容纯 Geek Passport JSON 与带 `workspace_extensions` 的完整工作台备份）。
 */
export function importWorkspaceBackupJson(
  rawJson: string,
  mode: 'merge' | 'replace' = 'merge',
): WorkspaceBackupImportResult {
  const baseResult = importGeekPassportJson(rawJson, mode);
  if (!baseResult.ok) {
    return baseResult;
  }

  const storage = getStorage();
  if (!storage) {
    return baseResult;
  }

  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const ext = parsed.workspace_extensions;
    if (!ext || typeof ext !== 'object' || Array.isArray(ext)) {
      return {
        ...baseResult,
        workspaceStats: {
          memos: readWorkspaceMemos().length,
          srsTracked: Object.keys(readSrsProgress()).length,
          customCards: readCustomCards().length,
          roadmapExtra: readRoadmapExtraKeys().length,
        },
      };
    }

    const extObj = ext as Record<string, unknown>;

    // 1. 全局科研灵感闪念
    const incomingMemos = Array.isArray(extObj.workspace_memos)
      ? extObj.workspace_memos.filter(isValidMemoRecord)
      : [];
    const memoMap = new Map<string, WorkspaceMemoItem>();
    if (mode === 'merge') {
      for (const m of readWorkspaceMemos()) memoMap.set(m.id, m);
    }
    for (const m of incomingMemos) {
      const prev = memoMap.get(m.id);
      if (!prev || (m.updatedAt || '') >= (prev.updatedAt || '')) {
        memoMap.set(m.id, m);
      }
    }
    const mergedMemos = writeWorkspaceMemos(Array.from(memoMap.values()));

    // 2. SM-2 复习进度
    const incomingSrs =
      extObj.srs_progress && typeof extObj.srs_progress === 'object' && !Array.isArray(extObj.srs_progress)
        ? (extObj.srs_progress as SrsProgressMap)
        : {};
    const mergedSrs: SrsProgressMap = mode === 'merge' ? { ...readSrsProgress() } : {};
    for (const [cardId, prog] of Object.entries(incomingSrs)) {
      if (!prog || typeof prog !== 'object' || typeof prog.nextReviewAt !== 'number') continue;
      const prev = mergedSrs[cardId];
      if (!prev || (prog.lastReviewedAt || 0) >= (prev.lastReviewedAt || 0)) {
        mergedSrs[cardId] = prog;
      }
    }
    writeSrsProgress(mergedSrs);

    // 3. SM-2 自建闪卡
    const incomingCustom = Array.isArray(extObj.srs_custom_cards)
      ? extObj.srs_custom_cards.filter(
          (c): c is FlashcardItem =>
            Boolean(c) &&
            typeof c === 'object' &&
            typeof (c as FlashcardItem).id === 'string' &&
            typeof (c as FlashcardItem).question === 'string' &&
            typeof (c as FlashcardItem).answer === 'string',
        )
      : [];
    const customMap = new Map<string, FlashcardItem>();
    if (mode === 'merge') {
      for (const c of readCustomCards()) customMap.set(c.id, c);
    }
    for (const c of incomingCustom) {
      customMap.set(c.id, c);
    }
    const mergedCustom = Array.from(customMap.values());
    writeCustomCards(mergedCustom);

    // 4. SM-2 打卡统计
    if (extObj.srs_stats && typeof extObj.srs_stats === 'object' && !Array.isArray(extObj.srs_stats)) {
      const incomingStats = extObj.srs_stats as Partial<SrsDailyStats>;
      const currentStats = readSrsStats();
      const nextStats: SrsDailyStats =
        mode === 'replace'
          ? {
              streakDays: Math.max(0, Math.floor(Number(incomingStats.streakDays ?? 0))),
              lastStudyDate: typeof incomingStats.lastStudyDate === 'string' ? incomingStats.lastStudyDate : null,
              totalReviews: Math.max(0, Math.floor(Number(incomingStats.totalReviews ?? 0))),
              reviewedToday: Math.max(0, Math.floor(Number(incomingStats.reviewedToday ?? 0))),
              reviewedTodayDate:
                typeof incomingStats.reviewedTodayDate === 'string' ? incomingStats.reviewedTodayDate : null,
              studyDates: Array.isArray(incomingStats.studyDates)
                ? incomingStats.studyDates.filter((d): d is string => typeof d === 'string').slice(-365)
                : [],
            }
          : {
              streakDays: Math.max(currentStats.streakDays, Number(incomingStats.streakDays ?? 0) || 0),
              lastStudyDate:
                (incomingStats.lastStudyDate || '') > (currentStats.lastStudyDate || '')
                  ? incomingStats.lastStudyDate || null
                  : currentStats.lastStudyDate,
              totalReviews: Math.max(currentStats.totalReviews, Number(incomingStats.totalReviews ?? 0) || 0),
              reviewedToday: Math.max(currentStats.reviewedToday, Number(incomingStats.reviewedToday ?? 0) || 0),
              reviewedTodayDate:
                (incomingStats.reviewedTodayDate || '') >= (currentStats.reviewedTodayDate || '')
                  ? incomingStats.reviewedTodayDate || currentStats.reviewedTodayDate
                  : currentStats.reviewedTodayDate,
              studyDates: Array.from(
                new Set([
                  ...currentStats.studyDates,
                  ...(Array.isArray(incomingStats.studyDates)
                    ? incomingStats.studyDates.filter((d): d is string => typeof d === 'string')
                    : []),
                ]),
              )
                .sort()
                .slice(-365),
            };
      writeSrsStats(nextStats);
    }

    // 5. 路线图非专栏节点打卡
    const incomingExtra = Array.isArray(extObj.roadmap_extra_progress)
      ? extObj.roadmap_extra_progress.filter(
          (k): k is string => typeof k === 'string' && k.includes(':') && k.length >= 3 && k.length <= 128,
        )
      : [];
    const mergedExtra = Array.from(
      new Set(mode === 'merge' ? [...readRoadmapExtraKeys(), ...incomingExtra] : incomingExtra),
    ).sort();
    storage.setItem(ROADMAP_EXTRA_PROGRESS_KEY, JSON.stringify(mergedExtra));
    window.dispatchEvent(new CustomEvent(ROADMAP_PROGRESS_EVENT, { detail: { keys: mergedExtra } }));
    window.dispatchEvent(
      new CustomEvent(LEARNING_PROGRESS_EVENT, { detail: { keys: readCompletedLessonKeys() } }),
    );

    return {
      ...baseResult,
      workspaceStats: {
        memos: mergedMemos.length,
        srsTracked: Object.keys(mergedSrs).length,
        customCards: mergedCustom.length,
        roadmapExtra: mergedExtra.length,
      },
    };
  } catch {
    return baseResult;
  }
}

export {
  PASSPORT_SCHEMA,
  SRS_CUSTOM_CARDS_STORAGE_KEY,
  SRS_PROGRESS_STORAGE_KEY,
  SRS_STATS_STORAGE_KEY,
};
