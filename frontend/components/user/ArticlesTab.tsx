/**
 * 个人中心 Tab 1: 我的创作（文章投稿、状态/关键词快筛、阅读点赞汇总与 /deconstruct 审稿体检直达）
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, FileText, Heart, PenLine, ScanSearch, Search, X } from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import { useConfirm } from '../ConfirmDialog';
import { useToast } from '../Toast';
import {
  UserArticleListItem,
  UserArticleStatus,
  deleteMyArticle,
  getMyArticles,
  submitMyArticle,
} from '../../api/users';
import { errorText } from '../../utils/errors';
import { ARTICLE_STATUS_BADGES, SimplePagination } from './UserShared';

type ArticleFilterTab = 'all' | UserArticleStatus;

export type UserArticleWithMetrics = UserArticleListItem & {
  view_count?: number | null;
  like_count?: number | null;
  views?: number | null;
  likes?: number | null;
};

const ARTICLE_FILTER_TABS: Array<{ key: ArticleFilterTab; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'draft', label: '草稿' },
  { key: 'pending_review', label: '待审核' },
  { key: 'published', label: '已发布' },
  { key: 'rejected', label: '已驳回' },
];

function getArticleViews(article: UserArticleWithMetrics): number {
  const val = Number(article.view_count ?? article.views ?? 0);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function getArticleLikes(article: UserArticleWithMetrics): number {
  const val = Number(article.like_count ?? article.likes ?? 0);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

/**
 * 0ms 本地关键词筛选个人文章（匹配标题、摘要、分类与标签）。
 */
