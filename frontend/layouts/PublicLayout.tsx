import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import {
  Activity,
  BarChart3,
  BookA,
  BookMarked,
  Calculator,
  Download,
  FileCode2,
  Flame,
  FlaskConical,
  FolderKanban,
  Gauge,
  GitCompareArrows,
  Hash,
  Info,
  Keyboard,
  Layers,
  Library,
  Microscope,
  Network,
  Newspaper,
  Radar,
  Radio,
  RefreshCw,
  Route as RouteIcon,
  Rss,
  ScanSearch,
  Swords,
  Workflow,
  Zap,
} from 'lucide-react';
import { Icons } from '../components/Icons';
import { Button } from '../components/Shared';
import Avatar from '../components/Avatar';
import NotificationBell from '../components/NotificationBell';
import { useTheme } from '../contexts/ThemeContext';
import { useAuth } from '../contexts/AuthContext';
import { useMotion } from '../contexts/MotionContext';
import { MotionLevelButton } from '../components/motion/MotionLevelButton';
import { EASE_EDITORIAL, SPRING_BOUNCE, SPRING_PANEL, SPRING_TABS } from '../utils/motionTokens';
import { lazyOptional } from '../utils/lazyWithRetry';
import { SiteBootstrapProvider, useSiteBootstrap } from '../contexts/SiteBootstrapContext';
import { sendViewBeacon } from '../api/stats';
import { prefetchRoute, warmCommonPublicChunks } from '../utils/routePrefetch';
import { withViewTransition } from '../utils/viewTransitions';
import MobileBottomNav, { shouldHideMobileBottomNav } from '../components/MobileBottomNav';

// 桌宠懒加载；且内部 MarkdownContent 仅在打开聊天气泡时再按需加载，不占首屏带宽。
// 用 lazyOptional 而不是 lazy：它是纯装饰，加载失败必须当它不存在。
const DesktopPet = lazyOptional(() => import('../components/DesktopPet'));

// 全站命令面板：按需懒加载，零首屏开销
const CommandPalette = lazy(() => import('../components/CommandPalette'));

const AIHOT_SUB_ITEMS = [
  {
    label: '精选动态流',
    desc: 'AI 评分筛选与未读追踪',
    path: '/aihot/feed',
    icon: Radio,
  },
  {
    label: '48h 热点榜',
    desc: '多源交叉事件时间线',
    path: '/aihot/hot',
    icon: Flame,
  },
  {
    label: '主题追踪',
    desc: '公司模型与技术方向聚合',
    path: '/aihot/topics',
    icon: Hash,
  },
  {
    label: 'AI 日报与周月报',
    desc: '每日简报与周期深度回顾',
    path: '/aihot/digest',
    icon: Newspaper,
  },
  {
    label: '模型榜对比',
    desc: '开源/闭源多维参数与价格',
    path: '/aihot/leaderboard',
    icon: BarChart3,
  },
  {
    label: '额度重置监控',
    desc: '主流 AI 服务额度重置周期',
    path: '/aihot/resets',
    icon: RefreshCw,
  },
] as const;

const GEEK_LAB_SANDBOX_ITEMS = [
  {
    label: '个人科研工作台',
    desc: '书签收藏、阅读记录与学习进度',
    path: '/workspace',
    icon: FolderKanban,
  },
  {
    label: '算法显存沙盒',
    desc: 'Muon / GRPO / KV-Cache 实时仿真',
    path: '/lab',
    icon: FlaskConical,
  },
  {
    label: 'LLM 内部机制显微镜',
    desc: '分词、注意力权重与采样可视化',
    path: '/inspector',
    icon: Microscope,
  },
  {
    label: '系统与显存计算器',
    desc: '参数/KV-Cache/算力吞吐工程估算',
    path: '/calculators',
    icon: Calculator,
  },
  {
    label: '架构图与公式工坊',
    desc: 'Mermaid 矢量导出与 KaTeX 推导',
    path: '/studio',
    icon: Workflow,
  },
  {
    label: 'Prompt A/B 竞技场',
    desc: '双路流式盲测、Diff 与 SDK 生成',
    path: '/prompts',
    icon: Swords,
  },
] as const;

const GEEK_LAB_RESEARCH_ITEMS = [
  {
    label: '论文与代码探索器',
    desc: 'arXiv 脉冲与开源代码直达精读',
    path: '/papers',
    icon: FileCode2,
  },
  {
    label: '模型帕累托与显卡匹配',
    desc: '性能成本帕累托前沿与显存匹配',
    path: '/benchmarks',
    icon: Gauge,
  },
  {
    label: '架构对决矩阵',
    desc: '大模型与系统架构横向 PK',
    path: '/compare',
    icon: GitCompareArrows,
  },
  {
    label: 'AI 技术雷达与演进史',
    desc: '四象限技术成熟度与关键里程碑',
    path: '/radar',
    icon: Radar,
  },
  {
    label: '论文拆解与反 Slop 体检',
    desc: '流式审稿诊断与证据链拆解',
    path: '/deconstruct',
    icon: ScanSearch,
  },
  {
    label: 'AI 工程精读周刊',
    desc: '每周精选刊期归档与工程洞察',
    path: '/briefings',
    icon: BookMarked,
  },
] as const;

