import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { syncRouteCanonicalAndRobots } from '../utils/pageMeta';

/**
 * 顶部路由切换光束条（GPU 合成动画，首屏不触发，prefers-reduced-motion 下完全隐藏）。
 * 每次 pathname 变化时快速扫过顶部并伴随柔和光晕消散，提供清晰而克制的跃迁反馈。
 * 同时在 BrowserRouter 顶层作为全局基线同步 canonical、og:url 与私密路由 robots meta。
 */
const RouteTransitionBar: React.FC = () => {
  const { pathname } = useLocation();
  const prevPathRef = useRef<string>(pathname);
  const [beamId, setBeamId] = useState(0);

  // 全站 61 路由基线 Canonical / og:url 与 /admin 等私密路由 noindex 守卫（严格置于所有条件分支之前）
  useEffect(() => {
    syncRouteCanonicalAndRobots(pathname);
  }, [pathname]);

  useEffect(() => {
    if (prevPathRef.current === pathname) return;
    prevPathRef.current = pathname;
    setBeamId((id) => id + 1);
  }, [pathname]);

  useEffect(() => {
    if (beamId === 0) return;
    const timer = window.setTimeout(() => {
      setBeamId(0);
    }, 360);
    return () => window.clearTimeout(timer);
  }, [beamId]);

  if (beamId === 0) return null;

  return (
    <div
      key={beamId}
      aria-hidden="true"
      className="route-beam-wrap fixed top-0 left-0 right-0 z-[70] h-[2.5px] pointer-events-none overflow-hidden"
    >
      <div className="route-beam h-full w-full origin-left" />
    </div>
  );
};

export default RouteTransitionBar;
