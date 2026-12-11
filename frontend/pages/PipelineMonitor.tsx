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
  XCircle,
} from 'lucide-react';
import { TH, TD } from '../constants';
import {
  extractApiError,
  getPipelineOverview,
  PipelineJobItem,
  PipelineOverview,
  requeuePipelineJob,
} from '../api/adminOps';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../components/Toast';
import { Skeleton } from '../components/Skeleton';

type StatusFilter = 'all' | 'running' | 'pending' | 'done' | 'failed';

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

const PipelineMonitor: React.FC = () => {
  const { theme } = useTheme();
  const { showToast } = useToast();

  const [data, setData] = useState<PipelineOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [jobSearch, setJobSearch] = useState('');
  const [expandedErrorIds, setExpandedErrorIds] = useState<Record<number, boolean>>({});
  const [requeueingId, setRequeueingId] = useState<number | null>(null);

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

  const filterCounts = useMemo(() => {
    const counts = { all: recentJobs.length, running: 0, pending: 0, done: 0, failed: 0 };
    for (const j of recentJobs) {
      if (j.status === 'running') counts.running += 1;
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

  const dailyQuota = data?.daily_quota || 42;
  const todayCounts = data?.today_counts || { pending: 0, running: 0, done: 0, failed: 0, total: 0 };
  const allCounts = data?.all_job_counts || { pending: 0, running: 0, done: 0, failed: 0 };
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
              08:00–23:00 CST · {dailyQuota} 篇/日
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            arXiv 选题库库存、今日排期槽位执行进度、7 日产能趋势与失败任务一键重入队列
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
                  今日高产配额进度（08:00–23:00 CST 按槽位发布）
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

          {/* 4 Status KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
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
                历史失败 {allCounts.failed}（可一键重入）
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

          {/* Filterable Recent Jobs Table */}
          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
            <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { key: 'all', label: '全部' },
                    { key: 'running', label: '生成中' },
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

              <div className="relative w-full md:w-64">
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
        </>
      )}
    </div>
  );
};

export default PipelineMonitor;
