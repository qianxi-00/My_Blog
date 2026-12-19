/**
 * DevLog 全站学术编年史分析引擎 & 52 周科研活跃热力图 / 文献总目编译器
 * - 100% 纯前端零额外 HTTP 请求
 * - 复用 utils/citations.ts 生成合规 BibTeX 与 Markdown 学术脚注
 * - 强防御日期解析（覆盖跨年、闰年 2024-02-29、非法日期 2025-02-29 剔除与空集安全）
 */

import type { ArchivesHeatmapDay } from '../api/stats';
import {
  DEFAULT_AUTHOR_NAME,
  DEFAULT_SITE_ORIGIN,
  formatBibtex,
  formatMarkdownFootnote,
  normalizeCitationMeta,
} from './citations';

export interface ArchiveChronicleItem {
  id: number | string;
  kind: 'article' | 'hotspot';
  title: string;
  publishedAt?: string | null;
  slug?: string | null;
  url?: string | null;
  summary?: string | null;
  category?: string | null;
  tags?: string[];
  author?: string | null;
  reviewScore?: number | null;
  arxivId?: string | null;
  doi?: string | null;
}

export type ArchiveWindowFilter =
  | { mode: 'year'; year: number }
  | { mode: 'month'; month: string; year?: number }
  | { mode: 'day'; date: string; month?: string; year?: number }
  | { mode: 'week'; startDate: string; endDate: string }
  | null;

export interface ContributionHeatmapCell {
  date: string;
  month: string;
  weekIndex: number;
  dayOfWeek: number;
  weekStart: string;
  weekEnd: string;
  count: number;
  articles: number;
  hotspots: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface ContributionMonthBucket {
  month: string;
  label: string;
  count: number;
  articles: number;
  hotspots: number;
  activeDays: number;
}

export interface ContributionPeakDay {
  date: string;
  count: number;
  articles: number;
  hotspots: number;
}

export interface ContributionHeatmapModel {
  weeks: Array<Array<ContributionHeatmapCell | null>>;
  monthLabels: Array<{ colIndex: number; month: string; label: string }>;
  monthBuckets: ContributionMonthBucket[];
  startDate: string;
  endDate: string;
  totalCount: number;
  totalArticles: number;
  totalHotspots: number;
  activeDays: number;
  maxDailyCount: number;
  peakDay: ContributionPeakDay | null;
  peakMonth: ContributionMonthBucket | null;
  longestStreak: number;
  currentStreak: number;
  originalRatio: number;
  hotspotRatio: number;
  originalPercent: number;
  hotspotPercent: number;
}

export interface BuildContributionHeatmapInput {
  items?: ReadonlyArray<Pick<ArchiveChronicleItem, 'kind' | 'publishedAt'>>;
  heatmapDays?: ReadonlyArray<ArchivesHeatmapDay>;
  /** 窗口截止日期（YYYY-MM-DD），默认取数据最新有效日期或 CST 今日 */
  endDate?: string;
}

export interface BibliographyExportOptions {
  scopeLabel?: string;
  query?: string;
  siteOrigin?: string;
  generatedAt?: string;
  siteTitle?: string;
}

export const SVG_HEATMAP_LEVEL_CLASSES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'fill-slate-100 dark:fill-slate-800/90',
  1: 'fill-emerald-200 dark:fill-emerald-900',
  2: 'fill-emerald-400 dark:fill-emerald-700',
  3: 'fill-emerald-500 dark:fill-emerald-500',
  4: 'fill-emerald-700 dark:fill-emerald-400',
};

const DAY_MS = 86_400_000;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    year < 1970 ||
    year > 9999 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * 严格解析日期为 YYYY-MM-DD（含闰年校验，拒绝 2025-02-29 等非法历法日期）。
 */
