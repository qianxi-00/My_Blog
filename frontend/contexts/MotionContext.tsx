import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

export const MOTION_LEVEL_STORAGE_KEY = 'devlog:motion-level:v1';

export type MotionPreference = 'auto' | 'full' | 'lite' | 'off';
export type EffectiveMotionLevel = 'full' | 'lite' | 'off';

export interface MotionContextValue {
  preference: MotionPreference;
  effectiveLevel: EffectiveMotionLevel;
  isPageHidden: boolean;
  setPreference: (pref: MotionPreference) => void;
  cycleMotionLevel: () => void;
  allowGlassRefraction: boolean;
  allowAmbientLoop: boolean;
  allowSpotlight: boolean;
  allowSpringLayout: boolean;
  allowNumberFlow: boolean;
}

const VALID_PREFERENCES = new Set<MotionPreference>(['auto', 'full', 'lite', 'off']);

const DESKTOP_MIN_WIDTH = 768;

/**
 * 检测是否为桌面端 Chromium 浏览器（Chrome / Edge / Opera / Brave 等支持 SVG feDisplacementMap + backdrop-filter 组合）。
 * 在 SSR、jsdom、Safari、Firefox 以及移动端（<768px）一律返回 false。
 */
export function detectChromiumDesktop(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }

  const ua = navigator.userAgent || '';
  if (!ua || /jsdom|happy-dom/i.test(ua)) {
    return false;
  }

  if (typeof window.innerWidth === 'number' && window.innerWidth < DESKTOP_MIN_WIDTH) {
    return false;
  }

  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData?.mobile) {
    return false;
  }

  if (/android|iphone|ipad|ipod|mobile|tablet/i.test(ua)) {
    return false;
  }

  if (/firefox|fxios/i.test(ua)) {
    return false;
  }

  // Chromium 系 UA 均带 Chrome / Chromium / Edg / OPR；纯 Safari 不含这些标识
  const isChromium = /(chrome|chromium|edg|opr)/i.test(ua);
  return isChromium;
}

export function resolveEffectiveMotionLevel(
  preference: MotionPreference,
  prefersReducedMotion: boolean,
  viewportWidth: number,
  hardwareConcurrency?: number,
): EffectiveMotionLevel {
  if (preference === 'off') return 'off';
  if (preference === 'full') return 'full';
  if (preference === 'lite') return 'lite';

  // preference === 'auto'
  if (prefersReducedMotion) return 'off';

  const isDesktop = viewportWidth >= DESKTOP_MIN_WIDTH;
  const hasHighCores =
    typeof hardwareConcurrency !== 'number' ||
    hardwareConcurrency <= 0 ||
    hardwareConcurrency > 4;

  return isDesktop && hasHighCores ? 'full' : 'lite';
}

function readStoredPreference(): MotionPreference {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(MOTION_LEVEL_STORAGE_KEY);
    if (raw && VALID_PREFERENCES.has(raw as MotionPreference)) {
      return raw as MotionPreference;
    }
  } catch {
    // 隐私模式或禁用存储时降级为 auto
  }
  return 'auto';
}

function readPrefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"], [role="textbox"]'));
}

const DEFAULT_MOTION_CONTEXT: MotionContextValue = {
  preference: 'auto',
  effectiveLevel: 'lite',
  isPageHidden: false,
  setPreference: () => {},
  cycleMotionLevel: () => {},
  allowGlassRefraction: false,
  allowAmbientLoop: false,
  allowSpotlight: true,
  allowSpringLayout: true,
  allowNumberFlow: true,
};

const MotionContext = createContext<MotionContextValue>(DEFAULT_MOTION_CONTEXT);

