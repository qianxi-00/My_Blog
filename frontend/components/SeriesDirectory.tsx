import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Check, ChevronRight, Search, SkipForward, X } from 'lucide-react';
import {
  ArticleSeriesItem,
  getSeriesArticles,
  prefetchArticleDetail,
} from '../api/articles';
import { readRecentVisits } from '../utils/commandHistory';
import { readAllReadingPositions } from '../utils/readingPosition';
import {
  ROADMAP_PROGRESS_EVENT,
  readRoadmapExtraKeys,
} from '../utils/studyCalendar';

export interface SeriesDirectoryProps {
  currentArticleId: number;
  category: string;
}

export const ARTICLE_SERIES_FILTER_MIN_ITEMS = 6;

export interface ArticleReadSignals {
  roadmapExtraKeys: Set<string>;
  readingPercentById: Map<number, number>;
  visitedPaths: Set<string>;
}

export interface ArticleSeriesEntry {
  item: ArticleSeriesItem;
  order: number;
}

export interface ArticleSeriesStudyStats {
  totalCount: number;
  readCount: number;
  readPercent: number;
  readArticleIds: Set<number>;
  nextUnreadArticle: ArticleSeriesEntry | null;
  allRead: boolean;
}

/**
 * 只读聚合原创文章的本地阅读/通关信号（路线图打卡 + 续读进度 + 最近浏览），
 * 所有存储层均内置损坏 JSON 自动容错，绝不写回 localStorage。
 */
export function readArticleReadSignals(): ArticleReadSignals {
  const roadmapExtraKeys = new Set<string>(readRoadmapExtraKeys());
  const readingPercentById = new Map<number, number>();
  for (const entry of readAllReadingPositions()) {
    if (!entry.key.startsWith('article:')) continue;
    const id = Number(entry.key.slice('article:'.length));
    if (Number.isInteger(id) && id > 0 && Number.isFinite(entry.percent)) {
      readingPercentById.set(id, entry.percent);
    }
  }

  const visitedPaths = new Set<string>();
  for (const visit of readRecentVisits()) {
    if (visit.type === 'article' && visit.path) {
      visitedPaths.add(visit.path);
    }
  }

  return {
    roadmapExtraKeys,
    readingPercentById,
    visitedPaths,
  };
}

/** 判断某篇原创系列文章是否已被研读/标记掌握 */
export function isSeriesArticleRead(
  item: Pick<ArticleSeriesItem, 'id' | 'slug'>,
  signals: ArticleReadSignals,
): boolean {
  if (signals.roadmapExtraKeys.has(`article:${item.id}`)) return true;
  if (signals.readingPercentById.has(item.id)) return true;
  if (signals.visitedPaths.has(`/articles/${item.id}`)) return true;
  if (item.slug && signals.visitedPaths.has(`/article/${item.slug}`)) return true;
  return false;
}

/** 0ms 过滤原创系列目录（支持按标题与序号定位） */
export function filterArticleSeriesItems(
  series: ReadonlyArray<ArticleSeriesItem>,
  query: string,
): ArticleSeriesEntry[] {
  const indexed = series.map((item, idx) => ({ item, order: idx + 1 }));
  const trimmed = String(query || '').trim().toLowerCase();
  if (!trimmed) return indexed;

  return indexed.filter(({ item, order }) => {
    const title = String(item.title || '').toLowerCase();
    return (
      title.includes(trimmed) ||
      `第${order}讲`.includes(trimmed) ||
      `第${order}篇`.includes(trimmed) ||
      String(order) === trimmed
    );
  });
}

/**
 * 计算原创系列目录实时研读进度与智能「下一未读讲」推荐。
 * 优先从当前文章之后顺延推荐下一未读篇，若后半程已读则回绕查找最早未读篇。
 */
