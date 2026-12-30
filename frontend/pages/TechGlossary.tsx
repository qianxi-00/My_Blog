import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Check,
  Compass,
  Download,
  FlaskConical,
  GitBranch,
  Image as ImageIcon,
  Link2,
  MessageSquare,
  RotateCcw,
  Search,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import {
  GLOSSARY_CLUSTERS,
  GLOSSARY_CLUSTER_MAP,
  GLOSSARY_TERMS,
  GlossaryClusterId,
  GlossaryDifficulty,
  GlossaryTerm,
  buildGlossaryCheatsheetMarkdown,
  buildGlossarySharePosterPayload,
  getGlossaryCheatsheetFilename,
  getGlossaryLetters,
  getGlossaryLineage,
  getGlossaryTermById,
  searchGlossaryTerms,
} from '../utils/glossaryCatalog';
import { copyToClipboard } from '../utils/helpers';
import { useToast } from '../components/Toast';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_TABS, useMotion } from '../components/motion';

const DEFAULT_SITE_TITLE = '千禧的个人博客 — AI 与大模型实战笔记';

const CLUSTER_TO_DECK_FILTER: Record<GlossaryClusterId | 'all', string> = {
  all: 'all',
  optimizers: 'foundations',
  'rl-post-training': 'rl-combo',
  'attention-inference': 'llm-arch-inference',
  'retrieval-agents': 'agent-engineering',
  'embodied-world-models': 'embodied-zero-to-vla',
  'systems-infra': 'all',
};

