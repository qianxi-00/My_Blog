import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Maximize2, RotateCcw } from 'lucide-react';
import { Icons } from './Icons';
import MediaLightbox, { MediaLightboxItem, serializeSvgForLightbox } from './MediaLightbox';
import { copyToClipboard } from '../utils/helpers';

export interface MermaidChartProps {
    chart: string;
}

/** 页内检视多档缩放预设（Wave 18） */
export const MERMAID_ZOOM_PRESETS = [0.75, 1, 1.5, 2] as const;
export type MermaidZoomLevel = (typeof MERMAID_ZOOM_PRESETS)[number];
export const DEFAULT_MERMAID_ZOOM: MermaidZoomLevel = 1;

/** 与 /studio `MAX_SHARE_URL_LENGTH` 对齐的 URL 安全长度阈值 */
export const MAX_STUDIO_BRIDGE_URL_LENGTH = 6000;

export interface StudioBridgeResult {
    url: string;
    tooLong: boolean;
    encodedLength: number;
}

export interface StandaloneSvgExportResult {
    svgText: string;
    filename: string;
    width: number;
    height: number;
}

/**
 * 与 Wave 7 `/studio` 的 `decodeStudioSource` 100% 兼容的 UTF-8 URL-Safe Base64 编码（`u:` 前缀）。
 * 内联实现避免静态引入含全量模板的 `studioTemplates.ts`，保持文章详情首屏轻量。
 */
export function encodeMermaidForStudio(src: string): string {
    const bytes = new TextEncoder().encode(src);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    const base64 =
        typeof btoa === 'function'
            ? btoa(binary)
            : Buffer.from(bytes).toString('base64');
    const urlSafe = base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    return `u:${urlSafe}`;
}

/**
 * 构造「在工坊二创」直达 `/studio?mode=mermaid&src=...` URL。
 * 超出安全长度阈值时回退至空白 `/studio?mode=mermaid` 并返回 `tooLong: true`，
 * 由调用方自动复制源码至剪贴板并给出非阻塞提示。
 */
export function buildMermaidStudioBridge(
    chartSource: string,
    maxUrlLength: number = MAX_STUDIO_BRIDGE_URL_LENGTH,
): StudioBridgeResult {
    const trimmed = (chartSource || '').trim();
    if (!trimmed) {
        return {
            url: '/studio?mode=mermaid',
            tooLong: false,
            encodedLength: 0,
        };
    }

    const params = new URLSearchParams();
    params.set('mode', 'mermaid');
    params.set('src', encodeMermaidForStudio(trimmed));
    const fullUrl = `/studio?${params.toString()}`;

    if (fullUrl.length > maxUrlLength) {
        return {
            url: '/studio?mode=mermaid',
            tooLong: true,
            encodedLength: fullUrl.length,
        };
    }

    return {
        url: fullUrl,
        tooLong: false,
        encodedLength: fullUrl.length,
    };
}

/**
 * 按预设档位步进缩放（[0.75, 1, 1.5, 2]），自动夹紧上下界。
 */
export function getNextMermaidZoom(current: number, direction: 'in' | 'out'): MermaidZoomLevel {
    if (direction === 'in') {
        for (const preset of MERMAID_ZOOM_PRESETS) {
            if (preset > current + 0.001) return preset;
        }
        return MERMAID_ZOOM_PRESETS[MERMAID_ZOOM_PRESETS.length - 1];
    }
    for (let i = MERMAID_ZOOM_PRESETS.length - 1; i >= 0; i -= 1) {
        if (MERMAID_ZOOM_PRESETS[i] < current - 0.001) return MERMAID_ZOOM_PRESETS[i];
    }
    return MERMAID_ZOOM_PRESETS[0];
}

export function formatZoomPercent(zoom: number): string {
    return `${Math.round(zoom * 100)}%`;
}

/**
 * 从 Mermaid 源码首行识别图表类型标签（用于工具条微标与导出文件名）。
 */
