import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import * as m from 'motion/react-m';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Flame,
  GraduationCap,
  Keyboard,
  Layers,
  List,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  Sparkles,
  Target,
  Trash2,
  Trophy,
  X,
  XCircle,
} from 'lucide-react';
import api from '../api/config';
import CurriculumExamArena from '../components/deck/CurriculumExamArena';
import MarkdownContent from '../components/MarkdownContent';
import { Skeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import {
  RollingNumber,
  SPRING_CARD,
  SPRING_TABS,
  SpotlightCard,
  useMotion,
} from '../components/motion';
import {
  ExamTrackId,
  isValidExamTrackId,
  readCurriculumCerts,
} from '../utils/examEngine';
import {
  CardDifficulty,
  FlashcardItem,
  QuizQuestion,
  SrsDailyStats,
  SrsProgressMap,
  SrsRating,
  addCustomCard,
  computeDeckMetrics,
  deleteCustomCard,
  exportDeckToAnkiTsv,
  exportDeckToObsidianMarkdown,
  formatIntervalLabel,
  generateQuizRound,
  getCardStatus,
  isCardDue,
  previewNextIntervals,
  readCustomCards,
  readSrsProgress,
  readSrsStats,
  resetAllSrsProgress,
  reviewCard,
  triggerTextFileDownload,
} from '../utils/srsScheduler';
import { usePageMeta } from '../utils/pageMeta';

type StaticDeckFilterKey =
  | 'due'
  | 'all'
  | 'foundations'
  | 'rl-combo'
  | 'originals'
  | 'embodied-zero-to-vla'
  | 'agent-engineering'
  | 'llm-arch-inference'
  | 'rl-post-training'
  | 'multimodal-world-models'
  | 'custom';

type DeckFilterKey = StaticDeckFilterKey | (string & {});

interface DeckApiTrack {
  key: string;
  label: string;
  count: number;
}

interface DeckApiResponse {
  cards: FlashcardItem[];
  tracks: DeckApiTrack[];
  stats?: {
    total: number;
    foundations: number;
    articles: number;
    curriculum: number;
  };
  generated_at?: string;
}

const FILTER_TABS: { key: StaticDeckFilterKey; label: string; shortLabel: string; accent?: string }[] = [
  { key: 'due', label: '🔥 今日待复习 (Due)', shortLabel: '今日待复习' },
  { key: 'all', label: '全部卡组', shortLabel: '全部' },
  { key: 'foundations', label: '基石公式', shortLabel: '基石公式' },
  { key: 'rl-combo', label: '强化学习', shortLabel: '强化学习' },
  { key: 'originals', label: '原创精读', shortLabel: '原创精读' },
  { key: 'embodied-zero-to-vla', label: '具身智能', shortLabel: '具身智能' },
  { key: 'agent-engineering', label: 'Agent 工程', shortLabel: 'Agent 工程' },
  { key: 'llm-arch-inference', label: '大模型推理', shortLabel: '大模型推理' },
  { key: 'rl-post-training', label: 'RL 后训练专栏', shortLabel: 'RL 后训练' },
  { key: 'multimodal-world-models', label: '多模态与世界模型', shortLabel: '多模态' },
  { key: 'custom', label: '自建闪卡', shortLabel: '自建闪卡' },
];

const DIFFICULTY_META: Record<CardDifficulty, { label: string; cls: string }> = {
  beginner: {
    label: '入门',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
  },
  intermediate: {
    label: '进阶',
    cls: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60',
  },
  advanced: {
    label: '硬核',
    cls: 'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800/60',
  },
};

const SOURCE_LABELS: Record<FlashcardItem['source_type'], string> = {
  foundation: '核心基石',
  article: '原创精读',
  curriculum: '教学专栏',
  custom: '自建闪卡',
};

const RATING_CONFIG: {
  rating: SrsRating;
  keyHint: string;
  label: string;
  subFallback: string;
  btnCls: string;
  badgeCls: string;
}[] = [
  {
    rating: 1,
    keyHint: '1',
    label: '重来',
    subFallback: '<10m',
    btnCls:
      'border-rose-200/90 bg-rose-50/80 hover:bg-rose-100/90 text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/40 dark:hover:bg-rose-950/75 dark:text-rose-300',
    badgeCls: 'bg-rose-600/15 text-rose-700 dark:bg-rose-500/20 dark:text-rose-200',
  },
  {
    rating: 2,
    keyHint: '2',
    label: '吃力',
    subFallback: '1天',
    btnCls:
      'border-amber-200/90 bg-amber-50/80 hover:bg-amber-100/90 text-amber-800 dark:border-amber-900/70 dark:bg-amber-950/40 dark:hover:bg-amber-950/75 dark:text-amber-300',
    badgeCls: 'bg-amber-600/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200',
  },
  {
    rating: 3,
    keyHint: '3',
    label: '掌握',
    subFallback: '3-7天+',
    btnCls:
      'border-emerald-200/90 bg-emerald-50/80 hover:bg-emerald-100/90 text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/40 dark:hover:bg-emerald-950/75 dark:text-emerald-300',
    badgeCls: 'bg-emerald-600/15 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200',
  },
  {
    rating: 4,
    keyHint: '4',
    label: '秒答',
    subFallback: '轻松翻倍',
    btnCls:
      'border-sky-200/90 bg-sky-50/80 hover:bg-sky-100/90 text-sky-800 dark:border-sky-900/70 dark:bg-sky-950/40 dark:hover:bg-sky-950/75 dark:text-sky-300',
    badgeCls: 'bg-sky-600/15 text-sky-800 dark:bg-sky-500/20 dark:text-sky-200',
  },
];

const QUIZ_ROUND_SIZE = 10;
const QUIZ_SIZE_OPTIONS = [10, 20, 30] as const;
type QuizRoundSizeOption = (typeof QUIZ_SIZE_OPTIONS)[number];

const STATIC_FILTER_KEYS = new Set<string>(FILTER_TABS.map((t) => t.key));

interface QuizAttemptRecord {
  question: QuizQuestion;
  selectedIndex: number;
  isCorrect: boolean;
}

function formatElapsedDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getQuizTier(accuracyPct: number): { label: string; cls: string; quote: string } {
  if (accuracyPct >= 90) {
    return {
      label: '架构师级满贯',
      cls: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60',
      quote: '核心原理已成肌肉记忆，可以挑战更硬核的论文源码与工程边界。',
    };
  }
  if (accuracyPct >= 70) {
    return {
      label: '资深极客稳固',
      cls: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60',
      quote: '知识骨架扎实，复盘几道错题即可冲刺满贯掌握。',
    };
  }
  if (accuracyPct >= 50) {
    return {
      label: '渐入佳境',
      cls: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60',
      quote: '薄弱概念已自动排入 SM-2 今日重来队列，趁记忆热乎再来一轮。',
    };
  }
  return {
    label: '重点攻坚期',
    cls: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60',
    quote: '答错是暴露盲区最高效的途径，对照正解与原文直觉逐一击破。',
  };
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable);
}

function matchesDeckFilter(
  card: FlashcardItem,
  filter: DeckFilterKey,
  progressMap: SrsProgressMap,
  nowMs: number,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'due') return isCardDue(progressMap[card.id], nowMs);
  if (filter === 'custom') return card.source_type === 'custom';
  if (filter === 'rl-combo') {
    return (
      card.deck_track === 'rl-post-training' ||
      (card.tags || []).some((t) => /强化学习|\bRL\b|PPO|GRPO|DPO|贝尔曼/i.test(t))
    );
  }
  return card.deck_track === filter;
}

