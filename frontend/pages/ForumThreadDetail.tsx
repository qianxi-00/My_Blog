/**
 * ForumThreadDetail — 技术社区讨论详情页
 * 支持：点赞、引用回复、采纳最佳回答、作者/管理员行内编辑与删除、管理员快捷治理条、举报弹窗、混合身份回复框
 */
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUpRight,
  Award,
  BarChart3,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Flag,
  Flame,
  Image as ImageIcon,
  Link2,
  Loader2,
  Lock,
  LogIn,
  MessageCircle,
  MessageSquarePlus,
  Pencil,
  Pin,
  Quote,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  Star,
  ThumbsUp,
  Trash2,
  Unlock,
  X,
  Zap,
} from 'lucide-react';
import api from '../api/config';
import { invalidateCache } from '../utils/swrCache';
import Avatar from '../components/Avatar';
import { useConfirm } from '../components/ConfirmDialog';
import ForumMarkdownEditor from '../components/ForumMarkdownEditor';
import ReactionBar from '../components/ReactionBar';
import { DetailSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import {
  acceptBestAnswer,
  adminHideForumPost,
  adminHideForumThread,
  adminUpdateForumThread,
  deleteForumPost,
  deleteForumThread,
  ForumCategory,
  ForumPost,
  ForumThreadDetail,
  getForumCategories,
  getForumThreadPosts,
  replyForumThread,
  reportPost,
  reportThread,
  togglePostLike,
  toggleThreadLike,
  updateForumPost,
  updateForumThread,
} from '../api/forum';
import { errorText } from '../utils/errors';
import { copyToClipboard } from '../utils/helpers';

const LazyMarkdownContent = React.lazy(() => import('../components/MarkdownContent'));

const REPORT_REASONS = [
  '垃圾广告或推广',
  '不友善或人身攻击',
  '内容与技术社区无关',
  '涉嫌侵权或违规信息',
  '其他原因',
];

const INPUT_CLS =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 disabled:opacity-60 transition-colors motion-reduce:transition-none';

const formatDateTime = (v?: string | null) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const FORUM_TRACKED_STORAGE_KEY = 'devlog_forum_tracked_threads_v1';
export const FORUM_TRACKED_CHANGE_EVENT = 'devlog:forum-tracked-change';
const MAX_TRACKED_THREADS = 100;

export interface TrackedForumThread {
  id: number;
  category_id: number;
  category_name?: string | null;
  title: string;
  reply_count: number;
  view_count: number;
  like_count: number;
  is_solved?: boolean;
  is_pinned?: boolean;
  is_featured?: boolean;
  is_locked?: boolean;
  thread_kind?: string | null;
  has_poll?: boolean;
  poll_total_votes?: number;
  ref_type?: 'article' | 'hotspot' | null;
  ref_id?: number | null;
  ref_title?: string | null;
  username?: string | null;
  author_nickname: string;
  author_display_name?: string | null;
  author_avatar?: string | null;
  author_role?: string | null;
  created_at: string;
  last_post_at?: string | null;
  tracked_at: string;
}

export function readTrackedThreadsFromStorage(): TrackedForumThread[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(FORUM_TRACKED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TrackedForumThread =>
        Boolean(item) && typeof item.id === 'number' && typeof item.title === 'string',
    );
  } catch {
    return [];
  }
}

export function isThreadTrackedInStorage(threadId: number): boolean {
  if (!Number.isFinite(threadId)) return false;
  return readTrackedThreadsFromStorage().some((item) => item.id === threadId);
}

export function toggleTrackedThreadInStorage(snapshot: TrackedForumThread): {
  tracked: boolean;
  items: TrackedForumThread[];
} {
  const existing = readTrackedThreadsFromStorage();
  const exists = existing.some((item) => item.id === snapshot.id);
  const next = exists
    ? existing.filter((item) => item.id !== snapshot.id)
    : [snapshot, ...existing.filter((item) => item.id !== snapshot.id)].slice(0, MAX_TRACKED_THREADS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(FORUM_TRACKED_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(FORUM_TRACKED_CHANGE_EVENT, { detail: { count: next.length } }));
    } catch {
      // 忽略隐私模式或配额异常
    }
  }
  return { tracked: !exists, items: next };
}

export function isSiteAuthorRole(role?: string | null, isAdminPost?: boolean): boolean {
  return role === 'super_admin' || role === 'admin' || Boolean(isAdminPost);
}

export function isPostOpAuthor(
  thread: { user_id?: number | null },
  post: { floor: number; user_id?: number | null },
  isMainPost = false,
): boolean {
  return isMainPost || post.floor === 1 || Boolean(thread.user_id && post.user_id && thread.user_id === post.user_id);
}

