import React, { useEffect, useMemo, useState } from 'react';
import { CheckCheck, Inbox, Search, Sparkles, Star, X } from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import FeedItemCard from './FeedItemCard';
import {
  FEED_CATEGORIES,
  FEED_PAGE_SIZE,
  FeedCategoryKey,
  NormalizedFeedItem,
} from './aihotUtils';

interface AiHotFeedTabProps {
  feedSelected: NormalizedFeedItem[];
  feedAll: NormalizedFeedItem[];
  starredItems: NormalizedFeedItem[];
  starredMap: Record<string, NormalizedFeedItem>;
  readSet: Set<string>;
  loading: boolean;
  unavailable: boolean;
  onMarkRead: (id: string) => void;
  onMarkManyRead: (ids: string[]) => void;
  onToggleStar: (item: NormalizedFeedItem) => void;
  onFilteredItemsChange?: (items: NormalizedFeedItem[]) => void;
}

const AiHotFeedTab: React.FC<AiHotFeedTabProps> = React.memo(
  ({
    feedSelected,
    feedAll,
    starredItems,
    starredMap,
    readSet,
    loading,
    unavailable,
    onMarkRead,
    onMarkManyRead,
    onToggleStar,
    onFilteredItemsChange,
  }) => {
    const [feedMode, setFeedMode] = useState<'selected' | 'all'>('selected');
    const [feedCategory, setFeedCategory] = useState<FeedCategoryKey>('all');
    const [feedQuery, setFeedQuery] = useState('');
    const [unreadOnly, setUnreadOnly] = useState(false);
    const [starredOnly, setStarredOnly] = useState(false);
    const [feedPage, setFeedPage] = useState(1);

    useEffect(() => {
      setFeedPage(1);
    }, [feedMode, feedCategory, feedQuery, unreadOnly, starredOnly]);

    const activeFeedPool = useMemo(
      () => (starredOnly ? starredItems : feedMode === 'selected' ? feedSelected : feedAll),
      [starredOnly, starredItems, feedMode, feedSelected, feedAll]
    );

    const feedCategoryCounts = useMemo(() => {
      const counts: Record<FeedCategoryKey, number> = {
        all: activeFeedPool.length,
        firsthand: 0,
        model: 0,
        product: 0,
        industry: 0,
        paper: 0,
        tutorial: 0,
        opinion: 0,
      };
      activeFeedPool.forEach((item) => {
        if (item.categoryKey !== 'other') {
          counts[item.categoryKey] += 1;
        }
      });
      return counts;
    }, [activeFeedPool]);

    const unreadCountInPool = useMemo(
      () => activeFeedPool.filter((item) => !readSet.has(item.id)).length,
      [activeFeedPool, readSet]
    );

    const filteredFeedItems = useMemo(() => {
      const kw = feedQuery.trim().toLowerCase();
      return activeFeedPool.filter((item) => {
        if (feedCategory !== 'all' && item.categoryKey !== feedCategory) return false;
        if (unreadOnly && readSet.has(item.id)) return false;
        if (kw) {
          const hay =
            `${item.title} ${item.originalTitle || ''} ${item.summary || ''} ${item.reason || ''} ${item.sourceName || ''} ${item.categoryLabel}`.toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      });
    }, [activeFeedPool, feedCategory, unreadOnly, readSet, feedQuery]);

    useEffect(() => {
      onFilteredItemsChange?.(filteredFeedItems);
    }, [filteredFeedItems, onFilteredItemsChange]);

    const feedTotalPages = Math.max(1, Math.ceil(filteredFeedItems.length / FEED_PAGE_SIZE));
    const pagedFeedItems = filteredFeedItems.slice(
      (feedPage - 1) * FEED_PAGE_SIZE,
      feedPage * FEED_PAGE_SIZE
    );

    return (
      <div className="space-y-5">
        {/* Feed Controls Panel */}
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            {/* Selected / All Segmented Toggle & Bookmarks */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-0.5 tabular-nums">
                <button
                  type="button"
                  onClick={() => setFeedMode('selected')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                    feedMode === 'selected'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-primary-500" />
                  精选
                  <span className="text-[11px] opacity-65">{feedSelected.length}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFeedMode('all')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                    feedMode === 'all'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  全部
                  <span className="text-[11px] opacity-65">{feedAll.length}</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setUnreadOnly((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors tabular-nums ${
                  unreadOnly
                    ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                    : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    unreadOnly ? 'bg-primary-500' : 'bg-slate-400'
                  }`}
                />
                只看未读 ({unreadCountInPool})
              </button>

              <button
                type="button"
                onClick={() => setStarredOnly((prev) => !prev)}
                aria-pressed={starredOnly}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors tabular-nums ${
                  starredOnly
                    ? 'border-amber-400 bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40'
                    : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${starredOnly ? 'fill-current' : 'text-amber-500'}`} />
                稍后精读 ({starredItems.length})
              </button>

              <button
                type="button"
                disabled={unreadCountInPool === 0}
                onClick={() => onMarkManyRead(filteredFeedItems.map((i) => i.id))}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                全部标为已读
              </button>
            </div>

            {/* Live Search */}
            <div className="relative w-full lg:w-72">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={feedQuery}
                onChange={(e) => setFeedQuery(e.target.value)}
                placeholder="搜索标题、摘要、推荐理由或信源..."
                className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 pl-8 pr-8 py-1.5 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-primary-500"
              />
              {feedQuery && (
                <button
                  type="button"
                  onClick={() => setFeedQuery('')}
                  aria-label="清空搜索"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Category Pills (hide zero-count secondary categories unless actively selected) */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 pt-2 border-t border-slate-100 dark:border-slate-800">
            {FEED_CATEGORIES.filter(
              (cat) =>
                cat.key === 'all' || feedCategoryCounts[cat.key] > 0 || feedCategory === cat.key
            ).map((cat) => {
              const active = feedCategory === cat.key;
              const count = feedCategoryCounts[cat.key];
              return (
                <button
                  key={cat.key}
                  type="button"
                  onClick={() => setFeedCategory(cat.key)}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors tabular-nums ${
                    active
                      ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <span>{cat.label}</span>
                  <span className="text-[11px] opacity-65">{count}</span>
                </button>
              );
            })}
          </div>
        </div>

        {loading && <ListSkeleton rows={4} />}

        {!loading && unavailable && (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-16 px-4 text-center">
            <Inbox className="w-8 h-8 text-slate-400 mx-auto mb-3" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              AI 动态流数据同步中
            </h2>
            <p className="mt-1.5 max-w-md mx-auto text-sm text-slate-500 dark:text-slate-400">
              静态数据文件尚未生成或正在首次拉取，请稍后刷新；你也可以先查看「日报与周月报」或「模型榜」。
            </p>
          </div>
        )}

        {!loading && !unavailable && filteredFeedItems.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-14 px-4 text-center">
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {starredOnly
                ? starredItems.length === 0
                  ? '尚未收藏任何稍后精读情报'
                  : '收藏夹中暂无匹配当前筛选的情报'
                : unreadOnly
                  ? '当前筛选下的动态已全部读完'
                  : '暂无匹配的 AI 动态'}
            </div>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {starredOnly
                ? '点击任意情报卡片右下角的「精读」星标，即可加入本地稍后精读清单。'
                : unreadOnly
                  ? '关闭「只看未读」即可回看已读条目。'
                  : '尝试切换「全部」模式、放宽分类或清空搜索关键词。'}
            </p>
            {(unreadOnly || starredOnly || feedCategory !== 'all' || feedQuery) && (
              <button
                type="button"
                onClick={() => {
                  setUnreadOnly(false);
                  setStarredOnly(false);
                  setFeedCategory('all');
                  setFeedQuery('');
                }}
                className="mt-3 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-primary-600 dark:text-primary-400 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                重置筛选条件
              </button>
            )}
          </div>
        )}

        {!loading && !unavailable && pagedFeedItems.length > 0 && (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {pagedFeedItems.map((item) => (
                <FeedItemCard
                  key={item.id}
                  item={item}
                  isRead={readSet.has(item.id)}
                  isStarred={Boolean(starredMap[item.id])}
                  onMarkRead={onMarkRead}
                  onToggleStar={onToggleStar}
                />
              ))}
            </div>

            {feedTotalPages > 1 && (
              <div className="flex items-center justify-center gap-2 pt-2 tabular-nums">
                <button
                  type="button"
                  disabled={feedPage <= 1}
                  onClick={() => {
                    setFeedPage((p) => Math.max(1, p - 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  上一页
                </button>
                <span className="px-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                  第 {feedPage} / {feedTotalPages} 页（共 {filteredFeedItems.length} 条）
                </span>
                <button
                  type="button"
                  disabled={feedPage >= feedTotalPages}
                  onClick={() => {
                    setFeedPage((p) => Math.min(feedTotalPages, p + 1));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  下一页
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  }
);

AiHotFeedTab.displayName = 'AiHotFeedTab';
export default AiHotFeedTab;
