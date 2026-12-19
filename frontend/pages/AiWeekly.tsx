import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Layers,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { ListSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import {
  AiPeriodPayload,
  AiPeriodReport,
  AiPeriodSection,
  getAiMonthly,
  getAiWeekly,
} from '../api/aiExtras';
import { copyToClipboard } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';

export interface AiWeeklyProps {
  embedded?: boolean;
}

type PeriodKind = 'weekly' | 'monthly';

const ITEMS_PER_PAGE = 6;

const KIND_META: Record<
  PeriodKind,
  {
    label: string;
    title: string;
    hint: string;
    empty: string;
  }
> = {
  weekly: {
    label: '周报',
    title: 'AI 周报',
    hint: '每周重点回顾',
    empty: '本周报暂未生成',
  },
  monthly: {
    label: '月报',
    title: 'AI 月报',
    hint: '每月全景复盘',
    empty: '本月报暂未生成',
  },
};

interface PeriodPage {
  sectionIndex: number;
  label: string;
  summary?: string;
  items: AiPeriodSection['items'];
  part: number;
  parts: number;
}

const formatRange = (report?: { periodStart?: string | null; periodEnd?: string | null } | null) => {
  if (!report?.periodStart || !report?.periodEnd) return '';
  return `${report.periodStart} ~ ${report.periodEnd}`;
};

const formatTime = (value?: string | null) => (value ? value.slice(0, 16).replace('T', ' ') : '—');

const buildPages = (sections: AiPeriodSection[]): PeriodPage[] => {
  const pages: PeriodPage[] = [];
  sections.forEach((section, sectionIndex) => {
    const items = section.items || [];
    const parts = Math.max(1, Math.ceil(items.length / ITEMS_PER_PAGE));
    for (let part = 0; part < parts; part += 1) {
      pages.push({
        sectionIndex,
        label: section.label,
        summary: section.summary,
        items: items.slice(part * ITEMS_PER_PAGE, (part + 1) * ITEMS_PER_PAGE),
        part: part + 1,
        parts,
      });
    }
  });
  return pages;
};

const useOptionalToast = () => {
  try {
    return useToast();
  } catch {
    return { showToast: (_msg: string, _type?: 'success' | 'error' | 'info') => {} };
  }
};

export function filterReportSections(
  sections: AiPeriodSection[],
  keyword: string,
  activeCategory: string,
): AiPeriodSection[] {
  const category = activeCategory.trim();
  const terms = keyword
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return sections.reduce<AiPeriodSection[]>((acc, section) => {
    if (category && category !== 'all' && section.label !== category) {
      return acc;
    }
    const items = section.items || [];
    if (terms.length === 0) {
      acc.push(section);
      return acc;
    }
    const sectionHeaderText = `${section.label || ''} ${section.summary || ''}`.toLowerCase();
    const matchedItems = items.filter((item) => {
      const haystack = `${sectionHeaderText} ${item.title || ''} ${item.summary || ''} ${item.sourceName || ''}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
    if (matchedItems.length > 0) {
      acc.push({ ...section, items: matchedItems });
    }
    return acc;
  }, []);
}

export function buildPeriodReportMarkdown(
  report: AiPeriodReport,
  options?: { kind?: PeriodKind; sections?: AiPeriodSection[]; filterLabel?: string },
): string {
  const kind = options?.kind || report.kind || 'weekly';
  const label = kind === 'monthly' ? 'AI 月报' : 'AI 周报';
  const range = formatRange(report);
  const sectionsToExport = options?.sections || report.sections || [];
  const lines: string[] = [
    `# DevLog ${label}精粹 · ${report.key}`,
    '',
    ...(range ? [`> 周期：${range}`] : []),
    ...(report.generatedAt ? [`> 生成于：${formatTime(report.generatedAt)}`] : []),
    ...(options?.filterLabel ? [`> 当前筛选：${options.filterLabel}`] : []),
    '',
  ];

  if (report.headline) {
    lines.push(`## ${report.headline}`, '');
  }
  if (report.overview) {
    lines.push(report.overview.trim(), '');
  }

  sectionsToExport.forEach((section, idx) => {
    lines.push(`### ${String(idx + 1).padStart(2, '0')}. ${section.label}`, '');
    if (section.summary) {
      lines.push(section.summary.trim(), '');
    }
    (section.items || []).forEach((item) => {
      const title = (item.title || '未命名条目').trim();
      const link = item.sourceUrl || item.aihotUrl || '';
      const heading = link ? `[${title}](${link})` : title;
      const metaParts = [item.sourceName, item.publishedAt ? formatTime(item.publishedAt) : '']
        .filter(Boolean)
        .join(' · ');
      lines.push(`- **${heading}**${metaParts ? `（${metaParts}）` : ''}`);
      if (item.summary) {
        lines.push(`  ${item.summary.trim()}`);
      }
    });
    lines.push('');
  });

  lines.push('---', '整理自 DevLog · 数据源：AIHOT (https://aihot.news/weekly)', '');
  return lines.join('\n');
}

const escapeRegExp = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const renderHighlightedText = (text: string, query: string): React.ReactNode => {
  const terms = Array.from(
    new Set(
      query
        .trim()
        .split(/\s+/)
        .filter(Boolean),
    ),
  );
  if (!text || terms.length === 0) return text;
  const pattern = new RegExp(`(${terms.map(escapeRegExp).join('|')})`, 'gi');
  const lowerSet = new Set(terms.map((t) => t.toLowerCase()));
  return text.split(pattern).map((part, idx) =>
    lowerSet.has(part.toLowerCase()) ? (
      <mark
        key={`${idx}-${part}`}
        className="rounded bg-amber-200/80 dark:bg-amber-400/25 px-0.5 text-slate-900 dark:text-amber-200"
      >
        {part}
      </mark>
    ) : (
      <React.Fragment key={`${idx}-${part}`}>{part}</React.Fragment>
    ),
  );
};

const AiWeekly: React.FC<AiWeeklyProps> = ({ embedded = false }) => {
  const { showToast } = useOptionalToast();
  const [kind, setKind] = useState<PeriodKind>('weekly');
  const [payloads, setPayloads] = useState<Partial<Record<PeriodKind, AiPeriodPayload>>>({});
  const [reports, setReports] = useState<Partial<Record<string, AiPeriodReport>>>({});
  const [selected, setSelected] = useState<Record<PeriodKind, string>>({ weekly: '', monthly: '' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('all');
  const [copiedMd, setCopiedMd] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  usePageMeta({
    title: embedded ? 'AI 实时情报中枢 · DevLog' : 'AI 周报与月度趋势 · DevLog',
    description: embedded
      ? undefined
      : '按周与按月汇总 AI 领域关键进展与趋势复盘，分节分页阅读并保留最近 12 期归档。',
    restoreOnUnmount: !embedded,
  });

  useEffect(() => {
    let alive = true;
    setLoading(true);
    Promise.all([getAiWeekly(), getAiMonthly()])
      .then(([weekly, monthly]) => {
        if (!alive) return;
        setPayloads({ weekly, monthly });
        setReports({
          [weekly.latest.key]: weekly.latest,
          [monthly.latest.key]: monthly.latest,
        });
        setSelected({ weekly: weekly.latest.key, monthly: monthly.latest.key });
        setError('');
      })
      .catch((err) => alive && setError(err?.message || 'AI 周报/月报加载失败'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const payload = payloads[kind];
  const activeKey = selected[kind] || payload?.latest.key || '';
  const report = useMemo(() => {
    if (!payload) return null;
    return reports[activeKey] || payload.latest;
  }, [payload, reports, activeKey]);

  const issues = useMemo(() => {
    if (!payload) return [];
    const known = new Set(payload.issues.map((issue) => issue.key));
    return known.has(payload.latest.key)
      ? payload.issues
      : [
          {
            key: payload.latest.key,
            periodStart: payload.latest.periodStart,
            periodEnd: payload.latest.periodEnd,
            headline: payload.latest.headline,
          },
          ...payload.issues,
        ];
  }, [payload]);

  const allSections = report?.sections || [];
  const categoryOptions = useMemo(
    () =>
      allSections.map((section) => ({
        label: section.label,
        count: (section.items || []).length,
      })),
    [allSections],
  );
  const totalItemCount = useMemo(
    () => allSections.reduce((sum, s) => sum + (s.items || []).length, 0),
    [allSections],
  );
  const filteredSections = useMemo(
    () => filterReportSections(allSections, searchQuery, activeCategory),
    [allSections, searchQuery, activeCategory],
  );
  const matchedItemCount = useMemo(
    () => filteredSections.reduce((sum, s) => sum + (s.items || []).length, 0),
    [filteredSections],
  );
  const hasActiveFilter = Boolean(searchQuery.trim()) || activeCategory !== 'all';
  const sections = filteredSections;
  const pages = useMemo(() => buildPages(sections), [sections]);
  const safeIndex = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const page = pages[safeIndex];
  const meta = KIND_META[kind];

  useEffect(() => {
    setPageIndex(0);
  }, [kind, activeKey, searchQuery, activeCategory]);

  useEffect(() => {
    setActiveCategory('all');
  }, [kind, activeKey]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyMarkdown = useCallback(async () => {
    if (!report) return;
    const filterParts: string[] = [];
    if (activeCategory !== 'all') filterParts.push(`分类: ${activeCategory}`);
    if (searchQuery.trim()) filterParts.push(`关键词: "${searchQuery.trim()}"`);
    const md = buildPeriodReportMarkdown(report, {
      kind,
      sections: filteredSections,
      filterLabel: filterParts.length > 0 ? filterParts.join(' · ') : undefined,
    });
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedMd(true);
      showToast(`已复制本期 AI ${KIND_META[kind].label}精粹 Markdown`, 'success');
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedMd(false), 1800);
    } else {
      showToast('复制失败，请稍后重试', 'error');
    }
  }, [report, kind, filteredSections, activeCategory, searchQuery, showToast]);

  const handleDownloadMarkdown = useCallback(() => {
    if (!report) return;
    const filterParts: string[] = [];
    if (activeCategory !== 'all') filterParts.push(`分类: ${activeCategory}`);
    if (searchQuery.trim()) filterParts.push(`关键词: "${searchQuery.trim()}"`);
    const md = buildPeriodReportMarkdown(report, {
      kind,
      sections: filteredSections,
      filterLabel: filterParts.length > 0 ? filterParts.join(' · ') : undefined,
    });
    const filename = `devlog-ai-${kind}-${report.key}.md`;
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast(`已下载 ${filename}`, 'success');
  }, [report, kind, filteredSections, activeCategory, searchQuery, showToast]);

  const selectIssue = async (key: string) => {
    setSelected((prev) => ({ ...prev, [kind]: key }));
    if (reports[key] || !payload) return;
    try {
      const response = await fetch(`/data/ai-${kind}/${key}.json`, { cache: 'no-store' });
      if (response.ok) {
        const data: AiPeriodReport = await response.json();
        setReports((prev) => ({ ...prev, [key]: data }));
      }
    } catch {
      /* 归档读取失败时保持当前内容 */
    }
  };

  const jumpToSection = (sectionIndex: number) => {
    const target = pages.findIndex((item) => item.sectionIndex === sectionIndex);
    if (target >= 0) setPageIndex(target);
  };

  const wrapperClass = embedded
    ? 'space-y-5'
    : 'max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-10 space-y-6';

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
            {payload?.updatedAt && (
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                更新于 {formatTime(payload.updatedAt)}
              </span>
            )}
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-primary-600 dark:text-primary-400">
            <BookOpen className="w-3.5 h-3.5" /> Periodic Digest
          </div>
          <h1 className="mt-1.5 text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            AI 周报 / 月报
          </h1>
          <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            按周与按月汇总 AI 领域关键进展，分节分页阅读；每类保留最近 12 期归档，点击期次随时回看。
          </p>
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

      {loading && <ListSkeleton rows={3} />}

      {!loading && error && (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-14 text-center">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">内容暂时不可用</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{error}</p>
        </div>
      )}

      {!loading && !error && (
        <>
          {/* Period Switcher */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(Object.keys(KIND_META) as PeriodKind[]).map((item) => {
              const itemMeta = KIND_META[item];
              const itemPayload = payloads[item];
              const active = item === kind;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setKind(item)}
                  className={`group rounded-xl border p-4 text-left transition-colors ${
                    active
                      ? 'border-primary-500 bg-primary-50/40 dark:bg-primary-950/20 dark:border-primary-500/80 ring-1 ring-primary-500/20'
                      : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                        active
                          ? 'text-primary-600 dark:text-primary-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      {itemMeta.hint}
                    </span>
                    {active ? (
                      <span className="rounded-md bg-primary-500 px-2 py-0.5 text-[11px] font-medium text-white">
                        当前
                      </span>
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 transition-transform group-hover:translate-x-0.5" />
                    )}
                  </div>
                  <div className="mt-2 flex items-end justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-lg font-bold text-slate-900 dark:text-white">
                        {itemMeta.title}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        {itemPayload
                          ? `${itemPayload.latest.key} · ${formatRange(itemPayload.latest)}`
                          : '暂无数据'}
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-xs tabular-nums">
                      <div className="font-semibold text-slate-700 dark:text-slate-200">
                        {itemPayload ? `${itemPayload.issues.length} 期` : '—'}
                      </div>
                      <div className="text-[11px] text-slate-400 dark:text-slate-500">可回看</div>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {report && (
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-5 items-start">
              {/* Issue Rail */}
              <aside className="order-2 lg:order-1 lg:col-span-1">
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
                  <div className="flex items-center justify-between px-2 pb-2.5 mb-1 border-b border-slate-100 dark:border-slate-800">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      最近 {issues.length} 期
                    </span>
                    <span className="text-[11px] font-medium text-primary-600 dark:text-primary-400">
                      {meta.label}
                    </span>
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1 lg:block lg:max-h-[540px] lg:space-y-1 lg:overflow-y-auto lg:pb-0">
                    {issues.map((issue) => {
                      const active = issue.key === activeKey;
                      return (
                        <button
                          key={issue.key}
                          type="button"
                          onClick={() => selectIssue(issue.key)}
                          className={`w-40 shrink-0 rounded-lg px-3 py-2 text-left transition-colors lg:w-full tabular-nums ${
                            active
                              ? 'bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300 font-semibold'
                              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                          }`}
                        >
                          <div className="text-sm font-medium">{issue.key}</div>
                          <div className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                            {issue.periodStart && issue.periodEnd
                              ? `${issue.periodStart} ~ ${issue.periodEnd}`
                              : '—'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </aside>

              {/* Main Report Article */}
              <article className="order-1 lg:order-2 lg:col-span-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 md:p-7">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  <span className="rounded-md border border-primary-200/80 dark:border-primary-500/30 bg-primary-50 dark:bg-primary-500/10 px-2 py-0.5 font-semibold text-primary-700 dark:text-primary-300">
                    {report.key}
                  </span>
                  {formatRange(report) && <span>{formatRange(report)}</span>}
                  {report.generatedAt && (
                    <span className="hidden sm:inline">· 生成于 {formatTime(report.generatedAt)}</span>
                  )}
                  {report.links?.aihot && (
                    <a
                      href={report.links.aihot}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="ml-auto inline-flex items-center gap-1 font-medium text-primary-600 hover:underline dark:text-primary-400"
                    >
                      在 AIHOT 查看 <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>

                {report.headline && (
                  <h2 className="mt-3 text-xl md:text-2xl font-bold tracking-tight text-slate-900 dark:text-white leading-snug">
                    {report.headline}
                  </h2>
                )}
                {report.overview && (
                  <p className="mt-3 text-sm md:text-[15px] text-slate-600 dark:text-slate-300 leading-7 whitespace-pre-line">
                    {report.overview}
                  </p>
                )}

                {/* Toolbar: keyword instant search + category highlight + Markdown copy/download */}
                <div className="mt-5 flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-100 dark:border-slate-800 pt-4">
                  <div className="relative flex-1 min-w-[210px] max-w-md">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      data-testid="weekly-search-input"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={`瞬时检索本期${meta.label}标题、摘要或来源…`}
                      aria-label={`检索本期${meta.label}`}
                      className="w-full rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 pl-8 pr-8 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        data-testid="weekly-search-clear"
                        aria-label="清空检索关键词"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid="weekly-copy-md-btn"
                      onClick={() => void handleCopyMarkdown()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                    >
                      {copiedMd ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedMd ? '已复制 .md' : `复制${meta.label}精粹 (.md)`}
                    </button>
                    <button
                      type="button"
                      data-testid="weekly-download-md-btn"
                      onClick={handleDownloadMarkdown}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-primary-500 dark:hover:bg-primary-400 px-3 py-1.5 text-xs font-semibold text-white dark:text-slate-950 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      下载 .md
                    </button>
                  </div>
                </div>

                {/* Highlighted Category Filter Pills */}
                {categoryOptions.length > 0 && (
                  <div
                    data-testid="weekly-category-filters"
                    className="mt-3 flex flex-wrap items-center gap-1.5"
                  >
                    <button
                      type="button"
                      data-category-filter="all"
                      onClick={() => setActiveCategory('all')}
                      className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors tabular-nums ${
                        activeCategory === 'all'
                          ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/20 dark:text-primary-200'
                          : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      全部分类 · {totalItemCount}
                    </button>
                    {categoryOptions.map((cat) => {
                      const active = activeCategory === cat.label;
                      return (
                        <button
                          key={cat.label}
                          type="button"
                          data-category-filter={cat.label}
                          onClick={() => setActiveCategory(active ? 'all' : cat.label)}
                          className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors tabular-nums ${
                            active
                              ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/20 dark:text-primary-200 ring-1 ring-primary-500/25'
                              : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          {cat.label} · {cat.count}
                        </button>
                      );
                    })}
                    {hasActiveFilter && (
                      <span
                        data-testid="weekly-filter-stats"
                        className="ml-auto text-[11px] text-slate-500 dark:text-slate-400 tabular-nums"
                      >
                        命中 {matchedItemCount} 条 / {filteredSections.length} 分节
                      </span>
                    )}
                  </div>
                )}

                {pages.length > 0 && page ? (
                  <>
                    {/* Section Pills */}
                    <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-100 dark:border-slate-800 pt-4">
                      {sections.map((item, index) => {
                        const isActiveSection = index === page.sectionIndex;
                        return (
                          <button
                            key={`${item.label}-${index}`}
                            type="button"
                            onClick={() => jumpToSection(index)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors tabular-nums ${
                              isActiveSection
                                ? 'border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900'
                                : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            <span className="mr-1 opacity-60">{String(index + 1).padStart(2, '0')}</span>
                            {item.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Section Header & Items */}
                    <div className="mt-5">
                      <div className="flex items-start gap-3">
                        <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                          {String(page.sectionIndex + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0 flex-1">
                          <h3 className="text-lg font-bold text-slate-900 dark:text-white leading-snug">
                            {page.label}
                          </h3>
                          {page.summary && (
                            <p className="mt-1 text-sm leading-relaxed text-slate-500 dark:text-slate-400">
                              {renderHighlightedText(page.summary, searchQuery)}
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 rounded-md border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                          {page.parts > 1 ? `${page.part}/${page.parts} 页` : `${page.items.length} 条`}
                        </span>
                      </div>

                      <ul className="mt-4 space-y-2.5 m-0 p-0 list-none">
                        {page.items.map((item, itemIndex) => (
                          <li
                            key={`${item.title}-${itemIndex}`}
                            data-testid="weekly-report-item"
                            className="m-0 rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 p-3.5 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-white dark:hover:bg-slate-800/60 transition-colors"
                          >
                            <div className="flex items-start gap-2.5">
                              <Layers className="mt-0.5 h-4 w-4 shrink-0 text-primary-500" />
                              <div className="min-w-0 flex-1">
                                <a
                                  href={item.sourceUrl || item.aihotUrl || '#'}
                                  target="_blank"
                                  rel="noreferrer noopener"
                                  className="text-sm sm:text-[15px] font-semibold text-slate-900 hover:text-primary-600 dark:text-white dark:hover:text-primary-400 leading-snug"
                                >
                                  {renderHighlightedText(item.title || '', searchQuery)}
                                </a>
                                {item.summary && (
                                  <p className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                                    {renderHighlightedText(item.summary, searchQuery)}
                                  </p>
                                )}
                                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                                  {item.sourceName && (
                                    <span className="max-w-[20rem] truncate">
                                      {renderHighlightedText(item.sourceName, searchQuery)}
                                    </span>
                                  )}
                                  {item.publishedAt && <span>{formatTime(item.publishedAt)}</span>}
                                  {item.aihotUrl && item.aihotUrl !== item.sourceUrl && (
                                    <a
                                      href={item.aihotUrl}
                                      target="_blank"
                                      rel="noreferrer noopener"
                                      className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400"
                                    >
                                      AIHOT <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Pagination */}
                    <div className="mt-6 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-4">
                      <button
                        type="button"
                        disabled={safeIndex === 0}
                        onClick={() => setPageIndex(Math.max(0, safeIndex - 1))}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 transition-colors"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" /> 上一页
                      </button>
                      <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        第 {safeIndex + 1} / {pages.length} 页
                      </span>
                      <button
                        type="button"
                        disabled={safeIndex >= pages.length - 1}
                        onClick={() => setPageIndex(Math.min(pages.length - 1, safeIndex + 1))}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40 transition-colors"
                      >
                        下一页 <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </>
                ) : hasActiveFilter ? (
                  <div
                    data-testid="weekly-empty-filter"
                    className="mt-6 rounded-xl border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30 py-10 px-4 text-center space-y-2.5"
                  >
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                      未找到符合当前筛选条件的条目
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      请尝试更换关键词或切回全部分类。
                    </p>
                    <button
                      type="button"
                      data-testid="weekly-reset-filter-btn"
                      onClick={() => {
                        setSearchQuery('');
                        setActiveCategory('all');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-primary-500 px-3.5 py-1.5 text-xs font-medium text-white dark:text-slate-950"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      重置筛选条件
                    </button>
                  </div>
                ) : (
                  <p className="mt-8 text-sm text-slate-500 dark:text-slate-400">{meta.empty}</p>
                )}

                <p className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                  Data source:{' '}
                  <a
                    className="text-primary-600 hover:underline dark:text-primary-400"
                    href="https://aihot.news/weekly"
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    AIHOT
                  </a>
                  {payload?.updatedAt && <span className="ml-2">· 更新于 {formatTime(payload.updatedAt)}</span>}
                </p>
              </article>
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default AiWeekly;
