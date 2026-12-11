import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icons } from './Icons';
import type { MarkdownHeadingItem } from '../utils/headings';

export interface ReadingOutlineProps {
  headings: MarkdownHeadingItem[];
  activeId: string;
  title?: string;
  asideClassName?: string;
  onSelect?: (id: string) => void;
}

export interface ReadingOutlineTriggerProps {
  count: number;
  activeIndex?: number;
  onClick: () => void;
  className?: string;
}

export interface ReadingOutlineMobileDrawerProps {
  open: boolean;
  onClose: () => void;
  headings: MarkdownHeadingItem[];
  activeId: string;
  title?: string;
  onSelect?: (id: string) => void;
}

const scrollToHeading = (headingId: string) => {
  const el = document.getElementById(headingId);
  if (el) {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: prefersReduced ? 'auto' : 'smooth', block: 'start' });
  }
  if (typeof window !== 'undefined') {
    window.history.replaceState(null, '', `#${headingId}`);
  }
};

const getIndentPx = (level: number, minLevel: number) => {
  const depth = Math.max(0, Math.min(3, level - minLevel));
  return 14 + depth * 12;
};

/**
 * Linear 风格阅读大纲（桌面端左侧 sticky 细线导轨）：
 * - 连续 1px 左侧细线 + 2px 锐利天蓝指示条（无圆角折断边框）；
 * - 章节进度计数器（tabular-nums，如 3 / 12）；
 * - 仅在 `<nav>` 内部同步 `nav.scrollTop`，绝不调用 `element.scrollIntoView()` 抢占页面滚动；
 * - 动态顶/底渐隐遮罩防止长目录底部半截裁切文字。
 */
