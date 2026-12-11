import React, { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * 顶部路由切换光束条（GPU 合成动画，首屏不触发，prefers-reduced-motion 下完全隐藏）。
 * 每次 pathname 变化时快速扫过顶部并伴随柔和光晕消散，提供清晰而克制的跃迁反馈。
 */
const RouteTransitionBar: React.FC = () => {
  const { pathname } = useLocation();
  const prevPathRef = useRef<string>(pathname);
  const [beamId, setBeamId] = useState(0);

  useEffect(() => {
    if (prevPathRef.current === pathname) return;
    prevPathRef.current = pathname;
    setBeamId((id) => id + 1);
  }, [pathname]);

  useEffect(() => {
    if (beamId === 0) return;
    const timer = window.setTimeout(() => {
      setBeamId(0);
    }, 640);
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
