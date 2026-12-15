import React, { useEffect, useRef, useState } from 'react';
import { Icons } from './Icons';
import MediaLightbox, { MediaLightboxItem, serializeSvgForLightbox } from './MediaLightbox';

interface MermaidChartProps {
    chart: string;
}

// mermaid 本身约 800KB，不在模块顶层 import —— 只有真的渲染图表时才拉。
// 用 Promise 缓存保证 initialize 全局只跑一次（并发组件也只初始化一次），
// 配置与原先模块顶层的 initialize 完全一致。
let mermaidPromise: Promise<any> | null = null;
const loadMermaid = (): Promise<any> => {
    if (!mermaidPromise) {
        mermaidPromise = import('mermaid').then(({ default: mermaid }) => {
            mermaid.initialize({
                startOnLoad: false,
                theme: 'neutral',
                securityLevel: 'loose',
            });
            return mermaid;
        });
    }
    return mermaidPromise;
};

const MermaidChart: React.FC<MermaidChartProps> = ({ chart }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [svgCode, setSvgCode] = useState<string>('');
    const [error, setError] = useState<boolean>(false);
    const [lightboxItem, setLightboxItem] = useState<MediaLightboxItem | null>(null);

    useEffect(() => {
        let isMounted = true;

        const renderChart = async () => {
            try {
                const mermaid = await loadMermaid();
                if (!isMounted) return;

                // Generate a unique ID to avoid Mermaid caching conflicts during re-renders
                const id = `mermaid-${Math.random().toString(36).substr(2, 9)}`;

                // Await rendering process
                const { svg } = await mermaid.render(id, chart);

                if (isMounted) {
                    setSvgCode(svg);
                    setError(false);
                }
            } catch (err) {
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
    }, [chart]);

    const openLightbox = () => {
        const svgEl = containerRef.current?.querySelector<SVGSVGElement>('svg');
        if (svgEl) {
            const serialized = serializeSvgForLightbox(svgEl);
            setLightboxItem({ type: 'svg', title: '流程图 / 架构图预览', ...serialized });
        } else if (svgCode) {
            setLightboxItem({ type: 'svg', svgHtml: svgCode, title: '流程图 / 架构图预览' });
        }
    };

    const renderedSvg = React.useMemo(() => ({ __html: svgCode }), [svgCode]);

    if (error) {
        return (
            <div className="bg-red-50 text-red-500 p-4 rounded border border-red-200 text-sm overflow-x-auto my-6 font-mono">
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
                onClick={openLightbox}
                className="relative group flex justify-center my-8 pt-11 pb-6 px-6 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm overflow-x-auto cursor-zoom-in mermaid-chart-container media-zoom-diagram"
            >
                <button
                    type="button"
                    onClick={(e) => {
                        e.stopPropagation();
                        openLightbox();
                    }}
                    aria-label="放大查看图表"
                    title="放大查看图表"
                    data-media-zoom="svg"
                    className="media-zoom-btn media-zoom-btn--diagram"
                >
                    <Icons.ZoomIn className="w-3.5 h-3.5" />
                    <span>放大查看</span>
                </button>
                <div className="w-full flex justify-center" dangerouslySetInnerHTML={renderedSvg} />
            </div>
            <MediaLightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />
        </>
    );
};

export default MermaidChart;
