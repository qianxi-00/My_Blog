import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity, Download, FileJson, RefreshCw, Search, ShieldAlert, ShieldCheck, Wrench, X,
} from 'lucide-react';
import {
  batchRequeuePipelineJobs, batchRequeueReworkJobs, extractApiError, getPipelineOverview,
  PipelineJobItem, PipelineOverview, QualityAuditSummary, requeuePipelineJob, requeueReworkJob,
  ReworkJobItem, ReworkMode, reworkPipelineJob,
} from '../api/adminOps';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../components/Toast';
import { AdminBadge, AdminPageHeader, AdminTabs } from '../components/admin/AdminPrimitives';
import { Skeleton } from '../components/Skeleton';
import QualityRadarPanel from './admin/QualityRadarPanel';
import { MonitorTab, ReworkModalTarget } from '../components/pipeline/pipelineUtils';
import PipelineOverviewCards from '../components/pipeline/PipelineOverviewCards';
import PipelineJobsTab from '../components/pipeline/PipelineJobsTab';
import PipelineReworkTab from '../components/pipeline/PipelineReworkTab';
import PipelineAuditTab from '../components/pipeline/PipelineAuditTab';
import ReworkModal from '../components/pipeline/ReworkModal';

export type PipelineQuickStatus = 'all' | 'pending' | 'running' | 'polishing' | 'done' | 'failed';

export interface PipelineBatchTelemetry {
  total: number; doneCount: number; failedCount: number; polishingCount: number;
  runningCount: number; pendingCount: number;
  passRatePct: number | null; avgReviewScore: number | null; scoredCount: number; polishingRatioPct: number;
}

export interface PipelineDiagnosticSnapshot {
  generated_at: string; today_cst: string; daily_quota: number; schedule_window: string;
  scope: 'today' | 'recent'; filters: { keyword: string; status: PipelineQuickStatus };
  today_counts: PipelineOverview['today_counts']; all_job_counts: PipelineOverview['all_job_counts'];
  bank_counts: PipelineOverview['bank_counts']; rework_counts: NonNullable<PipelineOverview['rework_counts']>;
  telemetry: PipelineBatchTelemetry; daily_7d: PipelineOverview['daily_7d'];
  notable_jobs: Array<{ id: number; topic_id: number; title: string; status: string; review_score?: number | null; error?: string | null }>;
}

const QUICK_STATUS_OPTIONS: Array<{ key: PipelineQuickStatus; label: string }> = [
  { key: 'all', label: '全部状态' }, { key: 'running', label: '生成中' }, { key: 'polishing', label: '待精修' },
  { key: 'pending', label: '待执行' }, { key: 'done', label: '已完成' }, { key: 'failed', label: '失败' },
];

const isPolishingStatus = (status?: string): boolean => status === 'polishing' || status === 'polish_pending';

export function filterPipelineJobs(jobs: PipelineJobItem[], keyword: string, status: PipelineQuickStatus): PipelineJobItem[] {
  const q = keyword.trim().toLowerCase();
  return jobs.filter((job) => {
    if (status !== 'all') {
      if (status === 'polishing' ? !isPolishingStatus(job.status) : job.status !== status) return false;
    }
    if (!q) return true;
    return String(job.id).includes(q) || String(job.topic_id).includes(q) ||
      (job.title || '').toLowerCase().includes(q) || (job.error || '').toLowerCase().includes(q) ||
      (job.worker || '').toLowerCase().includes(q);
  });
}

export function computePipelineBatchTelemetry(jobs: PipelineJobItem[]): PipelineBatchTelemetry {
  let doneCount = 0, failedCount = 0, polishingCount = 0, runningCount = 0, pendingCount = 0, scoreSum = 0, scoredCount = 0;
  for (const job of jobs) {
    if (job.status === 'done') doneCount += 1;
    else if (job.status === 'failed') failedCount += 1;
    else if (isPolishingStatus(job.status)) polishingCount += 1;
    else if (job.status === 'running') runningCount += 1;
    else if (job.status === 'pending') pendingCount += 1;
    if (typeof job.review_score === 'number' && Number.isFinite(job.review_score)) { scoreSum += job.review_score; scoredCount += 1; }
  }
  const total = jobs.length;
  const evaluated = doneCount + failedCount + polishingCount;
  return {
    total, doneCount, failedCount, polishingCount, runningCount, pendingCount,
    passRatePct: evaluated > 0 ? Math.round((doneCount / evaluated) * 1000) / 10 : null,
    avgReviewScore: scoredCount > 0 ? Math.round((scoreSum / scoredCount) * 10) / 10 : null,
    scoredCount,
    polishingRatioPct: total > 0 ? Math.round((polishingCount / total) * 1000) / 10 : 0,
  };
}