const GEEK_LAB_KNOWLEDGE_ITEMS = [
  {
    label: '技术专著书架',
    desc: '体系化专题合集与深度长文书架',
    path: '/collections',
    icon: Library,
  },
  {
    label: '六大通关路线图',
    desc: '原创长文 × 56 讲专栏技能树',
    path: '/roadmaps',
    icon: RouteIcon,
  },
  {
    label: '神经知识星图',
    desc: '知识拓扑图谱与 56 讲课程打卡',
    path: '/constellation',
    icon: Network,
  },
  {
    label: 'SM-2 记忆闪卡',
    desc: '间隔重复主动回忆核心概念复习',
    path: '/deck',
    icon: Layers,
  },
  {
    label: '核心概念词典',
    desc: '公式直觉与站内延伸阅读双向索引',
    path: '/glossary',
    icon: BookA,
  },
  {
    label: '透明观测台',
    desc: 'SAG2 语料指标与反 Slop 分布',
    path: '/observatory',
    icon: Activity,
  },
  {
    label: '专属订阅定制',
    desc: '高信噪比主题过滤与聚合推送',
    path: '/digest',
    icon: Rss,
  },
  {
    label: '关于与系统架构',
    desc: '站长自述、设计哲学与架构白皮书',
    path: '/about',
    icon: Info,
  },
] as const;

const GEEK_LAB_GROUPS = [
  { key: 'sandbox', title: '① 交互沙盒与计算器', items: GEEK_LAB_SANDBOX_ITEMS },
  { key: 'research', title: '② 评测、雷达与论文库', items: GEEK_LAB_RESEARCH_ITEMS },
  { key: 'knowledge', title: '③ 体系专著、星图与助记', items: GEEK_LAB_KNOWLEDGE_ITEMS },
] as const;

const GEEK_LAB_SUB_ITEMS = [
  ...GEEK_LAB_SANDBOX_ITEMS,
  ...GEEK_LAB_RESEARCH_ITEMS,
  ...GEEK_LAB_KNOWLEDGE_ITEMS,
] as const;

