import bezier from 'bezier-easing';

/**
 * DevLog Motion Tokens
 * 统一缓动曲线、弹簧参数与基于 bezier-easing 的 JS 数值/滚动插值器。
 */

export const EASE_EDITORIAL = [0.22, 1, 0.36, 1] as const;
export const EASE_SNAPPY = [0.2, 0.8, 0.2, 1] as const;
export const EASE_EXIT = [0.4, 0, 1, 1] as const;
export const EASE_CHART = [0.16, 1, 0.3, 1] as const;

export type EasingTuple = readonly [number, number, number, number];
export type EasingEvaluator = (t: number) => number;

export const evalEditorialEase: EasingEvaluator = bezier(
  EASE_EDITORIAL[0],
  EASE_EDITORIAL[1],
  EASE_EDITORIAL[2],
  EASE_EDITORIAL[3],
);

export const evalSnappyEase: EasingEvaluator = bezier(
  EASE_SNAPPY[0],
  EASE_SNAPPY[1],
  EASE_SNAPPY[2],
  EASE_SNAPPY[3],
);

export const evalExitEase: EasingEvaluator = bezier(
  EASE_EXIT[0],
  EASE_EXIT[1],
  EASE_EXIT[2],
  EASE_EXIT[3],
);

export const evalChartEase: EasingEvaluator = bezier(
  EASE_CHART[0],
  EASE_CHART[1],
  EASE_CHART[2],
  EASE_CHART[3],
);

export const SPRING_TABS = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 32,
  mass: 0.7,
};

export const SPRING_PANEL = {
  type: 'spring' as const,
  stiffness: 340,
  damping: 30,
  mass: 0.85,
};

export const SPRING_BOUNCE = {
  type: 'spring' as const,
  stiffness: 500,
  damping: 24,
  mass: 0.65,
};

export const SPRING_CARD = {
  type: 'spring' as const,
  stiffness: 360,
  damping: 28,
  mass: 0.8,
};

function shouldInstantSnap(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return true;
  }
  if (document.documentElement?.dataset?.motionLevel === 'off') {
    return true;
  }
  try {
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return true;
    }
  } catch {
    // 忽略无 matchMedia 环境
  }
  return false;
}

/**
 * 基于 requestAnimationFrame + editorial bezier 缓动的平滑纵轴滚动。
 * 当系统开启 prefers-reduced-motion 或站点动效档位为 off 时瞬时到位。
 * 返回取消函数；用户主动滚轮或触控也会立即中断动画。
 */
export function smoothScrollToY(
  targetY: number,
  durationMs = 420,
  easing: EasingEvaluator = evalEditorialEase,
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }

  const clampedTarget = Math.max(0, Number.isFinite(targetY) ? targetY : 0);
  if (
    shouldInstantSnap() ||
    durationMs <= 0 ||
    typeof window.requestAnimationFrame !== 'function'
  ) {
    window.scrollTo(0, clampedTarget);
    return () => {};
  }

  const startY = window.scrollY ?? window.pageYOffset ?? 0;
  const deltaY = clampedTarget - startY;
  if (Math.abs(deltaY) < 1) {
    window.scrollTo(0, clampedTarget);
    return () => {};
  }

  let rafId = 0;
  let cancelled = false;
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const cleanupListeners = () => {
    window.removeEventListener('wheel', cancel);
    window.removeEventListener('touchstart', cancel);
  };

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    cleanupListeners();
  };

  window.addEventListener('wheel', cancel, { passive: true });
  window.addEventListener('touchstart', cancel, { passive: true });

  const step = (now: number) => {
    if (cancelled) return;
    const elapsed = Math.max(0, now - startTime);
    const progress = Math.min(1, elapsed / durationMs);
    const eased = easing(progress);
    window.scrollTo(0, startY + deltaY * eased);

    if (progress < 1) {
      rafId = window.requestAnimationFrame(step);
    } else {
      rafId = 0;
      cleanupListeners();
    }
  };

  rafId = window.requestAnimationFrame(step);
  return cancel;
}

/**
 * 基于 requestAnimationFrame + bezier-easing 的通用数值插值器，
 * 适用于 SVG 仪表盘、Canvas 曲线或非 DOM 数值的平滑过渡。
 */
export function animateNumericValue(
  from: number,
  to: number,
  durationMs: number,
  onUpdate: (v: number) => void,
  easing: EasingEvaluator = evalChartEase,
): () => void {
  const safeFrom = Number.isFinite(from) ? from : 0;
  const safeTo = Number.isFinite(to) ? to : 0;

  if (
    shouldInstantSnap() ||
    durationMs <= 0 ||
    safeFrom === safeTo ||
    typeof window === 'undefined' ||
    typeof window.requestAnimationFrame !== 'function'
  ) {
    onUpdate(safeTo);
    return () => {};
  }

  let rafId = 0;
  let cancelled = false;
  const delta = safeTo - safeFrom;
  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();

  const step = (now: number) => {
    if (cancelled) return;
    const elapsed = Math.max(0, now - startTime);
    const progress = Math.min(1, elapsed / durationMs);
    const value = progress >= 1 ? safeTo : safeFrom + delta * easing(progress);
    onUpdate(value);

    if (progress < 1) {
      rafId = window.requestAnimationFrame(step);
    } else {
      rafId = 0;
    }
  };

  rafId = window.requestAnimationFrame(step);

  return () => {
    if (cancelled) return;
    cancelled = true;
    if (rafId) {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };
}
