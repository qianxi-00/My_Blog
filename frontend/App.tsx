import React, { Suspense, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import { MotionRoot } from './components/motion/MotionRoot';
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

// Wave 5 公共页面与全局按需弹窗
const TechCompare = lazyWithRetry(() => import('./pages/TechCompare'));
const KnowledgeDeck = lazyWithRetry(() => import('./pages/KnowledgeDeck'));
const CustomDigest = lazyWithRetry(() => import('./pages/CustomDigest'));
const OfflineVaultModal = lazyOptional(() => import('./components/OfflineVaultModal'));
const CitationModal = lazyOptional(() => import('./components/CitationModal'));

// Wave 6 公共页面与全局按需弹窗
const TechRadar = lazyWithRetry(() => import('./pages/TechRadar'));
const PaperDeconstructor = lazyWithRetry(() => import('./pages/PaperDeconstructor'));
const TechGlossary = lazyWithRetry(() => import('./pages/TechGlossary'));
const SharePosterModal = lazyOptional(() => import('./components/SharePosterModal'));

// Wave 7 公共页面
const BenchmarkArena = lazyWithRetry(() => import('./pages/BenchmarkArena'));
const ResearchRoadmaps = lazyWithRetry(() => import('./pages/ResearchRoadmaps'));
const DiagramFormulaStudio = lazyWithRetry(() => import('./pages/DiagramFormulaStudio'));

// Wave 8 公共页面
const PaperExplorer = lazyWithRetry(() => import('./pages/PaperExplorer'));
const SystemsCalculator = lazyWithRetry(() => import('./pages/SystemsCalculator'));
const SeriesCollections = lazyWithRetry(() => import('./pages/SeriesCollections'));

// Wave 9 公共页面
const ResearchWorkspace = lazyWithRetry(() => import('./pages/ResearchWorkspace'));
const ModelInspector = lazyWithRetry(() => import('./pages/ModelInspector'));
const WeeklyBriefings = lazyWithRetry(() => import('./pages/WeeklyBriefings'));
const AboutPlatform = lazyWithRetry(() => import('./pages/AboutPlatform'));
const NotFoundPage = lazyWithRetry(() => import('./pages/NotFoundPage'));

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
      <MotionRoot>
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
                {/* Wave 22 语义路由别名静态重定向（置于 :id 动态路由之前，避免把 series 等误捕获为无效 ID） */}
                <Route path="/hotspots/series" element={<Navigate to="/collections" replace />} />
                <Route path="/articles/series" element={<Navigate to="/collections" replace />} />
                <Route path="/series" element={<Navigate to="/collections" replace />} />
                <Route path="/monographs" element={<Navigate to="/collections" replace />} />
                <Route path="/exam" element={<Navigate to="/deck?mode=exam" replace />} />
                <Route path="/quiz" element={<Navigate to="/deck?mode=quiz" replace />} />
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
                <Route path="radar" element={<TechRadar />} />
                <Route path="deconstruct" element={<PaperDeconstructor />} />
                <Route path="glossary" element={<TechGlossary />} />
                <Route path="benchmarks" element={<BenchmarkArena />} />
                <Route path="roadmaps" element={<ResearchRoadmaps />} />
                <Route path="studio" element={<DiagramFormulaStudio />} />
                <Route path="papers" element={<PaperExplorer />} />
                <Route path="calculators" element={<SystemsCalculator />} />
                <Route path="collections" element={<SeriesCollections />} />
                <Route path="workspace" element={<ResearchWorkspace />} />
                <Route path="inspector" element={<ModelInspector />} />
                <Route path="briefings" element={<WeeklyBriefings />} />
                <Route path="about" element={<AboutPlatform />} />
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
                <Route path="*" element={<NotFoundPage />} />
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
            </Routes>
            </Suspense>
            <KeyboardShortcutsModal />
            <Suspense fallback={null}>
              <OfflineVaultModal />
              <CitationModal />
              <SharePosterModal />
            </Suspense>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
      </MotionRoot>
    </ThemeProvider>
    </ErrorBoundary>
  );
};

export default App;