export function filterUserArticles(
  items: ReadonlyArray<UserArticleWithMetrics>,
  keyword: string,
): UserArticleWithMetrics[] {
  const trimmed = (keyword || '').trim().toLowerCase();
  if (!trimmed) return [...items];
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return items.filter((article) => {
    const tagText = (article.tags || [])
      .map((t) => (typeof t === 'string' ? t : t?.name || ''))
      .join(' ');
    const haystack = [article.title || '', article.summary || '', article.category || '', tagText]
      .join(' ')
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}

/**
 * 聚合当前列表的文章数量、已发布篇数、累计阅读量与累计点赞量。
 */
export function summarizeArticleMetrics(items: ReadonlyArray<UserArticleWithMetrics>): {
  count: number;
  publishedCount: number;
  totalViews: number;
  totalLikes: number;
} {
  let publishedCount = 0;
  let totalViews = 0;
  let totalLikes = 0;
  for (const article of items) {
    if (article.status === 'published') publishedCount += 1;
    totalViews += getArticleViews(article);
    totalLikes += getArticleLikes(article);
  }
  return {
    count: items.length,
    publishedCount,
    totalViews,
    totalLikes,
  };
}

const ArticlesTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [filter, setFilter] = useState<ArticleFilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [articles, setArticles] = useState<UserArticleWithMetrics[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [actingId, setActingId] = useState<number | null>(null);

  const fetchArticles = useCallback(async () => {
    setLoading(true);
    try {
      const response = await getMyArticles({
        status: filter === 'all' ? undefined : filter,
        page,
        page_size: 10,
      });
      const data = Array.isArray(response) ? response : response.data || [];
      setArticles(data as UserArticleWithMetrics[]);
      setTotalPages(Array.isArray(response) ? 1 : response.total_pages || 1);
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载文章列表失败'), 'error');
        setArticles([]);
      }
    } finally {
      setLoading(false);
    }
  }, [filter, page, onAuthError, showToast]);

  useEffect(() => {
    void fetchArticles();
  }, [fetchArticles]);

  const filteredArticles = useMemo(
    () => filterUserArticles(articles, searchQuery),
    [articles, searchQuery],
  );
  const metrics = useMemo(() => summarizeArticleMetrics(filteredArticles), [filteredArticles]);

  const handleSubmitReview = async (id: number) => {
    setActingId(id);
    try {
      await submitMyArticle(id);
      showToast('已提交审核，审核通过后将公开发布', 'success');
      await fetchArticles();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '提交审核失败'), 'error');
      }
    } finally {
      setActingId(null);
    }
  };

  const handleDelete = async (id: number) => {
    const ok = await confirm({
      title: '删除文章',
      message: '确定要删除这篇文章吗？删除后无法恢复。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    setActingId(id);
    try {
      await deleteMyArticle(id);
      showToast('文章已删除', 'success');
      await fetchArticles();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '删除失败'), 'error');
      }
    } finally {
      setActingId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {ARTICLE_FILTER_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setFilter(tab.key);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                filter === tab.key
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Link
            to="/deconstruct"
            data-testid="articles-deconstruct-entry"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-indigo-200/90 dark:border-indigo-500/30 bg-indigo-50/75 hover:bg-indigo-100/80 dark:bg-indigo-500/10 dark:hover:bg-indigo-500/20 text-xs font-medium text-indigo-700 dark:text-indigo-300 transition-colors"
          >
            <ScanSearch className="w-3.5 h-3.5" />
            审稿体检
          </Link>
          <Link
            to="/write"
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors"
          >
            <PenLine className="w-3.5 h-3.5" />
            开始写作
          </Link>
        </div>
      </div>

      {/* 关键词即时快筛 + 阅读点赞汇总胶囊 */}
      {!loading && articles.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              data-testid="articles-search-input"
              aria-label="快筛我的文章"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="快筛标题、摘要、分类或标签…"
              className="w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 pl-8 pr-8 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="清空文章搜索词"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <div
            data-testid="articles-metrics-bar"
            className="flex items-center gap-2 flex-wrap text-[11px] font-medium tabular-nums"
          >
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300">
              当前 {metrics.count} 篇
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/70 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
              已发布 {metrics.publishedCount}
            </span>
            <span
              data-testid="articles-total-views"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-sky-200/80 dark:border-sky-500/25 bg-sky-50/70 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300"
            >
              <Eye className="w-3 h-3" />
              阅读 {metrics.totalViews.toLocaleString('zh-CN')}
            </span>
            <span
              data-testid="articles-total-likes"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-rose-200/80 dark:border-rose-500/25 bg-rose-50/70 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300"
            >
              <Heart className="w-3 h-3" />
              点赞 {metrics.totalLikes.toLocaleString('zh-CN')}
            </span>
          </div>
        </div>
      )}

      {loading ? (
        <ListSkeleton rows={3} />
      ) : articles.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
          <FileText className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">暂无符合条件的文章</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            点击上方「开始写作」创建草稿并投稿到博客
          </p>
        </div>
      ) : filteredArticles.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-10 text-center space-y-2">
          <p className="text-sm text-slate-500 dark:text-slate-400">
            未找到包含「{searchQuery.trim()}」的文章
          </p>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
          >
            清空关键词
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredArticles.map((article) => {
            const badge = ARTICLE_STATUS_BADGES[article.status] || ARTICLE_STATUS_BADGES.draft;
            const editable = article.status === 'draft' || article.status === 'rejected';
            const views = getArticleViews(article);
            const likes = getArticleLikes(article);
            return (
              <div
                key={article.id}
                data-testid={`article-item-${article.id}`}
                className="cv-auto-compact rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 text-[11px] font-medium rounded-full border ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      {article.category && (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {article.category}
                        </span>
                      )}
                      <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                        {new Date(article.updated_at || article.created_at).toLocaleDateString('zh-CN')}
                      </span>
                      {(views > 0 || likes > 0 || article.status === 'published') && (
                        <span className="inline-flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span className="inline-flex items-center gap-0.5">
                            <Eye className="w-3 h-3" />
                            {views.toLocaleString('zh-CN')}
                          </span>
                          <span className="inline-flex items-center gap-0.5">
                            <Heart className="w-3 h-3" />
                            {likes.toLocaleString('zh-CN')}
                          </span>
                        </span>
                      )}
                    </div>
                    <h3 className="font-semibold text-sm text-slate-900 dark:text-slate-100 line-clamp-1">
                      {article.title}
                    </h3>
                    {article.summary && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {article.summary}
                      </p>
                    )}
                    {article.status === 'rejected' && article.review_note && (
                      <div className="text-xs bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-900/50 rounded-lg px-3 py-2">
                        驳回原因：{article.review_note}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <Link
                      to={`/deconstruct?article_id=${article.id}`}
                      data-testid={`article-deconstruct-${article.id}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-500/10 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/20 transition-colors"
                    >
                      <ScanSearch className="w-3 h-3" />
                      体检
                    </Link>
                    {article.status === 'published' && (
                      <Link
                        to={`/articles/${article.id}`}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                      >
                        查看文章
                      </Link>
                    )}
                    {editable && (
                      <>
                        <Link
                          to={`/write?article_id=${article.id}`}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                        >
                          编辑
                        </Link>
                        <button
                          type="button"
                          disabled={actingId === article.id}
                          onClick={() => void handleSubmitReview(article.id)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors"
                        >
                          {actingId === article.id ? '提交中…' : '提交审核'}
                        </button>
                      </>
                    )}
                    {article.status !== 'published' && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(article.id)}
                        disabled={actingId === article.id}
                        className="px-2.5 py-1.5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-50 transition-colors"
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <SimplePagination page={page} totalPages={totalPages} onChange={setPage} />
      {confirmDialog}
    </div>
  );
};

export default ArticlesTab;
