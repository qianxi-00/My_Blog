import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import * as m from 'motion/react-m';
import { Archive, Flame, Home, Radio, Terminal } from 'lucide-react';
import { useMotion } from '../contexts/MotionContext';
import { SPRING_TABS } from '../utils/motionTokens';
import { prefetchRoute } from '../utils/routePrefetch';

interface BottomNavTab {
  label: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  isActive: (pathname: string) => boolean;
}

const HIDDEN_EXACT_ROUTES = new Set(['/login', '/register', '/forgot-password', '/write']);

export const shouldHideMobileBottomNav = (pathname: string): boolean => {
  if (!pathname) return false;
  if (HIDDEN_EXACT_ROUTES.has(pathname)) return true;
  if (pathname.startsWith('/admin') || pathname.startsWith('/write/')) return true;
  return false;
};

const BOTTOM_NAV_TABS: readonly BottomNavTab[] = [
  {
    label: '首页',
    path: '/',
    icon: Home,
    isActive: (p) => p === '/',
  },
  {
    label: '热点',
    path: '/hotspots',
    icon: Flame,
    isActive: (p) => p === '/hotspots' || p.startsWith('/hotspots/'),
  },
  {
    label: 'AI 情报',
    path: '/aihot',
    icon: Radio,
    isActive: (p) =>
      p.startsWith('/aihot') ||
      p.startsWith('/ai-daily') ||
      p.startsWith('/ai-weekly') ||
      p.startsWith('/leaderboard') ||
      p.startsWith('/ai-resets'),
  },
  {
    label: '提示词',
    path: '/prompts',
    icon: Terminal,
    isActive: (p) => p === '/prompts' || p.startsWith('/prompts/'),
  },
  {
    label: '归档',
    path: '/archives',
    icon: Archive,
    isActive: (p) => p === '/archives' || p.startsWith('/archives/'),
  },
];

const MobileBottomNav: React.FC = () => {
  const { pathname } = useLocation();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isOff = effectiveLevel === 'off';

  if (shouldHideMobileBottomNav(pathname)) {
    return null;
  }

  return (
    <nav
      aria-label="移动端主导航"
      className="md:hidden fixed bottom-0 left-0 right-0 z-40 w-full max-w-full overflow-x-hidden bg-white/[0.97] dark:bg-slate-950/[0.97] border-t border-slate-200/80 dark:border-slate-800 pb-[env(safe-area-inset-bottom)] shadow-[0_-1px_3px_rgba(15,23,42,0.04)] dark:shadow-[0_-1px_3px_rgba(0,0,0,0.28)] no-print print:hidden"
    >
      <div className="grid grid-cols-5 items-stretch max-w-lg mx-auto px-1">
        {BOTTOM_NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = tab.isActive(pathname);
          const handlePrefetch = () => {
            if (tab.path !== '/') {
              prefetchRoute(tab.path);
            }
          };

          return (
            <Link
              key={tab.path}
              to={tab.path}
              onTouchStart={handlePrefetch}
              onMouseEnter={handlePrefetch}
              onFocus={handlePrefetch}
              aria-current={active ? 'page' : undefined}
              className={`relative min-w-0 min-h-[52px] flex flex-col items-center justify-center py-1.5 px-1 rounded-lg transition-colors duration-150 no-underline hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500/40 ${
                active
                  ? 'text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {active && (
                <m.span
                  layoutId={allowSpringLayout ? 'mobile-bottom-nav-indicator' : undefined}
                  transition={isOff ? { duration: 0 } : SPRING_TABS}
                  aria-hidden="true"
                  className="absolute top-0 left-1/2 -translate-x-1/2 w-6 h-[2px] rounded-full bg-primary-600 dark:bg-primary-400"
                />
              )}
              <m.span
                whileTap={allowSpringLayout ? { scale: 0.94 } : undefined}
                transition={isOff ? { duration: 0 } : SPRING_TABS}
                className="flex flex-col items-center justify-center gap-0.5 w-full"
              >
                <span
                  className={`relative flex items-center justify-center w-8 h-6 rounded-full transition-colors duration-150 ${
                    active ? 'text-primary-600 dark:text-primary-400' : ''
                  }`}
                >
                  {active && (
                    <m.span
                      layoutId={allowSpringLayout ? 'mobile-bottom-nav-pill' : undefined}
                      transition={isOff ? { duration: 0 } : SPRING_TABS}
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full bg-primary-50/90 dark:bg-primary-500/15"
                    />
                  )}
                  <Icon className="relative z-10 w-[18px] h-[18px]" aria-hidden="true" />
                </span>
                <span
                  className={`text-[10.5px] leading-tight truncate max-w-full ${
                    active ? 'font-semibold text-slate-900 dark:text-white' : 'font-medium'
                  }`}
                >
                  {tab.label}
                </span>
              </m.span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
};

export default MobileBottomNav;
