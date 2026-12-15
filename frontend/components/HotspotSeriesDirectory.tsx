import React from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, ChevronLeft, ChevronRight, Layers, Sparkles } from 'lucide-react';
import {
  prefetchHotspotDetail,
  RelatedHotspotItem,
  SeriesInfo,
} from '../api/hotspots';

export interface HotspotSeriesDirectoryProps {
  currentHotspotId: number;
  seriesInfo?: SeriesInfo | null;
  relatedHotspots?: RelatedHotspotItem[];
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

const HotspotSeriesDirectory: React.FC<HotspotSeriesDirectoryProps> = ({
  currentHotspotId,
  seriesInfo,
  relatedHotspots = [],
}) => {
  const hasSeries = Boolean(seriesInfo && seriesInfo.series_key);
  const hasRelated = Array.isArray(relatedHotspots) && relatedHotspots.length > 0;

  if (!hasSeries && !hasRelated) {
    return null;
  }

  const totalLessons = seriesInfo
    ? Math.max(seriesInfo.total_lessons || 0, seriesInfo.published_count || 0, 1)
    : 1;
  const publishedCount = seriesInfo?.published_count || 0;
  const progressPct = Math.min(100, Math.round((publishedCount / totalLessons) * 100));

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

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              <span>专栏更新进度</span>
              <span>{progressPct}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-primary-500 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {seriesInfo.lessons && seriesInfo.lessons.length > 0 && (
            <nav aria-label="专栏讲次列表" className="max-h-64 overflow-y-auto pr-1 space-y-1">
              {seriesInfo.lessons.map((lesson, idx) => {
                const isCurrent = lesson.id === currentHotspotId;
                const orderNum = lesson.lesson_order ?? idx + 1;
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
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      第{orderNum}讲
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-2 leading-snug">{lesson.title}</div>
                      {diffMeta && (
                        <span
                          className={`mt-1 inline-block rounded border px-1.5 py-px text-[10px] font-medium ${diffMeta.tone}`}
                        >
                          {diffMeta.label}
                        </span>
                      )}
                    </div>
                  </Link>
                );
              })}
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
