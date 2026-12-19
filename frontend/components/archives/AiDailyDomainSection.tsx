import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ExternalLink, Folder } from 'lucide-react';
import { AiDailyIndex, AiDailyTopics } from '../../api/aiDaily';
import { ListSkeleton } from '../Skeleton';
import { DAILY_TOPIC_PREVIEW } from './types';

interface AiDailyDomainSectionProps {
  dailyView: 'theme' | 'date';
  onChangeView: (view: 'theme' | 'date') => void;
  loading: boolean;
  dailyTopics: AiDailyTopics | null;
  dailyIndex: AiDailyIndex | null;
  filteredDailyTopics: AiDailyTopics['topics'];
  filteredDailyMonths: AiDailyIndex['months'];
  openDailyTopicGroups: Set<string>;
  expandedDailyTopics: Set<string>;
  openDailyMonths: Record<string, boolean>;
  normalizedQuery: string;
  onToggleTopicGroup: (label: string) => void;
  onToggleTopicExpand: (label: string) => void;
  onToggleDailyMonth: (month: string) => void;
}

export const AiDailyDomainSection: React.FC<AiDailyDomainSectionProps> = React.memo(
  ({
    dailyView,
    onChangeView,
    loading,
    dailyTopics,
    dailyIndex,
    filteredDailyTopics,
    filteredDailyMonths,
    openDailyTopicGroups,
    expandedDailyTopics,
    openDailyMonths,
    normalizedQuery,
    onToggleTopicGroup,
    onToggleTopicExpand,
    onToggleDailyMonth,
  }) => {
    return (
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
            {(
              [
                ['theme', '按主题聚合'],
                ['date', '按日期归档'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onChangeView(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                  dailyView === key
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            滚动保留近 30 天 AI 行业快讯与精选
          </span>
        </div>

        {loading ? (
          <ListSkeleton rows={4} />
        ) : dailyView === 'theme' ? (
          filteredDailyTopics.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
              {dailyTopics ? '未找到匹配的日报条目' : 'AI 日报主题索引暂时不可用'}
            </div>
          ) : (
            <div className="space-y-3">
              {filteredDailyTopics.map((topic) => {
                const groupOpen =
                  openDailyTopicGroups.has(topic.label) || Boolean(normalizedQuery);
                const expanded =
                  expandedDailyTopics.has(topic.label) || Boolean(normalizedQuery);
                const display = expanded
                  ? topic.items
                  : topic.items.slice(0, DAILY_TOPIC_PREVIEW);
                const hasMore = topic.items.length > DAILY_TOPIC_PREVIEW && !normalizedQuery;

                return (
                  <div
                    key={topic.label}
                    className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onToggleTopicGroup(topic.label)}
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
                        <Folder className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                        <span className="truncate">{topic.label}</span>
                      </span>
                      <span className="shrink-0 text-xs font-medium px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                        {topic.count} 条
                      </span>
                    </button>
                    {groupOpen && (
                      <div className="p-3 sm:p-4">
                        <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                          {display.map((item, idx) => (
                            <a
                              key={`${topic.label}-${item.date}-${idx}`}
                              href={item.sourceUrl || '#'}
                              target="_blank"
                              rel="noreferrer"
                              className="cv-auto-compact flex items-start gap-2.5 sm:gap-3 py-3 px-2 sm:px-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-left group min-w-0"
                            >
                              <span className="shrink-0 mt-0.5 text-xs font-mono text-slate-400 dark:text-slate-500 tabular-nums w-11">
                                {item.date.slice(5)}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-medium text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors line-clamp-1">
                                  {item.title}
                                </div>
                                {item.summary && (
                                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                                    {item.summary}
                                  </p>
                                )}
                              </div>
                              {item.sourceUrl && (
                                <ExternalLink className="shrink-0 w-3.5 h-3.5 mt-1 text-slate-300 dark:text-slate-600 group-hover:text-sky-500 transition-colors" />
                              )}
                            </a>
                          ))}
                        </div>
                        {hasMore && (
                          <button
                            type="button"
                            onClick={() => onToggleTopicExpand(topic.label)}
                            className="mt-3 w-full py-2 rounded-xl text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          >
                            {expanded ? '收起列表' : `查看该主题全部 ${topic.count} 条`}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )
        ) : filteredDailyMonths.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
            {dailyIndex ? '未找到匹配的日报日期' : 'AI 日报日期索引暂时不可用'}
          </div>
        ) : (
          <div className="space-y-3">
            {filteredDailyMonths.map((month) => {
              const open = !!openDailyMonths[month.month] || Boolean(normalizedQuery);
              return (
                <div
                  key={month.month}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => onToggleDailyMonth(month.month)}
                    aria-expanded={open}
                    className={`w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                      open ? 'border-b border-slate-100 dark:border-slate-800' : ''
                    }`}
                  >
                    <span className="flex items-center gap-2.5 text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                          open ? 'rotate-0' : '-rotate-90'
                        }`}
                      />
                      <span>{month.label}</span>
                    </span>
                    <span className="shrink-0 text-xs font-medium px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                      {month.count} 期
                    </span>
                  </button>
                  {open && (
                    <div className="p-3.5 sm:p-4 grid grid-cols-3 sm:grid-cols-6 md:grid-cols-8 gap-2">
                      {(month.days || []).map((day) => (
                        <Link
                          key={day.path}
                          to={`/ai-daily?p=${encodeURIComponent(day.path)}`}
                          className="text-center rounded-xl border border-slate-200/80 dark:border-slate-800 px-2 py-2.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50/50 dark:hover:bg-sky-500/10 transition-colors tabular-nums"
                        >
                          {day.label}
                        </Link>
                      ))}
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

AiDailyDomainSection.displayName = 'AiDailyDomainSection';
