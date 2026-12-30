import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookMarked,
  Calendar,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileCode2,
  Flame,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { CitationModal } from '../components/CitationModal';
import { useToast } from '../components/Toast';
import { AiDailyDomainSection } from '../components/archives/AiDailyDomainSection';
import { ArchivesHero } from '../components/archives/ArchivesHero';
import { ArticlesDomainSection } from '../components/archives/ArticlesDomainSection';
import { ContributionHeatmapCard } from '../components/archives/ContributionHeatmapCard';
import { CurriculumDomainSection } from '../components/archives/CurriculumDomainSection';
import { ForumDomainSection } from '../components/archives/ForumDomainSection';
import { GeekPassportCard } from '../components/archives/GeekPassportCard';
import { HotspotsDomainSection } from '../components/archives/HotspotsDomainSection';
import { PromptsDomainSection } from '../components/archives/PromptsDomainSection';
import {
  ARCHIVE_SEARCH_PLACEHOLDER,
  ARCHIVE_TABS,
  ArchiveTab,
} from '../components/archives/types';
import { useArchivesData } from '../components/archives/useArchivesData';
import {
  ArchiveChronicleItem,
  ArchiveWindowFilter,
  ContributionHeatmapCell,
  SVG_HEATMAP_LEVEL_CLASSES,
  buildArchiveBibliographyMarkdown,
  buildArchiveBibtexBundle,
  buildArchiveScopeLabel,
  buildBibliographyFilename,
  buildContributionHeatmap,
  downloadArchiveTextFile,
  filterArchiveItemsByWindow,
} from '../utils/archiveInsights';
import { CitationInput } from '../utils/citations';
import { copyToClipboard } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_TABS, useMotion } from '../components/motion';

const SVG_CELL_SIZE = 11;
const SVG_CELL_GAP = 3;
const SVG_CELL_STEP = SVG_CELL_SIZE + SVG_CELL_GAP;
const SVG_LEFT_PAD = 24;
const SVG_TOP_PAD = 18;
const SVG_RIGHT_PAD = 6;
const SVG_BOTTOM_PAD = 6;

const WEEKDAY_AXIS_LABELS: ReadonlyArray<{ row: number; label: string }> = [
  { row: 1, label: '一' },
  { row: 3, label: '三' },
  { row: 5, label: '五' },
];

