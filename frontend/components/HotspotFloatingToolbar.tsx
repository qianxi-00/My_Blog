import React, { useEffect, useState } from 'react';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import { Icons } from './Icons';
import { LiquidGlassSurface } from './motion/LiquidGlassSurface';
import { useMotion } from '../contexts/MotionContext';
import { EASE_EDITORIAL, SPRING_BOUNCE, SPRING_PANEL } from '../utils/motionTokens';

export interface HotspotFloatingToolbarNavItem {
  label: string;
  title?: string;
  onClick: () => void;
}

interface HotspotFloatingToolbarProps {
  title: string;
  category?: string;
  onBackToList: () => void;
  onScrollToTop: () => void;
  onScrollToComments: () => void;
  onCopyLink: () => Promise<void> | void;
  previousItem?: HotspotFloatingToolbarNavItem | null;
  nextItem?: HotspotFloatingToolbarNavItem | null;
}

const STORAGE_KEY = 'hotspot_floating_toolbar_collapsed_v3';

const readCollapsed = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
};

const writeCollapsed = (collapsed: boolean) => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // ignore storage errors
  }
};

/**
 * 热点详情浮动阅读工具栏（Wave 2 重构）：
 * - < lg (<1024px)：底部紧凑操作条
 * - lg ~ 1719px（含 1280px / 1440px / 1536px）：底部居中水平胶囊 Dock，彻底避免遮挡右侧「来源列表」卡片与右下角桌宠
 * - >= 1720px 超宽屏（max-w-screen-2xl 外侧有充足留白）：右侧极简竖排轨道
 */
