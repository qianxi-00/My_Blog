import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  Archive,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Flame,
  FlaskConical,
  Folder,
  GraduationCap,
  Heart,
  Layers,
  Lock,
  MessageSquare,
  Network,
  Pin,
  Search,
  Shuffle,
  Sparkles,
  Tag as TagIcon,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  ArticleListItem,
  Tag,
  getArticles,
  getTags,
  prefetchArticleDetail,
} from '../api/articles';
import {
  HotTopicListItem,
  HotTopicMeta,
  LearningPath,
  LearningPathOverview,
  getHotspots,
  getHotspotsMeta,
  getLearningPaths,
  prefetchHotspotDetail,
} from '../api/hotspots';
import {
  AiDailyIndex,
  AiDailyTopics,
  getAiDailyIndex,
  getAiDailyTopics,
} from '../api/aiDaily';
import {
  Prompt,
  PromptCategory,
  getPrompts,
  recordPromptUsage,
} from '../api/prompts';
import {
  ForumCategory,
  ForumThreadListItem,
  getForumCategories,
  getForumThreads,
} from '../api/forum';
import {
  ArchivesHeatmapDay,
  ArchivesOverviewResponse,
  ArchivesYearBucket,
  RandomPickResponse,
  getArchivesOverview,
  getRandomPick,
} from '../api/stats';
import { CardSkeleton, ListSkeleton, Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { copyToClipboard, formatCompactNumber } from '../utils/helpers';

type ArchiveTab =
  | 'articles'
  | 'hotspots'
  | 'curriculum'
  | 'ai-daily'
  | 'prompts'
  | 'forum';

type DateFilter =
  | { mode: 'year'; year: number }
  | { mode: 'month'; month: string; year: number }
  | { mode: 'day'; date: string; month: string; year: number }
  | null;

interface LazyGroupState {
  items: HotTopicListItem[];
  total: number;
  page: number;
  loading: boolean;
  loaded: boolean;
}

const ARCHIVE_TABS: Array<{
  key: ArchiveTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'articles', label: '原创文章', shortLabel: '原创文章', icon: FileText },
  { key: 'hotspots', label: 'AI 热点精读', shortLabel: 'AI 热点', icon: TrendingUp },
  { key: 'curriculum', label: '教学专栏路径', shortLabel: '教学专栏', icon: GraduationCap },
  { key: 'ai-daily', label: 'AI 日报', shortLabel: 'AI 日报', icon: BookOpen },
  { key: 'prompts', label: 'Prompt 提示词库', shortLabel: 'Prompt 库', icon: Sparkles },
  { key: 'forum', label: '社区精华讨论', shortLabel: '社区讨论', icon: MessageSquare },
];

const PROMPT_CATEGORIES: Array<{ key: PromptCategory; label: string; desc: string }> = [
  { key: 'Dev', label: '开发工程', desc: '代码架构、调试重构与自动化工具' },
  { key: 'Writing', label: '写作表达', desc: '技术文档、长文润色与结构化叙述' },
  { key: 'Business', label: '商业产品', desc: '需求拆解、竞品分析与增长策略' },
  { key: 'Academic', label: '学术科研', desc: '论文精读、文献综述与实验推演' },
  { key: 'Thinking', label: '思维框架', desc: '第一性原理、复盘建模与决策辅助' },
  { key: 'Growth', label: '个人成长', desc: '学习路径、复盘习惯与知识内化' },
  { key: 'Other', label: '其他场景', desc: '通用效率与创意探索模板' },
];

const PROMPT_CATEGORY_LABEL: Record<PromptCategory, string> = PROMPT_CATEGORIES.reduce(
  (acc, item) => {
    acc[item.key] = item.label;
    return acc;
  },
  {} as Record<PromptCategory, string>,
);

const MAX_FOLDER_PREVIEW = 4;
const HOTSPOT_GROUP_PAGE_SIZE = 30;
const DAILY_TOPIC_PREVIEW = 8;

const isArchiveTab = (value: string | null): value is ArchiveTab =>
  value === 'articles' ||
  value === 'hotspots' ||
  value === 'curriculum' ||
  value === 'ai-daily' ||
  value === 'prompts' ||
  value === 'forum';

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

