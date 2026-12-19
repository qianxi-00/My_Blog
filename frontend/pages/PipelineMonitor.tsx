import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Database,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { TH, TD } from '../constants';
import {
  batchRequeuePipelineJobs,
  batchRequeueReworkJobs,
  batchReworkHotspots,
  extractApiError,
  getHotspotQualityAudit,
  getPipelineOverview,
  PipelineJobItem,
  PipelineOverview,
  QualityAuditFilter,
  QualityAuditItem,
  QualityAuditSummary,
  requeuePipelineJob,
  requeueReworkJob,
  ReworkJobItem,
  ReworkMode,
  reworkPipelineJob,
} from '../api/adminOps';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../components/Toast';
import {
  AdminBadge,
  AdminEmptyState,
  AdminPageHeader,
  AdminPagination,
  AdminStatCard,
  AdminTabs,
} from '../components/admin/AdminPrimitives';
import { Skeleton } from '../components/Skeleton';
import QualityRadarPanel from './admin/QualityRadarPanel';

type StatusFilter = 'all' | 'running' | 'polishing' | 'pending' | 'done' | 'failed';
type ReworkStatusFilter = 'all' | 'pending' | 'running' | 'done' | 'failed';
type MonitorTab = 'jobs' | 'rework' | 'radar' | 'audit';

interface ReworkModalTarget {
  kind: 'pipeline_job' | 'rework_job' | 'batch_pipeline' | 'batch_rework';
  id?: number;
  ids?: number[];
  title: string;
  defaultMode: ReworkMode;
  defaultInstruction?: string;
}

function formatSlotTime(raw?: string | null): string {
  if (!raw) return '—';
  // scheduled_at 存储为 CST 字符串（可能带 T 或空格）
  const normalized = raw.replace('T', ' ').replace(/\.\d+$/, '');
  return normalized.length >= 16 ? normalized.slice(5, 16) : normalized;
}

function formatUtcTimestamp(raw?: string | null): string {
  if (!raw) return '—';
  const normalized = raw.includes('T') || raw.endsWith('Z') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function renderStatusBadge(status: string) {
  switch (status) {
    case 'done':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25">
          <CheckCircle2 className="w-3 h-3" />
          已完成
        </span>
      );
    case 'running':
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/25">
          <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse motion-reduce:animate-none" />
          生成中
        </span>
      );
    case 'polishing':
      return (
        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/25">
          <Sparkles className="w-3 h-3" />
          待精修
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-500/25">
          <XCircle className="w-3 h-3" />
          失败
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
          <Clock className="w-3 h-3" />
          待执行
        </span>
      );
  }
}

function renderReworkModeBadge(mode: string) {
  switch (mode) {
    case 'admin_full_rework':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-500/30">
          彻底回炉
        </span>
      );
    case 'admin_polish':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30">
          人工精修
        </span>
      );
    case 'auto_polish_draft':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25">
          草稿升级
        </span>
      );
    case 'legacy_auto_polish':
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
          旧文自动翻新
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
          {mode}
        </span>
      );
  }
}