export function detectMermaidDiagramType(chartSource: string): { label: string; slug: string } {
    const lines = (chartSource || '').split(/\r?\n/);
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('%%')) continue;
        const lower = line.toLowerCase();
        if (lower.startsWith('flowchart') || lower.startsWith('graph')) {
            return { label: 'Flowchart', slug: 'flowchart' };
        }
        if (lower.startsWith('sequencediagram')) {
            return { label: 'Sequence', slug: 'sequence' };
        }
        if (lower.startsWith('statediagram')) {
            return { label: 'State', slug: 'state' };
        }
        if (lower.startsWith('classdiagram')) {
            return { label: 'Class', slug: 'class' };
        }
        if (lower.startsWith('erdiagram')) {
            return { label: 'ER', slug: 'er' };
        }
        if (lower.startsWith('gantt')) {
            return { label: 'Gantt', slug: 'gantt' };
        }
        if (lower.startsWith('mindmap')) {
            return { label: 'Mindmap', slug: 'mindmap' };
        }
        if (lower.startsWith('timeline')) {
            return { label: 'Timeline', slug: 'timeline' };
        }
        if (lower.startsWith('quadrantchart')) {
            return { label: 'Quadrant', slug: 'quadrant' };
        }
        if (lower.startsWith('xychart')) {
            return { label: 'XY Chart', slug: 'xychart' };
        }
        if (lower.startsWith('pie')) {
            return { label: 'Pie', slug: 'pie' };
        }
        break;
    }
    return { label: 'Mermaid', slug: 'diagram' };
}

function hashShortHex(input: string): string {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i += 1) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

/**
 * 从渲染后的 SVG 字符串提取原始 viewBox / 像素宽高。
 */
