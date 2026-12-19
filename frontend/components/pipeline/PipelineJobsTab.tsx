import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import { TH, TD } from '../../constants';
import { PipelineJobItem } from '../../api/adminOps';
import { AdminEmptyState } from '../admin/AdminPrimitives';
import {
  formatSlotTime,
  formatUtcTimestamp,
  renderStatusBadge,
  ReworkModalTarget,
  StatusFilter,
} from './pipelineUtils';

interface PipelineJobsTabProps {
  todayJobsList: PipelineJobItem[];
  allRecentJobsList: PipelineJobItem[];
  jobScope: 'today' | 'recent';
  onJobScopeChange: (scope: 'today' | 'recent') => void;
  selectedJobIds: number[];
  setSelectedJobIds: React.Dispatch<React.SetStateAction<number[]>>;
  requeueingId: number | null;
  batchRequeueing: boolean;
  onRequeue: (job: PipelineJobItem) => void;
  onBatchRequeue: (jobIds?: number[]) => void;
  onOpenReworkModal: (target: ReworkModalTarget) => void;
}

const STATUS_TABS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'running', label: '生成中' },
  { key: 'polishing', label: '待精修' },
  { key: 'pending', label: '待执行' },
  { key: 'done', label: '已完成' },
  { key: 'failed', label: '失败' },
];

const PipelineJobsTab: React.FC<PipelineJobsTabProps> = React.memo(
  ({
    todayJobsList,
    allRecentJobsList,
    jobScope,
    onJobScopeChange,
    selectedJobIds,
    setSelectedJobIds,
    requeueingId,
    batchRequeueing,
    onRequeue,
    onBatchRequeue,
    onOpenReworkModal,
  }) => {
    const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
    const [jobSearch, setJobSearch] = useState('');
    const [expandedErrorIds, setExpandedErrorIds] = useState<Record<number, boolean>>({});

    const recentJobs = useMemo(
      () => (jobScope === 'today' && todayJobsList.length > 0 ? todayJobsList : allRecentJobsList),
      [jobScope, todayJobsList, allRecentJobsList]
    );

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

    const toggleErrorExpand = (jobId: number) => {
      setExpandedErrorIds((prev) => ({ ...prev, [jobId]: !prev[jobId] }));
    };

    return (
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 overflow-hidden">
        <div className="p-4 border-b border-slate-200/80 dark:border-slate-800 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {STATUS_TABS.map((tab) => (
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
                  onClick={() => onJobScopeChange('today')}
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
                  onClick={() => onJobScopeChange('recent')}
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
                onClick={() => onBatchRequeue()}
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
                    onClick={() => onBatchRequeue(selectedFailedJobIds)}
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
                      onOpenReworkModal({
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
                                    onOpenReworkModal({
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
                                  onClick={() => onRequeue(job)}
                                  className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
                                >
                                  <RotateCcw className={`w-3 h-3 ${isRequeueing ? 'animate-spin' : ''}`} />
                                  {isRequeueing ? '入队中…' : '重入队列'}
                                </button>
                                <button
                                  type="button"
                                  disabled={Boolean(job.has_active_rework)}
                                  onClick={() =>
                                    onOpenReworkModal({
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
    );
  }
);

PipelineJobsTab.displayName = 'PipelineJobsTab';
export default PipelineJobsTab;
