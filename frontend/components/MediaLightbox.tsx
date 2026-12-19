import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from './Icons';

export type MediaLightboxItem =
  | {
      type: 'image';
      src: string;
      alt?: string;
    }
  | {
      type: 'svg';
      svgHtml: string;
      title?: string;
      naturalWidth?: number;
      naturalHeight?: number;
    };

export interface MediaLightboxProps {
  item: MediaLightboxItem | null;
  onClose: () => void;
}

const MIN_SCALE = 0.5;
const MAX_SCALE = 4;
const STEP_SCALE = 0.25;
const ACTION_FEEDBACK_MS = 1800;

const clamp = (val: number, min: number, max: number) => Math.min(max, Math.max(min, val));

function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

function sanitizeSvgFilename(title?: string): string {
  const base = (title || 'diagram')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  return `${base || 'diagram'}.svg`;
}

function normalizeSvgMarkup(svgHtml: string): string {
  let normalized = svgHtml.trim();
  if (!normalized) return '';
  if (/<svg\b/i.test(normalized)) {
    normalized = normalized.replace(/<svg\b([^>]*)>/i, (_match, rawAttrs: string) => {
      let nextAttrs = rawAttrs;
      if (!/\bxmlns=/.test(nextAttrs)) {
        nextAttrs += ' xmlns="http://www.w3.org/2000/svg"';
      }
      return `<svg${nextAttrs}>`;
    });
  }
  return normalized.startsWith('<?xml')
    ? normalized
    : `<?xml version="1.0" encoding="UTF-8"?>\n${normalized}`;
}

function triggerSvgDownload(svgHtml: string, title?: string): boolean {
  const svgText = normalizeSvgMarkup(svgHtml);
  if (!svgText || typeof document === 'undefined' || typeof URL === 'undefined') {
    return false;
  }
  if (typeof URL.createObjectURL !== 'function') {
    return false;
  }
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = sanitizeSvgFilename(title);
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }, 1000);
  return true;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const nodes = container.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
  );
  return Array.from(nodes).filter((el) => !el.hasAttribute('aria-hidden'));
}

/**
 * 克隆页面内联 SVG（如 Mermaid 图表）用于灯箱高质量矢量预览：
 * - 为所有 id / url(#...) / href="#..." 加上 lb- 前缀，避免与页面原图 ID 冲突；
 * - 读取 viewBox 原始尺寸并移除 max-width:100% 限制，让宽流程图在灯箱中清晰展开、放大不发糊。
 */
export function serializeSvgForLightbox(svgEl: SVGSVGElement): {
  svgHtml: string;
  naturalWidth?: number;
  naturalHeight?: number;
} {
  let naturalWidth: number | undefined;
  let naturalHeight: number | undefined;

  const viewBoxAttr = svgEl.getAttribute('viewBox');
  if (viewBoxAttr) {
    const parts = viewBoxAttr
      .trim()
      .split(/[\s,]+/)
      .map((n) => Number(n));
    if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3]) && parts[2] > 0 && parts[3] > 0) {
      naturalWidth = Math.round(parts[2]);
      naturalHeight = Math.round(parts[3]);
    }
  }

  if (!naturalWidth || !naturalHeight) {
    const wAttr = Number.parseFloat(svgEl.getAttribute('width') || '');
    const hAttr = Number.parseFloat(svgEl.getAttribute('height') || '');
    if (Number.isFinite(wAttr) && wAttr > 0 && Number.isFinite(hAttr) && hAttr > 0) {
      naturalWidth = Math.round(wAttr);
      naturalHeight = Math.round(hAttr);
    } else {
      const rect = svgEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        naturalWidth = Math.round(rect.width);
        naturalHeight = Math.round(rect.height);
      }
    }
  }

  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  if (naturalWidth && naturalHeight) {
    clone.setAttribute('width', String(naturalWidth));
    clone.setAttribute('height', String(naturalHeight));
  }
  clone.style.maxWidth = 'none';
  clone.style.width = naturalWidth ? `${naturalWidth}px` : 'auto';
  clone.style.height = naturalHeight ? `${naturalHeight}px` : 'auto';
  clone.style.display = 'block';

  let html = clone.outerHTML;
  const ids = new Set<string>();
  html.replace(/\bid="([^"]+)"/g, (match, id: string) => {
    ids.add(id);
    return match;
  });
  for (const id of ids) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nextId = `lb-${id}`;
    html = html
      .replace(new RegExp(`\\bid="${escaped}"`, 'g'), `id="${nextId}"`)
      .replace(new RegExp(`url\\(#${escaped}\\)`, 'g'), `url(#${nextId})`)
      .replace(new RegExp(`href="#${escaped}"`, 'g'), `href="#${nextId}"`);
  }

  return { svgHtml: html, naturalWidth, naturalHeight };
}

