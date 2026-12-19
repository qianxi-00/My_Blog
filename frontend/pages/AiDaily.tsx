import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  BookOpen,
  Calendar,
  ChevronDown,
  Clock,
  Download,
  ExternalLink,
  Hash,
  Link2,
  Newspaper,
  Search,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import { ListSkeleton, PageSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import {
  AiDailyIndex,
  AiDailyPayload,
  AiDailySection,
  AiSelectedItem,
  AiSelectedPayload,
  getAiDaily,
  getAiDailyIndex,
  getAiSelected,
} from '../api/aiDaily';
import { usePageMeta } from '../utils/pageMeta';
import {
  buildAiDailyMorningBrief,
  buildDailyPoroSignalsPrompt,
  copyTextSafely,
  dispatchPoroAsk,
  downloadTextFile,
  filterDailyFlashes,
  filterDailySections,
} from '../utils/aihotTools';

const noopShowToast = (_message: string, _type?: 'success' | 'error' | 'info') => {};

function useSafeToast(): (message: string, type?: 'success' | 'error' | 'info') => void {
  try {
    return useToast().showToast;
  } catch {
    return noopShowToast;
  }
}

export interface AiDailyProps {
  embedded?: boolean;
}

const SECTIONS_PER_PAGE = 2;
const ITEMS_PER_SECTION = 5;
const SELECTED_PAGE_SIZE = 12;

const SELECTED_TABS = [
  { key: 'all', label: '全部' },
  { key: 'ai-models', label: '模型' },
  { key: 'ai-products', label: '产品' },
  { key: 'industry', label: '行业' },
  { key: 'paper', label: '论文' },
  { key: 'tip', label: '技巧' },
  { key: 'opinion', label: '观点' },
];

const categoryTone = (label: string) => {
  if (label.includes('模型')) {
    return 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25';
  }
  if (label.includes('产品')) {
    return 'bg-blue-50 text-blue-700 border-blue-200/80 dark:bg-blue-500/10 dark:text-blue-300 dark:border-blue-500/25';
  }
  if (label.includes('论文') || label.includes('研究')) {
    return 'bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-500/10 dark:text-teal-300 dark:border-teal-500/25';
  }
  if (label.includes('行业')) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25';
  }
  if (label.includes('观点') || label.includes('技巧')) {
    return 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
};

const formatDate = (value?: string) => {
  if (!value) return '今日';
  const d = new Date(value.includes('T') ? value : `${value}T00:00:00+08:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    weekday: 'short',
  });
};

const formatTime = (value?: string) => {
  if (!value) return '刚刚更新';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const formatRelativeTime = (value?: string) => {
  if (!value) return '刚刚';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const diff = Date.now() - d.getTime();
  const minutes = Math.max(0, Math.floor(diff / 60000));
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

const selectedCategoryName = (category?: string) => {
  if (category === 'ai-models') return '模型';
  if (category === 'ai-products') return '产品';
  if (category === 'industry') return '行业';
  if (category === 'paper') return '论文';
  if (category === 'tip') return '技巧';
  if (category === 'opinion') return '观点';
  return '精选';
};

const totalItems = (sections: AiDailySection[]) =>
  sections.reduce((sum, section) => sum + (section.items?.length || 0), 0);

const fallbackMonths = (daily: AiDailyPayload): AiDailyIndex => {
  const month = daily.date?.slice(0, 7) || new Date().toISOString().slice(0, 7);
  const [year, mon] = month.split('-');
  return {
    total: 1,
    months: [
      {
        month,
        label: `${year} 年 ${Number(mon)} 月`,
        count: 1,
        days: [
          {
            date: daily.date,
            label: daily.date?.slice(5) || '今日',
            path: '/data/ai-daily.json',
          },
        ],
      },
    ],
  };
};

const SelectedItemCard: React.FC<{ item: AiSelectedItem; index: number }> = ({ item, index }) => {
  const label = selectedCategoryName(item.category);
  return (
    <a
      href={item.url}
      target="_blank"
      rel="noreferrer noopener"
      className="no-underline hover:no-underline group flex flex-col h-full rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-primary-400/70 dark:hover:border-primary-500/60 transition-colors"
    >
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <div className="flex items-center gap-2">
          <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${categoryTone(label)}`}>
            {label}
          </span>
          <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
            #{String(index + 1).padStart(2, '0')}
          </span>
        </div>
        <span className="shrink-0 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
          {formatRelativeTime(item.publishedAt)}
        </span>
      </div>
      <h3 className="text-[15px] font-semibold text-slate-900 dark:text-white leading-snug group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
        {item.title}
      </h3>
      {item.summary && (
        <p className="mt-2 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed line-clamp-3">
          {item.summary}
        </p>
      )}
      <div className="mt-auto pt-3.5 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <span className="min-w-0 truncate">{item.source || 'AIHOT'}</span>
        <span className="shrink-0 inline-flex items-center gap-1 font-medium text-primary-600 dark:text-primary-400">
          原文 <ExternalLink className="w-3 h-3" />
        </span>
      </div>
    </a>
  );
};

