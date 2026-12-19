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
  X,
} from 'lucide-react';
import api from '../api/config';
import { extractApiError } from '../api/adminOps';
import { sanitizeCsvCell } from '../utils/aihotTools';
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

export interface Subscriber {
  id: number;
  email: string;
  is_active: boolean;
  is_frozen: boolean;
  subscribed_at: string;
  unsubscribed_at?: string | null;
  frozen_at?: string | null;
}

export type SubscriberFilter = 'all' | 'active' | 'frozen' | 'inactive';

export interface EmailDomainStat {
  domain: string;
  count: number;
  pct: number;
}

export interface SubscriberHealthSummary {
  total: number;
  active: number;
  frozen: number;
  inactive: number;
  recent7d: number;
  activeRatePct: number;
  unsubscribeRatePct: number;
  topDomains: EmailDomainStat[];
}

const PAGE_SIZE = 20;

export function extractEmailDomain(email: string): string {
  const trimmed = (email || '').trim().toLowerCase();
  const atIdx = trimmed.lastIndexOf('@');
  if (atIdx <= 0 || atIdx === trimmed.length - 1) return 'unknown';
  return trimmed.slice(atIdx + 1);
}

export function computeSubscriberHealth(
  subscribers: ReadonlyArray<Subscriber>,
  topN = 5,
): SubscriberHealthSummary {
  const now = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  let active = 0;
  let frozen = 0;
  let inactive = 0;
  let recent7d = 0;
  const domainMap = new Map<string, number>();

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
    const domain = extractEmailDomain(s.email);
    domainMap.set(domain, (domainMap.get(domain) || 0) + 1);
  }

  const total = subscribers.length;
  const topDomains: EmailDomainStat[] = Array.from(domainMap.entries())
    .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .slice(0, topN)
    .map(([domain, count]) => ({
      domain,
      count,
      pct: total > 0 ? Math.round((count / total) * 100) : 0,
    }));

  return {
    total,
    active,
    frozen,
    inactive,
    recent7d,
    activeRatePct: total > 0 ? Math.round((active / total) * 100) : 0,
    unsubscribeRatePct: total > 0 ? Math.round((inactive / total) * 100) : 0,
    topDomains,
  };
}

export function filterSubscribers(
  subscribers: ReadonlyArray<Subscriber>,
  options?: { filter?: SubscriberFilter; keyword?: string; domain?: string | null },
): Subscriber[] {
  const filter = options?.filter ?? 'all';
  const q = (options?.keyword || '').trim().toLowerCase();
  const domain = options?.domain ? options.domain.toLowerCase() : null;

  return subscribers.filter((s) => {
    if (filter === 'active' && (!s.is_active || s.is_frozen)) return false;
    if (filter === 'frozen' && !(s.is_active && s.is_frozen)) return false;
    if (filter === 'inactive' && s.is_active) return false;
    if (domain && extractEmailDomain(s.email) !== domain) return false;
    if (q && !s.email.toLowerCase().includes(q)) return false;
    return true;
  });
}

