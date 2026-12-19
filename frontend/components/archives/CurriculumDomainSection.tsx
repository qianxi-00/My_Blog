import React from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ChevronDown, GraduationCap } from 'lucide-react';
import {
  LearningPath,
  LearningPathOverview,
  prefetchHotspotDetail,
} from '../../api/hotspots';
import { ListSkeleton } from '../Skeleton';
import { getDifficultyMeta } from './types';

interface CurriculumDomainSectionProps {
  loading: boolean;
  learningOverview: LearningPathOverview | null;
  filteredTracks: LearningPath[];
  expandedTracks: Set<string>;
  normalizedQuery: string;
  onToggleTrack: (seriesKey: string) => void;
}

export const CurriculumDomainSection: React.FC<CurriculumDomainSectionProps> = React.memo(
  ({
    loading,
    learningOverview,
    filteredTracks,
    expandedTracks,
    normalizedQuery,
    onToggleTrack,
  }) => {
    return (
      <section className="space-y-4">
        {loading ? (
          <ListSkeleton rows={4} />
        ) : !learningOverview || filteredTracks.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
            <GraduationCap className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {normalizedQuery ? '没有匹配的教学专栏或讲次' : '教学专栏路径正在筹备中'}
            </p>
          </div>
        ) : (
          <>
            {/* 总进度条 */}
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                  <GraduationCap className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                  <span>一期 AI 系统教学路径</span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  共 {learningOverview.total_tracks} 条体系化专栏，按讲次从原理到工程循序渐进
                </p>
              </div>
              <div className="w-full sm:w-64 space-y-1.5">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-slate-500 dark:text-slate-400">总更新进度</span>
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {learningOverview.published_lessons} / {learningOverview.total_lessons} 讲
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-300"
                    style={{
                      width: `${
                        learningOverview.total_lessons > 0
                          ? Math.min(
                              100,
                              Math.round(
                                (learningOverview.published_lessons /
                                  learningOverview.total_lessons) *
                                  100,
                              ),
                            )
                          : 0
                      }%`,
                    }}
                  />
                </div>
              </div>
            </div>

            {/* 5 条专栏卡片 */}
            <div className="space-y-3">
              {filteredTracks.map((track) => {
                const isExpanded =
                  expandedTracks.has(track.series_key) || Boolean(normalizedQuery);
                const pct =
                  track.total_lessons > 0
                    ? Math.min(100, Math.round((track.published_count / track.total_lessons) * 100))
                    : 0;
                const diff = getDifficultyMeta(track.difficulty_level);

                return (
                  <div
                    key={track.series_key}
                    className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleTrack(track.series_key)}
                      aria-expanded={isExpanded}
                      className={`w-full p-4 sm:p-5 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${
                        isExpanded ? 'border-b border-slate-100 dark:border-slate-800' : ''
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <ChevronDown
                              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                                isExpanded ? 'rotate-0' : '-rotate-90'
                              }`}
                            />
                            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                              {track.title}
                            </h3>
                            {track.primary_category && (
                              <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                {track.primary_category}
                              </span>
                            )}
                            {diff && (
                              <span
                                className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${diff.cls}`}
                              >
                                {diff.text}
                              </span>
                            )}
                            {track.beginner_friendly && (
                              <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25">
                                新手友好
                              </span>
                            )}
                            {track.completed && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                                <CheckCircle2 className="w-3 h-3" />
                                已完结
                              </span>
                            )}
                          </div>
                          {(track.subtitle || track.description) && (
                            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 pl-6 line-clamp-2">
                              {track.subtitle || track.description}
                            </p>
                          )}
                        </div>

                        <div className="pl-6 sm:pl-0 sm:w-44 shrink-0 space-y-1.5">
                          <div className="flex items-center justify-between text-xs tabular-nums">
                            <span className="text-slate-500 dark:text-slate-400">
                              {track.published_count} / {track.total_lessons} 讲
                            </span>
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {pct}%
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-sky-600 dark:bg-sky-400 transition-all duration-300"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="p-3 sm:p-4 bg-slate-50/40 dark:bg-slate-950/30">
                        {!track.lessons || track.lessons.length === 0 ? (
                          <div className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                            本专栏讲次正在陆续发布中，敬请期待。
                          </div>
                        ) : (
                          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                            {track.lessons.map((lesson, idx) => {
                              const lessonDiff = getDifficultyMeta(lesson.difficulty_level);
                              return (
                                <Link
                                  key={lesson.id}
                                  to={`/hotspots/${lesson.id}`}
                                  onMouseEnter={() => prefetchHotspotDetail(lesson.id)}
                                  onFocus={() => prefetchHotspotDetail(lesson.id)}
                                  className="cv-auto-compact flex items-center gap-2.5 sm:gap-3 py-2.5 px-2.5 sm:px-3 rounded-xl hover:bg-white dark:hover:bg-slate-900 transition-colors group min-w-0"
                                >
                                  <span className="shrink-0 text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                                    第 {lesson.lesson_order ?? idx + 1} 讲
                                  </span>
                                  <span className="flex-1 min-w-0 text-sm font-medium text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate transition-colors">
                                    {lesson.title}
                                  </span>
                                  {lessonDiff && (
                                    <span
                                      className={`shrink-0 hidden sm:inline-flex px-2 py-0.5 rounded-md text-[11px] border ${lessonDiff.cls}`}
                                    >
                                      {lessonDiff.text}
                                    </span>
                                  )}
                                </Link>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
    );
  },
);

CurriculumDomainSection.displayName = 'CurriculumDomainSection';
