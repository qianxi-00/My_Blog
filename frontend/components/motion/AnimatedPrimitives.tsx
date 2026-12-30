import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import { AlertCircle, Check, Copy, Loader2 } from 'lucide-react';
import { useMotion } from '../../contexts/MotionContext';
import { EASE_EDITORIAL, SPRING_BOUNCE, SPRING_PANEL, SPRING_TABS } from '../../utils/motionTokens';
import { copyToClipboard } from '../../utils/helpers';

// 1. AnimatedSwitch — 无障碍弹簧开关
export interface AnimatedSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  size?: 'sm' | 'md';
  label?: string;
  ariaLabel?: string;
  checkedIcon?: React.ReactNode;
  uncheckedIcon?: React.ReactNode;
  className?: string;
  id?: string;
  testId?: string;
}

export const AnimatedSwitch: React.FC<AnimatedSwitchProps> = ({
  checked,
  onChange,
  disabled = false,
  size = 'md',
  label,
  ariaLabel,
  checkedIcon,
  uncheckedIcon,
  className = '',
  id,
  testId,
}) => {
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isOff = effectiveLevel === 'off';
  const dims =
    size === 'sm'
      ? { track: 'w-9 h-5', thumb: 'w-4 h-4', travelX: 16 }
      : { track: 'w-11 h-6', thumb: 'w-5 h-5', travelX: 20 };

  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel || label || '切换开关'}
      data-testid={testId}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`relative inline-flex items-center shrink-0 p-0.5 rounded-full border transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/50 ${
        dims.track
      } ${
        checked
          ? 'bg-primary-600 dark:bg-primary-500 border-primary-600 dark:border-primary-500'
          : 'bg-slate-200 dark:bg-slate-700 border-slate-300/80 dark:border-slate-600'
      } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'} ${className}`.trim()}
    >
      <m.span
        aria-hidden="true"
        initial={false}
        animate={{ x: checked ? dims.travelX : 0 }}
        whileTap={allowSpringLayout && !disabled ? { scaleX: 1.14, scaleY: 0.94 } : undefined}
        transition={isOff ? { duration: 0 } : SPRING_BOUNCE}
        className={`flex items-center justify-center rounded-full bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-100 shadow-sm ${dims.thumb}`}
      >
        {checked ? checkedIcon : uncheckedIcon}
      </m.span>
    </button>
  );
};

// 2. StatefulButton — 四态平滑伸缩按钮（idle / loading / success / error）
export type StatefulButtonStatus = 'idle' | 'loading' | 'success' | 'error';

export interface StatefulButtonProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'children' | 'onAnimationStart' | 'onDrag' | 'onDragStart' | 'onDragEnd'
  > {
  status: StatefulButtonStatus;
  children: React.ReactNode;
  loadingLabel?: React.ReactNode;
  successLabel?: React.ReactNode;
  errorLabel?: React.ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

const STATEFUL_VARIANTS: Record<NonNullable<StatefulButtonProps['variant']>, string> = {
  primary: 'bg-primary-600 hover:bg-primary-700 text-white border-transparent shadow-sm shadow-primary-500/20',
  secondary:
    'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700',
  ghost: 'bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-transparent',
  danger: 'bg-rose-600 hover:bg-rose-700 text-white border-transparent shadow-sm shadow-rose-500/20',
};

const STATEFUL_SIZES: Record<NonNullable<StatefulButtonProps['size']>, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5 rounded-lg',
  md: 'h-9 px-4 text-sm gap-2 rounded-lg',
  lg: 'h-11 px-5 text-sm gap-2 rounded-xl',
};

