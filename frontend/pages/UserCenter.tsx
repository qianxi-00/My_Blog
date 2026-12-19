/**
 * 前台个人中心工作台（需登录）
 * 顶部资料横幅（头像直传 + 角色/邮箱验证徽章 + 定制专属 RSS 订阅流直达 + 公开主页跳转）
 * + 7 大高内聚子模块页签（拆解自原 2,232 行单文件至 components/user/*）
 */
import React, { useCallback, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Bookmark,
  Bot,
  BrainCircuit,
  Camera,
  CheckCircle2,
  ExternalLink,
  FileText,
  MessageSquare,
  PenLine,
  Rss,
  Shield,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import Avatar from '../components/Avatar';
import { ProfileSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { useAuth } from '../contexts/AuthContext';
import { updateCurrentUser, uploadAvatar } from '../api/users';
import { errorText } from '../utils/errors';
import { usePageMeta } from '../utils/pageMeta';
import ArticlesTab from '../components/user/ArticlesTab';
import ThreadsTab from '../components/user/ThreadsTab';
import CollectionsTab from '../components/user/CollectionsTab';
import PromptsTab from '../components/user/PromptsTab';
import AiChatsTab from '../components/user/AiChatsTab';
import ProfileTab from '../components/user/ProfileTab';
import SecurityTab from '../components/user/SecurityTab';

type WorkspaceTab =
  | 'articles'
  | 'threads'
  | 'collections'
  | 'prompts'
  | 'ai-chats'
  | 'profile'
  | 'security';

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

const UserCenter: React.FC = () => {
  const { user, isAuthenticated, isLoading, refreshAdmin } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const rawTab = (searchParams.get('tab') || 'articles') as WorkspaceTab;
  const activeTab: WorkspaceTab = VALID_TABS.has(rawTab) ? rawTab : 'articles';
  const activeTabLabel =
    WORKSPACE_TABS.find((tab) => tab.id === activeTab)?.label || '个人中心';

  // 动态 SEO 标题（严格位于早返回之前）
  usePageMeta({
    title: user
      ? `${user.display_name || user.username} · ${activeTabLabel} · 个人中心 · DevLog`
      : '个人中心 · DevLog',
    description:
      '管理你在 DevLog 的原创投稿、极客社区帖子、云端收藏与点赞、精选 Prompt、AI 对话与账号安全，并一键直达个人第二大脑工作台。',
  });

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
        showToast(
          `头像上传失败：${errorText(error, '仅支持 ≤ 5MB 的 JPG/PNG/WebP/GIF')}`,
          'error'
        );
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
      <section className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 shadow-sm space-y-4">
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
              to="/workspace"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-indigo-200/90 dark:border-indigo-500/30 bg-indigo-50/75 hover:bg-indigo-100/80 dark:bg-indigo-500/10 dark:hover:bg-indigo-500/20 text-xs font-medium text-indigo-700 dark:text-indigo-300 transition-colors"
            >
              <BrainCircuit className="w-3.5 h-3.5" />
              <span>第二大脑工作台</span>
            </Link>
            <Link
              to="/digest"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-sky-200/90 dark:border-sky-500/30 bg-sky-50/70 hover:bg-sky-100/80 dark:bg-sky-500/10 dark:hover:bg-sky-500/20 text-xs font-medium text-sky-700 dark:text-sky-300 transition-colors"
            >
              <Rss className="w-3.5 h-3.5" />
              <span>定制我的专属 RSS</span>
            </Link>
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

        {/* 快捷中枢双卡：个人第二大脑工作台 + 专属高信噪比 RSS 订阅流 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          <Link
            to="/workspace"
            data-testid="usercenter-workspace-card"
            className="group flex items-center justify-between gap-3 rounded-xl border border-indigo-200/80 dark:border-indigo-500/25 bg-gradient-to-r from-indigo-50/80 via-sky-50/50 to-white dark:from-indigo-950/35 dark:via-slate-950/70 dark:to-slate-900 px-3.5 py-2.5 hover:border-indigo-400/80 dark:hover:border-indigo-400/60 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-indigo-100/90 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 shrink-0">
                <BrainCircuit className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                  个人第二大脑工作台（SM-2 复习 · 笔记 · 知识雷达）
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  聚合待复习闪卡、随文笔记、路线图下一讲、Prompt 派生库与 Obsidian 整库导出
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-300 shrink-0 group-hover:translate-x-0.5 transition-transform">
              前往 /workspace
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </Link>

          <Link
            to="/digest"
            className="group flex items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3.5 py-2.5 hover:border-sky-400/70 dark:hover:border-sky-500/50 transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-sky-100/80 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400 shrink-0">
                <Rss className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                  定制专属高信噪比 RSS / JSON Feed / OPML 订阅流
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  自由组合原创长文、5 大 AI 领域、教学专栏与反 Slop 质量分阈值，一键导入阅读器
                </div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 shrink-0 group-hover:translate-x-0.5 transition-transform">
              前往 /digest
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </Link>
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

export default UserCenter;