const renderRoleBadge = (role?: string | null, isAdminPost?: boolean) => {
  if (!isSiteAuthorRole(role, isAdminPost)) return null;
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

export interface ForumPollOption {
  index: number;
  label: string;
  votes: number;
  percent: number;
}

export interface ForumPollData {
  question: string;
  options: ForumPollOption[];
  total_votes: number;
  viewer_vote: number | null;
}

export interface ForumThreadDetailV2 extends ForumThreadDetail {
  ref_type?: 'article' | 'hotspot' | null;
  ref_id?: number | null;
  ref_title?: string | null;
  thread_kind?: string | null;
  poll?: ForumPollData | null;
}

export function getLeadingPollSummary(poll?: ForumPollData | null): string | null {
  if (!poll || !Array.isArray(poll.options) || poll.options.length === 0) return null;
  if (poll.total_votes > 0) {
    const sorted = [...poll.options].sort((a, b) => b.votes - a.votes || b.percent - a.percent);
    const leader = sorted[0];
    return `投票领先：${leader.label}（${leader.percent.toFixed(1)}%，${leader.votes}/${poll.total_votes} 票）`;
  }
  const labels = poll.options.slice(0, 4).map((o) => o.label).join(' / ');
  return `路线投票「${poll.question}」：${labels}`;
}

export function buildForumSharePosterPayload(
  thread: ForumThreadDetailV2,
  firstPost: ForumPost | null,
  canonicalUrl: string,
) {
  const leadingPoll = getLeadingPollSummary(thread.poll);
  const cleanExcerpt = (firstPost?.content || '')
    .replace(/```[\s\S]*?```/g, ' [代码片段] ')
    .replace(/[#>*`_\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);

  const tags: string[] = [];
  if (thread.thread_kind) tags.push(thread.thread_kind);
  if (thread.category_name) tags.push(thread.category_name);
  if (thread.is_solved) tags.push('已采纳最佳解答');
  if (thread.poll && thread.poll.total_votes > 0) tags.push(`${thread.poll.total_votes}人已表态`);

  const metrics: Array<{ label: string; value: string | number }> = [
    { label: '回复', value: thread.reply_count },
    { label: '点赞', value: thread.like_count ?? 0 },
    { label: '浏览', value: thread.view_count },
  ];
  if (thread.poll) {
    metrics.push({ label: '投票', value: thread.poll.total_votes });
  }

  return {
    type: 'forum',
    id: thread.id,
    title: thread.title,
    subtitle: leadingPoll || (thread.ref_title ? `关联原文：《${thread.ref_title}》` : cleanExcerpt),
    quote: leadingPoll
      ? cleanExcerpt
        ? `${leadingPoll}\n${cleanExcerpt}`
        : leadingPoll
      : cleanExcerpt || `来自极客技术社区 · ${thread.category_name || '深度思辨'}`,
    category: thread.thread_kind || thread.category_name || '极客思辨',
    tags: tags.slice(0, 4),
    url: canonicalUrl,
    author: thread.author_display_name || thread.author_nickname,
    publishedAt: formatDateTime(thread.created_at),
    metrics,
  };
}

export function buildForumCitationMarkdown(
  thread: ForumThreadDetailV2,
  canonicalUrl: string,
): string {
  const author = thread.author_display_name || thread.author_nickname;
  const kindTag = thread.thread_kind ? `[${thread.thread_kind}] ` : '';
  const leading = getLeadingPollSummary(thread.poll);
  const lines = [
    `> ${kindTag}[${thread.title}](${canonicalUrl}) — ${author} · DevLog 极客技术社区`,
  ];
  if (leading) {
    lines.push(`> ${leading}`);
  }
  return lines.join('\n');
}

const THREAD_KIND_BADGE_MAP: Record<string, { cls: string; dot: string }> = {
  架构思辨: {
    cls: 'border-indigo-200/90 dark:border-indigo-800/70 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300',
    dot: 'bg-indigo-500',
  },
  论文复现: {
    cls: 'border-sky-200/90 dark:border-sky-800/70 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300',
    dot: 'bg-sky-500',
  },
  性能调优: {
    cls: 'border-amber-200/90 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300',
    dot: 'bg-amber-500',
  },
  开源Show: {
    cls: 'border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-500',
  },
};

interface ReportTarget {
  type: 'thread' | 'post';
  id: number;
  label: string;
}

const ForumThreadDetailPage: React.FC = () => {
  const { id } = useParams();
  const threadId = id ? Number(id) : NaN;
  const navigate = useNavigate();
  const { user, isAuthenticated, isAdmin } = useAuth();
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();

  const [thread, setThread] = useState<ForumThreadDetailV2 | null>(null);
  const [posts, setPosts] = useState<ForumPost[]>([]);
  const [categories, setCategories] = useState<ForumCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [votingOption, setVotingOption] = useState<number | null>(null);
  const [revealPollStats, setRevealPollStats] = useState(false);

  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalPosts, setTotalPosts] = useState(0);

  // 互动状态
  const [likingThread, setLikingThread] = useState(false);
  const [likingPostIds, setLikingPostIds] = useState<Record<number, boolean>>({});
  const [adminBusy, setAdminBusy] = useState(false);
  const [acceptingId, setAcceptingId] = useState<number | null>(null);

  // 行内编辑（主帖或任意楼层）
  const [editingPostId, setEditingPostId] = useState<number | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategoryId, setEditCategoryId] = useState<number | ''>('');
  const [editContent, setEditContent] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // 回复框状态
  const [replyNickname, setReplyNickname] = useState('');
  const [replyEmail, setReplyEmail] = useState('');
  const [replyContent, setReplyContent] = useState('');
  const [replyHoneypot, setReplyHoneypot] = useState('');
  const [replyToPost, setReplyToPost] = useState<ForumPost | null>(null);
  const [submittingReply, setSubmittingReply] = useState(false);

  // 举报弹窗状态
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const [reportReason, setReportReason] = useState(REPORT_REASONS[0]);
  const [reportDesc, setReportDesc] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  // 本地关注追踪、引用导出与锚点高亮状态（所有 Hook 严格位于早返回之前）
  const [isTracked, setIsTracked] = useState<boolean>(() => isThreadTrackedInStorage(threadId));
  const [copiedCitation, setCopiedCitation] = useState(false);
  const [highlightedPostId, setHighlightedPostId] = useState<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setIsTracked(isThreadTrackedInStorage(threadId));
    const syncTracked = () => setIsTracked(isThreadTrackedInStorage(threadId));
    window.addEventListener('storage', syncTracked);
    window.addEventListener(FORUM_TRACKED_CHANGE_EVENT, syncTracked);
    return () => {
      window.removeEventListener('storage', syncTracked);
      window.removeEventListener(FORUM_TRACKED_CHANGE_EVENT, syncTracked);
    };
  }, [threadId]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchAll = useCallback(
    async (targetPage: number, silent = false) => {
      if (!Number.isFinite(threadId)) return;
      if (!silent) setLoading(true);
      try {
        const [tRes, p] = await Promise.all([
          api.get<ForumThreadDetailV2>(`/forum/threads/${threadId}`),
          getForumThreadPosts(threadId, { page: targetPage, page_size: 30 }),
        ]);
        const t = tRes.data;
        setThread(t);
        if (t.poll && t.poll.viewer_vote !== null) {
          setRevealPollStats(true);
        }
        setPosts(p.data);
        setTotalPosts(p.total);
        setTotalPages(Math.max(1, p.total_pages || 1));
        setPage(targetPage);
      } catch (err: any) {
        showToast(errorText(err, '加载讨论详情失败'), 'error');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [threadId, showToast],
  );

  useEffect(() => {
    const prev = document.title;
    document.title = thread?.title
      ? `${thread.title} · 极客社区 · DevLog`
      : '极客技术社区 · DevLog';
    return () => {
      document.title = prev;
    };
  }, [thread?.title]);

  useEffect(() => {
    void fetchAll(1);
    window.scrollTo(0, 0);
  }, [fetchAll]);

  // 仅当用户进入编辑主帖时按需拉取版块列表
  const ensureCategoriesLoaded = async () => {
    if (categories.length > 0) return;
    try {
      const cats = await getForumCategories();
      setCategories(cats);
    } catch {
      // 忽略，保留当前分类
    }
  };

  const postsById = useMemo(() => {
    const map = new Map<number, ForumPost>();
    posts.forEach((p) => map.set(p.id, p));
    return map;
  }, [posts]);

  const firstPost = useMemo(() => posts.find((p) => p.floor === 1) || null, [posts]);
  const replies = useMemo(() => posts.filter((p) => p.floor !== 1), [posts]);

  const isThreadOwner = Boolean(
    isAuthenticated && user && thread?.user_id && user.id === thread.user_id,
  );
  const canManageThread = isAdmin || isThreadOwner;
  const canAcceptBest = isAdmin || isThreadOwner;

  // 技术立场投票表态
  const handleVotePoll = async (optionIndex: number) => {
    if (!thread || !thread.poll || votingOption !== null) return;
    setVotingOption(optionIndex);
    try {
      const res = await api.post<ForumPollData>(`/forum/threads/${thread.id}/poll-vote`, {
        option_index: optionIndex,
      });
      setThread((prev) => (prev ? { ...prev, poll: res.data } : prev));
      setRevealPollStats(true);
      invalidateCache('forum:threads:');
      const chosen = res.data.options.find((o) => o.index === optionIndex)?.label;
      showToast(chosen ? `已表态支持「${chosen}」` : '投票成功', 'success');
    } catch (err: any) {
      showToast(errorText(err, '投票提交失败，请稍后重试'), 'error');
    } finally {
      setVotingOption(null);
    }
  };

  // 邀请小魄罗参与技术思辨（携带主帖核心议题、关联原文与投票选项）
  const handleInvitePoroDebate = () => {
    if (!thread) return;
    const excerpt = (firstPost?.content || '')
      .replace(/```[\s\S]*?```/g, '[代码块]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 320);
    const parts: string[] = [
      `请以资深系统架构师视角，参与社区技术思辨讨论《${thread.title}》`,
    ];
    if (thread.thread_kind) {
      parts.push(`（帖型：${thread.thread_kind}）`);
    }
    if (thread.ref_title) {
      parts.push(`，该议题关联原文《${thread.ref_title}》`);
    }
    if (thread.poll && thread.poll.options.length >= 2) {
      const optNames = thread.poll.options.map((o) => o.label).join(' / ');
      parts.push(`。社区正在就「${thread.poll.question}」在 [${optNames}] 间进行路线投票`);
    }
    if (excerpt) {
      parts.push(`。\n\n主帖核心内容摘要：${excerpt}`);
    }
    parts.push('\n\n请从工程权衡、隐藏瓶颈、适用边界与反方质疑 4 个维度给出犀利、结构化的技术分析。');
    window.dispatchEvent(
      new CustomEvent('poro-ask', {
        detail: { question: parts.join('') },
      }),
    );
  };

  // 点赞主题
  const handleToggleThreadLike = async () => {
    if (!thread) return;
    if (!isAuthenticated) {
      showToast('请先登录后即可点赞', 'info');
      return;
    }
    if (likingThread) return;
    setLikingThread(true);
    try {
      const res = await toggleThreadLike(thread.id);
      setThread((prev) =>
        prev ? { ...prev, viewer_liked: res.liked, like_count: res.like_count } : prev,
      );
    } catch (err: any) {
      showToast(errorText(err, '点赞操作失败'), 'error');
    } finally {
      setLikingThread(false);
    }
  };

  // 点赞楼层
  const handleTogglePostLike = async (post: ForumPost) => {
    if (!isAuthenticated) {
      showToast('请先登录后即可点赞', 'info');
      return;
    }
    if (likingPostIds[post.id]) return;
    setLikingPostIds((prev) => ({ ...prev, [post.id]: true }));
    try {
      const res = await togglePostLike(post.id);
      setPosts((prev) =>
        prev.map((item) =>
          item.id === post.id
            ? { ...item, viewer_liked: res.liked, like_count: res.like_count }
            : item,
        ),
      );
    } catch (err: any) {
      showToast(errorText(err, '点赞操作失败'), 'error');
    } finally {
      setLikingPostIds((prev) => ({ ...prev, [post.id]: false }));
    }
  };

  // 采纳 / 取消采纳最佳回答
  const handleAcceptBest = async (post: ForumPost) => {
    if (!thread || !canAcceptBest || post.floor === 1) return;
    const isCurrentlyAccepted = thread.accepted_post_id === post.id;
    setAcceptingId(post.id);
    try {
      const res = await acceptBestAnswer(thread.id, isCurrentlyAccepted ? null : post.id);
      setThread((prev) =>
        prev
          ? {
              ...prev,
              is_solved: res.is_solved,
              accepted_post_id: res.accepted_post_id,
            }
          : prev,
      );
      showToast(
        res.is_solved ? `已采纳 #${post.floor} 楼为最佳回答` : '已取消采纳最佳回答',
        'success',
      );
    } catch (err: any) {
      showToast(errorText(err, '采纳操作失败'), 'error');
    } finally {
      setAcceptingId(null);
    }
  };

  // 管理员快捷操作（置顶 / 加精 / 锁定）
  const handleAdminToggleFlag = async (
    field: 'is_pinned' | 'is_featured' | 'is_locked',
    nextVal: boolean,
    label: string,
  ) => {
    if (!thread || !isAdmin || adminBusy) return;
    setAdminBusy(true);
    try {
      const updated = await adminUpdateForumThread(thread.id, { [field]: nextVal });
      setThread(updated);
      showToast(label, 'success');
    } catch (err: any) {
      showToast(errorText(err, '管理操作失败'), 'error');
    } finally {
      setAdminBusy(false);
    }
  };

  // 管理员隐藏/恢复主题
  const handleAdminToggleHideThread = async () => {
    if (!thread || !isAdmin || adminBusy) return;
    const nextHidden = !thread.is_hidden;
    setAdminBusy(true);
    try {
      const res = await adminHideForumThread(thread.id, nextHidden);
      setThread((prev) => (prev ? { ...prev, is_hidden: res.is_hidden } : prev));
      showToast(res.message || (res.is_hidden ? '已隐藏主题' : '已恢复显示'), 'success');
    } catch (err: any) {
      showToast(errorText(err, '操作失败'), 'error');
    } finally {
      setAdminBusy(false);
    }
  };

  // 管理员隐藏/恢复楼层
  const handleAdminToggleHidePost = async (post: ForumPost) => {
    if (!isAdmin) return;
    try {
      const res = await adminHideForumPost(post.id, !post.is_hidden);
      setPosts((prev) =>
        prev.map((item) => (item.id === post.id ? { ...item, is_hidden: res.is_hidden } : item)),
      );
      showToast(res.message || (res.is_hidden ? '已隐藏楼层' : '已恢复显示'), 'success');
    } catch (err: any) {
      showToast(errorText(err, '操作失败'), 'error');
    }
  };

  // 开始行内编辑楼层（1 楼同时可改标题与分类）
  const startEditPost = async (post: ForumPost) => {
    if (post.floor === 1 && thread) {
      await ensureCategoriesLoaded();
      setEditTitle(thread.title);
      setEditCategoryId(thread.category_id);
    }
    setEditingPostId(post.id);
    setEditContent(post.content);
  };

  const cancelEditPost = () => {
    setEditingPostId(null);
    setEditContent('');
    setEditTitle('');
    setEditCategoryId('');
  };

  const handleSaveEdit = async (post: ForumPost) => {
    if (!thread || savingEdit) return;
    const trimmedContent = editContent.trim();
    if (!trimmedContent) {
      showToast('正文内容不能为空', 'error');
      return;
    }

    setSavingEdit(true);
    try {
      if (post.floor === 1) {
        const trimmedTitle = editTitle.trim();
        if (!trimmedTitle) {
          showToast('标题不能为空', 'error');
          setSavingEdit(false);
          return;
        }
        const updatedThread = await updateForumThread(thread.id, {
          title: trimmedTitle,
          category_id: editCategoryId ? Number(editCategoryId) : undefined,
          content: trimmedContent,
        });
        setThread(updatedThread);
        setPosts((prev) =>
          prev.map((item) =>
            item.id === post.id
              ? { ...item, content: trimmedContent, edited_at: updatedThread.edited_at || new Date().toISOString() }
              : item,
          ),
        );
        showToast('主题已更新', 'success');
      } else {
        const updatedPost = await updateForumPost(post.id, trimmedContent);
        setPosts((prev) => prev.map((item) => (item.id === post.id ? updatedPost : item)));
        showToast('回复已更新', 'success');
      }
      cancelEditPost();
    } catch (err: any) {
      showToast(errorText(err, '保存修改失败'), 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  // 删除整个主题
  const handleDeleteThread = async () => {
    if (!thread || !canManageThread) return;
    const ok = await confirm({
      title: '删除讨论主题',
      message: `确定要删除「${thread.title}」吗？删除后主题与楼层将不再对外显示。`,
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;

    try {
      await deleteForumThread(thread.id);
      showToast('主题已删除', 'success');
      navigate('/forum', { replace: true });
    } catch (err: any) {
      showToast(errorText(err, '删除主题失败'), 'error');
    }
  };

  // 删除单条回复
  const handleDeletePost = async (post: ForumPost) => {
    const ok = await confirm({
      title: `删除 #${post.floor} 楼回复`,
      message: '删除后不可恢复，确定继续吗？',
      confirmText: '确认删除',
      danger: true,
    });
    if (!ok) return;

    try {
      await deleteForumPost(post.id);
      setPosts((prev) => prev.filter((item) => item.id !== post.id));
      setThread((prev) =>
        prev
          ? {
              ...prev,
              reply_count: Math.max(0, prev.reply_count - 1),
              ...(prev.accepted_post_id === post.id
                ? { accepted_post_id: null, is_solved: false }
                : {}),
            }
          : prev,
      );
      showToast('回复已删除', 'success');
    } catch (err: any) {
      showToast(errorText(err, '删除回复失败'), 'error');
    }
  };

  // 引用回复某楼
  const handleQuoteReply = (post: ForumPost) => {
    setReplyToPost(post);
    const author = post.author_display_name || post.nickname;
    const snippet = post.content.replace(/\s+/g, ' ').trim().slice(0, 90);
    const quotePrefix = `> 引用 #${post.floor} ${author}：${snippet}${post.content.length > 90 ? '…' : ''}\n\n`;
    setReplyContent((prev) => (prev.trim() ? prev : quotePrefix));
    setTimeout(() => {
      document.getElementById('reply-box')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  // 提交回复
  const handleSubmitReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!thread || thread.is_locked || submittingReply) return;
    const v = replyContent.trim();
    if (!v) {
      showToast('请输入回复内容', 'error');
      return;
    }

    setSubmittingReply(true);
    try {
      const created = await replyForumThread(thread.id, {
        content: v,
        ...(!isAuthenticated
          ? {
              nickname: replyNickname.trim() || undefined,
              email: replyEmail.trim() || undefined,
            }
          : {}),
        parent_id: replyToPost?.id || undefined,
        honeypot: replyHoneypot.trim() || undefined,
      });

      showToast('回复发布成功', 'success');
      setReplyContent('');
      setReplyToPost(null);

      // 计算新回复所在页（每页 30 条）
      const nextTotal = totalPosts + 1;
      const targetPage = Math.max(1, Math.ceil(nextTotal / 30));
      await fetchAll(targetPage, true);

      setTimeout(() => {
        const el = document.getElementById(`post-${created.id}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' });
        }
      }, 150);
    } catch (err: any) {
      showToast(errorText(err, '回复失败，请稍后重试'), 'error');
    } finally {
      setSubmittingReply(false);
    }
  };

  // 提交举报
  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTarget || submittingReport) return;
    setSubmittingReport(true);
    try {
      const payload = {
        reason: reportReason,
        description: reportDesc.trim() || undefined,
      };
      const res =
        reportTarget.type === 'thread'
          ? await reportThread(reportTarget.id, payload)
          : await reportPost(reportTarget.id, payload);
      showToast(res.message || '举报已提交，我们会尽快核查', 'success');
      setReportTarget(null);
      setReportDesc('');
      setReportReason(REPORT_REASONS[0]);
    } catch (err: any) {
      showToast(errorText(err, '举报提交失败'), 'error');
    } finally {
      setSubmittingReport(false);
    }
  };

  const scrollToPost = (postId: number) => {
    const el = document.getElementById(`post-${postId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedPostId(postId);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => {
        setHighlightedPostId((curr) => (curr === postId ? null : curr));
      }, 2200);
    } else {
      showToast('目标楼层位于其他分页，请翻页查看', 'info');
    }
  };

  const getCanonicalUrl = () => {
    if (typeof window === 'undefined') return `/forum/threads/${threadId}`;
    return `${window.location.origin}/forum/threads/${thread?.id ?? threadId}`;
  };

  const handleOpenSharePoster = () => {
    if (!thread) return;
    const payload = buildForumSharePosterPayload(thread, firstPost, getCanonicalUrl());
    window.dispatchEvent(
      new CustomEvent('devlog:open-share-poster', {
        detail: payload,
      }),
    );
  };

  const handleToggleTrack = () => {
    if (!thread) return;
    const snapshot: TrackedForumThread = {
      id: thread.id,
      category_id: thread.category_id,
      category_name: thread.category_name,
      title: thread.title,
      reply_count: thread.reply_count,
      view_count: thread.view_count,
      like_count: thread.like_count ?? 0,
      is_solved: thread.is_solved,
      is_pinned: thread.is_pinned,
      is_featured: thread.is_featured,
      is_locked: thread.is_locked,
      thread_kind: thread.thread_kind,
      has_poll: Boolean(thread.poll && thread.poll.options.length >= 2),
      poll_total_votes: thread.poll?.total_votes ?? 0,
      ref_type: thread.ref_type,
      ref_id: thread.ref_id,
      ref_title: thread.ref_title,
      username: thread.username,
      author_nickname: thread.author_nickname,
      author_display_name: thread.author_display_name,
      author_avatar: thread.author_avatar,
      author_role: thread.author_role,
      created_at: thread.created_at,
      last_post_at: thread.last_post_at,
      tracked_at: new Date().toISOString(),
    };
    const { tracked } = toggleTrackedThreadInStorage(snapshot);
    setIsTracked(tracked);
    showToast(
      tracked ? '已加入「我追踪的议题」，可在社区主页一键筛选' : '已取消追踪此议题',
      tracked ? 'success' : 'info',
    );
  };

  const handleCopyCitation = async () => {
    if (!thread) return;
    const citation = buildForumCitationMarkdown(thread, getCanonicalUrl());
    const ok = await copyToClipboard(citation);
    if (ok) {
      setCopiedCitation(true);
      showToast('已复制 Markdown 引用（含议题链接与投票结论）', 'success');
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedCitation(false), 2000);
    } else {
      showToast('复制失败，请手动复制页面链接', 'error');
    }
  };

  if (!Number.isFinite(threadId)) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <div className="text-sm text-slate-500 dark:text-slate-400">无效的主题 ID</div>
        <div className="mt-5">
          <Link
            to="/forum"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 px-4 py-2 text-xs font-medium text-white"
          >
            返回技术社区
          </Link>
        </div>
      </div>
    );
  }

  if (loading) {
    return <DetailSkeleton />;
  }

  if (!thread) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-20 text-center">
        <div className="text-sm text-slate-500 dark:text-slate-400">主题不存在或已被删除</div>
        <div className="mt-5">
          <Link
            to="/forum"
            className="inline-flex items-center gap-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 px-4 py-2 text-xs font-medium text-white"
          >
            返回技术社区
          </Link>
        </div>
      </div>
    );
  }

  const threadAuthorName = thread.author_display_name || thread.author_nickname;
  const currentUserDisplayName = user?.display_name || user?.username || '';

  const renderFloorCard = (p: ForumPost, isMainPost: boolean) => {
    const authorName = p.author_display_name || p.nickname;
    const isAccepted = thread.accepted_post_id === p.id;
    const isOwner = Boolean(isAuthenticated && user && p.user_id && user.id === p.user_id);
    const canEdit = isAdmin || isOwner;
    const canDelete = !isMainPost && (isAdmin || isOwner);
    const isEditing = editingPostId === p.id;
    const isPostAuthorOp = isPostOpAuthor(thread, p, isMainPost);
    const parentPost = p.parent_id ? postsById.get(p.parent_id) : null;
    const isHighlighted = highlightedPostId === p.id;

    return (
      <article
        key={p.id}
        id={`post-${p.id}`}
        className={`rounded-xl border bg-white dark:bg-slate-900 p-5 sm:p-6 transition-all motion-reduce:transition-none ${
          isHighlighted
            ? 'border-emerald-500 dark:border-emerald-400 ring-2 ring-emerald-500/35 shadow-md'
            : isAccepted
              ? 'border-emerald-300 dark:border-emerald-700/80 ring-1 ring-emerald-500/20'
              : p.is_hidden
                ? 'border-amber-300/80 dark:border-amber-800/70 opacity-85'
                : 'border-slate-200/80 dark:border-slate-800'
        }`}
      >
        {/* Accepted header strip */}
        {isAccepted && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-lg border border-emerald-300/80 dark:border-emerald-700/70 bg-emerald-50/90 dark:bg-emerald-950/50 px-3.5 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>最佳解答 · 绿色认证</span>
            </span>
            <span className="text-[11px] font-normal text-emerald-600 dark:text-emerald-400">
              已被楼主/管理员采纳
            </span>
          </div>
        )}

        {/* Floor Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 mb-4 border-b border-slate-100 dark:border-slate-800/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar
              name={authorName}
              avatarUrl={p.author_avatar || undefined}
              className="w-8 h-8 text-xs"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                {p.username ? (
                  <Link
                    to={`/user/${encodeURIComponent(p.username)}`}
                    className="text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-primary-600 dark:hover:text-primary-400 truncate transition-colors motion-reduce:transition-none"
                  >
                    {authorName}
                  </Link>
                ) : (
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {authorName}
                  </span>
                )}
                {isPostAuthorOp && (
                  <span
                    data-badge="op"
                    className="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold font-mono tracking-tight bg-indigo-50/90 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/90 dark:border-indigo-800/70"
                  >
                    楼主 OP
                  </span>
                )}
                {renderRoleBadge(p.author_role, p.is_admin_post)}
                {p.is_hidden && (
                  <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
                    <EyeOff className="h-2.5 w-2.5" />
                    已隐藏
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500">
                <span>{formatDateTime(p.created_at)}</span>
                {p.edited_at && (
                  <span title={`最后编辑于 ${formatDateTime(p.edited_at)}`}>· 已编辑</span>
                )}
              </div>
            </div>
          </div>

          <a
            href={`#post-${p.id}`}
            onClick={(e) => {
              e.preventDefault();
              scrollToPost(p.id);
            }}
            className="font-mono text-xs tabular-nums text-slate-400 hover:text-primary-500 dark:text-slate-500 dark:hover:text-primary-400"
          >
            #{p.floor}
          </a>
        </div>

        {/* Quoted parent preview */}
        {p.parent_id && (
          <button
            type="button"
            onClick={() => scrollToPost(p.parent_id!)}
            className="mb-4 w-full text-left rounded-lg border-l-2 border-primary-500/80 border border-slate-200/70 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-3.5 py-2.5 hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors motion-reduce:transition-none"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <Quote className="h-3 w-3 text-primary-500" />
              {parentPost ? (
                <span>
                  引用 #{parentPost.floor} {parentPost.author_display_name || parentPost.nickname}
                </span>
              ) : (
                <span>引用前序楼层</span>
              )}
            </div>
            {parentPost && (
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                {parentPost.content}
              </p>
            )}
          </button>
        )}

        {/* Body or Inline Editor */}
        {isEditing ? (
          <div className="space-y-3">
            {isMainPost && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    标题
                  </label>
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className={INPUT_CLS}
                    maxLength={200}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    版块
                  </label>
                  <select
                    value={editCategoryId}
                    onChange={(e) => setEditCategoryId(Number(e.target.value))}
                    className={INPUT_CLS}
                  >
                    {categories.length > 0 ? (
                      categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))
                    ) : (
                      <option value={thread.category_id}>
                        {thread.category_name || '当前版块'}
                      </option>
                    )}
                  </select>
                </div>
              </div>
            )}

            <ForumMarkdownEditor
              value={editContent}
              onChange={setEditContent}
              allowImageUpload={isAuthenticated}
              compact={!isMainPost}
              minHeightClass={isMainPost ? 'min-h-[220px]' : 'min-h-[140px]'}
              autoFocus
            />

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={cancelEditPost}
                disabled={savingEdit}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleSaveEdit(p)}
                disabled={savingEdit || !editContent.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 px-4 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                {savingEdit && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                保存修改
              </button>
            </div>
          </div>
        ) : (
          <div className="prose prose-slate dark:prose-invert max-w-none text-sm leading-relaxed [&_.katex-display]:overflow-x-auto [&_.katex-display]:py-1">
            <Suspense
              fallback={
                <div className="py-4 text-xs text-slate-400">正在渲染正文...</div>
              }
            >
              <LazyMarkdownContent
                allowHtml={false}
                compact={!isMainPost}
                allowCompactComponents
                className="!max-w-none"
              >
                {p.content}
              </LazyMarkdownContent>
            </Suspense>
          </div>
        )}

        {/* Floor Action Bar */}
        {!isEditing && (
          <div className="mt-5 pt-3.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Like floor */}
              <button
                type="button"
                onClick={() => void handleTogglePostLike(p)}
                disabled={!!likingPostIds[p.id]}
                aria-pressed={!!p.viewer_liked}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-mono tabular-nums transition-colors motion-reduce:transition-none ${
                  p.viewer_liked
                    ? 'border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-950/60 text-primary-600 dark:text-primary-400'
                    : 'border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-primary-300 dark:hover:border-primary-700 hover:text-primary-600 dark:hover:text-primary-400'
                }`}
              >
                <ThumbsUp className="h-3.5 w-3.5" />
                <span>{p.like_count ?? 0}</span>
              </button>

              {/* Quote reply */}
              {!thread.is_locked && (
                <button
                  type="button"
                  onClick={() => handleQuoteReply(p)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors motion-reduce:transition-none"
                >
                  <Quote className="h-3.5 w-3.5" />
                  引用回复
                </button>
              )}

              {/* Accept / Unaccept Best Answer */}
              {!isMainPost && canAcceptBest && (
                <button
                  type="button"
                  onClick={() => void handleAcceptBest(p)}
                  disabled={acceptingId === p.id}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                    isAccepted
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/80'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-700 dark:hover:text-emerald-300'
                  }`}
                >
                  {acceptingId === p.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Award className="h-3.5 w-3.5" />
                  )}
                  {isAccepted ? '取消采纳' : '采纳为最佳'}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {canEdit && (
                <button
                  type="button"
                  onClick={() => void startEditPost(p)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors motion-reduce:transition-none"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  编辑
                </button>
              )}

              {!isMainPost && isAdmin && (
                <button
                  type="button"
                  onClick={() => void handleAdminToggleHidePost(p)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 dark:text-slate-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 hover:text-amber-700 dark:hover:text-amber-300 transition-colors motion-reduce:transition-none"
                >
                  {p.is_hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  {p.is_hidden ? '恢复' : '隐藏'}
                </button>
              )}

              {canDelete && (
                <button
                  type="button"
                  onClick={() => void handleDeletePost(p)}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-500 dark:text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600 dark:hover:text-rose-400 transition-colors motion-reduce:transition-none"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除
                </button>
              )}

              {isAuthenticated && (
                <button
                  type="button"
                  onClick={() =>
                    setReportTarget({
                      type: isMainPost ? 'thread' : 'post',
                      id: isMainPost ? thread.id : p.id,
                      label: isMainPost ? `主题「${thread.title}」` : `#${p.floor} 楼回复`,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-rose-600 dark:hover:text-rose-400 transition-colors motion-reduce:transition-none"
                >
                  <Flag className="h-3.5 w-3.5" />
                  举报
                </button>
              )}
            </div>
          </div>
        )}
      </article>
    );
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
      {/* Breadcrumb */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <Link
            to="/forum"
            className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors motion-reduce:transition-none"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            技术社区
          </Link>
          <span>/</span>
          <Link
            to={`/forum?category_id=${thread.category_id}`}
            className="hover:text-primary-600 dark:hover:text-primary-400 transition-colors motion-reduce:transition-none"
          >
            {thread.category_name || '未分类'}
          </Link>
          <span>/</span>
          <span className="font-mono tabular-nums text-slate-400">#{thread.id}</span>
        </div>

        <Link
          to="/forum/new"
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-700 hover:text-primary-600 dark:hover:text-primary-400 transition-colors motion-reduce:transition-none"
        >
          <MessageSquarePlus className="h-3.5 w-3.5" />
          发起新讨论
        </Link>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Main Column */}
        <div className="xl:col-span-9 min-w-0 space-y-5">
          {/* Source Article / Hotspot Traceability Banner */}
          {thread.ref_type && thread.ref_id && (
            <div className="rounded-xl border border-primary-200/80 dark:border-primary-800/70 bg-gradient-to-r from-primary-50/80 via-sky-50/40 to-white dark:from-primary-950/45 dark:via-slate-900 dark:to-slate-900 px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-primary-700 dark:text-primary-300">
                    {thread.ref_type === 'article' ? (
                      <BookOpen className="h-3.5 w-3.5" />
                    ) : (
                      <Zap className="h-3.5 w-3.5 text-amber-500" />
                    )}
                    <span>
                      原文双向溯源 · {thread.ref_type === 'article' ? '原创文章' : 'AI 热点'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-sm font-semibold text-slate-900 dark:text-slate-100 break-words">
                    《{thread.ref_title || `#${thread.ref_id}`}》
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <Link
                    to={
                      thread.ref_type === 'article'
                        ? `/articles/${thread.ref_id}`
                        : `/hotspots/${thread.ref_id}`
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-primary-500 hover:bg-primary-600 px-3 py-1.5 text-xs font-medium text-white transition-colors"
                  >
                    阅读原文
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                  <Link
                    to={`/forum?ref_type=${thread.ref_type}&ref_id=${thread.ref_id}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-300 transition-colors"
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    同原文讨论
                  </Link>
                </div>
              </div>
            </div>
          )}

          {/* Thread Header Card */}
          <header className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
            <div className="flex flex-wrap items-center gap-1.5 mb-3">
              <Link
                to={`/forum?category_id=${thread.category_id}`}
                className="inline-flex items-center rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-700"
              >
                {thread.category_name || '未分类'}
              </Link>
              {thread.thread_kind && (
                <Link
                  to={`/forum?tag=${encodeURIComponent(thread.thread_kind)}`}
                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition-opacity hover:opacity-85 ${
                    THREAD_KIND_BADGE_MAP[thread.thread_kind]?.cls ||
                    'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {THREAD_KIND_BADGE_MAP[thread.thread_kind] && (
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 rounded-full ${THREAD_KIND_BADGE_MAP[thread.thread_kind].dot}`}
                    />
                  )}
                  {thread.thread_kind}
                </Link>
              )}
              {thread.is_pinned && (
                <span className="inline-flex items-center gap-1 rounded-md border border-primary-200/90 dark:border-primary-800/70 bg-primary-50 dark:bg-primary-950/60 px-2 py-0.5 text-xs font-medium text-primary-700 dark:text-primary-300">
                  <Pin className="h-3 w-3" />
                  置顶
                </span>
              )}
              {thread.is_featured && (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-200/90 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <Flame className="h-3 w-3" />
                  精华
                </span>
              )}
              {thread.is_solved && (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3 w-3" />
                  已解决
                </span>
              )}
              {thread.is_locked && (
                <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-400">
                  <Lock className="h-3 w-3" />
                  已锁定
                </span>
              )}
              {thread.is_hidden && (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <EyeOff className="h-3 w-3" />
                  已隐藏
                </span>
              )}
            </div>

            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight leading-snug text-slate-900 dark:text-slate-50">
              {thread.title}
            </h1>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-2">
                  <Avatar
                    name={threadAuthorName}
                    avatarUrl={thread.author_avatar || undefined}
                    className="w-6 h-6 text-[11px]"
                  />
                  {thread.username ? (
                    <Link
                      to={`/user/${encodeURIComponent(thread.username)}`}
                      className="font-medium text-slate-800 dark:text-slate-200 hover:text-primary-600 dark:hover:text-primary-400"
                    >
                      {threadAuthorName}
                    </Link>
                  ) : (
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {threadAuthorName}
                    </span>
                  )}
                  {renderRoleBadge(thread.author_role)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" />
                  {formatDateTime(thread.created_at)}
                </span>
                {thread.edited_at && <span>已编辑</span>}
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <MessageCircle className="h-3.5 w-3.5" />
                  {thread.reply_count}
                </span>
                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                  <Eye className="h-3.5 w-3.5" />
                  {thread.view_count}
                </span>
              </div>

              {/* Header quick actions */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleInvitePoroDebate}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200/90 dark:border-indigo-800/70 bg-indigo-50/80 dark:bg-indigo-950/50 px-3 py-1.5 text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-900/60 transition-colors motion-reduce:transition-none"
                >
                  <Bot className="h-3.5 w-3.5" />
                  <span>邀请小魄罗参与技术思辨</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenSharePoster}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-amber-300 dark:hover:border-amber-700 hover:text-amber-600 dark:hover:text-amber-400 transition-colors motion-reduce:transition-none"
                >
                  <ImageIcon className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
                  <span>🖼️ 生成思辨海报</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleTrack}
                  aria-pressed={isTracked}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none ${
                    isTracked
                      ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-700 dark:text-slate-200 hover:border-amber-300 dark:hover:border-amber-700 hover:text-amber-600 dark:hover:text-amber-400'
                  }`}
                >
                  <Star className={`h-3.5 w-3.5 ${isTracked ? 'fill-amber-500 text-amber-500' : 'text-amber-500'}`} />
                  <span>{isTracked ? '已追踪议题' : '⭐ 追踪此议题'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyCitation()}
                  title="复制 Markdown 讨论引用（含链接与投票结论）"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-700 hover:text-primary-600 dark:hover:text-primary-400 transition-colors motion-reduce:transition-none"
                >
                  {copiedCitation ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span className="hidden sm:inline">{copiedCitation ? '已复制引用' : '复制引用'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleToggleThreadLike()}
                  disabled={likingThread}
                  aria-pressed={!!thread.viewer_liked}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-mono tabular-nums transition-colors motion-reduce:transition-none ${
                    thread.viewer_liked
                      ? 'border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-950/60 text-primary-600 dark:text-primary-400'
                      : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-700 hover:text-primary-600 dark:hover:text-primary-400'
                  }`}
                >
                  <ThumbsUp className="h-3.5 w-3.5" />
                  <span>{thread.like_count ?? 0}</span>
                </button>

                {canManageThread && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteThread()}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200/80 dark:border-slate-800 px-2.5 py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:border-rose-300 dark:hover:border-rose-800 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600 dark:hover:text-rose-400 transition-colors motion-reduce:transition-none"
                    title="删除主题"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">删除主题</span>
                  </button>
                )}
              </div>
            </div>

            {/* Inline Admin Quick Bar */}
            {isAdmin && (
              <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                  <Shield className="h-3.5 w-3.5 text-primary-500" />
                  管理操作：
                </span>

                <button
                  type="button"
                  disabled={adminBusy}
                  onClick={() =>
                    void handleAdminToggleFlag(
                      'is_pinned',
                      !thread.is_pinned,
                      thread.is_pinned ? '已取消置顶' : '已置顶主题',
                    )
                  }
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                    thread.is_pinned
                      ? 'border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300'
                      : 'border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Pin className="h-3 w-3" />
                  {thread.is_pinned ? '取消置顶' : '置顶'}
                </button>

                <button
                  type="button"
                  disabled={adminBusy}
                  onClick={() =>
                    void handleAdminToggleFlag(
                      'is_featured',
                      !thread.is_featured,
                      thread.is_featured ? '已取消加精' : '已设为精华',
                    )
                  }
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                    thread.is_featured
                      ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  <Flame className="h-3 w-3" />
                  {thread.is_featured ? '取消加精' : '加精'}
                </button>

                <button
                  type="button"
                  disabled={adminBusy}
                  onClick={() =>
                    void handleAdminToggleFlag(
                      'is_locked',
                      !thread.is_locked,
                      thread.is_locked ? '已解锁主题' : '已锁定主题',
                    )
                  }
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                    thread.is_locked
                      ? 'border-slate-400 dark:border-slate-600 bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                      : 'border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {thread.is_locked ? <Unlock className="h-3 w-3" /> : <Lock className="h-3 w-3" />}
                  {thread.is_locked ? '解锁' : '锁定'}
                </button>

                <button
                  type="button"
                  disabled={adminBusy}
                  onClick={() => void handleAdminToggleHideThread()}
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                    thread.is_hidden
                      ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                      : 'border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                  }`}
                >
                  {thread.is_hidden ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
                  {thread.is_hidden ? '恢复显示' : '隐藏主题'}
                </button>
              </div>
            )}
          </header>

          {/* Accepted Best Answer Banner */}
          {Boolean(thread.accepted_post_id) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/80 dark:bg-emerald-950/35 px-4 py-3">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-medium text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>该议题已有被采纳为最佳解答的权威方案</span>
              </div>
              <a
                href={`#post-${thread.accepted_post_id}`}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToPost(thread.accepted_post_id!);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-emerald-950/70 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/70 shadow-sm transition-colors motion-reduce:transition-none"
              >
                <span>✅ 查看已采纳最佳解答 ↓</span>
                <ArrowDown className="h-3.5 w-3.5 sr-only" aria-hidden="true" />
              </a>
            </div>
          )}

          {/* Main Post (Floor #1) */}
          {firstPost && renderFloorCard(firstPost, true)}

          {/* Interactive Tech Stance Poll Card */}
          {thread.poll && thread.poll.options.length >= 2 && (
            <section
              aria-label="技术立场投票"
              className="rounded-xl border border-violet-200/80 dark:border-violet-800/60 bg-white dark:bg-slate-900 p-5 sm:p-6 shadow-sm"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-violet-600 dark:text-violet-400">
                    <BarChart3 className="h-3.5 w-3.5" />
                    <span>技术路线立场投票 · Stance Poll</span>
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-50 break-words">
                    {thread.poll.question}
                  </h2>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="inline-flex items-center rounded-full border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-2.5 py-0.5 text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {thread.poll.total_votes} 票
                  </span>
                  {thread.poll.viewer_vote === null && thread.poll.total_votes > 0 && (
                    <button
                      type="button"
                      onClick={() => setRevealPollStats((v) => !v)}
                      className="text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:underline"
                    >
                      {revealPollStats ? '隐藏占比' : '查看占比'}
                    </button>
                  )}
                </div>
              </div>

              {(() => {
                const showBars = revealPollStats || thread.poll!.viewer_vote !== null;
                const maxVotes = Math.max(0, ...thread.poll!.options.map((o) => o.votes));
                return (
                  <div className="space-y-2.5">
                    {thread.poll!.options.map((opt) => {
                      const isSelected = thread.poll!.viewer_vote === opt.index;
                      const isLeading = showBars && maxVotes > 0 && opt.votes === maxVotes;
                      const isVotingThis = votingOption === opt.index;

                      return (
                        <button
                          key={opt.index}
                          type="button"
                          disabled={votingOption !== null}
                          onClick={() => void handleVotePoll(opt.index)}
                          aria-pressed={isSelected}
                          className={`group relative w-full overflow-hidden rounded-xl border px-3.5 py-3 text-left transition-colors motion-reduce:transition-none ${
                            isSelected
                              ? 'border-violet-500 dark:border-violet-400 ring-1 ring-violet-500/25 bg-violet-50/40 dark:bg-violet-950/30'
                              : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-violet-300 dark:hover:border-violet-700'
                          }`}
                        >
                          {/* Animated Progress Fill */}
                          <div
                            aria-hidden="true"
                            className={`pointer-events-none absolute inset-y-0 left-0 transition-all duration-500 ease-out motion-reduce:transition-none ${
                              isSelected
                                ? 'bg-violet-500/18 dark:bg-violet-500/25'
                                : isLeading
                                  ? 'bg-primary-500/12 dark:bg-primary-500/20'
                                  : 'bg-slate-200/60 dark:bg-slate-800/60'
                            }`}
                            style={{ width: showBars ? `${Math.min(100, Math.max(0, opt.percent))}%` : '0%' }}
                          />

                          <div className="relative flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`inline-flex h-5 w-5 items-center justify-center rounded-full border text-[10px] font-mono shrink-0 transition-colors ${
                                  isSelected
                                    ? 'border-violet-500 bg-violet-500 text-white'
                                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 group-hover:border-violet-400'
                                }`}
                              >
                                {isVotingThis ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : isSelected ? (
                                  <Check className="h-3 w-3" />
                                ) : (
                                  String.fromCharCode(65 + opt.index)
                                )}
                              </span>
                              <span
                                className={`text-sm font-medium break-words ${
                                  isSelected
                                    ? 'text-violet-900 dark:text-violet-100'
                                    : 'text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                {opt.label}
                              </span>
                              {isLeading && (
                                <span className="hidden sm:inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-primary-50 dark:bg-primary-950/70 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-800/70 shrink-0">
                                  领先
                                </span>
                              )}
                            </div>

                            {showBars ? (
                              <div className="flex items-center gap-2 font-mono text-xs tabular-nums shrink-0">
                                <span className="text-slate-500 dark:text-slate-400">
                                  {opt.votes} 票
                                </span>
                                <span
                                  className={`min-w-[3.25rem] text-right font-semibold ${
                                    isSelected
                                      ? 'text-violet-700 dark:text-violet-300'
                                      : 'text-slate-700 dark:text-slate-200'
                                  }`}
                                >
                                  {opt.percent.toFixed(1)}%
                                </span>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400 dark:text-slate-500 group-hover:text-violet-600 dark:group-hover:text-violet-400 shrink-0">
                                点击表态
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500">
                <span>
                  {thread.poll.viewer_vote !== null
                    ? '你已完成表态，可点击其他选项随时切换技术立场。'
                    : '点击任意选项即可即时表态并展开路线占比（支持登录与匿名脱敏防刷）。'}
                </span>
              </div>
            </section>
          )}

          {/* Thread Geek Emoji Reactions */}
          <ReactionBar targetType="forum_thread" targetId={thread.id} compact />

          {/* Replies Section */}
          <section className="space-y-3.5">
            <div className="flex items-center justify-between pt-2">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                全部回复
                <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
                  ({thread.reply_count})
                </span>
              </h2>
            </div>

            {replies.length === 0 ? (
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
                <MessageCircle className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-700" />
                <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
                  还没有回复，欢迎分享你的见解或解决方案。
                </p>
              </div>
            ) : (
              <div className="space-y-3">{replies.map((p) => renderFloorCard(p, false))}</div>
            )}

            {/* Posts Pagination */}
            {totalPages > 1 && (
              <nav aria-label="楼层分页" className="flex items-center justify-center gap-1.5 pt-3">
                <button
                  type="button"
                  onClick={() => void fetchAll(Math.max(1, page - 1))}
                  disabled={page <= 1}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((pNum) => (
                  <button
                    key={pNum}
                    type="button"
                    onClick={() => void fetchAll(pNum)}
                    className={`inline-flex h-8 min-w-[2rem] items-center justify-center rounded-lg border px-2 text-xs font-mono tabular-nums ${
                      page === pNum
                        ? 'border-slate-900 dark:border-slate-100 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                        : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {pNum}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => void fetchAll(Math.min(totalPages, page + 1))}
                  disabled={page >= totalPages}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </nav>
            )}
          </section>

          {/* Bottom Reply Composer */}
          <section
            id="reply-box"
            className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6"
          >
            <div className="flex items-center justify-between gap-2 mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                发表回复
              </h3>
              {replyToPost && !thread.is_locked && (
                <button
                  type="button"
                  onClick={() => setReplyToPost(null)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 dark:text-primary-400 hover:underline"
                >
                  <X className="h-3.5 w-3.5" />
                  取消引用 #{replyToPost.floor}
                </button>
              )}
            </div>

            {thread.is_locked ? (
              <div className="flex items-center gap-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-4 py-4 text-xs text-slate-600 dark:text-slate-400">
                <Lock className="h-4 w-4 text-slate-400 shrink-0" />
                <span>该主题已被管理员锁定，当前不再接受新的回复。</span>
              </div>
            ) : (
              <form onSubmit={handleSubmitReply} className="space-y-4">
                {replyToPost && (
                  <div className="rounded-lg border-l-2 border-primary-500 border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 px-3.5 py-2.5">
                    <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      正在引用 #{replyToPost.floor}{' '}
                      {replyToPost.author_display_name || replyToPost.nickname}
                    </div>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      {replyToPost.content}
                    </p>
                  </div>
                )}

                {/* Hybrid identity bar */}
                {isAuthenticated && user ? (
                  <div className="flex items-center gap-2.5 text-xs text-slate-600 dark:text-slate-300">
                    <Avatar
                      name={currentUserDisplayName}
                      avatarUrl={user.avatar_url}
                      className="w-6 h-6 text-[11px]"
                    />
                    <span>
                      以 <strong className="font-medium text-slate-900 dark:text-slate-100">{currentUserDisplayName}</strong> 身份回复
                    </span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary-200/80 dark:border-primary-900/70 bg-primary-50/50 dark:bg-primary-950/30 px-3.5 py-2.5">
                      <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <Sparkles className="h-3.5 w-3.5 text-primary-500 shrink-0" />
                        <span>登录后可编辑回复、点赞并接收站内提醒</span>
                      </div>
                      <Link
                        to={`/login?redirect=${encodeURIComponent(`/forum/threads/${thread.id}`)}`}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary-600 dark:text-primary-400 hover:underline"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        去登录
                      </Link>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input
                        type="text"
                        value={replyNickname}
                        onChange={(e) => setReplyNickname(e.target.value)}
                        className={INPUT_CLS}
                        placeholder="昵称（选填，留空自动生成游客编号）"
                        maxLength={50}
                      />
                      <input
                        type="email"
                        value={replyEmail}
                        onChange={(e) => setReplyEmail(e.target.value)}
                        className={INPUT_CLS}
                        placeholder="邮箱（选填，不公开展示）"
                      />
                    </div>
                  </div>
                )}

                {/* Honeypot */}
                <div className="hidden" aria-hidden="true">
                  <input
                    tabIndex={-1}
                    autoComplete="off"
                    value={replyHoneypot}
                    onChange={(e) => setReplyHoneypot(e.target.value)}
                  />
                </div>

                <ForumMarkdownEditor
                  value={replyContent}
                  onChange={setReplyContent}
                  allowImageUpload={isAuthenticated}
                  compact
                  minHeightClass="min-h-[160px]"
                  placeholder="写下你的解答、补充或代码片段（支持 Markdown）..."
                />

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setReplyContent('');
                      setReplyToPost(null);
                    }}
                    disabled={submittingReply || (!replyContent && !replyToPost)}
                    className="rounded-lg border border-slate-200/90 dark:border-slate-800 px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
                  >
                    清空
                  </button>
                  <button
                    type="submit"
                    disabled={submittingReply || !replyContent.trim()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-4 py-2 text-xs font-medium text-white shadow-sm disabled:opacity-50 disabled:cursor-not-allowed transition-colors motion-reduce:transition-none"
                  >
                    {submittingReply ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {submittingReply ? '发送中...' : '发表回复'}
                  </button>
                </div>
              </form>
            )}
          </section>
        </div>

        {/* Right Sidebar (Desktop) */}
        <aside className="xl:col-span-3 space-y-4 xl:sticky xl:top-20">
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-3">
              讨论概览
            </div>
            <dl className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <dt className="text-slate-500 dark:text-slate-400">所属版块</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">
                  {thread.category_name || '未分类'}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500 dark:text-slate-400">当前状态</dt>
                <dd className="font-medium text-slate-900 dark:text-slate-100">
                  {thread.is_solved ? '已解决' : thread.is_locked ? '已锁定' : '讨论中'}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500 dark:text-slate-400">点赞数</dt>
                <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {thread.like_count ?? 0}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500 dark:text-slate-400">回复数</dt>
                <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {thread.reply_count}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500 dark:text-slate-400">浏览量</dt>
                <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {thread.view_count}
                </dd>
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
                <dt className="text-slate-500 dark:text-slate-400">最后活跃</dt>
                <dd className="font-mono tabular-nums text-[11px] text-slate-600 dark:text-slate-300">
                  {formatDateTime(thread.last_post_at) || '—'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-xl border border-indigo-200/80 dark:border-indigo-900/70 bg-indigo-50/50 dark:bg-indigo-950/30 p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
              <Bot className="h-4 w-4 text-indigo-500" />
              <span>AI 协同思辨</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              让小魄罗结合本帖议题、关联原文与路线投票，给出架构权衡与反方视角。
            </p>
            <button
              type="button"
              onClick={handleInvitePoroDebate}
              className="mt-3 w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-3 py-2 text-xs font-medium text-white shadow-sm transition-colors"
            >
              <Sparkles className="h-3.5 w-3.5" />
              🤖 邀请小魄罗参与技术思辨
            </button>
          </div>

          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              参与提示
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              点击任意楼层的「引用回复」可建立楼层关联并提醒原作者；楼主与管理员可采纳有效回复为最佳回答。
            </p>
          </div>
        </aside>
      </div>

      {/* Report Modal */}
      {reportTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-label="举报内容"
          onClick={() => !submittingReport && setReportTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-4">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                举报违规内容
              </h3>
              <button
                type="button"
                aria-label="关闭"
                onClick={() => setReportTarget(null)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 mb-4">
              举报对象：<span className="font-medium text-slate-700 dark:text-slate-200">{reportTarget.label}</span>
            </p>

            <form onSubmit={handleSubmitReport} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-2">
                  选择原因
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {REPORT_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setReportReason(r)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none ${
                        reportReason === r
                          ? 'border-primary-500 bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300'
                          : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="report-desc"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  补充说明{' '}
                  <span className="font-normal text-slate-400 dark:text-slate-500">（选填）</span>
                </label>
                <textarea
                  id="report-desc"
                  value={reportDesc}
                  onChange={(e) => setReportDesc(e.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="简要说明具体情况，便于管理员更快核查..."
                  className={INPUT_CLS}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReportTarget(null)}
                  disabled={submittingReport}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submittingReport}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 px-4 py-2 text-xs font-medium text-white disabled:opacity-50"
                >
                  {submittingReport && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  提交举报
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDialog}
    </div>
  );
};

export default ForumThreadDetailPage;
