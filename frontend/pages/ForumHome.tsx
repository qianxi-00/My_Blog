/**
 * ForumHome — 极客技术社区 2.0 主页
 * Hacker News × GitHub Discussions × Linear 风格：
 * - 顶部实时社区脉搏指标卡（讨论总数、已采纳议题、投票思辨、活跃领域）
 * - 5 维排序切换（热门思辨 / 最新 / 最近活跃 / 待解答 / 已采纳）
 * - 帖型彩色徽章筛选（架构思辨 / 论文复现 / 性能调优 / 开源Show）
 * - 原文双向关联直达胶囊与按关联原文筛选横幅
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  Award,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Code2,
  Eye,
  Flame,
  HelpCircle,
  Layers,
  Link2,
  Lock,
  MessageCircle,
  MessageSquarePlus,
  Pin,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  ThumbsUp,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import api, { PaginatedResponse } from '../api/config';
import { ForumCategory, getForumCategories, toggleThreadLike } from '../api/forum';
import Avatar from '../components/Avatar';
import { ListSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import { errorText } from '../utils/errors';
import * as m from 'motion/react-m';
import { RollingNumber, SpotlightCard, SPRING_TABS, useMotion } from '../components/motion';

type ForumV2Sort = 'hot' | 'latest' | 'active' | 'unanswered' | 'solved';
type ThreadKind = '架构思辨' | '论文复现' | '性能调优' | '开源Show';

interface ForumThreadV2 {
  id: number;
  category_id: number;
  category_name?: string | null;
  category_slug?: string | null;
  title: string;
  reply_count: number;
  view_count: number;
  like_count: number;
  viewer_liked?: boolean;
  is_pinned?: boolean;
  is_locked?: boolean;
  is_featured?: boolean;
  is_solved?: boolean;
  is_hidden?: boolean;
  accepted_post_id?: number | null;
  ref_type?: 'article' | 'hotspot' | null;
  ref_id?: number | null;
  ref_title?: string | null;
  thread_kind?: string | null;
  has_poll?: boolean;
  poll_total_votes?: number;
  hot_score?: number | null;
  last_post_at?: string | null;
  user_id?: number | null;
  username?: string | null;
  author_nickname: string;
  author_display_name?: string | null;
  author_avatar?: string | null;
  author_role?: string | null;
  edited_at?: string | null;
  created_at: string;
}

interface ForumPulse {
  total_threads: number;
  solved_threads: number;
  unanswered_threads: number;
  poll_threads: number;
  active_categories: number;
  total_replies: number;
  kind_counts: Record<string, number>;
}

export interface ForumLeaderboardContributor {
  username: string;
  nickname: string;
  avatar?: string | null;
  role?: string | null;
  thread_count: number;
  reply_count: number;
  solved_count: number;
  likes_received: number;
  impact_score: number;
}

export interface ForumLeaderboardPollOption {
  index: number;
  label: string;
  votes: number;
  percent: number;
}

export interface ForumLeaderboardPollItem {
  thread_id: number;
  title: string;
  thread_url: string;
  thread_kind?: string | null;
  question: string;
  total_votes: number;
  reply_count: number;
  is_solved: boolean;
  leading_option?: string | null;
  leading_percent: number;
  runner_up_option?: string | null;
  runner_up_percent: number;
  options: ForumLeaderboardPollOption[];
}

export interface ForumLeaderboardSummary {
  total_threads: number;
  solved_threads: number;
  solve_rate: number;
  poll_threads: number;
  total_poll_votes: number;
  total_replies: number;
  active_contributors: number;
}

export interface ForumLeaderboard {
  contributors: ForumLeaderboardContributor[];
  hot_polls: ForumLeaderboardPollItem[];
  summary: ForumLeaderboardSummary;
}

const isValidLeaderboardPayload = (raw: unknown): raw is ForumLeaderboard => {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Partial<ForumLeaderboard>;
  return (
    Array.isArray(obj.contributors) &&
    Array.isArray(obj.hot_polls) &&
    Boolean(obj.summary) &&
    typeof obj.summary === 'object'
  );
};

const SORT_TABS: Array<{
  value: ForumV2Sort;
  label: string;
  icon: React.ReactNode;
}> = [
  { value: 'hot', label: '热门思辨', icon: <Flame className="h-3.5 w-3.5 text-orange-500" /> },
  { value: 'latest', label: '最新', icon: <Clock className="h-3.5 w-3.5 text-sky-500" /> },
  { value: 'active', label: '最近活跃', icon: <MessageCircle className="h-3.5 w-3.5 text-indigo-500" /> },
  { value: 'unanswered', label: '待解答', icon: <HelpCircle className="h-3.5 w-3.5 text-amber-500" /> },
  { value: 'solved', label: '已采纳', icon: <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" /> },
];

const THREAD_KIND_META: Record<
  ThreadKind,
  { badgeCls: string; activePillCls: string; dotCls: string }
> = {
  架构思辨: {
    badgeCls:
      'border-indigo-200/90 dark:border-indigo-800/70 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300',
    activePillCls:
      'border-indigo-400 dark:border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300',
    dotCls: 'bg-indigo-500',
  },
  论文复现: {
    badgeCls:
      'border-sky-200/90 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300',
    activePillCls:
      'border-sky-400 dark:border-sky-600 bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300',
    dotCls: 'bg-sky-500',
  },
  性能调优: {
    badgeCls:
      'border-amber-200/90 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300',
    activePillCls:
      'border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
    dotCls: 'bg-amber-500',
  },
  开源Show: {
    badgeCls:
      'border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300',
    activePillCls:
      'border-emerald-400 dark:border-emerald-600 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300',
    dotCls: 'bg-emerald-500',
  },
};

const THREAD_KINDS: ThreadKind[] = ['架构思辨', '论文复现', '性能调优', '开源Show'];

const normalizeSort = (raw: string | null): ForumV2Sort => {
  const val = (raw || 'hot').trim().toLowerCase();
  if (val === 'hottest' || val === 'hot') return 'hot';
  if (val === 'latest') return 'latest';
  if (val === 'latest_activity' || val === 'active') return 'active';
  if (val === 'unanswered') return 'unanswered';
  if (val === 'solved') return 'solved';
  return 'hot';
};

const formatRelativeTime = (iso?: string | null): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  if (diffSec < 86400 * 7) return `${Math.floor(diffSec / 86400)} 天前`;
  return d.toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
};

const FORUM_TRACKED_STORAGE_KEY = 'devlog_forum_tracked_threads_v1';
const FORUM_TRACKED_CHANGE_EVENT = 'devlog:forum-tracked-change';
const MAX_TRACKED_THREADS = 100;

interface TrackedForumThreadRecord extends ForumThreadV2 {
  tracked_at: string;
}

const readTrackedThreads = (): TrackedForumThreadRecord[] => {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FORUM_TRACKED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TrackedForumThreadRecord =>
        Boolean(item) && typeof item.id === 'number' && typeof item.title === 'string',
    );
  } catch {
    return [];
  }
};

const writeTrackedThreads = (items: TrackedForumThreadRecord[]): void => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FORUM_TRACKED_STORAGE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent(FORUM_TRACKED_CHANGE_EVENT, { detail: { count: items.length } }));
  } catch {
    // 忽略隐私模式或配额异常
  }
};

const renderRoleBadge = (role?: string | null) => {
  if (role !== 'super_admin' && role !== 'admin') return null;
  const isSuper = role === 'super_admin';
  return (
    <span
      data-badge="site-author"
      className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold border ${
        isSuper
          ? 'bg-amber-50/90 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border-amber-300/80 dark:border-amber-700/70'
          : 'bg-primary-50/90 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300 border-primary-200/80 dark:border-primary-800/70'
      }`}
    >
      <ShieldCheck className="h-2.5 w-2.5 shrink-0" />
      <span>站长 · Author</span>
    </span>
  );
};

const renderKindBadge = (kind?: string | null, onClick?: () => void) => {
  if (!kind) return null;
  const meta = THREAD_KIND_META[kind as ThreadKind];
  const cls =
    meta?.badgeCls ||
    'border-slate-200/80 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300';
  if (onClick) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClick();
        }}
        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-opacity hover:opacity-85 ${cls}`}
      >
        {meta && <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${meta.dotCls}`} />}
        {kind}
      </button>
    );
  }
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${cls}`}>
      {meta && <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${meta.dotCls}`} />}
      {kind}
    </span>
  );
};

const ForumHome: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';

  const [categories, setCategories] = useState<ForumCategory[]>([]);
  const [pulse, setPulse] = useState<ForumPulse | null>(null);
  const [leaderboard, setLeaderboard] = useState<ForumLeaderboard | null>(null);
  const [leaderboardExpanded, setLeaderboardExpanded] = useState(true);
  const [threads, setThreads] = useState<ForumThreadV2[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [likingIds, setLikingIds] = useState<Record<number, boolean>>({});
  const [trackedThreads, setTrackedThreads] = useState<TrackedForumThreadRecord[]>(() =>
    readTrackedThreads(),
  );

  // URL 参数解析
  const categoryIdParam = searchParams.get('category_id');
  const selectedCategoryId =
    categoryIdParam && Number.isFinite(Number(categoryIdParam))
      ? Number(categoryIdParam)
      : undefined;

  const sort: ForumV2Sort = normalizeSort(searchParams.get('sort'));
  const tagParam = (searchParams.get('tag') || '').trim();
  const featuredOnly = searchParams.get('featured') === '1';
  const trackedOnly = searchParams.get('tracked') === '1';
  const refTypeParam =
    searchParams.get('ref_type') === 'article' || searchParams.get('ref_type') === 'hotspot'
      ? (searchParams.get('ref_type') as 'article' | 'hotspot')
      : undefined;
  const refIdRaw = Number(searchParams.get('ref_id') || '');
  const refIdParam = refTypeParam && Number.isFinite(refIdRaw) && refIdRaw > 0 ? refIdRaw : undefined;

  const searchQueryParam = (searchParams.get('search') || searchParams.get('q') || '').trim();
  const pageParam = Math.max(1, Number(searchParams.get('page') || '1') || 1);

  const [qInput, setQInput] = useState(searchQueryParam);

  useEffect(() => {
    const prev = document.title;
    document.title = '极客技术社区 · DevLog';
    return () => {
      document.title = prev;
    };
  }, []);

  useEffect(() => {
    setQInput(searchQueryParam);
  }, [searchQueryParam]);

  useEffect(() => {
    const syncTracked = () => setTrackedThreads(readTrackedThreads());
    window.addEventListener('storage', syncTracked);
    window.addEventListener(FORUM_TRACKED_CHANGE_EVENT, syncTracked);
    return () => {
      window.removeEventListener('storage', syncTracked);
      window.removeEventListener(FORUM_TRACKED_CHANGE_EVENT, syncTracked);
    };
  }, []);

  // 加载版块列表与社区脉搏指标
  useEffect(() => {
    let alive = true;
    getForumCategories()
      .then((cats) => {
        if (alive) setCategories(cats);
      })
      .catch(() => {});

    api
      .get<ForumPulse>('/forum/pulse')
      .then((res) => {
        if (alive) setPulse(res.data);
      })
      .catch(() => {});

    api
      .get<ForumLeaderboard>('/forum/leaderboard')
      .then((res) => {
        if (alive) {
          setLeaderboard(isValidLeaderboardPayload(res.data) ? res.data : null);
        }
      })
      .catch(() => {
        if (alive) setLeaderboard(null);
      });

    return () => {
      alive = false;
    };
  }, []);

  // 加载主题列表
  useEffect(() => {
    let alive = true;
    setLoading(true);

    api
      .get<PaginatedResponse<ForumThreadV2>>('/forum/threads', {
        params: {
          page: pageParam,
          page_size: 15,
          category_id: selectedCategoryId,
          search: searchQueryParam || undefined,
          tag: tagParam || undefined,
          ref_type: refTypeParam,
          ref_id: refIdParam,
          sort,
          featured: featuredOnly ? true : undefined,
        },
      })
      .then((res) => {
        if (!alive) return;
        setThreads(res.data.data || []);
        setTotal(res.data.total || 0);
        setTotalPages(Math.max(1, res.data.total_pages || 1));
      })
      .catch((err) => {
        if (!alive) return;
        showToast(errorText(err, '获取社区讨论列表失败'), 'error');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [
    pageParam,
    selectedCategoryId,
    searchQueryParam,
    tagParam,
    refTypeParam,
    refIdParam,
    sort,
    featuredOnly,
    showToast,
  ]);

  const totalAllThreads = useMemo(
    () => pulse?.total_threads ?? categories.reduce((sum, c) => sum + (c.thread_count || 0), 0),
    [pulse, categories],
  );

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === selectedCategoryId) || null,
    [categories, selectedCategoryId],
  );

  const solveRate = useMemo(() => {
    const tCount = pulse?.total_threads ?? 0;
    if (tCount <= 0) return 0;
    return Math.round(((pulse?.solved_threads ?? 0) / tCount) * 100);
  }, [pulse]);

  const updateParams = useCallback(
    (mutator: (next: URLSearchParams) => void) => {
      const next = new URLSearchParams(searchParams);
      mutator(next);
      setSearchParams(next);
    },
    [searchParams, setSearchParams],
  );

  const setCategory = (id?: number) => {
    updateParams((next) => {
      if (!id) next.delete('category_id');
      else next.set('category_id', String(id));
      next.delete('page');
    });
  };

  const setSort = (nextSort: ForumV2Sort) => {
    updateParams((next) => {
      if (nextSort === 'hot') next.delete('sort');
      else next.set('sort', nextSort);
      next.delete('solved');
      next.delete('page');
    });
  };

  const setTag = (nextTag?: string) => {
    updateParams((next) => {
      if (!nextTag || nextTag === tagParam) next.delete('tag');
      else next.set('tag', nextTag);
      next.delete('page');
    });
  };

  const toggleFeatured = () => {
    updateParams((next) => {
      if (featuredOnly) next.delete('featured');
      else next.set('featured', '1');
      next.delete('page');
    });
  };

  const toggleTrackedOnly = () => {
    updateParams((next) => {
      if (trackedOnly) next.delete('tracked');
      else next.set('tracked', '1');
      next.delete('page');
    });
  };

  const trackedIdSet = useMemo(
    () => new Set(trackedThreads.map((item) => item.id)),
    [trackedThreads],
  );

  const handleTrackToggle = (e: React.MouseEvent, thread: ForumThreadV2) => {
    e.preventDefault();
    e.stopPropagation();
    const exists = trackedIdSet.has(thread.id);
    const next: TrackedForumThreadRecord[] = exists
      ? trackedThreads.filter((item) => item.id !== thread.id)
      : [
          { ...thread, tracked_at: new Date().toISOString() },
          ...trackedThreads.filter((item) => item.id !== thread.id),
        ].slice(0, MAX_TRACKED_THREADS);
    setTrackedThreads(next);
    writeTrackedThreads(next);
    showToast(exists ? '已取消追踪此议题' : '已加入「⭐ 我追踪的议题」', exists ? 'info' : 'success');
  };

  const displayedThreads = useMemo(() => {
    if (!trackedOnly) return threads;
    const liveMap = new Map<number, ForumThreadV2>();
    threads.forEach((t) => liveMap.set(t.id, t));

    const kw = searchQueryParam.toLowerCase();
    return trackedThreads
      .map((snap) => liveMap.get(snap.id) || snap)
      .filter((t) => {
        if (selectedCategoryId && t.category_id !== selectedCategoryId) return false;
        if (tagParam && t.thread_kind !== tagParam) return false;
        if (featuredOnly && !t.is_featured) return false;
        if (refTypeParam && refIdParam && (t.ref_type !== refTypeParam || t.ref_id !== refIdParam)) {
          return false;
        }
        if (kw) {
          const hay = `${t.title} ${t.ref_title || ''} ${t.category_name || ''}`.toLowerCase();
          if (!hay.includes(kw)) return false;
        }
        return true;
      });
  }, [
    trackedOnly,
    threads,
    trackedThreads,
    selectedCategoryId,
    tagParam,
    featuredOnly,
    refTypeParam,
    refIdParam,
    searchQueryParam,
  ]);

  const clearRefFilter = () => {
    updateParams((next) => {
      next.delete('ref_type');
      next.delete('ref_id');
      next.delete('page');
    });
  };

  const setPage = (target: number) => {
    updateParams((next) => {
      if (target <= 1) next.delete('page');
      else next.set('page', String(target));
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const onSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    updateParams((next) => {
      const trimmed = qInput.trim();
      next.delete('q');
      if (!trimmed) next.delete('search');
      else next.set('search', trimmed);
      next.delete('page');
    });
  };

  const handleLikeToggle = async (e: React.MouseEvent, thread: ForumThreadV2) => {
    e.preventDefault();
    e.stopPropagation();

    if (!isAuthenticated) {
      showToast('请先登录后即可点赞支持优质讨论', 'info');
      return;
    }
    if (likingIds[thread.id]) return;

    setLikingIds((prev) => ({ ...prev, [thread.id]: true }));
    try {
      const res = await toggleThreadLike(thread.id);
      setThreads((prev) =>
        prev.map((item) =>
          item.id === thread.id
            ? { ...item, viewer_liked: res.liked, like_count: res.like_count }
            : item,
        ),
      );
    } catch (err: any) {
      showToast(errorText(err, '点赞操作失败'), 'error');
    } finally {
      setLikingIds((prev) => ({ ...prev, [thread.id]: false }));
    }
  };

  const pageNumbers = useMemo(() => {
    const pages: number[] = [];
    const start = Math.max(1, pageParam - 2);
    const end = Math.min(totalPages, pageParam + 2);
    for (let i = start; i <= end; i += 1) pages.push(i);
    return pages;
  }, [pageParam, totalPages]);

  const newThreadUrl = useMemo(() => {
    const p = new URLSearchParams();
    if (selectedCategoryId) p.set('category_id', String(selectedCategoryId));
    if (tagParam && THREAD_KINDS.includes(tagParam as ThreadKind)) p.set('thread_kind', tagParam);
    if (refTypeParam && refIdParam) {
      p.set('ref_type', refTypeParam);
      p.set('ref_id', String(refIdParam));
    }
    const qs = p.toString();
    return qs ? `/forum/new?${qs}` : '/forum/new';
  }, [selectedCategoryId, tagParam, refTypeParam, refIdParam]);

  const hasActiveFilters = Boolean(
    searchQueryParam || tagParam || selectedCategoryId || featuredOnly || trackedOnly || refTypeParam,
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 overflow-x-hidden">
      {/* Header strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 mb-5 border-b border-slate-200/80 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              极客技术社区
            </h1>
            <span className="inline-flex items-center gap-1 rounded-md border border-primary-200/80 dark:border-primary-800/70 bg-primary-50/70 dark:bg-primary-950/50 px-2 py-0.5 text-[11px] font-mono text-primary-700 dark:text-primary-300">
              3.0 · Stance Polls
            </span>
          </div>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            {selectedCategory?.description ||
              '聚焦架构思辨、论文复现、性能调优与开源 Show——支持技术路线投票、原文双向溯源与小魄罗协同分析。'}
          </p>
        </div>

        <Link
          to={newThreadUrl}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors motion-reduce:transition-none shrink-0"
        >
          <MessageSquarePlus className="h-4 w-4" />
          发起技术讨论
        </Link>
      </div>

      {/* Real-time Community Pulse Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span>讨论总数</span>
            <MessageCircle className="h-3.5 w-3.5 text-primary-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              <RollingNumber value={totalAllThreads} />
            </span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
              <RollingNumber value={pulse?.total_replies ?? 0} /> 条回复
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span>已解决议题</span>
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              <RollingNumber value={pulse?.solved_threads ?? 0} />
            </span>
            <span className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {solveRate}% 采纳率
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span>立场投票思辨</span>
            <BarChart3 className="h-3.5 w-3.5 text-indigo-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              <RollingNumber value={pulse?.poll_threads ?? 0} />
            </span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
              场技术路线表态
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <span>活跃领域</span>
            <Layers className="h-3.5 w-3.5 text-amber-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-50">
              <RollingNumber value={pulse?.active_categories ?? categories.length} />
            </span>
            <span className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
              个技术版块
            </span>
          </div>
        </div>
      </div>

      {/* Reference Filter Banner (when filtering by linked article/hotspot) */}
      {refTypeParam && refIdParam && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-primary-200/80 dark:border-primary-800/70 bg-primary-50/70 dark:bg-primary-950/35 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0 text-primary-800 dark:text-primary-200">
            <Link2 className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              正在查看关联{refTypeParam === 'article' ? '原创文章' : ' AI 热点'} #{refIdParam} 的专题讨论
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to={refTypeParam === 'article' ? `/articles/${refIdParam}` : `/hotspots/${refIdParam}`}
              className="inline-flex items-center gap-1 font-medium text-primary-700 dark:text-primary-300 hover:underline"
            >
              回到原文
              <ArrowUpRight className="h-3 w-3" />
            </Link>
            <button
              type="button"
              onClick={clearRefFilter}
              className="inline-flex items-center gap-1 rounded-md border border-primary-300/80 dark:border-primary-700 bg-white/80 dark:bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-white"
            >
              <X className="h-3 w-3" />
              清除
            </button>
          </div>
        </div>
      )}

      {/* Mobile horizontal category strip */}
      <div className="lg:hidden mb-4 flex items-center gap-1.5 max-w-full overflow-x-auto pb-1.5 custom-scrollbar">
        <button
          type="button"
          onClick={() => setCategory(undefined)}
          className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none ${
            !selectedCategoryId
              ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300'
              : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
          }`}
        >
          全部
          <span className="font-mono tabular-nums text-[11px] opacity-75">{totalAllThreads}</span>
        </button>
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setCategory(cat.id)}
            className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none ${
              selectedCategoryId === cat.id
                ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300'
                : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
            }`}
          >
            {cat.name}
            <span className="font-mono tabular-nums text-[11px] opacity-75">
              {cat.thread_count ?? 0}
            </span>
          </button>
        ))}
      </div>

      {/* Two-column workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Sidebar (Desktop categories/guidelines + Responsive Leaderboard Panel) */}
        <aside className="lg:col-span-3 space-y-4 lg:sticky lg:top-20 min-w-0">
          {/* Categories Card (Desktop only; mobile uses strip above) */}
          <div className="hidden lg:block rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
            <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              社区版块
            </div>
            <nav className="mt-1 space-y-0.5" aria-label="社区版块导航">
              <button
                type="button"
                onClick={() => setCategory(undefined)}
                className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors motion-reduce:transition-none ${
                  !selectedCategoryId
                    ? 'bg-primary-50/90 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-medium'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                }`}
              >
                <span className="flex items-center gap-2 truncate">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      !selectedCategoryId ? 'bg-primary-500' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  />
                  全部讨论
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
                  {totalAllThreads}
                </span>
              </button>

              {categories.map((cat) => {
                const active = selectedCategoryId === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategory(cat.id)}
                    title={cat.description || cat.name}
                    className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm transition-colors motion-reduce:transition-none ${
                      active
                        ? 'bg-primary-50/90 dark:bg-primary-950/50 text-primary-700 dark:text-primary-300 font-medium'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <span
                        aria-hidden="true"
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            cat.color || (active ? '#0ea5e9' : 'rgba(148, 163, 184, 0.7)'),
                        }}
                      />
                      <span className="truncate">{cat.name}</span>
                    </span>
                    <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                      {cat.thread_count ?? 0}
                    </span>
                  </button>
                );
              })}
            </nav>
          </div>

          {/* 🏆 Geek Debate Leaderboard & Stance Clash Collapsible Panel */}
          {leaderboard && (
            <div
              data-testid="forum-leaderboard-panel"
              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
            >
              <button
                type="button"
                data-testid="forum-leaderboard-toggle"
                aria-expanded={leaderboardExpanded}
                onClick={() => setLeaderboardExpanded((prev) => !prev)}
                className="w-full flex items-center justify-between gap-2 px-3.5 py-3 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors motion-reduce:transition-none"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Trophy className="h-4 w-4 text-amber-500 shrink-0" />
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    🏆 极客思辨榜 &amp; 焦点立场交锋
                  </span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 dark:text-slate-500 shrink-0">
                  <span>{leaderboardExpanded ? '收起' : '展开'}</span>
                  {leaderboardExpanded ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </span>
              </button>

              {leaderboardExpanded && (
                <div
                  data-testid="forum-leaderboard-body"
                  className="px-3.5 pb-3.5 pt-1 space-y-4 border-t border-slate-100 dark:border-slate-800/80"
                >
                  {/* Solve Rate & Poll Pulse Capsules */}
                  <div
                    data-testid="forum-leaderboard-summary"
                    className="grid grid-cols-2 gap-2 pt-2"
                  >
                    <div className="rounded-lg border border-emerald-200/70 dark:border-emerald-800/60 bg-emerald-50/60 dark:bg-emerald-950/30 px-2.5 py-2 min-w-0">
                      <div className="text-[10px] font-medium text-emerald-700/80 dark:text-emerald-300/80 truncate">
                        社区解决率
                      </div>
                      <div className="mt-0.5 flex items-baseline gap-1 font-mono tabular-nums">
                        <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                          {Number(leaderboard.summary.solve_rate || 0).toFixed(1)}%
                        </span>
                        <span className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80 truncate">
                          {leaderboard.summary.solved_threads}/{leaderboard.summary.total_threads}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-lg border border-indigo-200/70 dark:border-indigo-800/60 bg-indigo-50/60 dark:bg-indigo-950/30 px-2.5 py-2 min-w-0">
                      <div className="text-[10px] font-medium text-indigo-700/80 dark:text-indigo-300/80 truncate">
                        立场投票脉冲
                      </div>
                      <div className="mt-0.5 flex items-baseline gap-1 font-mono tabular-nums">
                        <span className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">
                          {leaderboard.summary.total_poll_votes}
                        </span>
                        <span className="text-[10px] text-indigo-600/80 dark:text-indigo-400/80 truncate">
                          票 · {leaderboard.summary.poll_threads} 场
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Top Contributors */}
                  <div data-testid="forum-leaderboard-contributors">
                    <div className="flex items-center justify-between mb-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        <Award className="h-3.5 w-3.5 text-amber-500" />
                        活跃思辨贡献者
                      </span>
                      <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                        {leaderboard.summary.active_contributors} 位研究者
                      </span>
                    </div>

                    {leaderboard.contributors.length > 0 ? (
                      <ul className="space-y-2">
                        {leaderboard.contributors.map((c, idx) => {
                          const rankCls =
                            idx === 0
                              ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300 border-amber-300/80 dark:border-amber-700/70'
                              : idx === 1
                                ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300/80 dark:border-slate-700'
                                : idx === 2
                                  ? 'bg-orange-100/80 dark:bg-orange-950/60 text-orange-700 dark:text-orange-300 border-orange-300/80 dark:border-orange-800/70'
                                  : 'bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 border-slate-200/80 dark:border-slate-800';
                          const profileUrl = `/user/${encodeURIComponent(c.username)}`;

                          return (
                            <li
                              key={c.username}
                              data-testid="forum-leaderboard-contributor-item"
                              className="rounded-lg border border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/50 px-2.5 py-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border text-[10px] font-mono font-semibold ${rankCls}`}
                                >
                                  {idx + 1}
                                </span>
                                <Link
                                  to={profileUrl}
                                  className="flex items-center gap-2 min-w-0 flex-1 group"
                                  title={`查看 ${c.nickname} 的研究者名片`}
                                >
                                  <Avatar
                                    name={c.nickname}
                                    avatarUrl={c.avatar || undefined}
                                    className="w-6 h-6 text-[10px] shrink-0"
                                  />
                                  <span className="text-xs font-medium text-slate-800 dark:text-slate-100 group-hover:text-primary-600 dark:group-hover:text-primary-400 truncate transition-colors motion-reduce:transition-none">
                                    {c.nickname}
                                  </span>
                                </Link>
                                <span
                                  className="shrink-0 rounded-md bg-primary-50 dark:bg-primary-950/50 px-1.5 py-0.5 text-[10px] font-mono font-semibold tabular-nums text-primary-700 dark:text-primary-300"
                                  title="思辨影响力分"
                                >
                                  {c.impact_score}
                                </span>
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-7 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                <span>{c.thread_count} 帖</span>
                                <span>{c.reply_count} 回复</span>
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  {c.solved_count} 采纳
                                </span>
                                <span>{c.likes_received} 赞</span>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    ) : (
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        暂无活跃贡献者记录
                      </p>
                    )}
                  </div>

                  {/* Hot Tech Stance Polls Top 5 */}
                  <div
                    data-testid="forum-leaderboard-polls"
                    className="pt-2 border-t border-slate-100 dark:border-slate-800/80"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                        <BarChart3 className="h-3.5 w-3.5 text-indigo-500" />
                        焦点立场交锋 Top {leaderboard.hot_polls.length || 5}
                      </span>
                    </div>

                    {leaderboard.hot_polls.length > 0 ? (
                      <div className="space-y-2.5">
                        {leaderboard.hot_polls.map((poll) => {
                          const rankedOpts = [...poll.options].sort(
                            (a, b) => b.votes - a.votes || a.index - b.index,
                          );
                          const optA = rankedOpts[0];
                          const optB = rankedOpts[1];
                          const pctA = optA ? Math.max(0, Math.min(100, optA.percent)) : 0;
                          const pctB = optB ? Math.max(0, Math.min(100 - pctA, optB.percent)) : 0;
                          const targetHref =
                            poll.thread_url || `/forum/threads/${poll.thread_id}`;

                          return (
                            <Link
                              key={poll.thread_id}
                              to={targetHref}
                              data-testid="forum-leaderboard-poll-item"
                              className="block rounded-lg border border-slate-100 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/50 p-2.5 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors motion-reduce:transition-none group"
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span className="text-xs font-medium leading-snug text-slate-800 dark:text-slate-100 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 line-clamp-2 break-words">
                                  {poll.title}
                                </span>
                                <span className="shrink-0 rounded bg-indigo-50 dark:bg-indigo-950/60 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                                  {poll.total_votes} 票
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {poll.question}
                              </p>

                              {/* Dual-stance clash progress bar */}
                              <div
                                className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800"
                                aria-label="立场投票占比条"
                              >
                                {poll.total_votes > 0 ? (
                                  <>
                                    <div
                                      className="h-full bg-indigo-500 transition-all"
                                      style={{ width: `${pctA}%` }}
                                    />
                                    <div
                                      className="h-full bg-amber-500 transition-all"
                                      style={{ width: `${pctB}%` }}
                                    />
                                  </>
                                ) : (
                                  <div className="h-full w-full bg-slate-200 dark:bg-slate-800" />
                                )}
                              </div>

                              <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                                {optA && (
                                  <span className="inline-flex items-center gap-1 min-w-0 truncate">
                                    <span
                                      aria-hidden="true"
                                      className="h-1.5 w-1.5 rounded-full bg-indigo-500 shrink-0"
                                    />
                                    <span className="truncate">{optA.label}</span>
                                    <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400 shrink-0">
                                      {optA.percent.toFixed(0)}%
                                    </span>
                                  </span>
                                )}
                                {optB && (
                                  <span className="inline-flex items-center gap-1 min-w-0 truncate">
                                    <span
                                      aria-hidden="true"
                                      className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0"
                                    />
                                    <span className="truncate">{optB.label}</span>
                                    <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400 shrink-0">
                                      {optB.percent.toFixed(0)}%
                                    </span>
                                  </span>
                                )}
                              </div>
                            </Link>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-400 dark:text-slate-500">
                        暂无立场投票交锋议题
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Community Guidelines Card (Desktop only) */}
          <div className="hidden lg:block rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              极客思辨公约
            </div>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              <li className="flex items-start gap-2">
                <Code2 className="h-3.5 w-3.5 text-primary-500 shrink-0 mt-0.5" />
                <span>附上最小复现代码、基准指标或论文引用，让争论落在事实与权衡上。</span>
              </li>
              <li className="flex items-start gap-2">
                <BarChart3 className="h-3.5 w-3.5 text-indigo-500 shrink-0 mt-0.5" />
                <span>发帖可附带 2~5 项技术路线立场投票，直观量化社区工程共识。</span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <span>问题解决后采纳最佳回答；Markdown 默认禁用原始 HTML。</span>
              </li>
            </ul>
          </div>
        </aside>

        {/* Right Main Stream */}
        <section className="lg:col-span-9 min-w-0 space-y-4">
          {/* Top Filter Bar */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              {/* 5-Dim Sort Tabs */}
              <div
                role="tablist"
                aria-label="排序与视图"
                className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-0.5 self-start overflow-x-auto max-w-full"
              >
                {SORT_TABS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="tab"
                    aria-selected={sort === opt.value}
                    onClick={() => setSort(opt.value)}
                    className={`shrink-0 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none ${
                      sort === opt.value
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.icon}
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>

              {/* Search input */}
              <form onSubmit={onSubmitSearch} className="relative w-full md:w-60 shrink-0">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={qInput}
                  onChange={(e) => setQInput(e.target.value)}
                  placeholder="搜索议题或关联原文..."
                  className="w-full rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 pl-8 pr-8 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:bg-white dark:focus:bg-slate-950 transition-colors motion-reduce:transition-none"
                />
                {(qInput || searchQueryParam) && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => {
                      setQInput('');
                      updateParams((next) => {
                        next.delete('q');
                        next.delete('search');
                        next.delete('page');
                      });
                    }}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </form>
            </div>

            {/* Thread Kind Pills + Featured Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 dark:border-slate-800/80">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTag(undefined)}
                  className={`relative inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                    !tagParam
                      ? 'border-slate-900 dark:border-slate-100 text-white dark:text-slate-900'
                      : 'border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {!tagParam && <m.span layoutId={allowSpringLayout ? 'forum-cat-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-full bg-slate-900 dark:bg-slate-100" />}
                  <span className="relative z-10">全部帖型</span>
                </button>
                {THREAD_KINDS.map((kind) => {
                  const active = tagParam === kind;
                  const meta = THREAD_KIND_META[kind];
                  const cnt = pulse?.kind_counts?.[kind];
                  return (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => setTag(kind)}
                      className={`relative inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                        active
                          ? meta.activePillCls
                          : 'border-slate-200/80 dark:border-slate-800 bg-transparent text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {active && <m.span layoutId={allowSpringLayout ? 'forum-cat-tab' : undefined} transition={isMotionOff ? { duration: 0 } : SPRING_TABS} aria-hidden="true" className="absolute inset-0 rounded-full ring-1 ring-current/25" />}
                      <span aria-hidden="true" className={`relative z-10 h-1.5 w-1.5 rounded-full ${meta.dotCls}`} />
                      <span className="relative z-10">{kind}</span>
                      {typeof cnt === 'number' && cnt > 0 && <span className="relative z-10 font-mono text-[10px] opacity-70">{cnt}</span>}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={toggleFeatured}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                    featuredOnly
                      ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200/80 dark:border-slate-800 bg-transparent text-slate-600 dark:text-slate-400 hover:border-amber-300 dark:hover:border-amber-700'
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  仅看精华
                </button>
                <button
                  type="button"
                  onClick={toggleTrackedOnly}
                  aria-pressed={trackedOnly}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                    trackedOnly
                      ? 'border-amber-400 dark:border-amber-600 bg-amber-50 dark:bg-amber-950/70 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200/80 dark:border-slate-800 bg-transparent text-slate-600 dark:text-slate-400 hover:border-amber-300 dark:hover:border-amber-700 hover:text-amber-700 dark:hover:text-amber-300'
                  }`}
                >
                  <Star className={`h-3 w-3 ${trackedOnly ? 'fill-amber-500 text-amber-500' : 'text-amber-500'}`} />
                  <span>⭐ 我追踪的议题</span>
                  {trackedThreads.length > 0 && (
                    <span className="font-mono text-[10px] tabular-nums opacity-80">
                      {trackedThreads.length}
                    </span>
                  )}
                </button>
              </div>

              <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
                共 {trackedOnly ? displayedThreads.length : total} 条
              </span>
            </div>
          </div>

          {/* Thread stream */}
          {loading && !trackedOnly ? (
            <ListSkeleton rows={5} />
          ) : displayedThreads.length > 0 ? (
            <div className="space-y-2.5">
              {displayedThreads.map((t) => {
                const authorName = t.author_display_name || t.author_nickname;
                const activityTime = formatRelativeTime(t.last_post_at || t.created_at);
                const isLiking = !!likingIds[t.id];
                const isTracked = trackedIdSet.has(t.id);
                const refLink =
                  t.ref_type && t.ref_id
                    ? t.ref_type === 'article'
                      ? `/articles/${t.ref_id}`
                      : `/hotspots/${t.ref_id}`
                    : null;

                return (
                  <SpotlightCard
                    as="article"
                    key={t.id}
                    className="cv-auto group min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 hover:border-slate-300 dark:hover:border-slate-700 transition-colors motion-reduce:transition-none card-lift"
                  >
                    {/* Top badges row */}
                    <div className="flex flex-wrap items-center gap-1.5 mb-2">
                      {t.is_pinned && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-primary-200/90 dark:border-primary-800/70 bg-primary-50 dark:bg-primary-950/60 px-2 py-0.5 text-[11px] font-medium text-primary-700 dark:text-primary-300">
                          <Pin className="h-3 w-3" />
                          置顶
                        </span>
                      )}
                      {t.thread_kind && renderKindBadge(t.thread_kind, () => setTag(t.thread_kind!))}
                      {t.has_poll && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-violet-200/90 dark:border-violet-800/70 bg-violet-50 dark:bg-violet-950/40 px-2 py-0.5 text-[11px] font-medium text-violet-700 dark:text-violet-300">
                          <BarChart3 className="h-3 w-3" />
                          投票{t.poll_total_votes ? ` · ${t.poll_total_votes}` : ''}
                        </span>
                      )}
                      {t.is_featured && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-200/90 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          <Flame className="h-3 w-3" />
                          精华
                        </span>
                      )}
                      {t.is_solved && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          已采纳
                        </span>
                      )}
                      {t.is_locked && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          <Lock className="h-3 w-3" />
                          已锁定
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => setCategory(t.category_id)}
                        className="inline-flex items-center rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-700 hover:text-primary-600 dark:hover:text-primary-400 transition-colors motion-reduce:transition-none"
                      >
                        {t.category_name || '未分类'}
                      </button>
                      <span className="ml-auto text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap">
                        活跃于 {activityTime}
                      </span>
                    </div>

                    {/* Title */}
                    <Link
                      to={`/forum/threads/${t.id}`}
                      className="block text-base sm:text-[17px] font-semibold leading-snug text-slate-900 dark:text-slate-100 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors motion-reduce:transition-none line-clamp-2 break-words"
                    >
                      {t.title}
                    </Link>

                    {/* Linked Article / Hotspot Direct Capsule */}
                    {refLink && (
                      <div className="mt-2.5">
                        <Link
                          to={refLink}
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1.5 max-w-full rounded-full border border-slate-200/90 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-950/70 px-2.5 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:border-primary-400 dark:hover:border-primary-600 hover:text-primary-700 dark:hover:text-primary-300 transition-colors motion-reduce:transition-none"
                        >
                          {t.ref_type === 'article' ? (
                            <BookOpen className="h-3 w-3 text-primary-500 shrink-0" />
                          ) : (
                            <Zap className="h-3 w-3 text-amber-500 shrink-0" />
                          )}
                          <span className="shrink-0 font-medium text-slate-400 dark:text-slate-500">
                            {t.ref_type === 'article' ? '关联文章' : '关联热点'}
                          </span>
                          <span className="truncate font-medium">
                            {t.ref_title || `#${t.ref_id}`}
                          </span>
                          <ArrowUpRight className="h-3 w-3 shrink-0 opacity-70" />
                        </Link>
                      </div>
                    )}

                    {/* Bottom meta + stats row */}
                    <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <Avatar
                          name={authorName}
                          avatarUrl={t.author_avatar || undefined}
                          className="w-6 h-6 text-[11px]"
                        />
                        {t.username ? (
                          <Link
                            to={`/user/${encodeURIComponent(t.username)}`}
                            className="text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 truncate transition-colors motion-reduce:transition-none"
                          >
                            {authorName}
                          </Link>
                        ) : (
                          <span className="text-xs font-medium text-slate-600 dark:text-slate-400 truncate">
                            {authorName}
                          </span>
                        )}
                        {renderRoleBadge(t.author_role)}
                      </div>

                      <div className="flex items-center gap-2 sm:gap-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => handleTrackToggle(e, t)}
                          aria-label={isTracked ? '取消追踪议题' : '追踪此议题'}
                          aria-pressed={isTracked}
                          title={isTracked ? '取消追踪' : '追踪此议题'}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs font-sans transition-colors motion-reduce:transition-none ${
                            isTracked
                              ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                              : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400 hover:border-amber-300 dark:hover:border-amber-700 hover:text-amber-600 dark:hover:text-amber-400'
                          }`}
                        >
                          <Star className={`h-3.5 w-3.5 ${isTracked ? 'fill-amber-500 text-amber-500' : ''}`} />
                          <span className="hidden sm:inline">{isTracked ? '已追踪' : '追踪'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={(e) => handleLikeToggle(e, t)}
                          disabled={isLiking}
                          aria-label={t.viewer_liked ? '取消点赞' : '点赞主题'}
                          aria-pressed={!!t.viewer_liked}
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors motion-reduce:transition-none ${
                            t.viewer_liked
                              ? 'border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-950/60 text-primary-600 dark:text-primary-400'
                              : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400 hover:border-primary-300 dark:hover:border-primary-700 hover:text-primary-600 dark:hover:text-primary-400'
                          }`}
                        >
                          <ThumbsUp className="h-3.5 w-3.5" />
                          <span><RollingNumber value={t.like_count ?? 0} /></span>
                        </button>

                        <Link
                          to={`/forum/threads/${t.id}`}
                          className="inline-flex items-center gap-1 px-1.5 py-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors motion-reduce:transition-none"
                          title="回复数"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span><RollingNumber value={t.reply_count} /></span>
                        </Link>

                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-1"
                          title="浏览量"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span><RollingNumber value={t.view_count} /></span>
                        </span>
                      </div>
                    </div>
                  </SpotlightCard>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-400">
                <MessageCircle className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
                {trackedOnly ? '暂未追踪任何讨论议题' : '当前筛选下暂无讨论'}
              </h2>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                {trackedOnly
                  ? '点击任意讨论帖的「⭐ 追踪」或详情页顶栏的「⭐ 追踪此议题」，即可随时回看进展。'
                  : hasActiveFilters
                    ? '试试切换筛选条件，或者直接发起一个新的技术议题。'
                    : '社区刚刚启程，欢迎发起第一个技术思辨话题。'}
              </p>
              <div className="mt-5 flex items-center justify-center gap-2.5">
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={() => setSearchParams(new URLSearchParams())}
                    className="inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors motion-reduce:transition-none"
                  >
                    重置筛选
                  </button>
                )}
                <Link
                  to={newThreadUrl}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 px-4 py-2 text-xs font-medium text-white transition-colors motion-reduce:transition-none"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  发起讨论
                </Link>
              </div>
            </div>
          )}

          {/* Pagination */}
          {!trackedOnly && totalPages > 1 && (
            <nav
              aria-label="分页导航"
              className="flex flex-wrap items-center justify-center gap-1.5 pt-4"
            >
              <button
                type="button"
                onClick={() => setPage(Math.max(1, pageParam - 1))}
                disabled={pageParam <= 1}
                aria-label="上一页"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 disabled:opacity-40 disabled:pointer-events-none transition-colors motion-reduce:transition-none"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              {pageNumbers[0] > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setPage(1)}
                    className="inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700"
                  >
                    1
                  </button>
                  {pageNumbers[0] > 2 && <span className="px-1 text-xs text-slate-400">…</span>}
                </>
              )}

              {pageNumbers.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPage(p)}
                  aria-current={pageParam === p ? 'page' : undefined}
                  className={`inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-lg border px-2.5 text-xs font-mono tabular-nums transition-colors motion-reduce:transition-none ${
                    pageParam === p
                      ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                      : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {p}
                </button>
              ))}

              {pageNumbers[pageNumbers.length - 1] < totalPages && (
                <>
                  {pageNumbers[pageNumbers.length - 1] < totalPages - 1 && (
                    <span className="px-1 text-xs text-slate-400">…</span>
                  )}
                  <button
                    type="button"
                    onClick={() => setPage(totalPages)}
                    className="inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700"
                  >
                    {totalPages}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setPage(Math.min(totalPages, pageParam + 1))}
                disabled={pageParam >= totalPages}
                aria-label="下一页"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 disabled:opacity-40 disabled:pointer-events-none transition-colors motion-reduce:transition-none"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </nav>
          )}
        </section>
      </div>
    </div>
  );
};

export default ForumHome;