export const StatefulButton: React.FC<StatefulButtonProps> = ({
  status,
  children,
  loadingLabel = '处理中...',
  successLabel = '已完成',
  errorLabel = '操作失败',
  variant = 'primary',
  size = 'md',
  disabled,
  className = '',
  type = 'button',
  ...rest
}) => {
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isOff = effectiveLevel === 'off';
  const toneClass =
    status === 'success'
      ? 'bg-emerald-600 hover:bg-emerald-600 text-white border-transparent'
      : status === 'error'
        ? 'bg-rose-600 hover:bg-rose-700 text-white border-transparent'
        : STATEFUL_VARIANTS[variant];

  const statusContent =
    status === 'loading' ? (
      <>
        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        <span>{loadingLabel}</span>
      </>
    ) : status === 'success' ? (
      <>
        <Check className="w-3.5 h-3.5 shrink-0" />
        <span>{successLabel}</span>
      </>
    ) : status === 'error' ? (
      <>
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>{errorLabel}</span>
      </>
    ) : (
      children
    );

  const initialState = isOff
    ? false
    : status === 'success'
      ? { opacity: 0, scale: 0.8 }
      : status === 'error'
        ? { opacity: 0, x: -4 }
        : { opacity: 0, y: 4 };

  const exitState = isOff
    ? undefined
    : status === 'success'
      ? { opacity: 0, scale: 0.9 }
      : status === 'error'
        ? { opacity: 0, x: 4 }
        : { opacity: 0, y: -4 };

  return (
    <m.button
      type={type}
      layout={allowSpringLayout ? 'position' : false}
      transition={isOff ? { duration: 0 } : SPRING_TABS}
      disabled={disabled || status === 'loading'}
      aria-busy={status === 'loading'}
      whileTap={allowSpringLayout && !disabled && status !== 'loading' ? { scale: 0.98 } : undefined}
      className={`inline-flex items-center justify-center font-medium border whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 disabled:opacity-60 disabled:cursor-not-allowed ${STATEFUL_SIZES[size]} ${toneClass} ${className}`.trim()}
      {...rest}
    >
      <AnimatePresence mode="wait" initial={false}>
        <m.span
          key={status}
          initial={initialState}
          animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
          exit={exitState}
          transition={
            isOff
              ? { duration: 0 }
              : status === 'success' || status === 'error'
                ? SPRING_BOUNCE
                : { duration: 0.14, ease: EASE_EDITORIAL }
          }
          className="inline-flex items-center justify-center gap-1.5"
        >
          {statusContent}
        </m.span>
      </AnimatePresence>
    </m.button>
  );
};

// 3. AnimatedCopyButton — 弹簧图标变形复制按钮（Copy <-> Check + 翡翠光晕）
export interface AnimatedCopyButtonProps {
  text?: string;
  getText?: () => string;
  onCopy?: () => boolean | void | Promise<boolean | void>;
  onCopied?: () => void;
  label?: string;
  copiedLabel?: string;
  resetMs?: number;
  size?: 'xs' | 'sm' | 'md';
  variant?: 'subtle' | 'outline' | 'solid';
  className?: string;
  title?: string;
  ariaLabel?: string;
  testId?: string;
  disabled?: boolean;
}

const COPY_SIZES: Record<NonNullable<AnimatedCopyButtonProps['size']>, string> = {
  xs: 'h-7 px-2 text-[11px] gap-1 rounded-md',
  sm: 'h-8 px-2.5 text-xs gap-1.5 rounded-lg',
  md: 'h-9 px-3 text-xs gap-1.5 rounded-lg',
};

const COPY_VARIANTS: Record<NonNullable<AnimatedCopyButtonProps['variant']>, string> = {
  subtle:
    'bg-slate-100/80 dark:bg-slate-800/80 hover:bg-slate-200/80 dark:hover:bg-slate-700/80 text-slate-600 dark:text-slate-300 border-transparent',
  outline:
    'bg-white/90 dark:bg-slate-900/90 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700',
  solid:
    'bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 border-transparent',
};

