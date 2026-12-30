import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Award,
  BookOpen,
  Bot,
  Calendar,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clock,
  Compass,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Flame,
  FlaskConical,
  GitBranch,
  GraduationCap,
  HelpCircle,
  Layers,
  Lock,
  Medal,
  MessageSquare,
  Navigation,
  RotateCcw,
  Sparkles,
  Target,
  Trophy,
  Workflow,
  X,
  Zap,
} from 'lucide-react';
import api from '../api/config';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { copyToClipboard } from '../utils/helpers';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_TABS, useMotion } from '../components/motion';
import {
  LEARNING_PROGRESS_EVENT,
  readCompletedLessonKeys,
} from '../utils/learningProgress';
import { usePageMeta } from '../utils/pageMeta';
import {
  BadgeTier,
  ROADMAP_PROGRESS_EVENT,
  RoadmapAccent,
  RoadmapNode,
  RoadmapNodeKind,
  RoadmapTrack,
  RoadmapTrackProgress,
  RoadmapsApiResponse,
  STUDY_SCHEDULE_MODES,
  StageSelfCheckItem,
  StudyScheduleMode,
  buildRoadmapAchievementPosterPayload,
  buildStudyPlan,
  computeRoadmapMasteryStats,
  computeRoadmapNodeDependencies,
  computeRoadmapTrackProgress,
  findNextRecommendedNode,
  formatLocalDateYmd,
  generateStudyPlanIcs,
  generateStudyPlanMarkdown,
  getStageSelfCheckQuestions,
  isRoadmapNodeCompleted,
  readRoadmapExtraKeys,
  toggleRoadmapNodeCompleted,
  triggerRoadmapFileDownload,
} from '../utils/studyCalendar';
import {
  DEFAULT_SPRINT_WEEKLY_HOURS,
  SPRINT_WEEKLY_TIERS,
  SprintWeeklyHours,
  buildSprintChecklistMarkdown,
  buildSprintPlan,
} from '../utils/sprintPlanner';

type NodeKindFilter = 'all' | 'todo' | 'article' | 'curriculum' | 'hotspot' | 'practice';

const ACCENT_STYLES: Record<
  RoadmapAccent,
  {
    lineBg: string;
    lineText: string;
    badgeBg: string;
    ring: string;
    bar: string;
    dot: string;
    softCard: string;
  }
> = {
  violet: {
    lineBg: 'bg-violet-600 dark:bg-violet-500',
    lineText: 'text-violet-600 dark:text-violet-400',
    badgeBg: 'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60',
    ring: 'ring-violet-500/30 border-violet-400 dark:border-violet-500/70',
    bar: 'bg-violet-500',
    dot: 'bg-violet-500 ring-violet-500/20',
    softCard: 'bg-violet-50/60 dark:bg-violet-950/25 border-violet-200/70 dark:border-violet-800/50',
  },
  amber: {
    lineBg: 'bg-amber-500 dark:bg-amber-500',
    lineText: 'text-amber-600 dark:text-amber-400',
    badgeBg: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
    ring: 'ring-amber-500/30 border-amber-400 dark:border-amber-500/70',
    bar: 'bg-amber-500',
    dot: 'bg-amber-500 ring-amber-500/20',
    softCard: 'bg-amber-50/60 dark:bg-amber-950/25 border-amber-200/70 dark:border-amber-800/50',
  },
  sky: {
    lineBg: 'bg-sky-600 dark:bg-sky-500',
    lineText: 'text-sky-600 dark:text-sky-400',
    badgeBg: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60',
    ring: 'ring-sky-500/30 border-sky-400 dark:border-sky-500/70',
    bar: 'bg-sky-500',
    dot: 'bg-sky-500 ring-sky-500/20',
    softCard: 'bg-sky-50/60 dark:bg-sky-950/25 border-sky-200/70 dark:border-sky-800/50',
  },
  emerald: {
    lineBg: 'bg-emerald-600 dark:bg-emerald-500',
    lineText: 'text-emerald-600 dark:text-emerald-400',
    badgeBg: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
    ring: 'ring-emerald-500/30 border-emerald-400 dark:border-emerald-500/70',
    bar: 'bg-emerald-500',
    dot: 'bg-emerald-500 ring-emerald-500/20',
    softCard: 'bg-emerald-50/60 dark:bg-emerald-950/25 border-emerald-200/70 dark:border-emerald-800/50',
  },
  indigo: {
    lineBg: 'bg-indigo-600 dark:bg-indigo-500',
    lineText: 'text-indigo-600 dark:text-indigo-400',
    badgeBg: 'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800/60',
    ring: 'ring-indigo-500/30 border-indigo-400 dark:border-indigo-500/70',
    bar: 'bg-indigo-500',
    dot: 'bg-indigo-500 ring-indigo-500/20',
    softCard: 'bg-indigo-50/60 dark:bg-indigo-950/25 border-indigo-200/70 dark:border-indigo-800/50',
  },
  rose: {
    lineBg: 'bg-rose-600 dark:bg-rose-500',
    lineText: 'text-rose-600 dark:text-rose-400',
    badgeBg: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
    ring: 'ring-rose-500/30 border-rose-400 dark:border-rose-500/70',
    bar: 'bg-rose-500',
    dot: 'bg-rose-500 ring-rose-500/20',
    softCard: 'bg-rose-50/60 dark:bg-rose-950/25 border-rose-200/70 dark:border-rose-800/50',
  },
};

const KIND_BADGE_STYLES: Record<RoadmapNodeKind, { cls: string; icon: React.ReactNode }> = {
  article: {
    cls: 'bg-blue-50 text-blue-700 border-blue-200/80 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800/60',
    icon: <FileText className="w-3 h-3" />,
  },
  curriculum: {
    cls: 'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60',
    icon: <GraduationCap className="w-3 h-3" />,
  },
  hotspot: {
    cls: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
    icon: <Flame className="w-3 h-3" />,
  },
  lab: {
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
    icon: <FlaskConical className="w-3 h-3" />,
  },
  deck: {
    cls: 'bg-cyan-50 text-cyan-700 border-cyan-200/80 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-800/60',
    icon: <Layers className="w-3 h-3" />,
  },
  forum: {
    cls: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
    icon: <MessageSquare className="w-3 h-3" />,
  },
};

const BADGE_TIER_META: Record<BadgeTier, { label: string; cls: string }> = {
  locked: {
    label: '未解锁',
    cls: 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
  },
  explorer: {
    label: '探索者 · 25%+',
    cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60',
  },
  practitioner: {
    label: '实战者 · 65%+',
    cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
  },
  master: {
    label: '已通关 · 满星徽章',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-300 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-700',
  },
};

const START_HOUR_OPTIONS: ReadonlyArray<{ label: string; hour: number; minute: number }> = [
  { label: '07:30 晨间专注', hour: 7, minute: 30 },
  { label: '09:00 上午黄金档', hour: 9, minute: 0 },
  { label: '12:30 午休精读', hour: 12, minute: 30 },
  { label: '20:00 晚间攻坚', hour: 20, minute: 0 },
  { label: '21:30 睡前复盘', hour: 21, minute: 30 },
];

const NODE_FILTER_TABS: ReadonlyArray<{ key: NodeKindFilter; label: string }> = [
  { key: 'all', label: '全部节点' },
  { key: 'todo', label: '仅未通关' },
  { key: 'article', label: '原创长文' },
  { key: 'curriculum', label: '教学专栏' },
  { key: 'hotspot', label: '前沿精读' },
  { key: 'practice', label: '实验与闪卡' },
];

function renderTrackIcon(iconName: string, className = 'w-5 h-5') {
  switch (iconName) {
    case 'Target':
      return <Target className={className} />;
    case 'Zap':
      return <Zap className={className} />;
    case 'Cpu':
      return <Cpu className={className} />;
    case 'Eye':
      return <Eye className={className} />;
    case 'Workflow':
      return <Workflow className={className} />;
    case 'Bot':
      return <Bot className={className} />;
    default:
      return <Compass className={className} />;
  }
}

