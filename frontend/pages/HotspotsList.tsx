import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Icons } from '../components/Icons';
import AiHotRankCard from '../components/AiHotRankCard';
import { EmptyState } from '../components/Shared';
import { CardSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import {
  getFeaturedHotspots,
  getHotspots,
  getHotspotsMeta,
  getLearningPaths,
  HotTopicListItem,
  HotTopicMeta,
  HotspotSort,
  LearningPath,
  LearningPathOverview,
  prefetchHotspotDetail,
} from '../api/hotspots';
import JsonLdSchema, {
  buildCollectionPageJsonLd,
  buildCourseJsonLd,
  getSiteOrigin,
} from '../components/JsonLdSchema';
import { DEFAULT_SITE_TITLE } from '../utils/pageMeta';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_TABS, useMotion } from '../components/motion';
import {
  DiscoveryProgressSnapshot,
  LEARNING_PROGRESS_EVENT,
  READ_STATE_OPTIONS,
  READING_DEPTH_OPTIONS,
  ROADMAP_PROGRESS_EVENT,
  ReadStateFilter,
  ReadingDepthFilter,
  applyDiscoveryFiltersToSearchParams,
  buildQuickCitationText,
  buildShareableFilterUrl,
  copyTextToClipboard,
  estimateDiscoveryReadMinutes,
  filterDiscoveryItems,
  getDiscoveryItemReadStatus,
  readDiscoveryFiltersFromSearchParams,
  readDiscoveryProgressSnapshot,
} from '../utils/discoveryFilters';

const noopShowToast = (_message: string, _type?: 'success' | 'error' | 'info') => {};

function useSafeToast(): (message: string, type?: 'success' | 'error' | 'info') => void {
  try {
    return useToast().showToast;
  } catch {
    return noopShowToast;
  }
}

type TimeRange = 'all' | 'today' | 'week' | 'month';

type MonthOption = {
  value: string;
  label: string;
  fromDate: string;
  toDate: string;
};

type StatItem = {
  value: string;
  label: string;
  count: number;
};

interface HotspotTop3CarouselProps {
  items: HotTopicListItem[];
}

interface HotspotFiltersProps {
  search: string;
  onSearchChange: (value: string) => void;
  onSubmit: (event: React.FormEvent) => void;
  sort: HotspotSort;
  onSortChange: (value: HotspotSort) => void;
  timeRange: TimeRange;
  onTimeRangeChange: (value: TimeRange) => void;
  selectedCategory: string;
  onCategoryChange: (value: string) => void;
  selectedSource: string;
  onSourceChange: (value: string) => void;
  categoryStats: StatItem[];
  sourceStats: StatItem[];
  onReset: () => void;
}

interface HotspotArchiveSidebarProps {
  monthOptions: MonthOption[];
  archiveCounts: Map<string, number>;
  selectedArchive: string;
  onArchiveChange: (value: string) => void;
}

const PAGE_SIZE = 12;
const ARCHIVE_COLLAPSE_THRESHOLD = 14;
const ARCHIVE_COLLAPSED_COUNT = 12;
const SEARCH_DEBOUNCE_MS = 300;

const parsePositiveInt = (value: string | null, fallback = 1) => {
  const parsed = Number(value || fallback);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
};

const isSortMode = (value: string | null): value is HotspotSort =>
  value === 'latest' || value === 'hottest' || value === 'lesson';
const isTimeRange = (value: string | null): value is TimeRange =>
  value === 'all' || value === 'today' || value === 'week' || value === 'month';

const formatDifficultyLabel = (level?: string | null): { text: string; tone: string } | null => {
  if (!level) return null;
  const key = level.toLowerCase();
  if (key === 'beginner') {
    return {
      text: '零基础',
      tone: 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25',
    };
  }
  if (key === 'intermediate') {
    return {
      text: '进阶',
      tone: 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/25',
    };
  }
  if (key === 'advanced') {
    return {
      text: '深入',
      tone: 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25',
    };
  }
  return {
    text: level,
    tone: 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700',
  };
};

interface LearningPathsSectionProps {
  overview: LearningPathOverview | null;
  loading: boolean;
  selectedSeriesKey: string;
  onSelectSeries: (seriesKey: string | null) => void;
}

