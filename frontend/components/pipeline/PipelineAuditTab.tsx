import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink, Search, Sparkles } from 'lucide-react';
import { TH, TD } from '../../constants';
import {
  batchReworkHotspots,
  extractApiError,
  getHotspotQualityAudit,
  QualityAuditFilter,
  QualityAuditItem,
  QualityAuditSummary,
  ReworkMode,
} from '../../api/adminOps';
import { useToast } from '../Toast';
import { AdminPagination } from '../admin/AdminPrimitives';
import { Skeleton } from '../Skeleton';

interface PipelineAuditTabProps {
  onSummaryChange: (summary: QualityAuditSummary | null) => void;
  onDispatched: () => void;
}

const PipelineAuditTab: React.FC<PipelineAuditTabProps> = React.memo(
  ({ onSummaryChange, onDispatched }) => {
    const { showToast } = useToast();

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
          const summary = res.summary || null;
          setAuditSummary(summary);
          onSummaryChange(summary);
        } catch (err) {
          showToast(extractApiError(err, '加载历史质量体检失败'), 'error');
        } finally {
          setAuditLoading(false);
        }
      },
      [auditFilter, auditPage, auditSearch, onSummaryChange, showToast]
    );

    useEffect(() => {
      void fetchQualityAudit(auditPage, auditFilter, auditSearch);
    }, [auditPage, auditFilter, fetchQualityAudit]);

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
        onDispatched();
        await fetchQualityAudit(auditPage, auditFilter, auditSearch);
      } catch (err) {
        showToast(extractApiError(err, '批量入炉精修失败'), 'error');
      } finally {
        setBatchReworking(false);
      }
    };

    return (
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
    );
  }
);

PipelineAuditTab.displayName = 'PipelineAuditTab';
export default PipelineAuditTab;