const Archives: React.FC = () => {
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';
  usePageMeta({
    title: '知识档案馆与编年总目 · DevLog',
    description:
      '全景收录 DevLog 原创深文、1260+ AI 前沿论文精读、五大系统教学专栏、精选提示词与极客社区思辨归档。',
  });
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [citationTarget, setCitationTarget] = useState<CitationInput | null>(null);
  const [cockpitOpen, setCockpitOpen] = useState(true);
  const [hoveredCell, setHoveredCell] = useState<ContributionHeatmapCell | null>(null);
  const [weekFilter, setWeekFilter] = useState<{
    mode: 'week';
    startDate: string;
    endDate: string;
  } | null>(null);

  const scrollToContent = useCallback(() => {
    window.requestAnimationFrame(() => {
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      contentRef.current?.scrollIntoView?.({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  }, []);

  const data = useArchivesData({ showToast, scrollToContent });

  // 0 额外请求：复用归档页已加载的原创文章与前沿热点序列
  const loadedArticleChronicles = useMemo<ArchiveChronicleItem[]>(() => {
    const items: ArchiveChronicleItem[] = [];
    for (const yearBlock of data.articleTimeline) {
      for (const monthBlock of yearBlock.months) {
        for (const article of monthBlock.items) {
          items.push({
            id: article.id,
            kind: 'article',
            title: article.title,
            publishedAt: article.published_at,
            slug: article.slug,
            url: `/articles/${article.id}`,
            summary: article.summary,
            category: article.category,
            tags: (article.tags || []).map((t) => t.name),
            author: article.author?.display_name || article.author?.username || null,
          });
        }
      }
    }
    return items;
  }, [data.articleTimeline]);

  const loadedHotspotChronicles = useMemo<ArchiveChronicleItem[]>(() => {
    const byId = new Map<number, ArchiveChronicleItem>();
    const collect = (
      list?: ReadonlyArray<{
        id: number;
        title: string;
        slug?: string;
        published_at?: string;
        topic_date?: string;
        summary?: string;
        primary_category?: string;
        topic_tag?: string | null;
        tags?: string[];
        review_score?: number | null;
      }>,
    ) => {
      if (!list) return;
      for (const item of list) {
        if (!item || byId.has(item.id)) continue;
        byId.set(item.id, {
          id: item.id,
          kind: 'hotspot',
          title: item.title,
          publishedAt: item.published_at || item.topic_date,
          slug: item.slug,
          url: `/hotspots/${item.id}`,
          summary: item.summary,
          category: item.topic_tag || item.primary_category || null,
          tags: item.tags || [],
          reviewScore: item.review_score ?? null,
        });
      }
    };

    collect(data.dayHotspots?.items);
    collect(data.hotspotSearchItems);
    Object.values(data.monthGroups).forEach((group) => collect(group.items));
    Object.values(data.themeGroups).forEach((group) => collect(group.items));

    return Array.from(byId.values());
  }, [data.dayHotspots?.items, data.hotspotSearchItems, data.monthGroups, data.themeGroups]);

  const activeWindowFilter = useMemo<ArchiveWindowFilter>(
    () => weekFilter || data.dateFilter,
    [weekFilter, data.dateFilter],
  );

  const heatmapModel = useMemo(
    () =>
      buildContributionHeatmap({
        heatmapDays: data.overview?.heatmap || [],
        items: [...loadedArticleChronicles, ...loadedHotspotChronicles],
      }),
    [data.overview?.heatmap, loadedArticleChronicles, loadedHotspotChronicles],
  );

  const recentActiveMonths = useMemo(
    () => heatmapModel.monthBuckets.filter((m) => m.count > 0).slice(0, 12),
    [heatmapModel.monthBuckets],
  );

  const exportableItems = useMemo<ArchiveChronicleItem[]>(() => {
    const windowFilteredArticles = filterArchiveItemsByWindow(
      loadedArticleChronicles,
      activeWindowFilter,
    );
    const windowFilteredHotspots = filterArchiveItemsByWindow(
      loadedHotspotChronicles,
      activeWindowFilter,
    ).filter((item) => {
      if (!data.normalizedQuery) return true;
      const q = data.normalizedQuery;
      return (
        item.title.toLowerCase().includes(q) ||
        (item.summary || '').toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q) ||
        (item.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
    return [...windowFilteredArticles, ...windowFilteredHotspots];
  }, [loadedArticleChronicles, loadedHotspotChronicles, activeWindowFilter, data.normalizedQuery]);

  const exportScopeLabel = useMemo(
    () => buildArchiveScopeLabel(activeWindowFilter, data.searchQuery),
    [activeWindowFilter, data.searchQuery],
  );

  const svgWidth = SVG_LEFT_PAD + heatmapModel.weeks.length * SVG_CELL_STEP + SVG_RIGHT_PAD;
  const svgHeight = SVG_TOP_PAD + 7 * SVG_CELL_STEP + SVG_BOTTOM_PAD;

  const handleOpenCurriculumFromPassport = useCallback(() => {
    data.setActiveTab('curriculum');
    scrollToContent();
  }, [data.setActiveTab, scrollToContent]);

  const handleOpenCitation = useCallback((input: CitationInput) => {
    setCitationTarget(input);
  }, []);

  const handleCloseCitation = useCallback(() => {
    setCitationTarget(null);
  }, []);

  const handleSelectCockpitCell = useCallback(
    (cell: ContributionHeatmapCell) => {
      setWeekFilter(null);
      data.handleHeatmapSelectDay({
        date: cell.date,
        count: cell.count,
        articles: cell.articles,
        hotspots: cell.hotspots,
        level: cell.level,
      });
    },
    [data.handleHeatmapSelectDay],
  );

  const handleSelectMonthPill = useCallback(
    (month: string) => {
      setWeekFilter(null);
      if (data.dateFilter?.mode === 'month' && data.dateFilter.month === month) {
        data.handleClearDateFilter();
        return;
      }
      const year = Number(month.slice(0, 4));
      data.setDateFilter({ mode: 'month', month, year });
      if (data.activeTab === 'hotspots') {
        data.setHotspotView('time');
      } else if (data.activeTab === 'articles') {
        data.setArticleView('timeline');
      } else {
        data.setActiveTab('articles');
        data.setArticleView('timeline');
      }
    },
    [
      data.activeTab,
      data.dateFilter,
      data.handleClearDateFilter,
      data.setActiveTab,
      data.setArticleView,
      data.setDateFilter,
      data.setHotspotView,
    ],
  );

  const handleSelectWeekFromCell = useCallback(
    (cell: ContributionHeatmapCell) => {
      const month = cell.date.slice(0, 7);
      const year = Number(cell.date.slice(0, 4));
      setWeekFilter({ mode: 'week', startDate: cell.weekStart, endDate: cell.weekEnd });
      data.setDateFilter({ mode: 'month', month, year });
      showToast(`已锁定周度文献窗：${cell.weekStart} 至 ${cell.weekEnd}`, 'info');
    },
    [data.setDateFilter, showToast],
  );

  const handleClearAllWindowFilters = useCallback(() => {
    setWeekFilter(null);
    data.handleClearDateFilter();
  }, [data.handleClearDateFilter]);

  const handleExportMarkdown = useCallback(() => {
    if (exportableItems.length === 0) {
      showToast('当前筛选范围内暂无已加载的文献条目，可清除筛选或展开热点月份后再导出', 'info');
      return;
    }
    const origin =
      typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
        ? window.location.origin
        : undefined;
    const md = buildArchiveBibliographyMarkdown(exportableItems, {
      scopeLabel: exportScopeLabel,
      query: data.searchQuery,
      siteOrigin: origin,
    });
    const filename = buildBibliographyFilename(exportScopeLabel, 'md');
    const ok = downloadArchiveTextFile(filename, md, 'text/markdown;charset=utf-8');
    if (ok) {
      showToast(`已导出《DevLog 学术文献编年总目》(.md)，共 ${exportableItems.length} 篇`, 'success');
    } else {
      showToast('浏览器阻止了文件下载，请重试', 'error');
    }
  }, [data.searchQuery, exportScopeLabel, exportableItems, showToast]);

  const handleExportBibtex = useCallback(() => {
    if (exportableItems.length === 0) {
      showToast('当前筛选范围内暂无已加载的文献条目，可清除筛选或展开热点月份后再导出', 'info');
      return;
    }
    const origin =
      typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
        ? window.location.origin
        : undefined;
    const bib = buildArchiveBibtexBundle(exportableItems, {
      scopeLabel: exportScopeLabel,
      query: data.searchQuery,
      siteOrigin: origin,
    });
    const filename = buildBibliographyFilename(exportScopeLabel, 'bib');
    const ok = downloadArchiveTextFile(filename, bib, 'application/x-bibtex;charset=utf-8');
    if (ok) {
      showToast(`已导出 Overleaf BibTeX 文献包 (.bib)，共 ${exportableItems.length} 条`, 'success');
    } else {
      showToast('浏览器阻止了文件下载，请重试', 'error');
    }
  }, [data.searchQuery, exportScopeLabel, exportableItems, showToast]);

  const handleCopyBibtex = useCallback(async () => {
    if (exportableItems.length === 0) {
      showToast('当前筛选范围内暂无可复制的 BibTeX 条目', 'info');
      return;
    }
    const origin =
      typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
        ? window.location.origin
        : undefined;
    const bib = buildArchiveBibtexBundle(exportableItems, {
      scopeLabel: exportScopeLabel,
      query: data.searchQuery,
      siteOrigin: origin,
    });
    const ok = await copyToClipboard(bib);
    if (ok) {
      showToast(`已复制 ${exportableItems.length} 条 BibTeX 文献到剪贴板`, 'success');
    } else {
      showToast('复制失败，请直接点击「导出 .bib」下载文献包', 'error');
    }
  }, [data.searchQuery, exportScopeLabel, exportableItems, showToast]);

  const isSvgCellSelected = (cell: ContributionHeatmapCell): boolean => {
    if (weekFilter) {
      return cell.date >= weekFilter.startDate && cell.date <= weekFilter.endDate;
    }
    if (!data.dateFilter) return false;
    if (data.dateFilter.mode === 'day') return cell.date === data.dateFilter.date;
    if (data.dateFilter.mode === 'month') return cell.month === data.dateFilter.month;
    return cell.date.startsWith(`${data.dateFilter.year}-`);
  };

  const getTabCount = (key: ArchiveTab): number | null => {
    switch (key) {
      case 'articles':
        return data.domainCounts.articles;
      case 'hotspots':
        return data.domainCounts.hotspots;
      case 'curriculum':
        return data.domainCounts.curriculum;
      case 'ai-daily':
        return data.domainCounts.daily;
      case 'prompts':
        return data.domainCounts.prompts;
      case 'forum':
        return data.domainCounts.forum;
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-3.5 sm:px-6 py-6 sm:py-12 md:py-14 space-y-5 sm:space-y-6 fade-up">
      {/* ===== 顶部 Hero & 快捷入口 & 4 张 KPI 统计卡 ===== */}
      <ArchivesHero
        overview={data.overview}
        overviewLoading={data.overviewLoading}
        articlesLoading={data.articlesLoading}
        hotspotMetaLoading={data.hotspotMetaLoading}
        domainCounts={data.domainCounts}
        tagsCount={data.tagsCount}
        hotspotThemeCount={data.hotspotThemeCounts.length}
        hotspotMonthCount={data.hotspotMonthCounts.length}
        randomLoading={data.randomLoading}
        onRandomPick={data.handleRandomPick}
      />

      {/* ===== 个人极客知识护照（本地跨模块足迹 + JSON 跨设备迁移） ===== */}
      <GeekPassportCard
        totalLessons={data.learningOverview?.total_lessons ?? null}
        onNotify={showToast}
        onOpenCurriculumTab={handleOpenCurriculumFromPassport}
      />

      {/* ===== GitHub 风格 365 天贡献热力图 ===== */}
      <ContributionHeatmapCard
        heatmap={data.overview?.heatmap || []}
        years={data.effectiveYears}
        loading={data.overviewLoading && !data.overview}
        dateFilter={data.dateFilter}
        onSelectDay={data.handleHeatmapSelectDay}
        onSelectYear={data.handleSelectYear}
        onClearFilter={handleClearAllWindowFilters}
      />

      {/* ===== 全站 52 周科研演进热力图 & 文献总目导出舱（可折叠） ===== */}
      <section
        aria-label="全站 52 周科研演进热力图与文献总目导出舱"
        data-testid="research-evolution-cockpit"
        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 min-w-0 overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
              <Activity className="w-4 h-4" />
            </span>
            <h2 className="text-sm sm:text-[15px] font-semibold text-slate-900 dark:text-white tracking-tight">
              全站 52 周科研演进热力图 &amp; 文献总目导出舱
            </h2>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
              <BookMarked className="w-3 h-3 text-sky-500 shrink-0" />
              当前可编译 <RollingNumber value={exportableItems.length} /> 篇
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="export-chronicle-md"
              onClick={handleExportMarkdown}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 transition-colors"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              导出编年目录 (.md)
            </button>
            <button
              type="button"
              data-testid="export-chronicle-bib"
              onClick={handleExportBibtex}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              <FileCode2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              导出 BibTeX (.bib)
            </button>
            <button
              type="button"
              data-testid="copy-chronicle-bib"
              onClick={() => void handleCopyBibtex()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" />
              复制 .bib
            </button>
            <button
              type="button"
              data-testid="toggle-research-cockpit"
              aria-expanded={cockpitOpen}
              onClick={() => setCockpitOpen((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors"
            >
              <span>{cockpitOpen ? '收起' : '展开'}</span>
              {cockpitOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {cockpitOpen && (
          <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800/80 space-y-4">
            {/* 统计胶囊 */}
            <div
              data-testid="research-cockpit-stats"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"
            >
              <SpotlightCard className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  52 周累计科研产出
                </div>
                <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                  <span className="text-lg font-bold text-slate-900 dark:text-white">
                    <RollingNumber value={heatmapModel.totalCount} locales="zh-CN" />
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    篇 · 活跃 <RollingNumber value={heatmapModel.activeDays} /> 天
                  </span>
                </div>
              </SpotlightCard>

              <SpotlightCard className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  最长连续日更 Streak
                </div>
                <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                  <span className="text-lg font-bold text-slate-900 dark:text-white">
                    <RollingNumber value={heatmapModel.longestStreak} />
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    天 · 当前 <RollingNumber value={heatmapModel.currentStreak} /> 天
                  </span>
                </div>
              </SpotlightCard>

              <SpotlightCard className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  最高产月份
                </div>
                <div className="mt-1 flex items-baseline gap-2 tabular-nums">
                  <span className="text-lg font-bold text-slate-900 dark:text-white">
                    {heatmapModel.peakMonth ? heatmapModel.peakMonth.month : '——'}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {heatmapModel.peakMonth ? `${heatmapModel.peakMonth.count} 篇` : '暂无记录'}
                  </span>
                </div>
              </SpotlightCard>

              <SpotlightCard className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3.5 py-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center justify-between gap-1">
                  <span>原创 vs 热点比例</span>
                  <span className="tabular-nums font-medium text-slate-700 dark:text-slate-200">
                    {heatmapModel.originalPercent}% / {heatmapModel.hotspotPercent}%
                  </span>
                </div>
                <div
                  className="mt-2 h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden flex"
                  aria-hidden="true"
                >
                  <div
                    className="h-full bg-sky-500 transition-all"
                    style={{ width: `${heatmapModel.originalPercent}%` }}
                  />
                  <div
                    className="h-full bg-emerald-500 transition-all"
                    style={{ width: `${heatmapModel.hotspotPercent}%` }}
                  />
                </div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  <span>原创 <RollingNumber value={heatmapModel.totalArticles} /></span>
                  <span>热点 <RollingNumber value={heatmapModel.totalHotspots} /></span>
                </div>
              </SpotlightCard>
            </div>

            {/* 原生高清 SVG 52 周热力矩阵 */}
            <div className="rounded-xl border border-slate-200/70 dark:border-slate-800/90 bg-slate-50/40 dark:bg-slate-950/40 p-3">
              <div className="max-w-full overflow-x-auto pb-1 custom-scrollbar">
                <svg
                  role="img"
                  aria-label={`全站 52 周科研活跃热力图（${heatmapModel.startDate} 至 ${heatmapModel.endDate}）`}
                  data-testid="research-heatmap-svg"
                  viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                  width={svgWidth}
                  height={svgHeight}
                  className="block min-w-max select-none"
                  onMouseLeave={() => setHoveredCell(null)}
                >
                  {/* 月份刻度 */}
                  {heatmapModel.monthLabels.map((m) => (
                    <text
                      key={`${m.colIndex}-${m.month}`}
                      x={SVG_LEFT_PAD + m.colIndex * SVG_CELL_STEP}
                      y={11}
                      fontSize="10"
                      className="fill-slate-400 dark:fill-slate-500"
                    >
                      {m.label}
                    </text>
                  ))}

                  {/* 星期刻度 */}
                  {WEEKDAY_AXIS_LABELS.map((item) => (
                    <text
                      key={item.row}
                      x={4}
                      y={SVG_TOP_PAD + item.row * SVG_CELL_STEP + 9}
                      fontSize="10"
                      className="fill-slate-400 dark:fill-slate-500"
                    >
                      {item.label}
                    </text>
                  ))}

                  {/* 52 周 × 7 天 SVG 矩阵单元格 */}
                  {heatmapModel.weeks.map((week, colIndex) => (
                    <g key={colIndex}>
                      {week.map((cell, rowIndex) => {
                        if (!cell) return null;
                        const selected = isSvgCellSelected(cell);
                        const x = SVG_LEFT_PAD + colIndex * SVG_CELL_STEP;
                        const y = SVG_TOP_PAD + rowIndex * SVG_CELL_STEP;
                        return (
                          <rect
                            key={cell.date}
                            x={x}
                            y={y}
                            width={SVG_CELL_SIZE}
                            height={SVG_CELL_SIZE}
                            rx={2.5}
                            ry={2.5}
                            role="button"
                            tabIndex={0}
                            data-heatmap-date={cell.date}
                            data-heatmap-month={cell.month}
                            data-heatmap-level={cell.level}
                            aria-label={`${cell.date}：共 ${cell.count} 篇（原创 ${cell.articles}，热点 ${cell.hotspots}）`}
                            onMouseEnter={() => setHoveredCell(cell)}
                            onFocus={() => setHoveredCell(cell)}
                            onClick={() => handleSelectCockpitCell(cell)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleSelectCockpitCell(cell);
                              }
                            }}
                            className={`cursor-pointer transition-opacity hover:opacity-80 focus:outline-none ${SVG_HEATMAP_LEVEL_CLASSES[cell.level]} ${
                              selected
                                ? 'stroke-sky-500 dark:stroke-sky-400 stroke-[1.75]'
                                : 'stroke-slate-300/40 dark:stroke-slate-700/40 stroke-[0.5]'
                            }`}
                          >
                            <title>
                              {cell.date} · 共 {cell.count} 篇（原创 {cell.articles} · 热点{' '}
                              {cell.hotspots}）
                            </title>
                          </rect>
                        );
                      })}
                    </g>
                  ))}
                </svg>
              </div>

              {/* 底部交互详情与图例 */}
              <div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2 text-slate-500 dark:text-slate-400 tabular-nums">
                  {hoveredCell ? (
                    <>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {hoveredCell.date}
                      </span>
                      <span>
                        共 {hoveredCell.count} 篇（原创 {hoveredCell.articles} · 热点{' '}
                        {hoveredCell.hotspots}）
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSelectWeekFromCell(hoveredCell)}
                        className="px-2 py-0.5 rounded-md border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[11px] font-medium hover:bg-sky-100 dark:hover:bg-sky-500/20 transition-colors"
                      >
                        筛选该周 ({hoveredCell.weekStart.slice(5)}~{hoveredCell.weekEnd.slice(5)})
                      </button>
                    </>
                  ) : (
                    <span>
                      导出范围：<strong className="text-slate-700 dark:text-slate-200">{exportScopeLabel}</strong>
                      （点击任意 SVG 方格或下方月份胶囊即可下钻速筛）
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                  <span>低</span>
                  {([0, 1, 2, 3, 4] as const).map((lvl) => (
                    <svg key={lvl} width="10" height="10" aria-hidden="true">
                      <rect
                        width="10"
                        height="10"
                        rx="2"
                        className={SVG_HEATMAP_LEVEL_CLASSES[lvl]}
                      />
                    </svg>
                  ))}
                  <span>高</span>
                </div>
              </div>
            </div>

            {/* 月度快速下钻胶囊 + 一键清除筛选 */}
            <div
              data-testid="cockpit-month-pills"
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                  月份速筛：
                </span>
                {recentActiveMonths.length > 0 ? (
                  recentActiveMonths.map((bucket) => {
                    const active =
                      !weekFilter &&
                      data.dateFilter?.mode === 'month' &&
                      data.dateFilter.month === bucket.month;
                    return (
                      <button
                        key={bucket.month}
                        type="button"
                        data-month-pill={bucket.month}
                        onClick={() => handleSelectMonthPill(bucket.month)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors tabular-nums ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600 dark:bg-emerald-500 dark:text-slate-950 dark:border-emerald-500'
                            : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-emerald-300 dark:hover:border-emerald-500/40'
                        }`}
                      >
                        <span>{bucket.month}</span>
                        <span
                          className={`text-[11px] ${
                            active
                              ? 'text-emerald-100 dark:text-slate-900/80'
                              : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {bucket.count}
                        </span>
                      </button>
                    );
                  })
                ) : (
                  <span className="text-xs text-slate-400 dark:text-slate-500">
                    近 52 周暂无月度统计数据
                  </span>
                )}
              </div>

              {activeWindowFilter && (
                <button
                  type="button"
                  data-testid="cockpit-clear-filter"
                  onClick={handleClearAllWindowFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border border-sky-200 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-500/25 transition-colors"
                >
                  <X className="w-3 h-3" />
                  清除筛选 · 回看全量
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      {/* ===== 统一即时搜索 + 6 大知识域 Tab ===== */}
      <div ref={contentRef} className="scroll-mt-20 space-y-5 min-w-0">
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3.5 min-w-0">
          {/* 即时搜索框 */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={data.searchQuery}
              onChange={(e) => data.setSearchQuery(e.target.value)}
              placeholder={ARCHIVE_SEARCH_PLACEHOLDER[data.activeTab]}
              aria-label="搜索知识档案馆"
              className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-slate-950 focus:border-sky-400 dark:focus:border-sky-500 transition-colors"
            />
            {data.searchQuery && (
              <button
                type="button"
                onClick={() => data.setSearchQuery('')}
                aria-label="清空搜索"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* 6 域 Tab 栏 */}
          <div
            role="tablist"
            aria-label="知识域切换"
            className="flex items-center gap-1.5 max-w-full overflow-x-auto pb-1 -mx-0.5 px-0.5 custom-scrollbar"
          >
            {ARCHIVE_TABS.map((tab) => {
              const Icon = tab.icon;
              const active = data.activeTab === tab.key;
              const count = getTabCount(tab.key);
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => data.setActiveTab(tab.key)}
                  onMouseEnter={() => data.prefetchArchiveTab(tab.key)}
                  onFocus={() => data.prefetchArchiveTab(tab.key)}
                  className={`relative shrink-0 inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium border transition-colors whitespace-nowrap ${
                    active
                      ? 'text-white border-slate-900 dark:text-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {active && (
                    <m.span
                      layoutId={allowSpringLayout ? 'archives-domain-tab' : undefined}
                      transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-[11px] bg-slate-900 dark:bg-white"
                    />
                  )}
                  <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" />
                  <span className="relative z-10 sm:hidden">{tab.shortLabel}</span>
                  <span className="relative z-10 hidden sm:inline">{tab.label}</span>
                  <span
                    className={`relative z-10 ml-0.5 px-1.5 py-0.5 rounded-md text-[11px] tabular-nums ${
                      active
                        ? 'bg-white/15 text-white dark:bg-slate-900/15 dark:text-slate-900'
                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {count !== null ? <RollingNumber value={count} /> : '—'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 热力图时间筛选提示条 */}
        {data.dateFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/70 dark:bg-sky-500/10 px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-sky-900 dark:text-sky-200">
              <Calendar className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
              <span className="font-medium tabular-nums">
                {data.dateFilter.mode === 'day'
                  ? `已按日期筛选：${data.dateFilter.date}`
                  : data.dateFilter.mode === 'month'
                    ? `已按月份筛选：${data.dateFilter.month}`
                    : `已按年份筛选：${data.dateFilter.year} 年`}
              </span>
              {data.activeTab !== 'articles' && data.activeTab !== 'hotspots' && (
                <span className="text-sky-700/80 dark:text-sky-300/80">
                  （时间筛选作用于「原创文章」与「AI 热点精读」）
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {data.dateFilter.mode === 'day' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      data.setActiveTab('articles');
                      data.setArticleView('timeline');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-500/30 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-500/15 font-medium transition-colors"
                  >
                    当日文章
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      data.setActiveTab('hotspots');
                      data.setHotspotView('time');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-500/30 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-500/15 font-medium transition-colors"
                  >
                    当日热点
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (data.dateFilter?.mode === 'day') {
                        data.setDateFilter({
                          mode: 'month',
                          month: data.dateFilter.month,
                          year: data.dateFilter.year,
                        });
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-500/30 text-slate-600 dark:text-slate-300 hover:border-sky-300 font-medium transition-colors"
                  >
                    扩展至 {data.dateFilter.month}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleClearAllWindowFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium transition-colors"
              >
                <X className="w-3 h-3" />
                清除筛选
              </button>
            </div>
          </div>
        )}

        {/* 1. 原创文章 */}
        {data.activeTab === 'articles' && (
          <ArticlesDomainSection
            articleView={data.articleView}
            onChangeView={data.setArticleView}
            loading={data.articlesLoading}
            filteredCount={data.filteredArticlesCount}
            articleFolders={data.articleFolders}
            articleTimeline={data.articleTimeline}
            expandedTags={data.expandedTags}
            normalizedQuery={data.normalizedQuery}
            onToggleTag={data.toggleArticleTag}
            onNavigateArticle={data.handleNavigateArticle}
            onCite={handleOpenCitation}
          />
        )}

        {/* 2. AI 热点精读 */}
        {data.activeTab === 'hotspots' && (
          <HotspotsDomainSection
            hotspotView={data.hotspotView}
            onChangeView={data.setHotspotView}
            normalizedQuery={data.normalizedQuery}
            searchQuery={data.searchQuery}
            dateFilter={data.dateFilter}
            dayHotspots={data.dayHotspots}
            hotspotSearchItems={data.hotspotSearchItems}
            hotspotSearchTotal={data.hotspotSearchTotal}
            hotspotSearchLoading={data.hotspotSearchLoading}
            hotspotMeta={data.hotspotMeta}
            hotspotMetaLoading={data.hotspotMetaLoading}
            hotspotThemeCounts={data.hotspotThemeCounts}
            filteredHotspotMonths={data.filteredHotspotMonths}
            openHotspotThemes={data.openHotspotThemes}
            openHotspotMonths={data.openHotspotMonths}
            themeGroups={data.themeGroups}
            monthGroups={data.monthGroups}
            onToggleTheme={data.toggleHotspotTheme}
            onToggleMonth={data.toggleHotspotMonth}
            onLoadMoreTheme={data.loadThemeGroup}
            onLoadMoreMonth={data.loadMonthGroup}
            onNavigateHotspot={data.handleNavigateHotspot}
            onCite={handleOpenCitation}
          />
        )}

        {/* 3. 教学专栏路径 */}
        {data.activeTab === 'curriculum' && (
          <CurriculumDomainSection
            loading={data.learningLoading}
            learningOverview={data.learningOverview}
            filteredTracks={data.filteredTracks}
            expandedTracks={data.expandedTracks}
            normalizedQuery={data.normalizedQuery}
            onToggleTrack={data.toggleTrack}
          />
        )}

        {/* 4. AI 日报 */}
        {data.activeTab === 'ai-daily' && (
          <AiDailyDomainSection
            dailyView={data.dailyView}
            onChangeView={data.setDailyView}
            loading={data.dailyLoading}
            dailyTopics={data.dailyTopics}
            dailyIndex={data.dailyIndex}
            filteredDailyTopics={data.filteredDailyTopics}
            filteredDailyMonths={data.filteredDailyMonths}
            openDailyTopicGroups={data.openDailyTopicGroups}
            expandedDailyTopics={data.expandedDailyTopics}
            openDailyMonths={data.openDailyMonths}
            normalizedQuery={data.normalizedQuery}
            onToggleTopicGroup={data.toggleDailyTopicGroup}
            onToggleTopicExpand={data.toggleDailyTopicExpand}
            onToggleDailyMonth={data.toggleDailyMonth}
          />
        )}

        {/* 5. Prompt 提示词库 */}
        {data.activeTab === 'prompts' && (
          <PromptsDomainSection
            loading={data.promptsLoading}
            totalPromptsCount={data.totalPromptsCount}
            promptCategoryFilter={data.promptCategoryFilter}
            promptCategoryCounts={data.promptCategoryCounts}
            groupedPrompts={data.groupedPrompts}
            copiedPromptId={data.copiedPromptId}
            onSelectCategory={data.setPromptCategoryFilter}
            onCopyPrompt={data.handleCopyPrompt}
          />
        )}

        {/* 6. 社区精华讨论 */}
        {data.activeTab === 'forum' && (
          <ForumDomainSection
            loading={data.forumLoading}
            forumCategories={data.forumCategories}
            forumCategoryId={data.forumCategoryId}
            forumFilterMode={data.forumFilterMode}
            filteredForumThreads={data.filteredForumThreads}
            onSelectCategory={data.setForumCategoryId}
            onSelectFilterMode={data.setForumFilterMode}
          />
        )}
      </div>

      {/* 学术/工程多格式引用弹窗（受控模式，与全局 devlog:open-citation 互不冲突） */}
      <CitationModal
        isOpen={Boolean(citationTarget)}
        onClose={handleCloseCitation}
        source={citationTarget}
      />

      <footer className="pt-8 border-t border-slate-200/70 dark:border-slate-800/80 text-center">
        <p className="text-xs text-slate-400 dark:text-slate-500">
          持续记录与系统沉淀 · {new Date().getFullYear()}
        </p>
      </footer>
    </div>
  );
};

export default Archives;
