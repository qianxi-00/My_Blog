import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  Database,
  Loader2,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { PipelineOverview } from '../../api/adminOps';
import { AdminBadge, AdminStatCard } from '../admin/AdminPrimitives';
import { RollingNumber } from '../motion';

interface PipelineOverviewCardsProps {
  data: PipelineOverview | null;
  isDark: boolean;
}

const PipelineOverviewCards: React.FC<PipelineOverviewCardsProps> = React.memo(({ data, isDark }) => {
  const chartColors = useMemo(
    () => ({
      grid: isDark ? '#1e293b' : '#e2e8f0',
      tick: '#64748b',
      tooltipBg: isDark ? '#0f172a' : '#ffffff',
      tooltipBorder: isDark ? '#1e293b' : '#e2e8f0',
      tooltipText: isDark ? '#e2e8f0' : '#0f172a',
    }),
    [isDark]
  );

  const dailyChartData = useMemo(
    () =>
      (data?.daily_7d || []).map((d) => ({
        date: d.date.slice(5),
        fullDate: d.date,
        done: d.done || 0,
        failed: d.failed || 0,
      })),
    [data]
  );

  const curriculum = data?.curriculum_progress;
  const phase1Completed = Boolean(data?.phase1_completed ?? curriculum?.phase1_completed);
  const dailyQuota = data?.daily_quota || 50;
  const scheduleWindow = data?.schedule_window || '00:30–23:30 CST';
  const todayCounts = data?.today_counts || { pending: 0, running: 0, polishing: 0, done: 0, failed: 0, total: 0 };
  const allCounts = data?.all_job_counts || { pending: 0, running: 0, polishing: 0, done: 0, failed: 0 };
  const bank = data?.bank_counts || { pending: 0, used: 0, skipped: 0, total: 0 };
  const reworkCounts = data?.rework_counts || {
    pending: 0,
    running: 0,
    done: 0,
    failed: 0,
    legacy_auto_today: 0,
    legacy_auto_cap: 10,
  };

  const donePct = Math.min(100, dailyQuota > 0 ? Math.round((todayCounts.done / dailyQuota) * 100) : 0);
  const runningPct = Math.min(
    100 - donePct,
    dailyQuota > 0 ? Math.round((todayCounts.running / dailyQuota) * 100) : 0
  );
  const failedPct = Math.min(
    100 - donePct - runningPct,
    dailyQuota > 0 ? Math.round((todayCounts.failed / dailyQuota) * 100) : 0
  );

  const bankTotalSafe = Math.max(1, bank.total || bank.pending + bank.used + bank.skipped);
  const bankPendingPct = Math.round((bank.pending / bankTotalSafe) * 100);
  const bankUsedPct = Math.round((bank.used / bankTotalSafe) * 100);
  const runwayDays = dailyQuota > 0 ? Math.floor(bank.pending / dailyQuota) : 0;

  return (
    <>
      {/* Today's Quota Progress Card */}
      <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-3.5">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              <Activity className="w-4 h-4 text-sky-500" />
              今日高产配额进度（{scheduleWindow} 按槽位发布）
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums">
                <RollingNumber value={todayCounts.done} format={{ useGrouping: false }} />
              </span>
              <span className="text-base font-medium text-slate-400 dark:text-slate-500 tabular-nums">
                / <RollingNumber value={dailyQuota} format={{ useGrouping: false }} /> 篇
              </span>
              <span className="ml-1 px-2 py-0.5 rounded-full bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 text-xs font-semibold tabular-nums">
                <RollingNumber value={donePct} format={{ useGrouping: false }} suffix="%" />
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sky-500" />
              已完成 <RollingNumber value={todayCounts.done} format={{ useGrouping: false }} />
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-sky-300 dark:bg-sky-400/60" />
              运行中 <RollingNumber value={todayCounts.running} format={{ useGrouping: false }} />
            </span>
            {(todayCounts.polishing || 0) > 0 && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-400" />
                待精修 <RollingNumber value={todayCounts.polishing || 0} format={{ useGrouping: false }} />
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-slate-300 dark:bg-slate-600" />
              待执行 <RollingNumber value={todayCounts.pending} format={{ useGrouping: false }} />
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-rose-500" />
              失败 <RollingNumber value={todayCounts.failed} format={{ useGrouping: false }} />
            </span>
            <span className="text-slate-400">
              今日总排期 <RollingNumber value={todayCounts.total} format={{ useGrouping: false }} />
            </span>
          </div>
        </div>

        <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
          <div
            className="h-full bg-sky-500 transition-[width] duration-300 motion-reduce:transition-none"
            style={{ width: `${donePct}%` }}
            title={`已完成 ${todayCounts.done}`}
          />
          <div
            className="h-full bg-sky-300 dark:bg-sky-400/60 transition-[width] duration-300 motion-reduce:transition-none"
            style={{ width: `${runningPct}%` }}
            title={`运行中 ${todayCounts.running}`}
          />
          <div
            className="h-full bg-rose-500 transition-[width] duration-300 motion-reduce:transition-none"
            style={{ width: `${failedPct}%` }}
            title={`失败 ${todayCounts.failed}`}
          />
        </div>
      </section>

      {/* Phase-1 Curriculum Progress Card */}
      {curriculum && curriculum.tracks && curriculum.tracks.length > 0 && (
        <section className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-primary-500" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                AI 系统教学路径进度（一至四期）
              </h3>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                已发布 {curriculum.published_count} / {curriculum.total_lessons} 讲 · 待排 {curriculum.pending_count} 讲
              </span>
            </div>
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              每日 12 讲按序推进，完结自动回补为 50 篇前沿深读
            </span>
          </div>

          {phase1Completed && (
            <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 px-4 py-3 flex items-start gap-2.5 text-xs text-emerald-800 dark:text-emerald-200">
              <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">一期 5 条教学路径已全部收官！</div>
                <p className="mt-0.5 text-emerald-700/90 dark:text-emerald-300/90">
                  未使用的教学槽位已自动回补为每日 {dailyQuota} 篇前沿深度拆解不断档，你可以随时筹备并导入二期教学大纲。
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {curriculum.tracks.map((track) => {
              const total = Math.max(track.total_lessons || 0, 1);
              const pct = Math.min(100, Math.round((track.published_count / total) * 100));
              return (
                <div
                  key={track.series_key}
                  className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {track.phase_label && (
                        <span className="inline-block mb-1 px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-[10px] font-medium text-slate-600 dark:text-slate-300">
                          {track.phase_label}
                        </span>
                      )}
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 line-clamp-2 leading-snug">
                        {track.title}
                      </div>
                    </div>
                    {track.completed && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${track.completed ? 'bg-emerald-500' : 'bg-sky-500'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        {track.published_count}/{track.total_lessons} 讲
                      </span>
                      <span>待写 {track.pending_count}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 4 Status KPI Cards + Rework Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <AdminStatCard
          label="待执行 (Pending)"
          value={todayCounts.pending}
          subtext={`队列总计 ${allCounts.pending}`}
          icon={<Clock className="w-4 h-4" />}
          tone="default"
        />
        <AdminStatCard
          label="生成中 (Running)"
          value={todayCounts.running}
          subtext={`全池运行中 ${allCounts.running}`}
          icon={
            <Loader2
              className={`w-4 h-4 ${
                todayCounts.running > 0 ? 'animate-spin motion-reduce:animate-none' : ''
              }`}
            />
          }
          tone="sky"
        />
        <AdminStatCard
          label="已完成 (Done)"
          value={todayCounts.done}
          subtext={`历史累计 ${allCounts.done.toLocaleString()}`}
          icon={<CheckCircle2 className="w-4 h-4" />}
          tone="emerald"
        />
        <AdminStatCard
          label="失败 (Failed)"
          value={todayCounts.failed}
          subtext={`历史失败 ${allCounts.failed}（支持批量重入）`}
          icon={<AlertCircle className="w-4 h-4" />}
          tone={todayCounts.failed > 0 || allCounts.failed > 0 ? 'rose' : 'default'}
        />
        <AdminStatCard
          label="旧文翻新 / 精修"
          value={
            <>
              <RollingNumber value={reworkCounts.legacy_auto_today} format={{ useGrouping: false }} />
              <span className="text-sm font-medium text-slate-400 dark:text-slate-500">
                {' '}/ <RollingNumber value={reworkCounts.legacy_auto_cap} format={{ useGrouping: false }} />
              </span>
            </>
          }
          subtext={`待跑 ${reworkCounts.pending} · 运行 ${reworkCounts.running} · 失败 ${reworkCounts.failed}`}
          icon={<Wrench className="w-4 h-4" />}
          tone={reworkCounts.failed > 0 ? 'rose' : 'amber'}
          className="col-span-2 lg:col-span-1"
        />
      </div>

      {/* 7-Day Trend + Topic Bank Inventory */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* 7-Day Production Chart */}
        <section className="lg:col-span-7 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                近 7 日产能趋势
              </h3>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                虚线为每日配额基准（{dailyQuota} 篇）
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" /> 完成
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" /> 失败
              </span>
            </div>
          </div>

          <div className="h-60">
            {dailyChartData.length > 0 ? (
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={dailyChartData} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartColors.grid} />
                  <XAxis
                    dataKey="date"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: chartColors.tick, fontSize: 11 }}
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
                  <ReferenceLine
                    y={dailyQuota}
                    stroke={isDark ? '#475569' : '#94a3b8'}
                    strokeDasharray="4 4"
                  />
                  <Bar dataKey="done" name="已完成" fill="#0ea5e9" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar dataKey="failed" name="失败" fill="#f43f5e" radius={[4, 4, 0, 0]} maxBarSize={28} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                暂无近 7 日统计
              </div>
            )}
          </div>
        </section>

        {/* Topic Bank Inventory Card */}
        <section className="lg:col-span-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-sky-500" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  选题池库存（hotspot_topic_bank）
                </h3>
              </div>
              <AdminBadge tone="slate" size="xs">
                约 {runwayDays} 天余量
              </AdminBadge>
            </div>

            <div className="mt-4">
              <div className="flex items-baseline justify-between">
                <span className="text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                  <RollingNumber value={bank.pending} />
                </span>
                <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                  总入库 <RollingNumber value={bank.total} /> 篇
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                可用待写选题（pending）
              </p>
            </div>

            <div className="mt-4 h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              <div
                className="h-full bg-sky-500"
                style={{ width: `${bankPendingPct}%` }}
                title={`pending ${bank.pending}`}
              />
              <div
                className="h-full bg-emerald-500"
                style={{ width: `${bankUsedPct}%` }}
                title={`used ${bank.used}`}
              />
              <div
                className="h-full bg-slate-400 dark:bg-slate-600"
                style={{ width: `${Math.max(0, 100 - bankPendingPct - bankUsedPct)}%` }}
                title={`skipped ${bank.skipped}`}
              />
            </div>
          </div>

          <div className="mt-5 grid grid-cols-3 gap-2.5 pt-4 border-t border-slate-100 dark:border-slate-800">
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/40 p-2.5">
              <div className="text-[11px] text-slate-400 dark:text-slate-500">待消费 (Pending)</div>
              <div className="mt-1 text-base font-semibold text-sky-600 dark:text-sky-400 tabular-nums">
                <RollingNumber value={bank.pending} />
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/40 p-2.5">
              <div className="text-[11px] text-slate-400 dark:text-slate-500">已成稿 (Used)</div>
              <div className="mt-1 text-base font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                <RollingNumber value={bank.used} />
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/40 p-2.5">
              <div className="text-[11px] text-slate-400 dark:text-slate-500">已跳过 (Skipped)</div>
              <div className="mt-1 text-base font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                <RollingNumber value={bank.skipped} />
              </div>
            </div>
          </div>
        </section>
      </div>
    </>
  );
});

PipelineOverviewCards.displayName = 'PipelineOverviewCards';
export default PipelineOverviewCards;
