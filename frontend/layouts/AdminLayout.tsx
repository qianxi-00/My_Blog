import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Outlet, Link, useLocation, Navigate, useNavigate } from 'react-router-dom';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronRight,
  Command,
  CornerDownLeft,
  Database,
  ExternalLink,
  FilePlus2,
  FileText,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageCircle,
  MessagesSquare,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Server,
  Settings,
  Sparkles,
  Sun,
  TrendingUp,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';
import { SIDEBAR_GROUPS, SIDEBAR_ITEMS, SidebarBadgeKey, SidebarNavItem } from '../constants';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../components/Toast';
import { getFileUrl } from '../api/config';
import { getStatsOverview } from '../api/stats';
import {
  extractApiError,
  getAdminPendingSummary,
  PendingSummary,
  rebuildSag2,
  refreshSiteCache,
} from '../api/adminOps';
import { prefetchRoute } from '../utils/routePrefetch';
import {
  EASE_EDITORIAL,
  RollingNumber,
  SPRING_PANEL,
  SPRING_TABS,
  useMotion,
} from '../components/motion';

const SIDEBAR_COLLAPSE_STORAGE_KEY = 'admin-sidebar-collapsed';

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  FileText,
  TrendingUp,
  MessageCircle,
  MessagesSquare,
  Bot,
  Activity,
  Sparkles,
  Users,
  Mail,
  Settings,
  Server,
};

interface QuickCommandItem {
  id: string;
  label: string;
  group: string;
  subtitle?: string;
  icon: React.ComponentType<{ className?: string }>;
  keywords: string[];
  badge?: number;
  action: () => void | Promise<void>;
}

function resolvePageMeta(pathname: string): { groupLabel: string; pageTitle: string } {
  if (pathname === '/admin/posts/new') {
    return { groupLabel: '内容与社区', pageTitle: '新建文章' };
  }
  if (/^\/admin\/posts\/\d+\/edit$/.test(pathname)) {
    return { groupLabel: '内容与社区', pageTitle: '编辑文章' };
  }
  if (pathname === '/admin/hotspots/upload') {
    return { groupLabel: '内容与社区', pageTitle: '上传热点' };
  }
  if (/^\/admin\/hotspots\/\d+/.test(pathname)) {
    return { groupLabel: '内容与社区', pageTitle: '编辑热点' };
  }
  if (pathname === '/admin/profile') {
    return { groupLabel: '系统与运维', pageTitle: '个人资料' };
  }

  for (const group of SIDEBAR_GROUPS) {
    for (const item of group.items) {
      if (item.path === pathname) {
        return { groupLabel: group.label, pageTitle: item.label };
      }
    }
  }
  for (const group of SIDEBAR_GROUPS) {
    for (const item of group.items) {
      if (item.path !== '/admin' && pathname.startsWith(`${item.path}/`)) {
        return { groupLabel: group.label, pageTitle: item.label };
      }
    }
  }
  return { groupLabel: '概览', pageTitle: '仪表盘' };
}

function getPendingCountForKey(summary: PendingSummary, key?: SidebarBadgeKey): number {
  if (!key) return 0;
  switch (key) {
    case 'comments':
      return summary.pending_comments || 0;
    case 'articles':
      return summary.pending_articles || 0;
    case 'prompts':
      return summary.pending_prompts || 0;
    case 'forum_reports':
      return summary.pending_forum_reports || 0;
    default:
      return 0;
  }
}

