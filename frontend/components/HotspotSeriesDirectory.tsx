import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  Layers,
  Search,
  SkipForward,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import {
  prefetchHotspotDetail,
  RelatedHotspotItem,
  SeriesInfo,
  SeriesLessonItem,
} from '../api/hotspots';
import type { CoreCurriculumTrackId } from '../utils/examEngine';
import {
  computeTrackProgress,
  isLessonCompleted,
  LEARNING_PROGRESS_EVENT,
  readCompletedLessonKeys,
} from '../utils/learningProgress';
import { readAllReadingPositions } from '../utils/readingPosition';
import {
  ROADMAP_PROGRESS_EVENT,
  readRoadmapExtraKeys,
} from '../utils/studyCalendar';

export interface HotspotSeriesDirectoryProps {
  currentHotspotId: number;
  seriesInfo?: SeriesInfo | null;
  relatedHotspots?: RelatedHotspotItem[];
}

export const SERIES_FILTER_MIN_ITEMS = 6;
export const CURRICULUM_CERTS_STORAGE_KEY = 'devlog:curriculum-certs:v1';
const EXAM_PASS_THRESHOLD_PCT = 80;

const CORE_TRACK_IDS: readonly CoreCurriculumTrackId[] = [
  'embodied-zero-to-vla',
  'agent-engineering',
  'llm-arch-inference',
  'rl-post-training',
  'multimodal-world-models',
] as const;

export interface CurriculumCertBadgeSummary {
  trackId: CoreCurriculumTrackId;
  certId: string;
  scorePct: number;
  gradeTier: string;
}

export type CurriculumCertBadgeMap = Partial<
  Record<CoreCurriculumTrackId, CurriculumCertBadgeSummary>
>;

/**
 * 轻量只读解析 localStorage['devlog:curriculum-certs:v1']（损坏 JSON 自动容错），
 * 避免在 HotspotDetail 文章首屏静态引入 94kB 的 examEngine 题库与证书 SVG 引擎。
 */
export function readCurriculumCertBadges(): CurriculumCertBadgeMap {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(CURRICULUM_CERTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: CurriculumCertBadgeMap = {};
    for (const trackId of CORE_TRACK_IDS) {
      const rec = (parsed as Record<string, unknown>)[trackId];
      if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
      const obj = rec as Record<string, unknown>;
      const scorePct = Math.round(Number(obj.scorePct));
      if (!Number.isFinite(scorePct) || scorePct < EXAM_PASS_THRESHOLD_PCT || scorePct > 100) {
        continue;
      }
      const certId = typeof obj.certId === 'string' && obj.certId.trim() ? obj.certId.trim() : '';
      const gradeTier =
        typeof obj.gradeTier === 'string' && obj.gradeTier.trim()
          ? obj.gradeTier.trim()
          : '通关认证';
      result[trackId] = { trackId, certId, scorePct, gradeTier };
    }
    return result;
  } catch {
    return {};
  }
}

const DIFFICULTY_LABELS: Record<string, { label: string; tone: string }> = {
  beginner: {
    label: '零基础',
    tone: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/70 dark:border-emerald-500/25',
  },
  intermediate: {
    label: '进阶',
    tone: 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-200/70 dark:border-sky-500/25',
  },
  advanced: {
    label: '深入',
    tone: 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200/70 dark:border-amber-500/25',
  },
};

const CORE_TRACK_SET = new Set<string>(CORE_TRACK_IDS);

