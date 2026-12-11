import React, { useEffect, useRef } from 'react';

interface ReadingProgressBarProps {
  className?: string;
}

/**
 * 顶部 2px 细线阅读进度条：
 * - 固定在导航栏（h-16）下方 `top-16`，纯 GPU `transform: scaleX(...)` 更新；
 * - 使用 rAF + DOM ref 直接写入，滚动期零 React 重渲染、零布局抖动；
 * - 在 `prefers-reduced-motion: reduce` 下自动隐藏/停止动画。
 */
const ReadingProgressBar: React.FC<ReadingProgressBarProps> = ({ className = '' }) => {
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (reducedMotion?.matches) return;

    let rafId = 0;

    const updateProgress = () => {
      rafId = 0;
      const bar = barRef.current;
      if (!bar) return;
      const doc = document.documentElement;
      const scrollable = doc.scrollHeight - window.innerHeight;
      const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      bar.style.transform = `scaleX(${ratio})`;
    };

    const scheduleUpdate = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateProgress);
      }
    };

    updateProgress();
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });

    return () => {
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      className={`reading-progress-bar pointer-events-none fixed top-16 left-0 right-0 z-40 h-[2px] bg-slate-200/40 dark:bg-slate-800/60 ${className}`.trim()}
    >
      <div
        ref={barRef}
        className="h-full w-full origin-left bg-primary-500 dark:bg-primary-400 will-change-transform"
        style={{ transform: 'scaleX(0)' }}
      />
    </div>
  );
};

export default ReadingProgressBar;