const extractYmd = (raw?: string | null): string => {
  if (!raw) return '';
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const formatDateShort = (raw?: string | null): string => {
  const ymd = extractYmd(raw);
  return ymd ? ymd.slice(5) : '——';
};

const formatTodayCst = (): string => {
  const now = new Date();
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60_000;
  const cst = new Date(utcMs + 8 * 3600_000);
  const y = cst.getFullYear();
  const m = String(cst.getMonth() + 1).padStart(2, '0');
  const d = String(cst.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const parseYmdUtc = (ymd: string): Date => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
};

const toYmdUtc = (date: Date): string => {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
};

const getDifficultyMeta = (level?: string | null): { text: string; cls: string } | null => {
  if (!level) return null;
  const key = level.toLowerCase();
  if (key === 'beginner') {
    return {
      text: '零基础',
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
    };
  }
  if (key === 'intermediate') {
    return {
      text: '进阶',
      cls: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
    };
  }
  if (key === 'advanced') {
    return {
      text: '深入',
      cls: 'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25',
    };
  }
  return {
    text: level,
    cls: 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  };
};

const resolveRandomPickPath = (picked: RandomPickResponse): string | null => {
  if (picked.type === 'hotspot' && Number.isFinite(picked.id) && picked.id > 0) {
    return `/hotspots/${picked.id}`;
  }
  if (picked.type === 'article') {
    if (Number.isFinite(picked.id) && picked.id > 0) {
      return `/articles/${picked.id}`;
    }
    if (picked.slug) {
      return `/article/${encodeURIComponent(picked.slug)}`;
    }
  }
  if (picked.url && picked.url.startsWith('/')) {
    const slugMatch = picked.url.match(/^\/articles\/([^/]+)$/);
    if (slugMatch && Number.isNaN(Number(slugMatch[1]))) {
      return `/article/${slugMatch[1]}`;
    }
    return picked.url;
  }
  return null;
};

interface HeatmapCellData {
  date: string;
  count: number;
  articles: number;
  hotspots: number;
  level: 0 | 1 | 2 | 3 | 4;
}

interface HeatmapGridModel {
  weeks: Array<Array<HeatmapCellData | null>>;
  monthLabels: Array<{ colIndex: number; label: string }>;
  totalCount: number;
  activeDays: number;
  maxCount: number;
}

const HEATMAP_LEVEL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-slate-100 dark:bg-slate-800/85 ring-1 ring-inset ring-slate-200/70 dark:ring-slate-700/50',
  1: 'bg-emerald-200 dark:bg-emerald-900/80',
  2: 'bg-emerald-400 dark:bg-emerald-700',
  3: 'bg-emerald-500 dark:bg-emerald-500',
  4: 'bg-emerald-700 dark:bg-emerald-400',
};

const computeHeatmapLevel = (count: number, maxCount: number): 0 | 1 | 2 | 3 | 4 => {
  if (count <= 0) return 0;
  if (maxCount >= 20) {
    if (count <= 2) return 1;
    if (count <= 8) return 2;
    if (count <= 20) return 3;
    return 4;
  }
  if (maxCount <= 4) {
    return Math.min(4, Math.max(1, count)) as 1 | 2 | 3 | 4;
  }
  const scaled = Math.ceil((count / maxCount) * 4);
  return Math.min(4, Math.max(1, scaled)) as 1 | 2 | 3 | 4;
};

const buildHeatmapGrid = (rawHeatmap: ArchivesHeatmapDay[]): HeatmapGridModel => {
  const byDate = new Map<string, ArchivesHeatmapDay>();
  let latestValidDate = '';
  for (const item of rawHeatmap) {
    const ymd = extractYmd(item.date);
    if (!ymd) continue;
    byDate.set(ymd, {
      date: ymd,
      count: Number(item.count || 0),
      articles: Number(item.articles || 0),
      hotspots: Number(item.hotspots || 0),
    });
    if (ymd > latestValidDate) latestValidDate = ymd;
  }

  const endYmd = latestValidDate || formatTodayCst();
  const endDate = parseYmdUtc(endYmd);
  const startDate = new Date(endDate.getTime() - 364 * 86_400_000);

  const days: Array<{ date: string; count: number; articles: number; hotspots: number }> = [];
  let maxCount = 0;
  let totalCount = 0;
  let activeDays = 0;

  for (let i = 0; i < 365; i += 1) {
    const current = new Date(startDate.getTime() + i * 86_400_000);
    const ymd = toYmdUtc(current);
    const hit = byDate.get(ymd);
    const count = hit ? hit.count : 0;
    const articles = hit ? hit.articles : 0;
    const hotspots = hit ? hit.hotspots : 0;
    if (count > maxCount) maxCount = count;
    if (count > 0) {
      totalCount += count;
      activeDays += 1;
    }
    days.push({ date: ymd, count, articles, hotspots });
  }

  const leadingEmpty = startDate.getUTCDay(); // 0 = Sun
  const padded: Array<HeatmapCellData | null> = [
    ...Array.from({ length: leadingEmpty }, () => null),
    ...days.map((d) => ({
      ...d,
      level: computeHeatmapLevel(d.count, maxCount),
    })),
  ];

  const weeks: Array<Array<HeatmapCellData | null>> = [];
  for (let idx = 0; idx < padded.length; idx += 7) {
    const col = padded.slice(idx, idx + 7);
    while (col.length < 7) col.push(null);
    weeks.push(col);
  }

  const monthLabels: Array<{ colIndex: number; label: string }> = [];
  let lastMonth = '';
  let lastCol = -10;
  weeks.forEach((col, colIndex) => {
    const firstValid = col.find((c) => c !== null);
    if (!firstValid) return;
    const ym = firstValid.date.slice(0, 7);
    if (ym !== lastMonth) {
      if (colIndex - lastCol >= 3) {
        const monthNum = Number(ym.slice(5, 7));
        const label = monthNum === 1 ? `${ym.slice(0, 4)}` : `${monthNum}月`;
        monthLabels.push({ colIndex, label });
        lastCol = colIndex;
      }
      lastMonth = ym;
    }
  });

  return { weeks, monthLabels, totalCount, activeDays, maxCount };
};

interface ContributionHeatmapCardProps {
  heatmap: ArchivesHeatmapDay[];
  years: ArchivesYearBucket[];
  loading: boolean;
  dateFilter: DateFilter;
  onSelectDay: (day: HeatmapCellData) => void;
  onSelectYear: (year: number | null) => void;
  onClearFilter: () => void;
}

const ContributionHeatmapCard: React.FC<ContributionHeatmapCardProps> = ({
  heatmap,
  years,
  loading,
  dateFilter,
  onSelectDay,
  onSelectYear,
  onClearFilter,
}) => {
  const [hovered, setHovered] = useState<{ cell: HeatmapCellData; colIndex: number } | null>(null);
  const grid = useMemo(() => buildHeatmapGrid(heatmap), [heatmap]);

  const monthLabelMap = useMemo(() => {
    const map = new Map<number, string>();
    grid.monthLabels.forEach((m) => map.set(m.colIndex, m.label));
    return map;
  }, [grid.monthLabels]);

  const isCellSelected = (cell: HeatmapCellData): boolean => {
    if (!dateFilter) return false;
    if (dateFilter.mode === 'day') return cell.date === dateFilter.date;
    if (dateFilter.mode === 'month') return cell.date.startsWith(dateFilter.month);
    return cell.date.startsWith(`${dateFilter.year}-`);
  };

  return (
    <section
      aria-label="365 天创作活跃热力图"
      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 min-w-0 overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <Calendar className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>365 天创作活跃热力图</span>
          </h2>
          {!loading && (
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              近一年累计发布{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                {grid.totalCount.toLocaleString('zh-CN')}
              </strong>{' '}
              篇 · 活跃{' '}
              <strong className="font-semibold text-slate-800 dark:text-slate-200">
                {grid.activeDays}
              </strong>{' '}
              天
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
          <span className="sm:hidden text-slate-400 dark:text-slate-500 mr-1">左右滑动 →</span>
          <span>少</span>
          <div className="flex items-center gap-1" aria-hidden="true">
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span
                key={lvl}
                className={`inline-block w-2.5 h-2.5 rounded-[2.5px] ${HEATMAP_LEVEL_CLASSES[lvl]}`}
              />
            ))}
          </div>
          <span>多</span>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-[118px] w-full rounded-xl" />
          <div className="flex gap-2">
            <Skeleton className="h-7 w-20 rounded-lg" />
            <Skeleton className="h-7 w-24 rounded-lg" />
            <Skeleton className="h-7 w-24 rounded-lg" />
          </div>
        </div>
      ) : (
        <>
          <div className="relative max-w-full overflow-x-auto pb-2 -mx-1 px-1 custom-scrollbar">
            <div className="inline-flex flex-col min-w-max">
              {/* 月份标签行 */}
              <div className="flex items-end mb-1.5 pl-6">
                {grid.weeks.map((_, colIdx) => {
                  const label = monthLabelMap.get(colIdx);
                  return (
                    <div
                      key={colIdx}
                      className="w-[14px] sm:w-[15px] shrink-0 text-[10px] leading-none text-slate-400 dark:text-slate-500 select-none overflow-visible whitespace-nowrap"
                    >
                      {label || ''}
                    </div>
                  );
                })}
              </div>

              {/* 周一/三/五标签 + 53周 × 7天方格 */}
              <div className="flex items-start gap-1.5">
                <div className="grid grid-rows-7 gap-[3px] w-4 text-[10px] text-slate-400 dark:text-slate-500 select-none pt-[1px]">
                  <span className="h-[11px] sm:h-[12px] leading-[11px]" />
                  <span className="h-[11px] sm:h-[12px] leading-[11px]">一</span>
                  <span className="h-[11px] sm:h-[12px] leading-[11px]" />
                  <span className="h-[11px] sm:h-[12px] leading-[11px]">三</span>
                  <span className="h-[11px] sm:h-[12px] leading-[11px]" />
                  <span className="h-[11px] sm:h-[12px] leading-[11px]">五</span>
                  <span className="h-[11px] sm:h-[12px] leading-[11px]" />
                </div>

                <div
                  className="flex gap-[3px]"
                  onMouseLeave={() => setHovered(null)}
                >
                  {grid.weeks.map((week, colIndex) => (
                    <div key={colIndex} className="grid grid-rows-7 gap-[3px]">
                      {week.map((cell, rowIndex) => {
                        if (!cell) {
                          return (
                            <span
                              key={`empty-${colIndex}-${rowIndex}`}
                              className="w-[11px] h-[11px] sm:w-[12px] sm:h-[12px]"
                              aria-hidden="true"
                            />
                          );
                        }
                        const selected = isCellSelected(cell);
                        const isHovered = hovered?.cell.date === cell.date;
                        const tooltipAlign =
                          colIndex < 8
                            ? 'left-0'
                            : colIndex > grid.weeks.length - 9
                              ? 'right-0'
                              : 'left-1/2 -translate-x-1/2';
                        const tooltipVertical =
                          rowIndex < 3 ? 'top-full mt-2' : 'bottom-full mb-2';

                        return (
                          <div key={cell.date} className="relative">
                            <button
                              type="button"
                              onMouseEnter={() => setHovered({ cell, colIndex })}
                              onFocus={() => setHovered({ cell, colIndex })}
                              onBlur={() => setHovered((prev) => (prev?.cell.date === cell.date ? null : prev))}
                              onClick={() => onSelectDay(cell)}
                              aria-label={`${cell.date}：共 ${cell.count} 篇（文章 ${cell.articles}，热点 ${cell.hotspots}）`}
                              className={`block w-[11px] h-[11px] sm:w-[12px] sm:h-[12px] rounded-[2.5px] transition-transform duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${HEATMAP_LEVEL_CLASSES[cell.level]} ${
                                selected
                                  ? 'ring-2 ring-sky-500 dark:ring-sky-400 scale-110 z-10'
                                  : cell.count > 0
                                    ? 'hover:scale-125 cursor-pointer'
                                    : 'hover:ring-1 hover:ring-slate-400 dark:hover:ring-slate-500 cursor-pointer'
                              }`}
                            />
                            {isHovered && (
                              <div
                                role="tooltip"
                                className={`pointer-events-none hidden sm:block absolute ${tooltipVertical} ${tooltipAlign} z-30 w-max rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-900 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] text-white shadow-lg`}
                              >
                                <div className="font-semibold tabular-nums text-slate-100">
                                  {cell.date}
                                  <span className="ml-1.5 text-emerald-300">
                                    {cell.count > 0 ? `${cell.count} 篇` : '无更新'}
                                  </span>
                                </div>
                                <div className="text-slate-300 tabular-nums mt-0.5">
                                  原创文章 {cell.articles} · AI 热点 {cell.hotspots}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 实时详情条 & 年度快捷跳转 */}
          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums min-h-[20px] flex items-center gap-2">
              {hovered ? (
                <>
                  <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
                  <span className="font-medium text-slate-800 dark:text-slate-200">
                    {hovered.cell.date}
                  </span>
                  <span>
                    共 {hovered.cell.count} 篇（文章 {hovered.cell.articles} · 热点 {hovered.cell.hotspots}）
                  </span>
                </>
              ) : (
                <span>点击任意活跃日期或年份，快速定位时间轴归档</span>
              )}
            </div>

            {years.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onClearFilter();
                    onSelectYear(null);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                    !dateFilter
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-slate-50 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                  }`}
                >
                  全部年份
                </button>
                {years.map((bucket) => {
                  const active = dateFilter?.mode === 'year' && dateFilter.year === bucket.year;
                  return (
                    <button
                      key={bucket.year}
                      type="button"
                      onClick={() => onSelectYear(active ? null : bucket.year)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors tabular-nums ${
                        active
                          ? 'bg-sky-50 text-sky-700 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <span>{bucket.year}</span>
                      <span
                        className={`text-[11px] ${
                          active ? 'text-sky-600 dark:text-sky-300' : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {bucket.total}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};

const Archives: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();
  const contentRef = useRef<HTMLDivElement | null>(null);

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

  // 初始并发拉取轻量概览 + 文章 + 热点元信息 + 日报索引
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

  // 用 ref 追踪组件挂载状态与各板块 in-flight 状态，避免把 *Loading 放进 useEffect 依赖数组导致 cleanup 误杀请求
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

  // 按需懒加载：教学专栏路径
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

  // 按需懒加载：AI 日报主题聚合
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

  // 按需懒加载：Prompt 提示词库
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

  // 按需懒加载：社区精华讨论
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

  // 热点分组按需请求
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

  // 切换到热点「按时间」时自动加载第一个可见月份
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

  // 热点即时搜索（服务端防抖，不拉全表）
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

  // 点击热力图单日时，精确按日拉取当日热点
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

  // 手气不错 · 随机漫游
  const handleRandomPick = async () => {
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
  };

  // 热力图点击交互：跳转到对应日/月时间轴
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
        if (!monthGroups[month]?.loaded && !monthGroups[month]?.loading) {
          void loadMonthGroup(month, 1);
        }
      } else if (cell.articles > 0) {
        setActiveTab('articles');
        setArticleView('timeline');
      } else {
        // 无更新日：若当前在热点则看该月热点，否则看文章时间轴
        if (activeTab === 'hotspots') {
          setHotspotView('time');
          setOpenHotspotMonths((prev) => ({ ...prev, [month]: true }));
          if (!monthGroups[month]?.loaded && !monthGroups[month]?.loading) {
            void loadMonthGroup(month, 1);
          }
        } else {
          setActiveTab('articles');
          setArticleView('timeline');
        }
      }

      scrollToContent();
    },
    [activeTab, dateFilter, loadMonthGroup, monthGroups, scrollToContent, setActiveTab],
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

  // 计算年度分桶降级数据（若概览尚未返回）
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

  // 6 域计数（优先用 archives-overview，缺失时用已加载接口无缝兜底）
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
      (articlesCount +
        (hotspotsCount ?? 0) +
        (promptsCount ?? 0) +
        (forumCount ?? 0) +
        (dailyCount ?? 0));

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

  // 1. 原创文章过滤 + 分组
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

  // 3. 教学专栏过滤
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

  // 4. AI 日报过滤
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

  // 5. Prompt 过滤 + 7 类分组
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

  // 6. 社区精华讨论过滤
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

  // 交互切换函数
  const toggleArticleTag = (name: string) => {
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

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

  const toggleTrack = (seriesKey: string) => {
    setExpandedTracks((prev) => {
      const next = new Set(prev);
      if (next.has(seriesKey)) next.delete(seriesKey);
      else next.add(seriesKey);
      return next;
    });
  };

  const toggleDailyTopicGroup = (label: string) => {
    setOpenDailyTopicGroups((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  const toggleDailyTopicExpand = (label: string) => {
    setExpandedDailyTopics((prev) => {
      const next = new Set(prev);
      if (next.has(label)) next.delete(label);
      else next.add(label);
      return next;
    });
  };

  const handleCopyPrompt = async (prompt: Prompt, e: React.MouseEvent) => {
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
  };

  const getTabCount = (key: ArchiveTab): number | null => {
    switch (key) {
      case 'articles':
        return domainCounts.articles;
      case 'hotspots':
        return domainCounts.hotspots;
      case 'curriculum':
        return domainCounts.curriculum;
      case 'ai-daily':
        return domainCounts.daily;
      case 'prompts':
        return domainCounts.prompts;
      case 'forum':
        return domainCounts.forum;
    }
  };

  const searchPlaceholder: Record<ArchiveTab, string> = {
    articles: '即时搜索文章标题、摘要、分类或标签…',
    hotspots: '实时检索全站 AI 热点精读标题与关键词…',
    curriculum: '搜索教学专栏名称、方向或讲次标题…',
    'ai-daily': '筛选近 30 天 AI 日报主题、新闻或日期…',
    prompts: '即时过滤 Prompt 标题、描述、正文或分类…',
    forum: '检索社区讨论标题、板块或作者…',
  };

  const renderHotspotRow = (h: HotTopicListItem) => (
    <button
      key={h.id}
      type="button"
      onMouseEnter={() => prefetchHotspotDetail(h.id)}
      onFocus={() => prefetchHotspotDetail(h.id)}
      onClick={() => navigate(`/hotspots/${h.id}`)}
      className="cv-auto-compact w-full flex items-start gap-2.5 sm:gap-3 py-3 px-2 sm:px-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/70 transition-colors text-left group min-w-0"
    >
      <span className="shrink-0 mt-0.5 text-xs font-mono text-slate-400 dark:text-slate-500 tabular-nums w-11">
        {formatDateShort(h.topic_date || h.published_at)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-sm font-semibold text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors line-clamp-1">
            {h.title}
          </span>
        </div>
        {h.summary && (
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
            {h.summary}
          </p>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {h.primary_category && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70">
              {h.primary_category}
            </span>
          )}
          {typeof h.review_score === 'number' && h.review_score > 0 && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium tabular-nums bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25">
              评审 {h.review_score}
            </span>
          )}
          {h.series_title && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/25">
              {h.series_title}
            </span>
          )}
        </div>
      </div>
      <span className="shrink-0 mt-0.5 inline-flex items-center gap-1 text-xs text-slate-400 dark:text-slate-500 tabular-nums">
        <Flame className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500" />
        {formatCompactNumber(h.heat_score)}
      </span>
    </button>
  );

  return (
    <div className="max-w-6xl mx-auto px-3.5 sm:px-6 py-6 sm:py-12 md:py-14 space-y-5 sm:space-y-6 fade-up">
      {/* ===== 顶部 Hero & 核心控制 ===== */}
      <header className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-7">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div className="space-y-2 min-w-0">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-[11px] font-mono font-semibold tracking-wider text-slate-600 dark:text-slate-300 uppercase">
              <Archive className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>KNOWLEDGE ARCHIVE</span>
            </div>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
              知识档案馆
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-2xl leading-relaxed">
              全站六大知识域统一索引与 365 天创作脉络——涵盖原创文章、AI 热点精读、系统教学专栏、滚动日报、Prompt 提示词与社区精华讨论。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
            <Link
              to="/constellation"
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 no-underline hover:no-underline transition-colors whitespace-nowrap"
            >
              <Network className="w-4 h-4 text-sky-500 shrink-0" />
              <span>神经星图</span>
            </Link>
            <Link
              to="/lab"
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-600 dark:hover:text-indigo-400 no-underline hover:no-underline transition-colors whitespace-nowrap"
            >
              <FlaskConical className="w-4 h-4 text-indigo-500 shrink-0" />
              <span>实验室</span>
            </Link>
            <Link
              to="/observatory"
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs sm:text-sm font-semibold border border-slate-200/90 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-emerald-400 hover:text-emerald-600 dark:hover:text-emerald-400 no-underline hover:no-underline transition-colors whitespace-nowrap"
            >
              <Activity className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>观测台</span>
            </Link>
            <button
              type="button"
              onClick={handleRandomPick}
              disabled={randomLoading}
              className="w-full sm:w-auto shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 transition-colors disabled:opacity-60 shadow-sm"
            >
              <Shuffle className={`w-4 h-4 ${randomLoading ? 'animate-spin' : ''}`} />
              <span>{randomLoading ? '正在抽取…' : '手气不错 · 随机漫游'}</span>
            </button>
          </div>
        </div>

        {/* 4 张清晰 KPI 统计卡 */}
        <div className="mt-5 sm:mt-6 grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
          {/* KPI 1: 全站知识总量 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4 min-w-0">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">全站知识总量</span>
              <Layers className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            </div>
            <div className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {overviewLoading && !overview && articlesLoading ? (
                <Skeleton className="h-7 w-20" />
              ) : (
                domainCounts.total.toLocaleString('zh-CN')
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
              6 大知识域持续沉淀
            </div>
          </div>

          {/* KPI 2: 原创文章 & 教学专栏 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4 min-w-0">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">原创文章 &amp; 专栏</span>
              <FileText className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            </div>
            <div className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {overviewLoading && articlesLoading ? (
                <Skeleton className="h-7 w-16" />
              ) : (
                domainCounts.articles.toLocaleString('zh-CN')
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              教学专栏 {domainCounts.curriculum ?? '—'} 讲 · 标签 {tags.length} 个
            </div>
          </div>

          {/* KPI 3: AI 热点精读 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4 min-w-0">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">AI 热点精读</span>
              <TrendingUp className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            </div>
            <div className="mt-2 text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
              {overviewLoading && hotspotMetaLoading ? (
                <Skeleton className="h-7 w-20" />
              ) : (
                (domainCounts.hotspots ?? 0).toLocaleString('zh-CN')
              )}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {hotspotThemeCounts.length > 0
                ? `${hotspotThemeCounts.length} 个归一主题 · ${hotspotMonthCounts.length} 个归档月`
                : '按主题与年月懒加载'}
            </div>
          </div>

          {/* KPI 4: 365天活跃 & 连续创作 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 sm:p-4 min-w-0">
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="truncate">365 天活跃 / 连续</span>
              <Flame className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>
            <div className="mt-2 flex items-baseline gap-1.5 sm:gap-2">
              {overviewLoading && !overview ? (
                <Skeleton className="h-7 w-24" />
              ) : (
                <>
                  <span className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white tabular-nums">
                    {overview?.active_days_365 ?? 0}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400">天活跃</span>
                </>
              )}
            </div>
            <div className="mt-1 text-[11px] text-emerald-700 dark:text-emerald-400 tabular-nums truncate font-medium">
              {overviewLoading && !overview
                ? '统计中…'
                : `当前连续创作 ${overview?.streak_days ?? 0} 天`}
            </div>
          </div>
        </div>
      </header>

      {/* ===== GitHub 风格 365 天贡献热力图 ===== */}
      <ContributionHeatmapCard
        heatmap={overview?.heatmap || []}
        years={effectiveYears}
        loading={overviewLoading && !overview}
        dateFilter={dateFilter}
        onSelectDay={handleHeatmapSelectDay}
        onSelectYear={handleSelectYear}
        onClearFilter={() => setDateFilter(null)}
      />

      {/* ===== 统一即时搜索 + 6 大知识域 Tab ===== */}
      <div ref={contentRef} className="scroll-mt-20 space-y-5 min-w-0">
        <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 sm:p-4 space-y-3.5 min-w-0">
          {/* 即时搜索框 */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={searchPlaceholder[activeTab]}
              aria-label="搜索知识档案馆"
              className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:bg-white dark:focus:bg-slate-950 focus:border-sky-400 dark:focus:border-sky-500 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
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
              const active = activeTab === tab.key;
              const count = getTabCount(tab.key);
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.key)}
                  onMouseEnter={() => prefetchArchiveTab(tab.key)}
                  onFocus={() => prefetchArchiveTab(tab.key)}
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
        {dateFilter && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/70 dark:bg-sky-500/10 px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-sky-900 dark:text-sky-200">
              <Calendar className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
              <span className="font-medium tabular-nums">
                {dateFilter.mode === 'day'
                  ? `已按日期筛选：${dateFilter.date}`
                  : dateFilter.mode === 'month'
                    ? `已按月份筛选：${dateFilter.month}`
                    : `已按年份筛选：${dateFilter.year} 年`}
              </span>
              {activeTab !== 'articles' && activeTab !== 'hotspots' && (
                <span className="text-sky-700/80 dark:text-sky-300/80">
                  （时间筛选作用于「原创文章」与「AI 热点精读」）
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {dateFilter.mode === 'day' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('articles');
                      setArticleView('timeline');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-500/30 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-500/15 font-medium transition-colors"
                  >
                    当日文章
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('hotspots');
                      setHotspotView('time');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-500/30 text-sky-700 dark:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-500/15 font-medium transition-colors"
                  >
                    当日热点
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDateFilter({
                        mode: 'month',
                        month: dateFilter.month,
                        year: dateFilter.year,
                      })
                    }
                    className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-sky-200 dark:border-sky-500/30 text-slate-600 dark:text-slate-300 hover:border-sky-300 font-medium transition-colors"
                  >
                    扩展至 {dateFilter.month}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setDateFilter(null)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium transition-colors"
              >
                <X className="w-3 h-3" />
                清除筛选
              </button>
            </div>
          </div>
        )}

        {/* ==================== 1. 原创文章 ==================== */}
        {activeTab === 'articles' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
                {(
                  [
                    ['folders', '主题标签文件夹'],
                    ['timeline', '年度时间轴'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setArticleView(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      articleView === key
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                匹配 {filteredArticles.length} 篇原创文章
              </span>
            </div>

            {articlesLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
              </div>
            ) : filteredArticles.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
                <FileText className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  没有找到符合条件的原创文章
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  尝试调整关键词或清除顶部时间筛选
                </p>
              </div>
            ) : articleView === 'folders' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {articleFolders.map((folder) => {
                  const isExpanded = expandedTags.has(folder.name) || Boolean(normalizedQuery);
                  const visibleItems = isExpanded
                    ? folder.items
                    : folder.items.slice(0, MAX_FOLDER_PREVIEW);
                  const hasMore = folder.items.length > MAX_FOLDER_PREVIEW && !normalizedQuery;

                  return (
                    <div
                      key={folder.key}
                      className="cv-auto-compact rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors flex flex-col min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2 pb-3 mb-2 border-b border-slate-100 dark:border-slate-800/80">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/70 flex items-center justify-center shrink-0">
                            <Folder className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                          </span>
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {folder.name}
                          </h3>
                        </div>
                        <span className="shrink-0 text-xs font-medium px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                          {folder.items.length} 篇
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100 dark:divide-slate-800/70 flex-1">
                        {visibleItems.map((article) => (
                          <button
                            key={article.id}
                            type="button"
                            onMouseEnter={() => prefetchArticleDetail(article.id)}
                            onFocus={() => prefetchArticleDetail(article.id)}
                            onClick={() => navigate(`/articles/${article.id}`)}
                            className="cv-auto-compact w-full flex items-center gap-2.5 py-2.5 px-2 sm:-mx-2 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-left group min-w-0"
                          >
                            <span className="shrink-0 text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums w-11">
                              {formatDateShort(article.published_at)}
                            </span>
                            <span className="flex-1 min-w-0 text-sm text-slate-700 dark:text-slate-200 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate transition-colors">
                              {article.title}
                            </span>
                            <span className="shrink-0 hidden sm:inline-flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                              <span className="inline-flex items-center gap-0.5">
                                <Eye className="w-3 h-3" />
                                {formatCompactNumber(article.view_count)}
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>

                      {hasMore && (
                        <button
                          type="button"
                          onClick={() => toggleArticleTag(folder.name)}
                          className="mt-3 w-full py-2 rounded-xl text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          {isExpanded ? '收起列表' : `展开全部 ${folder.items.length} 篇`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              /* 年度时间轴 */
              <div className="space-y-5">
                {articleTimeline.map((yearGroup) => (
                  <div
                    key={yearGroup.year}
                    className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                  >
                    <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 flex items-center justify-between">
                      <h3 className="text-base font-bold text-slate-900 dark:text-white tabular-nums">
                        {yearGroup.year}
                      </h3>
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                        共 {yearGroup.total} 篇
                      </span>
                    </div>
                    <div className="p-3.5 sm:p-5 space-y-5">
                      {yearGroup.months.map((monthGroup) => (
                        <div key={monthGroup.month}>
                          <div className="text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums mb-2 flex items-center gap-2">
                            <span className="w-2 h-2 rounded-full bg-sky-500" />
                            <span>{monthGroup.month}</span>
                            <span className="text-slate-400 dark:text-slate-500">
                              ({monthGroup.items.length})
                            </span>
                          </div>
                          <div className="ml-1 pl-3 sm:pl-4 border-l border-slate-200/80 dark:border-slate-800 space-y-1">
                            {monthGroup.items.map((article) => (
                              <button
                                key={article.id}
                                type="button"
                                onMouseEnter={() => prefetchArticleDetail(article.id)}
                                onFocus={() => prefetchArticleDetail(article.id)}
                                onClick={() => navigate(`/articles/${article.id}`)}
                                className="cv-auto-compact w-full flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 py-2.5 px-2 sm:px-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-left group min-w-0"
                              >
                                <span className="shrink-0 text-xs font-mono text-slate-400 dark:text-slate-500 tabular-nums w-12">
                                  {formatDateShort(article.published_at)}
                                </span>
                                <span className="flex-1 min-w-0 text-sm font-medium text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate transition-colors">
                                  {article.title}
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  {article.category && (
                                    <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                      {article.category}
                                    </span>
                                  )}
                                  {article.read_time_minutes ? (
                                    <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                      <Clock className="w-3 h-3" />
                                      {article.read_time_minutes}m
                                    </span>
                                  ) : null}
                                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                    <Eye className="w-3 h-3" />
                                    {formatCompactNumber(article.view_count)}
                                  </span>
                                  <span className="hidden sm:inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                    <Heart className="w-3 h-3" />
                                    {formatCompactNumber(article.like_count)}
                                  </span>
                                </div>
                              </button>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ==================== 2. AI 热点精读 ==================== */}
        {activeTab === 'hotspots' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
                {(
                  [
                    ['theme', 'LLM 归一主题'],
                    ['time', '年月时间轴'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setHotspotView(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      hotspotView === key
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {normalizedQuery
                  ? `全站检索命中 ${hotspotSearchTotal} 条`
                  : hotspotView === 'theme'
                    ? '点击主题分组按需懒加载，零全表拉取'
                    : '按专题日期归月，点击按需懒加载'}
              </span>
            </div>

            {/* 单日精确结果面板（点击热力图具体某日时展示） */}
            {dateFilter?.mode === 'day' && !normalizedQuery && dayHotspots && (
              <div className="rounded-2xl border border-sky-200/80 dark:border-sky-500/30 bg-white dark:bg-slate-900 overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-sky-50/50 dark:bg-sky-500/10 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                    <Calendar className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                    <span>{dayHotspots.date} 当日热点精读</span>
                  </div>
                  <span className="text-xs font-medium text-sky-700 dark:text-sky-300 tabular-nums">
                    {dayHotspots.loading ? '加载中…' : `${dayHotspots.total} 篇`}
                  </span>
                </div>
                <div className="p-3 sm:p-4">
                  {dayHotspots.loading ? (
                    <ListSkeleton rows={2} />
                  ) : dayHotspots.items.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      当日暂无已发布热点精读，可点击上方「扩展至 {dateFilter.month}」浏览整月归档。
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {dayHotspots.items.map(renderHotspotRow)}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 即时搜索模式 */}
            {normalizedQuery ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5">
                {hotspotSearchLoading ? (
                  <ListSkeleton rows={3} />
                ) : hotspotSearchItems.length === 0 ? (
                  <div className="py-10 text-center">
                    <Search className="w-7 h-7 text-slate-300 dark:text-slate-600 mx-auto mb-2.5" />
                    <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                      未找到包含「{searchQuery.trim()}」的热点精读
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {hotspotSearchItems.map(renderHotspotRow)}
                  </div>
                )}
              </div>
            ) : hotspotMetaLoading && !hotspotMeta ? (
              <ListSkeleton rows={4} />
            ) : hotspotView === 'theme' ? (
              hotspotThemeCounts.length === 0 ? (
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
                  暂无按主题归档的热点，请切换「年月时间轴」视图查看。
                </div>
              ) : (
                <div className="space-y-3">
                  {hotspotThemeCounts.map(({ name: theme, count }) => {
                    const groupOpen = openHotspotThemes.has(theme);
                    const state = themeGroups[theme];
                    const items = state?.items || [];
                    const hasMore = Boolean(state?.loaded && items.length < state.total);
                    return (
                      <div
                        key={theme}
                        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => toggleHotspotTheme(theme)}
                          aria-expanded={groupOpen}
                          className={`w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                            groupOpen ? 'border-b border-slate-100 dark:border-slate-800' : ''
                          }`}
                        >
                          <span className="flex items-center gap-2.5 text-sm sm:text-base font-semibold text-slate-900 dark:text-white min-w-0">
                            <ChevronDown
                              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                                groupOpen ? 'rotate-0' : '-rotate-90'
                              }`}
                            />
                            <TagIcon className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                            <span className="truncate">{theme}</span>
                          </span>
                          <span className="shrink-0 text-xs font-medium px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                            {count} 篇
                          </span>
                        </button>
                        {groupOpen && (
                          <div className="p-3 sm:p-4">
                            {state?.loading && items.length === 0 ? (
                              <ListSkeleton rows={2} />
                            ) : items.length === 0 ? (
                              <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                                暂无条目
                              </div>
                            ) : (
                              <>
                                <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                                  {items.map(renderHotspotRow)}
                                </div>
                                {hasMore && (
                                  <button
                                    type="button"
                                    disabled={state?.loading}
                                    onClick={() => loadThemeGroup(theme, (state?.page || 1) + 1)}
                                    className="mt-3 w-full py-2 rounded-xl text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                                  >
                                    {state?.loading
                                      ? '正在加载更多…'
                                      : `加载更多（已显示 ${items.length} / ${state?.total || count}）`}
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            ) : filteredHotspotMonths.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
                当前时间范围内暂无已发布热点
              </div>
            ) : (
              <div className="space-y-3">
                {filteredHotspotMonths.map(({ month, count }) => {
                  const open = !!openHotspotMonths[month];
                  const state = monthGroups[month];
                  const items = state?.items || [];
                  const hasMore = Boolean(state?.loaded && items.length < state.total);
                  return (
                    <div
                      key={month}
                      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleHotspotMonth(month)}
                        aria-expanded={open}
                        className={`w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                          open ? 'border-b border-slate-100 dark:border-slate-800' : ''
                        }`}
                      >
                        <span className="flex items-center gap-2.5 text-sm sm:text-base font-semibold text-slate-900 dark:text-white tabular-nums">
                          <ChevronDown
                            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                              open ? 'rotate-0' : '-rotate-90'
                            }`}
                          />
                          <Calendar className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                          <span>{month}</span>
                        </span>
                        <span className="shrink-0 text-xs font-medium px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                          {count} 篇
                        </span>
                      </button>
                      {open && (
                        <div className="p-3 sm:p-4">
                          {state?.loading && items.length === 0 ? (
                            <ListSkeleton rows={2} />
                          ) : items.length === 0 ? (
                            <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                              本月暂无条目
                            </div>
                          ) : (
                            <>
                              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                                {items.map(renderHotspotRow)}
                              </div>
                              {hasMore && (
                                <button
                                  type="button"
                                  disabled={state?.loading}
                                  onClick={() => loadMonthGroup(month, (state?.page || 1) + 1)}
                                  className="mt-3 w-full py-2 rounded-xl text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                                >
                                  {state?.loading
                                    ? '正在加载更多…'
                                    : `加载更多（已显示 ${items.length} / ${state?.total || count}）`}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ==================== 3. 教学专栏路径 ==================== */}
        {activeTab === 'curriculum' && (
          <section className="space-y-4">
            {learningLoading ? (
              <ListSkeleton rows={4} />
            ) : !learningOverview || filteredTracks.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
                <GraduationCap className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {normalizedQuery ? '没有匹配的教学专栏或讲次' : '教学专栏路径正在筹备中'}
                </p>
              </div>
            ) : (
              <>
                {/* 总进度条 */}
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <GraduationCap className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>一期 AI 系统教学路径</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      共 {learningOverview.total_tracks} 条体系化专栏，按讲次从原理到工程循序渐进
                    </p>
                  </div>
                  <div className="w-full sm:w-64 space-y-1.5">
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-slate-500 dark:text-slate-400">总更新进度</span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {learningOverview.published_lessons} / {learningOverview.total_lessons} 讲
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-300"
                        style={{
                          width: `${
                            learningOverview.total_lessons > 0
                              ? Math.min(
                                  100,
                                  Math.round(
                                    (learningOverview.published_lessons /
                                      learningOverview.total_lessons) *
                                      100,
                                  ),
                                )
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* 5 条专栏卡片 */}
                <div className="space-y-3">
                  {filteredTracks.map((track) => {
                    const isExpanded =
                      expandedTracks.has(track.series_key) || Boolean(normalizedQuery);
                    const pct =
                      track.total_lessons > 0
                        ? Math.min(100, Math.round((track.published_count / track.total_lessons) * 100))
                        : 0;
                    const diff = getDifficultyMeta(track.difficulty_level);

                    return (
                      <div
                        key={track.series_key}
                        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => toggleTrack(track.series_key)}
                          aria-expanded={isExpanded}
                          className={`w-full p-4 sm:p-5 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors ${
                            isExpanded ? 'border-b border-slate-100 dark:border-slate-800' : ''
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <ChevronDown
                                  className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                                    isExpanded ? 'rotate-0' : '-rotate-90'
                                  }`}
                                />
                                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                                  {track.title}
                                </h3>
                                {track.primary_category && (
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                                    {track.primary_category}
                                  </span>
                                )}
                                {diff && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${diff.cls}`}
                                  >
                                    {diff.text}
                                  </span>
                                )}
                                {track.beginner_friendly && (
                                  <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25">
                                    新手友好
                                  </span>
                                )}
                                {track.completed && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                                    <CheckCircle2 className="w-3 h-3" />
                                    已完结
                                  </span>
                                )}
                              </div>
                              {(track.subtitle || track.description) && (
                                <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 pl-6 line-clamp-2">
                                  {track.subtitle || track.description}
                                </p>
                              )}
                            </div>

                            <div className="pl-6 sm:pl-0 sm:w-44 shrink-0 space-y-1.5">
                              <div className="flex items-center justify-between text-xs tabular-nums">
                                <span className="text-slate-500 dark:text-slate-400">
                                  {track.published_count} / {track.total_lessons} 讲
                                </span>
                                <span className="font-semibold text-slate-800 dark:text-slate-200">
                                  {pct}%
                                </span>
                              </div>
                              <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full bg-sky-600 dark:bg-sky-400 transition-all duration-300"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="p-3 sm:p-4 bg-slate-50/40 dark:bg-slate-950/30">
                            {!track.lessons || track.lessons.length === 0 ? (
                              <div className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
                                本专栏讲次正在陆续发布中，敬请期待。
                              </div>
                            ) : (
                              <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                                {track.lessons.map((lesson, idx) => {
                                  const lessonDiff = getDifficultyMeta(lesson.difficulty_level);
                                  return (
                                    <Link
                                      key={lesson.id}
                                      to={`/hotspots/${lesson.id}`}
                                      onMouseEnter={() => prefetchHotspotDetail(lesson.id)}
                                      onFocus={() => prefetchHotspotDetail(lesson.id)}
                                      className="cv-auto-compact flex items-center gap-2.5 sm:gap-3 py-2.5 px-2.5 sm:px-3 rounded-xl hover:bg-white dark:hover:bg-slate-900 transition-colors group min-w-0"
                                    >
                                      <span className="shrink-0 text-[11px] font-mono font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                                        第 {lesson.lesson_order ?? idx + 1} 讲
                                      </span>
                                      <span className="flex-1 min-w-0 text-sm font-medium text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate transition-colors">
                                        {lesson.title}
                                      </span>
                                      {lessonDiff && (
                                        <span
                                          className={`shrink-0 hidden sm:inline-flex px-2 py-0.5 rounded-md text-[11px] border ${lessonDiff.cls}`}
                                        >
                                          {lessonDiff.text}
                                        </span>
                                      )}
                                    </Link>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        )}

        {/* ==================== 4. AI 日报 ==================== */}
        {activeTab === 'ai-daily' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
                {(
                  [
                    ['theme', '按主题聚合'],
                    ['date', '按日期归档'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDailyView(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                      dailyView === key
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                滚动保留近 30 天 AI 行业快讯与精选
              </span>
            </div>

            {dailyLoading ? (
              <ListSkeleton rows={4} />
            ) : dailyView === 'theme' ? (
              filteredDailyTopics.length === 0 ? (
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
                  {dailyTopics ? '未找到匹配的日报条目' : 'AI 日报主题索引暂时不可用'}
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredDailyTopics.map((topic) => {
                    const groupOpen =
                      openDailyTopicGroups.has(topic.label) || Boolean(normalizedQuery);
                    const expanded =
                      expandedDailyTopics.has(topic.label) || Boolean(normalizedQuery);
                    const display = expanded
                      ? topic.items
                      : topic.items.slice(0, DAILY_TOPIC_PREVIEW);
                    const hasMore = topic.items.length > DAILY_TOPIC_PREVIEW && !normalizedQuery;

                    return (
                      <div
                        key={topic.label}
                        className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => toggleDailyTopicGroup(topic.label)}
                          aria-expanded={groupOpen}
                          className={`w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                            groupOpen ? 'border-b border-slate-100 dark:border-slate-800' : ''
                          }`}
                        >
                          <span className="flex items-center gap-2.5 text-sm sm:text-base font-semibold text-slate-900 dark:text-white min-w-0">
                            <ChevronDown
                              className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                                groupOpen ? 'rotate-0' : '-rotate-90'
                              }`}
                            />
                            <Folder className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                            <span className="truncate">{topic.label}</span>
                          </span>
                          <span className="shrink-0 text-xs font-medium px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                            {topic.count} 条
                          </span>
                        </button>
                        {groupOpen && (
                          <div className="p-3 sm:p-4">
                            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                              {display.map((item, idx) => (
                                <a
                                  key={`${topic.label}-${item.date}-${idx}`}
                                  href={item.sourceUrl || '#'}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="cv-auto-compact flex items-start gap-2.5 sm:gap-3 py-3 px-2 sm:px-2.5 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors text-left group min-w-0"
                                >
                                  <span className="shrink-0 mt-0.5 text-xs font-mono text-slate-400 dark:text-slate-500 tabular-nums w-11">
                                    {item.date.slice(5)}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="text-sm font-medium text-slate-800 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors line-clamp-1">
                                      {item.title}
                                    </div>
                                    {item.summary && (
                                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                                        {item.summary}
                                      </p>
                                    )}
                                  </div>
                                  {item.sourceUrl && (
                                    <ExternalLink className="shrink-0 w-3.5 h-3.5 mt-1 text-slate-300 dark:text-slate-600 group-hover:text-sky-500 transition-colors" />
                                  )}
                                </a>
                              ))}
                            </div>
                            {hasMore && (
                              <button
                                type="button"
                                onClick={() => toggleDailyTopicExpand(topic.label)}
                                className="mt-3 w-full py-2 rounded-xl text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                              >
                                {expanded ? '收起列表' : `查看该主题全部 ${topic.count} 条`}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )
            ) : filteredDailyMonths.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center text-sm text-slate-500 dark:text-slate-400">
                {dailyIndex ? '未找到匹配的日报日期' : 'AI 日报日期索引暂时不可用'}
              </div>
            ) : (
              <div className="space-y-3">
                {filteredDailyMonths.map((month) => {
                  const open = !!openDailyMonths[month.month] || Boolean(normalizedQuery);
                  return (
                    <div
                      key={month.month}
                      className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setOpenDailyMonths((prev) => ({
                            ...prev,
                            [month.month]: !prev[month.month],
                          }))
                        }
                        aria-expanded={open}
                        className={`w-full flex items-center justify-between gap-3 px-4 sm:px-5 py-4 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${
                          open ? 'border-b border-slate-100 dark:border-slate-800' : ''
                        }`}
                      >
                        <span className="flex items-center gap-2.5 text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                          <ChevronDown
                            className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                              open ? 'rotate-0' : '-rotate-90'
                            }`}
                          />
                          <span>{month.label}</span>
                        </span>
                        <span className="shrink-0 text-xs font-medium px-2.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">
                          {month.count} 期
                        </span>
                      </button>
                      {open && (
                        <div className="p-3.5 sm:p-4 grid grid-cols-3 sm:grid-cols-6 md:grid-cols-8 gap-2">
                          {(month.days || []).map((day) => (
                            <Link
                              key={day.path}
                              to={`/ai-daily?p=${encodeURIComponent(day.path)}`}
                              className="text-center rounded-xl border border-slate-200/80 dark:border-slate-800 px-2 py-2.5 text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 hover:border-sky-300 dark:hover:border-sky-600 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-sky-50/50 dark:hover:bg-sky-500/10 transition-colors tabular-nums"
                            >
                              {day.label}
                            </Link>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ==================== 5. Prompt 提示词库 ==================== */}
        {activeTab === 'prompts' && (
          <section className="space-y-4 min-w-0">
            {/* 7 分类快捷筛选 */}
            <div className="flex items-center gap-1.5 max-w-full overflow-x-auto pb-1 custom-scrollbar">
              <button
                type="button"
                onClick={() => setPromptCategoryFilter('All')}
                className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors tabular-nums ${
                  promptCategoryFilter === 'All'
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                全部分类 ({prompts.length})
              </button>
              {PROMPT_CATEGORIES.map((cat) => {
                const active = promptCategoryFilter === cat.key;
                const count = promptCategoryCounts[cat.key];
                return (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setPromptCategoryFilter(cat.key)}
                    className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors tabular-nums ${
                      active
                        ? 'bg-sky-50 text-sky-700 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    {cat.label} ({count})
                  </button>
                );
              })}
            </div>

            {promptsLoading ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
                <CardSkeleton />
              </div>
            ) : groupedPrompts.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
                <Sparkles className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  没有找到匹配的 Prompt 提示词
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {groupedPrompts.map((group) => (
                  <div
                    key={group.key}
                    className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                  >
                    <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {group.label}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                          {group.key}
                        </span>
                        <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400">
                          · {group.desc}
                        </span>
                      </div>
                      <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                        {group.items.length} 条
                      </span>
                    </div>

                    <div className="p-3 sm:p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
                      {group.items.map((prompt) => {
                        const copied = copiedPromptId === prompt.id;
                        const usage = prompt.use_count ?? prompt.usage_count ?? 0;
                        return (
                          <div
                            key={prompt.id}
                            className="cv-auto-compact min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700 p-4 flex flex-col justify-between gap-3 transition-colors"
                          >
                            <div className="space-y-1.5">
                              <Link
                                to={`/prompts/${prompt.id}`}
                                className="block text-sm font-semibold text-slate-900 dark:text-white hover:text-sky-600 dark:hover:text-sky-400 transition-colors line-clamp-1"
                              >
                                {prompt.title}
                              </Link>
                              <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                                {prompt.description || prompt.content}
                              </p>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/80">
                              <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                <span className="inline-flex items-center gap-1">
                                  <Copy className="w-3 h-3" />
                                  {formatCompactNumber(usage)} 次使用
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <Heart className="w-3 h-3" />
                                  {formatCompactNumber(prompt.like_count)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => handleCopyPrompt(prompt, e)}
                                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                                    copied
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                                      : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                                  }`}
                                >
                                  {copied ? (
                                    <>
                                      <Check className="w-3 h-3" />
                                      已复制
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" />
                                      复制
                                    </>
                                  )}
                                </button>
                                <Link
                                  to={`/prompts/${prompt.id}`}
                                  className="px-2.5 py-1 rounded-lg text-xs font-medium text-sky-700 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-500/10 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 transition-colors"
                                >
                                  详情
                                </Link>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ==================== 6. 社区精华讨论 ==================== */}
        {activeTab === 'forum' && (
          <section className="space-y-4 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 max-w-full min-w-0 overflow-x-auto pb-1 custom-scrollbar">
                <button
                  type="button"
                  onClick={() => setForumCategoryId('all')}
                  className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                    forumCategoryId === 'all'
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  全部板块
                </button>
                {forumCategories.map((cat) => {
                  const active = forumCategoryId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setForumCategoryId(cat.id)}
                      className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-sky-50 text-sky-700 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>

              <div className="inline-flex items-center p-1 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0">
                {(
                  [
                    ['all', '全部'],
                    ['solved', '已解决'],
                    ['featured', '精华 / 置顶'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setForumFilterMode(key)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                      forumFilterMode === key
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {forumLoading ? (
              <ListSkeleton rows={4} />
            ) : filteredForumThreads.length === 0 ? (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
                <MessageSquare className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  没有找到符合条件的社区讨论帖
                </p>
                <Link
                  to="/forum"
                  className="inline-flex items-center gap-1.5 mt-3 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                >
                  前往技术社区发帖讨论
                </Link>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
                {filteredForumThreads.map((thread) => (
                  <Link
                    key={thread.id}
                    to={`/forum/threads/${thread.id}`}
                    className="cv-auto-compact flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 sm:px-5 py-4 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors group min-w-0"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {thread.category_name && (
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200/70 dark:border-slate-700/70">
                            {thread.category_name}
                          </span>
                        )}
                        {thread.is_pinned && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-200/70 dark:border-indigo-500/25">
                            <Pin className="w-3 h-3" />
                            置顶
                          </span>
                        )}
                        {thread.is_featured && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-200/70 dark:border-sky-500/25">
                            <Sparkles className="w-3 h-3" />
                            精华
                          </span>
                        )}
                        {thread.is_solved && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/70 dark:border-emerald-500/25">
                            <CheckCircle2 className="w-3 h-3" />
                            已解决
                          </span>
                        )}
                        {thread.is_locked && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                            <Lock className="w-3 h-3" />
                            已锁定
                          </span>
                        )}
                      </div>

                      <div className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors line-clamp-1">
                        {thread.title}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        <span>{thread.author_display_name || thread.author_nickname}</span>
                        <span className="font-mono tabular-nums">
                          {extractYmd(thread.last_post_at || thread.created_at) || '——'}
                        </span>
                      </div>
                    </div>

                    <div className="shrink-0 flex items-center gap-3.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="inline-flex items-center gap-1" title="回复数">
                        <MessageSquare className="w-3.5 h-3.5" />
                        {thread.reply_count}
                      </span>
                      <span className="inline-flex items-center gap-1" title="点赞数">
                        <Heart className="w-3.5 h-3.5" />
                        {thread.like_count}
                      </span>
                      <span className="inline-flex items-center gap-1" title="浏览数">
                        <Eye className="w-3.5 h-3.5" />
                        {formatCompactNumber(thread.view_count)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </section>
        )}
      </div>

      <footer className="pt-8 border-t border-slate-200/70 dark:border-slate-800/80 text-center">
        <p className="text-xs text-slate-400 dark:text-slate-500">
          持续记录与系统沉淀 · {new Date().getFullYear()}
        </p>
      </footer>
    </div>
  );
};

export default Archives;
