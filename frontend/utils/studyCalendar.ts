/**
 * 六大跨语料研究路线图：个人学习打卡同步 + 零依赖 RFC 5545 (.ics) 日历与 Markdown 课表生成器
 *
 * 设计原则：
 * 1. 零外部依赖，兼容 SSR / 隐私模式 / Vitest jsdom；
 * 2. 课程类节点（kind === 'curriculum'）直接读写 learningProgress.ts，与 /constellation 100% 双向实时同步；
 *    原创长文 / 高分热点 / 实验 / 闪卡 / 论坛节点存入独立键，绝不污染 56 讲课程计数；
 * 3. 导出的 .ics 严格遵守 RFC 5545（CRLF 换行、UTF-8 75 字节安全折行、标准 VTIMEZONE、VALARM 提醒），
 *    可直接导入 Apple Calendar / Google Calendar / Outlook。
 */

import {
  LEARNING_PROGRESS_EVENT,
  isLessonCompleted,
  readCompletedLessonKeys,
  toggleLessonCompleted,
} from './learningProgress';

export const ROADMAP_EXTRA_PROGRESS_KEY = 'devlog:roadmap-extra-progress:v1';
export const ROADMAP_PROGRESS_EVENT = 'devlog-roadmap-progress-changed';
export const DEFAULT_SITE_ORIGIN = 'https://blog.qianxi7988.me';

export type RoadmapNodeKind = 'article' | 'curriculum' | 'hotspot' | 'lab' | 'deck' | 'forum';
export type RoadmapAccent = 'violet' | 'amber' | 'sky' | 'emerald' | 'indigo' | 'rose';
export type BadgeTier = 'locked' | 'explorer' | 'practitioner' | 'master';

export interface RoadmapNode {
  node_id: string;
  kind: RoadmapNodeKind;
  entity_id?: number | null;
  title: string;
  summary: string;
  url: string;
  badge: string;
  category: string;
  tags: string[];
  published: boolean;
  estimated_minutes: number;
  difficulty_level: string;
  view_count?: number | null;
  like_count?: number | null;
  review_score?: number | null;
  series_key?: string | null;
  lesson_order?: number | null;
  progress_key: string;
  published_at?: string | null;
}

export interface RoadmapStage {
  stage_id: string;
  stage_number: number;
  stage_key: string;
  title: string;
  subtitle: string;
  node_count: number;
  estimated_minutes: number;
  nodes: RoadmapNode[];
}

export interface RoadmapTrackBadge {
  id: string;
  title: string;
  icon: string;
  description: string;
}

export interface RoadmapTrackStats {
  total_nodes: number;
  article_count: number;
  curriculum_count: number;
  curriculum_published: number;
  hotspot_count: number;
  lab_count: number;
  forum_count: number;
  estimated_minutes: number;
  estimated_hours: number;
}

export interface RoadmapTrack {
  id: string;
  code: string;
  title: string;
  subtitle: string;
  description: string;
  icon: string;
  accent: RoadmapAccent;
  difficulty: string;
  badge: RoadmapTrackBadge;
  series_keys: string[];
  stats: RoadmapTrackStats;
  stages: RoadmapStage[];
}

export interface RoadmapsApiResponse {
  summary: {
    total_tracks: number;
    total_nodes: number;
    total_articles_in_corpus: number;
    fused_article_count: number;
    fused_curriculum_count: number;
    published_curriculum_count: number;
    fused_hotspot_count: number;
    fused_forum_count: number;
    total_hotspots_in_corpus: number;
    total_estimated_hours: number;
  };
  tracks: RoadmapTrack[];
  generated_at: string;
}

export interface RoadmapStageProgress {
  stageId: string;
  completed: number;
  total: number;
  percent: number;
}

export interface RoadmapTrackProgress {
  trackId: string;
  completed: number;
  total: number;
  percent: number;
  badgeUnlocked: boolean;
  badgeTier: BadgeTier;
  stageStats: Record<string, RoadmapStageProgress>;
}

// ============================================================================
// 1. 双向进度存储（专栏走 learningProgress.ts，其余节点走独立键并派发同步事件）
// ============================================================================

function isValidExtraNodeKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length >= 3 && trimmed.length <= 128 && trimmed.includes(':');
}

export function readRoadmapExtraKeys(): string[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(ROADMAP_EXTRA_PROGRESS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(new Set(parsed.filter(isValidExtraNodeKey))).sort();
  } catch {
    return [];
  }
}

function writeRoadmapExtraKeys(keys: string[]): string[] {
  const normalized = Array.from(new Set(keys.filter(isValidExtraNodeKey))).sort();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(ROADMAP_EXTRA_PROGRESS_KEY, JSON.stringify(normalized));
      window.dispatchEvent(
        new CustomEvent(ROADMAP_PROGRESS_EVENT, { detail: { keys: normalized } }),
      );
    }
  } catch {
    // 隐私模式或存储受限时静默降级
  }
  return normalized;
}

export function isRoadmapNodeCompleted(
  node: Pick<RoadmapNode, 'node_id' | 'kind' | 'series_key' | 'lesson_order'>,
  curriculumKeys: ReadonlySet<string>,
  extraKeys: ReadonlySet<string>,
): boolean {
  if (node.kind === 'curriculum' && node.series_key && node.lesson_order && node.lesson_order > 0) {
    return isLessonCompleted(node.series_key, node.lesson_order, curriculumKeys);
  }
  return extraKeys.has(node.node_id);
}

export function toggleRoadmapNodeCompleted(
  node: Pick<RoadmapNode, 'node_id' | 'kind' | 'series_key' | 'lesson_order'>,
): { curriculumKeys: string[]; extraKeys: string[]; completed: boolean } {
  if (node.kind === 'curriculum' && node.series_key && node.lesson_order && node.lesson_order > 0) {
    const updatedCurriculum = toggleLessonCompleted(node.series_key, node.lesson_order);
    const completed = isLessonCompleted(node.series_key, node.lesson_order, updatedCurriculum);
    return {
      curriculumKeys: updatedCurriculum,
      extraKeys: readRoadmapExtraKeys(),
      completed,
    };
  }

  const nextExtra = new Set(readRoadmapExtraKeys());
  let completed = false;
  if (nextExtra.has(node.node_id)) {
    nextExtra.delete(node.node_id);
    completed = false;
  } else {
    nextExtra.add(node.node_id);
    completed = true;
  }
  const savedExtra = writeRoadmapExtraKeys(Array.from(nextExtra));
  return {
    curriculumKeys: readCompletedLessonKeys(),
    extraKeys: savedExtra,
    completed,
  };
}

