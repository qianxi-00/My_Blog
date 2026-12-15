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
  Sparkles,
  Wrench,
  XCircle,
} from 'lucide-react';
import { TH, TD } from '../constants';
import {
  batchRequeuePipelineJobs,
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
  ReworkJobItem,
  ReworkMode,
} from '../api/adminOps';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../components/Toast';
import { Skeleton } from '../components/Skeleton';

type StatusFilter = 'all' | 'running' | 'polishing' | 'pending' | 'done' | 'failed';
type MonitorTab = 'jobs' | 'rework' | 'audit';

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
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [jobSearch, setJobSearch] = useState('');
  const [expandedErrorIds, setExpandedErrorIds] = useState<Record<number, boolean>>({});
  const [requeueingId, setRequeueingId] = useState<number | null>(null);
  const [batchRequeueing, setBatchRequeueing] = useState(false);

  // Quality audit tab state
  const [auditFilter, setAuditFilter] = useState<QualityAuditFilter>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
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
        setAuditTotalPages(Math.max(1, res.total_pages || 1));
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

  const handleBatchRequeueRecent = async () => {
    setBatchRequeueing(true);
    try {
      const res = await batchRequeuePipelineJobs({});
      showToast(res.message || `已批量重入 ${res.requeued_count} 条近期失败任务`, 'success');
      await fetchOverview(true);
    } catch (err) {
      showToast(extractApiError(err, '批量重入失败任务出错'), 'error');
    } finally {
      setBatchRequeueing(false);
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

  const recentJobs = data?.recent_jobs || [];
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
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              高产热点流水线监控
            </h2>
            <span className="px-2 py-0.5 rounded-md bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-500/25 text-[11px] font-medium tabular-nums">
              CST {data?.today_cst || '—'}
            </span>
            <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px] font-medium tabular-nums">
              {scheduleWindow} · {dailyQuota} 篇/日
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            全天 24h 排期监控、一期教学专栏进度、精修/旧文翻新队列与历史低质文章体检工作台
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {lastUpdated && (
            <span className="hidden md:inline text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              更新于 {lastUpdated.toLocaleTimeString('zh-CN')}
            </span>
          )}
          <button
            type="button"
            onClick={() => setAutoRefresh((v) => !v)}
            className={`inline-flex items-center gap-2 h-8 px-3 rounded-lg border text-xs font-medium transition-colors ${
              autoRefresh
                ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-white dark:bg-slate-900 border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400'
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
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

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
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>待执行 (Pending)</span>
                <Clock className="w-4 h-4 text-slate-400" />
              </div>
              <div className="mt-2.5 text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                {todayCounts.pending}
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                队列总计 {allCounts.pending}
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>生成中 (Running)</span>
                <Loader2
                  className={`w-4 h-4 text-sky-500 ${
                    todayCounts.running > 0 ? 'animate-spin motion-reduce:animate-none' : ''
                  }`}
                />
              </div>
              <div className="mt-2.5 text-2xl font-bold text-sky-600 dark:text-sky-400 tabular-nums">
                {todayCounts.running}
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                全池运行中 {allCounts.running}
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>已完成 (Done)</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="mt-2.5 text-2xl font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {todayCounts.done}
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                历史累计 {allCounts.done.toLocaleString()}
              </div>
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>失败 (Failed)</span>
                <AlertCircle
                  className={`w-4 h-4 ${
                    allCounts.failed > 0 ? 'text-rose-500' : 'text-slate-400'
                  }`}
                />
              </div>
              <div
                className={`mt-2.5 text-2xl font-bold tabular-nums ${
                  todayCounts.failed > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-slate-100'
                }`}
              >
                {todayCounts.failed}
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                历史失败 {allCounts.failed}（支持批量重入）
              </div>
            </div>

            <div className="col-span-2 lg:col-span-1 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>旧文翻新 / 精修</span>
                <Wrench className="w-4 h-4 text-amber-500" />
              </div>
              <div className="mt-2.5 text-2xl font-bold text-amber-600 dark:text-amber-400 tabular-nums">
                {reworkCounts.legacy_auto_today}
                <span className="text-sm font-medium text-slate-400 dark:text-slate-500">
                  {' '}/ {reworkCounts.legacy_auto_cap}
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                精修待跑 {reworkCounts.pending} · 运行 {reworkCounts.running}
              </div>
            </div>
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
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                    约 {runwayDays} 天余量
                  </span>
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
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200/80 dark:border-slate-800 pb-2">
            {(
              [
                { key: 'jobs', label: '生产排期队列', icon: Activity, badge: recentJobs.length },
                {
                  key: 'rework',
                  label: '精修与旧文翻新队列',
                  icon: Wrench,
                  badge: reworkCounts.pending + reworkCounts.running,
                },
                {
                  key: 'audit',
                  label: '历史低质旧文体检',
                  icon: ShieldAlert,
                  badge: auditSummary ? auditSummary.low_score_count : undefined,
                },
              ] as Array<{ key: MonitorTab; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }>
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                  {typeof tab.badge === 'number' && (
                    <span
                      className={`ml-0.5 rounded-full px-1.5 py-px text-[10px] tabular-nums ${
                        active
                          ? 'bg-white/20 dark:bg-slate-900/15'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Tab 1: Scheduled Generation Jobs */}
          {activeTab === 'jobs' && (
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
              <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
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
                      <span className="text-[11px] opacity-75 tabular-nums">
                        {filterCounts[tab.key]}
                      </span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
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

              {filteredJobs.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
                  当前筛选条件下暂无任务记录
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800">
                      <tr>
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

                        return (
                          <React.Fragment key={job.id}>
                            <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                              <td className={`${TD} whitespace-nowrap font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums`}>
                                <div>#{job.id}</div>
                                <div className="text-[10px] text-slate-400">T-{job.topic_id}</div>
                              </td>

                              <td className={`${TD} max-w-md`}>
                                <div className="font-medium text-slate-800 dark:text-slate-100 line-clamp-2">
                                  {job.title || `选题 #${job.topic_id}`}
                                </div>
                                {job.error && (
                                  <button
                                    type="button"
                                    onClick={() => toggleErrorExpand(job.id)}
                                    className="mt-1 inline-flex items-center gap-1 text-[11px] text-rose-600 dark:text-rose-400 hover:underline"
                                  >
                                    {isExpanded ? (
                                      <ChevronUp className="w-3 h-3" />
                                    ) : (
                                      <ChevronDown className="w-3 h-3" />
                                    )}
                                    {isExpanded ? '收起错误详情' : '查看错误详情'}
                                  </button>
                                )}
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
                                <div className="inline-flex items-center gap-2">
                                  {job.status === 'done' && publishedId && (
                                    <>
                                      <Link
                                        to={`/hotspots/${publishedId}`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-sky-50 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/25 text-[11px] font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 no-underline hover:no-underline"
                                      >
                                        查看成稿
                                        <ExternalLink className="w-3 h-3" />
                                      </Link>
                                      <Link
                                        to={`/admin/hotspots/${publishedId}/edit`}
                                        className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 no-underline hover:no-underline"
                                      >
                                        编辑
                                      </Link>
                                    </>
                                  )}

                                  {job.status === 'failed' && (
                                    <button
                                      type="button"
                                      disabled={isRequeueing}
                                      onClick={() => void handleRequeue(job)}
                                      className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-amber-50 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-500/30 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 disabled:opacity-50 transition-colors"
                                    >
                                      <RotateCcw
                                        className={`w-3 h-3 ${isRequeueing ? 'animate-spin' : ''}`}
                                      />
                                      {isRequeueing ? '入队中…' : '重入队列'}
                                    </button>
                                  )}

                                  {job.status !== 'failed' && !(job.status === 'done' && publishedId) && (
                                    <span className="text-[11px] text-slate-400">—</span>
                                  )}
                                </div>
                              </td>
                            </tr>

                            {job.error && isExpanded && (
                              <tr className="bg-rose-50/40 dark:bg-rose-950/20">
                                <td colSpan={6} className="px-4 py-3">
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
              <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    独立精修与历史旧文翻新队列（hotspot_rework_jobs）
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    独立运行不占用每日 {dailyQuota} 篇配额；闲时每日自动翻新上限 {reworkCounts.legacy_auto_cap} 篇（今日已派发 {reworkCounts.legacy_auto_today} / {reworkCounts.legacy_auto_cap}）
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                  <span className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    待跑 {reworkCounts.pending}
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300">
                    精修中 {reworkCounts.running}
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                    已完成 {reworkCounts.done}
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300">
                    失败 {reworkCounts.failed}
                  </span>
                </div>
              </div>

              {recentReworkJobs.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 dark:text-slate-500">
                  暂无精修或旧文翻新记录
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800">
                      <tr>
                        <th className={TH}>ID / 优先级</th>
                        <th className={TH}>目标文章 / 修改要求</th>
                        <th className={TH}>模式</th>
                        <th className={TH}>评分变化</th>
                        <th className={TH}>状态</th>
                        <th className={TH}>时间</th>
                        <th className={`${TH} text-right`}>链接</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                      {recentReworkJobs.map((job) => (
                        <tr key={job.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                          <td className={`${TD} whitespace-nowrap font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums`}>
                            <div>#{job.id}</div>
                            <div className="text-[10px] text-slate-400">P{job.priority}</div>
                          </td>
                          <td className={`${TD} max-w-md`}>
                            <div className="font-medium text-slate-800 dark:text-slate-100 line-clamp-2">
                              {job.title}
                            </div>
                            {job.instruction && (
                              <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                                意见：{job.instruction}
                              </div>
                            )}
                            {job.error && (
                              <div className="mt-1 text-[11px] text-rose-600 dark:text-rose-400 line-clamp-2 font-mono">
                                {job.error}
                              </div>
                            )}
                          </td>
                          <td className={`${TD} whitespace-nowrap`}>
                            {renderReworkModeBadge(job.mode)}
                          </td>
                          <td className={`${TD} whitespace-nowrap font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300`}>
                            {job.before_score ?? '—'} →{' '}
                            <span className={job.after_score && job.after_score >= 85 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                              {job.after_score ?? '—'}
                            </span>
                          </td>
                          <td className={`${TD} whitespace-nowrap`}>
                            {renderStatusBadge(job.status)}
                          </td>
                          <td className={`${TD} whitespace-nowrap text-[11px] text-slate-500 dark:text-slate-400 tabular-nums`}>
                            <div>建：{formatUtcTimestamp(job.created_at)}</div>
                            <div>终：{formatUtcTimestamp(job.finished_at)}</div>
                          </td>
                          <td className={`${TD} whitespace-nowrap text-right`}>
                            {job.hotspot_id ? (
                              <Link
                                to={`/hotspots/${job.hotspot_id}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-sky-50 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/25 text-[11px] font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 no-underline hover:no-underline"
                              >
                                查看 #{job.hotspot_id}
                                <ExternalLink className="w-3 h-3" />
                              </Link>
                            ) : (
                              <span className="text-[11px] text-slate-400">待发布草稿</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}

          {/* Tab 3: Quality Audit & Batch Rework */}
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

                  {auditTotalPages > 1 && (
                    <div className="p-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-center gap-2 text-xs">
                      <button
                        type="button"
                        disabled={auditPage <= 1}
                        onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 disabled:opacity-40"
                      >
                        上一页
                      </button>
                      <span className="text-slate-500 tabular-nums">
                        第 {auditPage} / {auditTotalPages} 页
                      </span>
                      <button
                        type="button"
                        disabled={auditPage >= auditTotalPages}
                        onClick={() => setAuditPage((p) => Math.min(auditTotalPages, p + 1))}
                        className="px-3 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 disabled:opacity-40"
                      >
                        下一页
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default PipelineMonitor;