const AiSelectedSection: React.FC<{
  selected: AiSelectedPayload | null;
  loading: boolean;
  error: string | null;
}> = ({ selected, loading, error }) => {
  const [activeTab, setActiveTab] = useState('all');
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState('');

  const activeCategory = useMemo(
    () => selected?.categories?.find((cat) => cat.key === activeTab),
    [selected, activeTab],
  );

  const items = useMemo(() => {
    const base = activeCategory?.items || selected?.items || [];
    const keyword = query.trim().toLowerCase();
    if (!keyword) return base;
    return base.filter((item) =>
      `${item.title} ${item.summary || ''} ${item.source || ''}`.toLowerCase().includes(keyword),
    );
  }, [activeCategory, selected, query]);

  const totalPages = Math.max(1, Math.ceil(items.length / SELECTED_PAGE_SIZE));
  const pagedItems = items.slice((page - 1) * SELECTED_PAGE_SIZE, page * SELECTED_PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [activeTab, query]);

  return (
    <section id="ai-selected" className="space-y-4">
      <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">实时精选流</h2>
            <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
              {selected?.total || 0} 条在池
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="筛选标题、摘要或来源"
                className="w-full sm:w-56 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 pl-8 pr-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-primary-500"
              />
            </div>
            <span className="hidden sm:inline text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              {formatTime(selected?.fetchedAt)}
            </span>
          </div>
        </div>

        <div className="flex gap-1.5 overflow-x-auto pb-0.5">
          {SELECTED_TABS.filter((tab) => {
            const count = selected?.categories?.find((cat) => cat.key === tab.key)?.count || 0;
            return tab.key === 'all' || count > 0 || activeTab === tab.key;
          }).map((tab) => {
            const count = selected?.categories?.find((cat) => cat.key === tab.key)?.count || 0;
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium transition-colors tabular-nums ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {tab.label}
                <span className="opacity-65">{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {loading && <ListSkeleton rows={3} />}
      {error && !loading && (
        <div className="rounded-xl border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-amber-950/20 p-4 text-sm text-amber-800 dark:text-amber-300">
          {error}
        </div>
      )}
      {!loading && !error && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {pagedItems.map((item, index) => (
              <SelectedItemCard
                key={`${activeTab}-${item.id || item.url}`}
                item={item}
                index={(page - 1) * SELECTED_PAGE_SIZE + index}
              />
            ))}
          </div>
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 pt-2 tabular-nums">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-40"
              >
                上一页
              </button>
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400 px-2">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
                className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-40"
              >
                下一页
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
};

const AiDaily: React.FC<AiDailyProps> = ({ embedded = false }) => {
  const showToast = useSafeToast();
  const [daily, setDaily] = useState<AiDailyPayload | null>(null);
  const [archiveIndex, setArchiveIndex] = useState<AiDailyIndex | null>(null);
  const [selected, setSelected] = useState<AiSelectedPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedLoading, setSelectedLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedError, setSelectedError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [standaloneTab, setStandaloneTab] = useState<'brief' | 'selected'>('brief');
  const [briefQuery, setBriefQuery] = useState('');

  const initialPath = useMemo(() => {
    const searchParam = new URLSearchParams(window.location.search).get('p');
    if (searchParam) return searchParam;
    const match = window.location.hash.match(/[?&]p=([^&]+)/);
    return match ? decodeURIComponent(match[1]) : '/data/ai-daily.json';
  }, []);
  const [selectedPath, setSelectedPath] = useState(initialPath);
  const [openMonths, setOpenMonths] = useState<Record<string, boolean>>({});

  usePageMeta({
    title: embedded ? 'AI 实时情报中枢 · DevLog' : 'AI 每日情报日报 · DevLog',
    description: embedded
      ? undefined
      : '收盘式回顾每日 AI 行业成稿简报、实时精选流与历史日期归档，每 30 分钟同步更新。',
    restoreOnUnmount: !embedded,
  });

  useEffect(() => {
    let mounted = true;
    Promise.all([getAiDaily(selectedPath), getAiDailyIndex()])
      .then(([data, index]) => {
        if (!mounted) return;
        setDaily(data);
        setArchiveIndex(index || fallbackMonths(data));
        setCurrentPage(1);
        setError(null);
      })
      .catch((err) => {
        if (!mounted) return;
        setError(err?.message || 'AI 日报暂时不可用');
      })
      .finally(() => mounted && setLoading(false));
    return () => {
      mounted = false;
    };
  }, [selectedPath]);

  // 独立页面切换到「实时精选」时才加载 ai-selected.json；嵌入 AiHotHub 时由主 Hub 的 Feed Tab 负责
  useEffect(() => {
    if (embedded || standaloneTab !== 'selected' || selected) return;
    let mounted = true;
    setSelectedLoading(true);
    getAiSelected()
      .then((data) => {
        if (!mounted) return;
        setSelected(data);
        setSelectedError(null);
      })
      .catch((err) => {
        if (!mounted) return;
        setSelectedError(err?.message || 'AI 精选内容暂时不可用');
      })
      .finally(() => mounted && setSelectedLoading(false));
    return () => {
      mounted = false;
    };
  }, [embedded, standaloneTab, selected]);

  const filteredSections = useMemo(
    () => (daily ? filterDailySections(daily.sections || [], briefQuery) : []),
    [daily, briefQuery],
  );

  const filteredFlashes = useMemo(
    () => (daily ? filterDailyFlashes(daily.flashes, briefQuery) : []),
    [daily, briefQuery],
  );

  const totalPages = Math.max(1, Math.ceil(filteredSections.length / SECTIONS_PER_PAGE));
  const pagedSections = useMemo(() => {
    const start = (currentPage - 1) * SECTIONS_PER_PAGE;
    return filteredSections.slice(start, start + SECTIONS_PER_PAGE);
  }, [filteredSections, currentPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [briefQuery, selectedPath]);

  const handleExportBriefMarkdown = useCallback(() => {
    if (!daily) return;
    const md = buildAiDailyMorningBrief(daily, { format: 'markdown', query: briefQuery });
    const dateTag = (daily.date || 'today').replace(/[^0-9-]/g, '') || 'today';
    downloadTextFile(`ai-daily-morning-brief-${dateTag}.md`, md, 'text/markdown;charset=utf-8');
    showToast('已导出《今日 AI 前沿情报极速晨报》(.md)', 'success');
  }, [daily, briefQuery, showToast]);

  const handleCopyBriefIm = useCallback(async () => {
    if (!daily) return;
    const text = buildAiDailyMorningBrief(daily, { format: 'im', query: briefQuery });
    const ok = await copyTextSafely(text);
    showToast(
      ok ? '已复制飞书 / Slack 极速晨报播报版到剪贴板' : '复制失败，请使用导出 .md 按钮',
      ok ? 'success' : 'error',
    );
  }, [daily, briefQuery, showToast]);

  const handleAskPoroSignals = useCallback(() => {
    if (!daily) return;
    const prompt = buildDailyPoroSignalsPrompt(daily, briefQuery);
    const ok = dispatchPoroAsk(prompt);
    if (ok) {
      showToast('已发送给小魄罗，正在提炼今日 3 条硬核工程信号', 'info');
    }
  }, [daily, briefQuery, showToast]);

  useEffect(() => {
    if (archiveIndex?.months?.length) {
      setOpenMonths({ [archiveIndex.months[0].month]: true });
    }
  }, [archiveIndex]);

  const isDeepLinkRef = useRef(initialPath !== '/data/ai-daily.json');
  useEffect(() => {
    if (!loading && !error && isDeepLinkRef.current) {
      isDeepLinkRef.current = false;
      setStandaloneTab('brief');
      window.requestAnimationFrame(() => {
        document.getElementById('daily-brief')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }, [loading, error]);

  const goPage = (page: number) => {
    const next = Math.min(Math.max(page, 1), totalPages);
    setCurrentPage(next);
    window.requestAnimationFrame(() => {
      document.getElementById('ai-daily-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  if (loading) {
    return embedded ? <ListSkeleton rows={3} /> : <PageSkeleton />;
  }

  if (error || !daily) {
    return (
      <div className={embedded ? '' : 'max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12'}>
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-10 text-center">
          <Bell className="w-8 h-8 text-amber-500 mx-auto mb-3" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">AI 日报暂时不可用</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{error || '请稍后刷新页面。'}</p>
        </div>
      </div>
    );
  }

  const months = archiveIndex?.months?.length ? archiveIndex.months : fallbackMonths(daily).months;
  const allDays = months.flatMap((m) =>
    (m.days || []).map((d) => ({ ...d, monthLabel: m.label })),
  );

  const wrapperClass = embedded
    ? 'space-y-5'
    : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-10 space-y-6';

  return (
    <div className={wrapperClass}>
      {!embedded && (
        <header className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 md:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <Link
              to="/aihot/digest"
              className="no-underline hover:no-underline inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              返回 AI 情报中心
            </Link>
            <div className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>每 30 分钟更新 · {formatTime(daily.fetchedAt)}</span>
            </div>
          </div>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                <Newspaper className="w-3.5 h-3.5" /> Daily Briefing
              </div>
              <h1 className="mt-1.5 text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                AI 日报
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                收盘式回顾每日 AI 行业成稿简报与历史日期归档；查看完整实时动态流可前往 AI 情报中心。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-1">
                <button
                  type="button"
                  onClick={() => setStandaloneTab('brief')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    standaloneTab === 'brief'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  今日简报与归档
                </button>
                <button
                  type="button"
                  onClick={() => setStandaloneTab('selected')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    standaloneTab === 'selected'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  实时精选
                </button>
              </div>
              <Link
                to="/aihot/feed"
                className="no-underline hover:no-underline inline-flex items-center gap-1 rounded-lg border border-primary-200/80 dark:border-primary-500/30 bg-primary-50 dark:bg-primary-500/10 px-3 py-1.5 text-xs font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-500/20 transition-colors"
              >
                打开情报流 <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </header>
      )}

      {/* Quick cross-links to RSS customizer & Tech Radar */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          to="/digest"
          className="no-underline hover:no-underline inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
        >
          <span aria-hidden="true">📡</span>
          <span>定制专属高信噪比 RSS</span>
          <ArrowRight className="w-3 h-3 opacity-70" />
        </Link>
        <Link
          to="/radar"
          className="no-underline hover:no-underline inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
        >
          <span aria-hidden="true">🧭</span>
          <span>AI 技术雷达</span>
          <ArrowRight className="w-3 h-3 opacity-70" />
        </Link>
      </div>

      {!embedded && standaloneTab === 'selected' ? (
        <AiSelectedSection selected={selected} loading={selectedLoading} error={selectedError} />
      ) : (
        <section id="daily-brief" className="scroll-mt-24 space-y-5">
          {/* Date Summary, Instant Filter & Morning Brief Actions */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-sm min-w-0">
                <BookOpen className="w-4 h-4 text-primary-500 shrink-0" />
                <span className="font-semibold text-slate-900 dark:text-white">{formatDate(daily.date)}</span>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  · {filteredSections.length} 个板块 · {totalItems(filteredSections)} 条简报
                  {briefQuery.trim() ? `（筛选自 ${totalItems(daily.sections)} 条）` : ''}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {allDays.length > 1 && (
                  <label className="lg:hidden flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    <Calendar className="w-3.5 h-3.5" />
                    <select
                      aria-label="选择历史日报日期"
                      value={selectedPath}
                      onChange={(e) => setSelectedPath(e.target.value)}
                      className="rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-200"
                    >
                      {allDays.map((day) => (
                        <option key={day.path} value={day.path}>
                          {day.date || day.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {selectedPath !== '/data/ai-daily.json' && (
                  <button
                    type="button"
                    onClick={() => setSelectedPath('/data/ai-daily.json')}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-primary-600 dark:text-primary-400 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    回到今天 <ArrowRight className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <div
              data-daily-brief-toolbar="1"
              className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-slate-100 dark:border-slate-800"
            >
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={briefQuery}
                  onChange={(e) => setBriefQuery(e.target.value)}
                  data-daily-brief-search="1"
                  placeholder="瞬时过滤今日简报关键词..."
                  className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 pl-8 pr-8 py-1.5 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-primary-500"
                />
                {briefQuery && (
                  <button
                    type="button"
                    aria-label="清空日报关键词筛选"
                    onClick={() => setBriefQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-daily-export-md="1"
                  onClick={handleExportBriefMarkdown}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出晨报 .md
                </button>
                <button
                  type="button"
                  data-daily-copy-im="1"
                  onClick={handleCopyBriefIm}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  复制飞书/Slack 播报
                </button>
                <button
                  type="button"
                  data-daily-poro-ask="1"
                  onClick={handleAskPoroSignals}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-primary-200/80 dark:border-primary-500/30 bg-primary-50 dark:bg-primary-500/10 px-2.5 py-1.5 text-xs font-semibold text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-500/20 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  小魄罗提炼 3 条工程信号
                </button>
              </div>
            </div>
          </div>

          <div className="grid xl:grid-cols-[240px_minmax(0,1fr)_270px] lg:grid-cols-[220px_minmax(0,1fr)] gap-5 items-start">
            {/* Desktop Left Archive Timeline */}
            <aside className="hidden lg:block sticky top-24">
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100 dark:border-slate-800">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <Clock className="w-3.5 h-3.5 text-primary-500" /> 日报时间轴
                  </span>
                  <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {archiveIndex?.total || allDays.length} 期
                  </span>
                </div>
                <div className="space-y-1 max-h-[520px] overflow-y-auto pr-1">
                  {months.map((month) => (
                    <div
                      key={month.month}
                      className="border-l border-slate-200 dark:border-slate-800 pl-3 ml-1"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOpenMonths((prev) => ({
                            ...prev,
                            [month.month]: !prev[month.month],
                          }))
                        }
                        className="w-full flex items-center justify-between gap-2 py-2 rounded-lg px-2 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-xs"
                      >
                        <span className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
                          <ChevronDown
                            className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
                              openMonths[month.month] ? 'rotate-0' : '-rotate-90'
                            }`}
                          />
                          {month.label}
                        </span>
                        <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                          {month.count}
                        </span>
                      </button>
                      {openMonths[month.month] && (
                        <div className="mt-0.5 mb-2 space-y-0.5">
                          {(month.days || []).map((day) => {
                            const active = selectedPath === day.path;
                            return (
                              <button
                                key={day.path}
                                type="button"
                                onClick={() => setSelectedPath(day.path)}
                                className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors tabular-nums ${
                                  active
                                    ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300 font-semibold'
                                    : 'text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                                }`}
                              >
                                <span>{day.label}</span>
                                {active && <span className="w-1.5 h-1.5 rounded-full bg-primary-500" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPath('/data/ai-daily.json');
                    window.requestAnimationFrame(() => {
                      document
                        .getElementById('daily-brief')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    });
                  }}
                  disabled={selectedPath === '/data/ai-daily.json'}
                  className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 w-full inline-flex items-center justify-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  回到今天 <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </aside>

            {/* Center Daily Sections */}
            <div id="ai-daily-list" className="space-y-5 scroll-mt-24">
              {daily.lead?.leadParagraph && (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                    今日导语
                  </div>
                  {daily.lead.title && (
                    <h2 className="mt-1 text-base font-bold text-slate-900 dark:text-white">
                      {daily.lead.title}
                    </h2>
                  )}
                  <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {daily.lead.leadParagraph}
                  </p>
                </div>
              )}

              {pagedSections.map((section, sectionIndex) => {
                const globalSectionIndex = (currentPage - 1) * SECTIONS_PER_PAGE + sectionIndex;
                const visibleItems = (section.items || []).slice(0, ITEMS_PER_SECTION);
                const hiddenCount = Math.max(0, (section.items?.length || 0) - ITEMS_PER_SECTION);
                return (
                  <section
                    id={section.label}
                    key={section.label}
                    className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 md:p-6 scroll-mt-24"
                  >
                    <div className="flex items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                          {String(globalSectionIndex + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0">
                          <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                            {section.label}
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            {visibleItems.length} 条精选
                            {hiddenCount > 0 ? ` · 另有 ${hiddenCount} 条在来源池` : ''}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`hidden sm:inline-flex px-2.5 py-0.5 rounded-md border text-[11px] font-medium ${categoryTone(section.label)}`}
                      >
                        Daily
                      </span>
                    </div>

                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {visibleItems.map((item, index) => (
                        <article
                          key={`${section.label}-${item.title}-${index}`}
                          className="py-4 first:pt-0 last:pb-0 group"
                        >
                          <div className="flex gap-3">
                            <span className="shrink-0 mt-0.5 font-mono text-xs font-semibold text-slate-400 dark:text-slate-500 w-5 tabular-nums">
                              {String(index + 1).padStart(2, '0')}
                            </span>
                            <div className="min-w-0 flex-1">
                              {item.sourceUrl ? (
                                <a
                                  href={item.sourceUrl}
                                  target="_blank"
                                  rel="noreferrer noopener"
                                  className="no-underline hover:no-underline block"
                                >
                                  <h3 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white leading-snug group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                                    {item.title}
                                  </h3>
                                </a>
                              ) : (
                                <h3 className="text-[15px] sm:text-base font-semibold text-slate-900 dark:text-white leading-snug">
                                  {item.title}
                                </h3>
                              )}
                              {item.summary && (
                                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                  {item.summary}
                                </p>
                              )}
                              <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-slate-400 dark:text-slate-500">
                                {item.sourceName && (
                                  <span className="inline-flex items-center gap-1">
                                    <Link2 className="w-3.5 h-3.5" />
                                    {item.sourceName}
                                  </span>
                                )}
                                {item.sourceUrl && (
                                  <a
                                    href={item.sourceUrl}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    className="inline-flex items-center gap-1 text-primary-600 dark:text-primary-400 font-medium hover:underline"
                                  >
                                    查看来源 <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                );
              })}

              {pagedSections.length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-12 text-center">
                  <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                    {briefQuery.trim() ? `未找到包含「${briefQuery.trim()}」的简报` : '这一天的成稿没有内容'}
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {briefQuery.trim()
                      ? '可清空关键词筛选或切换历史日期查看。'
                      : 'AIHOT 当日未生成日报成稿。可切换其他日期或点击「回到今天」。'}
                  </p>
                </div>
              )}

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 tabular-nums">
                  <button
                    type="button"
                    onClick={() => goPage(currentPage - 1)}
                    disabled={currentPage === 1}
                    className="rounded-lg border border-slate-200/80 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    上一页
                  </button>
                  {Array.from({ length: totalPages }).map((_, index) => {
                    const page = index + 1;
                    return (
                      <button
                        key={page}
                        type="button"
                        onClick={() => goPage(page)}
                        className={`h-8 min-w-8 rounded-lg px-2 text-xs font-semibold transition-colors ${
                          page === currentPage
                            ? 'bg-primary-500 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {page}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => goPage(currentPage + 1)}
                    disabled={currentPage === totalPages}
                    className="rounded-lg border border-slate-200/80 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-40 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    下一页
                  </button>
                </div>
              )}
            </div>

            {/* Right Directory & Flashes */}
            <aside className="lg:sticky lg:top-24 space-y-4 lg:col-span-2 xl:col-span-1">
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 mb-3">
                  <Hash className="w-3.5 h-3.5 text-primary-500" /> 今日目录
                </div>
                <div className="space-y-1">
                  {filteredSections.map((section, idx) => {
                    const targetPage = Math.floor(idx / SECTIONS_PER_PAGE) + 1;
                    return (
                      <button
                        key={section.label}
                        type="button"
                        onClick={() => {
                          setCurrentPage(targetPage);
                          window.requestAnimationFrame(() => {
                            document
                              .getElementById(section.label)
                              ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                          });
                        }}
                        className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs bg-slate-50/70 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors tabular-nums"
                      >
                        <span className="truncate">{section.label}</span>
                        <span className="font-semibold text-slate-900 dark:text-white ml-2">
                          {section.items?.length || 0}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {!!filteredFlashes.length && (
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 mb-3">
                    <Bell className="w-3.5 h-3.5 text-amber-500" /> 今日快讯
                  </div>
                  <div className="space-y-2.5 divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredFlashes.slice(0, 8).map((flash, index) => (
                      <a
                        key={`${flash.title}-${index}`}
                        href={flash.sourceUrl || '#'}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="no-underline hover:no-underline block pt-2.5 first:pt-0 text-xs leading-relaxed text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                      >
                        <span className="font-medium text-slate-900 dark:text-white">
                          {flash.title}
                        </span>
                        {flash.sourceName && (
                          <span className="text-slate-400 dark:text-slate-500"> · {flash.sourceName}</span>
                        )}
                      </a>
                    ))}
                  </div>
                </div>
              )}

              <div className="px-1 text-[11px] text-slate-400 dark:text-slate-500">
                Data source:{' '}
                <a
                  href="https://aihot.news"
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-primary-600 dark:text-primary-400 hover:underline"
                >
                  AIHOT
                </a>
              </div>
            </aside>
          </div>
        </section>
      )}
    </div>
  );
};

export default AiDaily;
