import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Mail,
  MailCheck,
  MailX,
  RefreshCw,
  Search,
  Snowflake,
  Sparkles,
  Sun,
  Trash2,
  Users,
} from 'lucide-react';
import api from '../api/config';
import { extractApiError } from '../api/adminOps';
import {
  AdminBadge,
  AdminCard,
  AdminEmptyState,
  AdminPageHeader,
  AdminPagination,
  AdminStatCard,
  AdminTabs,
  AdminToolbar,
} from '../components/admin/AdminPrimitives';
import { useConfirm } from '../components/ConfirmDialog';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { TH, TD } from '../constants';

interface Subscriber {
  id: number;
  email: string;
  is_active: boolean;
  is_frozen: boolean;
  subscribed_at: string;
  unsubscribed_at?: string | null;
  frozen_at?: string | null;
}

type SubscriberFilter = 'all' | 'active' | 'frozen' | 'inactive';

const PAGE_SIZE = 20;

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const SubscriberManager: React.FC = () => {
  const { confirm, confirmDialog } = useConfirm();
  const { showToast } = useToast();

  useEffect(() => {
    const prevTitle = document.title;
    document.title = '订阅管理 · DevLog 后台';
    return () => {
      document.title = prevTitle;
    };
  }, []);

  const [subscribers, setSubscribers] = useState<Subscriber[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<SubscriberFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [page, setPage] = useState(1);
  const [actingId, setActingId] = useState<number | null>(null);
  const [batchActing, setBatchActing] = useState(false);

  const fetchSubscribers = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const response = await api.get<Subscriber[]>('/subscribers');
        setSubscribers(Array.isArray(response.data) ? response.data : []);
      } catch (error) {
        console.error('获取订阅者列表失败:', error);
        showToast(extractApiError(error, '获取订阅者列表失败'), 'error');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    void fetchSubscribers(false);
  }, [fetchSubscribers]);

  const stats = useMemo(() => {
    const now = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    let active = 0;
    let frozen = 0;
    let inactive = 0;
    let recent7d = 0;

    for (const s of subscribers) {
      if (!s.is_active) {
        inactive += 1;
      } else if (s.is_frozen) {
        frozen += 1;
      } else {
        active += 1;
      }
      const ts = new Date(s.subscribed_at).getTime();
      if (!Number.isNaN(ts) && now - ts <= sevenDaysMs) {
        recent7d += 1;
      }
    }

    return {
      total: subscribers.length,
      active,
      frozen,
      inactive,
      recent7d,
    };
  }, [subscribers]);

  const filteredSubscribers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return subscribers.filter((s) => {
      if (filter === 'active' && (!s.is_active || s.is_frozen)) return false;
      if (filter === 'frozen' && !(s.is_active && s.is_frozen)) return false;
      if (filter === 'inactive' && s.is_active) return false;
      if (q && !s.email.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [subscribers, filter, searchTerm]);

  useEffect(() => {
    setPage(1);
  }, [filter, searchTerm]);

  const pagedSubscribers = useMemo(() => {
    const start = (page - 1) * PAGE_SIZE;
    return filteredSubscribers.slice(start, start + PAGE_SIZE);
  }, [filteredSubscribers, page]);

  const handleDelete = async (id: number, email: string) => {
    const ok = await confirm({
      title: '删除订阅者',
      message: `确定要删除订阅者 ${email} 吗？删除后不可恢复。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;

    setActingId(id);
    try {
      await api.delete(`/subscribers/${id}`);
      setSubscribers((prev) => prev.filter((s) => s.id !== id));
      showToast('订阅者已删除', 'success');
    } catch (error) {
      showToast(extractApiError(error, '删除失败'), 'error');
    } finally {
      setActingId(null);
    }
  };

  const handleFreeze = async (subscriber: Subscriber) => {
    const action = subscriber.is_frozen ? '解冻' : '冻结';
    setActingId(subscriber.id);
    try {
      const response = await api.put<Subscriber>(
        `/subscribers/${subscriber.id}/freeze?frozen=${!subscriber.is_frozen}`,
      );
      setSubscribers((prev) =>
        prev.map((s) => (s.id === subscriber.id ? response.data : s)),
      );
      showToast(`${action}成功`, 'success');
    } catch (error) {
      showToast(extractApiError(error, `${action}失败`), 'error');
    } finally {
      setActingId(null);
    }
  };

  const handleFreezeAll = async (frozen: boolean) => {
    const action = frozen ? '冻结' : '解冻';
    if (frozen) {
      const ok = await confirm({
        title: '一键冻结全部活跃订阅者',
        message: '确定要冻结所有活跃订阅者吗？冻结期间将暂停对其发送新文章通知邮件。',
        confirmText: '全部冻结',
        danger: true,
      });
      if (!ok) return;
    }

    setBatchActing(true);
    try {
      const response = await api.put(`/subscribers/freeze-all?frozen=${frozen}`);
      showToast(response.data?.message || `${action}成功`, 'success');
      await fetchSubscribers(true);
    } catch (error) {
      showToast(extractApiError(error, `${action}失败`), 'error');
    } finally {
      setBatchActing(false);
    }
  };

  // Client-side RFC-4180 CSV download with UTF-8 BOM for Excel
  const handleExportActiveCsv = () => {
    const activeList = subscribers.filter((s) => s.is_active && !s.is_frozen);
    if (activeList.length === 0) {
      showToast('当前没有可导出的活跃订阅邮箱', 'info');
      return;
    }

    const header = ['id', 'email', 'status', 'subscribed_at'];
    const rows = activeList.map((s) => [
      escapeCsvCell(s.id),
      escapeCsvCell(s.email),
      escapeCsvCell('active'),
      escapeCsvCell(s.subscribed_at),
    ]);
    const csvContent =
      '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\r\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.setAttribute('download', `active-subscribers-${dateStamp}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`已导出 ${activeList.length} 条活跃订阅邮箱 CSV`, 'success');
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <AdminPageHeader
        title="订阅管理"
        subtitle="管理博客邮件订阅用户、批量投递冻结状态及活跃邮箱列表导出"
        badge={
          <AdminBadge tone="slate">
            {stats.active} / {stats.total} 活跃
          </AdminBadge>
        }
        actions={
          <>
            <button
              type="button"
              onClick={handleExportActiveCsv}
              disabled={stats.active === 0 || loading}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-45 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出活跃邮箱 CSV
            </button>
            <button
              type="button"
              onClick={() => void fetchSubscribers(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </>
        }
      />

      {/* 4 KPI Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <AdminStatCard
          label="总订阅数"
          value={stats.total.toLocaleString()}
          subtext={stats.frozen > 0 ? `含 ${stats.frozen} 位已冻结` : '全库订阅记录'}
          icon={<Users className="w-4 h-4" />}
          tone="default"
          active={filter === 'all'}
          onClick={() => setFilter('all')}
        />
        <AdminStatCard
          label="活跃订阅"
          value={stats.active.toLocaleString()}
          subtext={
            stats.total > 0
              ? `占比 ${Math.round((stats.active / stats.total) * 100)}%`
              : '可正常接收邮件'
          }
          icon={<MailCheck className="w-4 h-4" />}
          tone="emerald"
          active={filter === 'active'}
          onClick={() => setFilter('active')}
        />
        <AdminStatCard
          label="已退订"
          value={stats.inactive.toLocaleString()}
          subtext="用户主动退订"
          icon={<MailX className="w-4 h-4" />}
          tone="default"
          active={filter === 'inactive'}
          onClick={() => setFilter('inactive')}
        />
        <AdminStatCard
          label="近 7 日新增"
          value={stats.recent7d.toLocaleString()}
          subtext="过去 7 天新订阅邮箱"
          icon={<Sparkles className="w-4 h-4" />}
          tone="sky"
        />
      </div>

      {/* Filter Toolbar */}
      <AdminToolbar
        search={
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="搜索订阅邮箱…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full h-9 pl-8 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/85 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
            />
          </div>
        }
        filters={
          <AdminTabs
            activeId={filter}
            onChange={(id) => setFilter(id as SubscriberFilter)}
            items={[
              { id: 'all', label: '全部', count: stats.total },
              { id: 'active', label: '活跃', count: stats.active },
              { id: 'frozen', label: '已冻结', count: stats.frozen },
              { id: 'inactive', label: '已退订', count: stats.inactive },
            ]}
          />
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void handleFreezeAll(true)}
              disabled={stats.active === 0 || batchActing}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-sky-50 dark:bg-sky-500/10 border border-sky-200/80 dark:border-sky-500/25 text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-500/20 disabled:opacity-45 transition-colors"
              title="暂停向所有活跃订阅者发送通知邮件"
            >
              <Snowflake className="w-3.5 h-3.5" />
              一键冻结
            </button>
            <button
              type="button"
              onClick={() => void handleFreezeAll(false)}
              disabled={stats.frozen === 0 || batchActing}
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 disabled:opacity-45 transition-colors"
              title="恢复所有已冻结订阅者的邮件通知"
            >
              <Sun className="w-3.5 h-3.5" />
              一键解冻
            </button>
          </>
        }
      />

      {/* Subscriber Table */}
      <AdminCard padding="none" className="overflow-hidden">
        {loading ? (
          <div className="p-5 space-y-3" aria-busy="true">
            {Array.from({ length: 6 }).map((_, idx) => (
              <Skeleton key={idx} className="h-11 rounded-lg" />
            ))}
          </div>
        ) : filteredSubscribers.length === 0 ? (
          <AdminEmptyState
            icon={<Mail className="w-5 h-5" />}
            title={searchTerm ? '没有找到匹配的订阅邮箱' : '暂无订阅者记录'}
            description={
              searchTerm
                ? '请尝试调整搜索关键词或切换状态筛选'
                : '当读者在前台提交邮件订阅后，会在此统一展示'
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-200/80 dark:border-slate-800">
                  <tr>
                    <th className={TH}>邮箱地址</th>
                    <th className={TH}>状态</th>
                    <th className={TH}>订阅时间</th>
                    <th className={TH}>退订时间</th>
                    <th className={`${TH} text-right`}>操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {pagedSubscribers.map((subscriber) => {
                    const busy = actingId === subscriber.id;
                    return (
                      <tr
                        key={subscriber.id}
                        className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
                      >
                        <td className={TD}>
                          <div className="flex items-center gap-2.5">
                            <div className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 font-semibold text-xs shrink-0">
                              {subscriber.email.charAt(0).toUpperCase()}
                            </div>
                            <span className="font-mono text-xs font-medium text-slate-800 dark:text-slate-100">
                              {subscriber.email}
                            </span>
                          </div>
                        </td>
                        <td className={`${TD} whitespace-nowrap`}>
                          {!subscriber.is_active ? (
                            <AdminBadge tone="slate" dot size="xs">
                              已退订
                            </AdminBadge>
                          ) : subscriber.is_frozen ? (
                            <AdminBadge tone="sky" dot size="xs">
                              已冻结
                            </AdminBadge>
                          ) : (
                            <AdminBadge tone="emerald" dot size="xs">
                              活跃
                            </AdminBadge>
                          )}
                        </td>
                        <td className={`${TD} whitespace-nowrap text-slate-500 dark:text-slate-400 tabular-nums`}>
                          {formatDateTime(subscriber.subscribed_at)}
                        </td>
                        <td className={`${TD} whitespace-nowrap text-slate-500 dark:text-slate-400 tabular-nums`}>
                          {formatDateTime(subscriber.unsubscribed_at)}
                        </td>
                        <td className={`${TD} whitespace-nowrap text-right`}>
                          <div className="inline-flex items-center gap-1">
                            {subscriber.is_active && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleFreeze(subscriber)}
                                title={subscriber.is_frozen ? '解冻订阅者' : '冻结订阅者'}
                                className={`inline-flex items-center gap-1 h-7 px-2 rounded-md border text-[11px] font-medium transition-colors disabled:opacity-45 ${
                                  subscriber.is_frozen
                                    ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-200/80 dark:border-amber-500/25 text-amber-700 dark:text-amber-300 hover:bg-amber-100'
                                    : 'border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                                }`}
                              >
                                {subscriber.is_frozen ? (
                                  <>
                                    <Sun className="w-3 h-3" />
                                    解冻
                                  </>
                                ) : (
                                  <>
                                    <Snowflake className="w-3 h-3" />
                                    冻结
                                  </>
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDelete(subscriber.id, subscriber.email)}
                              title="删除订阅者"
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors disabled:opacity-45"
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

            <AdminPagination
              page={page}
              pageSize={PAGE_SIZE}
              total={filteredSubscribers.length}
              onPageChange={setPage}
            />
          </>
        )}
      </AdminCard>

      {confirmDialog}
    </div>
  );
};

export default SubscriberManager;
