/**
 * 文章管理页面 — Linear / Vercel 极简工程风格
 * 支持全库 KPI 统计、关键词/分类/状态筛选、排序、多选批量治理及发布时间/阅读量内联编辑
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileEdit,
  FilePenLine,
  FileText,
  Heart,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  ArticleAdminStats,
  ArticleBatchAction,
  ArticleListItem,
  batchArticles,
  deleteArticle,
  getArticleAdminStats,
  getArticles,
  publishArticle,
  updateArticlePublishedAt,
} from '../api/articles';
import api from '../api/config';
import { notifyAdminPendingUpdated } from '../api/adminOps';
import {
  AdminBadge,
  AdminBadgeTone,
  AdminBatchBar,
  AdminCard,
  AdminEmptyState,
  AdminPageHeader,
  AdminPagination,
  AdminStatCard,
  AdminTabs,
  AdminToolbar,
} from '../components/admin/AdminPrimitives';
import { useConfirm } from '../components/ConfirmDialog';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { errorText } from '../utils/errors';
import { sanitizeCsvCell } from '../utils/aihotTools';
import { TH, TD } from '../constants';

type StatusFilter =
  | 'all'
  | 'published'
  | 'draft'
  | 'pending_review'
  | 'archived'
  | 'rejected'
  | 'scheduled';

export type ArticleQuickSignal = 'all' | 'published' | 'draft' | 'pinned';
export type ArticleSortField = 'time' | 'views' | 'likes';

export const ARTICLE_QUICK_SIGNALS: ReadonlyArray<{ id: ArticleQuickSignal; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'published', label: '已发布' },
  { id: 'draft', label: '草稿' },
  { id: 'pinned', label: '⭐ 精选置顶' },
];

export function filterArticlesBySignal(
  items: ReadonlyArray<ArticleListItem>,
  signal: ArticleQuickSignal,
): ArticleListItem[] {
  if (signal === 'all') return [...items];
  if (signal === 'pinned') return items.filter((item) => Boolean(item.is_pinned));
  return items.filter((item) => item.status === signal);
}

export function buildArticlesCsv(rows: ReadonlyArray<ArticleListItem>): string {
  const headers = [
    'ID',
    '标题',
    'Slug',
    '分类',
    '状态',
    '是否精选置顶',
    '阅读量',
    '点赞量',
    '评论数',
    '预计阅读时长(分)',
    '标签',
    '发布时间',
    '前台预览链接',
  ];
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const article of rows) {
    const cells = [
      article.id,
      article.title,
      article.slug,
      article.category || '未分类',
      STATUS_META[article.status]?.label || article.status,
      article.is_pinned ? '是' : '否',
      article.view_count ?? 0,
      article.like_count ?? 0,
      article.comment_count ?? 0,
      article.read_time_minutes ?? '',
      (article.tags || []).map((t) => t.name).join(' | '),
      article.published_at || '',
      `/articles/${article.id}`,
    ];
    lines.push(cells.map(sanitizeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildArticlesJson(
  rows: ReadonlyArray<ArticleListItem>,
  meta?: { signal?: ArticleQuickSignal; exportedAt?: string },
): string {
  const totalViews = rows.reduce((sum, a) => sum + (a.view_count || 0), 0);
  const totalLikes = rows.reduce((sum, a) => sum + (a.like_count || 0), 0);
  const pinnedCount = rows.filter((a) => Boolean(a.is_pinned)).length;
  return JSON.stringify(
    {
      exported_at: meta?.exportedAt || new Date().toISOString(),
      signal_filter: meta?.signal || 'all',
      total: rows.length,
      summary: {
        pinned_count: pinnedCount,
        total_views: totalViews,
        total_likes: totalLikes,
      },
      items: rows.map((article) => ({
        id: article.id,
        title: article.title,
        slug: article.slug,
        category: article.category || null,
        status: article.status,
        is_pinned: Boolean(article.is_pinned),
        view_count: article.view_count ?? 0,
        like_count: article.like_count ?? 0,
        comment_count: article.comment_count ?? 0,
        read_time_minutes: article.read_time_minutes ?? null,
        tags: (article.tags || []).map((t) => t.name),
        published_at: article.published_at || null,
        preview_url: `/articles/${article.id}`,
      })),
    },
    null,
    2,
  );
}

function triggerArticleDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const PAGE_SIZE = 15;

const STATUS_META: Record<string, { label: string; tone: AdminBadgeTone }> = {
  published: { label: '已发布', tone: 'emerald' },
  draft: { label: '草稿', tone: 'amber' },
  pending_review: { label: '待审核', tone: 'sky' },
  scheduled: { label: '定时发布', tone: 'indigo' },
  archived: { label: '已归档', tone: 'slate' },
  rejected: { label: '已驳回', tone: 'rose' },
};

const formatPublishedAt = (dateStr?: string) => {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hour = String(d.getHours()).padStart(2, '0');
  const minute = String(d.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day} ${hour}:${minute}`;
};

const ArticleManager: React.FC = () => {
  const { confirm, confirmDialog } = useConfirm();
  const { showToast } = useToast();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '文章管理 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [stats, setStats] = useState<ArticleAdminStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [sortBy, setSortBy] = useState<ArticleSortField>('time');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');

  // 多选批量操作状态
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchLoading, setBatchLoading] = useState(false);

  // 发布时间编辑状态
  const [editingTimeId, setEditingTimeId] = useState<number | null>(null);
  const [editingTimeValue, setEditingTimeValue] = useState('');
  const [savingTime, setSavingTime] = useState(false);

  // 浏览量/点赞量编辑状态
  const [editingStatsId, setEditingStatsId] = useState<number | null>(null);
  const [editingViews, setEditingViews] = useState('');
  const [editingLikes, setEditingLikes] = useState('');
  const [savingStats, setSavingStats] = useState(false);

  const fetchStats = useCallback(async () => {
    try {
      const data = await getArticleAdminStats();
      setStats(data);
    } catch (error) {
      console.error('获取文章统计失败:', error);
    }
  }, []);

  const fetchArticles = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const params: Record<string, string | number> = {
          page,
          page_size: PAGE_SIZE,
          sort_by: sortBy,
          sort_order: sortOrder,
        };
        if (statusFilter !== 'all') params.status = statusFilter;
        if (categoryFilter !== 'all') params.category = categoryFilter;
        if (appliedSearch.trim()) params.search = appliedSearch.trim();

        const response = await getArticles(params);
        setArticles(response.data || []);
        setTotal(response.total ?? (response.data || []).length);
      } catch (error) {
        console.error('获取文章列表失败:', error);
        showToast(errorText(error, '获取文章列表失败'), 'error');
        setArticles([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [page, statusFilter, categoryFilter, appliedSearch, sortBy, sortOrder, showToast],
  );

  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  useEffect(() => {
    void fetchArticles(false);
  }, [fetchArticles]);

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchArticles(true), fetchStats()]);
  }, [fetchArticles, fetchStats]);

  const activeQuickSignal: ArticleQuickSignal = pinnedOnly
    ? 'pinned'
    : statusFilter === 'published'
      ? 'published'
      : statusFilter === 'draft'
        ? 'draft'
        : 'all';

  const displayedArticles = useMemo(
    () => (pinnedOnly ? filterArticlesBySignal(articles, 'pinned') : articles),
    [articles, pinnedOnly],
  );

  const pinnedCountOnPage = useMemo(
    () => articles.filter((a) => Boolean(a.is_pinned)).length,
    [articles],
  );

  const viewTotals = useMemo(
    () => ({
      count: displayedArticles.length,
      views: displayedArticles.reduce((sum, a) => sum + (a.view_count || 0), 0),
      likes: displayedArticles.reduce((sum, a) => sum + (a.like_count || 0), 0),
    }),
    [displayedArticles],
  );

  const handleExportArticles = useCallback(
    (format: 'csv' | 'json') => {
      if (displayedArticles.length === 0) {
        showToast('当前列表为空，暂无可导出文章', 'error');
        return;
      }
      const dateTag = new Date().toISOString().slice(0, 10);
      if (format === 'csv') {
        const csv = buildArticlesCsv(displayedArticles);
        triggerArticleDownload(
          csv,
          `devlog-articles-${activeQuickSignal}-${dateTag}.csv`,
          'text/csv;charset=utf-8',
        );
      } else {
        const json = buildArticlesJson(displayedArticles, { signal: activeQuickSignal });
        triggerArticleDownload(
          json,
          `devlog-articles-${activeQuickSignal}-${dateTag}.json`,
          'application/json;charset=utf-8',
        );
      }
      showToast(
        `已导出 ${displayedArticles.length} 篇原创文章资产台账 (.${format})`,
        'success',
      );
    },
    [displayedArticles, activeQuickSignal, showToast],
  );

  // Selection helpers
  const pageIds = useMemo(() => displayedArticles.map((a) => a.id), [displayedArticles]);
  const allOnPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllOnPage = () => {
    if (allOnPageSelected) {
      const pageSet = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  // Single row actions
  const handleDelete = async (id: number, title: string) => {
    const ok = await confirm({
      title: '删除文章',
      message: `确定要删除文章「${title}」吗？删除后不可恢复。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteArticle(id);
      setSelectedIds((prev) => prev.filter((item) => item !== id));
      showToast('文章已删除', 'success');
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '删除文章失败'), 'error');
    }
  };

  const handlePublish = async (id: number, title: string) => {
    try {
      await publishArticle(id);
      showToast(`文章「${title}」已发布`, 'success');
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '发布失败'), 'error');
    }
  };

  const handleUnpublish = async (id: number, title: string) => {
    try {
      await api.put(`/articles/${id}`, { status: 'draft' });
      showToast(`文章「${title}」已下架为草稿`, 'success');
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '下架失败'), 'error');
    }
  };

  // Batch actions
  const handleBatchAction = async (action: ArticleBatchAction) => {
    if (selectedIds.length === 0) return;

    if (action === 'delete') {
      const ok = await confirm({
        title: `批量删除 ${selectedIds.length} 篇文章`,
        message: `确定要永久删除选中的 ${selectedIds.length} 篇文章吗？此操作不可撤销。`,
        confirmText: '确认删除',
        danger: true,
      });
      if (!ok) return;
    }

    setBatchLoading(true);
    try {
      const res = await batchArticles(selectedIds, action);
      showToast(res.message || `已处理 ${res.affected} 篇文章`, 'success');
      setSelectedIds([]);
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '批量操作失败'), 'error');
    } finally {
      setBatchLoading(false);
    }
  };

  // Inline published_at editor
  const handleStartEditTime = (article: ArticleListItem) => {
    setEditingTimeId(article.id);
    const base = article.published_at ? new Date(article.published_at) : new Date();
    const localIso = new Date(base.getTime() - base.getTimezoneOffset() * 60000)
      .toISOString()
      .slice(0, 16);
    setEditingTimeValue(localIso);
  };

  const handleSaveTime = async () => {
    if (!editingTimeId || !editingTimeValue) return;
    setSavingTime(true);
    try {
      const isoTime = new Date(editingTimeValue).toISOString();
      await updateArticlePublishedAt(editingTimeId, isoTime);
      setEditingTimeId(null);
      setEditingTimeValue('');
      showToast('发布时间已更新', 'success');
      await fetchArticles(true);
    } catch (error) {
      showToast(errorText(error, '修改发布时间失败'), 'error');
    } finally {
      setSavingTime(false);
    }
  };

  // Inline views/likes editor
  const handleStartEditStats = (article: ArticleListItem) => {
    setEditingStatsId(article.id);
    setEditingViews(String(article.view_count));
    setEditingLikes(String(article.like_count));
  };

  const handleSaveStats = async () => {
    if (!editingStatsId) return;
    setSavingStats(true);
    try {
      await api.put(`/articles/${editingStatsId}`, {
        view_count: Math.max(0, parseInt(editingViews, 10) || 0),
        like_count: Math.max(0, parseInt(editingLikes, 10) || 0),
      });
      setEditingStatsId(null);
      showToast('阅读与点赞数据已更新', 'success');
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '修改统计数据失败'), 'error');
    } finally {
      setSavingStats(false);
    }
  };

  const handleSortClick = (field: ArticleSortField) => {
    if (sortBy === field) {
      setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(field);
      setSortOrder('desc');
    }
    setPage(1);
  };

  const handleSelectStatus = (next: StatusFilter) => {
    setPinnedOnly(false);
    setStatusFilter(next);
    setPage(1);
    setSelectedIds([]);
  };

  const handleSelectQuickSignal = (signal: ArticleQuickSignal) => {
    if (signal === 'pinned') {
      const nextPinned = !pinnedOnly;
      setPinnedOnly(nextPinned);
      if (nextPinned && statusFilter !== 'all') {
        setStatusFilter('all');
        setPage(1);
      }
      setSelectedIds([]);
      return;
    }
    handleSelectStatus(signal);
  };

  const categories = stats?.categories || [];

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <AdminPageHeader
        title="文章管理"
        subtitle="管理原创技术文章的发布状态、分类标签、阅读指标与批量上下架"
        badge={
          stats ? (
            <AdminBadge tone="slate">
              共 {stats.total.toLocaleString()} 篇
            </AdminBadge>
          ) : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportArticles('csv')}
              disabled={displayedArticles.length === 0}
              title="导出原创文章资产台账 (.csv)"
              data-testid="article-export-csv-btn"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出 CSV
            </button>
            <button
              type="button"
              onClick={() => handleExportArticles('json')}
              disabled={displayedArticles.length === 0}
              title="导出原创文章资产台账 (.json)"
              data-testid="article-export-json-btn"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出 JSON
            </button>
            <button
              type="button"
              onClick={() => void refreshAll()}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              刷新
            </button>
            <Link
              to="/admin/posts/new"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium transition-colors no-underline hover:no-underline"
            >
              <Plus className="w-3.5 h-3.5" />
              新建文章
            </Link>
          </div>
        }
      />

      {/* Top 5 KPI Stat Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <AdminStatCard
          label="全部文章"
          value={(stats?.total ?? total).toLocaleString()}
          subtext={stats?.archived ? `含 ${stats.archived} 篇已归档` : '全库文章总数'}
          icon={<FileText className="w-4 h-4" />}
          tone="default"
          active={statusFilter === 'all'}
          onClick={() => handleSelectStatus('all')}
        />
        <AdminStatCard
          label="已发布"
          value={(stats?.published ?? 0).toLocaleString()}
          subtext="前台公开可见"
          icon={<CheckCircle2 className="w-4 h-4" />}
          tone="emerald"
          active={statusFilter === 'published'}
          onClick={() => handleSelectStatus('published')}
        />
        <AdminStatCard
          label="草稿箱"
          value={(stats?.draft ?? 0).toLocaleString()}
          subtext="待完善或已下架"
          icon={<FilePenLine className="w-4 h-4" />}
          tone="amber"
          active={statusFilter === 'draft'}
          onClick={() => handleSelectStatus('draft')}
        />
        <AdminStatCard
          label="待审稿件"
          value={(stats?.pending ?? 0).toLocaleString()}
          subtext="社区作者投稿"
          icon={<Clock className="w-4 h-4" />}
          tone="sky"
          active={statusFilter === 'pending_review'}
          onClick={() => handleSelectStatus('pending_review')}
        />
        <AdminStatCard
          label="累计阅读"
          value={(stats?.total_views ?? 0).toLocaleString()}
          subtext={`累计点赞 ${(stats?.total_likes ?? 0).toLocaleString()}`}
          icon={<Eye className="w-4 h-4" />}
          tone="indigo"
        />
      </div>

      {/* Filters + Search + Sort Toolbar */}
      <AdminToolbar
        search={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setAppliedSearch(searchInput);
              setPage(1);
            }}
            className="relative flex items-center"
          >
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜索文章标题或摘要…"
              className="w-full h-9 pl-8 pr-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/85 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
            />
            {(searchInput || appliedSearch) && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => {
                  setSearchInput('');
                  setAppliedSearch('');
                  setPage(1);
                }}
                className="absolute right-2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </form>
        }
        filters={
          <>
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              aria-label="按分类筛选"
              className="w-full sm:w-auto h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/85 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
            >
              <option value="all">全部分类</option>
              {categories.map((cat) => (
                <option key={cat.name} value={cat.name}>
                  {cat.name} ({cat.count})
                </option>
              ))}
            </select>
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-slate-400 dark:text-slate-500 mr-1">排序:</span>
            <button
              type="button"
              onClick={() => handleSortClick('time')}
              className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                sortBy === 'time'
                  ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-200/80 dark:border-sky-500/30 text-sky-700 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200/85 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              发布时间
              {sortBy === 'time' &&
                (sortOrder === 'asc' ? (
                  <ArrowUp className="w-3 h-3" />
                ) : (
                  <ArrowDown className="w-3 h-3" />
                ))}
            </button>
            <button
              type="button"
              onClick={() => handleSortClick('views')}
              data-testid="article-sort-views-btn"
              className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                sortBy === 'views'
                  ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-200/80 dark:border-sky-500/30 text-sky-700 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200/85 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              阅读量
              {sortBy === 'views' &&
                (sortOrder === 'asc' ? (
                  <ArrowUp className="w-3 h-3" />
                ) : (
                  <ArrowDown className="w-3 h-3" />
                ))}
            </button>
            <button
              type="button"
              onClick={() => handleSortClick('likes')}
              data-testid="article-sort-likes-btn"
              className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors ${
                sortBy === 'likes'
                  ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-200/80 dark:border-sky-500/30 text-sky-700 dark:text-sky-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200/85 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Heart className="w-3 h-3" />
              点赞量
              {sortBy === 'likes' &&
                (sortOrder === 'asc' ? (
                  <ArrowUp className="w-3 h-3" />
                ) : (
                  <ArrowDown className="w-3 h-3" />
                ))}
            </button>
          </div>
        }
      >
        <div className="pt-1 border-t border-slate-100 dark:border-slate-800/80 max-w-full overflow-x-auto">
          <AdminTabs
            activeId={statusFilter}
            onChange={(id) => handleSelectStatus(id as StatusFilter)}
            items={[
              { id: 'all', label: '全部', count: stats?.total },
              { id: 'published', label: '已发布', count: stats?.published },
              { id: 'draft', label: '草稿', count: stats?.draft },
              { id: 'pending_review', label: '待审核', count: stats?.pending },
              ...(stats?.archived
                ? [{ id: 'archived', label: '已归档', count: stats.archived }]
                : []),
              ...(stats?.rejected
                ? [{ id: 'rejected', label: '已驳回', count: stats.rejected }]
                : []),
              ...(stats?.scheduled
                ? [{ id: 'scheduled', label: '定时', count: stats.scheduled }]
                : []),
            ]}
          />
        </div>

        {/* Status & Quality Signal Quick-Filter Capsules */}
        <div
          data-testid="article-quick-signal-bar"
          className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {ARTICLE_QUICK_SIGNALS.map((sig) => {
              const active = activeQuickSignal === sig.id;
              const badgeCount =
                sig.id === 'pinned'
                  ? pinnedCountOnPage
                  : sig.id === 'published'
                    ? stats?.published
                    : sig.id === 'draft'
                      ? stats?.draft
                      : stats?.total;
              return (
                <button
                  key={sig.id}
                  type="button"
                  data-testid={`article-signal-${sig.id}`}
                  aria-pressed={active}
                  onClick={() => handleSelectQuickSignal(sig.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-sky-500/20 text-white dark:text-sky-200 border-slate-900 dark:border-sky-400/50'
                      : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200/85 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <span>{sig.label}</span>
                  {typeof badgeCount === 'number' && (
                    <span
                      className={`text-[11px] tabular-nums ${
                        active ? 'opacity-85' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {badgeCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span>
              当前视图 <strong className="font-semibold text-slate-800 dark:text-slate-200">{viewTotals.count}</strong> 篇
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span>{viewTotals.views.toLocaleString()} 阅</span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span>{viewTotals.likes.toLocaleString()} 赞</span>
          </div>
        </div>
      </AdminToolbar>

      {/* Articles Table */}
      <AdminCard padding="none" className="overflow-hidden">
        {loading ? (
          <div className="p-5 space-y-3" aria-busy="true">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Skeleton key={idx} className="h-12 rounded-lg" />
            ))}
          </div>
        ) : displayedArticles.length === 0 ? (
          <AdminEmptyState
            icon={<FileText className="w-5 h-5" />}
            title="当前条件下暂无文章"
            description={
              appliedSearch || categoryFilter !== 'all' || statusFilter !== 'all' || pinnedOnly
                ? '可以尝试清空搜索词或切换其他状态 / 信号筛选'
                : '点击右上角「新建文章」开始创作你的第一篇技术文章'
            }
            action={
              <Link
                to="/admin/posts/new"
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 text-white text-xs font-medium no-underline hover:no-underline"
              >
                <Plus className="w-3.5 h-3.5" />
                新建文章
              </Link>
            }
          />
        ) : (
          <>
            <div className="md:hidden px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 text-[11px] text-slate-400 dark:text-slate-500 flex items-center justify-between">
              <span>文章列表</span>
              <span>左右滑动查看完整列 →</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left border-collapse">
                <thead className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800">
                  <tr>
                    <th className={`${TH} w-10`}>
                      <input
                        type="checkbox"
                        checked={allOnPageSelected}
                        onChange={toggleSelectAllOnPage}
                        aria-label="全选当前页"
                        className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
                      />
                    </th>
                    <th className={TH}>文章标题</th>
                    <th className={TH}>分类 / 标签</th>
                    <th className={TH}>状态</th>
                    <th className={TH}>阅读 / 点赞</th>
                    <th className={TH}>发布时间</th>
                    <th className={`${TH} text-right`}>操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {displayedArticles.map((article) => {
                    const checked = selectedIds.includes(article.id);
                    const statusInfo = STATUS_META[article.status] || {
                      label: article.status,
                      tone: 'slate' as AdminBadgeTone,
                    };
                    return (
                      <tr
                        key={article.id}
                        className={`transition-colors ${
                          checked
                            ? 'bg-sky-50/50 dark:bg-sky-500/5'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                        }`}
                      >
                        <td className={TD}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleSelectOne(article.id)}
                            aria-label={`选择文章 ${article.title}`}
                            className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
                          />
                        </td>
                        <td className={`${TD} max-w-sm`}>
                          <div className="flex items-start gap-2">
                            {article.is_pinned && (
                              <span
                                title="已置顶"
                                className="mt-0.5 text-amber-500 shrink-0"
                              >
                                <Pin className="w-3.5 h-3.5" />
                              </span>
                            )}
                            <div className="min-w-0">
                              <Link
                                to={`/admin/posts/${article.id}/edit`}
                                className="font-medium text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 line-clamp-1 no-underline hover:no-underline text-sm"
                                title={article.title}
                              >
                                {article.title}
                              </Link>
                              <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono mt-0.5 truncate">
                                #{article.id} · /{article.slug}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className={`${TD} whitespace-nowrap`}>
                          <div className="flex flex-col gap-1">
                            <span className="text-slate-700 dark:text-slate-200 font-medium">
                              {article.category || '未分类'}
                            </span>
                            {article.tags && article.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1 max-w-[200px]">
                                {article.tags.slice(0, 3).map((tag) => (
                                  <span
                                    key={tag.id}
                                    className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 text-[10px]"
                                  >
                                    #{tag.name}
                                  </span>
                                ))}
                                {article.tags.length > 3 && (
                                  <span className="text-[10px] text-slate-400">
                                    +{article.tags.length - 3}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </td>

                        <td className={`${TD} whitespace-nowrap`}>
                          <AdminBadge tone={statusInfo.tone} dot size="xs">
                            {statusInfo.label}
                          </AdminBadge>
                        </td>

                        <td className={`${TD} whitespace-nowrap tabular-nums`}>
                          {editingStatsId === article.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                min="0"
                                value={editingViews}
                                onChange={(e) => setEditingViews(e.target.value)}
                                aria-label="浏览量"
                                className="w-16 h-7 px-1.5 rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                              />
                              <span className="text-slate-400">/</span>
                              <input
                                type="number"
                                min="0"
                                value={editingLikes}
                                onChange={(e) => setEditingLikes(e.target.value)}
                                aria-label="点赞量"
                                className="w-14 h-7 px-1.5 rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveStats()}
                                disabled={savingStats}
                                className="p-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                                title="保存"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingStatsId(null)}
                                className="p-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
                                title="取消"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStartEditStats(article)}
                              className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                              title="点击编辑阅读量与点赞量"
                            >
                              <span>{article.view_count.toLocaleString()} 阅</span>
                              <span className="text-slate-300 dark:text-slate-700">·</span>
                              <span>{article.like_count.toLocaleString()} 赞</span>
                            </button>
                          )}
                        </td>

                        <td className={`${TD} whitespace-nowrap tabular-nums`}>
                          {editingTimeId === article.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="datetime-local"
                                value={editingTimeValue}
                                onChange={(e) => setEditingTimeValue(e.target.value)}
                                className="h-7 px-2 rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-100 focus:outline-none focus:border-sky-500"
                              />
                              <button
                                type="button"
                                onClick={() => void handleSaveTime()}
                                disabled={savingTime}
                                className="p-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                                title="保存时间"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingTimeId(null);
                                  setEditingTimeValue('');
                                }}
                                className="p-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-700"
                                title="取消"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleStartEditTime(article)}
                              className="text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                              title="点击编辑发布时间"
                            >
                              {formatPublishedAt(article.published_at)}
                            </button>
                          )}
                        </td>

                        <td className={`${TD} whitespace-nowrap text-right`}>
                          <div className="inline-flex flex-wrap items-center justify-end gap-1">
                            {article.status !== 'published' ? (
                              <button
                                type="button"
                                onClick={() => void handlePublish(article.id, article.title)}
                                className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 transition-colors"
                                title="发布文章"
                              >
                                <Send className="w-3 h-3" />
                                发布
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void handleUnpublish(article.id, article.title)}
                                className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 transition-colors"
                                title="下架为草稿"
                              >
                                下架
                              </button>
                            )}
                            <Link
                              to={`/articles/${article.id}`}
                              target="_blank"
                              rel="noreferrer"
                              title="前台预览"
                              aria-label={`前台预览文章 #${article.id}`}
                              data-testid={`article-preview-link-${article.id}`}
                              className="p-1.5 rounded-md text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-500/10 transition-colors"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Link>
                            <Link
                              to={`/admin/posts/${article.id}/edit`}
                              title="编辑文章"
                              className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Link>
                            <button
                              type="button"
                              onClick={() => void handleDelete(article.id, article.title)}
                              title="删除文章"
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <AdminPagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              onPageChange={setPage}
            />
          </>
        )}
      </AdminCard>

      {/* Portal Floating Multi-Select Batch Action Bar */}
      <AdminBatchBar
        selectedCount={selectedIds.length}
        onClear={() => setSelectedIds([])}
        label="篇文章已选"
      >
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => void handleBatchAction('publish')}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-medium disabled:opacity-50 transition-colors"
        >
          <Send className="w-3 h-3" />
          批量发布
        </button>
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => void handleBatchAction('draft')}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium disabled:opacity-50 transition-colors"
        >
          <FileEdit className="w-3 h-3" />
          转草稿
        </button>
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => void handleBatchAction('archive')}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium disabled:opacity-50 transition-colors"
        >
          <Archive className="w-3 h-3" />
          归档
        </button>
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => void handleBatchAction('delete')}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium disabled:opacity-50 transition-colors"
        >
          <Trash2 className="w-3 h-3" />
          删除
        </button>
      </AdminBatchBar>

      {confirmDialog}
    </div>
  );
};

export default ArticleManager;
