import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Icons } from './Icons';
import { LiquidGlassSurface } from './motion/LiquidGlassSurface';
import { RollingNumber } from './motion/RollingNumber';
import { evalEditorialEase, smoothScrollToY } from '../utils/motionTokens';

interface FloatingActionsProps {
    likeCount: number;
    liked: boolean;
    commentCount: number;
    onLike: () => void;
    onScrollToComments: () => void;
}

export const PROGRESS_RING_RADIUS = 18;
export const PROGRESS_RING_CIRCUMFERENCE = 2 * Math.PI * PROGRESS_RING_RADIUS;

export const computeScrollProgress = (
    scrollY: number,
    scrollHeight: number,
    innerHeight: number
): number => {
    const scrollable = scrollHeight - innerHeight;
    if (!Number.isFinite(scrollable) || scrollable <= 0) return 0;
    const raw = (scrollY / scrollable) * 100;
    if (!Number.isFinite(raw)) return 0;
    return Math.min(100, Math.max(0, raw));
};

export const getProgressRingDashOffset = (
    progress: number,
    circumference: number = PROGRESS_RING_CIRCUMFERENCE
): number => {
    const clamped = Number.isFinite(progress) ? Math.min(100, Math.max(0, progress)) : 0;
    return circumference * (1 - clamped / 100);
};

export const openGlobalSearch = (): void => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('cmd-palette-open'));
};

