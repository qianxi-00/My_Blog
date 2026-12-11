import React, { useState, useEffect, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icons } from '../components/Icons';
import { getArticles, getTags, prefetchArticleDetail, ArticleListItem, Tag } from '../api/articles';
import {
  getHotspots,
  getHotspotsMeta,
  HotTopicListItem,
  HotTopicMeta,
  prefetchHotspotDetail,
} from '../api/hotspots';
import { getAiDailyIndex, getAiDailyTopics, AiDailyIndex, AiDailyTopics } from '../api/aiDaily';
import { formatCompactNumber } from '../utils/helpers';

// 为每个标签分配一套柔和配色
const TAG_COLORS: Record<string, { bg: string; border: string; icon: string; badge: string; hoverBg: string }> = {};
const COLOR_PALETTE = [
  { bg: 'bg-amber-50 dark:bg-amber-950/20', border: 'border-amber-200/60 dark:border-amber-800/40', icon: 'text-amber-500', badge: 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300', hoverBg: 'hover:border-amber-300 dark:hover:border-amber-700' },
  { bg: 'bg-sky-50 dark:bg-sky-950/20', border: 'border-sky-200/60 dark:border-sky-800/40', icon: 'text-sky-500', badge: 'bg-sky-100 dark:bg-sky-900/40 text-sky-700 dark:text-sky-300', hoverBg: 'hover:border-sky-300 dark:hover:border-sky-700' },
  { bg: 'bg-violet-50 dark:bg-violet-950/20', border: 'border-violet-200/60 dark:border-violet-800/40', icon: 'text-violet-500', badge: 'bg-violet-100 dark:bg-violet-900/40 text-violet-700 dark:text-violet-300', hoverBg: 'hover:border-violet-300 dark:hover:border-violet-700' },
  { bg: 'bg-emerald-50 dark:bg-emerald-950/20', border: 'border-emerald-200/60 dark:border-emerald-800/40', icon: 'text-emerald-500', badge: 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300', hoverBg: 'hover:border-emerald-300 dark:hover:border-emerald-700' },
  { bg: 'bg-rose-50 dark:bg-rose-950/20', border: 'border-rose-200/60 dark:border-rose-800/40', icon: 'text-rose-500', badge: 'bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300', hoverBg: 'hover:border-rose-300 dark:hover:border-rose-700' },
  { bg: 'bg-teal-50 dark:bg-teal-950/20', border: 'border-teal-200/60 dark:border-teal-800/40', icon: 'text-teal-500', badge: 'bg-teal-100 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300', hoverBg: 'hover:border-teal-300 dark:hover:border-teal-700' },
];

function getTagColor(tagName: string) {
  if (!TAG_COLORS[tagName]) {
    const index = Object.keys(TAG_COLORS).length % COLOR_PALETTE.length;
    TAG_COLORS[tagName] = COLOR_PALETTE[index];
  }
  return TAG_COLORS[tagName];
}

/** 每个文件夹最多展示的文章数 */
const MAX_PREVIEW = 4;

/** 热点每组默认展开加载条数 */
const HOTSPOT_GROUP_PAGE_SIZE = 30;
const HOTSPOT_PREVIEW = 8;

const ARCHIVE_TABS = [
  { key: 'articles', label: '文章', hint: '标签知识文件夹' },
  { key: 'hotspots', label: '热点', hint: 'LLM 归一主题归档' },
  { key: 'ai-daily', label: 'AI 日报', hint: '滚动 30 天 · 按主题' },
] as const;

type ArchiveTab = typeof ARCHIVE_TABS[number]['key'];

interface LazyGroupState {
  items: HotTopicListItem[];
  total: number;
  page: number;
  loading: boolean;
  loaded: boolean;
}

const getMonthBounds = (monthValue: string): { from: string; to: string } => {
  const [yearStr, monStr] = monthValue.split('-');
  const year = Number(yearStr);
  const month = Number(monStr);
  if (!Number.isFinite(year) || !Number.isFinite(month) || month < 1 || month > 12) {
    return { from: '', to: '' };
  }
  const lastDay = new Date(year, month, 0).getDate();
  return {
    from: `${yearStr}-${monStr}-01`,
    to: `${yearStr}-${monStr}-${String(lastDay).padStart(2, '0')}`,
  };
};

const Archives: React.FC = () => {
  const navigate = useNavigate();
  const [articles, setArticles] = useState<ArticleListItem[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedTags, setExpandedTags] = useState<Set<string>>(new Set());

  // 十六期：三合一归档；热点不再全量拉 10 页，改由 hotspots-meta.json 提供分组计数 + 点开某组再按需拉取
  const [activeTab, setActiveTab] = useState<ArchiveTab>('articles');
  const [hotspotMeta, setHotspotMeta] = useState<HotTopicMeta | null>(null);
  const [hotspotMetaLoading, setHotspotMetaLoading] = useState(false);
  const [hotspotView, setHotspotView] = useState<'theme' | 'time'>('theme');
  const [openHotspotThemes, setOpenHotspotThemes] = useState<Set<string>>(new Set());
  const [openHotspotMonths, setOpenHotspotMonths] = useState<Record<string, boolean>>({});
  const [themeGroups, setThemeGroups] = useState<Record<string, LazyGroupState>>({});
  const [monthGroups, setMonthGroups] = useState<Record<string, LazyGroupState>>({});

  const [dailyView, setDailyView] = useState<'theme' | 'date'>('theme');
  const [dailyTopics, setDailyTopics] = useState<AiDailyTopics | null>(null);
  const [dailyIndex, setDailyIndex] = useState<AiDailyIndex | null>(null);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [expandedDailyTopics, setExpandedDailyTopics] = useState<Set<string>>(new Set());
  const [openDailyTopicGroups, setOpenDailyTopicGroups] = useState<Set<string>>(new Set());
  const [openDailyMonths, setOpenDailyMonths] = useState<Record<string, boolean>>({});
  const [dailyTotal, setDailyTotal] = useState<number | null>(null);

  // 挂载即拉轻量索引：AI 日报索引 + 3KB hotspots-meta.json（零全表扫描）
  useEffect(() => {
    let mounted = true;
    getAiDailyIndex()
      .then((index) => {
        if (!mounted || !index) return;
        setDailyTotal(index.total);
        setDailyIndex(index);
        if (index.months?.length) {
          setOpenDailyMonths({ [index.months[0].month]: true });
        }
      })
      .catch(() => {});

    setHotspotMetaLoading(true);
    getHotspotsMeta()
      .then((meta) => {
        if (!mounted) return;
        setHotspotMeta(meta);
      })
      .catch((err) => console.error('获取热点归档元信息失败:', err))
      .finally(() => {
        if (mounted) setHotspotMetaLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, []);

  // 按主题懒加载单个分组
  const loadThemeGroup = async (theme: string, nextPage = 1) => {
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
    } catch (error) {
      console.error(`加载主题「${theme}」热点失败:`, error);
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
  };

  // 按月份懒加载单个分组
  const loadMonthGroup = async (month: string, nextPage = 1) => {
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
    } catch (error) {
      console.error(`加载月份「${month}」热点失败:`, error);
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
  };

  const hotspotThemeCounts = useMemo(() => {
    const list = hotspotMeta?.topic_tag_counts || [];
    return [...list].sort((a, b) =>
      a.name === '未分类' ? 1 : b.name === '未分类' ? -1 : b.count - a.count
    );
  }, [hotspotMeta]);

  const hotspotMonthCounts = useMemo(() => {
    const list = hotspotMeta?.archive_month_counts || [];
    return [...list].sort((a, b) => b.month.localeCompare(a.month));
  }, [hotspotMeta]);

  // 切到「按时间」视图时，自动展开并加载最新一个月
  useEffect(() => {
    if (activeTab !== 'hotspots' || hotspotView !== 'time') return;
    if (hotspotMonthCounts.length === 0) return;
    const latestMonth = hotspotMonthCounts[0].month;
    if (!openHotspotMonths[latestMonth]) {
      setOpenHotspotMonths((prev) => ({ ...prev, [latestMonth]: true }));
    }
    if (!monthGroups[latestMonth]?.loaded && !monthGroups[latestMonth]?.loading) {
      void loadMonthGroup(latestMonth, 1);
    }
  }, [activeTab, hotspotView, hotspotMonthCounts]);

  // 日报主题索引：切到日报 tab 拉聚合文件
  useEffect(() => {
    if (activeTab !== 'ai-daily' || dailyTopics) return;
    let mounted = true;
    setDailyLoading(true);
    getAiDailyTopics()
      .then((topics) => {
        if (!mounted) return;
        setDailyTopics(topics);
      })
      .catch((error) => {
        console.error('获取 AI 日报主题索引失败:', error);
        if (mounted) setDailyTopics(null);
      })
      .finally(() => mounted && setDailyLoading(false));
    return () => {
      mounted = false;
    };
  }, [activeTab, dailyTopics]);

  const toggleHotspotTheme = (theme: string) => {
    setOpenHotspotThemes((prev) => {
      const next = new Set(prev);
      const willOpen = !next.has(theme);
      if (willOpen) {
        next.add(theme);
        if (!themeGroups[theme]?.loaded && !themeGroups[theme]?.loading) {
          void loadThemeGroup(theme, 1);
        }
      } else {
        next.delete(theme);
      }
      return next;
    });
  };

  const toggleHotspotMonth = (month: string) => {
    setOpenHotspotMonths((prev) => {
      const willOpen = !prev[month];
      if (willOpen && !monthGroups[month]?.loaded && !monthGroups[month]?.loading) {
        void loadMonthGroup(month, 1);
      }
      return { ...prev, [month]: willOpen };
    });
  };

  const toggleDailyTopic = (label: string) => {
    setExpandedDailyTopics((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  const toggleDailyTopicGroup = (key: string) => {
    setOpenDailyTopicGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [tagsData, articlesRes] = await Promise.all([
          getTags(),
          getArticles({ page: 1, page_size: 100, status: 'published' }),
        ]);

        const articlesData = [...(articlesRes.data || [])].sort(
          (a, b) => new Date(b.published_at || 0).getTime() - new Date(a.published_at || 0).getTime()
        );
        setArticles(articlesData);
        setTags(tagsData);
      } catch (error) {
        console.error('获取归档数据失败:', error);
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  const groupedByTag = useMemo(() => {
    return tags.reduce((acc, tag) => {
      acc[tag.name] = articles.filter((a) => a.tags.some((t) => t.name === tag.name));
      return acc;
    }, {} as Record<string, ArticleListItem[]>);
  }, [articles, tags]);

  const toggleExpand = (tagName: string) => {
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (next.has(tagName)) {
        next.delete(tagName);
      } else {
        next.add(tagName);
      }
      return next;
    });
  };

  const archiveStats = useMemo(() => {
    const totalViews = articles.reduce((sum, article) => sum + Number(article.view_count || 0), 0);
    const totalLikes = articles.reduce((sum, article) => sum + Number(article.like_count || 0), 0);
    const activeTags = tags.filter((tag) => (groupedByTag[tag.name] || []).length > 0);
    const latest = articles.slice(0, 5);
    const monthMap = new Map<string, number>();

    articles.forEach((article) => {
      if (!article.published_at) return;
      const date = new Date(article.published_at);
      if (Number.isNaN(date.getTime())) return;
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      monthMap.set(key, (monthMap.get(key) || 0) + 1);
    });

    const months = Array.from(monthMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, 12)
      .reverse();
    const maxMonthCount = Math.max(1, ...months.map(([, count]) => count));

    return { totalViews, totalLikes, activeTags, latest, months, maxMonthCount };
  }, [articles, tags, groupedByTag]);

  const headerStats = useMemo(() => {
    if (activeTab === 'hotspots') {
      return [
        { label: '热点', value: hotspotMeta?.total_published ?? '…', icon: Icons.TrendingUp },
        { label: '主题', value: hotspotMeta ? hotspotThemeCounts.length : '…', icon: Icons.Tags },
        { label: '归档月数', value: hotspotMeta ? hotspotMonthCounts.length : '…', icon: Icons.Calendar },
      ];
    }
    if (activeTab === 'ai-daily') {
      const topics = dailyTopics;
      if (!topics) {
        return [
          { label: '日报', value: dailyTotal ?? '…', icon: Icons.BookOpen },
          { label: '主题', value: '…', icon: Icons.Tags },
          { label: '覆盖月数', value: '…', icon: Icons.Eye },
        ];
      }
      return [
        { label: '日报', value: topics.total, icon: Icons.BookOpen },
        { label: '主题', value: topics.topics.length, icon: Icons.Tags },
        { label: '覆盖月数', value: dailyIndex?.months?.length ?? '…', icon: Icons.Eye },
      ];
    }
    return [
      { label: '文章', value: articles.length, icon: Icons.FileText },
      { label: '标签', value: archiveStats.activeTags.length, icon: Icons.Tags },
      { label: '阅读', value: archiveStats.totalViews, icon: Icons.Eye },
    ];
  }, [
    activeTab,
    articles.length,
    archiveStats,
    hotspotMeta,
    hotspotThemeCounts.length,
    hotspotMonthCounts.length,
    dailyTopics,
    dailyTotal,
    dailyIndex,
  ]);

  return (
    <div className="max-w-6xl mx-auto px-4 py-16">
      {/* 页面标题 */}
      <header className="mb-10 overflow-hidden rounded-[2rem] border border-amber-100 dark:border-slate-700 bg-gradient-to-br from-amber-50 via-white to-sky-50 dark:from-slate-900 dark:via-slate-900 dark:to-amber-950/20 p-6 md:p-8 relative shadow-sm">
        <div className="absolute -right-16 -top-16 w-56 h-56 rounded-full bg-amber-200/40 dark:bg-amber-500/10 blur-3xl"></div>
        <div className="absolute -left-16 -bottom-16 w-56 h-56 rounded-full bg-sky-200/40 dark:bg-sky-500/10 blur-3xl"></div>
        <div className="relative z-10 grid grid-cols-1 lg:grid-cols-[1.3fr_0.7fr] gap-8 items-end">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/70 dark:bg-slate-800/70 border border-white dark:border-slate-700 text-xs font-black tracking-wide text-amber-600 dark:text-amber-300 mb-4">
              <Icons.Archive className="w-3.5 h-3.5" /> SITE ARCHIVE
            </div>
            <h1 className="text-3xl md:text-5xl font-black text-slate-900 dark:text-white tracking-tight mb-3">
              全站归档
            </h1>
            <p className="text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
              文章按标签收纳成知识文件夹；热点与 AI 日报按主题与时间按需懒加载。一处回看全站沉淀。
            </p>
          </div>
          <div className="grid grid-cols-3 gap-3">
            {headerStats.map((item) => (
              <div key={item.label} className="min-w-0 rounded-2xl bg-white/80 dark:bg-slate-800/80 border border-white dark:border-slate-700 p-4 shadow-sm text-center">
                <item.icon className="w-4 h-4 mx-auto mb-2 text-amber-500" />
                <div className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white tabular-nums truncate" title={String(item.value)}>{item.value}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 truncate">{item.label}</div>
              </div>
            ))}
          </div>
        </div>
      </header>

      {loading ? (
        <div className="flex flex-col items-center justify-center py-20 space-y-4">
          <div className="w-10 h-10 border-3 border-slate-200 dark:border-slate-700 border-t-slate-500 rounded-full animate-spin"></div>
          <p className="text-slate-400 text-sm">加载中...</p>
        </div>
      ) : (
        <>
          {/* 三合一 tab */}
          <div className="mb-8 flex gap-2 overflow-x-auto pb-1">
            {ARCHIVE_TABS.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm border transition-all ${active ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700 font-bold shadow-sm' : 'bg-white/70 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-amber-200 dark:hover:border-amber-700 font-medium'}`}
                >
                  {tab.label}
                  <span className={`text-xs ${active ? 'text-amber-500 dark:text-amber-300' : 'text-slate-400'}`}>
                    {tab.key === 'articles'
                      ? articles.length
                      : tab.key === 'hotspots'
                        ? (hotspotMeta?.total_published ?? '…')
                        : (dailyTotal ?? '…')}
                  </span>
                </button>
              );
            })}
          </div>

          {/* ===== 热点归档：轻量 meta 分组 + 点击展开按需请求 ===== */}
          {activeTab === 'hotspots' && (
            <section className="space-y-6">
              <div className="flex items-center gap-2">
                {([['theme', '按主题'], ['time', '按时间']] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setHotspotView(key)}
                    className={`rounded-full px-3 py-1 text-xs border transition-all ${hotspotView === key ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700 font-bold' : 'bg-white/70 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 font-medium hover:border-amber-200'}`}
                  >
                    {label}
                  </button>
                ))}
                <span className="text-xs text-slate-400 ml-1">
                  {hotspotView === 'theme' ? '点击分组按需加载，不再全量拉表' : '按专题日期归月，点击按需加载'}
                </span>
              </div>

              {hotspotMetaLoading && !hotspotMeta && (
                <div className="flex flex-col items-center justify-center py-16 space-y-3">
                  <div className="w-8 h-8 border-2 border-slate-200 dark:border-slate-700 border-t-amber-500 rounded-full animate-spin"></div>
                  <p className="text-slate-400 text-sm">正在加载热点归档目录...</p>
                </div>
              )}

              {!hotspotMetaLoading && hotspotView === 'theme' && (
                hotspotThemeCounts.length === 0 ? (
                  <div className="rounded-3xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 p-12 text-center text-slate-400 text-sm">
                    暂无按主题归档的热点，请切换「按时间」视图查看。
                  </div>
                ) : (
                  hotspotThemeCounts.map(({ name: theme, count }) => {
                    const groupOpen = openHotspotThemes.has(theme);
                    const state = themeGroups[theme];
                    const items = state?.items || [];
                    const hasMore = Boolean(state?.loaded && items.length < state.total);
                    return (
                      <div key={theme} className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 shadow-sm">
                        <button
                          type="button"
                          onClick={() => toggleHotspotTheme(theme)}
                          aria-expanded={groupOpen}
                          className={`w-full flex items-center justify-between gap-3 p-5 text-left rounded-3xl hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors ${groupOpen ? 'border-b border-slate-100 dark:border-slate-700' : ''}`}
                        >
                          <span className="flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-100">
                            <Icons.ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${groupOpen ? 'rotate-0' : '-rotate-90'}`} />
                            <Icons.Folder className="w-4 h-4 text-amber-500" /> {theme}
                          </span>
                          <span className="text-xs font-semibold text-slate-400 px-2 py-0.5 rounded-full bg-slate-50 dark:bg-slate-900/50 tabular-nums">{count} 个专题</span>
                        </button>
                        {groupOpen && (
                          <div className="p-5 pt-3">
                            {state?.loading && items.length === 0 ? (
                              <div className="py-6 text-center text-xs text-slate-400">正在加载该主题热点...</div>
                            ) : items.length === 0 ? (
                              <div className="py-6 text-center text-xs text-slate-400">暂无条目</div>
                            ) : (
                              <>
                                <div className="divide-y divide-slate-100 dark:divide-slate-700">
                                  {items.map((h) => (
                                    <button
                                      key={h.id}
                                      type="button"
                                      onMouseEnter={() => prefetchHotspotDetail(h.id)}
                                      onFocus={() => prefetchHotspotDetail(h.id)}
                                      onClick={() => navigate(`/hotspots/${h.id}`)}
                                      className="w-full flex items-start gap-3 py-3 px-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors text-left group"
                                    >
                                      <span className="shrink-0 mt-0.5 text-xs font-bold text-slate-400 tabular-nums">{(h.topic_date || '').slice(5) || '——'}</span>
                                      <div className="min-w-0 flex-1">
                                        <div className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors line-clamp-1">{h.title}</div>
                                        {h.summary && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 line-clamp-1">{h.summary}</p>}
                                      </div>
                                      <span className="shrink-0 inline-flex items-center gap-0.5 text-xs text-slate-400 tabular-nums"><Icons.Eye className="w-3 h-3" /> {formatCompactNumber(h.heat_score)}</span>
                                    </button>
                                  ))}
                                </div>
                                {hasMore && (
                                  <button
                                    type="button"
                                    disabled={state?.loading}
                                    onClick={() => loadThemeGroup(theme, (state?.page || 1) + 1)}
                                    className="mt-3 w-full text-center py-2 rounded-xl text-xs font-semibold bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 hover:opacity-80 transition-opacity disabled:opacity-50"
                                  >
                                    {state?.loading ? '加载中...' : `加载更多（已显示 ${items.length} / ${state?.total || count}）`}
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )
              )}

              {!hotspotMetaLoading && hotspotView === 'time' && (
                hotspotMonthCounts.length === 0 ? (
                  <div className="rounded-3xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 p-12 text-center text-slate-400 text-sm">暂无已发布热点</div>
                ) : (
                  hotspotMonthCounts.map(({ month, count }) => {
                    const open = !!openHotspotMonths[month];
                    const state = monthGroups[month];
                    const items = state?.items || [];
                    const hasMore = Boolean(state?.loaded && items.length < state.total);
                    return (
                      <div key={month} className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 p-5 shadow-sm">
                        <div className="flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => toggleHotspotMonth(month)}
                            aria-expanded={open}
                            className="flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-100 hover:text-amber-600 dark:hover:text-amber-300 transition-colors"
                          >
                            <Icons.ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-0' : '-rotate-90'}`} />
                            {month} 月
                          </button>
                          <span className="text-xs font-semibold text-slate-400 px-2 py-0.5 rounded-full bg-slate-50 dark:bg-slate-900/50 tabular-nums">{count} 个专题</span>
                        </div>
                        {open && (
                          <div className="mt-3">
                            {state?.loading && items.length === 0 ? (
                              <div className="py-6 text-center text-xs text-slate-400">正在加载本月热点...</div>
                            ) : items.length === 0 ? (
                              <div className="py-6 text-center text-xs text-slate-400">本月暂无条目</div>
                            ) : (
                              <>
                                <div className="divide-y divide-slate-100 dark:divide-slate-700">
                                  {items.map((h) => (
                                    <button
                                      key={h.id}
                                      type="button"
                                      onMouseEnter={() => prefetchHotspotDetail(h.id)}
                                      onFocus={() => prefetchHotspotDetail(h.id)}
                                      onClick={() => navigate(`/hotspots/${h.id}`)}
                                      className="w-full flex items-start gap-3 py-3 px-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors text-left group"
                                    >
                                      <span className="shrink-0 mt-0.5 text-xs font-bold text-slate-400 tabular-nums">{(h.topic_date || '').slice(5) || '——'}</span>
                                      <div className="min-w-0 flex-1">
                                        <div className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors line-clamp-1">{h.title}</div>
                                        {h.summary && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 line-clamp-1">{h.summary}</p>}
                                      </div>
                                      <span className="shrink-0 inline-flex items-center gap-0.5 text-xs text-slate-400 tabular-nums"><Icons.Eye className="w-3 h-3" /> {formatCompactNumber(h.heat_score)}</span>
                                    </button>
                                  ))}
                                </div>
                                {hasMore && (
                                  <button
                                    type="button"
                                    disabled={state?.loading}
                                    onClick={() => loadMonthGroup(month, (state?.page || 1) + 1)}
                                    className="mt-3 w-full text-center py-2 rounded-xl text-xs font-semibold bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 hover:opacity-80 transition-opacity disabled:opacity-50"
                                  >
                                    {state?.loading ? '加载中...' : `加载更多（已显示 ${items.length} / ${state?.total || count}）`}
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )
              )}
            </section>
          )}

          {/* ===== AI 日报归档 ===== */}
          {activeTab === 'ai-daily' && (
            <section className="space-y-6">
              <div className="flex flex-wrap items-center gap-3">
                {([['theme', '按主题'], ['date', '按日期']] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDailyView(key)}
                    className={`rounded-full px-3 py-1 text-xs border transition-all ${dailyView === key ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-900/30 dark:text-amber-200 dark:border-amber-700 font-bold' : 'bg-white/70 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 font-medium hover:border-amber-200'}`}
                  >
                    {label}
                  </button>
                ))}
                <span className="text-xs text-slate-400">AIHOT 源头仅保留 30 天成稿，本站同步滚动</span>
              </div>

              {dailyLoading && (
                <div className="flex flex-col items-center justify-center py-16 space-y-3">
                  <div className="w-8 h-8 border-2 border-slate-200 dark:border-slate-700 border-t-amber-500 rounded-full animate-spin"></div>
                  <p className="text-slate-400 text-sm">正在拉取日报索引...</p>
                </div>
              )}

              {!dailyLoading && dailyView === 'theme' && (!dailyTopics ? (
                <div className="rounded-3xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 p-12 text-center text-slate-400 text-sm">日报主题索引暂时不可用</div>
              ) : dailyTopics.topics.map((topic) => {
                const groupOpen = openDailyTopicGroups.has(topic.label);
                const expanded = expandedDailyTopics.has(topic.label);
                const display = expanded ? topic.items : topic.items.slice(0, HOTSPOT_PREVIEW);
                const hasMore = topic.items.length > HOTSPOT_PREVIEW;
                return (
                  <div key={topic.label} className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 shadow-sm">
                    <button
                      type="button"
                      onClick={() => toggleDailyTopicGroup(topic.label)}
                      aria-expanded={groupOpen}
                      className={`w-full flex items-center justify-between gap-3 p-5 text-left rounded-3xl hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors ${groupOpen ? 'border-b border-slate-100 dark:border-slate-700' : ''}`}
                    >
                      <span className="flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-100">
                        <Icons.ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${groupOpen ? 'rotate-0' : '-rotate-90'}`} />
                        <Icons.Folder className="w-4 h-4 text-amber-500" /> {topic.label}
                      </span>
                      <span className="text-xs font-semibold text-slate-400 px-2 py-0.5 rounded-full bg-slate-50 dark:bg-slate-900/50">近 30 天 {topic.count} 条</span>
                    </button>
                    {groupOpen && (
                      <div className="p-5 pt-3">
                        <div className="divide-y divide-slate-100 dark:divide-slate-700">
                          {display.map((item, idx) => (
                            <a
                              key={`${topic.label}-${item.date}-${idx}`}
                              href={item.sourceUrl || '#'}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-start gap-3 py-3 px-2 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors text-left group"
                            >
                              <span className="shrink-0 mt-0.5 text-xs font-bold text-slate-400 tabular-nums">{item.date.slice(5)}</span>
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-amber-600 dark:group-hover:text-amber-300 transition-colors line-clamp-1">{item.title}</div>
                                {item.summary && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 line-clamp-1">{item.summary}</p>}
                              </div>
                              {item.sourceUrl && <Icons.ExternalLink className="shrink-0 w-3.5 h-3.5 mt-1 text-slate-300 group-hover:text-amber-500" />}
                            </a>
                          ))}
                        </div>
                        {hasMore && (
                          <button type="button" onClick={() => toggleDailyTopic(topic.label)} className="mt-3 w-full text-center py-2 rounded-xl text-xs font-semibold bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300 hover:opacity-80 transition-opacity">
                            {expanded ? '收起 ↑' : `查看该主题全部 ${topic.count} 条 →`}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              }))}

              {!dailyLoading && dailyView === 'date' && (!dailyIndex ? (
                <div className="rounded-3xl border border-slate-100 dark:border-slate-700 bg-white dark:bg-slate-800 p-12 text-center text-slate-400 text-sm">日报索引暂时不可用</div>
              ) : dailyIndex.months.map((month) => {
                const open = !!openDailyMonths[month.month];
                return (
                  <div key={month.month} className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 shadow-sm">
                    <button
                      type="button"
                      onClick={() => setOpenDailyMonths((prev) => ({ ...prev, [month.month]: !prev[month.month] }))}
                      aria-expanded={open}
                      className={`w-full flex items-center justify-between gap-3 p-5 text-left rounded-3xl hover:bg-slate-50 dark:hover:bg-slate-700/30 transition-colors ${open ? 'border-b border-slate-100 dark:border-slate-700' : ''}`}
                    >
                      <span className="flex items-center gap-2 text-lg font-bold text-slate-800 dark:text-slate-100">
                        <Icons.ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-0' : '-rotate-90'}`} />
                        {month.label}
                      </span>
                      <span className="text-xs font-semibold text-slate-400 px-2 py-0.5 rounded-full bg-slate-50 dark:bg-slate-900/50">{month.count} 期</span>
                    </button>
                    {open && (
                      <div className="p-5 pt-3 grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2">
                        {(month.days || []).map((day) => (
                          <Link
                            key={day.path}
                            to={`/ai-daily?p=${encodeURIComponent(day.path)}`}
                            className="text-center rounded-xl border border-slate-200 dark:border-slate-700 px-2 py-2.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:border-amber-300 dark:hover:border-amber-700 hover:text-amber-600 dark:hover:text-amber-300 hover:bg-amber-50/50 dark:hover:bg-amber-900/10 transition-colors"
                          >
                            {day.label}
                          </Link>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }))}
            </section>
          )}

          {activeTab === 'articles' && (
            <>
              <section className="mb-8 grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6">
                <div className="rounded-3xl bg-white dark:bg-slate-800 border border-slate-100 dark:border-slate-700 p-5 shadow-sm">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-sm font-black text-slate-700 dark:text-slate-200 flex items-center gap-2"><Icons.Calendar className="w-4 h-4 text-amber-500" /> 最近 12 个月写作热力</h2>
                    <span className="text-xs text-slate-400">越高越亮</span>
                  </div>
                  <div className="grid grid-cols-6 md:grid-cols-12 gap-2">
                    {archiveStats.months.map(([month, count]) => (
                      <div key={month} className="group">
                        <div className="h-16 rounded-2xl border border-amber-100 dark:border-slate-700 bg-amber-50 dark:bg-slate-900 overflow-hidden flex items-end" title={`${month}: ${count} 篇`}>
                          <div className="w-full bg-gradient-to-t from-amber-400 to-orange-200 dark:from-amber-500 dark:to-orange-400 transition-all" style={{ height: `${Math.max(14, (count / archiveStats.maxMonthCount) * 100)}%` }}></div>
                        </div>
                        <div className="mt-1 text-[10px] text-center text-slate-400 group-hover:text-amber-600 transition-colors">{month.slice(5)}</div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-3xl bg-slate-900 dark:bg-slate-950 border border-slate-800 p-5 shadow-sm overflow-hidden relative">
                  <div className="absolute -right-8 -top-8 w-28 h-28 rounded-full bg-amber-400/20 blur-2xl"></div>
                  <h2 className="relative z-10 text-sm font-black text-white flex items-center gap-2 mb-4"><Icons.Clock className="w-4 h-4 text-amber-300" /> 最近更新</h2>
                  <div className="relative z-10 space-y-3">
                    {archiveStats.latest.map((article) => (
                      <button
                        key={article.id}
                        onMouseEnter={() => prefetchArticleDetail(article.id)}
                        onFocus={() => prefetchArticleDetail(article.id)}
                        onClick={() => navigate(`/articles/${article.id}`)}
                        className="w-full text-left group"
                      >
                        <div className="text-xs font-bold text-slate-200 group-hover:text-amber-200 line-clamp-1 transition-colors">{article.title}</div>
                        <div className="text-[10px] text-slate-500 mt-1">{article.published_at ? new Date(article.published_at).toLocaleDateString('zh-CN') : '暂无日期'}</div>
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {tags.map((tag) => {
                  const tagArticles = groupedByTag[tag.name] || [];
                  if (tagArticles.length === 0) return null;

                  const color = getTagColor(tag.name);
                  const isExpanded = expandedTags.has(tag.name);
                  const displayArticles = isExpanded ? tagArticles : tagArticles.slice(0, MAX_PREVIEW);
                  const hasMore = tagArticles.length > MAX_PREVIEW;

                  return (
                    <div
                      key={tag.id}
                      className={`rounded-2xl border ${color.border} ${color.bg} ${color.hoverBg} p-5 transition-all duration-300 hover:shadow-lg hover:shadow-slate-200/50 dark:hover:shadow-slate-900/50`}
                    >
                      <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-2.5">
                          <Icons.Folder className={`w-5 h-5 ${color.icon}`} />
                          <h2 className="text-lg font-bold text-slate-700 dark:text-slate-200">{tag.name}</h2>
                        </div>
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${color.badge}`}>
                          {tagArticles.length} 篇
                        </span>
                      </div>

                      <div className="space-y-1">
                        {displayArticles.map((article) => (
                          <div
                            key={article.id}
                            onMouseEnter={() => prefetchArticleDetail(article.id)}
                            onClick={() => navigate(`/articles/${article.id}`)}
                            className="flex items-center gap-3 px-3 py-2.5 rounded-xl bg-white/60 dark:bg-slate-800/40 hover:bg-white dark:hover:bg-slate-800 cursor-pointer transition-all duration-200 group/item"
                          >
                            <Icons.FileText className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 flex-shrink-0 group-hover/item:text-slate-500 dark:group-hover/item:text-slate-400 transition-colors" />
                            <span className="flex-1 text-sm text-slate-600 dark:text-slate-300 truncate group-hover/item:text-slate-800 dark:group-hover/item:text-slate-100 transition-colors">
                              {article.title}
                            </span>
                            <div className="flex items-center gap-2.5 text-[10px] text-slate-400 dark:text-slate-500 flex-shrink-0 opacity-0 group-hover/item:opacity-100 transition-opacity">
                              <span className="flex items-center gap-0.5">
                                <Icons.Eye className="w-3 h-3" /> {article.view_count}
                              </span>
                              <span className="flex items-center gap-0.5">
                                <Icons.Heart className="w-3 h-3" /> {article.like_count}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>

                      {hasMore && (
                        <button
                          onClick={() => toggleExpand(tag.name)}
                          className={`mt-3 w-full text-center py-2 rounded-xl text-xs font-medium transition-all ${color.badge} hover:opacity-80`}
                        >
                          {isExpanded
                            ? '收起 ↑'
                            : `查看全部 ${tagArticles.length} 篇 →`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}

      <footer className="mt-20 pt-8 border-t border-slate-100 dark:border-slate-800 text-center">
        <p className="text-slate-400 dark:text-slate-500 text-xs transition-colors">
          坚持写作是一种生活方式 · {new Date().getFullYear()}
        </p>
      </footer>
    </div>
  );
};

export default Archives;
