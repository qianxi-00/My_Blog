import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Bot, ExternalLink } from 'lucide-react';
import { ListSkeleton } from '../components/Skeleton';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { usePageMeta } from '../utils/pageMeta';
import * as m from 'motion/react-m';
import { ShinyText, SPRING_TABS, useMotion } from '../components/motion';
import {
  HubTab,
  MAX_READ_IDS,
  NormalizedFeedItem,
  NormalizedHotStory,
  TAB_CONFIG,
  VALID_TABS,
  buildAiSummaryQuestion,
  formatExactTime,
  loadReadIds,
  loadStarredMap,
  normalizeFeedItem,
  persistReadIds,
  persistStarredMap,
} from '../components/aihot/aihotUtils';
import { useAiHotData } from '../components/aihot/useAiHotData';
import AiHotFeedTab from '../components/aihot/AiHotFeedTab';
import AiHotStoriesTab from '../components/aihot/AiHotStoriesTab';
import AiHotTopicsTab from '../components/aihot/AiHotTopicsTab';

const LazyAiDaily = lazyWithRetry(() => import('./AiDaily'));
const LazyAiWeekly = lazyWithRetry(() => import('./AiWeekly'));
const LazyLeaderboard = lazyWithRetry(() => import('./Leaderboard'));
const LazyAiResets = lazyWithRetry(() => import('./AiResets'));

