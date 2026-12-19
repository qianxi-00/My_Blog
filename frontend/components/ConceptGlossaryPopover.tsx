import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  FlaskConical,
  MessageSquare,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  GLOSSARY_CLUSTER_MAP,
  GlossaryTerm,
  detectGlossaryTermsInText,
  findGlossaryTermForText,
} from '../utils/glossaryCatalog';

export const CONCEPT_LENS_STORAGE_KEY = 'devlog_concept_lens_enabled_v1';

export function readConceptLensEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(CONCEPT_LENS_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function writeConceptLensEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CONCEPT_LENS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage quota errors
  }
}

export interface ConceptGlossaryPopoverProps {
  proseContainerRef: React.RefObject<HTMLElement | null>;
  title: string;
  summary?: string | null;
  tags?: readonly string[];
  contentText?: string | null;
  className?: string;
}

interface ActiveLensPopover {
  term: GlossaryTerm;
  x: number;
  y: number;
  placement: 'top' | 'bottom';
  pinned: boolean;
}

const PROSE_IGNORE_SELECTOR =
  'pre, .katex, .katex-display, [data-mermaid="true"], svg, button, input, textarea, select, a, [data-quote-ignore="true"], .code-copy-btn';

const INLINE_TERM_SELECTOR = 'code, strong, em, b, mark, [data-glossary-term]';

function computePopoverCoords(rect: DOMRect): { x: number; y: number; placement: 'top' | 'bottom' } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const cardWidth = Math.min(360, vw - 24);
  const half = cardWidth / 2;
  const centerX = rect.left + rect.width / 2;
  const x = Math.max(12 + half, Math.min(vw - 12 - half, centerX));

  const spaceBelow = vh - rect.bottom;
  const spaceAbove = rect.top;
  if (spaceBelow >= 270 || spaceBelow >= spaceAbove) {
    return {
      x,
      y: Math.min(vh - 16, rect.bottom + 10),
      placement: 'bottom',
    };
  }
  return {
    x,
    y: Math.max(16, rect.top - 10),
    placement: 'top',
  };
}

/**
 * 非侵入式「🔍 术语透镜（Concept Lens）」：
 * 1. 顶部「本文涉及核心概念」自动识别条 + 一键开关（零 DOM 改写、零 CLS 布局偏移）
 * 2. 开启时在 proseContainerRef 上挂载单点轻量事件委托，悬停/点击正文中的内联技术术语（`<code>`/`<strong>` 等，严密避开 `<pre>` 代码块与 KaTeX/Mermaid）即可弹出精致玻璃微卡片
 */
