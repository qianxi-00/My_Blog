/**
 * ForumHome — 技术社区主页
 * Linear / Technical Editorial 双栏布局：左侧版块与社区公约，右侧排序/状态筛选、搜索与讨论流
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Code2,
  Eye,
  Flame,
  Lock,
  MessageCircle,
  MessageSquarePlus,
  Pin,
  Search,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  X,
} from 'lucide-react';
import Avatar from '../components/Avatar';
import { ListSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import {
  ForumCategory,
  ForumSolvedFilter,
  ForumSortMode,
  ForumThreadListItem,
  getForumCategories,
  getForumThreads,
  toggleThreadLike,
} from '../api/forum';
import { errorText } from '../utils/errors';

const SORT_OPTIONS: Array<{ value: ForumSortMode; label: string }> = [
  { value: 'latest_activity', label: '最新活跃' },
  { value: 'latest', label: '最新发布' },
  { value: 'hottest', label: '最热' },
  { value: 'most_replies', label: '最多回复' },
];

type StatusFilter = 'all' | 'featured' | 'unsolved' | 'solved';

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'featured', label: '精华' },
  { value: 'unsolved', label: '未解决' },
  { value: 'solved', label: '已解决' },
];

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

const renderRoleBadge = (role?: string | null) => {
  if (role === 'super_admin') {
    return (
      <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300 border border-primary-200/80 dark:border-primary-800/70">
        博主
      </span>
    );
  }
  if (role === 'admin') {
    return (
      <span className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
        管理员
      </span>
    );
  }
  return null;
};

const ForumHome: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAuthenticated } = useAuth();
  const { showToast } = useToast();

  const [categories, setCategories] = useState<ForumCategory[]>([]);
  const [threads, setThreads] = useState<ForumThreadListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [likingIds, setLikingIds] = useState<Record<number, boolean>>({});

  // URL 参数解析
  const categoryIdParam = searchParams.get('category_id');
  const selectedCategoryId = categoryIdParam && Number.isFinite(Number(categoryIdParam))
    ? Number(categoryIdParam)
    : undefined;

  const sortParam = (searchParams.get('sort') || 'latest_activity') as ForumSortMode;
  const sort: ForumSortMode = SORT_OPTIONS.some((o) => o.value === sortParam)
    ? sortParam
    : 'latest_activity';

  const statusParam: StatusFilter =
    searchParams.get('featured') === '1'
      ? 'featured'
      : searchParams.get('solved') === 'solved'
        ? 'solved'
        : searchParams.get('solved') === 'unsolved'
          ? 'unsolved'
          : 'all';

  const qParam = searchParams.get('q') || '';
  const pageParam = Math.max(1, Number(searchParams.get('page') || '1') || 1);

  const [qInput, setQInput] = useState(qParam);

  useEffect(() => {
    setQInput(qParam);
  }, [qParam]);

  // 加载版块列表
  useEffect(() => {
    let alive = true;
    getForumCategories()
      .then((cats) => {
        if (alive) setCategories(cats);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // 加载主题列表
  useEffect(() => {
    let alive = true;
    setLoading(true);

    const solvedQuery: ForumSolvedFilter =
      statusParam === 'solved'
        ? 'solved'
        : statusParam === 'unsolved'
          ? 'unsolved'
          : 'all';

    getForumThreads({
      page: pageParam,
      page_size: 15,
      category_id: selectedCategoryId,
      q: qParam || undefined,
      sort,
      solved: solvedQuery,
      featured: statusParam === 'featured' ? true : undefined,
    })
      .then((res) => {
        if (!alive) return;
        setThreads(res.data);
        setTotal(res.total);
        setTotalPages(Math.max(1, res.total_pages || 1));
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
  }, [pageParam, selectedCategoryId, qParam, sort, statusParam, showToast]);

  const totalAllThreads = useMemo(
    () => categories.reduce((sum, c) => sum + (c.thread_count || 0), 0),
    [categories],
  );

  const selectedCategory = useMemo(
    () => categories.find((c) => c.id === selectedCategoryId) || null,
    [categories, selectedCategoryId],
  );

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

  const setSort = (nextSort: ForumSortMode) => {
    updateParams((next) => {
      if (nextSort === 'latest_activity') next.delete('sort');
      else next.set('sort', nextSort);
      next.delete('page');
    });
  };

  const setStatus = (nextStatus: StatusFilter) => {
    updateParams((next) => {
      next.delete('featured');
      next.delete('solved');
      if (nextStatus === 'featured') next.set('featured', '1');
      else if (nextStatus === 'solved' || nextStatus === 'unsolved') {
        next.set('solved', nextStatus);
      }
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
      if (!trimmed) next.delete('q');
      else next.set('q', trimmed);
      next.delete('page');
    });
  };

  const handleLikeToggle = async (e: React.MouseEvent, thread: ForumThreadListItem) => {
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

  const newThreadUrl = selectedCategoryId
    ? `/forum/new?category_id=${selectedCategoryId}`
    : '/forum/new';

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10">
      {/* Header strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 sm:pb-6 mb-5 sm:mb-6 border-b border-slate-200/80 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              技术社区
            </h1>
            <span className="inline-flex items-center rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2 py-0.5 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {total} 篇讨论
            </span>
          </div>
          <p className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">
            {selectedCategory?.description ||
              '探讨工程架构、AI 模型研究、开源实践与问答互助，欢迎用 Markdown 分享代码与思路。'}
          </p>
        </div>

        <Link
          to={newThreadUrl}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary-500 hover:bg-primary-600 active:bg-primary-700 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-colors motion-reduce:transition-none shrink-0"
        >
          <MessageSquarePlus className="h-4 w-4" />
          发起讨论
        </Link>
      </div>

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
        {/* Left Sidebar (Desktop) */}
        <aside className="hidden lg:block lg:col-span-3 space-y-4 sticky top-20">
          {/* Categories Card */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3">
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

          {/* Community Guidelines Card */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              社区讨论公约
            </div>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
              <li className="flex items-start gap-2">
                <Code2 className="h-3.5 w-3.5 text-primary-500 shrink-0 mt-0.5" />
                <span>提问时尽量附上最小复现代码、版本信息与报错上下文。</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <span>问题解决后欢迎采纳最佳回答，帮助后来者快速定位方案。</span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="h-3.5 w-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>保持理性、友善与建设性交流；Markdown 默认禁用原始 HTML。</span>
              </li>
            </ul>
          </div>
        </aside>

        {/* Right Main Stream */}
        <section className="lg:col-span-9 min-w-0 space-y-4">
          {/* Top Filter Bar */}
          <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              {/* Sort tabs */}
              <div
                role="tablist"
                aria-label="排序方式"
                className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 p-0.5 self-start overflow-x-auto max-w-full"
              >
                {SORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="tab"
                    aria-selected={sort === opt.value}
                    onClick={() => setSort(opt.value)}
                    className={`shrink-0 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none ${
                      sort === opt.value
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Search input */}
              <form onSubmit={onSubmitSearch} className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={qInput}
                  onChange={(e) => setQInput(e.target.value)}
                  placeholder="搜索讨论标题..."
                  className="w-full rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/70 pl-8 pr-8 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:bg-white dark:focus:bg-slate-950 transition-colors motion-reduce:transition-none"
                />
                {(qInput || qParam) && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => {
                      setQInput('');
                      updateParams((next) => {
                        next.delete('q');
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

            {/* Status pills */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800/80">
              <div className="flex flex-wrap items-center gap-1.5">
                {STATUS_OPTIONS.map((opt) => {
                  const active = statusParam === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setStatus(opt.value)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
                        active
                          ? 'border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-950/60 text-primary-700 dark:text-primary-300'
                          : 'border-slate-200/80 dark:border-slate-800 bg-transparent text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {opt.value === 'featured' && <Sparkles className="h-3 w-3" />}
                      {opt.value === 'solved' && <CheckCircle2 className="h-3 w-3" />}
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {qParam && (
                <span className="text-xs text-slate-500 dark:text-slate-400 break-all">
                  关键词：<span className="font-medium text-slate-800 dark:text-slate-200">“{qParam}”</span>
                </span>
              )}
            </div>
          </div>

          {/* Thread stream */}
          {loading ? (
            <ListSkeleton rows={5} />
          ) : threads.length > 0 ? (
            <div className="space-y-2.5">
              {threads.map((t) => {
                const authorName = t.author_display_name || t.author_nickname;
                const activityTime = formatRelativeTime(t.last_post_at || t.created_at);
                const isLiking = !!likingIds[t.id];

                return (
                  <article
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
                      {t.is_featured && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-200/90 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          <Flame className="h-3 w-3" />
                          精华
                        </span>
                      )}
                      {t.is_solved && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200/90 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                          <CheckCircle2 className="h-3 w-3" />
                          已解决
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
                          <span>{t.like_count ?? 0}</span>
                        </button>

                        <Link
                          to={`/forum/threads/${t.id}`}
                          className="inline-flex items-center gap-1 px-1.5 py-1 hover:text-slate-900 dark:hover:text-slate-200 transition-colors motion-reduce:transition-none"
                          title="回复数"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>{t.reply_count}</span>
                        </Link>

                        <span
                          className="inline-flex items-center gap-1 px-1.5 py-1"
                          title="浏览量"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>{t.view_count}</span>
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-400">
                <MessageCircle className="h-5 w-5" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-slate-900 dark:text-slate-100">
                当前筛选下暂无讨论
              </h2>
              <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                {qParam || statusParam !== 'all' || selectedCategoryId
                  ? '试试切换筛选条件，或者直接发起一个新话题。'
                  : '社区刚刚启程，欢迎发起第一个技术讨论。'}
              </p>
              <div className="mt-5 flex items-center justify-center gap-2.5">
                {(qParam || statusParam !== 'all' || selectedCategoryId) && (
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
          {totalPages > 1 && (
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
                  {pageNumbers[0] > 2 && (
                    <span className="px-1 text-xs text-slate-400">…</span>
                  )}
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