export function extractSvgDimensions(svgHtml: string): {
    vbX: number;
    vbY: number;
    width: number;
    height: number;
} {
    const trimmed = (svgHtml || '').trim();
    let vbX = 0;
    let vbY = 0;
    let width = 0;
    let height = 0;

    const viewBoxMatch = trimmed.match(
        /viewBox=["']\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)\s*["']/i,
    );
    if (viewBoxMatch) {
        vbX = Number.parseFloat(viewBoxMatch[1]) || 0;
        vbY = Number.parseFloat(viewBoxMatch[2]) || 0;
        width = Number.parseFloat(viewBoxMatch[3]) || 0;
        height = Number.parseFloat(viewBoxMatch[4]) || 0;
    }

    if (width <= 0 || height <= 0) {
        const wMatch = trimmed.match(/\bwidth=["']([\d.]+)(?:px)?["']/i);
        const hMatch = trimmed.match(/\bheight=["']([\d.]+)(?:px)?["']/i);
        if (wMatch) width = Number.parseFloat(wMatch[1]) || 0;
        if (hMatch) height = Number.parseFloat(hMatch[1]) || 0;
    }

    return {
        vbX,
        vbY,
        width: Math.max(240, Math.ceil(width || 960)),
        height: Math.max(160, Math.ceil(height || 540)),
    };
}

/**
 * 构造可独立打开/嵌入 PPT 或 Figma 的无损矢量 `.svg` 文件内容与安全文件名：
 * - 补齐 `<?xml ...?>` 声明、`xmlns` / `xmlns:xlink`、明确 `width` / `height` / `viewBox`；
 * - 按当前亮暗主题注入实体背景矩形，避免透明底导致深/浅阅读器文字不可见。
 */
export function buildStandaloneMermaidSvg(
    svgHtml: string,
    options?: { isDark?: boolean; chartSource?: string },
): StandaloneSvgExportResult {
    const trimmed = (svgHtml || '').trim();
    const { slug } = detectMermaidDiagramType(options?.chartSource || '');
    const hash = hashShortHex(options?.chartSource || trimmed || 'mermaid');
    const filename = `devlog-mermaid-${slug}-${hash}.svg`;

    if (!trimmed) {
        return { svgText: '', filename, width: 960, height: 540 };
    }

    const { vbX, vbY, width, height } = extractSvgDimensions(trimmed);
    const bgFill = options?.isDark ? '#0f172a' : '#ffffff';

    const normalized = trimmed.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
        let nextAttrs = attrs;
        if (!/\bxmlns=/.test(nextAttrs)) {
            nextAttrs += ' xmlns="http://www.w3.org/2000/svg"';
        }
        if (!/\bxmlns:xlink=/.test(nextAttrs)) {
            nextAttrs += ' xmlns:xlink="http://www.w3.org/1999/xlink"';
        }
        if (/\bwidth=/.test(nextAttrs)) {
            nextAttrs = nextAttrs.replace(/\bwidth=["'][^"']*["']/i, `width="${width}"`);
        } else {
            nextAttrs += ` width="${width}"`;
        }
        if (/\bheight=/.test(nextAttrs)) {
            nextAttrs = nextAttrs.replace(/\bheight=["'][^"']*["']/i, `height="${height}"`);
        } else {
            nextAttrs += ` height="${height}"`;
        }
        if (!/\bviewBox=/i.test(nextAttrs)) {
            nextAttrs += ` viewBox="${vbX} ${vbY} ${width} ${height}"`;
        }
        const bgRect = `<rect x="${vbX}" y="${vbY}" width="${width}" height="${height}" fill="${bgFill}" />`;
        return `<svg${nextAttrs}>${bgRect}`;
    });

    const svgText = normalized.startsWith('<?xml')
        ? normalized
        : `<?xml version="1.0" encoding="UTF-8"?>\n${normalized}`;

    return { svgText, filename, width, height };
}

function triggerSvgDownload(svgText: string, filename: string): boolean {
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
    anchor.download = filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => {
        if (typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(url);
        }
    }, 1500);
    return true;
}

function detectDarkTheme(): boolean {
    if (typeof document === 'undefined') return false;
    return document.documentElement.classList.contains('dark');
}

// mermaid 本身约 800KB，不在模块顶层 import —— 只有真的渲染图表时才按需加载。
// 用 Promise 缓存保证模块只加载一次，并按亮/暗主题按需切换 initialize 配置。
let mermaidPromise: Promise<any> | null = null;
let lastInitializedTheme: 'dark' | 'neutral' | null = null;

const loadMermaid = (): Promise<any> => {
    if (!mermaidPromise) {
        mermaidPromise = import('mermaid').then(({ default: mermaid }) => mermaid);
    }
    return mermaidPromise;
};

const MermaidChart: React.FC<MermaidChartProps> = ({ chart }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const noticeTimerRef = useRef<number | null>(null);
    const copyTimerRef = useRef<number | null>(null);

    const [svgCode, setSvgCode] = useState<string>('');
    const [error, setError] = useState<boolean>(false);
    const [isDark, setIsDark] = useState<boolean>(() => detectDarkTheme());
    const [zoom, setZoom] = useState<MermaidZoomLevel>(DEFAULT_MERMAID_ZOOM);
    const [copied, setCopied] = useState<boolean>(false);
    const [notice, setNotice] = useState<string | null>(null);
    const [lightboxItem, setLightboxItem] = useState<MediaLightboxItem | null>(null);

    // 监听 <html>.dark 切换，兼容 ThemeProvider 内与 PreRenderedArticle 独立 createRoot 挂载场景
    useEffect(() => {
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
            return;
        }
        const rootEl = document.documentElement;
        const syncTheme = () => {
            const darkNow = rootEl.classList.contains('dark');
            setIsDark((prev) => (prev === darkNow ? prev : darkNow));
        };
        syncTheme();

        const observer = new MutationObserver(syncTheme);
        observer.observe(rootEl, { attributes: true, attributeFilter: ['class'] });
        return () => observer.disconnect();
    }, []);

    // 卸载清理定时器，避免状态泄漏
    useEffect(() => {
        return () => {
            if (noticeTimerRef.current !== null) {
                window.clearTimeout(noticeTimerRef.current);
            }
            if (copyTimerRef.current !== null) {
                window.clearTimeout(copyTimerRef.current);
            }
        };
    }, []);

    // 图表源码变化时复位缩放
    useEffect(() => {
        setZoom(DEFAULT_MERMAID_ZOOM);
    }, [chart]);

    // 懒加载 Mermaid 并渲染 SVG（支持亮/暗主题与语法容错降级）
    useEffect(() => {
        let isMounted = true;

        const renderChart = async () => {
            const id = `mermaid-${Math.random().toString(36).slice(2, 11)}`;
            try {
                const mermaid = await loadMermaid();
                if (!isMounted) return;

                const targetTheme: 'dark' | 'neutral' = isDark ? 'dark' : 'neutral';
                if (lastInitializedTheme !== targetTheme) {
                    mermaid.initialize({
                        startOnLoad: false,
                        theme: targetTheme,
                        securityLevel: 'loose',
                    });
                    lastInitializedTheme = targetTheme;
                }

                const { svg } = await mermaid.render(id, chart);

                if (isMounted) {
                    setSvgCode(svg);
                    setError(false);
                }
            } catch (err) {
                if (typeof document !== 'undefined') {
                    const orphan =
                        document.getElementById(`d${id}`) || document.getElementById(id);
                    if (orphan && orphan.parentElement === document.body) {
                        orphan.remove();
                    }
                }
                console.warn('Failed to parse mermaid diagram:', err);
                if (isMounted) {
                    setError(true);
                }
            }
        };

        if (chart) {
            renderChart();
        }

        return () => {
            isMounted = false;
        };
    }, [chart, isDark]);

    const studioBridge = useMemo(() => buildMermaidStudioBridge(chart), [chart]);
    const diagramMeta = useMemo(() => detectMermaidDiagramType(chart), [chart]);
    const renderedSvg = useMemo(() => ({ __html: svgCode }), [svgCode]);

    const showInlineNotice = useCallback((message: string, durationMs = 2600) => {
        setNotice(message);
        if (noticeTimerRef.current !== null) {
            window.clearTimeout(noticeTimerRef.current);
        }
        noticeTimerRef.current = window.setTimeout(() => {
            setNotice(null);
            noticeTimerRef.current = null;
        }, durationMs);
    }, []);

    const openLightbox = useCallback(() => {
        const svgEl = containerRef.current?.querySelector<SVGSVGElement>('svg');
        if (svgEl) {
            const serialized = serializeSvgForLightbox(svgEl);
            setLightboxItem({ type: 'svg', title: '流程图 / 架构图预览', ...serialized });
        } else if (svgCode) {
            setLightboxItem({ type: 'svg', svgHtml: svgCode, title: '流程图 / 架构图预览' });
        }
    }, [svgCode]);

    const handleSelectZoom = useCallback(
        (level: MermaidZoomLevel, event?: React.MouseEvent) => {
            event?.stopPropagation();
            setZoom(level);
        },
        [],
    );

    const handleResetZoom = useCallback((event?: React.MouseEvent) => {
        event?.stopPropagation();
        setZoom(DEFAULT_MERMAID_ZOOM);
    }, []);

    const handleCopySource = useCallback(
        async (event: React.MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const ok = await copyToClipboard(chart);
            if (ok) {
                setCopied(true);
                showInlineNotice('已复制 Mermaid 源码');
                if (copyTimerRef.current !== null) {
                    window.clearTimeout(copyTimerRef.current);
                }
                copyTimerRef.current = window.setTimeout(() => {
                    setCopied(false);
                    copyTimerRef.current = null;
                }, 1800);
            } else {
                showInlineNotice('复制失败，请检查剪贴板权限');
            }
        },
        [chart, showInlineNotice],
    );

    const handleExportSvg = useCallback(
        (event: React.MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const liveSvg = containerRef.current?.querySelector<SVGSVGElement>('svg');
            const rawSvg = svgCode || liveSvg?.outerHTML || '';
            const { svgText, filename } = buildStandaloneMermaidSvg(rawSvg, {
                isDark,
                chartSource: chart,
            });
            if (!svgText) {
                showInlineNotice('暂无可导出的 SVG 图表');
                return;
            }
            const ok = triggerSvgDownload(svgText, filename);
            if (ok) {
                showInlineNotice(`已导出 ${filename}`);
            } else {
                showInlineNotice('当前环境不支持自动下载 SVG');
            }
        },
        [svgCode, isDark, chart, showInlineNotice],
    );

    const handleOpenInStudio = useCallback(
        async (event: React.MouseEvent) => {
            event.preventDefault();
            event.stopPropagation();

            if (studioBridge.tooLong) {
                const copiedOk = await copyToClipboard(chart.trim());
                if (typeof window !== 'undefined' && typeof window.open === 'function') {
                    window.open(studioBridge.url, '_blank', 'noopener,noreferrer');
                }
                showInlineNotice(
                    copiedOk
                        ? '源码超长已自动复制到剪贴板，已打开工坊，直接粘贴即可二创'
                        : '源码超出 URL 阈值，已打开空白工坊，请先复制源码再粘贴',
                    3800,
                );
                return;
            }

            if (typeof window !== 'undefined' && typeof window.open === 'function') {
                window.open(studioBridge.url, '_blank', 'noopener,noreferrer');
            }
            showInlineNotice('已在新标签页打开架构图工坊');
        },
        [studioBridge, chart, showInlineNotice],
    );

    const handleCanvasClick = useCallback(
        (event: React.MouseEvent<HTMLDivElement>) => {
            event.stopPropagation();
            const target = event.target as HTMLElement | null;
            if (target?.closest('[data-mermaid-toolbar="1"]')) {
                return;
            }
            openLightbox();
        },
        [openLightbox],
    );

    if (error) {
        return (
            <div className="bg-red-50 dark:bg-red-950/30 text-red-600 dark:text-red-300 p-4 rounded-xl border border-red-200 dark:border-red-800/60 text-sm overflow-x-auto my-6 font-mono">
                {chart}
            </div>
        );
    }

    if (!svgCode) {
        // Loading placeholder
        return (
            <div className="flex justify-center items-center py-8 my-6 bg-slate-50 dark:bg-slate-800 rounded-xl border border-slate-100 dark:border-slate-700 animate-pulse">
                <span className="text-slate-400 dark:text-slate-500">Renderizing chart...</span>
            </div>
        );
    }

    return (
        <>
            <div
                ref={containerRef}
                data-testid="mermaid-chart-card"
                className="relative group my-8 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-700/90 shadow-sm overflow-hidden mermaid-chart-container media-zoom-diagram !flex !flex-col !items-stretch !justify-start !p-0 !cursor-default"
            >
                {/* Wave 18 极客交互工具条（打印隐藏，移动端防挤压自适应换行，阻断冒泡防冲突） */}
                <div
                    data-mermaid-toolbar="1"
                    data-testid="mermaid-toolbar"
                    data-quote-ignore="true"
                    onClick={(e) => e.stopPropagation()}
                    className="no-print print:hidden flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/80 backdrop-blur-sm select-none"
                >
                    <div className="flex items-center gap-2 min-w-0">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold tracking-tight bg-slate-200/75 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 shrink-0">
                            {diagramMeta.label}
                        </span>
                        {notice && (
                            <span
                                role="status"
                                aria-live="polite"
                                data-testid="mermaid-toolbar-notice"
                                className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 truncate max-w-[14rem] sm:max-w-[24rem]"
                            >
                                {notice}
                            </span>
                        )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        {/* 多档缩放检视 + 一键复位 */}
                        <div
                            role="group"
                            aria-label="图表缩放控制"
                            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 p-0.5 shrink-0"
                        >
                            {MERMAID_ZOOM_PRESETS.map((level) => {
                                const percent = Math.round(level * 100);
                                const active = Math.abs(zoom - level) < 0.001;
                                return (
                                    <button
                                        key={level}
                                        type="button"
                                        data-testid={`mermaid-zoom-${percent}`}
                                        aria-pressed={active}
                                        aria-label={`缩放至 ${percent}%`}
                                        title={`缩放至 ${percent}%`}
                                        onClick={(e) => handleSelectZoom(level, e)}
                                        className={`px-1.5 py-0.5 rounded-md text-[11px] font-mono font-medium transition-colors cursor-pointer ${
                                            active
                                                ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                        }`}
                                    >
                                        {percent}%
                                    </button>
                                );
                            })}
                            <button
                                type="button"
                                data-testid="mermaid-zoom-reset"
                                disabled={zoom === DEFAULT_MERMAID_ZOOM}
                                aria-label="复位缩放"
                                title="一键复位至 100%"
                                onClick={handleResetZoom}
                                className="inline-flex items-center justify-center w-6 h-5 ml-0.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                            >
                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            </button>
                        </div>

                        {/* 一键跳入 /studio 工坊二创 */}
                        <button
                            type="button"
                            data-testid="mermaid-open-studio"
                            data-studio-url={studioBridge.url}
                            data-studio-too-long={String(studioBridge.tooLong)}
                            aria-label="在架构图工坊二创编辑"
                            title={
                                studioBridge.tooLong
                                    ? '源码较长：将自动复制源码并打开 /studio 工坊'
                                    : '携带当前 Mermaid 源码在 /studio 架构图工坊实时二创'
                            }
                            onClick={handleOpenInStudio}
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-sky-200 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-500/15 hover:bg-sky-100 dark:hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 text-[11px] font-semibold whitespace-nowrap transition-colors shrink-0 cursor-pointer"
                        >
                            <span aria-hidden="true">🎨</span>
                            <span>在工坊二创</span>
                        </button>

                        {/* 复制 Mermaid 源码 */}
                        <button
                            type="button"
                            data-testid="mermaid-copy-source"
                            aria-label="复制 Mermaid 源码"
                            title="复制原始 Mermaid 源码"
                            onClick={handleCopySource}
                            className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg border text-[11px] font-medium whitespace-nowrap transition-colors shrink-0 cursor-pointer ${
                                copied
                                    ? 'border-emerald-300 dark:border-emerald-500/50 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                            }`}
                        >
                            {copied ? (
                                <Icons.Check className="w-3 h-3" aria-hidden="true" />
                            ) : (
                                <Icons.Copy className="w-3 h-3" aria-hidden="true" />
                            )}
                            <span className="hidden sm:inline">{copied ? '已复制' : '复制源码'}</span>
                        </button>

                        {/* 导出独立矢量 SVG */}
                        <button
                            type="button"
                            data-testid="mermaid-export-svg"
                            aria-label="导出 SVG 文件"
                            title="下载独立无损矢量 .svg 架构图文件"
                            onClick={handleExportSvg}
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium whitespace-nowrap transition-colors shrink-0 cursor-pointer"
                        >
                            <Download className="w-3 h-3" aria-hidden="true" />
                            <span className="hidden sm:inline">导出 SVG</span>
                        </button>

                        {/* 全屏矢量灯箱预览（保留 data-media-zoom="svg" 兼容全站灯箱隔离契约） */}
                        <button
                            type="button"
                            data-testid="mermaid-fullscreen"
                            data-media-zoom="svg"
                            aria-label="放大查看图表"
                            title="全屏矢量放大检视与拖拽平移"
                            onClick={(e) => {
                                e.stopPropagation();
                                openLightbox();
                            }}
                            className="inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 hover:bg-slate-900 hover:text-white dark:hover:bg-sky-500 dark:hover:text-slate-950 text-slate-700 dark:text-slate-200 text-[11px] font-medium whitespace-nowrap transition-colors shrink-0 cursor-pointer"
                        >
                            <Maximize2 className="w-3 h-3" aria-hidden="true" />
                            <span className="hidden md:inline">放大查看</span>
                        </button>
                    </div>
                </div>

                {/* 可滚动/可缩放矢量画布区（点击画布仍可直开矢量灯箱） */}
                <div
                    data-testid="mermaid-canvas"
                    onClick={handleCanvasClick}
                    className="w-full overflow-auto px-4 py-5 sm:px-6 sm:py-6 cursor-zoom-in"
                >
                    <div
                        data-testid="mermaid-zoom-stage"
                        data-zoom={String(zoom)}
                        style={{
                            transform: `scale(${zoom})`,
                            transformOrigin: zoom > 1 ? 'top left' : 'top center',
                            transition: 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)',
                        }}
                        className="w-full flex justify-center"
                        dangerouslySetInnerHTML={renderedSvg}
                    />
                </div>
            </div>
            <MediaLightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />
        </>
    );
};

export default MermaidChart;
