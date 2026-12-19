import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from './Toast';

export interface SelectionQuoteToolbarProps {
  containerRef: React.RefObject<HTMLElement | null>;
  title: string;
  url?: string;
  onQuoteToComment: (selectedText: string) => void;
}

interface ToolbarState {
  text: string;
  x: number;
  y: number;
  placement: 'top' | 'bottom';
}

const MIN_SELECTION_CHARS = 8;
const MAX_SELECTION_CHARS = 300;
const IGNORE_SELECTOR =
  'input, textarea, select, button, [contenteditable="true"], [data-quote-ignore="true"], .code-copy-btn, pre button';

function isIgnoredNode(node: Node | null): boolean {
  if (!node) return true;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!el) return true;
  return Boolean(el.closest(IGNORE_SELECTOR));
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back to execCommand
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const SelectionQuoteToolbar: React.FC<SelectionQuoteToolbarProps> = ({
  containerRef,
  title,
  url,
  onQuoteToComment,
}) => {
  const { showToast } = useToast();
  const [toolbar, setToolbar] = useState<ToolbarState | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const hideToolbar = useCallback(() => {
    setToolbar(null);
  }, []);

  const evaluateSelection = useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      setToolbar(null);
      return;
    }

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setToolbar(null);
      return;
    }

    const { anchorNode, focusNode } = selection;
    if (!anchorNode || !focusNode) {
      setToolbar(null);
      return;
    }

    // 选区必须在正文容器内，且避开输入框/按钮/代码块复制按钮
    if (!container.contains(anchorNode) || !container.contains(focusNode)) {
      setToolbar(null);
      return;
    }
    if (isIgnoredNode(anchorNode) || isIgnoredNode(focusNode)) {
      setToolbar(null);
      return;
    }

    const cleaned = selection.toString().replace(/\s+/g, ' ').trim();
    if (cleaned.length < MIN_SELECTION_CHARS || cleaned.length > MAX_SELECTION_CHARS) {
      setToolbar(null);
      return;
    }

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      setToolbar(null);
      return;
    }

    const viewportW = window.innerWidth;
    const rawCenterX = rect.left + rect.width / 2;
    // 预留安全边距，避免在窄屏（390px）溢出视口
    const halfWidthGuard = Math.min(156, viewportW / 2 - 12);
    const clampedX = Math.max(halfWidthGuard, Math.min(viewportW - halfWidthGuard, rawCenterX));
    const placeBelow = rect.top < 84;
    const y = placeBelow ? rect.bottom + 10 : rect.top - 10;

    setToolbar({
      text: cleaned,
      x: clampedX,
      y,
      placement: placeBelow ? 'bottom' : 'top',
    });
  }, [containerRef]);

  useEffect(() => {
    const scheduleEvaluate = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        evaluateSelection();
      }, 40);
    };

    const handleMouseDown = (ev: MouseEvent) => {
      if (toolbarRef.current && toolbarRef.current.contains(ev.target as Node)) {
        return;
      }
      setToolbar(null);
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setToolbar(null);
      }
    };

    const handleScrollOrResize = () => {
      setToolbar(null);
    };

    document.addEventListener('mouseup', scheduleEvaluate);
    document.addEventListener('keyup', scheduleEvaluate);
    document.addEventListener('selectionchange', scheduleEvaluate);
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, { passive: true });
    window.addEventListener('resize', handleScrollOrResize, { passive: true });
    window.addEventListener('blur', handleScrollOrResize);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      document.removeEventListener('mouseup', scheduleEvaluate);
      document.removeEventListener('keyup', scheduleEvaluate);
      document.removeEventListener('selectionchange', scheduleEvaluate);
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('blur', handleScrollOrResize);
    };
  }, [evaluateSelection]);

  const clearNativeSelection = () => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
  };

  const handleQuote = () => {
    if (!toolbar) return;
    const selected = toolbar.text;
    clearNativeSelection();
    hideToolbar();
    onQuoteToComment(selected);
  };

  const handleAskAI = () => {
    if (!toolbar) return;
    const selected = toolbar.text;
    const question = `请针对《${title}》中的这段论述深入解释并分析边界：\n> ${selected}`;
    window.dispatchEvent(
      new CustomEvent('poro-ask', {
        detail: { question },
      }),
    );
    clearNativeSelection();
    hideToolbar();
    showToast('已唤起小魄罗深入解读选中论述', 'info');
  };

  const handleCopyQuote = async () => {
    if (!toolbar) return;
    const selected = toolbar.text;
    const canonicalUrl = url || window.location.href;
    const quoteCard = `> 「${selected}」\n—— 摘自《${title}》\n${canonicalUrl}`;
    const ok = await copyTextWithFallback(quoteCard);
    clearNativeSelection();
    hideToolbar();
    if (ok) {
      showToast('金句引用卡片已复制', 'success');
    } else {
      showToast('复制失败，请手动复制', 'error');
    }
  };

  if (!toolbar) return null;

  return (
    <div
      ref={toolbarRef}
      data-quote-ignore="true"
      role="toolbar"
      aria-label="划词伴读工具条"
      onMouseDown={(ev) => ev.preventDefault()}
      style={{
        left: `${toolbar.x}px`,
        top: `${toolbar.y}px`,
        transform:
          toolbar.placement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
      }}
      className="fixed z-50 flex items-center gap-0.5 rounded-full border border-slate-700/80 bg-slate-900/95 dark:bg-slate-950/95 backdrop-blur-md px-1.5 py-1 text-xs font-medium text-slate-100 shadow-xl shadow-slate-950/30 select-none animate-fade-in"
    >
      <button
        type="button"
        onClick={handleQuote}
        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-white/10 active:scale-95 transition-all whitespace-nowrap"
      >
        <span aria-hidden="true">💬</span>
        <span>引用探讨</span>
      </button>

      <span className="h-3.5 w-px bg-slate-700/80" aria-hidden="true" />

      <button
        type="button"
        onClick={handleAskAI}
        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-sky-300 hover:bg-sky-400/15 hover:text-sky-200 active:scale-95 transition-all whitespace-nowrap"
      >
        <span aria-hidden="true">🤖</span>
        <span>追问 AI</span>
      </button>

      <span className="h-3.5 w-px bg-slate-700/80" aria-hidden="true" />

      <button
        type="button"
        onClick={() => void handleCopyQuote()}
        className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 hover:bg-white/10 active:scale-95 transition-all whitespace-nowrap"
      >
        <span aria-hidden="true">📋</span>
        <span>复制金句</span>
      </button>
    </div>
  );
};

export default SelectionQuoteToolbar;
