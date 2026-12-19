import React, { Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { ToastProvider } from './components/Toast';
import PublicLayout from './layouts/PublicLayout';
import ErrorBoundary from './components/ErrorBoundary';
import RouteTransitionBar from './components/RouteTransitionBar';
import KeyboardShortcutsModal from './components/KeyboardShortcutsModal';
import { lazyOptional, lazyWithRetry } from './utils/lazyWithRetry';

// 路由级代码分割：33 个页面全部按需加载，避免首屏就下载整个 3MB 主包。
// AdminLayout 属后台壳，同样只在进后台时才拉取。
const AdminLayout = lazyWithRetry(() => import('./layouts/AdminLayout'));

// 公共页面
const Home = lazyWithRetry(() => import('./pages/Home'));
const ArticleList = lazyWithRetry(() => import('./pages/ArticleList'));
const ArticleDetail = lazyWithRetry(() => import('./pages/ArticleDetail'));
const Archives = lazyWithRetry(() => import('./pages/Archives'));
const KnowledgeConstellation = lazyWithRetry(() => import('./pages/KnowledgeConstellation'));
const Observatory = lazyWithRetry(() => import('./pages/Observatory'));
const CodeLab = lazyWithRetry(() => import('./pages/CodeLab'));
const PromptLibrary = lazyWithRetry(() => import('./pages/PromptLibrary'));
const PromptDetail = lazyWithRetry(() => import('./pages/PromptDetail'));
const Unsubscribe = lazyWithRetry(() => import('./pages/Unsubscribe'));
const ForumHome = lazyWithRetry(() => import('./pages/ForumHome'));
const ForumNewThread = lazyWithRetry(() => import('./pages/ForumNewThread'));
const ForumThreadDetail = lazyWithRetry(() => import('./pages/ForumThreadDetail'));
const HotspotsList = lazyWithRetry(() => import('./pages/HotspotsList'));
const HotspotDetail = lazyWithRetry(() => import('./pages/HotspotDetail'));
const AiHotHub = lazyWithRetry(() => import('./pages/AiHotHub'));
const AiDaily = lazyWithRetry(() => import('./pages/AiDaily'));
const AiWeekly = lazyWithRetry(() => import('./pages/AiWeekly'));
const Leaderboard = lazyWithRetry(() => import('./pages/Leaderboard'));
const AiResets = lazyWithRetry(() => import('./pages/AiResets'));
const Login = lazyWithRetry(() => import('./pages/Login'));
const Register = lazyWithRetry(() => import('./pages/Register'));
const ForgotPassword = lazyWithRetry(() => import('./pages/ForgotPassword'));
const UserCenter = lazyWithRetry(() => import('./pages/UserCenter'));
const AuthorPage = lazyWithRetry(() => import('./pages/AuthorPage'));
const WritePage = lazyWithRetry(() => import('./pages/WritePage'));

// Wave 5 跨分支零冲突懒加载：单分支缺省文件时 0 报错，合入兄弟分支后自动无缝激活
const WAVE5_PAGES = import.meta.glob<{ default: React.ComponentType }>(
  './pages/{TechCompare,KnowledgeDeck,CustomDigest}.tsx',
);
const WAVE5_MODALS = import.meta.glob<{ default: React.ComponentType }>(
  './components/{OfflineVaultModal,CitationModal}.tsx',
);

const createWave5PendingPage = (title: string, path: string): React.FC => () => (
  <div className="min-h-[60vh] flex items-center justify-center px-4 py-12">
    <div className="max-w-md w-full rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 dark:text-slate-500">
        {path}
      </div>
      <h1 className="text-lg font-bold text-slate-900 dark:text-white">{title}</h1>
      <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
        该模块正在集成上线中，稍后刷新即可访问完整功能。
      </p>
      <Link
        to="/"
        className="inline-flex items-center justify-center px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold no-underline hover:no-underline hover:opacity-90 transition-opacity"
      >
        返回首页
      </Link>
    </div>
  </div>
);

const resolveWave5Page = (
  key: string,
  title: string,
  routePath: string,
): React.ComponentType => {
  const loader = WAVE5_PAGES[key];
  if (!loader) return createWave5PendingPage(title, routePath);
  return lazyWithRetry(loader);
};

const resolveWave5Modal = (key: string): React.ComponentType => {
  const loader = WAVE5_MODALS[key];
  if (!loader) return () => null;
  return lazyOptional(loader);
};

const TechCompare = resolveWave5Page('./pages/TechCompare.tsx', '架构对决矩阵', '/compare');
const KnowledgeDeck = resolveWave5Page('./pages/KnowledgeDeck.tsx', '间隔重复闪卡', '/deck');
const CustomDigest = resolveWave5Page('./pages/CustomDigest.tsx', '定制 RSS 订阅', '/digest');
const OfflineVaultModal = resolveWave5Modal('./components/OfflineVaultModal.tsx');
const CitationModal = resolveWave5Modal('./components/CitationModal.tsx');

// 后台页面
const AdminDashboard = lazyWithRetry(() => import('./pages/AdminDashboard'));
const AdminLogin = lazyWithRetry(() => import('./pages/AdminLogin'));
const ArticleManager = lazyWithRetry(() => import('./pages/ArticleManager'));
const ArticleEditor = lazyWithRetry(() => import('./pages/ArticleEditor'));
const CommentManager = lazyWithRetry(() => import('./pages/CommentManager'));
const PromptManager = lazyWithRetry(() => import('./pages/PromptManager'));
const SubscriberManager = lazyWithRetry(() => import('./pages/SubscriberManager'));
const Settings = lazyWithRetry(() => import('./pages/Settings'));
const AdminProfile = lazyWithRetry(() => import('./pages/AdminProfile'));
const AgentChat = lazyWithRetry(() => import('./pages/AgentChat'));
const HotspotManager = lazyWithRetry(() => import('./pages/HotspotManager'));
const HotspotEditor = lazyWithRetry(() => import('./pages/HotspotEditor'));
const HotspotUploadPage = lazyWithRetry(() => import('./pages/HotspotUploadPage'));
const AdminAccounts = lazyWithRetry(() => import('./pages/AdminAccounts'));
const ForumManager = lazyWithRetry(() => import('./pages/ForumManager'));
const PipelineMonitor = lazyWithRetry(() => import('./pages/PipelineMonitor'));
const AdminOps = lazyWithRetry(() => import('./pages/AdminOps'));

// 路由切换 / 首次进入页面时的轻量占位：整页文字"加载中..."闪白难看，
// 十三期改成居中 mini spinner（不占满屏，和 page-enter 淡入衔接）
const RouteFallback: React.FC = () => (
  <div className="min-h-[60vh] flex items-center justify-center transition-colors">
    <svg className="w-7 h-7 text-primary-500 animate-spin" viewBox="0 0 24 24" fill="none" aria-label="加载中">
      <circle className="opacity-20" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-80" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
    </svg>
  </div>
);

/**
 * 十三期 B2：路由级切页归顶。全站原本没有 ScrollToTop（切页滚动位置保留），
 * 且 index.css 开着 scroll-behavior:smooth——必须用 'instant' 覆盖，
 * 否则归顶会被 smooth 拖成一段滑行动画。
 */
const ScrollToTop: React.FC = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
};

