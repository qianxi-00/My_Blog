import React, { useEffect, useRef } from 'react';
import { useMotion } from '../contexts/MotionContext';
import { evalEditorialEase } from '../utils/motionTokens';

interface ReadingProgressBarProps {
  className?: string;
}

/**
 * 顶部 2px Magic UI 渐变光束阅读进度条：
 * - 固定在导航栏（h-16）下方 `top-16`，纯 GPU `transform: scaleX(...)` + `translate3d(...)` 柔光游标；
 * - 使用 rAF + bezier-easing 轻量阻尼插值直接写入 DOM ref，滚动期零 React 重渲染、零布局抖动；
 * - 在 `prefers-reduced-motion: reduce` 或站点动效档位 `off` 下自动静默隐藏。
 */
const ReadingProgressBar: React.FC<ReadingProgressBarProps> = ({ className = '' }) => {
  const { effectiveLevel } = useMotion();
  const isOff = effectiveLevel === 'off';
  const barRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isOff) return;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (reducedMotion?.matches) return;

    let rafId = 0;
    let currentRatio = 0;
    let targetRatio = 0;
    let startRatio = 0;
    let startTime = 0;
    const DAMP_MS = 180;

    const readTargetRatio = (): number => {
      const doc = document.documentElement;
      const scrollable = doc.scrollHeight - window.innerHeight;
      return scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
    };

    const applyVisuals = (ratio: number) => {
      const bar = barRef.current;
      const tip = tipRef.current;
      if (bar) {
        bar.style.transform = `scaleX(${ratio})`;
      }
      if (tip) {
        tip.style.transform = `translate3d(${(ratio - 1) * 100}%, 0, 0)`;
        tip.style.opacity = ratio > 0.004 && ratio < 0.998 ? '1' : '0';
      }
    };

    const step = (now: number) => {
      rafId = 0;
      const elapsed = Math.max(0, now - startTime);
      const t = Math.min(1, elapsed / DAMP_MS);
      const eased = evalEditorialEase(t);
      currentRatio = startRatio + (targetRatio - startRatio) * eased;
      applyVisuals(currentRatio);

      if (t < 1 && Math.abs(targetRatio - currentRatio) > 0.0004) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRatio = targetRatio;
        applyVisuals(currentRatio);
      }
    };

    const scheduleUpdate = () => {
      const next = readTargetRatio();
      if (Math.abs(next - targetRatio) < 0.0002 && rafId) return;
      startRatio = currentRatio;
      targetRatio = next;
      startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (!rafId) {
        rafId = window.requestAnimationFrame(step);
      }
    };

    const initial = readTargetRatio();
    currentRatio = initial;
    targetRatio = initial;
    startRatio = initial;
    applyVisuals(initial);

    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate, { passive: true });

    return () => {
      window.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [isOff]);

  if (isOff) return null;

  return (
    <div
      aria-hidden="true"
      className={`reading-progress-bar pointer-events-none fixed top-16 left-0 right-0 z-40 h-[2px] bg-slate-200/40 dark:bg-slate-800/60 overflow-hidden ${className}`.trim()}
    >
      <div
        ref={barRef}
        className="h-full w-full origin-left bg-gradient-to-r from-sky-500 via-primary-500 to-indigo-500 dark:from-sky-400 dark:via-cyan-400 dark:to-indigo-400 will-change-transform"
        style={{ transform: 'scaleX(0)' }}
      />
      <div
        ref={tipRef}
        className="absolute inset-0 will-change-transform transition-opacity duration-150"
        style={{ transform: 'translate3d(-100%, 0, 0)', opacity: 0 }}
      >
        <div className="absolute right-0 top-0 h-full w-20 bg-gradient-to-r from-transparent via-sky-300/70 to-white dark:via-cyan-300/80 dark:to-sky-100 shadow-[0_0_10px_2px_rgba(56,189,248,0.65)]" />
      </div>
    </div>
  );
};

export default ReadingProgressBar;
