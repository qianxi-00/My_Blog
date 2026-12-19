import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ArticleListItem, Tag, getArticles, getTags } from '../../api/articles';
import {
  HotTopicListItem,
  HotTopicMeta,
  LearningPath,
  LearningPathOverview,
  getHotspots,
  getHotspotsMeta,
  getLearningPaths,
} from '../../api/hotspots';
import {
  AiDailyIndex,
  AiDailyTopics,
  getAiDailyIndex,
  getAiDailyTopics,
} from '../../api/aiDaily';
import {
  Prompt,
  PromptCategory,
  getPrompts,
  recordPromptUsage,
} from '../../api/prompts';
import {
  ForumCategory,
  ForumThreadListItem,
  getForumCategories,
  getForumThreads,
} from '../../api/forum';
import {
  ArchivesOverviewResponse,
  ArchivesYearBucket,
  getArchivesOverview,
  getRandomPick,
} from '../../api/stats';
import { copyToClipboard } from '../../utils/helpers';
import {
  ArchiveTab,
  DateFilter,
  HOTSPOT_GROUP_PAGE_SIZE,
  HeatmapCellData,
  LazyGroupState,
  PROMPT_CATEGORIES,
  PROMPT_CATEGORY_LABEL,
  extractYmd,
  getMonthBounds,
  isArchiveTab,
  resolveRandomPickPath,
} from './types';

interface UseArchivesDataOptions {
  showToast: (message: string, type: 'success' | 'error' | 'info') => void;
  scrollToContent: () => void;
}

