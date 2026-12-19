import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  BarChart3,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flag,
  FolderKanban,
  Lock,
  MessageSquare,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
  ThumbsUp,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { TH, TD } from '../constants';
import { sanitizeCsvCell } from '../utils/aihotTools';
import {
  adminDeleteForumThread,
  AdminForumCategory,
  AdminForumCategoryCreate,
  AdminForumCategoryUpdate,
  AdminForumThreadItem,
  adminHideForumThread,
  adminUpdateForumThread,
  confirmForumReport,
  createForumCategory,
  deleteForumCategory,
  dismissForumReport,
  extractApiError,
  ForumReportedTarget,
  getAdminForumCategories,
  getAdminForumThreads,
  getForumReports,
  notifyAdminPendingUpdated,
  updateForumCategory,
} from '../api/adminOps';
import {
  AdminBadge,
  AdminCard,
  AdminEmptyState,
  AdminModal,
  AdminPageHeader,
  AdminPagination,
  AdminTabs,
  AdminToolbar,
} from '../components/admin/AdminPrimitives';
import { useToast } from '../components/Toast';
import { useConfirm } from '../components/ConfirmDialog';
import { Skeleton } from '../components/Skeleton';

type GovernanceTab = 'reports' | 'threads' | 'categories';

export type ForumThreadSignal = 'all' | 'solved' | 'unsolved' | 'pinned_featured' | 'poll';

export type AdminForumThreadWithSignals = AdminForumThreadItem & {
  has_poll?: boolean;
  poll_total_votes?: number;
  thread_kind?: string | null;
  poll?: { question?: string; options?: unknown[]; total_votes?: number } | null;
};

export interface ForumViewStats {
  total: number;
  solvedCount: number;
  unsolvedCount: number;
  pinnedFeaturedCount: number;
  pollCount: number;
  solveRatePct: number;
  avgReplies: number;
  totalReplies: number;
  totalViews: number;
  totalLikes: number;
}

export const FORUM_THREAD_SIGNALS: ReadonlyArray<{ id: ForumThreadSignal; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'solved', label: '✅ 已解决' },
  { id: 'unsolved', label: '⏳ 待解答' },
  { id: 'pinned_featured', label: '📌 置顶精华' },
  { id: 'poll', label: '📊 含立场投票' },
];

export function isForumThreadWithPoll(thread: AdminForumThreadWithSignals): boolean {
  return Boolean(
    thread.has_poll ||
      (typeof thread.poll_total_votes === 'number' && thread.poll_total_votes > 0) ||
      thread.thread_kind === 'poll' ||
      thread.poll,
  );
}