const DIFFICULTY_META: Record<GlossaryDifficulty, { label: string; cls: string }> = {
  foundation: {
    label: '基石',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  engineering: {
    label: '工程',
    cls: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
  },
  frontier: {
    label: '前沿',
    cls: 'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/10 dark:text-violet-300 dark:border-violet-500/25',
  },
};

type KatexRenderFn = (
  tex: string,
  options?: {
    throwOnError?: boolean;
    displayMode?: boolean;
    strict?: 'ignore' | 'warn' | 'error' | boolean;
  },
) => string;

interface GlossaryCardProps {
  term: GlossaryTerm;
  isFocused: boolean;
  copiedId: string | null;
  katexRender: KatexRenderFn | null;
  onSelectRelated: (termId: string) => void;
  onCopyPermalink: (term: GlossaryTerm) => void;
  onOpenPoster: (term: GlossaryTerm) => void;
  onAskPoro: (term: GlossaryTerm) => void;
}

const GlossaryCard: React.FC<GlossaryCardProps> = React.memo(
  ({
    term,
    isFocused,
    copiedId,
    katexRender,
    onSelectRelated,
    onCopyPermalink,
    onOpenPoster,
    onAskPoro,
  }) => {
    const clusterMeta = GLOSSARY_CLUSTER_MAP[term.cluster];
    const diffMeta = DIFFICULTY_META[term.difficulty];

    const renderedFormulaHtml = useMemo(() => {
      if (!katexRender || !term.formulaLatex) return null;
      try {
        return katexRender(term.formulaLatex, {
          throwOnError: false,
          displayMode: false,
          strict: 'ignore',
        });
      } catch {
        return null;
      }
    }, [katexRender, term.formulaLatex]);

    const visibleAliases = useMemo(
      () =>
        term.aliases
          .filter((a) => a.toLowerCase() !== term.term.toLowerCase() && a !== term.zhName)
          .slice(0, 3),
      [term.aliases, term.term, term.zhName],
    );

    const lineage = useMemo(() => getGlossaryLineage(term), [term]);

    return (
      <SpotlightCard
        as="article"
        id={`glossary-term-${term.id}`}
        data-term-id={term.id}
        className={`group rounded-2xl border bg-white dark:bg-slate-900/90 p-5 sm:p-6 flex flex-col justify-between gap-4 min-w-0 transition-all duration-200 ${
          isFocused
            ? 'border-primary-500 ring-2 ring-primary-500/25 shadow-lg shadow-primary-500/10'
            : 'border-slate-200/85 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
        }`}
      >
        <div className="space-y-3.5 min-w-0">
          {/* 顶部标签与标题 */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 mb-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${clusterMeta.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${clusterMeta.dotClass}`} />
                  {clusterMeta.shortLabel}
                </span>
                <span
                  className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${diffMeta.cls}`}
                >
                  {diffMeta.label}
                </span>
                <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-slate-500 dark:text-slate-400">
                  {term.letter}
                </span>
              </div>
              <h2 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 dark:text-white break-words leading-snug">
                {term.term}
                <span className="ml-2 text-xs sm:text-sm font-medium text-slate-500 dark:text-slate-400">
                  {term.zhName}
                </span>
              </h2>
              {visibleAliases.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {visibleAliases.map((alias) => (
                    <span
                      key={alias}
                      className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-50 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400 border border-slate-200/70 dark:border-slate-700/70"
                    >
                      {alias}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onCopyPermalink(term)}
              title="复制词条直达链接"
              aria-label={`复制 ${term.term} 直达链接`}
              className="shrink-0 inline-flex items-center justify-center w-8 h-8 rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/60 text-slate-500 dark:text-slate-400 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
            >
              {copiedId === term.id ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Link2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          {/* 一句话物理直觉 */}
          <div className="rounded-xl bg-slate-50/90 dark:bg-slate-950/60 border border-slate-200/75 dark:border-slate-800/90 px-3.5 py-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-primary-600 dark:text-primary-400 mb-1">
              物理直觉
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed break-words">
              {term.intuition}
            </p>
          </div>

          {/* 核心公式 / 复杂度阶 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/40 px-3.5 py-2.5 space-y-2 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                核心公式 / 协议
              </span>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 break-words">
                {term.complexity}
              </span>
            </div>
            <div className="overflow-x-auto max-w-full py-0.5 text-xs sm:text-[13px] text-slate-800 dark:text-slate-100">
              {renderedFormulaHtml ? (
                <div
                  className="katex-glossary-formula leading-relaxed"
                  dangerouslySetInnerHTML={{ __html: renderedFormulaHtml }}
                />
              ) : (
                <code className="font-mono text-xs sm:text-[13px] text-slate-800 dark:text-slate-100 whitespace-pre-wrap break-words">
                  {term.formula}
                </code>
              )}
            </div>
          </div>

          {/* 工程取舍与踩坑边界 */}
          <div className="space-y-2 text-xs leading-relaxed">
            <p className="text-slate-600 dark:text-slate-300 break-words">
              <span className="font-semibold text-slate-800 dark:text-slate-100">工程取舍：</span>
              {term.tradeoffs}
            </p>
            <div className="flex items-start gap-2 rounded-lg border border-amber-200/80 dark:border-amber-500/25 bg-amber-50/75 dark:bg-amber-500/10 px-3 py-2 text-amber-900 dark:text-amber-200">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
              <p className="min-w-0 break-words">
                <span className="font-semibold">踩坑红线：</span>
                {term.pitfall}
              </p>
            </div>
          </div>

          {/* 概念演化血缘链：前置基石 ➔ 当前概念 ➔ 进阶变体 */}
          <div
            data-testid="glossary-lineage-chain"
            className="rounded-xl border border-slate-200/80 dark:border-slate-800/90 bg-slate-50/65 dark:bg-slate-950/45 px-3 py-2.5 space-y-2 min-w-0"
          >
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <GitBranch className="w-3 h-3 text-primary-500 shrink-0" />
              <span>概念血缘链 · 前置基石 ➔ 当前概念 ➔ 进阶变体</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {lineage.prerequisites.length > 0 ? (
                lineage.prerequisites.map((pre) => (
                  <button
                    key={`pre-${pre.id}`}
                    type="button"
                    data-lineage-role="prerequisite"
                    data-lineage-target={pre.id}
                    onClick={() => onSelectRelated(pre.id)}
                    title={`前置基石：${pre.term}（${pre.zhName}）`}
                    className="rounded-md bg-emerald-50/90 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 border border-emerald-200/80 dark:border-emerald-500/30 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 transition-colors"
                  >
                    {pre.term}
                  </button>
                ))
              ) : (
                <span className="rounded-md bg-slate-100/80 dark:bg-slate-800/70 border border-dashed border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                  基石起点
                </span>
              )}

              <span aria-hidden="true" className="text-xs font-bold text-slate-400 dark:text-slate-500">
                ➔
              </span>

              <span
                data-lineage-role="current"
                className="rounded-md bg-primary-600/10 dark:bg-primary-500/20 border border-primary-300/90 dark:border-primary-500/45 px-2 py-0.5 text-[11px] font-semibold text-primary-700 dark:text-primary-200"
              >
                {term.term}
              </span>

              <span aria-hidden="true" className="text-xs font-bold text-slate-400 dark:text-slate-500">
                ➔
              </span>

              {lineage.evolvesTo.length > 0 ? (
                lineage.evolvesTo.map((next) => (
                  <button
                    key={`next-${next.id}`}
                    type="button"
                    data-lineage-role="variant"
                    data-lineage-target={next.id}
                    onClick={() => onSelectRelated(next.id)}
                    title={`进阶变体：${next.term}（${next.zhName}）`}
                    className="rounded-md bg-violet-50/90 dark:bg-violet-500/10 hover:bg-violet-100 dark:hover:bg-violet-500/20 border border-violet-200/80 dark:border-violet-500/30 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:text-violet-300 transition-colors"
                  >
                    {next.term}
                  </button>
                ))
              ) : (
                <span className="rounded-md bg-slate-100/80 dark:bg-slate-800/70 border border-dashed border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                  前沿终点
                </span>
              )}
            </div>

            {lineage.siblings.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/80">
                <span className="text-[10px] text-slate-400 dark:text-slate-500">横向关联：</span>
                {lineage.siblings.map((sib) => (
                  <button
                    key={`sib-${sib.id}`}
                    type="button"
                    onClick={() => onSelectRelated(sib.id)}
                    className="rounded-md bg-white/80 dark:bg-slate-800/80 hover:bg-primary-50 dark:hover:bg-primary-500/15 border border-slate-200/75 dark:border-slate-700/75 hover:border-primary-300 dark:hover:border-primary-500/40 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                  >
                    {sib.term}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* 底部操作联动条 */}
        <div className="pt-3 border-t border-slate-100 dark:border-slate-800/90 flex flex-wrap items-center gap-2">
          {term.labLink && (
            <Link
              to={term.labLink.to}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200/80 dark:border-indigo-500/30 px-2.5 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25 transition-colors no-underline hover:no-underline"
            >
              <FlaskConical className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[14rem]">{term.labLink.label}</span>
            </Link>
          )}
          {term.articleLink && (
            <Link
              to={term.articleLink.to}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[13rem]">{term.articleLink.label}</span>
              <ArrowUpRight className="w-3 h-3 opacity-60 shrink-0" />
            </Link>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="glossary-poster-btn"
              onClick={() => onOpenPoster(term)}
              aria-label={`生成 ${term.term} 词条分享海报`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-300 text-slate-700 dark:text-slate-200 px-2.5 py-1.5 text-xs font-medium transition-colors"
            >
              <ImageIcon className="w-3.5 h-3.5 shrink-0" />
              <span>🖼️ 词条分享海报</span>
            </button>
            <button
              type="button"
              onClick={() => onAskPoro(term)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-primary-600 hover:bg-slate-800 dark:hover:bg-primary-500 text-white px-2.5 py-1.5 text-xs font-medium transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              <span>深入追问</span>
            </button>
          </div>
        </div>
      </SpotlightCard>
    );
  },
);

GlossaryCard.displayName = 'GlossaryCard';

const TechGlossary: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const initialCluster = (searchParams.get('cluster') as GlossaryClusterId | null) || 'all';
  const validInitialCluster: GlossaryClusterId | 'all' =
    initialCluster !== 'all' && initialCluster in GLOSSARY_CLUSTER_MAP ? initialCluster : 'all';

  const [query, setQuery] = useState<string>(() => searchParams.get('q') || '');
  const [activeCluster, setActiveCluster] = useState<GlossaryClusterId | 'all'>(validInitialCluster);
  const [activeLetter, setActiveLetter] = useState<string | 'all'>('all');
  const [focusedTermId, setFocusedTermId] = useState<string | null>(
    () => searchParams.get('term') || null,
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [katexRender, setKatexRender] = useState<KatexRenderFn | null>(null);

  // 动态 SEO 标题（卸载时恢复）
  useEffect(() => {
    const prevTitle = document.title;
    const focused = focusedTermId ? getGlossaryTermById(focusedTermId) : undefined;
    document.title = focused
      ? `${focused.term} · AI 概念词典 · DevLog`
      : 'AI 与系统工程概念词典 · DevLog';
    return () => {
      document.title = prevTitle || DEFAULT_SITE_TITLE;
    };
  }, [focusedTermId]);

  // 按需加载 KaTeX 仅在 /glossary 路由内精排公式
  useEffect(() => {
    let alive = true;
    Promise.all([import('katex'), import('katex/dist/katex.min.css')])
      .then(([katexMod]) => {
        if (!alive) return;
        const renderer = katexMod.default?.renderToString || katexMod.renderToString;
        if (typeof renderer === 'function') {
          setKatexRender(() => renderer);
        }
      })
      .catch(() => {
        // 降级展示纯 Unicode 工程公式，零影响
      });
    return () => {
      alive = false;
    };
  }, []);

  // 响应外部带 ?term=... 跳转定位
  useEffect(() => {
    const termParam = searchParams.get('term');
    if (!termParam) return;
    const matched = getGlossaryTermById(termParam);
    if (!matched) return;
    setFocusedTermId(matched.id);
    setActiveCluster('all');
    setActiveLetter('all');
    setQuery('');
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`glossary-term-${matched.id}`);
      el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [searchParams]);

  // `/` 快捷键聚焦搜索框，`Escape` 清空聚焦
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (ev.key === '/' && !inInput && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        ev.preventDefault();
        searchInputRef.current?.focus();
      } else if (ev.key === 'Escape' && document.activeElement === searchInputRef.current) {
        if (query) {
          setQuery('');
        } else {
          searchInputRef.current?.blur();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [query]);

  const availableLetters = useMemo(() => getGlossaryLetters(), []);

  const clusterCounts = useMemo(() => {
    const counts: Record<string, number> = { all: GLOSSARY_TERMS.length };
    for (const c of GLOSSARY_CLUSTERS) counts[c.id] = 0;
    for (const item of GLOSSARY_TERMS) {
      counts[item.cluster] = (counts[item.cluster] || 0) + 1;
    }
    return counts;
  }, []);

  const filteredTerms = useMemo(
    () =>
      searchGlossaryTerms({
        query,
        cluster: activeCluster,
        letter: activeLetter,
      }),
    [query, activeCluster, activeLetter],
  );

  const handleSelectRelated = useCallback(
    (termId: string) => {
      setActiveCluster('all');
      setActiveLetter('all');
      setQuery('');
      setFocusedTermId(termId);
      const next = new URLSearchParams(searchParams);
      next.set('term', termId);
      setSearchParams(next, { replace: true });
      window.setTimeout(() => {
        document
          .getElementById(`glossary-term-${termId}`)
          ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      }, 60);
    },
    [searchParams, setSearchParams],
  );

  const handleCopyPermalink = useCallback(
    async (term: GlossaryTerm) => {
      const url = `${window.location.origin}/glossary?term=${encodeURIComponent(term.id)}`;
      const ok = await copyToClipboard(url);
      if (ok) {
        setCopiedId(term.id);
        showToast(`已复制「${term.term}」词条链接`, 'success');
        window.setTimeout(() => setCopiedId((prev) => (prev === term.id ? null : prev)), 1800);
      }
    },
    [showToast],
  );

  const handleOpenPoster = useCallback((term: GlossaryTerm) => {
    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://blog.qianxi7988.me';
    window.dispatchEvent(
      new CustomEvent('devlog:open-share-poster', {
        detail: buildGlossarySharePosterPayload(term, origin),
      }),
    );
  }, []);

  const handleExportCheatsheet = useCallback(() => {
    const termsToExport = filteredTerms.length > 0 ? filteredTerms : searchGlossaryTerms({ cluster: activeCluster });
    const markdown = buildGlossaryCheatsheetMarkdown({
      cluster: activeCluster,
      terms: termsToExport,
      query,
      letter: activeLetter,
    });
    const filename = getGlossaryCheatsheetFilename(activeCluster);
    const blob = new Blob([`\uFEFF${markdown}`], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    const scopeName =
      activeCluster === 'all' ? '全站 6 大集群' : GLOSSARY_CLUSTER_MAP[activeCluster].shortLabel;
    showToast(`已导出「${scopeName}」速查手册（${termsToExport.length} 词条 · ${filename}）`, 'success');
  }, [activeCluster, activeLetter, filteredTerms, query, showToast]);

  const handleAskPoro = useCallback((term: GlossaryTerm) => {
    window.dispatchEvent(
      new CustomEvent('poro-ask', {
        detail: { question: term.poroQuestion },
      }),
    );
  }, []);

  const handleResetFilters = useCallback(() => {
    setQuery('');
    setActiveCluster('all');
    setActiveLetter('all');
    setFocusedTermId(null);
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  const hasActiveFilter = query.trim().length > 0 || activeCluster !== 'all' || activeLetter !== 'all';

  const quizDeckHref = useMemo(() => {
    const mappedFilter = CLUSTER_TO_DECK_FILTER[activeCluster] || 'all';
    return mappedFilter === 'all'
      ? '/deck?mode=quiz'
      : `/deck?mode=quiz&filter=${encodeURIComponent(mappedFilter)}`;
  }, [activeCluster]);

  return (
    <div className="min-h-screen overflow-x-clip pb-24">
      <div className="max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 pt-6 sm:pt-8 space-y-6">
        {/* 头部 Hero */}
        <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white dark:bg-slate-900/85 p-5 sm:p-7">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
            <div className="space-y-2.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary-200/80 dark:border-primary-500/30 bg-primary-50 dark:bg-primary-500/10 px-2.5 py-0.5 text-xs font-semibold text-primary-700 dark:text-primary-300">
                  <Sparkles className="w-3.5 h-3.5" />
                  2026 硬核工程词典 · <RollingNumber value={GLOSSARY_TERMS.length} /> 词条 · <RollingNumber value={GLOSSARY_CLUSTERS.length} /> 大集群
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  零网络延迟 · 物理直觉 + 公式 + 踩坑红线
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                AI 与系统工程概念词典
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-3xl leading-relaxed">
                把论文公式、推理系统瓶颈与生产踩坑浓缩成可秒查的工程卡片：覆盖优化器动力学、后训练 RL、高效推理、零向量检索、具身世界模型与高并发基建，直连交互实验室与小魄罗深度追问。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="glossary-export-md-btn"
                onClick={handleExportCheatsheet}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200/90 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/15 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/25 text-emerald-800 dark:text-emerald-200 px-3.5 py-2 text-xs font-semibold transition-colors"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>⬇ 导出当前集群《2026 核心概念与公式速查手册 (.md)》</span>
              </button>
              <Link
                to={quizDeckHref}
                data-testid="glossary-quiz-link"
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white px-3.5 py-2 text-xs font-semibold shadow-sm transition-colors no-underline hover:no-underline"
              >
                <Target className="w-3.5 h-3.5" />
                🎯 随机抽考本领域核心概念
              </Link>
              <Link
                to="/lab"
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-primary-600 hover:bg-slate-800 dark:hover:bg-primary-500 text-white px-3.5 py-2 text-xs font-semibold transition-colors no-underline hover:no-underline"
              >
                <FlaskConical className="w-3.5 h-3.5" />
                算法交互实验室
              </Link>
              <Link
                to="/constellation"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 px-3.5 py-2 text-xs font-semibold transition-colors no-underline hover:no-underline"
              >
                <Compass className="w-3.5 h-3.5" />
                知识星图
              </Link>
            </div>
          </div>
        </section>

        {/* 搜索 + 集群筛选 + A-Z 字母索引 */}
        <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/90 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setFocusedTermId(null);
                }}
                placeholder="毫秒级检索词条、别名、公式或踩坑关键词（如 Muon / GRPO / MLA / WAL）..."
                aria-label="检索 AI 与系统工程概念"
                className="w-full rounded-xl border border-slate-200/90 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 pl-10 pr-16 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500 transition-colors"
              />
              <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="清空搜索"
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <kbd className="hidden sm:inline-flex items-center rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-400">
                  /
                </kbd>
              </div>
            </div>

            <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0 text-xs">
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                命中 <strong className="text-slate-900 dark:text-white"><RollingNumber value={filteredTerms.length} /></strong> / <RollingNumber value={GLOSSARY_TERMS.length} />
              </span>
              {hasActiveFilter && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                  重置
                </button>
              )}
            </div>
          </div>

          {/* 6 大集群筛选胶囊 */}
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="概念领域集群">
            <button
              type="button"
              role="tab"
              aria-selected={activeCluster === 'all'}
              onClick={() => setActiveCluster('all')}
              className={`relative inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                activeCluster === 'all'
                  ? 'text-white border-slate-900 dark:border-primary-500'
                  : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700 hover:border-primary-300 dark:hover:border-primary-500/40'
              }`}
            >
              {activeCluster === 'all' && <m.span layoutId={allowSpringLayout ? 'glossary-cat-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-[7px] bg-slate-900 dark:bg-primary-600" />}
              <span className="relative z-10">全部集群</span>
              <span className="relative z-10 font-mono text-[10px] opacity-80">{clusterCounts.all}</span>
            </button>
            {GLOSSARY_CLUSTERS.map((cluster) => {
              const selected = activeCluster === cluster.id;
              return (
                <button
                  key={cluster.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveCluster(selected ? 'all' : cluster.id)}
                  className={`relative inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    selected
                      ? 'text-white border-slate-900 dark:border-primary-500'
                      : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700 hover:border-primary-300 dark:hover:border-primary-500/40'
                  }`}
                >
                  {selected && <m.span layoutId={allowSpringLayout ? 'glossary-cat-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-[7px] bg-slate-900 dark:bg-primary-600" />}
                  <span className={`relative z-10 w-1.5 h-1.5 rounded-full ${selected ? 'bg-white' : cluster.dotClass}`} />
                  <span className="relative z-10">{cluster.shortLabel}</span>
                  <span className="relative z-10 font-mono text-[10px] opacity-75">{clusterCounts[cluster.id]}</span>
                </button>
              );
            })}
          </div>

          {/* A-Z 首字母快速索引条 */}
          <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-slate-100 dark:border-slate-800/90">
            <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500 mr-1.5">
              首字母：
            </span>
            <button
              type="button"
              onClick={() => setActiveLetter('all')}
              className={`px-2 py-1 rounded-md text-xs font-mono font-semibold transition-colors ${
                activeLetter === 'all'
                  ? 'bg-primary-600 text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              ALL
            </button>
            {availableLetters.map((letter) => {
              const selected = activeLetter === letter;
              return (
                <button
                  key={letter}
                  type="button"
                  onClick={() => setActiveLetter(selected ? 'all' : letter)}
                  className={`w-7 h-7 inline-flex items-center justify-center rounded-md text-xs font-mono font-semibold transition-colors ${
                    selected
                      ? 'bg-primary-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {letter}
                </button>
              );
            })}
          </div>
        </section>

        {/* 词条网格 */}
        {filteredTerms.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300/80 dark:border-slate-700 bg-white/70 dark:bg-slate-900/50 py-14 px-6 text-center space-y-3">
            <div className="text-base font-semibold text-slate-800 dark:text-slate-200">
              未找到匹配「{query || activeLetter}」的概念词条
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              可以尝试切换领域集群、清空首字母限制，或直接点击下方按钮向小魄罗提问。
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                清空筛选
              </button>
              {query.trim() && (
                <button
                  type="button"
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent('poro-ask', {
                        detail: { question: `请从物理直觉、核心公式和工程踩坑边界三个角度解释：${query.trim()}` },
                      }),
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-primary-600 text-white px-3.5 py-1.5 text-xs font-medium"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  让小魄罗解释「{query.trim()}」
                </button>
              )}
            </div>
          </div>
        ) : (
          <section
            aria-label="核心概念词条列表"
            className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5"
          >
            {filteredTerms.map((term) => (
              <GlossaryCard
                key={term.id}
                term={term}
                isFocused={focusedTermId === term.id}
                copiedId={copiedId}
                katexRender={katexRender}
                onSelectRelated={handleSelectRelated}
                onCopyPermalink={handleCopyPermalink}
                onOpenPoster={handleOpenPoster}
                onAskPoro={handleAskPoro}
              />
            ))}
          </section>
        )}
      </div>
    </div>
  );
};

export default TechGlossary;