const ScrollProgressRing: React.FC<{ progress: number }> = ({ progress }) => {
    const dashOffset = getProgressRingDashOffset(progress);
    return (
        <svg
            viewBox="0 0 40 40"
            aria-hidden="true"
            className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
        >
            <circle
                cx="20"
                cy="20"
                r={PROGRESS_RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                className="text-slate-200/80 dark:text-slate-700/80"
            />
            <circle
                cx="20"
                cy="20"
                r={PROGRESS_RING_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={PROGRESS_RING_CIRCUMFERENCE}
                strokeDashoffset={dashOffset}
                className="text-cyan-500 dark:text-cyan-400 transition-[stroke-dashoffset] duration-100 ease-out"
            />
        </svg>
    );
};

const FloatingActions: React.FC<FloatingActionsProps> = ({
    likeCount,
    liked,
    commentCount,
    onLike,
    onScrollToComments
}) => {
    const [showScrollTop, setShowScrollTop] = useState(false);
    const [showMobileTop, setShowMobileTop] = useState(false);
    const [scrollProgress, setScrollProgress] = useState(0);
    const [isHovered, setIsHovered] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const [position, setPosition] = useState({ x: 32, y: 50 }); // 默认右侧居中 (x 是距右边距离, y 是百分比)
    const containerRef = useRef<HTMLDivElement>(null);
    const dragStartRef = useRef({ x: 0, y: 0, posX: 0, posY: 0 });

    // 滚动监听（passive + requestAnimationFrame 零掉帧更新环形阅读进度）
    useEffect(() => {
        let rafId: number | null = null;
        const measure = () => {
            rafId = null;
            const y = window.scrollY;
            setShowScrollTop(y > 300);
            setShowMobileTop(y > 600);
            setScrollProgress(
                computeScrollProgress(y, document.documentElement.scrollHeight, window.innerHeight)
            );
        };
        const scheduleMeasure = () => {
            if (rafId !== null) return;
            rafId = window.requestAnimationFrame(measure);
        };

        measure();
        window.addEventListener('scroll', scheduleMeasure, { passive: true });
        window.addEventListener('resize', scheduleMeasure, { passive: true });
        return () => {
            window.removeEventListener('scroll', scheduleMeasure);
            window.removeEventListener('resize', scheduleMeasure);
            if (rafId !== null) {
                window.cancelAnimationFrame(rafId);
            }
        };
    }, []);

    // 拖动功能
    const handleMouseDown = useCallback((e: React.MouseEvent) => {
        // 如果点击的是按钮，不启动拖动
        if ((e.target as HTMLElement).closest('button')) return;

        setIsDragging(true);
        dragStartRef.current = {
            x: e.clientX,
            y: e.clientY,
            posX: position.x,
            posY: position.y
        };
        e.preventDefault();
    }, [position]);

    useEffect(() => {
        const handleMouseMove = (e: MouseEvent) => {
            if (!isDragging) return;

            const deltaX = dragStartRef.current.x - e.clientX;
            const deltaY = e.clientY - dragStartRef.current.y;

            // 计算新的位置
            const newX = Math.max(10, Math.min(window.innerWidth - 80, dragStartRef.current.posX + deltaX));
            const newYPercent = dragStartRef.current.posY + (deltaY / window.innerHeight) * 100;
            const clampedY = Math.max(10, Math.min(90, newYPercent));

            setPosition({ x: newX, y: clampedY });
        };

        const handleMouseUp = () => {
            setIsDragging(false);
        };

        if (isDragging) {
            document.addEventListener('mousemove', handleMouseMove);
            document.addEventListener('mouseup', handleMouseUp);
        }

        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
        };
    }, [isDragging]);

    const scrollToTop = () => {
        if (/jsdom/i.test(window.navigator?.userAgent || '') || window.scrollY <= 1) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }
        smoothScrollToY(0, 520, evalEditorialEase);
    };

    const scrollToBottom = () => {
        const docHeight = document.documentElement.scrollHeight;
        if (/jsdom/i.test(window.navigator?.userAgent || '') || Math.abs(docHeight - window.scrollY) <= 1) {
            window.scrollTo({ top: docHeight, behavior: 'smooth' });
            return;
        }
        smoothScrollToY(docHeight, 560, evalEditorialEase);
    };

    const roundedProgress = Math.round(scrollProgress);

    // 基础按钮样式（位于液态玻璃胶囊内，保持通透高对比）
    const buttonClass = `w-10 h-10 rounded-full bg-white/75 dark:bg-slate-800/70 border border-slate-200/70 dark:border-slate-700/70 
        flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-cyan-600 dark:hover:text-cyan-400 hover:border-cyan-200 dark:hover:border-cyan-800 
        hover:shadow-md transition-all cursor-pointer relative z-10 group hover:bg-white dark:hover:bg-slate-800 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/50`;

    return (
        <>
        <div
            ref={containerRef}
            role="toolbar"
            aria-label="文章快捷操作"
            className={`fixed z-40 hidden xl:flex flex-col gap-2.5 p-2 rounded-full border border-slate-200/75 dark:border-slate-700/75 shadow-lg transition-all duration-300 no-print print:hidden ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            style={{
                right: `${position.x}px`,
                top: `${position.y}%`,
                transform: 'translateY(-50%)',
                opacity: isHovered || isDragging ? 1 : 0.72,
            }}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            onMouseDown={handleMouseDown}
        >
            {/* 液态玻璃背景层独立隔离，避免 overflow-hidden 裁切左侧悬浮提示气泡 */}
            <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 z-0 rounded-[inherit] overflow-hidden"
            >
                <LiquidGlassSurface
                    cornerRadius={999}
                    className="w-full h-full rounded-[inherit]"
                    innerClassName="w-full h-full"
                >
                    <div className="w-full h-full" />
                </LiquidGlassSurface>
            </div>

            {/* 拖动提示区域 */}
            <div className="relative z-10 w-8 h-1.5 mx-auto rounded-full bg-slate-300/80 dark:bg-slate-600/80 hover:bg-slate-400 dark:hover:bg-slate-500 transition-colors mt-0.5"
                title="拖动调整位置" />

            {/* 点赞 */}
            <button
                type="button"
                onClick={onLike}
                aria-label={liked ? '取消点赞文章' : '点赞文章'}
                className={`${buttonClass} ${liked ? '!text-red-500 !border-red-200 dark:!border-red-900 !bg-red-50 dark:!bg-red-900/30' : ''}`}
                title={liked ? '取消点赞' : '点赞文章'}
            >
                <Icons.ThumbsUp className={`w-5 h-5 ${liked ? 'fill-current' : ''}`} aria-hidden="true" />
                <span className="absolute right-full top-1/2 -translate-y-1/2 mr-3 px-2 py-1 bg-slate-800 dark:bg-slate-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none">
                    {likeCount > 0 ? `${likeCount} 赞` : '点赞'}
                </span>
            </button>

            {/* 评论 */}
            <button
                type="button"
                onClick={onScrollToComments}
                aria-label={commentCount > 0 ? `查看评论（${commentCount} 条）` : '查看评论'}
                className={buttonClass}
                title="查看评论"
            >
                <Icons.MessageSquare className="w-5 h-5" aria-hidden="true" />
                {commentCount > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 bg-cyan-500 text-white text-[10px] flex items-center justify-center rounded-full">
                        {commentCount > 99 ? '99+' : commentCount}
                    </span>
                )}
                <span className="absolute right-full top-1/2 -translate-y-1/2 mr-3 px-2 py-1 bg-slate-800 dark:bg-slate-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none">
                    评论区
                </span>
            </button>

            {/* 无键盘快捷唤起全局搜索 (Cmd+K) */}
            <button
                type="button"
                onClick={openGlobalSearch}
                aria-label="打开全局搜索 (Cmd+K)"
                className={buttonClass}
                title="打开全局搜索 (Cmd+K)"
            >
                <Icons.Search className="w-[18px] h-[18px]" aria-hidden="true" />
                <span className="absolute right-full top-1/2 -translate-y-1/2 mr-3 px-2 py-1 bg-slate-800 dark:bg-slate-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none">
                    全局搜索 (Cmd+K)
                </span>
            </button>

            {/* 顶部 + SVG 环形实时阅读进度 */}
            <button
                type="button"
                onClick={scrollToTop}
                tabIndex={showScrollTop ? 0 : -1}
                aria-hidden={!showScrollTop}
                aria-label={`返回顶部（阅读进度 ${roundedProgress}%）`}
                data-progress={roundedProgress}
                className={`${buttonClass} ${showScrollTop ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
                title={`返回顶部（阅读进度 ${roundedProgress}%）`}
            >
                <ScrollProgressRing progress={scrollProgress} />
                <Icons.ChevronUp className="w-5 h-5 relative z-10" aria-hidden="true" />
                <span className="absolute right-full top-1/2 -translate-y-1/2 mr-3 px-2 py-1 bg-slate-800 dark:bg-slate-900 text-white text-xs rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap pointer-events-none inline-flex items-center gap-1">
                    <span>顶部 ·</span>
                    <RollingNumber value={roundedProgress} suffix="%" className="text-white" />
                </span>
            </button>

            {/* 底部 */}
            <button
                type="button"
                onClick={scrollToBottom}
                aria-label="直达底部"
                className={buttonClass}
                title="直达底部"
            >
                <Icons.ArrowDown className="w-5 h-5" aria-hidden="true" />
            </button>
        </div>

        {/* 移动/平板（< xl）：44px 触控快捷钮，避开 MobileBottomNav 安全区与桌面伴读胶囊 */}
        {showMobileTop && (
            <div
                role="group"
                aria-label="快捷搜索与返回顶部"
                className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-20 right-4 z-40 xl:hidden flex flex-col gap-2 no-print print:hidden"
            >
                <LiquidGlassSurface
                    cornerRadius={999}
                    className="w-11 h-11 rounded-full shadow-lg border border-slate-200/80 dark:border-slate-700/80"
                    innerClassName="relative z-10 w-full h-full"
                >
                    <button
                        type="button"
                        onClick={openGlobalSearch}
                        aria-label="打开全局搜索 (Cmd+K)"
                        title="打开全局搜索 (Cmd+K)"
                        className="w-full h-full rounded-full
                            flex items-center justify-center text-slate-600 dark:text-slate-300
                            hover:text-cyan-600 dark:hover:text-cyan-400 active:scale-95
                            transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/50"
                    >
                        <Icons.Search className="w-[18px] h-[18px]" aria-hidden="true" />
                    </button>
                </LiquidGlassSurface>
                <LiquidGlassSurface
                    cornerRadius={999}
                    className="w-11 h-11 rounded-full shadow-lg border border-slate-200/80 dark:border-slate-700/80 animate-fade-in-down"
                    innerClassName="relative z-10 w-full h-full"
                >
                    <button
                        type="button"
                        onClick={scrollToTop}
                        aria-label={`返回顶部（阅读进度 ${roundedProgress}%）`}
                        title={`返回顶部（阅读进度 ${roundedProgress}%）`}
                        data-progress={roundedProgress}
                        className="relative w-full h-full rounded-full
                            flex items-center justify-center text-slate-600 dark:text-slate-300
                            hover:text-cyan-600 dark:hover:text-cyan-400 active:scale-95
                            transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/50"
                    >
                        <ScrollProgressRing progress={scrollProgress} />
                        <Icons.ChevronUp className="w-5 h-5 relative z-10" aria-hidden="true" />
                    </button>
                </LiquidGlassSurface>
            </div>
        )}
        </>
    );
};

export default FloatingActions;