const ConceptGlossaryPopover: React.FC<ConceptGlossaryPopoverProps> = ({
  proseContainerRef,
  title,
  summary,
  tags,
  contentText,
  className = '',
}) => {
  const [lensEnabled, setLensEnabled] = useState<boolean>(() => readConceptLensEnabled());
  const [popover, setPopover] = useState<ActiveLensPopover | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const hoverOpenTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
  }, []);

  const detectedTerms = useMemo(
    () =>
      detectGlossaryTermsInText(
        {
          title,
          summary,
          tags,
          body: contentText,
        },
        10,
      ),
    [title, summary, tags, contentText],
  );

  const toggleLens = useCallback(() => {
    setLensEnabled((prev) => {
      const next = !prev;
      writeConceptLensEnabled(next);
      if (!next) {
        clearTimers();
        setPopover(null);
      }
      return next;
    });
  }, [clearTimers]);

  const openForElement = useCallback(
    (term: GlossaryTerm, anchorEl: HTMLElement, pinned: boolean) => {
      clearTimers();
      const rect = anchorEl.getBoundingClientRect();
      const coords = computePopoverCoords(rect);
      setPopover({
        term,
        ...coords,
        pinned,
      });
    },
    [clearTimers],
  );

  const scheduleHoverClose = useCallback(() => {
    clearTimers();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setPopover((prev) => (prev && !prev.pinned ? null : prev));
    }, 180);
  }, [clearTimers]);

  // 正文容器轻量事件委托：零 DOM 改写，绝不破坏 PreRenderedArticle / 代码块 / KaTeX / Mermaid
  useEffect(() => {
    const container = proseContainerRef.current;
    if (!container) return;

    if (!lensEnabled) {
      container.removeAttribute('data-concept-lens');
      return;
    }
    container.setAttribute('data-concept-lens', 'on');

    const resolveTargetTerm = (
      rawTarget: EventTarget | null,
    ): { term: GlossaryTerm; el: HTMLElement } | null => {
      if (!(rawTarget instanceof HTMLElement)) return null;
      if (rawTarget.closest(PROSE_IGNORE_SELECTOR)) return null;
      const inlineEl = rawTarget.closest(INLINE_TERM_SELECTOR) as HTMLElement | null;
      if (!inlineEl || !container.contains(inlineEl)) return null;
      if (inlineEl.closest(PROSE_IGNORE_SELECTOR)) return null;
      const candidate =
        inlineEl.getAttribute('data-glossary-term') || inlineEl.textContent || '';
      const term = findGlossaryTermForText(candidate);
      if (!term) return null;
      return { term, el: inlineEl };
    };

    const handleClick = (ev: MouseEvent) => {
      // 用户正在划词选择时不抢焦点
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length >= 3) return;
      const hit = resolveTargetTerm(ev.target);
      if (!hit) return;
      openForElement(hit.term, hit.el, true);
    };

    const handlePointerOver = (ev: PointerEvent) => {
      if (ev.pointerType !== 'mouse') return;
      const hit = resolveTargetTerm(ev.target);
      if (!hit) return;
      clearTimers();
      hoverOpenTimerRef.current = window.setTimeout(() => {
        setPopover((prev) => {
          if (prev?.pinned && prev.term.id !== hit.term.id) return prev;
          const coords = computePopoverCoords(hit.el.getBoundingClientRect());
          return {
            term: hit.term,
            ...coords,
            pinned: prev?.pinned && prev.term.id === hit.term.id ? true : false,
          };
        });
      }, 220);
    };

    const handlePointerOut = (ev: PointerEvent) => {
      if (ev.pointerType !== 'mouse') return;
      const related = ev.relatedTarget as Node | null;
      if (related && popoverRef.current?.contains(related)) return;
      const hit = resolveTargetTerm(ev.target);
      if (!hit) return;
      scheduleHoverClose();
    };

    container.addEventListener('click', handleClick);
    container.addEventListener('pointerover', handlePointerOver);
    container.addEventListener('pointerout', handlePointerOut);

    return () => {
      clearTimers();
      container.removeAttribute('data-concept-lens');
      container.removeEventListener('click', handleClick);
      container.removeEventListener('pointerover', handlePointerOver);
      container.removeEventListener('pointerout', handlePointerOut);
    };
  }, [proseContainerRef, lensEnabled, openForElement, scheduleHoverClose, clearTimers]);

  // Escape / 点击外部 / 滚动关闭
  useEffect(() => {
    if (!popover) return;
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setPopover(null);
    };
    const handleOutside = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.('[data-concept-lens-trigger="true"]')) return;
      if (
        proseContainerRef.current?.contains(target) &&
        (target as HTMLElement).closest?.(INLINE_TERM_SELECTOR)
      ) {
        return;
      }
      setPopover(null);
    };
    const handleScroll = () => {
      setPopover((prev) => (prev && !prev.pinned ? null : prev));
    };

    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', handleScroll);
    };
  }, [popover, proseContainerRef]);

  const activeCluster = popover ? GLOSSARY_CLUSTER_MAP[popover.term.cluster] : null;

  return (
    <>
      {/* 顶部「本文涉及核心概念」自动识别条 + 术语透镜开关 */}
      <div
        data-quote-ignore="true"
        data-testid="concept-lens-bar"
        className={`rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/50 px-3.5 py-2.5 sm:px-4 transition-colors ${className}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
              <span>本文涉及核心概念</span>
            </span>

            {detectedTerms.length > 0 ? (
              detectedTerms.map((term) => {
                const isSelected = popover?.term.id === term.id;
                return (
                  <button
                    key={term.id}
                    type="button"
                    data-concept-lens-trigger="true"
                    onClick={(ev) => openForElement(term, ev.currentTarget, true)}
                    onMouseEnter={(ev) => {
                      if (!lensEnabled) return;
                      const el = ev.currentTarget;
                      clearTimers();
                      hoverOpenTimerRef.current = window.setTimeout(() => {
                        setPopover((prev) => {
                          if (prev?.pinned && prev.term.id !== term.id) return prev;
                          const coords = computePopoverCoords(el.getBoundingClientRect());
                          return { term, ...coords, pinned: false };
                        });
                      }, 180);
                    }}
                    onMouseLeave={() => {
                      if (!lensEnabled) return;
                      scheduleHoverClose();
                    }}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      isSelected
                        ? 'border-primary-400 dark:border-primary-500 bg-primary-50 dark:bg-primary-500/20 text-primary-700 dark:text-primary-200'
                        : 'border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400'
                    }`}
                  >
                    <span>{term.term}</span>
                  </button>
                );
              })
            ) : (
              <Link
                to="/glossary"
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
              >
                浏览 66 词 AI 与系统概念百科 →
              </Link>
            )}
          </div>

          <button
            type="button"
            onClick={toggleLens}
            aria-pressed={lensEnabled}
            data-testid="concept-lens-toggle"
            title={
              lensEnabled
                ? '术语透镜已开启：点击或悬停正文技术术语/概念胶囊即弹微卡片'
                : '术语透镜已关闭：点击重新开启'
            }
            className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              lensEnabled
                ? 'border-primary-300/90 dark:border-primary-500/40 bg-primary-50/90 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300'
                : 'border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <Search className="w-3 h-3" />
            <span>术语透镜</span>
            <span
              className={`inline-block w-1.5 h-1.5 rounded-full ${
                lensEnabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
              }`}
            />
          </button>
        </div>
      </div>

      {/* 玻璃态术语透镜微卡片 */}
      {popover && activeCluster && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label={`概念释义：${popover.term.term}`}
          data-quote-ignore="true"
          data-testid="concept-lens-popover"
          onMouseEnter={clearTimers}
          onMouseLeave={() => {
            if (!popover.pinned) scheduleHoverClose();
          }}
          style={{
            left: `${popover.x}px`,
            top: `${popover.y}px`,
            transform:
              popover.placement === 'bottom'
                ? 'translate(-50%, 0)'
                : 'translate(-50%, -100%)',
          }}
          className="fixed z-[60] w-[min(360px,calc(100vw-24px))] rounded-2xl border border-slate-200/90 dark:border-slate-700/85 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-2xl shadow-slate-900/15 dark:shadow-black/50 p-4 space-y-3 text-left"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${activeCluster.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${activeCluster.dotClass}`} />
                  {activeCluster.shortLabel}
                </span>
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug break-words">
                {popover.term.term}
                <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                  {popover.term.zhName}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPopover(null)}
              aria-label="关闭术语微卡片"
              className="shrink-0 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed break-words">
            {popover.term.intuition}
          </p>

          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 px-2.5 py-2 space-y-1">
            <code className="block font-mono text-[11px] text-slate-800 dark:text-slate-100 break-words leading-relaxed">
              {popover.term.formula}
            </code>
            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
              {popover.term.complexity}
            </div>
          </div>

          <div className="flex items-start gap-1.5 rounded-lg bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/20 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200 leading-snug">
            <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span className="min-w-0 break-words">{popover.term.pitfall}</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
            <Link
              to={`/glossary?term=${encodeURIComponent(popover.term.id)}`}
              onClick={() => setPopover(null)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
            >
              <BookOpen className="w-3 h-3" />
              <span>词典详情</span>
              <ArrowUpRight className="w-3 h-3 opacity-60" />
            </Link>

            {popover.term.labLink && (
              <Link
                to={popover.term.labLink.to}
                onClick={() => setPopover(null)}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/90 dark:border-indigo-500/35 bg-indigo-50 dark:bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25 transition-colors no-underline hover:no-underline"
              >
                <FlaskConical className="w-3 h-3" />
                <span>去实验室</span>
              </Link>
            )}

            <button
              type="button"
              onClick={() => {
                const q = popover.term.poroQuestion;
                setPopover(null);
                window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question: q } }));
              }}
              className="ml-auto inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-primary-600 hover:bg-slate-800 dark:hover:bg-primary-500 text-white px-2.5 py-1 text-[11px] font-medium transition-colors"
            >
              <MessageSquare className="w-3 h-3" />
              <span>问小魄罗</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export default ConceptGlossaryPopover;
