import React from 'react';
import {
  BookMarked,
  Calendar,
  ChevronDown,
  Flame,
  Search,
  Tag as TagIcon,
} from 'lucide-react';
import {
  HotTopicListItem,
  HotTopicMeta,
  prefetchHotspotDetail,
} from '../../api/hotspots';
import { CitationInput } from '../../utils/citations';
import { formatCompactNumber } from '../../utils/helpers';
import { ListSkeleton } from '../Skeleton';
import { DateFilter, LazyGroupState, formatDateShort } from './types';

interface DayHotspotsState {
  date: string;
  items: HotTopicListItem[];
  total: number;
  loading: boolean;
}

interface HotspotsDomainSectionProps {
  hotspotView: 'theme' | 'time';
  onChangeView: (view: 'theme' | 'time') => void;
  normalizedQuery: string;
  searchQuery: string;
  dateFilter: DateFilter;
  dayHotspots: DayHotspotsState | null;
  hotspotSearchItems: HotTopicListItem[];
  hotspotSearchTotal: number;
  hotspotSearchLoading: boolean;
  hotspotMeta: HotTopicMeta | null;
  hotspotMetaLoading: boolean;
  hotspotThemeCounts: Array<{ name: string; count: number }>;
  filteredHotspotMonths: Array<{ month: string; count: number }>;
  openHotspotThemes: Set<string>;
  openHotspotMonths: Record<string, boolean>;
  themeGroups: Record<string, LazyGroupState>;
  monthGroups: Record<string, LazyGroupState>;
  onToggleTheme: (theme: string) => void;
  onToggleMonth: (month: string) => void;
  onLoadMoreTheme: (theme: string, nextPage: number) => void;
  onLoadMoreMonth: (month: string, nextPage: number) => void;
  onNavigateHotspot: (id: number) => void;
  onCite: (input: CitationInput) => void;
}

function buildHotspotCitation(h: HotTopicListItem): CitationInput {
  return {
    type: 'hotspot',
    id: h.id,
    slug: h.slug,
    title: h.title,
    author: 'QianXi',
    publishedAt: h.published_at || h.topic_date,
    category: h.primary_category || h.topic_tag,
    summary: h.summary,
    url: `/hotspots/${h.id}`,
  };
}

