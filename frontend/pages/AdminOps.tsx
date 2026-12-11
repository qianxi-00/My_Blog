import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  ExternalLink,
  FileCode2,
  HardDrive,
  Mail,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import {
  EmailStatusResponse,
  extractApiError,
  getEmailStatus,
  getSystemHealth,
  refreshSiteCache,
  sendTestEmail,
  SystemHealthResponse,
} from '../api/adminOps';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { Skeleton } from '../components/Skeleton';

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

function calcCoverage(done: number, total: number): number {
  if (!total || total <= 0) return 100;
  return Math.min(100, Math.round((done / total) * 100));
}

const AdminOps: React.FC = () => {
  const { admin } = useAuth();
  const { showToast } = useToast();

  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [emailStatus, setEmailStatus] = useState<EmailStatusResponse | null>(null);
  const [emailForbidden, setEmailForbidden] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Cache refresh action state
  const [purgingCache, setPurgingCache] = useState(false);
  const [lastCacheRefresh, setLastCacheRefresh] = useState<string | null>(null);

  // Test email form state
  const [testEmail, setTestEmail] = useState(admin?.email || '');
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailFeedback, setEmailFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (admin?.email && !testEmail) {
      setTestEmail(admin.email);
    }
  }, [admin?.email, testEmail]);

  const fetchDiagnostics = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      const [healthRes, emailRes] = await Promise.allSettled([
        getSystemHealth(),
        getEmailStatus(),
      ]);

      let fallbackSmtp: EmailStatusResponse | null = null;
      if (healthRes.status === 'fulfilled') {
        setHealth(healthRes.value);
        if (healthRes.value.smtp) {
          fallbackSmtp = healthRes.value.smtp;
        }
      } else if (!silent) {
        showToast(extractApiError(healthRes.reason, '获取系统健康状态失败'), 'error');
      }

      if (emailRes.status === 'fulfilled') {
        setEmailStatus(emailRes.value);
        setEmailForbidden(false);
      } else {
        const is403 =
          axios.isAxiosError(emailRes.reason) && emailRes.reason.response?.status === 403;
        setEmailForbidden(is403);
        if (fallbackSmtp) {
          setEmailStatus(fallbackSmtp);
        }
      }

      setLoading(false);
      setRefreshing(false);
    },
    [showToast]
  );

  useEffect(() => {
    void fetchDiagnostics(false);
  }, [fetchDiagnostics]);

  const handleRefreshCache = async () => {
    setPurgingCache(true);
    try {
      const res = await refreshSiteCache();
      setLastCacheRefresh(res.refreshed_at || new Date().toISOString());
      showToast(res.message || '全站缓存与首页快照已刷新', 'success');
      await fetchDiagnostics(true);
    } catch (err) {
      showToast(extractApiError(err, '刷新全站缓存失败'), 'error');
    } finally {
      setPurgingCache(false);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = testEmail.trim();
    if (!target) {
      showToast('请输入接收测试邮件的邮箱地址', 'error');
      return;
    }
    setSendingEmail(true);
    setEmailFeedback(null);
    try {
      const res = await sendTestEmail(target);
      const msg = res.message || `测试邮件已发送至 ${target}`;
      setEmailFeedback({ type: 'success', text: msg });
      showToast('测试邮件发送成功', 'success');
    } catch (err) {
      const msg = extractApiError(err, '测试邮件发送失败');
      setEmailFeedback({ type: 'error', text: msg });
      showToast(msg, 'error');
    } finally {
      setSendingEmail(false);
    }
  };

  const articleCoverage = health
    ? calcCoverage(health.prerendered_articles, health.total_published_articles)
    : 0;
  const hotspotCoverage = health
    ? calcCoverage(health.prerendered_hotspots, health.total_published_hotspots)
    : 0;

  const isWal = (health?.db_journal_mode || '').toLowerCase() === 'wal';
  const isSuperAdmin = admin?.role === 'super_admin';

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            运维与系统诊断
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            SQLite 运行状态、预渲染静态覆盖率、全站缓存刷新与 SMTP 邮件通道诊断
          </p>
        </div>
        <button
          type="button"
          onClick={() => void fetchDiagnostics(true)}
          disabled={refreshing}
          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          重新检测
        </button>
      </div>

      {loading ? (
        <div className="space-y-5" aria-busy="true" aria-label="系统诊断加载中">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        </div>
      ) : (
        <>
          {/* Top 4 System Health Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* DB Size & WAL */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  SQLite 数据库体积
                </span>
                <Database className="w-4 h-4 text-sky-500" />
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                  {formatBytes(health?.db_size_bytes)}
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium border uppercase ${
                      isWal
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25'
                        : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25'
                    }`}
                  >
                    journal_mode: {health?.db_journal_mode || 'unknown'}
                  </span>
                </div>
              </div>
            </div>

            {/* Cache Backend */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  缓存后端状态
                </span>
                <Server className="w-4 h-4 text-sky-500" />
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 capitalize">
                  {health?.cache_backend || 'memory'}
                </div>
                <div className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  响应头与首页静态快照协同缓存
                </div>
              </div>
            </div>

            {/* Article Prerender Coverage */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  文章预渲染覆盖率
                </span>
                <FileCode2 className="w-4 h-4 text-sky-500" />
              </div>
              <div className="mt-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                    {articleCoverage}%
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {health?.prerendered_articles ?? 0} / {health?.total_published_articles ?? 0}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sky-500 transition-[width] duration-300 motion-reduce:transition-none"
                    style={{ width: `${articleCoverage}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Hotspot Prerender Coverage */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  热点预渲染覆盖率
                </span>
                <HardDrive className="w-4 h-4 text-sky-500" />
              </div>
              <div className="mt-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                    {hotspotCoverage}%
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {health?.prerendered_hotspots ?? 0} / {health?.total_published_hotspots ?? 0}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-[width] duration-300 motion-reduce:transition-none"
                    style={{ width: `${hotspotCoverage}%` }}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Operational Panels: Cache Refresh + SMTP Diagnostics */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Cache & Global Snapshot Card */}
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <Zap className="w-4 h-4 text-sky-500" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    全站缓存与首页静态快照
                  </h3>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  清空公开配置缓存、首页启动聚合缓存（home-bootstrap）及公开指标计数缓存，并尝试重新物化全局静态快照文件，适用于批量改库或希望首页即时生效的场景。
                </p>

                <div className="mt-4 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      立即刷新缓存与快照
                    </div>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 tabular-nums">
                      {lastCacheRefresh
                        ? `上次手动刷新：${new Date(lastCacheRefresh).toLocaleString('zh-CN')}`
                        : '调用 POST /api/v1/admin/ops/cache/refresh'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRefreshCache()}
                    disabled={purgingCache}
                    className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${purgingCache ? 'animate-spin' : ''}`} />
                    {purgingCache ? '刷新中…' : '一键刷新全站缓存与首页快照'}
                  </button>
                </div>
              </div>

              {/* 公开端点与运维快链 */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  开放订阅与关联面板
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href="/feed.xml"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline"
                  >
                    RSS Feed (/feed.xml)
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="/sitemap.xml"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline"
                  >
                    Sitemap (/sitemap.xml)
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="/llms.txt"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline"
                  >
                    llms.txt
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <Link
                    to="/admin/pipeline"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline"
                  >
                    <Activity className="w-3 h-3" />
                    高产流水线
                  </Link>
                  <Link
                    to="/admin/settings"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline"
                  >
                    <Sparkles className="w-3 h-3" />
                    站点设置
                  </Link>
                </div>
              </div>
            </section>

            {/* SMTP Email Channel Diagnostics Card */}
            <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-sky-500" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      SMTP 邮件通道诊断
                    </h3>
                  </div>
                  {emailStatus ? (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                        emailStatus.configured
                          ? 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25'
                          : 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25'
                      }`}
                    >
                      {emailStatus.configured ? (
                        <>
                          <ShieldCheck className="w-3 h-3" /> 已配置
                        </>
                      ) : (
                        <>
                          <AlertTriangle className="w-3 h-3" /> 未配置
                        </>
                      )}
                    </span>
                  ) : null}
                </div>

                {emailStatus ? (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-3.5 text-xs">
                    <div>
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">SMTP 主机</dt>
                      <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate">
                        {emailStatus.host || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">端口 / 加密模式</dt>
                      <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 tabular-nums">
                        {emailStatus.port || '—'} · {emailStatus.mode || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">发件人邮箱</dt>
                      <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate">
                        {emailStatus.from_email || '—'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">发件人名称</dt>
                      <dd className="mt-0.5 text-slate-800 dark:text-slate-200 truncate">
                        {emailStatus.from_name || '—'}
                      </dd>
                    </div>
                    <div className="col-span-2">
                      <dt className="text-[11px] text-slate-400 dark:text-slate-500">
                        脱敏认证账号（不含任何明文密钥）
                      </dt>
                      <dd className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate">
                        {emailStatus.user_masked || '—'}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <div className="rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
                    {emailForbidden
                      ? '当前账号非超级管理员，无法读取容器 SMTP 详细状态。'
                      : '暂无 SMTP 状态信息。'}
                  </div>
                )}
              </div>

              {/* 发送测试邮件 */}
              <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="ops-test-email"
                    className="text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    发送连通性测试邮件
                  </label>
                  {!isSuperAdmin && (
                    <span className="text-[11px] text-amber-600 dark:text-amber-400">
                      需超级管理员权限
                    </span>
                  )}
                </div>

                <form onSubmit={(e) => void handleSendTestEmail(e)} className="flex gap-2">
                  <input
                    id="ops-test-email"
                    type="email"
                    required
                    value={testEmail}
                    onChange={(e) => setTestEmail(e.target.value)}
                    placeholder="输入测试收件邮箱，如 admin@example.com"
                    className="flex-1 h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
                  />
                  <button
                    type="submit"
                    disabled={sendingEmail || !isSuperAdmin}
                    className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {sendingEmail ? '发送中…' : '发送测试邮件'}
                  </button>
                </form>

                {emailFeedback && (
                  <div
                    className={`rounded-lg px-3 py-2 text-xs flex items-start gap-2 border ${
                      emailFeedback.type === 'success'
                        ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200/80 dark:border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                        : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200/80 dark:border-rose-500/25 text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {emailFeedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    )}
                    <span>{emailFeedback.text}</span>
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminOps;
