import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Eye,
  FilePlus2,
  FileText,
  Inbox,
  Layers,
  MessageCircle,
  MessagesSquare,
  RefreshCw,
  Server,
  Settings,
  TrendingUp,
  Upload,
} from 'lucide-react';
import {
  DailyStat,
  getDailyStats,
  getPopularArticles,
  getStatsOverview,
  PopularArticle,
  StatsOverview,
} from '../api/stats';
import {
  getAdminPendingSummary,
  getPipelineOverview,
  getPublicOverviewCounts,
  PendingSummary,
  PipelineOverview,
  PublicOverviewCounts,
} from '../api/adminOps';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { Skeleton } from '../components/Skeleton';
import { UserArticleReviewPanel } from '../components/UserAdminPanels';

type DashboardTab = 'overview' | 'user-articles';

const AdminDashboard: React.FC = () => {
  const { admin } = useAuth();
  const { theme } = useTheme();

  const [activeTab, setActiveTab] = useState<DashboardTab>('overview');
  const [chartDays, setChartDays] = useState<7 | 30>(7);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [overview, setOverview] = useState<StatsOverview | null>(null);
  const [dailyStats, setDailyStats] = useState<DailyStat[]>([]);
  const [popularArticles, setPopularArticles] = useState<PopularArticle[]>([]);
  const [pendingSummary, setPendingSummary] = useState<PendingSummary | null>(null);
  const [pipelineOverview, setPipelineOverview] = useState<PipelineOverview | null>(null);
  const [publicCounts, setPublicCounts] = useState<PublicOverviewCounts | null>(null);

  const fetchData = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      const [overviewRes, dailyRes, popularRes, pendingRes, pipelineRes, publicRes] =
        await Promise.allSettled([
          getStatsOverview(),
          getDailyStats(chartDays),
          getPopularArticles(5),
          getAdminPendingSummary(),
          getPipelineOverview(),
          getPublicOverviewCounts(),
        ]);

      if (overviewRes.status === 'fulfilled') setOverview(overviewRes.value);
      if (dailyRes.status === 'fulfilled') setDailyStats(dailyRes.value);
      if (popularRes.status === 'fulfilled') setPopularArticles(popularRes.value);
      if (pendingRes.status === 'fulfilled') {
        setPendingSummary(pendingRes.value);
      } else if (overviewRes.status === 'fulfilled') {
        const pc = overviewRes.value.pending_comments || 0;
        setPendingSummary({
          pending_comments: pc,
          pending_articles: 0,
          pending_prompts: 0,
          pending_forum_reports: 0,
          total_pending: pc,
        });
      }
      if (pipelineRes.status === 'fulfilled') setPipelineOverview(pipelineRes.value);
      if (publicRes.status === 'fulfilled') setPublicCounts(publicRes.value);

      setLoading(false);
      setRefreshing(false);
    },
    [chartDays]
  );

  useEffect(() => {
    void fetchData(false);
  }, [fetchData]);

  const isDark = theme === 'dark';
  const chartColors = useMemo(
    () => ({
      grid: isDark ? '#1e293b' : '#e2e8f0',
      tick: isDark ? '#64748b' : '#64748b',
      tooltipBg: isDark ? '#0f172a' : '#ffffff',
      tooltipBorder: isDark ? '#1e293b' : '#e2e8f0',
      tooltipText: isDark ? '#e2e8f0' : '#0f172a',
    }),
    [isDark]
  );

  const trafficChartData = useMemo(
    () =>
      dailyStats.map((stat) => {
        const parsed = new Date(`${stat.date}T12:00:00`);
        return {
          name:
            chartDays <= 7
              ? parsed.toLocaleDateString('zh-CN', { weekday: 'short' })
              : parsed.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }),
          visits: stat.total_views,
          visitors: stat.unique_visitors,
          api: stat.ai_api_calls,
        };
      }),
    [dailyStats, chartDays]
  );

  const periodTotalViews = useMemo(
    () => dailyStats.reduce((sum, item) => sum + (item.total_views || 0), 0),
    [dailyStats]
  );

  const pipelineDailyData = useMemo(
    () =>
      (pipelineOverview?.daily_7d || []).map((d) => ({
        date: d.date.slice(5),
        done: d.done || 0,
        failed: d.failed || 0,
      })),
    [pipelineOverview]
  );

  const articlesTotal = publicCounts?.articles_count ?? overview?.total_articles ?? 0;
  const hotspotsTotal = publicCounts?.hotspots_count ?? 0;
  const contentLibraryTotal = articlesTotal + hotspotsTotal;

  const pipelineDone = pipelineOverview?.today_counts?.done ?? 0;
  const pipelineQuota = pipelineOverview?.daily_quota ?? 42;
  const pipelineRunning = pipelineOverview?.today_counts?.running ?? 0;
  const pipelinePending = pipelineOverview?.today_counts?.pending ?? 0;
  const pipelineFailed = pipelineOverview?.today_counts?.failed ?? 0;
  const pipelinePct = Math.min(
    100,
    pipelineQuota > 0 ? Math.round((pipelineDone / pipelineQuota) * 100) : 0
  );

  const totalPending = pendingSummary?.total_pending ?? overview?.pending_comments ?? 0;
  const pendingComments = pendingSummary?.pending_comments ?? overview?.pending_comments ?? 0;
  const pendingArticles = pendingSummary?.pending_articles ?? 0;
  const pendingPrompts = pendingSummary?.pending_prompts ?? 0;
  const pendingForumReports = pendingSummary?.pending_forum_reports ?? 0;

  const pendingQueues = [
    {
      key: 'comments',
      label: '待审评论',
      count: pendingComments,
      icon: MessageCircle,
      to: '/admin/comments',
      hint: '前台文章与热点评论队列',
    },
    {
      key: 'articles',
      label: '待审用户文章',
      count: pendingArticles,
      icon: FileText,
      onClick: () => setActiveTab('user-articles'),
      hint: '社区作者投稿待审稿件',
    },
    {
      key: 'prompts',
      label: '待审 Prompt',
      count: pendingPrompts,
      icon: Bot,
      to: '/admin/prompts',
      hint: '用户提交的提示词模板',
    },
    {
      key: 'forum_reports',
      label: '论坛待处理举报',
      count: pendingForumReports,
      icon: MessagesSquare,
      to: '/admin/forum',
      hint: '社区主题与楼层举报核查',
    },
  ];

  const quickActions = [
    { label: '新建文章', desc: '进入 Markdown 编辑器', to: '/admin/posts/new', icon: FilePlus2 },
    { label: '上传热点', desc: '手动导入或发布热点', to: '/admin/hotspots/upload', icon: Upload },
    { label: '论坛治理', desc: '举报核查与版块管理', to: '/admin/forum', icon: MessagesSquare },
    { label: '流水线监控', desc: '42/天 高产任务队列', to: '/admin/pipeline', icon: Activity },
    { label: '运维诊断', desc: '缓存刷新与 SMTP 测试', to: '/admin/ops', icon: Server },
    { label: '站点设置', desc: '全局元信息与开关', to: '/admin/settings', icon: Settings },
  ];

  const formattedDate = new Date().toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  });

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* 顶部控制条 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            工作台概览
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            欢迎回来，
            <span className="font-medium text-slate-700 dark:text-slate-200">
              {admin?.display_name || admin?.username || '管理员'}
            </span>
            <span className="mx-2 text-slate-300 dark:text-slate-700">·</span>
            <span>{formattedDate}</span>
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* 概览 / 用户文章审核 分段切换 */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                activeTab === 'overview'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              总览视图
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('user-articles')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                activeTab === 'user-articles'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              用户文章审核
              {pendingArticles > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold tabular-nums">
                  {pendingArticles}
                </span>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => void fetchData(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors"
            title="刷新数据"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">刷新</span>
          </button>
        </div>
      </div>

      {activeTab === 'user-articles' ? (
        <UserArticleReviewPanel />
      ) : loading ? (
        <div className="space-y-6" aria-busy="true" aria-label="仪表盘数据加载中">
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-3"
              >
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-8 w-28" />
                <Skeleton className="h-3 w-40" />
              </div>
            ))}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <Skeleton className="lg:col-span-7 h-80 rounded-xl" />
            <Skeleton className="lg:col-span-5 h-80 rounded-xl" />
          </div>
        </div>
      ) : (
        <>
          {/* Top 4 High-Signal KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* 1. 总访问量 */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  总访问量（近 {chartDays} 天）
                </span>
                <span className="w-7 h-7 rounded-lg bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                  <Eye className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                  {periodTotalViews.toLocaleString()}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>今日 {overview?.today_views?.toLocaleString() ?? 0}</span>
                  <span>访客 {overview?.today_visitors?.toLocaleString() ?? 0}</span>
                </div>
              </div>
            </div>

            {/* 2. 内容库总量（文章 + 热点） */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  内容库总量
                </span>
                <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                  <Layers className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                  {contentLibraryTotal.toLocaleString()}
                </div>
                <div className="mt-1.5 flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>文章 {articlesTotal.toLocaleString()}</span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <span>热点 {hotspotsTotal.toLocaleString()}</span>
                </div>
              </div>
            </div>

            {/* 3. 今日高产流水线进度 (X / 42) */}
            <Link
              to="/admin/pipeline"
              className="group rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 hover:border-sky-300 dark:hover:border-sky-700 p-5 flex flex-col justify-between transition-colors no-underline hover:no-underline"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  今日高产流水线进度
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400">
                  <Activity className="w-3.5 h-3.5" />
                  <ArrowUpRight className="w-3.5 h-3.5 opacity-60 group-hover:opacity-100 transition-opacity" />
                </span>
              </div>
              <div className="mt-3">
                <div className="flex items-baseline justify-between">
                  <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                    {pipelineDone}
                    <span className="text-sm font-medium text-slate-400 dark:text-slate-500 ml-1">
                      / {pipelineQuota}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                    {pipelinePct}%
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sky-500 transition-[width] duration-300 motion-reduce:transition-none"
                    style={{ width: `${pipelinePct}%` }}
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>运行中 {pipelineRunning} · 待跑 {pipelinePending}</span>
                  {pipelineFailed > 0 ? (
                    <span className="text-rose-600 dark:text-rose-400 font-medium">
                      失败 {pipelineFailed}
                    </span>
                  ) : (
                    <span>0 失败</span>
                  )}
                </div>
              </div>
            </Link>

            {/* 4. 待处理事项总数 */}
            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  待处理事项总数
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    totalPending > 0
                      ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200/80 dark:border-amber-500/25'
                      : 'bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-500/25'
                  }`}
                >
                  {totalPending > 0 ? '待处理' : '已清零'}
                </span>
              </div>
              <div className="mt-3">
                <div className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                  {totalPending.toLocaleString()}
                </div>
                <div className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums truncate">
                  评论 {pendingComments} · 文章 {pendingArticles} · 举报 {pendingForumReports}
                </div>
              </div>
            </div>
          </div>

          {/* Actionable Pending Review Center */}
          <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Inbox className="w-4 h-4 text-sky-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  待办审核中心
                </h3>
              </div>
              <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                AI 模型累计调用 {overview?.total_ai_calls?.toLocaleString() ?? 0} 次（今日{' '}
                {overview?.today_ai_calls?.toLocaleString() ?? 0}）
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {pendingQueues.map((q) => {
                const Icon = q.icon;
                const hasItems = q.count > 0;
                const inner = (
                  <div
                    className={`h-full rounded-lg border p-3.5 transition-colors flex flex-col justify-between ${
                      hasItems
                        ? 'bg-amber-50/40 dark:bg-amber-500/5 border-amber-200/80 dark:border-amber-500/25 hover:border-amber-300 dark:hover:border-amber-500/50'
                        : 'bg-slate-50/60 dark:bg-slate-800/40 border-slate-200/70 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                        <Icon
                          className={`w-4 h-4 ${
                            hasItems ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'
                          }`}
                        />
                        {q.label}
                      </span>
                      {hasItems ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[11px] font-semibold tabular-nums">
                          {q.count}
                        </span>
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                      )}
                    </div>
                    <div className="mt-2.5 flex items-center justify-between text-[11px]">
                      <span className="text-slate-400 dark:text-slate-500 truncate">{q.hint}</span>
                      <span
                        className={`shrink-0 ml-2 font-medium ${
                          hasItems
                            ? 'text-amber-700 dark:text-amber-300'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {hasItems ? '去处理 →' : '查看'}
                      </span>
                    </div>
                  </div>
                );

                if (q.onClick) {
                  return (
                    <button
                      key={q.key}
                      type="button"
                      onClick={q.onClick}
                      className="text-left block w-full"
                    >
                      {inner}
                    </button>
                  );
                }
                return (
                  <Link
                    key={q.key}
                    to={q.to!}
                    className="block no-underline hover:no-underline"
                  >
                    {inner}
                  </Link>
                );
              })}
            </div>
          </section>

          {/* Charts Row: Traffic Trend + 7-Day Pipeline Production */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Traffic Trend */}
            <section className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    流量与调用趋势
                  </h3>
                  <div className="flex items-center gap-4 mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-1 rounded bg-sky-500" /> 访问次数
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-1 rounded bg-emerald-500" /> 独立访客
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-1 rounded bg-amber-500" /> 模型调用
                    </span>
                  </div>
                </div>

                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/80">
                  {([7, 30] as const).map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setChartDays(days)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors tabular-nums ${
                        chartDays === days
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                      }`}
                    >
                      近 {days} 天
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 min-h-[260px]">
                {trafficChartData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={260}>
                    <AreaChart data={trafficChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                      <defs>
                        <linearGradient id="dashVisitsFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.22} />
                          <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="dashVisitorsFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10b981" stopOpacity={0.18} />
                          <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="dashApiFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.18} />
                          <stop offset="95%" stopColor="#f59e0b" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartColors.grid} />
                      <XAxis
                        dataKey="name"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: chartColors.tick, fontSize: 11 }}
                        dy={6}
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
                      <Area
                        type="monotone"
                        dataKey="visits"
                        stroke="#0ea5e9"
                        strokeWidth={2}
                        fill="url(#dashVisitsFill)"
                        name="访问次数"
                      />
                      <Area
                        type="monotone"
                        dataKey="visitors"
                        stroke="#10b981"
                        strokeWidth={1.75}
                        fill="url(#dashVisitorsFill)"
                        name="独立访客"
                      />
                      <Area
                        type="monotone"
                        dataKey="api"
                        stroke="#f59e0b"
                        strokeWidth={1.75}
                        fill="url(#dashApiFill)"
                        name="模型调用"
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-[260px] flex items-center justify-center text-xs text-slate-400">
                    暂无流量数据
                  </div>
                )}
              </div>
            </section>

            {/* 7-Day Hotspot Production Bar Chart */}
            <section className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col">
              <div className="flex items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    近 7 日热点产出
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    选题池余量 {pipelineOverview?.bank_counts?.pending?.toLocaleString() ?? '—'} · 日配额{' '}
                    {pipelineQuota} 篇
                  </p>
                </div>
                <Link
                  to="/admin/pipeline"
                  className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:text-sky-700 dark:hover:text-sky-300 inline-flex items-center gap-0.5 no-underline hover:no-underline"
                >
                  详情 <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              <div className="flex-1 min-h-[260px]">
                {pipelineDailyData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={pipelineDailyData} margin={{ top: 8, right: 4, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartColors.grid} />
                      <XAxis
                        dataKey="date"
                        axisLine={false}
                        tickLine={false}
                        tick={{ fill: chartColors.tick, fontSize: 11 }}
                        dy={6}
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
                      <Bar dataKey="done" name="已完成" fill="#0ea5e9" radius={[4, 4, 0, 0]} maxBarSize={24} />
                      <Bar dataKey="failed" name="失败" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={24} />
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-[260px] flex flex-col items-center justify-center text-xs text-slate-400 gap-2">
                    <Activity className="w-5 h-5 opacity-50" />
                    <span>暂无近 7 日流水线产出记录</span>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Bottom Row: Popular Articles + Quick Action Tiles */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Popular Articles */}
            <section className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-sky-500" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    热门文章排行
                  </h3>
                </div>
                <Link
                  to="/admin/posts"
                  className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline"
                >
                  管理全部 →
                </Link>
              </div>

              {popularArticles.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400 dark:text-slate-500">
                  暂无热门文章数据
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {popularArticles.map((article, idx) => (
                    <div
                      key={article.id}
                      className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0 group"
                    >
                      <span
                        className={`w-6 text-xs font-semibold tabular-nums ${
                          idx < 3
                            ? 'text-sky-600 dark:text-sky-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <Link
                        to={`/articles/${article.id}`}
                        className="flex-1 min-w-0 text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-sky-600 dark:hover:text-sky-400 truncate no-underline hover:no-underline"
                      >
                        {article.title}
                      </Link>
                      <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums shrink-0">
                        {article.view_count.toLocaleString()} 阅读
                      </span>
                      <Link
                        to={`/admin/posts/${article.id}/edit`}
                        className="text-xs text-slate-400 hover:text-sky-600 dark:hover:text-sky-400 opacity-0 group-hover:opacity-100 transition-opacity no-underline hover:no-underline shrink-0"
                      >
                        编辑
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Quick Action Tiles */}
            <section className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  快捷入口
                </h3>
                <span className="text-[11px] text-slate-400 dark:text-slate-500">按 ⌘K 搜索任意页面</span>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {quickActions.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className="group rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 hover:bg-white dark:hover:bg-slate-800 hover:border-sky-300 dark:hover:border-sky-700 p-3 transition-colors no-underline hover:no-underline"
                    >
                      <div className="flex items-center justify-between">
                        <Icon className="w-4 h-4 text-slate-500 dark:text-slate-400 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors" />
                        <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-sky-500 transition-colors" />
                      </div>
                      <div className="mt-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                        {item.label}
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                        {item.desc}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
};

export default AdminDashboard;