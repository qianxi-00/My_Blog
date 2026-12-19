/**
 * 个人中心公共样式常量、状态徽章映射与轻量分页条
 */
import React from 'react';
import { BookmarkTargetType, UserArticleStatus } from '../../api/users';

export const USER_INPUT_CLASS =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 disabled:opacity-60 transition-colors';

export const ARTICLE_STATUS_BADGES: Record<UserArticleStatus, { label: string; className: string }> = {
  draft: {
    label: '草稿',
    className:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
  pending_review: {
    label: '待审核',
    className:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  },
  published: {
    label: '已发布',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  rejected: {
    label: '已驳回',
    className:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
  },
};

export const PROMPT_STATUS_BADGES: Record<string, { label: string; className: string }> = {
  pending: {
    label: '待审核',
    className:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  },
  approved: {
    label: '已通过',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  rejected: {
    label: '已驳回',
    className:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
  },
};

export const BOOKMARK_TYPE_META: Record<BookmarkTargetType, { label: string; className: string }> = {
  article: {
    label: '文章',
    className:
      'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25',
  },
  hotspot: {
    label: '热点',
    className:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
  },
  thread: {
    label: '论坛帖',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  prompt: {
    label: 'Prompt',
    className:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  },
};

export const SimplePagination: React.FC<{
  page: number;
  totalPages: number;
  onChange: (next: number) => void;
}> = ({ page, totalPages, onChange }) => {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-center gap-2 pt-4">
      <button
        type="button"
        onClick={() => onChange(Math.max(1, page - 1))}
        disabled={page <= 1}
        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
      >
        上一页
      </button>
      <span className="px-3 py-1.5 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
        {page} / {totalPages}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(totalPages, page + 1))}
        disabled={page >= totalPages}
        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
      >
        下一页
      </button>
    </div>
  );
};
