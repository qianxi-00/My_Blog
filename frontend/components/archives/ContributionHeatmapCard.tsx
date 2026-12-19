import React, { useMemo, useState } from 'react';
import { Calendar } from 'lucide-react';
import { ArchivesHeatmapDay, ArchivesYearBucket } from '../../api/stats';
import { Skeleton } from '../Skeleton';
import {
  DateFilter,
  HEATMAP_LEVEL_CLASSES,
  HeatmapCellData,
  buildHeatmapGrid,
} from './types';

interface ContributionHeatmapCardProps {
  heatmap: ArchivesHeatmapDay[];
  years: ArchivesYearBucket[];
  loading: boolean;
  dateFilter: DateFilter;
  onSelectDay: (day: HeatmapCellData) => void;
  onSelectYear: (year: number | null) => void;
  onClearFilter: () => void;
}

export const ContributionHeatmapCard: React.FC<ContributionHeatmapCardProps> = React.memo(
  ({
    heatmap,
    years,
    loading,
    dateFilter,
    onSelectDay,
    onSelectYear,
    onClearFilter,
  }) => {
    const [hovered, setHovered] = useState<{ cell: HeatmapCellData; colIndex: number } | null>(null);
    const grid = useMemo(() => buildHeatmapGrid(heatmap), [heatmap]);

    const monthLabelMap = useMemo(() => {
      const map = new Map<number, string>();
      grid.monthLabels.forEach((m) => map.set(m.colIndex, m.label));
      return map;
    }, [grid.monthLabels]);

    const isCellSelected = (cell: HeatmapCellData): boolean => {
      if (!dateFilter) return false;
      if (dateFilter.mode === 'day') return cell.date === dateFilter.date;
      if (dateFilter.mode === 'month') return cell.date.startsWith(dateFilter.month);
      return cell.date.startsWith(`${dateFilter.year}-`);
    };

    return (
      <section
        aria-label="365 天创作活跃热力图"
        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 min-w-0 overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>365 天创作活跃热力图</span>
            </h2>
            {!loading && (
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                近一年累计发布{' '}
                <strong className="font-semibold text-slate-800 dark:text-slate-200">
                  {grid.totalCount.toLocaleString('zh-CN')}
                </strong>{' '}
                篇 · 活跃{' '}
                <strong className="font-semibold text-slate-800 dark:text-slate-200">
                  {grid.activeDays}
                </strong>{' '}
                天
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
            <span className="sm:hidden text-slate-400 dark:text-slate-500 mr-1">左右滑动 →</span>
            <span>少</span>
            <div className="flex items-center gap-1" aria-hidden="true">
              {([0, 1, 2, 3, 4] as const).map((lvl) => (
                <span
                  key={lvl}
                  className={`inline-block w-2.5 h-2.5 rounded-[2.5px] ${HEATMAP_LEVEL_CLASSES[lvl]}`}
                />
              ))}
            </div>
            <span>多</span>
          </div>
        </div>

        {loading ? (
          <div className="space-y-3">
            <Skeleton className="h-[118px] w-full rounded-xl" />
            <div className="flex gap-2">
              <Skeleton className="h-7 w-20 rounded-lg" />
              <Skeleton className="h-7 w-24 rounded-lg" />
              <Skeleton className="h-7 w-24 rounded-lg" />
            </div>
          </div>
        ) : (
          <>
            <div className="relative max-w-full overflow-x-auto pb-2 -mx-1 px-1 custom-scrollbar">
              <div className="inline-flex flex-col min-w-max">
                {/* 月份标签行 */}
                <div className="flex items-end mb-1.5 pl-6">
                  {grid.weeks.map((_, colIdx) => {
                    const label = monthLabelMap.get(colIdx);
                    return (
                      <div
                        key={colIdx}
                        className="w-[14px] sm:w-[15px] shrink-0 text-[10px] leading-none text-slate-400 dark:text-slate-500 select-none overflow-visible whitespace-nowrap"
                      >
                        {label || ''}
                      </div>
                    );
                  })}
                </div>

                {/* 周一/三/五标签 + 53周 × 7天方格 */}
                <div className="flex items-start gap-1.5">
                  <div className="grid grid-rows-7 gap-[3px] w-4 text-[10px] text-slate-400 dark:text-slate-500 select-none pt-[1px]">
                    <span className="h-[11px] sm:h-[12px] leading-[11px]" />
                    <span className="h-[11px] sm:h-[12px] leading-[11px]">一</span>
                    <span className="h-[11px] sm:h-[12px] leading-[11px]" />
                    <span className="h-[11px] sm:h-[12px] leading-[11px]">三</span>
                    <span className="h-[11px] sm:h-[12px] leading-[11px]" />
                    <span className="h-[11px] sm:h-[12px] leading-[11px]">五</span>
                    <span className="h-[11px] sm:h-[12px] leading-[11px]" />
                  </div>

                  <div
                    className="flex gap-[3px]"
                    onMouseLeave={() => setHovered(null)}
                  >
                    {grid.weeks.map((week, colIndex) => (
                      <div key={colIndex} className="grid grid-rows-7 gap-[3px]">
                        {week.map((cell, rowIndex) => {
                          if (!cell) {
                            return (
                              <span
                                key={`empty-${colIndex}-${rowIndex}`}
                                className="w-[11px] h-[11px] sm:w-[12px] sm:h-[12px]"
                                aria-hidden="true"
                              />
                            );
                          }
                          const selected = isCellSelected(cell);
                          const isHovered = hovered?.cell.date === cell.date;
                          const tooltipAlign =
                            colIndex < 8
                              ? 'left-0'
                              : colIndex > grid.weeks.length - 9
                                ? 'right-0'
                                : 'left-1/2 -translate-x-1/2';
                          const tooltipVertical =
                            rowIndex < 3 ? 'top-full mt-2' : 'bottom-full mb-2';

                          return (
                            <div key={cell.date} className="relative">
                              <button
                                type="button"
                                onMouseEnter={() => setHovered({ cell, colIndex })}
                                onFocus={() => setHovered({ cell, colIndex })}
                                onBlur={() =>
                                  setHovered((prev) => (prev?.cell.date === cell.date ? null : prev))
                                }
                                onClick={() => onSelectDay(cell)}
                                aria-label={`${cell.date}：共 ${cell.count} 篇（文章 ${cell.articles}，热点 ${cell.hotspots}）`}
                                className={`block w-[11px] h-[11px] sm:w-[12px] sm:h-[12px] rounded-[2.5px] transition-transform duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${HEATMAP_LEVEL_CLASSES[cell.level]} ${
                                  selected
                                    ? 'ring-2 ring-sky-500 dark:ring-sky-400 scale-110 z-10'
                                    : cell.count > 0
                                      ? 'hover:scale-125 cursor-pointer'
                                      : 'hover:ring-1 hover:ring-slate-400 dark:hover:ring-slate-500 cursor-pointer'
                                }`}
                              />
                              {isHovered && (
                                <div
                                  role="tooltip"
                                  className={`pointer-events-none hidden sm:block absolute ${tooltipVertical} ${tooltipAlign} z-30 w-max rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] text-white shadow-lg`}
                                >
                                  <div className="font-semibold tabular-nums text-slate-100">
                                    {cell.date}
                                    <span className="ml-1.5 text-emerald-300">
                                      {cell.count > 0 ? `${cell.count} 篇` : '无更新'}
                                    </span>
                                  </div>
                                  <div className="text-slate-300 tabular-nums mt-0.5">
                                    原创文章 {cell.articles} · AI 热点 {cell.hotspots}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* 实时详情条 & 年度快捷跳转 */}
            <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums min-h-[20px] flex items-center gap-2">
                {hovered ? (
                  <>
                    <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {hovered.cell.date}
                    </span>
                    <span>
                      共 {hovered.cell.count} 篇（文章 {hovered.cell.articles} · 热点{' '}
                      {hovered.cell.hotspots}）
                    </span>
                  </>
                ) : (
                  <span>点击任意活跃日期或年份，快速定位时间轴归档</span>
                )}
              </div>

              {years.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClearFilter();
                      onSelectYear(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                      !dateFilter
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    全部年份
                  </button>
                  {years.map((bucket) => {
                    const active = dateFilter?.mode === 'year' && dateFilter.year === bucket.year;
                    return (
                      <button
                        key={bucket.year}
                        type="button"
                        onClick={() => onSelectYear(active ? null : bucket.year)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors tabular-nums ${
                          active
                            ? 'bg-sky-50 text-sky-700 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <span>{bucket.year}</span>
                        <span
                          className={`text-[11px] ${
                            active ? 'text-sky-600 dark:text-sky-300' : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {bucket.total}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </section>
    );
  },
);

ContributionHeatmapCard.displayName = 'ContributionHeatmapCard';
