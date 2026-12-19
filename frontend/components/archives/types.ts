import React from 'react';
import {
  BookOpen,
  FileText,
  GraduationCap,
  MessageSquare,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { HotTopicListItem } from '../../api/hotspots';
import { PromptCategory } from '../../api/prompts';
import { ArchivesHeatmapDay, RandomPickResponse } from '../../api/stats';

export type ArchiveTab =
  | 'articles'
  | 'hotspots'
  | 'curriculum'
  | 'ai-daily'
  | 'prompts'
  | 'forum';

export type DateFilter =
  | { mode: 'year'; year: number }
  | { mode: 'month'; month: string; year: number }
  | { mode: 'day'; date: string; month: string; year: number }
  | null;

export interface LazyGroupState {
  items: HotTopicListItem[];
  total: number;
  page: number;
  loading: boolean;
  loaded: boolean;
}

export interface HeatmapCellData {
  date: string;
  count: number;
  articles: number;
  hotspots: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface HeatmapGridModel {
  weeks: Array<Array<HeatmapCellData | null>>;
  monthLabels: Array<{ colIndex: number; label: string }>;
  totalCount: number;
  activeDays: number;
  maxCount: number;
}

export interface ArchivesDomainCounts {
  articles: number;
  hotspots: number | null;
  curriculum: number | null;
  daily: number | null;
  prompts: number | null;
  forum: number | null;
  total: number;
}

export const ARCHIVE_TABS: Array<{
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

export const PROMPT_CATEGORIES: Array<{ key: PromptCategory; label: string; desc: string }> = [
  { key: 'Dev', label: '开发工程', desc: '代码架构、调试重构与自动化工具' },
  { key: 'Writing', label: '写作表达', desc: '技术文档、长文润色与结构化叙述' },
  { key: 'Business', label: '商业产品', desc: '需求拆解、竞品分析与增长策略' },
  { key: 'Academic', label: '学术科研', desc: '论文精读、文献综述与实验推演' },
  { key: 'Thinking', label: '思维框架', desc: '第一性原理、复盘建模与决策辅助' },
  { key: 'Growth', label: '个人成长', desc: '学习路径、复盘习惯与知识内化' },
  { key: 'Other', label: '其他场景', desc: '通用效率与创意探索模板' },
];

export const PROMPT_CATEGORY_LABEL: Record<PromptCategory, string> = PROMPT_CATEGORIES.reduce(
  (acc, item) => {
    acc[item.key] = item.label;
    return acc;
  },
  {} as Record<PromptCategory, string>,
);

export const ARCHIVE_SEARCH_PLACEHOLDER: Record<ArchiveTab, string> = {
  articles: '即时搜索文章标题、摘要、分类或标签…',
  hotspots: '实时检索全站 AI 热点精读标题与关键词…',
  curriculum: '搜索教学专栏名称、方向或讲次标题…',
  'ai-daily': '筛选近 30 天 AI 日报主题、新闻或日期…',
  prompts: '即时过滤 Prompt 标题、描述、正文或分类…',
  forum: '检索社区讨论标题、板块或作者…',
};

export const MAX_FOLDER_PREVIEW = 4;
export const HOTSPOT_GROUP_PAGE_SIZE = 30;
export const DAILY_TOPIC_PREVIEW = 8;

export const HEATMAP_LEVEL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'bg-slate-100 dark:bg-slate-800/85 ring-1 ring-inset ring-slate-200/70 dark:ring-slate-700/50',
  1: 'bg-emerald-200 dark:bg-emerald-900/80',
  2: 'bg-emerald-400 dark:bg-emerald-700',
  3: 'bg-emerald-500 dark:bg-emerald-500',
  4: 'bg-emerald-700 dark:bg-emerald-400',
};

export const isArchiveTab = (value: string | null): value is ArchiveTab =>
  value === 'articles' ||
  value === 'hotspots' ||
  value === 'curriculum' ||
  value === 'ai-daily' ||
  value === 'prompts' ||
  value === 'forum';

export const getMonthBounds = (monthValue: string): { from: string; to: string } => {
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

export const extractYmd = (raw?: string | null): string => {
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

export const formatDateShort = (raw?: string | null): string => {
  const ymd = extractYmd(raw);
  return ymd ? ymd.slice(5) : '——';
};

export const formatTodayCst = (): string => {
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

export const getDifficultyMeta = (level?: string | null): { text: string; cls: string } | null => {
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

export const resolveRandomPickPath = (picked: RandomPickResponse): string | null => {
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

export const computeHeatmapLevel = (count: number, maxCount: number): 0 | 1 | 2 | 3 | 4 => {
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

export const buildHeatmapGrid = (rawHeatmap: ArchivesHeatmapDay[]): HeatmapGridModel => {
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