export const AnimatedCopyButton: React.FC<AnimatedCopyButtonProps> = ({
  text,
  getText,
  onCopy,
  onCopied,
  label,
  copiedLabel = '已复制',
  resetMs = 1800,
  size = 'sm',
  variant = 'outline',
  className = '',
  title,
  ariaLabel,
  testId,
  disabled = false,
}) => {
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isOff = effectiveLevel === 'off';
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = useCallback(async () => {
    if (disabled) return;
    let ok = false;
    if (onCopy) {
      ok = (await onCopy()) !== false;
    } else {
      ok = await copyToClipboard(getText ? getText() : text ?? '');
    }
    if (ok) {
      setCopied(true);
      onCopied?.();
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, resetMs);
    }
  }, [disabled, getText, onCopied, onCopy, resetMs, text]);

  const iconSize = size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5';
  const displayLabel = copied ? (label !== undefined ? copiedLabel : undefined) : label;

  return (
    <m.button
      type="button"
      onClick={handleClick}
      disabled={disabled}
      title={title || (copied ? copiedLabel : label || '复制')}
      aria-label={ariaLabel || (copied ? copiedLabel : label || '复制')}
      data-testid={testId}
      data-copied={copied ? 'true' : 'false'}
      whileTap={allowSpringLayout && !disabled ? { scale: 0.96 } : undefined}
      className={`inline-flex items-center justify-center font-medium border whitespace-nowrap transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 disabled:opacity-50 disabled:cursor-not-allowed ${COPY_SIZES[size]} ${
        copied
          ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-300/90 dark:border-emerald-500/40 shadow-[0_0_0_3px_rgba(16,185,129,0.14)]'
          : COPY_VARIANTS[variant]
      } ${className}`.trim()}
    >
      <span className="relative inline-flex items-center justify-center">
        <AnimatePresence mode="wait" initial={false}>
          {copied ? (
            <m.span
              key="check"
              initial={isOff ? false : { scale: 0.55, opacity: 0, rotate: -18 }}
              animate={{ scale: 1, opacity: 1, rotate: 0 }}
              exit={isOff ? undefined : { scale: 0.65, opacity: 0 }}
              transition={isOff ? { duration: 0 } : SPRING_BOUNCE}
              className="inline-flex items-center justify-center"
            >
              <Check className={`${iconSize} text-emerald-600 dark:text-emerald-400`} />
            </m.span>
          ) : (
            <m.span
              key="copy"
              initial={isOff ? false : { scale: 0.75, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={isOff ? undefined : { scale: 0.75, opacity: 0 }}
              transition={isOff ? { duration: 0 } : { duration: 0.12, ease: EASE_EDITORIAL }}
              className="inline-flex items-center justify-center"
            >
              <Copy className={iconSize} />
            </m.span>
          )}
        </AnimatePresence>
      </span>
      {displayLabel && <span>{displayLabel}</span>}
    </m.button>
  );
};

// 4. AnimatedTabs — 无障碍 tablist + layoutId 弹簧滑动指示胶囊
export interface AnimatedTabItem<T extends string = string> {
  key: T;
  label: React.ReactNode;
  count?: number;
  icon?: React.ReactNode;
  testId?: string;
  disabled?: boolean;
}

export interface AnimatedTabsProps<T extends string = string> {
  items: readonly AnimatedTabItem<T>[];
  value: T;
  onChange: (key: T) => void;
  layoutId?: string;
  size?: 'sm' | 'md';
  variant?: 'pill' | 'underline' | 'segmented';
  ariaLabel?: string;
  className?: string;
}

export function AnimatedTabs<T extends string = string>({
  items,
  value,
  onChange,
  layoutId,
  size = 'md',
  variant = 'pill',
  ariaLabel = '标签切换',
  className = '',
}: AnimatedTabsProps<T>): React.ReactElement {
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const autoId = useId();
  const resolvedLayoutId = layoutId || `animated-tabs-${autoId}`;
  const isOff = effectiveLevel === 'off';

  const containerStyle =
    variant === 'segmented'
      ? 'inline-flex items-center gap-0.5 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700/70'
      : variant === 'underline'
        ? 'inline-flex items-center gap-1 border-b border-slate-200 dark:border-slate-800'
        : 'inline-flex flex-wrap items-center gap-1';

  const btnPadding = size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-sm';

  return (
    <div role="tablist" aria-label={ariaLabel} className={`${containerStyle} ${className}`.trim()}>
      {items.map((item) => {
        const isActive = item.key === value;
        return (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            disabled={item.disabled}
            data-testid={item.testId}
            onClick={() => !item.disabled && onChange(item.key)}
            className={`relative inline-flex items-center gap-1.5 font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 ${btnPadding} ${
              variant === 'underline' ? 'rounded-t-lg pb-2' : 'rounded-lg'
            } ${
              isActive
                ? variant === 'segmented'
                  ? 'text-slate-900 dark:text-white'
                  : 'text-primary-700 dark:text-primary-300'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            } ${item.disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'}`.trim()}
          >
            {isActive && (
              <m.span
                layoutId={allowSpringLayout ? resolvedLayoutId : undefined}
                transition={isOff ? { duration: 0 } : SPRING_TABS}
                aria-hidden="true"
                className={
                  variant === 'underline'
                    ? 'absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-primary-600 dark:bg-primary-400'
                    : variant === 'segmented'
                      ? 'absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-sm border border-slate-200/80 dark:border-slate-700/80'
                      : 'absolute inset-0 rounded-lg bg-primary-50/90 dark:bg-primary-500/15 border border-primary-200/80 dark:border-primary-500/30'
                }
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {item.icon}
              <span>{item.label}</span>
              {typeof item.count === 'number' && (
                <span
                  className={`inline-flex items-center justify-center px-1.5 rounded-full text-[11px] tabular-nums ${
                    isActive
                      ? 'bg-primary-100/90 dark:bg-primary-500/25 text-primary-700 dark:text-primary-200'
                      : 'bg-slate-200/70 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {item.count}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

// 5. SpringCollapse — 平滑高度展开/收起容器
export interface SpringCollapseProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  contentClassName?: string;
  id?: string;
}

export const SpringCollapse: React.FC<SpringCollapseProps> = ({
  open,
  children,
  className = '',
  contentClassName = '',
  id,
}) => {
  const { effectiveLevel } = useMotion();
  const isOff = effectiveLevel === 'off';

  return (
    <AnimatePresence initial={false}>
      {open && (
        <m.div
          key="spring-collapse-panel"
          id={id}
          initial={isOff ? false : { height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={isOff ? { opacity: 0, transition: { duration: 0 } } : { height: 0, opacity: 0 }}
          transition={
            isOff
              ? { duration: 0 }
              : { height: SPRING_PANEL, opacity: { duration: 0.18, ease: EASE_EDITORIAL } }
          }
          style={{ overflow: 'hidden' }}
          className={className}
        >
          <div className={contentClassName}>{children}</div>
        </m.div>
      )}
    </AnimatePresence>
  );
};

// 6. SpotlightCard — 纯 CSS 自定义属性指针聚光卡片（零 React re-render）
export interface SpotlightCardProps extends React.HTMLAttributes<HTMLElement> {
  as?: 'div' | 'article' | 'section';
  children: React.ReactNode;
  spotlightColor?: string;
  disabled?: boolean;
}

export const SpotlightCard: React.FC<SpotlightCardProps> = ({
  as = 'div',
  children,
  className = '',
  spotlightColor,
  disabled = false,
  style,
  onPointerMove,
  ...rest
}) => {
  const { allowSpotlight } = useMotion();
  const active = allowSpotlight && !disabled;

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (active) {
        const el = event.currentTarget;
        const rect = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${Math.round(event.clientX - rect.left)}px`);
        el.style.setProperty('--my', `${Math.round(event.clientY - rect.top)}px`);
      }
      onPointerMove?.(event);
    },
    [active, onPointerMove],
  );

  const mergedStyle: React.CSSProperties = spotlightColor
    ? ({ ...style, '--spotlight-color': spotlightColor } as React.CSSProperties)
    : style || {};
  const mergedClass = `${active ? 'spotlight-card' : ''} ${className}`.trim();
  const Tag = as;

  return (
    <Tag className={mergedClass} style={mergedStyle} onPointerMove={handlePointerMove} {...rest}>
      {children}
    </Tag>
  );
};

// 7. BorderBeam — 纯 CSS 圆锥渐变旋转边框光束（视口外暂停，lite/off 隐藏）
export interface BorderBeamProps {
  className?: string;
  duration?: number;
  borderWidth?: number;
  colorFrom?: string;
  colorTo?: string;
  paused?: boolean;
}

export const BorderBeam: React.FC<BorderBeamProps> = ({
  className = '',
  duration = 8,
  borderWidth = 1.5,
  colorFrom,
  colorTo,
  paused = false,
}) => {
  const { allowAmbientLoop } = useMotion();
  const ref = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting);
      },
      { rootMargin: '60px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  if (!allowAmbientLoop) return null;

  const customStyle: React.CSSProperties = {
    '--beam-duration': `${duration}s`,
    '--beam-width': `${borderWidth}px`,
    ...(colorFrom ? { '--beam-from': colorFrom } : {}),
    ...(colorTo ? { '--beam-to': colorTo } : {}),
  } as React.CSSProperties;

  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-paused={paused || !inView ? 'true' : 'false'}
      style={customStyle}
      className={`border-beam pointer-events-none absolute inset-0 rounded-[inherit] ${className}`.trim()}
    />
  );
};