export const HotspotsDomainSection: React.FC<HotspotsDomainSectionProps> = React.memo(
  ({
    hotspotView,
    onChangeView,
    normalizedQuery,
    searchQuery,
    dateFilter,
    dayHotspots,
    hotspotSearchItems,
    hotspotSearchTotal,
    hotspotSearchLoading,
    hotspotMeta,
    hotspotMetaLoading,
    hotspotThemeCounts,
    filteredHotspotMonths,
    openHotspotThemes,
    openHotspotMonths,
    themeGroups,
    monthGroups,
    onToggleTheme,
    onToggleMonth,
    onLoadMoreTheme,
    onLoadMoreMonth,
    onNavigateHotspot,
    onCite,
  }) => {
    const renderHotspotRow = (h: HotTopicListItem) => (
      <div
        key={h.id}
        className="cv-auto-compact flex items-start gap-1.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors group min-w-0 pr-1.5"
      >
        <button
          type="button"
          onMouseEnter={() => prefetchHotspotDetail(h.id)}
          onFocus={() => prefetchHotspotDetail(h.id)}
          onClick={() => onNavigateHotspot(h.id)}
          className="flex-1 flex items-start gap-2.5 sm:gap-3 py-3 px-2 sm:px-2.5 text-left min-w-0"
        >
          <span className="shrink-0 mt-0.5 text-xs font-mono text-slate-400 dark:text-slate-500 tabular-nums w-11">
            {formatDateShort(h.topic_date || h.published_at)}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors line-clamp-1">
                {h.title}
              </span>
            </div>
            {h.summary && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                {h.summary}
              </p>
            )}
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              {h.primary_category && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70">
                  {h.primary_category}
                </span>
              )}
              {typeof h.review_score === 'number' && h.review_score > 0 && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium tabular-nums bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25">
                  评审 {h.review_score}
                </span>
              )}
              {h.series_title && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/25">
                  {h.series_title}
                </span>
              )}
            </div>
          </div>
          <span className="shrink-0 mt-0.5 inline-flex items-center gap-1 text-xs text-slate-400 dark:text-slate-500 tabular-nums">
            <Flame className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
            {formatCompactNumber(h.heat_score)}
          </span>
        </button>
        <button
          type="button"
          onClick={() => onCite(buildHotspotCitation(h))}
          title="引用本篇精读（BibTeX / GB/T 7714 / IEEE / APA）"
          aria-label={`引用热点：${h.title}`}
          className="shrink-0 mt-2.5 p-1.5 rounded-lg text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-500/10 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-all"
        >
          <BookMarked className="w-3.5 h-3.5" />
        </button>
      </div>
    );

    return (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
            {(
              [
                ['theme', 'LLM 归一主题'],
                ['time', '年月时间轴'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onChangeView(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  hotspotView === key
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {normalizedQuery
              ? `全站检索命中 ${hotspotSearchTotal} 条`
              : hotspotView === 'theme'
                ? '点击主题分组按需懒加载，零全表拉取'
                : '按专题日期归月，点击按需懒加载'}
          </span>
        </div>

        {/* 单日精确结果面板（点击热力图具体某日时展示） */}
        {dateFilter?.mode === 'day' && !normalizedQuery && dayHotspots && (
          <div className="rounded-2xl border border-sky-200/80 dark:border-sky-500/30 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-sky-50/50 dark:bg-sky-500/10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                <Calendar className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                <span>{dayHotspots.date} 当日热点精读</span>
              </div>
              <span className="text-xs font-medium text-sky-700 dark:text-sky-300 tabular-nums">
                {dayHotspots.loading ? '加载中…' : `${dayHotspots.total} 篇`}
              </span>
            </div>
            <div className="p-3 sm:p-4">
              {dayHotspots.loading ? (
                <ListSkeleton rows={2} />
              ) : dayHotspots.items.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  当日暂无已发布热点精读，可点击上方「扩展至 {dateFilter.month}」浏览整月归档。
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {dayHotspots.items.map(renderHotspotRow)}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 即时搜索模式 */}
        {normalizedQuery ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
            {hotspotSearchLoading ? (
              <ListSkeleton rows={3} />
            ) : hotspotSearchItems.length === 0 ? (
              <div className="py-10 text-center">
                <Search className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto mb-2.5" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  未找到包含「{searchQuery.trim()}」的热点精读
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {hotspotSearchItems.map(renderHotspotRow)}
              </div>
            )}
          </div>
        ) : hotspotMetaLoading && !hotspotMeta ? (
          <ListSkeleton rows={4} />
        ) : hotspotView === 'theme' ? (
          hotspotThemeCounts.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
              暂无按主题归档的热点，请切换「年月时间轴」视图查看。
            </div>
          ) : (
            <div className="space-y-3">
              {hotspotThemeCounts.map(({ name: theme, count }) => {
                const groupOpen = openHotspotThemes.has(theme);
                const state = themeGroups[theme];
                const items = state?.items || [];
                const hasMore = Boolean(state?.loaded && items.length < state.total);
                return (
                  <div
                    key={theme}
                    className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleTheme(theme)}
                      aria-expanded={groupOpen}
                      className={`w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                        groupOpen ? 'border-b border-slate-100 dark:border-slate-800' : ''
                      }`}
                    >
                      <span className="flex items-center gap-2.5 text-sm sm:text-base font-semibold text-slate-900 dark:text-white min-w-0">
                        <ChevronDown
                          className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                            groupOpen ? 'rotate-0' : '-rotate-90'
                          }`}
                        />
                        <TagIcon className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                        <span className="truncate">{theme}</span>
                      </span>
                      <span className="shrink-0 text-xs font-medium px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                        {count} 篇
                      </span>
                    </button>
                    {groupOpen && (
                      <div className="p-3 sm:p-4">
                        {state?.loading && items.length === 0 ? (
                          <ListSkeleton rows={2} />
                        ) : items.length === 0 ? (
                          <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                            暂无条目
                          </div>
                        ) : (
                          <>
                            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                              {items.map(renderHotspotRow)}
                            </div>
                            {hasMore && (
                              <button
                                type="button"
                                disabled={state?.loading}
                                onClick={() => onLoadMoreTheme(theme, (state?.page || 1) + 1)}
                                className="mt-3 w-full py-2 rounded-xl text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                              >
                                {state?.loading
                                  ? '正在加载更多…'
                                  : `加载更多（已显示 ${items.length} / ${state?.total || count}）`}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : filteredHotspotMonths.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
            当前时间范围内暂无已发布热点
          </div>
        ) : (
          <div className="space-y-3">
            {filteredHotspotMonths.map(({ month, count }) => {
              const open = !!openHotspotMonths[month];
              const state = monthGroups[month];
              const items = state?.items || [];
              const hasMore = Boolean(state?.loaded && items.length < state.total);
              return (
                <div
                  key={month}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => onToggleMonth(month)}
                    aria-expanded={open}
                    className={`w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                      open ? 'border-b border-slate-100 dark:border-slate-800' : ''
                    }`}
                  >
                    <span className="flex items-center gap-2.5 text-sm sm:text-base font-semibold text-slate-900 dark:text-white tabular-nums">
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                          open ? 'rotate-0' : '-rotate-90'
                        }`}
                      />
                      <Calendar className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span>{month}</span>
                    </span>
                    <span className="shrink-0 text-xs font-medium px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                      {count} 篇
                    </span>
                  </button>
                  {open && (
                    <div className="p-3 sm:p-4">
                      {state?.loading && items.length === 0 ? (
                        <ListSkeleton rows={2} />
                      ) : items.length === 0 ? (
                        <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          本月暂无条目
                        </div>
                      ) : (
                        <>
                          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                            {items.map(renderHotspotRow)}
                          </div>
                          {hasMore && (
                            <button
                              type="button"
                              disabled={state?.loading}
                              onClick={() => onLoadMoreMonth(month, (state?.page || 1) + 1)}
                              className="mt-3 w-full py-2 rounded-xl text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                            >
                              {state?.loading
                                ? '正在加载更多…'
                                : `加载更多（已显示 ${items.length} / ${state?.total || count}）`}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    );
  },
);

HotspotsDomainSection.displayName = 'HotspotsDomainSection';