const CURRICULUM_TRACK_ALIAS_RULES: ReadonlyArray<{
  trackId: CoreCurriculumTrackId;
  patterns: ReadonlyArray<RegExp>;
}> = [
  {
    trackId: 'embodied-zero-to-vla',
    patterns: [/embodied[-_ ]?zero[-_ ]?to[-_ ]?vla/i, /\bvla\b/i, /具身智能/],
  },
  {
    trackId: 'agent-engineering',
    patterns: [/agent(?:ic)?[-_ ]?(?:engineering|system|harness)/i, /agent\s*系统工程/i, /agent\s*工程/i, /智能体工程/],
  },
  {
    trackId: 'llm-arch-inference',
    patterns: [/llm[-_ ]?(?:arch|inference)/i, /大模型架构/, /推理加速/],
  },
  {
    trackId: 'rl-post-training',
    patterns: [/rl[-_ ]?post[-_ ]?training/i, /强化学习与后训练/, /后训练对齐/],
  },
  {
    trackId: 'multimodal-world-models',
    patterns: [/multimodal[-_ ]?world[-_ ]?models?/i, /多模态与世界模型/, /世界模型/],
  },
];

/**
 * 将专栏 series_key / series_title 精确映射到 5 大认证统考 track slug。
 * 非 5 大教学专栏的自定义系列返回 null，避免误挂统考入口。
 */
export function resolveCurriculumExamTrack(
  seriesKey?: string | null,
  seriesTitle?: string | null,
): CoreCurriculumTrackId | null {
  const cleanKey = String(seriesKey || '').trim().toLowerCase();
  if (cleanKey && CORE_TRACK_SET.has(cleanKey)) {
    return cleanKey as CoreCurriculumTrackId;
  }

  const probe = `${cleanKey} ${String(seriesTitle || '').trim()}`.trim();
  if (!probe) return null;

  for (const rule of CURRICULUM_TRACK_ALIAS_RULES) {
    if (rule.patterns.some((re) => re.test(probe))) {
      return rule.trackId;
    }
  }
  return null;
}

/** 生成直达 /deck 专栏认证统考（或已获证书查看页）的深链 URL */
export function buildCurriculumExamUrl(trackId: CoreCurriculumTrackId): string {
  return `/deck?mode=exam&track=${encodeURIComponent(trackId)}`;
}

export interface HotspotSeriesLessonEntry {
  lesson: SeriesLessonItem;
  order: number;
}

export interface HotspotSeriesStudyStats {
  totalLessons: number;
  readCount: number;
  readPercent: number;
  readLessonIds: Set<number>;
  nextUnreadLesson: HotspotSeriesLessonEntry | null;
  allRead: boolean;
}

/** 过滤专栏讲次目录（支持按讲次标题或讲号 0ms 瞬时筛选，同时保留原始讲号） */
export function filterHotspotSeriesLessons(
  lessons: ReadonlyArray<SeriesLessonItem>,
  query: string,
): HotspotSeriesLessonEntry[] {
  const indexed = lessons.map((lesson, idx) => ({
    lesson,
    order: lesson.lesson_order ?? idx + 1,
  }));
  const trimmed = String(query || '').trim().toLowerCase();
  if (!trimmed) return indexed;

  return indexed.filter(({ lesson, order }) => {
    const title = String(lesson.title || '').toLowerCase();
    const orderTag = `第${order}讲`;
    return (
      title.includes(trimmed) ||
      orderTag.includes(trimmed) ||
      String(order) === trimmed
    );
  });
}

/** 只读读取热点文章的阅读续读百分比映射（损坏 JSON 自动容错） */
export function readHotspotReadingPercentMap(): Map<number, number> {
  const map = new Map<number, number>();
  for (const entry of readAllReadingPositions()) {
    if (!entry.key.startsWith('hotspot:')) continue;
    const id = Number(entry.key.slice('hotspot:'.length));
    if (Number.isInteger(id) && id > 0 && Number.isFinite(entry.percent)) {
      map.set(id, entry.percent);
    }
  }
  return map;
}

/**
 * 计算教学专栏实时研读进度、每讲掌握集合与智能「下一未读讲」推荐。
 * 优先按当前讲之后顺延推荐下一未读讲；若后半程均已读则自动回绕查找最早未读讲。
 */
