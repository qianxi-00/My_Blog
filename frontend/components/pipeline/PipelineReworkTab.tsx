import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  RotateCcw,
  Search,
  Sparkles,
} from 'lucide-react';
import { ReworkJobItem } from '../../api/adminOps';
import {
  formatUtcTimestamp,
  renderReworkModeBadge,
  renderStatusBadge,
  ReworkModalTarget,
  ReworkStatusFilter,
} from './pipelineUtils';

interface ReworkCountsSummary {
  pending: number;
  running: number;
  done: number;
  failed: number;
  legacy_auto_today: number;
  legacy_auto_cap: number;
}

interface PipelineReworkTabProps {
  recentReworkJobs: ReworkJobItem[];
  reworkCounts: ReworkCountsSummary;
  dailyQuota: number;
  selectedReworkIds: number[];
  setSelectedReworkIds: React.Dispatch<React.SetStateAction<number[]>>;
  requeueingReworkId: number | null;
  batchReworkRetrying: boolean;
  onQuickRetryRework: (job: ReworkJobItem) => void;
  onRetryAllFailedReworks: () => void;
  onOpenReworkModal: (target: ReworkModalTarget) => void;
}

const REWORK_FILTER_OPTIONS: { key: ReworkStatusFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '待跑' },
  { key: 'running', label: '精修中' },
  { key: 'done', label: '已完成' },
  { key: 'failed', label: '失败' },
];

const PipelineReworkTab: React.FC<PipelineReworkTabProps> = React.memo(
  ({
    recentReworkJobs,
    reworkCounts,
    dailyQuota,
    selectedReworkIds,
    setSelectedReworkIds,
    requeueingReworkId,
    batchReworkRetrying,
    onQuickRetryRework,
    onRetryAllFailedReworks,
    onOpenReworkModal,
  }) => {
    const [reworkFilter, setReworkFilter] = useState<ReworkStatusFilter>('all');
    const [reworkSearch, setReworkSearch] = useState('');
    const [expandedReworkErrorIds, setExpandedReworkErrorIds] = useState<Record<number, boolean>>({});

    const reworkTotalCount =
      reworkCounts.pending + reworkCounts.running + reworkCounts.done + reworkCounts.failed;

    const reworkFilterCounts = useMemo(
      () => ({
        all: reworkTotalCount || recentReworkJobs.length,
        pending: reworkCounts.pending,
        running: reworkCounts.running,
        done: reworkCounts.done,
        failed: reworkCounts.failed,
      }),
      [reworkCounts, reworkTotalCount, recentReworkJobs.length]
    );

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

    const loadedDoneCount = useMemo(
      () => recentReworkJobs.filter((j) => j.status === 'done').length,
      [recentReworkJobs]
    );

    const selectableReworks = useMemo(
      () => filteredReworkJobs.filter((j) => j.status === 'failed' || (j.status === 'done' && Boolean(j.hotspot_id))),
      [filteredReworkJobs]
    );

    const allFilteredReworksSelected =
      selectableReworks.length > 0 && selectableReworks.every((j) => selectedReworkIds.includes(j.id));

    const toggleReworkErrorExpand = (reworkId: number) => {
      setExpandedReworkErrorIds((prev) => ({ ...prev, [reworkId]: !prev[reworkId] }));
    };

    return (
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
                  onClick={onRetryAllFailedReworks}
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
              {REWORK_FILTER_OPTIONS.map((opt) => (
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
                    onOpenReworkModal({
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
                          <span
                            className={
                              job.after_score && job.after_score >= 85
                                ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                : ''
                            }
                          >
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
                                  onClick={() => onQuickRetryRework(job)}
                                  className="inline-flex items-center gap-1 h-7 px-2 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
                                >
                                  <RotateCcw className={`w-3 h-3 ${isRetrying ? 'animate-spin' : ''}`} />
                                  {isRetrying ? '重试中…' : '重试'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenReworkModal({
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
                                  onOpenReworkModal({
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
            {(reworkFilter === 'all' || reworkFilter === 'done') && reworkCounts.done > loadedDoneCount && (
              <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 dark:text-slate-500 text-center">
                已完成记录仅展示最近 {loadedDoneCount} / {reworkCounts.done} 条；全部待跑 / 精修中 / 失败任务均已完整加载
              </div>
            )}
          </div>
        )}
      </section>
    );
  }
);

PipelineReworkTab.displayName = 'PipelineReworkTab';
export default PipelineReworkTab;