export function computeArticleSeriesStudyStats(
  series: ReadonlyArray<ArticleSeriesItem>,
  currentArticleId: number,
  signals: ArticleReadSignals,
): ArticleSeriesStudyStats {
  const totalCount = series.length;
  if (totalCount === 0) {
    return {
      totalCount: 0,
      readCount: 0,
      readPercent: 0,
      readArticleIds: new Set<number>(),
      nextUnreadArticle: null,
      allRead: false,
    };
  }

  const indexed: ArticleSeriesEntry[] = series.map((item, idx) => ({ item, order: idx + 1 }));
  const readArticleIds = new Set<number>();
  for (const { item } of indexed) {
    if (isSeriesArticleRead(item, signals)) {
      readArticleIds.add(item.id);
    }
  }

  const readCount = readArticleIds.size;
  const readPercent = Math.min(100, Math.round((readCount / totalCount) * 100));

  const currentIdx = indexed.findIndex((entry) => entry.item.id === currentArticleId);
  const searchOrder: ArticleSeriesEntry[] =
    currentIdx >= 0
      ? [...indexed.slice(currentIdx + 1), ...indexed.slice(0, currentIdx)]
      : indexed;

  const nextUnreadArticle =
    searchOrder.find(
      (entry) => entry.item.id !== currentArticleId && !readArticleIds.has(entry.item.id),
    ) ?? null;

  return {
    totalCount,
    readCount,
    readPercent,
    readArticleIds,
    nextUnreadArticle,
    allRead: totalCount > 0 && readCount >= totalCount,
  };
}

function buildArticleHref(item: Pick<ArticleSeriesItem, 'id' | 'slug'>): string {
  return item.slug ? `/article/${item.slug}` : `/articles/${item.id}`;
}

/**
 * 原创系列文章闯关导航舱组件
 * 展示同分类下的所有已发布文章，同步本地研读进度、下一未读推荐与 >=6 篇关键词快筛
 */