const ReadingOutline: React.FC<ReadingOutlineProps> = ({
  headings,
  activeId,
  title = '目录大纲',
  asideClassName = 'hidden xl:block w-60 flex-shrink-0 pt-8 ml-6',
  onSelect,
}) => {
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Map<string, HTMLAnchorElement>>(new Map());
  const [fadeState, setFadeState] = useState<{ top: boolean; bottom: boolean }>({
    top: false,
    bottom: false,
  });

  const minLevel = useMemo(
    () => (headings.length > 0 ? Math.min(...headings.map((h) => h.level)) : 2),
    [headings],
  );

  const activeIndex = useMemo(() => {
    if (!activeId) return 0;
    const idx = headings.findIndex((h) => h.id === activeId);
    return idx >= 0 ? idx : 0;
  }, [headings, activeId]);

  const updateFadeMask = useCallback(() => {
    const nav = navRef.current;
    if (!nav) return;
    const hasOverflow = nav.scrollHeight > nav.clientHeight + 4;
    if (!hasOverflow) {
      setFadeState((prev) => (prev.top || prev.bottom ? { top: false, bottom: false } : prev));
      return;
    }
    const top = nav.scrollTop > 8;
    const bottom = nav.scrollTop + nav.clientHeight < nav.scrollHeight - 8;
    setFadeState((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);

  useEffect(() => {
    updateFadeMask();
    window.addEventListener('resize', updateFadeMask, { passive: true });
    return () => window.removeEventListener('resize', updateFadeMask);
  }, [headings.length, updateFadeMask]);

  // 仅在 <nav> 内部滚动保持当前激活标题可见，严禁调用 element.scrollIntoView() 劫持整页滚动
  useEffect(() => {
    const nav = navRef.current;
    if (!nav || !activeId) return;
    const activeEl = itemRefs.current.get(activeId);
    if (!activeEl) return;

    const navRect = nav.getBoundingClientRect();
    const itemRect = activeEl.getBoundingClientRect();
    const safePadding = 36;

    if (itemRect.top < navRect.top + safePadding) {
      nav.scrollTop = Math.max(0, nav.scrollTop - (navRect.top + safePadding - itemRect.top));
      updateFadeMask();
    } else if (itemRect.bottom > navRect.bottom - safePadding) {
      nav.scrollTop = nav.scrollTop + (itemRect.bottom - (navRect.bottom - safePadding));
      updateFadeMask();
    }
  }, [activeId, updateFadeMask]);

  if (headings.length === 0) return null;

  const maskClass =
    fadeState.top && fadeState.bottom
      ? 'toc-fade-mask-both'
      : fadeState.bottom
        ? 'toc-fade-mask'
        : fadeState.top
          ? 'toc-fade-mask-top'
          : '';

  return (
    <aside className={asideClassName} aria-label={title}>
      <div className="sticky top-24">
        <div className="flex items-center justify-between gap-2 pb-3 mb-2 border-b border-slate-200/80 dark:border-slate-800">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <Icons.BookOpen className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
            <span>{title}</span>
          </div>
          <span
            className="text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums"
            aria-label={`当前第 ${activeIndex + 1} 节，共 ${headings.length} 节`}
          >
            {activeIndex + 1} / {headings.length}
          </span>
        </div>

        <nav
          ref={navRef}
          onScroll={updateFadeMask}
          className={`toc-scrollbar relative max-h-[calc(100vh-11rem)] overflow-y-auto pr-2 pb-6 ${maskClass}`.trim()}
        >
          <div className="border-l border-slate-200 dark:border-slate-800 space-y-0.5">
            {headings.map((heading, idx) => {
              const isActive = activeId ? activeId === heading.id : idx === 0;
              return (
                <a
                  key={`${heading.id}-${idx}`}
                  ref={(el) => {
                    if (el) {
                      itemRefs.current.set(heading.id, el);
                    } else {
                      itemRefs.current.delete(heading.id);
                    }
                  }}
                  href={`#${heading.id}`}
                  aria-current={isActive ? 'location' : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    scrollToHeading(heading.id);
                    onSelect?.(heading.id);
                  }}
                  className={`toc-item relative block py-1.5 pr-2.5 text-[13px] leading-snug no-underline hover:no-underline transition-colors ${
                    isActive
                      ? "text-primary-600 dark:text-primary-400 font-medium bg-primary-50/60 dark:bg-primary-500/10 rounded-r-md before:content-[''] before:absolute before:-left-[1.5px] before:top-1 before:bottom-1 before:w-[2px] before:rounded-full before:bg-primary-500 dark:before:bg-primary-400"
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                  style={{ paddingLeft: `${getIndentPx(heading.level, minLevel)}px` }}
                >
                  <span className="line-clamp-2">{heading.text}</span>
                </a>
              );
            })}
          </div>
        </nav>
      </div>
    </aside>
  );
};

/** 移动端 / 窄屏目录触发按钮（<1280px 显示） */
export const ReadingOutlineTrigger: React.FC<ReadingOutlineTriggerProps> = ({
  count,
  activeIndex,
  onClick,
  className = '',
}) => {
  if (count <= 0) return null;

  return (
    <button
      type="button"
      onClick={onClick}
      className={`xl:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors ${className}`.trim()}
    >
      <Icons.BookOpen className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
      <span>目录</span>
      <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
        {typeof activeIndex === 'number' && activeIndex >= 0
          ? `${activeIndex + 1}/${count}`
          : count}
      </span>
    </button>
  );
};

/** 移动端 / 窄屏目录抽屉 */
export const ReadingOutlineMobileDrawer: React.FC<ReadingOutlineMobileDrawerProps> = ({
  open,
  onClose,
  headings,
  activeId,
  title = '目录大纲',
  onSelect,
}) => {
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const minLevel = useMemo(
    () => (headings.length > 0 ? Math.min(...headings.map((h) => h.level)) : 2),
    [headings],
  );

  const activeIndex = useMemo(() => {
    if (!activeId) return 0;
    const idx = headings.findIndex((h) => h.id === activeId);
    return idx >= 0 ? idx : 0;
  }, [headings, activeId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !activeId) return;
    const nav = navRef.current;
    const activeEl = itemRefs.current.get(activeId);
    if (!nav || !activeEl) return;
    const targetTop = Math.max(0, activeEl.offsetTop - nav.clientHeight / 3);
    nav.scrollTop = targetTop;
  }, [open, activeId]);

  if (!open || headings.length === 0) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 xl:hidden"
    >
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <div className="absolute bottom-0 inset-x-0 rounded-t-2xl bg-white dark:bg-slate-900 border-t border-slate-200/80 dark:border-slate-800 shadow-2xl max-h-[72vh] flex flex-col overflow-hidden fade-up">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2">
            <Icons.BookOpen className="w-4 h-4 text-primary-500 dark:text-primary-400" />
            <span className="text-sm font-semibold text-slate-900 dark:text-white">{title}</span>
            <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
              {activeIndex + 1} / {headings.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭目录"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <Icons.X className="w-4 h-4" />
          </button>
        </div>

        <nav ref={navRef} className="toc-scrollbar overflow-y-auto px-4 py-3 pb-6 flex-1">
          <div className="border-l border-slate-200 dark:border-slate-800 space-y-0.5">
            {headings.map((heading, idx) => {
              const isActive = activeId ? activeId === heading.id : idx === 0;
              return (
                <button
                  key={`${heading.id}-${idx}`}
                  ref={(el) => {
                    if (el) {
                      itemRefs.current.set(heading.id, el);
                    } else {
                      itemRefs.current.delete(heading.id);
                    }
                  }}
                  type="button"
                  onClick={() => {
                    scrollToHeading(heading.id);
                    onSelect?.(heading.id);
                    onClose();
                  }}
                  className={`relative w-full text-left py-2 pr-3 text-sm leading-snug transition-colors ${
                    isActive
                      ? "text-primary-600 dark:text-primary-400 font-medium bg-primary-50/70 dark:bg-primary-500/10 rounded-r-md before:content-[''] before:absolute before:-left-[1.5px] before:top-1.5 before:bottom-1.5 before:w-[2px] before:rounded-full before:bg-primary-500 dark:before:bg-primary-400"
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/60 rounded-r-md'
                  }`}
                  style={{ paddingLeft: `${getIndentPx(heading.level, minLevel)}px` }}
                >
                  {heading.text}
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
};

export default ReadingOutline;