export function useArchivesData({ showToast, scrollToContent }: UseArchivesDataOptions) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const tabFromUrl = searchParams.get('tab');
  const activeTab: ArchiveTab = isArchiveTab(tabFromUrl) ? tabFromUrl : 'articles';

  const setActiveTab = useCallback(
    (tab: ArchiveTab) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (tab === 'articles') {
            next.delete('tab');
          } else {
            next.set('tab', tab);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // 全局聚合数据 & 搜索 & 时间筛选
  const [overview, setOverview] = useState<ArchivesOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [randomLoading, setRandomLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<DateFilter>(null);

  // 1. 原创文章
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [articlesLoading, setArticlesLoading] = useState(true);
  const [articleView, setArticleView] = useState<'folders' | 'timeline'>('folders');
  const [expandedTags, setExpandedTags] = useState<Set<string>>(new Set());

  // 2. AI 热点精读（严格按组懒加载，零全表扫描）
  const [hotspotMeta, setHotspotMeta] = useState<HotTopicMeta | null>(null);
  const [hotspotMetaLoading, setHotspotMetaLoading] = useState(true);
  const [hotspotView, setHotspotView] = useState<'theme' | 'time'>('theme');
  const [openHotspotThemes, setOpenHotspotThemes] = useState<Set<string>>(new Set());
  const [openHotspotMonths, setOpenHotspotMonths] = useState<Record<string, boolean>>({});
  const [themeGroups, setThemeGroups] = useState<Record<string, LazyGroupState>>({});
  const [monthGroups, setMonthGroups] = useState<Record<string, LazyGroupState>>({});
  const [hotspotSearchItems, setHotspotSearchItems] = useState<HotTopicListItem[]>([]);
  const [hotspotSearchTotal, setHotspotSearchTotal] = useState(0);
  const [hotspotSearchLoading, setHotspotSearchLoading] = useState(false);
  const [dayHotspots, setDayHotspots] = useState<{
    date: string;
    items: HotTopicListItem[];
    total: number;
    loading: boolean;
  } | null>(null);

  // 3. 教学专栏路径
  const [learningOverview, setLearningOverview] = useState<LearningPathOverview | null>(null);
  const [learningLoading, setLearningLoading] = useState(false);
  const [learningLoaded, setLearningLoaded] = useState(false);
  const [expandedTracks, setExpandedTracks] = useState<Set<string>>(new Set());

  // 4. AI 日报
  const [dailyView, setDailyView] = useState<'theme' | 'date'>('theme');
  const [dailyIndex, setDailyIndex] = useState<AiDailyIndex | null>(null);
  const [dailyTopics, setDailyTopics] = useState<AiDailyTopics | null>(null);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [dailyLoaded, setDailyLoaded] = useState(false);
  const [openDailyTopicGroups, setOpenDailyTopicGroups] = useState<Set<string>>(new Set());
  const [expandedDailyTopics, setExpandedDailyTopics] = useState<Set<string>>(new Set());
  const [openDailyMonths, setOpenDailyMonths] = useState<Record<string, boolean>>({});

  // 5. Prompt 提示词库
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [promptsTotal, setPromptsTotal] = useState<number | null>(null);
  const [promptsLoading, setPromptsLoading] = useState(false);
  const [promptsLoaded, setPromptsLoaded] = useState(false);
  const [promptCategoryFilter, setPromptCategoryFilter] = useState<PromptCategory | 'All'>('All');
  const [copiedPromptId, setCopiedPromptId] = useState<number | null>(null);

  // 6. 社区精华讨论
  const [forumThreads, setForumThreads] = useState<ForumThreadListItem[]>([]);
  const [forumTotal, setForumTotal] = useState<number | null>(null);
  const [forumCategories, setForumCategories] = useState<ForumCategory[]>([]);
  const [forumLoading, setForumLoading] = useState(false);
  const [forumLoaded, setForumLoaded] = useState(false);
  const [forumCategoryId, setForumCategoryId] = useState<number | 'all'>('all');
  const [forumFilterMode, setForumFilterMode] = useState<'all' | 'solved' | 'featured'>('all');

  const normalizedQuery = searchQuery.trim().toLowerCase();

  useEffect(() => {
    let alive = true;

    getArchivesOverview()
      .then((data) => {
        if (alive) setOverview(data);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setOverviewLoading(false);
      });

    Promise.all([
      getTags().catch(() => [] as Tag[]),
      getArticles({ page: 1, page_size: 100, status: 'published' }).catch(() => ({
        data: [] as ArticleListItem[],
      })),
    ])
      .then(([tagsData, articlesRes]) => {
        if (!alive) return;
        const sorted = [...(articlesRes.data || [])].sort(
          (a, b) =>
            new Date(b.published_at || 0).getTime() - new Date(a.published_at || 0).getTime(),
        );
        setArticles(sorted);
        setTags(tagsData);
      })
      .finally(() => {
        if (alive) setArticlesLoading(false);
      });

    getHotspotsMeta()
      .then((meta) => {
        if (alive) setHotspotMeta(meta);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setHotspotMetaLoading(false);
      });

    getAiDailyIndex()
      .then((index) => {
        if (!alive || !index) return;
        setDailyIndex(index);
        if (index.months?.length) {
          setOpenDailyMonths({ [index.months[0].month]: true });
        }
      })
      .catch(() => {});

    return () => {
      alive = false;
    };
  }, []);

  const mountedRef = useRef(true);
  const tabInFlightRef = useRef<Record<'curriculum' | 'ai-daily' | 'prompts' | 'forum', boolean>>({
    curriculum: false,
    'ai-daily': false,
    prompts: false,
    forum: false,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadCurriculumTab = useCallback(() => {
    if (learningLoaded || tabInFlightRef.current.curriculum) return;
    tabInFlightRef.current.curriculum = true;
    setLearningLoading(true);
    getLearningPaths()
      .then((data) => {
        if (!mountedRef.current) return;
        setLearningOverview(data);
        const firstWithLessons = (data.tracks || []).find((t) => (t.lessons || []).length > 0);
        if (firstWithLessons) {
          setExpandedTracks(new Set([firstWithLessons.series_key]));
        }
      })
      .catch(() => {})
      .finally(() => {
        tabInFlightRef.current.curriculum = false;
        if (mountedRef.current) {
          setLearningLoading(false);
          setLearningLoaded(true);
        }
      });
  }, [learningLoaded]);

  const loadAiDailyTab = useCallback(() => {
    if (dailyLoaded || tabInFlightRef.current['ai-daily']) return;
    tabInFlightRef.current['ai-daily'] = true;
    setDailyLoading(true);
    getAiDailyTopics()
      .then((topics) => {
        if (!mountedRef.current) return;
        setDailyTopics(topics);
        if (topics?.topics?.length) {
          setOpenDailyTopicGroups(new Set([topics.topics[0].label]));
        }
      })
      .catch(() => {})
      .finally(() => {
        tabInFlightRef.current['ai-daily'] = false;
        if (mountedRef.current) {
          setDailyLoading(false);
          setDailyLoaded(true);
        }
      });
  }, [dailyLoaded]);

  const loadPromptsTab = useCallback(() => {
    if (promptsLoaded || tabInFlightRef.current.prompts) return;
    tabInFlightRef.current.prompts = true;
    setPromptsLoading(true);
    getPrompts({ page: 1, page_size: 50 })
      .then((res) => {
        if (!mountedRef.current) return;
        setPrompts(res.data || []);
        setPromptsTotal(res.total ?? (res.data || []).length);
      })
      .catch(() => {})
      .finally(() => {
        tabInFlightRef.current.prompts = false;
        if (mountedRef.current) {
          setPromptsLoading(false);
          setPromptsLoaded(true);
        }
      });
  }, [promptsLoaded]);

  const loadForumTab = useCallback(() => {
    if (forumLoaded || tabInFlightRef.current.forum) return;
    tabInFlightRef.current.forum = true;
    setForumLoading(true);
    Promise.all([
      getForumThreads({ page: 1, page_size: 50, sort: 'latest_activity' }).catch(() => null),
      getForumCategories().catch(() => [] as ForumCategory[]),
    ])
      .then(([threadsRes, cats]) => {
        if (!mountedRef.current) return;
        if (threadsRes) {
          setForumThreads(threadsRes.data || []);
          setForumTotal(threadsRes.total ?? (threadsRes.data || []).length);
        }
        setForumCategories(cats || []);
      })
      .finally(() => {
        tabInFlightRef.current.forum = false;
        if (mountedRef.current) {
          setForumLoading(false);
          setForumLoaded(true);
        }
      });
  }, [forumLoaded]);

  const prefetchArchiveTab = useCallback(
    (tab: ArchiveTab) => {
      if (tab === 'curriculum') loadCurriculumTab();
      else if (tab === 'ai-daily') loadAiDailyTab();
      else if (tab === 'prompts') loadPromptsTab();
      else if (tab === 'forum') loadForumTab();
    },
    [loadCurriculumTab, loadAiDailyTab, loadPromptsTab, loadForumTab],
  );

  useEffect(() => {
    prefetchArchiveTab(activeTab);
  }, [activeTab, prefetchArchiveTab]);

  const loadThemeGroup = useCallback(async (theme: string, nextPage = 1) => {
    setThemeGroups((prev) => {
      const existing = prev[theme];
      return {
        ...prev,
        [theme]: {
          items: existing?.items || [],
          total: existing?.total || 0,
          page: existing?.page || 0,
          loading: true,
          loaded: existing?.loaded || false,
        },
      };
    });

    try {
      const res = await getHotspots({
        page: nextPage,
        page_size: HOTSPOT_GROUP_PAGE_SIZE,
        status: 'published',
        topic_tag: theme,
        sort: 'hottest',
        admin: false,
      });
      setThemeGroups((prev) => {
        const existing = prev[theme];
        const merged = nextPage === 1 ? res.data : [...(existing?.items || []), ...res.data];
        return {
          ...prev,
          [theme]: {
            items: merged,
            total: res.total,
            page: nextPage,
            loading: false,
            loaded: true,
          },
        };
      });
    } catch {
      setThemeGroups((prev) => ({
        ...prev,
        [theme]: {
          items: prev[theme]?.items || [],
          total: prev[theme]?.total || 0,
          page: prev[theme]?.page || 1,
          loading: false,
          loaded: true,
        },
      }));
    }
  }, []);

  const loadMonthGroup = useCallback(async (month: string, nextPage = 1) => {
    const { from, to } = getMonthBounds(month);
    if (!from || !to) return;

    setMonthGroups((prev) => {
      const existing = prev[month];
      return {
        ...prev,
        [month]: {
          items: existing?.items || [],
          total: existing?.total || 0,
          page: existing?.page || 0,
          loading: true,
          loaded: existing?.loaded || false,
        },
      };
    });

    try {
      const res = await getHotspots({
        page: nextPage,
        page_size: HOTSPOT_GROUP_PAGE_SIZE,
        status: 'published',
        from,
        to,
        sort: 'latest',
        admin: false,
      });
      setMonthGroups((prev) => {
        const existing = prev[month];
        const merged = nextPage === 1 ? res.data : [...(existing?.items || []), ...res.data];
        return {
          ...prev,
          [month]: {
            items: merged,
            total: res.total,
            page: nextPage,
            loading: false,
            loaded: true,
          },
        };
      });
    } catch {
      setMonthGroups((prev) => ({
        ...prev,
        [month]: {
          items: prev[month]?.items || [],
          total: prev[month]?.total || 0,
          page: prev[month]?.page || 1,
          loading: false,
          loaded: true,
        },
      }));
    }
  }, []);

  const hotspotThemeCounts = useMemo(() => {
    const list = hotspotMeta?.topic_tag_counts || [];
    return [...list].sort((a, b) =>
      a.name === '未分类' ? 1 : b.name === '未分类' ? -1 : b.count - a.count,
    );
  }, [hotspotMeta]);

  const hotspotMonthCounts = useMemo(() => {
    const list = hotspotMeta?.archive_month_counts || [];
    return [...list].sort((a, b) => b.month.localeCompare(a.month));
  }, [hotspotMeta]);

  const filteredHotspotMonths = useMemo(() => {
    if (!dateFilter) return hotspotMonthCounts;
    if (dateFilter.mode === 'year') {
      return hotspotMonthCounts.filter((m) => m.month.startsWith(`${dateFilter.year}-`));
    }
    return hotspotMonthCounts.filter((m) => m.month === dateFilter.month);
  }, [hotspotMonthCounts, dateFilter]);

  const monthGroupsRef = useRef(monthGroups);
  monthGroupsRef.current = monthGroups;

  const themeGroupsRef = useRef(themeGroups);
  themeGroupsRef.current = themeGroups;

  useEffect(() => {
    if (activeTab !== 'hotspots' || hotspotView !== 'time') return;
    if (filteredHotspotMonths.length === 0) return;
    const targetMonth = filteredHotspotMonths[0].month;
    setOpenHotspotMonths((prev) => (prev[targetMonth] ? prev : { ...prev, [targetMonth]: true }));
    const existing = monthGroupsRef.current[targetMonth];
    if (!existing?.loaded && !existing?.loading) {
      void loadMonthGroup(targetMonth, 1);
    }
  }, [activeTab, hotspotView, filteredHotspotMonths, loadMonthGroup]);

  useEffect(() => {
    if (activeTab !== 'hotspots') return;
    const q = searchQuery.trim();
    if (!q) {
      setHotspotSearchItems([]);
      setHotspotSearchTotal(0);
      setHotspotSearchLoading(false);
      return;
    }

    let alive = true;
    setHotspotSearchLoading(true);
    const timer = window.setTimeout(() => {
      getHotspots({
        page: 1,
        page_size: 30,
        status: 'published',
        search: q,
        sort: 'latest',
        admin: false,
      })
        .then((res) => {
          if (!alive) return;
          setHotspotSearchItems(res.data || []);
          setHotspotSearchTotal(res.total || 0);
        })
        .catch(() => {
          if (!alive) return;
          setHotspotSearchItems([]);
          setHotspotSearchTotal(0);
        })
        .finally(() => {
          if (alive) setHotspotSearchLoading(false);
        });
    }, 260);

    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [activeTab, searchQuery]);

  useEffect(() => {
    if (!dateFilter || dateFilter.mode !== 'day') {
      setDayHotspots(null);
      return;
    }
    const targetDate = dateFilter.date;
    let alive = true;
    setDayHotspots({ date: targetDate, items: [], total: 0, loading: true });
    getHotspots({
      page: 1,
      page_size: 60,
      status: 'published',
      from: targetDate,
      to: targetDate,
      sort: 'latest',
      admin: false,
    })
      .then((res) => {
        if (!alive) return;
        setDayHotspots({
          date: targetDate,
          items: res.data || [],
          total: res.total || 0,
          loading: false,
        });
      })
      .catch(() => {
        if (!alive) return;
        setDayHotspots({ date: targetDate, items: [], total: 0, loading: false });
      });
    return () => {
      alive = false;
    };
  }, [dateFilter]);

  const handleRandomPick = useCallback(async () => {
    if (randomLoading) return;
    setRandomLoading(true);
    try {
      const picked = await getRandomPick();
      const target = resolveRandomPickPath(picked);
      if (target) {
        navigate(target);
        return;
      }
      throw new Error('empty random target');
    } catch {
      if (articles.length > 0) {
        const fallback = articles[Math.floor(Math.random() * articles.length)];
        navigate(`/articles/${fallback.id}`);
      } else {
        showToast('暂时没有可漫游的内容，请稍后再试', 'info');
      }
    } finally {
      setRandomLoading(false);
    }
  }, [articles, navigate, randomLoading, showToast]);

  const handleHeatmapSelectDay = useCallback(
    (cell: HeatmapCellData) => {
      const month = cell.date.slice(0, 7);
      const year = Number(cell.date.slice(0, 4));

      if (dateFilter?.mode === 'day' && dateFilter.date === cell.date) {
        setDateFilter(null);
        return;
      }

      setDateFilter({ mode: 'day', date: cell.date, month, year });

      if (cell.hotspots > 0 && (cell.articles === 0 || activeTab === 'hotspots')) {
        setActiveTab('hotspots');
        setHotspotView('time');
        setOpenHotspotMonths((prev) => ({ ...prev, [month]: true }));
        if (!monthGroupsRef.current[month]?.loaded && !monthGroupsRef.current[month]?.loading) {
          void loadMonthGroup(month, 1);
        }
      } else if (cell.articles > 0) {
        setActiveTab('articles');
        setArticleView('timeline');
      } else if (activeTab === 'hotspots') {
        setHotspotView('time');
        setOpenHotspotMonths((prev) => ({ ...prev, [month]: true }));
        if (!monthGroupsRef.current[month]?.loaded && !monthGroupsRef.current[month]?.loading) {
          void loadMonthGroup(month, 1);
        }
      } else {
        setActiveTab('articles');
        setArticleView('timeline');
      }

      scrollToContent();
    },
    [activeTab, dateFilter, loadMonthGroup, scrollToContent, setActiveTab],
  );

  const handleSelectYear = useCallback(
    (year: number | null) => {
      if (year === null) {
        setDateFilter(null);
        return;
      }
      setDateFilter({ mode: 'year', year });
      if (activeTab === 'hotspots') {
        setHotspotView('time');
      } else if (activeTab === 'articles') {
        setArticleView('timeline');
      } else {
        setActiveTab('articles');
        setArticleView('timeline');
      }
      scrollToContent();
    },
    [activeTab, scrollToContent, setActiveTab],
  );

  const handleClearDateFilter = useCallback(() => setDateFilter(null), []);

  const effectiveYears: ArchivesYearBucket[] = useMemo(() => {
    if (overview?.years?.length) {
      return [...overview.years].sort((a, b) => b.year - a.year);
    }
    const map = new Map<number, ArchivesYearBucket>();
    articles.forEach((a) => {
      const ymd = extractYmd(a.published_at);
      if (!ymd) return;
      const y = Number(ymd.slice(0, 4));
      const prev = map.get(y) || { year: y, total: 0, articles: 0, hotspots: 0 };
      prev.articles += 1;
      prev.total += 1;
      map.set(y, prev);
    });
    hotspotMonthCounts.forEach((m) => {
      const y = Number(m.month.slice(0, 4));
      if (!Number.isFinite(y)) return;
      const prev = map.get(y) || { year: y, total: 0, articles: 0, hotspots: 0 };
      prev.hotspots += m.count;
      prev.total += m.count;
      map.set(y, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.year - a.year);
  }, [overview?.years, articles, hotspotMonthCounts]);

  const domainCounts = useMemo(() => {
    const articlesCount = overview?.counts.articles ?? articles.length;
    const hotspotsCount = overview?.counts.hotspots ?? hotspotMeta?.total_published ?? null;
    const curriculumCount =
      overview?.counts.curriculum_lessons ?? learningOverview?.published_lessons ?? null;
    const dailyCount = overview?.counts.ai_daily_days ?? dailyIndex?.total ?? null;
    const promptsCount = overview?.counts.prompts ?? promptsTotal ?? null;
    const forumCount = overview?.counts.forum_threads ?? forumTotal ?? null;
    const total =
      overview?.counts.total ??
      articlesCount +
        (hotspotsCount ?? 0) +
        (promptsCount ?? 0) +
        (forumCount ?? 0) +
        (dailyCount ?? 0);

    return {
      articles: articlesCount,
      hotspots: hotspotsCount,
      curriculum: curriculumCount,
      daily: dailyCount,
      prompts: promptsCount,
      forum: forumCount,
      total,
    };
  }, [
    overview,
    articles.length,
    hotspotMeta?.total_published,
    learningOverview?.published_lessons,
    dailyIndex?.total,
    promptsTotal,
    forumTotal,
  ]);

  const filteredArticles = useMemo(() => {
    return articles.filter((a) => {
      if (dateFilter) {
        const ymd = extractYmd(a.published_at);
        if (!ymd) return false;
        if (dateFilter.mode === 'day' && ymd !== dateFilter.date) return false;
        if (dateFilter.mode === 'month' && !ymd.startsWith(dateFilter.month)) return false;
        if (dateFilter.mode === 'year' && !ymd.startsWith(`${dateFilter.year}-`)) return false;
      }
      if (!normalizedQuery) return true;
      const inTitle = a.title.toLowerCase().includes(normalizedQuery);
      const inSummary = (a.summary || '').toLowerCase().includes(normalizedQuery);
      const inCat = (a.category || '').toLowerCase().includes(normalizedQuery);
      const inTags = (a.tags || []).some((t) => t.name.toLowerCase().includes(normalizedQuery));
      return inTitle || inSummary || inCat || inTags;
    });
  }, [articles, dateFilter, normalizedQuery]);

  const articleFolders = useMemo(() => {
    const groups: Array<{ key: string; name: string; items: ArticleListItem[] }> = [];
    const seenArticleIds = new Set<number>();

    tags.forEach((tag) => {
      const matched = filteredArticles.filter((a) => a.tags.some((t) => t.name === tag.name));
      if (matched.length > 0) {
        matched.forEach((m) => seenArticleIds.add(m.id));
        groups.push({ key: `tag-${tag.id}`, name: tag.name, items: matched });
      }
    });

    groups.sort((a, b) => b.items.length - a.items.length);

    const untagged = filteredArticles.filter((a) => !seenArticleIds.has(a.id));
    if (untagged.length > 0) {
      groups.push({ key: 'tag-untagged', name: '未归类标签', items: untagged });
    }
    return groups;
  }, [tags, filteredArticles]);

  const articleTimeline = useMemo(() => {
    const yearMap = new Map<string, Map<string, ArticleListItem[]>>();
    filteredArticles.forEach((article) => {
      const ymd = extractYmd(article.published_at);
      const year = ymd ? ymd.slice(0, 4) : '更早';
      const month = ymd ? ymd.slice(0, 7) : '未标日期';
      if (!yearMap.has(year)) yearMap.set(year, new Map());
      const mMap = yearMap.get(year)!;
      if (!mMap.has(month)) mMap.set(month, []);
      mMap.get(month)!.push(article);
    });

    return Array.from(yearMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([year, mMap]) => {
        const months = Array.from(mMap.entries())
          .sort((a, b) => b[0].localeCompare(a[0]))
          .map(([month, items]) => ({ month, items }));
        const total = months.reduce((sum, m) => sum + m.items.length, 0);
        return { year, total, months };
      });
  }, [filteredArticles]);

  const filteredTracks: LearningPath[] = useMemo(() => {
    const tracks = learningOverview?.tracks || [];
    if (!normalizedQuery) return tracks;
    return tracks
      .map((track) => {
        const trackMatches =
          track.title.toLowerCase().includes(normalizedQuery) ||
          (track.subtitle || '').toLowerCase().includes(normalizedQuery) ||
          (track.description || '').toLowerCase().includes(normalizedQuery) ||
          (track.primary_category || '').toLowerCase().includes(normalizedQuery);
        const matchingLessons = (track.lessons || []).filter((l) =>
          l.title.toLowerCase().includes(normalizedQuery),
        );
        if (trackMatches) return track;
        if (matchingLessons.length > 0) {
          return { ...track, lessons: matchingLessons };
        }
        return null;
      })
      .filter((t): t is LearningPath => t !== null);
  }, [learningOverview?.tracks, normalizedQuery]);

  const filteredDailyTopics = useMemo(() => {
    if (!dailyTopics) return [];
    if (!normalizedQuery) return dailyTopics.topics;
    return dailyTopics.topics
      .map((topic) => {
        const labelHit = topic.label.toLowerCase().includes(normalizedQuery);
        const items = labelHit
          ? topic.items
          : topic.items.filter(
              (item) =>
                item.title.toLowerCase().includes(normalizedQuery) ||
                (item.summary || '').toLowerCase().includes(normalizedQuery) ||
                item.date.includes(normalizedQuery),
            );
        if (items.length === 0) return null;
        return { ...topic, items, count: items.length };
      })
      .filter((t): t is NonNullable<typeof t> => t !== null);
  }, [dailyTopics, normalizedQuery]);

  const filteredDailyMonths = useMemo(() => {
    if (!dailyIndex) return [];
    if (!normalizedQuery) return dailyIndex.months;
    return dailyIndex.months
      .map((month) => {
        const days = (month.days || []).filter(
          (d) =>
            d.date.includes(normalizedQuery) ||
            d.label.toLowerCase().includes(normalizedQuery) ||
            month.label.toLowerCase().includes(normalizedQuery),
        );
        if (days.length === 0) return null;
        return { ...month, days, count: days.length };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);
  }, [dailyIndex, normalizedQuery]);

  const promptCategoryCounts = useMemo(() => {
    const counts: Record<PromptCategory, number> = {
      Dev: 0,
      Writing: 0,
      Business: 0,
      Academic: 0,
      Thinking: 0,
      Growth: 0,
      Other: 0,
    };
    prompts.forEach((p) => {
      const cat = PROMPT_CATEGORY_LABEL[p.category] ? p.category : 'Other';
      counts[cat] += 1;
    });
    return counts;
  }, [prompts]);

  const groupedPrompts = useMemo(() => {
    const filtered = prompts.filter((p) => {
      const cat: PromptCategory = PROMPT_CATEGORY_LABEL[p.category] ? p.category : 'Other';
      if (promptCategoryFilter !== 'All' && cat !== promptCategoryFilter) return false;
      if (!normalizedQuery) return true;
      return (
        p.title.toLowerCase().includes(normalizedQuery) ||
        (p.description || '').toLowerCase().includes(normalizedQuery) ||
        (p.content || '').toLowerCase().includes(normalizedQuery) ||
        cat.toLowerCase().includes(normalizedQuery) ||
        (PROMPT_CATEGORY_LABEL[cat] || '').includes(normalizedQuery)
      );
    });

    return PROMPT_CATEGORIES.map((catDef) => ({
      ...catDef,
      items: filtered.filter((p) => {
        const cat: PromptCategory = PROMPT_CATEGORY_LABEL[p.category] ? p.category : 'Other';
        return cat === catDef.key;
      }),
    })).filter((g) => g.items.length > 0);
  }, [prompts, promptCategoryFilter, normalizedQuery]);

  const filteredForumThreads = useMemo(() => {
    return forumThreads.filter((t) => {
      if (forumCategoryId !== 'all' && t.category_id !== forumCategoryId) return false;
      if (forumFilterMode === 'solved' && !t.is_solved) return false;
      if (forumFilterMode === 'featured' && !t.is_featured && !t.is_pinned) return false;
      if (!normalizedQuery) return true;
      return (
        t.title.toLowerCase().includes(normalizedQuery) ||
        (t.category_name || '').toLowerCase().includes(normalizedQuery) ||
        (t.author_display_name || t.author_nickname || '').toLowerCase().includes(normalizedQuery)
      );
    });
  }, [forumThreads, forumCategoryId, forumFilterMode, normalizedQuery]);

  const toggleArticleTag = useCallback((name: string) => {
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }, []);

  const toggleHotspotTheme = useCallback(
    (theme: string) => {
      setOpenHotspotThemes((prev) => {
        const next = new Set(prev);
        const willOpen = !next.has(theme);
        if (willOpen) {
          next.add(theme);
          if (!themeGroupsRef.current[theme]?.loaded && !themeGroupsRef.current[theme]?.loading) {
            void loadThemeGroup(theme, 1);
          }
        } else {
          next.delete(theme);
        }
        return next;
      });
    },
    [loadThemeGroup],
  );

  const toggleHotspotMonth = useCallback(
    (month: string) => {
      setOpenHotspotMonths((prev) => {
        const willOpen = !prev[month];
        if (willOpen && !monthGroupsRef.current[month]?.loaded && !monthGroupsRef.current[month]?.loading) {
          void loadMonthGroup(month, 1);
        }
        return { ...prev, [month]: willOpen };
      });
    },
    [loadMonthGroup],
  );

  const toggleTrack = useCallback((seriesKey: string) => {
    setExpandedTracks((prev) => {
      const next = new Set(prev);
      if (next.has(seriesKey)) next.delete(seriesKey);
      else next.add(seriesKey);
      return next;
    });
  }, []);

  const toggleDailyTopicGroup = useCallback((label: string) => {
    setOpenDailyTopicGroups((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }, []);

  const toggleDailyTopicExpand = useCallback((label: string) => {
    setExpandedDailyTopics((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  }, []);

  const toggleDailyMonth = useCallback((month: string) => {
    setOpenDailyMonths((prev) => ({
      ...prev,
      [month]: !prev[month],
    }));
  }, []);

  const handleNavigateArticle = useCallback(
    (id: number) => navigate(`/articles/${id}`),
    [navigate],
  );

  const handleNavigateHotspot = useCallback(
    (id: number) => navigate(`/hotspots/${id}`),
    [navigate],
  );

  const handleCopyPrompt = useCallback(
    async (prompt: Prompt, e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const ok = await copyToClipboard(prompt.content || '');
      if (ok) {
        setCopiedPromptId(prompt.id);
        showToast('已复制 Prompt 内容到剪贴板', 'success');
        setPrompts((prev) =>
          prev.map((item) =>
            item.id === prompt.id
              ? {
                  ...item,
                  use_count: (item.use_count ?? item.usage_count ?? 0) + 1,
                }
              : item,
          ),
        );
        recordPromptUsage(prompt.id).catch(() => {});
        window.setTimeout(() => {
          setCopiedPromptId((curr) => (curr === prompt.id ? null : curr));
        }, 2000);
      } else {
        showToast('复制失败，请进入详情页手动复制', 'error');
      }
    },
    [showToast],
  );

  return {
    activeTab,
    setActiveTab,
    prefetchArchiveTab,
    overview,
    overviewLoading,
    randomLoading,
    handleRandomPick,
    searchQuery,
    setSearchQuery,
    normalizedQuery,
    dateFilter,
    setDateFilter,
    handleHeatmapSelectDay,
    handleSelectYear,
    handleClearDateFilter,
    effectiveYears,
    domainCounts,
    tagsCount: tags.length,
    // 1. articles
    articlesLoading,
    articleView,
    setArticleView,
    filteredArticlesCount: filteredArticles.length,
    articleFolders,
    articleTimeline,
    expandedTags,
    toggleArticleTag,
    handleNavigateArticle,
    // 2. hotspots
    hotspotMeta,
    hotspotMetaLoading,
    hotspotView,
    setHotspotView,
    hotspotThemeCounts,
    hotspotMonthCounts,
    filteredHotspotMonths,
    openHotspotThemes,
    openHotspotMonths,
    themeGroups,
    monthGroups,
    hotspotSearchItems,
    hotspotSearchTotal,
    hotspotSearchLoading,
    dayHotspots,
    toggleHotspotTheme,
    toggleHotspotMonth,
    loadThemeGroup,
    loadMonthGroup,
    handleNavigateHotspot,
    // 3. curriculum
    learningOverview,
    learningLoading,
    filteredTracks,
    expandedTracks,
    toggleTrack,
    // 4. ai-daily
    dailyView,
    setDailyView,
    dailyLoading,
    dailyIndex,
    dailyTopics,
    filteredDailyTopics,
    filteredDailyMonths,
    openDailyTopicGroups,
    expandedDailyTopics,
    openDailyMonths,
    toggleDailyTopicGroup,
    toggleDailyTopicExpand,
    toggleDailyMonth,
    // 5. prompts
    promptsLoading,
    totalPromptsCount: prompts.length,
    promptCategoryFilter,
    setPromptCategoryFilter,
    promptCategoryCounts,
    groupedPrompts,
    copiedPromptId,
    handleCopyPrompt,
    // 6. forum
    forumLoading,
    forumCategories,
    forumCategoryId,
    setForumCategoryId,
    forumFilterMode,
    setForumFilterMode,
    filteredForumThreads,
  };
}
