import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Clock,
  ExternalLink,
  Flame,
  Layers,
  MessageSquare,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import { NormalizedHotStory, formatRelativeTime } from './aihotUtils';

interface AiHotStoriesTabProps {
  hotStories: NormalizedHotStory[];
  loading: boolean;
  unavailable: boolean;
  onFilteredStoriesChange?: (stories: NormalizedHotStory[]) => void;
}

const AiHotStoriesTab: React.FC<AiHotStoriesTabProps> = React.memo(
  ({ hotStories, loading, unavailable, onFilteredStoriesChange }) => {
    const [expandedHotId, setExpandedHotId] = useState<string | null>(null);
    const [hotQuery, setHotQuery] = useState('');
    const [showAllReportsByStory, setShowAllReportsByStory] = useState<Record<string, boolean>>({});

    const filteredHotStories = useMemo(() => {
      const kw = hotQuery.trim().toLowerCase();
      if (!kw) return hotStories;
      return hotStories.filter((story) => {
        const timelineText = story.timeline
          .slice(0, 8)
          .map((ev) => `${ev.title} ${ev.sourceName || ''} ${ev.summary || ''}`)
          .join(' ');
        const hay =
          `${story.title} ${story.digest || ''} ${story.sourceNames.join(' ')} ${story.keyPoints.join(' ')} ${timelineText}`.toLowerCase();
        return hay.includes(kw);
      });
    }, [hotStories, hotQuery]);

    useEffect(() => {
      onFilteredStoriesChange?.(filteredHotStories);
    }, [filteredHotStories, onFilteredStoriesChange]);

    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white min-w-0">
            <Flame className="w-4 h-4 text-primary-500 shrink-0" />
            <span>48 小时实时热点 Top 10</span>
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400 tabular-nums">
              {hotQuery.trim()
                ? `匹配 ${filteredHotStories.length} / ${hotStories.length}`
                : '点击展开 AI 摘要与多源时间线'}
            </span>
          </div>
          <div className="relative w-full sm:w-64 shrink-0">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={hotQuery}
              onChange={(e) => setHotQuery(e.target.value)}
              placeholder="过滤热点标题、信源或摘要..."
              className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 pl-8 pr-8 py-1.5 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-primary-500"
            />
            {hotQuery && (
              <button
                type="button"
                onClick={() => setHotQuery('')}
                aria-label="清空热点过滤"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {loading && <ListSkeleton rows={4} />}

        {!loading && (unavailable || hotStories.length === 0) && (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-16 px-4 text-center">
            <Flame className="w-8 h-8 text-slate-400 mx-auto mb-3" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              48h 热点数据暂未就绪
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              等待定时同步生成热点与事件时间线后自动展示。
            </p>
          </div>
        )}

        {!loading && !unavailable && hotStories.length > 0 && filteredHotStories.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-12 px-4 text-center">
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              未匹配到包含「{hotQuery.trim()}」的热点事件
            </div>
            <button
              type="button"
              onClick={() => setHotQuery('')}
              className="mt-3 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-primary-600 dark:text-primary-400 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              清空过滤词
            </button>
          </div>
        )}

        {!loading && !unavailable && filteredHotStories.length > 0 && (
          <div className="space-y-3">
            {filteredHotStories.map((story) => {
              const isOpen = expandedHotId === story.id;
              const rankStr = String(story.rank).padStart(2, '0');
              const topThree = story.rank <= 3;

              return (
                <section
                  key={story.id}
                  className={`cv-auto rounded-xl border bg-white dark:bg-slate-900 transition-colors min-w-0 ${
                    isOpen
                      ? 'border-primary-500/80 ring-1 ring-primary-500/15'
                      : 'border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setExpandedHotId((prev) => (prev === story.id ? null : story.id))}
                    aria-expanded={isOpen}
                    className="w-full text-left p-4 sm:p-5"
                  >
                    <div className="flex items-start gap-3 sm:gap-4">
                      <span
                        className={`inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg border font-mono text-xs sm:text-sm font-bold tabular-nums ${
                          topThree
                            ? 'border-primary-200/90 bg-primary-50 text-primary-700 dark:border-primary-500/30 dark:bg-primary-500/15 dark:text-primary-300'
                            : 'border-slate-200/80 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {rankStr}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2 sm:gap-3">
                          <h2 className="text-sm sm:text-lg font-semibold text-slate-900 dark:text-white leading-snug break-words min-w-0">
                            {story.title}
                          </h2>
                          <span className="shrink-0 inline-flex items-center gap-1 rounded-md border border-slate-200/80 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {isOpen ? '收起' : '时间线'}
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform ${
                                isOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </span>
                        </div>

                        {/* Metrics Row */}
                        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {typeof story.sourceCount === 'number' && (
                            <span className="inline-flex items-center gap-1">
                              <Layers className="w-3.5 h-3.5 text-primary-500" />
                              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                                {story.sourceCount}
                              </strong>{' '}
                              家信源
                            </span>
                          )}
                          {typeof story.signalCount === 'number' && (
                            <span className="inline-flex items-center gap-1">
                              <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                                {story.signalCount}
                              </strong>{' '}
                              条信号
                            </span>
                          )}
                          {typeof story.participantCount === 'number' && (
                            <span className="inline-flex items-center gap-1">
                              <Users className="w-3.5 h-3.5 text-slate-400" />
                              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                                {story.participantCount}
                              </strong>{' '}
                              参与度
                            </span>
                          )}
                          {story.latestAt && (
                            <span className="inline-flex items-center gap-1 sm:ml-auto text-[11px] text-slate-400 dark:text-slate-500">
                              <Clock className="w-3 h-3" />
                              {formatRelativeTime(story.latestAt)}
                            </span>
                          )}
                        </div>

                        {/* Source Chips */}
                        {story.sourceNames.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            {story.sourceNames.map((src) => (
                              <span
                                key={src}
                                className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300"
                              >
                                {src}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </button>

                  {/* Expanded Story Timeline & AI Digest Panel */}
                  {isOpen && (
                    <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 px-4 sm:px-6 py-5 space-y-5 rounded-b-xl">
                      {(story.digest || story.keyPoints.length > 0) && (
                        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-primary-600 dark:text-primary-400">
                            <Sparkles className="w-3.5 h-3.5" />
                            AI 事件摘要
                          </div>
                          {story.digest && (
                            <p className="mt-2 text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-line break-words">
                              {story.digest}
                            </p>
                          )}
                          {story.keyPoints.length > 0 && (
                            <ul className="mt-2.5 space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 m-0 pl-4 list-disc">
                              {story.keyPoints.map((pt, idx) => (
                                <li key={idx} className="m-0 leading-relaxed break-words">
                                  {pt}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                            多源报道时间线 ({story.timeline.length})
                          </h3>
                          <div className="flex flex-wrap items-center gap-3 text-xs">
                            {story.originalUrl && (
                              <a
                                href={story.originalUrl}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="inline-flex items-center gap-1 font-medium text-primary-600 dark:text-primary-400 hover:underline"
                              >
                                代表原文 <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {(story.storyUrl || story.aihotUrl) && (
                              <a
                                href={story.storyUrl || story.aihotUrl}
                                target="_blank"
                                rel="noreferrer noopener"
                                className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:underline"
                              >
                                AIHOT 事件页 <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>
                        </div>

                        {story.timeline.length > 0 ? (() => {
                          const showAll = Boolean(showAllReportsByStory[story.id]);
                          const visibleReports = showAll
                            ? story.timeline
                            : story.timeline.slice(0, 10);
                          const hiddenReports = story.timeline.length - visibleReports.length;
                          return (
                            <>
                              <div className="relative pl-5">
                                <div
                                  aria-hidden
                                  className="absolute left-1.5 top-2 bottom-2 w-px bg-slate-200 dark:bg-slate-800"
                                />
                                <ol className="space-y-2.5 m-0 p-0 list-none">
                                  {visibleReports.map((ev) => (
                                    <li
                                      key={ev.id}
                                      className="relative m-0 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5"
                                    >
                                      <span
                                        aria-hidden
                                        className={`absolute -left-[17px] top-4 h-2 w-2 rounded-full ring-4 ring-slate-50 dark:ring-slate-950 ${
                                          ev.firstParty ? 'bg-emerald-500' : 'bg-primary-500'
                                        }`}
                                      />
                                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                        <div className="flex items-center gap-1.5">
                                          {ev.firstParty && (
                                            <span className="rounded bg-emerald-50 dark:bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                                              一手
                                            </span>
                                          )}
                                          <span className="font-medium text-slate-600 dark:text-slate-300">
                                            {ev.sourceName || 'AIHOT 信源'}
                                          </span>
                                        </div>
                                        <span>{formatRelativeTime(ev.publishedAt)}</span>
                                      </div>
                                      {ev.originalUrl || ev.aihotUrl ? (
                                        <a
                                          href={ev.originalUrl || ev.aihotUrl}
                                          target="_blank"
                                          rel="noreferrer noopener"
                                          className="mt-1 inline-flex items-start gap-1 text-sm font-medium text-slate-900 dark:text-white hover:text-primary-600 dark:hover:text-primary-400 leading-snug break-words"
                                        >
                                          <span>{ev.title}</span>
                                          <ExternalLink className="w-3 h-3 mt-1 shrink-0 opacity-60" />
                                        </a>
                                      ) : (
                                        <div className="mt-1 text-sm font-medium text-slate-900 dark:text-white leading-snug break-words">
                                          {ev.title}
                                        </div>
                                      )}
                                      {ev.summary && (
                                        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-2">
                                          {ev.summary}
                                        </p>
                                      )}
                                    </li>
                                  ))}
                                </ol>
                              </div>
                              {story.timeline.length > 10 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowAllReportsByStory((prev) => ({
                                      ...prev,
                                      [story.id]: !prev[story.id],
                                    }))
                                  }
                                  className="mt-3 w-full rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors tabular-nums"
                                >
                                  {showAll
                                    ? '收起部分报道'
                                    : `展开其余 ${hiddenReports} 条报道（共 ${story.timeline.length} 条）`}
                                </button>
                              )}
                            </>
                          );
                        })() : (
                          <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-xs text-slate-500 dark:text-slate-400">
                            该热点暂未展开多源子报道时间线，可点击上方「代表原文」或「AIHOT 事件页」查看完整进展。
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    );
  }
);

AiHotStoriesTab.displayName = 'AiHotStoriesTab';
export default AiHotStoriesTab;