const AdminLayout: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { admin, isAuthenticated, isAdmin, isLoading, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isOff = effectiveLevel === 'off';

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_COLLAPSE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const [pending, setPending] = useState<PendingSummary>({
    pending_comments: 0,
    pending_articles: 0,
    pending_prompts: 0,
    pending_forum_reports: 0,
    total_pending: 0,
  });

  // Topbar menus & Cmd+K palette
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [refreshingCache, setRefreshingCache] = useState(false);
  const [rebuildingSag2, setRebuildingSag2] = useState(false);

  const createMenuRef = useRef<HTMLDivElement>(null);
  const avatarMenuRef = useRef<HTMLDivElement>(null);
  const paletteInputRef = useRef<HTMLInputElement>(null);
  const lastPendingFetchRef = useRef<number>(0);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const fetchPendingSummary = useCallback(
    async (force = false) => {
      if (!isAuthenticated || !isAdmin) return;
      const now = Date.now();
      if (!force && now - lastPendingFetchRef.current < 30_000) return;
      lastPendingFetchRef.current = now;
      try {
        const res = await getAdminPendingSummary();
        setPending({
          pending_comments: res.pending_comments || 0,
          pending_articles: res.pending_articles || 0,
          pending_prompts: res.pending_prompts || 0,
          pending_forum_reports: res.pending_forum_reports || 0,
          total_pending: res.total_pending || 0,
        });
      } catch {
        // 后端旧版本兜底：回落到 /stats/overview 的评论待审数
        try {
          const fallback = await getStatsOverview();
          const pc = fallback.pending_comments || 0;
          setPending((prev) => ({
            ...prev,
            pending_comments: pc,
            total_pending: pc + prev.pending_articles + prev.pending_prompts + prev.pending_forum_reports,
          }));
        } catch {
          // ignore
        }
      }
    },
    [isAuthenticated, isAdmin],
  );

  // 路由切换时自动关闭移动端抽屉与下拉菜单
  useEffect(() => {
    setMobileDrawerOpen(false);
    setCreateMenuOpen(false);
    setAvatarMenuOpen(false);
  }, [location.pathname, location.search]);

  // 拉取待办徽标（30s 节流，避免后台切菜单重复打 4 张表；业务变更发事件时强制刷新）
  useEffect(() => {
    void fetchPendingSummary(false);
  }, [fetchPendingSummary, location.pathname]);

  useEffect(() => {
    const handler = () => {
      void fetchPendingSummary(true);
    };
    window.addEventListener('admin:pending-updated', handler);
    return () => window.removeEventListener('admin:pending-updated', handler);
  }, [fetchPendingSummary]);

  // 点击外部关闭下拉菜单
  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (createMenuRef.current && !createMenuRef.current.contains(e.target as Node)) {
        setCreateMenuOpen(false);
      }
      if (avatarMenuRef.current && !avatarMenuRef.current.contains(e.target as Node)) {
        setAvatarMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, []);

  // 全局 Cmd+K / Ctrl+K 快捷键与外部 cmd-palette-open 事件
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => {
          const next = !prev;
          if (next) {
            setPaletteQuery('');
            setPaletteIndex(0);
          }
          return next;
        });
      } else if (e.key === 'Escape' && paletteOpen) {
        e.preventDefault();
        setPaletteOpen(false);
      }
    };
    const onCmdPaletteOpen = () => {
      setPaletteQuery('');
      setPaletteIndex(0);
      setPaletteOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('cmd-palette-open', onCmdPaletteOpen);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('cmd-palette-open', onCmdPaletteOpen);
    };
  }, [paletteOpen]);

  useEffect(() => {
    if (paletteOpen) {
      requestAnimationFrame(() => paletteInputRef.current?.focus());
    }
  }, [paletteOpen]);

  const handleQuickRefreshCache = useCallback(async () => {
    if (refreshingCache) return;
    setRefreshingCache(true);
    try {
      const res = await refreshSiteCache();
      showToast(res.message || '全站缓存与首页快照已刷新', 'success');
    } catch (err) {
      showToast(extractApiError(err, '刷新缓存失败'), 'error');
    } finally {
      setRefreshingCache(false);
    }
  }, [refreshingCache, showToast]);

  const handleQuickRebuildSag2 = useCallback(async () => {
    if (rebuildingSag2) return;
    setRebuildingSag2(true);
    showToast('正在原子重建 SAG2 知识库索引…', 'info');
    try {
      const res = await rebuildSag2();
      const passages = typeof res.passage_count === 'number' ? `（${res.passage_count.toLocaleString()} 个证据块）` : '';
      showToast(res.message || `SAG2 知识库已重建完成${passages}`, 'success');
    } catch (err) {
      showToast(extractApiError(err, 'SAG2 知识库重建失败'), 'error');
    } finally {
      setRebuildingSag2(false);
    }
  }, [rebuildingSag2, showToast]);

  const commandItems = useMemo<QuickCommandItem[]>(() => {
    const routeCommands: QuickCommandItem[] = SIDEBAR_GROUPS.flatMap((group) =>
      group.items.map((item) => ({
        id: `route:${item.path}`,
        label: item.label,
        group: group.label,
        subtitle: item.path,
        icon: ICON_MAP[item.icon] || LayoutDashboard,
        keywords: [item.label, group.label, item.path, ...(item.keywords || [])],
        badge: getPendingCountForKey(pending, item.badgeKey),
        action: () => navigate(item.path),
      }))
    );

    const actionCommands: QuickCommandItem[] = [
      {
        id: 'action:new-post',
        label: '新建文章',
        group: '快捷操作',
        subtitle: '/admin/posts/new',
        icon: FilePlus2,
        keywords: ['新建', '写文章', 'new', 'post', 'article', 'editor'],
        action: () => navigate('/admin/posts/new'),
      },
      {
        id: 'action:upload-hotspot',
        label: '上传热点',
        group: '快捷操作',
        subtitle: '/admin/hotspots/upload',
        icon: Upload,
        keywords: ['上传', '热点', 'upload', 'hotspot'],
        action: () => navigate('/admin/hotspots/upload'),
      },
      {
        id: 'action:sag2-rebuild',
        label: rebuildingSag2 ? '正在重建 SAG2 知识库…' : '重建 SAG2 只读知识库索引',
        group: '快捷操作',
        subtitle: 'POST /admin/ops/sag2-rebuild',
        icon: Database,
        keywords: ['sag2', '知识库', '索引', '重建', 'rebuild', 'corpus', 'ai', '检索'],
        action: handleQuickRebuildSag2,
      },
      {
        id: 'action:admin-profile',
        label: '个人资料与安全设置',
        group: '快捷操作',
        subtitle: '/admin/profile',
        icon: User,
        keywords: ['个人资料', '头像', '密码', 'profile', 'account', '名片'],
        action: () => navigate('/admin/profile'),
      },
      {
        id: 'action:refresh-cache',
        label: '刷新全站缓存与首页快照',
        group: '快捷操作',
        subtitle: 'POST /admin/ops/cache/refresh',
        icon: RefreshCw,
        keywords: ['刷新', '缓存', 'cache', 'purge', 'snapshot', '快照'],
        action: handleQuickRefreshCache,
      },
      {
        id: 'action:toggle-theme',
        label: theme === 'dark' ? '切换为亮色外观' : '切换为暗色外观',
        group: '快捷操作',
        subtitle: '外观主题',
        icon: theme === 'dark' ? Sun : Moon,
        keywords: ['主题', '暗色', '亮色', 'theme', 'dark', 'light'],
        action: () => toggleTheme(),
      },
      {
        id: 'action:go-home',
        label: '返回前台首页',
        group: '快捷操作',
        subtitle: '/',
        icon: ExternalLink,
        keywords: ['前台', '首页', 'home', 'site', '网站'],
        action: () => navigate('/'),
      },
    ];

    return [...actionCommands, ...routeCommands];
  }, [pending, navigate, handleQuickRefreshCache, handleQuickRebuildSag2, rebuildingSag2, theme, toggleTheme]);

  const filteredCommands = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return commandItems;
    const tokens = q.split(/\s+/).filter(Boolean);
    return commandItems.filter((cmd) => {
      const haystack = `${cmd.label} ${cmd.group} ${cmd.subtitle || ''} ${cmd.keywords.join(' ')}`.toLowerCase();
      return tokens.every((tk) => haystack.includes(tk));
    });
  }, [commandItems, paletteQuery]);

  useEffect(() => {
    setPaletteIndex(0);
  }, [paletteQuery]);

  const executeCommand = useCallback((cmd?: QuickCommandItem) => {
    if (!cmd) return;
    setPaletteOpen(false);
    void cmd.action();
  }, []);

  // 加载中显示
  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm font-medium text-slate-500 dark:text-slate-400">
          <span className="w-2 h-2 rounded-full bg-sky-500 animate-pulse motion-reduce:animate-none" />
          正在校验管理员会话…
        </div>
      </div>
    );
  }

  // 未登录重定向到登录页
  if (!isAuthenticated) {
    return <Navigate to="/admin/login" replace />;
  }

  // 非管理员回用户中心
  if (!isAdmin) {
    return <Navigate to="/user" replace />;
  }

  const handleLogout = async () => {
    setAvatarMenuOpen(false);
    await logout();
  };

  const { groupLabel, pageTitle } = resolvePageMeta(location.pathname);

  const isNavItemActive = (item: SidebarNavItem) => {
    if (item.path === '/admin') {
      return location.pathname === '/admin';
    }
    return location.pathname === item.path || location.pathname.startsWith(`${item.path}/`);
  };

  const renderSidebarNav = (isCollapsedDesktop: boolean, markAriaCurrent: boolean) => (
    <nav className="flex-1 px-2.5 py-3 overflow-y-auto space-y-5" aria-label="后台导航">
      {SIDEBAR_GROUPS.map((group, groupIdx) => (
        <div key={group.id}>
          {isCollapsedDesktop ? (
            groupIdx > 0 && (
              <div className="mx-2 my-2 border-t border-slate-200/80 dark:border-slate-800" aria-hidden />
            )
          ) : (
            <div className="px-2.5 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 select-none">
              {group.label}
            </div>
          )}

          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = ICON_MAP[item.icon] || LayoutDashboard;
              const active = isNavItemActive(item);
              const badgeCount = getPendingCountForKey(pending, item.badgeKey);

              return (
                <Link
                  key={item.path}
                  to={item.path}
                  onMouseEnter={() => prefetchRoute(item.path)}
                  onFocus={() => prefetchRoute(item.path)}
                  title={isCollapsedDesktop ? `${item.label}${badgeCount > 0 ? ` (${badgeCount})` : ''}` : undefined}
                  aria-current={markAriaCurrent && active ? 'page' : undefined}
                  className={`relative group flex items-center rounded-lg text-[13px] font-medium transition-colors duration-150 motion-reduce:transition-none no-underline hover:no-underline ${
                    isCollapsedDesktop ? 'justify-center h-9 px-0' : 'gap-2.5 h-9 px-2.5'
                  } ${
                    active
                      ? 'bg-slate-900/[0.055] dark:bg-sky-500/15 text-slate-900 dark:text-sky-200 ring-1 ring-inset ring-slate-900/[0.06] dark:ring-sky-400/20'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {active &&
                    (markAriaCurrent ? (
                      <m.span
                        layoutId={allowSpringLayout ? 'admin-sidebar-active' : undefined}
                        transition={isOff ? { duration: 0 } : SPRING_TABS}
                        aria-hidden
                        className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r-full bg-sky-600 dark:bg-sky-400"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded-r-full bg-sky-600 dark:bg-sky-400"
                      />
                    ))}
                  <Icon
                    className={`w-[16px] h-[16px] shrink-0 transition-colors motion-reduce:transition-none ${
                      active
                        ? 'text-sky-600 dark:text-sky-400'
                        : 'text-slate-400 dark:text-slate-500 group-hover:text-slate-600 dark:group-hover:text-slate-300'
                    }`}
                  />
                  {!isCollapsedDesktop && <span className="truncate">{item.label}</span>}

                  {/* 展开态徽标 */}
                  {!isCollapsedDesktop && badgeCount > 0 && (
                    <span className="ml-auto min-w-[20px] h-5 px-1.5 rounded-full bg-amber-500/15 dark:bg-amber-400/15 text-amber-700 dark:text-amber-300 border border-amber-500/25 dark:border-amber-400/25 text-[11px] font-semibold tabular-nums flex items-center justify-center">
                      {badgeCount > 99 ? '99+' : <RollingNumber value={badgeCount} format={{ useGrouping: false }} />}
                    </span>
                  )}

                  {/* 折叠态微点徽标 */}
                  {isCollapsedDesktop && badgeCount > 0 && (
                    <span
                      aria-label={`${badgeCount} 项待处理`}
                      className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-amber-500 ring-2 ring-white dark:ring-slate-900"
                    />
                  )}

                  {/* 折叠态悬浮提示 */}
                  {isCollapsedDesktop && (
                    <span
                      role="tooltip"
                      className="pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150 motion-reduce:transition-none fixed sm:absolute left-full ml-2.5 z-50 px-2.5 py-1 rounded-md bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium whitespace-nowrap shadow-lg border border-slate-700/80 flex items-center gap-1.5"
                    >
                      {item.label}
                      {badgeCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] tabular-nums">
                          {badgeCount}
                        </span>
                      )}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  const initials = (admin?.display_name?.[0] || admin?.username?.[0] || 'A').toUpperCase();
  const pendingTargetPath =
    pending.pending_comments > 0
      ? '/admin/comments'
      : pending.pending_prompts > 0
        ? '/admin/prompts'
        : pending.pending_forum_reports > 0
          ? '/admin/forum'
          : pending.pending_articles > 0
            ? '/admin/posts'
            : '/admin';

  return (
    <div className="flex min-h-screen bg-slate-50/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {/* 移动端遮罩 */}
      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 bg-slate-950/50 backdrop-blur-[2px] z-40 sm:hidden"
          onClick={() => setMobileDrawerOpen(false)}
          aria-hidden
        />
      )}

      {/* 移动端抽屉侧栏 */}
      <aside
        aria-hidden={!mobileDrawerOpen}
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white dark:bg-slate-900 border-r border-slate-200/80 dark:border-slate-800 flex flex-col transition-transform duration-200 motion-reduce:transition-none sm:hidden ${
          mobileDrawerOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-14 flex items-center justify-between px-4 border-b border-slate-200/80 dark:border-slate-800">
          <Link to="/admin" className="flex items-center gap-2.5 no-underline hover:no-underline">
            <span className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-sky-500 text-white flex items-center justify-center text-xs font-bold tracking-tight">
              DL
            </span>
            <div className="leading-tight">
              <span className="text-sm font-semibold text-slate-900 dark:text-white block">DevLog</span>
              <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 tracking-wider uppercase">
                Console
              </span>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setMobileDrawerOpen(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="关闭侧栏"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {renderSidebarNav(false, mobileDrawerOpen)}
        <div className="p-3 border-t border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2.5 px-2 py-1.5">
            <div className="w-8 h-8 rounded-full bg-slate-900 dark:bg-sky-500/20 text-white dark:text-sky-300 flex items-center justify-center text-xs font-semibold overflow-hidden border border-slate-200/80 dark:border-slate-700 shrink-0">
              {admin?.avatar_url ? (
                <img src={getFileUrl(admin.avatar_url)} alt="头像" className="w-full h-full object-cover" />
              ) : (
                initials
              )}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                {admin?.display_name || admin?.username}
              </p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                {admin?.role === 'super_admin' ? '超级管理员' : '管理员'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="退出登录"
              className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* 桌面端可折叠侧栏 */}
      <aside
        className={`hidden sm:flex fixed inset-y-0 left-0 z-30 flex-col bg-white/95 dark:bg-slate-950/95 border-r border-slate-200/80 dark:border-slate-800/90 transition-[width] duration-200 motion-reduce:transition-none ${
          collapsed ? 'w-[68px]' : 'w-60'
        }`}
      >
        <div
          className={`h-14 flex items-center border-b border-slate-200/80 dark:border-slate-800 shrink-0 ${
            collapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          <Link
            to="/admin"
            className="flex items-center gap-2.5 min-w-0 no-underline hover:no-underline"
            title="DevLog Admin Console"
          >
            <span className="w-7 h-7 rounded-lg bg-slate-900 dark:bg-sky-500 text-white flex items-center justify-center text-xs font-bold tracking-tight shrink-0">
              DL
            </span>
            {!collapsed && (
              <div className="leading-tight min-w-0">
                <span className="text-sm font-semibold text-slate-900 dark:text-white tracking-tight block truncate">
                  DevLog
                </span>
                <span className="text-[10px] font-medium text-slate-400 dark:text-slate-500 uppercase tracking-widest block">
                  Admin
                </span>
              </div>
            )}
          </Link>

          {!collapsed && (
            <button
              type="button"
              onClick={toggleCollapsed}
              title="收起侧栏"
              aria-label="收起侧栏"
              className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>

        {renderSidebarNav(collapsed, !mobileDrawerOpen)}

        {/* 底部折叠开关 + 待办汇总胶囊 */}
        <div className="p-2.5 border-t border-slate-200/80 dark:border-slate-800 shrink-0">
          {collapsed ? (
            <button
              type="button"
              onClick={toggleCollapsed}
              title="展开侧栏"
              aria-label="展开侧栏"
              className="w-full h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          ) : (
            <Link
              to={pendingTargetPath}
              title={`评论 ${pending.pending_comments} · 投稿 ${pending.pending_articles} · Prompt ${pending.pending_prompts} · 论坛举报 ${pending.pending_forum_reports}`}
              className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-slate-50/90 dark:bg-slate-900/90 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 border border-slate-200/80 dark:border-slate-800 transition-colors no-underline hover:no-underline"
            >
              <div className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                <span
                  className={`w-2 h-2 rounded-full ${
                    pending.total_pending > 0 ? 'bg-amber-500 animate-pulse motion-reduce:animate-none' : 'bg-emerald-500'
                  }`}
                />
                <span>待处理队列</span>
              </div>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[11px] font-semibold tabular-nums ${
                  pending.total_pending > 0
                    ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                }`}
              >
                <RollingNumber value={pending.total_pending} format={{ useGrouping: false }} />
              </span>
            </Link>
          )}
        </div>
      </aside>

      {/* 主内容区 */}
      <div
        className={`flex-1 flex flex-col min-h-screen min-w-0 transition-[margin] duration-200 motion-reduce:transition-none ${
          collapsed ? 'sm:ml-[68px]' : 'sm:ml-60'
        }`}
      >
        {/* Topbar */}
        <header className="h-14 sticky top-0 z-20 bg-white/[0.97] dark:bg-slate-950/[0.97] border-b border-slate-200/80 dark:border-slate-800/90 px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* 左侧：移动端菜单钮 + 面包屑 */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="sm:hidden p-1.5 -ml-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="打开导航菜单"
            >
              <Menu className="w-5 h-5" />
            </button>

            <nav aria-label="面包屑" className="flex items-center gap-1.5 text-sm min-w-0">
              <Link
                to="/admin"
                className="hidden md:inline text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 font-normal no-underline hover:no-underline"
              >
                后台
              </Link>
              <ChevronRight className="hidden md:inline w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0" />
              <span className="hidden sm:inline text-slate-400 dark:text-slate-500 font-normal truncate">
                {groupLabel}
              </span>
              <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0" />
              <h1 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                {pageTitle}
              </h1>
            </nav>
          </div>

          {/* 右侧：全局检索 (Cmd+K)、前台首页、新建下拉、主题切换、头像菜单 */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('cmd-palette-open'))}
              className="flex items-center gap-2 h-8 px-2.5 sm:px-3 rounded-lg bg-slate-100/80 dark:bg-slate-800/80 hover:bg-slate-200/70 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 text-xs text-slate-500 dark:text-slate-400 transition-colors"
              title="全局检索 (⌘K)"
              aria-label="打开全局检索 (Cmd+K)"
            >
              <Search className="w-3.5 h-3.5 text-slate-400" />
              <span className="hidden md:inline">全局检索</span>
              <kbd className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[10px] font-medium text-slate-400 dark:text-slate-500">
                <Command className="w-2.5 h-2.5" />K
              </kbd>
            </button>

            <Link
              to="/"
              data-testid="admin-go-home-pill"
              aria-label="前往前台首页"
              title="前往前台首页"
              className="hidden sm:inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0 no-underline hover:no-underline transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
              <span>前台首页</span>
            </Link>

            {/* 新建快捷下拉 */}
            <div className="relative" ref={createMenuRef}>
              <button
                type="button"
                onClick={() => setCreateMenuOpen((o) => !o)}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 sm:px-3 rounded-lg bg-sky-500 hover:bg-sky-600 text-white text-xs font-medium transition-colors"
                aria-expanded={createMenuOpen}
                aria-haspopup="menu"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">新建</span>
                <ChevronDown className="w-3 h-3 opacity-80" />
              </button>

              <AnimatePresence initial={false}>
                {createMenuOpen && (
                  <m.div
                    key="admin-create-menu"
                    role="menu"
                    initial={isOff ? false : { opacity: 0, y: -6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={isOff ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -4, scale: 0.98 }}
                    transition={isOff ? { duration: 0 } : SPRING_PANEL}
                    className="absolute right-0 mt-1.5 w-48 origin-top-right rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-lg py-1.5 z-40"
                  >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      navigate('/admin/posts/new');
                    }}
                    className="w-full px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <FilePlus2 className="w-3.5 h-3.5 text-sky-500" />
                    新建文章
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      navigate('/admin/hotspots/upload');
                    }}
                    className="w-full px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <Upload className="w-3.5 h-3.5 text-sky-500" />
                    上传热点
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      navigate('/admin/forum?tab=categories');
                    }}
                    className="w-full px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <MessagesSquare className="w-3.5 h-3.5 text-slate-500" />
                    管理论坛版块
                  </button>
                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setCreateMenuOpen(false);
                      void handleQuickRefreshCache();
                    }}
                    className="w-full px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-slate-500 ${refreshingCache ? 'animate-spin' : ''}`} />
                    刷新全站缓存
                  </button>
                  </m.div>
                )}
              </AnimatePresence>
            </div>

            {/* 主题切换 */}
            <button
              type="button"
              onClick={toggleTheme}
              className="h-8 w-8 flex items-center justify-center rounded-lg border border-slate-200/80 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
              title={theme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
              aria-label={theme === 'dark' ? '切换到亮色模式' : '切换到暗色模式'}
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* 头像下拉菜单 */}
            <div className="relative" ref={avatarMenuRef}>
              <button
                type="button"
                onClick={() => setAvatarMenuOpen((o) => !o)}
                className="flex items-center gap-2 h-8 pl-1 pr-2 rounded-lg border border-slate-200/80 dark:border-slate-800 hover:bg-slate-100/80 dark:hover:bg-slate-800 transition-colors"
                aria-expanded={avatarMenuOpen}
                aria-haspopup="menu"
              >
                <span className="w-6 h-6 rounded-md bg-slate-900 dark:bg-sky-500/20 text-white dark:text-sky-300 flex items-center justify-center text-[11px] font-semibold overflow-hidden shrink-0">
                  {admin?.avatar_url ? (
                    <img src={getFileUrl(admin.avatar_url)} alt="头像" className="w-full h-full object-cover" />
                  ) : (
                    initials
                  )}
                </span>
                <span className="hidden lg:inline text-xs font-medium text-slate-700 dark:text-slate-200 max-w-[96px] truncate">
                  {admin?.display_name || admin?.username}
                </span>
                <ChevronDown className="w-3 h-3 text-slate-400" />
              </button>

              <AnimatePresence initial={false}>
                {avatarMenuOpen && (
                  <m.div
                    key="admin-avatar-menu"
                    role="menu"
                    initial={isOff ? false : { opacity: 0, y: -6, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={isOff ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -4, scale: 0.98 }}
                    transition={isOff ? { duration: 0 } : SPRING_PANEL}
                    className="absolute right-0 mt-1.5 w-52 origin-top-right rounded-xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-lg py-1.5 z-40"
                  >
                  <div className="px-3 py-2 border-b border-slate-100 dark:border-slate-800">
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {admin?.display_name || admin?.username}
                    </p>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate mt-0.5">
                      {admin?.role === 'super_admin' ? '超级管理员' : '管理员'}
                      {admin?.email ? ` · ${admin.email}` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAvatarMenuOpen(false);
                      navigate('/admin/profile');
                    }}
                    className="w-full px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <User className="w-3.5 h-3.5 text-slate-400" />
                    个人资料设置
                  </button>
                  <Link
                    to="/"
                    role="menuitem"
                    onClick={() => setAvatarMenuOpen(false)}
                    className="w-full px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2.5 no-underline hover:no-underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                    返回前台网站
                  </Link>
                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleLogout}
                    className="w-full px-3 py-2 text-left text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 flex items-center gap-2.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    退出登录
                  </button>
                  </m.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </header>

        {/* 页面主体 */}
        <main className="p-4 sm:p-6 lg:p-8 flex-1 min-w-0">
          <div key={location.pathname} className="page-enter">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Cmd+K 快速跳转与命令面板（Portal 挂载，永不被裁剪） */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence initial={false}>
          {paletteOpen && (
            <m.div
              key="admin-palette-backdrop"
              initial={isOff ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={isOff ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0 }}
              transition={isOff ? { duration: 0 } : { duration: 0.16, ease: EASE_EDITORIAL }}
              className="fixed inset-0 z-[110] bg-slate-950/55 dark:bg-black/70 backdrop-blur-[3px] flex items-start justify-center pt-[12vh] px-4"
              onClick={() => setPaletteOpen(false)}
              role="dialog"
              aria-modal="true"
              aria-label="后台快速跳转"
            >
              <m.div
                key="admin-palette-panel"
                initial={isOff ? false : { opacity: 0, y: -10, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={isOff ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -6, scale: 0.98 }}
                transition={isOff ? { duration: 0 } : SPRING_PANEL}
                className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
            <div className="flex items-center gap-2.5 px-4 h-12 border-b border-slate-200/80 dark:border-slate-800">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={paletteInputRef}
                type="text"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setPaletteIndex((i) =>
                      filteredCommands.length ? (i + 1) % filteredCommands.length : 0
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setPaletteIndex((i) =>
                      filteredCommands.length
                        ? (i - 1 + filteredCommands.length) % filteredCommands.length
                        : 0
                    );
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    executeCommand(filteredCommands[paletteIndex]);
                  }
                }}
                placeholder="输入页面名称、路径或快捷操作（如 SAG2 / 个人资料）…"
                className="flex-1 bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 outline-none"
              />
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                className="px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[10px] font-medium text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
              >
                ESC
              </button>
            </div>

            <div className="max-h-80 overflow-y-auto p-2 space-y-0.5 custom-scrollbar">
              {filteredCommands.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400 dark:text-slate-500">
                  没有匹配的页面或快捷操作
                </div>
              ) : (
                filteredCommands.map((cmd, idx) => {
                  const Icon = cmd.icon;
                  const selected = idx === paletteIndex;
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      onMouseEnter={() => setPaletteIndex(idx)}
                      onClick={() => executeCommand(cmd)}
                      className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-left transition-colors ${
                        selected
                          ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : 'text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          selected ? 'text-sky-600 dark:text-sky-400' : 'text-slate-400 dark:text-slate-500'
                        }`}
                      />
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-medium truncate">{cmd.label}</div>
                        <div className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                          {cmd.group}
                          {cmd.subtitle ? ` · ${cmd.subtitle}` : ''}
                        </div>
                      </div>
                      {cmd.badge && cmd.badge > 0 ? (
                        <span className="px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-semibold tabular-nums">
                          {cmd.badge}
                        </span>
                      ) : selected ? (
                        <CornerDownLeft className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                      ) : null}
                    </button>
                  );
                })
              )}
            </div>

            <div className="px-4 py-2 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/80 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500">
              <span>↑↓ 选择 · Enter 执行</span>
              <span className="tabular-nums">{SIDEBAR_ITEMS.length} 个管理页面</span>
            </div>
              </m.div>
            </m.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
};

export default AdminLayout;