export function clearRoadmapExtraProgress(): string[] {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(ROADMAP_EXTRA_PROGRESS_KEY);
      window.dispatchEvent(new CustomEvent(ROADMAP_PROGRESS_EVENT, { detail: { keys: [] } }));
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

export function resolveBadgeTier(percent: number, completed: number, total: number): BadgeTier {
  if (total <= 0 || completed <= 0) return 'locked';
  if (completed >= total || percent >= 100) return 'master';
  if (percent >= 65) return 'practitioner';
  if (percent >= 25) return 'explorer';
  return 'locked';
}

export function computeRoadmapTrackProgress(
  track: RoadmapTrack,
  curriculumKeys: Iterable<string>,
  extraKeys: Iterable<string>,
): RoadmapTrackProgress {
  const currSet = curriculumKeys instanceof Set ? curriculumKeys : new Set(curriculumKeys);
  const extraSet = extraKeys instanceof Set ? extraKeys : new Set(extraKeys);

  let completed = 0;
  let total = 0;
  const stageStats: Record<string, RoadmapStageProgress> = {};

  for (const stage of track.stages) {
    let stageDone = 0;
    const stageTotal = stage.nodes.length;
    for (const node of stage.nodes) {
      if (isRoadmapNodeCompleted(node, currSet, extraSet)) {
        stageDone += 1;
      }
    }
    completed += stageDone;
    total += stageTotal;
    stageStats[stage.stage_id] = {
      stageId: stage.stage_id,
      completed: stageDone,
      total: stageTotal,
      percent: stageTotal > 0 ? Math.min(100, Math.round((stageDone / stageTotal) * 100)) : 0,
    };
  }

  const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  const badgeTier = resolveBadgeTier(percent, completed, total);

  return {
    trackId: track.id,
    completed,
    total,
    percent,
    badgeUnlocked: badgeTier === 'master',
    badgeTier,
    stageStats,
  };
}

export { LEARNING_PROGRESS_EVENT };

// ============================================================================
// 2. 个人攻坚课表智能排布（每天 45 分钟 / 7天 / 14天 / 30天 / 周末冲刺）
// ============================================================================

export type StudyScheduleMode =
  | 'daily-45'
  | 'sprint-7'
  | 'sprint-14'
  | 'steady-30'
  | 'weekend-sprint';

export interface StudyModeMeta {
  id: StudyScheduleMode;
  label: string;
  shortLabel: string;
  description: string;
  defaultMinutesPerSession: number;
}

export const STUDY_SCHEDULE_MODES: ReadonlyArray<StudyModeMeta> = [
  {
    id: 'daily-45',
    label: '每天投入 45 分钟',
    shortLabel: '每日 45m',
    description: '按每日约 45 分钟精读节奏自动排布，连续稳步推进',
    defaultMinutesPerSession: 45,
  },
  {
    id: 'sprint-7',
    label: '7 天高强度冲刺',
    shortLabel: '7 天冲刺',
    description: '一周内集中攻克整条路线，每日约 60–100 分钟',
    defaultMinutesPerSession: 90,
  },
  {
    id: 'sprint-14',
    label: '14 天双周通关',
    shortLabel: '14 天计划',
    description: '两周系统完成基石到实验，节奏紧凑兼顾消化',
    defaultMinutesPerSession: 50,
  },
  {
    id: 'steady-30',
    label: '30 天月度深耕',
    shortLabel: '30 天计划',
    description: '每天 1 篇或 1 个实验，轻松养成一个月硬核阅读习惯',
    defaultMinutesPerSession: 30,
  },
  {
    id: 'weekend-sprint',
    label: '周末冲刺模式',
    shortLabel: '周末冲刺',
    description: '仅排在每周六与周日，适合工作日高强度研发的读者',
    defaultMinutesPerSession: 90,
  },
];

export interface StudyPlanItem {
  nodeId: string;
  title: string;
  stageNumber: number;
  stageTitle: string;
  kind: RoadmapNodeKind;
  badge: string;
  estimatedMinutes: number;
  url: string;
  fullUrl: string;
  completed: boolean;
}

export interface StudySession {
  dayIndex: number; // 1-based session number
  dateStr: string; // YYYY-MM-DD
  weekdayLabel: string;
  startHour: number;
  startMinute: number;
  durationMinutes: number;
  summary: string;
  stageLabels: string[];
  items: StudyPlanItem[];
}

export interface StudyPlan {
  trackId: string;
  trackTitle: string;
  mode: StudyScheduleMode;
  modeLabel: string;
  startDate: string;
  endDate: string;
  totalSessions: number;
  totalItems: number;
  totalMinutes: number;
  skippedCompletedCount: number;
  sessions: StudySession[];
}

export interface BuildStudyPlanOptions {
  track: RoadmapTrack;
  mode: StudyScheduleMode;
  startDate?: string; // YYYY-MM-DD
  startHour?: number; // 0..23
  startMinute?: number; // 0..59
  dailyMinutes?: number; // override for daily-45 / weekend-sprint
  skipCompleted?: boolean;
  curriculumKeys?: Iterable<string>;
  extraKeys?: Iterable<string>;
  baseUrl?: string;
}

const WEEKDAY_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function formatLocalDateYmd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseYmdToUtcDate(ymd: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').trim());
  if (!m) {
    const now = new Date();
    return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return new Date(Date.UTC(year, month - 1, day));
}

function addUtcDays(base: Date, days: number): Date {
  const d = new Date(base.getTime());
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

function formatUtcYmd(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function resolveFullUrl(url: string, baseUrl: string): string {
  const cleanBase = (baseUrl || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  if (/^https?:\/\//i.test(url)) return url;
  const cleanPath = url.startsWith('/') ? url : `/${url}`;
  return `${cleanBase}${cleanPath}`;
}

/**
 * 将一批有序节点按总天数（或时长预算）均衡切分为若干学习日程块。
 */
function partitionByMinutes(items: StudyPlanItem[], targetMinutes: number): StudyPlanItem[][] {
  if (items.length === 0) return [];
  const budget = Math.max(15, Math.round(targetMinutes));
  const groups: StudyPlanItem[][] = [];
  let current: StudyPlanItem[] = [];
  let acc = 0;

  for (const item of items) {
    const dur = Math.max(5, item.estimatedMinutes);
    if (current.length > 0 && acc + dur > budget + 8) {
      groups.push(current);
      current = [item];
      acc = dur;
    } else {
      current.push(item);
      acc += dur;
    }
  }
  if (current.length > 0) {
    groups.push(current);
  }
  return groups;
}

function partitionIntoFixedDays(items: StudyPlanItem[], maxDays: number): StudyPlanItem[][] {
  if (items.length === 0) return [];
  const totalDays = Math.max(1, Math.min(maxDays, items.length));
  const groups: StudyPlanItem[][] = [];
  let cursor = 0;

  for (let d = 0; d < totalDays; d += 1) {
    const remainingItems = items.length - cursor;
    const remainingDays = totalDays - d;
    const take = Math.max(1, Math.ceil(remainingItems / remainingDays));
    groups.push(items.slice(cursor, cursor + take));
    cursor += take;
  }
  return groups.filter((g) => g.length > 0);
}

export function buildStudyPlan(options: BuildStudyPlanOptions): StudyPlan {
  const {
    track,
    mode,
    startHour = 20,
    startMinute = 0,
    skipCompleted = true,
    baseUrl = DEFAULT_SITE_ORIGIN,
  } = options;

  const currSet = options.curriculumKeys
    ? options.curriculumKeys instanceof Set
      ? options.curriculumKeys
      : new Set(options.curriculumKeys)
    : new Set<string>();
  const extraSet = options.extraKeys
    ? options.extraKeys instanceof Set
      ? options.extraKeys
      : new Set(options.extraKeys)
    : new Set<string>();

  const allItems: StudyPlanItem[] = [];
  for (const stage of track.stages) {
    for (const node of stage.nodes) {
      allItems.push({
        nodeId: node.node_id,
        title: node.title,
        stageNumber: stage.stage_number,
        stageTitle: stage.title,
        kind: node.kind,
        badge: node.badge,
        estimatedMinutes: Math.max(5, Math.round(node.estimated_minutes || 15)),
        url: node.url,
        fullUrl: resolveFullUrl(node.url, baseUrl),
        completed: isRoadmapNodeCompleted(node, currSet, extraSet),
      });
    }
  }

  let selectedItems = allItems;
  let skippedCompletedCount = 0;
  if (skipCompleted) {
    const remaining = allItems.filter((item) => !item.completed);
    if (remaining.length > 0) {
      skippedCompletedCount = allItems.length - remaining.length;
      selectedItems = remaining;
    }
  }

  const modeMeta = STUDY_SCHEDULE_MODES.find((m) => m.id === mode) ?? STUDY_SCHEDULE_MODES[0];

  let grouped: StudyPlanItem[][];
  if (mode === 'sprint-7') {
    grouped = partitionIntoFixedDays(selectedItems, 7);
  } else if (mode === 'sprint-14') {
    grouped = partitionIntoFixedDays(selectedItems, 14);
  } else if (mode === 'steady-30') {
    grouped = partitionIntoFixedDays(selectedItems, 30);
  } else if (mode === 'weekend-sprint') {
    grouped = partitionByMinutes(selectedItems, options.dailyMinutes ?? 90);
  } else {
    grouped = partitionByMinutes(selectedItems, options.dailyMinutes ?? 45);
  }

  const startUtc = parseYmdToUtcDate(options.startDate || formatLocalDateYmd(new Date()));
  const clampedHour = Math.max(0, Math.min(23, Math.floor(startHour)));
  const clampedMinute = Math.max(0, Math.min(59, Math.floor(startMinute)));

  // 生成每个 session 的真实日期
  const sessionDates: Date[] = [];
  if (mode === 'weekend-sprint') {
    let cursor = new Date(startUtc.getTime());
    while (sessionDates.length < grouped.length) {
      const dow = cursor.getUTCDay();
      if (dow === 0 || dow === 6) {
        sessionDates.push(new Date(cursor.getTime()));
      }
      cursor = addUtcDays(cursor, 1);
    }
  } else if (mode === 'steady-30' && grouped.length > 1 && grouped.length < 30) {
    // 30 天计划但条目少于 30 条时，在 30 天窗口内均匀间隔排布
    const step = 29 / (grouped.length - 1);
    const usedOffsets = new Set<number>();
    for (let i = 0; i < grouped.length; i += 1) {
      let offset = Math.round(i * step);
      while (usedOffsets.has(offset)) offset += 1;
      usedOffsets.add(offset);
      sessionDates.push(addUtcDays(startUtc, offset));
    }
  } else {
    for (let i = 0; i < grouped.length; i += 1) {
      sessionDates.push(addUtcDays(startUtc, i));
    }
  }

  const sessions: StudySession[] = grouped.map((items, idx) => {
    const dt = sessionDates[idx];
    const dateStr = formatUtcYmd(dt);
    const weekdayLabel = WEEKDAY_ZH[dt.getUTCDay()] || '';
    const durationMinutes = items.reduce((acc, item) => acc + item.estimatedMinutes, 0);
    const stageNums = Array.from(new Set(items.map((i) => i.stageNumber))).sort((a, b) => a - b);
    const stageLabels = stageNums.map((n) => `Stage ${n}`);
    const firstTitle = items[0]?.title || track.title;
    const summary =
      items.length === 1
        ? `[DevLog Day ${idx + 1}] ${firstTitle}`
        : `[DevLog Day ${idx + 1}] ${firstTitle} 等 ${items.length} 项`;

    return {
      dayIndex: idx + 1,
      dateStr,
      weekdayLabel,
      startHour: clampedHour,
      startMinute: clampedMinute,
      durationMinutes,
      summary,
      stageLabels,
      items,
    };
  });

  const totalMinutes = sessions.reduce((acc, s) => acc + s.durationMinutes, 0);

  return {
    trackId: track.id,
    trackTitle: track.title,
    mode,
    modeLabel: modeMeta.label,
    startDate: sessions[0]?.dateStr || formatUtcYmd(startUtc),
    endDate: sessions[sessions.length - 1]?.dateStr || formatUtcYmd(startUtc),
    totalSessions: sessions.length,
    totalItems: selectedItems.length,
    totalMinutes,
    skippedCompletedCount,
    sessions,
  };
}

// ============================================================================
// 3. RFC 5545 标准 .ics 日历文件生成器（零依赖、UTF-8 75 字节安全折行）
// ============================================================================

export function escapeIcsText(input: string): string {
  return String(input || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function utf8CharByteLength(codePoint: number): number {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  if (codePoint <= 0xffff) return 3;
  return 4;
}

/**
 * RFC 5545 Section 3.1 内容折行：任意逻辑行 UTF-8 字节长度 <= 75 octets，
 * 超长行使用 CRLF + 单个空格折行，严格按 Unicode code point 切分绝不截断中文字符。
 */
export function foldIcsLine(line: string, maxOctets = 75): string {
  const limit = Math.max(16, maxOctets);
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of line) {
    const cp = ch.codePointAt(0) ?? 0x20;
    const chBytes = utf8CharByteLength(cp);
    const effectiveLimit = chunks.length === 0 ? limit : limit - 1; // 续行含 1 字节前导空格
    if (currentBytes + chBytes > effectiveLimit && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0 || chunks.length === 0) {
    chunks.push(current);
  }
  return chunks.join('\r\n ');
}

function formatIcsLocalDateTime(ymd: string, hour: number, minute: number, addMinutes = 0): string {
  const base = parseYmdToUtcDate(ymd);
  const totalMin = hour * 60 + minute + addMinutes;
  const extraDays = Math.floor(totalMin / 1440);
  const remMin = ((totalMin % 1440) + 1440) % 1440;
  const dt = addUtcDays(base, extraDays);
  const h = Math.floor(remMin / 60);
  const m = remMin % 60;
  return `${dt.getUTCFullYear()}${pad2(dt.getUTCMonth() + 1)}${pad2(dt.getUTCDate())}T${pad2(h)}${pad2(m)}00`;
}

function formatIcsUtcStamp(dateObj: Date): string {
  return (
    `${dateObj.getUTCFullYear()}${pad2(dateObj.getUTCMonth() + 1)}${pad2(dateObj.getUTCDate())}` +
    `T${pad2(dateObj.getUTCHours())}${pad2(dateObj.getUTCMinutes())}${pad2(dateObj.getUTCSeconds())}Z`
  );
}

export function generateStudyPlanIcs(
  plan: StudyPlan,
  options?: { now?: Date; timeZone?: string; reminderMinutes?: number },
): string {
  const tz = (options?.timeZone || 'Asia/Shanghai').trim() || 'Asia/Shanghai';
  const dtStamp = formatIcsUtcStamp(options?.now ?? new Date());
  const reminderMin = Math.max(0, Math.min(120, Math.round(options?.reminderMinutes ?? 15)));

  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//DevLog//AI Research Roadmaps//ZH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(`DevLog · ${plan.trackTitle} 攻坚课表`)}`,
    `X-WR-TIMEZONE:${tz}`,
    'BEGIN:VTIMEZONE',
    `TZID:${tz}`,
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0800',
    'TZOFFSETTO:+0800',
    'TZNAME:CST',
    'END:STANDARD',
    'END:VTIMEZONE',
  ];

  const safeTrackId = plan.trackId.replace(/[^a-zA-Z0-9_-]/g, '-');

  for (const session of plan.sessions) {
    const dtStart = formatIcsLocalDateTime(session.dateStr, session.startHour, session.startMinute, 0);
    const dtEnd = formatIcsLocalDateTime(
      session.dateStr,
      session.startHour,
      session.startMinute,
      Math.max(15, session.durationMinutes),
    );
    const uid = `devlog-roadmap-${safeTrackId}-d${session.dayIndex}-${session.dateStr}@blog.qianxi7988.me`;

    const descLines: string[] = [
      `路线图：${plan.trackTitle}（${plan.modeLabel} · 第 ${session.dayIndex}/${plan.totalSessions} 次学习）`,
      `阶段：${session.stageLabels.join(' / ')} · 预计耗时 ${session.durationMinutes} 分钟`,
      '',
      '今日学习清单与直达链接：',
    ];
    session.items.forEach((item, idx) => {
      descLines.push(
        `${idx + 1}. [${item.badge}] ${item.title} (${item.estimatedMinutes}m) -> ${item.fullUrl}`,
      );
    });
    descLines.push('');
    descLines.push(`全部进度打卡：${DEFAULT_SITE_ORIGIN}/roadmaps?track=${encodeURIComponent(plan.trackId)}`);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART;TZID=${tz}:${dtStart}`);
    lines.push(`DTEND;TZID=${tz}:${dtEnd}`);
    lines.push(`SUMMARY:${escapeIcsText(session.summary)}`);
    lines.push(`DESCRIPTION:${escapeIcsText(descLines.join('\n'))}`);
    if (session.items[0]?.fullUrl) {
      lines.push(`URL:${session.items[0].fullUrl}`);
    }
    lines.push(`CATEGORIES:${escapeIcsText(`DevLog,AI研究路线图,${plan.trackTitle}`)}`);
    lines.push('STATUS:CONFIRMED');
    if (reminderMin > 0) {
      lines.push('BEGIN:VALARM');
      lines.push('ACTION:DISPLAY');
      lines.push(`TRIGGER:-PT${reminderMin}M`);
      lines.push(`DESCRIPTION:${escapeIcsText(`${reminderMin} 分钟后开始学习：${session.summary}`)}`);
      lines.push('END:VALARM');
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  return `${lines.map((line) => foldIcsLine(line, 75)).join('\r\n')}\r\n`;
}

// ============================================================================
// 4. Markdown 攻坚学习计划表生成器（可直接贴入 Notion / Obsidian / GitHub）
// ============================================================================

export function generateStudyPlanMarkdown(plan: StudyPlan): string {
  const totalHours = (plan.totalMinutes / 60).toFixed(1);
  const lines: string[] = [
    `# ${plan.trackTitle} · 个人攻坚课表`,
    '',
    `- **计划模式**：${plan.modeLabel}`,
    `- **起止日期**：${plan.startDate} → ${plan.endDate}（共 ${plan.totalSessions} 次学习）`,
    `- **学习总量**：${plan.totalItems} 项内容 · 预计 ${totalHours} 小时（${plan.totalMinutes} 分钟）`,
    ...(plan.skippedCompletedCount > 0
      ? [`- **已自动跳过**：${plan.skippedCompletedCount} 项已通关内容`]
      : []),
    `- **路线图直达**：${DEFAULT_SITE_ORIGIN}/roadmaps?track=${encodeURIComponent(plan.trackId)}`,
    '',
  ];

  for (const session of plan.sessions) {
    const startClock = `${pad2(session.startHour)}:${pad2(session.startMinute)}`;
    lines.push(
      `## Day ${session.dayIndex} · ${session.dateStr} (${session.weekdayLabel}) ${startClock} · 约 ${session.durationMinutes} 分钟`,
    );
    lines.push('');
    for (const item of session.items) {
      const check = item.completed ? 'x' : ' ';
      lines.push(
        `- [${check}] **[${item.badge}]** [${item.title}](${item.fullUrl}) — ${item.stageTitle} · 约 ${item.estimatedMinutes} 分钟`,
      );
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function triggerRoadmapFileDownload(
  filename: string,
  content: string,
  mimeType: string,
): boolean {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    const blob = new Blob([content], { type: mimeType });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    return true;
  } catch {
    return false;
  }
}

// ============================================================================
// 5. Wave 12：先修/后继知识依赖图谱、下一推荐攻坚节点、阶段自检与认证海报载荷
// ============================================================================

export interface RoadmapNodeRef {
  node: RoadmapNode;
  stageId: string;
  stageNumber: number;
  stageTitle: string;
  globalIndex: number;
}

export interface RoadmapNodeDependencyContext {
  target: RoadmapNodeRef;
  prerequisites: RoadmapNodeRef[];
  unlocks: RoadmapNodeRef[];
  prerequisiteIds: string[];
  unlockIds: string[];
}

export interface RoadmapNextTarget {
  node: RoadmapNode;
  stageId: string;
  stageNumber: number;
  stageTitle: string;
  remainingCount: number;
  completedPrereqs: number;
  totalPrereqs: number;
  reason: string;
}

export interface RoadmapMasteryStats {
  progress: RoadmapTrackProgress;
  completedStageCount: number;
  totalActiveStages: number;
  completedStageIds: string[];
  completedStageTitles: string[];
  completedMinutes: number;
  totalMinutes: number;
  completedHours: number;
  totalHours: number;
  milestoneUnlocked: boolean;
  unlockedHonorLabel: string;
  certificateHeadline: string;
}

export interface RoadmapAchievementPosterDetail {
  title: string;
  subtitle: string;
  quote: string;
  category: string;
  tags: string[];
  url: string;
  metrics: Array<{ label: string; value: string }>;
  theme: 'midnight' | 'academic' | 'amber';
}

export interface StageSelfCheckItem {
  id: string;
  question: string;
  keyPoint: string;
}

interface FlatStageBucket {
  stage: RoadmapStage;
  refs: RoadmapNodeRef[];
}

function buildFlatStageBuckets(track: RoadmapTrack): FlatStageBucket[] {
  const buckets: FlatStageBucket[] = [];
  let globalIndex = 0;
  for (const stage of track.stages) {
    if (!stage.nodes || stage.nodes.length === 0) continue;
    const refs: RoadmapNodeRef[] = stage.nodes.map((node) => {
      const ref: RoadmapNodeRef = {
        node,
        stageId: stage.stage_id,
        stageNumber: stage.stage_number,
        stageTitle: stage.title,
        globalIndex,
      };
      globalIndex += 1;
      return ref;
    });
    buckets.push({ stage, refs });
  }
  return buckets;
}

function countSharedTags(a: RoadmapNode, b: RoadmapNode): number {
  if (!a.tags?.length || !b.tags?.length) return 0;
  const setA = new Set(a.tags.map((t) => t.trim().toLowerCase()).filter(Boolean));
  let overlap = 0;
  for (const t of b.tags) {
    if (setA.has(t.trim().toLowerCase())) overlap += 1;
  }
  return overlap;
}

function pickCrossStageAnchors(
  target: RoadmapNode,
  candidates: RoadmapNodeRef[],
  direction: 'prereq' | 'unlock',
  maxCount: number,
): RoadmapNodeRef[] {
  if (candidates.length === 0 || maxCount <= 0) return [];
  const scored = candidates.map((ref, idx) => {
    let score = 0;
    if (target.series_key && ref.node.series_key && target.series_key === ref.node.series_key) {
      score += 100;
    }
    score += countSharedTags(target, ref.node) * 15;
    if (target.kind === ref.node.kind) {
      score += 6;
    }
    // 先修偏向靠近本阶段入口的后半段节点；后继偏向进入下一阶段的前半段节点
    const proximity = direction === 'prereq' ? idx : candidates.length - 1 - idx;
    score += proximity * 2;
    return { ref, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return direction === 'prereq'
      ? b.ref.globalIndex - a.ref.globalIndex
      : a.ref.globalIndex - b.ref.globalIndex;
  });

  return scored.slice(0, maxCount).map((entry) => entry.ref);
}

/**
 * 计算任意路线图节点的先修基石节点（⬅）与解锁后续高阶节点（➡）。
 * 规则：结合同阶段前后紧邻顺序与跨非空阶段（按专栏同源/标签重合/边界锚点）生成最多 3 个先修与 3 个后继节点。
 */
export function computeRoadmapNodeDependencies(
  track: RoadmapTrack,
  nodeId: string,
): RoadmapNodeDependencyContext | null {
  if (!nodeId) return null;
  const buckets = buildFlatStageBuckets(track);
  let targetBucketIdx = -1;
  let targetLocalIdx = -1;

  for (let bIdx = 0; bIdx < buckets.length; bIdx += 1) {
    const idx = buckets[bIdx].refs.findIndex((r) => r.node.node_id === nodeId);
    if (idx !== -1) {
      targetBucketIdx = bIdx;
      targetLocalIdx = idx;
      break;
    }
  }
  if (targetBucketIdx === -1 || targetLocalIdx === -1) return null;

  const currentBucket = buckets[targetBucketIdx];
  const target = currentBucket.refs[targetLocalIdx];

  const prereqMap = new Map<string, RoadmapNodeRef>();
  // 1) 同阶段紧邻前驱
  if (targetLocalIdx > 0) {
    const prevSame = currentBucket.refs[targetLocalIdx - 1];
    prereqMap.set(prevSame.node.node_id, prevSame);
  }
  // 2) 上一非空阶段的核心基石锚点
  if (targetBucketIdx > 0) {
    const prevBucket = buckets[targetBucketIdx - 1];
    const limit = prereqMap.size > 0 ? 2 : 3;
    const anchors = pickCrossStageAnchors(target.node, prevBucket.refs, 'prereq', limit);
    for (const ref of anchors) {
      prereqMap.set(ref.node.node_id, ref);
    }
  }

  const unlockMap = new Map<string, RoadmapNodeRef>();
  // 1) 同阶段紧邻后继
  if (targetLocalIdx < currentBucket.refs.length - 1) {
    const nextSame = currentBucket.refs[targetLocalIdx + 1];
    unlockMap.set(nextSame.node.node_id, nextSame);
  }
  // 2) 下一非空阶段的解锁入口锚点
  if (targetBucketIdx < buckets.length - 1) {
    const nextBucket = buckets[targetBucketIdx + 1];
    const limit = unlockMap.size > 0 ? 2 : 3;
    const anchors = pickCrossStageAnchors(target.node, nextBucket.refs, 'unlock', limit);
    for (const ref of anchors) {
      unlockMap.set(ref.node.node_id, ref);
    }
  }

  const prerequisites = Array.from(prereqMap.values())
    .sort((a, b) => a.globalIndex - b.globalIndex)
    .slice(0, 3);
  const unlocks = Array.from(unlockMap.values())
    .sort((a, b) => a.globalIndex - b.globalIndex)
    .slice(0, 3);

  return {
    target,
    prerequisites,
    unlocks,
    prerequisiteIds: prerequisites.map((r) => r.node.node_id),
    unlockIds: unlocks.map((r) => r.node.node_id),
  };
}

/**
 * 基于当前打卡进度，定位整条路线下一个最推荐立即攻坚的未通关节点。
 * 优先选择沿阶段拓扑顺序首个已发布未通关节点；若全部已发布均已通关则回退到首个未通关节点；全线通关返回 null。
 */
export function findNextRecommendedNode(
  track: RoadmapTrack,
  curriculumKeys: Iterable<string>,
  extraKeys: Iterable<string>,
): RoadmapNextTarget | null {
  const currSet = curriculumKeys instanceof Set ? curriculumKeys : new Set(curriculumKeys);
  const extraSet = extraKeys instanceof Set ? extraKeys : new Set(extraKeys);

  const uncompleted: RoadmapNodeRef[] = [];
  for (const bucket of buildFlatStageBuckets(track)) {
    for (const ref of bucket.refs) {
      if (!isRoadmapNodeCompleted(ref.node, currSet, extraSet)) {
        uncompleted.push(ref);
      }
    }
  }

  if (uncompleted.length === 0) return null;

  const chosen = uncompleted.find((ref) => ref.node.published) ?? uncompleted[0];
  const deps = computeRoadmapNodeDependencies(track, chosen.node.node_id);
  const totalPrereqs = deps?.prerequisites.length ?? 0;
  const completedPrereqs = deps
    ? deps.prerequisites.filter((p) => isRoadmapNodeCompleted(p.node, currSet, extraSet)).length
    : 0;

  let reason: string;
  if (totalPrereqs === 0) {
    reason = `路线入门首站（Stage ${chosen.stageNumber}），建议由此开启通关之旅`;
  } else if (completedPrereqs === totalPrereqs) {
    reason = `前置 ${totalPrereqs}/${totalPrereqs} 项基石已就绪，可立即顺畅攻坚`;
  } else {
    reason = `当前最早未通关节点（前置已完成 ${completedPrereqs}/${totalPrereqs} 项）`;
  }

  return {
    node: chosen.node,
    stageId: chosen.stageId,
    stageNumber: chosen.stageNumber,
    stageTitle: chosen.stageTitle,
    remainingCount: uncompleted.length,
    completedPrereqs,
    totalPrereqs,
    reason,
  };
}

/**
 * 汇总当前路线的阶段里程碑、累计学时与勋章认证等级。
 */
export function computeRoadmapMasteryStats(
  track: RoadmapTrack,
  curriculumKeys: Iterable<string>,
  extraKeys: Iterable<string>,
): RoadmapMasteryStats {
  const currSet = curriculumKeys instanceof Set ? curriculumKeys : new Set(curriculumKeys);
  const extraSet = extraKeys instanceof Set ? extraKeys : new Set(extraKeys);
  const progress = computeRoadmapTrackProgress(track, currSet, extraSet);

  const completedStageIds: string[] = [];
  const completedStageTitles: string[] = [];
  let totalActiveStages = 0;
  let completedMinutes = 0;
  let totalMinutes = 0;

  for (const stage of track.stages) {
    if (!stage.nodes || stage.nodes.length === 0) continue;
    totalActiveStages += 1;
    let stageDone = 0;
    for (const node of stage.nodes) {
      const mins = Math.max(5, Math.round(node.estimated_minutes || 15));
      totalMinutes += mins;
      if (isRoadmapNodeCompleted(node, currSet, extraSet)) {
        stageDone += 1;
        completedMinutes += mins;
      }
    }
    if (stageDone === stage.nodes.length) {
      completedStageIds.push(stage.stage_id);
      completedStageTitles.push(stage.title);
    }
  }

  const completedStageCount = completedStageIds.length;
  const completedHours = Number((completedMinutes / 60).toFixed(1));
  const totalHours = Number((totalMinutes / 60).toFixed(1));
  const milestoneUnlocked = completedStageCount >= 1 || progress.badgeUnlocked;

  let unlockedHonorLabel: string;
  let certificateHeadline: string;
  if (progress.badgeUnlocked) {
    unlockedHonorLabel = `满星通关 · ${track.badge.title}`;
    certificateHeadline = '全线满星通关认证';
  } else if (progress.badgeTier === 'practitioner') {
    unlockedHonorLabel = `实战者 · ${track.badge.title}`;
    certificateHeadline = '高阶攻坚阶段认证';
  } else if (progress.badgeTier === 'explorer') {
    unlockedHonorLabel = `探索者 · ${track.badge.title}`;
    certificateHeadline = completedStageCount >= 1 ? '阶段里程碑通关认证' : '路线探索纪念卡';
  } else if (completedStageCount >= 1) {
    unlockedHonorLabel = `阶段突破者 · ${track.badge.title}`;
    certificateHeadline = '阶段里程碑通关认证';
  } else if (progress.completed > 0) {
    unlockedHonorLabel = `攻坚启程 · ${track.badge.title}`;
    certificateHeadline = '阶段学习进度纪念卡';
  } else {
    unlockedHonorLabel = `待解锁 · ${track.badge.title}`;
    certificateHeadline = '路线攻坚启程卡';
  }

  return {
    progress,
    completedStageCount,
    totalActiveStages,
    completedStageIds,
    completedStageTitles,
    completedMinutes,
    totalMinutes,
    completedHours,
    totalHours,
    milestoneUnlocked,
    unlockedHonorLabel,
    certificateHeadline,
  };
}

/**
 * 构建用于 `devlog:open-share-poster` 的路线通关/阶段攻坚认证海报载荷。
 */
export function buildRoadmapAchievementPosterPayload(
  track: RoadmapTrack,
  curriculumKeys: Iterable<string>,
  extraKeys: Iterable<string>,
  options?: { baseUrl?: string; focusStageTitle?: string },
): RoadmapAchievementPosterDetail {
  const stats = computeRoadmapMasteryStats(track, curriculumKeys, extraKeys);
  const { progress } = stats;
  const cleanBase = (options?.baseUrl || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  const shareUrl = `${cleanBase}/roadmaps?track=${encodeURIComponent(track.id)}`;

  const stageNote = options?.focusStageTitle
    ? `达成里程碑：${options.focusStageTitle}。`
    : stats.completedStageCount > 0
      ? `已完整攻克 ${stats.completedStageCount}/${stats.totalActiveStages} 个核心阶段（${stats.completedStageTitles.slice(0, 2).join(' / ')}）。`
      : '';

  const quote = progress.badgeUnlocked
    ? `全线通关「${track.title}」，完成全部 ${progress.total} 个跨语料节点、累计投入约 ${stats.completedHours} 小时，正式点亮满星勋章「${track.badge.title}」——${track.badge.description}。`
    : `${stageNote}已在「${track.title}」完成 ${progress.completed}/${progress.total} 节点（${progress.percent}%），预计累计沉淀 ${stats.completedHours}h 深度研学，向勋章「${track.badge.title}」稳步推进。`;

  const tags = Array.from(
    new Set([
      track.code,
      track.badge.title,
      stats.completedStageCount > 0
        ? `阶段通关 ${stats.completedStageCount}/${stats.totalActiveStages}`
        : `进度 ${progress.percent}%`,
      'AI研究路线图',
    ]),
  ).slice(0, 4);

  return {
    title: `${track.title} · ${stats.certificateHeadline}`,
    subtitle: `${track.code} · ${stats.unlockedHonorLabel} · 已完成 ${progress.completed}/${progress.total}（${progress.percent}%）`,
    quote,
    category: progress.badgeUnlocked
      ? 'DevLog 路线全线通关证书'
      : stats.milestoneUnlocked
        ? 'DevLog 阶段里程碑认证'
        : 'DevLog 路线攻坚纪念卡',
    tags,
    url: shareUrl,
    metrics: [
      { label: '节点完成率', value: `${progress.completed}/${progress.total} (${progress.percent}%)` },
      { label: '预计累计学时', value: `${stats.completedHours}h / ${stats.totalHours}h` },
      { label: '解锁勋章称号', value: stats.unlockedHonorLabel },
      {
        label: '阶段里程碑',
        value: `${stats.completedStageCount}/${stats.totalActiveStages} 阶段`,
      },
    ],
    theme: progress.badgeUnlocked ? 'amber' : stats.milestoneUnlocked ? 'academic' : 'midnight',
  };
}

const TRACK_STAGE_SELF_CHECK_BANK: Record<string, Record<string, StageSelfCheckItem[]>> = {
  'rl-post-training-mastery': {
    foundations: [
      {
        id: 'rl-f1',
        question: '贝尔曼期望方程与贝尔曼最优方程的本质区别是什么？为什么最优方程不再是线性方程组？',
        keyPoint: '最优方程引入 max_a 算子打破线性性，需借助压缩映射不动点（价值迭代 / 策略迭代）求解。',
      },
      {
        id: 'rl-f2',
        question: 'MC（蒙特卡洛）与 TD（时序差分）在偏差-方差权衡与自举（Bootstrapping）上有何核心差异？',
        keyPoint: 'MC 无偏高方差且需回合结束更新；TD 通过下一状态估计值自举实现单步在线更新，低方差但引入初始偏差。',
      },
    ],
    algorithms: [
      {
        id: 'rl-a1',
        question: 'PPO 的 Clip 裁剪机制如何近似信任域约束？当优势函数 A < 0 且概率比过大时梯度为何被截断？',
        keyPoint: 'Clip 将 r_t(θ) 限制在 [1-ε, 1+ε] 内并取 min，防止策略在坏动作或好动作上单步更新过猛导致崩溃。',
      },
      {
        id: 'rl-a2',
        question: 'GRPO 为什么可以完全省掉与策略模型同规模的 Critic（Value）网络，从而节省近一半显存？',
        keyPoint: '对同一 Prompt 采样 G 条轨迹，直接用组内奖励的均值与标准差做归一化估计相对优势，无需独立价值网络。',
      },
    ],
    systems: [
      {
        id: 'rl-s1',
        question: 'RLVR（可验证奖励强化学习）相比传统 RLHF 如何规避 Reward Hacking 并激发长思维链涌现？',
        keyPoint: '用数学判题器/单测执行等确定性验证替代拟合奖励模型，让模型在长推理链中自发演化反思与回溯行为。',
      },
      {
        id: 'rl-s2',
        question: 'DAPO / Dr.GRPO 针对原版 GRPO 的长度偏置（Length Bias）与熵坍塌做了哪些关键修正？',
        keyPoint: '通过 Clip-Higher、去除标准差/长度不合理加权以及动态过滤全对/全错组，维持探索熵与梯度信噪比。',
      },
    ],
    practice: [
      {
        id: 'rl-p1',
        question: '在 GRPO 仿真中增大组大小 G 与调整 KL 系数 β，分别会如何影响优势估计方差与策略偏移速度？',
        keyPoint: '增大 G 降低基线估计方差但增加采样算力；增大 β 强约束参考策略防遗忘但可能抑制新推理模式探索。',
      },
    ],
  },
  'optimizers-distributed-systems': {
    foundations: [
      {
        id: 'opt-f1',
        question: '为什么高维非凸损失地形中的鞍点与病态曲率（高条件数）会让纯 SGD 剧烈震荡？',
        keyPoint: '不同方向曲率相差悬殊时，统一学习率无法同时兼顾陡峭方向稳定与平缓方向推进。',
      },
      {
        id: 'opt-f2',
        question: 'AdamW 相对 L2 正则化版 Adam 的核心修正是什么？为什么解耦权重衰减对大模型至关重要？',
        keyPoint: 'L2 正则混入二阶矩自适应分母会削弱大梯度参数的衰减；AdamW 将权重衰减直接作用于参数更新步。',
      },
    ],
    algorithms: [
      {
        id: 'opt-a1',
        question: 'Muon 优化器为什么对二维隐藏层权重矩阵做 Newton-Schulz 正交化？它近似于哪种矩阵几何更新？',
        keyPoint: 'Newton-Schulz 将动量矩阵奇异值归一化近似 UV^T（谱范数下的最速下降），平衡各特征方向更新尺度。',
      },
      {
        id: 'opt-a2',
        question: '为什么 Embedding 层与输出 Head 通常仍保留 AdamW，而不直接套用 Muon？',
        keyPoint: '词表查找与分类头梯度极度稀疏且行语义独立，缺乏二维线性变换的频谱耦合结构。',
      },
    ],
    systems: [
      {
        id: 'opt-s1',
        question: 'ZeRO-1 / ZeRO-2 / ZeRO-3（FSDP）分别切分了哪些显存大户？通信量增加了多少？',
        keyPoint: '依次切分优化器状态、梯度、模型参数；ZeRO-3 需在前后向额外 All-Gather 参数，用通信换取线性显存扩展。',
      },
      {
        id: 'opt-s2',
        question: '3D 并行（DP + TP + PP）在节点内 NVLink 与跨机 IB 网络上应如何排布通信拓扑？',
        keyPoint: '高频高带宽的 TP 放机内 NVLink，低频点对点的 PP 与可重叠的 DP/ZeRO 跨机排布以最小化气泡。',
      },
    ],
    practice: [
      {
        id: 'opt-p1',
        question: '如何用 Roofline 模型判断一次矩阵乘或训练步处于算力受限（Compute-Bound）还是显存带宽受限（Memory-Bound）？',
        keyPoint: '比较算术强度（FLOPs/Byte）与硬件拐点（峰值算力/显存带宽），低于拐点则优先融合算子减少访存。',
      },
    ],
  },
  'attention-inference-engine': {
    foundations: [
      {
        id: 'attn-f1',
        question: 'Scaled Dot-Product Attention 为什么要除以 √d_k？如果不缩放会导致 Softmax 出现什么问题？',
        keyPoint: '点积方差随 d_k 线性增长，不缩放会将 Softmax 推入饱和区导致梯度几乎消失。',
      },
      {
        id: 'attn-f2',
        question: 'RoPE 旋转位置编码如何让绝对位置变换在内积中自然退化为相对位置差 (m - n)？',
        keyPoint: '二维复平面旋转矩阵满足正交性与角度可加性 R_m^T R_n = R_{n-m}，保持相对位置平移不变。',
      },
    ],
    algorithms: [
      {
        id: 'attn-a1',
        question: 'FlashAttention 如何借助 Online Softmax 与分块 Tiling 在不实例化 N×N 注意力矩阵的情况下算出精确结果？',
        keyPoint: '按块在 SRAM 内增量维护当前最大值 m_i 与归一化分母 l_i，利用重缩放因子实时修正输出累加器。',
      },
      {
        id: 'attn-a2',
        question: 'DeepSeek MLA 相比 GQA 如何进一步压缩 KV Cache，同时解决低秩投影与 RoPE 的耦合冲突？',
        keyPoint: '将 KV 联合压缩为低秩潜在向量 c_KV 缓存，并对位置编码采用 Decoupled RoPE 分离通道避免矩阵吸收失效。',
      },
    ],
    systems: [
      {
        id: 'attn-s1',
        question: 'PagedAttention 借鉴操作系统虚拟内存分页思想，彻底消除了哪种 KV Cache 显存浪费？',
        keyPoint: '消除按最大序列长度预留造成的内部碎片与连续显存分配造成的外部碎片，并支持跨请求前缀块共享。',
      },
      {
        id: 'attn-s2',
        question: 'Chunked Prefill 为什么能在长文本高并发场景下同时守住 TTFT 与解码端 P99 TPOT 抖动？',
        keyPoint: '将超长 Prefill 切片并与 Decode 混合组批，避免单次大 Prefill 独占 GPU 阻断正在吐字的请求。',
      },
    ],
    practice: [
      {
        id: 'attn-p1',
        question: '为什么 Prefill 阶段偏算力受限而 Decode 阶段几乎总是显存带宽受限？增大 Batch Size 如何改变瓶颈？',
        keyPoint: 'Decode 每生成 1 token 都要整读权重与 KV Cache，算术强度极低；增大 Batch 可摊薄权重读取提升利用率。',
      },
    ],
  },
  'multimodal-world-models-path': {
    foundations: [
      {
        id: 'mm-f1',
        question: 'CLIP 的对称 InfoNCE 对比损失如何将图像与文本拉入同一个共享语义球面？Batch Size 为何如此关键？',
        keyPoint: '最大化正样本图文对余弦相似度并推远批内全部负样本，大 Batch 直接提供更丰富难负例提升表征判别力。',
      },
      {
        id: 'mm-f2',
        question: 'ViT 将图像切成 Patch 后，相比 CNN 失去了哪些归纳偏置，又因此换来了怎样的 Scaling 潜力？',
        keyPoint: '弱化局部平移等变性先验，但通过全局自注意力与大规模图文数据展现出更强的长程建模与扩展规律。',
      },
    ],
    algorithms: [
      {
        id: 'mm-a1',
        question: '现代 VLM（如 LLaVA / Qwen-VL）如何通过视觉投影器与动态分辨率切图避免高分辨率文字/图表失真？',
        keyPoint: '采用 AnyRes/动态 Patch 切分保留原图纵横比与细节，再用 MLP/Cross-Attention 对齐到 LLM 词向量空间。',
      },
      {
        id: 'mm-a2',
        question: 'DiT 与 Flow Matching 相比早期 U-Net + DDPM，在训练目标与视频生成扩展性上有何跃升？',
        keyPoint: 'Flow Matching 沿直线概率路径回归速度场更平滑稳定，DiT 复用 Transformer 架构天然适配三维时空 Patch。',
      },
    ],
    systems: [
      {
        id: 'mm-s1',
        question: 'JEPA（联合嵌入预测架构）与像素级自回归/扩散世界模型的根本哲学分歧是什么？',
        keyPoint: 'JEPA 在抽象潜在表征空间预测未来，主动丢弃树叶飘动等不可预测的像素级高频噪声。',
      },
      {
        id: 'mm-s2',
        question: '长视频世界模型如何缓解自回归滚动预测中的物理一致性漂移与时序遗忘？',
        keyPoint: '结合时空因果注意力、动作条件控制、潜空间压缩与关键帧记忆缓冲维持物体恒常性与因果物理规律。',
      },
    ],
    practice: [
      {
        id: 'mm-p1',
        question: '当跨模态余弦相似度矩阵对角线不够尖锐时，应该检查温度系数 τ 还是特征 L2 归一化？',
        keyPoint: '两者都关键：必须先对图文向量做严格 L2 归一化，再用可学习温度 τ 控制分布锐度防止梯度过小或坍缩。',
      },
    ],
  },
  'production-agent-sag2': {
    foundations: [
      {
        id: 'ag-f1',
        question: 'ReAct 循环（Thought → Action → Observation）相比一次性 Prompt 的核心能力跃迁在哪里？',
        keyPoint: '把外部环境反馈引入推理闭环，允许模型根据工具返回的真实观察动态纠偏而非闭门幻觉。',
      },
      {
        id: 'ag-f2',
        question: 'Okapi BM25 相比原始 TF-IDF 增加了哪两项核心机制（词频饱和与文档长度归一化）？',
        keyPoint: '通过 k1 控制词频边际收益递减防关键词堆砌，通过 b 惩罚冗长文档避免长文天然占优。',
      },
    ],
    algorithms: [
      {
        id: 'ag-a1',
        question: '为什么生产级 Agent 往往用显式状态机（LangGraph / DAG）约束自由循环，而非完全放任自回归？',
        keyPoint: '显式状态机提供可观测检查点、步数上限、失败回退与人在回路中断，把不可控概率行为收束为工程闭环。',
      },
      {
        id: 'ag-a2',
        question: 'Agentic-SAG2 零向量多跳超图检索如何不依赖 Embedding 向量库就完成跨文档隐式推理？',
        keyPoint: '基于倒排/BM25 定位种子节点后，沿实体-超边图结构执行多跳扩展与证据子图聚合，可解释且零向量运维成本。',
      },
    ],
    systems: [
      {
        id: 'ag-s1',
        question: '构建生产只读 AI 沙箱时，为什么“物理层只读挂载 + 凭证隔离”远胜过“只在 Prompt 里写不要删库”？',
        keyPoint: 'Prompt 约束易被注入绕过；容器 --read-only、:ro 卷挂载、cap-drop=ALL 与零写密钥注入提供不可绕过的硬边界。',
      },
      {
        id: 'ag-s2',
        question: '面向 Agent 的上下文压缩与工具返回裁剪应遵守什么原则，才能不丢失关键事实证据？',
        keyPoint: '优先保留高信噪比结构化摘录、来源 ID 与关键指标，对冗长原始日志做分层摘要并保留按需回查路径。',
      },
    ],
    practice: [
      {
        id: 'ag-p1',
        question: '在 Tool Schema 设计中，清晰的字段枚举、严格类型与失败自解释错误信息为何能显著降低工具调用失败率？',
        keyPoint: '约束参数空间减少模型猜测，结构化报错可直接作为下一轮 Observation 引导 Agent 自动修正参数。',
      },
    ],
  },
  'embodied-zero-to-vla-path': {
    foundations: [
      {
        id: 'emb-f1',
        question: '机器人运动学中，正运动学（FK）与逆运动学（IK）分别解决什么问题？为什么 IK 常存在多解或奇异点？',
        keyPoint: 'FK 由关节角算末端位姿（唯一解）；IK 由目标位姿反推关节角，高自由度机械臂存在冗余解与雅可比降秩奇异点。',
      },
      {
        id: 'emb-f2',
        question: '模仿学习（Behavior Cloning）在真实部署时为何容易遭遇分布偏移（Covariate Shift）导致误差滚雪球？',
        keyPoint: '单步微小误差把机器人带到专家数据未覆盖的状态，策略缺乏恢复演示，误差随时间步呈二次方累积。',
      },
    ],
    algorithms: [
      {
        id: 'emb-a1',
        question: 'ACT（Action Chunking）与 Diffusion Policy 如何解决多模态动作分布平均化导致的“左右摇摆”僵局？',
        keyPoint: '预测动作块减少复合误差，并用 CVAE/扩散去噪建模多峰条件动作分布，避免均方误差取均值落到障碍物上。',
      },
      {
        id: 'emb-a2',
        question: '端到端 VLA（Vision-Language-Action）如何将连续机械臂动作与多模态大模型的离散语义表征打通？',
        keyPoint: '通过动作分桶离散化 Token 或外挂连续 Flow/Diffusion Action Expert，把视觉语言推理直接映射为高频控制指令。',
      },
    ],
    systems: [
      {
        id: 'emb-s1',
        question: '为什么具身系统常采用“慢脑 VLM 语义规划 + 快脑高频动作头”双系统分层架构？',
        keyPoint: '大模型推理延迟难以满足 50–100Hz 实时闭环控制，分层解耦兼顾长程语义泛化与底层敏捷抗扰。',
      },
      {
        id: 'emb-s2',
        question: 'Sim-to-Real 迁移中的域随机化（Domain Randomization）与真实触觉/力反馈各自弥补哪类现实鸿沟？',
        keyPoint: '域随机化覆盖视觉光照与动力学参数误差；力/触觉反馈则在接触丰富操作中提供视觉难以观测的物理约束。',
      },
    ],
    practice: [
      {
        id: 'emb-p1',
        question: '在闭环策略评估中，为什么除了成功率之外还必须跟踪轨迹平滑度、恢复能力与推理控制延迟？',
        keyPoint: '真机硬件对抖动冲击与延迟极度敏感，高平滑度与异常自恢复才是走出实验室的关键工程门槛。',
      },
    ],
  },
};

/**
 * 获取指定路线与阶段的核心自检问题速览（内置六大路线 24 阶段精选自检题库 + 通用兜底）。
 */
export function getStageSelfCheckQuestions(
  trackId: string,
  stage: Pick<RoadmapStage, 'stage_id' | 'stage_key' | 'stage_number' | 'title' | 'subtitle' | 'nodes'>,
): StageSelfCheckItem[] {
  const bank = TRACK_STAGE_SELF_CHECK_BANK[trackId]?.[stage.stage_key];
  if (bank && bank.length > 0) return bank;

  const sampleTitles = stage.nodes
    .slice(0, 2)
    .map((n) => `《${n.title}》`)
    .join(' 与 ');
  return [
    {
      id: `${stage.stage_id}-q1`,
      question: `不看笔记，能否用 3 句话讲清「${stage.title}」解决的核心痛点（${stage.subtitle}）？`,
      keyPoint: '能从“旧方法瓶颈 → 本阶段关键突破 → 代价与边界”三条线口述即算真正吸收。',
    },
    {
      id: `${stage.stage_id}-q2`,
      question: sampleTitles
        ? `${sampleTitles} 之间存在怎样的承上启下关系，以及在真实工程落地时最容易踩什么坑？`
        : `完成 Stage ${stage.stage_number} 后，你能否给出一个可复现的最小验证实验来证明自己掌握了核心机制？`,
      keyPoint: '结合阶段内原创推导、专栏推演或沙盒实验，建立可迁移的直觉与排查清单。',
    },
  ];
}