export function parseArchiveYmd(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const match = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[T\s])/);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (!isValidCalendarDate(year, month, day)) return '';
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  // Reject bare YYYY-MM-DD-like strings with out-of-range numbers before falling back to Date
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(trimmed)) return '';

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return '';
  const y = parsed.getUTCFullYear();
  const m = parsed.getUTCMonth() + 1;
  const d = parsed.getUTCDate();
  if (!isValidCalendarDate(y, m, d)) return '';
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function formatTodayCstYmd(now: Date = new Date()): string {
  const cstMs = now.getTime() + 8 * 3_600_000;
  const cst = new Date(cstMs);
  const y = cst.getUTCFullYear();
  const m = String(cst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(cst.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseYmdToUtcDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function formatUtcDateToYmd(dt: Date): string {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * 计算单日产出密度等级 0..4（对任意固定 maxCount 保证严格单调非降）。
 */
export function computeDensityLevel(count: number, maxCount: number): 0 | 1 | 2 | 3 | 4 {
  if (!Number.isFinite(count) || count <= 0) return 0;
  if (!Number.isFinite(maxCount) || maxCount <= 0) return 0;
  if (maxCount <= 4) {
    return Math.min(4, Math.max(1, Math.floor(count))) as 1 | 2 | 3 | 4;
  }
  const ratio = count / maxCount;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

/**
 * 构建 52 周（365 天）GitHub 风格科研产出热力图矩阵及活跃统计指标。
 */
export function buildContributionHeatmap(
  input: BuildContributionHeatmapInput = {},
): ContributionHeatmapModel {
  const byDate = new Map<string, { articles: number; hotspots: number; count: number }>();
  let latestValidDate = '';

  const trackDate = (ymd: string) => {
    if (ymd && ymd > latestValidDate) latestValidDate = ymd;
  };

  if (Array.isArray(input.heatmapDays)) {
    for (const entry of input.heatmapDays) {
      if (!entry) continue;
      const ymd = parseArchiveYmd(entry.date);
      if (!ymd) continue;
      const articles = Math.max(0, Math.floor(Number(entry.articles) || 0));
      const hotspots = Math.max(0, Math.floor(Number(entry.hotspots) || 0));
      const rawCount = Math.max(0, Math.floor(Number(entry.count) || 0));
      const count = Math.max(rawCount, articles + hotspots);
      const prev = byDate.get(ymd);
      if (prev) {
        prev.articles += articles;
        prev.hotspots += hotspots;
        prev.count = Math.max(prev.count + rawCount, prev.articles + prev.hotspots);
      } else {
        byDate.set(ymd, { articles, hotspots, count });
      }
      trackDate(ymd);
    }
  }

  if (Array.isArray(input.items) && input.items.length > 0) {
    const itemByDate = new Map<string, { articles: number; hotspots: number }>();
    for (const item of input.items) {
      if (!item) continue;
      const ymd = parseArchiveYmd(item.publishedAt);
      if (!ymd) continue;
      const bucket = itemByDate.get(ymd) || { articles: 0, hotspots: 0 };
      if (item.kind === 'article') bucket.articles += 1;
      else bucket.hotspots += 1;
      itemByDate.set(ymd, bucket);
      trackDate(ymd);
    }

    for (const [ymd, itemBucket] of itemByDate.entries()) {
      const existing = byDate.get(ymd);
      if (!existing) {
        byDate.set(ymd, {
          articles: itemBucket.articles,
          hotspots: itemBucket.hotspots,
          count: itemBucket.articles + itemBucket.hotspots,
        });
      } else {
        // 防重复计数：后端 heatmapDays 已聚合过全站数据时取上界而非累加
        const mergedArticles = Math.max(existing.articles, itemBucket.articles);
        const mergedHotspots = Math.max(existing.hotspots, itemBucket.hotspots);
        byDate.set(ymd, {
          articles: mergedArticles,
          hotspots: mergedHotspots,
          count: Math.max(existing.count, mergedArticles + mergedHotspots),
        });
      }
    }
  }

  const parsedAnchor = parseArchiveYmd(input.endDate);
  const endYmd = parsedAnchor || latestValidDate || formatTodayCstYmd();
  const endDateObj = parseYmdToUtcDate(endYmd);
  const startDateObj = new Date(endDateObj.getTime() - 364 * DAY_MS);
  const startYmd = formatUtcDateToYmd(startDateObj);

  const days: Array<{ date: string; month: string; count: number; articles: number; hotspots: number }> =
    [];
  let maxDailyCount = 0;
  let totalCount = 0;
  let totalArticles = 0;
  let totalHotspots = 0;
  let activeDays = 0;
  let peakDay: ContributionPeakDay | null = null;

  let longestStreak = 0;
  let runningStreak = 0;

  const monthMap = new Map<string, ContributionMonthBucket>();

  for (let i = 0; i < 365; i += 1) {
    const current = new Date(startDateObj.getTime() + i * DAY_MS);
    const ymd = formatUtcDateToYmd(current);
    const ym = ymd.slice(0, 7);
    const hit = byDate.get(ymd);
    const articles = hit ? hit.articles : 0;
    const hotspots = hit ? hit.hotspots : 0;
    const count = hit ? hit.count : 0;

    if (count > 0) {
      totalCount += count;
      totalArticles += articles;
      totalHotspots += hotspots;
      activeDays += 1;
      runningStreak += 1;
      if (runningStreak > longestStreak) longestStreak = runningStreak;
      if (count >= maxDailyCount) {
        maxDailyCount = count;
        peakDay = { date: ymd, count, articles, hotspots };
      }
    } else {
      runningStreak = 0;
    }

    const existingMonth = monthMap.get(ym);
    if (existingMonth) {
      existingMonth.count += count;
      existingMonth.articles += articles;
      existingMonth.hotspots += hotspots;
      if (count > 0) existingMonth.activeDays += 1;
    } else {
      const mNum = Number(ym.slice(5, 7));
      monthMap.set(ym, {
        month: ym,
        label: `${ym.slice(0, 4)}年${mNum}月`,
        count,
        articles,
        hotspots,
        activeDays: count > 0 ? 1 : 0,
      });
    }

    days.push({ date: ymd, month: ym, count, articles, hotspots });
  }

  // 计算当前连续活跃天数（截止日或前一日有更新即视为连击未断）
  let currentStreak = 0;
  let cursor = days.length - 1;
  if (cursor >= 0 && days[cursor].count === 0 && cursor - 1 >= 0 && days[cursor - 1].count > 0) {
    cursor -= 1;
  }
  while (cursor >= 0 && days[cursor].count > 0) {
    currentStreak += 1;
    cursor -= 1;
  }

  // 构建按周列（Sun=0 .. Sat=6）排列的网格
  const leadingEmpty = startDateObj.getUTCDay();
  const paddedRaw: Array<(typeof days)[number] | null> = [
    ...Array.from({ length: leadingEmpty }, () => null),
    ...days,
  ];

  const weeks: Array<Array<ContributionHeatmapCell | null>> = [];
  for (let colIdx = 0; colIdx * 7 < paddedRaw.length; colIdx += 1) {
    const slice = paddedRaw.slice(colIdx * 7, colIdx * 7 + 7);
    while (slice.length < 7) slice.push(null);

    const validInWeek = slice.filter((c): c is (typeof days)[number] => c !== null);
    const weekStart = validInWeek[0]?.date || startYmd;
    const weekEnd = validInWeek[validInWeek.length - 1]?.date || endYmd;

    const col: Array<ContributionHeatmapCell | null> = slice.map((entry, rowIdx) => {
      if (!entry) return null;
      return {
        date: entry.date,
        month: entry.month,
        weekIndex: colIdx,
        dayOfWeek: rowIdx,
        weekStart,
        weekEnd,
        count: entry.count,
        articles: entry.articles,
        hotspots: entry.hotspots,
        level: computeDensityLevel(entry.count, maxDailyCount),
      };
    });
    weeks.push(col);
  }

  // 月份刻度标签（用于 SVG X 轴）
  const monthLabels: Array<{ colIndex: number; month: string; label: string }> = [];
  let lastMonth = '';
  let lastLabeledCol = -10;
  weeks.forEach((col, colIndex) => {
    const firstValid = col.find((c) => c !== null);
    if (!firstValid) return;
    if (firstValid.month !== lastMonth) {
      if (colIndex - lastLabeledCol >= 3) {
        const mNum = Number(firstValid.month.slice(5, 7));
        const label = mNum === 1 ? `${firstValid.month.slice(0, 4)}` : `${mNum}月`;
        monthLabels.push({ colIndex, month: firstValid.month, label });
        lastLabeledCol = colIndex;
      }
      lastMonth = firstValid.month;
    }
  });

  const monthBuckets = Array.from(monthMap.values()).sort((a, b) =>
    b.month.localeCompare(a.month),
  );

  let peakMonth: ContributionMonthBucket | null = null;
  for (const bucket of monthBuckets) {
    if (bucket.count <= 0) continue;
    if (!peakMonth || bucket.count > peakMonth.count) {
      peakMonth = bucket;
    }
  }

  const typedTotal = totalArticles + totalHotspots;
  const originalRatio = typedTotal > 0 ? totalArticles / typedTotal : 0;
  const hotspotRatio = typedTotal > 0 ? totalHotspots / typedTotal : 0;
  const originalPercent = typedTotal > 0 ? Math.round(originalRatio * 100) : 0;
  const hotspotPercent = typedTotal > 0 ? 100 - originalPercent : 0;

  return {
    weeks,
    monthLabels,
    monthBuckets,
    startDate: startYmd,
    endDate: endYmd,
    totalCount,
    totalArticles,
    totalHotspots,
    activeDays,
    maxDailyCount,
    peakDay,
    peakMonth,
    longestStreak,
    currentStreak,
    originalRatio,
    hotspotRatio,
    originalPercent,
    hotspotPercent,
  };
}

/**
 * 按日 / 周 / 月 / 年时间窗过滤归档条目。
 */
export function filterArchiveItemsByWindow<
  T extends { publishedAt?: string | null; published_at?: string | null; topic_date?: string | null },
>(items: ReadonlyArray<T>, filter: ArchiveWindowFilter): T[] {
  if (!filter) return [...items];
  return items.filter((item) => {
    const ymd = parseArchiveYmd(item.publishedAt || item.published_at || item.topic_date);
    if (!ymd) return false;
    if (filter.mode === 'day') return ymd === filter.date;
    if (filter.mode === 'month') return ymd.startsWith(filter.month);
    if (filter.mode === 'year') return ymd.startsWith(`${filter.year}-`);
    if (filter.mode === 'week') return ymd >= filter.startDate && ymd <= filter.endDate;
    return true;
  });
}

export function buildArchiveScopeLabel(filter: ArchiveWindowFilter, query?: string): string {
  const parts: string[] = [];
  if (!filter) {
    parts.push('全站归档');
  } else if (filter.mode === 'day') {
    parts.push(`${filter.date} 日度专题`);
  } else if (filter.mode === 'week') {
    parts.push(`${filter.startDate} 至 ${filter.endDate} 周度专题`);
  } else if (filter.mode === 'month') {
    parts.push(`${filter.month} 月度专题`);
  } else {
    parts.push(`${filter.year} 年度`);
  }
  const cleanQ = (query || '').trim();
  if (cleanQ) {
    parts.push(`关键词「${cleanQ}」`);
  }
  return parts.join(' · ');
}

function escapeMarkdownLinkText(text: string): string {
  return text.replace(/\[/g, '\\[').replace(/\]/g, '\\]').replace(/\r?\n/g, ' ').trim();
}

function resolveItemCanonicalUrl(item: ArchiveChronicleItem, siteOrigin: string): string {
  const cleanOrigin = siteOrigin.replace(/\/+$/, '');
  const raw = (item.url || '').trim();
  if (raw) {
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('/')) return `${cleanOrigin}${raw}`;
  }
  const prefix = item.kind === 'hotspot' ? '/hotspots/' : '/articles/';
  return `${cleanOrigin}${prefix}${encodeURIComponent(String(item.id))}`;
}

function sortChronicleItemsDesc(items: ReadonlyArray<ArchiveChronicleItem>): ArchiveChronicleItem[] {
  return [...items].sort((a, b) => {
    const ya = parseArchiveYmd(a.publishedAt) || '0000-00-00';
    const yb = parseArchiveYmd(b.publishedAt) || '0000-00-00';
    if (yb !== ya) return yb.localeCompare(ya);
    return String(b.id).localeCompare(String(a.id));
  });
}

/**
 * 将当前归档筛选集编译为《DevLog 学术文献编年总目 (.md)》。
 */
export function buildArchiveBibliographyMarkdown(
  items: ReadonlyArray<ArchiveChronicleItem>,
  options: BibliographyExportOptions = {},
): string {
  const siteTitle = (options.siteTitle || 'DevLog').trim() || 'DevLog';
  const siteOrigin = (options.siteOrigin || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  const scopeLabel = (options.scopeLabel || '全站归档').trim();
  const generatedAt = parseArchiveYmd(options.generatedAt) || formatTodayCstYmd();
  const sorted = sortChronicleItemsDesc(items);

  const originalCount = sorted.filter((i) => i.kind === 'article').length;
  const hotspotCount = sorted.length - originalCount;

  const lines: string[] = [
    `# ${siteTitle} 学术文献编年总目 · ${scopeLabel}`,
    '',
    `> 生成日期：${generatedAt} · 收录条目：**${sorted.length}** 篇（原创文章 ${originalCount} 篇 · AI 热点精读 ${hotspotCount} 篇）`,
  ];

  if (options.query?.trim()) {
    lines.push(`> 检索过滤词：\`${options.query.trim()}\``);
  }
  lines.push(`> 来源站点：${siteOrigin}/archives`);
  lines.push('');

  if (sorted.length === 0) {
    lines.push('当前筛选范围内暂无可导出的已加载文献条目。');
    lines.push('');
    return lines.join('\n');
  }

  // 按月份分章编年
  const byMonth = new Map<string, ArchiveChronicleItem[]>();
  for (const item of sorted) {
    const ymd = parseArchiveYmd(item.publishedAt);
    const monthKey = ymd ? ymd.slice(0, 7) : '未标日期';
    const list = byMonth.get(monthKey);
    if (list) list.push(item);
    else byMonth.set(monthKey, [item]);
  }

  const footnotes: string[] = [];
  const usedKeys = new Set<string>();

  for (const [monthKey, group] of byMonth.entries()) {
    lines.push(`## ${monthKey}（${group.length} 篇）`);
    lines.push('');

    group.forEach((item, idx) => {
      const ymd = parseArchiveYmd(item.publishedAt) || '未标日期';
      const kindBadge = item.kind === 'article' ? '原创' : '前沿精读';
      const url = resolveItemCanonicalUrl(item, siteOrigin);
      const safeTitle = escapeMarkdownLinkText(item.title || 'Untitled');

      const meta = normalizeCitationMeta({
        id: item.id,
        type: item.kind,
        title: item.title,
        author: item.author || DEFAULT_AUTHOR_NAME,
        publishedAt: item.publishedAt,
        accessedAt: generatedAt,
        url,
        category: item.category,
        summary: item.summary,
        arxivId: item.arxivId,
        doi: item.doi,
      });

      const uniqueKey = allocateUniqueCiteKey(meta.citeKey, usedKeys);
      footnotes.push(formatMarkdownFootnote({ ...meta, citeKey: uniqueKey }));

      const tagsPart =
        item.tags && item.tags.length > 0
          ? ` · ${item.tags
              .slice(0, 4)
              .map((t) => `#${t}`)
              .join(' ')}`
          : '';
      const catPart = item.category ? ` · ${item.category}` : '';
      const scorePart =
        typeof item.reviewScore === 'number' && Number.isFinite(item.reviewScore)
          ? ` · 审稿 ${item.reviewScore} 分`
          : '';
      const idPart = meta.arxivId
        ? ` · [arXiv:${meta.arxivId}](https://arxiv.org/abs/${meta.arxivId})`
        : meta.doi
          ? ` · [DOI:${meta.doi}](https://doi.org/${meta.doi})`
          : '';

      lines.push(
        `${idx + 1}. **[${kindBadge}]** [${safeTitle}](${url}) — \`${ymd}\`${catPart}${scorePart}${tagsPart}${idPart} [^${uniqueKey}]`,
      );
      if (item.summary?.trim()) {
        const compactSummary = item.summary.replace(/\s+/g, ' ').trim().slice(0, 180);
        lines.push(`   > ${compactSummary}`);
      }
    });
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('## 规范引用速查（Markdown 学术脚注）');
  lines.push('');
  lines.push(...footnotes);
  lines.push('');

  return lines.join('\n');
}

function allocateUniqueCiteKey(baseKey: string, used: Set<string>): string {
  const cleanBase = (baseKey || 'devlog').replace(/[^a-zA-Z0-9_-]/g, '') || 'devlog';
  if (!used.has(cleanBase)) {
    used.add(cleanBase);
    return cleanBase;
  }
  let seq = 2;
  while (used.has(`${cleanBase}_${seq}`)) {
    seq += 1;
  }
  const unique = `${cleanBase}_${seq}`;
  used.add(unique);
  return unique;
}

/**
 * 将当前归档筛选集批量编译为 Overleaf / Zotero / JabRef 兼容的 BibTeX (.bib) 文献包。
 * 自动去重 citeKey，确保 LaTeX / BibTeX 编译零冲突。
 */
export function buildArchiveBibtexBundle(
  items: ReadonlyArray<ArchiveChronicleItem>,
  options: BibliographyExportOptions = {},
): string {
  const siteTitle = (options.siteTitle || 'DevLog').trim() || 'DevLog';
  const siteOrigin = (options.siteOrigin || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  const scopeLabel = (options.scopeLabel || '全站归档').trim();
  const generatedAt = parseArchiveYmd(options.generatedAt) || formatTodayCstYmd();
  const sorted = sortChronicleItemsDesc(items);

  const headerLines = [
    `% =========================================================================`,
    `% ${siteTitle} Academic Bibliography Bundle (.bib)`,
    `% Scope     : ${scopeLabel}`,
    `% Generated : ${generatedAt}`,
    `% Entries   : ${sorted.length}`,
    `% Source    : ${siteOrigin}/archives`,
    `% =========================================================================`,
  ];

  if (sorted.length === 0) {
    return `${headerLines.join('\n')}\n% (0 entries in current filter scope)\n`;
  }

  const usedKeys = new Set<string>();
  const entries = sorted.map((item) => {
    const url = resolveItemCanonicalUrl(item, siteOrigin);
    const meta = normalizeCitationMeta({
      id: item.id,
      type: item.kind,
      title: item.title,
      author: item.author || DEFAULT_AUTHOR_NAME,
      publishedAt: item.publishedAt,
      accessedAt: generatedAt,
      url,
      category: item.category,
      summary: item.summary,
      arxivId: item.arxivId,
      doi: item.doi,
    });
    const citeKey = allocateUniqueCiteKey(meta.citeKey, usedKeys);
    return formatBibtex({ ...meta, citeKey });
  });

  return `${headerLines.join('\n')}\n\n${entries.join('\n\n')}\n`;
}

export function buildBibliographyFilename(
  scopeLabel: string,
  ext: 'md' | 'bib',
  dateStr?: string,
): string {
  const stamp = parseArchiveYmd(dateStr) || formatTodayCstYmd();
  const safeScope = scopeLabel
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36);
  const base = safeScope ? `devlog-bibliography-${safeScope}-${stamp}` : `devlog-bibliography-${stamp}`;
  return `${base}.${ext}`;
}

export function downloadArchiveTextFile(
  filename: string,
  content: string,
  mimeType: string,
): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  try {
    const blob = new Blob([content], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    return true;
  } catch {
    return false;
  }
}
