import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { XMindEmbedViewer } from 'xmind-embed-viewer';
import { Icons } from './Icons';

export interface XmindViewerProps {
    fileUrl: string;
    title?: string;
}

const MIN_ZOOM = 50;
const MAX_ZOOM = 300;
const ZOOM_STEP = 25;
const DEFAULT_ZOOM = 100;

const clampZoom = (value: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value)));

function sanitizeXmindUrl(rawUrl: string): string | null {
    const trimmed = rawUrl.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../')) {
        return trimmed;
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'blob:') {
            return trimmed;
        }
    } catch {
        return null;
    }
    return null;
}

function isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return target.isContentEditable;
}

const XmindViewer: React.FC<XmindViewerProps> = ({ fileUrl, title }) => {
    const headingId = useId();
    const viewerHostRef = useRef<HTMLDivElement>(null);
    const viewerRef = useRef<XMindEmbedViewer | null>(null);
    const zoomRef = useRef(DEFAULT_ZOOM);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(false);
    const [errorDetail, setErrorDetail] = useState<string | null>(null);
    const [zoomScale, setZoomScale] = useState(DEFAULT_ZOOM);
    const [reloadTick, setReloadTick] = useState(0);

    const safeFileUrl = sanitizeXmindUrl(fileUrl || '');
    const displayTitle = title?.trim() || 'Xmind 思维导图';
    const isEmpty = !safeFileUrl;

    const applyZoom = useCallback((nextZoom: number) => {
        const clamped = clampZoom(nextZoom);
        zoomRef.current = clamped;
        setZoomScale(clamped);
        const viewer = viewerRef.current;
        if (viewer && typeof viewer.setZoomScale === 'function') {
            try {
                viewer.setZoomScale(clamped);
            } catch {
                // Ignore if embedded iframe is not ready yet
            }
        }
    }, []);

    const handleZoomIn = useCallback(() => {
        applyZoom(zoomRef.current + ZOOM_STEP);
    }, [applyZoom]);

    const handleZoomOut = useCallback(() => {
        applyZoom(zoomRef.current - ZOOM_STEP);
    }, [applyZoom]);

    const handleResetZoom = useCallback(() => {
        applyZoom(DEFAULT_ZOOM);
    }, [applyZoom]);

    const handleFitMap = useCallback(() => {
        const viewer = viewerRef.current;
        if (viewer && typeof viewer.setFitMap === 'function') {
            try {
                viewer.setFitMap();
            } catch {
                // ignore
            }
        }
        zoomRef.current = DEFAULT_ZOOM;
        setZoomScale(DEFAULT_ZOOM);
    }, []);

    const handleRetry = useCallback(() => {
        setReloadTick((prev) => prev + 1);
    }, []);

    const handleKeyDown = useCallback(
        (event: React.KeyboardEvent<HTMLElement>) => {
            if (event.metaKey || event.ctrlKey || event.altKey || isEditableTarget(event.target)) {
                return;
            }
            if (event.key === '+' || event.key === '=') {
                event.preventDefault();
                handleZoomIn();
            } else if (event.key === '-' || event.key === '_') {
                event.preventDefault();
                handleZoomOut();
            } else if (event.key === '0') {
                event.preventDefault();
                handleResetZoom();
            } else if (event.key === 'f' || event.key === 'F') {
                event.preventDefault();
                handleFitMap();
            }
        },
        [handleZoomIn, handleZoomOut, handleResetZoom, handleFitMap],
    );

    useEffect(() => {
        if (!safeFileUrl) {
            viewerRef.current = null;
            zoomRef.current = DEFAULT_ZOOM;
            setLoading(false);
            setError(false);
            setErrorDetail(null);
            setZoomScale(DEFAULT_ZOOM);
            return;
        }

        const hostEl = viewerHostRef.current;
        if (!hostEl) return;

        let isMounted = true;
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        let boundViewer: XMindEmbedViewer | null = null;
        const handleExternalZoomChange = (next: unknown) => {
            if (!isMounted) return;
            const numeric = typeof next === 'number' ? next : Number((next as { zoomScale?: unknown })?.zoomScale);
            if (Number.isFinite(numeric) && numeric > 0) {
                const clamped = clampZoom(numeric);
                zoomRef.current = clamped;
                setZoomScale(clamped);
            }
        };

        zoomRef.current = DEFAULT_ZOOM;
        setLoading(true);
        setError(false);
        setErrorDetail(null);
        setZoomScale(DEFAULT_ZOOM);
        hostEl.innerHTML = '';

        const loadXmind = async () => {
            try {
                const viewer = new XMindEmbedViewer({
                    el: hostEl,
                    region: 'cn',
                });

                boundViewer = viewer;
                viewerRef.current = viewer;
                if (typeof viewer.addEventListener === 'function') {
                    viewer.addEventListener('zoom-change', handleExternalZoomChange);
                }

                const response = await fetch(safeFileUrl, controller ? { signal: controller.signal } : undefined);
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
                }
                const arrayBuffer = await response.arrayBuffer();

                if (!isMounted) return;
                await viewer.load(arrayBuffer);
                if (typeof viewer.setZoomScale === 'function') {
                    viewer.setZoomScale(DEFAULT_ZOOM);
                }
                setLoading(false);
            } catch (err) {
                if (!isMounted) return;
                if (err instanceof Error && err.name === 'AbortError') return;
                console.error('Error loading Xmind file:', err);
                setError(true);
                setErrorDetail(err instanceof Error && err.message ? err.message : '可能是文件链接不可访问或格式异常');
                setLoading(false);
            }
        };

        loadXmind();

        return () => {
            isMounted = false;
            controller?.abort();
            if (boundViewer && typeof boundViewer.removeEventListener === 'function') {
                try {
                    boundViewer.removeEventListener('zoom-change', handleExternalZoomChange);
                } catch {
                    // ignore teardown errors
                }
            }
            if (viewerRef.current === boundViewer) {
                viewerRef.current = null;
            }
        };
    }, [safeFileUrl, reloadTick]);

    const controlsDisabled = isEmpty || loading || error;

    return (
        <section
            role="region"
            aria-labelledby={headingId}
            tabIndex={0}
            onKeyDown={handleKeyDown}
            data-testid="xmind-viewer"
            className="my-8 relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 shadow-lg bg-white dark:bg-slate-800 group focus:outline-none focus:ring-2 focus:ring-primary-500/50"
        >
            {/* Header & accessible toolbar */}
            <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 flex flex-wrap justify-between items-center gap-2 text-sm">
                <span id={headingId} className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-2 min-w-0 truncate">
                    <span aria-hidden="true" className="text-red-500 shrink-0">🧠</span>
                    <span className="truncate">{displayTitle}</span>
                </span>

                <div
                    role="toolbar"
                    aria-label="思维导图控制栏"
                    data-testid="xmind-toolbar"
                    className="flex items-center gap-1.5 shrink-0"
                >
                    <button
                        type="button"
                        onClick={handleZoomOut}
                        disabled={controlsDisabled || zoomScale <= MIN_ZOOM}
                        aria-label="缩小思维导图"
                        title="缩小 (-)"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 dark:text-slate-200 transition-colors"
                    >
                        <Icons.ZoomOut className="w-3.5 h-3.5" />
                    </button>

                    <button
                        type="button"
                        onClick={handleResetZoom}
                        disabled={controlsDisabled}
                        aria-label="重置思维导图缩放至 100%"
                        title="重置缩放至 100% (0)"
                        data-testid="xmind-zoom-value"
                        className="min-w-[3.2rem] h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-mono font-semibold text-slate-700 dark:text-slate-200 transition-colors"
                    >
                        <span role="status" aria-live="polite" aria-atomic="true">
                            {zoomScale}%
                        </span>
                    </button>

                    <button
                        type="button"
                        onClick={handleZoomIn}
                        disabled={controlsDisabled || zoomScale >= MAX_ZOOM}
                        aria-label="放大思维导图"
                        title="放大 (+)"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 dark:text-slate-200 transition-colors"
                    >
                        <Icons.ZoomIn className="w-3.5 h-3.5" />
                    </button>

                    <button
                        type="button"
                        onClick={handleFitMap}
                        disabled={controlsDisabled}
                        aria-label="适应画布"
                        title="适应画布 (F)"
                        className="inline-flex items-center gap-1 h-7 px-2 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors"
                    >
                        <Icons.RefreshCw className="w-3 h-3" />
                        <span className="hidden sm:inline">适应</span>
                    </button>

                    {safeFileUrl && (
                        <a
                            href={safeFileUrl}
                            download
                            target="_blank"
                            rel="noreferrer"
                            aria-label="下载思维导图原文件"
                            className="ml-1 text-primary-600 dark:text-primary-400 hover:text-primary-800 dark:hover:text-primary-200 font-medium text-xs sm:text-sm"
                        >
                            下载原文件
                        </a>
                    )}
                </div>
            </div>

            {/* Viewer area */}
            <div className="w-full relative bg-slate-50 dark:bg-slate-800" style={{ height: '500px' }}>
                {/* Dedicated mount container isolated from React overlay children */}
                <div ref={viewerHostRef} className="w-full h-full" />

                {isEmpty && (
                    <div
                        role="status"
                        data-testid="xmind-empty-state"
                        className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-10 bg-slate-50 dark:bg-slate-800"
                    >
                        <span aria-hidden="true" className="text-4xl mb-3">🗺️</span>
                        <h4 className="text-base font-bold text-slate-800 dark:text-slate-200 mb-1">暂无可用的思维导图</h4>
                        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm">
                            未提供有效的思维导图文件链接，请检查资源地址是否正确。
                        </p>
                    </div>
                )}

                {!isEmpty && loading && !error && (
                    <div
                        role="status"
                        aria-live="polite"
                        aria-busy="true"
                        data-testid="xmind-loading-state"
                        className="absolute inset-0 flex items-center justify-center bg-white/80 dark:bg-slate-800/80 z-10 backdrop-blur-sm"
                    >
                        <div className="flex flex-col items-center gap-2 text-slate-500 dark:text-slate-300">
                            <svg
                                aria-hidden="true"
                                className="animate-spin h-8 w-8 text-primary-500"
                                xmlns="http://www.w3.org/2000/svg"
                                fill="none"
                                viewBox="0 0 24 24"
                            >
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                            </svg>
                            <span>加载思维导图中...</span>
                        </div>
                    </div>
                )}

                {!isEmpty && error && (
                    <div
                        role="alert"
                        data-testid="xmind-error-state"
                        className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center z-10 bg-slate-50/95 dark:bg-slate-800/95"
                    >
                        <span aria-hidden="true" className="text-4xl mb-4">🥲</span>
                        <h4 className="text-lg font-bold text-slate-800 dark:text-slate-200 mb-2">思维导图加载失败</h4>
                        <p className="text-slate-500 dark:text-slate-400 mb-4 max-w-sm text-sm">
                            {errorDetail || '可能是文件链接不可访问。您可以尝试重试或直接下载文件。'}
                        </p>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={handleRetry}
                                data-testid="xmind-retry-btn"
                                className="px-4 py-2 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition text-sm font-medium"
                            >
                                重新加载
                            </button>
                            {safeFileUrl && (
                                <a
                                    href={safeFileUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition text-sm font-medium"
                                >
                                    下载文件
                                </a>
                            )}
                        </div>
                    </div>
                )}
            </div>

            {/* Instruction overlay - fades out on hover or focus */}
            {!isEmpty && !error && (
                <div className="absolute bottom-2 left-1/2 -translate-x-1/2 px-3 py-1 bg-black/55 text-white/85 text-xs rounded-full pointer-events-none opacity-100 group-hover:opacity-0 group-focus-within:opacity-0 transition-opacity duration-300">
                    滚轮缩放 · 拖拽移动 · 快捷键 + / - / 0 / F
                </div>
            )}
        </section>
    );
};

export default XmindViewer;