const HotspotFloatingToolbar: React.FC<HotspotFloatingToolbarProps> = ({
  onBackToList,
  onScrollToTop,
  onScrollToComments,
  onCopyLink,
  previousItem,
  nextItem,
}) => {
  const [copied, setCopied] = useState(false);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isOff = effectiveLevel === 'off';

  useEffect(() => {
    const handleScroll = () => setShowScrollTop(window.scrollY > 280);
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const handleCopy = async () => {
    await onCopyLink();
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      writeCollapsed(next);
      return next;
    });
  };

  const dockBtnClass =
    'inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 hover:text-primary-600 dark:hover:text-primary-400 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 disabled:opacity-35 disabled:pointer-events-none';

  const renderCopyGlyph = (cls: string) => (
    <AnimatePresence mode="wait" initial={false}>
      {copied ? (
        <m.span
          key="check"
          initial={isOff ? false : { scale: 0.5, opacity: 0, rotate: -18 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          exit={isOff ? undefined : { scale: 0.65, opacity: 0 }}
          transition={isOff ? { duration: 0 } : SPRING_BOUNCE}
          className="inline-flex items-center justify-center"
        >
          <Icons.Check className={`${cls} text-emerald-500`} aria-hidden="true" />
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
          <Icons.Copy className={cls} aria-hidden="true" />
        </m.span>
      )}
    </AnimatePresence>
  );

  return (
    <>
      {/* Mobile / Tablet (<1024px): compact bottom bar positioned cleanly above MobileBottomNav + safe area on <768px */}
      <div
        role="toolbar"
        aria-label="热点阅读快捷工具栏"
        className="lg:hidden fixed inset-x-2.5 sm:inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-4 z-40 max-w-full no-print print:hidden"
      >
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md shadow-lg px-1.5 sm:px-2 py-1.5 sm:py-2 overflow-x-hidden">
          <div className="grid grid-cols-6 gap-0.5 sm:gap-1">
            <button
              type="button"
              onClick={onBackToList}
              title="返回热点列表"
              aria-label="返回热点列表"
              className="min-w-0 inline-flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] sm:text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 whitespace-nowrap"
            >
              <Icons.ArrowLeft className="w-4 h-4" aria-hidden="true" />
              列表
            </button>
            <button
              type="button"
              onClick={previousItem?.onClick}
              disabled={!previousItem}
              title={previousItem?.title ? `上一篇：${previousItem.title}` : '没有上一篇'}
              aria-label={previousItem?.title ? `上一篇：${previousItem.title}` : '上一篇'}
              className="min-w-0 inline-flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] sm:text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap"
            >
              <Icons.ChevronLeft className="w-4 h-4" aria-hidden="true" />
              上一篇
            </button>
            <button
              type="button"
              onClick={nextItem?.onClick}
              disabled={!nextItem}
              title={nextItem?.title ? `下一篇：${nextItem.title}` : '没有下一篇'}
              aria-label={nextItem?.title ? `下一篇：${nextItem.title}` : '下一篇'}
              className="min-w-0 inline-flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] sm:text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap"
            >
              <Icons.ChevronRight className="w-4 h-4" aria-hidden="true" />
              下一篇
            </button>
            <button
              type="button"
              onClick={onScrollToComments}
              title="跳转到评论区"
              aria-label="跳转到评论区"
              className="min-w-0 inline-flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] sm:text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 whitespace-nowrap"
            >
              <Icons.MessageSquare className="w-4 h-4" aria-hidden="true" />
              评论
            </button>
            <m.button
              type="button"
              onClick={handleCopy}
              whileTap={allowSpringLayout ? { scale: 0.94 } : undefined}
              title={copied ? '链接已复制' : '复制当前链接'}
              aria-label={copied ? '链接已复制' : '复制当前链接'}
              className={`min-w-0 inline-flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] sm:text-[11px] font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 whitespace-nowrap ${
                copied
                  ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-500/15'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {renderCopyGlyph('w-4 h-4')}
              {copied ? '已复制' : '链接'}
            </m.button>
            <button
              type="button"
              onClick={onScrollToTop}
              title="回到顶部"
              aria-label="回到顶部"
              className="min-w-0 inline-flex flex-col items-center justify-center gap-0.5 rounded-lg py-1.5 text-[10px] sm:text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 whitespace-nowrap"
            >
              <Icons.ChevronUp className="w-4 h-4" aria-hidden="true" />
              顶部
            </button>
          </div>
        </div>
      </div>

      {/* Desktop 1024px–1719px (covers 1280 / 1440 / 1536): unobtrusive bottom-center dock, zero overlap with right sidebar cards */}
      <div
        role="toolbar"
        aria-label="热点阅读快捷工具栏"
        className="hidden lg:flex min-[1720px]:hidden fixed bottom-5 left-1/2 -translate-x-1/2 z-40 no-print print:hidden"
      >
        <m.div
          layout={allowSpringLayout}
          transition={isOff ? { duration: 0 } : SPRING_PANEL}
          className={collapsed ? 'rounded-full' : 'rounded-xl'}
        >
          <LiquidGlassSurface
            cornerRadius={collapsed ? 999 : 12}
            className={`${collapsed ? 'rounded-full' : 'rounded-xl'} border border-slate-200/80 dark:border-slate-700/80 shadow-lg`}
            innerClassName="relative z-10"
          >
            {collapsed ? (
              <button
                type="button"
                onClick={toggleCollapsed}
                title="展开阅读工具栏"
                aria-label="展开阅读工具栏"
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-primary-600 dark:hover:text-primary-400 transition-colors whitespace-nowrap"
              >
                <Icons.PanelRightOpen className="w-3.5 h-3.5" />
                阅读工具
              </button>
            ) : (
              <div className="inline-flex items-center gap-1 px-2 py-1.5">
                <button type="button" onClick={onBackToList} className={dockBtnClass} title="返回热点列表" aria-label="返回热点列表">
                  <Icons.ArrowLeft className="w-4 h-4" />
                </button>

                <span className="w-px h-4 bg-slate-200/80 dark:bg-slate-700/80 mx-0.5" aria-hidden="true" />

                <button
                  type="button"
                  onClick={previousItem?.onClick}
                  disabled={!previousItem}
                  className={dockBtnClass}
                  title={previousItem?.title ? `上一篇：${previousItem.title}` : '没有上一篇'}
                  aria-label="上一篇"
                >
                  <Icons.ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={nextItem?.onClick}
                  disabled={!nextItem}
                  className={dockBtnClass}
                  title={nextItem?.title ? `下一篇：${nextItem.title}` : '没有下一篇'}
                  aria-label="下一篇"
                >
                  <Icons.ChevronRight className="w-4 h-4" />
                </button>

                <span className="w-px h-4 bg-slate-200/80 dark:bg-slate-700/80 mx-0.5" aria-hidden="true" />

                <button type="button" onClick={onScrollToComments} className={dockBtnClass} title="跳转到评论区" aria-label="跳转到评论区">
                  <Icons.MessageSquare className="w-4 h-4" />
                </button>
                <m.button
                  type="button"
                  onClick={handleCopy}
                  whileTap={allowSpringLayout ? { scale: 0.92 } : undefined}
                  className={`${dockBtnClass} ${copied ? 'bg-emerald-50 dark:bg-emerald-500/15 shadow-[0_0_0_3px_rgba(16,185,129,0.16)]' : ''}`}
                  title={copied ? '链接已复制' : '复制当前链接'}
                  aria-label={copied ? '链接已复制' : '复制当前链接'}
                >
                  {renderCopyGlyph('w-4 h-4')}
                </m.button>
                <button
                  type="button"
                  onClick={onScrollToTop}
                  className={`${dockBtnClass} ${showScrollTop ? 'opacity-100' : 'opacity-45'}`}
                  title="回到顶部"
                  aria-label="回到顶部"
                >
                  <Icons.ChevronUp className="w-4 h-4" />
                </button>

                <span className="w-px h-4 bg-slate-200/80 dark:bg-slate-700/80 mx-0.5" aria-hidden="true" />

                <button
                  type="button"
                  onClick={toggleCollapsed}
                  className={dockBtnClass}
                  title="收起阅读工具栏"
                  aria-label="收起阅读工具栏"
                >
                  <Icons.PanelRightClose className="w-4 h-4" />
                </button>
              </div>
            )}
          </LiquidGlassSurface>
        </m.div>
      </div>

      {/* Ultra-wide (>=1720px): clean exterior right-edge rail well outside max-w-screen-2xl */}
      <div
        role="toolbar"
        aria-label="热点阅读快捷工具栏"
        className="hidden min-[1720px]:flex fixed right-4 top-1/2 -translate-y-1/2 z-40 no-print print:hidden"
      >
        <m.div
          layout={allowSpringLayout}
          transition={isOff ? { duration: 0 } : SPRING_PANEL}
          className="rounded-xl"
        >
          <LiquidGlassSurface
            cornerRadius={12}
            className="rounded-xl border border-slate-200/80 dark:border-slate-700/80 shadow-md"
            innerClassName="relative z-10"
          >
            {collapsed ? (
              <button
                type="button"
                onClick={toggleCollapsed}
                title="展开阅读工具栏"
                aria-label="展开阅读工具栏"
                className="w-10 h-10 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
              >
                <Icons.PanelRightOpen className="w-4 h-4" />
              </button>
            ) : (
              <div className="p-1.5 flex flex-col items-center gap-1">
                <button type="button" onClick={toggleCollapsed} className={dockBtnClass} title="收起阅读工具栏" aria-label="收起阅读工具栏">
                  <Icons.PanelRightClose className="w-4 h-4" />
                </button>
                <span className="w-5 h-px bg-slate-200/80 dark:bg-slate-700/80 my-0.5" aria-hidden="true" />
                <button type="button" onClick={onBackToList} className={dockBtnClass} title="返回热点列表" aria-label="返回热点列表">
                  <Icons.ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={previousItem?.onClick}
                  disabled={!previousItem}
                  className={dockBtnClass}
                  title={previousItem?.title ? `上一篇：${previousItem.title}` : '没有上一篇'}
                  aria-label="上一篇"
                >
                  <Icons.ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={nextItem?.onClick}
                  disabled={!nextItem}
                  className={dockBtnClass}
                  title={nextItem?.title ? `下一篇：${nextItem.title}` : '没有下一篇'}
                  aria-label="下一篇"
                >
                  <Icons.ChevronRight className="w-4 h-4" />
                </button>
                <button type="button" onClick={onScrollToComments} className={dockBtnClass} title="跳转到评论区" aria-label="跳转到评论区">
                  <Icons.MessageSquare className="w-4 h-4" />
                </button>
                <m.button
                  type="button"
                  onClick={handleCopy}
                  whileTap={allowSpringLayout ? { scale: 0.92 } : undefined}
                  className={`${dockBtnClass} ${copied ? 'bg-emerald-50 dark:bg-emerald-500/15 shadow-[0_0_0_3px_rgba(16,185,129,0.16)]' : ''}`}
                  title={copied ? '链接已复制' : '复制当前链接'}
                  aria-label={copied ? '链接已复制' : '复制当前链接'}
                >
                  {renderCopyGlyph('w-4 h-4')}
                </m.button>
                <button
                  type="button"
                  onClick={onScrollToTop}
                  className={`${dockBtnClass} ${showScrollTop ? 'opacity-100' : 'opacity-45'}`}
                  title="回到顶部"
                  aria-label="回到顶部"
                >
                  <Icons.ChevronUp className="w-4 h-4" />
                </button>
              </div>
            )}
          </LiquidGlassSurface>
        </m.div>
      </div>
    </>
  );
};

export default HotspotFloatingToolbar;
