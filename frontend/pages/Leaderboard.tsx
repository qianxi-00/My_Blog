import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  GitCompare,
  Layers,
  Link2,
  Lock,
  Radar,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import { ListSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import {
  getLeaderboard,
  LeaderboardEntry,
  LeaderboardModel,
  LeaderboardPayload,
} from '../api/aiLeaderboard';
import { usePageMeta } from '../utils/pageMeta';
import {
  buildBenchmarkDuelUrl,
  buildComparePageUrl,
  buildLeaderboardCsv,
  buildLeaderboardMarkdown,
  classifyModelOpenness,
  copyTextSafely,
  downloadTextFile,
  extractLeaderboardProviders,
  filterLeaderboardRows,
} from '../utils/aihotTools';

const noopShowToast = (_message: string, _type?: 'success' | 'error' | 'info') => {};

function useSafeToast(): (message: string, type?: 'success' | 'error' | 'info') => void {
  try {
    return useToast().showToast;
  } catch {
    return noopShowToast;
  }
}

export interface LeaderboardProps {
  embedded?: boolean;
}

type OpennessFilter = 'all' | 'open' | 'closed';
type PriceTierFilter = 'all' | 'free' | 'budget' | 'standard' | 'premium';

const PAGE_SIZE = 20;
const MAX_COMPARE = 4;

const fmtScore = (value?: number | null) => (typeof value === 'number' ? value.toFixed(1) : '—');

const fmtContext = (value?: number | null) => {
  if (!value) return '—';
  if (value >= 1_000_000) {
    const millions = value / 1_000_000;
    return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
  }
  if (value >= 1_000) return `${Math.round(value / 1_000)}K`;
  return String(value);
};

const fmtPrice = (value?: number | null) => {
  if (typeof value !== 'number') return '—';
  if (value === 0) return '免费';
  return `¥${value >= 10 ? value.toFixed(0) : value.toFixed(2)}`;
};

const fmtDate = (value?: string | null) => (value ? value.slice(0, 10) : '—');

const isOpenSourceModel = (model?: LeaderboardModel, slug?: string): boolean =>
  classifyModelOpenness(model, slug).isOpenSource;

const getPriceTier = (model?: LeaderboardModel): Exclude<PriceTierFilter, 'all'> | 'unknown' => {
  const input = model?.price?.inputCny;
  const output = model?.price?.outputCny;
  if (typeof input !== 'number' && typeof output !== 'number') return 'unknown';
  if ((input ?? 0) === 0 && (output ?? 0) === 0) return 'free';
  const ref = typeof output === 'number' ? output : (input ?? 0);
  if (ref <= 15) return 'budget';
  if (ref <= 60) return 'standard';
  return 'premium';
};

const rankBadgeTone = (rank: number) => {
  if (rank === 1) {
    return 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30';
  }
  if (rank === 2) {
    return 'bg-slate-100 text-slate-700 border-slate-300/80 dark:bg-slate-700/60 dark:text-slate-200 dark:border-slate-600';
  }
  if (rank === 3) {
    return 'bg-orange-50 text-orange-700 border-orange-200/80 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30';
  }
  return 'bg-slate-50 text-slate-500 border-slate-200/70 dark:bg-slate-800/80 dark:text-slate-400 dark:border-slate-700/80';
};

const PRICE_TIER_OPTIONS: { key: PriceTierFilter; label: string }[] = [
  { key: 'all', label: '全部价位' },
  { key: 'free', label: '免费' },
  { key: 'budget', label: '经济 ≤¥15' },
  { key: 'standard', label: '标准 ¥15–60' },
  { key: 'premium', label: '旗舰 >¥60' },
];

const OPENNESS_OPTIONS: { key: OpennessFilter; label: string }[] = [
  { key: 'all', label: '全部开源性' },
  { key: 'open', label: '开源权重' },
  { key: 'closed', label: '闭源商用' },
];

interface HydratedRow extends LeaderboardEntry {
  model?: LeaderboardModel;
  openSource: boolean;
  ecosystem: string;
  priceTier: ReturnType<typeof getPriceTier>;
}

const ProviderMark: React.FC<{ provider?: string | null }> = ({ provider }) => (
  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
    {(provider || '?').slice(0, 1).toUpperCase()}
  </span>
);

const CompareCheckbox: React.FC<{
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}> = ({ checked, disabled, label, onToggle }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    aria-label={`选择 ${label} 进行对比`}
    disabled={disabled}
    onClick={onToggle}
    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border transition-colors ${
      checked
        ? 'border-primary-500 bg-primary-500 text-white'
        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 hover:border-primary-400 disabled:opacity-40 disabled:cursor-not-allowed'
    }`}
  >
    {checked && <Check className="h-3.5 w-3.5 stroke-[2.5]" />}
  </button>
);

const Leaderboard: React.FC<LeaderboardProps> = ({ embedded = false }) => {
  const showToast = useSafeToast();
  const [payload, setPayload] = useState<LeaderboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeBoard, setActiveBoard] = useState('overall');
  const [page, setPage] = useState(1);

  const [query, setQuery] = useState('');
  const [openness, setOpenness] = useState<OpennessFilter>('all');
  const [priceTier, setPriceTier] = useState<PriceTierFilter>('all');
  const [providerFilter, setProviderFilter] = useState<string>('all');

  const [compareSlugs, setCompareSlugs] = useState<string[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareHint, setCompareHint] = useState('');

  usePageMeta({
    title: embedded ? 'AI 实时情报中枢 · DevLog' : 'AI 模型综合排行榜 · DevLog',
    description: embedded
      ? undefined
      : '汇总主流大模型公开实测榜单、价格与上下文窗口，支持按开源性与价位筛选及多模型横向对比。',
    restoreOnUnmount: !embedded,
  });

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getLeaderboard()
      .then((data) => {
        if (!alive) return;
        setPayload(data);
        setError('');
        if (data.boards?.length && !data.boards.some((b) => b.key === activeBoard)) {
          setActiveBoard(data.boards[0].key);
        }
      })
      .catch((err) => alive && setError(err?.message || '模型榜单加载失败'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!compareOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCompareOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [compareOpen]);

  useEffect(() => {
    if (!compareHint) return;
    const timer = window.setTimeout(() => setCompareHint(''), 2500);
    return () => window.clearTimeout(timer);
  }, [compareHint]);

  const board = useMemo(() => {
    if (!payload?.boards?.length) return null;
    return payload.boards.find((item) => item.key === activeBoard) || payload.boards[0];
  }, [payload, activeBoard]);

  const allBoardRows = useMemo<HydratedRow[]>(() => {
    if (!board || !payload) return [];
    return board.entries.map((entry) => {
      const model = payload.models?.[entry.slug];
      const classification = classifyModelOpenness(model, entry.slug);
      return {
        ...entry,
        model,
        openSource: classification.isOpenSource,
        ecosystem: classification.ecosystem,
        priceTier: getPriceTier(model),
      };
    });
  }, [board, payload]);

  const providerOptions = useMemo(
    () => extractLeaderboardProviders(allBoardRows),
    [allBoardRows],
  );

  const filteredRows = useMemo(
    () =>
      filterLeaderboardRows(allBoardRows, {
        query,
        openness,
        priceTier,
        provider: providerFilter,
      }),
    [allBoardRows, openness, priceTier, providerFilter, query],
  );

  const hasActiveFilter =
    query.trim() !== '' || openness !== 'all' || priceTier !== 'all' || providerFilter !== 'all';
  const openCount = useMemo(
    () => allBoardRows.filter((row) => row.openSource).length,
    [allBoardRows],
  );
  const closedCount = allBoardRows.length - openCount;
  const maxScore = useMemo(
    () => (allBoardRows.length ? Math.max(...allBoardRows.map((row) => row.score || 0)) : 0),
    [allBoardRows],
  );
  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const pageRows = filteredRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const podium = !hasActiveFilter && page === 1 ? filteredRows.slice(0, 3) : [];

  const radarDuelUrl = useMemo(
    () => buildBenchmarkDuelUrl(compareSlugs, payload?.models || {}),
    [compareSlugs, payload],
  );
  const comparePageUrl = useMemo(
    () => buildComparePageUrl(board?.key),
    [board?.key],
  );

  useEffect(() => {
    setPage(1);
  }, [activeBoard, query, openness, priceTier, providerFilter]);

  useEffect(() => {
    if (providerFilter !== 'all' && !providerOptions.some((p) => p.name === providerFilter)) {
      setProviderFilter('all');
    }
  }, [providerFilter, providerOptions]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const toggleCompare = (slug: string) => {
    if (compareSlugs.includes(slug)) {
      setCompareSlugs((prev) => prev.filter((item) => item !== slug));
      return;
    }
    if (compareSlugs.length >= MAX_COMPARE) {
      const msg = `最多同时对比 ${MAX_COMPARE} 个模型`;
      setCompareHint(msg);
      showToast(msg, 'info');
      return;
    }
    setCompareSlugs((prev) => (prev.includes(slug) ? prev : [...prev, slug]));
  };

  const buildFilterSummary = () => {
    const parts: string[] = [];
    if (openness === 'open') parts.push('开源权重');
    if (openness === 'closed') parts.push('闭源商用');
    if (providerFilter !== 'all') parts.push(`厂商:${providerFilter}`);
    if (priceTier !== 'all') {
      const hit = PRICE_TIER_OPTIONS.find((p) => p.key === priceTier);
      if (hit) parts.push(hit.label);
    }
    if (query.trim()) parts.push(`关键词:${query.trim()}`);
    return parts.join(' · ');
  };

  const handleExportCsv = () => {
    if (!board || filteredRows.length === 0) {
      showToast('当前筛选下没有可导出的模型数据', 'info');
      return;
    }
    const dateTag = fmtDate(payload?.updatedAt || generatedAt).replace(/[^0-9-]/g, '') || 'latest';
    const csv = buildLeaderboardCsv(filteredRows, {
      boardName: board.title || board.name,
      boardKey: board.key,
      updatedAt: payload?.updatedAt || generatedAt,
      filterSummary: buildFilterSummary(),
    });
    downloadTextFile(`devlog-leaderboard-${board.key}-${dateTag}.csv`, csv, 'text/csv;charset=utf-8');
    showToast(`已导出 ${filteredRows.length} 条 CSV 榜单快照（已启用公式注入防护）`, 'success');
  };

  const handleExportMarkdown = () => {
    if (!board || filteredRows.length === 0) {
      showToast('当前筛选下没有可导出的模型数据', 'info');
      return;
    }
    const dateTag = fmtDate(payload?.updatedAt || generatedAt).replace(/[^0-9-]/g, '') || 'latest';
    const md = buildLeaderboardMarkdown(filteredRows, {
      boardName: board.title || board.name,
      boardKey: board.key,
      updatedAt: payload?.updatedAt || generatedAt,
      filterSummary: buildFilterSummary(),
    });
    downloadTextFile(
      `devlog-leaderboard-${board.key}-${dateTag}.md`,
      md,
      'text/markdown;charset=utf-8',
    );
    showToast(`已导出 ${filteredRows.length} 条 Markdown 榜单快照`, 'success');
  };

  const handleCopyMarkdown = async () => {
    if (!board || filteredRows.length === 0) {
      showToast('当前筛选下没有可复制的模型数据', 'info');
      return;
    }
    const md = buildLeaderboardMarkdown(filteredRows, {
      boardName: board.title || board.name,
      boardKey: board.key,
      updatedAt: payload?.updatedAt || generatedAt,
      filterSummary: buildFilterSummary(),
    });
    const ok = await copyTextSafely(md);
    showToast(
      ok ? `已复制 ${filteredRows.length} 条 GFM 榜单表到剪贴板` : '复制失败，请使用导出按钮',
      ok ? 'success' : 'error',
    );
  };

  const comparedItems = useMemo(() => {
    if (!payload) return [];
    return compareSlugs.map((slug) => {
      const model = payload.models?.[slug];
      const currentEntry = board?.entries.find((e) => e.slug === slug);
      const boardScores: Record<string, { rank: number; score: number } | undefined> = {};
      payload.boards.forEach((b) => {
        const found = b.entries.find((e) => e.slug === slug);
        if (found) boardScores[b.key] = { rank: found.rank, score: found.score };
      });
      return {
        slug,
        model,
        openSource: isOpenSourceModel(model, slug),
        currentEntry,
        boardScores,
      };
    });
  }, [compareSlugs, payload, board]);

  const generatedAt = payload?.run?.generatedAt;
  const fx = payload?.run?.fx;
  const modelCount = Object.keys(payload?.models || {}).length;

  const wrapperClass = embedded
    ? 'space-y-5'
    : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-10 space-y-6';

  return (
    <div className={`${wrapperClass} ${compareSlugs.length > 0 ? 'pb-36 md:pb-24' : ''}`}>
      {!embedded && (
        <header className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 md:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <Link
              to="/aihot/leaderboard"
              className="no-underline hover:no-underline inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              返回 AI 情报中心
            </Link>
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {payload?.run?.methodologyVersion && <span>方法学 {payload.run.methodologyVersion}</span>}
              {fx?.rate && <span>1 USD ≈ {fx.rate} CNY</span>}
              <a
                className="inline-flex items-center gap-1 text-primary-600 dark:text-primary-400 hover:underline"
                href={payload?.sourceUrl || 'https://aihot.news/leaderboard'}
                target="_blank"
                rel="noreferrer noopener"
              >
                Data source: AIHOT <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                <BarChart3 className="w-3.5 h-3.5" /> Model Benchmark Index
              </div>
              <h1 className="mt-1.5 text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                大模型实测榜单
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                汇总公开实测成绩，按能力维度排名；支持按开源性、价格区间筛选，并可勾选 2–4 个模型横向对比。
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs tabular-nums w-full md:w-auto shrink-0">
              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 px-2.5 sm:px-3 py-2 min-w-0">
                <div className="text-slate-500 dark:text-slate-400 truncate">覆盖模型</div>
                <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-white">
                  {modelCount || '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 px-2.5 sm:px-3 py-2 min-w-0">
                <div className="text-slate-500 dark:text-slate-400 truncate">能力分榜</div>
                <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-white">
                  {payload?.boards?.length || '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 px-2.5 sm:px-3 py-2 min-w-0">
                <div className="text-slate-500 dark:text-slate-400 truncate">更新日期</div>
                <div className="mt-0.5 text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {fmtDate(generatedAt)}
                </div>
              </div>
            </div>
          </div>
        </header>
      )}

      {/* Benchmarks & VRAM Matcher Cross-Link Banner */}
      <Link
        to="/benchmarks"
        className="no-underline hover:no-underline group flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-primary-200/80 dark:border-primary-500/30 bg-gradient-to-r from-primary-50/90 via-white to-sky-50/80 dark:from-primary-500/10 dark:via-slate-900 dark:to-sky-500/10 px-4 py-3 text-xs sm:text-sm text-slate-800 dark:text-slate-100 hover:border-primary-400 dark:hover:border-primary-400/70 transition-colors"
      >
        <span className="font-medium leading-snug">
          <span aria-hidden="true" className="mr-1.5">🚀</span>
          需要测试本地 RTX 4090 / H800 能否满血部署？
        </span>
        <span className="shrink-0 inline-flex items-center gap-1 font-semibold text-primary-600 dark:text-primary-400 group-hover:translate-x-0.5 transition-transform">
          前往 2026 帕累托前沿与显卡显存匹配器
          <ArrowRight className="w-3.5 h-3.5" />
        </span>
      </Link>

      {loading && <ListSkeleton rows={4} />}

      {!loading && error && (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-14 text-center">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">榜单暂时不可用</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{error}，请稍后再试。</p>
        </div>
      )}

      {!loading && !error && payload && board && (
        <>
          {/* Board Switcher + Meta */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 max-w-full overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap custom-scrollbar">
              {payload.boards.map((item) => {
                const active = item.key === board.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setActiveBoard(item.key)}
                    className={`shrink-0 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors tabular-nums ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {item.name}
                    <span className="ml-1.5 text-[11px] opacity-65">{item.entries.length}</span>
                  </button>
                );
              })}
            </div>
            <div className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <Clock className="w-3.5 h-3.5" />
              <span>更新于 {fmtDate(payload.updatedAt || generatedAt)}</span>
              {fx?.rate && <span className="hidden sm:inline">· 1 USD ≈ {fx.rate} CNY</span>}
            </div>
          </div>

          {/* Filter & Search Toolbar */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                  {board.title || board.name}
                </h2>
                {(board.focus || board.description) && (
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {board.focus || board.description}
                  </p>
                )}
              </div>
              <div className="relative w-full lg:w-64 shrink-0">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索模型或厂商..."
                  className="w-full rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 pl-8 pr-8 py-1.5 text-xs text-slate-700 dark:text-slate-200 placeholder:text-slate-400 focus:outline-none focus:border-primary-500"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="清空搜索"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 p-0.5 max-w-full overflow-x-auto">
                {OPENNESS_OPTIONS.map((opt) => {
                  const count =
                    opt.key === 'all'
                      ? allBoardRows.length
                      : opt.key === 'open'
                        ? openCount
                        : closedCount;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setOpenness(opt.key)}
                      className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors tabular-nums ${
                        openness === opt.key
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                      <span className="ml-1 text-[11px] opacity-65">{count}</span>
                    </button>
                  );
                })}
              </div>

              {providerOptions.length > 1 && (
                <select
                  aria-label="按模型厂商筛选"
                  data-leaderboard-provider-filter="1"
                  value={providerFilter}
                  onChange={(e) => setProviderFilter(e.target.value)}
                  className="rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 focus:outline-none focus:border-primary-500"
                >
                  <option value="all">全部厂商 ({providerOptions.length})</option>
                  {providerOptions.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.name} ({item.count})
                    </option>
                  ))}
                </select>
              )}

              <div className="flex flex-wrap items-center gap-1">
                {PRICE_TIER_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => setPriceTier(opt.key)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors tabular-nums ${
                      priceTier === opt.key
                        ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setOpenness('all');
                    setPriceTier('all');
                    setProviderFilter('all');
                  }}
                  className="ml-auto text-xs font-medium text-primary-600 dark:text-primary-400 hover:underline"
                >
                  重置筛选
                </button>
              )}
            </div>

            {/* Snapshot Export & Cross-Workbench Action Bar */}
            <div
              data-leaderboard-actions="1"
              className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-leaderboard-export-md="1"
                  onClick={handleExportMarkdown}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出 Markdown
                </button>
                <button
                  type="button"
                  data-leaderboard-copy-md="1"
                  onClick={handleCopyMarkdown}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5" />
                  复制 GFM 表
                </button>
                <button
                  type="button"
                  data-leaderboard-export-csv="1"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  导出 CSV
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Link
                  to={radarDuelUrl}
                  data-leaderboard-radar-duel="1"
                  className="no-underline hover:no-underline inline-flex items-center gap-1.5 rounded-lg border border-primary-200/80 dark:border-primary-500/30 bg-primary-50/80 dark:bg-primary-500/10 px-2.5 py-1.5 text-xs font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-500/20 transition-colors"
                >
                  <Radar className="w-3.5 h-3.5" />
                  6D 雷达对决
                </Link>
                <Link
                  to={comparePageUrl}
                  data-leaderboard-compare-link="1"
                  className="no-underline hover:no-underline inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <Layers className="w-3.5 h-3.5" />
                  技术架构对比
                </Link>
              </div>
            </div>
          </div>

          {compareHint && (
            <div className="rounded-lg border border-amber-200/80 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2 text-xs font-medium text-amber-800 dark:text-amber-300">
              {compareHint}
            </div>
          )}

          {/* Top 3 Podium (unfiltered page 1) */}
          {podium.length === 3 && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {podium.map((row) => {
                const selected = compareSlugs.includes(row.slug);
                return (
                  <div
                    key={row.slug}
                    className={`rounded-xl border p-4 bg-white dark:bg-slate-900 transition-colors min-w-0 ${
                      selected
                        ? 'border-primary-500 ring-1 ring-primary-500/20'
                        : 'border-slate-200/80 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${rankBadgeTone(row.rank)}`}
                      >
                        #{String(row.rank).padStart(2, '0')}
                      </span>
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                            row.openSource
                              ? 'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300'
                              : 'border-slate-200/80 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                          }`}
                        >
                          {row.openSource ? (
                            <Unlock className="w-2.5 h-2.5" />
                          ) : (
                            <Lock className="w-2.5 h-2.5" />
                          )}
                          {row.openSource ? '开源' : '闭源'}
                        </span>
                        <CompareCheckbox
                          checked={selected}
                          label={row.model?.name || row.slug}
                          onToggle={() => toggleCompare(row.slug)}
                        />
                      </div>
                    </div>

                    <div className="mt-3 flex items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-base font-bold text-slate-900 dark:text-white">
                          {row.model?.name || row.slug}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {row.model?.provider || '—'}
                        </div>
                      </div>
                      <div className="shrink-0 font-mono text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                        {fmtScore(row.score)}
                      </div>
                    </div>

                    <div className="mt-3.5 grid grid-cols-3 gap-2 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-2.5 text-[11px] tabular-nums">
                      <div className="min-w-0">
                        <div className="text-slate-400 dark:text-slate-500">输入/M</div>
                        <div className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {fmtPrice(row.model?.price?.inputCny)}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-slate-400 dark:text-slate-500">输出/M</div>
                        <div className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {fmtPrice(row.model?.price?.outputCny)}
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="text-slate-400 dark:text-slate-500">上下文</div>
                        <div className="mt-0.5 font-semibold text-slate-800 dark:text-slate-200 truncate">
                          {fmtContext(row.model?.contextWindowTokens)}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Crisp Linear Data Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 px-4 py-3 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span>
                显示第 {filteredRows.length ? (page - 1) * PAGE_SIZE + 1 : 0}–
                {Math.min(page * PAGE_SIZE, filteredRows.length)} 条 · 共 {filteredRows.length} 个模型
              </span>
              <span className="inline-flex items-center gap-1.5">
                <GitCompare className="w-3.5 h-3.5 text-primary-500" />
                勾选 2–4 个模型可横向对比
              </span>
            </div>

            {filteredRows.length === 0 ? (
              <div className="py-14 text-center text-sm text-slate-500 dark:text-slate-400">
                当前筛选条件下暂无匹配模型，请放宽条件或清空搜索。
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-left text-xs font-medium text-slate-500 dark:text-slate-400">
                        <th className="w-12 px-4 py-2.5">对比</th>
                        <th className="w-16 px-3 py-2.5">排名</th>
                        <th className="px-3 py-2.5">模型 / 厂商</th>
                        <th className="w-40 px-3 py-2.5 text-right">综合得分</th>
                        <th className="w-24 px-3 py-2.5 text-right">上下文</th>
                        <th className="w-44 px-3 py-2.5 text-right">输入 / 输出（¥/M）</th>
                        <th className="w-28 px-3 py-2.5">发布日期</th>
                        <th className="w-24 px-4 py-2.5 text-right">外链</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 tabular-nums">
                      {pageRows.map((row) => {
                        const selected = compareSlugs.includes(row.slug);
                        return (
                          <tr
                            key={row.slug}
                            className={`transition-colors ${
                              selected
                                ? 'bg-primary-50/40 dark:bg-primary-950/20'
                                : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="px-4 py-3">
                              <CompareCheckbox
                                checked={selected}
                                label={row.model?.name || row.slug}
                                onToggle={() => toggleCompare(row.slug)}
                              />
                            </td>
                            <td className="px-3 py-3">
                              <span
                                className={`inline-flex h-6 min-w-7 items-center justify-center rounded-md border px-1.5 font-mono text-xs font-bold ${rankBadgeTone(row.rank)}`}
                              >
                                {row.rank}
                              </span>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <ProviderMark provider={row.model?.provider} />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-semibold text-slate-900 dark:text-white">
                                      {row.model?.name || row.slug}
                                    </span>
                                    <span
                                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                        row.openSource
                                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                                      }`}
                                    >
                                      {row.openSource ? '开源' : '闭源'}
                                    </span>
                                  </div>
                                  <div className="text-xs text-slate-500 dark:text-slate-400">
                                    {row.model?.provider || '—'}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex items-center justify-end gap-2.5">
                                <div className="hidden xl:block h-1.5 w-20 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                  <div
                                    className="h-full rounded-full bg-primary-500"
                                    style={{
                                      width: `${maxScore ? Math.max(4, (row.score / maxScore) * 100) : 0}%`,
                                    }}
                                  />
                                </div>
                                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                                  {fmtScore(row.score)}
                                </span>
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-xs text-slate-600 dark:text-slate-300">
                              {fmtContext(row.model?.contextWindowTokens)}
                            </td>
                            <td className="px-3 py-3 text-right font-mono text-xs text-slate-600 dark:text-slate-300">
                              <span className="font-semibold text-slate-800 dark:text-slate-100">
                                {fmtPrice(row.model?.price?.inputCny)}
                              </span>
                              <span className="mx-1 text-slate-300 dark:text-slate-600">/</span>
                              <span>{fmtPrice(row.model?.price?.outputCny)}</span>
                            </td>
                            <td className="px-3 py-3 font-mono text-xs text-slate-500 dark:text-slate-400">
                              {fmtDate(row.model?.releasedAt)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-2">
                                {row.model?.url && (
                                  <a
                                    href={row.model.url}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    className="text-slate-400 hover:text-primary-600 dark:hover:text-primary-400"
                                    title="AIHOT 模型页"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                  </a>
                                )}
                                {row.model?.price?.officialUrl && (
                                  <a
                                    href={row.model.price.officialUrl}
                                    target="_blank"
                                    rel="noreferrer noopener"
                                    className="text-slate-400 hover:text-primary-600 dark:hover:text-primary-400"
                                    title="官方定价文档"
                                  >
                                    <Link2 className="h-3.5 w-3.5" />
                                  </a>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="divide-y divide-slate-100 dark:divide-slate-800 md:hidden tabular-nums">
                  {pageRows.map((row) => {
                    const selected = compareSlugs.includes(row.slug);
                    return (
                      <div
                        key={row.slug}
                        className={`cv-auto-compact flex items-start gap-3 p-3.5 sm:p-4 ${
                          selected ? 'bg-primary-50/40 dark:bg-primary-950/20' : ''
                        }`}
                      >
                        <div className="flex flex-col items-center gap-2 pt-0.5 shrink-0">
                          <span
                            className={`inline-flex h-6 min-w-7 items-center justify-center rounded-md border px-1.5 font-mono text-xs font-bold ${rankBadgeTone(row.rank)}`}
                          >
                            {row.rank}
                          </span>
                          <CompareCheckbox
                            checked={selected}
                            label={row.model?.name || row.slug}
                            onToggle={() => toggleCompare(row.slug)}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="truncate font-semibold text-slate-900 dark:text-white">
                              {row.model?.name || row.slug}
                            </div>
                            <div className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
                              {fmtScore(row.score)}
                            </div>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                            <span>{row.model?.provider || '—'}</span>
                            <span>·</span>
                            <span
                              className={
                                row.openSource
                                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                  : ''
                              }
                            >
                              {row.openSource ? '开源' : '闭源'}
                            </span>
                            <span>·</span>
                            <span>上下文 {fmtContext(row.model?.contextWindowTokens)}</span>
                          </div>
                          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 font-mono break-words">
                            ¥/M: {fmtPrice(row.model?.price?.inputCny)} / {fmtPrice(row.model?.price?.outputCny)} · {fmtDate(row.model?.releasedAt)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 px-4 py-3 tabular-nums">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> 上一页
                </button>
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
                >
                  下一页 <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <p className="text-xs text-slate-400 dark:text-slate-500 leading-relaxed tabular-nums">
            Data source:{' '}
            <a
              href={payload.sourceUrl || 'https://aihot.news/leaderboard'}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary-600 dark:text-primary-400 hover:underline"
            >
              AIHOT
            </a>{' '}
            （覆盖 {modelCount} 个模型、{payload.boards.length} 个能力分榜；价格为每百万 token 人民币参考价，随汇率浮动）。
          </p>
        </>
      )}

      {/* Sticky Bottom Compare Bar (raised above MobileBottomNav on <768px) */}
      {compareSlugs.length > 0 && (
        <div className="fixed bottom-20 md:bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-1.5rem)] sm:w-[calc(100%-2rem)] max-w-4xl">
          <div className="rounded-xl border border-slate-300/90 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-lg px-3.5 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center gap-2.5 sm:gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100 shrink-0 tabular-nums">
              <GitCompare className="w-4 h-4 text-primary-500" />
              <span>已选 {compareSlugs.length} / {MAX_COMPARE}</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
              {comparedItems.map((item) => (
                <span
                  key={item.slug}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 max-w-[160px]"
                >
                  <span className="truncate">{item.model?.name || item.slug}</span>
                  <button
                    type="button"
                    onClick={() => toggleCompare(item.slug)}
                    aria-label={`移除 ${item.model?.name || item.slug}`}
                    className="text-slate-400 hover:text-slate-700 dark:hover:text-white shrink-0"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 ml-auto shrink-0">
              <Link
                to={radarDuelUrl}
                className="no-underline hover:no-underline inline-flex items-center gap-1 rounded-lg border border-primary-200/80 dark:border-primary-500/30 bg-primary-50 dark:bg-primary-500/10 px-2.5 py-1.5 text-xs font-medium text-primary-700 dark:text-primary-300 hover:bg-primary-100 dark:hover:bg-primary-500/20 transition-colors"
              >
                <Radar className="w-3.5 h-3.5" />
                雷达对决
              </Link>
              <button
                type="button"
                onClick={() => setCompareSlugs([])}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              >
                清空
              </button>
              <button
                type="button"
                disabled={compareSlugs.length < 2}
                onClick={() => setCompareOpen(true)}
                className="rounded-lg bg-primary-500 hover:bg-primary-600 disabled:opacity-40 disabled:cursor-not-allowed px-3.5 py-1.5 text-xs font-semibold text-white transition-colors"
              >
                {compareSlugs.length < 2 ? '再选 1 个对比' : '横向对比'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Side-by-Side Comparison Modal */}
      {compareOpen && payload && comparedItems.length >= 2 && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="模型横向对比"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-3 sm:p-6"
          onClick={() => setCompareOpen(false)}
        >
          <div
            className="w-full max-w-5xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800 px-5 py-4">
              <div className="flex items-center gap-2">
                <GitCompare className="w-4 h-4 text-primary-500" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  模型横向对比（{comparedItems.length} 个模型）
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCompareOpen(false)}
                aria-label="关闭对比弹窗"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="overflow-auto p-5">
              <table className="w-full text-xs sm:text-sm border-collapse tabular-nums">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-slate-800">
                    <th className="w-32 py-3 pr-3 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 align-top">
                      对比维度
                    </th>
                    {comparedItems.map((item) => (
                      <th
                        key={item.slug}
                        className="min-w-[160px] px-3 py-3 text-left align-top"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-900 dark:text-white">
                              {item.model?.name || item.slug}
                            </div>
                            <div className="mt-0.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                              {item.model?.provider || '—'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const next = compareSlugs.filter((s) => s !== item.slug);
                              setCompareSlugs(next);
                              if (next.length < 2) setCompareOpen(false);
                            }}
                            aria-label={`移除 ${item.model?.name || item.slug}`}
                            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {/* Openness */}
                  <tr>
                    <td className="py-3 pr-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                      开源状态
                    </td>
                    {comparedItems.map((item) => (
                      <td key={item.slug} className="px-3 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${
                            item.openSource
                              ? 'border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/10 dark:text-emerald-300'
                              : 'border-slate-200/80 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {item.openSource ? '开源权重' : '闭源商用'}
                        </span>
                      </td>
                    ))}
                  </tr>

                  {/* Context Window */}
                  {(() => {
                    const maxCtx = Math.max(
                      ...comparedItems.map((i) => i.model?.contextWindowTokens || 0),
                    );
                    return (
                      <tr>
                        <td className="py-3 pr-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                          上下文窗口
                        </td>
                        {comparedItems.map((item) => {
                          const val = item.model?.contextWindowTokens || 0;
                          const isBest = maxCtx > 0 && val === maxCtx;
                          return (
                            <td
                              key={item.slug}
                              className={`px-3 py-3 font-mono ${
                                isBest
                                  ? 'font-bold text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {fmtContext(item.model?.contextWindowTokens)}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })()}

                  {/* Input Price */}
                  {(() => {
                    const validPrices = comparedItems
                      .map((i) => i.model?.price?.inputCny)
                      .filter((v): v is number => typeof v === 'number');
                    const minPrice = validPrices.length ? Math.min(...validPrices) : null;
                    return (
                      <tr>
                        <td className="py-3 pr-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                          输入价格 (¥/M)
                        </td>
                        {comparedItems.map((item) => {
                          const val = item.model?.price?.inputCny;
                          const isBest = minPrice !== null && val === minPrice;
                          return (
                            <td
                              key={item.slug}
                              className={`px-3 py-3 font-mono ${
                                isBest
                                  ? 'font-bold text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {fmtPrice(val)}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })()}

                  {/* Output Price */}
                  {(() => {
                    const validPrices = comparedItems
                      .map((i) => i.model?.price?.outputCny)
                      .filter((v): v is number => typeof v === 'number');
                    const minPrice = validPrices.length ? Math.min(...validPrices) : null;
                    return (
                      <tr>
                        <td className="py-3 pr-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                          输出价格 (¥/M)
                        </td>
                        {comparedItems.map((item) => {
                          const val = item.model?.price?.outputCny;
                          const isBest = minPrice !== null && val === minPrice;
                          return (
                            <td
                              key={item.slug}
                              className={`px-3 py-3 font-mono ${
                                isBest
                                  ? 'font-bold text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              {fmtPrice(val)}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })()}

                  {/* Release Date */}
                  <tr>
                    <td className="py-3 pr-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                      发布日期
                    </td>
                    {comparedItems.map((item) => (
                      <td
                        key={item.slug}
                        className="px-3 py-3 font-mono text-slate-600 dark:text-slate-300"
                      >
                        {fmtDate(item.model?.releasedAt)}
                      </td>
                    ))}
                  </tr>

                  {/* All Board Scores */}
                  {payload.boards.map((b) => {
                    const scores = comparedItems
                      .map((i) => i.boardScores[b.key]?.score)
                      .filter((v): v is number => typeof v === 'number');
                    const bestScore = scores.length ? Math.max(...scores) : null;
                    return (
                      <tr key={b.key}>
                        <td className="py-3 pr-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                          {b.name}
                        </td>
                        {comparedItems.map((item) => {
                          const entry = item.boardScores[b.key];
                          const isBest = bestScore !== null && entry?.score === bestScore;
                          return (
                            <td key={item.slug} className="px-3 py-3 font-mono">
                              {entry ? (
                                <span
                                  className={
                                    isBest
                                      ? 'font-bold text-primary-600 dark:text-primary-400'
                                      : 'text-slate-800 dark:text-slate-200'
                                  }
                                >
                                  {fmtScore(entry.score)}{' '}
                                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                    (#{entry.rank})
                                  </span>
                                </span>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-600">—</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}

                  {/* External Links */}
                  <tr>
                    <td className="py-3 pr-3 text-xs font-medium text-slate-500 dark:text-slate-400">
                      相关链接
                    </td>
                    {comparedItems.map((item) => (
                      <td key={item.slug} className="px-3 py-3">
                        <div className="flex flex-wrap items-center gap-2.5 text-xs">
                          {item.model?.url && (
                            <a
                              href={item.model.url}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="inline-flex items-center gap-1 text-primary-600 dark:text-primary-400 hover:underline"
                            >
                              AIHOT <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          {item.model?.price?.officialUrl && (
                            <a
                              href={item.model.price.officialUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300 hover:underline"
                            >
                              官方文档 <Link2 className="w-3 h-3" />
                            </a>
                          )}
                          {item.model?.access?.weightsUrl && (
                            <a
                              href={item.model.access.weightsUrl}
                              target="_blank"
                              rel="noreferrer noopener"
                              className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 hover:underline"
                            >
                              开源权重 <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Leaderboard;