const PublicLayoutInner: React.FC = () => {
  const location = useLocation();
  const { theme, toggleTheme } = useTheme();
  const { user, isAuthenticated, isLoading, isAdmin, logout } = useAuth();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isMotionOff = effectiveLevel === 'off';
  const { settings } = useSiteBootstrap();

  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isAiHotMenuOpen, setIsAiHotMenuOpen] = useState(false);
  const [isGeekLabMenuOpen, setIsGeekLabMenuOpen] = useState(false);
  const [isCmdOpen, setIsCmdOpen] = useState(false);
  const [hasOpenedCmd, setHasOpenedCmd] = useState(false);
  const [showDesktopPet, setShowDesktopPet] = useState(false);

  const aiHotMenuRef = useRef<HTMLDivElement | null>(null);
  const aiHotHoverTimerRef = useRef<number | null>(null);
  const geekLabMenuRef = useRef<HTMLDivElement | null>(null);
  const geekLabHoverTimerRef = useRef<number | null>(null);

  // 浏览器空闲（或 1.2s 兜底）后挂载轻量桌宠并静默预热最高频的 3 个前台路由 Chunk
  useEffect(() => {
    const runIdle = () => {
      setShowDesktopPet(true);
      warmCommonPublicChunks();
    };
    const ric = (window as any).requestIdleCallback;
    if (typeof ric === 'function') {
      const handle = ric(runIdle, { timeout: 1500 });
      return () => (window as any).cancelIdleCallback?.(handle);
    }
    const timer = window.setTimeout(runIdle, 1200);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 12);
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // 全局 Cmd+K / Ctrl+K 与自定义事件打开全站搜索命令面板
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setHasOpenedCmd(true);
        setIsCmdOpen((prev) => !prev);
      }
    };
    const handleOpenEvent = () => {
      setHasOpenedCmd(true);
      setIsCmdOpen(true);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('cmd-palette-open', handleOpenEvent);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('cmd-palette-open', handleOpenEvent);
    };
  }, []);

  const lastTrackedPathRef = useRef<string>('');

  // 非文章/热点详情页通过轻量信标上报访问量与独立访客（详情页自身已发 article/hotspot 信标）
  useEffect(() => {
    const path = location.pathname;
    if (lastTrackedPathRef.current === path) return;
    lastTrackedPathRef.current = path;
    const isDetailPage =
      /^\/articles\/\d+/.test(path) ||
      /^\/article\/[^/]+/.test(path) ||
      /^\/hotspots\/\d+/.test(path);
    if (!isDetailPage) {
      sendViewBeacon('page', 1);
    }
  }, [location.pathname]);

  // 路由切换时关闭弹层
  useEffect(() => {
    setIsMobileMenuOpen(false);
    setIsAiHotMenuOpen(false);
    setIsGeekLabMenuOpen(false);
    setIsUserMenuOpen(false);
  }, [location.pathname]);

  // 点击外部或 Escape 关闭 AI 情报与极客实验室下拉
  useEffect(() => {
    if (!isAiHotMenuOpen && !isGeekLabMenuOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (aiHotMenuRef.current && !aiHotMenuRef.current.contains(event.target as Node)) {
        setIsAiHotMenuOpen(false);
      }
      if (geekLabMenuRef.current && !geekLabMenuRef.current.contains(event.target as Node)) {
        setIsGeekLabMenuOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsAiHotMenuOpen(false);
        setIsGeekLabMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [isAiHotMenuOpen, isGeekLabMenuOpen]);

  const openCommandPalette = () => {
    setHasOpenedCmd(true);
    setIsCmdOpen(true);
  };

  const openOfflineVault = () => {
    setIsGeekLabMenuOpen(false);
    setIsMobileMenuOpen(false);
    window.dispatchEvent(new CustomEvent('devlog:open-offline-vault'));
  };

  const openShortcutsHud = () => {
    setIsGeekLabMenuOpen(false);
    setIsMobileMenuOpen(false);
    window.dispatchEvent(new CustomEvent('devlog:open-shortcuts'));
  };

  const handleToggleTheme = () => {
    const nextDark = theme !== 'dark';
    void withViewTransition(() => {
      document.documentElement.classList.toggle('dark', nextDark);
      toggleTheme();
    });
  };

  const handleTogglePoro = () => {
    const win = window as Window & {
      __poroMounted?: boolean;
      __pendingPoroAction?: 'toggle' | 'open' | null;
    };
    if (win.__poroMounted) {
      window.dispatchEvent(new CustomEvent('poro-toggle'));
      return;
    }
    // DesktopPet 尚未挂载或仍在懒加载：记录待执行动作并立即触发挂载，保证首点必开抽屉
    win.__pendingPoroAction = 'open';
    setShowDesktopPet(true);
    window.setTimeout(() => {
      if (win.__pendingPoroAction && win.__poroMounted) {
        win.__pendingPoroAction = null;
        window.dispatchEvent(new CustomEvent('poro-toggle'));
      }
    }, 220);
  };

  const hideMobileBottomNav = shouldHideMobileBottomNav(location.pathname);

  const openAiHotHover = () => {
    if (aiHotHoverTimerRef.current) {
      window.clearTimeout(aiHotHoverTimerRef.current);
      aiHotHoverTimerRef.current = null;
    }
    prefetchRoute('/aihot');
    setIsGeekLabMenuOpen(false);
    setIsAiHotMenuOpen(true);
  };

  const closeAiHotHover = () => {
    if (aiHotHoverTimerRef.current) {
      window.clearTimeout(aiHotHoverTimerRef.current);
    }
    aiHotHoverTimerRef.current = window.setTimeout(() => {
      setIsAiHotMenuOpen(false);
    }, 120);
  };

  const openGeekLabHover = () => {
    if (geekLabHoverTimerRef.current) {
      window.clearTimeout(geekLabHoverTimerRef.current);
      geekLabHoverTimerRef.current = null;
    }
    setIsAiHotMenuOpen(false);
    setIsGeekLabMenuOpen(true);
  };

  const closeGeekLabHover = () => {
    if (geekLabHoverTimerRef.current) {
      window.clearTimeout(geekLabHoverTimerRef.current);
    }
    geekLabHoverTimerRef.current = window.setTimeout(() => {
      setIsGeekLabMenuOpen(false);
    }, 120);
  };

  const isAiHotActive =
    location.pathname.startsWith('/aihot') ||
    location.pathname.startsWith('/ai-daily') ||
    location.pathname.startsWith('/ai-weekly') ||
    location.pathname.startsWith('/leaderboard') ||
    location.pathname.startsWith('/ai-resets');

  const isGeekLabActive = GEEK_LAB_SUB_ITEMS.some(
    (item) =>
      item.path !== '/prompts' &&
      (location.pathname === item.path || location.pathname.startsWith(`${item.path}/`)),
  );

  const isRouteActive = (path: string) => {
    if (path === '/') return location.pathname === '/';
    return location.pathname === path || location.pathname.startsWith(`${path}/`);
  };

  const handleLogout = async () => {
    setIsUserMenuOpen(false);
    setIsMobileMenuOpen(false);
    await logout();
  };

  const navItemClass = (active: boolean) =>
    `relative inline-flex items-center gap-1 px-2 xl:px-2.5 py-1.5 rounded-lg text-sm font-medium whitespace-nowrap shrink-0 transition-colors duration-150 no-underline hover:no-underline ${
      active
        ? 'text-slate-900 dark:text-white'
        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/60 dark:hover:bg-slate-800/50'
    }`;

  const renderNavPill = (active: boolean) =>
    active ? (
      <m.span
        layoutId={allowSpringLayout ? 'public-nav-pill' : undefined}
        transition={isMotionOff ? { duration: 0 } : SPRING_TABS}
        aria-hidden="true"
        className="absolute inset-0 rounded-lg bg-slate-100/95 dark:bg-slate-800/95 border border-slate-200/70 dark:border-slate-700/60"
      />
    ) : null;

  const dropdownMotionProps = {
    initial: isMotionOff ? false : { opacity: 0, y: -6, scale: 0.98 },
    animate: { opacity: 1, y: 0, scale: 1 },
    exit: isMotionOff
      ? { opacity: 0, transition: { duration: 0 } }
      : { opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.12, ease: EASE_EDITORIAL } },
    transition: isMotionOff ? { duration: 0 } : SPRING_PANEL,
  };

  return (
    <div className="min-h-screen flex flex-col relative max-w-full overflow-x-clip bg-slate-50/50 dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* 无障碍键盘直达主内容锚点（Tab 聚焦可见，零视觉干扰） */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-slate-900 focus:text-white dark:focus:bg-white dark:focus:text-slate-900 focus:text-sm focus:font-semibold focus:shadow-xl focus:outline-none focus:ring-2 focus:ring-primary-500"
      >
        跳至主要内容
      </a>

      {/* 极克制顶部中性微光（零紫青渐变） */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(ellipse_70%_40%_at_50%_0%,rgba(14,165,233,0.045),transparent_68%)] dark:bg-[radial-gradient(ellipse_70%_40%_at_50%_0%,rgba(14,165,233,0.06),transparent_68%)]"
      />

      <header
        className={`fixed top-0 w-full z-50 transition-[background-color,border-color,box-shadow] duration-150 ${
          isScrolled
            ? 'bg-white/[0.97] dark:bg-slate-950/[0.97] border-b border-slate-200/90 dark:border-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
            : 'bg-white/[0.92] dark:bg-slate-950/[0.92] border-b border-slate-200/60 dark:border-slate-800/70'
        }`}
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 gap-2 sm:gap-3">
            {/* Brand Logo */}
            <Link
              to="/"
              className="flex items-center gap-2 sm:gap-2.5 min-w-0 shrink group no-underline hover:no-underline"
            >
              <div className="w-8 h-8 shrink-0 rounded-lg bg-slate-900 dark:bg-white flex items-center justify-center border border-slate-900 dark:border-white transition-transform duration-150 group-hover:scale-[1.03]">
                <Icons.Bot className="w-4 h-4 text-white dark:text-slate-900" />
              </div>
              <span className="text-[15px] sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white max-w-[120px] sm:max-w-none truncate">
                {settings?.site_title || '千禧的个人博客'}
                <span className="text-primary-500">.</span>
              </span>
            </Link>

            {/* Desktop Nav（悬停/聚焦即并发预取 Chunk + 首屏数据） */}
            <nav className="hidden lg:flex items-center gap-0.5 xl:gap-1" aria-label="主导航">
              <Link to="/" className={navItemClass(isRouteActive('/'))}>
                {renderNavPill(isRouteActive('/'))}
                <span className="relative z-10">首页</span>
              </Link>
              <Link
                to="/articles"
                onMouseEnter={() => prefetchRoute('/articles')}
                onFocus={() => prefetchRoute('/articles')}
                className={navItemClass(isRouteActive('/articles'))}
              >
                {renderNavPill(isRouteActive('/articles'))}
                <span className="relative z-10">文章</span>
              </Link>
              <Link
                to="/hotspots"
                onMouseEnter={() => prefetchRoute('/hotspots')}
                onFocus={() => prefetchRoute('/hotspots')}
                className={navItemClass(isRouteActive('/hotspots'))}
              >
                {renderNavPill(isRouteActive('/hotspots'))}
                <span className="relative z-10">热点</span>
              </Link>

              {/* AI 情报中心下拉菜单 */}
              <div
                ref={aiHotMenuRef}
                className="relative"
                onMouseEnter={openAiHotHover}
                onMouseLeave={closeAiHotHover}
              >
                <div className="inline-flex items-center">
                  <Link
                    to="/aihot"
                    onFocus={() => prefetchRoute('/aihot')}
                    className={`${navItemClass(isAiHotActive)} pr-1.5`}
                    aria-expanded={isAiHotMenuOpen}
                    aria-haspopup="menu"
                  >
                    {renderNavPill(isAiHotActive)}
                    <span className="relative z-10">AI 情报</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setIsAiHotMenuOpen((prev) => !prev);
                      }}
                      aria-label="展开 AI 情报子菜单"
                      className="relative z-10 p-0.5 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition-colors"
                    >
                      <Icons.ChevronDown
                        className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                          isAiHotMenuOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  </Link>
                </div>

                <AnimatePresence>
                {isAiHotMenuOpen && (
                  <m.div
                    key="aihot-dropdown"
                    role="menu"
                    {...dropdownMotionProps}
                    className="absolute left-0 top-full pt-2 z-50 w-[340px] origin-top-left"
                  >
                    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl p-2 space-y-0.5">
                      {AIHOT_SUB_ITEMS.map((sub) => {
                        const SubIcon = sub.icon;
                        const subActive = location.pathname === sub.path;
                        return (
                          <Link
                            key={sub.path}
                            to={sub.path}
                            role="menuitem"
                            onClick={() => setIsAiHotMenuOpen(false)}
                            className={`flex items-start gap-3 px-3 py-2 rounded-lg transition-colors no-underline hover:no-underline ${
                              subActive
                                ? 'bg-primary-50/80 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300'
                                : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/80'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-7 h-7 rounded-md border flex items-center justify-center shrink-0 ${
                                subActive
                                  ? 'border-primary-200 dark:border-primary-500/30 bg-white dark:bg-slate-900 text-primary-600 dark:text-primary-400'
                                  : 'border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              <SubIcon className="w-3.5 h-3.5" />
                            </span>
                            <div className="min-w-0">
                              <div className="text-sm font-medium leading-tight">{sub.label}</div>
                              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                {sub.desc}
                              </div>
                            </div>
                          </Link>
                        );
                      })}
                    </div>
                  </m.div>
                )}
                </AnimatePresence>
              </div>

              {/* 极客实验室超级菜单（DevLog Research OS 三栏分组 + 离线仓 & 快捷键 HUD） */}
              <div
                ref={geekLabMenuRef}
                className="relative"
                onMouseEnter={openGeekLabHover}
                onMouseLeave={closeGeekLabHover}
              >
                <button
                  type="button"
                  onClick={() => setIsGeekLabMenuOpen((prev) => !prev)}
                  aria-expanded={isGeekLabMenuOpen}
                  aria-haspopup="menu"
                  className={`${navItemClass(isGeekLabActive)} pr-1.5`}
                >
                  {renderNavPill(isGeekLabActive)}
                  <Zap className="relative z-10 w-3.5 h-3.5 text-primary-500 shrink-0" />
                  <span className="relative z-10">极客实验室</span>
                  <Icons.ChevronDown
                    className={`relative z-10 w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                      isGeekLabMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <AnimatePresence>
                {isGeekLabMenuOpen && (
                  <m.div
                    key="geeklab-dropdown"
                    role="menu"
                    {...dropdownMotionProps}
                    className="absolute left-1/2 -translate-x-1/2 top-full pt-2 z-50 w-[840px] xl:w-[920px] max-w-[calc(100vw-2rem)] origin-top"
                  >
                    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden">
                      <div className="grid grid-cols-3 divide-x divide-slate-100 dark:divide-slate-800">
                        {GEEK_LAB_GROUPS.map((group) => (
                          <div key={group.key} className="p-2.5 space-y-0.5 min-w-0">
                            <div className="px-2.5 pt-1 pb-1.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400 tracking-wide truncate">
                              {group.title}
                            </div>
                            {group.items.map((sub) => {
                              const SubIcon = sub.icon;
                              const subActive =
                                location.pathname === sub.path ||
                                location.pathname.startsWith(`${sub.path}/`);
                              return (
                                <Link
                                  key={sub.path}
                                  to={sub.path}
                                  role="menuitem"
                                  onClick={() => setIsGeekLabMenuOpen(false)}
                                  className={`flex items-start gap-2.5 px-2.5 py-1.5 rounded-lg transition-colors no-underline hover:no-underline ${
                                    subActive
                                      ? 'bg-primary-50/80 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300'
                                      : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/80'
                                  }`}
                                >
                                  <span
                                    className={`mt-0.5 w-7 h-7 rounded-md border flex items-center justify-center shrink-0 ${
                                      subActive
                                        ? 'border-primary-200 dark:border-primary-500/30 bg-white dark:bg-slate-900 text-primary-600 dark:text-primary-400'
                                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500 dark:text-slate-400'
                                    }`}
                                  >
                                    <SubIcon className="w-3.5 h-3.5" />
                                  </span>
                                  <div className="min-w-0">
                                    <div className="text-[13px] font-medium leading-tight truncate">
                                      {sub.label}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                      {sub.desc}
                                    </div>
                                  </div>
                                </Link>
                              );
                            })}
                          </div>
                        ))}
                      </div>

                      <div className="border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 px-3 py-2 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500 truncate">
                          DevLog Research OS · 二十大研究操作系统
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            role="menuitem"
                            onClick={openOfflineVault}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                            <span>离线阅读仓</span>
                            <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[10px] font-mono text-slate-400 shrink-0">
                              o
                            </kbd>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={openShortcutsHud}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/40 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                          >
                            <Keyboard className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                            <span>快捷键</span>
                            <kbd className="px-1 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-[10px] font-mono text-slate-400 shrink-0">
                              ?
                            </kbd>
                          </button>
                        </div>
                      </div>
                    </div>
                  </m.div>
                )}
                </AnimatePresence>
              </div>

              <Link
                to="/prompts"
                onMouseEnter={() => prefetchRoute('/prompts')}
                onFocus={() => prefetchRoute('/prompts')}
                className={navItemClass(isRouteActive('/prompts'))}
              >
                {renderNavPill(isRouteActive('/prompts'))}
                <span className="relative z-10">提示词</span>
              </Link>
              <Link
                to="/forum"
                onMouseEnter={() => prefetchRoute('/forum')}
                onFocus={() => prefetchRoute('/forum')}
                className={navItemClass(isRouteActive('/forum'))}
              >
                {renderNavPill(isRouteActive('/forum'))}
                <span className="relative z-10">论坛</span>
              </Link>
              <Link
                to="/archives"
                onMouseEnter={() => prefetchRoute('/archives')}
                onFocus={() => prefetchRoute('/archives')}
                className={navItemClass(isRouteActive('/archives'))}
              >
                {renderNavPill(isRouteActive('/archives'))}
                <span className="relative z-10">归档</span>
              </Link>
            </nav>

            {/* Right Actions */}
            <div className="flex items-center gap-1 sm:gap-2 shrink-0">
              {/* Desktop 『我的工作台』快捷胶囊 */}
              <Link
                to="/workspace"
                data-testid="header-workspace-pill"
                aria-label="我的工作台"
                title="个人科研工作台 (g → y)"
                onMouseEnter={() => prefetchRoute('/workspace')}
                onFocus={() => prefetchRoute('/workspace')}
                className={`hidden xl:inline-flex items-center gap-1.5 h-9 px-2.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 no-underline hover:no-underline transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 ${
                  isRouteActive('/workspace')
                    ? 'border-primary-300 dark:border-primary-500/40 bg-primary-50/90 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300'
                    : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 hover:bg-white dark:hover:bg-slate-800/90 hover:border-primary-300 dark:hover:border-primary-500/40 text-slate-700 dark:text-slate-200'
                }`}
              >
                <FolderKanban className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                <span>我的工作台</span>
              </Link>

              {/* Desktop Cmd+K Search Trigger */}
              <button
                type="button"
                onClick={openCommandPalette}
                aria-label="打开全站搜索 (Cmd+K)"
                className="hidden sm:inline-flex items-center justify-between gap-2 xl:gap-2.5 h-9 w-36 xl:w-40 px-2.5 xl:px-3 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 hover:bg-white dark:hover:bg-slate-800/90 hover:border-slate-300 dark:hover:border-slate-700 text-slate-500 dark:text-slate-400 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40"
              >
                <span className="inline-flex items-center gap-2 truncate">
                  <Icons.Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="truncate">搜索全站...</span>
                </span>
                <kbd className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-950 text-[10px] font-medium text-slate-400 dark:text-slate-400">
                  ⌘K
                </kbd>
              </button>

              {/* Mobile Search Trigger */}
              <button
                type="button"
                className="sm:hidden flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
                onClick={openCommandPalette}
                title="搜索全站"
                aria-label="搜索全站"
              >
                <Icons.Search className="w-[18px] h-[18px]" />
              </button>

              {/* Mobile AI 助手（小魄罗）快捷入口：移动端隐藏左下角浮球，改从顶栏一键唤起底抽屉 */}
              <button
                type="button"
                onTouchStart={() => setShowDesktopPet(true)}
                onClick={handleTogglePoro}
                className="md:hidden relative flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40"
                title="小魄罗 AI 助手"
                aria-label="打开小魄罗 AI 助手"
              >
                <Icons.Bot className="w-[17px] h-[17px]" />
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-slate-950"
                />
              </button>

              {/* Notification Bell (authenticated only) */}
              {!isLoading && isAuthenticated && user && <NotificationBell />}

              {/* Motion Level Toggle (Alt+M) */}
              <MotionLevelButton />

              {/* Theme Toggle (with GPU View Transitions & spring icon swap) */}
              <button
                type="button"
                onClick={handleToggleTheme}
                className="flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40"
                title={theme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
                aria-label={theme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
              >
                <AnimatePresence mode="wait" initial={false}>
                  <m.span
                    key={theme}
                    initial={isMotionOff ? false : { rotate: -60, scale: 0.65, opacity: 0 }}
                    animate={{ rotate: 0, scale: 1, opacity: 1 }}
                    exit={isMotionOff ? undefined : { rotate: 60, scale: 0.65, opacity: 0 }}
                    transition={isMotionOff ? { duration: 0 } : SPRING_BOUNCE}
                    className="inline-flex items-center justify-center"
                  >
                    {theme === 'dark' ? (
                      <Icons.Sun className="w-[18px] h-[18px]" />
                    ) : (
                      <Icons.Moon className="w-[18px] h-[18px]" />
                    )}
                  </m.span>
                </AnimatePresence>
              </button>

              {/* User Menu / Login Entry */}
              {isLoading ? (
                <Link to="/login" className="hidden sm:inline-flex no-underline hover:no-underline">
                  <Button size="sm" variant="ghost">
                    <Icons.User className="w-4 h-4" />
                  </Button>
                </Link>
              ) : isAuthenticated && user ? (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                    className="flex items-center justify-center gap-1.5 p-1 sm:pr-2 rounded-lg border border-transparent hover:border-slate-200/80 dark:hover:border-slate-800 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition-colors"
                    title="账号菜单"
                    aria-label="账号菜单"
                    aria-expanded={isUserMenuOpen}
                  >
                    <Avatar
                      name={user.display_name || user.username}
                      avatarUrl={user.avatar_url}
                      className="w-7 h-7 text-xs"
                    />
                    <Icons.ChevronDown
                      className={`hidden sm:block w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                        isUserMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {isUserMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setIsUserMenuOpen(false)} />
                      <div className="absolute right-0 top-full mt-2 z-20 w-48 bg-white dark:bg-slate-900 rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-xl py-1.5">
                        <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 mb-1">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {user.display_name || user.username}
                          </p>
                          <p className="text-xs text-slate-400 dark:text-slate-500 truncate">
                            @{user.username}
                          </p>
                        </div>
                        <Link
                          to="/user"
                          onClick={() => setIsUserMenuOpen(false)}
                          className="block px-3.5 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
                        >
                          我的主页
                        </Link>
                        <Link
                          to="/write"
                          onClick={() => setIsUserMenuOpen(false)}
                          className="block px-3.5 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
                        >
                          写文章
                        </Link>
                        {isAdmin && (
                          <Link
                            to="/admin"
                            onClick={() => setIsUserMenuOpen(false)}
                            className="block px-3.5 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
                          >
                            管理后台
                          </Link>
                        )}
                        <div className="border-t border-slate-100 dark:border-slate-800 my-1" />
                        <button
                          type="button"
                          onClick={handleLogout}
                          className="block w-full text-left px-3.5 py-2 text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-rose-600 dark:hover:text-rose-400 transition-colors"
                        >
                          退出登录
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="hidden sm:flex items-center gap-1.5">
                  <Link to="/login" className="no-underline hover:no-underline">
                    <Button size="sm" variant="ghost">
                      登录
                    </Button>
                  </Link>
                  <Link to="/register" className="no-underline hover:no-underline">
                    <Button size="sm">注册</Button>
                  </Link>
                </div>
              )}

              {/* Mobile Hamburger */}
              <button
                type="button"
                className="lg:hidden flex items-center justify-center w-9 h-9 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                aria-label={isMobileMenuOpen ? '关闭菜单' : '打开菜单'}
                aria-expanded={isMobileMenuOpen}
              >
                {isMobileMenuOpen ? <Icons.X className="w-5 h-5" /> : <Icons.Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Drawer */}
        {isMobileMenuOpen && (
          <div className="lg:hidden bg-white dark:bg-slate-950 border-b border-slate-200/80 dark:border-slate-800 px-4 py-4 space-y-1.5 shadow-xl max-h-[80vh] overflow-y-auto">
            <Link
              to="/workspace"
              onClick={() => setIsMobileMenuOpen(false)}
              className={`flex items-center justify-between gap-2 py-2.5 px-3 rounded-xl border text-sm font-semibold no-underline hover:no-underline transition-colors mb-1 ${
                isRouteActive('/workspace')
                  ? 'border-primary-300 dark:border-primary-500/40 bg-primary-50/90 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300'
                  : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 text-slate-800 dark:text-slate-100'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <FolderKanban className="w-4 h-4 text-primary-500 shrink-0" />
                <span className="truncate">我的工作台</span>
              </span>
              <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500 shrink-0">
                g → y
              </span>
            </Link>
            {[
              { label: '首页', path: '/' },
              { label: '文章', path: '/articles' },
              { label: '热点', path: '/hotspots' },
            ].map((link) => (
              <Link
                key={link.path}
                to={link.path}
                className={`block py-2.5 px-3 rounded-lg text-sm font-medium no-underline hover:no-underline transition-colors ${
                  isRouteActive(link.path)
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                }`}
                onClick={() => setIsMobileMenuOpen(false)}
              >
                {link.label}
              </Link>
            ))}

            {/* AI 情报分组 */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-2.5 space-y-2 my-1">
              <Link
                to="/aihot"
                onClick={() => setIsMobileMenuOpen(false)}
                className="flex items-center justify-between px-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 no-underline hover:no-underline"
              >
                <span>AI 情报中心</span>
                <Icons.ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </Link>
              <div className="grid grid-cols-2 gap-1.5">
                {AIHOT_SUB_ITEMS.map((sub) => {
                  const SubIcon = sub.icon;
                  return (
                    <Link
                      key={sub.path}
                      to={sub.path}
                      onClick={() => setIsMobileMenuOpen(false)}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 no-underline hover:no-underline transition-colors"
                    >
                      <SubIcon className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                      <span className="truncate">{sub.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>

            {/* 极客实验室分组（DevLog Research OS 三组） */}
            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-2.5 space-y-2 my-1">
              <div className="flex items-center justify-between px-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <span className="inline-flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 text-primary-500" />
                  极客实验室
                </span>
                <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                  20 模块 + 工具
                </span>
              </div>
              <div className="space-y-2">
                {GEEK_LAB_GROUPS.map((group) => (
                  <React.Fragment key={group.key}>
                    <div className="px-1 pt-0.5 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                      {group.title}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {group.items.map((sub) => {
                        const SubIcon = sub.icon;
                        return (
                          <Link
                            key={sub.path}
                            to={sub.path}
                            onClick={() => setIsMobileMenuOpen(false)}
                            className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 no-underline hover:no-underline transition-colors min-w-0"
                          >
                            <SubIcon className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                            <span className="truncate">{sub.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </React.Fragment>
                ))}
                <div className="grid grid-cols-2 gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={openOfflineVault}
                    className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 transition-colors min-w-0"
                  >
                    <Download className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                    <span className="truncate">离线阅读仓</span>
                  </button>
                  <button
                    type="button"
                    onClick={openShortcutsHud}
                    className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 transition-colors min-w-0"
                  >
                    <Keyboard className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                    <span className="truncate">快捷键 ?</span>
                  </button>
                </div>
              </div>
            </div>

            {[
              { label: '提示词', path: '/prompts' },
              { label: '论坛', path: '/forum' },
              { label: '归档', path: '/archives' },
            ].map((link) => (
              <Link
                key={link.path}
                to={link.path}
                className={`block py-2.5 px-3 rounded-lg text-sm font-medium no-underline hover:no-underline transition-colors ${
                  isRouteActive(link.path)
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                }`}
                onClick={() => setIsMobileMenuOpen(false)}
              >
                {link.label}
              </Link>
            ))}

            <div className="border-t border-slate-200/80 dark:border-slate-800 my-2 pt-2.5 space-y-1">
              {isAuthenticated && user ? (
                <>
                  <div className="flex items-center gap-3 px-3 py-2">
                    <Avatar
                      name={user.display_name || user.username}
                      avatarUrl={user.avatar_url}
                      className="w-8 h-8 text-xs"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {user.display_name || user.username}
                      </p>
                      <p className="text-xs text-slate-400 dark:text-slate-500 truncate">
                        @{user.username}
                      </p>
                    </div>
                  </div>
                  <Link
                    to="/user"
                    className="block py-2 px-3 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 rounded-lg no-underline hover:no-underline"
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    我的主页
                  </Link>
                  <Link
                    to="/write"
                    className="block py-2 px-3 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 rounded-lg no-underline hover:no-underline"
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    写文章
                  </Link>
                  {isAdmin && (
                    <Link
                      to="/admin"
                      className="block py-2 px-3 text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900 rounded-lg no-underline hover:no-underline"
                      onClick={() => setIsMobileMenuOpen(false)}
                    >
                      管理后台
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="block w-full text-left py-2 px-3 text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-slate-50 dark:hover:bg-slate-900 rounded-lg"
                  >
                    退出登录
                  </button>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <Link
                    to="/login"
                    className="no-underline hover:no-underline"
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    <Button variant="outline" className="w-full">
                      登录
                    </Button>
                  </Link>
                  <Link
                    to="/register"
                    className="no-underline hover:no-underline"
                    onClick={() => setIsMobileMenuOpen(false)}
                  >
                    <Button className="w-full">注册</Button>
                  </Link>
                </div>
              )}
            </div>
          </div>
        )}
      </header>

      <main id="main-content" tabIndex={-1} className="flex-grow pt-16 min-w-0 max-w-full focus:outline-none">
        {/* 路由切换焦距上浮入场：/aihot/* 子视图共享外层容器，由 AiHotHub 内部执行 tab-enter，避免顶部标签栏闪烁 */}
        <div
          key={location.pathname.startsWith('/aihot') ? '/aihot' : location.pathname}
          className="page-enter min-w-0 max-w-full"
        >
          <Outlet />
        </div>
      </main>

      <footer
        className={`bg-white dark:bg-slate-950 border-t border-slate-200/80 dark:border-slate-800 mt-auto transition-colors ${
          hideMobileBottomNav
            ? 'pb-24 md:pb-20'
            : 'pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-20'
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-5">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white">
                  {settings?.site_title || '千禧的个人博客'}
                  <span className="text-primary-500">.</span>
                </span>
                <span className="text-[11px] font-medium px-1.5 py-0.5 rounded border border-slate-200/80 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-500 dark:text-slate-400 tabular-nums">
                  v2.0
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {settings?.site_description || '专注 AI 大模型研发、论文精读与工程实践'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              <Link
                to="/constellation"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                神经星图
              </Link>
              <Link
                to="/lab"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                实验室
              </Link>
              <Link
                to="/compare"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                架构对决
              </Link>
              <Link
                to="/deck"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                记忆闪卡
              </Link>
              <Link
                to="/observatory"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                工程观测台
              </Link>
              <Link
                to="/digest"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                定制 RSS
              </Link>
              <Link
                to="/radar"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                技术雷达
              </Link>
              <Link
                to="/deconstruct"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                论文拆解
              </Link>
              <Link
                to="/glossary"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                概念词典
              </Link>
              <Link
                to="/roadmaps"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                通关路线图
              </Link>
              <Link
                to="/benchmarks"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                帕累托榜
              </Link>
              <Link
                to="/studio"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                图与公式工坊
              </Link>
              <Link
                to="/papers"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                论文代码库
              </Link>
              <Link
                to="/calculators"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                系统计算器
              </Link>
              <Link
                to="/collections"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                专著书架
              </Link>
              <Link
                to="/workspace"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                科研工作台
              </Link>
              <Link
                to="/inspector"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                机制显微镜
              </Link>
              <Link
                to="/briefings"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                精读周刊
              </Link>
              <Link
                to="/about"
                className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
              >
                关于与架构
              </Link>
              {(settings?.contact?.github ||
                settings?.contact?.bilibili ||
                settings?.contact?.email ||
                settings?.contact?.wechat ||
                settings?.contact?.qq ||
                settings?.contact?.douyin) && (
                <span className="w-px h-3 bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
              )}
              {settings?.contact?.github && (
                <a
                  href={settings.contact.github}
                  className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  GitHub
                </a>
              )}
              {settings?.contact?.bilibili && (
                <a
                  href={settings.contact.bilibili}
                  className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Bilibili
                </a>
              )}
              {settings?.contact?.email && (
                <a
                  href={`mailto:${settings.contact.email}`}
                  className="text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors"
                  title={settings.contact.email}
                >
                  Email
                </a>
              )}
              {settings?.contact?.wechat && (
                <span
                  className="text-slate-500 dark:text-slate-400 select-all"
                  title={`微信号：${settings.contact.wechat}`}
                >
                  微信 {settings.contact.wechat}
                </span>
              )}
              {settings?.contact?.qq && (
                <span
                  className="text-slate-500 dark:text-slate-400 select-all tabular-nums"
                  title={`QQ：${settings.contact.qq}`}
                >
                  QQ {settings.contact.qq}
                </span>
              )}
              {settings?.contact?.douyin && (
                <span
                  className="text-slate-500 dark:text-slate-400 select-all"
                  title={`抖音号：${settings.contact.douyin}`}
                >
                  抖音 {settings.contact.douyin}
                </span>
              )}
            </div>
          </div>

          {/* 2026 AI-Native 开放知识协议矩阵条（RSS / Atom / JSON Feed / Sitemap / llms / AI Manifest + 快捷键提示） */}
          <div
            aria-label="开放知识协议"
            className="mt-6 pt-4 border-t border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 text-[11px] text-slate-500 dark:text-slate-400"
          >
            <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
              <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400 dark:text-slate-500 mr-1 shrink-0">
                开放协议
              </span>
              <a
                href="/feed.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors font-mono whitespace-nowrap"
              >
                <Rss className="w-3 h-3 text-primary-500 shrink-0" aria-hidden="true" />
                RSS
              </a>
              <a
                href="/atom.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors font-mono whitespace-nowrap"
              >
                Atom
              </a>
              <a
                href="/feed.json"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors font-mono whitespace-nowrap"
              >
                JSON Feed
              </a>
              <a
                href="/sitemap.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors font-mono whitespace-nowrap"
              >
                Sitemap
              </a>
              <a
                href="/llms.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-2 py-0.5 rounded-md border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-slate-900 dark:hover:text-white no-underline hover:no-underline transition-colors font-mono whitespace-nowrap"
              >
                llms.txt
              </a>
              <a
                href="/llms-full.txt"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-2 py-0.5 rounded-md border border-primary-200/80 dark:border-primary-500/30 bg-primary-50/60 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 hover:border-primary-300 dark:hover:border-primary-400/50 no-underline hover:no-underline transition-colors font-mono whitespace-nowrap"
              >
                llms-full.txt
              </a>
              <a
                href="/api/v1/feeds/ai-manifest.json"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center px-2 py-0.5 rounded-md border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/60 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:border-emerald-300 dark:hover:border-emerald-400/50 no-underline hover:no-underline transition-colors font-mono whitespace-nowrap"
              >
                AI Manifest
              </a>
            </div>

            <button
              type="button"
              onClick={openShortcutsHud}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/40 hover:text-slate-900 dark:hover:text-white transition-colors font-mono shrink-0"
              aria-label="打开快捷键面板"
            >
              <Keyboard className="w-3.5 h-3.5 text-primary-500 shrink-0" aria-hidden="true" />
              <span>快捷键 ?</span>
            </button>
          </div>
        </div>
      </footer>

      <MobileBottomNav />

      {hasOpenedCmd && (
        <Suspense fallback={null}>
          <CommandPalette open={isCmdOpen} onClose={() => setIsCmdOpen(false)} />
        </Suspense>
      )}

      {showDesktopPet && (
        <Suspense fallback={null}>
          <DesktopPet />
        </Suspense>
      )}
    </div>
  );
};

const PublicLayout: React.FC = () => (
  <SiteBootstrapProvider>
    <PublicLayoutInner />
  </SiteBootstrapProvider>
);

export default PublicLayout;
