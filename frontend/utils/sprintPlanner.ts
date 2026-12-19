/**
 * 六大研究路线图：拓扑感知的周度冲刺学习排期引擎（Sprint Planner）
 *
 * 设计原则：
 * 1. 零外部依赖，复用 studyCalendar.ts 中的路线图类型、日期工具与先修依赖图；
 * 2. 先按 Stage 顺序与 DAG 先修依赖做 Kahn 拓扑排序（确保所有未读先修排在后继之前）；
 * 3. 自动跳过已通关节点，按每周学时预算（4h/8h/14h/20h）贪心装桶为 Week 1..K（数学上对周预算单调不增）；
 * 4. 100% 全通关时输出毕业贺词与 `/deck?mode=exam` 认证统考入口；
 * 5. 生成可直接粘贴到 GitHub Issue / Obsidian / Notion 的 GFM 勾选打卡清单（.md）。
 */

import {
  DEFAULT_SITE_ORIGIN,
  RoadmapNode,
  RoadmapNodeKind,
  RoadmapTrack,
  computeRoadmapNodeDependencies,
  formatLocalDateYmd,
  parseYmdToUtcDate,
} from './studyCalendar';

export type SprintWeeklyHours = 4 | 8 | 14 | 20;

export interface SprintWeeklyTier {
  hours: SprintWeeklyHours;
  label: string;
  shortLabel: string;
  subtitle: string;
  minutesPerWeek: number;
}

export const SPRINT_WEEKLY_TIERS: ReadonlyArray<SprintWeeklyTier> = [
  {
    hours: 4,
    label: '4h/周 轻松业余',
    shortLabel: '4h/周',
    subtitle: '轻松业余',
    minutesPerWeek: 4 * 60,
  },
  {
    hours: 8,
    label: '8h/周 稳健进阶',
    shortLabel: '8h/周',
    subtitle: '稳健进阶',
    minutesPerWeek: 8 * 60,
  },
  {
    hours: 14,
    label: '14h/周 高强冲刺',
    shortLabel: '14h/周',
    subtitle: '高强冲刺',
    minutesPerWeek: 14 * 60,
  },
  {
    hours: 20,
    label: '20h/周 全脱产集训',
    shortLabel: '20h/周',
    subtitle: '全脱产集训',
    minutesPerWeek: 20 * 60,
  },
];

export const DEFAULT_SPRINT_WEEKLY_HOURS: SprintWeeklyHours = 8;
export const SPRINT_EXAM_URL = '/deck?mode=exam';

export interface SprintNodeItem {
  nodeId: string;
  title: string;
  badge: string;
  kind: RoadmapNodeKind;
  url: string;
  stageId: string;
  stageNumber: number;
  stageTitle: string;
  estimatedMinutes: number;
  prerequisiteIds: string[];
  prerequisiteTitles: string[];
}

export interface SprintWeek {
  weekNumber: number;
  label: string;
  startDate: string;
  endDate: string;
  totalMinutes: number;
  totalHours: number;
  utilizationPercent: number;
  stageTitles: string[];
  milestone: string;
  items: SprintNodeItem[];
}

export interface SprintPlan {
  trackId: string;
  trackCode: string;
  trackTitle: string;
  badgeTitle: string;
  weeklyHours: SprintWeeklyHours;
  weeklyTierLabel: string;
  weeklyMinutesBudget: number;
  startDate: string;
  estimatedFinishDate: string;
  totalNodes: number;
  masteredCount: number;
  remainingCount: number;
  totalRemainingMinutes: number;
  totalRemainingHours: number;
  totalWeeks: number;
  isGraduated: boolean;
  graduationMessage: string | null;
  examUrl: string;
  weeks: SprintWeek[];
  masteredItems: SprintNodeItem[];
  baseUrl: string;
}

export interface BuildSprintPlanOptions {
  track: RoadmapTrack;
  masteredIds: Iterable<string>;
  weeklyHours: SprintWeeklyHours;
  startDate?: string;
  baseUrl?: string;
}