export const MotionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [preference, setPreferenceState] = useState<MotionPreference>(() => readStoredPreference());
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() =>
    readPrefersReducedMotion(),
  );
  const [isPageHidden, setIsPageHidden] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.hidden) : false,
  );
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1280,
  );
  const [isChromiumDesktop, setIsChromiumDesktop] = useState<boolean>(() =>
    detectChromiumDesktop(),
  );

  const hardwareConcurrency =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : undefined;

  const effectiveLevel = useMemo<EffectiveMotionLevel>(
    () =>
      resolveEffectiveMotionLevel(
        preference,
        prefersReducedMotion,
        viewportWidth,
        hardwareConcurrency,
      ),
    [preference, prefersReducedMotion, viewportWidth, hardwareConcurrency],
  );

  const setPreference = useCallback((next: MotionPreference) => {
    if (!VALID_PREFERENCES.has(next)) return;
    setPreferenceState(next);
    try {
      window.localStorage.setItem(MOTION_LEVEL_STORAGE_KEY, next);
    } catch {
      // 忽略存储异常
    }
  }, []);

  const cycleMotionLevel = useCallback(() => {
    setPreferenceState((prev) => {
      const currentEffective = resolveEffectiveMotionLevel(
        prev,
        prefersReducedMotion,
        viewportWidth,
        hardwareConcurrency,
      );
      const base = prev === 'auto' ? currentEffective : prev;
      const next: MotionPreference =
        base === 'full' ? 'lite' : base === 'lite' ? 'off' : 'full';
      try {
        window.localStorage.setItem(MOTION_LEVEL_STORAGE_KEY, next);
      } catch {
        // 忽略存储异常
      }
      return next;
    });
  }, [prefersReducedMotion, viewportWidth, hardwareConcurrency]);

  // 同步 <html data-motion-level="full|lite|off">
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.motionLevel = effectiveLevel;
  }, [effectiveLevel]);

  // 监听系统 prefers-reduced-motion 变化
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
    };
    setPrefersReducedMotion(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleChange);
      return () => mq.removeEventListener('change', handleChange);
    }
    if (typeof mq.addListener === 'function') {
      mq.addListener(handleChange);
      return () => mq.removeListener(handleChange);
    }
    return undefined;
  }, []);

  // 监听页面可见性，后台标签页自动暂停环境循环与光学滤镜
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => {
      setIsPageHidden(Boolean(document.hidden));
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  // 仅在跨越桌面/移动端断点时更新状态，避免高频 resize 抖动
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      const nextWidth = window.innerWidth;
      setViewportWidth((prev) => {
        const prevDesktop = prev >= DESKTOP_MIN_WIDTH;
        const nextDesktop = nextWidth >= DESKTOP_MIN_WIDTH;
        return prevDesktop === nextDesktop ? prev : nextWidth;
      });
      setIsChromiumDesktop(detectChromiumDesktop());
    };
    window.addEventListener('resize', handleResize, { passive: true });
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 全局快捷键 Alt+M：循环切换动效档位 full -> lite -> off -> full（输入框内自动忽略）
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const isM = event.key.toLowerCase() === 'm' || event.code === 'KeyM';
      if (!isM) return;
      if (isEditableTarget(event.target)) return;
      event.preventDefault();
      cycleMotionLevel();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cycleMotionLevel]);

  const value = useMemo<MotionContextValue>(
    () => ({
      preference,
      effectiveLevel,
      isPageHidden,
      setPreference,
      cycleMotionLevel,
      allowGlassRefraction: effectiveLevel === 'full' && !isPageHidden && isChromiumDesktop,
      allowAmbientLoop: effectiveLevel === 'full' && !isPageHidden,
      allowSpotlight: effectiveLevel !== 'off',
      allowSpringLayout: effectiveLevel !== 'off',
      allowNumberFlow: effectiveLevel !== 'off',
    }),
    [
      preference,
      effectiveLevel,
      isPageHidden,
      setPreference,
      cycleMotionLevel,
      isChromiumDesktop,
    ],
  );

  return <MotionContext.Provider value={value}>{children}</MotionContext.Provider>;
};

/**
 * 读取全局动效策略。在隔离单测等未包裹 MotionProvider 的场景下返回安全降级默认值，永不抛错。
 */
export function useMotion(): MotionContextValue {
  return useContext(MotionContext);
}

export default MotionContext;