const MediaLightbox: React.FC<MediaLightboxProps> = ({ item, onClose }) => {
  const titleId = useId();
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [fitMode, setFitMode] = useState<'fit' | 'actual'>('fit');
  const [actionFeedback, setActionFeedback] = useState<'idle' | 'copied' | 'downloaded' | 'error'>('idle');

  const dialogRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  }>({
    active: false,
    moved: false,
    pointerId: -1,
    startX: 0,
    startY: 0,
    originX: 0,
    originY: 0,
  });

  const isOpen = Boolean(item);

  const clearFeedbackTimer = useCallback(() => {
    if (feedbackTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(feedbackTimerRef.current);
      feedbackTimerRef.current = null;
    }
  }, []);

  const flashFeedback = useCallback(
    (status: 'copied' | 'downloaded' | 'error') => {
      clearFeedbackTimer();
      setActionFeedback(status);
      if (typeof window !== 'undefined') {
        feedbackTimerRef.current = window.setTimeout(() => {
          setActionFeedback('idle');
          feedbackTimerRef.current = null;
        }, ACTION_FEEDBACK_MS);
      }
    },
    [clearFeedbackTimer],
  );

  // 计算每次打开时的智能初始缩放：超宽 Mermaid 流程图默认按原尺寸清晰展示，避免再次缩成蚂蚁字
  const computeInitialView = useCallback((target: MediaLightboxItem | null) => {
    if (!target) {
      setScale(1);
      setOffset({ x: 0, y: 0 });
      setFitMode('fit');
      return;
    }

    if (target.type === 'svg' && target.naturalWidth && target.naturalHeight && typeof window !== 'undefined') {
      const availW = Math.max(320, window.innerWidth - 72);
      const availH = Math.max(240, window.innerHeight - 170);
      const aspect = target.naturalWidth / Math.max(1, target.naturalHeight);
      const fitScale = Math.min(availW / target.naturalWidth, availH / target.naturalHeight);

      if (aspect >= 2.2 && fitScale < 0.85) {
        // 超宽横向流程图：默认给到清晰可读的接近 1:1 比例（至少 0.95x），方便直接看清文字并左右拖拽
        setScale(clamp(Number(Math.max(0.95, fitScale * 1.45).toFixed(2)), MIN_SCALE, 1.35));
        setFitMode('actual');
      } else {
        setScale(clamp(Number(Math.min(1.5, Math.max(0.75, fitScale)).toFixed(2)), MIN_SCALE, MAX_SCALE));
        setFitMode('fit');
      }
      setOffset({ x: 0, y: 0 });
      return;
    }

    setScale(1);
    setOffset({ x: 0, y: 0 });
    setFitMode('fit');
  }, []);

  const resetToActualPercent = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setFitMode('fit');
  }, []);

  useEffect(() => {
    computeInitialView(item);
    clearFeedbackTimer();
    setActionFeedback('idle');
    return clearFeedbackTimer;
  }, [item, computeInitialView, clearFeedbackTimer]);

  // 焦点管理：打开时记录触发元素并将焦点移入对话框，关闭或卸载时归还焦点
  useEffect(() => {
    if (!isOpen) return;
    prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusDialog = () => {
      if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
        dialogRef.current.focus({ preventScroll: true });
      }
    };
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      const raf = window.requestAnimationFrame(focusDialog);
      return () => {
        window.cancelAnimationFrame(raf);
        const prev = prevFocusRef.current;
        prevFocusRef.current = null;
        if (prev && prev.isConnected && typeof prev.focus === 'function') {
          prev.focus({ preventScroll: true });
        }
      };
    }
    focusDialog();
    return () => {
      const prev = prevFocusRef.current;
      prevFocusRef.current = null;
      if (prev && prev.isConnected && typeof prev.focus === 'function') {
        prev.focus({ preventScroll: true });
      }
    };
  }, [isOpen]);

  // 锁定页面滚动 + 快捷键（ESC / + / = / - / _ / 0 / Tab 焦点陷阱）
  useEffect(() => {
    if (!item) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) {
          event.preventDefault();
          dialogRef.current.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || active === dialogRef.current || !dialogRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
        return;
      }

      if (event.metaKey || event.ctrlKey || event.altKey || isEditableEventTarget(event.target)) {
        return;
      }

      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        setScale((s) => clamp(Number((s + STEP_SCALE).toFixed(2)), MIN_SCALE, MAX_SCALE));
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        setScale((s) => clamp(Number((s - STEP_SCALE).toFixed(2)), MIN_SCALE, MAX_SCALE));
      } else if (event.key === '0') {
        event.preventDefault();
        resetToActualPercent();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [item, onClose, resetToActualPercent]);

  // 滚轮缩放（阻止底层页面滚动）
  useEffect(() => {
    const stage = stageRef.current;
    if (!item || !stage) return;

    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.15 : -0.15;
      setScale((prev) => clamp(Number((prev + delta).toFixed(2)), MIN_SCALE, MAX_SCALE));
    };

    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [item]);

  if (!item) return null;

  const caption = item.type === 'image' ? item.alt || '图片预览' : item.title || '图表预览';
  const zoomPercent = Math.round(scale * 100);

  const handleZoomIn = () => setScale((s) => clamp(Number((s + STEP_SCALE).toFixed(2)), MIN_SCALE, MAX_SCALE));
  const handleZoomOut = () => setScale((s) => clamp(Number((s - STEP_SCALE).toFixed(2)), MIN_SCALE, MAX_SCALE));

  const handleReset = () => {
    resetToActualPercent();
  };

  const handleCopyContent = async () => {
    const text = item.type === 'svg' ? normalizeSvgMarkup(item.svgHtml) : item.src;
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      flashFeedback('error');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      flashFeedback('copied');
    } catch {
      flashFeedback('error');
    }
  };

  const handleDownloadSvg = () => {
    if (item.type !== 'svg') return;
    const ok = triggerSvgDownload(item.svgHtml, item.title);
    flashFeedback(ok ? 'downloaded' : 'error');
  };

  const handleToggleFitActual = () => {
    if (fitMode === 'fit') {
      setFitMode('actual');
      setScale(item.type === 'svg' ? 1.25 : 1.75);
      setOffset({ x: 0, y: 0 });
    } else {
      setFitMode('fit');
      if (item.type === 'svg' && item.naturalWidth && item.naturalHeight && typeof window !== 'undefined') {
        const availW = Math.max(320, window.innerWidth - 72);
        const availH = Math.max(240, window.innerHeight - 170);
        const fitScale = Math.min(availW / item.naturalWidth, availH / item.naturalHeight, 1.5);
        setScale(clamp(Number(fitScale.toFixed(2)), MIN_SCALE, MAX_SCALE));
      } else {
        setScale(1);
      }
      setOffset({ x: 0, y: 0 });
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-lightbox-toolbar="1"]')) return;

    dragRef.current = {
      active: true,
      moved: false,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
    };
    setIsDragging(true);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // ignore synthetic events in unit tests
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = event.clientX - dragRef.current.startX;
    const dy = event.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragRef.current.moved = true;
    }
    setOffset({
      x: dragRef.current.originX + dx,
      y: dragRef.current.originY + dy,
    });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    setIsDragging(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }

    // 仅在点击纯空白背景且未拖拽时关闭灯箱
    if (!wasMoved && event.target === stageRef.current) {
      onClose();
    }
  };

  const handleDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (scale > 1.2) {
      handleReset();
    } else {
      setScale(item.type === 'svg' ? 1.6 : 2);
      setFitMode('actual');
    }
  };

  const dialog = (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={caption}
      aria-labelledby={titleId}
      data-testid="media-lightbox"
      className="fixed inset-0 z-[120] bg-slate-950/90 backdrop-blur-md flex flex-col select-none focus:outline-none"
    >
      {/* 顶部工具条 */}
      <div
        data-lightbox-toolbar="1"
        role="toolbar"
        aria-label="预览工具栏"
        className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 bg-slate-950/75 border-b border-white/10 text-slate-100 shrink-0"
      >
        <div className="min-w-0 flex items-center gap-2">
          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-white/10 text-slate-200 shrink-0">
            {item.type === 'svg' ? '矢量图表' : '图片'}
          </span>
          <p id={titleId} className="text-xs sm:text-sm text-slate-200 truncate">{caption}</p>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={scale <= MIN_SCALE}
            aria-label="缩小"
            title="缩小 (-)"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:cursor-not-allowed text-white transition-colors"
          >
            <Icons.ZoomOut className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleReset}
            aria-label="重置缩放"
            title="重置缩放至 100% (0)"
            data-testid="media-lightbox-zoom-badge"
            className="min-w-[3.6rem] h-8 px-2 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-mono font-semibold text-white transition-colors"
          >
            <span role="status" aria-live="polite" aria-atomic="true">
              {zoomPercent}%
            </span>
          </button>

          <button
            type="button"
            onClick={handleZoomIn}
            disabled={scale >= MAX_SCALE}
            aria-label="放大"
            title="放大 (+)"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-35 disabled:cursor-not-allowed text-white transition-colors"
          >
            <Icons.ZoomIn className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleToggleFitActual}
            aria-label={fitMode === 'fit' ? '放大细节' : '适应屏幕'}
            title={fitMode === 'fit' ? '一键放大细节' : '适应屏幕'}
            className="hidden sm:inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors"
          >
            <Icons.RefreshCw className="w-3.5 h-3.5" />
            <span>{fitMode === 'fit' ? '放大细节' : '适应屏幕'}</span>
          </button>

          {item.type === 'svg' ? (
            <>
              <button
                type="button"
                onClick={handleCopyContent}
                aria-label="复制 SVG"
                title="复制 SVG 源码"
                data-testid="media-lightbox-copy-svg"
                className="hidden sm:inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors"
              >
                {actionFeedback === 'copied' ? (
                  <Icons.Check className="w-3.5 h-3.5 text-emerald-300" />
                ) : (
                  <Icons.Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {actionFeedback === 'copied' ? '已复制' : actionFeedback === 'error' ? '复制失败' : '复制 SVG'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleDownloadSvg}
                aria-label="下载 SVG"
                title="导出为 .svg 文件"
                data-testid="media-lightbox-download-svg"
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors"
              >
                <Icons.ArrowDown className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">
                  {actionFeedback === 'downloaded' ? '已下载' : '下载 SVG'}
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleCopyContent}
                aria-label="复制图片链接"
                title="复制图片链接"
                data-testid="media-lightbox-copy-link"
                className="hidden sm:inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors"
              >
                {actionFeedback === 'copied' ? (
                  <Icons.Check className="w-3.5 h-3.5 text-emerald-300" />
                ) : (
                  <Icons.Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {actionFeedback === 'copied' ? '已复制' : actionFeedback === 'error' ? '复制失败' : '复制链接'}
                </span>
              </button>

              <a
                href={item.src}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="新标签页打开原图"
                title="新标签页打开原图"
                className="hidden sm:inline-flex items-center gap-1 h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-medium text-white transition-colors"
              >
                <Icons.ExternalLink className="w-3.5 h-3.5" />
                <span>原图</span>
              </a>
            </>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭预览"
            title="关闭预览 (ESC)"
            className="inline-flex items-center gap-1 h-8 px-3 rounded-lg bg-rose-500/85 hover:bg-rose-500 text-white text-xs font-semibold transition-colors"
          >
            <Icons.X className="w-4 h-4" />
            <span className="hidden sm:inline">关闭</span>
          </button>
        </div>
      </div>

      {/* 可缩放/拖拽画布 */}
      <div
        ref={stageRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={(e) => {
          // 兼容无 PointerEvent 的环境（如部分自动化测试直接 click 背景）
          if (e.target === stageRef.current && !dragRef.current.moved) {
            onClose();
          }
        }}
        className={`flex-1 relative overflow-hidden flex items-center justify-center p-4 sm:p-8 touch-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <div
          onDoubleClick={handleDoubleClick}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transformOrigin: 'center center',
            transition: isDragging ? 'none' : 'transform 140ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
          className="will-change-transform flex items-center justify-center"
        >
          {item.type === 'image' ? (
            <img
              src={item.src}
              alt={item.alt || ''}
              draggable={false}
              className="max-w-[92vw] max-h-[78vh] object-contain rounded-xl shadow-2xl bg-white"
            />
          ) : (
            <div
              className="media-lightbox-svg-card rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700 shadow-2xl p-6 sm:p-8"
              dangerouslySetInnerHTML={{ __html: item.svgHtml }}
            />
          )}
        </div>
      </div>

      {/* 底部操作提示 */}
      <div
        data-lightbox-toolbar="1"
        className="px-4 py-2 text-center text-[11px] sm:text-xs text-slate-400 bg-slate-950/60 border-t border-white/5 shrink-0"
      >
        滚轮缩放 · 按住拖拽平移 · 双击切换放大 · <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200 font-mono text-[10px]">+</kbd>{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200 font-mono text-[10px]">-</kbd>{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200 font-mono text-[10px]">0</kbd>{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200 font-mono text-[10px]">ESC</kbd>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(dialog, document.body);
  }
  return dialog;
};

export default MediaLightbox;