const AiHotHub: React.FC = () => {
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  const activeTab: HubTab = VALID_TABS.includes(tab as HubTab) ? (tab as HubTab) : 'feed';

  usePageMeta({
    title: 'AI 实时情报中枢 · DevLog',
    description:
      '一站聚合 AI 实时动态流、48h 热点事件时间线、公司与技术主题追踪、日报周月报、模型实测榜与额度重置监控。',
  });

  useEffect(() => {
    if (tab && !VALID_TABS.includes(tab as HubTab)) {
      navigate('/aihot/feed', { replace: true });
    }
  }, [tab, navigate]);

  const switchTab = (next: HubTab) => {
    navigate(`/aihot/${next}`);
  };

  // Read IDs persisted in localStorage['aihot-read-ids'] (capped at 500)
  const [readIds, setReadIds] = useState<string[]>(() => loadReadIds());
  const readSet = useMemo(() => new Set(readIds), [readIds]);

  // Starred ("稍后精读") bookmarks persisted locally with lightweight snapshot
  const [starredMap, setStarredMap] = useState<Record<string, NormalizedFeedItem>>(() =>
    loadStarredMap()
  );
  const starredItems = useMemo(() => Object.values(starredMap).reverse(), [starredMap]);
  const [summarizingAi, setSummarizingAi] = useState(false);
  const [digestKind, setDigestKind] = useState<'daily' | 'weekly'>('daily');

  const visibleFeedRef = useRef<NormalizedFeedItem[]>([]);
  const visibleHotRef = useRef<NormalizedHotStory[]>([]);

  const {
    feedSelected,
    feedAll,
    feedUpdatedAt,
    feedLoading,
    feedUnavailable,
    hotStories,
    hotUpdatedAt,
    hotLoading,
    hotUnavailable,
    topics,
    topicsUpdatedAt,
    topicsLoading,
    topicsUnavailable,
  } = useAiHotData(activeTab);

  const toggleStar = useCallback((item: NormalizedFeedItem) => {
    setStarredMap((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = item;
      }
      persistStarredMap(next);
      return next;
    });
  }, []);

  const markRead = useCallback((id: string) => {
    setReadIds((prev) => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id].slice(-MAX_READ_IDS);
      persistReadIds(next);
      return next;
    });
  }, []);

  const markManyRead = useCallback((ids: string[]) => {
    if (!ids.length) return;
    setReadIds((prev) => {
      const existing = new Set(prev);
      const additions = ids.filter((id) => !existing.has(id));
      if (!additions.length) return prev;
      const next = [...prev, ...additions].slice(-MAX_READ_IDS);
      persistReadIds(next);
      return next;
    });
  }, []);

  const handleFilteredFeedChange = useCallback((items: NormalizedFeedItem[]) => {
    visibleFeedRef.current = items;
  }, []);

  const handleFilteredHotChange = useCallback((stories: NormalizedHotStory[]) => {
    visibleHotRef.current = stories;
  }, []);

  const handleSummarizeWithAi = useCallback(async () => {
    if (summarizingAi) return;
    setSummarizingAi(true);
    try {
      let headlines: string[] = [];
      const currentHot = visibleHotRef.current;
      const currentFeed = visibleFeedRef.current;

      if (activeTab === 'hot' && currentHot.length > 0) {
        headlines = currentHot
          .slice(0, 8)
          .map((s) => `${s.title}${s.sourceNames.length ? `（${s.sourceNames.slice(0, 2).join('/')}）` : ''}`);
      } else if (currentFeed.length > 0) {
        headlines = currentFeed
          .slice(0, 8)
          .map((it) => `${it.title}${it.sourceName ? `（${it.sourceName}）` : ''}`);
      } else if (feedSelected.length > 0) {
        headlines = feedSelected
          .slice(0, 8)
          .map((it) => `${it.title}${it.sourceName ? `（${it.sourceName}）` : ''}`);
      } else if (hotStories.length > 0) {
        headlines = hotStories.slice(0, 8).map((s) => s.title);
      } else {
        try {
          const res = await fetch('/data/ai-feed.json', { cache: 'no-store' });
          if (res.ok) {
            const data = await res.json();
            const list =
              Array.isArray(data?.selected) && data.selected.length > 0
                ? data.selected
                : Array.isArray(data?.all)
                  ? data.all
                  : [];
            headlines = list
              .slice(0, 8)
              .map((raw: any, i: number) => normalizeFeedItem(raw, i))
              .map((it: NormalizedFeedItem) => `${it.title}${it.sourceName ? `（${it.sourceName}）` : ''}`);
          }
        } catch {
          /* graceful fallback prompt below */
        }
      }

      const question = buildAiSummaryQuestion(headlines);
      window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    } finally {
      setSummarizingAi(false);
    }
  }, [activeTab, feedSelected, hotStories, summarizingAi]);

  const liveTimestamp =
    (activeTab === 'feed' && feedUpdatedAt) ||
    (activeTab === 'hot' && hotUpdatedAt) ||
    (activeTab === 'topics' && topicsUpdatedAt) ||
    feedUpdatedAt ||
    hotUpdatedAt ||
    topicsUpdatedAt;

  return (
    <div className="min-h-screen transition-colors">
      {/* Unified Linear Intelligence Hub Header */}
      <header className="border-b border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                <span className="inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                <ShinyText speedSeconds={6}>AI Intelligence Hub</ShinyText>
                {liveTimestamp && (
                  <span className="tabular-nums text-slate-400 dark:text-slate-500">
                    · 更新于 {formatExactTime(liveTimestamp)}
                  </span>
                )}
              </div>
              <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                AI 情报中心
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                一站聚合实时动态流、48h 热点事件时间线、公司/技术主题追踪、日报周月报、模型实测榜与额度重置监控。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0 text-xs text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => void handleSummarizeWithAi()}
                disabled={summarizingAi}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 text-white dark:bg-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-slate-100 px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 shadow-sm whitespace-nowrap"
              >
                <Bot className="w-3.5 h-3.5 shrink-0" />
                <span>{summarizingAi ? '正在提取…' : 'AI 提炼今日情报脉络'}</span>
              </button>
              <a
                href="https://aihot.news"
                target="_blank"
                rel="noreferrer noopener"
                className="no-underline hover:no-underline inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap"
              >
                <span>Data source: AIHOT</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          {/* Clean Segmented 6-Tab Navigation */}
          <nav
            aria-label="AI 情报中心导航"
            className="mt-5 flex items-center gap-1 overflow-x-auto pb-1 -mx-1 px-1"
          >
            <div className="inline-flex items-center gap-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-950/60 p-1 min-w-max">
              {TAB_CONFIG.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => switchTab(item.key)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'text-slate-900 dark:text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {isActive && (
                      <m.span
                        layoutId={allowSpringLayout ? 'aihot-hub-tab' : undefined}
                        transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
                        aria-hidden="true"
                        className="absolute inset-0 rounded-lg bg-white dark:bg-slate-800 shadow-sm ring-1 ring-slate-200/80 dark:ring-slate-700"
                      />
                    )}
                    <Icon
                      className={`relative z-10 w-3.5 h-3.5 ${
                        isActive ? 'text-primary-500' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <span className="relative z-10 hidden sm:inline">{item.label}</span>
                    <span className="relative z-10 sm:hidden">{item.shortLabel}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </div>
      </header>

      {/* Main Tab Body */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 md:py-8">
        <div key={activeTab} className="tab-enter">
          {activeTab === 'feed' && (
            <AiHotFeedTab
              feedSelected={feedSelected}
              feedAll={feedAll}
              starredItems={starredItems}
              starredMap={starredMap}
              readSet={readSet}
              loading={feedLoading}
              unavailable={feedUnavailable}
              onMarkRead={markRead}
              onMarkManyRead={markManyRead}
              onToggleStar={toggleStar}
              onFilteredItemsChange={handleFilteredFeedChange}
            />
          )}

          {activeTab === 'hot' && (
            <AiHotStoriesTab
              hotStories={hotStories}
              loading={hotLoading}
              unavailable={hotUnavailable}
              onFilteredStoriesChange={handleFilteredHotChange}
            />
          )}

          {activeTab === 'topics' && (
            <AiHotTopicsTab
              topics={topics}
              loading={topicsLoading}
              unavailable={topicsUnavailable}
              readSet={readSet}
              starredMap={starredMap}
              onMarkRead={markRead}
              onToggleStar={toggleStar}
            />
          )}

          {activeTab === 'digest' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
                  <button
                    type="button"
                    onClick={() => setDigestKind('daily')}
                    className={`rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                      digestKind === 'daily'
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    AI 日报
                  </button>
                  <button
                    type="button"
                    onClick={() => setDigestKind('weekly')}
                    className={`rounded-md px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                      digestKind === 'weekly'
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    AI 周报 / 月报
                  </button>
                </div>
              </div>

              <div key={digestKind} className="tab-enter">
                <Suspense fallback={<ListSkeleton rows={3} />}>
                  {digestKind === 'daily' ? <LazyAiDaily embedded /> : <LazyAiWeekly embedded />}
                </Suspense>
              </div>
            </div>
          )}

          {activeTab === 'leaderboard' && (
            <Suspense fallback={<ListSkeleton rows={4} />}>
              <LazyLeaderboard embedded />
            </Suspense>
          )}

          {activeTab === 'resets' && (
            <Suspense fallback={<ListSkeleton rows={3} />}>
              <LazyAiResets embedded />
            </Suspense>
          )}
        </div>
      </main>
    </div>
  );
};

export default AiHotHub;