export function buildPipelineDiagnosticSnapshot(params: {
  data: PipelineOverview; jobs: PipelineJobItem[]; scope: 'today' | 'recent';
  keyword: string; status: PipelineQuickStatus; generatedAt?: Date;
}): PipelineDiagnosticSnapshot {
  const { data, jobs, scope, keyword, status, generatedAt } = params;
  const rework_counts = data.rework_counts || { pending: 0, running: 0, done: 0, failed: 0, legacy_auto_today: 0, legacy_auto_cap: 10 };
  const notable_jobs = jobs
    .filter((j) => j.status === 'failed' || isPolishingStatus(j.status) || Boolean(j.error))
    .slice(0, 20)
    .map((j) => ({ id: j.id, topic_id: j.topic_id, title: j.title, status: j.status, review_score: j.review_score ?? null, error: j.error ?? null }));
  return {
    generated_at: (generatedAt ?? new Date()).toISOString(),
    today_cst: data.today_cst || '—',
    daily_quota: data.daily_quota || 50,
    schedule_window: data.schedule_window || '00:30–23:30 CST',
    scope, filters: { keyword: keyword.trim(), status },
    today_counts: data.today_counts, all_job_counts: data.all_job_counts, bank_counts: data.bank_counts,
    rework_counts, telemetry: computePipelineBatchTelemetry(jobs), daily_7d: data.daily_7d || [], notable_jobs,
  };
}

export function compilePipelineDiagnosticMarkdown(snapshot: PipelineDiagnosticSnapshot): string {
  const { telemetry: t, today_counts: tc, bank_counts: bc, rework_counts: rc } = snapshot;
  const filterDesc = `筛选状态：\`${snapshot.filters.status}\`${snapshot.filters.keyword ? `，关键词：\`${snapshot.filters.keyword}\`` : ''}`;
  const notableSection = snapshot.notable_jobs.length > 0
    ? [
      '| Job | 状态 | 审稿分 | 标题 | 摘要/错误 |', '|---|---|---|---|---|',
      ...snapshot.notable_jobs.map((j) => {
        const title = (j.title || `选题 #${j.topic_id}`).replace(/\|/g, '\\|');
        const err = (j.error || '—').replace(/\s+/g, ' ').replace(/\|/g, '\\|').slice(0, 120);
        return `| #${j.id} | ${j.status} | ${typeof j.review_score === 'number' ? j.review_score : '—'} | ${title} | ${err} |`;
      }),
    ].join('\n')
    : '当前筛选范围内无失败或待精修异常任务。';

  return [
    `# 高产热点流水线运行诊断快照 (${snapshot.today_cst})`, '',
    `- **生成时间**：${snapshot.generated_at}`,
    `- **排期窗口**：${snapshot.schedule_window} · 日配额 ${snapshot.daily_quota} 篇`,
    `- **统计范围**：${snapshot.scope === 'today' ? '今日排期' : '近期全部'}（${filterDesc}）`, '',
    '## 核心质量与产能遥测', '',
    '| 指标 | 数值 | 说明 |', '|---|---|---|',
    `| 过审率 | ${t.passRatePct !== null ? `${t.passRatePct}%` : '—'} | 已完成 ${t.doneCount} / 已评审 ${t.doneCount + t.failedCount + t.polishingCount} |`,
    `| 平均审稿分 | ${t.avgReviewScore !== null ? `${t.avgReviewScore} 分` : '—'} | 含分数样本 ${t.scoredCount} 篇 |`,
    `| 待精修占比 | ${t.polishingRatioPct}% | 待精修 ${t.polishingCount} / 当前批次 ${t.total} |`,
    `| 今日排期进度 | ${tc.done} / ${snapshot.daily_quota} | 运行中 ${tc.running} · 待执行 ${tc.pending} · 失败 ${tc.failed} |`,
    `| 选题池余量 | ${bc.pending} 篇可用 | 已消费 ${bc.used} · 总入库 ${bc.total} |`,
    `| 精修与旧文翻新 | 今日自动 ${rc.legacy_auto_today}/${rc.legacy_auto_cap} | 待跑 ${rc.pending} · 运行 ${rc.running} · 失败 ${rc.failed} |`, '',
    '## 异常与待精修任务诊断明细', '', notableSection, '',
  ].join('\n');
}