const LearningPathsSection: React.FC<LearningPathsSectionProps> = ({
  overview,
  loading,
  selectedSeriesKey,
  onSelectSeries,
}) => {
  const tracks: LearningPath[] = overview?.tracks || [];
  if (!loading && tracks.length === 0) return null;

  return (
    <section
      id="learning-paths"
      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
    >
      <div className="border-b border-slate-200/80 dark:border-slate-800 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60 dark:bg-slate-950/40">
        <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <Icons.BookOpen className="w-4 h-4 text-primary-500" />
          <span>AI 系统教学路径（一至四期）</span>
          <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
            {tracks.length || 20} 条从浅入深专栏 · 点击按讲次顺序学习
          </span>
        </div>

        <div className="flex items-center gap-2 text-xs">
          {overview && (
            <span className="rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 px-2.5 py-1 text-slate-600 dark:text-slate-300 tabular-nums">
              已更新 {overview.published_lessons} / {overview.total_lessons} 讲
            </span>
          )}
          {selectedSeriesKey && (
            <button
              type="button"
              onClick={() => onSelectSeries(null)}
              className="inline-flex items-center gap-1 rounded-md border border-primary-200 dark:border-primary-500/30 bg-primary-50 dark:bg-primary-500/10 px-2.5 py-1 text-xs font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-100/80 dark:hover:bg-primary-500/20 transition-colors"
            >
              <Icons.X className="w-3 h-3" />
              返回全部热点
            </button>
          )}
        </div>
      </div>

      <div className="p-4 md:p-5">
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3" aria-busy="true">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div
                key={idx}
                className="h-28 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {tracks.map((track) => {
              const isSelected = selectedSeriesKey === track.series_key;
              const isBeginner =
                Boolean(track.beginner_friendly) || track.series_key === 'embodied-zero-to-vla';
              const totalLessons = Math.max(track.total_lessons || 0, track.published_count || 0, 1);
              const pct = Math.min(100, Math.round((track.published_count / totalLessons) * 100));

              return (
                <button
                  key={track.series_key}
                  type="button"
                  onClick={() => onSelectSeries(isSelected ? null : track.series_key)}
                  className={`text-left rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 transition-all duration-150 ${
                    isSelected
                      ? 'border-primary-500 dark:border-primary-400 bg-primary-50/70 dark:bg-primary-500/15 ring-1 ring-primary-500/30'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/50 hover:border-primary-300 dark:hover:border-primary-500/40 hover:bg-white dark:hover:bg-slate-900'
                  }`}
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      {isBeginner ? (
                        <span className="inline-flex items-center rounded border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          纯小白友好
                        </span>
                      ) : track.completed ? (
                        <span className="inline-flex items-center rounded border border-sky-200/80 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                          已完结
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                          连载中
                        </span>
                      )}
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                        {track.published_count}/{track.total_lessons} 讲
                      </span>
                    </div>

                    <div
                      className={`text-xs sm:text-[13px] font-bold leading-snug line-clamp-2 ${
                        isSelected
                          ? 'text-primary-700 dark:text-primary-300'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {track.title}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none ${
                          isSelected ? 'bg-primary-600 dark:bg-primary-400' : 'bg-primary-500/80'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                      <span>{isSelected ? '正在查看专栏' : '按讲次学习'}</span>
                      <span>{pct}%</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};

const formatMonthLabel = (month: string) => {
  const [year, mon] = month.split('-');
  return `${year} 年 ${mon} 月`;
};

/** 避免 toISOString() 在 UTC+8 跨日偏移，始终按本地年月日格式化 YYYY-MM-DD */
const toLocalYmd = (date: Date): string => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const getMonthBounds = (monthValue: string): { fromDate: string; toDate: string } => {
  const [yearStr, monStr] = monthValue.split('-');
  const year = Number(yearStr);
  const month = Number(monStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return { fromDate: '', toDate: '' };
  }
  const lastDay = new Date(year, month, 0).getDate();
  return {
    fromDate: `${yearStr}-${monStr}-01`,
    toDate: `${yearStr}-${monStr}-${String(lastDay).padStart(2, '0')}`,
  };
};

const getTimeRangeBounds = (range: TimeRange): { fromDate?: string; toDate?: string } => {
  if (range === 'all') return {};
  const now = new Date();
  const toDate = toLocalYmd(now);
  if (range === 'today') {
    return { fromDate: toDate, toDate };
  }
  const daysBack = range === 'week' ? 6 : 29;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysBack);
  return { fromDate: toLocalYmd(start), toDate };
};

const normalizeDate = (value?: string) => {
  if (!value) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
};

const getHeatScore = (item: HotTopicListItem) => Number(item.heat_score || 0);

const formatDisplayDate = (value?: string) => {
  const date = normalizeDate(value);
  if (!date) return '暂无日期';
  return date.toLocaleDateString('zh-CN');
};

const formatSourceLabel = (value: string): string => {
  const lower = value.toLowerCase();
  if (lower === 'arxiv.org') return 'arXiv';
  if (lower === 'github.com') return 'GitHub';
  if (lower === 'huggingface.co') return 'HuggingFace';
  if (lower === 'openai.com') return 'OpenAI';
  if (lower === 'anthropic.com') return 'Anthropic';
  return value;
};

const getCardSourceBadges = (item: HotTopicListItem): string[] => {
  const badges = new Set<string>();
  (item.source_domains || []).forEach((domain) => {
    const cleaned = (domain || '').trim();
    if (cleaned && cleaned.toLowerCase() !== 'manual') {
      badges.add(formatSourceLabel(cleaned));
    }
  });
  if (badges.size === 0) {
    (item.source_types || []).forEach((t) => {
      const cleaned = (t || '').trim();
      if (cleaned && cleaned.toLowerCase() !== 'manual') {
        badges.add(cleaned);
      }
    });
  }
  return Array.from(badges).slice(0, 3);
};

const HotspotTop3Carousel: React.FC<HotspotTop3CarouselProps> = ({ items }) => {
  const slides = useMemo(() => items.slice(0, 3), [items]);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [slides.length]);

  useEffect(() => {
    if (slides.length <= 1) return undefined;
    const timer = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % slides.length);
    }, 5500);
    return () => window.clearInterval(timer);
  }, [slides.length]);

  if (slides.length === 0) {
    return null;
  }

  const activeItem = slides[Math.min(activeIndex, slides.length - 1)];

  return (
    <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      <div className="border-b border-slate-200/80 dark:border-slate-800 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60 dark:bg-slate-950/40">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
          <Icons.TrendingUp className="w-4 h-4 text-primary-500" />
          <span>本周焦点</span>
          <span className="text-xs font-normal text-slate-400 dark:text-slate-500 hidden sm:inline">
            精选高热 AI 论文与工程动态
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {slides.map((item, index) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveIndex(index)}
              className={`h-1.5 rounded-full transition-all duration-200 ${
                activeIndex === index
                  ? 'w-6 bg-primary-500'
                  : 'w-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600'
              }`}
              aria-label={`切换到第 ${index + 1} 条焦点`}
            />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="p-4 sm:p-6 md:p-7 flex flex-col justify-between gap-5 min-w-0">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center rounded-md bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20 px-2 py-0.5 font-semibold tabular-nums">
                焦点 0{activeIndex + 1}
              </span>
              <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-2 py-0.5 font-medium">
                {activeItem.primary_category || '未分类'}
              </span>
              <span className="inline-flex items-center rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 px-2 py-0.5 font-medium tabular-nums">
                热度 {getHeatScore(activeItem)}
              </span>
            </div>

            <div className="space-y-2.5">
              <Link
                to={`/hotspots/${activeItem.id}`}
                onMouseEnter={() => prefetchHotspotDetail(activeItem.id)}
                onFocus={() => prefetchHotspotDetail(activeItem.id)}
                className="block text-lg sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors leading-snug break-words"
              >
                {activeItem.title}
              </Link>
              <p className="text-sm leading-7 text-slate-600 dark:text-slate-400 max-w-3xl break-words">
                {activeItem.summary || '这条热点暂无摘要，点击进入详情页查看完整内容。'}
              </p>
            </div>

            {(activeItem.tags || []).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {(activeItem.tags || []).slice(0, 5).map((tag) => (
                  <span
                    key={tag}
                    className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-2.5 py-0.5 text-xs text-slate-600 dark:text-slate-400"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <Icons.Calendar className="w-3.5 h-3.5" />
              {formatDisplayDate(activeItem.published_at || activeItem.topic_date)}
            </span>
            <Link
              to={`/hotspots/${activeItem.id}`}
              onMouseEnter={() => prefetchHotspotDetail(activeItem.id)}
              onFocus={() => prefetchHotspotDetail(activeItem.id)}
              className="inline-flex items-center gap-1 font-semibold text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 no-underline hover:no-underline"
            >
              阅读深度解读
              <Icons.ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>

        <div className="border-t xl:border-t-0 xl:border-l border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4 space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 px-1 pb-1">
            焦点切换
          </div>
          {slides.map((item, index) => {
            const isActive = index === activeIndex;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => prefetchHotspotDetail(item.id)}
                onClick={() => setActiveIndex(index)}
                className={`w-full text-left rounded-xl border px-3.5 py-3 transition-colors duration-150 ${
                  isActive
                    ? 'border-primary-300 dark:border-primary-500/40 bg-white dark:bg-slate-900'
                    : 'border-transparent hover:border-slate-200/80 dark:hover:border-slate-800 hover:bg-white/70 dark:hover:bg-slate-900/60'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums mb-0.5">
                      0{index + 1}
                    </div>
                    <div
                      className={`text-xs font-semibold line-clamp-2 leading-relaxed ${
                        isActive
                          ? 'text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {item.title}
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <div className="text-[10px] text-slate-400">热度</div>
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {getHeatScore(item)}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
};

const HotspotFilters: React.FC<HotspotFiltersProps> = ({
  search,
  onSearchChange,
  onSubmit,
  sort,
  onSortChange,
  timeRange,
  onTimeRangeChange,
  selectedCategory,
  onCategoryChange,
  selectedSource,
  onSourceChange,
  categoryStats,
  sourceStats,
  onReset,
}) => {
  return (
    <section
      id="hotspot-filters"
      className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl p-4 md:p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 max-w-full">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">时段</span>
          <div className="inline-flex max-w-full overflow-x-auto p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800">
            {([
              { value: 'all', label: '全部' },
              { value: 'today', label: '今天' },
              { value: 'week', label: '近 7 天' },
              { value: 'month', label: '近 30 天' },
            ] as Array<{ value: TimeRange; label: string }>).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => onTimeRangeChange(option.value)}
                className={`shrink-0 whitespace-nowrap px-2.5 sm:px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  timeRange === option.value
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onSortChange(sort === 'latest' ? 'hottest' : 'latest')}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 transition-colors"
          >
            <Icons.ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
            {sort === 'latest' ? '最新优先' : '热度优先'}
          </button>

          <button
            type="button"
            onClick={onReset}
            className="px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            重置筛选
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-2.5">
        <form onSubmit={onSubmit} className="xl:col-span-5 relative">
          <Icons.Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder="全文检索标题、摘要、正文 (FTS5)..."
            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 transition-colors"
          />
        </form>

        <select
          value={selectedCategory}
          onChange={(event) => onCategoryChange(event.target.value)}
          className="xl:col-span-3 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:border-primary-500 transition-colors"
        >
          <option value="all">全部分类</option>
          {categoryStats.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}（{item.count}）
            </option>
          ))}
        </select>

        <select
          value={selectedSource}
          onChange={(event) => onSourceChange(event.target.value)}
          className="xl:col-span-3 px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:border-primary-500 transition-colors"
        >
          <option value="all">全部来源</option>
          {sourceStats.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}（{item.count}）
            </option>
          ))}
        </select>

        <div className="xl:col-span-1 flex items-center justify-end">
          <button
            type="submit"
            onClick={onSubmit}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-sm font-medium hover:bg-slate-800 dark:hover:bg-white transition-colors"
          >
            <Icons.Search className="w-3.5 h-3.5" />
            搜索
          </button>
        </div>
      </div>

      {(categoryStats.length > 0 || sourceStats.length > 0) && (
        <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
          {categoryStats.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
                <Icons.Folder className="w-3.5 h-3.5" />
                分类
              </span>
              <button
                type="button"
                onClick={() => onCategoryChange('all')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                  selectedCategory === 'all'
                    ? 'bg-primary-600 border-primary-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                全部
              </button>
              {categoryStats.slice(0, 8).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => onCategoryChange(item.value)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors tabular-nums ${
                    selectedCategory === item.value
                      ? 'bg-primary-600 border-primary-600 text-white'
                      : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40'
                  }`}
                >
                  {item.label} <span className="opacity-70">{item.count}</span>
                </button>
              ))}
            </div>
          )}

          {sourceStats.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
                <Icons.Link className="w-3.5 h-3.5" />
                来源
              </span>
              <button
                type="button"
                onClick={() => onSourceChange('all')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
                  selectedSource === 'all'
                    ? 'bg-primary-600 border-primary-600 text-white'
                    : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                全部
              </button>
              {sourceStats.slice(0, 8).map((item) => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => onSourceChange(item.value)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors tabular-nums ${
                    selectedSource === item.value
                      ? 'bg-primary-600 border-primary-600 text-white'
                      : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40'
                  }`}
                >
                  {item.label} <span className="opacity-70">{item.count}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};

const HotspotArchiveSidebar: React.FC<HotspotArchiveSidebarProps> = ({
  monthOptions,
  archiveCounts,
  selectedArchive,
  onArchiveChange,
}) => {
  const [showAllMonths, setShowAllMonths] = useState(false);

  const hasOverflow = monthOptions.length > ARCHIVE_COLLAPSE_THRESHOLD;
  const visibleMonths = useMemo(() => {
    if (!hasOverflow || showAllMonths) return monthOptions;
    const base = monthOptions.slice(0, ARCHIVE_COLLAPSED_COUNT);
    if (selectedArchive !== 'all' && !base.some((m) => m.value === selectedArchive)) {
      const active = monthOptions.find((m) => m.value === selectedArchive);
      if (active) return [...base, active];
    }
    return base;
  }, [hasOverflow, monthOptions, selectedArchive, showAllMonths]);

  return (
    <div
      id="hotspot-archive"
      className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-xl p-4 sticky top-24 space-y-3"
    >
      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 inline-flex items-center gap-1.5">
          <Icons.Archive className="w-3.5 h-3.5 text-primary-500" />
          时间归档
        </h3>
        <p className="mt-1 text-xs text-slate-400 dark:text-slate-500">按月份快速回看历史热点</p>
      </div>

      <div className="space-y-0.5">
        <button
          type="button"
          onClick={() => onArchiveChange('all')}
          className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
            selectedArchive === 'all'
              ? 'bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 font-semibold'
              : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-600 dark:text-slate-300'
          }`}
        >
          全部时段
        </button>

        {visibleMonths.map((month) => {
          const count = archiveCounts.get(month.value) || 0;
          return (
            <button
              key={month.value}
              type="button"
              onClick={() => onArchiveChange(month.value)}
              className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium flex items-center justify-between transition-colors ${
                selectedArchive === month.value
                  ? 'bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 font-semibold'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/70 text-slate-600 dark:text-slate-300'
              }`}
            >
              <span>{month.label}</span>
              <span className="text-[11px] opacity-75 tabular-nums">{count > 0 ? count : '—'}</span>
            </button>
          );
        })}

        {hasOverflow && (
          <button
            type="button"
            onClick={() => setShowAllMonths((prev) => !prev)}
            className="w-full text-center px-3 py-1.5 mt-1 rounded-lg text-[11px] font-medium text-primary-600 dark:text-primary-400 hover:bg-primary-50/60 dark:hover:bg-primary-500/10 transition-colors"
          >
            {showAllMonths
              ? '收起更早月份'
              : `展开更早月份（共 ${monthOptions.length} 个月）`}
          </button>
        )}
      </div>
    </div>
  );
};

