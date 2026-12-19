import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import {
  batchRequeuePipelineJobs,
  batchRequeueReworkJobs,
  extractApiError,
  getPipelineOverview,
  PipelineJobItem,
  PipelineOverview,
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
  AdminPageHeader,
  AdminTabs,
} from '../components/admin/AdminPrimitives';
import { Skeleton } from '../components/Skeleton';
import QualityRadarPanel from './admin/QualityRadarPanel';
import { MonitorTab, ReworkModalTarget } from '../components/pipeline/pipelineUtils';
import PipelineOverviewCards from '../components/pipeline/PipelineOverviewCards';
import PipelineJobsTab from '../components/pipeline/PipelineJobsTab';
import PipelineReworkTab from '../components/pipeline/PipelineReworkTab';
import PipelineAuditTab from '../components/pipeline/PipelineAuditTab';
import ReworkModal from '../components/pipeline/ReworkModal';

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
    return () => {
      document.title = prev;
    };
  }, []);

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

  const handleRequeue = useCallback(
    async (job: PipelineJobItem) => {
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
    },
    [fetchOverview, showToast]
  );

  const handleBatchRequeueRecent = useCallback(
    async (jobIds?: number[]) => {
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
    },
    [fetchOverview, showToast]
  );

  const handleQuickRetryRework = useCallback(
    async (job: ReworkJobItem) => {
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
    },
    [fetchOverview, showToast]
  );

  const handleRetryAllFailedReworks = useCallback(async () => {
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
  }, [fetchOverview, showToast]);

  const openReworkModal = useCallback((target: ReworkModalTarget) => {
    setReworkModal(target);
    setModalMode(target.defaultMode);
    setModalInstruction(target.defaultInstruction || '');
  }, []);

  const handleSubmitReworkModal = useCallback(async () => {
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
  }, [fetchOverview, modalInstruction, modalMode, reworkModal, showToast]);

  const handleSilentRefresh = useCallback(() => {
    void fetchOverview(true);
  }, [fetchOverview]);

  const todayJobsList = data?.today_jobs || [];
  const allRecentJobsList = data?.recent_jobs || [];
  const recentJobsCount = useMemo(
    () => (jobScope === 'today' && todayJobsList.length > 0 ? todayJobsList.length : allRecentJobsList.length),
    [jobScope, todayJobsList.length, allRecentJobsList.length]
  );
  const recentReworkJobs: ReworkJobItem[] = data?.recent_rework_jobs || [];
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
  const dailyQuota = data?.daily_quota || 50;
  const scheduleWindow = data?.schedule_window || '00:30–23:30 CST';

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
              onClick={handleSilentRefresh}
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
          <PipelineOverviewCards data={data} isDark={theme === 'dark'} />

          <AdminTabs
            activeId={activeTab}
            onChange={(id) => setActiveTab(id as MonitorTab)}
            items={[
              {
                id: 'jobs',
                label: '生产排期队列',
                icon: <Activity className="w-3.5 h-3.5" />,
                count: recentJobsCount,
              },
              {
                id: 'rework',
                label:
                  reworkCounts.failed > 0
                    ? `精修与旧文翻新队列（失败 ${reworkCounts.failed}）`
                    : '精修与旧文翻新队列',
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

          {activeTab === 'jobs' && (
            <PipelineJobsTab
              todayJobsList={todayJobsList}
              allRecentJobsList={allRecentJobsList}
              jobScope={jobScope}
              onJobScopeChange={setJobScope}
              selectedJobIds={selectedJobIds}
              setSelectedJobIds={setSelectedJobIds}
              requeueingId={requeueingId}
              batchRequeueing={batchRequeueing}
              onRequeue={(job) => void handleRequeue(job)}
              onBatchRequeue={(ids) => void handleBatchRequeueRecent(ids)}
              onOpenReworkModal={openReworkModal}
            />
          )}

          {activeTab === 'rework' && (
            <PipelineReworkTab
              recentReworkJobs={recentReworkJobs}
              reworkCounts={reworkCounts}
              dailyQuota={dailyQuota}
              selectedReworkIds={selectedReworkIds}
              setSelectedReworkIds={setSelectedReworkIds}
              requeueingReworkId={requeueingReworkId}
              batchReworkRetrying={batchReworkRetrying}
              onQuickRetryRework={(job) => void handleQuickRetryRework(job)}
              onRetryAllFailedReworks={() => void handleRetryAllFailedReworks()}
              onOpenReworkModal={openReworkModal}
            />
          )}

          {activeTab === 'radar' && <QualityRadarPanel onDispatched={handleSilentRefresh} />}

          {activeTab === 'audit' && (
            <PipelineAuditTab
              onSummaryChange={setAuditSummary}
              onDispatched={handleSilentRefresh}
            />
          )}
        </>
      )}

      <ReworkModal
        target={reworkModal}
        mode={modalMode}
        instruction={modalInstruction}
        submitting={modalSubmitting}
        onModeChange={setModalMode}
        onInstructionChange={setModalInstruction}
        onClose={() => setReworkModal(null)}
        onSubmit={() => void handleSubmitReworkModal()}
      />
    </div>
  );
};

export default PipelineMonitor;