const triggerDownload = (filename: string, content: string, mime: string): void => {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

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
  const [quickKeyword, setQuickKeyword] = useState('');
  const [quickStatus, setQuickStatus] = useState<PipelineQuickStatus>('all');
  const [requeueingId, setRequeueingId] = useState<number | null>(null);
  const [batchRequeueing, setBatchRequeueing] = useState(false);
  const [selectedJobIds, setSelectedJobIds] = useState<number[]>([]);
  const [requeueingReworkId, setRequeueingReworkId] = useState<number | null>(null);
  const [batchReworkRetrying, setBatchReworkRetrying] = useState(false);
  const [selectedReworkIds, setSelectedReworkIds] = useState<number[]>([]);
  const [reworkModal, setReworkModal] = useState<ReworkModalTarget | null>(null);
  const [modalMode, setModalMode] = useState<ReworkMode>('admin_polish');
  const [modalInstruction, setModalInstruction] = useState('');
  const [modalSubmitting, setModalSubmitting] = useState(false);
  const [auditSummary, setAuditSummary] = useState<QualityAuditSummary | null>(null);

  useEffect(() => {
    const prev = document.title;
    document.title = '高产热点流水线监控 · DevLog';
    return () => { document.title = prev; };
  }, []);

  const fetchOverview = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true); else setLoading(true);
    try {
      setData(await getPipelineOverview()); setLastUpdated(new Date());
    } catch (err) {
      if (!silent) showToast(extractApiError(err, '获取流水线状态失败'), 'error');
    } finally {
      setLoading(false); setRefreshing(false);
    }
  }, [showToast]);

  useEffect(() => { void fetchOverview(false); }, [fetchOverview]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => { void fetchOverview(true); }, 30_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, fetchOverview]);

  const handleRequeue = useCallback(async (job: PipelineJobItem) => {
    setRequeueingId(job.id);
    try {
      await requeuePipelineJob(job.id);
      showToast(`任务 #${job.id} 已重新加入待执行队列`, 'success');
      await fetchOverview(true);
    } catch (err) { showToast(extractApiError(err, '重入队列失败'), 'error'); }
    finally { setRequeueingId(null); }
  }, [fetchOverview, showToast]);

  const handleBatchRequeueRecent = useCallback(async (jobIds?: number[]) => {
    setBatchRequeueing(true);
    try {
      const res = await batchRequeuePipelineJobs(jobIds?.length ? { job_ids: jobIds } : {});
      showToast(res.message || `已批量重入 ${res.requeued_count} 条近期失败任务`, 'success');
      if (jobIds?.length) setSelectedJobIds([]);
      await fetchOverview(true);
    } catch (err) { showToast(extractApiError(err, '批量重入失败任务出错'), 'error'); }
    finally { setBatchRequeueing(false); }
  }, [fetchOverview, showToast]);

  const handleQuickRetryRework = useCallback(async (job: ReworkJobItem) => {
    setRequeueingReworkId(job.id);
    try {
      const res = await requeueReworkJob(job.id);
      showToast(res.message || `精修任务 #${job.id} 已重置并重新入队`, 'success');
      await fetchOverview(true);
    } catch (err) { showToast(extractApiError(err, '重试精修任务失败'), 'error'); }
    finally { setRequeueingReworkId(null); }
  }, [fetchOverview, showToast]);

  const handleRetryAllFailedReworks = useCallback(async () => {
    setBatchReworkRetrying(true);
    try {
      const res = await batchRequeueReworkJobs({ only_failed: true });
      showToast(res.message || `已重入 ${res.requeued_count} 条失败精修任务`, 'success');
      await fetchOverview(true);
    } catch (err) { showToast(extractApiError(err, '批量重试失败精修出错'), 'error'); }
    finally { setBatchReworkRetrying(false); }
  }, [fetchOverview, showToast]);

  const openReworkModal = useCallback((target: ReworkModalTarget) => {
    setReworkModal(target); setModalMode(target.defaultMode); setModalInstruction(target.defaultInstruction || '');
  }, []);

  const handleSubmitReworkModal = useCallback(async () => {
    if (!reworkModal) return;
    setModalSubmitting(true);
    const instruction = modalInstruction.trim() || undefined;
    try {
      if (reworkModal.kind === 'pipeline_job' && reworkModal.id) {
        const res = await reworkPipelineJob(reworkModal.id, { mode: modalMode, instruction });
        showToast(res.message || '已送入精修/回炉队列', 'success');
      } else if (reworkModal.kind === 'rework_job' && reworkModal.id) {
        const res = await requeueReworkJob(reworkModal.id, { mode: modalMode, instruction });
        showToast(res.message || '已重新加入精修/回炉队列', 'success');
      } else if (reworkModal.kind === 'batch_pipeline' && reworkModal.ids?.length) {
        let okCount = 0, skipCount = 0;
        for (const jid of reworkModal.ids) {
          try { const res = await reworkPipelineJob(jid, { mode: modalMode, instruction }); if (res.deduped) skipCount += 1; else okCount += 1; }
          catch { skipCount += 1; }
        }
        showToast(`批量入炉完成：成功 ${okCount} 篇${skipCount > 0 ? `，跳过 ${skipCount} 篇` : ''}`, okCount > 0 ? 'success' : 'info');
        setSelectedJobIds([]);
      } else if (reworkModal.kind === 'batch_rework' && reworkModal.ids?.length) {
        const res = await batchRequeueReworkJobs({ rework_ids: reworkModal.ids, mode: modalMode, instruction });
        showToast(res.message || '已批量入炉精修', 'success');
        setSelectedReworkIds([]);
      }
      setReworkModal(null); await fetchOverview(true);
    } catch (err) { showToast(extractApiError(err, '提交返稿回炉精修失败'), 'error'); }
    finally { setModalSubmitting(false); }
  }, [fetchOverview, modalInstruction, modalMode, reworkModal, showToast]);

  const handleSilentRefresh = useCallback(() => { void fetchOverview(true); }, [fetchOverview]);

  const todayJobsList = useMemo(() => data?.today_jobs || [], [data?.today_jobs]);
  const allRecentJobsList = useMemo(() => data?.recent_jobs || [], [data?.recent_jobs]);
  const filteredTodayJobs = useMemo(() => filterPipelineJobs(todayJobsList, quickKeyword, quickStatus), [todayJobsList, quickKeyword, quickStatus]);
  const filteredRecentJobs = useMemo(() => filterPipelineJobs(allRecentJobsList, quickKeyword, quickStatus), [allRecentJobsList, quickKeyword, quickStatus]);
  const activeBatchJobs = useMemo(
    () => (jobScope === 'today' && todayJobsList.length > 0 ? filteredTodayJobs : filteredRecentJobs),
    [jobScope, todayJobsList.length, filteredTodayJobs, filteredRecentJobs]
  );
  const batchTelemetry = useMemo(() => computePipelineBatchTelemetry(activeBatchJobs), [activeBatchJobs]);

  const handleExportDiagnostics = useCallback((format: 'md' | 'json') => {
    if (!data) { showToast('暂无可导出的流水线运行数据', 'info'); return; }
    const snapshot = buildPipelineDiagnosticSnapshot({ data, jobs: activeBatchJobs, scope: jobScope, keyword: quickKeyword, status: quickStatus });
    const stamp = (data.today_cst || new Date().toISOString().slice(0, 10)).replace(/[^0-9-]/g, '');
    if (format === 'json') {
      triggerDownload(`pipeline-diagnostics-${stamp}.json`, JSON.stringify(snapshot, null, 2), 'application/json;charset=utf-8');
      showToast('已导出流水线运行诊断快照 (.json)', 'success');
    } else {
      triggerDownload(`pipeline-diagnostics-${stamp}.md`, compilePipelineDiagnosticMarkdown(snapshot), 'text/markdown;charset=utf-8');
      showToast('已导出流水线运行诊断快照 (.md)', 'success');
    }
  }, [data, activeBatchJobs, jobScope, quickKeyword, quickStatus, showToast]);

  const recentReworkJobs: ReworkJobItem[] = data?.recent_rework_jobs || [];
  const reworkCounts = data?.rework_counts || { pending: 0, running: 0, done: 0, failed: 0, legacy_auto_today: 0, legacy_auto_cap: 10 };
  const reworkTotalCount = reworkCounts.pending + reworkCounts.running + reworkCounts.done + reworkCounts.failed;
  const dailyQuota = data?.daily_quota || 50;
  const scheduleWindow = data?.schedule_window || '00:30–23:30 CST';
  const hasQuickFilter = Boolean(quickKeyword.trim() || quickStatus !== 'all');

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <AdminPageHeader
        title="高产热点流水线监控"
        subtitle="全天 24h 排期监控、一期教学专栏进度、精修/旧文翻新队列与历史低质文章体检工作台"
        badge={
          <div className="flex flex-wrap items-center gap-1.5">
            <AdminBadge tone="sky" size="xs">CST {data?.today_cst || '—'}</AdminBadge>
            <AdminBadge tone="slate" size="xs">{scheduleWindow} · {dailyQuota} 篇/日</AdminBadge>
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {lastUpdated && <span className="hidden md:inline text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">更新于 {lastUpdated.toLocaleTimeString('zh-CN')}</span>}
            <button type="button" disabled={!data} data-testid="pipeline-export-md-btn" onClick={() => handleExportDiagnostics('md')}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-sky-50/80 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/30 text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 disabled:opacity-45 transition-colors">
              <Download className="w-3.5 h-3.5" />📋 导出运行诊断快照 (.md)
            </button>
            <button type="button" disabled={!data} data-testid="pipeline-export-json-btn" onClick={() => handleExportDiagnostics('json')}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 transition-colors">
              <FileJson className="w-3.5 h-3.5" />快照 (.json)
            </button>
            <button type="button" onClick={() => setAutoRefresh((v) => !v)}
              className={`inline-flex items-center gap-2 h-9 px-3 rounded-lg border text-xs font-medium transition-colors ${autoRefresh ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/30 text-emerald-700 dark:text-emerald-300' : 'bg-white dark:bg-slate-900 border-slate-200/85 dark:border-slate-800 text-slate-500 dark:text-slate-400'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${autoRefresh ? 'bg-emerald-500 animate-pulse motion-reduce:animate-none' : 'bg-slate-400'}`} />自动刷新 30s
            </button>
            <button type="button" onClick={handleSilentRefresh} disabled={refreshing}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors">
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />刷新
            </button>
          </div>
        }
      />

      {loading ? (
        <div className="space-y-5" aria-busy="true" aria-label="加载流水线数据">
          <Skeleton className="h-32 rounded-xl" />
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-24 rounded-xl" />)}</div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5"><Skeleton className="lg:col-span-7 h-72 rounded-xl" /><Skeleton className="lg:col-span-5 h-72 rounded-xl" /></div>
        </div>
      ) : (
        <>
          <PipelineOverviewCards data={data} isDark={theme === 'dark'} />

          <section data-testid="pipeline-quick-bar" className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-3">
            <div data-testid="pipeline-telemetry-pills" className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border font-medium ${batchTelemetry.passRatePct !== null && batchTelemetry.passRatePct >= 85 ? 'border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-amber-200/80 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
                过审率 <strong>{batchTelemetry.passRatePct !== null ? `${batchTelemetry.passRatePct}%` : '—'}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/80 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 font-medium">
                平均审稿分 <strong>{batchTelemetry.avgReviewScore !== null ? `${batchTelemetry.avgReviewScore} 分` : '—'}</strong>
                <span className="text-[10.5px] opacity-75">({batchTelemetry.scoredCount} 篇)</span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 font-medium">
                待精修占比 <strong>{batchTelemetry.polishingRatioPct}%</strong>
                <span className="text-[10.5px] opacity-75">({batchTelemetry.polishingCount}/{batchTelemetry.total})</span>
              </span>
              {hasQuickFilter && (
                <button type="button" onClick={() => { setQuickKeyword(''); setQuickStatus('all'); }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800">
                  <X className="w-3 h-3" />重置快筛
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="任务状态瞬时快筛">
                {QUICK_STATUS_OPTIONS.map((opt) => (
                  <button key={opt.key} type="button" data-testid={`pipeline-quick-status-${opt.key}`} onClick={() => setQuickStatus(opt.key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${quickStatus === opt.key ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 border-slate-900 dark:border-slate-100' : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-sky-400'}`}>
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input type="text" value={quickKeyword} onChange={(e) => setQuickKeyword(e.target.value)}
                  data-testid="pipeline-quick-search" placeholder="快筛任务标题 / Job ID / 错误…"
                  className="w-full h-8 pl-8 pr-7 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500" />
                {quickKeyword && (
                  <button type="button" onClick={() => setQuickKeyword('')} aria-label="清空任务搜索" className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>
          </section>

          <AdminTabs
            activeId={activeTab}
            onChange={(id) => setActiveTab(id as MonitorTab)}
            items={[
              { id: 'jobs', label: '生产排期队列', icon: <Activity className="w-3.5 h-3.5" />, count: activeBatchJobs.length },
              { id: 'rework', label: reworkCounts.failed > 0 ? `精修与旧文翻新队列（失败 ${reworkCounts.failed}）` : '精修与旧文翻新队列', icon: <Wrench className="w-3.5 h-3.5" />, count: reworkTotalCount },
              { id: 'radar', label: '反 Slop 质量雷达', icon: <ShieldCheck className="w-3.5 h-3.5" /> },
              { id: 'audit', label: '历史低质旧文体检', icon: <ShieldAlert className="w-3.5 h-3.5" />, count: auditSummary ? auditSummary.low_score_count : undefined },
            ]}
          />

          {activeTab === 'jobs' && (
            <PipelineJobsTab
              todayJobsList={filteredTodayJobs} allRecentJobsList={filteredRecentJobs}
              jobScope={jobScope} onJobScopeChange={setJobScope}
              selectedJobIds={selectedJobIds} setSelectedJobIds={setSelectedJobIds}
              requeueingId={requeueingId} batchRequeueing={batchRequeueing}
              onRequeue={(job) => void handleRequeue(job)}
              onBatchRequeue={(ids) => void handleBatchRequeueRecent(ids)}
              onOpenReworkModal={openReworkModal}
            />
          )}
          {activeTab === 'rework' && (
            <PipelineReworkTab
              recentReworkJobs={recentReworkJobs} reworkCounts={reworkCounts} dailyQuota={dailyQuota}
              selectedReworkIds={selectedReworkIds} setSelectedReworkIds={setSelectedReworkIds}
              requeueingReworkId={requeueingReworkId} batchReworkRetrying={batchReworkRetrying}
              onQuickRetryRework={(job) => void handleQuickRetryRework(job)}
              onRetryAllFailedReworks={() => void handleRetryAllFailedReworks()}
              onOpenReworkModal={openReworkModal}
            />
          )}
          {activeTab === 'radar' && <QualityRadarPanel onDispatched={handleSilentRefresh} />}
          {activeTab === 'audit' && <PipelineAuditTab onSummaryChange={setAuditSummary} onDispatched={handleSilentRefresh} />}
        </>
      )}

      <ReworkModal
        target={reworkModal} mode={modalMode} instruction={modalInstruction} submitting={modalSubmitting}
        onModeChange={setModalMode} onInstructionChange={setModalInstruction}
        onClose={() => setReworkModal(null)} onSubmit={() => void handleSubmitReworkModal()}
      />
    </div>
  );
};

export default PipelineMonitor;