const KnowledgeDeck: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';
  usePageMeta({
    title: '间隔重复知识闪卡',
    description:
      '基于 SM-2 间隔重复算法的 AI 硬核知识闪卡系统，涵盖大模型基石公式、强化学习、具身智能与 Agent 工程，支持专栏认证统考与 Anki/Obsidian 导出。',
  });

  const urlModeParam = searchParams.get('mode');
  const urlFilterParam = searchParams.get('filter')?.trim() || null;
  const urlTrackParam = searchParams.get('track');
  const resolvedUrlExamTrack: ExamTrackId | null = isValidExamTrackId(urlTrackParam)
    ? urlTrackParam
    : null;
  const initialFilter: DeckFilterKey = urlFilterParam
    ? urlFilterParam
    : urlModeParam === 'quiz'
      ? 'all'
      : 'due';

  const [serverCards, setServerCards] = useState<FlashcardItem[]>([]);
  const [serverTracks, setServerTracks] = useState<DeckApiTrack[]>([]);
  const [extraTracksOpen, setExtraTracksOpen] = useState<boolean>(
    () => Boolean(urlFilterParam && !STATIC_FILTER_KEYS.has(urlFilterParam)),
  );
  const [customCards, setCustomCards] = useState<FlashcardItem[]>(() => readCustomCards());
  const [progressMap, setProgressMap] = useState<SrsProgressMap>(() => readSrsProgress());
  const [dailyStats, setDailyStats] = useState<SrsDailyStats>(() => readSrsStats());

  const [loading, setLoading] = useState<boolean>(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [activeFilter, setActiveFilter] = useState<DeckFilterKey>(initialFilter);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewMode, setViewMode] = useState<'study' | 'browse' | 'quiz' | 'exam'>(
    urlModeParam === 'exam' ? 'exam' : urlModeParam === 'quiz' ? 'quiz' : 'study',
  );
  const [examTrackParam, setExamTrackParam] = useState<ExamTrackId | null>(resolvedUrlExamTrack);
  const [earnedCertCount, setEarnedCertCount] = useState<number>(
    () => Object.keys(readCurriculumCerts()).length,
  );
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [isFlipped, setIsFlipped] = useState<boolean>(false);
  const [sessionReviewedCount, setSessionReviewedCount] = useState<number>(0);

  // 极速四选一闯关测验状态（Quiz Arena）
  const [quizRoundSize, setQuizRoundSize] = useState<QuizRoundSizeOption>(QUIZ_ROUND_SIZE);
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
  const [quizIndex, setQuizIndex] = useState<number>(0);
  const [quizSelectedIndex, setQuizSelectedIndex] = useState<number | null>(null);
  const [quizStreak, setQuizStreak] = useState<number>(0);
  const [quizMaxStreak, setQuizMaxStreak] = useState<number>(0);
  const [quizAttempts, setQuizAttempts] = useState<QuizAttemptRecord[]>([]);
  const [quizFinished, setQuizFinished] = useState<boolean>(false);
  const [quizStartedAt, setQuizStartedAt] = useState<number>(() => Date.now());
  const [quizFinishedAt, setQuizFinishedAt] = useState<number | null>(null);
  const [quizElapsedSec, setQuizElapsedSec] = useState<number>(0);
  const [quizRoundSeq, setQuizRoundSeq] = useState<number>(1);
  const [quizPoolLabel, setQuizPoolLabel] = useState<string>('全部卡组');
  const quizAutoStartedRef = useRef<boolean>(false);
  const quizRoundSizeSeqRef = useRef<number>(1);
  const lastSearchSigRef = useRef<string>(
    `${urlModeParam || ''}|${urlFilterParam || ''}|${urlTrackParam || ''}`,
  );

  // 新建自建闪卡弹窗状态
  const [creatorOpen, setCreatorOpen] = useState<boolean>(false);
  const [newQuestion, setNewQuestion] = useState<string>('');
  const [newAnswer, setNewAnswer] = useState<string>('');
  const [newInsight, setNewInsight] = useState<string>('');
  const [newTagsText, setNewTagsText] = useState<string>('');
  const [newDifficulty, setNewDifficulty] = useState<CardDifficulty>('intermediate');

  // 无障碍减弱动画偏好
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  // 稳定时间戳用于本轮列表过滤，每次评分或切换卡组时刷新
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handler = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener?.('change', handler);
    return () => mq.removeEventListener?.('change', handler);
  }, []);

  const loadDeckCards = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const res = await api.get<DeckApiResponse>('/deck/cards');
      if (!mountedRef.current) return;
      const incoming = Array.isArray(res.data?.cards) ? res.data.cards : [];
      const incomingTracks = Array.isArray(res.data?.tracks) ? res.data.tracks : [];
      setServerCards(incoming);
      setServerTracks(incomingTracks);
      setNowTick(Date.now());
    } catch {
      if (!mountedRef.current) return;
      setFetchError('暂无法连接闪卡提炼接口，仍可练习本地自建闪卡或点击重试。');
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadDeckCards();
  }, [loadDeckCards]);

  // 合并服务端提炼卡 + 本地自建卡（自建卡置顶更易回顾）
  const allCards = useMemo<FlashcardItem[]>(
    () => [...customCards, ...serverCards],
    [customCards, serverCards],
  );

  // 仪表盘核心指标
  const metrics = useMemo(
    () => computeDeckMetrics(allCards, progressMap, dailyStats, nowTick),
    [allCards, progressMap, dailyStats, nowTick],
  );

  // 各筛选器数量徽标（含动态 Phase 2–4 前沿专栏）
  const filterCounts = useMemo(() => {
    const counts: Record<string, number> = {
      due: 0,
      all: allCards.length,
      foundations: 0,
      'rl-combo': 0,
      originals: 0,
      'embodied-zero-to-vla': 0,
      'agent-engineering': 0,
      'llm-arch-inference': 0,
      'rl-post-training': 0,
      'multimodal-world-models': 0,
      custom: 0,
    };
    for (const card of allCards) {
      if (isCardDue(progressMap[card.id], nowTick)) counts.due += 1;
      if (card.source_type === 'custom') counts.custom += 1;
      if (
        card.deck_track === 'rl-post-training' ||
        (card.tags || []).some((t) => /强化学习|\bRL\b|PPO|GRPO|DPO|贝尔曼/i.test(t))
      ) {
        counts['rl-combo'] += 1;
      }
      if (
        card.deck_track &&
        card.deck_track !== 'all' &&
        card.deck_track !== 'due' &&
        card.deck_track !== 'rl-combo' &&
        card.deck_track !== 'custom'
      ) {
        counts[card.deck_track] = (counts[card.deck_track] ?? 0) + 1;
      }
    }
    return counts;
  }, [allCards, progressMap, nowTick]);

  // 动态发现 Phase 2–4 前沿专栏（来自 API tracks 与卡片 deck_track）
  const extraTracks = useMemo<DeckApiTrack[]>(() => {
    const map = new Map<string, DeckApiTrack>();
    for (const t of serverTracks) {
      if (!t?.key || STATIC_FILTER_KEYS.has(t.key)) continue;
      map.set(t.key, {
        key: t.key,
        label: (t.label || t.key).trim(),
        count: filterCounts[t.key] ?? t.count ?? 0,
      });
    }
    for (const card of allCards) {
      const k = card.deck_track;
      if (!k || STATIC_FILTER_KEYS.has(k)) continue;
      const existing = map.get(k);
      if (existing) {
        existing.count = filterCounts[k] ?? existing.count;
      } else {
        map.set(k, {
          key: k,
          label: (card.deck_track_label || k).trim(),
          count: filterCounts[k] ?? 1,
        });
      }
    }
    return Array.from(map.values()).filter((t) => t.count > 0);
  }, [allCards, filterCounts, serverTracks]);

  const resolveFilterLabel = useCallback(
    (key: DeckFilterKey): string => {
      const staticTab = FILTER_TABS.find((t) => t.key === key);
      if (staticTab) return staticTab.shortLabel;
      const extra = extraTracks.find((t) => t.key === key);
      return extra?.label || key || '全部卡组';
    },
    [extraTracks],
  );

  // 当前过滤后并排序的活跃卡组（到期卡优先，其次新卡，其次按间隔升序）
  const filteredCards = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    const list = allCards.filter((card) => {
      if (!matchesDeckFilter(card, activeFilter, progressMap, nowTick)) return false;
      if (!kw) return true;
      const haystack = [
        card.question,
        card.answer,
        card.key_insight,
        card.source_title,
        ...(card.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(kw);
    });

    // 今日待复习排序：先过期待复习，再新卡，保证复习曲线紧贴记忆临界点
    if (activeFilter === 'due') {
      return [...list].sort((a, b) => {
        const pa = progressMap[a.id];
        const pb = progressMap[b.id];
        if (pa && !pb) return -1;
        if (!pa && pb) return 1;
        if (pa && pb) return pa.nextReviewAt - pb.nextReviewAt;
        return 0;
      });
    }
    return list;
  }, [allCards, activeFilter, progressMap, searchQuery, nowTick]);

  // 保证索引始终在合法范围内
  const safeIndex =
    filteredCards.length === 0 ? 0 : Math.min(currentIndex, filteredCards.length - 1);
  const currentCard = filteredCards[safeIndex] ?? null;
  const currentProgress = currentCard ? progressMap[currentCard.id] : undefined;
  const nextIntervals = useMemo(
    () => previewNextIntervals(currentProgress, nowTick),
    [currentProgress, nowTick],
  );

  const startQuizRound = useCallback(
    (
      preferredPool?: FlashcardItem[],
      labelOverride?: string,
      roundSeqOverride?: number,
      sizeOverride?: QuizRoundSizeOption,
    ) => {
      const seq = roundSeqOverride ?? quizRoundSizeSeqRef.current;
      const targetSize = sizeOverride ?? quizRoundSize;
      const basePool =
        preferredPool && preferredPool.length > 0
          ? preferredPool
          : filteredCards.length >= 2
            ? filteredCards
            : allCards;
      const sourcePool = basePool.length >= 2 ? basePool : allCards;
      const questions = generateQuizRound(sourcePool, targetSize, `quiz-round-${seq}`, allCards);
      const resolvedLabel = labelOverride || resolveFilterLabel(activeFilter);
      const now = Date.now();
      setQuizQuestions(questions);
      setQuizIndex(0);
      setQuizSelectedIndex(null);
      setQuizStreak(0);
      setQuizMaxStreak(0);
      setQuizAttempts([]);
      setQuizFinished(false);
      setQuizStartedAt(now);
      setQuizFinishedAt(null);
      setQuizElapsedSec(0);
      setQuizPoolLabel(resolvedLabel);
      quizRoundSizeSeqRef.current = seq + 1;
      setQuizRoundSeq(seq + 1);
      setIsFlipped(false);
      setViewMode('quiz');
    },
    [activeFilter, allCards, filteredCards, quizRoundSize, resolveFilterLabel],
  );

  // 响应 URL 参数变化（支持 ?mode=quiz&filter=... 与 ?mode=exam&track=... 深链直达）
  useEffect(() => {
    const sig = `${urlModeParam || ''}|${urlFilterParam || ''}|${urlTrackParam || ''}`;
    if (sig === lastSearchSigRef.current) return;
    lastSearchSigRef.current = sig;
    if (urlModeParam === 'exam') {
      setViewMode('exam');
      setExamTrackParam(isValidExamTrackId(urlTrackParam) ? urlTrackParam : null);
      return;
    }
    if (urlModeParam === 'quiz') {
      const targetFilter: DeckFilterKey = urlFilterParam || 'all';
      setActiveFilter(targetFilter);
      if (urlFilterParam && !STATIC_FILTER_KEYS.has(urlFilterParam)) {
        setExtraTracksOpen(true);
      }
      setViewMode('quiz');
      setQuizQuestions([]);
      setQuizFinished(false);
      quizAutoStartedRef.current = false;
    }
  }, [urlModeParam, urlFilterParam, urlTrackParam]);

  const handleExamTrackChange = useCallback(
    (nextTrack: ExamTrackId | null) => {
      setExamTrackParam(nextTrack);
      const nextParams = new URLSearchParams();
      nextParams.set('mode', 'exam');
      if (nextTrack) {
        nextParams.set('track', nextTrack);
      }
      lastSearchSigRef.current = `exam||${nextTrack || ''}`;
      setSearchParams(nextParams, { replace: true });
    },
    [setSearchParams],
  );

  const handleEnterExamMode = useCallback(() => {
    setViewMode('exam');
    const nextParams = new URLSearchParams();
    nextParams.set('mode', 'exam');
    if (examTrackParam) {
      nextParams.set('track', examTrackParam);
    }
    lastSearchSigRef.current = `exam||${examTrackParam || ''}`;
    setSearchParams(nextParams, { replace: true });
  }, [examTrackParam, setSearchParams]);

  const handleEnterStudyMode = useCallback(() => {
    setViewMode('study');
    lastSearchSigRef.current = '||';
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  // 卡片加载完成后，如 URL 指定 ?mode=quiz 则自动开考
  useEffect(() => {
    if (viewMode !== 'quiz' || quizAutoStartedRef.current || loading) return;
    if (quizQuestions.length > 0 || quizFinished) {
      quizAutoStartedRef.current = true;
      return;
    }
    if (allCards.length >= 2) {
      quizAutoStartedRef.current = true;
      const pool = filteredCards.length >= 2 ? filteredCards : allCards;
      const label = resolveFilterLabel(activeFilter);
      startQuizRound(pool, label, quizRoundSeq);
    }
  }, [
    viewMode,
    loading,
    allCards,
    filteredCards,
    activeFilter,
    quizQuestions.length,
    quizFinished,
    quizRoundSeq,
    resolveFilterLabel,
    startQuizRound,
  ]);

  // 测验进行中实时计时
  useEffect(() => {
    if (viewMode !== 'quiz' || quizFinished || quizQuestions.length === 0) return;
    const timer = window.setInterval(() => {
      setQuizElapsedSec(Math.max(0, Math.floor((Date.now() - quizStartedAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [viewMode, quizFinished, quizQuestions.length, quizStartedAt]);

  const currentQuiz = quizQuestions[quizIndex] ?? null;

  const handleSelectFilter = (next: DeckFilterKey) => {
    const now = Date.now();
    setActiveFilter(next);
    setCurrentIndex(0);
    setIsFlipped(false);
    setNowTick(now);
    if (viewMode === 'quiz') {
      const kw = searchQuery.trim().toLowerCase();
      const nextList = allCards.filter((card) => {
        if (!matchesDeckFilter(card, next, progressMap, now)) return false;
        if (!kw) return true;
        return [
          card.question,
          card.answer,
          card.key_insight,
          card.source_title,
          ...(card.tags || []),
        ]
          .join(' ')
          .toLowerCase()
          .includes(kw);
      });
      const label = resolveFilterLabel(next);
      const pool = nextList.length >= 2 ? nextList : allCards;
      if (nextList.length < 2 && allCards.length >= 2) {
        showToast(`「${label}」当前卡片不足 2 张，已自动扩展至全部卡组出题`, 'info');
      }
      quizAutoStartedRef.current = true;
      startQuizRound(pool, nextList.length >= 2 ? label : '全部卡组');
    }
  };

  const handleSelectQuizRoundSize = useCallback(
    (nextSize: QuizRoundSizeOption) => {
      setQuizRoundSize(nextSize);
      if (viewMode === 'quiz' && allCards.length >= 2) {
        const pool = filteredCards.length >= 2 ? filteredCards : allCards;
        const label = filteredCards.length >= 2 ? resolveFilterLabel(activeFilter) : '全部卡组';
        startQuizRound(pool, label, undefined, nextSize);
      }
    },
    [activeFilter, allCards, filteredCards, resolveFilterLabel, startQuizRound, viewMode],
  );

  const handlePrev = useCallback(() => {
    if (filteredCards.length <= 1) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => (prev <= 0 ? filteredCards.length - 1 : prev - 1));
  }, [filteredCards.length]);

  const handleNext = useCallback(() => {
    if (filteredCards.length <= 1) return;
    setIsFlipped(false);
    setCurrentIndex((prev) => (prev + 1) % filteredCards.length);
  }, [filteredCards.length]);

  const handleRate = useCallback(
    (rating: SrsRating) => {
      if (!currentCard) return;
      const now = Date.now();
      const { progress, updated, stats } = reviewCard(currentCard.id, rating, now);
      setProgressMap(progress);
      setDailyStats(stats);
      setNowTick(now);
      setSessionReviewedCount((c) => c + 1);
      setIsFlipped(false);

      const ratingLabel =
        RATING_CONFIG.find((r) => r.rating === rating)?.label ?? '已记录';
      const nextHint =
        rating === 1
          ? '10 分钟后重排复习'
          : `下次复习：${formatIntervalLabel(updated.intervalDays)}后（EF ${updated.easinessFactor.toFixed(2)}）`;
      showToast(`${ratingLabel} · ${nextHint}`, rating === 1 ? 'info' : 'success');

      // 在「今日待复习」模式下，当前卡评完后会移出到期列表（rating >= 2），
      // 保持同索引即可自然接下一张；在非 Due 模式下前进到下一张
      if (activeFilter !== 'due' && filteredCards.length > 1) {
        setCurrentIndex((prev) => (prev + 1) % filteredCards.length);
      } else {
        setCurrentIndex((prev) => Math.max(0, Math.min(prev, Math.max(0, filteredCards.length - 2))));
      }
    },
    [activeFilter, currentCard, filteredCards.length, showToast],
  );

  const handleAnswerQuiz = useCallback(
    (optionIndex: number) => {
      if (!currentQuiz || quizSelectedIndex !== null || quizFinished) return;
      const option = currentQuiz.options[optionIndex];
      if (!option) return;

      const isCorrect = optionIndex === currentQuiz.correctIndex;
      const now = Date.now();
      const sm2Rating: SrsRating = isCorrect ? 3 : 1;
      const { progress, updated, stats } = reviewCard(currentQuiz.card.id, sm2Rating, now);

      setProgressMap(progress);
      setDailyStats(stats);
      setNowTick(now);
      setSessionReviewedCount((c) => c + 1);
      setQuizSelectedIndex(optionIndex);
      setQuizAttempts((prev) => [...prev, { question: currentQuiz, selectedIndex: optionIndex, isCorrect }]);

      if (isCorrect) {
        const nextStreak = quizStreak + 1;
        setQuizStreak(nextStreak);
        setQuizMaxStreak((m) => Math.max(m, nextStreak));
        showToast(
          `答对！${nextStreak >= 2 ? `🔥 ${nextStreak} 连击 · ` : ''}已按掌握更新（${formatIntervalLabel(updated.intervalDays)}后复习）`,
          'success',
        );
      } else {
        setQuizStreak(0);
        showToast('答错 · SM-2 已标记为「重来」并推入今日重点复习队列', 'info');
      }
    },
    [currentQuiz, quizFinished, quizSelectedIndex, quizStreak, showToast],
  );

  const handleNextQuizQuestion = useCallback(() => {
    if (quizQuestions.length === 0 || quizSelectedIndex === null) return;
    if (quizIndex + 1 >= quizQuestions.length) {
      const finishedAt = Date.now();
      setQuizFinished(true);
      setQuizFinishedAt(finishedAt);
      setQuizElapsedSec(Math.max(1, Math.round((finishedAt - quizStartedAt) / 1000)));
      return;
    }
    setQuizIndex((prev) => prev + 1);
    setQuizSelectedIndex(null);
  }, [quizIndex, quizQuestions.length, quizSelectedIndex, quizStartedAt]);

  const quizSummary = useMemo(() => {
    const total = quizAttempts.length;
    const correctCount = quizAttempts.filter((a) => a.isCorrect).length;
    const wrongItems = quizAttempts.filter((a) => !a.isCorrect);
    const accuracyPct = total > 0 ? Math.round((correctCount / total) * 100) : 0;
    const elapsedSec =
      quizFinishedAt !== null
        ? Math.max(1, Math.round((quizFinishedAt - quizStartedAt) / 1000))
        : quizElapsedSec;
    return {
      total,
      correctCount,
      wrongItems,
      accuracyPct,
      elapsedSec,
      tier: getQuizTier(accuracyPct),
    };
  }, [quizAttempts, quizElapsedSec, quizFinishedAt, quizStartedAt]);

  const handleOpenQuizPoster = useCallback(() => {
    const tags = Array.from(
      new Set(
        quizAttempts
          .flatMap((a) => [a.question.card.deck_track_label || '', ...(a.question.card.tags || [])])
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ).slice(0, 4);
    const formattedTime = formatElapsedDuration(quizSummary.elapsedSec);
    const posterUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}/deck?mode=quiz`
        : 'https://blog.qianxi7988.me/deck?mode=quiz';

    window.dispatchEvent(
      new CustomEvent('devlog:open-share-poster', {
        detail: {
          title: `极客认知测验战报 · 正确率 ${quizSummary.accuracyPct}%`,
          subtitle: `${quizSummary.tier.label} · ${quizPoolLabel} · 用时 ${formattedTime}`,
          quote: quizSummary.tier.quote,
          category: 'SM-2 极速闯关测验',
          tags: tags.length > 0 ? tags : ['主动回忆', 'SM-2', 'DevLog'],
          url: posterUrl,
          metrics: [
            { label: '正确率', value: `${quizSummary.accuracyPct}%` },
            { label: '最高连击', value: `${quizMaxStreak} 连击` },
            { label: '本轮用时', value: formattedTime },
            { label: '答对题数', value: `${quizSummary.correctCount}/${quizSummary.total}` },
          ],
          theme: quizSummary.accuracyPct >= 80 ? 'academic' : 'midnight',
        },
      }),
    );
    showToast('已生成测验成就海报预览', 'success');
  }, [quizAttempts, quizMaxStreak, quizPoolLabel, quizSummary, showToast]);

  // 全键盘流：学习模式 Space/Enter 翻面、1/2/3/4 打分、←/→ 浏览；测验模式 1/2/3/4 秒选、Enter/Space 下一题
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (creatorOpen) return;
      if (viewMode === 'exam') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isTypingTarget(e.target)) return;

      if (viewMode === 'quiz') {
        if (quizFinished || !currentQuiz) return;
        if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
          const idx = Number(e.key) - 1;
          if (quizSelectedIndex === null && idx < currentQuiz.options.length) {
            e.preventDefault();
            handleAnswerQuiz(idx);
          }
          return;
        }
        if ((e.key === 'Enter' || e.code === 'Space') && quizSelectedIndex !== null) {
          e.preventDefault();
          handleNextQuizQuestion();
        }
        return;
      }

      if (viewMode !== 'study' || !currentCard) return;

      if (e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
        return;
      }

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
        return;
      }

      if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
        return;
      }

      if (e.key === '1' || e.key === '2' || e.key === '3' || e.key === '4') {
        e.preventDefault();
        const rating = Number(e.key) as SrsRating;
        if (!isFlipped) {
          setIsFlipped(true);
          return;
        }
        handleRate(rating);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    creatorOpen,
    viewMode,
    currentCard,
    isFlipped,
    handlePrev,
    handleNext,
    handleRate,
    quizFinished,
    currentQuiz,
    quizSelectedIndex,
    handleAnswerQuiz,
    handleNextQuizQuestion,
  ]);

  // 费曼学习法：唤起小魄罗举例追问
  const handleAskPoro = (card: FlashcardItem) => {
    const prompt = [
      `我正在使用主动回忆闪卡复习这个知识点：「${card.question}」`,
      card.key_insight ? `核心直觉：${card.key_insight}` : '',
      '请用费曼学习法：先给我一个具体的工程数字/生活反例帮助彻底内化，再向我提出 1 个深入追问来检验我是否真的理解边界条件。',
    ]
      .filter(Boolean)
      .join('\n');
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question: prompt } }));
    showToast('已唤起小魄罗开启费曼追问', 'info');
  };

  // 新建个人闪卡
  const handleCreateCustomCard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuestion.trim() || !newAnswer.trim()) {
      showToast('请填写闪卡的问题与答案', 'info');
      return;
    }
    try {
      const tags = newTagsText
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const { cards } = addCustomCard({
        question: newQuestion,
        answer: newAnswer,
        key_insight: newInsight,
        tags,
        difficulty: newDifficulty,
      });
      setCustomCards(cards);
      setNewQuestion('');
      setNewAnswer('');
      setNewInsight('');
      setNewTagsText('');
      setCreatorOpen(false);
      setNowTick(Date.now());
      showToast('已新增自建闪卡并纳入 SM-2 调度', 'success');
    } catch {
      showToast('新增自建闪卡失败，请检查输入', 'error');
    }
  };

  const handleDeleteCustom = (cardId: string) => {
    const updated = deleteCustomCard(cardId);
    setCustomCards(updated);
    setProgressMap(readSrsProgress());
    setIsFlipped(false);
    setCurrentIndex(0);
    showToast('已删除该自建闪卡', 'info');
  };

  const handleExportAnki = () => {
    if (filteredCards.length === 0) {
      showToast('当前筛选卡组为空，无法导出', 'info');
      return;
    }
    const tsv = exportDeckToAnkiTsv(filteredCards);
    triggerTextFileDownload(`devlog-deck-${activeFilter}.tsv`, tsv, 'text/tab-separated-values;charset=utf-8');
    showToast(`已导出 ${filteredCards.length} 张 Anki 兼容闪卡 (.tsv)`, 'success');
  };

  const handleExportObsidian = () => {
    if (filteredCards.length === 0) {
      showToast('当前筛选卡组为空，无法导出', 'info');
      return;
    }
    const label = resolveFilterLabel(activeFilter);
    const md = exportDeckToObsidianMarkdown(filteredCards, `DevLog 主动回忆闪卡 · ${label}`);
    triggerTextFileDownload(`devlog-deck-${activeFilter}.md`, md, 'text/markdown;charset=utf-8');
    showToast(`已导出 ${filteredCards.length} 张 Obsidian Flashcards (.md)`, 'success');
  };

  const handleResetProgress = () => {
    const { progress, stats } = resetAllSrsProgress();
    setProgressMap(progress);
    setDailyStats(stats);
    setSessionReviewedCount(0);
    setIsFlipped(false);
    setCurrentIndex(0);
    setNowTick(Date.now());
    showToast('已重置本地 SM-2 复习进度', 'info');
  };

  const renderCardStatusPill = (card: FlashcardItem) => {
    const prog = progressMap[card.id];
    const st = getCardStatus(prog, nowTick);
    if (st === 'new') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          新卡 · 未学习
        </span>
      );
    }
    if (st === 'due') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-50 text-amber-700 border border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60">
          <Flame className="w-3 h-3" />
          待复习 · EF {prog.easinessFactor.toFixed(2)}
        </span>
      );
    }
    if (st === 'mastered') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60">
          <CheckCircle2 className="w-3 h-3" />
          已掌握 · {formatIntervalLabel(prog.intervalDays)}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-sky-50 text-sky-700 border border-sky-200/80 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800/60">
        巩固中 · {formatIntervalLabel(prog.intervalDays)}
      </span>
    );
  };

  return (
    <div className="min-h-screen editorial-grid-bg pb-20 md:pb-14">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-6 sm:pt-8 space-y-6">
        {/* 顶部标题区与操作栏 */}
        <section className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/90 dark:bg-slate-900/90 backdrop-blur p-5 sm:p-6 shadow-sm">
          <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
            <div className="space-y-2 min-w-0 flex-1">
              <div className="inline-flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-50 text-primary-700 border border-primary-200/80 dark:bg-primary-950/50 dark:text-primary-300 dark:border-primary-800/60">
                  <Brain className="w-3.5 h-3.5" />
                  SM-2 间隔重复引擎
                </span>
                <span
                  data-testid="deck-pool-count-badge"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800/60"
                >
                  卡池共 {allCards.length} 张闪卡
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Mnemonic Medium · 读完真正记得住的技术博客
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white min-w-0 break-words">
                AI 知识闪卡与主动回忆训练营
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl leading-relaxed">
                自动提炼站内原创长文导读、一至四期 20 条 AI 教学专栏（236 讲）要点与 60 张核心数学公式与系统基石卡；所有复习轨迹存本地浏览器，零延迟、零打扰，支持一键导出至 Anki 与 Obsidian。
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
              <button
                type="button"
                onClick={() => setCreatorOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-primary-600 hover:bg-primary-700 text-white shadow-sm transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                新建闪卡
              </button>
              <button
                type="button"
                onClick={handleExportAnki}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-primary-400 dark:hover:border-primary-500 transition-colors"
                title="导出当前筛选卡组为 Anki 兼容 TSV"
              >
                <Download className="w-3.5 h-3.5" />
                Anki .tsv
              </button>
              <button
                type="button"
                onClick={handleExportObsidian}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-primary-400 dark:hover:border-primary-500 transition-colors"
                title="导出当前筛选卡组为 Obsidian Flashcards Markdown"
              >
                <Download className="w-3.5 h-3.5" />
                Obsidian .md
              </button>
              <button
                type="button"
                onClick={() => setViewMode((m) => (m === 'study' ? 'browse' : 'study'))}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-400 dark:hover:border-slate-500 transition-colors"
              >
                {viewMode === 'study' ? (
                  <>
                    <List className="w-3.5 h-3.5" />
                    总览列表
                  </>
                ) : (
                  <>
                    <Layers className="w-3.5 h-3.5" />
                    沉浸训练
                  </>
                )}
              </button>
            </div>
          </div>

          {/* 独立全宽三模式主切换条：SM-2 闪卡 / 10 题极速闯关测验 / 专栏认证统考 */}
          <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800/80 flex flex-col gap-2">
            <div
              role="tablist"
              aria-label="学习与考核模式切换"
              className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950/70 w-fit max-w-full"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'study' || viewMode === 'browse'}
                data-testid="study-mode-toggle"
                onClick={handleEnterStudyMode}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  viewMode === 'study' || viewMode === 'browse'
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {(viewMode === 'study' || viewMode === 'browse') && (
                  <m.span
                    layoutId={allowSpringLayout ? 'deck-mode-tab' : undefined}
                    transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-white dark:bg-slate-800 shadow-sm"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" />
                  SM-2 闪卡
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'quiz'}
                data-testid="quiz-mode-toggle"
                onClick={() => {
                  if (viewMode === 'quiz') {
                    handleEnterStudyMode();
                  } else {
                    quizAutoStartedRef.current = true;
                    const pool = filteredCards.length >= 2 ? filteredCards : allCards;
                    const label =
                      filteredCards.length >= 2 ? resolveFilterLabel(activeFilter) : '全部卡组';
                    startQuizRound(pool, label);
                  }
                }}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  viewMode === 'quiz'
                    ? 'text-white'
                    : 'text-amber-700 dark:text-amber-300 hover:bg-amber-500/15'
                }`}
              >
                {viewMode === 'quiz' && (
                  <m.span
                    layoutId={allowSpringLayout ? 'deck-mode-tab' : undefined}
                    transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-amber-500 shadow-sm"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5" />
                  {viewMode === 'quiz' ? '3D 翻转记忆卡' : `🎯 ${quizRoundSize} 题极速闯关测验`}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === 'exam'}
                data-testid="exam-mode-toggle"
                onClick={handleEnterExamMode}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  viewMode === 'exam'
                    ? 'text-white'
                    : 'text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15'
                }`}
              >
                {viewMode === 'exam' && (
                  <m.span
                    layoutId={allowSpringLayout ? 'deck-mode-tab' : undefined}
                    transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
                    aria-hidden="true"
                    className="absolute inset-0 rounded-lg bg-indigo-600 shadow-sm"
                  />
                )}
                <span className="relative z-10 inline-flex items-center gap-1.5">
                  <GraduationCap className="w-3.5 h-3.5" />
                  🎓 专栏认证统考
                  {earnedCertCount > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
                        viewMode === 'exam'
                          ? 'bg-white/20 text-white'
                          : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {earnedCertCount}/6
                    </span>
                  )}
                </span>
              </button>
            </div>
          </div>

          {/* 4 格个人记忆掌握度仪表盘 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
            <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>今日待复习</span>
                <Flame className="w-4 h-4 text-amber-500" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <RollingNumber
                  value={metrics.dueCount}
                  className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  含新卡 <RollingNumber value={metrics.newCount} />
                </span>
              </div>
            </SpotlightCard>

            <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>记忆掌握度</span>
                <Trophy className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <RollingNumber
                  value={metrics.masteryPct}
                  suffix="%"
                  className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  <RollingNumber value={metrics.masteredCount} />/{metrics.total} 已稳固
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${metrics.masteryPct}%` }}
                />
              </div>
            </SpotlightCard>

            <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>连续打卡</span>
                <Sparkles className="w-4 h-4 text-sky-500" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <RollingNumber
                  value={metrics.streakDays}
                  className="text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  天 · 今日已刷 <RollingNumber value={metrics.reviewedToday} />
                </span>
              </div>
            </SpotlightCard>

            <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span>平均简易因子</span>
                <Brain className="w-4 h-4 text-violet-500" />
              </div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <RollingNumber
                  value={metrics.avgEasinessFactor}
                  format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }}
                  className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white"
                />
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  累计 <RollingNumber value={metrics.totalReviews} /> 次回忆
                </span>
              </div>
            </SpotlightCard>
          </div>
        </section>

        {/* 卡组筛选条 + 搜索（专栏认证统考模式隐藏以聚焦考场） */}
        {viewMode !== 'exam' && (
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentIndex(0);
                  setIsFlipped(false);
                }}
                placeholder="检索公式、概念、专栏讲次或标签（如 MLA / GRPO / Muon / VLA）..."
                className="w-full pl-9 pr-9 py-2 rounded-xl text-sm border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500/40 focus:border-primary-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {metrics.totalReviews > 0 && (
              <button
                type="button"
                onClick={handleResetProgress}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 transition-colors shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                重置本地进度
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2" role="tablist" aria-label="知识卡组筛选">
            {FILTER_TABS.map((tab) => {
              const active = activeFilter === tab.key;
              const count = filterCounts[tab.key] ?? 0;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectFilter(tab.key)}
                  className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    active
                      ? 'text-white border-slate-900 dark:text-slate-950 dark:border-primary-500'
                      : 'bg-white/90 text-slate-700 border-slate-200/90 hover:border-primary-400 dark:bg-slate-900/90 dark:text-slate-300 dark:border-slate-800 dark:hover:border-primary-500'
                  }`}
                >
                  {active && (
                    <m.span
                      layoutId={allowSpringLayout ? 'deck-filter-tab' : undefined}
                      transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full bg-slate-900 dark:bg-primary-500 shadow-sm"
                    />
                  )}
                  <span className="relative z-10 inline-flex items-center gap-1.5">
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                        active
                          ? 'bg-white/20 text-white dark:bg-slate-950/20 dark:text-slate-950'
                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {count}
                    </span>
                  </span>
                </button>
              );
            })}

            {extraTracks.length > 0 && (
              <button
                type="button"
                data-testid="deck-extra-tracks-toggle"
                aria-expanded={extraTracksOpen}
                onClick={() => setExtraTracksOpen((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
                  extraTracksOpen || extraTracks.some((t) => t.key === activeFilter)
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-300 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-700'
                    : 'bg-white/90 text-indigo-700 border-indigo-200/80 hover:border-indigo-400 dark:bg-slate-900/90 dark:text-indigo-300 dark:border-indigo-900/60'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                <span>更多前沿专栏</span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200">
                  {extraTracks.length}
                </span>
                {extraTracksOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>

          {extraTracks.length > 0 && extraTracksOpen && (
            <div
              data-testid="deck-extra-tracks-panel"
              className="rounded-xl border border-indigo-200/70 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-3 flex flex-wrap gap-2"
              role="group"
              aria-label="更多前沿教学专栏筛选"
            >
              {extraTracks.map((track) => {
                const active = activeFilter === track.key;
                const count = filterCounts[track.key] ?? track.count ?? 0;
                return (
                  <button
                    key={track.key}
                    type="button"
                    data-testid={`deck-extra-track-${track.key}`}
                    aria-pressed={active}
                    onClick={() => handleSelectFilter(track.key)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                      active
                        ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                        : 'bg-white/95 text-slate-700 border-slate-200/90 hover:border-indigo-400 dark:bg-slate-900/95 dark:text-slate-300 dark:border-slate-800 dark:hover:border-indigo-500'
                    }`}
                  >
                    <span>{track.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
        )}

        {/* 接口异常提示（不阻塞自建卡与离线专栏统考使用） */}
        {fetchError && viewMode !== 'exam' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/80 dark:bg-amber-950/40 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
            <span>{fetchError}</span>
            <button
              type="button"
              onClick={() => void loadDeckCards()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold bg-amber-600/15 hover:bg-amber-600/25 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              重试拉取
            </button>
          </div>
        )}

        {/* 主内容区：专栏认证统考 / 加载态 / 极速四选一闯关 / 沉浸 3D 训练台 / 列表总览 */}
        {viewMode === 'exam' ? (
          <CurriculumExamArena
            cards={allCards}
            initialTrackId={examTrackParam}
            onTrackChange={handleExamTrackChange}
            onBackToStudy={handleEnterStudyMode}
            onCertsChange={setEarnedCertCount}
          />
        ) : loading && allCards.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-4">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-40 w-full" />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          </div>
        ) : viewMode === 'quiz' ? (
          /* 极速四选一闯关测验模式（Active Quiz Arena） */
          quizQuestions.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 p-8 sm:p-12 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center mx-auto">
                <Target className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                当前卡库卡片不足以生成四选一测验
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                至少需要 2 张具备不同核心结论的闪卡才能开启闯关测验。你可以重试拉取站内卡库，或新建个人闪卡。
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => void loadDeckCards()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-slate-900 text-white dark:bg-primary-500 dark:text-slate-950 hover:opacity-90 transition-opacity"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  重试拉取卡库
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('study')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
                >
                  返回 3D 记忆卡
                </button>
              </div>
            </div>
          ) : quizFinished ? (
            /* 本轮极客认知测验战报卡 */
            <section
              data-testid="quiz-report-card"
              className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 p-6 sm:p-8 shadow-sm space-y-6"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-5 border-b border-slate-100 dark:border-slate-800">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60">
                      <Award className="w-3.5 h-3.5" />
                      本轮极客认知测验战报卡
                    </span>
                    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${quizSummary.tier.cls}`}>
                      {quizSummary.tier.label}
                    </span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    🏆 闯关完成：{quizSummary.correctCount} / {quizSummary.total} 题命中
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {quizSummary.tier.quote}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    data-testid="quiz-share-poster-btn"
                    onClick={handleOpenQuizPoster}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white dark:bg-primary-500 dark:hover:bg-primary-400 dark:text-slate-950 shadow-sm transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    生成测验成就海报
                  </button>
                  <button
                    type="button"
                    onClick={() => startQuizRound(filteredCards.length >= 2 ? filteredCards : allCards, quizPoolLabel)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-amber-500 hover:bg-amber-600 text-white transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    再来一轮
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('study')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    返回 3D 记忆卡
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">正确率</div>
                  <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    <RollingNumber value={quizSummary.accuracyPct} suffix="%" />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    {quizSummary.correctCount} 对 / {quizSummary.wrongItems.length} 错
                  </div>
                </SpotlightCard>
                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">最高连击</div>
                  <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                    🔥 <RollingNumber value={quizMaxStreak} />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    连续答对峰值
                  </div>
                </SpotlightCard>
                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">闯关用时</div>
                  <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400">
                    {formatElapsedDuration(quizSummary.elapsedSec)}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    平均 {quizSummary.total > 0 ? Math.max(1, Math.round(quizSummary.elapsedSec / quizSummary.total)) : 0} 秒/题
                  </div>
                </SpotlightCard>
                <SpotlightCard className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4">
                  <div className="text-xs text-slate-500 dark:text-slate-400">弱项待巩固</div>
                  <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
                    <RollingNumber value={quizSummary.wrongItems.length} />
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    已自动入 SM-2 重来队列
                  </div>
                </SpotlightCard>
              </div>

              {quizSummary.wrongItems.length > 0 ? (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Flame className="w-4 h-4 text-rose-500" />
                    薄弱概念复盘与原文直达（已标记 SM-2 Again）
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {quizSummary.wrongItems.map((attempt) => (
                      <article
                        key={attempt.question.card.id}
                        className="rounded-xl border border-rose-200/80 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 p-4 space-y-2.5 flex flex-col justify-between"
                      >
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-700 dark:bg-rose-900/50 dark:text-rose-300">
                              {attempt.question.card.deck_track_label || SOURCE_LABELS[attempt.question.card.source_type]}
                            </span>
                            <span className="text-[11px] font-mono text-rose-600 dark:text-rose-400">
                              重来 &lt;10m
                            </span>
                          </div>
                          <p className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                            {attempt.question.prompt}
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">正解：</span>
                            {attempt.question.correctText}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-rose-200/60 dark:border-rose-900/40">
                          {attempt.question.card.source_url && (
                            <Link
                              to={attempt.question.card.source_url}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                            >
                              <BookOpen className="w-3 h-3" />
                              直达原文精读
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() => handleAskPoro(attempt.question.card)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-violet-50 dark:bg-violet-950/50 border border-violet-200 dark:border-violet-800/60 text-violet-700 dark:text-violet-300 hover:bg-violet-100 transition-colors"
                          >
                            <Bot className="w-3 h-3" />
                            让小魄罗剖析
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/25 p-5 text-center space-y-1">
                  <div className="text-sm font-bold text-emerald-800 dark:text-emerald-300">
                    全题 100% 精准命中！零薄弱概念 🎉
                  </div>
                  <p className="text-xs text-emerald-700/80 dark:text-emerald-400/80">
                    本轮全部卡片已自动按 SM-2「掌握 (Good)」拉长复习间隔，生成海报分享你的战绩吧。
                  </p>
                </div>
              )}
            </section>
          ) : (
            /* 闯关答题主舞台 */
            currentQuiz && (
              <section className="space-y-4" data-testid="quiz-arena-stage">
                {/* 顶部进度与实时连击 HUD */}
                <div className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-semibold bg-amber-50 text-amber-700 border border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60">
                        <Target className="w-3.5 h-3.5" />
                        极速四选一 · {quizPoolLabel}
                      </span>
                      <span className="font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                        第 {quizIndex + 1} / {quizQuestions.length} 题
                      </span>
                      <span className="hidden sm:inline text-[11px] font-mono text-slate-400 dark:text-slate-500">
                        · 题池 {allCards.length} 张
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:gap-3 font-mono tabular-nums">
                      <div
                        data-testid="quiz-size-selector"
                        role="group"
                        aria-label="随机抽考题量选择"
                        className="inline-flex items-center gap-0.5 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100/80 dark:bg-slate-950/70 font-sans"
                      >
                        {QUIZ_SIZE_OPTIONS.map((sz) => {
                          const active = quizRoundSize === sz;
                          return (
                            <button
                              key={sz}
                              type="button"
                              data-testid={`quiz-size-${sz}`}
                              aria-pressed={active}
                              onClick={() => handleSelectQuizRoundSize(sz)}
                              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition-colors ${
                                active
                                  ? 'bg-amber-500 text-white shadow-sm'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {sz} 题
                            </button>
                          );
                        })}
                      </div>
                      <span
                        data-testid="quiz-streak-badge"
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-bold border transition-colors ${
                          quizStreak >= 2
                            ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
                            : 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                        }`}
                      >
                        <Flame className="w-3.5 h-3.5" />
                        连击 {quizStreak}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        最高 {quizMaxStreak}
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300">
                        <Clock className="w-3.5 h-3.5" />
                        {formatElapsedDuration(quizElapsedSec)}
                      </span>
                      <button
                        type="button"
                        onClick={() => startQuizRound(filteredCards.length >= 2 ? filteredCards : allCards, quizPoolLabel)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-primary-400 font-sans transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        换卷重开
                      </button>
                    </div>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-300"
                      style={{
                        width: `${Math.round(
                          ((quizIndex + (quizSelectedIndex !== null ? 1 : 0)) / quizQuestions.length) * 100,
                        )}%`,
                      }}
                    />
                  </div>
                </div>

                {/* 题目卡 + 四选一选项 */}
                <div className="rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-sm space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-50 text-primary-700 border border-primary-200/70 dark:bg-primary-950/50 dark:text-primary-300 dark:border-primary-800/60">
                        {currentQuiz.card.deck_track_label || SOURCE_LABELS[currentQuiz.card.source_type]}
                      </span>
                      {currentQuiz.card.difficulty && (
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                            DIFFICULTY_META[currentQuiz.card.difficulty].cls
                          }`}
                        >
                          {DIFFICULTY_META[currentQuiz.card.difficulty].label}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                      按数字键 1 / 2 / 3 / 4 秒选
                    </span>
                  </div>

                  <div className="text-lg sm:text-xl font-bold text-slate-900 dark:text-white leading-snug break-words">
                    <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                      {currentQuiz.prompt}
                    </MarkdownContent>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3" role="radiogroup" aria-label="测验选项">
                    {currentQuiz.options.map((opt, idx) => {
                      const answered = quizSelectedIndex !== null;
                      const isSelected = quizSelectedIndex === idx;
                      const isRightOption = opt.isCorrect;

                      let optionCls =
                        'border-slate-200/90 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 hover:border-primary-400 dark:hover:border-primary-500 hover:bg-primary-50/40 dark:hover:bg-primary-950/20 text-slate-800 dark:text-slate-100';
                      let badgeCls =
                        'bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200';

                      if (answered) {
                        if (isRightOption) {
                          optionCls =
                            'border-emerald-500 bg-emerald-50/90 dark:bg-emerald-950/40 text-emerald-950 dark:text-emerald-100 ring-1 ring-emerald-500/30';
                          badgeCls = 'bg-emerald-600 text-white border border-emerald-600';
                        } else if (isSelected && !isRightOption) {
                          optionCls =
                            'border-rose-500 bg-rose-50/90 dark:bg-rose-950/40 text-rose-950 dark:text-rose-100 ring-1 ring-rose-500/30';
                          badgeCls = 'bg-rose-600 text-white border border-rose-600';
                        } else {
                          optionCls =
                            'border-slate-200/70 dark:border-slate-800/70 bg-slate-50/40 dark:bg-slate-950/20 text-slate-400 dark:text-slate-500 opacity-70';
                        }
                      }

                      return (
                        <button
                          key={`${currentQuiz.card.id}-${opt.label}`}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          disabled={answered}
                          data-testid={`quiz-option-${idx}`}
                          data-correct={opt.isCorrect ? 'true' : 'false'}
                          onClick={() => handleAnswerQuiz(idx)}
                          className={`group flex items-start gap-3 p-4 rounded-xl border text-left transition-all ${optionCls} ${
                            answered ? 'cursor-default' : 'cursor-pointer'
                          }`}
                        >
                          <span
                            className={`shrink-0 w-7 h-7 rounded-lg font-mono text-xs font-bold inline-flex items-center justify-center transition-colors ${badgeCls}`}
                          >
                            {opt.label}
                          </span>
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="text-xs sm:text-sm leading-relaxed break-words">
                              {opt.text}
                            </p>
                          </div>
                          <div className="shrink-0 flex items-center gap-1 pt-0.5">
                            {answered && isRightOption && (
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                            )}
                            {answered && isSelected && !isRightOption && (
                              <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                            )}
                            {!answered && (
                              <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-mono text-slate-400">
                                {idx + 1}
                              </kbd>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* 即时反馈与详细正解辨析 */}
                  {quizSelectedIndex !== null && (
                    <div
                      data-testid="quiz-feedback-panel"
                      className={`rounded-xl border p-4 sm:p-5 space-y-3 ${
                        quizSelectedIndex === currentQuiz.correctIndex
                          ? 'border-emerald-200/90 dark:border-emerald-900/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                          : 'border-rose-200/90 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-sm font-bold">
                          {quizSelectedIndex === currentQuiz.correctIndex ? (
                            <>
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                              <span className="text-emerald-800 dark:text-emerald-300">
                                回答正确！SM-2 已自动按「掌握 (Good)」更新熟练度
                              </span>
                            </>
                          ) : (
                            <>
                              <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                              <span className="text-rose-800 dark:text-rose-300">
                                回答有误 · 正确答案 {currentQuiz.options[currentQuiz.correctIndex]?.label}，已推入 SM-2 今日重来队列
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg bg-white/85 dark:bg-slate-900/75 border border-slate-200/70 dark:border-slate-800 p-3.5 text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed overflow-x-auto">
                        <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                          {currentQuiz.explanation}
                        </MarkdownContent>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {currentQuiz.card.source_url && (
                            <Link
                              to={currentQuiz.card.source_url}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                            >
                              <BookOpen className="w-3.5 h-3.5" />
                              回到原文深读
                            </Link>
                          )}
                          <button
                            type="button"
                            onClick={() => handleAskPoro(currentQuiz.card)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-violet-200 dark:border-violet-800/70 bg-violet-50/90 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 hover:bg-violet-100 transition-colors"
                          >
                            <Bot className="w-3.5 h-3.5" />
                            让小魄罗举例追问
                          </button>
                        </div>

                        <button
                          type="button"
                          data-testid="quiz-next-btn"
                          onClick={handleNextQuizQuestion}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold bg-slate-900 hover:bg-slate-800 text-white dark:bg-primary-500 dark:hover:bg-primary-400 dark:text-slate-950 transition-colors shrink-0"
                        >
                          {quizIndex + 1 >= quizQuestions.length ? '查看本轮战报' : '下一题'}
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            )
          )
        ) : filteredCards.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 p-8 sm:p-12 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white">
              {activeFilter === 'due'
                ? '今日主动回忆队列已全部清空！'
                : activeFilter === 'custom'
                  ? '还没有自建闪卡'
                  : '当前筛选条件下暂无匹配闪卡'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              {activeFilter === 'due'
                ? `本轮已完成 ${sessionReviewedCount} 次回忆强化，SM-2 算法已按遗忘曲线为你安排好下次复习时间。`
                : '你可以切换到「全部卡组」继续强化训练，或亲手创建一张属于自己的知识闪卡。'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              {activeFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => handleSelectFilter('all')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-slate-900 text-white dark:bg-primary-500 dark:text-slate-950 hover:opacity-90 transition-opacity"
                >
                  <Layers className="w-3.5 h-3.5" />
                  浏览全部卡组 ({allCards.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setCreatorOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-primary-400 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                新建自建闪卡
              </button>
            </div>
          </div>
        ) : viewMode === 'browse' ? (
          /* 列表总览模式 */
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredCards.map((card, idx) => {
              const diff = DIFFICULTY_META[card.difficulty || 'intermediate'];
              return (
                <article
                  key={card.id}
                  className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 p-5 flex flex-col justify-between gap-4 hover:border-primary-400/80 dark:hover:border-primary-600/80 transition-colors"
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-primary-50 text-primary-700 dark:bg-primary-950/50 dark:text-primary-300">
                          {card.deck_track_label || SOURCE_LABELS[card.source_type]}
                        </span>
                        <span className={`px-2 py-0.5 rounded-md text-[11px] font-medium border ${diff.cls}`}>
                          {diff.label}
                        </span>
                      </div>
                      {renderCardStatusPill(card)}
                    </div>
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                      {card.question}
                    </h3>
                    {card.key_insight && (
                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                        💡 {card.key_insight}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
                    <div className="flex flex-wrap gap-1.5 min-w-0">
                      {(card.tags || []).slice(0, 3).map((tag) => (
                        <span
                          key={tag}
                          className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 truncate max-w-[120px]"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {card.source_type === 'custom' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteCustom(card.id)}
                          aria-label="删除自建闪卡"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentIndex(idx);
                          setIsFlipped(false);
                          setViewMode('study');
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 text-white dark:bg-primary-500 dark:text-slate-950 hover:opacity-90 transition-opacity"
                      >
                        开始回忆
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
        ) : (
          /* 沉浸式 GPU 3D 翻转训练舞台 */
          currentCard && (
            <section className="space-y-4">
              {/* 顶部进度条与切卡控件 */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                    卡片 {safeIndex + 1} / {filteredCards.length}
                  </span>
                  <span>·</span>
                  <span>本轮已回忆 {sessionReviewedCount} 张</span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handlePrev}
                    disabled={filteredCards.length <= 1}
                    aria-label="上一张闪卡"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-primary-400 transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    上一张
                  </button>
                  <button
                    type="button"
                    onClick={handleNext}
                    disabled={filteredCards.length <= 1}
                    aria-label="下一张闪卡"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 disabled:opacity-40 hover:border-primary-400 transition-colors"
                  >
                    下一张
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* 纯 GPU 3D 弹簧翻转卡片容器（CSS Grid 重叠自适应内容高度，零裁切） */}
              <div
                className="w-full"
                style={{ perspective: prefersReducedMotion ? undefined : '1200px' }}
              >
                <m.div
                  data-testid="flashcard-3d-stage"
                  data-flipped={isFlipped ? 'true' : 'false'}
                  initial={false}
                  animate={
                    prefersReducedMotion
                      ? undefined
                      : { rotateY: isFlipped ? 180 : 0 }
                  }
                  transition={prefersReducedMotion || isMotionOff ? { duration: 0 } : SPRING_CARD}
                  style={
                    prefersReducedMotion
                      ? undefined
                      : {
                          transformStyle: 'preserve-3d',
                        }
                  }
                  className="grid w-full"
                >
                  {/* 正面（问题面） */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-label="点击翻面查看答案"
                    onClick={() => setIsFlipped((prev) => !prev)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.code === 'Space') {
                        e.preventDefault();
                        setIsFlipped((prev) => !prev);
                      }
                    }}
                    style={
                      prefersReducedMotion
                        ? { display: isFlipped ? 'none' : 'flex' }
                        : {
                            backfaceVisibility: 'hidden',
                            WebkitBackfaceVisibility: 'hidden',
                          }
                    }
                    className={`col-start-1 row-start-1 min-h-[360px] sm:min-h-[420px] rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm flex flex-col justify-between cursor-pointer select-none focus:outline-none focus:ring-2 focus:ring-primary-500/50 ${
                      !prefersReducedMotion && isFlipped ? 'pointer-events-none' : ''
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-primary-50 text-primary-700 border border-primary-200/70 dark:bg-primary-950/50 dark:text-primary-300 dark:border-primary-800/60">
                          {currentCard.deck_track_label || SOURCE_LABELS[currentCard.source_type]}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {SOURCE_LABELS[currentCard.source_type]}
                        </span>
                        {currentCard.difficulty && (
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                              DIFFICULTY_META[currentCard.difficulty].cls
                            }`}
                          >
                            {DIFFICULTY_META[currentCard.difficulty].label}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        {renderCardStatusPill(currentCard)}
                        {currentCard.source_type === 'custom' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteCustom(currentCard.id);
                            }}
                            aria-label="删除自建闪卡"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="my-auto py-8 sm:py-10">
                      <div className="text-[11px] uppercase tracking-widest font-mono text-slate-400 dark:text-slate-500 mb-3">
                        ACTIVE RECALL · 先在脑中完整复述再翻面
                      </div>
                      <div className="text-lg sm:text-2xl font-bold text-slate-900 dark:text-white leading-snug break-words">
                        <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                          {currentCard.question}
                        </MarkdownContent>
                      </div>
                      {currentCard.source_title && (
                        <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
                          来源：{currentCard.source_title}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-slate-100 dark:border-slate-800/80">
                      <div className="flex flex-wrap gap-1.5">
                        {(currentCard.tags || []).slice(0, 4).map((tag) => (
                          <span
                            key={tag}
                            className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-600 dark:text-primary-400">
                        点击卡片或按 <kbd className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 font-mono text-[10px]">Space</kbd> 揭晓答案
                      </span>
                    </div>
                  </div>

                  {/* 背面（答案 + 核心直觉 + 原文深读 + 小魄罗费曼追问） */}
                  <div
                    style={
                      prefersReducedMotion
                        ? { display: isFlipped ? 'flex' : 'none' }
                        : {
                            backfaceVisibility: 'hidden',
                            WebkitBackfaceVisibility: 'hidden',
                            transform: 'rotateY(180deg)',
                          }
                    }
                    className={`col-start-1 row-start-1 min-h-[360px] sm:min-h-[420px] rounded-2xl border border-primary-300/80 dark:border-primary-800/80 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-md flex flex-col justify-between gap-5 ${
                      !prefersReducedMotion && !isFlipped ? 'pointer-events-none' : ''
                    }`}
                  >
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800/80">
                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary-600 dark:text-primary-400">
                          <Sparkles className="w-3.5 h-3.5" />
                          解析与知识内核
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsFlipped(false)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 border border-slate-200 dark:border-slate-800 transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                          翻回问题
                        </button>
                      </div>

                      {/* Markdown + KaTeX 答案渲染 */}
                      <div className="text-sm sm:text-[15px] text-slate-800 dark:text-slate-200 leading-relaxed overflow-x-auto">
                        <MarkdownContent compact enableMermaid={false} allowHtml={false}>
                          {currentCard.answer}
                        </MarkdownContent>
                      </div>

                      {/* 核心直觉高亮条 */}
                      {currentCard.key_insight && (
                        <div className="rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/35 px-4 py-3 text-xs sm:text-sm text-amber-950 dark:text-amber-200">
                          <span className="font-semibold">💡 核心直觉：</span>
                          {currentCard.key_insight}
                        </div>
                      )}
                    </div>

                    {/* 背面联动动作：原文深读 + 小魄罗费曼追问 */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800/80">
                      <div className="flex flex-wrap items-center gap-2">
                        {currentCard.source_url && (
                          <Link
                            to={currentCard.source_url}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                            📖 回到原文深读
                          </Link>
                        )}
                        <button
                          type="button"
                          onClick={() => handleAskPoro(currentCard)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-violet-200 dark:border-violet-800/70 bg-violet-50/80 dark:bg-violet-950/40 text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-950/70 transition-colors"
                        >
                          <Bot className="w-3.5 h-3.5" />
                          🤖 让小魄罗举例追问我
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {(currentCard.tags || []).slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className="text-[11px] px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                          >
                            #{tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                </m.div>
              </div>

              {/* 4 档 SM-2 主动回忆打分栏 */}
              <div className="rounded-2xl border border-slate-200/85 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 p-4 sm:p-5 space-y-3">
                {!isFlipped ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      尝试在脑中完整推演后再翻面，主动提取带来的神经巩固效率是被动重读的 3 倍以上。
                    </p>
                    <button
                      type="button"
                      onClick={() => setIsFlipped(true)}
                      className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold bg-slate-900 hover:bg-slate-800 text-white dark:bg-primary-500 dark:hover:bg-primary-400 dark:text-slate-950 transition-colors shrink-0"
                    >
                      揭晓答案 (Space / Enter)
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-medium text-slate-700 dark:text-slate-300">
                        回忆准确度自评（SM-2 自动推算下次复习间隔）：
                      </span>
                      <span className="hidden sm:inline font-mono text-[11px]">
                        快捷键 1 / 2 / 3 / 4
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {RATING_CONFIG.map((opt) => (
                        <button
                          key={opt.rating}
                          type="button"
                          data-testid={`srs-rate-${opt.rating}`}
                          onClick={() => handleRate(opt.rating)}
                          className={`flex flex-col items-start gap-1 px-3.5 py-3 rounded-xl border transition-colors text-left ${opt.btnCls}`}
                        >
                          <div className="flex items-center justify-between w-full">
                            <span className="text-sm font-bold">{opt.label}</span>
                            <kbd
                              className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold ${opt.badgeCls}`}
                            >
                              {opt.keyHint}
                            </kbd>
                          </div>
                          <span className="text-[11px] font-mono opacity-85">
                            {nextIntervals[opt.rating] || opt.subFallback}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 底部键盘流速览提示 */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
                    <Keyboard className="w-3.5 h-3.5" />
                    键盘全流：
                  </span>
                  <span>
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono">Space</kbd> /{' '}
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono">Enter</kbd> 翻面
                  </span>
                  <span>
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono">1-4</kbd> 打分调度
                  </span>
                  <span>
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono">←</kbd>{' '}
                    <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 font-mono">→</kbd> 浏览切卡
                  </span>
                </div>
              </div>
            </section>
          )
        )}
      </div>

      {/* 新建个人自建闪卡弹窗 */}
      {creatorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="新建自建闪卡"
          onClick={() => setCreatorOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-primary-500" />
                新增个人主动回忆闪卡
              </h2>
              <button
                type="button"
                aria-label="关闭弹窗"
                onClick={() => setCreatorOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCustomCard} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  正面问题（支持行内 LaTeX 如 `$O(N^2)$`）*
                </label>
                <textarea
                  rows={2}
                  required
                  value={newQuestion}
                  onChange={(e) => setNewQuestion(e.target.value)}
                  placeholder="例如：为什么 FlashAttention-2 把循环外层改为遍历 Q 块而非 K/V 块？"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  背面答案（支持 Markdown 与 `$$公式$$`）*
                </label>
                <textarea
                  rows={4}
                  required
                  value={newAnswer}
                  onChange={(e) => setNewAnswer(e.target.value)}
                  placeholder="写下推导步骤、关键公式或对比结论..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  一句话核心直觉（可选）
                </label>
                <input
                  type="text"
                  value={newInsight}
                  onChange={(e) => setNewInsight(e.target.value)}
                  placeholder="一句话点透底层本质"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    标签（空格或逗号分隔）
                  </label>
                  <input
                    type="text"
                    value={newTagsText}
                    onChange={(e) => setNewTagsText(e.target.value)}
                    placeholder="强化学习, CUDA, 面试"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    难度档位
                  </label>
                  <select
                    value={newDifficulty}
                    onChange={(e) => setNewDifficulty(e.target.value as CardDifficulty)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
                  >
                    <option value="beginner">入门</option>
                    <option value="intermediate">进阶</option>
                    <option value="advanced">硬核</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreatorOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  取消
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-semibold bg-primary-600 hover:bg-primary-700 text-white transition-colors"
                >
                  保存到本地卡库
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default KnowledgeDeck;