const ResearchRoadmaps: React.FC = () => {
  // ===== 所有 React Hook 严格位于任何早返回之前（防止 React Error #310） =====
  usePageMeta({
    title: '六大AI研究通关路线图 · DevLog',
    description:
      '首次把站内 57 篇原创深文与一至四期 20 条 236 讲 AI 系统教学专栏、交互实验室及 SRS 闪卡编织为 6 条先修技能树，支持双向进度同步与一键导出 RFC 5545 .ics 日历课表。',
  });

  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';
  const [searchParams, setSearchParams] = useSearchParams();

  const [payload, setPayload] = useState<RoadmapsApiResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [curriculumKeys, setCurriculumKeys] = useState<string[]>(() => readCompletedLessonKeys());
  const [extraKeys, setExtraKeys] = useState<string[]>(() => readRoadmapExtraKeys());

  const [nodeFilter, setNodeFilter] = useState<NodeKindFilter>('all');
  const [plannerOpen, setPlannerOpen] = useState<boolean>(false);
  const [scheduleMode, setScheduleMode] = useState<StudyScheduleMode>('daily-45');
  const [startDate, setStartDate] = useState<string>(() => formatLocalDateYmd(new Date()));
  const [startSlotIdx, setStartSlotIdx] = useState<number>(3); // 默认 20:00
  const [skipCompleted, setSkipCompleted] = useState<boolean>(true);
  const [copiedMd, setCopiedMd] = useState<boolean>(false);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [expandedSelfCheckStages, setExpandedSelfCheckStages] = useState<Record<string, boolean>>({});
  const [sprintOpen, setSprintOpen] = useState<boolean>(false);
  const [sprintWeeklyHours, setSprintWeeklyHours] = useState<SprintWeeklyHours>(
    DEFAULT_SPRINT_WEEKLY_HOURS,
  );
  const [sprintStartDate, setSprintStartDate] = useState<string>(() =>
    formatLocalDateYmd(new Date()),
  );
  const [copiedSprintMd, setCopiedSprintMd] = useState<boolean>(false);

  const fetchTracks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.get<RoadmapsApiResponse>('/roadmaps/tracks');
      setPayload(res.data);
    } catch {
      setError('加载六大研究路线图失败，请稍后重试。');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchTracks();
  }, [fetchTracks]);

  // 与 /constellation 100% 双向实时同步本地打卡状态
  useEffect(() => {
    const syncAll = () => {
      setCurriculumKeys(readCompletedLessonKeys());
      setExtraKeys(readRoadmapExtraKeys());
    };
    window.addEventListener(LEARNING_PROGRESS_EVENT, syncAll);
    window.addEventListener(ROADMAP_PROGRESS_EVENT, syncAll);
    window.addEventListener('storage', syncAll);
    return () => {
      window.removeEventListener(LEARNING_PROGRESS_EVENT, syncAll);
      window.removeEventListener(ROADMAP_PROGRESS_EVENT, syncAll);
      window.removeEventListener('storage', syncAll);
    };
  }, []);

  const tracks = useMemo(() => payload?.tracks ?? [], [payload]);

  const queryTrackId = searchParams.get('track') || '';
  const activeTrack: RoadmapTrack | null = useMemo(() => {
    if (tracks.length === 0) return null;
    return tracks.find((t) => t.id === queryTrackId) ?? tracks[0];
  }, [tracks, queryTrackId]);

  const curriculumKeySet = useMemo(() => new Set(curriculumKeys), [curriculumKeys]);
  const extraKeySet = useMemo(() => new Set(extraKeys), [extraKeys]);

  const trackProgressMap = useMemo(() => {
    const map: Record<string, RoadmapTrackProgress> = {};
    for (const track of tracks) {
      map[track.id] = computeRoadmapTrackProgress(track, curriculumKeySet, extraKeySet);
    }
    return map;
  }, [tracks, curriculumKeySet, extraKeySet]);

  const overallStats = useMemo(() => {
    let completedNodes = 0;
    let totalNodes = 0;
    let unlockedBadges = 0;
    for (const track of tracks) {
      const prog = trackProgressMap[track.id];
      if (!prog) continue;
      completedNodes += prog.completed;
      totalNodes += prog.total;
      if (prog.badgeUnlocked) unlockedBadges += 1;
    }
    const percent = totalNodes > 0 ? Math.min(100, Math.round((completedNodes / totalNodes) * 100)) : 0;
    return {
      completedNodes,
      totalNodes,
      percent,
      unlockedBadges,
      totalBadges: tracks.length,
    };
  }, [tracks, trackProgressMap]);

  const activeProgress: RoadmapTrackProgress | null = useMemo(() => {
    if (!activeTrack) return null;
    return trackProgressMap[activeTrack.id] ?? null;
  }, [activeTrack, trackProgressMap]);

  const activeMasteryStats = useMemo(() => {
    if (!activeTrack) return null;
    return computeRoadmapMasteryStats(activeTrack, curriculumKeySet, extraKeySet);
  }, [activeTrack, curriculumKeySet, extraKeySet]);

  const nextRecommendedTarget = useMemo(() => {
    if (!activeTrack) return null;
    return findNextRecommendedNode(activeTrack, curriculumKeySet, extraKeySet);
  }, [activeTrack, curriculumKeySet, extraKeySet]);

  const focusedNodeId = hoveredNodeId ?? selectedNodeId;

  const focusedDependency = useMemo(() => {
    if (!activeTrack || !focusedNodeId) return null;
    return computeRoadmapNodeDependencies(activeTrack, focusedNodeId);
  }, [activeTrack, focusedNodeId]);

  const focusedPrerequisiteSet = useMemo(
    () => new Set(focusedDependency?.prerequisiteIds ?? []),
    [focusedDependency],
  );

  const focusedUnlockSet = useMemo(
    () => new Set(focusedDependency?.unlockIds ?? []),
    [focusedDependency],
  );

  useEffect(() => {
    setHoveredNodeId(null);
    setSelectedNodeId(null);
  }, [activeTrack?.id]);

  const activeStudyPlan = useMemo(() => {
    if (!activeTrack) return null;
    const slot = START_HOUR_OPTIONS[startSlotIdx] ?? START_HOUR_OPTIONS[3];
    const origin =
      typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
        ? window.location.origin
        : undefined;
    return buildStudyPlan({
      track: activeTrack,
      mode: scheduleMode,
      startDate,
      startHour: slot.hour,
      startMinute: slot.minute,
      skipCompleted,
      curriculumKeys: curriculumKeySet,
      extraKeys: extraKeySet,
      baseUrl: origin,
    });
  }, [activeTrack, scheduleMode, startDate, startSlotIdx, skipCompleted, curriculumKeySet, extraKeySet]);

  const masteredNodeIdSet = useMemo(() => {
    const ids = new Set<string>();
    if (!activeTrack) return ids;
    for (const stage of activeTrack.stages) {
      for (const node of stage.nodes) {
        if (isRoadmapNodeCompleted(node, curriculumKeySet, extraKeySet)) {
          ids.add(node.node_id);
        }
      }
    }
    return ids;
  }, [activeTrack, curriculumKeySet, extraKeySet]);

  const activeSprintPlan = useMemo(() => {
    if (!activeTrack) return null;
    const origin =
      typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
        ? window.location.origin
        : undefined;
    return buildSprintPlan({
      track: activeTrack,
      masteredIds: masteredNodeIdSet,
      weeklyHours: sprintWeeklyHours,
      startDate: sprintStartDate,
      baseUrl: origin,
    });
  }, [activeTrack, masteredNodeIdSet, sprintWeeklyHours, sprintStartDate]);

  const handleSelectTrack = useCallback(
    (trackId: string) => {
      const next = new URLSearchParams(searchParams);
      next.set('track', trackId);
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const handleToggleNode = useCallback(
    (node: RoadmapNode, track: RoadmapTrack) => {
      const prevProg = trackProgressMap[track.id];
      const result = toggleRoadmapNodeCompleted(node);
      setCurriculumKeys(result.curriculumKeys);
      setExtraKeys(result.extraKeys);

      const nextProg = computeRoadmapTrackProgress(track, result.curriculumKeys, result.extraKeys);
      if (result.completed && !prevProg?.badgeUnlocked && nextProg.badgeUnlocked) {
        showToast(`🎉 恭喜全线通关！解锁徽章「${track.badge.title}」`, 'success');
        return;
      }
      if (node.kind === 'curriculum') {
        showToast(
          result.completed
            ? `已打卡「${node.badge}」，并实时同步至星图专栏`
            : `已取消「${node.badge}」打卡`,
          result.completed ? 'success' : 'info',
        );
      } else {
        showToast(
          result.completed ? `已标记通关「${node.title.slice(0, 20)}」` : '已取消通关标记',
          result.completed ? 'success' : 'info',
        );
      }
    },
    [showToast, trackProgressMap],
  );

  const handleAskPoroNode = useCallback(
    (track: RoadmapTrack, stageTitle: string, node: RoadmapNode) => {
      const question = `我正在学习 DevLog 研究路线图「${track.title}」的 ${stageTitle}，当前节点是《${node.title}》（${node.badge}）。请用清晰直觉帮我梳理：1）这篇内容在整条知识树中的承上启下作用；2）最容易卡壳的核心公式或工程直觉；3）读完后如何检验自己真正掌握了？`;
      window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
      showToast(`已唤醒小魄罗辅导《${node.title.slice(0, 18)}》`, 'success');
    },
    [showToast],
  );

  const handleDownloadIcs = useCallback(() => {
    if (!activeStudyPlan || activeStudyPlan.sessions.length === 0) {
      showToast('当前路线暂无可排布的学习日程', 'info');
      return;
    }
    const ics = generateStudyPlanIcs(activeStudyPlan);
    const filename = `devlog-roadmap-${activeStudyPlan.trackId}-${activeStudyPlan.mode}.ics`;
    const ok = triggerRoadmapFileDownload(filename, ics, 'text/calendar;charset=utf-8');
    if (ok) {
      showToast(
        `已导出 ${activeStudyPlan.totalSessions} 次日程到 .ics，双击即可导入日历`,
        'success',
      );
    } else {
      showToast('导出 .ics 失败，请重试', 'error');
    }
  }, [activeStudyPlan, showToast]);

  const handleDownloadMarkdown = useCallback(() => {
    if (!activeStudyPlan || activeStudyPlan.sessions.length === 0) {
      showToast('当前路线暂无可排布的学习日程', 'info');
      return;
    }
    const md = generateStudyPlanMarkdown(activeStudyPlan);
    const filename = `devlog-roadmap-${activeStudyPlan.trackId}-${activeStudyPlan.mode}.md`;
    const ok = triggerRoadmapFileDownload(filename, md, 'text/markdown;charset=utf-8');
    if (ok) {
      showToast('已导出 Markdown 个人攻坚课表 (.md)', 'success');
    } else {
      showToast('导出 Markdown 失败，请重试', 'error');
    }
  }, [activeStudyPlan, showToast]);

  const handleCopyMarkdown = useCallback(async () => {
    if (!activeStudyPlan || activeStudyPlan.sessions.length === 0) return;
    const md = generateStudyPlanMarkdown(activeStudyPlan);
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedMd(true);
      showToast('已复制 Markdown 攻坚课表，可直接粘贴到 Notion / Obsidian', 'success');
      window.setTimeout(() => setCopiedMd(false), 2000);
    } else {
      showToast('复制失败，请尝试直接导出 .md 文件', 'error');
    }
  }, [activeStudyPlan, showToast]);

  const handleCopySprintChecklist = useCallback(async () => {
    if (!activeSprintPlan) return;
    const md = buildSprintChecklistMarkdown(activeSprintPlan);
    const ok = await copyToClipboard(md);
    if (ok) {
      setCopiedSprintMd(true);
      showToast('已复制 GFM 冲刺打卡清单，可直接粘贴到 GitHub Issue / Obsidian / Notion', 'success');
      window.setTimeout(() => setCopiedSprintMd(false), 2000);
    } else {
      showToast('复制冲刺清单失败，请尝试直接下载 .md 文件', 'error');
    }
  }, [activeSprintPlan, showToast]);

  const handleDownloadSprintChecklist = useCallback(() => {
    if (!activeSprintPlan) return;
    const md = buildSprintChecklistMarkdown(activeSprintPlan);
    const filename = `devlog-sprint-${activeSprintPlan.trackId}-${activeSprintPlan.weeklyHours}h.md`;
    const ok = triggerRoadmapFileDownload(filename, md, 'text/markdown;charset=utf-8');
    if (ok) {
      showToast(`已下载 GFM 冲刺打卡清单 (${filename})`, 'success');
    } else {
      showToast('下载冲刺清单失败，请重试', 'error');
    }
  }, [activeSprintPlan, showToast]);

  const matchesNodeFilter = useCallback(
    (node: RoadmapNode, completed: boolean): boolean => {
      if (nodeFilter === 'all') return true;
      if (nodeFilter === 'todo') return !completed;
      if (nodeFilter === 'practice') {
        return node.kind === 'lab' || node.kind === 'deck' || node.kind === 'forum';
      }
      return node.kind === nodeFilter;
    },
    [nodeFilter],
  );

  const scrollRoadmapNodeIntoView = useCallback((nodeId: string) => {
    if (typeof document === 'undefined') return;
    const focusEl = () => {
      const candidates = Array.from(document.querySelectorAll<HTMLElement>('[data-roadmap-node]'));
      const matched = candidates.find((el) => el.getAttribute('data-roadmap-node') === nodeId);
      if (matched && typeof matched.scrollIntoView === 'function') {
        matched.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(focusEl);
    } else {
      focusEl();
    }
  }, []);

  const handleFocusNodeById = useCallback(
    (nodeId: string) => {
      setHoveredNodeId(null);
      setSelectedNodeId(nodeId);
      if (nodeFilter !== 'all') {
        setNodeFilter('all');
      }
      scrollRoadmapNodeIntoView(nodeId);
    },
    [nodeFilter, scrollRoadmapNodeIntoView],
  );

  const handleLocateNextRecommended = useCallback(() => {
    if (!activeTrack) return;
    if (!nextRecommendedTarget) {
      showToast(`🎉 「${activeTrack.title}」已全线通关，快去生成满星认证海报吧！`, 'success');
      return;
    }
    const targetNode = nextRecommendedTarget.node;
    if (!matchesNodeFilter(targetNode, false)) {
      setNodeFilter('all');
    }
    setHoveredNodeId(null);
    setSelectedNodeId(targetNode.node_id);
    scrollRoadmapNodeIntoView(targetNode.node_id);
    showToast(
      `🎯 已定位下一攻坚节点：Stage ${nextRecommendedTarget.stageNumber}《${targetNode.title.slice(0, 20)}》`,
      'success',
    );
  }, [activeTrack, matchesNodeFilter, nextRecommendedTarget, scrollRoadmapNodeIntoView, showToast]);

  const handleOpenCertificatePoster = useCallback(
    (focusStageTitle?: string) => {
      if (!activeTrack) return;
      const origin =
        typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
          ? window.location.origin
          : undefined;
      const detail = buildRoadmapAchievementPosterPayload(
        activeTrack,
        curriculumKeySet,
        extraKeySet,
        { baseUrl: origin, focusStageTitle },
      );
      window.dispatchEvent(new CustomEvent('devlog:open-share-poster', { detail }));
      showToast(`🏅 已打开「${activeTrack.title}」${detail.category}`, 'success');
    },
    [activeTrack, curriculumKeySet, extraKeySet, showToast],
  );

  const handleToggleStageSelfCheck = useCallback((stageId: string) => {
    setExpandedSelfCheckStages((prev) => ({
      ...prev,
      [stageId]: !prev[stageId],
    }));
  }, []);

  const handleAskPoroStageSelfCheck = useCallback(
    (track: RoadmapTrack, stageTitle: string, questions: StageSelfCheckItem[]) => {
      const qList = questions.map((item, i) => `${i + 1}. ${item.question}`).join('\n');
      const question = `我正在复盘 DevLog 研究路线图「${track.title}」的 ${stageTitle}。请作为严格但清晰的 AI 导师，围绕下面这几个核心自检问题对我逐一抽考并给出简明评分要点：\n${qList}`;
      window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
      showToast(`已唤醒小魄罗抽考 ${stageTitle}`, 'success');
    },
    [showToast],
  );

  // ===== 早返回：加载态 / 错误态（所有 Hook 已在上方调用完毕） =====
  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24 space-y-6">
        <Skeleton className="h-44 w-full rounded-2xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <Skeleton key={idx} className="h-36 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-96 w-full rounded-2xl" />
      </div>
    );
  }

  if (error || !payload || !activeTrack) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-16 pb-24 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400 mx-auto flex items-center justify-center">
          <Compass className="w-6 h-6" />
        </div>
        <h1 className="text-xl font-bold text-slate-900 dark:text-white">
          {error || '暂未获取到研究路线图数据'}
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          请检查网络连接后重新拉取跨语料技能树。
        </p>
        <button
          type="button"
          onClick={() => void fetchTracks()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
        >
          <RotateCcw className="w-4 h-4" />
          重新加载
        </button>
      </div>
    );
  }

  const activeAccent = ACCENT_STYLES[activeTrack.accent] ?? ACCENT_STYLES.violet;
  const activeTierMeta = BADGE_TIER_META[activeProgress?.badgeTier ?? 'locked'];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-24 space-y-7 overflow-x-hidden">
      {/* ==================== Hero 总览与通关徽章墙 ==================== */}
      <section className="relative rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 sm:p-7 shadow-sm overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
          <div className="space-y-3 max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
              <Compass className="w-3.5 h-3.5 text-primary-500" />
              <span>CROSS-CORPUS SKILL TREE · 57 原创深文 × 一至四期 236 讲 AI 专栏</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              六大 AI 研究通关路线图
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              告别碎片化刷文。将站内原创数学推导、系统教学专栏、高分论文精读、浏览器交互实验与 SRS 闪卡按先修依赖织成 6 条通关技能树——打卡进度与{' '}
              <Link
                to="/constellation?view=curriculum"
                className="font-medium text-primary-600 dark:text-primary-400 hover:underline"
              >
                知识星图专栏
              </Link>{' '}
              双向实时同步，并支持一键生成 RFC 5545 <code className="text-xs px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800">.ics</code> 日历课表。
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 font-medium">
                <BookOpen className="w-3.5 h-3.5 text-blue-500" />
                融合 {payload.summary.fused_article_count} 篇原创 + {payload.summary.fused_curriculum_count} 讲专栏
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 font-medium">
                <Clock className="w-3.5 h-3.5 text-amber-500" />
                总学时约 {payload.summary.total_estimated_hours} 小时
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 text-slate-700 dark:text-slate-300 font-medium">
                <Trophy className="w-3.5 h-3.5 text-emerald-500" />
                已解锁 {overallStats.unlockedBadges} / {overallStats.totalBadges} 枚满星徽章
              </span>
            </div>
          </div>

          {/* 右侧总进度卡 */}
          <div className="w-full lg:w-72 shrink-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 p-4 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-200">全站研究通关进度</span>
              <span className="font-mono font-bold text-primary-600 dark:text-primary-400 tabular-nums">
                <RollingNumber value={overallStats.percent} suffix="%" />
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-primary-500 transition-all duration-300"
                style={{ width: `${overallStats.percent}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
              <span>
                已完成 <strong className="text-slate-800 dark:text-slate-200"><RollingNumber value={overallStats.completedNodes} /></strong> /{' '}
                <RollingNumber value={overallStats.totalNodes} /> 节点
              </span>
              <span>双向同步中</span>
            </div>
            <button
              type="button"
              data-testid="open-calendar-planner-hero"
              onClick={() => setPlannerOpen((v) => !v)}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 transition-colors"
            >
              <CalendarDays className="w-3.5 h-3.5" />
              {plannerOpen ? '收起个人攻坚日历台' : '生成当前路线 .ics 日历课表'}
            </button>
          </div>
        </div>
      </section>

      {/* ==================== 六大地铁线路切换卡片 ==================== */}
      <section aria-label="六大旗舰研究路线图选择" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            选择你的旗舰研究路线（6 条地铁技能线）
          </h2>
          <Link
            to="/constellation?view=curriculum"
            className="text-xs font-medium text-slate-500 hover:text-primary-600 dark:text-slate-400 dark:hover:text-primary-400 inline-flex items-center gap-1"
          >
            去星图看一至四期 236 讲全景
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {tracks.map((track) => {
            const accent = ACCENT_STYLES[track.accent] ?? ACCENT_STYLES.violet;
            const prog = trackProgressMap[track.id];
            const isSelected = track.id === activeTrack.id;
            const tier = prog?.badgeTier ?? 'locked';
            return (
              <SpotlightCard
                key={track.id}
                className={`relative rounded-2xl border transition-all duration-150 bg-white dark:bg-slate-900/90 hover:shadow-md ${
                  isSelected
                    ? `ring-2 ${accent.ring} shadow-sm`
                    : 'border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {isSelected && <m.span layoutId={allowSpringLayout ? 'roadmap-track-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-primary-500/30" />}
                <button
                  type="button"
                  data-track-card={track.id}
                  onClick={() => handleSelectTrack(track.id)}
                  className="relative z-10 w-full text-left p-4 rounded-2xl"
                >
                <div className="flex items-start justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`inline-flex items-center justify-center w-8 h-8 rounded-xl text-white shrink-0 ${accent.lineBg}`}
                    >
                      {renderTrackIcon(track.icon, 'w-4 h-4')}
                    </span>
                    <div className="min-w-0">
                      <span className={`block text-[10px] font-mono font-bold tracking-wider ${accent.lineText}`}>
                        {track.code} · {track.difficulty}
                      </span>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {track.title}
                      </h3>
                    </div>
                  </div>
                  {tier === 'master' ? (
                    <span
                      title={`已解锁：${track.badge.title}`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800 shrink-0"
                    >
                      <Trophy className="w-3 h-3" />
                      通关
                    </span>
                  ) : (
                    <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                      <RollingNumber value={prog?.percent ?? 0} suffix="%" />
                    </span>
                  )}
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2 mb-3 leading-relaxed">
                  {track.subtitle}
                </p>

                <div className="space-y-1.5">
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${accent.bar}`}
                      style={{ width: `${prog?.percent ?? 0}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      {prog?.completed ?? 0}/{prog?.total ?? track.stats.total_nodes} 已通关
                    </span>
                    <span>
                      原创 {track.stats.article_count} · 专栏 {track.stats.curriculum_count} · 约{' '}
                      {track.stats.estimated_hours}h
                    </span>
                  </div>
                </div>
                </button>
              </SpotlightCard>
            );
          })}
        </div>
      </section>

      {/* ==================== 个人攻坚课表 & .ics 日历导出工作室 ==================== */}
      {plannerOpen && activeStudyPlan && (
        <section
          data-testid="study-calendar-studio"
          className="rounded-2xl border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-md space-y-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-slate-800">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-600 dark:text-primary-400 mb-1">
                <Calendar className="w-3.5 h-3.5" />
                <span>RFC 5545 标准日历生成器 · Apple / Google / Outlook 通用</span>
              </div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                个人攻坚课表导出台 · {activeTrack.title}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="export-ics-btn"
                onClick={handleDownloadIcs}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                导出 .ics 日历文件
              </button>
              <button
                type="button"
                data-testid="export-md-btn"
                onClick={handleDownloadMarkdown}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 transition-colors"
              >
                <FileText className="w-3.5 h-3.5" />
                导出 Markdown
              </button>
              <button
                type="button"
                data-testid="copy-md-btn"
                onClick={() => void handleCopyMarkdown()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 transition-colors"
              >
                {copiedMd ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedMd ? '已复制' : '复制 Markdown'}
              </button>
            </div>
          </div>

          {/* 排布参数控制条 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 space-y-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                1. 选择投入节奏
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2">
                {STUDY_SCHEDULE_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    data-schedule-mode={m.id}
                    onClick={() => setScheduleMode(m.id)}
                    className={`px-2.5 py-2 rounded-xl border text-left transition-colors ${
                      scheduleMode === m.id
                        ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-950/40 text-primary-700 dark:text-primary-300'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="text-xs font-bold">{m.shortLabel}</div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                      {m.label}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="roadmap-start-date"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  2. 起始日期
                </label>
                <input
                  id="roadmap-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor="roadmap-start-slot"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                >
                  3. 每日提醒时段（提前 15m 弹窗）
                </label>
                <select
                  id="roadmap-start-slot"
                  value={startSlotIdx}
                  onChange={(e) => setStartSlotIdx(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                >
                  {START_HOUR_OPTIONS.map((opt, idx) => (
                    <option key={opt.label} value={idx}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <label className="sm:col-span-2 inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={skipCompleted}
                  onChange={(e) => setSkipCompleted(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-700 text-primary-600 focus:ring-primary-500"
                />
                <span>
                  自动跳过已通关篇目（当前将排布{' '}
                  <strong className="text-slate-900 dark:text-white">{activeStudyPlan.totalItems}</strong> 项，共{' '}
                  <strong className="text-slate-900 dark:text-white">{activeStudyPlan.totalSessions}</strong> 天 ·{' '}
                  {activeStudyPlan.startDate} → {activeStudyPlan.endDate}）
                </span>
              </label>
            </div>
          </div>

          {/* 排布预览列表 */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5 max-h-72 overflow-y-auto space-y-2.5">
            {activeStudyPlan.sessions.map((session) => (
              <div
                key={`${session.dayIndex}-${session.dateStr}`}
                className="flex flex-col sm:flex-row sm:items-start gap-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 p-3"
              >
                <div className="sm:w-36 shrink-0">
                  <div className="text-xs font-bold text-slate-900 dark:text-white font-mono">
                    Day {session.dayIndex} · {session.dateStr}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {session.weekdayLabel} {String(session.startHour).padStart(2, '0')}:
                    {String(session.startMinute).padStart(2, '0')} · 约 {session.durationMinutes}m
                  </div>
                </div>
                <div className="flex-1 min-w-0 space-y-1">
                  {session.items.map((item) => (
                    <div key={item.nodeId} className="flex items-center gap-2 text-xs">
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                        {item.badge}
                      </span>
                      <Link
                        to={item.url}
                        className="text-slate-800 dark:text-slate-200 hover:text-primary-600 dark:hover:text-primary-400 truncate"
                      >
                        {item.title}
                      </Link>
                      <span className="text-[10px] text-slate-400 shrink-0 font-mono">
                        {item.estimatedMinutes}m
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ==================== 个性化周度冲刺排期表 (Sprint Planner) ==================== */}
      {activeSprintPlan && (
        <section
          data-testid="sprint-planner-panel"
          className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 shadow-sm overflow-hidden"
        >
          <button
            type="button"
            data-testid="sprint-planner-toggle"
            aria-expanded={sprintOpen}
            onClick={() => setSprintOpen((v) => !v)}
            className="w-full flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
          >
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400 border border-indigo-200/70 dark:border-indigo-800/60 shrink-0">
                <CalendarDays className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                  🗓️ 个性化周度冲刺排期表 (Sprint Planner)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  按 Stage 与先修拓扑自动跳过已通关节点 · 生成 Week 1..K 学习时间轴与 GFM 打卡清单
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {activeSprintPlan.isGraduated ? (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                  <Trophy className="w-3.5 h-3.5" />
                  100% 满级毕业
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono font-semibold bg-slate-100 text-slate-700 border border-slate-200/80 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700 tabular-nums">
                  {activeSprintPlan.weeklyHours}h/周 · {activeSprintPlan.totalWeeks} 周 · 结业 {activeSprintPlan.estimatedFinishDate}
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary-600 dark:text-primary-400">
                {sprintOpen ? '收起排期' : '展开排期'}
                {sprintOpen ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </span>
            </div>
          </button>

          {sprintOpen && (
            <div className="px-5 pb-5 pt-4 border-t border-slate-200/80 dark:border-slate-800 space-y-5">
              {/* 顶部控制条与导出按钮（flex-wrap 严防标题挤压） */}
              <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
                <div className="space-y-2 min-w-0">
                  <span className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    每周可投入学习时长档位
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {SPRINT_WEEKLY_TIERS.map((tier) => {
                      const active = sprintWeeklyHours === tier.hours;
                      return (
                        <button
                          key={tier.hours}
                          type="button"
                          data-sprint-tier={tier.hours}
                          aria-pressed={active}
                          onClick={() => setSprintWeeklyHours(tier.hours)}
                          className={`relative px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                            active
                              ? 'text-white border-slate-900 dark:text-slate-900 dark:border-white'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300 dark:bg-slate-800/70 dark:text-slate-300 dark:border-slate-700 dark:hover:border-slate-600'
                          }`}
                        >
                          {active && <m.span layoutId={allowSpringLayout ? 'roadmap-sprint-tier' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-[11px] bg-slate-900 dark:bg-white" />}
                          <span className="relative z-10">{tier.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-end gap-2.5 shrink-0">
                  <div className="space-y-1">
                    <label
                      htmlFor="sprint-start-date-input"
                      className="block text-[11px] font-semibold text-slate-600 dark:text-slate-400"
                    >
                      冲刺起始日期
                    </label>
                    <input
                      id="sprint-start-date-input"
                      data-testid="sprint-start-date"
                      type="date"
                      value={sprintStartDate}
                      onChange={(e) => setSprintStartDate(e.target.value)}
                      className="px-2.5 py-1.5 rounded-xl text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="button"
                    data-testid="copy-sprint-md-btn"
                    onClick={() => void handleCopySprintChecklist()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80 transition-colors"
                  >
                    {copiedSprintMd ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {copiedSprintMd ? '已复制清单' : '📋 复制 GFM 冲刺清单'}
                  </button>
                  <button
                    type="button"
                    data-testid="download-sprint-md-btn"
                    onClick={handleDownloadSprintChecklist}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载打卡清单 (.md)
                  </button>
                </div>
              </div>

              {/* 核心指标仪表 */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    剩余总学时
                  </div>
                  <div
                    data-testid="sprint-remaining-hours"
                    className="mt-1 text-lg font-bold font-mono text-slate-900 dark:text-white tabular-nums"
                  >
                    {activeSprintPlan.totalRemainingHours}h
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    剩余 {activeSprintPlan.remainingCount} 节点
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    预计毕业日期
                  </div>
                  <div
                    data-testid="sprint-finish-date"
                    className="mt-1 text-lg font-bold font-mono text-indigo-600 dark:text-indigo-400 tabular-nums"
                  >
                    {activeSprintPlan.estimatedFinishDate}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    自 {activeSprintPlan.startDate} 起
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    总冲刺周数
                  </div>
                  <div
                    data-testid="sprint-total-weeks"
                    className="mt-1 text-lg font-bold font-mono text-slate-900 dark:text-white tabular-nums"
                  >
                    {activeSprintPlan.totalWeeks} 周
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    {activeSprintPlan.weeklyTierLabel}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                  <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    已自动跳过通关
                  </div>
                  <div className="mt-1 text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {activeSprintPlan.masteredCount}/{activeSprintPlan.totalNodes}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    随打卡实时重算
                  </div>
                </div>
              </div>

              {/* 毕业祝贺态 vs 按周分组时间轴 */}
              {activeSprintPlan.isGraduated ? (
                <div
                  data-testid="sprint-graduated-banner"
                  className="rounded-2xl border border-emerald-300/80 dark:border-emerald-700/80 bg-emerald-50/70 dark:bg-emerald-950/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-800 dark:text-emerald-300">
                      <Trophy className="w-4 h-4" />
                      🎉 满级毕业达成！
                    </div>
                    <p className="text-xs sm:text-sm text-emerald-700 dark:text-emerald-200/90 leading-relaxed">
                      {activeSprintPlan.graduationMessage}
                    </p>
                  </div>
                  <Link
                    to={activeSprintPlan.examUrl}
                    data-testid="sprint-exam-cta"
                    className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition-colors shrink-0"
                  >
                    <GraduationCap className="w-4 h-4" />
                    前往认证统考 (/deck?mode=exam)
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              ) : (
                <div className="space-y-3 max-h-[28rem] overflow-y-auto pr-1">
                  {activeSprintPlan.weeks.map((week) => (
                    <div
                      key={week.weekNumber}
                      data-sprint-week={week.weekNumber}
                      className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-3.5 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="px-2 py-0.5 rounded-md text-xs font-mono font-bold bg-indigo-600 text-white shrink-0">
                            {week.label}
                          </span>
                          <span className="text-xs font-mono text-slate-600 dark:text-slate-400">
                            {week.startDate} ~ {week.endDate}
                          </span>
                          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-800/60 px-2 py-0.5 rounded-md">
                            {week.milestone}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>约 {week.totalHours}h</span>
                          <div className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-indigo-500 transition-all duration-300"
                              style={{ width: `${week.utilizationPercent}%` }}
                            />
                          </div>
                          <span>{week.utilizationPercent}%</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                        {week.items.map((item) => (
                          <Link
                            key={item.nodeId}
                            to={item.url}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-400 dark:hover:border-primary-500 transition-colors min-w-0"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 shrink-0">
                                S{item.stageNumber} · {item.badge}
                              </span>
                              <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                                {item.title}
                              </span>
                            </div>
                            <span className="text-[10px] font-mono text-slate-400 shrink-0 tabular-nums">
                              {item.estimatedMinutes}m
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ==================== 当前路线详情头 + 徽章卡 + 筛选器 ==================== */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-bold text-white ${activeAccent.lineBg}`}
              >
                {renderTrackIcon(activeTrack.icon, 'w-3.5 h-3.5')}
                {activeTrack.code}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border ${activeTierMeta.cls}`}
              >
                {activeProgress?.badgeUnlocked ? (
                  <Trophy className="w-3.5 h-3.5" />
                ) : (
                  <Lock className="w-3.5 h-3.5" />
                )}
                {activeTrack.badge.title} · {activeTierMeta.label}
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              {activeTrack.title}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              {activeTrack.description}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="locate-next-node-btn"
              onClick={handleLocateNextRecommended}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-primary-300/80 dark:border-primary-700/80 bg-primary-50/80 hover:bg-primary-100/80 dark:bg-primary-950/40 dark:hover:bg-primary-900/50 text-primary-700 dark:text-primary-300 transition-colors"
            >
              <Navigation className="w-3.5 h-3.5" />
              {nextRecommendedTarget ? '🎯 一键定位下一个推荐攻坚节点' : '🏆 本路线已全线通关'}
            </button>
            <button
              type="button"
              data-testid="open-roadmap-poster-btn"
              onClick={() => handleOpenCertificatePoster()}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                activeMasteryStats?.milestoneUnlocked
                  ? 'border-amber-300 dark:border-amber-700/80 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:hover:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/80'
              }`}
            >
              <Medal className="w-3.5 h-3.5" />
              {activeMasteryStats?.progress.badgeUnlocked
                ? '🏅 生成路线通关认证海报'
                : activeMasteryStats?.milestoneUnlocked
                  ? '🏅 生成阶段通关认证海报'
                  : '🏅 生成路线攻坚认证海报'}
            </button>
            <button
              type="button"
              onClick={() => setPlannerOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 transition-colors"
            >
              <CalendarDays className="w-3.5 h-3.5" />
              {plannerOpen ? '隐藏课表台' : '生成 .ics 攻坚课表'}
            </button>
          </div>
        </div>

        {/* 路线完成度条 + 节点筛选胶囊 */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-4 border-t border-slate-200/80 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="w-40 sm:w-52 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden shrink-0">
              <div
                className={`h-full rounded-full transition-all duration-300 ${activeAccent.bar}`}
                style={{ width: `${activeProgress?.percent ?? 0}%` }}
              />
            </div>
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
              已通关 <strong>{activeProgress?.completed ?? 0}</strong> /{' '}
              {activeProgress?.total ?? activeTrack.stats.total_nodes}（{activeProgress?.percent ?? 0}%）
              {activeMasteryStats && (
                <span className="ml-2 text-slate-400 dark:text-slate-500">
                  · 阶段里程碑 {activeMasteryStats.completedStageCount}/{activeMasteryStats.totalActiveStages}
                  {' · '}累计约 {activeMasteryStats.completedHours}h
                </span>
              )}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {NODE_FILTER_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setNodeFilter(tab.key)}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                  nodeFilter === tab.key
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* ==================== 先修/后继知识依赖脉络焦点条 ==================== */}
        {focusedDependency ? (
          <div
            data-testid="dependency-focus-banner"
            className="rounded-xl border border-primary-200/80 dark:border-primary-800/70 bg-primary-50/40 dark:bg-primary-950/25 p-3.5 sm:p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-primary-600 text-white shrink-0">
                  <GitBranch className="w-3 h-3" />
                  依赖链路聚焦
                </span>
                <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  Stage {focusedDependency.target.stageNumber} · {focusedDependency.target.node.title}
                </span>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  {selectedNodeId === focusedDependency.target.node.node_id ? '（已锁定，点击卡片或清除可取消）' : '（悬停预览中，点击卡片锁定）'}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {nextRecommendedTarget &&
                  nextRecommendedTarget.node.node_id !== focusedDependency.target.node.node_id && (
                    <button
                      type="button"
                      onClick={handleLocateNextRecommended}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border border-primary-300/80 dark:border-primary-700 text-primary-700 dark:text-primary-300 hover:bg-primary-50 dark:hover:bg-primary-950/50 transition-colors"
                    >
                      🎯 跳转下一推荐节点
                    </button>
                  )}
                {selectedNodeId && (
                  <button
                    type="button"
                    data-testid="clear-dependency-focus-btn"
                    onClick={() => {
                      setSelectedNodeId(null);
                      setHoveredNodeId(null);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-800 transition-colors"
                  >
                    <X className="w-3 h-3" />
                    清除聚焦
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {/* ⬅ 建议先修基石节点 */}
              <div
                data-testid="dependency-prereq-list"
                className="rounded-lg border border-amber-200/80 dark:border-amber-800/60 bg-amber-50/60 dark:bg-amber-950/20 p-2.5 space-y-1.5"
              >
                <div className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                  ⬅ 建议先修基石节点（{focusedDependency.prerequisites.length}）
                </div>
                {focusedDependency.prerequisites.length === 0 ? (
                  <p className="text-[11px] text-amber-700/80 dark:text-amber-400/80">
                    本节点为当前路线的零门槛起点，无需前置先修即可直接开启。
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {focusedDependency.prerequisites.map((ref) => {
                      const done = isRoadmapNodeCompleted(ref.node, curriculumKeySet, extraKeySet);
                      return (
                        <button
                          key={ref.node.node_id}
                          type="button"
                          onClick={() => handleFocusNodeById(ref.node.node_id)}
                          className="inline-flex items-center gap-1 max-w-full px-2 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-slate-900 border border-amber-300/80 dark:border-amber-700/70 text-slate-800 dark:text-slate-200 hover:border-amber-500 transition-colors"
                        >
                          <span className="font-mono text-[10px] text-amber-700 dark:text-amber-400 shrink-0">
                            S{ref.stageNumber}
                          </span>
                          {done && <Check className="w-3 h-3 text-emerald-500 shrink-0" />}
                          <span className="truncate">{ref.node.title}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* ➡ 解锁后续高阶节点 */}
              <div
                data-testid="dependency-unlock-list"
                className="rounded-lg border border-indigo-200/80 dark:border-indigo-800/60 bg-indigo-50/60 dark:bg-indigo-950/20 p-2.5 space-y-1.5"
              >
                <div className="text-[11px] font-bold text-indigo-800 dark:text-indigo-300">
                  ➡ 解锁后续高阶节点（{focusedDependency.unlocks.length}）
                </div>
                {focusedDependency.unlocks.length === 0 ? (
                  <p className="text-[11px] text-indigo-700/80 dark:text-indigo-400/80">
                    本节点为该路线终局实战/巩固节点，拿下即可冲刺满星通关勋章！
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {focusedDependency.unlocks.map((ref) => {
                      const done = isRoadmapNodeCompleted(ref.node, curriculumKeySet, extraKeySet);
                      return (
                        <button
                          key={ref.node.node_id}
                          type="button"
                          onClick={() => handleFocusNodeById(ref.node.node_id)}
                          className="inline-flex items-center gap-1 max-w-full px-2 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-slate-900 border border-indigo-300/80 dark:border-indigo-700/70 text-slate-800 dark:text-slate-200 hover:border-indigo-500 transition-colors"
                        >
                          <span className="font-mono text-[10px] text-indigo-700 dark:text-indigo-400 shrink-0">
                            S{ref.stageNumber}
                          </span>
                          {done && <Check className="w-3 h-3 text-emerald-500 shrink-0" />}
                          <span className="truncate">{ref.node.title}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div
            data-testid="dependency-idle-banner"
            className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3.5 py-2.5 text-xs"
          >
            <div className="flex items-start sm:items-center gap-2 min-w-0 text-slate-600 dark:text-slate-300">
              <GitBranch className="w-4 h-4 text-primary-500 shrink-0 mt-0.5 sm:mt-0" />
              <div className="min-w-0">
                {nextRecommendedTarget ? (
                  <span>
                    <strong className="text-slate-900 dark:text-white">下一推荐攻坚：</strong>
                    Stage {nextRecommendedTarget.stageNumber} ·《{nextRecommendedTarget.node.title}》
                    <span className="text-slate-500 dark:text-slate-400 ml-1.5">
                      （{nextRecommendedTarget.reason}）
                    </span>
                  </span>
                ) : (
                  <span>
                    <strong className="text-emerald-700 dark:text-emerald-400">全线通关达成！</strong>
                    悬停或点击任意节点卡片，即可透视其「⬅ 建议先修基石」与「➡ 解锁后续高阶」脉络。
                  </span>
                )}
              </div>
            </div>
            <button
              type="button"
              data-testid="locate-next-node-inline-btn"
              onClick={handleLocateNextRecommended}
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-primary-600 dark:text-primary-400 hover:border-primary-400 shrink-0 transition-colors"
            >
              🎯 从当前进度一键定位下一个推荐攻坚节点
            </button>
          </div>
        )}

        {/* ==================== 地铁线路图 / 4 阶段先修技能树 ==================== */}
        <div className="relative pt-2 space-y-6">
          {activeTrack.stages.map((stage, stageIdx) => {
            const stageProg = activeProgress?.stageStats[stage.stage_id];
            const stageMastered =
              Boolean(stageProg) && (stageProg?.total ?? 0) > 0 && stageProg?.completed === stageProg?.total;
            const visibleNodes = stage.nodes.filter((node) =>
              matchesNodeFilter(node, isRoadmapNodeCompleted(node, curriculumKeySet, extraKeySet)),
            );
            const isLastStage = stageIdx === activeTrack.stages.length - 1;
            const stageSelfChecks = getStageSelfCheckQuestions(activeTrack.id, stage);
            const isSelfCheckOpen = Boolean(expandedSelfCheckStages[stage.stage_id]);

            return (
              <div key={stage.stage_id} className="relative pl-6 sm:pl-9">
                {/* 纵向地铁轨道连接线 */}
                {!isLastStage && (
                  <div
                    aria-hidden="true"
                    className="absolute left-[11px] sm:left-[15px] top-8 bottom-[-24px] w-0.5 bg-slate-200 dark:bg-slate-800"
                  />
                )}

                {/* 阶段站点圆点 */}
                <div
                  aria-hidden="true"
                  className={`absolute left-0 sm:left-1 top-1.5 w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-mono font-bold text-white ring-4 ${
                    stageMastered ? 'bg-emerald-500 ring-emerald-500/25' : activeAccent.dot
                  }`}
                >
                  {stageMastered ? <Check className="w-3.5 h-3.5" /> : stage.stage_number}
                </div>

                {/* 阶段头 */}
                <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40 p-4 sm:p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900 dark:text-white">
                          {stage.title}
                        </h3>
                        {stageMastered && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800">
                            <Trophy className="w-3 h-3" />
                            阶段已通关
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        {stage.subtitle}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 shrink-0 font-mono">
                      <span>
                        {stageProg?.completed ?? 0}/{stageProg?.total ?? stage.node_count} 已完成
                      </span>
                      <span>·</span>
                      <span>约 {stage.estimated_minutes}m</span>
                      {stageMastered && (
                        <button
                          type="button"
                          data-stage-poster-btn={stage.stage_id}
                          onClick={() => handleOpenCertificatePoster(stage.title)}
                          className="font-sans inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/70 transition-colors"
                        >
                          <Medal className="w-3 h-3" />
                          颁发阶段认证海报
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 节点卡片网格 */}
                  {visibleNodes.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      {stage.nodes.length === 0
                        ? '该阶段正在持续扩充站内语料，敬请期待。'
                        : '当前筛选条件下该阶段没有匹配节点，可切回「全部节点」查看。'}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {visibleNodes.map((node) => {
                        const completed = isRoadmapNodeCompleted(node, curriculumKeySet, extraKeySet);
                        const kindMeta = KIND_BADGE_STYLES[node.kind] ?? KIND_BADGE_STYLES.article;
                        const isFocused = focusedNodeId === node.node_id;
                        const isPrereq = !isFocused && focusedPrerequisiteSet.has(node.node_id);
                        const isUnlock = !isFocused && focusedUnlockSet.has(node.node_id);
                        const isRecommendedNext =
                          nextRecommendedTarget?.node.node_id === node.node_id;
                        const dependencyRole = isFocused
                          ? 'focused'
                          : isPrereq
                            ? 'prerequisite'
                            : isUnlock
                              ? 'unlock'
                              : focusedNodeId
                                ? 'dimmed'
                                : 'normal';

                        const cardStateClass = isFocused
                          ? 'ring-2 ring-primary-500/80 border-primary-400 dark:border-primary-500 bg-primary-50/40 dark:bg-primary-950/30 shadow-md'
                          : isPrereq
                            ? 'ring-2 ring-amber-400/70 border-amber-400 dark:border-amber-500/80 bg-amber-50/50 dark:bg-amber-950/25 shadow-sm'
                            : isUnlock
                              ? 'ring-2 ring-indigo-400/70 border-indigo-400 dark:border-indigo-500/80 bg-indigo-50/50 dark:bg-indigo-950/25 shadow-sm'
                              : completed
                                ? `border-emerald-300/80 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20 ${focusedNodeId ? 'opacity-60 hover:opacity-100' : ''}`
                                : `border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 ${focusedNodeId ? 'opacity-60 hover:opacity-100' : ''}`;

                        return (
                          <div
                            key={node.node_id}
                            data-roadmap-node={node.node_id}
                            data-dependency-role={dependencyRole}
                            onMouseEnter={() => setHoveredNodeId(node.node_id)}
                            onMouseLeave={() =>
                              setHoveredNodeId((curr) => (curr === node.node_id ? null : curr))
                            }
                            onClick={() =>
                              setSelectedNodeId((curr) => (curr === node.node_id ? null : node.node_id))
                            }
                            className={`group cursor-pointer rounded-xl border p-3.5 transition-all flex flex-col justify-between gap-3 ${cardStateClass}`}
                          >
                            <div className="flex items-start gap-2.5">
                              {/* 打卡切换按钮 */}
                              <button
                                type="button"
                                data-toggle-node={node.node_id}
                                aria-label={completed ? `取消通关 ${node.title}` : `标记通关 ${node.title}`}
                                aria-pressed={completed}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleNode(node, activeTrack);
                                }}
                                className={`mt-0.5 shrink-0 transition-colors ${
                                  completed
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-slate-300 hover:text-primary-500 dark:text-slate-600 dark:hover:text-primary-400'
                                }`}
                              >
                                {completed ? (
                                  <CheckCircle2 className="w-5 h-5" />
                                ) : (
                                  <Circle className="w-5 h-5" />
                                )}
                              </button>

                              <div className="flex-1 min-w-0 space-y-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-semibold border ${kindMeta.cls}`}
                                  >
                                    {kindMeta.icon}
                                    {node.badge}
                                  </span>
                                  {isFocused && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-primary-600 text-white">
                                      🎯 当前聚焦节点
                                    </span>
                                  )}
                                  {isPrereq && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/90 text-white">
                                      ⬅ 建议先修基石节点
                                    </span>
                                  )}
                                  {isUnlock && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-indigo-600 text-white">
                                      ➡ 解锁后续高阶节点
                                    </span>
                                  )}
                                  {!isFocused && !isPrereq && !isUnlock && isRecommendedNext && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-primary-50 text-primary-700 border border-primary-200 dark:bg-primary-950/60 dark:text-primary-300 dark:border-primary-800">
                                      🎯 推荐下一攻坚
                                    </span>
                                  )}
                                  {!node.published && (
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                                      排期中
                                    </span>
                                  )}
                                  <span className="text-[10px] text-slate-400 font-mono">
                                    约 {node.estimated_minutes}m
                                  </span>
                                </div>

                                <Link
                                  to={node.url}
                                  onClick={(e) => e.stopPropagation()}
                                  className={`block text-sm font-semibold leading-snug hover:text-primary-600 dark:hover:text-primary-400 transition-colors ${
                                    completed
                                      ? 'text-slate-600 dark:text-slate-300'
                                      : 'text-slate-900 dark:text-white'
                                  }`}
                                >
                                  {node.title}
                                </Link>

                                <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                                  {node.summary}
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px]">
                              <div className="flex items-center gap-2 text-slate-400 min-w-0">
                                <span className="truncate">{node.category}</span>
                                {node.kind === 'curriculum' && (
                                  <span className="text-[10px] text-violet-600 dark:text-violet-400 shrink-0">
                                    · 同步星图
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleAskPoroNode(activeTrack, stage.title, node);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-slate-500 hover:text-primary-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-primary-400 dark:hover:bg-slate-800 transition-colors"
                                >
                                  <Sparkles className="w-3 h-3" />
                                  问小魄罗
                                </button>
                                <Link
                                  to={node.url}
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 font-semibold text-primary-600 dark:text-primary-400 hover:underline"
                                >
                                  进入学习
                                  <ExternalLink className="w-3 h-3" />
                                </Link>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 阶段核心自检问题速览折叠卡 */}
                  {stageSelfChecks.length > 0 && (
                    <div
                      data-stage-selfcheck={stage.stage_id}
                      className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 overflow-hidden"
                    >
                      <button
                        type="button"
                        data-toggle-selfcheck={stage.stage_id}
                        aria-expanded={isSelfCheckOpen}
                        onClick={() => handleToggleStageSelfCheck(stage.stage_id)}
                        className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <HelpCircle className="w-4 h-4 text-primary-500 shrink-0" />
                          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                            阶段核心自检问题速览（{stageSelfChecks.length} 问 · 通关检验）
                          </span>
                        </div>
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 shrink-0">
                          {isSelfCheckOpen ? '收起自检' : '展开自检'}
                          {isSelfCheckOpen ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </span>
                      </button>

                      {isSelfCheckOpen && (
                        <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
                          {stageSelfChecks.map((item, qIdx) => (
                            <div
                              key={item.id}
                              className="rounded-lg bg-slate-50/80 dark:bg-slate-950/60 border border-slate-200/70 dark:border-slate-800/80 p-3 space-y-1.5"
                            >
                              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 leading-relaxed">
                                <span className="inline-block mr-1.5 font-mono text-primary-600 dark:text-primary-400">
                                  Q{qIdx + 1}.
                                </span>
                                {item.question}
                              </p>
                              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                                <strong className="text-emerald-700 dark:text-emerald-400">
                                  通关核对要点：
                                </strong>
                                {item.keyPoint}
                              </p>
                            </div>
                          ))}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              能不看笔记清晰口述以上要点，即可放心勾选本阶段节点通关。
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleAskPoroStageSelfCheck(activeTrack, stage.title, stageSelfChecks)
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-primary-50 hover:bg-primary-100 dark:bg-primary-950/50 dark:hover:bg-primary-900/60 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-800/60 transition-colors"
                            >
                              <Sparkles className="w-3 h-3" />
                              让小魄罗抽考本阶段
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* ==================== 六大通关徽章荣誉墙 ==================== */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 p-5 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Award className="w-5 h-5 text-amber-500" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              研究通关徽章墙（本地持久保存 · 零登录门槛）
            </h2>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {overallStats.unlockedBadges} / {overallStats.totalBadges} 满星解锁
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {tracks.map((track) => {
            const prog = trackProgressMap[track.id];
            const accent = ACCENT_STYLES[track.accent] ?? ACCENT_STYLES.violet;
            const unlocked = Boolean(prog?.badgeUnlocked);
            const tierMeta = BADGE_TIER_META[prog?.badgeTier ?? 'locked'];
            return (
              <div
                key={track.badge.id}
                className={`rounded-xl border p-3.5 flex items-start gap-3 transition-colors ${
                  unlocked
                    ? accent.softCard
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30 opacity-85'
                }`}
              >
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    unlocked
                      ? `${accent.lineBg} text-white shadow-sm`
                      : 'bg-slate-200/80 dark:bg-slate-800 text-slate-400'
                  }`}
                >
                  {unlocked ? <Trophy className="w-5 h-5" /> : renderTrackIcon(track.icon, 'w-5 h-5')}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                      {track.badge.title}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border shrink-0 ${tierMeta.cls}`}>
                      {prog?.percent ?? 0}%
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {track.badge.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};

export default ResearchRoadmaps;