const SeriesDirectory: React.FC<SeriesDirectoryProps> = ({ currentArticleId, category }) => {
  // React #310 铁律：全部 Hook 严格声明于组件顶层、任何早返回之前
  const [series, setSeries] = useState<ArticleSeriesItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [readSignals, setReadSignals] = useState<ArticleReadSignals>(() => readArticleReadSignals());
  const [filterQuery, setFilterQuery] = useState('');

  useEffect(() => {
    let cancelled = false;
    setFilterQuery('');

    const fetchSeries = async () => {
      if (!category) {
        if (!cancelled) {
          setSeries([]);
          setLoading(false);
        }
        return;
      }
      setLoading(true);
      try {
        const data = await getSeriesArticles(category);
        if (!cancelled) {
          setSeries(Array.isArray(data) ? data : []);
        }
      } catch (error) {
        console.error('Failed to fetch series articles:', error);
        if (!cancelled) {
          setSeries([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    fetchSeries();
    return () => {
      cancelled = true;
    };
  }, [category]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncSignals = () => setReadSignals(readArticleReadSignals());
    syncSignals();
    window.addEventListener(ROADMAP_PROGRESS_EVENT, syncSignals);
    window.addEventListener('storage', syncSignals);
    window.addEventListener('focus', syncSignals);
    return () => {
      window.removeEventListener(ROADMAP_PROGRESS_EVENT, syncSignals);
      window.removeEventListener('storage', syncSignals);
      window.removeEventListener('focus', syncSignals);
    };
  }, []);

  const studyStats = useMemo(
    () => computeArticleSeriesStudyStats(series, currentArticleId, readSignals),
    [series, currentArticleId, readSignals],
  );

  const showQuickFilter = series.length >= ARTICLE_SERIES_FILTER_MIN_ITEMS;

  const filteredSeries = useMemo(
    () =>
      showQuickFilter
        ? filterArticleSeriesItems(series, filterQuery)
        : filterArticleSeriesItems(series, ''),
    [series, filterQuery, showQuickFilter],
  );

  // 仅当同分类下有多于一篇文章时才显示
  if (loading && series.length === 0) return null;
  if (series.length <= 1) return null;

  const trimmedFilter = filterQuery.trim();

  return (
    <section
      aria-label="系列文章目录"
      className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 space-y-3.5 transition-colors"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-primary-600 dark:text-primary-400">
            <BookOpen className="w-3.5 h-3.5" />
            系列文章
          </div>
          <h3 className="mt-1 text-sm font-bold text-slate-900 dark:text-white leading-snug truncate">
            {category}
          </h3>
        </div>
        <span className="shrink-0 rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
          {series.length} 讲
        </span>
      </div>

      {/* 实时通关进度条 */}
      <div className="space-y-1.5" data-testid="article-series-progress">
        <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
          <span className="font-medium text-slate-700 dark:text-slate-200">
            已研读 {studyStats.readCount} / {studyStats.totalCount} 讲 ({studyStats.readPercent}%)
          </span>
          {studyStats.allRead && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200/80 dark:border-emerald-500/30 px-1.5 py-px text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              已通关
            </span>
          )}
        </div>
        <div
          role="progressbar"
          aria-label="系列文章研读进度"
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
      {studyStats.nextUnreadArticle ? (
        <Link
          to={buildArticleHref(studyStats.nextUnreadArticle.item)}
          onMouseEnter={() => prefetchArticleDetail(studyStats.nextUnreadArticle!.item.id)}
          onFocus={() => prefetchArticleDetail(studyStats.nextUnreadArticle!.item.id)}
          data-testid="article-next-unread-btn"
          className="flex items-center gap-2 rounded-lg border border-primary-200/80 dark:border-primary-500/30 bg-primary-50/70 dark:bg-primary-500/10 px-3 py-2 text-xs hover:border-primary-300 dark:hover:border-primary-400/50 hover:bg-primary-50 dark:hover:bg-primary-500/15 transition-colors no-underline hover:no-underline group"
        >
          <SkipForward className="w-3.5 h-3.5 shrink-0 text-primary-600 dark:text-primary-400" />
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-primary-700 dark:text-primary-300 leading-tight">
              ⏭ 跳至下一未读讲 · 第{studyStats.nextUnreadArticle.order}讲
            </div>
            <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400 line-clamp-1">
              {studyStats.nextUnreadArticle.item.title}
            </div>
          </div>
          <ChevronRight className="w-3.5 h-3.5 shrink-0 text-primary-500/80 group-hover:translate-x-0.5 transition-transform" />
        </Link>
      ) : (
        studyStats.allRead && (
          <div
            data-testid="article-series-all-read"
            className="flex items-center gap-2 rounded-lg border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-emerald-500/10 px-3 py-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-300"
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>本系列全部文章均已研读完成</span>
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
              placeholder="快筛章节标题或序号..."
              aria-label="按文章标题筛选系列目录"
              data-testid="article-series-filter-input"
              className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-950/60 pl-8 pr-7 py-1.5 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-400 dark:focus:border-primary-500 transition-colors"
            />
            {trimmedFilter && (
              <button
                type="button"
                onClick={() => setFilterQuery('')}
                aria-label="清空系列筛选"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {trimmedFilter && (
            <div className="flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 tabular-nums px-0.5">
              <span>
                匹配 {filteredSeries.length} / {series.length} 讲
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

      <nav aria-label="系列文章列表" className="space-y-1 text-xs max-h-[40vh] overflow-y-auto pr-1 custom-scrollbar">
        {filteredSeries.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
            <div>未找到包含「{trimmedFilter}」的章节</div>
            <button
              type="button"
              onClick={() => setFilterQuery('')}
              className="text-[11px] font-medium text-primary-600 dark:text-primary-400 hover:underline"
            >
              清空关键词
            </button>
          </div>
        ) : (
          filteredSeries.map(({ item, order }) => {
            const isCurrent = currentArticleId === item.id;
            const isRead = studyStats.readArticleIds.has(item.id);
            const readingPct =
              !readSignals.roadmapExtraKeys.has(`article:${item.id}`)
                ? readSignals.readingPercentById.get(item.id) ?? null
                : null;

            return (
              <Link
                key={item.id}
                to={buildArticleHref(item)}
                onMouseEnter={() => prefetchArticleDetail(item.id)}
                onFocus={() => prefetchArticleDetail(item.id)}
                aria-current={isCurrent ? 'page' : undefined}
                data-article-id={item.id}
                data-mastered={isRead ? 'true' : 'false'}
                className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 transition-colors no-underline hover:no-underline ${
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
                  <div className="line-clamp-2 leading-snug">{item.title}</div>
                  {readingPct !== null && (
                    <span className="mt-1 inline-block rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-px text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                      读至 {readingPct}%
                    </span>
                  )}
                </div>
                {isRead && (
                  <span
                    title="已研读掌握"
                    aria-label="已研读"
                    data-testid={`article-mastered-badge-${item.id}`}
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
    </section>
  );
};

export default SeriesDirectory;
