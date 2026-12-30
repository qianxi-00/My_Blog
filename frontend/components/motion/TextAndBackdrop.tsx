import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as m from 'motion/react-m';
import { useMotion } from '../../contexts/MotionContext';
import { EASE_EDITORIAL } from '../../utils/motionTokens';

/* ============================================================================
 * 1. SplitText — 社论级分段入场文字（不阻塞 LCP，initial opacity 0.92）
 * ========================================================================== */

export interface SplitTextProps {
  text: string;
  as?: 'h1' | 'h2' | 'h3' | 'span' | 'p';
  className?: string;
  segmentBy?: 'auto' | 'chars' | 'words';
  staggerMs?: number;
  delayMs?: number;
}

function splitTextSegments(text: string, segmentBy: 'auto' | 'chars' | 'words'): string[] {
  if (!text) return [];
  if (segmentBy === 'words') {
    return text.split(/(\s+)/).filter(Boolean);
  }
  if (segmentBy === 'chars') {
    return Array.from(text);
  }
  // auto：短文案或含中文按字切分（最多 48 个节点）；长英文按词切分保持 DOM 精简
  const chars = Array.from(text);
  const hasCjk = /[\u4e00-\u9fff]/.test(text);
  if (chars.length <= 48 && (hasCjk || !/\s/.test(text))) {
    return chars;
  }
  return text.split(/(\s+)/).filter(Boolean);
}

export const SplitText: React.FC<SplitTextProps> = ({
  text,
  as = 'span',
  className = '',
  segmentBy = 'auto',
  staggerMs = 22,
  delayMs = 0,
}) => {
  const { effectiveLevel } = useMotion();
  const isOff = effectiveLevel === 'off';

  const segments = useMemo(
    () => (isOff ? [] : splitTextSegments(text, segmentBy)),
    [isOff, text, segmentBy],
  );

  const content = isOff
    ? text
    : segments.map((segment, index) => {
        if (/^\s+$/.test(segment)) {
          return <React.Fragment key={`ws-${index}`}>{segment}</React.Fragment>;
        }
        return (
          <m.span
            key={`seg-${index}`}
            aria-hidden="true"
            className="inline-block"
            initial={{ opacity: 0.92, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{
              duration: 0.34,
              delay: (delayMs + Math.min(index, 24) * staggerMs) / 1000,
              ease: EASE_EDITORIAL,
            }}
          >
            {segment}
          </m.span>
        );
      });

  const Tag = as;
  return (
    <Tag aria-label={text} className={className}>
      {content}
    </Tag>
  );
};

/* ============================================================================
 * 2. ShinyText — 纯 CSS 金属扫光文字
 * ========================================================================== */

export interface ShinyTextProps {
  children: React.ReactNode;
  className?: string;
  disabled?: boolean;
  speedSeconds?: number;
}

export const ShinyText: React.FC<ShinyTextProps> = ({
  children,
  className = '',
  disabled = false,
  speedSeconds = 5,
}) => {
  const { allowAmbientLoop } = useMotion();
  const active = allowAmbientLoop && !disabled;

  return (
    <span
      style={
        active
          ? ({ '--shiny-duration': `${speedSeconds}s` } as React.CSSProperties)
          : undefined
      }
      className={`${active ? 'shiny-text' : ''} ${className}`.trim()}
    >
      {children}
    </span>
  );
};

/* ============================================================================
 * 3. EditorialAuroraBackdrop — GPU 双层社论极光 + 微点阵（视口外/非 full 暂停）
 * ========================================================================== */

export interface EditorialAuroraBackdropProps {
  className?: string;
  intensity?: 'subtle' | 'normal' | 'vivid';
  showGrid?: boolean;
}

const INTENSITY_OPACITY: Record<
  NonNullable<EditorialAuroraBackdropProps['intensity']>,
  string
> = {
  subtle: 'opacity-45 dark:opacity-55',
  normal: 'opacity-70 dark:opacity-80',
  vivid: 'opacity-90 dark:opacity-95',
};

export const EditorialAuroraBackdrop: React.FC<EditorialAuroraBackdropProps> = ({
  className = '',
  intensity = 'normal',
  showGrid = true,
}) => {
  const { allowAmbientLoop, effectiveLevel } = useMotion();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }

    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setInView(entry.isIntersecting);
        }
      },
      { rootMargin: '120px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  if (effectiveLevel === 'off') {
    return null;
  }

  const isPaused = !allowAmbientLoop || !inView;

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      data-paused={isPaused ? 'true' : 'false'}
      className={`editorial-aurora-backdrop pointer-events-none absolute inset-0 overflow-hidden ${INTENSITY_OPACITY[intensity]} ${className}`.trim()}
    >
      <div className="editorial-aurora-blob editorial-aurora-blob--primary" />
      <div className="editorial-aurora-blob editorial-aurora-blob--secondary" />
      {showGrid && <div className="editorial-aurora-grid" />}
    </div>
  );
};
