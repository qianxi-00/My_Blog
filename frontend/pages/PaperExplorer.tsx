import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import {
  ArrowUpDown,
  Award,
  BookmarkCheck,
  BookmarkPlus,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileText,
  Flame,
  GitBranch,
  Layers,
  Microscope,
  Pin,
  Quote,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Swords,
  Table2,
  Tag as TagIcon,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import api from '../api/config';
import { useToast } from '../components/Toast';
import { CitationSourceLink, openCitationModal } from '../utils/citations';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';
import { usePageMeta } from '../utils/pageMeta';
import {
  PAPER_BASKET_COMPARE_LIMIT,
  PAPER_BASKET_MAX_ITEMS,
  PaperBasketItem,
  buildBasketComparePath,
  clearPaperBasket,
  dispatchBasketPoroAsk,
  downloadBasketBibtex,
  exportBasketBibtex,
  exportBasketRelatedWorkMarkdown,
  loadPaperBasket,
  removeFromPaperBasket,
  savePaperBasket,
  togglePaperBasketItem,
} from '../utils/paperBasket';
import {
  buildPapersLatexTable,
  downloadPapersRis,
  pinPapersToWorkspaceMemo,
} from '../utils/academicExport';
import {
  EASE_EDITORIAL,
  RollingNumber,
  SPRING_BOUNCE,
  useMotion,
} from '../components/motion';
import { DragHandleButton, SortableList } from '../components/motion/SortablePrimitives';

// ============================================================================
// 类型定义（与 GET /api/v1/papers/explorer 响应契约 1:1 对齐）
// ============================================================================

export type PaperSortMode = 'score' | 'latest' | 'heat';

export interface PaperCategoryStat {
  name: string;
  count: number;
  with_code_count: number;
  with_arxiv_count: number;
}

export interface PaperTagStat {
  name: string;
  count: number;
}

export interface PaperExplorerStats {
  total_published: number;
  with_code_count: number;
  with_arxiv_count: number;
  with_hf_count: number;
  hall_of_fame_count: number;
  high_score_88_count: number;
  high_score_85_count: number;
  total_sources_count: number;
  categories: PaperCategoryStat[];
  top_tags: PaperTagStat[];
}

export interface PaperExplorerItem {
  id: number;
  title: string;
  slug: string;
  url: string;
  original_title?: string | null;
  summary: string;
  core_takeaway: string;
  key_points?: string[];
  arxiv_id?: string | null;
  arxiv_url?: string | null;
  arxiv_pdf_url?: string | null;
  github_url?: string | null;
  github_repo?: string | null;
  hf_url?: string | null;
  hf_repo?: string | null;
  has_code: boolean;
  has_arxiv: boolean;
  has_hf: boolean;
  review_score?: number | null;
  heat_score: number;
  category: string;
  primary_category?: string | null;
  topic_tag?: string | null;
  tags: string[];
  series_key?: string | null;
  series_title?: string | null;
  lesson_order?: number | null;
  source_count: number;
  sources?: CitationSourceLink[];
  topic_date?: string | null;
  published_at?: string | null;
}

export interface PaperExplorerResponse {
  stats: PaperExplorerStats;
  items: PaperExplorerItem[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
  generated_at?: string;
}

export interface PaperTrendPoint {
  month: string;
  label: string;
  total: number;
  with_code_count: number;
  with_arxiv_count: number;
  with_hf_count: number;
  hall_of_fame_count: number;
  code_ratio: number;
  hall_of_fame_ratio: number;
  avg_score: number | null;
}

export interface PaperTrendSummary {
  window_months: number;
  window_total: number;
  window_with_code: number;
  window_with_arxiv: number;
  window_hall_of_fame: number;
  overall_code_ratio: number;
  overall_hall_of_fame_ratio: number;
  peak_month: string | null;
  peak_count: number;
  latest_month: string;
  latest_count: number;
  latest_code_ratio: number;
  code_ratio_delta_pct: number;
}

export interface PaperOpenSourceTag {
  name: string;
  with_code_count: number;
  total_count: number;
  code_ratio: number;
}

export interface PaperTrendsResponse {
  months: number;
  category: string | null;
  series: PaperTrendPoint[];
  summary: PaperTrendSummary;
  open_source_tags: PaperOpenSourceTag[];
  generated_at?: string;
}

const STANDARD_CATEGORIES: ReadonlyArray<string> = [
  'AI模型',
  'AI基础设施',
  'AI应用',
  'AI安全',
  'AI产品',
];

const SCORE_TIERS: ReadonlyArray<{ value: number; label: string; shortLabel: string }> = [
  { value: 90, label: '🏆 90+ 殿堂高分', shortLabel: '90+' },
  { value: 88, label: '88+ 精选', shortLabel: '88+' },
  { value: 85, label: '85+ 过审', shortLabel: '85+' },
];

const SORT_OPTIONS: ReadonlyArray<{ value: PaperSortMode; label: string }> = [
  { value: 'score', label: '审稿高分' },
  { value: 'latest', label: '最新发布' },
  { value: 'heat', label: '热度优先' },
];

const CATEGORY_ACCENT: Record<string, string> = {
  AI模型:
    'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25',
  AI基础设施:
    'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
  AI应用:
    'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  AI安全:
    'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
  AI产品:
    'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
};

const EMPTY_STATS: PaperExplorerStats = {
  total_published: 0,
  with_code_count: 0,
  with_arxiv_count: 0,
  with_hf_count: 0,
  hall_of_fame_count: 0,
  high_score_88_count: 0,
  high_score_85_count: 0,
  total_sources_count: 0,
  categories: STANDARD_CATEGORIES.map((name) => ({
    name,
    count: 0,
    with_code_count: 0,
    with_arxiv_count: 0,
  })),
  top_tags: [],
};

const PAGE_SIZE = 18;
const SEARCH_DEBOUNCE_MS = 260;

function parseBoolParam(raw: string | null): boolean {
  if (!raw) return false;
  const low = raw.trim().toLowerCase();
  return low === 'true' || low === '1' || low === 'yes';
}

function parseMinScore(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
}

function parseSortParam(raw: string | null): PaperSortMode {
  if (raw === 'latest' || raw === 'heat' || raw === 'score') return raw;
  return 'score';
}

function parsePageParam(raw: string | null): number {
  const n = Number(raw || '1');
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function formatDateBadge(raw?: string | null): string {
  if (!raw) return '';
  return String(raw).slice(0, 10);
}

function getScoreBadgeClasses(score: number): string {
  if (score >= 90) {
    return 'bg-amber-50 text-amber-800 border-amber-300/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35';
  }
  if (score >= 85) {
    return 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30';
  }
  return 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
}

interface PaperTrendPulseChartProps {
  trends: PaperTrendsResponse | null;
  activeTag: string;
  onSelectOpenSourceTag: (tagName: string) => void;
}

const PaperTrendPulseChart: React.FC<PaperTrendPulseChartProps> = ({
  trends,
  activeTag,
  onSelectOpenSourceTag,
}) => {
  // 所有 Hook 严格置于顶部早返回之前
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const series = useMemo(() => (Array.isArray(trends?.series) ? trends.series : []), [trends]);

  const defaultActiveIdx = useMemo(() => {
    for (let i = series.length - 1; i >= 0; i -= 1) {
      if (series[i].total > 0) return i;
    }
    return series.length > 0 ? series.length - 1 : 0;
  }, [series]);

  const geometry = useMemo(() => {
    const vbW = 640;
    const vbH = 156;
    const padL = 26;
    const padR = 30;
    const padT = 16;
    const padB = 26;
    const plotW = vbW - padL - padR;
    const plotH = vbH - padT - padB;
    const count = Math.max(1, series.length);
    const maxTotal = Math.max(1, ...series.map((pt) => pt.total));
    const slotW = plotW / count;
    const barW = Math.max(10, Math.min(26, slotW * 0.56));

    const points = series.map((pt, idx) => {
      const cx = padL + slotW * idx + slotW / 2;
      const barH = pt.total > 0 ? Math.max(4, (pt.total / maxTotal) * plotH) : 2;
      const codeBarH =
        pt.with_code_count > 0 ? Math.max(3, (pt.with_code_count / maxTotal) * plotH) : 0;
      const ratioY = padT + plotH - (Math.max(0, Math.min(100, pt.code_ratio)) / 100) * plotH;
      const hofY = padT + plotH - (Math.max(0, Math.min(100, pt.hall_of_fame_ratio)) / 100) * plotH;
      return {
        pt,
        idx,
        cx,
        barX: cx - barW / 2,
        barY: padT + plotH - barH,
        barH,
        codeBarY: padT + plotH - codeBarH,
        codeBarH,
        ratioY,
        hofY,
        slotX: padL + slotW * idx,
        slotW,
      };
    });

    const codePolyline = points.map((p) => `${p.cx.toFixed(1)},${p.ratioY.toFixed(1)}`).join(' ');
    const hofPolyline = points.map((p) => `${p.cx.toFixed(1)},${p.hofY.toFixed(1)}`).join(' ');

    return {
      vbW,
      vbH,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      barW,
      maxTotal,
      points,
      codePolyline,
      hofPolyline,
    };
  }, [series]);

  if (!trends || series.length === 0) {
    return null;
  }

  const activeIdx =
    hoveredIdx !== null && hoveredIdx >= 0 && hoveredIdx < series.length
      ? hoveredIdx
      : defaultActiveIdx;
  const activePoint = series[activeIdx];
  const summary = trends.summary;
  const delta = summary?.code_ratio_delta_pct ?? 0;

  return (
    <div
      className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/60 p-3.5 sm:p-4 space-y-3"
      data-paper-trends-card="1"
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-500" />
            <span>近 {trends.months} 个月论文收录与开源率脉搏</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200/80 dark:border-emerald-500/25 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 tabular-nums">
            <span>开源率 {summary.overall_code_ratio.toFixed(1)}%</span>
            {delta !== 0 && (
              <span className={delta > 0 ? 'text-emerald-600 dark:text-emerald-300' : 'text-rose-500'}>
                ({delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)}%)
              </span>
            )}
          </span>
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-500/10 border border-amber-200/80 dark:border-amber-500/25 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 tabular-nums">
            <span>90+ 殿堂占比 {summary.overall_hall_of_fame_ratio.toFixed(1)}%</span>
          </span>
        </div>

        {activePoint && (
          <div
            className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300 tabular-nums"
            data-trend-active-summary="1"
          >
            <span className="font-mono font-semibold text-slate-900 dark:text-white">
              {activePoint.month}
            </span>
            <span>收录 {activePoint.total} 篇</span>
            <span className="text-emerald-600 dark:text-emerald-400">
              开源 {activePoint.with_code_count} ({activePoint.code_ratio.toFixed(0)}%)
            </span>
            <span className="text-amber-600 dark:text-amber-400">
              90+ {activePoint.hall_of_fame_count} 篇
            </span>
          </div>
        )}
      </div>

      <div className="w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${geometry.vbW} ${geometry.vbH}`}
          className="w-full h-auto max-h-[172px] select-none"
          role="img"
          aria-label={`近 ${trends.months} 个月论文收录量与 GitHub 开源率趋势脉搏图`}
          data-paper-trends-svg="1"
          onMouseLeave={() => setHoveredIdx(null)}
        >
          <defs>
            <linearGradient id="paperTrendBarGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6366f1" stopOpacity="0.48" />
              <stop offset="100%" stopColor="#6366f1" stopOpacity="0.14" />
            </linearGradient>
            <linearGradient id="paperTrendCodeGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.72" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0.28" />
            </linearGradient>
          </defs>

          {/* 水平参考线（0% / 50% / 100%） */}
          {[0, 0.5, 1].map((frac) => {
            const y = geometry.padT + geometry.plotH * (1 - frac);
            return (
              <g key={frac}>
                <line
                  x1={geometry.padL}
                  y1={y}
                  x2={geometry.vbW - geometry.padR}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity={frac === 0 ? 0.18 : 0.08}
                  strokeDasharray={frac === 0 ? undefined : '3 3'}
                  className="text-slate-400 dark:text-slate-600"
                />
                <text
                  x={geometry.vbW - geometry.padR + 4}
                  y={y + 3}
                  fontSize="9"
                  fill="currentColor"
                  className="text-slate-400 dark:text-slate-500"
                >
                  {Math.round(frac * 100)}%
                </text>
              </g>
            );
          })}

          {/* 月度收录总量柱 + 附源码内柱 */}
          {geometry.points.map((p) => {
            const isActive = p.idx === activeIdx;
            return (
              <g
                key={p.pt.month}
                onMouseEnter={() => setHoveredIdx(p.idx)}
                onClick={() => setHoveredIdx(p.idx)}
                className="cursor-pointer"
              >
                <rect
                  x={p.slotX}
                  y={geometry.padT}
                  width={p.slotW}
                  height={geometry.plotH + geometry.padB}
                  fill={isActive ? 'rgba(99, 102, 241, 0.07)' : 'transparent'}
                  rx="4"
                />
                <rect
                  x={p.barX}
                  y={p.barY}
                  width={geometry.barW}
                  height={p.barH}
                  rx="4"
                  fill="url(#paperTrendBarGrad)"
                  stroke={isActive ? '#6366f1' : 'none'}
                  strokeWidth={isActive ? 1.2 : 0}
                />
                {p.codeBarH > 0 && (
                  <rect
                    x={p.barX + 2}
                    y={p.codeBarY}
                    width={Math.max(4, geometry.barW - 4)}
                    height={p.codeBarH}
                    rx="3"
                    fill="url(#paperTrendCodeGrad)"
                  />
                )}
                <text
                  x={p.cx}
                  y={geometry.vbH - 8}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight={isActive ? 700 : 500}
                  fill="currentColor"
                  className={
                    isActive
                      ? 'text-indigo-600 dark:text-indigo-300'
                      : 'text-slate-400 dark:text-slate-500'
                  }
                >
                  {p.pt.label}
                </text>
              </g>
            );
          })}

          {/* 90+ 殿堂占比虚线 */}
          {geometry.points.length >= 2 && (
            <polyline
              fill="none"
              stroke="#f59e0b"
              strokeWidth="1.4"
              strokeDasharray="4 3"
              strokeOpacity="0.85"
              points={geometry.hofPolyline}
              className="pointer-events-none"
            />
          )}

          {/* GitHub 开源率主脉搏折线 */}
          {geometry.points.length >= 2 && (
            <polyline
              fill="none"
              stroke="#10b981"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={geometry.codePolyline}
              className="pointer-events-none"
            />
          )}

          {/* 开源率节点圆点 */}
          {geometry.points.map((p) => {
            const isActive = p.idx === activeIdx;
            return (
              <circle
                key={`dot-${p.pt.month}`}
                cx={p.cx}
                cy={p.ratioY}
                r={isActive ? 4 : 2.5}
                fill={isActive ? '#10b981' : '#ffffff'}
                stroke="#10b981"
                strokeWidth="1.8"
                className="pointer-events-none dark:fill-slate-900"
              />
            );
          })}
        </svg>
      </div>

      {/* 图例 + 高频开源技术栈标签 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-800/80">
        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-2.5 h-2.5 rounded-sm bg-indigo-500/45" />
            <span>月收录论文</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-0.5 bg-emerald-500 rounded-full" />
            <span>GitHub 开源率</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-0.5 border-t border-dashed border-amber-500" />
            <span>90+ 殿堂占比</span>
          </span>
        </div>

        {trends.open_source_tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5" data-trend-os-tags="1">
            <span className="text-[11px] text-slate-400 dark:text-slate-500">高频开源栈:</span>
            {trends.open_source_tags.slice(0, 6).map((t) => {
              const isSelected = activeTag.toLowerCase() === t.name.toLowerCase();
              return (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => onSelectOpenSourceTag(t.name)}
                  className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                    isSelected
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300'
                  }`}
                >
                  <span>#{t.name}</span>
                  <span className="text-[10px] opacity-70 tabular-nums">{t.with_code_count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

const PaperExplorer: React.FC = () => {
  // === 1. 所有 React Hook 严格位于顶部，绝不位于任何条件分支或早返回之后 ===
  usePageMeta({
    title: '前沿论文与开源代码库 · DevLog',
    description:
      'Papers with Code × DevLog 高信噪比前沿论文与 GitHub 开源代码检索大厅：按 ArXiv 编号、开源代码仓库、反 Slop 审稿高分与五大领域实时筛选。',
  });

  const { showToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  const hasCode = parseBoolParam(searchParams.get('has_code'));
  const hasArxiv = parseBoolParam(searchParams.get('has_arxiv'));
  const hasHf = parseBoolParam(searchParams.get('has_hf'));
  const minScore = parseMinScore(searchParams.get('min_score'));
  const category = (searchParams.get('category') || '').trim();
  const tag = (searchParams.get('tag') || '').trim();
  const queryQ = (searchParams.get('q') || '').trim();
  const sort = parseSortParam(searchParams.get('sort'));
  const page = parsePageParam(searchParams.get('page'));

  const [searchInput, setSearchInput] = useState<string>(queryQ);
  const [payload, setPayload] = useState<PaperExplorerResponse | null>(null);
  const [trends, setTrends] = useState<PaperTrendsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState<number>(0);
  const [basket, setBasket] = useState<PaperBasketItem[]>(() => loadPaperBasket());
  const [basketExpanded, setBasketExpanded] = useState<boolean>(false);
  const [basketCopied, setBasketCopied] = useState<'bib' | 'md' | 'latex' | null>(null);

  const requestSeqRef = useRef<number>(0);

  // URL 外部导航时同步输入框
  useEffect(() => {
    setSearchInput(queryQ);
  }, [queryQ]);

  // 跨标签页同步文献综述篮
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === null || ev.key === 'devlog:paper-basket:v1') {
        setBasket(loadPaperBasket());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // 拉取 /api/v1/papers/trends（置于 explorer 之前，避免覆盖筛选后最近一次请求断言）
  useEffect(() => {
    let active = true;
    api
      .get<PaperTrendsResponse>('/papers/trends', { params: { months: 12 } })
      .then((res) => {
        if (!active) return;
        const data = res?.data;
        if (data && Array.isArray(data.series) && data.summary) {
          setTrends(data);
        }
      })
      .catch(() => {
        // 趋势脉搏图为增强视图，失败时静默降级不阻断主列表
      });
    return () => {
      active = false;
    };
  }, [retryToken]);

  const updateParams = useCallback(
    (patch: Record<string, string | null>, resetPage = true) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === null || v === '') {
              next.delete(k);
            } else {
              next.set(k, v);
            }
          }
          if (resetPage) {
            next.delete('page');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // 搜索框防抖同步到 URL
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === queryQ) return;
    const timer = window.setTimeout(() => {
      updateParams({ q: trimmed || null }, true);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchInput, queryQ, updateParams]);

  // 拉取 /api/v1/papers/explorer
  useEffect(() => {
    let active = true;
    const reqSeq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);

    const params: Record<string, string | number | boolean> = {
      sort,
      page,
      page_size: PAGE_SIZE,
    };
    if (hasCode) params.has_code = true;
    if (hasArxiv) params.has_arxiv = true;
    if (hasHf) params.has_hf = true;
    if (minScore !== null) params.min_score = minScore;
    if (category) params.category = category;
    if (tag) params.tag = tag;
    if (queryQ) params.q = queryQ;

    api
      .get<PaperExplorerResponse>('/papers/explorer', { params })
      .then((res) => {
        if (!active || reqSeq !== requestSeqRef.current) return;
        const data = res?.data;
        if (data && Array.isArray(data.items) && data.stats) {
          setPayload(data);
        } else {
          setPayload({
            stats: EMPTY_STATS,
            items: [],
            total: 0,
            page: 1,
            page_size: PAGE_SIZE,
            total_pages: 1,
          });
        }
        setLoading(false);
      })
      .catch(() => {
        if (!active || reqSeq !== requestSeqRef.current) return;
        setError('论文与开源代码索引加载失败，请稍后重试');
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [hasCode, hasArxiv, hasHf, minScore, category, tag, queryQ, sort, page, retryToken]);

  const stats = payload?.stats ?? EMPTY_STATS;
  const items = payload?.items ?? [];
  const totalMatched = payload?.total ?? 0;
  const totalPages = Math.max(1, payload?.total_pages ?? 1);

  const codeRatioPct = useMemo(() => {
    if (!stats.total_published) return 0;
    return Math.round((stats.with_code_count / stats.total_published) * 100);
  }, [stats.total_published, stats.with_code_count]);

  const hasActiveFilters = useMemo(
    () => Boolean(hasCode || hasArxiv || hasHf || minScore !== null || category || tag || queryQ),
    [hasCode, hasArxiv, hasHf, minScore, category, tag, queryQ],
  );

  const categoryRows = useMemo(() => {
    const byName = new Map(stats.categories.map((c) => [c.name, c]));
    return STANDARD_CATEGORIES.map(
      (name) =>
        byName.get(name) ?? {
          name,
          count: 0,
          with_code_count: 0,
          with_arxiv_count: 0,
        },
    );
  }, [stats.categories]);

  const handleResetFilters = useCallback(() => {
    setSearchInput('');
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  const handleSearchSubmit = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      updateParams({ q: searchInput.trim() || null }, true);
    },
    [searchInput, updateParams],
  );

  const handleCopyArxiv = useCallback(
    async (arxivId: string) => {
      const ok = await copyToClipboard(`arXiv:${arxivId}`);
      if (ok) {
        setCopiedId(arxivId);
        showToast(`已复制 arXiv:${arxivId}`, 'success');
        window.setTimeout(() => {
          setCopiedId((cur) => (cur === arxivId ? null : cur));
        }, 1600);
      } else {
        showToast('复制失败，请手动选中复制', 'error');
      }
    },
    [showToast],
  );

  const handleOpenCitation = useCallback((paper: PaperExplorerItem) => {
    const sourceLinks: CitationSourceLink[] = [
      ...(paper.sources || []),
      ...(paper.arxiv_url ? [{ source_url: paper.arxiv_url, source_name: 'arXiv' }] : []),
      ...(paper.github_url ? [{ source_url: paper.github_url, source_name: 'GitHub' }] : []),
    ];
    openCitationModal({
      title: paper.title,
      type: 'hotspot',
      id: paper.id,
      slug: paper.slug,
      url: paper.url || `/hotspots/${paper.id}`,
      publishedAt: paper.published_at || paper.topic_date || undefined,
      category: paper.category,
      arxivId: paper.arxiv_id || undefined,
      summary: paper.core_takeaway || paper.summary,
      sources: sourceLinks,
    });
  }, []);

  const handlePageChange = useCallback(
    (nextPage: number) => {
      const clamped = Math.max(1, Math.min(totalPages, nextPage));
      updateParams({ page: clamped > 1 ? String(clamped) : null }, false);
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [totalPages, updateParams],
  );

  const pageNumbers = useMemo(() => {
    const nums: number[] = [];
    const start = Math.max(1, page - 2);
    const end = Math.min(totalPages, page + 2);
    for (let i = start; i <= end; i += 1) {
      nums.push(i);
    }
    return nums;
  }, [page, totalPages]);

  const basketIdSet = useMemo(() => new Set(basket.map((it) => it.id)), [basket]);
  const basketComparePath = useMemo(() => buildBasketComparePath(basket), [basket]);
  const basketWithCodeCount = useMemo(
    () => basket.filter((it) => Boolean(it.github_url)).length,
    [basket],
  );
  const basketWithArxivCount = useMemo(
    () => basket.filter((it) => Boolean(it.arxiv_id)).length,
    [basket],
  );

  const handleToggleBasket = useCallback(
    (paper: PaperExplorerItem) => {
      const res = togglePaperBasketItem(basket, paper);
      if (res.limitReached) {
        showToast(`文献综述篮最多收纳 ${PAPER_BASKET_MAX_ITEMS} 篇，请先导出或移除部分文献`, 'info');
        return;
      }
      setBasket(res.items);
      savePaperBasket(res.items);
      if (res.items.length === 0) {
        setBasketExpanded(false);
      }
      showToast(
        res.inBasket
          ? `已加入文献综述篮（${res.items.length}/${PAPER_BASKET_MAX_ITEMS}）`
          : '已从文献综述篮移除',
        res.inBasket ? 'success' : 'info',
      );
    },
    [basket, showToast],
  );

  const handleRemoveBasketItem = useCallback(
    (id: number) => {
      const next = removeFromPaperBasket(basket, id);
      setBasket(next);
      savePaperBasket(next);
      if (next.length === 0) setBasketExpanded(false);
    },
    [basket],
  );

  const handleReorderBasket = useCallback(
    (nextItems: PaperBasketItem[]) => {
      setBasket(nextItems);
      savePaperBasket(nextItems);
    },
    [],
  );

  const handleClearBasket = useCallback(() => {
    const next = clearPaperBasket();
    setBasket(next);
    setBasketExpanded(false);
    showToast('已清空文献综述篮', 'info');
  }, [showToast]);

  const handleDownloadBasketBibtex = useCallback(() => {
    if (basket.length === 0) return;
    const ok = downloadBasketBibtex(basket);
    if (ok) {
      showToast(`已导出 ${basket.length} 篇 Overleaf 标准 .bib 参考文献库`, 'success');
    } else {
      showToast('导出 .bib 失败，请尝试点击复制 BibTeX', 'error');
    }
  }, [basket, showToast]);

  const handleCopyBasketBibtex = useCallback(async () => {
    if (basket.length === 0) return;
    const bib = exportBasketBibtex(basket);
    const ok = await copyToClipboard(bib);
    if (ok) {
      setBasketCopied('bib');
      showToast(`已复制 ${basket.length} 篇 BibTeX 合集（全局唯一 citation key）`, 'success');
      window.setTimeout(() => {
        setBasketCopied((cur) => (cur === 'bib' ? null : cur));
      }, 1800);
    } else {
      showToast('复制失败，请手动下载 .bib 文件', 'error');
    }
  }, [basket, showToast]);

  const handleCopyRelatedWorkTable = useCallback(async () => {
    if (basket.length === 0) return;
    const md = exportBasketRelatedWorkMarkdown(basket);
    const ok = await copyToClipboard(md);
    if (ok) {
      setBasketCopied('md');
      showToast(`已复制 ${basket.length} 篇 Related Work 对比 Markdown 表`, 'success');
      window.setTimeout(() => {
        setBasketCopied((cur) => (cur === 'md' ? null : cur));
      }, 1800);
    } else {
      showToast('复制 Markdown 表格失败，请重试', 'error');
    }
  }, [basket, showToast]);

  const handleCopyBasketLatex = useCallback(async () => {
    if (basket.length === 0) return;
    const tex = buildPapersLatexTable(basket);
    const ok = await copyToClipboard(tex);
    if (ok) {
      setBasketCopied('latex');
      showToast(`已复制 ${basket.length} 篇 Overleaf booktabs 文献对比表（含 \\cite key）`, 'success');
      window.setTimeout(() => {
        setBasketCopied((cur) => (cur === 'latex' ? null : cur));
      }, 1800);
    } else {
      showToast('复制 LaTeX 表格失败，请重试', 'error');
    }
  }, [basket, showToast]);

  const handleDownloadBasketRis = useCallback(() => {
    if (basket.length === 0) return;
    const ok = downloadPapersRis(basket);
    if (ok) {
      showToast(`已导出 ${basket.length} 篇标准 .ris 文献文件，可直接导入 Zotero / EndNote`, 'success');
    } else {
      showToast('导出 .ris 失败，请稍后重试', 'error');
    }
  }, [basket, showToast]);

  const handlePinBasketToWorkspace = useCallback(() => {
    if (basket.length === 0) return;
    const res = pinPapersToWorkspaceMemo(basket);
    if (res.status === 'duplicate') {
      showToast('该文献综述篮组合已存入 /workspace 备忘仓，无需重复保存', 'info');
    } else if (res.status === 'added') {
      showToast(`已将 ${basket.length} 篇文献摘要钉入 /workspace 第二大脑备忘仓`, 'success');
    }
  }, [basket, showToast]);

  const handleAskPoroBasket = useCallback(() => {
    if (basket.length === 0) return;
    const sent = dispatchBasketPoroAsk(basket);
    if (sent) {
      showToast(`已唤醒小魄罗为篮内 ${basket.length} 篇文献撰写 Related Work 演进综述`, 'success');
    }
  }, [basket, showToast]);

  const handleSelectTrendOsTag = useCallback(
    (tagName: string) => {
      const same = tag.toLowerCase() === tagName.toLowerCase();
      updateParams({
        tag: same ? null : tagName,
        has_code: same ? (hasCode ? 'true' : null) : 'true',
      });
    },
    [hasCode, tag, updateParams],
  );

  return (
    <div
      className={`min-h-screen bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-x-hidden ${
        basket.length > 0 ? 'pb-40 md:pb-32' : 'pb-20'
      }`}
      data-paper-explorer-page="1"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8 space-y-6">
        {/* ==================== 顶部 Hero 与全局脉搏统计 ==================== */}
        <section className="relative rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-slate-900/90 p-5 sm:p-7 shadow-sm overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-indigo-500/10 dark:bg-indigo-500/15 blur-3xl"
          />
          <div className="relative flex flex-col gap-5">
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
              <div className="min-w-0 space-y-2">
                <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/80 dark:bg-indigo-500/10 px-3 py-1 text-xs font-medium text-indigo-700 dark:text-indigo-300">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Papers with Code × DevLog · 结构化论文与代码索引</span>
                </div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                  前沿论文与开源代码检索库
                </h1>
                <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
                  从全站深度精读与一手信源中自动提炼规范 <span className="font-mono text-slate-800 dark:text-slate-200">ArXiv ID</span>、官方{' '}
                  <span className="font-mono text-slate-800 dark:text-slate-200">GitHub</span> 代码仓库、HuggingFace 模型与反 Slop 高分核心结论，支持一键 BibTeX 引用、架构对比与四棱镜拆解。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Link
                  to="/compare"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors"
                >
                  <Swords className="w-3.5 h-3.5 text-indigo-500" />
                  <span>架构对比台</span>
                </Link>
                <Link
                  to="/deconstruct"
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-400 dark:hover:border-indigo-500 transition-colors"
                >
                  <Microscope className="w-3.5 h-3.5 text-violet-500" />
                  <span>四棱镜拆解台</span>
                </Link>
              </div>
            </div>

            {/* 4 张全局脉搏统计卡 */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3" data-paper-stats-grid="1">
              <button
                type="button"
                onClick={handleResetFilters}
                className="group text-left rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 hover:border-indigo-400/70 dark:hover:border-indigo-500/60 transition-colors"
                data-stat-card="total"
              >
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>已收录前沿精读</span>
                  <Database className="w-4 h-4 text-indigo-500" />
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <RollingNumber
                    value={stats.total_published}
                    className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white"
                  />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {formatCompactNumber(stats.total_sources_count)} 条信源
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => updateParams({ has_code: hasCode ? null : 'true' })}
                className={`group text-left rounded-xl border p-3.5 transition-colors ${
                  hasCode
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-500/10'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-emerald-400/70'
                }`}
                data-stat-card="with-code"
              >
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>附 GitHub 开源代码</span>
                  <Code2 className="w-4 h-4 text-emerald-500" />
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <RollingNumber
                    value={stats.with_code_count}
                    className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white"
                  />
                  <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                    <RollingNumber value={codeRatioPct} suffix="%" /> 附源码
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => updateParams({ min_score: minScore === 90 ? null : '90' })}
                className={`group text-left rounded-xl border p-3.5 transition-colors ${
                  minScore === 90
                    ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-500/10'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-amber-400/70'
                }`}
                data-stat-card="hall-of-fame"
              >
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>90+ 殿堂级高分</span>
                  <Award className="w-4 h-4 text-amber-500" />
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <RollingNumber
                    value={stats.hall_of_fame_count}
                    className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white"
                  />
                  <span className="text-[11px] text-amber-600 dark:text-amber-400">
                    反 Slop 严选
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => updateParams({ has_arxiv: hasArxiv ? null : 'true' })}
                className={`group text-left rounded-xl border p-3.5 transition-colors ${
                  hasArxiv
                    ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-500/10'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 hover:border-sky-400/70'
                }`}
                data-stat-card="with-arxiv"
              >
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>ArXiv 预印本索引</span>
                  <FileText className="w-4 h-4 text-sky-500" />
                </div>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <RollingNumber
                    value={stats.with_arxiv_count}
                    className="text-2xl font-bold tabular-nums text-slate-900 dark:text-white"
                  />
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    HF {formatCompactNumber(stats.with_hf_count)}
                  </span>
                </div>
              </button>
            </div>

            {/* 原生 SVG 论文与开源率趋势迷你脉搏图 */}
            <PaperTrendPulseChart
              trends={trends}
              activeTag={tag}
              onSelectOpenSourceTag={handleSelectTrendOsTag}
            />
          </div>
        </section>

        {/* ==================== 检索与极客一键筛选工作台 ==================== */}
        <section className="rounded-2xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-slate-900/90 p-4 sm:p-5 shadow-sm space-y-4">
          {/* 搜索栏 + 排序切换 */}
          <div className="flex flex-col md:flex-row gap-3">
            <form onSubmit={handleSearchSubmit} className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="检索 ArXiv ID（如 2502.12345）、GitHub 仓库（owner/repo）或技术关键词..."
                aria-label="检索 ArXiv ID、GitHub 仓库或技术关键词"
                data-paper-search-input="1"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 pl-10 pr-9 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500 transition-colors"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    updateParams({ q: null }, true);
                  }}
                  aria-label="清空搜索"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </form>

            <div className="flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-1 shrink-0 self-start md:self-auto">
              <span className="hidden sm:inline-flex items-center gap-1 pl-2 pr-1 text-xs text-slate-500 dark:text-slate-400">
                <ArrowUpDown className="w-3.5 h-3.5" />
              </span>
              {SORT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => updateParams({ sort: opt.value === 'score' ? null : opt.value }, true)}
                  data-sort-btn={opt.value}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                    sort === opt.value
                      ? 'bg-slate-900 text-white dark:bg-indigo-500 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* 高频极客一键过滤胶囊 */}
          <div className="flex flex-wrap items-center gap-2" data-quick-filters="1">
            <button
              type="button"
              onClick={() => updateParams({ has_code: hasCode ? null : 'true' })}
              data-filter-pill="has_code"
              aria-pressed={hasCode}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all ${
                hasCode
                  ? 'border-emerald-600 bg-emerald-600 text-white shadow-sm'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-emerald-400'
              }`}
            >
              <span>💻 附 GitHub 开源代码</span>
              <span
                className={`text-[11px] tabular-nums ${
                  hasCode ? 'text-emerald-100' : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {stats.with_code_count}
              </span>
            </button>

            {SCORE_TIERS.map((tier) => {
              const active = minScore === tier.value;
              return (
                <button
                  key={tier.value}
                  type="button"
                  onClick={() =>
                    updateParams({ min_score: active ? null : String(tier.value) })
                  }
                  data-filter-pill={`min_score_${tier.value}`}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? 'border-amber-500 bg-amber-500 text-white shadow-sm'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-amber-400'
                  }`}
                >
                  <span>{tier.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => updateParams({ has_arxiv: hasArxiv ? null : 'true' })}
              data-filter-pill="has_arxiv"
              aria-pressed={hasArxiv}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all ${
                hasArxiv
                  ? 'border-sky-600 bg-sky-600 text-white shadow-sm'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-sky-400'
              }`}
            >
              <span>📄 ArXiv 预印本</span>
              <span
                className={`text-[11px] tabular-nums ${
                  hasArxiv ? 'text-sky-100' : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {stats.with_arxiv_count}
              </span>
            </button>

            <button
              type="button"
              onClick={() => updateParams({ has_hf: hasHf ? null : 'true' })}
              data-filter-pill="has_hf"
              aria-pressed={hasHf}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all ${
                hasHf
                  ? 'border-yellow-500 bg-yellow-500 text-slate-950 shadow-sm'
                  : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-yellow-400'
              }`}
            >
              <span>🤗 HuggingFace</span>
              <span
                className={`text-[11px] tabular-nums ${
                  hasHf ? 'text-slate-800' : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {stats.with_hf_count}
              </span>
            </button>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                data-reset-filters="1"
                className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-xs font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>重置筛选</span>
              </button>
            )}
          </div>

          {/* 五大标准领域分布条 */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80" data-category-bar="1">
            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
              <Layers className="w-3.5 h-3.5" />
              <span>五大领域</span>
            </span>
            <button
              type="button"
              onClick={() => updateParams({ category: null })}
              data-category-btn="all"
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                !category
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <span>全部</span>
              <span className="tabular-nums opacity-75">{stats.total_published}</span>
            </button>
            {categoryRows.map((cat) => {
              const active = category === cat.name;
              return (
                <button
                  key={cat.name}
                  type="button"
                  onClick={() => updateParams({ category: active ? null : cat.name })}
                  data-category-btn={cat.name}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <span>{cat.name}</span>
                  <span className="tabular-nums opacity-75">{cat.count}</span>
                </button>
              );
            })}
          </div>

          {/* 热门标签快速过滤 */}
          {stats.top_tags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 mr-1">
                <TagIcon className="w-3 h-3" />
                <span>高频主题</span>
              </span>
              {stats.top_tags.slice(0, 12).map((t) => {
                const active = tag.toLowerCase() === t.name.toLowerCase();
                return (
                  <button
                    key={t.name}
                    type="button"
                    onClick={() => updateParams({ tag: active ? null : t.name })}
                    className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100/90 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300'
                    }`}
                  >
                    #{t.name}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* ==================== 结果摘要条 ==================== */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 px-1">
          <div className="flex flex-wrap items-center gap-2">
            <span>
              当前匹配{' '}
              <strong className="font-semibold text-slate-900 dark:text-white tabular-nums">
                {totalMatched}
              </strong>{' '}
              篇结构化论文与工程精读
            </span>
            {tag && (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 px-2.5 py-0.5 font-medium">
                <span>#{tag}</span>
                <button
                  type="button"
                  onClick={() => updateParams({ tag: null })}
                  aria-label={`移除标签 ${tag}`}
                  className="hover:text-rose-500"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </div>
          <span className="tabular-nums">
            第 {page} / {totalPages} 页
          </span>
        </div>

        {/* ==================== 错误 / 骨架 / 空态 / 论文工程卡片网格 ==================== */}
        {error ? (
          <div className="rounded-2xl border border-rose-200 dark:border-rose-500/30 bg-rose-50/70 dark:bg-rose-500/10 p-8 text-center space-y-3">
            <p className="text-sm font-medium text-rose-700 dark:text-rose-300">{error}</p>
            <button
              type="button"
              onClick={() => setRetryToken((n) => n + 1)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 py-2 text-xs font-medium transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>重新加载</span>
            </button>
          </div>
        ) : loading && items.length === 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" aria-busy="true">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 space-y-3 animate-pulse"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-5 w-24 rounded-full bg-slate-200 dark:bg-slate-800" />
                  <div className="h-5 w-16 rounded-full bg-slate-200 dark:bg-slate-800" />
                </div>
                <div className="h-6 w-11/12 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="flex gap-2">
                  <div className="h-6 w-32 rounded-full bg-slate-200 dark:bg-slate-800" />
                  <div className="h-6 w-36 rounded-full bg-slate-200 dark:bg-slate-800" />
                </div>
                <div className="h-14 w-full rounded-xl bg-slate-100 dark:bg-slate-800/70" />
                <div className="h-8 w-full rounded-lg bg-slate-100 dark:bg-slate-800/60" />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-10 text-center space-y-3">
            <p className="text-base font-semibold text-slate-800 dark:text-slate-100">
              当前筛选条件下暂无匹配的论文或开源仓库
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              试试放宽审稿分数门槛、切换领域分类，或直接输入 ArXiv 编号（如 2502.xxxxx）检索。
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-xs font-medium transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>清空全部筛选</span>
              </button>
            )}
          </div>
        ) : (
          <div
            className={`grid grid-cols-1 lg:grid-cols-2 gap-4 transition-opacity ${
              loading ? 'opacity-60' : 'opacity-100'
            }`}
            data-paper-cards-grid="1"
          >
            {items.map((paper) => {
              const catClass =
                CATEGORY_ACCENT[paper.category] ??
                'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700';
              const dateText = formatDateBadge(paper.topic_date || paper.published_at);
              const inBasket = basketIdSet.has(paper.id);

              return (
                <article
                  key={paper.id}
                  data-paper-card={paper.id}
                  className={`group flex flex-col justify-between rounded-2xl border bg-white dark:bg-slate-900/90 p-5 shadow-sm hover:shadow-md transition-all min-w-0 ${
                    inBasket
                      ? 'border-indigo-400 dark:border-indigo-500/70 ring-1 ring-indigo-500/20'
                      : 'border-slate-200/90 dark:border-slate-800/90 hover:border-indigo-400/70 dark:hover:border-indigo-500/60'
                  }`}
                >
                  <div className="space-y-3 min-w-0">
                    {/* 顶部元信息行：分类 + 专栏 + 日期 + 反 Slop 高分徽章 */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => updateParams({ category: paper.category })}
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${catClass}`}
                        >
                          {paper.category}
                        </button>
                        {paper.series_title && (
                          <span className="inline-flex items-center rounded-md bg-violet-50 dark:bg-violet-500/10 border border-violet-200/70 dark:border-violet-500/25 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:text-violet-300 max-w-[180px] truncate">
                            {paper.series_title}
                          </span>
                        )}
                        {dateText && (
                          <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                            {dateText}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {typeof paper.review_score === 'number' && (
                          <span
                            data-paper-score={paper.review_score}
                            title="反 Slop 审稿质量综合得分"
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${getScoreBadgeClasses(
                              paper.review_score,
                            )}`}
                          >
                            <Award className="w-3 h-3" />
                            <span>{paper.review_score} 分</span>
                          </span>
                        )}
                        {paper.heat_score > 0 && (
                          <span
                            title="综合热度值"
                            className="inline-flex items-center gap-0.5 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums"
                          >
                            <Flame className="w-3 h-3 text-orange-400" />
                            <span>{paper.heat_score.toFixed(0)}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 标题与原论文英文题注 */}
                    <div className="space-y-1 min-w-0">
                      <h2 className="text-base sm:text-[17px] font-bold leading-snug text-slate-900 dark:text-white group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors break-words">
                        <Link to={`/hotspots/${paper.id}`} className="hover:underline">
                          {paper.title}
                        </Link>
                      </h2>
                      {paper.original_title &&
                        paper.original_title.trim().toLowerCase() !==
                          paper.title.trim().toLowerCase() && (
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                            {paper.original_title}
                          </p>
                        )}
                    </div>

                    {/* 外链直通车胶囊：ArXiv + GitHub + HuggingFace */}
                    <div className="flex flex-wrap items-center gap-2" data-paper-links={paper.id}>
                      {paper.arxiv_id && paper.arxiv_url && (
                        <div className="inline-flex items-center rounded-full border border-sky-200/90 dark:border-sky-500/30 bg-sky-50/80 dark:bg-sky-500/10 text-sky-800 dark:text-sky-200 overflow-hidden max-w-full">
                          <a
                            href={paper.arxiv_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            data-arxiv-link={paper.arxiv_id}
                            className="inline-flex items-center gap-1.5 pl-2.5 pr-2 py-1 text-xs font-mono font-medium hover:bg-sky-100/80 dark:hover:bg-sky-500/20 transition-colors"
                          >
                            <FileText className="w-3.5 h-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
                            <span>arXiv:{paper.arxiv_id}</span>
                            <ExternalLink className="w-3 h-3 opacity-70 shrink-0" />
                          </a>
                          <m.button
                            type="button"
                            whileTap={allowSpringLayout ? { scale: 0.92 } : undefined}
                            onClick={() => handleCopyArxiv(paper.arxiv_id!)}
                            title={`复制 arXiv:${paper.arxiv_id}`}
                            aria-label={`复制 arXiv:${paper.arxiv_id}`}
                            className="px-2 py-1 border-l border-sky-200/80 dark:border-sky-500/25 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 transition-colors"
                          >
                            <AnimatePresence mode="wait" initial={false}>
                              {copiedId === paper.arxiv_id ? (
                                <m.span
                                  key="ok"
                                  initial={isMotionOff ? false : { scale: 0.55, opacity: 0, rotate: -18 }}
                                  animate={{ scale: 1, opacity: 1, rotate: 0 }}
                                  exit={isMotionOff ? undefined : { scale: 0.7, opacity: 0 }}
                                  transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE}
                                  className="inline-flex items-center"
                                >
                                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                                </m.span>
                              ) : (
                                <m.span
                                  key="copy"
                                  initial={isMotionOff ? false : { scale: 0.8, opacity: 0 }}
                                  animate={{ scale: 1, opacity: 1 }}
                                  exit={isMotionOff ? undefined : { scale: 0.8, opacity: 0 }}
                                  transition={isMotionOff ? { duration: 0 } : { duration: 0.12, ease: EASE_EDITORIAL }}
                                  className="inline-flex items-center"
                                >
                                  <Copy className="w-3 h-3 opacity-70" />
                                </m.span>
                              )}
                            </AnimatePresence>
                          </m.button>
                        </div>
                      )}

                      {paper.github_url && (
                        <a
                          href={paper.github_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-github-link={paper.github_repo || paper.github_url}
                          className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/90 dark:border-emerald-500/30 bg-emerald-50/80 dark:bg-emerald-500/10 px-2.5 py-1 text-xs font-mono font-medium text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/20 transition-colors max-w-full"
                        >
                          <GitBranch className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          <span className="truncate max-w-[200px] sm:max-w-[240px]">
                            {paper.github_repo || 'GitHub Code'}
                          </span>
                          <ExternalLink className="w-3 h-3 opacity-70 shrink-0" />
                        </a>
                      )}

                      {paper.hf_url && (
                        <a
                          href={paper.hf_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-hf-link={paper.hf_repo || paper.hf_url}
                          className="inline-flex items-center gap-1.5 rounded-full border border-amber-200/90 dark:border-amber-500/30 bg-amber-50/80 dark:bg-amber-500/10 px-2.5 py-1 text-xs font-mono font-medium text-amber-800 dark:text-amber-200 hover:bg-amber-100/80 dark:hover:bg-amber-500/20 transition-colors max-w-full"
                        >
                          <span aria-hidden="true">🤗</span>
                          <span className="truncate max-w-[180px]">
                            {paper.hf_repo || 'HuggingFace'}
                          </span>
                          <ExternalLink className="w-3 h-3 opacity-70 shrink-0" />
                        </a>
                      )}
                    </div>

                    {/* 30s 核心结论首条 */}
                    {paper.core_takeaway && (
                      <div className="rounded-xl border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-3.5 py-2.5 space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                          30s 核心结论
                        </div>
                        <p className="text-xs sm:text-[13px] leading-relaxed text-slate-700 dark:text-slate-300 line-clamp-3 break-words">
                          {paper.core_takeaway}
                        </p>
                      </div>
                    )}

                    {/* 规范标签 */}
                    {paper.tags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {paper.tags.slice(0, 5).map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => updateParams({ tag: t })}
                            className="rounded-md bg-slate-100 dark:bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-300 transition-colors"
                          >
                            #{t}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* 四大站内联动动作条 */}
                  <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800/90 flex flex-wrap items-center gap-2">
                    <Link
                      to={`/hotspots/${paper.id}`}
                      data-action-read={paper.id}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 hover:bg-indigo-600 dark:hover:bg-indigo-500 text-white px-3 py-1.5 text-xs font-medium transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>阅读深拆</span>
                    </Link>

                    <button
                      type="button"
                      onClick={() => handleOpenCitation(paper)}
                      data-action-cite={paper.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-indigo-400 dark:hover:border-indigo-500 text-slate-700 dark:text-slate-200 px-2.5 py-1.5 text-xs font-medium transition-colors"
                    >
                      <Quote className="w-3.5 h-3.5 text-indigo-500" />
                      <span>BibTeX 引用</span>
                    </button>

                    <Link
                      to={`/compare?ids=h:${paper.id}`}
                      data-action-compare={paper.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-emerald-400 dark:hover:border-emerald-500 text-slate-700 dark:text-slate-200 px-2.5 py-1.5 text-xs font-medium transition-colors"
                    >
                      <Swords className="w-3.5 h-3.5 text-emerald-500" />
                      <span>加入对比</span>
                    </Link>

                    <Link
                      to={`/deconstruct?hotspot_id=${paper.id}`}
                      data-action-deconstruct={paper.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 hover:border-violet-400 dark:hover:border-violet-500 text-slate-700 dark:text-slate-200 px-2.5 py-1.5 text-xs font-medium transition-colors"
                    >
                      <Microscope className="w-3.5 h-3.5 text-violet-500" />
                      <span>四棱镜拆解</span>
                    </Link>

                    <button
                      type="button"
                      onClick={() => handleToggleBasket(paper)}
                      data-action-basket={paper.id}
                      aria-pressed={inBasket}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-all sm:ml-auto ${
                        inBasket
                          ? 'border-indigo-600 bg-indigo-600 text-white shadow-sm hover:bg-indigo-700'
                          : 'border-indigo-200/90 dark:border-indigo-500/35 bg-indigo-50/70 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/90 dark:hover:bg-indigo-500/20'
                      }`}
                    >
                      {inBasket ? (
                        <>
                          <BookmarkCheck className="w-3.5 h-3.5" />
                          <span>✓ 已入综述篮</span>
                        </>
                      ) : (
                        <>
                          <BookmarkPlus className="w-3.5 h-3.5" />
                          <span>+ 加入综述篮</span>
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* ==================== 分页器 ==================== */}
        {totalPages > 1 && (
          <nav
            aria-label="论文列表分页"
            className="flex flex-wrap items-center justify-center gap-1.5 pt-2"
            data-paper-pagination="1"
          >
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => handlePageChange(page - 1)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-indigo-400 transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>上一页</span>
            </button>

            {pageNumbers[0] > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => handlePageChange(1)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium tabular-nums text-slate-700 dark:text-slate-200 hover:border-indigo-400"
                >
                  1
                </button>
                {pageNumbers[0] > 2 && <span className="px-1 text-xs text-slate-400">…</span>}
              </>
            )}

            {pageNumbers.map((num) => (
              <button
                key={num}
                type="button"
                onClick={() => handlePageChange(num)}
                aria-current={num === page ? 'page' : undefined}
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium tabular-nums transition-colors ${
                  num === page
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400'
                }`}
              >
                {num}
              </button>
            ))}

            {pageNumbers[pageNumbers.length - 1] < totalPages && (
              <>
                {pageNumbers[pageNumbers.length - 1] < totalPages - 1 && (
                  <span className="px-1 text-xs text-slate-400">…</span>
                )}
                <button
                  type="button"
                  onClick={() => handlePageChange(totalPages)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium tabular-nums text-slate-700 dark:text-slate-200 hover:border-indigo-400"
                >
                  {totalPages}
                </button>
              </>
            )}

            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => handlePageChange(page + 1)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-indigo-400 transition-colors"
            >
              <span>下一页</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </nav>
        )}
      </div>

      {/* ==================== 底部悬浮：文献综述篮收纳舱（>=1 篇时浮现） ==================== */}
      {basket.length > 0 && (
        <aside
          aria-label="文献综述篮"
          data-paper-basket-dock="1"
          className="fixed bottom-20 md:bottom-4 inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 z-40 sm:w-[calc(100%-2rem)] max-w-5xl rounded-2xl border border-indigo-200/90 dark:border-indigo-500/40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-2xl shadow-indigo-950/15 dark:shadow-black/50 overflow-hidden"
        >
          {/* 可展开的篮内文献清单 */}
          {basketExpanded && (
            <div
              className="border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/80 px-4 py-3 max-h-60 overflow-y-auto space-y-2"
              data-paper-basket-list="1"
            >
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span>
                  已选文献清单（拖拽左侧手柄可调整 BibTeX / LaTeX / Markdown 导出顺序 · 最多{' '}
                  {PAPER_BASKET_MAX_ITEMS} 篇 · 前{' '}
                  {Math.min(basket.length, PAPER_BASKET_COMPARE_LIMIT)} 篇用于横向比武）
                </span>
                <button
                  type="button"
                  onClick={handleClearBasket}
                  data-basket-action="clear"
                  className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline font-medium shrink-0"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>清空综述篮</span>
                </button>
              </div>
              <SortableList
                items={basket}
                getId={(item) => String(item.id)}
                onReorder={handleReorderBasket}
                className="space-y-1.5"
                renderOverlay={(item) => (
                  <div className="rounded-xl border border-indigo-400 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-100">
                    {item.title}
                  </div>
                )}
                renderItem={(item, idx) => (
                  <div
                    data-basket-item={item.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <DragHandleButton
                        ariaLabel={`拖拽调整《${item.title}》在综述篮中的顺序`}
                        data-testid={`basket-drag-${item.id}`}
                      />
                      <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-mono text-[10px] font-semibold shrink-0">
                        {idx + 1}
                      </span>
                      <Link
                        to={`/hotspots/${item.id}`}
                        className="font-medium text-slate-800 dark:text-slate-100 hover:text-indigo-600 dark:hover:text-indigo-400 truncate"
                      >
                        {item.title}
                      </Link>
                      {item.arxiv_id && (
                        <span className="hidden sm:inline-flex rounded bg-sky-50 dark:bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-700 dark:text-sky-300 shrink-0">
                          {item.arxiv_id}
                        </span>
                      )}
                      {item.github_repo && (
                        <span className="hidden md:inline-flex rounded bg-emerald-50 dark:bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300 max-w-[140px] truncate shrink-0">
                          {item.github_repo}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveBasketItem(item.id)}
                      data-basket-remove={item.id}
                      aria-label={`从综述篮移除 ${item.title}`}
                      className="p-1 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 shrink-0 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              />
            </div>
          )}

          {/* 收纳舱主操作条 */}
          <div className="px-3.5 sm:px-4 py-3 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
            <div className="flex items-center justify-between lg:justify-start gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => setBasketExpanded((v) => !v)}
                data-basket-toggle="1"
                aria-expanded={basketExpanded}
                className="inline-flex items-center gap-2 text-left min-w-0 group"
              >
                <span className="inline-flex items-center justify-center rounded-xl bg-indigo-600 text-white px-2.5 py-1 text-xs font-semibold tabular-nums shrink-0 shadow-sm">
                  📚 <RollingNumber value={basket.length} /> / {PAPER_BASKET_MAX_ITEMS}
                </span>
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-1">
                    <span className="truncate">文献综述篮</span>
                    {basketExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-500 shrink-0" />
                    ) : (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-500 shrink-0" />
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {basketWithArxivCount} 篇 ArXiv · {basketWithCodeCount} 篇附 GitHub 源码
                  </div>
                </div>
              </button>

              {!basketExpanded && (
                <button
                  type="button"
                  onClick={handleClearBasket}
                  data-basket-action="clear-compact"
                  title="清空文献综述篮"
                  aria-label="清空文献综述篮"
                  className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* 四大一键科研导出与联动按钮 */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <div className="inline-flex items-center rounded-xl overflow-hidden border border-indigo-600 shadow-sm">
                <button
                  type="button"
                  onClick={handleDownloadBasketBibtex}
                  data-basket-action="export-bib"
                  className="inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-1.5 text-xs font-medium transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>导出 Overleaf .bib</span>
                </button>
                <m.button
                  type="button"
                  whileTap={allowSpringLayout ? { scale: 0.94 } : undefined}
                  onClick={handleCopyBasketBibtex}
                  data-basket-action="copy-bib"
                  title="复制合集 BibTeX 源码"
                  aria-label="复制合集 BibTeX 源码"
                  className="inline-flex items-center gap-1 bg-indigo-700 hover:bg-indigo-800 text-indigo-50 px-2.5 py-1.5 text-xs font-medium border-l border-indigo-500/60 transition-colors"
                >
                  <AnimatePresence mode="wait" initial={false}>
                    {basketCopied === 'bib' ? (
                      <m.span
                        key="bib-ok"
                        initial={isMotionOff ? false : { scale: 0.55, opacity: 0, rotate: -18 }}
                        animate={{ scale: 1, opacity: 1, rotate: 0 }}
                        exit={isMotionOff ? undefined : { scale: 0.7, opacity: 0 }}
                        transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE}
                        className="inline-flex items-center"
                      >
                        <Check className="w-3.5 h-3.5 text-emerald-300" />
                      </m.span>
                    ) : (
                      <m.span
                        key="bib-copy"
                        initial={isMotionOff ? false : { scale: 0.8, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={isMotionOff ? undefined : { scale: 0.8, opacity: 0 }}
                        transition={isMotionOff ? { duration: 0 } : { duration: 0.12, ease: EASE_EDITORIAL }}
                        className="inline-flex items-center"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </m.span>
                    )}
                  </AnimatePresence>
                </m.button>
              </div>

              <m.button
                type="button"
                whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                onClick={handleCopyRelatedWorkTable}
                data-basket-action="export-markdown"
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-indigo-400 dark:hover:border-indigo-500 text-slate-700 dark:text-slate-100 px-3 py-1.5 text-xs font-medium transition-colors"
              >
                <AnimatePresence mode="wait" initial={false}>
                  {basketCopied === 'md' ? (
                    <m.span
                      key="md-ok"
                      initial={isMotionOff ? false : { scale: 0.55, opacity: 0, rotate: -18 }}
                      animate={{ scale: 1, opacity: 1, rotate: 0 }}
                      exit={isMotionOff ? undefined : { scale: 0.7, opacity: 0 }}
                      transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE}
                      className="inline-flex items-center"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    </m.span>
                  ) : (
                    <m.span
                      key="md-tbl"
                      initial={isMotionOff ? false : { scale: 0.8, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={isMotionOff ? undefined : { scale: 0.8, opacity: 0 }}
                      transition={isMotionOff ? { duration: 0 } : { duration: 0.12, ease: EASE_EDITORIAL }}
                      className="inline-flex items-center"
                    >
                      <Table2 className="w-3.5 h-3.5 text-indigo-500" />
                    </m.span>
                  )}
                </AnimatePresence>
                <span>Related Work 表</span>
              </m.button>

              <m.button
                type="button"
                whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
                onClick={handleCopyBasketLatex}
                data-basket-action="copy-latex"
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200/90 dark:border-indigo-500/35 bg-indigo-50/80 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 text-indigo-800 dark:text-indigo-200 px-3 py-1.5 text-xs font-medium transition-colors"
              >
                <AnimatePresence mode="wait" initial={false}>
                  {basketCopied === 'latex' ? (
                    <m.span
                      key="tex-ok"
                      initial={isMotionOff ? false : { scale: 0.55, opacity: 0, rotate: -18 }}
                      animate={{ scale: 1, opacity: 1, rotate: 0 }}
                      exit={isMotionOff ? undefined : { scale: 0.7, opacity: 0 }}
                      transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE}
                      className="inline-flex items-center"
                    >
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    </m.span>
                  ) : (
                    <m.span
                      key="tex-doc"
                      initial={isMotionOff ? false : { scale: 0.8, opacity: 0 }}
                      animate={{ scale: 1, opacity: 1 }}
                      exit={isMotionOff ? undefined : { scale: 0.8, opacity: 0 }}
                      transition={isMotionOff ? { duration: 0 } : { duration: 0.12, ease: EASE_EDITORIAL }}
                      className="inline-flex items-center"
                    >
                      <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                    </m.span>
                  )}
                </AnimatePresence>
                <span>📄 复制 LaTeX 文献表</span>
              </m.button>

              <button
                type="button"
                onClick={handleDownloadBasketRis}
                data-basket-action="export-ris"
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200/90 dark:border-sky-500/35 bg-sky-50/80 dark:bg-sky-500/10 hover:bg-sky-100 dark:hover:bg-sky-500/20 text-sky-800 dark:text-sky-200 px-3 py-1.5 text-xs font-medium transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                <span>📚 导出 Zotero (.ris)</span>
              </button>

              <button
                type="button"
                onClick={handlePinBasketToWorkspace}
                data-basket-action="pin-workspace"
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200/90 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 text-amber-800 dark:text-amber-200 px-3 py-1.5 text-xs font-medium transition-colors"
              >
                <Pin className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>📌 存入 /workspace 备忘</span>
              </button>

              <Link
                to={basketComparePath}
                data-basket-action="compare"
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200/90 dark:border-emerald-500/35 bg-emerald-50/80 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 text-emerald-800 dark:text-emerald-200 px-3 py-1.5 text-xs font-medium transition-colors"
              >
                <Swords className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>
                  前 {Math.min(basket.length, PAPER_BASKET_COMPARE_LIMIT)} 篇比武
                </span>
              </Link>

              <button
                type="button"
                onClick={handleAskPoroBasket}
                data-basket-action="poro-ask"
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 px-3 py-1.5 text-xs font-semibold transition-colors shadow-sm"
              >
                <Bot className="w-3.5 h-3.5" />
                <span>小魄罗写综述</span>
              </button>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
};

export default PaperExplorer;