export function filterForumThreads(
  items: ReadonlyArray<AdminForumThreadWithSignals>,
  options?: { signal?: ForumThreadSignal; keyword?: string },
): AdminForumThreadWithSignals[] {
  const signal = options?.signal ?? 'all';
  const q = (options?.keyword || '').trim().toLowerCase();

  return items.filter((thread) => {
    if (signal === 'solved' && !thread.is_solved) return false;
    if (signal === 'unsolved' && thread.is_solved) return false;
    if (signal === 'pinned_featured' && !(thread.is_pinned || thread.is_featured)) return false;
    if (signal === 'poll' && !isForumThreadWithPoll(thread)) return false;

    if (q) {
      const haystack = [
        thread.title,
        thread.author_display_name || '',
        thread.author_nickname || '',
        thread.username || '',
        thread.category_name || '',
        `#${thread.id}`,
      ]
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });
}

export function computeForumViewStats(
  items: ReadonlyArray<AdminForumThreadWithSignals>,
): ForumViewStats {
  let solvedCount = 0;
  let pinnedFeaturedCount = 0;
  let pollCount = 0;
  let totalReplies = 0;
  let totalViews = 0;
  let totalLikes = 0;

  for (const t of items) {
    if (t.is_solved) solvedCount += 1;
    if (t.is_pinned || t.is_featured) pinnedFeaturedCount += 1;
    if (isForumThreadWithPoll(t)) pollCount += 1;
    totalReplies += Number(t.reply_count) || 0;
    totalViews += Number(t.view_count) || 0;
    totalLikes += Number(t.like_count) || 0;
  }

  const total = items.length;
  return {
    total,
    solvedCount,
    unsolvedCount: total - solvedCount,
    pinnedFeaturedCount,
    pollCount,
    solveRatePct: total > 0 ? Math.round((solvedCount / total) * 100) : 0,
    avgReplies: total > 0 ? Math.round((totalReplies / total) * 10) / 10 : 0,
    totalReplies,
    totalViews,
    totalLikes,
  };
}

export function buildForumThreadsCsv(rows: ReadonlyArray<AdminForumThreadWithSignals>): string {
  const headers = [
    'ID',
    '标题',
    '版块',
    '作者',
    '解决状态',
    '是否置顶',
    '是否精华',
    '是否锁定',
    '是否隐藏',
    '含立场投票',
    '投票总数',
    '回复数',
    '浏览量',
    '点赞数',
    '发布时间',
    '前台巡检链接',
  ];
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const thread of rows) {
    const hasPoll = isForumThreadWithPoll(thread);
    const pollVotes =
      typeof thread.poll_total_votes === 'number'
        ? thread.poll_total_votes
        : thread.poll?.total_votes ?? 0;
    const cells = [
      thread.id,
      thread.title,
      thread.category_name || `#${thread.category_id}`,
      thread.author_display_name || thread.author_nickname,
      thread.is_solved ? '已解决' : '待解答',
      thread.is_pinned ? '是' : '否',
      thread.is_featured ? '是' : '否',
      thread.is_locked ? '是' : '否',
      thread.is_hidden ? '是' : '否',
      hasPoll ? '是' : '否',
      pollVotes,
      thread.reply_count ?? 0,
      thread.view_count ?? 0,
      thread.like_count ?? 0,
      thread.created_at || '',
      `/forum/threads/${thread.id}`,
    ];
    lines.push(cells.map(sanitizeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildForumThreadsJson(
  rows: ReadonlyArray<AdminForumThreadWithSignals>,
  meta?: { signal?: ForumThreadSignal; keyword?: string; exportedAt?: string },
): string {
  const stats = computeForumViewStats(rows);
  return JSON.stringify(
    {
      exported_at: meta?.exportedAt || new Date().toISOString(),
      signal_filter: meta?.signal || 'all',
      keyword: (meta?.keyword || '').trim() || null,
      total: rows.length,
      summary: {
        solved_count: stats.solvedCount,
        unsolved_count: stats.unsolvedCount,
        solve_rate_pct: stats.solveRatePct,
        pinned_featured_count: stats.pinnedFeaturedCount,
        poll_count: stats.pollCount,
        avg_replies: stats.avgReplies,
        total_replies: stats.totalReplies,
        total_views: stats.totalViews,
        total_likes: stats.totalLikes,
      },
      items: rows.map((thread) => ({
        id: thread.id,
        title: thread.title,
        category_id: thread.category_id,
        category_name: thread.category_name || null,
        author: thread.author_display_name || thread.author_nickname,
        is_solved: Boolean(thread.is_solved),
        is_pinned: Boolean(thread.is_pinned),
        is_featured: Boolean(thread.is_featured),
        is_locked: Boolean(thread.is_locked),
        is_hidden: Boolean(thread.is_hidden),
        has_poll: isForumThreadWithPoll(thread),
        poll_total_votes:
          typeof thread.poll_total_votes === 'number'
            ? thread.poll_total_votes
            : thread.poll?.total_votes ?? 0,
        reply_count: thread.reply_count ?? 0,
        view_count: thread.view_count ?? 0,
        like_count: thread.like_count ?? 0,
        created_at: thread.created_at,
        frontend_url: `/forum/threads/${thread.id}`,
      })),
    },
    null,
    2,
  );
}

function triggerForumDownload(content: string, filename: string, mimeType: string) {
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

const COLOR_PRESETS = [
  '#0ea5e9',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
  '#64748b',
  '#0284c7',
  '#14b8a6',
  '#ea580c',
];

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface CategoryFormState {
  name: string;
  slug: string;
  description: string;
  icon: string;
  color: string;
  sort_order: number;
  is_default: boolean;
  is_active: boolean;
}

const EMPTY_CATEGORY_FORM: CategoryFormState = {
  name: '',
  slug: '',
  description: '',
  icon: '',
  color: '#0ea5e9',
  sort_order: 0,
  is_default: false,
  is_active: true,
};

const ForumManager: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '论坛管理 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const initialTab = (searchParams.get('tab') as GovernanceTab) || 'reports';
  const [activeTab, setActiveTab] = useState<GovernanceTab>(
    ['reports', 'threads', 'categories'].includes(initialTab) ? initialTab : 'reports'
  );

  // Reports state
  const [reports, setReports] = useState<ForumReportedTarget[]>([]);
  const [reportsLoading, setReportsLoading] = useState(true);
  const [actingReportKey, setActingReportKey] = useState<string | null>(null);

  // Categories state (shared by threads filter & categories CRUD)
  const [categories, setCategories] = useState<AdminForumCategory[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoryModalOpen, setCategoryModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<AdminForumCategory | null>(null);
  const [categoryForm, setCategoryForm] = useState<CategoryFormState>(EMPTY_CATEGORY_FORM);
  const [savingCategory, setSavingCategory] = useState(false);

  // Threads state
  const [threads, setThreads] = useState<AdminForumThreadWithSignals[]>([]);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [threadsPage, setThreadsPage] = useState(1);
  const [threadsTotal, setThreadsTotal] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [hiddenFilter, setHiddenFilter] = useState<'all' | 'visible' | 'hidden'>('all');
  const [reportedFilter, setReportedFilter] = useState<'all' | 'reported'>('all');
  const [signalFilter, setSignalFilter] = useState<ForumThreadSignal>('all');
  const [actingThreadId, setActingThreadId] = useState<number | null>(null);

  const pageThreadStats = useMemo(() => computeForumViewStats(threads), [threads]);

  const displayedThreads = useMemo(
    () => filterForumThreads(threads, { signal: signalFilter, keyword: searchInput }),
    [threads, signalFilter, searchInput],
  );

  const displayedThreadStats = useMemo(
    () => computeForumViewStats(displayedThreads),
    [displayedThreads],
  );

  const switchTab = (tab: GovernanceTab) => {
    setActiveTab(tab);
    setSearchParams(tab === 'reports' ? {} : { tab }, { replace: true });
  };

  useEffect(() => {
    const paramTab = searchParams.get('tab') as GovernanceTab | null;
    if (paramTab && ['reports', 'threads', 'categories'].includes(paramTab) && paramTab !== activeTab) {
      setActiveTab(paramTab);
    }
  }, [searchParams, activeTab]);

  const fetchReports = useCallback(async () => {
    setReportsLoading(true);
    try {
      const data = await getForumReports();
      setReports(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(extractApiError(err, '加载举报队列失败'), 'error');
    } finally {
      setReportsLoading(false);
    }
  }, [showToast]);

  const fetchCategories = useCallback(async () => {
    setCategoriesLoading(true);
    try {
      const data = await getAdminForumCategories();
      setCategories(Array.isArray(data) ? data : []);
    } catch (err) {
      showToast(extractApiError(err, '加载版块列表失败'), 'error');
    } finally {
      setCategoriesLoading(false);
    }
  }, [showToast]);

  const fetchThreads = useCallback(async () => {
    setThreadsLoading(true);
    try {
      const params: Parameters<typeof getAdminForumThreads>[0] = {
        page: threadsPage,
        page_size: 20,
      };
      if (appliedSearch.trim()) params.q = appliedSearch.trim();
      if (categoryFilter !== 'all') params.category_id = Number(categoryFilter);
      if (hiddenFilter === 'hidden') params.is_hidden = true;
      if (hiddenFilter === 'visible') params.is_hidden = false;
      if (reportedFilter === 'reported') params.is_reported = true;

      const res = await getAdminForumThreads(params);
      setThreads(Array.isArray(res.data) ? res.data : []);
      setThreadsTotal(res.total || 0);
    } catch (err) {
      showToast(extractApiError(err, '加载论坛主题失败'), 'error');
    } finally {
      setThreadsLoading(false);
    }
  }, [threadsPage, appliedSearch, categoryFilter, hiddenFilter, reportedFilter, showToast]);

  useEffect(() => {
    void fetchReports();
    void fetchCategories();
  }, [fetchReports, fetchCategories]);

  useEffect(() => {
    void fetchThreads();
  }, [fetchThreads]);

  // -------------------------
  // Report Governance Actions
  // -------------------------
  const handleDismissReport = async (item: ForumReportedTarget) => {
    const key = `${item.target_type}:${item.target_id}`;
    setActingReportKey(key);
    try {
      const res = await dismissForumReport(item.target_type, item.target_id);
      showToast(res.message || '已驳回举报', 'success');
      setReports((prev) =>
        prev.filter((r) => !(r.target_type === item.target_type && r.target_id === item.target_id))
      );
      notifyAdminPendingUpdated();
    } catch (err) {
      showToast(extractApiError(err, '驳回举报失败'), 'error');
    } finally {
      setActingReportKey(null);
    }
  };

  const handleConfirmReport = async (item: ForumReportedTarget, action: 'hide' | 'delete') => {
    const isDelete = action === 'delete';
    const targetLabel = item.target_type === 'thread' ? '整个主题' : `第 #${item.floor ?? '?'} 楼回复`;
    const ok = await confirm({
      title: isDelete ? `删除被举报${targetLabel}` : `隐藏被举报${targetLabel}`,
      message: isDelete
        ? `确认删除「${item.thread_title}」对应的${targetLabel}？删除后前台不可见且所有关联举报将结案。`
        : `确认隐藏「${item.thread_title}」对应的${targetLabel}？隐藏后仅管理员可见，后续可在主题治理中恢复。`,
      confirmText: isDelete ? '确认删除' : '确认隐藏',
      danger: isDelete,
    });
    if (!ok) return;

    const key = `${item.target_type}:${item.target_id}`;
    setActingReportKey(key);
    try {
      const res = await confirmForumReport(item.target_type, item.target_id, action);
      showToast(res.message || (isDelete ? '已删除并结案' : '已隐藏并结案'), 'success');
      setReports((prev) =>
        prev.filter((r) => !(r.target_type === item.target_type && r.target_id === item.target_id))
      );
      notifyAdminPendingUpdated();
    } catch (err) {
      showToast(extractApiError(err, '处理举报失败'), 'error');
    } finally {
      setActingReportKey(null);
    }
  };

  // -------------------------
  // Thread Moderation Actions
  // -------------------------
  const handleToggleThreadFlag = async (
    thread: AdminForumThreadItem,
    field: 'is_pinned' | 'is_featured' | 'is_locked'
  ) => {
    setActingThreadId(thread.id);
    const nextValue = !thread[field];
    const labelMap = {
      is_pinned: nextValue ? '已置顶主题' : '已取消置顶',
      is_featured: nextValue ? '已设为精华' : '已取消精华',
      is_locked: nextValue ? '已锁定主题' : '已解锁主题',
    };
    try {
      const updated = await adminUpdateForumThread(thread.id, { [field]: nextValue });
      setThreads((prev) =>
        prev.map((item) =>
          item.id === thread.id
            ? {
                ...item,
                is_pinned: updated.is_pinned,
                is_featured: updated.is_featured,
                is_locked: updated.is_locked,
                is_hidden: updated.is_hidden,
              }
            : item
        )
      );
      showToast(labelMap[field], 'success');
    } catch (err) {
      showToast(extractApiError(err, '更新主题状态失败'), 'error');
    } finally {
      setActingThreadId(null);
    }
  };

  const handleToggleThreadHidden = async (thread: AdminForumThreadItem) => {
    setActingThreadId(thread.id);
    const nextHidden = !thread.is_hidden;
    try {
      const res = await adminHideForumThread(thread.id, nextHidden);
      setThreads((prev) =>
        prev.map((item) => (item.id === thread.id ? { ...item, is_hidden: res.is_hidden } : item))
      );
      showToast(res.message || (nextHidden ? '已隐藏主题' : '已恢复显示'), 'success');
    } catch (err) {
      showToast(extractApiError(err, '切换隐藏状态失败'), 'error');
    } finally {
      setActingThreadId(null);
    }
  };

  const handleDeleteThread = async (thread: AdminForumThreadItem) => {
    const ok = await confirm({
      title: '删除论坛主题',
      message: `确定删除主题「${thread.title}」吗？该操作会将主题标记为已删除且无法在前台显示。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;

    setActingThreadId(thread.id);
    try {
      await adminDeleteForumThread(thread.id);
      showToast('主题已删除', 'success');
      setThreads((prev) => prev.filter((item) => item.id !== thread.id));
      setThreadsTotal((t) => Math.max(0, t - 1));
    } catch (err) {
      showToast(extractApiError(err, '删除主题失败'), 'error');
    } finally {
      setActingThreadId(null);
    }
  };

  // -------------------------
  // Category CRUD Actions
  // -------------------------
  const openCreateCategory = () => {
    setEditingCategory(null);
    setCategoryForm({
      ...EMPTY_CATEGORY_FORM,
      sort_order: categories.length,
    });
    setCategoryModalOpen(true);
  };

  const openEditCategory = (cat: AdminForumCategory) => {
    setEditingCategory(cat);
    setCategoryForm({
      name: cat.name,
      slug: cat.slug || '',
      description: cat.description || '',
      icon: cat.icon || '',
      color: cat.color || '#0ea5e9',
      sort_order: cat.sort_order ?? 0,
      is_default: Boolean(cat.is_default),
      is_active: Boolean(cat.is_active),
    });
    setCategoryModalOpen(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!categoryForm.name.trim()) {
      showToast('请输入版块名称', 'error');
      return;
    }
    setSavingCategory(true);
    try {
      if (editingCategory) {
        const payload: AdminForumCategoryUpdate = {
          name: categoryForm.name.trim(),
          slug: categoryForm.slug.trim() || null,
          description: categoryForm.description.trim() || null,
          icon: categoryForm.icon.trim() || null,
          color: categoryForm.color.trim() || null,
          sort_order: Number(categoryForm.sort_order) || 0,
          is_default: categoryForm.is_default,
          is_active: categoryForm.is_active,
        };
        await updateForumCategory(editingCategory.id, payload);
        showToast('版块配置已更新', 'success');
      } else {
        const payload: AdminForumCategoryCreate = {
          name: categoryForm.name.trim(),
          slug: categoryForm.slug.trim() || undefined,
          description: categoryForm.description.trim() || undefined,
          icon: categoryForm.icon.trim() || undefined,
          color: categoryForm.color.trim() || undefined,
          sort_order: Number(categoryForm.sort_order) || 0,
          is_default: categoryForm.is_default,
        };
        await createForumCategory(payload);
        showToast('新版块已创建', 'success');
      }
      setCategoryModalOpen(false);
      await fetchCategories();
    } catch (err) {
      showToast(extractApiError(err, '保存版块失败'), 'error');
    } finally {
      setSavingCategory(false);
    }
  };

  const handleDeleteCategory = async (cat: AdminForumCategory) => {
    const ok = await confirm({
      title: '删除论坛版块',
      message: `确定删除版块「${cat.name}」吗？若版块下仍有未删除的主题，后端将拒绝删除以保护数据。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;

    try {
      const res = await deleteForumCategory(cat.id);
      showToast(res.message || '版块已删除', 'success');
      await fetchCategories();
    } catch (err) {
      showToast(extractApiError(err, '删除版块失败'), 'error');
    }
  };

  const handleRefreshCurrent = () => {
    if (activeTab === 'reports') void fetchReports();
    else if (activeTab === 'threads') void fetchThreads();
    else void fetchCategories();
  };

  const handleExportThreads = (format: 'csv' | 'json') => {
    const targetRows = displayedThreads;
    if (targetRows.length === 0) {
      showToast('当前视图没有可导出的论坛主题', 'info');
      return;
    }
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      triggerForumDownload(
        buildForumThreadsCsv(targetRows),
        `forum-governance-${dateStamp}.csv`,
        'text/csv;charset=utf-8;',
      );
      showToast(`已导出 ${targetRows.length} 条社区讨论治理台账 (.csv)`, 'success');
    } else {
      triggerForumDownload(
        buildForumThreadsJson(targetRows, {
          signal: signalFilter,
          keyword: searchInput,
        }),
        `forum-governance-${dateStamp}.json`,
        'application/json;charset=utf-8;',
      );
      showToast(`已导出 ${targetRows.length} 条社区讨论治理台账 (.json)`, 'success');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <AdminPageHeader
        title="论坛治理"
        subtitle="社区举报核查队列、全量主题状态治理与论坛版块配置"
        badge={
          reports.length > 0 ? (
            <AdminBadge tone="amber" dot>
              {reports.length} 条待核查举报
            </AdminBadge>
          ) : (
            <AdminBadge tone="emerald" dot>
              举报队列已清零
            </AdminBadge>
          )
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportThreads('csv')}
              disabled={displayedThreads.length === 0}
              title="导出社区讨论治理台账 (.csv)"
              data-testid="forum-export-csv-btn"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出台账 CSV
            </button>
            <button
              type="button"
              onClick={() => handleExportThreads('json')}
              disabled={displayedThreads.length === 0}
              title="导出社区讨论治理台账 (.json)"
              data-testid="forum-export-json-btn"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出 JSON
            </button>
            {activeTab === 'categories' && (
              <button
                type="button"
                onClick={openCreateCategory}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                新建版块
              </button>
            )}
            <button
              type="button"
              onClick={handleRefreshCurrent}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              刷新
            </button>
          </div>
        }
      />

      {/* 3-Tab Segmented Navigation */}
      <AdminTabs
        activeId={activeTab}
        onChange={(id) => switchTab(id as GovernanceTab)}
        items={[
          {
            id: 'reports',
            label: '举报审核队列',
            count: reports.length,
            icon: <ShieldAlert className="w-3.5 h-3.5" />,
          },
          {
            id: 'threads',
            label: '全部主题治理',
            count: threadsTotal > 0 ? threadsTotal : undefined,
            icon: <MessageSquare className="w-3.5 h-3.5" />,
          },
          {
            id: 'categories',
            label: '版块分类管理',
            count: categories.length,
            icon: <FolderKanban className="w-3.5 h-3.5" />,
          },
        ]}
      />

      {/* TAB 1: 举报审核队列 */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          {reportsLoading ? (
            <div className="space-y-3" aria-busy="true">
              {Array.from({ length: 3 }).map((_, idx) => (
                <Skeleton key={idx} className="h-36 rounded-xl" />
              ))}
            </div>
          ) : reports.length === 0 ? (
            <AdminCard padding="none">
              <AdminEmptyState
                icon={<CheckCircle2 className="w-5 h-5 text-emerald-500" />}
                title="举报队列已清空"
                description="当前没有待处理的社区主题或楼层举报"
              />
            </AdminCard>
          ) : (
            <div className="space-y-3">
              {reports.map((item) => {
                const key = `${item.target_type}:${item.target_id}`;
                const busy = actingReportKey === key;
                return (
                  <article
                    key={key}
                    className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-3.5"
                  >
                    <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                              item.target_type === 'thread'
                                ? 'bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-200/80 dark:border-sky-500/25'
                                : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {item.target_type === 'thread'
                              ? '被举报主题'
                              : `被举报回复 · #${item.floor ?? '?'} 楼`}
                          </span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/25 tabular-nums">
                            <Flag className="w-3 h-3" />
                            {item.report_count} 次举报
                          </span>
                          {item.is_hidden && (
                            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                              当前已隐藏
                            </span>
                          )}
                          <span className="text-xs text-slate-400 dark:text-slate-500">
                            作者：{item.author_name}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {item.thread_title}
                          </h3>
                          <Link
                            to={`/forum/threads/${item.thread_id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 shrink-0 no-underline hover:no-underline"
                          >
                            查看原帖
                            <ExternalLink className="w-3 h-3" />
                          </Link>
                        </div>
                      </div>

                      {/* 一键治理按钮 */}
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDismissReport(item)}
                          className="h-8 px-3 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
                        >
                          驳回
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirmReport(item, 'hide')}
                          className="h-8 px-3 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-500/25 disabled:opacity-50 transition-colors"
                        >
                          隐藏
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleConfirmReport(item, 'delete')}
                          className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium disabled:opacity-50 transition-colors"
                        >
                          删除
                        </button>
                      </div>
                    </div>

                    {/* 被举报内容预览 */}
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                      {item.content_preview}
                    </div>

                    {/* 举报原因列表 */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-wider">
                        举报详情（{item.reports.length}）
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-slate-800/80 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/40">
                        {item.reports.map((rep) => (
                          <div
                            key={rep.id}
                            className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="px-2 py-0.5 rounded bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 font-medium text-[11px]">
                                {rep.reason}
                              </span>
                              {rep.description && (
                                <span className="text-slate-600 dark:text-slate-300 break-all">
                                  {rep.description}
                                </span>
                              )}
                            </div>
                            <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                              {rep.user_id ? `UID #${rep.user_id} · ` : ''}
                              {formatDateTime(rep.created_at)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: 全部主题治理 */}
      {activeTab === 'threads' && (
        <div className="space-y-4">
          <AdminToolbar
            search={
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setThreadsPage(1);
                  setAppliedSearch(searchInput);
                }}
                className="flex items-center gap-1.5"
              >
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="0ms 瞬时检索标题/作者，回车同步服务端…"
                    className="w-full h-9 pl-8 pr-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/85 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                  />
                  {searchInput && (
                    <button
                      type="button"
                      aria-label="清空搜索"
                      onClick={() => {
                        setSearchInput('');
                        if (appliedSearch) {
                          setAppliedSearch('');
                          setThreadsPage(1);
                        }
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <button
                  type="submit"
                  className="h-9 px-3 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-medium transition-colors shrink-0"
                >
                  搜索
                </button>
              </form>
            }
            filters={
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={categoryFilter}
                  onChange={(e) => {
                    setCategoryFilter(e.target.value);
                    setThreadsPage(1);
                  }}
                  aria-label="按版块筛选"
                  className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/85 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
                >
                  <option value="all">全部版块</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={String(cat.id)}>
                      {cat.name}
                    </option>
                  ))}
                </select>

                <select
                  value={hiddenFilter}
                  onChange={(e) => {
                    setHiddenFilter(e.target.value as 'all' | 'visible' | 'hidden');
                    setThreadsPage(1);
                  }}
                  aria-label="按隐藏状态筛选"
                  className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/85 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
                >
                  <option value="all">全部可见性</option>
                  <option value="visible">正常显示</option>
                  <option value="hidden">已隐藏</option>
                </select>

                <select
                  value={reportedFilter}
                  onChange={(e) => {
                    setReportedFilter(e.target.value as 'all' | 'reported');
                    setThreadsPage(1);
                  }}
                  aria-label="按举报状态筛选"
                  className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/85 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
                >
                  <option value="all">全部状态</option>
                  <option value="reported">仅被举报</option>
                </select>
              </div>
            }
            actions={
              <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                当前显示 {displayedThreads.length} / 共 {threadsTotal} 条
              </span>
            }
          >
            {/* Status & Thread-Type Signal Quick-Filter Capsules + Live View Stats */}
            <div
              data-testid="forum-signal-filter-bar"
              className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {FORUM_THREAD_SIGNALS.map((sig) => {
                  const active = signalFilter === sig.id;
                  const count =
                    sig.id === 'all'
                      ? pageThreadStats.total
                      : sig.id === 'solved'
                        ? pageThreadStats.solvedCount
                        : sig.id === 'unsolved'
                          ? pageThreadStats.unsolvedCount
                          : sig.id === 'pinned_featured'
                            ? pageThreadStats.pinnedFeaturedCount
                            : pageThreadStats.pollCount;
                  return (
                    <button
                      key={sig.id}
                      type="button"
                      data-testid={`forum-signal-${sig.id}`}
                      onClick={() => setSignalFilter(sig.id)}
                      className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-slate-900 dark:bg-sky-500 text-white border-slate-900 dark:border-sky-500'
                          : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200/90 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span>{sig.label}</span>
                      <span
                        className={`text-[11px] tabular-nums ${
                          active ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div
                data-testid="forum-view-stats-bar"
                className="flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums"
              >
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25 font-medium">
                  解决率 {displayedThreadStats.solveRatePct}%
                  <span className="opacity-75">
                    ({displayedThreadStats.solvedCount}/{displayedThreadStats.total})
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/25 font-medium">
                  <MessageSquare className="w-3 h-3" />
                  均回复 {displayedThreadStats.avgReplies.toFixed(1)}
                </span>
                {displayedThreadStats.pollCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-500/25 font-medium">
                    <BarChart3 className="w-3 h-3" />
                    投票帖 {displayedThreadStats.pollCount}
                  </span>
                )}
              </div>
            </div>
          </AdminToolbar>

          {/* Threads Table */}
          <AdminCard padding="none" className="overflow-hidden">
            {threadsLoading ? (
              <div className="p-5 space-y-3" aria-busy="true">
                {Array.from({ length: 5 }).map((_, idx) => (
                  <Skeleton key={idx} className="h-10 rounded-lg" />
                ))}
              </div>
            ) : displayedThreads.length === 0 ? (
              <AdminEmptyState
                icon={<MessageSquare className="w-5 h-5" />}
                title="当前筛选条件下没有论坛主题"
                description="尝试清空搜索关键词、切换信号快筛或调整版块与状态筛选"
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800">
                    <tr>
                      <th className={TH}>主题</th>
                      <th className={TH}>版块</th>
                      <th className={TH}>作者</th>
                      <th className={TH}>互动</th>
                      <th className={TH}>发布时间</th>
                      <th className={`${TH} text-right`}>治理操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {displayedThreads.map((thread) => {
                      const busy = actingThreadId === thread.id;
                      const hasPoll = isForumThreadWithPoll(thread);
                      const pollVotes =
                        typeof thread.poll_total_votes === 'number'
                          ? thread.poll_total_votes
                          : thread.poll?.total_votes ?? 0;
                      return (
                        <tr
                          key={thread.id}
                          className={`hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors ${
                            thread.is_hidden ? 'opacity-65' : ''
                          }`}
                        >
                          <td className={`${TD} max-w-md`}>
                            <div className="flex items-start gap-2">
                              <Link
                                to={`/forum/threads/${thread.id}`}
                                target="_blank"
                                rel="noreferrer"
                                className="font-medium text-slate-800 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 line-clamp-1 no-underline hover:no-underline"
                              >
                                {thread.title}
                              </Link>
                              <ExternalLink className="w-3 h-3 text-slate-300 dark:text-slate-600 shrink-0 mt-0.5" />
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              {thread.is_pinned && (
                                <AdminBadge tone="sky" size="xs">
                                  置顶
                                </AdminBadge>
                              )}
                              {thread.is_featured && (
                                <AdminBadge tone="amber" size="xs">
                                  精华
                                </AdminBadge>
                              )}
                              {thread.is_locked && (
                                <AdminBadge tone="slate" size="xs">
                                  已锁定
                                </AdminBadge>
                              )}
                              {thread.is_solved && (
                                <AdminBadge tone="emerald" size="xs">
                                  已解决
                                </AdminBadge>
                              )}
                              {hasPoll && (
                                <AdminBadge tone="indigo" size="xs">
                                  立场投票{pollVotes > 0 ? ` · ${pollVotes}票` : ''}
                                </AdminBadge>
                              )}
                              {thread.is_hidden && (
                                <AdminBadge tone="rose" size="xs">
                                  已隐藏
                                </AdminBadge>
                              )}
                            </div>
                          </td>

                          <td className={`${TD} whitespace-nowrap text-slate-600 dark:text-slate-300`}>
                            {thread.category_name || `#${thread.category_id}`}
                          </td>

                          <td className={`${TD} whitespace-nowrap text-slate-600 dark:text-slate-300`}>
                            {thread.author_display_name || thread.author_nickname}
                          </td>

                          <td className={`${TD} whitespace-nowrap text-slate-500 dark:text-slate-400 tabular-nums`}>
                            <div className="flex items-center gap-3">
                              <span title="回复" className="inline-flex items-center gap-1">
                                <MessageSquare className="w-3 h-3" /> {thread.reply_count}
                              </span>
                              <span title="浏览" className="inline-flex items-center gap-1">
                                <Eye className="w-3 h-3" /> {thread.view_count}
                              </span>
                              <span title="点赞" className="inline-flex items-center gap-1">
                                <ThumbsUp className="w-3 h-3" /> {thread.like_count}
                              </span>
                            </div>
                          </td>

                          <td className={`${TD} whitespace-nowrap text-slate-400 dark:text-slate-500 tabular-nums`}>
                            {formatDateTime(thread.created_at)}
                          </td>

                          <td className={`${TD} whitespace-nowrap text-right`}>
                            <div className="inline-flex items-center gap-1">
                              <Link
                                to={`/forum/threads/${thread.id}`}
                                target="_blank"
                                rel="noreferrer"
                                data-testid={`forum-inspect-link-${thread.id}`}
                                title="新标签打开前台巡检原帖"
                                className="p-1.5 rounded-md border border-transparent text-slate-400 hover:bg-sky-50 dark:hover:bg-sky-500/10 hover:text-sky-600 dark:hover:text-sky-400 transition-colors no-underline hover:no-underline"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </Link>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleThreadFlag(thread, 'is_pinned')}
                                title={thread.is_pinned ? '取消置顶' : '置顶'}
                                className={`p-1.5 rounded-md border transition-colors disabled:opacity-40 ${
                                  thread.is_pinned
                                    ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-200 dark:border-sky-500/30 text-sky-600 dark:text-sky-400'
                                    : 'border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'
                                }`}
                              >
                                <Pin className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleThreadFlag(thread, 'is_featured')}
                                title={thread.is_featured ? '取消加精' : '加精'}
                                className={`p-1.5 rounded-md border transition-colors disabled:opacity-40 ${
                                  thread.is_featured
                                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/30 text-amber-600 dark:text-amber-400'
                                    : 'border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'
                                }`}
                              >
                                <Star className="w-3.5 h-3.5" />
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleThreadFlag(thread, 'is_locked')}
                                title={thread.is_locked ? '解锁' : '锁定'}
                                className={`p-1.5 rounded-md border transition-colors disabled:opacity-40 ${
                                  thread.is_locked
                                    ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200'
                                    : 'border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'
                                }`}
                              >
                                {thread.is_locked ? (
                                  <Lock className="w-3.5 h-3.5" />
                                ) : (
                                  <Unlock className="w-3.5 h-3.5" />
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleToggleThreadHidden(thread)}
                                title={thread.is_hidden ? '恢复显示' : '隐藏'}
                                className={`p-1.5 rounded-md border transition-colors disabled:opacity-40 ${
                                  thread.is_hidden
                                    ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400'
                                    : 'border-transparent text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'
                                }`}
                              >
                                {thread.is_hidden ? (
                                  <Eye className="w-3.5 h-3.5" />
                                ) : (
                                  <EyeOff className="w-3.5 h-3.5" />
                                )}
                              </button>

                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDeleteThread(thread)}
                                title="删除主题"
                                className="p-1.5 rounded-md border border-transparent text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors disabled:opacity-40"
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
            )}

            <AdminPagination
              page={threadsPage}
              pageSize={20}
              total={threadsTotal}
              onPageChange={setThreadsPage}
            />
          </AdminCard>
        </div>
      )}

      {/* TAB 3: 版块分类管理 */}
      {activeTab === 'categories' && (
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
          {categoriesLoading ? (
            <div className="p-5 space-y-3" aria-busy="true">
              {Array.from({ length: 4 }).map((_, idx) => (
                <Skeleton key={idx} className="h-12 rounded-lg" />
              ))}
            </div>
          ) : categories.length === 0 ? (
            <div className="py-12 text-center space-y-3">
              <p className="text-xs text-slate-400 dark:text-slate-500">暂无论坛版块</p>
              <button
                type="button"
                onClick={openCreateCategory}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                创建第一个版块
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800">
                  <tr>
                    <th className={TH}>排序</th>
                    <th className={TH}>版块名称 / Slug</th>
                    <th className={TH}>简介</th>
                    <th className={TH}>图标 / 色标</th>
                    <th className={TH}>主题数</th>
                    <th className={TH}>状态</th>
                    <th className={`${TH} text-right`}>操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {categories.map((cat) => (
                    <tr
                      key={cat.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className={`${TD} tabular-nums text-slate-500 dark:text-slate-400`}>
                        {cat.sort_order}
                      </td>
                      <td className={TD}>
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: cat.color || '#0ea5e9' }}
                          />
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {cat.name}
                          </span>
                          {cat.is_default && (
                            <AdminBadge tone="sky" size="xs">
                              默认
                            </AdminBadge>
                          )}
                        </div>
                        {cat.slug && (
                          <div className="text-[11px] font-mono text-slate-400 dark:text-slate-500 mt-0.5 pl-4">
                            {cat.slug}
                          </div>
                        )}
                      </td>
                      <td className={`${TD} max-w-xs text-slate-500 dark:text-slate-400`}>
                        <p className="line-clamp-2">{cat.description || '—'}</p>
                      </td>
                      <td className={`${TD} whitespace-nowrap text-slate-500 dark:text-slate-400 font-mono text-[11px]`}>
                        <div>{cat.icon || '—'}</div>
                        <div className="text-slate-400">{cat.color || '—'}</div>
                      </td>
                      <td className={`${TD} tabular-nums font-medium text-slate-700 dark:text-slate-200`}>
                        {cat.thread_count}
                      </td>
                      <td className={`${TD} whitespace-nowrap`}>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                            cat.is_active
                              ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {cat.is_active ? '启用中' : '已停用'}
                        </span>
                      </td>
                      <td className={`${TD} whitespace-nowrap text-right`}>
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditCategory(cat)}
                            className="p-1.5 rounded-md text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-500/10 transition-colors"
                            title="编辑版块"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCategory(cat)}
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors"
                            title="删除版块"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 版块创建 / 编辑弹窗 (Portal-backed AdminModal) */}
      <AdminModal
        open={categoryModalOpen}
        onClose={() => setCategoryModalOpen(false)}
        title={editingCategory ? `编辑版块：${editingCategory.name}` : '新建论坛版块'}
        subtitle="配置版块名称、URL 标识、展示图标与颜色主题"
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setCategoryModalOpen(false)}
              className="h-8 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 font-medium transition-colors"
            >
              取消
            </button>
            <button
              type="submit"
              form="forum-category-form"
              disabled={savingCategory}
              className="h-8 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
            >
              {savingCategory ? '保存中…' : editingCategory ? '保存修改' : '创建版块'}
            </button>
          </>
        }
      >
        <form
          id="forum-category-form"
          onSubmit={(e) => void handleSaveCategory(e)}
          className="space-y-4 text-xs"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                版块名称 <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={50}
                value={categoryForm.name}
                onChange={(e) => setCategoryForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="如：AI 工程实战"
                className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                URL 标识 (slug)
              </label>
              <input
                type="text"
                maxLength={50}
                value={categoryForm.slug}
                onChange={(e) => setCategoryForm((f) => ({ ...f, slug: e.target.value }))}
                placeholder="留空自动生成"
                className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              版块简介
            </label>
            <textarea
              rows={2}
              maxLength={500}
              value={categoryForm.description}
              onChange={(e) => setCategoryForm((f) => ({ ...f, description: e.target.value }))}
              placeholder="简要说明该版块的讨论范围…"
              className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-500 resize-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                图标名称
              </label>
              <input
                type="text"
                maxLength={50}
                value={categoryForm.icon}
                onChange={(e) => setCategoryForm((f) => ({ ...f, icon: e.target.value }))}
                placeholder="如：Cpu / Code"
                className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-sky-500"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                色标
              </label>
              <div className="flex items-center gap-2">
                <span
                  className="w-5 h-5 rounded-md border border-slate-200 dark:border-slate-700 shrink-0"
                  style={{ backgroundColor: categoryForm.color || '#0ea5e9' }}
                />
                <input
                  type="text"
                  maxLength={30}
                  value={categoryForm.color}
                  onChange={(e) => setCategoryForm((f) => ({ ...f, color: e.target.value }))}
                  placeholder="#0ea5e9"
                  className="w-full h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-sky-500"
                />
              </div>
            </div>
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                排序权重
              </label>
              <input
                type="number"
                value={categoryForm.sort_order}
                onChange={(e) =>
                  setCategoryForm((f) => ({ ...f, sort_order: Number(e.target.value) || 0 }))
                }
                className="w-full h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 tabular-nums focus:outline-none focus:border-sky-500"
              />
            </div>
          </div>

          {/* 快捷色板 */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-slate-400 mr-1">快捷色板:</span>
            {COLOR_PRESETS.map((hex) => (
              <button
                key={hex}
                type="button"
                onClick={() => setCategoryForm((f) => ({ ...f, color: hex }))}
                className={`w-5 h-5 rounded-full border-2 transition-transform ${
                  categoryForm.color === hex
                    ? 'border-slate-900 dark:border-white scale-110'
                    : 'border-transparent'
                }`}
                style={{ backgroundColor: hex }}
                aria-label={`选择颜色 ${hex}`}
              />
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1">
            <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={categoryForm.is_default}
                onChange={(e) =>
                  setCategoryForm((f) => ({ ...f, is_default: e.target.checked }))
                }
                className="rounded border-slate-300 text-sky-500 focus:ring-sky-500"
              />
              设为发帖默认版块
            </label>

            {editingCategory && (
              <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={categoryForm.is_active}
                  onChange={(e) =>
                    setCategoryForm((f) => ({ ...f, is_active: e.target.checked }))
                  }
                  className="rounded border-slate-300 text-sky-500 focus:ring-sky-500"
                />
                启用该版块（前台可见）
              </label>
            )}
          </div>
        </form>
      </AdminModal>

      {confirmDialog}
    </div>
  );
};

export default ForumManager;