interface IndexedNode {
  item: SprintNodeItem;
  stageIndex: number;
  orderIndex: number;
}

function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function formatUtcYmd(d: Date): string {
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

function addUtcDays(base: Date, days: number): Date {
  const next = new Date(base.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function resolveBaseUrl(baseUrl?: string): string {
  return (baseUrl || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
}

function resolveAbsoluteUrl(url: string, baseUrl: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const path = url.startsWith('/') ? url : `/${url}`;
  return `${baseUrl}${path}`;
}

function normalizeNodeMinutes(node: RoadmapNode): number {
  const raw = Number(node.estimated_minutes);
  if (!Number.isFinite(raw) || raw <= 0) return 25;
  return Math.max(5, Math.round(raw));
}

function resolveWeeklyTier(weeklyHours: SprintWeeklyHours): SprintWeeklyTier {
  return (
    SPRINT_WEEKLY_TIERS.find((t) => t.hours === weeklyHours) ??
    SPRINT_WEEKLY_TIERS[1]
  );
}

/**
 * 基于 Stage 顺序与先修依赖图执行确定性拓扑排序（Kahn 算法）。
 * 遇环或缺失依赖时自动回退到原 Stage 顺序，保证零丢节点、零死循环。
 */
function buildTopologicalOrder(entries: IndexedNode[]): IndexedNode[] {
  const byId = new Map<string, IndexedNode>();
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const entry of entries) {
    byId.set(entry.item.nodeId, entry);
    inDegree.set(entry.item.nodeId, 0);
    adj.set(entry.item.nodeId, []);
  }

  for (const entry of entries) {
    for (const prereqId of entry.item.prerequisiteIds) {
      if (prereqId === entry.item.nodeId || !byId.has(prereqId)) continue;
      adj.get(prereqId)!.push(entry.item.nodeId);
      inDegree.set(entry.item.nodeId, (inDegree.get(entry.item.nodeId) ?? 0) + 1);
    }
  }

  const compareEntries = (a: IndexedNode, b: IndexedNode) => {
    if (a.stageIndex !== b.stageIndex) return a.stageIndex - b.stageIndex;
    return a.orderIndex - b.orderIndex;
  };

  const ready: IndexedNode[] = entries
    .filter((entry) => (inDegree.get(entry.item.nodeId) ?? 0) === 0)
    .sort(compareEntries);

  const ordered: IndexedNode[] = [];
  const visited = new Set<string>();

  while (ready.length > 0) {
    const current = ready.shift()!;
    if (visited.has(current.item.nodeId)) continue;
    visited.add(current.item.nodeId);
    ordered.push(current);

    for (const nextId of adj.get(current.item.nodeId) ?? []) {
      const nextDeg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, nextDeg);
      if (nextDeg === 0 && !visited.has(nextId)) {
        const nextEntry = byId.get(nextId);
        if (nextEntry) {
          ready.push(nextEntry);
          ready.sort(compareEntries);
        }
      }
    }
  }

  // 防御性补全：极端情况下若存在环，按原顺序追加剩余节点
  if (ordered.length < entries.length) {
    for (const entry of entries) {
      if (!visited.has(entry.item.nodeId)) {
        ordered.push(entry);
      }
    }
  }

  return ordered;
}

/**
 * 构建拓扑感知的周度冲刺学习排期计划。
 */
export function buildSprintPlan(options: BuildSprintPlanOptions): SprintPlan {
  const { track, masteredIds, weeklyHours } = options;
  const tier = resolveWeeklyTier(weeklyHours);
  const baseUrl = resolveBaseUrl(options.baseUrl);
  const normalizedStartDate = options.startDate?.trim() || formatLocalDateYmd(new Date());
  const startUtc = parseYmdToUtcDate(normalizedStartDate);
  const startDateYmd = formatUtcYmd(startUtc);

  const masteredSet = masteredIds instanceof Set ? masteredIds : new Set(masteredIds);

  const allEntries: IndexedNode[] = [];
  const stageLastNodeId = new Map<string, string>();
  let orderIndex = 0;

  for (let stageIdx = 0; stageIdx < track.stages.length; stageIdx += 1) {
    const stage = track.stages[stageIdx];
    for (const node of stage.nodes) {
      const dep = computeRoadmapNodeDependencies(track, node.node_id);
      const prerequisiteIds = dep?.prerequisiteIds ?? [];
      const prerequisiteTitles = (dep?.prerequisites ?? []).map((ref) => ref.node.title);

      allEntries.push({
        item: {
          nodeId: node.node_id,
          title: node.title,
          badge: node.badge,
          kind: node.kind,
          url: node.url,
          stageId: stage.stage_id,
          stageNumber: stage.stage_number,
          stageTitle: stage.title,
          estimatedMinutes: normalizeNodeMinutes(node),
          prerequisiteIds,
          prerequisiteTitles,
        },
        stageIndex: stageIdx,
        orderIndex,
      });
      stageLastNodeId.set(stage.stage_id, node.node_id);
      orderIndex += 1;
    }
  }

  const totalNodes = allEntries.length;
  const masteredItems = allEntries
    .filter((entry) => masteredSet.has(entry.item.nodeId))
    .map((entry) => entry.item);

  const remainingEntries = allEntries.filter(
    (entry) => !masteredSet.has(entry.item.nodeId),
  );
  const sortedRemaining = buildTopologicalOrder(remainingEntries);

  const totalRemainingMinutes = sortedRemaining.reduce(
    (sum, entry) => sum + entry.item.estimatedMinutes,
    0,
  );
  const totalRemainingHours = Number((totalRemainingMinutes / 60).toFixed(1));

  // 贪心顺序装桶到 Week 1..K（对周学时预算严格单调不增）
  const weeks: SprintWeek[] = [];
  let currentBucket: SprintNodeItem[] = [];
  let currentMinutes = 0;

  const flushBucket = () => {
    if (currentBucket.length === 0) return;
    const weekNumber = weeks.length + 1;
    const weekStart = addUtcDays(startUtc, (weekNumber - 1) * 7);
    const weekEnd = addUtcDays(weekStart, 6);
    const stageTitles = Array.from(new Set(currentBucket.map((item) => item.stageTitle)));
    const completedStage = currentBucket.find(
      (item) => stageLastNodeId.get(item.stageId) === item.nodeId,
    );
    const isFinalWeek =
      weeks.length === 0
        ? currentBucket.length === sortedRemaining.length
        : sortedRemaining.length > 0 &&
          currentBucket[currentBucket.length - 1].nodeId ===
            sortedRemaining[sortedRemaining.length - 1].item.nodeId;

    const milestone = isFinalWeek
      ? `冲刺收官：解锁「${track.badge.title}」满星徽章`
      : completedStage
        ? `阶段里程碑：攻克「${completedStage.stageTitle}」`
        : `稳步推进「${stageTitles[0]}」（${currentBucket.length} 节点）`;

    weeks.push({
      weekNumber,
      label: `Week ${weekNumber}`,
      startDate: formatUtcYmd(weekStart),
      endDate: formatUtcYmd(weekEnd),
      totalMinutes: currentMinutes,
      totalHours: Number((currentMinutes / 60).toFixed(1)),
      utilizationPercent: Math.min(
        100,
        Math.round((currentMinutes / tier.minutesPerWeek) * 100),
      ),
      stageTitles,
      milestone,
      items: currentBucket,
    });
    currentBucket = [];
    currentMinutes = 0;
  };

  for (const entry of sortedRemaining) {
    const duration = entry.item.estimatedMinutes;
    if (currentBucket.length > 0 && currentMinutes + duration > tier.minutesPerWeek) {
      flushBucket();
    }
    currentBucket.push(entry.item);
    currentMinutes += duration;
  }
  flushBucket();

  const isGraduated = totalNodes > 0 && sortedRemaining.length === 0;
  const graduationMessage = isGraduated
    ? `恭喜全线通关「${track.title}」！全部 ${totalNodes} 个节点已掌握，徽章「${track.badge.title}」已满星点亮，前往统考领取专属认证证书。`
    : null;
  const estimatedFinishDate =
    weeks.length > 0 ? weeks[weeks.length - 1].endDate : startDateYmd;

  return {
    trackId: track.id,
    trackCode: track.code,
    trackTitle: track.title,
    badgeTitle: track.badge.title,
    weeklyHours: tier.hours,
    weeklyTierLabel: tier.label,
    weeklyMinutesBudget: tier.minutesPerWeek,
    startDate: startDateYmd,
    estimatedFinishDate,
    totalNodes,
    masteredCount: masteredItems.length,
    remainingCount: sortedRemaining.length,
    totalRemainingMinutes,
    totalRemainingHours,
    totalWeeks: weeks.length,
    isGraduated,
    graduationMessage,
    examUrl: SPRINT_EXAM_URL,
    weeks,
    masteredItems,
    baseUrl,
  };
}

/**
 * 一键生成可直接粘贴到 GitHub Issue / Obsidian / Notion 的 GFM 勾选打卡清单（.md）。
 */
export function buildSprintChecklistMarkdown(plan: SprintPlan): string {
  const lines: string[] = [];
  const fullExamUrl = resolveAbsoluteUrl(plan.examUrl, plan.baseUrl);

  lines.push(`# ${plan.trackCode} · ${plan.trackTitle} — 周度冲刺打卡清单`);
  lines.push('');
  lines.push(`- 投入档位：**${plan.weeklyTierLabel}**`);
  lines.push(`- 冲刺起始：**${plan.startDate}**`);
  lines.push(`- 预计结业：**${plan.estimatedFinishDate}**（共 **${plan.totalWeeks}** 周）`);
  lines.push(
    `- 当前进度：已掌握 **${plan.masteredCount}/${plan.totalNodes}** · 剩余 **${plan.remainingCount}** 节点（约 **${plan.totalRemainingHours}h**）`,
  );
  lines.push('');

  if (plan.isGraduated) {
    lines.push('## 🎉 满级毕业达成');
    lines.push('');
    lines.push(plan.graduationMessage || `已全部通关「${plan.trackTitle}」！`);
    lines.push('');
    lines.push(`- [x] 全线通关达成，解锁徽章「${plan.badgeTitle}」`);
    lines.push(`- [ ] 前往认证统考：[五大 AI 专栏通关认证统考](${fullExamUrl})`);
    lines.push('');
    return lines.join('\n');
  }

  if (plan.masteredItems.length > 0) {
    lines.push(`## 已掌握先修节点（${plan.masteredItems.length}）`);
    lines.push('');
    for (const item of plan.masteredItems) {
      const absUrl = resolveAbsoluteUrl(item.url, plan.baseUrl);
      lines.push(
        `- [x] 已掌握先修: [${item.title}](${absUrl}) · ${item.badge}（约 ${item.estimatedMinutes}m）`,
      );
    }
    lines.push('');
  }

  if (plan.weeks.length > 0) {
    lines.push('## 周度冲刺排期');
    lines.push('');
    for (const week of plan.weeks) {
      lines.push(
        `### ${week.label}（${week.startDate} ~ ${week.endDate} · 约 ${week.totalHours}h · 负载 ${week.utilizationPercent}%）`,
      );
      lines.push('');
      lines.push(`> 里程碑目标：${week.milestone}`);
      lines.push('');
      for (const item of week.items) {
        const absUrl = resolveAbsoluteUrl(item.url, plan.baseUrl);
        lines.push(
          `- [ ] ${week.label}: [${item.title}](${absUrl}) · ${item.badge}（约 ${item.estimatedMinutes}m）`,
        );
      }
      lines.push('');
    }
  } else {
    lines.push('当前路线暂无待排期节点。');
    lines.push('');
  }

  lines.push('---');
  lines.push(`结业后推荐：[前往五大 AI 专栏通关认证统考](${fullExamUrl})`);
  lines.push('');

  return lines.join('\n');
}