export function buildActiveSubscribersCsv(subscribers: ReadonlyArray<Subscriber>): string {
  const activeList = subscribers.filter((s) => s.is_active && !s.is_frozen);
  const header = ['id', 'email', 'domain', 'status', 'subscribed_at'];
  const lines = [header.map(sanitizeCsvCell).join(',')];
  for (const s of activeList) {
    lines.push(
      [s.id, s.email, extractEmailDomain(s.email), 'active', s.subscribed_at]
        .map(sanitizeCsvCell)
        .join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

export function buildActiveSubscribersJson(
  subscribers: ReadonlyArray<Subscriber>,
  meta?: { exportedAt?: string },
): string {
  const activeList = subscribers.filter((s) => s.is_active && !s.is_frozen);
  const health = computeSubscriberHealth(activeList, 5);
  return JSON.stringify(
    {
      exported_at: meta?.exportedAt || new Date().toISOString(),
      total: activeList.length,
      top_domains: health.topDomains,
      items: activeList.map((s) => ({
        id: s.id,
        email: s.email,
        domain: extractEmailDomain(s.email),
        status: 'active',
        subscribed_at: s.subscribed_at,
      })),
    },
    null,
    2,
  );
}

function triggerSubscriberDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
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
  const [domainFilter, setDomainFilter] = useState<string | null>(null);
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

  const stats = useMemo(() => computeSubscriberHealth(subscribers, 5), [subscribers]);

  const filteredSubscribers = useMemo(
    () => filterSubscribers(subscribers, { filter, keyword: searchTerm, domain: domainFilter }),
    [subscribers, filter, searchTerm, domainFilter],
  );

  useEffect(() => {
    setPage(1);
  }, [filter, searchTerm, domainFilter]);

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

  // Client-side formula-safe CSV / JSON download of active subscribers
  const handleExportActive = (format: 'csv' | 'json') => {
    const activeList = subscribers.filter((s) => s.is_active && !s.is_frozen);
    if (activeList.length === 0) {
      showToast('当前没有可导出的活跃订阅邮箱', 'info');
      return;
    }

    const dateStamp = new Date().toISOString().slice(0, 10);
    if (format === 'csv') {
      triggerSubscriberDownload(
        buildActiveSubscribersCsv(activeList),
        `active-subscribers-${dateStamp}.csv`,
        'text/csv;charset=utf-8;',
      );
      showToast(`已导出 ${activeList.length} 条活跃订阅名单 (.csv)`, 'success');
    } else {
      triggerSubscriberDownload(
        buildActiveSubscribersJson(activeList),
        `active-subscribers-${dateStamp}.json`,
        'application/json;charset=utf-8;',
      );
      showToast(`已导出 ${activeList.length} 条活跃订阅名单 (.json)`, 'success');
    }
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
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleExportActive('csv')}
              disabled={stats.active === 0 || loading}
              title="导出活跃订阅名单 (.csv)"
              data-testid="subscriber-export-csv-btn"
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-45 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出活跃名单 CSV
            </button>
            <button
              type="button"
              onClick={() => handleExportActive('json')}
              disabled={stats.active === 0 || loading}
              title="导出活跃订阅名单 (.json)"
              data-testid="subscriber-export-json-btn"
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              导出 JSON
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
          </div>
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

      {/* Filter Toolbar + Subscription Health Overview Strip */}
      <AdminToolbar
        search={
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="瞬时检索订阅邮箱或域名…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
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
          <div className="flex flex-wrap items-center gap-2">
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
          </div>
        }
      >
        {/* Subscription Health & Top Email Domains Overview Strip */}
        <div
          data-testid="subscriber-health-bar"
          className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-xs"
        >
          <div className="flex flex-wrap items-center gap-1.5 tabular-nums">
            <button
              type="button"
              data-testid="subscriber-health-active-btn"
              onClick={() => setFilter((prev) => (prev === 'active' ? 'all' : 'active'))}
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full border font-medium transition-colors ${
                filter === 'active'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25 hover:bg-emerald-100/80'
              }`}
            >
              活跃 {stats.active} ({stats.activeRatePct}%)
            </button>
            <button
              type="button"
              data-testid="subscriber-health-inactive-btn"
              onClick={() => setFilter((prev) => (prev === 'inactive' ? 'all' : 'inactive'))}
              className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full border font-medium transition-colors ${
                filter === 'inactive'
                  ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 border-slate-800 dark:border-slate-200'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700 hover:bg-slate-200/70'
              }`}
            >
              退订 {stats.inactive} ({stats.unsubscribeRatePct}%)
            </button>
          </div>

          <div
            data-testid="subscriber-top-domains"
            className="flex flex-wrap items-center gap-1.5 tabular-nums"
          >
            <span className="text-[11px] text-slate-400 dark:text-slate-500">主流邮箱域名 Top:</span>
            {stats.topDomains.length === 0 ? (
              <span className="text-[11px] text-slate-400 dark:text-slate-500">暂无数据</span>
            ) : (
              stats.topDomains.map((d) => {
                const active = domainFilter === d.domain;
                return (
                  <button
                    key={d.domain}
                    type="button"
                    data-testid={`subscriber-domain-${d.domain}`}
                    onClick={() =>
                      setDomainFilter((prev) => (prev === d.domain ? null : d.domain))
                    }
                    className={`inline-flex items-center gap-1 h-7 px-2.5 rounded-full text-[11px] font-mono border transition-colors ${
                      active
                        ? 'bg-slate-900 dark:bg-sky-500 text-white border-slate-900 dark:border-sky-500'
                        : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200/85 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span>@{d.domain}</span>
                    <span className={active ? 'text-white/80' : 'text-slate-400 dark:text-slate-500'}>
                      {d.count} ({d.pct}%)
                    </span>
                  </button>
                );
              })
            )}
            {domainFilter && (
              <button
                type="button"
                data-testid="subscriber-domain-clear-btn"
                onClick={() => setDomainFilter(null)}
                className="inline-flex items-center gap-0.5 h-7 px-2 rounded-full text-[11px] text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              >
                <X className="w-3 h-3" />
                清除域名
              </button>
            )}
          </div>
        </div>
      </AdminToolbar>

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
            title={searchTerm || domainFilter ? '没有找到匹配的订阅邮箱' : '暂无订阅者记录'}
            description={
              searchTerm || domainFilter
                ? '请尝试调整搜索关键词、清除域名筛选或切换状态'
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
