/**
 * 前台个人中心工作台（需登录）
 * 顶部资料横幅（头像直传 + 角色/邮箱验证徽章 + 公开主页跳转）+ 6 大功能页签：
 * 1. 我的创作（文章）  2. 我的帖子（论坛）  3. 我的收藏 & 点赞
 * 4. 我的 Prompt      5. 个人资料         6. 账号与安全
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Bookmark,
  Bot,
  Camera,
  CheckCircle2,
  CheckSquare,
  Cloud,
  ExternalLink,
  Eye,
  FileText,
  Heart,
  KeyRound,
  Lock,
  Mail,
  MessageSquare,
  PenLine,
  Play,
  RefreshCw,
  Save,
  Shield,
  Sparkles,
  Square,
  ThumbsUp,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import Avatar from '../components/Avatar';
import PasswordInput from '../components/PasswordInput';
import { ListSkeleton, ProfileSkeleton } from '../components/Skeleton';
import { useConfirm } from '../components/ConfirmDialog';
import { useToast } from '../components/Toast';
import { useAuth, UserSession } from '../contexts/AuthContext';
import { normalizeSitePath } from '../api/agent';
import {
  MyChatSessionItem,
  batchDeleteChatSessions,
  deleteChatSession,
  getMyChatSessions,
} from '../api/chat';
import { formatCompactTokens } from '../components/chat/ChatComposerExtras';
import {
  SESSION_BUCKET_LABELS,
  SESSION_FILTER_OPTIONS,
  SessionBatchDeleteBucket,
  SessionTimeFilter,
  getLocalTzOffsetMinutes,
  groupSessionsByTime,
  parseSessionDate,
} from '../utils/sessionBuckets';
import {
  BookmarkItem,
  BookmarkTargetType,
  MyForumThread,
  MyLikesResponse,
  MyPrompt,
  ProfileUpdate,
  UserArticleListItem,
  UserArticleStatus,
  bindEmail,
  deleteMyArticle,
  deleteMyPrompt,
  getMyArticles,
  getMyBookmarks,
  getMyLikes,
  getMyPrompts,
  getMyThreads,
  sendBindEmailCode,
  submitMyArticle,
  toggleBookmark,
  updateCurrentUser,
  updateCurrentUserPassword,
  updateMyPrompt,
  updateMyUsername,
  uploadAvatar,
} from '../api/users';
import { errorText } from '../utils/errors';

type WorkspaceTab = 'articles' | 'threads' | 'collections' | 'prompts' | 'ai-chats' | 'profile' | 'security';
type ArticleFilterTab = 'all' | UserArticleStatus;
type BookmarkFilter = 'all' | BookmarkTargetType;

const WORKSPACE_TABS: Array<{ id: WorkspaceTab; label: string; icon: React.ReactNode }> = [
  { id: 'articles', label: '我的创作', icon: <FileText className="w-4 h-4" /> },
  { id: 'threads', label: '我的帖子', icon: <MessageSquare className="w-4 h-4" /> },
  { id: 'collections', label: '收藏与点赞', icon: <Bookmark className="w-4 h-4" /> },
  { id: 'prompts', label: '我的 Prompt', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'ai-chats', label: 'AI 对话', icon: <Bot className="w-4 h-4" /> },
  { id: 'profile', label: '个人资料', icon: <UserIcon className="w-4 h-4" /> },
  { id: 'security', label: '账号与安全', icon: <Shield className="w-4 h-4" /> },
];

const VALID_TABS = new Set<WorkspaceTab>(WORKSPACE_TABS.map((t) => t.id));

const inputClass =
  'w-full rounded-lg border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-950/70 px-3.5 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 disabled:opacity-60 transition-colors';

const ARTICLE_STATUS_BADGES: Record<UserArticleStatus, { label: string; className: string }> = {
  draft: {
    label: '草稿',
    className:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
  pending_review: {
    label: '待审核',
    className:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  },
  published: {
    label: '已发布',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  rejected: {
    label: '已驳回',
    className:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
  },
};

const PROMPT_STATUS_BADGES: Record<string, { label: string; className: string }> = {
  pending: {
    label: '待审核',
    className:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  },
  approved: {
    label: '已通过',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  rejected: {
    label: '已驳回',
    className:
      'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25',
  },
};

const BOOKMARK_TYPE_META: Record<BookmarkTargetType, { label: string; className: string }> = {
  article: {
    label: '文章',
    className:
      'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25',
  },
  hotspot: {
    label: '热点',
    className:
      'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
  },
  thread: {
    label: '论坛帖',
    className:
      'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
  },
  prompt: {
    label: 'Prompt',
    className:
      'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
  },
};

const SimplePagination: React.FC<{
  page: number;
  totalPages: number;
  onChange: (next: number) => void;
}> = ({ page, totalPages, onChange }) => {
  if (totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-center gap-2 pt-4">
      <button
        type="button"
        onClick={() => onChange(Math.max(1, page - 1))}
        disabled={page <= 1}
        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
      >
        上一页
      </button>
      <span className="px-3 py-1.5 text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
        {page} / {totalPages}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(totalPages, page + 1))}
        disabled={page >= totalPages}
        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
      >
        下一页
      </button>
    </div>
  );
};

const UserCenter: React.FC = () => {
  const { user, isAuthenticated, isLoading, refreshAdmin } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const rawTab = (searchParams.get('tab') || 'articles') as WorkspaceTab;
  const activeTab: WorkspaceTab = VALID_TABS.has(rawTab) ? rawTab : 'articles';

  const switchTab = (tab: WorkspaceTab) => {
    setSearchParams({ tab }, { replace: true });
  };

  const handleAuthError = useCallback(
    (error: any): boolean => {
      const status = error?.response?.status;
      if (status === 401) {
        navigate('/login', { replace: true });
        return true;
      }
      return false;
    },
    [navigate]
  );

  if (isLoading) {
    return <ProfileSkeleton />;
  }
  if (!isAuthenticated || !user) {
    return <Navigate to="/login" replace />;
  }

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingAvatar(true);
    try {
      const uploaded = await uploadAvatar(file);
      await updateCurrentUser({ avatar_url: uploaded.url });
      await refreshAdmin();
      showToast('头像已上传并更新', 'success');
    } catch (error: any) {
      if (!handleAuthError(error)) {
        showToast(`头像上传失败：${errorText(error, '仅支持 ≤ 5MB 的 JPG/PNG/WebP/GIF')}`, 'error');
      }
    } finally {
      setUploadingAvatar(false);
    }
  };

  const roleLabel =
    user.role === 'super_admin' ? '超级管理员' : user.role === 'admin' ? '管理员' : '社区成员';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-5 sm:space-y-6">
      {/* 顶部个人资料横幅 */}
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 sm:gap-5">
          <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
            <button
              type="button"
              onClick={() => avatarInputRef.current?.click()}
              disabled={uploadingAvatar}
              title="点击更换头像"
              className="group relative shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-sky-500"
            >
              <Avatar
                name={user.display_name || user.username}
                avatarUrl={user.avatar_url}
                className="w-14 h-14 sm:w-[72px] sm:h-[72px] text-xl sm:text-2xl ring-2 ring-slate-200/80 dark:ring-slate-700"
              />
              <span
                className={`absolute inset-0 rounded-full bg-slate-950/55 flex flex-col items-center justify-center text-white text-[10px] font-medium transition-opacity ${
                  uploadingAvatar ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                }`}
              >
                <Camera className="w-4 h-4 mb-0.5" />
                {uploadingAvatar ? '上传中' : '换头像'}
              </span>
            </button>
            <input
              ref={avatarInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handleAvatarUpload}
              className="hidden"
            />

            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-lg sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 truncate max-w-full">
                  {user.display_name || user.username}
                </h1>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                    user.role === 'user'
                      ? 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                      : 'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25'
                  }`}
                >
                  {roleLabel}
                </span>
                {user.email && user.email_verified && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
                    <CheckCircle2 className="w-3 h-3" />
                    邮箱已验证
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono">@{user.username}</span>
                {user.email && (
                  <>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="truncate max-w-[200px] sm:max-w-none">{user.email}</span>
                  </>
                )}
              </div>
              {user.bio && (
                <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1 pt-0.5">
                  {user.bio}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            <Link
              to={`/user/${encodeURIComponent(user.username)}`}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
            >
              <span>公开主页</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
            <Link
              to="/write"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors"
            >
              <PenLine className="w-3.5 h-3.5" />
              <span>写新文章</span>
            </Link>
          </div>
        </div>
      </section>

      {/* 7 页签导航栏 */}
      <nav
        aria-label="个人中心页签"
        className="flex items-center gap-1 max-w-full overflow-x-auto pb-1 border-b border-slate-200/80 dark:border-slate-800 custom-scrollbar"
      >
        {WORKSPACE_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => switchTab(tab.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2.5 text-xs sm:text-[13px] font-medium whitespace-nowrap border-b-2 -mb-[5px] transition-colors ${
                active
                  ? 'border-slate-900 text-slate-900 dark:border-sky-400 dark:text-sky-400'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* 页签主体 */}
      <div>
        {activeTab === 'articles' && <ArticlesTab onAuthError={handleAuthError} />}
        {activeTab === 'threads' && <ThreadsTab onAuthError={handleAuthError} />}
        {activeTab === 'collections' && <CollectionsTab onAuthError={handleAuthError} />}
        {activeTab === 'prompts' && <PromptsTab onAuthError={handleAuthError} />}
        {activeTab === 'ai-chats' && <AiChatsTab onAuthError={handleAuthError} />}
        {activeTab === 'profile' && (
          <ProfileTab user={user} onAuthError={handleAuthError} onSaved={refreshAdmin} />
        )}
        {activeTab === 'security' && (
          <SecurityTab user={user} onAuthError={handleAuthError} onSaved={refreshAdmin} />
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * Tab 1: 我的创作（文章）
 * ========================================================================== */
const ARTICLE_FILTER_TABS: Array<{ key: ArticleFilterTab; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'draft', label: '草稿' },
  { key: 'pending_review', label: '待审核' },
  { key: 'published', label: '已发布' },
  { key: 'rejected', label: '已驳回' },
];

const ArticlesTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [filter, setFilter] = useState<ArticleFilterTab>('all');
  const [articles, setArticles] = useState<UserArticleListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [actingId, setActingId] = useState<number | null>(null);

  const fetchArticles = useCallback(async () => {
    setLoading(true);
    try {
      const response = await getMyArticles({
        status: filter === 'all' ? undefined : filter,
        page,
        page_size: 10,
      });
      const data = Array.isArray(response) ? response : response.data || [];
      setArticles(data);
      setTotalPages(Array.isArray(response) ? 1 : response.total_pages || 1);
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载文章列表失败'), 'error');
        setArticles([]);
      }
    } finally {
      setLoading(false);
    }
  }, [filter, page, onAuthError, showToast]);

  useEffect(() => {
    void fetchArticles();
  }, [fetchArticles]);

  const handleSubmitReview = async (id: number) => {
    setActingId(id);
    try {
      await submitMyArticle(id);
      showToast('已提交审核，审核通过后将公开发布', 'success');
      await fetchArticles();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '提交审核失败'), 'error');
      }
    } finally {
      setActingId(null);
    }
  };

  const handleDelete = async (id: number) => {
    const ok = await confirm({
      title: '删除文章',
      message: '确定要删除这篇文章吗？删除后无法恢复。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    setActingId(id);
    try {
      await deleteMyArticle(id);
      showToast('文章已删除', 'success');
      await fetchArticles();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '删除失败'), 'error');
      }
    } finally {
      setActingId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap">
          {ARTICLE_FILTER_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setFilter(tab.key);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                filter === tab.key
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <Link
          to="/write"
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors"
        >
          <PenLine className="w-3.5 h-3.5" />
          开始写作
        </Link>
      </div>

      {loading ? (
        <ListSkeleton rows={3} />
      ) : articles.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
          <FileText className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">暂无符合条件的文章</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            点击上方「开始写作」创建草稿并投稿到博客
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {articles.map((article) => {
            const badge = ARTICLE_STATUS_BADGES[article.status] || ARTICLE_STATUS_BADGES.draft;
            const editable = article.status === 'draft' || article.status === 'rejected';
            return (
              <div
                key={article.id}
                className="cv-auto-compact rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
              >
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 text-[11px] font-medium rounded-full border ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      {article.category && (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          {article.category}
                        </span>
                      )}
                      <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                        {new Date(article.updated_at || article.created_at).toLocaleDateString('zh-CN')}
                      </span>
                    </div>
                    <h3 className="font-semibold text-sm text-slate-900 dark:text-slate-100 line-clamp-1">
                      {article.title}
                    </h3>
                    {article.summary && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                        {article.summary}
                      </p>
                    )}
                    {article.status === 'rejected' && article.review_note && (
                      <div className="text-xs bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200/80 dark:border-rose-900/50 rounded-lg px-3 py-2">
                        驳回原因：{article.review_note}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {article.status === 'published' && (
                      <Link
                        to={`/articles/${article.id}`}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                      >
                        查看文章
                      </Link>
                    )}
                    {editable && (
                      <>
                        <Link
                          to={`/write?article_id=${article.id}`}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                        >
                          编辑
                        </Link>
                        <button
                          type="button"
                          disabled={actingId === article.id}
                          onClick={() => void handleSubmitReview(article.id)}
                          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors"
                        >
                          {actingId === article.id ? '提交中…' : '提交审核'}
                        </button>
                      </>
                    )}
                    {article.status !== 'published' && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(article.id)}
                        disabled={actingId === article.id}
                        className="px-2.5 py-1.5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-50 transition-colors"
                      >
                        删除
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <SimplePagination page={page} totalPages={totalPages} onChange={setPage} />
      {confirmDialog}
    </div>
  );
};

/* ============================================================================
 * Tab 2: 我的帖子（论坛）
 * ========================================================================== */
const ThreadsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const [threads, setThreads] = useState<MyForumThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const res = await getMyThreads({ page, page_size: 10 });
        if (!alive) return;
        setThreads(res.data || []);
        setTotal(res.total || 0);
        setTotalPages(res.total_pages || 1);
      } catch (error: any) {
        if (!onAuthError(error)) {
          showToast(errorText(error, '加载论坛帖子失败'), 'error');
          setThreads([]);
        }
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [page, onAuthError, showToast]);

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            我发布的社区讨论
            <span className="ml-2 text-xs font-mono font-normal text-slate-400 tabular-nums">
              ({total})
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            追踪你的技术提问、社区交流与已解决状态
          </p>
        </div>
        <Link
          to="/forum/new"
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors shrink-0 w-fit"
        >
          <MessageSquare className="w-3.5 h-3.5" />
          发起讨论
        </Link>
      </div>

      {loading ? (
        <ListSkeleton rows={3} />
      ) : threads.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
          <MessageSquare className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">还没有发过论坛帖子</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            遇到技术难题或想法交流？去社区发起一个主题吧
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {threads.map((thread) => (
            <Link
              key={thread.id}
              to={`/forum/threads/${thread.id}`}
              className="cv-auto-compact group block rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 hover:border-sky-400/80 dark:hover:border-sky-600 transition-colors"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    {thread.category_name && (
                      <span className="px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        {thread.category_name}
                      </span>
                    )}
                    {thread.is_solved && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
                        <CheckCircle2 className="w-3 h-3" />
                        已解决
                      </span>
                    )}
                    {thread.is_pinned && (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 text-indigo-700 border border-indigo-200/80 dark:bg-indigo-500/10 dark:text-indigo-300 dark:border-indigo-500/25">
                        置顶
                      </span>
                    )}
                    <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                      {new Date(thread.created_at).toLocaleDateString('zh-CN')}
                    </span>
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors line-clamp-1">
                    {thread.title}
                  </h3>
                </div>
                <div className="flex items-center gap-4 text-xs text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                  <span className="inline-flex items-center gap-1" title="点赞">
                    <ThumbsUp className="w-3.5 h-3.5" />
                    {thread.like_count}
                  </span>
                  <span className="inline-flex items-center gap-1" title="回复">
                    <MessageSquare className="w-3.5 h-3.5" />
                    {thread.reply_count}
                  </span>
                  <span className="inline-flex items-center gap-1" title="浏览">
                    <Eye className="w-3.5 h-3.5" />
                    {thread.view_count}
                  </span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      <SimplePagination page={page} totalPages={totalPages} onChange={setPage} />
    </div>
  );
};

/* ============================================================================
 * Tab 3: 我的收藏 & 点赞
 * ========================================================================== */
const BOOKMARK_FILTERS: Array<{ key: BookmarkFilter; label: string }> = [
  { key: 'all', label: '全部收藏' },
  { key: 'article', label: '文章' },
  { key: 'hotspot', label: '热点' },
  { key: 'thread', label: '论坛帖' },
  { key: 'prompt', label: 'Prompt' },
];

const CollectionsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const [subTab, setSubTab] = useState<'bookmarks' | 'likes'>('bookmarks');

  // Bookmarks state
  const [bmFilter, setBmFilter] = useState<BookmarkFilter>('all');
  const [bmPage, setBmPage] = useState(1);
  const [bmTotalPages, setBmTotalPages] = useState(1);
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [bmLoading, setBmLoading] = useState(true);
  const [removingKey, setRemovingKey] = useState<string | null>(null);

  // Likes state
  const [likesPage, setLikesPage] = useState(1);
  const [likesData, setLikesData] = useState<MyLikesResponse | null>(null);
  const [likesLoading, setLikesLoading] = useState(false);

  const fetchBookmarks = useCallback(async () => {
    setBmLoading(true);
    try {
      const res = await getMyBookmarks({
        target_type: bmFilter === 'all' ? undefined : bmFilter,
        page: bmPage,
        page_size: 12,
      });
      setBookmarks(res.data || []);
      setBmTotalPages(res.total_pages || 1);
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载收藏夹失败'), 'error');
        setBookmarks([]);
      }
    } finally {
      setBmLoading(false);
    }
  }, [bmFilter, bmPage, onAuthError, showToast]);

  const fetchLikes = useCallback(async () => {
    setLikesLoading(true);
    try {
      const res = await getMyLikes({ page: likesPage, page_size: 12 });
      setLikesData(res);
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载点赞记录失败'), 'error');
        setLikesData({ threads: [], posts: [], total_threads: 0, total_posts: 0 });
      }
    } finally {
      setLikesLoading(false);
    }
  }, [likesPage, onAuthError, showToast]);

  useEffect(() => {
    if (subTab === 'bookmarks') {
      void fetchBookmarks();
    } else {
      void fetchLikes();
    }
  }, [subTab, fetchBookmarks, fetchLikes]);

  const handleUnbookmark = async (item: BookmarkItem) => {
    const key = `${item.target_type}:${item.target_id}`;
    setRemovingKey(key);
    try {
      await toggleBookmark(item.target_type, item.target_id);
      setBookmarks((prev) =>
        prev.filter((b) => !(b.target_type === item.target_type && b.target_id === item.target_id))
      );
      showToast('已取消收藏', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '取消收藏失败'), 'error');
      }
    } finally {
      setRemovingKey(null);
    }
  };

  const likesTotalPages = likesData
    ? Math.max(1, Math.ceil(Math.max(likesData.total_threads, likesData.total_posts) / 12))
    : 1;

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      {/* 收藏 / 点赞 二级切换 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-950 p-1 w-fit">
          <button
            type="button"
            onClick={() => setSubTab('bookmarks')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              subTab === 'bookmarks'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            我的收藏
          </button>
          <button
            type="button"
            onClick={() => setSubTab('likes')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
              subTab === 'likes'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Heart className="w-3.5 h-3.5" />
            我的点赞
          </button>
        </div>

        {subTab === 'bookmarks' && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {BOOKMARK_FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setBmFilter(f.key);
                  setBmPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                  bmFilter === f.key
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 dark:bg-slate-800/70 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {subTab === 'bookmarks' ? (
        bmLoading ? (
          <ListSkeleton rows={3} />
        ) : bookmarks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
            <Bookmark className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">暂无收藏内容</p>
            <p className="text-xs text-slate-400 dark:text-slate-500">
              浏览文章、AI 热点、Prompt 或论坛帖子时点击收藏即可随时回看
            </p>
          </div>
        ) : (
          <>
            <div className="space-y-2.5">
              {bookmarks.map((item) => {
                const typeMeta = BOOKMARK_TYPE_META[item.target_type] || BOOKMARK_TYPE_META.article;
                const category =
                  typeof item.extra?.category === 'string' ? item.extra.category : null;
                const available = item.extra?.available !== false;
                const key = `${item.target_type}:${item.target_id}`;
                return (
                  <div
                    key={item.id}
                    className="cv-auto-compact rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${typeMeta.className}`}
                        >
                          {typeMeta.label}
                        </span>
                        {category && (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            {category}
                          </span>
                        )}
                        <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                          收藏于 {new Date(item.created_at).toLocaleDateString('zh-CN')}
                        </span>
                      </div>
                      {available ? (
                        <Link
                          to={normalizeSitePath(item.link)}
                          className="block text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 transition-colors line-clamp-1"
                        >
                          {item.title}
                        </Link>
                      ) : (
                        <div className="text-sm font-medium text-slate-400 dark:text-slate-500 line-clamp-1">
                          {item.title}
                        </div>
                      )}
                      {item.summary && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1">
                          {item.summary}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {available && (
                        <Link
                          to={normalizeSitePath(item.link)}
                          className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                        >
                          直达
                        </Link>
                      )}
                      <button
                        type="button"
                        disabled={removingKey === key}
                        onClick={() => void handleUnbookmark(item)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:border-rose-300 dark:hover:border-rose-800 disabled:opacity-50 transition-colors"
                      >
                        {removingKey === key ? '处理中…' : '取消收藏'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <SimplePagination page={bmPage} totalPages={bmTotalPages} onChange={setBmPage} />
          </>
        )
      ) : likesLoading || !likesData ? (
        <ListSkeleton rows={3} />
      ) : likesData.threads.length === 0 && likesData.posts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
          <Heart className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">暂无点赞记录</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            你在社区点赞过的主题与楼层回复会同步展示在这里
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {likesData.threads.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                点赞的主题 ({likesData.total_threads})
              </div>
              {likesData.threads.map((t) => (
                <Link
                  key={`lt-${t.id}`}
                  to={normalizeSitePath(t.link)}
                  className="cv-auto-compact group flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 px-4 py-3 hover:border-sky-400/80 dark:hover:border-sky-600 transition-colors"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      {t.category_name && (
                        <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10.5px] font-medium text-slate-600 dark:text-slate-300">
                          {t.category_name}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-400 tabular-nums">
                        {new Date(t.liked_at).toLocaleDateString('zh-CN')}
                      </span>
                    </div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate">
                      {t.title}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <ThumbsUp className="w-3.5 h-3.5" />
                      {t.like_count}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MessageSquare className="w-3.5 h-3.5" />
                      {t.reply_count}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}

          {likesData.posts.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                点赞的回复 ({likesData.total_posts})
              </div>
              {likesData.posts.map((p) => (
                <Link
                  key={`lp-${p.id}`}
                  to={normalizeSitePath(p.link)}
                  className="cv-auto-compact group block rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 px-4 py-3 hover:border-sky-400/80 dark:hover:border-sky-600 transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[10.5px] text-slate-600 dark:text-slate-300 shrink-0">
                        #{p.floor} 楼
                      </span>
                      <span className="font-medium text-slate-800 dark:text-slate-200 group-hover:text-sky-600 dark:group-hover:text-sky-400 truncate">
                        {p.thread_title}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-400 shrink-0 tabular-nums">
                      {new Date(p.liked_at).toLocaleDateString('zh-CN')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                    {p.content_preview}
                  </p>
                </Link>
              ))}
            </div>
          )}

          <SimplePagination page={likesPage} totalPages={likesTotalPages} onChange={setLikesPage} />
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * Tab 4: 我的 Prompt
 * ========================================================================== */
const PromptsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [prompts, setPrompts] = useState<MyPrompt[]>([]);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editData, setEditData] = useState({
    title: '',
    description: '',
    content: '',
    category: 'Dev',
  });

  const fetchPrompts = useCallback(async () => {
    setLoading(true);
    try {
      setPrompts(await getMyPrompts());
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载 Prompt 列表失败'), 'error');
        setPrompts([]);
      }
    } finally {
      setLoading(false);
    }
  }, [onAuthError, showToast]);

  useEffect(() => {
    void fetchPrompts();
  }, [fetchPrompts]);

  const startEdit = (p: MyPrompt) => {
    setEditingId(p.id);
    setEditData({
      title: p.title,
      description: p.description || '',
      content: p.content,
      category: p.category,
    });
  };

  const handleSave = async (id: number) => {
    if (!editData.title.trim() || !editData.content.trim()) {
      showToast('标题和 Prompt 内容不能为空', 'error');
      return;
    }
    setActingId(id);
    try {
      await updateMyPrompt(id, {
        title: editData.title.trim(),
        description: editData.description.trim() || undefined,
        content: editData.content.trim(),
        category: editData.category,
      });
      setEditingId(null);
      showToast('已保存修改，重新进入待审核状态', 'success');
      await fetchPrompts();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '保存失败'), 'error');
      }
    } finally {
      setActingId(null);
    }
  };

  const handleDelete = async (id: number) => {
    const ok = await confirm({
      title: '删除 Prompt',
      message: '确定删除这条提示词投稿吗？删除后无法恢复。',
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    setActingId(id);
    try {
      await deleteMyPrompt(id);
      showToast('Prompt 已删除', 'success');
      await fetchPrompts();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '删除失败'), 'error');
      }
    } finally {
      setActingId(null);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            我提交的 Prompt
            <span className="ml-2 text-xs font-mono font-normal text-slate-400 tabular-nums">
              ({prompts.length})
            </span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            待审核或被驳回的提示词可随时修改重新提审
          </p>
        </div>
        <Link
          to="/prompts"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors shrink-0 w-fit"
        >
          <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
          前往 Prompt 库
        </Link>
      </div>

      {loading ? (
        <ListSkeleton rows={3} />
      ) : prompts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2">
          <Sparkles className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
            还没有提交过 Prompt
          </p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            去 Prompt 库分享你的高效工程提示词（每日最多 3 条）
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {prompts.map((p) => {
            const badge = PROMPT_STATUS_BADGES[p.status] || PROMPT_STATUS_BADGES.pending;
            const manageable = p.status === 'pending' || p.status === 'rejected';
            return (
              <div
                key={p.id}
                className="cv-auto-compact rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 p-4 space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">{p.category}</span>
                      <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
                        {new Date(p.created_at).toLocaleDateString('zh-CN')}
                      </span>
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {p.status === 'approved' ? (
                        <Link
                          to={`/prompts/${p.id}`}
                          className="hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
                        >
                          {p.title}
                        </Link>
                      ) : (
                        p.title
                      )}
                    </div>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400 line-clamp-2">
                      {p.content}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {p.status === 'approved' && (
                      <Link
                        to={`/prompts/${p.id}`}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                      >
                        查看
                      </Link>
                    )}
                    {manageable && (
                      <>
                        {editingId !== p.id && (
                          <button
                            type="button"
                            onClick={() => startEdit(p)}
                            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                          >
                            编辑
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDelete(p.id)}
                          disabled={actingId === p.id}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          删除
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {editingId === p.id && (
                  <div className="pt-3 border-t border-slate-200/80 dark:border-slate-800 space-y-3">
                    <input
                      type="text"
                      value={editData.title}
                      onChange={(e) => setEditData({ ...editData, title: e.target.value })}
                      className={inputClass}
                      placeholder="Prompt 标题"
                    />
                    <input
                      type="text"
                      value={editData.description}
                      onChange={(e) => setEditData({ ...editData, description: e.target.value })}
                      className={inputClass}
                      placeholder="一句话简介（可选）"
                    />
                    <textarea
                      rows={4}
                      value={editData.content}
                      onChange={(e) => setEditData({ ...editData, content: e.target.value })}
                      className={`${inputClass} font-mono text-xs`}
                      placeholder="Prompt 正文内容"
                    />
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={editData.category}
                        onChange={(e) => setEditData({ ...editData, category: e.target.value })}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 focus:outline-none focus:border-sky-500"
                      >
                        {['Dev', 'Writing', 'Business', 'Academic', 'Thinking', 'Growth', 'Other'].map(
                          (c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          )
                        )}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleSave(p.id)}
                        disabled={actingId === p.id}
                        className="px-4 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors"
                      >
                        {actingId === p.id ? '保存中…' : '保存并重新提审'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                      >
                        取消
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {confirmDialog}
    </div>
  );
};

/* ============================================================================
 * Tab 5: 个人资料（昵称 / 一次性正式用户名 / 简介 / 公开链接）
 * ========================================================================== */
const ProfileTab: React.FC<{
  user: UserSession;
  onAuthError: (e: any) => boolean;
  onSaved: () => Promise<void>;
}> = ({ user, onAuthError, onSaved }) => {
  const { showToast } = useToast();
  const [profileData, setProfileData] = useState<ProfileUpdate>({});
  const [savingProfile, setSavingProfile] = useState(false);
  const [newUsername, setNewUsername] = useState(user.username || '');
  const [savingUsername, setSavingUsername] = useState(false);

  useEffect(() => {
    setProfileData({
      display_name: user.display_name || '',
      bio: user.bio || '',
      github: user.github || '',
      bilibili: user.bilibili || '',
      website: user.website || '',
    });
    setNewUsername(user.username || '');
  }, [user]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileData.display_name?.trim()) {
      showToast('显示昵称不能为空', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      await updateCurrentUser({
        display_name: profileData.display_name.trim(),
        bio: profileData.bio ?? '',
        github: profileData.github?.trim() || '',
        bilibili: profileData.bilibili?.trim() || '',
        website: profileData.website?.trim() || '',
      });
      await onSaved();
      showToast('个人资料已保存', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '保存失败'), 'error');
      }
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newUsername.trim();
    if (!/^[a-zA-Z0-9_-]{3,30}$/.test(cleaned)) {
      showToast('用户名仅支持 3–30 位字母、数字、下划线或连字符', 'error');
      return;
    }
    setSavingUsername(true);
    try {
      await updateMyUsername(cleaned);
      await onSaved();
      showToast('正式用户名已设置', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '设置用户名失败'), 'error');
      }
    } finally {
      setSavingUsername(false);
    }
  };

  const canCustomizeUsername = user.username_customized === false;

  return (
    <div className="space-y-5">
      {/* 用户名设置卡 */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">用户名</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-all">
              用于个人公开主页地址 <span className="font-mono">/user/{user.username}</span>
            </p>
          </div>
          {!canCustomizeUsername && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0">
              <Lock className="w-3 h-3" />
              已锁定
            </span>
          )}
        </div>

        {canCustomizeUsername ? (
          <form onSubmit={handleSaveUsername} className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="3–30 位字母、数字、下划线或连字符"
              className={`${inputClass} font-mono sm:flex-1`}
              required
            />
            <button
              type="submit"
              disabled={savingUsername}
              className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors shrink-0"
            >
              {savingUsername ? '提交中…' : '确认设置（仅一次）'}
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm">
            <span className="font-mono text-slate-700 dark:text-slate-200">@{user.username}</span>
            <span className="text-xs text-slate-400 dark:text-slate-500">
              正式用户名仅支持一次性自定义设置
            </span>
          </div>
        )}
      </div>

      {/* 基本资料表单 */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
        <div className="pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            公开资料与社交链接
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            这些信息将展示在你的公开作者页与社区名片中
          </p>
        </div>

        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                显示昵称
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={profileData.display_name || ''}
                onChange={(e) => setProfileData({ ...profileData, display_name: e.target.value })}
                className={inputClass}
                placeholder="对外展示的昵称"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                个人主页
              </label>
              <input
                type="url"
                value={profileData.website || ''}
                onChange={(e) => setProfileData({ ...profileData, website: e.target.value })}
                className={inputClass}
                placeholder="https://example.com"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                GitHub
              </label>
              <input
                type="text"
                value={profileData.github || ''}
                onChange={(e) => setProfileData({ ...profileData, github: e.target.value })}
                className={inputClass}
                placeholder="GitHub 用户名或链接"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Bilibili
              </label>
              <input
                type="text"
                value={profileData.bilibili || ''}
                onChange={(e) => setProfileData({ ...profileData, bilibili: e.target.value })}
                className={inputClass}
                placeholder="B站链接或 UID"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              个人简介
            </label>
            <textarea
              rows={4}
              value={profileData.bio || ''}
              onChange={(e) => setProfileData({ ...profileData, bio: e.target.value })}
              className={`${inputClass} resize-none`}
              placeholder="介绍一下你的技术栈、研究方向或关注领域…"
            />
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingProfile}
              className="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              {savingProfile ? '保存中…' : '保存个人资料'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ============================================================================
 * Tab 6: 账号与安全（PasswordInput 改密 + 验证码绑定/换绑邮箱）
 * ========================================================================== */
const SecurityTab: React.FC<{
  user: UserSession;
  onAuthError: (e: any) => boolean;
  onSaved: () => Promise<void>;
}> = ({ user, onAuthError, onSaved }) => {
  const { showToast } = useToast();

  // Password form
  const [pwd, setPwd] = useState({ oldPassword: '', newPassword: '', confirmPassword: '' });
  const [savingPwd, setSavingPwd] = useState(false);

  // Email bind form
  const [email, setEmail] = useState(user.email || '');
  const [code, setCode] = useState('');
  const [sendingCode, setSendingCode] = useState(false);
  const [bindingEmail, setBindingEmail] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    setEmail(user.email || '');
  }, [user.email]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, []);

  const hasPassword = user.has_password !== false;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwd.newPassword.length < 8) {
      showToast('新密码至少需要 8 位字符', 'error');
      return;
    }
    if (pwd.newPassword !== pwd.confirmPassword) {
      showToast('两次输入的新密码不一致', 'error');
      return;
    }
    setSavingPwd(true);
    try {
      const res = await updateCurrentUserPassword({
        old_password: hasPassword ? pwd.oldPassword : undefined,
        new_password: pwd.newPassword,
      });
      if (res?.access_token) {
        localStorage.setItem('access_token', res.access_token);
      }
      await onSaved();
      setPwd({ oldPassword: '', newPassword: '', confirmPassword: '' });
      showToast(res?.message || (hasPassword ? '密码已修改' : '初始密码设置成功'), 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '密码更新失败'), 'error');
      }
    } finally {
      setSavingPwd(false);
    }
  };

  const startCooldown = () => {
    setCooldown(60);
    if (timerRef.current) window.clearInterval(timerRef.current);
    timerRef.current = window.setInterval(() => {
      setCooldown((c) => {
        if (c <= 1 && timerRef.current) {
          window.clearInterval(timerRef.current);
          return 0;
        }
        return c - 1;
      });
    }, 1000);
  };

  const handleSendCode = async () => {
    const cleaned = email.trim();
    if (!cleaned || !cleaned.includes('@')) {
      showToast('请输入有效的邮箱地址', 'error');
      return;
    }
    setSendingCode(true);
    try {
      const res = await sendBindEmailCode(cleaned);
      showToast(res.message || '验证码已发送，请查收邮件', 'success');
      startCooldown();
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '发送验证码失败'), 'error');
      }
    } finally {
      setSendingCode(false);
    }
  };

  const handleBindEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setBindingEmail(true);
    try {
      await bindEmail({ email: email.trim(), code: code.trim() });
      await onSaved();
      setCode('');
      showToast('邮箱绑定已更新', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '邮箱绑定失败'), 'error');
      }
    } finally {
      setBindingEmail(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
      {/* 密码管理 */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
        <div className="flex items-center gap-2 pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
          <KeyRound className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {hasPassword ? '修改登录密码' : '设置初始密码'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {hasPassword
                ? '修改密码后将自动刷新当前令牌并使其他旧设备会话失效'
                : '当前为邮箱验证码免密账号，设置密码后也可使用用户名+密码登录'}
            </p>
          </div>
        </div>

        <form onSubmit={handlePasswordSubmit} className="space-y-4">
          {hasPassword && (
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                当前密码
              </label>
              <PasswordInput
                required
                value={pwd.oldPassword}
                onChange={(e) => setPwd({ ...pwd, oldPassword: e.target.value })}
                placeholder="请输入当前密码"
                autoComplete="current-password"
              />
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              新密码
            </label>
            <PasswordInput
              required
              minLength={8}
              showStrength
              value={pwd.newPassword}
              onChange={(e) => setPwd({ ...pwd, newPassword: e.target.value })}
              placeholder="至少 8 位字符"
              autoComplete="new-password"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              确认新密码
            </label>
            <PasswordInput
              required
              minLength={8}
              value={pwd.confirmPassword}
              onChange={(e) => setPwd({ ...pwd, confirmPassword: e.target.value })}
              placeholder="再次输入新密码"
              autoComplete="new-password"
            />
          </div>
          <div className="pt-1">
            <button
              type="submit"
              disabled={savingPwd}
              className="w-full py-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium disabled:opacity-50 transition-colors"
            >
              {savingPwd ? '提交中…' : hasPassword ? '更新密码' : '设置初始密码'}
            </button>
          </div>
        </form>
      </div>

      {/* 邮箱换绑 */}
      <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6">
        <div className="flex items-center gap-2 pb-4 mb-5 border-b border-slate-100 dark:border-slate-800">
          <Mail className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {user.email ? '更换绑定邮箱' : '绑定安全邮箱'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              用于接收验证码登录、找回密码与重要通知
            </p>
          </div>
        </div>

        <div className="mb-4 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400 shrink-0">当前邮箱</span>
          <span className="font-mono text-slate-800 dark:text-slate-100 truncate">
            {user.email || '未绑定'}
          </span>
        </div>

        <form onSubmit={handleBindEmail} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              新邮箱地址
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
              placeholder="name@example.com"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              邮箱验证码
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                className={`${inputClass} min-w-0 flex-1 font-mono tracking-[0.18em] sm:tracking-[0.25em]`}
                placeholder="6 位数字"
              />
              <button
                type="button"
                onClick={() => void handleSendCode()}
                disabled={sendingCode || cooldown > 0}
                className="shrink-0 px-3 sm:px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 transition-colors"
              >
                {cooldown > 0 ? `${cooldown}s` : sendingCode ? '发送中…' : '发送验证码'}
              </button>
            </div>
          </div>
          <div className="pt-1">
            <button
              type="submit"
              disabled={bindingEmail}
              className="w-full py-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-medium disabled:opacity-50 transition-colors"
            >
              {bindingEmail ? '验证并绑定中…' : user.email ? '确认更换邮箱' : '确认绑定邮箱'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* ============================================================================
 * Tab 5: 我的 AI 对话（云端永久同步，一键唤醒小魄罗续聊）
 * ========================================================================== */
const AiChatsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [sessions, setSessions] = useState<MyChatSessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [timeFilter, setTimeFilter] = useState<SessionTimeFilter>('all');
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getMyChatSessions();
      setSessions(Array.isArray(data) ? data : []);
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载同步对话失败'), 'error');
        setSessions([]);
      }
    } finally {
      setLoading(false);
    }
  }, [onAuthError, showToast]);

  useEffect(() => {
    void fetchSessions();
  }, [fetchSessions]);

  const groups = useMemo(() => groupSessionsByTime(sessions, timeFilter), [sessions, timeFilter]);
  const visibleIds = useMemo(() => groups.flatMap((g) => g.items.map((i) => i.id)), [groups]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleResume = (session: MyChatSessionItem) => {
    window.dispatchEvent(
      new CustomEvent('poro-open-session', { detail: { sessionId: session.id } })
    );
    showToast(`已在小魄罗中恢复「${session.title || '未命名对话'}」`, 'success');
  };

  const handleDelete = async (session: MyChatSessionItem) => {
    const ok = await confirm({
      title: '删除同步 AI 对话',
      message: `确定要删除「${session.title || '未命名对话'}」吗？删除后跨设备历史记录将一并移除且无法恢复。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    setDeletingId(session.id);
    try {
      await deleteChatSession(session.id);
      setSessions((prev) => prev.filter((item) => item.id !== session.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(session.id);
        return next;
      });
      showToast('同步对话已删除', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '删除对话失败'), 'error');
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handleBatchDeleteSelected = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const ok = await confirm({
      title: '批量删除同步 AI 对话',
      message: `确定要删除已勾选的 ${ids.length} 条同步对话吗？删除后前后台关联记录与附件将一并清理且无法恢复。`,
      confirmText: `删除 ${ids.length} 条`,
      danger: true,
    });
    if (!ok) return;
    setBatchDeleting(true);
    try {
      const res = await batchDeleteChatSessions({
        session_ids: ids,
        tz_offset_minutes: getLocalTzOffsetMinutes(),
      });
      const deletedSet = new Set(res.deleted_ids);
      setSessions((prev) => prev.filter((item) => !deletedSet.has(item.id)));
      setSelectedIds(new Set());
      setBatchMode(false);
      showToast(res.message || `已批量删除 ${res.deleted_count} 条对话`, 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '批量删除失败'), 'error');
      }
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleBatchDeleteBucket = async (bucket: SessionBatchDeleteBucket, countHint?: number) => {
    const label = SESSION_BUCKET_LABELS[bucket];
    const ok = await confirm({
      title: `批量清理「${label}」`,
      message:
        countHint !== undefined
          ? `确定要批量删除「${label}」中的 ${countHint} 条同步对话吗？删除后无法恢复。`
          : `确定要批量清理「${label}」下的全部同步对话吗？删除后无法恢复。`,
      confirmText: '确认清理',
      danger: true,
    });
    if (!ok) return;
    setBatchDeleting(true);
    try {
      const res = await batchDeleteChatSessions({
        bucket,
        tz_offset_minutes: getLocalTzOffsetMinutes(),
      });
      const deletedSet = new Set(res.deleted_ids);
      setSessions((prev) => prev.filter((item) => !deletedSet.has(item.id)));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        deletedSet.forEach((id) => next.delete(id));
        return next;
      });
      showToast(res.message || `已清理 ${res.deleted_count} 条对话`, 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '批量清理失败'), 'error');
      }
    } finally {
      setBatchDeleting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              小魄罗 AI 同步对话
              <span className="ml-2 text-xs font-mono font-normal text-slate-400 tabular-nums">
                ({sessions.length})
              </span>
            </h2>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
              <Cloud className="w-3 h-3" />
              云端永久同步
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            默认按今天 / 近 7 天 / 近一个月 / 近一年归类展示，支持多选或按时间分组一键清理
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {sessions.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => void handleBatchDeleteBucket('empty_or_untitled')}
                disabled={batchDeleting}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-50 transition-colors"
              >
                清理无用空会话
              </button>
              <button
                type="button"
                onClick={() => {
                  setBatchMode((prev) => {
                    if (prev) setSelectedIds(new Set());
                    return !prev;
                  });
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  batchMode
                    ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                {batchMode ? '退出批量' : '批量管理'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void fetchSessions()}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {/* 时间范围筛选条 + 批量操作条 */}
      {sessions.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            {SESSION_FILTER_OPTIONS.map((opt) => {
              const active = timeFilter === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setTimeFilter(opt.key)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {batchMode && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {allVisibleSelected ? (
                  <CheckSquare className="w-3.5 h-3.5 text-sky-500" />
                ) : (
                  <Square className="w-3.5 h-3.5" />
                )}
                {allVisibleSelected ? '取消全选' : `全选当前 (${visibleIds.length})`}
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0 || batchDeleting}
                onClick={() => void handleBatchDeleteSelected()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium disabled:opacity-40 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                删除已选 ({selectedIds.size})
              </button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <ListSkeleton rows={3} />
      ) : sessions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2.5">
          <Bot className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">暂无同步的 AI 对话</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            点击页面角落的小魄罗发起提问，对话记录会自动永久同步到这里
          </p>
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('poro-ask', { detail: { question: '介绍一下本站最新 AI 热点与专栏内容' } })
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            立即唤醒小魄罗
          </button>
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-10 text-center space-y-2">
          <p className="text-sm text-slate-500 dark:text-slate-400">当前时间范围内没有同步对话</p>
          <button
            type="button"
            onClick={() => setTimeFilter('all')}
            className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
          >
            查看全部时间段
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => (
            <div key={group.key} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {group.label}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {group.items.length} 条
                  </span>
                </div>
                <button
                  type="button"
                  disabled={batchDeleting}
                  onClick={() => void handleBatchDeleteBucket(group.key, group.items.length)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  清空「{group.label}」
                </button>
              </div>
              {group.items.map((item) => {
                const tokens = item.last_context_tokens || 0;
                const pct = Math.min(100, Math.round((tokens / 500_000) * 100));
                const checked = selectedIds.has(item.id);
                const updatedDate = parseSessionDate(item.updated_at || item.created_at);
                return (
                  <div
                    key={item.id}
                    className={`cv-auto-compact rounded-xl border p-4 transition-colors ${
                      checked
                        ? 'border-sky-400 dark:border-sky-500/60 bg-sky-50/40 dark:bg-sky-500/10'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {batchMode && (
                          <button
                            type="button"
                            onClick={() => toggleSelect(item.id)}
                            aria-label={checked ? '取消选择' : '选择对话'}
                            className="mt-0.5 shrink-0 text-slate-400 hover:text-sky-600 dark:hover:text-sky-400"
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.title || '未命名对话'}
                            </h3>
                            {item.enable_thinking && (
                              <span className="px-1.5 py-0.5 rounded border border-indigo-200/80 dark:border-indigo-500/25 bg-indigo-50 dark:bg-indigo-500/10 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                                深度思考
                              </span>
                            )}
                            {item.enable_web_search && (
                              <span className="px-1.5 py-0.5 rounded border border-sky-200/80 dark:border-sky-500/25 bg-sky-50 dark:bg-sky-500/10 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                                联网搜索
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 flex-wrap text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>{item.message_count} 条消息</span>
                            <span className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="font-mono text-[11.5px]">
                              上下文 {formatCompactTokens(tokens)} / 500K ({pct}%)
                            </span>
                            <span className="text-slate-300 dark:text-slate-700">·</span>
                            <span>
                              更新于{' '}
                              {updatedDate
                                ? updatedDate.toLocaleString('zh-CN', {
                                    month: 'numeric',
                                    day: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : '刚刚'}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleResume(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          继续对话
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === item.id}
                          onClick={() => void handleDelete(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          删除
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {confirmDialog}
    </div>
  );
};

export default UserCenter;
