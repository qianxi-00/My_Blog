import React, { useCallback, useRef, useState } from 'react';
import { Calendar, Search, X } from 'lucide-react';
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
import { CitationInput } from '../utils/citations';

const Archives: React.FC = () => {
  const { showToast } = useToast();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [citationTarget, setCitationTarget] = useState<CitationInput | null>(null);

  const scrollToContent = useCallback(() => {
    window.requestAnimationFrame(() => {
      const reduced =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      contentRef.current?.scrollIntoView({
        behavior: reduced ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  }, []);

  const data = useArchivesData({ showToast, scrollToContent });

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
        onClearFilter={data.handleClearDateFilter}
      />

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
                  className={`shrink-0 inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/70 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">{tab.shortLabel}</span>
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span
                    className={`ml-0.5 px-1.5 py-0.5 rounded-md text-[11px] tabular-nums ${
                      active
                        ? 'bg-white/15 text-white dark:bg-slate-900/15 dark:text-slate-900'
                        : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                    }`}
                  >
                    {count !== null ? count : '—'}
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
                onClick={data.handleClearDateFilter}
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