export function computeHotspotSeriesStudyStats(
  seriesInfo: SeriesInfo | null | undefined,
  currentHotspotId: number,
  completedLessonKeys: Iterable<string>,
  roadmapExtraKeys: Iterable<string> = [],
): HotspotSeriesStudyStats {
  if (!seriesInfo || !seriesInfo.series_key) {
    return {
      totalLessons: 0,
      readCount: 0,
      readPercent: 0,
      readLessonIds: new Set<number>(),
      nextUnreadLesson: null,
      allRead: false,
    };
  }

  const lessons = Array.isArray(seriesInfo.lessons) ? seriesInfo.lessons : [];
  const totalLessons = Math.max(
    seriesInfo.total_lessons || 0,
    lessons.length,
    seriesInfo.published_count || 0,
    1,
  );
  const completedSet =
    completedLessonKeys instanceof Set ? completedLessonKeys : new Set(completedLessonKeys);
  const roadmapSet =
    roadmapExtraKeys instanceof Set ? roadmapExtraKeys : new Set(roadmapExtraKeys);

  const readLessonIds = new Set<number>();
  const matchedOrders = new Set<number>();

  // 合并 learningProgress.ts 的专栏级打卡进度（兼容尚未全部发布但已打卡的讲次）
  const trackSummary = computeTrackProgress(seriesInfo.series_key, totalLessons, completedSet);
  const prefix = `${String(seriesInfo.series_key).trim()}:`;
  for (const key of completedSet) {
    if (typeof key !== 'string' || !key.startsWith(prefix)) continue;
    const order = Number(key.slice(prefix.length));
    if (Number.isInteger(order) && order >= 1 && order <= totalLessons) {
      matchedOrders.add(order);
    }
  }

  const indexedLessons: HotspotSeriesLessonEntry[] = lessons.map((lesson, idx) => ({
    lesson,
    order: lesson.lesson_order ?? idx + 1,
  }));

  for (const { lesson, order } of indexedLessons) {
    const masteredByCurriculum = isLessonCompleted(seriesInfo.series_key, order, completedSet);
    const masteredByRoadmap = roadmapSet.has(`hotspot:${lesson.id}`);
    if (masteredByCurriculum || masteredByRoadmap) {
      readLessonIds.add(lesson.id);
      if (order >= 1 && order <= totalLessons) {
        matchedOrders.add(order);
      }
    }
  }

  const readCount = Math.min(totalLessons, Math.max(trackSummary.completed, matchedOrders.size));
  const readPercent = Math.min(100, Math.round((readCount / totalLessons) * 100));

  // 智能推荐下一未读讲：先顺延当前讲之后，再从头回绕，跳过当前正在看的讲次
  const currentIdx = indexedLessons.findIndex((item) => item.lesson.id === currentHotspotId);
  let nextUnreadLesson: HotspotSeriesLessonEntry | null = null;
  if (indexedLessons.length > 0) {
    const searchOrder: HotspotSeriesLessonEntry[] =
      currentIdx >= 0
        ? [...indexedLessons.slice(currentIdx + 1), ...indexedLessons.slice(0, currentIdx)]
        : indexedLessons;
    nextUnreadLesson =
      searchOrder.find(
        (entry) => entry.lesson.id !== currentHotspotId && !readLessonIds.has(entry.lesson.id),
      ) ?? null;
  }

  return {
    totalLessons,
    readCount,
    readPercent,
    readLessonIds,
    nextUnreadLesson,
    allRead: totalLessons > 0 && readCount >= totalLessons,
  };
}