const HotspotsList: React.FC = () => {
  const showToast = useSafeToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = useState<HotTopicListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [meta, setMeta] = useState<HotTopicMeta | null>(null);
  const [featuredItems, setFeaturedItems] = useState<HotTopicListItem[]>([]);
  const [learningPaths, setLearningPaths] = useState<LearningPathOverview | null>(null);
  const [pathsLoading, setPathsLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState(searchParams.get('search') || '');
  const [progressSnapshot, setProgressSnapshot] = useState<DiscoveryProgressSnapshot>(() =>
    readDiscoveryProgressSnapshot(),
  );
  const [copiedCitationId, setCopiedCitationId] = useState<number | null>(null);
  const [copiedViewLink, setCopiedViewLink] = useState(false);
  const debounceTimerRef = useRef<number | null>(null);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  const viewLinkTimerRef = useRef<number | null>(null);

  const page = parsePositiveInt(searchParams.get('page'), 1);
  const search = searchParams.get('search') || '';
  const selectedSeriesKey = searchParams.get('series_key') || '';
  const sort = isSortMode(searchParams.get('sort'))
    ? (searchParams.get('sort') as HotspotSort)
    : selectedSeriesKey
      ? 'lesson'
      : 'latest';
  const timeRange = isTimeRange(searchParams.get('range')) ? (searchParams.get('range') as TimeRange) : 'all';
  const selectedCategory = searchParams.get('category') || 'all';
  const selectedSource = searchParams.get('source') || searchParams.get('source_type') || 'all';
  const selectedArchive = searchParams.get('archive') || 'all';
  const qualityFilter = searchParams.get('quality') || '';
  const highScoreOnly = qualityFilter === '90plus';
  const curriculumOnly = searchParams.get('curriculum') === '1' || Boolean(selectedSeriesKey);
  const { depth: depthFilter, readState: readStateFilter } = useMemo(
    () => readDiscoveryFiltersFromSearchParams(searchParams),
    [searchParams],
  );

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const syncProgress = () => setProgressSnapshot(readDiscoveryProgressSnapshot());
    window.addEventListener(LEARNING_PROGRESS_EVENT, syncProgress);
    window.addEventListener(ROADMAP_PROGRESS_EVENT, syncProgress);
    window.addEventListener('storage', syncProgress);
    return () => {
      window.removeEventListener(LEARNING_PROGRESS_EVENT, syncProgress);
      window.removeEventListener(ROADMAP_PROGRESS_EVENT, syncProgress);
      window.removeEventListener('storage', syncProgress);
    };
  }, []);

  const updateQuery = (updates: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(updates).forEach(([key, value]) => {
      if (!value || value === 'all') {
        next.delete(key);
      } else {
        next.set(key, value);
      }
    });
    if (!Object.prototype.hasOwnProperty.call(updates, 'page')) {
      next.delete('page');
    }
    setSearchParams(next);
  };

  // 搜索输入防抖：停止输入 300ms 后自动触发服务端 FTS5 检索
  const handleSearchInputChange = (value: string) => {
    setSearchInput(value);
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      const trimmed = value.trim();
      if (trimmed !== search.trim()) {
        updateQuery({ search: trimmed || null, page: null });
      }
    }, SEARCH_DEBOUNCE_MS);
  };

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
      if (copyFeedbackTimerRef.current) {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
      if (viewLinkTimerRef.current) {
        window.clearTimeout(viewLinkTimerRef.current);
      }
    };
  }, []);

  const handleDepthChange = useCallback(
    (nextDepth: ReadingDepthFilter) => {
      setSearchParams(applyDiscoveryFiltersToSearchParams(searchParams, { depth: nextDepth }));
    },
    [searchParams, setSearchParams],
  );

  const handleReadStateChange = useCallback(
    (nextState: ReadStateFilter) => {
      setSearchParams(applyDiscoveryFiltersToSearchParams(searchParams, { readState: nextState }));
    },
    [searchParams, setSearchParams],
  );

  const handleCopyFilterLink = useCallback(async () => {
    const shareUrl = buildShareableFilterUrl('/hotspots', searchParams);
    const ok = await copyTextToClipboard(shareUrl);
    if (ok) {
      setCopiedViewLink(true);
      if (viewLinkTimerRef.current) window.clearTimeout(viewLinkTimerRef.current);
      viewLinkTimerRef.current = window.setTimeout(() => setCopiedViewLink(false), 1800);
      showToast('已复制当前筛选视图链接', 'success');
    } else {
      showToast('复制链接失败，请手动复制浏览器地址栏', 'error');
    }
  }, [searchParams, showToast]);

  const handleCopyQuickCitation = useCallback(
    async (item: HotTopicListItem) => {
      const citationText = buildQuickCitationText(item, 'hotspot');
      const ok = await copyTextToClipboard(citationText);
      if (ok) {
        setCopiedCitationId(item.id);
        if (copyFeedbackTimerRef.current) window.clearTimeout(copyFeedbackTimerRef.current);
        copyFeedbackTimerRef.current = window.setTimeout(() => setCopiedCitationId(null), 1800);
        showToast('已复制 GB/T 7714 学术引用', 'success');
      } else {
        showToast('复制引用失败，请稍后重试', 'error');
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (selectedSource.toLowerCase() === 'manual') {
      updateQuery({ source: null, source_type: null, page: null });
    }
  }, [selectedSource]);

  // 1) 加载全局聚合元信息（优先静态 /data/hotspots-meta.json，3KB）+ 本周焦点 Top3 + 一至四期教学路径
  useEffect(() => {
    let alive = true;
    getHotspotsMeta()
      .then((data) => {
        if (alive) setMeta(data);
      })
      .catch((err) => console.error('获取热点元信息失败', err));

    getFeaturedHotspots(3)
      .then((list) => {
        if (alive) setFeaturedItems(list);
      })
      .catch((err) => console.error('获取焦点热点失败', err));

    setPathsLoading(true);
    getLearningPaths()
      .then((data) => {
        if (alive) setLearningPaths(data);
      })
      .catch((err) => console.error('获取教学路径失败', err))
      .finally(() => {
        if (alive) setPathsLoading(false);
      });

    return () => {
      alive = false;
    };
  }, []);

  // 计算传给后端的日期区间
  const resolvedDates = useMemo(() => {
    if (selectedArchive !== 'all') {
      const { fromDate, toDate } = getMonthBounds(selectedArchive);
      return { from: fromDate || undefined, to: toDate || undefined };
    }
    const { fromDate, toDate } = getTimeRangeBounds(timeRange);
    return { from: fromDate, to: toDate };
  }, [selectedArchive, timeRange]);

  // 2) 服务端分页拉取当前页
  useEffect(() => {
    let alive = true;
    setLoading(true);

    getHotspots({
      page,
      page_size: PAGE_SIZE,
      status: 'published',
      sort,
      sort_by: highScoreOnly ? 'review_score' : undefined,
      sort_order: highScoreOnly ? 'desc' : undefined,
      curriculum_only: curriculumOnly && !selectedSeriesKey ? true : undefined,
      series_key: selectedSeriesKey || undefined,
      primary_category: selectedCategory !== 'all' ? selectedCategory : undefined,
      source: selectedSource !== 'all' ? selectedSource : undefined,
      search: search.trim() || undefined,
      from: resolvedDates.from,
      to: resolvedDates.to,
      admin: false,
    })
      .then((res) => {
        if (!alive) return;
        const pageData = (res.data || []).filter((item) => item.status === 'published');
        setItems(pageData);
        setTotal(Number(res.total || 0));
        setTotalPages(Math.max(1, Number(res.total_pages || 1)));
      })
      .catch((err) => {
        console.error('获取热点列表失败', err);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [page, sort, highScoreOnly, curriculumOnly, selectedSeriesKey, selectedCategory, selectedSource, search, resolvedDates.from, resolvedDates.to]);

  useEffect(() => {
    if (!loading && page > totalPages) {
      updateQuery({ page: totalPages > 1 ? String(totalPages) : null });
    }
  }, [loading, page, totalPages]);

  const activeTrack = useMemo(
    () => (learningPaths?.tracks || []).find((track) => track.series_key === selectedSeriesKey) || null,
    [learningPaths, selectedSeriesKey],
  );

  // 高分殿堂 + 多维阅读深度/已读状态客户端精筛（零额外后端请求）
  const visibleItems = useMemo(() => {
    const base = highScoreOnly
      ? items.filter((item) => Number(item.review_score ?? 0) >= 90)
      : items;
    return filterDiscoveryItems(base, {
      kind: 'hotspot',
      depth: depthFilter,
      readState: readStateFilter,
      snapshot: progressSnapshot,
    });
  }, [items, highScoreOnly, depthFilter, readStateFilter, progressSnapshot]);

  useEffect(() => {
    const prevTitle = document.title;
    if (selectedSeriesKey) {
      document.title = `${activeTrack?.title || selectedSeriesKey} · 五维教学专栏 · DevLog`;
    } else if (highScoreOnly) {
      document.title = '90+ 殿堂高分 · AI 前沿论文精读 · DevLog';
    } else if (curriculumOnly) {
      document.title = '五维教学专栏 · AI 前沿论文精读 · DevLog';
    } else if (search.trim()) {
      document.title = `搜索“${search.trim()}” · AI 前沿论文精读 · DevLog`;
    } else {
      document.title = 'AI 前沿论文精读 · DevLog';
    }
    return () => {
      document.title = prevTitle || DEFAULT_SITE_TITLE;
    };
  }, [activeTrack?.title, curriculumOnly, highScoreOnly, search, selectedSeriesKey]);

  const jsonLdPayload = useMemo(() => {
    const origin = getSiteOrigin();
    const listUrl = selectedSeriesKey
      ? `${origin}/hotspots?series_key=${encodeURIComponent(selectedSeriesKey)}`
      : `${origin}/hotspots`;
    const collection = buildCollectionPageJsonLd({
      name: activeTrack?.title
        ? `${activeTrack.title} · 五维教学专栏`
        : 'AI 前沿论文精读 · DevLog',
      url: listUrl,
      description:
        activeTrack?.description ||
        '聚合 arXiv 前沿论文、开源仓库与核心行业发布，提供结构化深度解读与五维教学专栏。',
      items: visibleItems.slice(0, 20).map((item) => ({
        name: item.title,
        url: `${origin}/hotspots/${item.id}`,
        description: item.summary || undefined,
        datePublished: item.published_at || item.topic_date || undefined,
      })),
    });
    if (activeTrack) {
      return [
        collection,
        buildCourseJsonLd({
          name: activeTrack.title,
          description: activeTrack.description || activeTrack.subtitle || 'DevLog AI 系统教学专栏',
          url: listUrl,
          numberOfLessons: activeTrack.total_lessons,
          educationalLevel: activeTrack.difficulty_level || undefined,
        }),
      ];
    }
    return collection;
  }, [activeTrack, selectedSeriesKey, visibleItems]);

  const categoryStats = useMemo<StatItem[]>(() => {
    return (meta?.category_counts || [])
      .filter((item) => item.name && item.count > 0)
      .map((item) => ({ value: item.name, label: item.name, count: item.count }));
  }, [meta]);

  const sourceStats = useMemo<StatItem[]>(() => {
    const domains = (meta?.source_domain_counts || []).filter(
      (item) => item.name && item.name.toLowerCase() !== 'manual' && item.count > 0,
    );
    if (domains.length > 0) {
      return domains.slice(0, 12).map((item) => ({
        value: item.name,
        label: formatSourceLabel(item.name),
        count: item.count,
      }));
    }
    return (meta?.source_type_counts || [])
      .filter((item) => item.name && item.name.toLowerCase() !== 'manual' && item.count > 0)
      .map((item) => ({
        value: item.name,
        label: formatSourceLabel(item.name),
        count: item.count,
      }));
  }, [meta]);

  const { monthOptions, archiveCounts } = useMemo(() => {
    const counts = new Map<string, number>();
    const options: MonthOption[] = [];

    const archiveList = (meta?.archive_month_counts || [])
      .filter((entry) => Boolean(entry.month) && Number(entry.count || 0) > 0)
      .sort((a, b) => b.month.localeCompare(a.month));

    archiveList.forEach((entry) => {
      counts.set(entry.month, entry.count);
      const { fromDate, toDate } = getMonthBounds(entry.month);
      options.push({
        value: entry.month,
        label: formatMonthLabel(entry.month),
        fromDate,
        toDate,
      });
    });

    return { monthOptions: options, archiveCounts: counts };
  }, [meta]);

  const pageStats = useMemo(() => {
    const visibleHeat = items.reduce((sum, item) => sum + getHeatScore(item), 0);
    const avgHeat = items.length > 0 ? Math.round(visibleHeat / items.length) : 0;
    const sourceTotal = items.reduce((sum, item) => sum + Number(item.source_count || 0), 0);
    return {
      totalPublished: meta?.total_published ?? total,
      visibleCount: total,
      avgHeat,
      pageSources: sourceTotal,
    };
  }, [items, meta, total]);

  const dateRangeLabel = useMemo(() => {
    if (selectedArchive !== 'all') {
      const month = monthOptions.find((item) => item.value === selectedArchive);
      return month?.label || formatMonthLabel(selectedArchive);
    }

    if (timeRange === 'all') return '全部时段热点';
    if (timeRange === 'today') return '今日热点';
    if (timeRange === 'week') return '近 7 天热点';
    return '近 30 天热点';
  }, [monthOptions, selectedArchive, timeRange]);

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    updateQuery({ search: searchInput.trim() || null, page: null });
  };

  const handleReset = () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }
    setSearchInput('');
    setSearchParams(new URLSearchParams());
  };

  const handleSelectSeries = (seriesKey: string | null) => {
    if (!seriesKey) {
      updateQuery({ series_key: null, sort: null, page: null });
      return;
    }
    updateQuery({
      series_key: seriesKey,
      sort: 'lesson',
      category: null,
      source: null,
      source_type: null,
      archive: null,
      range: null,
      page: null,
    });
  };

  const hasActiveFilters = Boolean(
    search.trim() ||
      selectedSeriesKey ||
      highScoreOnly ||
      curriculumOnly ||
      selectedCategory !== 'all' ||
      selectedSource !== 'all' ||
      selectedArchive !== 'all' ||
      timeRange !== 'all' ||
      sort !== 'latest' ||
      depthFilter !== 'all' ||
      readStateFilter !== 'all',
  );

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 md:py-10 space-y-5 sm:space-y-6">
      <JsonLdSchema id="hotspots-collection-jsonld" data={jsonLdPayload} />
      {/* Editorial Hero (Full Light/Dark Parity) */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-4 sm:p-6 md:p-8 flex flex-col lg:flex-row lg:items-end justify-between gap-5 sm:gap-6">
          <div className="space-y-2.5 sm:space-y-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono uppercase tracking-[0.12em] sm:tracking-[0.14em] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Icons.TrendingUp className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                HOTSPOTS · 每日技术热点
              </span>
              <span className="text-slate-300 dark:text-slate-700">/</span>
              <span className="font-sans tracking-normal normal-case text-slate-600 dark:text-slate-300">
                {dateRangeLabel}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight break-words">
              每日精选 AI 论文与工程热点
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed max-w-2xl">
              聚合 arXiv 论文、开源仓库与核心行业发布，提供结构化深度解读、图表与多源引用。
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 w-full lg:w-auto lg:min-w-[440px]">
            {[
              { label: '已发布总数', value: pageStats.totalPublished },
              { label: '当前命中', value: pageStats.visibleCount },
              { label: '本页均热', value: pageStats.avgHeat },
              { label: '本页来源数', value: pageStats.pageSources },
            ].map((stat) => (
              <div
                key={stat.label}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3 sm:px-3.5 py-2.5 sm:py-3 min-w-0"
              >
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
                  {stat.label}
                </div>
                <div className="mt-1 text-lg sm:text-xl font-bold text-slate-900 dark:text-white tabular-nums">
                  <RollingNumber value={Number(stat.value) || 0} />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="px-4 sm:px-6 md:px-8 py-3 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <Icons.Folder className="w-3.5 h-3.5 text-slate-400" />
              标准分类 {categoryStats.length}
            </span>
            <span className="text-slate-300 dark:text-slate-700">/</span>
            <span className="inline-flex items-center gap-1.5">
              <Icons.Link className="w-3.5 h-3.5 text-slate-400" />
              热门来源 {sourceStats.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                document.getElementById('hotspot-filters')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:bg-slate-800 dark:hover:bg-white transition-colors"
            >
              <Icons.Search className="w-3.5 h-3.5" />
              快速筛选
            </button>
            <button
              type="button"
              onClick={() =>
                document.getElementById('hotspot-archive')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <Icons.Archive className="w-3.5 h-3.5" />
              查看归档
            </button>
          </div>
        </div>
      </section>

      <LearningPathsSection
        overview={learningPaths}
        loading={pathsLoading}
        selectedSeriesKey={selectedSeriesKey}
        onSelectSeries={handleSelectSeries}
      />

      {!selectedSeriesKey && <AiHotRankCard />}

      {!selectedSeriesKey && <HotspotTop3Carousel items={featuredItems} />}

      {selectedSeriesKey && (
        <section className="rounded-xl border border-primary-200/80 dark:border-primary-500/30 bg-primary-50/70 dark:bg-primary-500/10 px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-primary-700 dark:text-primary-300">
              <Icons.BookOpen className="w-4 h-4 shrink-0" />
              <span>当前沉浸学习专栏：{activeTrack?.title || selectedSeriesKey}</span>
              {activeTrack && (
                <span className="rounded bg-white/80 dark:bg-slate-900/80 px-2 py-0.5 text-[11px] font-medium tabular-nums">
                  已更新 {activeTrack.published_count} / {activeTrack.total_lessons} 讲
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {activeTrack?.description || '以下内容已按第 1 讲 → 末讲顺序排列，建议顺次阅读并配合右侧延伸实战案例巩固。'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleSelectSeries(null)}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-primary-300/80 dark:border-primary-500/40 bg-white dark:bg-slate-900 text-xs font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-500/20 transition-colors"
          >
            <Icons.X className="w-3.5 h-3.5" />
            退出专栏筛选
          </button>
        </section>
      )}

      {/* Quick Filter Capsules */}
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="热点高信噪比快捷筛选"
      >
        <button
          type="button"
          aria-pressed={!hasActiveFilters}
          onClick={handleReset}
          className={`relative px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
            !hasActiveFilters
              ? 'text-white dark:text-slate-900 border-slate-900 dark:border-white'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-primary-300 dark:hover:border-primary-500/40'
          }`}
        >
          {!hasActiveFilters && (
            <m.span layoutId={allowSpringLayout ? 'hotspot-list-cat' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-full bg-slate-900 dark:bg-white" />
          )}
          <span className="relative z-10">全部精读</span>
        </button>
        <button
          type="button"
          aria-pressed={highScoreOnly}
          onClick={() =>
            updateQuery({
              quality: highScoreOnly ? null : '90plus',
              page: null,
            })
          }
          className={`relative px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
            highScoreOnly
              ? 'text-white border-amber-500 shadow-sm'
              : 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/30 hover:bg-amber-50 dark:hover:bg-amber-500/10'
          }`}
        >
          {highScoreOnly && (
            <m.span layoutId={allowSpringLayout ? 'hotspot-list-cat' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-full bg-amber-500" />
          )}
          <span className="relative z-10">🏆 90+ 殿堂高分</span>
        </button>
        <button
          type="button"
          aria-pressed={curriculumOnly && !selectedSeriesKey}
          onClick={() =>
            updateQuery({
              curriculum: curriculumOnly && !selectedSeriesKey ? null : '1',
              series_key: null,
              page: null,
            })
          }
          className={`relative px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
            curriculumOnly
              ? 'text-white border-primary-600 shadow-sm'
              : 'bg-white dark:bg-slate-900 text-primary-700 dark:text-primary-300 border-primary-200/80 dark:border-primary-500/30 hover:bg-primary-50 dark:hover:bg-primary-500/10'
          }`}
        >
          {curriculumOnly && !highScoreOnly && (
            <m.span layoutId={allowSpringLayout ? 'hotspot-list-cat' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-full bg-primary-600" />
          )}
          <span className="relative z-10">📚 五维教学专栏</span>
        </button>
        <button
          type="button"
          aria-pressed={sort === 'hottest' && !highScoreOnly}
          onClick={() =>
            updateQuery({
              sort: sort === 'hottest' ? 'latest' : 'hottest',
              quality: null,
              page: null,
            })
          }
          className={`relative px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
            sort === 'hottest' && !highScoreOnly
              ? 'text-white border-rose-600 shadow-sm'
              : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-rose-300 dark:hover:border-rose-500/40'
          }`}
        >
          {sort === 'hottest' && !highScoreOnly && !curriculumOnly && (
            <m.span layoutId={allowSpringLayout ? 'hotspot-list-cat' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-full bg-rose-600" />
          )}
          <span className="relative z-10">🔥 热度飙升</span>
        </button>
      </div>

      {/* Wave 14: 阅读深度分段胶囊 + 阅读状态筛选 + 分享筛选视图链接 */}
      <div
        data-discovery-toolbar="hotspots"
        className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5"
      >
        <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0 max-w-full">
          <div className="flex items-center gap-1.5 min-w-0 max-w-full">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
              深度
            </span>
            <div
              role="group"
              aria-label="阅读深度筛选"
              className="inline-flex max-w-full overflow-x-auto p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800"
            >
              {READING_DEPTH_OPTIONS.map((opt) => {
                const active = depthFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-depth-option={opt.value}
                    aria-pressed={active}
                    title={opt.description}
                    onClick={() => handleDepthChange(opt.value)}
                    className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-1.5 min-w-0 max-w-full">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
              状态
            </span>
            <div
              role="group"
              aria-label="阅读状态筛选"
              className="inline-flex max-w-full overflow-x-auto p-0.5 rounded-lg bg-slate-100/90 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800"
            >
              {READ_STATE_OPTIONS.map((opt) => {
                const active = readStateFilter === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-read-state-option={opt.value}
                    aria-pressed={active}
                    onClick={() => handleReadStateChange(opt.value)}
                    className={`shrink-0 whitespace-nowrap px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                      active
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.value === 'all' ? opt.shortLabel : opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <button
          type="button"
          data-action="copy-filter-link"
          onClick={handleCopyFilterLink}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400 transition-colors shrink-0"
        >
          {copiedViewLink ? (
            <>
              <Icons.Check className="w-3.5 h-3.5 text-emerald-500" />
              已复制链接
            </>
          ) : (
            <>
              <Icons.Link className="w-3.5 h-3.5 text-slate-400" />
              复制视图链接
            </>
          )}
        </button>
      </div>

      <HotspotFilters
        search={searchInput}
        onSearchChange={handleSearchInputChange}
        onSubmit={handleSearchSubmit}
        sort={sort === 'lesson' ? 'latest' : sort}
        onSortChange={(value) => updateQuery({ sort: value, page: null })}
        timeRange={timeRange}
        onTimeRangeChange={(value) => updateQuery({ range: value, archive: null, page: null })}
        selectedCategory={selectedCategory}
        onCategoryChange={(value) => updateQuery({ category: value === 'all' ? null : value, page: null })}
        selectedSource={selectedSource}
        onSourceChange={(value) =>
          updateQuery({ source: value === 'all' ? null : value, source_type: null, page: null })
        }
        categoryStats={categoryStats}
        sourceStats={sourceStats}
        onReset={handleReset}
      />

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
        <section className="lg:col-span-3 min-w-0 space-y-4">
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-busy="true">
              {Array.from({ length: 6 }).map((_, idx) => (
                <CardSkeleton key={idx} />
              ))}
            </div>
          ) : visibleItems.length === 0 ? (
            <EmptyState
              icon={<Icons.TrendingUp className="w-5 h-5" />}
              title={
                depthFilter !== 'all' || readStateFilter !== 'all'
                  ? '本页暂无符合当前深度/阅读状态的热点'
                  : highScoreOnly
                    ? '本页暂未命中 90+ 殿堂高分论文'
                    : selectedSeriesKey
                      ? '该教学专栏首讲正在排期生成中'
                      : '当前筛选条件下暂无热点'
              }
              description={
                depthFilter !== 'all' || readStateFilter !== 'all'
                  ? '阅读深度与已读状态仅基于当前页与本地阅读进度筛选，可切换其他档位或重置筛选'
                  : highScoreOnly
                    ? '已按审稿分降序检索；可点击重置筛选查看全部已发布高质精读'
                    : selectedSeriesKey
                      ? '一至四期教学专栏每日按序更新，您可以先浏览其他专栏或全部前沿热点'
                      : '尝试放宽时间范围或清除部分筛选条件'
              }
              action={
                hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={handleReset}
                    className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    重置全部筛选
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 tabular-nums">
                  本页 <span className="font-semibold text-slate-900 dark:text-white"><RollingNumber value={visibleItems.length} /></span> 条 · 共{' '}
                  <span className="font-semibold text-slate-900 dark:text-white"><RollingNumber value={total} /></span> 条 ·{' '}
                  {highScoreOnly ? '90+ 殿堂高分优先' : selectedSeriesKey ? '按讲次顺序排列' : dateRangeLabel}
                </div>
                {hasActiveFilters && (
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {highScoreOnly && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-500/25">
                        殿堂高分 ≥90
                      </span>
                    )}
                    {curriculumOnly && !selectedSeriesKey && (
                      <span className="px-2 py-0.5 rounded-md bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20">
                        五维教学专栏
                      </span>
                    )}
                    {selectedSeriesKey && (
                      <span className="px-2 py-0.5 rounded-md bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20">
                        专栏：{activeTrack?.title || selectedSeriesKey}
                      </span>
                    )}
                    {selectedArchive !== 'all' && (
                      <span className="px-2 py-0.5 rounded-md bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20">
                        归档：{formatMonthLabel(selectedArchive)}
                      </span>
                    )}
                    {selectedCategory !== 'all' && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                        分类：{selectedCategory}
                      </span>
                    )}
                    {selectedSource !== 'all' && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                        来源：{formatSourceLabel(selectedSource)}
                      </span>
                    )}
                    {search.trim() && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                        搜索：{search.trim()}
                      </span>
                    )}
                    {depthFilter !== 'all' && (
                      <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/25">
                        {READING_DEPTH_OPTIONS.find((opt) => opt.value === depthFilter)?.label}
                      </span>
                    )}
                    {readStateFilter !== 'all' && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25">
                        {READ_STATE_OPTIONS.find((opt) => opt.value === readStateFilter)?.label}
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {visibleItems.map((item, index) => {
                  const sourceBadges = getCardSourceBadges(item);
                  const globalRank = (page - 1) * PAGE_SIZE + index + 1;
                  const diffBadge = formatDifficultyLabel(item.difficulty_level);
                  const readMinutes = estimateDiscoveryReadMinutes(item, 'hotspot');
                  const readStatus = getDiscoveryItemReadStatus(item, 'hotspot', progressSnapshot);
                  const isCited = copiedCitationId === item.id;
                  return (
                    <SpotlightCard
                      as="article"
                      key={item.id}
                      onMouseEnter={() => prefetchHotspotDetail(item.id)}
                      onFocus={() => prefetchHotspotDetail(item.id)}
                      className="cv-auto group card-lift bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 hover:border-primary-300/90 dark:hover:border-primary-500/40 p-4 sm:p-5 flex flex-col justify-between gap-3.5 min-w-0"
                    >
                      <div className="space-y-3 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            {item.lesson_order != null ? (
                              <span className="px-1.5 py-0.5 rounded font-semibold tabular-nums bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900">
                                第 {item.lesson_order} 讲
                              </span>
                            ) : (
                              globalRank <= 3 && (
                                <span className="px-1.5 py-0.5 rounded font-semibold tabular-nums bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 border border-primary-200/70 dark:border-primary-500/20">
                                  NO.{globalRank}
                                </span>
                              )
                            )}
                            {diffBadge && (
                              <span className={`px-1.5 py-0.5 rounded border font-medium ${diffBadge.tone}`}>
                                {diffBadge.text}
                              </span>
                            )}
                            <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
                              {item.primary_category || '未分类'}
                            </span>
                            <span className="px-2 py-0.5 rounded border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 tabular-nums">
                              热度 {getHeatScore(item)}
                            </span>
                            {item.review_score != null && Number(item.review_score) >= 85 && (
                              <span
                                className={`px-2 py-0.5 rounded border font-semibold tabular-nums ${
                                  Number(item.review_score) >= 90
                                    ? 'border-amber-300/80 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                    : 'border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                }`}
                              >
                                审稿 {Math.round(Number(item.review_score))}
                              </span>
                            )}
                          </div>
                          <span className="text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                            {formatDisplayDate(item.published_at || item.topic_date)}
                          </span>
                        </div>

                        <h2 className="text-base font-bold text-slate-900 dark:text-white leading-snug line-clamp-2 break-words">
                          <Link
                            to={`/hotspots/${item.id}`}
                            className="text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 no-underline hover:no-underline transition-colors"
                          >
                            {item.title}
                          </Link>
                        </h2>

                        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 leading-relaxed line-clamp-3 min-h-[56px]">
                          {item.summary || '暂无摘要'}
                        </p>
                      </div>

                      <div className="space-y-2.5 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                        {(item.tags || []).length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {(item.tags || []).slice(0, 4).map((tag) => (
                              <span
                                key={tag}
                                className="text-[11px] px-2 py-0.5 rounded-md bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-slate-500 dark:text-slate-400"
                              >
                                #{tag}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 dark:text-slate-500">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span
                              data-testid="card-read-minutes"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums"
                            >
                              <Icons.Clock className="w-3 h-3 text-slate-400" />
                              约 {readMinutes} 分钟
                            </span>
                            {readStatus.isRead && (
                              <span
                                data-testid="card-read-badge"
                                className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums"
                              >
                                ✅ 已读{!readStatus.isMastered && readStatus.readingPercent ? ` · ${readStatus.readingPercent}%` : ''}
                              </span>
                            )}
                            {sourceBadges.length > 0 ? (
                              sourceBadges.map((source) => (
                                <span
                                  key={source}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400"
                                >
                                  <Icons.Link className="w-3 h-3" />
                                  {source}
                                </span>
                              ))
                            ) : (
                              <span className="text-[11px] tabular-nums">
                                来源 {Number(item.source_count || 0)}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              data-action="quick-cite"
                              onClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                void handleCopyQuickCitation(item);
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium transition-colors ${
                                isCited
                                  ? 'border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                  : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-primary-600 dark:hover:text-primary-400'
                              }`}
                              aria-label={`复制《${item.title}》的学术引用`}
                            >
                              {isCited ? '✓ 已复制' : '📑 复制引用'}
                            </button>
                            <Link
                              to={`/hotspots/${item.id}`}
                              className="shrink-0 font-semibold text-primary-600 dark:text-primary-400 inline-flex items-center gap-1 no-underline hover:no-underline"
                            >
                              详情
                              <Icons.ArrowRight className="w-3.5 h-3.5" />
                            </Link>
                          </div>
                        </div>
                      </div>
                    </SpotlightCard>
                  );
                })}
              </div>
            </>
          )}

          {totalPages > 1 && (
            <div className="flex flex-wrap justify-center items-center gap-2 mt-6">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => updateQuery({ page: String(Math.max(1, page - 1)) })}
                className="h-9 px-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                上一页
              </button>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 px-3 tabular-nums">
                第 {page} / {totalPages} 页
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => updateQuery({ page: String(Math.min(totalPages, page + 1)) })}
                className="h-9 px-3.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none transition-colors"
              >
                下一页
              </button>
            </div>
          )}
        </section>

        <aside className="space-y-4">
          <HotspotArchiveSidebar
            monthOptions={monthOptions}
            archiveCounts={archiveCounts}
            selectedArchive={selectedArchive}
            onArchiveChange={(value) =>
              updateQuery({ archive: value === 'all' ? null : value, range: null, page: null })
            }
          />
        </aside>
      </div>
    </div>
  );
};

export default HotspotsList;