const PipelineMonitor: React.FC = () => {
  const { theme } = useTheme();
  const { showToast } = useToast();

  const [data, setData] = useState<PipelineOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [activeTab, setActiveTab] = useState<MonitorTab>('jobs');
  const [jobScope, setJobScope] = useState<'today' | 'recent'>('today');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [jobSearch, setJobSearch] = useState('');
  const [expandedErrorIds, setExpandedErrorIds] = useState<Record<number, boolean>>({});
  const [requeueingId, setRequeueingId] = useState<number | null>(null);
  const [batchRequeueing, setBatchRequeueing] = useState(false);
  const [selectedJobIds, setSelectedJobIds] = useState<number[]>([]);

  // Rework tab state
  const [reworkFilter, setReworkFilter] = useState<ReworkStatusFilter>('all');
  const [reworkSearch, setReworkSearch] = useState('');
  const [expandedReworkErrorIds, setExpandedReworkErrorIds] = useState<Record<number, boolean>>({});
  const [requeueingReworkId, setRequeueingReworkId] = useState<number | null>(null);
  const [batchReworkRetrying, setBatchReworkRetrying] = useState(false);
  const [selectedReworkIds, setSelectedReworkIds] = useState<number[]>([]);

  // Unified rework modal state
  const [reworkModal, setReworkModal] = useState<ReworkModalTarget | null>(null);
  const [modalMode, setModalMode] = useState<ReworkMode>('admin_polish');
  const [modalInstruction, setModalInstruction] = useState('');
  const [modalSubmitting, setModalSubmitting] = useState(false);

  // Quality audit tab state
  const [auditFilter, setAuditFilter] = useState<QualityAuditFilter>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditItems, setAuditItems] = useState<QualityAuditItem[]>([]);
  const [auditSummary, setAuditSummary] = useState<QualityAuditSummary | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [selectedAuditIds, setSelectedAuditIds] = useState<number[]>([]);
  const [batchReworkMode, setBatchReworkMode] = useState<ReworkMode>('admin_polish');
  const [batchReworking, setBatchReworking] = useState(false);

  const fetchOverview = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const res = await getPipelineOverview();
        setData(res);
        setLastUpdated(new Date());
      } catch (err) {
        if (!silent) {
          showToast(extractApiError(err, '获取流水线状态失败'), 'error');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [showToast]
  );

  const fetchQualityAudit = useCallback(
    async (nextPage = auditPage, nextFilter = auditFilter, nextSearch = auditSearch) => {
      setAuditLoading(true);
      try {
        const res = await getHotspotQualityAudit({
          page: nextPage,
          page_size: 20,
          filter_type: nextFilter,
          search: nextSearch.trim() || undefined,
        });
        setAuditItems(res.data || []);
        setAuditTotal(res.total || 0);
        setAuditSummary(res.summary || null);
      } catch (err) {
        showToast(extractApiError(err, '加载历史质量体检失败'), 'error');
      } finally {
        setAuditLoading(false);
      }
    },
    [auditFilter, auditPage, auditSearch, showToast]
  );

  useEffect(() => {
    void fetchOverview(false);
  }, [fetchOverview]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void fetchOverview(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, fetchOverview]);

  useEffect(() => {
    if (activeTab === 'audit') {
      void fetchQualityAudit(auditPage, auditFilter, auditSearch);
    }
  }, [activeTab, auditPage, auditFilter, fetchQualityAudit]);

  const handleRequeue = async (job: PipelineJobItem) => {
    setRequeueingId(job.id);
    try {
      await requeuePipelineJob(job.id);
      showToast(`任务 #${job.id} 已重新加入待执行队列`, 'success');
      await fetchOverview(true);
    } catch (err) {
      showToast(extractApiError(err, '重入队列失败'), 'error');
    } finally {
      setRequeueingId(null);
    }
  };

  const handleBatchRequeueRecent = async (jobIds?: number[]) => {
    setBatchRequeueing(true);
    try {
      const res = await batchRequeuePipelineJobs(jobIds && jobIds.length > 0 ? { job_ids: jobIds } : {});
      showToast(res.message || `已批量重入 ${res.requeued_count} 条近期失败任务`, 'success');
      if (jobIds && jobIds.length > 0) {
        setSelectedJobIds([]);
      }
      await fetchOverview(true);
    } catch (err) {
      showToast(extractApiError(err, '批量重入失败任务出错'), 'error');
    } finally {
      setBatchRequeueing(false);
    }
  };

  const handleQuickRetryRework = async (job: ReworkJobItem) => {
    setRequeueingReworkId(job.id);
    try {
      const res = await requeueReworkJob(job.id);
      showToast(res.message || `精修任务 #${job.id} 已重置并重新入队`, 'success');
      await fetchOverview(true);
    } catch (err) {
      showToast(extractApiError(err, '重试精修任务失败'), 'error');
    } finally {
      setRequeueingReworkId(null);
    }
  };

  const handleRetryAllFailedReworks = async () => {
    setBatchReworkRetrying(true);
    try {
      const res = await batchRequeueReworkJobs({ only_failed: true });
      showToast(res.message || `已重入 ${res.requeued_count} 条失败精修任务`, 'success');
      await fetchOverview(true);
    } catch (err) {
      showToast(extractApiError(err, '批量重试失败精修出错'), 'error');
    } finally {
      setBatchReworkRetrying(false);
    }
  };

  const openReworkModal = (target: ReworkModalTarget) => {
    setReworkModal(target);
    setModalMode(target.defaultMode);
    setModalInstruction(target.defaultInstruction || '');
  };

  const handleSubmitReworkModal = async () => {
    if (!reworkModal) return;
    setModalSubmitting(true);
    const trimmedInstruction = modalInstruction.trim() || undefined;
    try {
      if (reworkModal.kind === 'pipeline_job' && reworkModal.id) {
        const res = await reworkPipelineJob(reworkModal.id, {
          mode: modalMode,
          instruction: trimmedInstruction,
        });
        showToast(res.message || '已送入精修/回炉队列', 'success');
      } else if (reworkModal.kind === 'rework_job' && reworkModal.id) {
        const res = await requeueReworkJob(reworkModal.id, {
          mode: modalMode,
          instruction: trimmedInstruction,
        });
        showToast(res.message || '已重新加入精修/回炉队列', 'success');
      } else if (reworkModal.kind === 'batch_pipeline' && reworkModal.ids && reworkModal.ids.length > 0) {
        let okCount = 0;
        let skipCount = 0;
        for (const jid of reworkModal.ids) {
          try {
            const res = await reworkPipelineJob(jid, {
              mode: modalMode,
              instruction: trimmedInstruction,
            });
            if (res.deduped) skipCount += 1;
            else okCount += 1;
          } catch {
            skipCount += 1;
          }
        }
        showToast(
          `批量入炉完成：成功 ${okCount} 篇${skipCount > 0 ? `，跳过 ${skipCount} 篇` : ''}`,
          okCount > 0 ? 'success' : 'info'
        );
        setSelectedJobIds([]);
      } else if (reworkModal.kind === 'batch_rework' && reworkModal.ids && reworkModal.ids.length > 0) {
        const res = await batchRequeueReworkJobs({
          rework_ids: reworkModal.ids,
          mode: modalMode,
          instruction: trimmedInstruction,
        });
        showToast(res.message || '已批量入炉精修', 'success');
        setSelectedReworkIds([]);
      }
      setReworkModal(null);
      await fetchOverview(true);
    } catch (err) {
      showToast(extractApiError(err, '提交返稿回炉精修失败'), 'error');
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleToggleAuditRow = (id: number) => {
    setSelectedAuditIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const allAuditSelected =
    auditItems.length > 0 && auditItems.every((item) => selectedAuditIds.includes(item.id));

  const handleToggleAllAudit = () => {
    if (allAuditSelected) {
      const pageSet = new Set(auditItems.map((i) => i.id));
      setSelectedAuditIds((prev) => prev.filter((id) => !pageSet.has(id)));
    } else {
      setSelectedAuditIds((prev) =>
        Array.from(new Set([...prev, ...auditItems.map((item) => item.id)]))
      );
    }
  };

  const handleBatchReworkAudit = async () => {
    if (selectedAuditIds.length === 0) {
      showToast('请先勾选需要入炉精修的旧文', 'error');
      return;
    }
    setBatchReworking(true);
    try {
      const res = await batchReworkHotspots({
        hotspot_ids: selectedAuditIds,
        mode: batchReworkMode,
      });
      showToast(
        res.message || `已入队 ${res.created_count} 篇，跳过 ${res.skipped_count} 篇`,
        'success'
      );
      setSelectedAuditIds([]);
      await Promise.all([
        fetchOverview(true),
        fetchQualityAudit(auditPage, auditFilter, auditSearch),
      ]);
    } catch (err) {
      showToast(extractApiError(err, '批量入炉精修失败'), 'error');
    } finally {
      setBatchReworking(false);
    }
  };

  const toggleErrorExpand = (jobId: number) => {
    setExpandedErrorIds((prev) => ({ ...prev, [jobId]: !prev[jobId] }));
  };

  const toggleReworkErrorExpand = (reworkId: number) => {
    setExpandedReworkErrorIds((prev) => ({ ...prev, [reworkId]: !prev[reworkId] }));
  };

  const isDark = theme === 'dark';
  const chartColors = useMemo(
    () => ({
      grid: isDark ? '#1e293b' : '#e2e8f0',
      tick: '#64748b',
      tooltipBg: isDark ? '#0f172a' : '#ffffff',
      tooltipBorder: isDark ? '#1e293b' : '#e2e8f0',
      tooltipText: isDark ? '#e2e8f0' : '#0f172a',
    }),
    [isDark]
  );

  const todayJobsList = data?.today_jobs || [];
  const allRecentJobsList = data?.recent_jobs || [];
  const recentJobs = useMemo(
    () => (jobScope === 'today' && todayJobsList.length > 0 ? todayJobsList : allRecentJobsList),
    [jobScope, todayJobsList, allRecentJobsList]
  );
  const recentReworkJobs: ReworkJobItem[] = data?.recent_rework_jobs || [];
  const curriculum = data?.curriculum_progress;
  const phase1Completed = Boolean(data?.phase1_completed ?? curriculum?.phase1_completed);
  const reworkCounts = data?.rework_counts || {
    pending: 0,
    running: 0,
    done: 0,
    failed: 0,
    legacy_auto_today: 0,
    legacy_auto_cap: 10,
  };
  const reworkTotalCount =
    reworkCounts.pending + reworkCounts.running + reworkCounts.done + reworkCounts.failed;

  const filterCounts = useMemo(() => {
    const counts = { all: recentJobs.length, running: 0, polishing: 0, pending: 0, done: 0, failed: 0 };
    for (const j of recentJobs) {
      if (j.status === 'running') counts.running += 1;
      else if (j.status === 'polishing') counts.polishing += 1;
      else if (j.status === 'pending') counts.pending += 1;
      else if (j.status === 'done') counts.done += 1;
      else if (j.status === 'failed') counts.failed += 1;
    }
    return counts;
  }, [recentJobs]);

  const filteredJobs = useMemo(() => {
    const q = jobSearch.trim().toLowerCase();
    return recentJobs.filter((job) => {
      if (statusFilter !== 'all' && job.status !== statusFilter) return false;
      if (!q) return true;
      return (
        String(job.id).includes(q) ||
        String(job.topic_id).includes(q) ||
        (job.title || '').toLowerCase().includes(q) ||
        (job.error || '').toLowerCase().includes(q)
      );
    });
  }, [recentJobs, statusFilter, jobSearch]);

  const reworkFilterCounts = useMemo(() => {
    const counts = {
      all: reworkTotalCount || recentReworkJobs.length,
      pending: reworkCounts.pending,
      running: reworkCounts.running,
      done: reworkCounts.done,
      failed: reworkCounts.failed,
    };
    return counts;
  }, [reworkCounts, reworkTotalCount, recentReworkJobs.length]);

  const filteredReworkJobs = useMemo(() => {
    const q = reworkSearch.trim().toLowerCase();
    return recentReworkJobs.filter((job) => {
      if (reworkFilter !== 'all' && job.status !== reworkFilter) return false;
      if (!q) return true;
      return (
        String(job.id).includes(q) ||
        String(job.hotspot_id || '').includes(q) ||
        String(job.topic_id || '').includes(q) ||
        (job.title || '').toLowerCase().includes(q) ||
        (job.instruction || '').toLowerCase().includes(q) ||
        (job.error || '').toLowerCase().includes(q)
      );
    });
  }, [recentReworkJobs, reworkFilter, reworkSearch]);

  const selectableJobs = useMemo(
    () => filteredJobs.filter((j) => j.status === 'done' || j.status === 'failed'),
    [filteredJobs]
  );
  const allFilteredJobsSelected =
    selectableJobs.length > 0 && selectableJobs.every((j) => selectedJobIds.includes(j.id));
  const selectedFailedJobIds = useMemo(
    () => recentJobs.filter((j) => selectedJobIds.includes(j.id) && j.status === 'failed').map((j) => j.id),
    [recentJobs, selectedJobIds]
  );
  const selectedReworkableJobIds = useMemo(
    () =>
      recentJobs
        .filter((j) => selectedJobIds.includes(j.id) && (j.status === 'done' || j.status === 'failed'))
        .map((j) => j.id),
    [recentJobs, selectedJobIds]
  );

  const selectableReworks = useMemo(
    () => filteredReworkJobs.filter((j) => j.status === 'failed' || (j.status === 'done' && Boolean(j.hotspot_id))),
    [filteredReworkJobs]
  );
  const allFilteredReworksSelected =
    selectableReworks.length > 0 && selectableReworks.every((j) => selectedReworkIds.includes(j.id));

  const dailyChartData = useMemo(
    () =>
      (data?.daily_7d || []).map((d) => ({
        date: d.date.slice(5),
        fullDate: d.date,
        done: d.done || 0,
        failed: d.failed || 0,
      })),
    [data]
  );

  const dailyQuota = data?.daily_quota || 50;
  const scheduleWindow = data?.schedule_window || '00:30–23:30 CST';
  const todayCounts = data?.today_counts || { pending: 0, running: 0, polishing: 0, done: 0, failed: 0, total: 0 };
  const allCounts = data?.all_job_counts || { pending: 0, running: 0, polishing: 0, done: 0, failed: 0 };
  const bank = data?.bank_counts || { pending: 0, used: 0, skipped: 0, total: 0 };

  const donePct = Math.min(100, dailyQuota > 0 ? Math.round((todayCounts.done / dailyQuota) * 100) : 0);
  const runningPct = Math.min(
    100 - donePct,
    dailyQuota > 0 ? Math.round((todayCounts.running / dailyQuota) * 100) : 0
  );
  const failedPct = Math.min(
    100 - donePct - runningPct,
    dailyQuota > 0 ? Math.round((todayCounts.failed / dailyQuota) * 100) : 0
  );

  const bankTotalSafe = Math.max(1, bank.total || bank.pending + bank.used + bank.skipped);
  const bankPendingPct = Math.round((bank.pending / bankTotalSafe) * 100);
  const bankUsedPct = Math.round((bank.used / bankTotalSafe) * 100);
  const runwayDays = dailyQuota > 0 ? Math.floor(bank.pending / dailyQuota) : 0;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <AdminPageHeader
        title="高产热点流水线监控"
        subtitle="全天 24h 排期监控、一期教学专栏进度、精修/旧文翻新队列与历史低质文章体检工作台"
        badge={
          <div className="flex flex-wrap items-center gap-1.5">
            <AdminBadge tone="sky" size="xs">
              CST {data?.today_cst || '—'}
            </AdminBadge>
            <AdminBadge tone="slate" size="xs">
              {scheduleWindow} · {dailyQuota} 篇/日
            </AdminBadge>
          </div>
        }
        actions={
          <>
            {lastUpdated && (
              <span className="hidden md:inline text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                更新于 {lastUpdated.toLocaleTimeString('zh-CN')}
              </span>
            )}
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`inline-flex items-center gap-2 h-9 px-3 rounded-lg border text-xs font-medium transition-colors ${
                autoRefresh
                  ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                  : 'bg-white dark:bg-slate-900 border-slate-200/85 dark:border-slate-800 text-slate-500 dark:text-slate-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  autoRefresh
                    ? 'bg-emerald-500 animate-pulse motion-reduce:animate-none'
                    : 'bg-slate-400'
                }`}
              />
              自动刷新 30s
            </button>

            <button
              type="button"
              onClick={() => void fetchOverview(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </>
        }
      />

      {loading ? (
        <div className="space-y-5" aria-busy="true" aria-label="加载流水线数据">
          <Skeleton className="h-32 rounded-xl" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-24 rounded-xl" />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Skeleton className="lg:col-span-7 h-72 rounded-xl" />
            <Skeleton className="lg:col-span-5 h-72 rounded-xl" />
          </div>
        </div>
      ) : (
        <>
          {/* Today's Quota Progress Card */}
          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-3.5">
              <div>
                <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <Activity className="w-4 h-4 text-sky-500" />
                  今日高产配额进度（{scheduleWindow} 按槽位发布）
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                    {todayCounts.done}
                  </span>
                  <span className="text-base font-medium text-slate-400 dark:text-slate-500 tabular-nums">
                    / {dailyQuota} 篇
                  </span>
                  <span className="ml-1 px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 text-xs font-semibold tabular-nums">
                    {donePct}%
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-sky-500" />
                  已完成 {todayCounts.done}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-sky-300 dark:bg-sky-400/60" />
                  运行中 {todayCounts.running}
                </span>
                {(todayCounts.polishing || 0) > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-400" />
                    待精修 {todayCounts.polishing}
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                  待执行 {todayCounts.pending}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  失败 {todayCounts.failed}
                </span>
                <span className="text-slate-400">今日总排期 {todayCounts.total}</span>
              </div>
            </div>

            <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              <div
                className="h-full bg-sky-500 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${donePct}%` }}
                title={`已完成 ${todayCounts.done}`}
              />
              <div
                className="h-full bg-sky-300 dark:bg-sky-400/60 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${runningPct}%` }}
                title={`运行中 ${todayCounts.running}`}
              />
              <div
                className="h-full bg-rose-500 transition-[width] duration-300 motion-reduce:transition-none"
                style={{ width: `${failedPct}%` }}
                title={`失败 ${todayCounts.failed}`}
              />
            </div>
          </section>

          {/* Phase-1 Curriculum Progress Card */}
          {curriculum && curriculum.tracks && curriculum.tracks.length > 0 && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-primary-500" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    一期 AI 系统教学路径进度
                  </h3>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                    已发布 {curriculum.published_count} / {curriculum.total_lessons} 讲 · 待排 {curriculum.pending_count} 讲
                  </span>
                </div>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">
                  每日 12 讲按序推进，完结自动回补为 50 篇前沿深读
                </span>
              </div>

              {phase1Completed && (
                <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 px-4 py-3 flex items-start gap-2.5 text-xs text-emerald-800 dark:text-emerald-200">
                  <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">一期 5 条教学路径已全部收官！</div>
                    <p className="mt-0.5 text-emerald-700/90 dark:text-emerald-300/90">
                      未使用的教学槽位已自动回补为每日 {dailyQuota} 篇前沿深度拆解不断档，你可以随时筹备并导入二期教学大纲。
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {curriculum.tracks.map((track) => {
                  const total = Math.max(track.total_lessons || 0, 1);
                  const pct = Math.min(100, Math.round((track.published_count / total) * 100));
                  return (
                    <div
                      key={track.series_key}
                      className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug">
                          {track.title}
                        </div>
                        {track.completed && (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                        )}
                      </div>
                      <div className="space-y-1">
                        <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              track.completed ? 'bg-emerald-500' : 'bg-sky-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>
                            {track.published_count}/{track.total_lessons} 讲
                          </span>
                          <span>待写 {track.pending_count}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 4 Status KPI Cards + Rework Summary */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
            <AdminStatCard
              label="待执行 (Pending)"
              value={todayCounts.pending.toLocaleString()}
              subtext={`队列总计 ${allCounts.pending}`}
              icon={<Clock className="w-4 h-4" />}
              tone="default"
            />
            <AdminStatCard
              label="生成中 (Running)"
              value={todayCounts.running.toLocaleString()}
              subtext={`全池运行中 ${allCounts.running}`}
              icon={
                <Loader2
                  className={`w-4 h-4 ${
                    todayCounts.running > 0 ? 'animate-spin motion-reduce:animate-none' : ''
                  }`}
                />
              }
              tone="sky"
            />
            <AdminStatCard
              label="已完成 (Done)"
              value={todayCounts.done.toLocaleString()}
              subtext={`历史累计 ${allCounts.done.toLocaleString()}`}
              icon={<CheckCircle2 className="w-4 h-4" />}
              tone="emerald"
            />
            <AdminStatCard
              label="失败 (Failed)"
              value={todayCounts.failed.toLocaleString()}
              subtext={`历史失败 ${allCounts.failed}（支持批量重入）`}
              icon={<AlertCircle className="w-4 h-4" />}
              tone={todayCounts.failed > 0 || allCounts.failed > 0 ? 'rose' : 'default'}
            />
            <AdminStatCard
              label="旧文翻新 / 精修"
              value={
                <>
                  {reworkCounts.legacy_auto_today}
                  <span className="text-sm font-medium text-slate-400 dark:text-slate-500">
                    {' '}/ {reworkCounts.legacy_auto_cap}
                  </span>
                </>
              }
              subtext={`待跑 ${reworkCounts.pending} · 运行 ${reworkCounts.running} · 失败 ${reworkCounts.failed}`}
              icon={<Wrench className="w-4 h-4" />}
              tone={reworkCounts.failed > 0 ? 'rose' : 'amber'}
              className="col-span-2 lg:col-span-1"
            />
          </div>

          {/* 7-Day Trend + Topic Bank Inventory */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* 7-Day Production Chart */}
            <section className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    近 7 日产能趋势
                  </h3>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                    虚线为每日配额基准（{dailyQuota} 篇）
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" /> 完成
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" /> 失败
                  </span>
                </div>
              </div>

              <div className="h-60">
                {dailyChartData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={240}>
                    <BarChart data={dailyChartData} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartColors.grid} />
                      <XAxis
                        dataKey="date"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: chartColors.tick, fontSize: 11 }}
                      />
                      <YAxis
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: chartColors.tick, fontSize: 11 }}
                        allowDecimals={false}
                      />
                      <Tooltip
                        contentStyle={{
                          borderRadius: '10px',
                          border: `1px solid ${chartColors.tooltipBorder}`,
                          backgroundColor: chartColors.tooltipBg,
                          color: chartColors.tooltipText,
                          fontSize: '12px',
                        }}
                      />
                      <ReferenceLine
                        y={dailyQuota}
                        stroke={isDark ? '#475569' : '#94a3b8'}
                        strokeDasharray="4 4"
                      />
                      <Bar dataKey="done" name="已完成" fill="#0ea5e9" radius={[4, 4, 0, 0]} maxBarSize={28} />
                      <Bar dataKey="failed" name="失败" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={28} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs text-slate-400">
                    暂无近 7 日统计
                  </div>
                )}
              </div>
            </section>

            {/* Topic Bank Inventory Card */}
            <section className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Database className="w-4 h-4 text-sky-500" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      选题池库存（hotspot_topic_bank）
                    </h3>
                  </div>
                  <AdminBadge tone="slate" size="xs">
                    约 {runwayDays} 天余量
                  </AdminBadge>
                </div>

                <div className="mt-4">
                  <div className="flex items-baseline justify-between">
                    <span className="text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {bank.pending.toLocaleString()}
                    </span>
                    <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                      总入库 {bank.total.toLocaleString()} 篇
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    可用待写选题（pending）
                  </p>
                </div>

                <div className="mt-4 h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
                  <div
                    className="h-full bg-sky-500"
                    style={{ width: `${bankPendingPct}%` }}
                    title={`pending ${bank.pending}`}
                  />
                  <div
                    className="h-full bg-emerald-500"
                    style={{ width: `${bankUsedPct}%` }}
                    title={`used ${bank.used}`}
                  />
                  <div
                    className="h-full bg-slate-400 dark:bg-slate-600"
                    style={{ width: `${Math.max(0, 100 - bankPendingPct - bankUsedPct)}%` }}
                    title={`skipped ${bank.skipped}`}
                  />
                </div>
              </div>

              <div className="mt-5 grid grid-cols-3 gap-2.5 pt-4 border-t border-slate-100 dark:border-slate-800">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/40 p-2.5">
                  <div className="text-[11px] text-slate-400 dark:text-slate-500">待消费 (Pending)</div>
                  <div className="mt-1 text-base font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                    {bank.pending.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/40 p-2.5">
                  <div className="text-[11px] text-slate-400 dark:text-slate-500">已成稿 (Used)</div>
                  <div className="mt-1 text-base font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {bank.used.toLocaleString()}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/40 p-2.5">
                  <div className="text-[11px] text-slate-400 dark:text-slate-500">已跳过 (Skipped)</div>
                  <div className="mt-1 text-base font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                    {bank.skipped.toLocaleString()}
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* Section Switcher Tabs */}
          <AdminTabs
            activeId={activeTab}
            onChange={(id) => setActiveTab(id as MonitorTab)}
            items={[
              {
                id: 'jobs',
                label: '生产排期队列',
                icon: <Activity className="w-3.5 h-3.5" />,
                count: recentJobs.length,
              },
              {
                id: 'rework',
                label: reworkCounts.failed > 0 ? `精修与旧文翻新队列（失败 ${reworkCounts.failed}）` : '精修与旧文翻新队列',
                icon: <Wrench className="w-3.5 h-3.5" />,
                count: reworkTotalCount,
              },
              {
                id: 'radar',
                label: '反 Slop 质量雷达',
                icon: <ShieldCheck className="w-3.5 h-3.5" />,
              },
              {
                id: 'audit',
                label: '历史低质旧文体检',
                icon: <ShieldAlert className="w-3.5 h-3.5" />,
                count: auditSummary ? auditSummary.low_score_count : undefined,
              },
            ]}
          />

          {/* Tab 1: Scheduled Generation Jobs */}
          {activeTab === 'jobs' && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { key: 'all', label: '全部' },
                        { key: 'running', label: '生成中' },
                        { key: 'polishing', label: '待精修' },
                        { key: 'pending', label: '待执行' },
                        { key: 'done', label: '已完成' },
                        { key: 'failed', label: '失败' },
                      ] as { key: StatusFilter; label: string }[]
                    ).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setStatusFilter(tab.key)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                          statusFilter === tab.key
                            ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 border border-transparent'
                        }`}
                      >
                        {tab.label}
                        <span
                          className={`text-[11px] tabular-nums ${
                            tab.key === 'failed' && filterCounts.failed > 0
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : 'opacity-75'
                          }`}
                        >
                          {filterCounts[tab.key]}
                        </span>
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setJobScope('today')}
                        className={`px-2 py-1 rounded-md font-medium transition-colors ${
                          jobScope === 'today'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        今日排期 ({todayJobsList.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setJobScope('recent')}
                        className={`px-2 py-1 rounded-md font-medium transition-colors ${
                          jobScope === 'recent'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        近期全部 ({allRecentJobsList.length})
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={batchRequeueing}
                      onClick={() => void handleBatchRequeueRecent()}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 disabled:opacity-50 transition-colors"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${batchRequeueing ? 'animate-spin' : ''}`} />
                      {batchRequeueing ? '正在批量重入…' : '批量重入近期失败任务'}
                    </button>

                    <div className="relative w-full sm:w-56">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={jobSearch}
                        onChange={(e) => setJobSearch(e.target.value)}
                        placeholder="筛选标题、Job ID 或错误…"
                        className="w-full h-8 pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>
                </div>

                {selectedJobIds.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800 text-xs">
                    <span className="text-slate-600 dark:text-slate-300 tabular-nums">
                      已勾选 <strong className="text-sky-600 dark:text-sky-400">{selectedJobIds.length}</strong> 条任务
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedFailedJobIds.length > 0 && (
                        <button
                          type="button"
                          disabled={batchRequeueing}
                          onClick={() => void handleBatchRequeueRecent(selectedFailedJobIds)}
                          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-700 font-medium"
                        >
                          <RotateCcw className="w-3 h-3" />
                          重入选中失败 ({selectedFailedJobIds.length})
                        </button>
                      )}
                      {selectedReworkableJobIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            openReworkModal({
                              kind: 'batch_pipeline',
                              ids: selectedReworkableJobIds,
                              title: `批量返稿回炉精修（已选 ${selectedReworkableJobIds.length} 篇）`,
                              defaultMode: 'admin_polish',
                            })
                          }
                          className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-amber-500 hover:bg-amber-600 text-white font-medium"
                        >
                          <Sparkles className="w-3 h-3" />
                          批量返稿回炉精修 ({selectedReworkableJobIds.length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedJobIds([])}
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 px-1.5"
                      >
                        取消选择
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {filteredJobs.length === 0 ? (
                <AdminEmptyState
                  icon={<Activity className="w-5 h-5" />}
                  title="当前筛选条件下暂无任务记录"
                  description="可以切换上方状态筛选或清空搜索词查看其他排期任务"
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800">
                      <tr>
                        <th className={`${TH} w-9`}>
                          <input
                            type="checkbox"
                            checked={allFilteredJobsSelected}
                            disabled={selectableJobs.length === 0}
                            onChange={() => {
                              if (allFilteredJobsSelected) {
                                const pageSet = new Set(selectableJobs.map((j) => j.id));
                                setSelectedJobIds((prev) => prev.filter((id) => !pageSet.has(id)));
                              } else {
                                setSelectedJobIds((prev) =>
                                  Array.from(new Set([...prev, ...selectableJobs.map((j) => j.id)]))
                                );
                              }
                            }}
                            title="全选已完成/失败任务"
                            className="h-3.5 w-3.5 rounded border-slate-300 text-sky-500 focus:ring-sky-400"
                          />
                        </th>
                        <th className={TH}>Job</th>
                        <th className={TH}>选题标题</th>
                        <th className={TH}>计划槽位 (CST)</th>
                        <th className={TH}>状态</th>
                        <th className={TH}>执行时间</th>
                        <th className={`${TH} text-right`}>操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {filteredJobs.map((job) => {
                        const publishedId = job.hot_topic_id ?? job.hotspot_id ?? null;
                        const isExpanded = Boolean(expandedErrorIds[job.id]);
                        const isRequeueing = requeueingId === job.id;
                        const canSelect = job.status === 'done' || job.status === 'failed';

                        return (
                          <React.Fragment key={job.id}>
                            <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                              <td className={TD}>
                                {canSelect ? (
                                  <input
                                    type="checkbox"
                                    checked={selectedJobIds.includes(job.id)}
                                    onChange={() =>
                                      setSelectedJobIds((prev) =>
                                        prev.includes(job.id)
                                          ? prev.filter((id) => id !== job.id)
                                          : [...prev, job.id]
                                      )
                                    }
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-sky-500 focus:ring-sky-400"
                                  />
                                ) : null}
                              </td>

                              <td className={`${TD} whitespace-nowrap font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums`}>
                                <div>#{job.id}</div>
                                <div className="text-[10px] text-slate-400">T-{job.topic_id}</div>
                              </td>

                              <td className={`${TD} max-w-md`}>
                                <div className="font-medium text-slate-800 dark:text-slate-100 line-clamp-2">
                                  {job.title || `选题 #${job.topic_id}`}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-2">
                                  {typeof job.review_score === 'number' && (
                                    <span
                                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${
                                        job.review_score >= 85
                                          ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                          : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                      }`}
                                    >
                                      审稿 {job.review_score} 分
                                    </span>
                                  )}
                                  {job.has_active_rework && (
                                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                      精修排队中
                                    </span>
                                  )}
                                  {job.error && (
                                    <button
                                      type="button"
                                      onClick={() => toggleErrorExpand(job.id)}
                                      className="inline-flex items-center gap-1 text-[11px] text-rose-600 dark:text-rose-400 hover:underline"
                                    >
                                      {isExpanded ? (
                                        <ChevronUp className="w-3 h-3" />
                                      ) : (
                                        <ChevronDown className="w-3 h-3" />
                                      )}
                                      {isExpanded ? '收起错误详情' : '查看错误详情'}
                                    </button>
                                  )}
                                </div>
                              </td>

                              <td className={`${TD} whitespace-nowrap font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums`}>
                                {formatSlotTime(job.scheduled_at)}
                              </td>

                              <td className={`${TD} whitespace-nowrap`}>
                                {renderStatusBadge(job.status)}
                              </td>

                              <td className={`${TD} whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400 tabular-nums`}>
                                <div>始：{formatUtcTimestamp(job.started_at)}</div>
                                <div>终：{formatUtcTimestamp(job.finished_at)}</div>
                              </td>

                              <td className={`${TD} whitespace-nowrap text-right`}>
                                <div className="inline-flex items-center gap-1.5">
                                  {job.status === 'done' && publishedId && (
                                    <>
                                      <Link
                                        to={`/hotspots/${publishedId}`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-sky-50 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/25 text-[11px] font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 no-underline hover:no-underline"
                                      >
                                        查看
                                        <ExternalLink className="w-3 h-3" />
                                      </Link>
                                      <button
                                        type="button"
                                        disabled={Boolean(job.has_active_rework)}
                                        onClick={() =>
                                          openReworkModal({
                                            kind: 'pipeline_job',
                                            id: job.id,
                                            title: job.title || `热点 #${publishedId}`,
                                            defaultMode: 'admin_polish',
                                          })
                                        }
                                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 disabled:opacity-45 transition-colors"
                                      >
                                        <Sparkles className="w-3 h-3" />
                                        返稿精修
                                      </button>
                                      <Link
                                        to={`/admin/hotspots/${publishedId}/edit`}
                                        className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 px-1 no-underline hover:no-underline"
                                      >
                                        编辑
                                      </Link>
                                    </>
                                  )}

                                  {job.status === 'failed' && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={isRequeueing}
                                        onClick={() => void handleRequeue(job)}
                                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
                                      >
                                        <RotateCcw
                                          className={`w-3 h-3 ${isRequeueing ? 'animate-spin' : ''}`}
                                        />
                                        {isRequeueing ? '入队中…' : '重入队列'}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={Boolean(job.has_active_rework)}
                                        onClick={() =>
                                          openReworkModal({
                                            kind: 'pipeline_job',
                                            id: job.id,
                                            title: job.title || `任务 #${job.id}`,
                                            defaultMode: 'admin_full_rework',
                                          })
                                        }
                                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 disabled:opacity-45 transition-colors"
                                      >
                                        <Sparkles className="w-3 h-3" />
                                        回炉精修
                                      </button>
                                    </>
                                  )}

                                  {job.status !== 'failed' && !(job.status === 'done' && publishedId) && (
                                    <span className="text-[11px] text-slate-400">—</span>
                                  )}
                                </div>
                              </td>
                            </tr>

                            {job.error && isExpanded && (
                              <tr className="bg-rose-50/40 dark:bg-rose-950/20">
                                <td colSpan={7} className="px-4 py-3">
                                  <div className="rounded-lg bg-white dark:bg-slate-950 border border-rose-200/80 dark:border-rose-500/25 p-3 font-mono text-[11px] text-rose-700 dark:text-rose-300 whitespace-pre-wrap break-all max-h-48 overflow-y-auto">
                                    {job.error}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Tab 2: Rework / Polish Queue */}
          {activeTab === 'rework' && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      独立精修与历史旧文翻新队列（hotspot_rework_jobs）
                    </h3>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      独立运行不占用每日 {dailyQuota} 篇配额；回炉失败默认自动重试 3 次，HTTP 403 默认自动切号重试；闲时每日自动翻新 {reworkCounts.legacy_auto_today} / {reworkCounts.legacy_auto_cap}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {reworkCounts.failed > 0 && (
                      <button
                        type="button"
                        disabled={batchReworkRetrying}
                        onClick={() => void handleRetryAllFailedReworks()}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-rose-50 dark:bg-rose-500/15 border border-rose-200/80 dark:border-rose-500/30 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25 disabled:opacity-50 transition-colors"
                      >
                        <RotateCcw className={`w-3.5 h-3.5 ${batchReworkRetrying ? 'animate-spin' : ''}`} />
                        {batchReworkRetrying ? '正在重入…' : `一键重试全部失败 (${reworkCounts.failed})`}
                      </button>
                    )}

                    <div className="relative w-full sm:w-52">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={reworkSearch}
                        onChange={(e) => setReworkSearch(e.target.value)}
                        placeholder="搜索标题、意见或错误…"
                        className="w-full h-8 pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { key: 'all', label: '全部' },
                        { key: 'pending', label: '待跑' },
                        { key: 'running', label: '精修中' },
                        { key: 'done', label: '已完成' },
                        { key: 'failed', label: '失败' },
                      ] as { key: ReworkStatusFilter; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => setReworkFilter(opt.key)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                          reworkFilter === opt.key
                            ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 border border-transparent'
                        }`}
                      >
                        {opt.label}
                        <span
                          className={`text-[11px] tabular-nums ${
                            opt.key === 'failed' && reworkFilterCounts.failed > 0
                              ? 'text-rose-600 dark:text-rose-400 font-semibold'
                              : 'opacity-75'
                          }`}
                        >
                          {reworkFilterCounts[opt.key]}
                        </span>
                      </button>
                    ))}
                  </div>

                  {selectedReworkIds.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                        已选 <strong className="text-sky-600 dark:text-sky-400">{selectedReworkIds.length}</strong> 条
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          openReworkModal({
                            kind: 'batch_rework',
                            ids: selectedReworkIds,
                            title: `批量返稿回炉精修（已选 ${selectedReworkIds.length} 条精修记录）`,
                            defaultMode: 'admin_polish',
                          })
                        }
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-amber-500 hover:bg-amber-600 text-white font-medium"
                      >
                        <Sparkles className="w-3 h-3" />
                        批量返稿 / 回炉精修
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedReworkIds([])}
                        className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 px-1"
                      >
                        取消
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {filteredReworkJobs.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
                  当前筛选条件下暂无精修或旧文翻新记录
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800">
                      <tr>
                        <th className="px-2.5 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 w-8">
                          <input
                            type="checkbox"
                            checked={allFilteredReworksSelected}
                            disabled={selectableReworks.length === 0}
                            onChange={() => {
                              if (allFilteredReworksSelected) {
                                const pageSet = new Set(selectableReworks.map((j) => j.id));
                                setSelectedReworkIds((prev) => prev.filter((id) => !pageSet.has(id)));
                              } else {
                                setSelectedReworkIds((prev) =>
                                  Array.from(new Set([...prev, ...selectableReworks.map((j) => j.id)]))
                                );
                              }
                            }}
                            title="全选可重试/返稿精修的任务"
                            className="h-3.5 w-3.5 rounded border-slate-300 text-sky-500 focus:ring-sky-400"
                          />
                        </th>
                        <th className="px-2.5 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">ID</th>
                        <th className="px-2.5 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">目标文章 / 修改要求</th>
                        <th className="px-2.5 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">模式</th>
                        <th className="px-2.5 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">评分</th>
                        <th className="px-2.5 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">状态</th>
                        <th className="px-2.5 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 whitespace-nowrap">时间</th>
                        <th className="px-2.5 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 text-right whitespace-nowrap">操作</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {filteredReworkJobs.map((job) => {
                        const canSelect =
                          job.status === 'failed' || (job.status === 'done' && Boolean(job.hotspot_id));
                        const isErrExpanded = Boolean(expandedReworkErrorIds[job.id]);
                        const isRetrying = requeueingReworkId === job.id;

                        return (
                          <React.Fragment key={job.id}>
                            <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                              <td className="px-2.5 py-3 align-top">
                                {canSelect ? (
                                  <input
                                    type="checkbox"
                                    checked={selectedReworkIds.includes(job.id)}
                                    onChange={() =>
                                      setSelectedReworkIds((prev) =>
                                        prev.includes(job.id)
                                          ? prev.filter((id) => id !== job.id)
                                          : [...prev, job.id]
                                      )
                                    }
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-sky-500 focus:ring-sky-400"
                                  />
                                ) : null}
                              </td>
                              <td className="px-2.5 py-3 align-top whitespace-nowrap font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                <div>#{job.id}</div>
                                <div className="text-[10px] text-slate-400">
                                  P{job.priority} · {job.attempts}次
                                </div>
                              </td>
                              <td className="px-2.5 py-3 align-top max-w-[280px]">
                                <div className="font-medium text-slate-800 dark:text-slate-100 line-clamp-2">
                                  {job.title}
                                </div>
                                {job.instruction && (
                                  <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                                    意见：{job.instruction}
                                  </div>
                                )}
                                {job.error && (
                                  <div className="mt-1">
                                    <div className="text-[11px] text-rose-600 dark:text-rose-400 line-clamp-2 font-mono">
                                      {job.error}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => toggleReworkErrorExpand(job.id)}
                                      className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] text-rose-500 hover:underline"
                                    >
                                      {isErrExpanded ? (
                                        <ChevronUp className="w-3 h-3" />
                                      ) : (
                                        <ChevronDown className="w-3 h-3" />
                                      )}
                                      {isErrExpanded ? '收起完整报错' : '展开完整报错'}
                                    </button>
                                  </div>
                                )}
                              </td>
                              <td className="px-2.5 py-3 align-top whitespace-nowrap">
                                {renderReworkModeBadge(job.mode)}
                              </td>
                              <td className="px-2.5 py-3 align-top whitespace-nowrap font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                                {job.before_score ?? '—'} →{' '}
                                <span className={job.after_score && job.after_score >= 85 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                                  {job.after_score ?? '—'}
                                </span>
                              </td>
                              <td className="px-2.5 py-3 align-top whitespace-nowrap">
                                {renderStatusBadge(job.status)}
                              </td>
                              <td className="px-2.5 py-3 align-top whitespace-nowrap text-[10px] text-slate-500 dark:text-slate-400 tabular-nums leading-relaxed">
                                <div>建：{formatUtcTimestamp(job.created_at).slice(0, 11)}</div>
                                <div>终：{formatUtcTimestamp(job.finished_at).slice(0, 11)}</div>
                              </td>
                              <td className="px-2.5 py-3 align-top whitespace-nowrap text-right">
                                <div className="inline-flex flex-wrap justify-end items-center gap-1">
                                  {job.hotspot_id && (
                                    <Link
                                      to={`/hotspots/${job.hotspot_id}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-sky-50 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/25 text-[11px] font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 no-underline hover:no-underline"
                                    >
                                      #{job.hotspot_id}
                                      <ExternalLink className="w-3 h-3" />
                                    </Link>
                                  )}

                                  {job.status === 'failed' && (
                                    <>
                                      <button
                                        type="button"
                                        disabled={isRetrying}
                                        onClick={() => void handleQuickRetryRework(job)}
                                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
                                      >
                                        <RotateCcw className={`w-3 h-3 ${isRetrying ? 'animate-spin' : ''}`} />
                                        {isRetrying ? '重试中…' : '重试'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openReworkModal({
                                            kind: 'rework_job',
                                            id: job.id,
                                            title: job.title,
                                            defaultMode: 'admin_full_rework',
                                            defaultInstruction: job.instruction || '',
                                          })
                                        }
                                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 transition-colors"
                                      >
                                        <Sparkles className="w-3 h-3" />
                                        回炉精修
                                      </button>
                                    </>
                                  )}

                                  {job.status === 'done' && job.hotspot_id && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openReworkModal({
                                          kind: 'rework_job',
                                          id: job.id,
                                          title: job.title,
                                          defaultMode: 'admin_polish',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 transition-colors"
                                    >
                                      <Sparkles className="w-3 h-3" />
                                      返稿精修
                                    </button>
                                  )}

                                  {!job.hotspot_id && job.status !== 'failed' && (
                                    <span className="text-[11px] text-slate-400">待发布草稿</span>
                                  )}
                                </div>
                              </td>
                            </tr>

                            {job.error && isErrExpanded && (
                              <tr className="bg-rose-50/40 dark:bg-rose-950/20">
                                <td colSpan={8} className="px-4 py-3">
                                  <div className="rounded-lg bg-white dark:bg-slate-950 border border-rose-200/80 dark:border-rose-500/25 p-3 font-mono text-[11px] text-rose-700 dark:text-rose-300 whitespace-pre-wrap break-all max-h-48 overflow-y-auto">
                                    {job.error}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Tab 3: Anti-Slop Quality Radar */}
          {activeTab === 'radar' && (
            <QualityRadarPanel onDispatched={() => void fetchOverview(true)} />
          )}

          {/* Tab 4: Quality Audit & Batch Rework */}
          {activeTab === 'audit' && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { key: 'all', label: '全部已发布', count: auditSummary?.total_scanned },
                        { key: 'low_score', label: '低分/未评分', count: auditSummary?.low_score_count },
                        { key: 'missing_media', label: '缺图/表/Mermaid', count: auditSummary?.missing_media_count },
                        { key: 'short_body', label: '正文偏短 (<4500字)', count: auditSummary?.short_body_count },
                      ] as Array<{ key: QualityAuditFilter; label: string; count?: number }>
                    ).map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => {
                          setAuditPage(1);
                          setAuditFilter(opt.key);
                        }}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                          auditFilter === opt.key
                            ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/30'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800 border border-transparent'
                        }`}
                      >
                        {opt.label}
                        {typeof opt.count === 'number' && (
                          <span className="text-[11px] opacity-75 tabular-nums">{opt.count}</span>
                        )}
                      </button>
                    ))}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      setAuditPage(1);
                      void fetchQualityAudit(1, auditFilter, auditSearch);
                    }}
                    className="flex items-center gap-2"
                  >
                    <div className="relative w-52">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={auditSearch}
                        onChange={(e) => setAuditSearch(e.target.value)}
                        placeholder="搜索旧文标题…"
                        className="w-full h-8 pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                      />
                    </div>
                    <button
                      type="submit"
                      className="h-8 px-3 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium"
                    >
                      筛选
                    </button>
                  </form>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    命中 <span className="font-semibold text-slate-800 dark:text-slate-100">{auditTotal}</span> 篇 · 已勾选{' '}
                    <span className="font-semibold text-sky-600 dark:text-sky-400">{selectedAuditIds.length}</span> 篇
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={batchReworkMode}
                      onChange={(e) => setBatchReworkMode(e.target.value as ReworkMode)}
                      className="h-8 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 text-xs text-slate-700 dark:text-slate-200"
                    >
                      <option value="admin_polish">返稿精修 (保留骨架升级)</option>
                      <option value="admin_full_rework">彻底回炉 (重调研重写)</option>
                    </select>
                    <button
                      type="button"
                      disabled={batchReworking || selectedAuditIds.length === 0}
                      onClick={() => void handleBatchReworkAudit()}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold disabled:opacity-40 transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {batchReworking ? '正在入炉…' : '批量入炉精修'}
                    </button>
                  </div>
                </div>
              </div>

              {auditLoading ? (
                <div className="p-6 space-y-2.5" aria-busy="true">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <Skeleton key={i} className="h-10 rounded-lg" />
                  ))}
                </div>
              ) : auditItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
                  当前条件下无待体检旧文
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800">
                        <tr>
                          <th className={`${TH} w-10`}>
                            <input
                              type="checkbox"
                              checked={allAuditSelected}
                              onChange={handleToggleAllAudit}
                              className="h-4 w-4 rounded border-slate-300 text-sky-500 focus:ring-sky-400"
                            />
                          </th>
                          <th className={TH}>热点文章</th>
                          <th className={TH}>评分</th>
                          <th className={TH}>字数 / 图 / 表 / Mermaid</th>
                          <th className={TH}>体检问题</th>
                          <th className={`${TH} text-right`}>操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                        {auditItems.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                            <td className={TD}>
                              <input
                                type="checkbox"
                                checked={selectedAuditIds.includes(item.id)}
                                onChange={() => handleToggleAuditRow(item.id)}
                                className="h-4 w-4 rounded border-slate-300 text-sky-500 focus:ring-sky-400"
                              />
                            </td>
                            <td className={`${TD} max-w-md`}>
                              <div className="font-medium text-slate-800 dark:text-slate-100 line-clamp-2">
                                {item.title}
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                                #{item.id} · {item.primary_category || '未分类'} · {item.topic_date || '—'}
                              </div>
                            </td>
                            <td className={`${TD} whitespace-nowrap font-mono tabular-nums`}>
                              {item.review_score != null ? (
                                <span
                                  className={`px-2 py-0.5 rounded font-semibold ${
                                    item.review_score >= 85
                                      ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                      : 'bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300'
                                  }`}
                                >
                                  {item.review_score}
                                </span>
                              ) : (
                                <span className="text-slate-400">未评分</span>
                              )}
                            </td>
                            <td className={`${TD} whitespace-nowrap font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums`}>
                              {item.char_count} 字 · 图 {item.img_count} · 表 {item.table_count} · M {item.mermaid_count}
                            </td>
                            <td className={`${TD} max-w-xs`}>
                              {item.issues.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {item.issues.map((issue) => (
                                    <span
                                      key={issue}
                                      className="px-1.5 py-0.5 rounded bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-500/25 text-[10px]"
                                    >
                                      {issue}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-[11px] text-emerald-600 dark:text-emerald-400">达标</span>
                              )}
                            </td>
                            <td className={`${TD} whitespace-nowrap text-right`}>
                              <div className="inline-flex items-center gap-2">
                                {item.has_pending_rework && (
                                  <span className="px-2 py-0.5 rounded bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-medium">
                                    队列中
                                  </span>
                                )}
                                <Link
                                  to={`/hotspots/${item.id}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline no-underline"
                                >
                                  查看
                                  <ExternalLink className="w-3 h-3" />
                                </Link>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <AdminPagination
                    page={auditPage}
                    pageSize={20}
                    total={auditTotal}
                    onPageChange={setAuditPage}
                  />
                </>
              )}
            </section>
          )}
        </>
      )}

      {/* Rework / Polish Modal */}
      {reworkModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-4"
          onClick={() => !modalSubmitting && setReworkModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                  发起返稿回炉精修
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                  {reworkModal.title}
                </p>
              </div>
              <button
                type="button"
                disabled={modalSubmitting}
                onClick={() => setReworkModal(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  精修策略
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setModalMode('admin_polish')}
                    className={`text-left rounded-xl border p-3 transition-colors ${
                      modalMode === 'admin_polish'
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-500/10'
                        : 'border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      返稿精修（保留骨架升级）
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      保留现有结构与草稿，定向补足例题/图表并冲击 ≥85 分
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalMode('admin_full_rework')}
                    className={`text-left rounded-xl border p-3 transition-colors ${
                      modalMode === 'admin_full_rework'
                        ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-500/10'
                        : 'border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      彻底回炉（重调研重写）
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      从原始选题重跑完整 Agentic 写作流水线并覆盖/发布
                    </div>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  定向修改要求（可选）
                </label>
                <textarea
                  rows={3}
                  value={modalInstruction}
                  onChange={(e) => setModalInstruction(e.target.value)}
                  placeholder="例如：补充一个可手算的数值推演样例、消除重复段落、替换掉报错配图…"
                  className="w-full rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
                入队后将以最高优先级（P10）插队执行；若单次未过 85 分将默认自动重试 3 次，遇上游 HTTP 403 将自动切号重试。
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={modalSubmitting}
                onClick={() => setReworkModal(null)}
                className="h-8 px-3 rounded-lg border border-slate-200/80 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                disabled={modalSubmitting}
                onClick={() => void handleSubmitReworkModal()}
                className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold disabled:opacity-50 transition-colors"
              >
                {modalSubmitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {modalSubmitting ? '正在入队…' : '确认送入精修队列'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default PipelineMonitor;