/**
 * Phase 3 历史 Hash 路由兼容跳转：
 * 拦截形如 `/#/hotspots/1059` 或 `#/articles/142` 的历史链接并 replace 为标准路径，
 * 同时完全放行页内 TOC 锚点（例如 `#section-1`，不以 `#/` 开头）。
 */
const HashRedirect: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const redirectIfLegacyHash = () => {
      const hash = window.location.hash || location.hash || '';
      if (hash.startsWith('#/')) {
        const target = hash.slice(1);
        if (target.startsWith('/')) {
          navigate(target, { replace: true });
        }
      }
    };

    redirectIfLegacyHash();
    window.addEventListener('hashchange', redirectIfLegacyHash);
    return () => window.removeEventListener('hashchange', redirectIfLegacyHash);
  }, [location.hash, navigate]);

  return null;
};

const App: React.FC = () => {
  return (
    <ErrorBoundary>
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <HashRedirect />
            <ScrollToTop />
            <RouteTransitionBar />
            <Suspense fallback={<RouteFallback />}>
            <Routes>
              {/* Public Routes */}
              <Route path="/" element={<PublicLayout />}>
                <Route index element={<Home />} />
                <Route path="articles" element={<ArticleList />} />
                <Route path="articles/:id" element={<ArticleDetail />} />
                <Route path="article/:slug" element={<ArticleDetail />} />
                <Route path="archives" element={<Archives />} />
                <Route path="constellation" element={<KnowledgeConstellation />} />
                <Route path="lab" element={<CodeLab />} />
                <Route path="observatory" element={<Observatory />} />
                <Route path="compare" element={<TechCompare />} />
                <Route path="deck" element={<KnowledgeDeck />} />
                <Route path="digest" element={<CustomDigest />} />
                <Route path="prompts" element={<PromptLibrary />} />
                <Route path="prompts/:id" element={<PromptDetail />} />
                <Route path="forum" element={<ForumHome />} />
                <Route path="forum/new" element={<ForumNewThread />} />
                <Route path="forum/threads/:id" element={<ForumThreadDetail />} />
                <Route path="hotspots" element={<HotspotsList />} />
                <Route path="aihot" element={<AiHotHub />} />
                <Route path="aihot/:tab" element={<AiHotHub />} />
                <Route path="ai-daily" element={<AiDaily />} />
                <Route path="ai-weekly" element={<AiWeekly />} />
                <Route path="leaderboard" element={<Leaderboard />} />
                <Route path="ai-resets" element={<AiResets />} />
                <Route path="hotspots/:id" element={<HotspotDetail />} />
                {/* 用户系统路由 */}
                <Route path="user" element={<UserCenter />} />
                <Route path="user/:username" element={<AuthorPage />} />
                <Route path="write" element={<WritePage />} />
              </Route>

              {/* Unsubscribe (独立页面，不使用 PublicLayout) */}
              <Route path="/unsubscribe/:token" element={<Unsubscribe />} />

              {/* Login / Register（独立全屏页面） */}
              <Route path="/login" element={<Login />} />
              <Route path="/register" element={<Register />} />
              <Route path="/forgot-password" element={<ForgotPassword />} />

              {/* Admin Login */}
              <Route path="/admin/login" element={<AdminLogin />} />

              {/* Admin Routes */}
              <Route path="/admin" element={<AdminLayout />}>
                <Route index element={<AdminDashboard />} />
                <Route path="profile" element={<AdminProfile />} />
                <Route path="posts" element={<ArticleManager />} />
                <Route path="posts/new" element={<ArticleEditor />} />
                <Route path="posts/:id/edit" element={<ArticleEditor />} />
                <Route path="comments" element={<CommentManager />} />
                <Route path="forum" element={<ForumManager />} />
                <Route path="users" element={<AdminAccounts />} />
                <Route path="prompts" element={<PromptManager />} />
                <Route path="subscribers" element={<SubscriberManager />} />
                <Route path="pipeline" element={<PipelineMonitor />} />
                <Route path="ai-agent" element={<AgentChat />} />
                <Route path="settings" element={<Settings />} />
                <Route path="ops" element={<AdminOps />} />
                <Route path="hotspots" element={<HotspotManager />} />
                <Route path="hotspots/upload" element={<HotspotUploadPage />} />
                <Route path="hotspots/:id/edit" element={<HotspotEditor />} />
                <Route path="hotspots/:id" element={<HotspotEditor />} />
              </Route>

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </Suspense>
            <KeyboardShortcutsModal />
            <Suspense fallback={null}>
              <OfflineVaultModal />
              <CitationModal />
            </Suspense>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
    </ErrorBoundary>
  );
};

export default App;
