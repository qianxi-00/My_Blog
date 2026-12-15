import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import {
  Activity,
  AlertTriangle,
  Bot,
  Box,
  CheckCircle2,
  Cpu,
  Database,
  ExternalLink,
  FileCode2,
  HardDrive,
  Layers,
  Lock,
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
  getSag2Status,
  getSystemHealth,
  rebuildSag2,
  refreshSiteCache,
  Sag2StatusResponse,
  sendTestEmail,
  SystemHealthResponse,
} from '../api/adminOps';
import {
  AdminBadge,
  AdminCard,
  AdminPageHeader,
  AdminStatCard,
} from '../components/admin/AdminPrimitives';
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

function formatIsoTime(raw?: string | null): string {
  if (!raw) return '尚未构建';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('zh-CN');
}

const DOC_TYPE_LABELS: Record<string, string> = {
  articles: '原创文章',
  article: '原创文章',
  hotspots: '前沿热点',
  hotspot: '前沿热点',
  prompts: '提示词库',
  prompt: '提示词库',
  forum: '社区论坛',
  forum_threads: '社区论坛',
  comments: '精选评论',
  comment: '精选评论',
};

type ExtendedSag2Status = Sag2StatusResponse & {
  jev_model?: string;
};

const AdminOps: React.FC = () => {
  const { admin } = useAuth();
  const { showToast } = useToast();

  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [emailStatus, setEmailStatus] = useState<EmailStatusResponse | null>(null);
  const [emailForbidden, setEmailForbidden] = useState(false);
  const [sag2Status, setSag2Status] = useState<ExtendedSag2Status | null>(null);
  const [sag2Error, setSag2Error] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // SAG2 rebuild state
  const [rebuildingSag2, setRebuildingSag2] = useState(false);
  const [lastSag2ElapsedMs, setLastSag2ElapsedMs] = useState<number | null>(null);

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
      if (silent) setRefreshing(true);
      else setLoading(true);

      const [healthRes, emailRes, sag2Res] = await Promise.allSettled([
        getSystemHealth(),
        getEmailStatus(),
        getSag2Status(),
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

      if (sag2Res.status === 'fulfilled') {
        setSag2Status(sag2Res.value as ExtendedSag2Status);
        setSag2Error(null);
      } else {
        setSag2Error(extractApiError(sag2Res.reason, '读取 SAG2 知识库状态失败'));
      }

      setLoading(false);
      setRefreshing(false);
    },
    [showToast],
  );

  useEffect(() => {
    void fetchDiagnostics(false);
  }, [fetchDiagnostics]);

  const handleRebuildSag2 = async () => {
    setRebuildingSag2(true);
    try {
      const res = await rebuildSag2();
      setSag2Status(res as ExtendedSag2Status);
      setSag2Error(null);
      if (typeof res.elapsed_ms === 'number') {
        setLastSag2ElapsedMs(res.elapsed_ms);
      }
      showToast(
        res.message ||
          `SAG2 知识库已原子重建（${(res.passage_count || 0).toLocaleString()} 个证据块）`,
        'success',
      );
    } catch (err) {
      showToast(extractApiError(err, '重建 SAG2 知识库失败'), 'error');
    } finally {
      setRebuildingSag2(false);
    }
  };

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

  const docBreakdownEntries = Object.entries(sag2Status?.doc_counts || {});
  const totalIndexedDocs = docBreakdownEntries.reduce((sum, [, count]) => sum + (count || 0), 0);

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <AdminPageHeader
        title="运维与系统诊断"
        subtitle="SQLite 存储状态、SAG2 零向量知识库与只读沙箱健康度、静态预渲染覆盖率及 SMTP 邮件通道诊断"
        actions={
          <button
            type="button"
            onClick={() => void fetchDiagnostics(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            重新检测
          </button>
        }
      />

      {loading ? (
        <div className="space-y-5" aria-busy="true" aria-label="系统诊断加载中">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-28 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-xl" />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Skeleton className="h-72 rounded-xl" />
            <Skeleton className="h-72 rounded-xl" />
          </div>
        </div>
      ) : (
        <>
          {/* Top 4 System Health Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <AdminStatCard
              label="SQLite 数据库体积"
              value={formatBytes(health?.db_size_bytes)}
              subtext={
                <span className="inline-flex items-center gap-1.5">
                  <AdminBadge tone={isWal ? 'emerald' : 'amber'} size="xs">
                    {health?.db_journal_mode || 'unknown'}
                  </AdminBadge>
                  <span>journal_mode</span>
                </span>
              }
              icon={<Database className="w-4 h-4" />}
              tone="sky"
            />

            <AdminStatCard
              label="缓存后端状态"
              value={
                <span className="capitalize">{health?.cache_backend || 'memory'}</span>
              }
              subtext="响应头与首页静态快照协同缓存"
              icon={<Server className="w-4 h-4" />}
              tone="default"
            />

            <AdminCard padding="md" className="flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  文章预渲染覆盖率
                </span>
                <span className="w-8 h-8 rounded-lg bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <FileCode2 className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums">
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
            </AdminCard>

            <AdminCard padding="md" className="flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  热点预渲染覆盖率
                </span>
                <span className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <HardDrive className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums">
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
            </AdminCard>
          </div>

          {/* Dedicated SAG2 Zero-Vector Corpus & Read-Only Sandbox Health Panel */}
          <AdminCard padding="md" className="space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-7 h-7 rounded-lg bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                    <Cpu className="w-4 h-4" />
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    SAG2 零向量知识库 & 只读沙箱健康面板
                  </h3>
                  {sag2Status && (
                    <>
                      <AdminBadge
                        tone={sag2Status.corpus_ready ? 'emerald' : 'amber'}
                        dot
                        size="xs"
                      >
                        {sag2Status.corpus_ready ? '语料索引已就绪' : '语料尚未构建'}
                      </AdminBadge>
                      <AdminBadge
                        tone={sag2Status.sandbox_healthy ? 'sky' : 'amber'}
                        dot
                        size="xs"
                      >
                        {sag2Status.sandbox_healthy
                          ? '只读沙箱健康在线'
                          : '沙箱离线（进程内降级）'}
                      </AdminBadge>
                    </>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  arXiv:2610.22588v2 SQLite FTS5 + 局部超图多跳检索语料库，物理隔离主库并仅挂载公开脱敏数据
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  to="/admin/ai-agent"
                  className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/85 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 transition-colors no-underline hover:no-underline"
                >
                  <Bot className="w-3.5 h-3.5" />
                  打开 AI 工作台
                </Link>
                <button
                  type="button"
                  onClick={() => void handleRebuildSag2()}
                  disabled={rebuildingSag2}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${rebuildingSag2 ? 'animate-spin' : ''}`} />
                  {rebuildingSag2 ? '原子重建中…' : '一键原子重建知识库'}
                </button>
              </div>
            </div>

            {sag2Error && !sag2Status ? (
              <div className="rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 px-4 py-3 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{sag2Error}</span>
              </div>
            ) : (
              <>
                {/* 5 Core SAG2 Metrics */}
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>证据块总数 (Passages)</span>
                      <Layers className="w-3.5 h-3.5 text-sky-500" />
                    </div>
                    <div className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                      {(sag2Status?.passage_count ?? 0).toLocaleString()}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      覆盖 {totalIndexedDocs.toLocaleString()} 篇公开文档
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>倒排词表 (Terms)</span>
                      <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                    </div>
                    <div className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                      {(sag2Status?.term_count ?? 0).toLocaleString()}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                      预计算 BM25 IDF 词项
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>FTS5 索引体积</span>
                      <HardDrive className="w-3.5 h-3.5 text-slate-400" />
                    </div>
                    <div className="mt-1.5 text-xl font-semibold text-slate-900 dark:text-slate-50 tabular-nums">
                      {typeof sag2Status?.db_size_mb === 'number'
                        ? `${sag2Status.db_size_mb.toFixed(2)} MB`
                        : '0.00 MB'}
                    </div>
                    <div className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                      sag2_corpus.db (?mode=ro)
                    </div>
                  </div>

                  <div className="rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Jev 1.13 Free 决策器</span>
                      <Zap className="w-3.5 h-3.5 text-emerald-500" />
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <AdminBadge
                        tone={sag2Status?.jev_configured ? 'emerald' : 'amber'}
                        dot
                        size="sm"
                      >
                        {sag2Status?.jev_configured ? '已配置直连' : '降级 Output-Rank'}
                      </AdminBadge>
                    </div>
                    <div className="mt-1.5 text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                      {sag2Status?.jev_model || 'jev-1.13-free'}
                    </div>
                  </div>

                  <div className="col-span-2 lg:col-span-1 rounded-xl bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>只读沙箱容器</span>
                      <Lock className="w-3.5 h-3.5 text-sky-500" />
                    </div>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      <AdminBadge
                        tone={sag2Status?.sandbox_healthy ? 'emerald' : 'amber'}
                        dot
                        size="sm"
                      >
                        {sag2Status?.sandbox_healthy ? 'Healthy' : 'Fallback'}
                      </AdminBadge>
                    </div>
                    <div
                      className="mt-1.5 text-[11px] text-slate-400 dark:text-slate-500 truncate"
                      title={sag2Status?.sandbox_detail || ''}
                    >
                      {sag2Status?.sandbox_detail || 'qianxi-agent-sandbox (:ro)'}
                    </div>
                  </div>
                </div>

                {/* Doc Breakdown + Rebuild Timestamp Bar */}
                <div className="rounded-xl bg-slate-50/60 dark:bg-slate-950/40 border border-slate-200/75 dark:border-slate-800 px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mr-1">
                      <Box className="w-3.5 h-3.5" />
                      文档分布
                    </span>
                    {docBreakdownEntries.length > 0 ? (
                      docBreakdownEntries.map(([key, count]) => (
                        <span
                          key={key}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-200 tabular-nums"
                        >
                          <span className="text-slate-500 dark:text-slate-400">
                            {DOC_TYPE_LABELS[key] || key}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-50">
                            {(count || 0).toLocaleString()}
                          </span>
                        </span>
                      ))
                    ) : (
                      <span className="text-xs text-slate-400 dark:text-slate-500">
                        暂无已索引文档明细，请点击「一键原子重建知识库」
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                    最近构建：{formatIsoTime(sag2Status?.last_rebuilt_at)}
                    {lastSag2ElapsedMs !== null && (
                      <span className="ml-2 text-emerald-600 dark:text-emerald-400 font-medium">
                        (耗时 {lastSag2ElapsedMs} ms)
                      </span>
                    )}
                  </div>
                </div>
              </>
            )}
          </AdminCard>

          {/* Operational Panels: Cache Refresh + SMTP Diagnostics */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Cache & Global Snapshot Card */}
            <AdminCard padding="md" className="flex flex-col justify-between space-y-5">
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

                <div className="mt-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                      立即刷新缓存与快照
                    </div>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5 tabular-nums font-mono">
                      {lastCacheRefresh
                        ? `上次刷新：${new Date(lastCacheRefresh).toLocaleString('zh-CN')}`
                        : 'POST /api/v1/admin/ops/cache/refresh'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRefreshCache()}
                    disabled={purgingCache}
                    className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-lg bg-slate-900 dark:bg-sky-500 hover:bg-slate-800 dark:hover:bg-sky-600 text-white text-xs font-medium disabled:opacity-50 transition-colors shrink-0"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${purgingCache ? 'animate-spin' : ''}`} />
                    {purgingCache ? '刷新中…' : '一键刷新全站缓存'}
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
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    RSS Feed (/feed.xml)
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="/sitemap.xml"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    Sitemap (/sitemap.xml)
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="/llms.txt"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    llms.txt
                    <ExternalLink className="w-3 h-3" />
                  </a>
                  <Link
                    to="/admin/pipeline"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    <Activity className="w-3 h-3" />
                    高产流水线
                  </Link>
                  <Link
                    to="/admin/settings"
                    className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-700 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors"
                  >
                    <Sparkles className="w-3 h-3" />
                    站点设置
                  </Link>
                </div>
              </div>
            </AdminCard>

            {/* SMTP Email Channel Diagnostics Card */}
            <AdminCard padding="md" className="flex flex-col justify-between space-y-5">
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <Mail className="w-4 h-4 text-sky-500" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      SMTP 邮件通道诊断
                    </h3>
                  </div>
                  {emailStatus && (
                    <AdminBadge
                      tone={emailStatus.configured ? 'emerald' : 'amber'}
                      size="xs"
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
                    </AdminBadge>
                  )}
                </div>

                {emailStatus ? (
                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-3.5 text-xs">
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
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800 p-4 text-xs text-slate-500 dark:text-slate-400">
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
                    className="flex-1 h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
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
            </AdminCard>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminOps;
