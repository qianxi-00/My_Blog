/**
 * 评论管理页面 — Linear / Vercel 极简工程风格
 * 首次加载即展示被举报 / 待审核 / 已通过实时计数，支持关键词与目标类型筛选、多选批量治理及 Portal 回复弹窗
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Flag,
  MessageCircle,
  MessageSquareReply,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  adminReply,
  approveComment,
  batchComments,
  Comment,
  CommentAdminStats,
  CommentBatchAction,
  confirmReport,
  deleteComment,
  dismissReport,
  getApprovedComments,
  getCommentAdminStats,
  getPendingComments,
  getReportedComments,
  rejectComment,
  ReportedComment,
} from '../api/comments';
import { notifyAdminPendingUpdated } from '../api/adminOps';
import {
  AdminBadge,
  AdminBatchBar,
  AdminCard,
  AdminEmptyState,
  AdminModal,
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

type TabType = 'reported' | 'pending' | 'approved';
type TargetFilter = 'all' | 'article' | 'hotspot';

export type CommentAuditSignal = 'all' | 'deep' | 'brief' | 'code_math';

export interface CommentAuditClassification {
  deep: boolean;
  brief: boolean;
  codeMath: boolean;
  charLength: number;
  tags: string[];
}

export const COMMENT_AUDIT_SIGNALS: ReadonlyArray<{ id: CommentAuditSignal; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'deep', label: '🔥 高赞/长评深度讨论 (>=40字)' },
  { id: 'brief', label: '⚡ 简短互动 (<15字)' },
  { id: 'code_math', label: '💻 含代码/公式探讨' },
];

const CODE_BLOCK_OR_INLINE_RE = /```[\s\S]*?```|`[^`\n]+`/;
const LATEX_FORMULA_RE =
  /\$\$[\s\S]+?\$\$|\$(?!\d+(?:\.\d+)?(?:\s|$))[^$\n]+\$|\\(?:frac|sum|int|alpha|beta|gamma|theta|lambda|sigma|sqrt|mathbb|mathcal|text|begin|left|right|approx|le|ge|times|cdot|nabla|partial)\b|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)/;
const CODE_CONSTRUCT_RE =
  /\b(?:function|const|let|def|class|import|return|SELECT|FROM|WHERE)\s+\w+|=>|torch\.\w+|cuda\.\w+/;

export function hasCodeOrFormulaSignal(content: string): boolean {
  if (!content) return false;
  return (
    CODE_BLOCK_OR_INLINE_RE.test(content) ||
    LATEX_FORMULA_RE.test(content) ||
    CODE_CONSTRUCT_RE.test(content)
  );
}

export function classifyCommentAuditSignals(
  comment: Pick<Comment, 'content' | 'like_count'>,
): CommentAuditClassification {
  const trimmed = (comment.content || '').trim();
  const charLength = trimmed.length;
  const likes = Number(comment.like_count) || 0;
  const deep = charLength >= 40 || likes >= 5;
  const brief = charLength < 15;
  const codeMath = hasCodeOrFormulaSignal(trimmed);
  const tags: string[] = [];
  if (deep) tags.push('深度讨论');
  if (brief) tags.push('简短互动');
  if (codeMath) tags.push('代码/公式');
  return { deep, brief, codeMath, charLength, tags };
}

export function filterCommentsByAuditSignal<T extends Comment>(
  items: ReadonlyArray<T>,
  signal: CommentAuditSignal,
): T[] {
  if (signal === 'all') return [...items];
  return items.filter((comment) => {
    const info = classifyCommentAuditSignals(comment);
    if (signal === 'deep') return info.deep;
    if (signal === 'brief') return info.brief;
    if (signal === 'code_math') return info.codeMath;
    return true;
  });
}

export function buildCommentsAuditCsv(
  rows: ReadonlyArray<Comment>,
  context?: { tab?: TabType; reportCounts?: Record<number, number> },
): string {
  const headers = [
    'ID',
    '队列/状态',
    '目标类型',
    '目标标题',
    '目标链接',
    '评论者昵称',
    '邮箱',
    '字数',
    '点赞数',
    '审计信号',
    '举报次数',
    '是否管理员回复',
    '评论内容',
    '发布时间',
  ];
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const comment of rows) {
    const targetType = getTargetType(comment);
    const sig = classifyCommentAuditSignals(comment);
    const reportCount = context?.reportCounts?.[comment.id] ?? (comment.is_reported ? 1 : 0);
    const cells = [
      comment.id,
      context?.tab || comment.status,
      targetType === 'hotspot' ? '热点' : '文章',
      getTargetTitle(comment),
      getTargetUrl(comment) || '',
      comment.nickname,
      comment.email || '',
      sig.charLength,
      comment.like_count ?? 0,
      sig.tags.join(' | ') || '常规互动',
      reportCount,
      comment.is_admin_reply ? '是' : '否',
      comment.content,
      comment.created_at || '',
    ];
    lines.push(cells.map(sanitizeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildCommentsAuditJson(
  rows: ReadonlyArray<Comment>,
  meta?: {
    tab?: TabType;
    signal?: CommentAuditSignal;
    targetFilter?: TargetFilter;
    keyword?: string;
    exportedAt?: string;
    reportCounts?: Record<number, number>;
  },
): string {
  let deepCount = 0;
  let briefCount = 0;
  let codeMathCount = 0;
  let totalLikes = 0;
  let totalChars = 0;

  const items = rows.map((comment) => {
    const sig = classifyCommentAuditSignals(comment);
    if (sig.deep) deepCount += 1;
    if (sig.brief) briefCount += 1;
    if (sig.codeMath) codeMathCount += 1;
    totalLikes += Number(comment.like_count) || 0;
    totalChars += sig.charLength;
    return {
      id: comment.id,
      status: comment.status,
      target_type: getTargetType(comment),
      target_id: comment.target_id ?? comment.article_id ?? null,
      target_title: getTargetTitle(comment),
      target_url: getTargetUrl(comment),
      nickname: comment.nickname,
      email: comment.email || null,
      char_length: sig.charLength,
      like_count: comment.like_count ?? 0,
      audit_signals: sig.tags,
      report_count: meta?.reportCounts?.[comment.id] ?? (comment.is_reported ? 1 : 0),
      is_admin_reply: Boolean(comment.is_admin_reply),
      content: comment.content,
      created_at: comment.created_at,
    };
  });

  return JSON.stringify(
    {
      exported_at: meta?.exportedAt || new Date().toISOString(),
      tab: meta?.tab || 'all',
      audit_signal: meta?.signal || 'all',
      target_filter: meta?.targetFilter || 'all',
      keyword: (meta?.keyword || '').trim() || null,
      total: rows.length,
      summary: {
        deep_count: deepCount,
        brief_count: briefCount,
        code_math_count: codeMathCount,
        total_likes: totalLikes,
        avg_length: rows.length > 0 ? Math.round(totalChars / rows.length) : 0,
      },
      items,
    },
    null,
    2,
  );
}

function triggerCommentDownload(content: string, filename: string, mimeType: string) {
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

const PAGE_SIZE = 20;

const REPORT_REASON_MAP: Record<string, string> = {
  spam: '垃圾广告',
  abuse: '辱骂攻击',
  illegal: '违法信息',
  porn: '色情低俗',
  misleading: '虚假信息',
  other: '其他原因',
};

function getTargetType(comment: Comment): 'article' | 'hotspot' {
  return comment.target_type === 'hotspot' ? 'hotspot' : 'article';
}

function getTargetUrl(comment: Comment): string | null {
  const type = getTargetType(comment);
  const id = comment.target_id ?? comment.article_id;
  if (!id) return null;
  return type === 'hotspot' ? `/hotspots/${id}` : `/articles/${id}`;
}

function getTargetTitle(comment: Comment): string {
  return comment.target_title || comment.article_title || '未命名内容';
}

const CommentBody: React.FC<{
  comment: Comment;
  expanded: boolean;
  onToggle: () => void;
}> = ({ comment, expanded, onToggle }) => {
  const targetType = getTargetType(comment);
  const targetUrl = getTargetUrl(comment);
  const targetTitle = getTargetTitle(comment);

  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <AdminBadge tone={targetType === 'hotspot' ? 'sky' : 'indigo'} size="xs">
          {targetType === 'hotspot' ? '热点' : '文章'}
        </AdminBadge>
        {targetUrl ? (
          <Link
            to={targetUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 truncate max-w-md no-underline hover:no-underline"
          >
            <span className="truncate">{targetTitle}</span>
            <ExternalLink className="w-3 h-3 shrink-0 opacity-70" />
          </Link>
        ) : (
          <span className="text-slate-500 dark:text-slate-400 truncate max-w-md">
            {targetTitle}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
        <span className="font-semibold text-slate-800 dark:text-slate-100">
          {comment.nickname}
        </span>
        {comment.is_admin_reply && (
          <AdminBadge tone="indigo" size="xs">
            管理员
          </AdminBadge>
        )}
        {(comment.like_count ?? 0) > 0 && (
          <AdminBadge tone="amber" size="xs">
            👍 {comment.like_count}
          </AdminBadge>
        )}
        {hasCodeOrFormulaSignal(comment.content) && (
          <AdminBadge tone="sky" size="xs">
            代码/公式
          </AdminBadge>
        )}
        <span className="tabular-nums text-[11px] text-slate-400 dark:text-slate-500">
          · {new Date(comment.created_at).toLocaleString('zh-CN')}
          {comment.email ? ` · ${comment.email}` : ''}
        </span>
      </div>

      <p
        onClick={onToggle}
        title="点击展开或收起全文"
        className={`text-sm text-slate-700 dark:text-slate-200 whitespace-pre-wrap leading-relaxed cursor-pointer ${
          expanded ? '' : 'line-clamp-2'
        }`}
      >
        {comment.content}
      </p>

      {comment.parent_id && (
        <div className="text-[11px] text-slate-400 dark:text-slate-500 font-mono">
          ↳ 回复评论 #{comment.parent_id}
        </div>
      )}
    </div>
  );
};

const CommentManager: React.FC = () => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '评论管理 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [activeTab, setActiveTab] = useState<TabType>('reported');
  const [stats, setStats] = useState<CommentAdminStats | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [reportedComments, setReportedComments] = useState<ReportedComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters & Pagination
  const [searchTerm, setSearchTerm] = useState('');
  const [targetFilter, setTargetFilter] = useState<TargetFilter>('all');
  const [auditSignal, setAuditSignal] = useState<CommentAuditSignal>('all');
  const [page, setPage] = useState(1);

  // Expanded & Multi-select
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchLoading, setBatchLoading] = useState(false);

  // Reply Modal (Portal-backed AdminModal)
  const [replyingTo, setReplyingTo] = useState<Comment | null>(null);
  const [replyContent, setReplyContent] = useState('');
  const [submittingReply, setSubmittingReply] = useState(false);

  const fetchStats = useCallback(async () => {
    try {
      const data = await getCommentAdminStats();
      setStats(data);
    } catch (error) {
      console.error('获取评论统计失败:', error);
    }
  }, []);

  const fetchTabData = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        if (activeTab === 'reported') {
          const data = await getReportedComments();
          setReportedComments(Array.isArray(data) ? data : []);
          setComments([]);
        } else {
          const fetchFn = activeTab === 'pending' ? getPendingComments : getApprovedComments;
          const response = await fetchFn({ page: 1, page_size: 100 });
          const rows = Array.isArray(response) ? response : response.data || [];
          setComments(rows);
          setReportedComments([]);
        }
      } catch (error) {
        console.error('获取评论失败:', error);
        showToast(errorText(error, '获取评论失败'), 'error');
        setComments([]);
        setReportedComments([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeTab, showToast],
  );

  // Initial load: fetch real-time stats immediately so all 3 tabs have badge counts
  useEffect(() => {
    void fetchStats();
  }, [fetchStats]);

  useEffect(() => {
    void fetchTabData(false);
  }, [fetchTabData]);

  const refreshAll = useCallback(async () => {
    await Promise.all([fetchTabData(true), fetchStats()]);
  }, [fetchTabData, fetchStats]);

  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
    setPage(1);
    setSelectedIds([]);
  };

  useEffect(() => {
    setPage(1);
    setSelectedIds([]);
  }, [searchTerm, targetFilter, auditSignal]);

  const matchesBaseFilter = useCallback(
    (comment: Comment) => {
      if (targetFilter !== 'all' && getTargetType(comment) !== targetFilter) {
        return false;
      }
      const q = searchTerm.trim().toLowerCase();
      if (!q) return true;
      return (
        comment.nickname.toLowerCase().includes(q) ||
        comment.content.toLowerCase().includes(q) ||
        (comment.email || '').toLowerCase().includes(q) ||
        getTargetTitle(comment).toLowerCase().includes(q)
      );
    },
    [searchTerm, targetFilter],
  );

  const matchesAuditSignal = useCallback(
    (comment: Comment) => {
      if (auditSignal === 'all') return true;
      const sig = classifyCommentAuditSignals(comment);
      if (auditSignal === 'deep') return sig.deep;
      if (auditSignal === 'brief') return sig.brief;
      if (auditSignal === 'code_math') return sig.codeMath;
      return true;
    },
    [auditSignal],
  );

  const baseReported = useMemo(
    () => reportedComments.filter((item) => matchesBaseFilter(item.comment)),
    [reportedComments, matchesBaseFilter],
  );

  const baseComments = useMemo(
    () => comments.filter(matchesBaseFilter),
    [comments, matchesBaseFilter],
  );

  const signalCounts = useMemo(() => {
    const sourceList =
      activeTab === 'reported' ? baseReported.map((item) => item.comment) : baseComments;
    let deep = 0;
    let brief = 0;
    let codeMath = 0;
    for (const c of sourceList) {
      const sig = classifyCommentAuditSignals(c);
      if (sig.deep) deep += 1;
      if (sig.brief) brief += 1;
      if (sig.codeMath) codeMath += 1;
    }
    return {
      all: sourceList.length,
      deep,
      brief,
      code_math: codeMath,
    };
  }, [activeTab, baseReported, baseComments]);

  const filteredReported = useMemo(
    () => baseReported.filter((item) => matchesAuditSignal(item.comment)),
    [baseReported, matchesAuditSignal],
  );

  const filteredComments = useMemo(
    () => baseComments.filter(matchesAuditSignal),
    [baseComments, matchesAuditSignal],
  );

  const exportableComments = useMemo(
    () =>
      activeTab === 'reported'
        ? filteredReported.map((item) => item.comment)
        : filteredComments,
    [activeTab, filteredReported, filteredComments],
  );

  const reportCountMap = useMemo(() => {
    const map: Record<number, number> = {};
    for (const item of reportedComments) {
      map[item.comment.id] = item.reports.length;
    }
    return map;
  }, [reportedComments]);

  const currentTotal =
    activeTab === 'reported' ? filteredReported.length : filteredComments.length;

  const pagedReported = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredReported.slice(start, start + PAGE_SIZE);
  }, [filteredReported, page]);

  const pagedComments = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredComments.slice(start, start + PAGE_SIZE);
  }, [filteredComments, page]);

  const visibleIds = useMemo(
    () =>
      activeTab === 'reported'
        ? pagedReported.map((r) => r.comment.id)
        : pagedComments.map((c) => c.id),
    [activeTab, pagedReported, pagedComments],
  );

  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visSet = new Set(visibleIds);
      setSelectedIds((prev) => prev.filter((id) => !visSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Single actions
  const handleApprove = async (id: number) => {
    try {
      await approveComment(id);
      showToast('评论已审核通过', 'success');
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '审核通过失败'), 'error');
    }
  };

  const handleReject = async (id: number) => {
    try {
      await rejectComment(id);
      showToast('评论已拒绝', 'success');
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '拒绝评论失败'), 'error');
    }
  };

  const handleDelete = async (id: number) => {
    const ok = await confirm({
      title: '删除评论',
      message: '确认删除这条评论吗？删除后不可恢复。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await deleteComment(id);
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      showToast('评论已删除', 'success');
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '删除失败'), 'error');
    }
  };

  const handleDismissReport = async (id: number) => {
    try {
      await dismissReport(id);
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      showToast('已驳回举报并保留该评论', 'success');
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '驳回举报失败'), 'error');
    }
  };

  const handleConfirmReport = async (id: number) => {
    const ok = await confirm({
      title: '确认举报并删除评论',
      message: '确认举报将永久删除该评论，删除后不可恢复。',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;
    try {
      await confirmReport(id);
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      showToast('已确认举报并删除评论', 'success');
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '确认举报失败'), 'error');
    }
  };

  // Batch actions
  const handleBatchAction = async (action: CommentBatchAction) => {
    if (selectedIds.length === 0) return;

    if (action === 'delete') {
      const ok = await confirm({
        title: `批量删除 ${selectedIds.length} 条评论`,
        message: `确认永久删除选中的 ${selectedIds.length} 条评论吗？删除后不可恢复。`,
        confirmText: '确认删除',
        danger: true,
      });
      if (!ok) return;
    }

    setBatchLoading(true);
    try {
      const res = await batchComments(selectedIds, action);
      showToast(res.message || `已批量处理 ${res.affected} 条评论`, 'success');
      setSelectedIds([]);
      notifyAdminPendingUpdated();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '批量操作失败'), 'error');
    } finally {
      setBatchLoading(false);
    }
  };

  // Reply modal handlers
  const openReplyModal = (comment: Comment) => {
    setReplyingTo(comment);
    setReplyContent('');
  };

  const closeReplyModal = () => {
    setReplyingTo(null);
    setReplyContent('');
  };

  const handleSubmitReply = async () => {
    if (!replyingTo || !replyContent.trim()) return;
    setSubmittingReply(true);
    try {
      await adminReply(replyingTo.id, { content: replyContent.trim() });
      showToast('管理员回复已发布', 'success');
      closeReplyModal();
      await refreshAll();
    } catch (error) {
      showToast(errorText(error, '回复失败'), 'error');
    } finally {
      setSubmittingReply(false);
    }
  };

  const handleExportAudit = (format: 'csv' | 'json') => {
    if (exportableComments.length === 0) {
      showToast('当前筛选视图下没有可导出的评论记录', 'info');
      return;
    }
    const dateStamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      triggerCommentDownload(
        buildCommentsAuditCsv(exportableComments, {
          tab: activeTab,
          reportCounts: reportCountMap,
        }),
        `comment-audit-${activeTab}-${dateStamp}.csv`,
        'text/csv;charset=utf-8;',
      );
      showToast(`已导出 ${exportableComments.length} 条评论审计台账 (.csv)`, 'success');
    } else {
      triggerCommentDownload(
        buildCommentsAuditJson(exportableComments, {
          tab: activeTab,
          signal: auditSignal,
          targetFilter,
          keyword: searchTerm,
          reportCounts: reportCountMap,
        }),
        `comment-audit-${activeTab}-${dateStamp}.json`,
        'application/json;charset=utf-8;',
      );
      showToast(`已导出 ${exportableComments.length} 条评论审计台账 (.json)`, 'success');
    }
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <AdminPageHeader
        title="评论审核与治理"
        subtitle="集中处理文章与热点评论的举报核查、待审队列、批量清理及管理员回复"
        badge={
          stats ? (
            <AdminBadge tone="slate">
              共 {stats.total.toLocaleString()} 条
            </AdminBadge>
          ) : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportAudit('csv')}
              disabled={exportableComments.length === 0 || loading}
              title="导出评论审计台账 (.csv)"
              data-testid="comment-export-csv-btn"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出审计 CSV
            </button>
            <button
              type="button"
              onClick={() => handleExportAudit('json')}
              disabled={exportableComments.length === 0 || loading}
              title="导出评论审计台账 (.json)"
              data-testid="comment-export-json-btn"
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
          </div>
        }
      />

      {/* 4 KPI Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <AdminStatCard
          label="被举报评论"
          value={(stats?.reported ?? reportedComments.length).toLocaleString()}
          subtext="优先核查社区举报"
          icon={<Flag className="w-4 h-4" />}
          tone="rose"
          active={activeTab === 'reported'}
          onClick={() => handleTabChange('reported')}
        />
        <AdminStatCard
          label="待审核队列"
          value={(stats?.pending ?? 0).toLocaleString()}
          subtext="需人工放行或拒绝"
          icon={<Clock className="w-4 h-4" />}
          tone="amber"
          active={activeTab === 'pending'}
          onClick={() => handleTabChange('pending')}
        />
        <AdminStatCard
          label="已通过评论"
          value={(stats?.approved ?? 0).toLocaleString()}
          subtext="前台公开展示"
          icon={<CheckCircle2 className="w-4 h-4" />}
          tone="emerald"
          active={activeTab === 'approved'}
          onClick={() => handleTabChange('approved')}
        />
        <AdminStatCard
          label="全站评论总数"
          value={(stats?.total ?? 0).toLocaleString()}
          subtext="覆盖文章与热点评论"
          icon={<MessageCircle className="w-4 h-4" />}
          tone="sky"
        />
      </div>

      {/* Tabs + Search + Target Filter Toolbar */}
      <AdminToolbar
        search={
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="搜索昵称、评论内容或文章/热点标题…"
              className="w-full h-9 pl-8 pr-8 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/85 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
            />
            {searchTerm && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setSearchTerm('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        }
        filters={
          <AdminTabs
            activeId={activeTab}
            onChange={(id) => handleTabChange(id as TabType)}
            items={[
              {
                id: 'reported',
                label: '被举报',
                count: stats?.reported ?? reportedComments.length,
                icon: <Flag className="w-3.5 h-3.5" />,
              },
              {
                id: 'pending',
                label: '待审核',
                count: stats?.pending ?? 0,
                icon: <Clock className="w-3.5 h-3.5" />,
              },
              {
                id: 'approved',
                label: '已通过',
                count: stats?.approved ?? 0,
                icon: <CheckCircle2 className="w-3.5 h-3.5" />,
              },
            ]}
          />
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={targetFilter}
              onChange={(e) => setTargetFilter(e.target.value as TargetFilter)}
              aria-label="按目标类型筛选"
              className="h-9 px-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/85 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
            >
              <option value="all">全部目标类型</option>
              <option value="article">仅文章评论</option>
              <option value="hotspot">仅热点评论</option>
            </select>
          </div>
        }
      >
        {/* Multi-dimensional Comment Audit Signal Quick-Filters */}
        <div
          data-testid="comment-audit-signal-bar"
          className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            {COMMENT_AUDIT_SIGNALS.map((sig) => {
              const active = auditSignal === sig.id;
              const count = signalCounts[sig.id];
              return (
                <button
                  key={sig.id}
                  type="button"
                  data-testid={`comment-signal-${sig.id}`}
                  onClick={() => setAuditSignal(sig.id)}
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
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            <span>深度 {signalCounts.deep}</span>
            <span>·</span>
            <span>代码/公式 {signalCounts.code_math}</span>
          </div>
        </div>
      </AdminToolbar>

      {/* Comments List Card */}
      <AdminCard padding="none" className="overflow-hidden">
        {!loading && currentTotal > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={allVisibleSelected}
                onChange={toggleSelectAllVisible}
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
              />
              <span>全选当前页（{visibleIds.length} 条）</span>
            </label>
            <span className="tabular-nums">共命中 {currentTotal} 条记录</span>
          </div>
        )}

        {loading ? (
          <div className="p-5 space-y-3" aria-busy="true">
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} className="h-20 rounded-lg" />
            ))}
          </div>
        ) : activeTab === 'reported' ? (
          filteredReported.length === 0 ? (
            <AdminEmptyState
              icon={<ShieldCheck className="w-5 h-5 text-emerald-500" />}
              title="没有被举报的评论"
              description={
                searchTerm || targetFilter !== 'all' || auditSignal !== 'all'
                  ? '当前筛选条件下没有匹配的被举报评论'
                  : '社区氛围良好，举报队列已清空'
              }
            />
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {pagedReported.map((item) => {
                const checked = selectedIds.includes(item.comment.id);
                return (
                  <div
                    key={item.comment.id}
                    className={`px-4 py-3.5 transition-colors ${
                      checked
                        ? 'bg-sky-50/50 dark:bg-sky-500/5'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSelectOne(item.comment.id)}
                        aria-label={`选择评论 #${item.comment.id}`}
                        className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500 shrink-0"
                      />
                      <img
                        src={
                          item.comment.avatar_url ||
                          item.comment.avatar ||
                          `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(item.comment.nickname)}`
                        }
                        alt={item.comment.nickname}
                        className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shrink-0 mt-0.5"
                      />
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="rounded-lg bg-rose-50/70 dark:bg-rose-500/10 border border-rose-200/70 dark:border-rose-500/25 px-3 py-2 space-y-1">
                          <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                            <Flag className="w-3 h-3" />
                            收到 {item.reports.length} 次举报
                          </div>
                          {item.reports.map((report, idx) => (
                            <div
                              key={report.id || idx}
                              className="flex items-center gap-1.5 flex-wrap text-xs"
                            >
                              <AdminBadge tone="rose" size="xs">
                                {REPORT_REASON_MAP[report.reason] || report.reason}
                              </AdminBadge>
                              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                {new Date(report.created_at).toLocaleString('zh-CN')}
                              </span>
                              {report.description && (
                                <span className="text-slate-600 dark:text-slate-300">
                                  · {report.description}
                                </span>
                              )}
                            </div>
                          ))}
                        </div>

                        <CommentBody
                          comment={item.comment}
                          expanded={expandedIds.has(item.comment.id)}
                          onToggle={() => toggleExpand(item.comment.id)}
                        />
                      </div>

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDismissReport(item.comment.id)}
                          className="h-7 px-2.5 rounded-md bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 transition-colors"
                        >
                          驳回举报
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleConfirmReport(item.comment.id)}
                          className="h-7 px-2.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium transition-colors"
                        >
                          删除评论
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : filteredComments.length === 0 ? (
          <AdminEmptyState
            icon={
              activeTab === 'pending' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-500" />
              ) : (
                <MessageCircle className="w-5 h-5" />
              )
            }
            title={activeTab === 'pending' ? '待审队列已清空' : '暂无符合条件的已通过评论'}
            description={
              searchTerm || targetFilter !== 'all' || auditSignal !== 'all'
                ? '请尝试调整关键词、审计信号或切换目标类型筛选'
                : activeTab === 'pending'
                  ? '新的待审评论会实时出现在这里'
                  : '文章与热点下的已审核评论会在此统一展示'
            }
          />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {pagedComments.map((comment) => {
              const checked = selectedIds.includes(comment.id);
              return (
                <div
                  key={comment.id}
                  className={`px-4 py-3.5 transition-colors ${
                    checked
                      ? 'bg-sky-50/50 dark:bg-sky-500/5'
                      : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleSelectOne(comment.id)}
                      aria-label={`选择评论 #${comment.id}`}
                      className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500 shrink-0"
                    />
                    <img
                      src={
                        comment.avatar_url ||
                        comment.avatar ||
                        `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(comment.nickname)}`
                      }
                      alt={comment.nickname}
                      className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 shrink-0 mt-0.5"
                    />
                    <div className="flex-1 min-w-0">
                      <CommentBody
                        comment={comment}
                        expanded={expandedIds.has(comment.id)}
                        onToggle={() => toggleExpand(comment.id)}
                      />
                    </div>

                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 shrink-0">
                      {activeTab === 'approved' && !comment.is_admin_reply && (
                        <button
                          type="button"
                          onClick={() => openReplyModal(comment)}
                          className="inline-flex items-center justify-center gap-1 h-7 px-2.5 rounded-md bg-sky-50 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/25 text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-500/20 transition-colors"
                        >
                          <MessageSquareReply className="w-3.5 h-3.5" />
                          回复
                        </button>
                      )}
                      {activeTab === 'pending' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleApprove(comment.id)}
                            className="h-7 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium transition-colors"
                          >
                            通过
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleReject(comment.id)}
                            className="h-7 px-2.5 rounded-md bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 transition-colors"
                          >
                            拒绝
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleDelete(comment.id)}
                        className="inline-flex items-center justify-center gap-1 h-7 px-2.5 rounded-md border border-slate-200/85 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-200 dark:hover:border-rose-500/30 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <AdminPagination
          page={page}
          pageSize={PAGE_SIZE}
          total={currentTotal}
          onPageChange={setPage}
        />
      </AdminCard>

      {/* Portal Floating Batch Action Bar */}
      <AdminBatchBar
        selectedCount={selectedIds.length}
        onClear={() => setSelectedIds([])}
        label="条评论已选"
      >
        {activeTab !== 'approved' && (
          <button
            type="button"
            disabled={batchLoading}
            onClick={() => void handleBatchAction('approve')}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-medium disabled:opacity-50 transition-colors"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            批量通过
          </button>
        )}
        {activeTab === 'reported' && (
          <button
            type="button"
            disabled={batchLoading}
            onClick={() => void handleBatchAction('dismiss_reports')}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-white text-xs font-medium disabled:opacity-50 transition-colors"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            批量驳回举报
          </button>
        )}
        <button
          type="button"
          disabled={batchLoading}
          onClick={() => void handleBatchAction('delete')}
          className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium disabled:opacity-50 transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          批量删除
        </button>
      </AdminBatchBar>

      {/* Portal-backed Reply Modal */}
      <AdminModal
        open={Boolean(replyingTo)}
        onClose={closeReplyModal}
        title="管理员回复评论"
        subtitle={
          replyingTo
            ? `回复 ${replyingTo.nickname} 在「${getTargetTitle(replyingTo)}」下的评论`
            : undefined
        }
        size="md"
        footer={
          <>
            <button
              type="button"
              onClick={closeReplyModal}
              className="h-8 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => void handleSubmitReply()}
              disabled={!replyContent.trim() || submittingReply}
              className="h-8 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-45 transition-colors"
            >
              {submittingReply ? '提交中…' : '发送回复'}
            </button>
          </>
        }
      >
        {replyingTo && (
          <div className="space-y-4">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-2">
              <div className="flex items-center gap-2">
                <img
                  src={
                    replyingTo.avatar_url ||
                    replyingTo.avatar ||
                    `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(replyingTo.nickname)}`
                  }
                  alt={replyingTo.nickname}
                  className="w-6 h-6 rounded-full"
                />
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                  {replyingTo.nickname}
                </span>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {new Date(replyingTo.created_at).toLocaleString('zh-CN')}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-4 whitespace-pre-wrap">
                {replyingTo.content}
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="admin-reply-textarea"
                className="block text-xs font-medium text-slate-700 dark:text-slate-200"
              >
                回复内容 <span className="text-rose-500">*</span>
              </label>
              <textarea
                id="admin-reply-textarea"
                value={replyContent}
                onChange={(e) => setReplyContent(e.target.value)}
                placeholder="输入管理员回复内容…"
                rows={4}
                autoFocus
                className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/15 resize-none"
              />
            </div>
          </div>
        )}
      </AdminModal>

      {confirmDialog}
    </div>
  );
};

export default CommentManager;
