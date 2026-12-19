/**
 * 个人中心 Tab 2: 我的帖子（论坛讨论、状态快筛、获赞回复汇总与技术思辨归档导出）
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Download,
  Eye,
  MessageSquare,
  Search,
  ThumbsUp,
  X,
} from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import { useToast } from '../Toast';
import { MyForumThread, getMyThreads } from '../../api/users';
import { DEFAULT_DEVLOG_ORIGIN, downloadTextFile } from '../../utils/aihotTools';
import { errorText } from '../../utils/errors';
import { SimplePagination } from './UserShared';

export type ThreadStatusFilter = 'all' | 'solved' | 'open';

const THREAD_FILTER_PILLS: Array<{ key: ThreadStatusFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'solved', label: '✅ 已解决' },
  { key: 'open', label: '💬 讨论中' },
];

/**
 * 0ms 本地筛选社区讨论（支持解决状态胶囊与标题/版块关键词）。
 */
export function filterMyThreads(
  items: ReadonlyArray<MyForumThread>,
  keyword: string,
  status: ThreadStatusFilter = 'all',
): MyForumThread[] {
  const trimmed = (keyword || '').trim().toLowerCase();
  const tokens = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];

  return items.filter((thread) => {
    if (status === 'solved' && !thread.is_solved) return false;
    if (status === 'open' && thread.is_solved) return false;
    if (tokens.length === 0) return true;
    const haystack = [thread.title || '', thread.category_name || ''].join(' ').toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

/**
 * 汇总当前讨论列表的篇数、已解决数、累计获赞、累计回复与累计浏览。
 */
export function summarizeThreadMetrics(items: ReadonlyArray<MyForumThread>): {
  count: number;
  solvedCount: number;
  totalLikes: number;
  totalReplies: number;
  totalViews: number;
} {
  let solvedCount = 0;
  let totalLikes = 0;
  let totalReplies = 0;
  let totalViews = 0;
  for (const t of items) {
    if (t.is_solved) solvedCount += 1;
    totalLikes += Number.isFinite(Number(t.like_count)) ? Math.max(0, Number(t.like_count)) : 0;
    totalReplies += Number.isFinite(Number(t.reply_count)) ? Math.max(0, Number(t.reply_count)) : 0;
    totalViews += Number.isFinite(Number(t.view_count)) ? Math.max(0, Number(t.view_count)) : 0;
  }
  return {
    count: items.length,
    solvedCount,
    totalLikes,
    totalReplies,
    totalViews,
  };
}

function escapeMdTableCell(raw?: string | null): string {
  if (!raw) return '—';
  return String(raw).replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|').trim() || '—';
}

function buildDateStamp(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10).replace(/-/g, '');
}

/**
 * 生成《我的技术思辨归档 (.md)》Markdown 文本。
 */
export function buildThreadsArchiveMarkdown(
  items: ReadonlyArray<MyForumThread>,
  options: {
    origin?: string;
    statusFilter?: ThreadStatusFilter;
    keyword?: string;
    exportedAt?: Date;
  } = {},
): string {
  const exportedAt = options.exportedAt || new Date();
  const origin = (options.origin || DEFAULT_DEVLOG_ORIGIN).replace(/\/+$/, '');
  const summary = summarizeThreadMetrics(items);
  const statusLabel =
    options.statusFilter === 'solved'
      ? '已解决'
      : options.statusFilter === 'open'
        ? '讨论中'
        : '全部状态';
  const kw = (options.keyword || '').trim();

  const lines: string[] = [
    '# 我的技术思辨归档',
    '',
    `> 筛选状态：${statusLabel}${kw ? ` · 关键词：「${kw}」` : ''} · 导出篇数：${summary.count} 篇（已解决 ${summary.solvedCount}） · 累计获赞：${summary.totalLikes} · 累计回复：${summary.totalReplies} · 生成时间：${exportedAt.toISOString()}`,
    '',
  ];

  if (items.length === 0) {
    lines.push('当前筛选范围内暂无可导出的社区讨论。', '');
    return lines.join('\n');
  }

  lines.push(
    '| # | 标题 | 版块 | 状态 | 获赞 | 回复 | 浏览 | 发布日期 |',
    '| :---: | --- | --- | :---: | :---: | :---: | :---: | :---: |',
  );

  items.forEach((t, idx) => {
    const cleanTitle = escapeMdTableCell(t.title);
    const link = `${origin}/forum/threads/${t.id}`;
    const cat = escapeMdTableCell(t.category_name || '综合');
    const st = t.is_solved ? '✅ 已解决' : '💬 讨论中';
    const dateStr = t.created_at ? new Date(t.created_at).toISOString().slice(0, 10) : '—';
    lines.push(
      `| ${idx + 1} | [${cleanTitle}](${link}) | ${cat} | ${st} | ${t.like_count ?? 0} | ${t.reply_count ?? 0} | ${t.view_count ?? 0} | ${dateStr} |`,
    );
  });

  lines.push('', '---', '', '*由 DevLog 个人中心一键导出，仅包含公开讨论元数据。*', '');
  return lines.join('\n');
}

const ThreadsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const [threads, setThreads] = useState<MyForumThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<ThreadStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const res = await getMyThreads({ page, page_size: 10 });
        if (!alive) return;
        setThreads(res.data || []);
        setTotal(res.total || 0);
        setTotalPages(res.total_pages || 1);
      } catch (error: any) {
        if (!onAuthError(error)) {
          showToast(errorText(error, '加载论坛帖子失败'), 'error');
          setThreads([]);
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [page, onAuthError, showToast]);

  const filteredThreads = useMemo(
    () => filterMyThreads(threads, searchQuery, statusFilter),
    [threads, searchQuery, statusFilter],
  );

  const metrics = useMemo(() => summarizeThreadMetrics(filteredThreads), [filteredThreads]);

  const handleExportArchive = () => {
    if (filteredThreads.length === 0) {
      showToast('当前筛选结果为空，暂无可导出的讨论', 'info');
      return;
    }
    const origin =
      typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
        ? window.location.origin
        : DEFAULT_DEVLOG_ORIGIN;
    const md = buildThreadsArchiveMarkdown(filteredThreads, {
      origin,
      statusFilter,
      keyword: searchQuery,
    });
    const filename = `devlog-my-threads-archive-${buildDateStamp()}.md`;
    const ok = downloadTextFile(filename, md, 'text/markdown;charset=utf-8');
    if (ok) {
      showToast(`已导出 ${filteredThreads.length} 篇技术思辨归档（.md）`, 'success');
    } else {
      showToast('导出失败，请稍后重试', 'error');
    }
  };

  const hasActiveFilter = statusFilter !== 'all' || Boolean(searchQuery.trim());

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            我发布的社区讨论
            <span className="ml-2 text-xs font-mono font-normal text-slate-400 tabular-nums">
              {hasActiveFilter ? `(${filteredThreads.length} / ${total})` : `(${total})`}
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            追踪你的技术提问、社区交流与已解决状态，一键归档为 Markdown
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            data-testid="threads-export-md"
            onClick={handleExportArchive}
            disabled={loading || filteredThreads.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 disabled:opacity-45 transition-colors"
            title="导出当前筛选范围为技术思辨归档 Markdown"
          >
            <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            <span>导出归档 .md</span>
          </button>
          <Link
            to="/forum/new"
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors shrink-0 w-fit"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            发起讨论
          </Link>
        </div>
      </div>

      {/* 状态快筛胶囊 + 0ms 标题关键词过滤 + 累计获赞/回复汇总 */}
      {!loading && threads.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap" role="tablist" aria-label="讨论状态筛选">
              {THREAD_FILTER_PILLS.map((pill) => {
                const active = statusFilter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-testid={`threads-filter-${pill.key}`}
                    onClick={() => setStatusFilter(pill.key)}
                    className={`px-3 py-1 rounded-full border text-xs font-medium transition-colors ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-300'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 hover:border-sky-400 dark:hover:border-sky-600'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span
                data-testid="threads-total-likes"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-rose-200/80 dark:border-rose-500/25 bg-rose-50/70 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 font-medium tabular-nums"
              >
                <ThumbsUp className="w-3 h-3" />
                获赞 {metrics.totalLikes.toLocaleString('zh-CN')}
              </span>
              <span
                data-testid="threads-total-replies"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-sky-200/80 dark:border-sky-500/25 bg-sky-50/70 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 font-medium tabular-nums"
              >
                <MessageSquare className="w-3 h-3" />
                回复 {metrics.totalReplies.toLocaleString('zh-CN')}
              </span>
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              data-testid="threads-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="0ms 按标题或版块关键词过滤讨论…"
              aria-label="过滤我的社区讨论"
              className="w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 pl-8 pr-8 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="清空搜索"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {loading ? (
        <ListSkeleton rows={3} />
      ) : threads.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
          <MessageSquare className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">还没有发过论坛帖子</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            遇到技术难题或想法交流？去社区发起一个主题吧
          </p>
        </div>
      ) : filteredThreads.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-12 text-center space-y-2">
          <Search className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            没有符合当前筛选条件的讨论
          </p>
          <button
            type="button"
            onClick={() => {
              setStatusFilter('all');
              setSearchQuery('');
            }}
            className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
          >
            重置筛选条件
          </button>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredThreads.map((thread) => (
            <Link
              key={thread.id}
              data-testid={`thread-item-${thread.id}`}
              to={`/forum/threads/${thread.id}`}
              className="cv-auto-compact group block rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 hover:border-sky-400/80 dark:hover:border-sky-600 transition-colors"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    {thread.category_name && (
                      <span className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {thread.category_name}
                      </span>
                    )}
                    {thread.is_solved && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
                        <CheckCircle2 className="w-3 h-3" />
                        已解决
                      </span>
                    )}
                    {thread.is_pinned && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25">
                        置顶
                      </span>
                    )}
                    <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                      {new Date(thread.created_at).toLocaleDateString('zh-CN')}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors line-clamp-1">
                    {thread.title}
                  </h3>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                  <span className="inline-flex items-center gap-1" title="点赞">
                    <ThumbsUp className="w-3.5 h-3.5" />
                    {thread.like_count}
                  </span>
                  <span className="inline-flex items-center gap-1" title="回复">
                    <MessageSquare className="w-3.5 h-3.5" />
                    {thread.reply_count}
                  </span>
                  <span className="inline-flex items-center gap-1" title="浏览">
                    <Eye className="w-3.5 h-3.5" />
                    {thread.view_count}
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      <SimplePagination page={page} totalPages={totalPages} onChange={setPage} />
    </div>
  );
};

export default ThreadsTab;
