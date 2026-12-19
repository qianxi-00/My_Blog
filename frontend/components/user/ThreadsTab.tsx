/**
 * 个人中心 Tab 2: 我的帖子（论坛讨论）
 */
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Eye, MessageSquare, ThumbsUp } from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import { useToast } from '../Toast';
import { MyForumThread, getMyThreads } from '../../api/users';
import { errorText } from '../../utils/errors';
import { SimplePagination } from './UserShared';

const ThreadsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const [threads, setThreads] = useState<MyForumThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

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

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            我发布的社区讨论
            <span className="ml-2 text-xs font-mono font-normal text-slate-400 tabular-nums">
              ({total})
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            追踪你的技术提问、社区交流与已解决状态
          </p>
        </div>
        <Link
          to="/forum/new"
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors shrink-0 w-fit"
        >
          <MessageSquare className="w-3.5 h-3.5" />
          发起讨论
        </Link>
      </div>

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
      ) : (
        <div className="space-y-2.5">
          {threads.map((thread) => (
            <Link
              key={thread.id}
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
