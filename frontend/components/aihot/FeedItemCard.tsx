import React from 'react';
import { Check, ExternalLink, Star } from 'lucide-react';
import {
  NormalizedFeedItem,
  formatRelativeTime,
  scoreBadgeTone,
} from './aihotUtils';

interface FeedItemCardProps {
  item: NormalizedFeedItem;
  isRead: boolean;
  isStarred: boolean;
  onMarkRead: (id: string) => void;
  onToggleStar: (item: NormalizedFeedItem) => void;
}

const FeedItemCard: React.FC<FeedItemCardProps> = React.memo(
  ({ item, isRead, isStarred, onMarkRead, onToggleStar }) => {
    const primaryHref = item.originalUrl || item.aihotUrl;

    return (
      <article
        onClick={() => onMarkRead(item.id)}
        className={`cv-auto group min-w-0 rounded-xl border p-4 sm:p-5 transition-colors ${
          isRead
            ? 'border-slate-200/60 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-900/50'
            : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
        }`}
      >
        {/* Top Meta Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              title={isRead ? '已读' : '未读'}
              className={`inline-flex h-2 w-2 rounded-full shrink-0 ${
                isRead ? 'bg-slate-300 dark:bg-slate-700' : 'bg-primary-500'
              }`}
            />
            {typeof item.score === 'number' && (
              <span
                title="AI 情报评分"
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${scoreBadgeTone(item.score)}`}
              >
                AI {Math.round(item.score)}
              </span>
            )}
            <span className="rounded-md border border-slate-200/80 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
              {item.categoryLabel}
            </span>
            {item.sourceName && (
              <span className="text-slate-500 dark:text-slate-400 truncate max-w-[14rem]">
                {item.sourceName}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
            {isRead && (
              <span className="inline-flex items-center gap-0.5 text-slate-400 dark:text-slate-500">
                <Check className="w-3 h-3" /> 已读
              </span>
            )}
            <span>{formatRelativeTime(item.publishedAt)}</span>
          </div>
        </div>

        {/* Title + Original Title Tooltip */}
        <div className="mt-2.5">
          {primaryHref ? (
            <a
              href={primaryHref}
              target="_blank"
              rel="noreferrer noopener"
              title={item.originalTitle ? `原标题：${item.originalTitle}` : item.title}
              onClick={(e) => {
                e.stopPropagation();
                onMarkRead(item.id);
              }}
              className="no-underline hover:no-underline block"
            >
              <h3
                className={`text-base font-semibold leading-snug transition-colors group-hover:text-primary-600 dark:group-hover:text-primary-400 ${
                  isRead
                    ? 'text-slate-600 dark:text-slate-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {item.title}
              </h3>
            </a>
          ) : (
            <h3
              title={item.originalTitle ? `原标题：${item.originalTitle}` : item.title}
              className={`text-base font-semibold leading-snug ${
                isRead ? 'text-slate-600 dark:text-slate-400' : 'text-slate-900 dark:text-white'
              }`}
            >
              {item.title}
            </h3>
          )}
          {item.originalTitle && (
            <p
              title={item.originalTitle}
              className="mt-0.5 text-xs text-slate-400 dark:text-slate-500 truncate"
            >
              {item.originalTitle}
            </p>
          )}
        </div>

        {/* Summary */}
        {item.summary && (
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
            {item.summary}
          </p>
        )}

        {/* Recommendation Reason Left-Accent Quote Bar */}
        {item.reason && (
          <div className="mt-3 rounded-r-lg border-l-2 border-primary-500 bg-slate-50/90 dark:bg-slate-800/50 pl-3 pr-3 py-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <span className="font-semibold text-primary-700 dark:text-primary-300 mr-1.5">
              推荐理由
            </span>
            {item.reason}
          </div>
        )}

        {/* Footer Dual Links & Star Action */}
        <div className="mt-3.5 pt-2.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            {item.originalUrl && (
              <a
                href={item.originalUrl}
                target="_blank"
                rel="noreferrer noopener"
                onClick={(e) => {
                  e.stopPropagation();
                  onMarkRead(item.id);
                }}
                className="inline-flex items-center gap-1 font-medium text-primary-600 dark:text-primary-400 hover:underline"
              >
                原文链接 <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {item.aihotUrl && (
              <a
                href={item.aihotUrl}
                target="_blank"
                rel="noreferrer noopener"
                onClick={(e) => {
                  e.stopPropagation();
                  onMarkRead(item.id);
                }}
                className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:underline"
              >
                AIHOT 溯源 <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleStar(item);
              }}
              aria-pressed={isStarred}
              aria-label={isStarred ? '取消稍后精读收藏' : '收藏到稍后精读'}
              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                isStarred
                  ? 'bg-amber-50 text-amber-700 border border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30'
                  : 'text-slate-400 hover:text-amber-600 dark:hover:text-amber-400'
              }`}
            >
              <Star className={`w-3 h-3 ${isStarred ? 'fill-current' : ''}`} />
              <span>{isStarred ? '已收藏' : '精读'}</span>
            </button>
            {!isRead && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onMarkRead(item.id);
                }}
                className="text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
              >
                标为已读
              </button>
            )}
          </div>
        </div>
      </article>
    );
  }
);

FeedItemCard.displayName = 'FeedItemCard';
export default FeedItemCard;
