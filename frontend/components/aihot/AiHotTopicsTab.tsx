import React, { useMemo, useState } from 'react';
import { ArrowLeft, Building2, ChevronRight, Compass, Cpu, Search } from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import FeedItemCard from './FeedItemCard';
import {
  CANONICAL_COMPANIES,
  CANONICAL_TECHNOLOGIES,
  NormalizedFeedItem,
  NormalizedTopic,
  formatRelativeTime,
} from './aihotUtils';

interface AiHotTopicsTabProps {
  topics: NormalizedTopic[];
  loading: boolean;
  unavailable: boolean;
  readSet: Set<string>;
  starredMap: Record<string, NormalizedFeedItem>;
  onMarkRead: (id: string) => void;
  onToggleStar: (item: NormalizedFeedItem) => void;
}

const TopicCardGrid: React.FC<{
  topics: NormalizedTopic[];
  onSelect: (id: string) => void;
}> = React.memo(({ topics, onSelect }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
    {topics.map((topic) => (
      <button
        key={topic.id}
        type="button"
        onClick={() => onSelect(topic.id)}
        className="cv-auto-compact group min-w-0 text-left rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-primary-400/80 dark:hover:border-primary-500/60 transition-colors"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-sm text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate">
            {topic.name}
          </span>
          <span
            className={`shrink-0 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
              topic.count > 0
                ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                : 'bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500'
            }`}
          >
            {topic.count} 条
          </span>
        </div>
        <p className="mt-2 text-xs text-slate-600 dark:text-slate-400 line-clamp-2 min-h-[2rem] leading-relaxed">
          {topic.items[0]?.title || '当前窗口暂无最新匹配动态'}
        </p>
        <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
          <span>{topic.latestAt ? formatRelativeTime(topic.latestAt) : '静默'}</span>
          <ChevronRight className="w-3.5 h-3.5 opacity-60 group-hover:translate-x-0.5 transition-transform" />
        </div>
      </button>
    ))}
  </div>
));

TopicCardGrid.displayName = 'TopicCardGrid';

const AiHotTopicsTab: React.FC<AiHotTopicsTabProps> = React.memo(
  ({ topics, loading, unavailable, readSet, starredMap, onMarkRead, onToggleStar }) => {
    const [selectedTopicId, setSelectedTopicId] = useState<string | null>(null);
    const [topicSearch, setTopicSearch] = useState('');

    const { companyTopics, techTopics } = useMemo(() => {
      const kw = topicSearch.trim().toLowerCase();
      const matchTopic = (t: NormalizedTopic) =>
        !kw ||
        t.name.toLowerCase().includes(kw) ||
        (t.items[0]?.title || '').toLowerCase().includes(kw);

      const sortByCanonical = (arr: NormalizedTopic[], canonical: string[]) =>
        [...arr].sort((a, b) => {
          const ia = canonical.indexOf(a.name);
          const ib = canonical.indexOf(b.name);
          if (ia !== -1 && ib !== -1) return ia - ib;
          if (ia !== -1) return -1;
          if (ib !== -1) return 1;
          return b.count - a.count;
        });

      return {
        companyTopics: sortByCanonical(
          topics.filter((t) => t.group === 'companies' && matchTopic(t)),
          CANONICAL_COMPANIES
        ),
        techTopics: sortByCanonical(
          topics.filter((t) => t.group === 'technologies' && matchTopic(t)),
          CANONICAL_TECHNOLOGIES
        ),
      };
    }, [topics, topicSearch]);

    const activeTopic = useMemo(
      () => (selectedTopicId ? topics.find((t) => t.id === selectedTopicId) || null : null),
      [topics, selectedTopicId]
    );

    return (
      <div className="space-y-6">
        {loading && <ListSkeleton rows={4} />}

        {!loading && (unavailable || topics.length === 0) && (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-16 px-4 text-center">
            <Compass className="w-8 h-8 text-slate-400 mx-auto mb-3" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              公司与技术主题索引尚未生成
            </h2>
            <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
              待定时任务生成 <code className="font-mono text-xs">/data/ai-topics.json</code> 后自动呈现公司与技术方向聚合视图。
            </p>
          </div>
        )}

        {!loading && !unavailable && topics.length > 0 && activeTopic && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-sm min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedTopicId(null)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  全部主题
                </button>
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="font-bold text-slate-900 dark:text-white truncate">
                  {activeTopic.name}
                </span>
                <span className="rounded-md bg-primary-50 dark:bg-primary-500/15 px-2 py-0.5 text-xs font-semibold text-primary-700 dark:text-primary-300 tabular-nums shrink-0">
                  {activeTopic.count} 条匹配
                </span>
              </div>
              {activeTopic.latestAt && (
                <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                  最新 {formatRelativeTime(activeTopic.latestAt)}
                </span>
              )}
            </div>

            {activeTopic.items.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-14 text-center text-sm text-slate-500 dark:text-slate-400">
                最近窗口内暂无与 {activeTopic.name} 直接相关的动态。
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                {activeTopic.items.map((item) => (
                  <FeedItemCard
                    key={`${activeTopic.id}-${item.id}`}
                    item={item}
                    isRead={readSet.has(item.id)}
                    isStarred={Boolean(starredMap[item.id])}
                    onMarkRead={onMarkRead}
                    onToggleStar={onToggleStar}
                  />
                ))}
              </div>
            )}
          </div>
        )}

        {!loading && !unavailable && topics.length > 0 && !activeTopic && (
          <>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
              <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                共追踪 <strong className="text-slate-900 dark:text-white">{topics.length}</strong>{' '}
                个核心主题（点击卡片进入专题动态流）
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={topicSearch}
                  onChange={(e) => setTopicSearch(e.target.value)}
                  placeholder="快速查找公司或技术方向..."
                  className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 pl-8 pr-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-primary-500"
                />
              </div>
            </div>

            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-primary-500" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">公司与模型</h2>
                <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                  ({companyTopics.length})
                </span>
              </div>
              <TopicCardGrid topics={companyTopics} onSelect={setSelectedTopicId} />
            </section>

            <section className="space-y-3">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-primary-500" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">技术方向</h2>
                <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                  ({techTopics.length})
                </span>
              </div>
              <TopicCardGrid topics={techTopics} onSelect={setSelectedTopicId} />
            </section>
          </>
        )}
      </div>
    );
  }
);

AiHotTopicsTab.displayName = 'AiHotTopicsTab';
export default AiHotTopicsTab;
