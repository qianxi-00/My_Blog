import React from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Eye,
  Heart,
  Lock,
  MessageSquare,
  Pin,
  Sparkles,
} from 'lucide-react';
import { ForumCategory, ForumThreadListItem } from '../../api/forum';
import { formatCompactNumber } from '../../utils/helpers';
import { ListSkeleton } from '../Skeleton';
import { extractYmd } from './types';

interface ForumDomainSectionProps {
  loading: boolean;
  forumCategories: ForumCategory[];
  forumCategoryId: number | 'all';
  forumFilterMode: 'all' | 'solved' | 'featured';
  filteredForumThreads: ForumThreadListItem[];
  onSelectCategory: (id: number | 'all') => void;
  onSelectFilterMode: (mode: 'all' | 'solved' | 'featured') => void;
}

export const ForumDomainSection: React.FC<ForumDomainSectionProps> = React.memo(
  ({
    loading,
    forumCategories,
    forumCategoryId,
    forumFilterMode,
    filteredForumThreads,
    onSelectCategory,
    onSelectFilterMode,
  }) => {
    return (
      <section className="space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 max-w-full min-w-0 overflow-x-auto pb-1 custom-scrollbar">
            <button
              type="button"
              onClick={() => onSelectCategory('all')}
              className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                forumCategoryId === 'all'
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              全部板块
            </button>
            {forumCategories.map((cat) => {
              const active = forumCategoryId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onSelectCategory(cat.id)}
                  className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-sky-50 text-sky-700 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {cat.name}
                </button>
              );
            })}
          </div>

          <div className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
            {(
              [
                ['all', '全部'],
                ['solved', '已解决'],
                ['featured', '精华 / 置顶'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onSelectFilterMode(key)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                  forumFilterMode === key
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <ListSkeleton rows={4} />
        ) : filteredForumThreads.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
            <MessageSquare className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              没有找到符合条件的社区讨论帖
            </p>
            <Link
              to="/forum"
              className="inline-flex items-center gap-1.5 mt-3 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
            >
              前往技术社区发帖讨论
            </Link>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
            {filteredForumThreads.map((thread) => (
              <Link
                key={thread.id}
                to={`/forum/threads/${thread.id}`}
                className="cv-auto-compact flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 sm:px-5 py-4 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors group min-w-0"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {thread.category_name && (
                      <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70">
                        {thread.category_name}
                      </span>
                    )}
                    {thread.is_pinned && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/25">
                        <Pin className="w-3 h-3" />
                        置顶
                      </span>
                    )}
                    {thread.is_featured && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-500/25">
                        <Sparkles className="w-3 h-3" />
                        精华
                      </span>
                    )}
                    {thread.is_solved && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25">
                        <CheckCircle2 className="w-3 h-3" />
                        已解决
                      </span>
                    )}
                    {thread.is_locked && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                        <Lock className="w-3 h-3" />
                        已锁定
                      </span>
                    )}
                  </div>

                  <div className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors line-clamp-1">
                    {thread.title}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                    <span>{thread.author_display_name || thread.author_nickname}</span>
                    <span className="font-mono tabular-nums">
                      {extractYmd(thread.last_post_at || thread.created_at) || '——'}
                    </span>
                  </div>
                </div>

                <div className="shrink-0 flex items-center gap-3.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="inline-flex items-center gap-1" title="回复数">
                    <MessageSquare className="w-3.5 h-3.5" />
                    {thread.reply_count}
                  </span>
                  <span className="inline-flex items-center gap-1" title="点赞数">
                    <Heart className="w-3.5 h-3.5" />
                    {thread.like_count}
                  </span>
                  <span className="inline-flex items-center gap-1" title="浏览数">
                    <Eye className="w-3.5 h-3.5" />
                    {formatCompactNumber(thread.view_count)}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    );
  },
);

ForumDomainSection.displayName = 'ForumDomainSection';
