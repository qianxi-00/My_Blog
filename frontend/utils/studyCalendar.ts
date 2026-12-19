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
