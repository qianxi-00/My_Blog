import React from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  Archive,
  FileText,
  Flame,
  FlaskConical,
  Layers,
  Network,
  Shuffle,
  TrendingUp,
} from 'lucide-react';
import { ArchivesOverviewResponse } from '../../api/stats';
import { Skeleton } from '../Skeleton';
import { ArchivesDomainCounts } from './types';

interface ArchivesHeroProps {
  overview: ArchivesOverviewResponse | null;
  overviewLoading: boolean;
  articlesLoading: boolean;
  hotspotMetaLoading: boolean;
  domainCounts: ArchivesDomainCounts;
  tagsCount: number;
  hotspotThemeCount: number;
  hotspotMonthCount: number;
  randomLoading: boolean;
  onRandomPick: () => void;
}

export const ArchivesHero: React.FC<ArchivesHeroProps> = React.memo(
  ({
    overview,
    overviewLoading,
    articlesLoading,
    hotspotMetaLoading,
    domainCounts,
    tagsCount,
    hotspotThemeCount,
    hotspotMonthCount,
    randomLoading,
    onRandomPick,
  }) => {
    return (
      <header className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-7">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-[11px] font-mono font-semibold tracking-wider text-slate-600 dark:text-slate-300 uppercase">
              <Archive className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>KNOWLEDGE ARCHIVE</span>
            </div>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
              知识档案馆
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
              全站六大知识域统一索引与 365 天创作脉络——涵盖原创文章、AI 热点精读、系统教学专栏、滚动日报、Prompt 提示词与社区精华讨论。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
            <Link
              to="/constellation"
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors whitespace-nowrap"
            >
              <Network className="w-4 h-4 text-sky-500 shrink-0" />
              <span>神经星图</span>
            </Link>
            <Link
              to="/lab"
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-400 no-underline hover:no-underline transition-colors whitespace-nowrap"
            >
              <FlaskConical className="w-4 h-4 text-indigo-500 shrink-0" />
              <span>实验室</span>
            </Link>
            <Link
              to="/observatory"
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-emerald-400 hover:text-emerald-600 dark:hover:text-emerald-400 no-underline hover:no-underline transition-colors whitespace-nowrap"
            >
              <Activity className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>观测台</span>
            </Link>
            <button
              type="button"
              onClick={onRandomPick}
              disabled={randomLoading}
              className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 transition-colors disabled:opacity-60 shadow-sm"
            >
              <Shuffle className={`w-4 h-4 ${randomLoading ? 'animate-spin' : ''}`} />
              <span>{randomLoading ? '正在抽取…' : '手气不错 · 随机漫游'}</span>
            </button>
          </div>
        </div>

        {/* 4 张清晰 KPI 统计卡 */}
        <div className="mt-5 sm:mt-6 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          {/* KPI 1: 全站知识总量 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4 min-w-0">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">全站知识总量</span>
              <Layers className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            </div>
            <div className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {overviewLoading && !overview && articlesLoading ? (
                <Skeleton className="h-7 w-20" />
              ) : (
                domainCounts.total.toLocaleString('zh-CN')
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
              6 大知识域持续沉淀
            </div>
          </div>

          {/* KPI 2: 原创文章 & 教学专栏 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4 min-w-0">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">原创文章 &amp; 专栏</span>
              <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            </div>
            <div className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {overviewLoading && articlesLoading ? (
                <Skeleton className="h-7 w-16" />
              ) : (
                domainCounts.articles.toLocaleString('zh-CN')
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              教学专栏 {domainCounts.curriculum ?? '—'} 讲 · 标签 {tagsCount} 个
            </div>
          </div>

          {/* KPI 3: AI 热点精读 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4 min-w-0">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">AI 热点精读</span>
              <TrendingUp className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            </div>
            <div className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {overviewLoading && hotspotMetaLoading ? (
                <Skeleton className="h-7 w-20" />
              ) : (
                (domainCounts.hotspots ?? 0).toLocaleString('zh-CN')
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {hotspotThemeCount > 0
                ? `${hotspotThemeCount} 个归一主题 · ${hotspotMonthCount} 个归档月`
                : '按主题与年月懒加载'}
            </div>
          </div>

          {/* KPI 4: 365天活跃 & 连续创作 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4 min-w-0">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">365 天活跃 / 连续</span>
              <Flame className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5 sm:gap-2">
              {overviewLoading && !overview ? (
                <Skeleton className="h-7 w-24" />
              ) : (
                <>
                  <span className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {overview?.active_days_365 ?? 0}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">天活跃</span>
                </>
              )}
            </div>
            <div className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400 tabular-nums truncate font-medium">
              {overviewLoading && !overview
                ? '统计中…'
                : `当前连续创作 ${overview?.streak_days ?? 0} 天`}
            </div>
          </div>
        </div>
      </header>
    );
  },
);

ArchivesHero.displayName = 'ArchivesHero';