const HotspotSeriesDirectory: React.FC<HotspotSeriesDirectoryProps> = ({
  currentHotspotId,
  seriesInfo,
  relatedHotspots = [],
}) => {
  // React #310 铁律：全部 Hook 严格声明于组件顶层、任何早返回之前
  const [completedLessonKeys, setCompletedLessonKeys] = useState<string[]>(() =>
    readCompletedLessonKeys(),
  );
  const [roadmapExtraKeys, setRoadmapExtraKeys] = useState<string[]>(() => readRoadmapExtraKeys());
  const [readingPercentMap, setReadingPercentMap] = useState<Map<number, number>>(() =>
    readHotspotReadingPercentMap(),
  );
  const [curriculumCerts, setCurriculumCerts] = useState<CurriculumCertBadgeMap>(() =>
    readCurriculumCertBadges(),
  );
  const [filterQuery, setFilterQuery] = useState('');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncAll = () => {
      setCompletedLessonKeys(readCompletedLessonKeys());
      setRoadmapExtraKeys(readRoadmapExtraKeys());
      setReadingPercentMap(readHotspotReadingPercentMap());
      setCurriculumCerts(readCurriculumCertBadges());
    };
    syncAll();
    window.addEventListener(LEARNING_PROGRESS_EVENT, syncAll);
    window.addEventListener(ROADMAP_PROGRESS_EVENT, syncAll);
    window.addEventListener('storage', syncAll);
    window.addEventListener('focus', syncAll);
    return () => {
      window.removeEventListener(LEARNING_PROGRESS_EVENT, syncAll);
      window.removeEventListener(ROADMAP_PROGRESS_EVENT, syncAll);
      window.removeEventListener('storage', syncAll);
      window.removeEventListener('focus', syncAll);
    };
  }, []);

  useEffect(() => {
    setFilterQuery('');
  }, [seriesInfo?.series_key]);

  const lessons = useMemo(
    () => (Array.isArray(seriesInfo?.lessons) ? seriesInfo.lessons : []),
    [seriesInfo],
  );

  const studyStats = useMemo(
    () =>
      computeHotspotSeriesStudyStats(
        seriesInfo,
        currentHotspotId,
        completedLessonKeys,
        roadmapExtraKeys,
      ),
    [seriesInfo, currentHotspotId, completedLessonKeys, roadmapExtraKeys],
  );

  const showQuickFilter = lessons.length >= SERIES_FILTER_MIN_ITEMS;

  const filteredLessons = useMemo(
    () => (showQuickFilter ? filterHotspotSeriesLessons(lessons, filterQuery) : filterHotspotSeriesLessons(lessons, '')),
    [lessons, filterQuery, showQuickFilter],
  );

  const examTrackId = useMemo(
    () => resolveCurriculumExamTrack(seriesInfo?.series_key, seriesInfo?.series_title),
    [seriesInfo?.series_key, seriesInfo?.series_title],
  );

  const earnedCert: CurriculumCertBadgeSummary | null = useMemo(
    () => (examTrackId ? curriculumCerts[examTrackId] ?? null : null),
    [examTrackId, curriculumCerts],
  );

  const examUrl = useMemo(
    () => (examTrackId ? buildCurriculumExamUrl(examTrackId) : null),
    [examTrackId],
  );

  const hasSeries = Boolean(seriesInfo && seriesInfo.series_key);
  const hasRelated = Array.isArray(relatedHotspots) && relatedHotspots.length > 0;

  if (!hasSeries && !hasRelated) {
    return null;
  }

  const publishedCount = seriesInfo?.published_count || lessons.length || 0;
  const trimmedFilter = filterQuery.trim();

  return (
    <div className="space-y-4">
      {hasSeries && seriesInfo && (
        <section
          aria-label="教学专栏目录"
          className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 space-y-3.5"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                <BookOpen className="w-3.5 h-3.5" />
                系统教学专栏
              </div>
              <Link
                to={`/hotspots?series_key=${encodeURIComponent(seriesInfo.series_key)}`}
                className="mt-1 block text-sm font-bold text-slate-900 dark:text-white hover:text-primary-600 dark:hover:text-primary-400 leading-snug no-underline hover:no-underline transition-colors"
              >
                {seriesInfo.series_title}
              </Link>
            </div>
            <span className="shrink-0 rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
              {publishedCount}/{seriesInfo.total_lessons || publishedCount} 讲
            </span>
          </div>

          {/* 实时通关进度条 */}
          <div className="space-y-1.5" data-testid="hotspot-series-progress">
            <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
              <span className="font-medium text-slate-700 dark:text-slate-200">
                已研读 {studyStats.readCount} / {studyStats.totalLessons} 讲 ({studyStats.readPercent}%)
              </span>
              {studyStats.allRead && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 px-1.5 py-px text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                  已通关
                </span>
              )}
            </div>
            <div
              role="progressbar"
              aria-label="专栏研读通关进度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={studyStats.readPercent}
              className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${studyStats.readPercent}%` }}
              />
            </div>
          </div>

          {/* 智能「⏭ 跳至下一未读讲」快捷按钮 */}
          {studyStats.nextUnreadLesson ? (
            <Link
              to={`/hotspots/${studyStats.nextUnreadLesson.lesson.id}`}
              onMouseEnter={() => prefetchHotspotDetail(studyStats.nextUnreadLesson!.lesson.id)}
              onFocus={() => prefetchHotspotDetail(studyStats.nextUnreadLesson!.lesson.id)}
              data-testid="hotspot-next-unread-btn"
              className="flex items-center gap-2 rounded-lg border border-primary-200/80 dark:border-primary-500/30 bg-primary-50/70 dark:bg-primary-500/10 px-3 py-2 text-xs hover:border-primary-300 dark:hover:border-primary-400/50 hover:bg-primary-50 dark:hover:bg-primary-500/15 transition-colors no-underline hover:no-underline group"
            >
              <SkipForward className="w-3.5 h-3.5 shrink-0 text-primary-600 dark:text-primary-400" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-primary-700 dark:text-primary-300 leading-tight">
                  ⏭ 跳至下一未读讲 · 第{studyStats.nextUnreadLesson.order}讲
                </div>
                <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400 line-clamp-1">
                  {studyStats.nextUnreadLesson.lesson.title}
                </div>
              </div>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-primary-500/80 group-hover:translate-x-0.5 transition-transform" />
            </Link>
          ) : (
            studyStats.allRead && (
              <div
                data-testid="hotspot-series-all-read"
                className="flex items-center gap-2 rounded-lg border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 px-3 py-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
              >
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>本专栏全部讲次均已研读掌握，欢迎参加认证统考检验成果</span>
              </div>
            )
          )}

          {/* >= 6 讲时启用 0ms 章节关键词快筛 */}
          {showQuickFilter && (
            <div className="space-y-1">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={filterQuery}
                  onChange={(e) => setFilterQuery(e.target.value)}
                  placeholder="快筛讲次标题或讲号..."
                  aria-label="按讲次标题筛选目录"
                  data-testid="hotspot-series-filter-input"
                  className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-950/60 pl-8 pr-7 py-1.5 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-400 dark:focus:border-primary-500 transition-colors"
                />
                {trimmedFilter && (
                  <button
                    type="button"
                    onClick={() => setFilterQuery('')}
                    aria-label="清空讲次筛选"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {trimmedFilter && (
                <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 tabular-nums px-0.5">
                  <span>
                    匹配 {filteredLessons.length} / {lessons.length} 讲
                  </span>
                  <button
                    type="button"
                    onClick={() => setFilterQuery('')}
                    className="text-primary-600 dark:text-primary-400 hover:underline"
                  >
                    显示全部
                  </button>
                </div>
              )}
            </div>
          )}

          {lessons.length > 0 && (
            <nav aria-label="专栏讲次列表" className="max-h-64 overflow-y-auto pr-1 space-y-1">
              {filteredLessons.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
                  <div>未找到包含「{trimmedFilter}」的讲次</div>
                  <button
                    type="button"
                    onClick={() => setFilterQuery('')}
                    className="text-[11px] font-medium text-primary-600 dark:text-primary-400 hover:underline"
                  >
                    清空关键词
                  </button>
                </div>
              ) : (
                filteredLessons.map(({ lesson, order }) => {
                  const isCurrent = lesson.id === currentHotspotId;
                  const isRead = studyStats.readLessonIds.has(lesson.id);
                  const readingPct = !isRead ? readingPercentMap.get(lesson.id) ?? null : null;
                  const diffMeta = lesson.difficulty_level
                    ? DIFFICULTY_LABELS[lesson.difficulty_level.toLowerCase()]
                    : null;

                  return (
                    <Link
                      key={lesson.id}
                      to={`/hotspots/${lesson.id}`}
                      onMouseEnter={() => prefetchHotspotDetail(lesson.id)}
                      onFocus={() => prefetchHotspotDetail(lesson.id)}
                      aria-current={isCurrent ? 'page' : undefined}
                      data-lesson-id={lesson.id}
                      data-mastered={isRead ? 'true' : 'false'}
                      className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors no-underline hover:no-underline ${
                        isCurrent
                          ? 'border-primary-200/90 dark:border-primary-500/35 bg-primary-50/90 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 font-semibold'
                          : 'border-transparent hover:border-slate-200/80 dark:hover:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <span
                        className={`shrink-0 mt-0.5 inline-flex items-center justify-center min-w-[2.25rem] px-1 py-0.5 rounded text-[10px] font-mono tabular-nums ${
                          isCurrent
                            ? 'bg-primary-600 text-white dark:bg-primary-500'
                            : isRead
                              ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        第{order}讲
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="line-clamp-2 leading-snug">{lesson.title}</div>
                        {(diffMeta || readingPct !== null) && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            {diffMeta && (
                              <span
                                className={`inline-block rounded border px-1.5 py-px text-[10px] font-medium ${diffMeta.tone}`}
                              >
                                {diffMeta.label}
                              </span>
                            )}
                            {readingPct !== null && (
                              <span className="inline-block rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-px text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                                读至 {readingPct}%
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      {isRead && (
                        <span
                          title="已研读掌握"
                          aria-label="已研读"
                          data-testid={`lesson-mastered-badge-${lesson.id}`}
                          className="shrink-0 mt-0.5 inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-100 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-300/80 dark:border-emerald-500/40 text-[10px] font-bold leading-none"
                        >
                          ✓
                        </span>
                      )}
                    </Link>
                  );
                })
              )}
            </nav>
          )}

          {(seriesInfo.prev_lesson || seriesInfo.next_lesson) && (
            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              {seriesInfo.prev_lesson ? (
                <Link
                  to={`/hotspots/${seriesInfo.prev_lesson.id}`}
                  onMouseEnter={() => prefetchHotspotDetail(seriesInfo.prev_lesson!.id)}
                  className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors no-underline hover:no-underline"
                >
                  <div className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                    <ChevronLeft className="w-3 h-3" />
                    上一讲
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 line-clamp-1">
                    {seriesInfo.prev_lesson.title}
                  </div>
                </Link>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-200/70 dark:border-slate-800 px-2.5 py-2 text-[11px] text-slate-400 dark:text-slate-600 flex items-center">
                  已是第一讲
                </div>
              )}

              {seriesInfo.next_lesson ? (
                <Link
                  to={`/hotspots/${seriesInfo.next_lesson.id}`}
                  onMouseEnter={() => prefetchHotspotDetail(seriesInfo.next_lesson!.id)}
                  className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-2 text-right hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors no-underline hover:no-underline"
                >
                  <div className="inline-flex items-center justify-end gap-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                    下一讲
                    <ChevronRight className="w-3 h-3" />
                  </div>
                  <div className="mt-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 line-clamp-1">
                    {seriesInfo.next_lesson.title}
                  </div>
                </Link>
              ) : (
                <div className="rounded-lg border border-dashed border-slate-200/70 dark:border-slate-800 px-2.5 py-2 text-right text-[11px] text-slate-400 dark:text-slate-600 flex items-center justify-end">
                  已是最新一讲
                </div>
              )}
            </div>
          )}

          {/* 🎓 本专栏认证统考 & 荣誉证书直通车 */}
          {examTrackId && examUrl && (
            <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
              {earnedCert ? (
                <Link
                  to={examUrl}
                  data-testid="curriculum-exam-cta"
                  data-certified="true"
                  className="flex items-start gap-2.5 rounded-lg border border-amber-300/80 dark:border-amber-500/40 bg-gradient-to-r from-amber-50/90 via-emerald-50/60 to-amber-50/70 dark:from-amber-500/15 dark:via-emerald-500/10 dark:to-amber-500/10 px-3 py-2.5 hover:border-amber-400 dark:hover:border-amber-400/60 transition-colors no-underline hover:no-underline group"
                >
                  <Trophy className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-amber-900 dark:text-amber-200 leading-snug">
                      🏆 已获本专栏荣誉认证 ({earnedCert.scorePct}% · 查看证书)
                    </div>
                    <div className="mt-0.5 text-[10px] text-amber-800/80 dark:text-amber-300/80 font-mono truncate">
                      {earnedCert.gradeTier}
                      {earnedCert.certId ? ` · ${earnedCert.certId}` : ''}
                    </div>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600/80 dark:text-amber-400/80 group-hover:translate-x-0.5 transition-transform" />
                </Link>
              ) : (
                <Link
                  to={examUrl}
                  data-testid="curriculum-exam-cta"
                  data-certified="false"
                  className="flex items-start gap-2.5 rounded-lg border border-indigo-200/90 dark:border-indigo-500/35 bg-gradient-to-r from-indigo-50/80 to-sky-50/70 dark:from-indigo-500/15 dark:to-sky-500/10 px-3 py-2.5 hover:border-indigo-300 dark:hover:border-indigo-400/60 transition-colors no-underline hover:no-underline group"
                >
                  <GraduationCap className="w-4 h-4 shrink-0 mt-0.5 text-indigo-600 dark:text-indigo-400" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-indigo-800 dark:text-indigo-200 leading-snug">
                      🎓 挑战本专栏 12 题通关认证统考 →
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-600 dark:text-slate-400">
                      {studyStats.allRead
                        ? '全专栏已研读完，立即验收领取专属荣誉证书'
                        : '15 分钟限时测验 · ≥80% 领取专属赛博荣誉证书'}
                    </div>
                  </div>
                </Link>
              )}
            </div>
          )}
        </section>
      )}

      {hasRelated && (
        <section
          aria-label="站内延伸实战案例"
          className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Sparkles className="w-3.5 h-3.5 text-primary-500" />
              站内延伸实战案例
            </span>
            <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums">
              {relatedHotspots.length}
            </span>
          </div>

          <div className="space-y-2">
            {relatedHotspots.map((item) => (
              <Link
                key={item.id}
                to={`/hotspots/${item.id}`}
                onMouseEnter={() => prefetchHotspotDetail(item.id)}
                onFocus={() => prefetchHotspotDetail(item.id)}
                className="block rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3 py-2.5 hover:border-primary-300 dark:hover:border-primary-500/50 transition-colors no-underline hover:no-underline group"
              >
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 group-hover:text-primary-600 dark:group-hover:text-primary-400 line-clamp-2 leading-snug transition-colors">
                  {item.title}
                </div>
                {(item.primary_category || item.topic_tag) && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                    {item.primary_category && (
                      <span className="inline-flex items-center gap-1 rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-1.5 py-0.5">
                        <Layers className="w-2.5 h-2.5 text-slate-400" />
                        {item.primary_category}
                      </span>
                    )}
                    {item.topic_tag && (
                      <span className="rounded bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-1.5 py-0.5">
                        #{item.topic_tag}
                      </span>
                    )}
                  </div>
                )}
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};

export default HotspotSeriesDirectory;
