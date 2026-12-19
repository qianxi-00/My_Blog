import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icons } from './Icons';
import type { MarkdownHeadingItem } from '../utils/headings';
import {
  DEFAULT_MINDMAP_ZOOM,
  MINDMAP_ZOOM_PRESETS,
  buildMindMapStudioBridge,
  buildMindMapTree,
  collectCollapsibleIds,
  compileMarkmapMarkdown,
  compileMermaidMindmap,
  compileMindMapOpml,
  computeMindMapLayout,
  sanitizeMindMapFilename,
  stepMindMapZoom,
  type MindMapLayoutNode,
  type MindMapZoomLevel,
} from '../utils/articleMindMap';

export interface ReadingOutlineProps {
  headings: MarkdownHeadingItem[];
  activeId: string;
  title?: string;
  documentTitle?: string;
  sourceUrl?: string;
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
  documentTitle?: string;
  sourceUrl?: string;
  onSelect?: (id: string) => void;
}

interface OutlineMindMapModalProps {
  open: boolean;
  onClose: () => void;
  headings: MarkdownHeadingItem[];
  activeId: string;
  documentTitle?: string;
  outlineTitle?: string;
  sourceUrl?: string;
  onSelect?: (id: string) => void;
}

const BRANCH_PALETTE = [
  { edge: '#6366f1', accent: '#6366f1', badgeBg: '#eef2ff', badgeText: '#4338ca' },
  { edge: '#0ea5e9', accent: '#0ea5e9', badgeBg: '#e0f2fe', badgeText: '#0369a1' },
  { edge: '#10b981', accent: '#10b981', badgeBg: '#d1fae5', badgeText: '#047857' },
  { edge: '#f59e0b', accent: '#f59e0b', badgeBg: '#fef3c7', badgeText: '#b45309' },
  { edge: '#ec4899', accent: '#ec4899', badgeBg: '#fce7f3', badgeText: '#be185d' },
  { edge: '#8b5cf6', accent: '#8b5cf6', badgeBg: '#ede9fe', badgeText: '#6d28d9' },
] as const;

const getBranchTheme = (branchIndex: number) =>
  BRANCH_PALETTE[Math.abs(branchIndex) % BRANCH_PALETTE.length];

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

const resolveMindMapTitle = (explicitTitle?: string, outlineTitle?: string): string => {
  if (explicitTitle && explicitTitle.trim()) {
    return explicitTitle.trim();
  }
  if (typeof document !== 'undefined') {
    const h1Text = document.querySelector('article h1, main h1, h1')?.textContent?.trim();
    if (h1Text) {
      const cleanedH1 = h1Text.replace(/^置顶\s+/, '').replace(/\s+/g, ' ').trim();
      if (cleanedH1) return cleanedH1;
    }
    const pageTitle = (document.title || '')
      .replace(/\s*[-|–—]\s*(DevLog|千禧.*|My_Blog).*$/i, '')
      .trim();
    if (pageTitle) return pageTitle;
  }
  if (outlineTitle && outlineTitle.trim() && outlineTitle.trim() !== '目录大纲') {
    return outlineTitle.trim();
  }
  return '文章脉络';
};

const resolveMindMapSourceUrl = (explicitUrl?: string): string => {
  if (explicitUrl && explicitUrl.trim()) return explicitUrl.trim();
  if (typeof window !== 'undefined' && window.location?.href) {
    return window.location.href;
  }
  return '';
};

const copyTextSafely = async (text: string): Promise<boolean> => {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 回退到离屏 textarea 复制
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand?.('copy') ?? false;
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
};

const triggerFileDownload = (content: string, filename: string, mimeType: string): boolean => {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
    return false;
  }
  try {
    const blob = new Blob([content], { type: mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // 忽略释放异常
      }
    }, 1000);
    return true;
  } catch {
    return false;
  }
};

/**
 * 全屏高清交互式 SVG 逻辑脑图检视窗（通过 createPortal 挂载至 body）：
 * - 支持水平树状三次贝塞尔曲线布局、分支折叠/展开、75%–150% 无损矢量缩放；
 * - 支持点击节点平滑滚动定位至正文对应 `#heading`，并可在「跳转收起 / 悬浮巡航」间切换；
 * - 顶栏内置 XMind/MindNode `.opml` 导出、Markmap `.md` 复制与 `/studio?mode=mermaid&src=u:...` 直达桥接。
 */
const OutlineMindMapModal: React.FC<OutlineMindMapModalProps> = ({
  open,
  onClose,
  headings,
  activeId,
  documentTitle,
  outlineTitle,
  sourceUrl,
  onSelect,
}) => {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [zoom, setZoom] = useState<MindMapZoomLevel>(DEFAULT_MINDMAP_ZOOM);
  const [autoCloseOnJump, setAutoCloseOnJump] = useState<boolean>(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const resolvedTitle = useMemo(
    () => (open ? resolveMindMapTitle(documentTitle, outlineTitle) : '文章脉络'),
    [open, documentTitle, outlineTitle],
  );

  const resolvedUrl = useMemo(
    () => (open ? resolveMindMapSourceUrl(sourceUrl) : ''),
    [open, sourceUrl],
  );

  const tree = useMemo(
    () => buildMindMapTree(resolvedTitle, headings),
    [resolvedTitle, headings],
  );

  const layout = useMemo(
    () => computeMindMapLayout(tree, { collapsedIds }),
    [tree, collapsedIds],
  );

  const collapsibleIds = useMemo(() => collectCollapsibleIds(tree, 1), [tree]);

  const showFeedback = useCallback((message: string) => {
    setFeedback(message);
    if (typeof window === 'undefined') return;
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
      feedbackTimerRef.current = null;
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (typeof window !== 'undefined' && feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const handleToggleCollapse = useCallback((nodeId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  }, []);

  const handleExpandAll = useCallback(() => {
    setCollapsedIds(new Set());
  }, []);

  const handleCollapseBranches = useCallback(() => {
    setCollapsedIds(new Set(collapsibleIds));
  }, [collapsibleIds]);

  const handleJumpToNode = useCallback(
    (node: MindMapLayoutNode) => {
      if (!node.headingId) return;
      scrollToHeading(node.headingId);
      onSelect?.(node.headingId);
      if (autoCloseOnJump) {
        onClose();
      } else {
        showFeedback(`已定位：${node.text}`);
      }
    },
    [autoCloseOnJump, onClose, onSelect, showFeedback],
  );

  const handleExportOpml = useCallback(() => {
    const opml = compileMindMapOpml(tree, resolvedUrl);
    const filename = sanitizeMindMapFilename(resolvedTitle, 'opml');
    const ok = triggerFileDownload(opml, filename, 'text/x-opml+xml;charset=utf-8');
    showFeedback(ok ? `已导出 ${filename}` : '当前环境不支持直接下载 .opml');
  }, [resolvedTitle, resolvedUrl, showFeedback, tree]);

  const handleCopyMarkmap = useCallback(async () => {
    const markdown = compileMarkmapMarkdown(tree, resolvedUrl);
    const ok = await copyTextSafely(markdown);
    showFeedback(ok ? '已复制 Markmap 大纲 (.md)' : '复制失败，请检查剪贴板权限');
  }, [resolvedUrl, showFeedback, tree]);

  const handleOpenStudio = useCallback(async () => {
    const mermaidSource = compileMermaidMindmap(tree);
    const bridge = buildMindMapStudioBridge(mermaidSource);
    if (bridge.tooLong) {
      await copyTextSafely(mermaidSource);
      showFeedback('脑图较长，已复制 Mermaid 源码并打开工坊');
    } else {
      showFeedback('已在 /studio 打开脑图');
    }
    if (typeof window !== 'undefined') {
      window.open(bridge.url, '_blank', 'noopener,noreferrer');
    }
  }, [showFeedback, tree]);

  if (!open || typeof document === 'undefined') return null;

  const isAllCollapsed =
    collapsibleIds.length > 0 && collapsibleIds.every((id) => collapsedIds.has(id));
  const scaledWidth = Math.round(layout.width * zoom);
  const scaledHeight = Math.round(layout.height * zoom);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="交互式文章逻辑脑图"
      data-testid="outline-mindmap-modal"
      data-quote-ignore="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-5 bg-slate-950/60 backdrop-blur-[3px]"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="relative w-full max-w-6xl h-[88vh] rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden">
        {/* 顶栏：标题与三格式导出/工坊联动 */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3 border-b border-slate-200/80 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-base" aria-hidden="true">
              🧠
            </span>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white truncate max-w-[240px] sm:max-w-[340px]">
              {resolvedTitle}
            </h2>
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              {layout.visibleNodeCount} / {layout.totalNodeCount} 节点
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              data-testid="mindmap-export-opml"
              onClick={handleExportOpml}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-primary-400 dark:hover:border-primary-500 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
            >
              <span>⬇ 导出 XMind/MindNode (.opml)</span>
            </button>

            <button
              type="button"
              data-testid="mindmap-copy-markmap"
              onClick={handleCopyMarkmap}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-primary-400 dark:hover:border-primary-500 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
            >
              <span>📋 复制 Markmap 大纲 (.md)</span>
            </button>

            <button
              type="button"
              data-testid="mindmap-open-studio"
              onClick={handleOpenStudio}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-primary-600 hover:bg-primary-700 text-white shadow-sm transition-colors"
            >
              <span>🎨 在 /studio 打开脑图</span>
            </button>

            <button
              type="button"
              data-testid="mindmap-close"
              onClick={onClose}
              aria-label="关闭脑图检视窗"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Icons.X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 二级工具栏：缩放、折叠、悬浮巡航模式与即时状态提示 */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-2 border-b border-slate-200/70 dark:border-slate-800/80 bg-slate-50/80 dark:bg-slate-950/60 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <button
                type="button"
                data-testid="mindmap-zoom-out"
                aria-label="缩小脑图"
                disabled={zoom <= MINDMAP_ZOOM_PRESETS[0]}
                onClick={() => setZoom((z) => stepMindMapZoom(z, 'out'))}
                className="px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
              >
                <Icons.ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                data-testid="mindmap-zoom-reset"
                aria-label="重置缩放为 100%"
                onClick={() => setZoom(DEFAULT_MINDMAP_ZOOM)}
                className="px-2 py-1 text-[11px] font-medium tabular-nums text-slate-600 dark:text-slate-300 border-x border-slate-200/80 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                data-testid="mindmap-zoom-in"
                aria-label="放大脑图"
                disabled={zoom >= MINDMAP_ZOOM_PRESETS[MINDMAP_ZOOM_PRESETS.length - 1]}
                onClick={() => setZoom((z) => stepMindMapZoom(z, 'in'))}
                className="px-2 py-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors"
              >
                <Icons.ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>

            {collapsibleIds.length > 0 && (
              <button
                type="button"
                data-testid="mindmap-toggle-all"
                onClick={isAllCollapsed ? handleExpandAll : handleCollapseBranches}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
              >
                {isAllCollapsed ? '展开全部' : '收起子分支'}
              </button>
            )}

            <button
              type="button"
              data-testid="mindmap-cruise-toggle"
              aria-pressed={!autoCloseOnJump}
              onClick={() => setAutoCloseOnJump((prev) => !prev)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-colors ${
                autoCloseOnJump
                  ? 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  : 'border-primary-300 dark:border-primary-500/60 bg-primary-50 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 font-medium'
              }`}
            >
              {autoCloseOnJump ? '点击节点跳转并收起' : '悬浮巡航模式（点击不收起）'}
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            {feedback ? (
              <span
                role="status"
                aria-live="polite"
                data-testid="mindmap-feedback"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-medium"
              >
                <Icons.Check className="w-3 h-3" />
                {feedback}
              </span>
            ) : (
              <span>点击任意节点直达对应正文小节 · 点击右侧徽章折叠/展开分支</span>
            )}
          </div>
        </div>

        {/* 交互式高清 SVG 画布 */}
        <div
          className="flex-1 overflow-auto bg-slate-50/90 dark:bg-slate-950/90 p-4 sm:p-6"
          style={{
            backgroundImage:
              'radial-gradient(circle, rgba(148, 163, 184, 0.24) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        >
          <div className="min-w-full min-h-full flex items-center justify-center">
            <svg
              role="img"
              aria-label={`${resolvedTitle} 逻辑思维脑图`}
              data-testid="outline-mindmap-svg"
              width={scaledWidth}
              height={scaledHeight}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              className="block select-none overflow-visible"
            >
              {/* 三次贝塞尔连线层 */}
              <g className="mindmap-edges">
                {layout.edges.map((edge) => {
                  const theme = getBranchTheme(edge.branchIndex);
                  return (
                    <path
                      key={edge.id}
                      d={edge.path}
                      fill="none"
                      stroke={theme.edge}
                      strokeWidth={edge.fromId === tree.id ? 2.2 : 1.6}
                      strokeOpacity={0.62}
                      strokeLinecap="round"
                    />
                  );
                })}
              </g>

              {/* 交互式节点层 */}
              <g className="mindmap-nodes">
                {layout.nodes.map((node) => {
                  const isRoot = node.depth === 0;
                  const isActive = Boolean(activeId && node.headingId && activeId === node.headingId);
                  const theme = getBranchTheme(node.branchIndex >= 0 ? node.branchIndex : 0);
                  const canJump = Boolean(node.headingId);
                  const showToggle = !isRoot && node.hasChildren;
                  const toggleCx = node.x + node.width - 13;
                  const toggleCy = node.cy;

                  return (
                    <g
                      key={node.id}
                      data-testid={`mindmap-node-${node.id}`}
                      data-heading-id={node.headingId ?? ''}
                      role={canJump ? 'button' : undefined}
                      tabIndex={canJump ? 0 : undefined}
                      aria-label={canJump ? `跳转到章节：${node.text}` : node.text}
                      className={canJump ? 'cursor-pointer group' : undefined}
                      onClick={() => handleJumpToNode(node)}
                      onKeyDown={(event) => {
                        if (!canJump) return;
                        if (event.key === 'Enter' || event.key === ' ') {
                          event.preventDefault();
                          handleJumpToNode(node);
                        }
                      }}
                    >
                      <title>{node.text}</title>

                      {isRoot ? (
                        <rect
                          x={node.x}
                          y={node.y}
                          width={node.width}
                          height={node.height}
                          rx={12}
                          className="fill-primary-600 dark:fill-primary-500 stroke-primary-700/40 dark:stroke-primary-300/40"
                          strokeWidth={1.5}
                        />
                      ) : (
                        <>
                          <rect
                            x={node.x}
                            y={node.y}
                            width={node.width}
                            height={node.height}
                            rx={9}
                            className={
                              isActive
                                ? 'fill-primary-50 dark:fill-primary-950/90 stroke-primary-500 dark:stroke-primary-400 transition-colors'
                                : 'fill-white dark:fill-slate-900 stroke-slate-200 dark:stroke-slate-700 group-hover:stroke-primary-400 dark:group-hover:stroke-primary-400 transition-colors'
                            }
                            strokeWidth={isActive ? 2.2 : 1.25}
                          />
                          <rect
                            x={node.x}
                            y={node.y + 5}
                            width={3.5}
                            height={Math.max(8, node.height - 10)}
                            rx={2}
                            fill={isActive ? '#0284c7' : theme.accent}
                          />
                        </>
                      )}

                      <text
                        x={isRoot ? node.cx : node.x + 12}
                        y={node.cy}
                        textAnchor={isRoot ? 'middle' : 'start'}
                        dominantBaseline="central"
                        fontSize={isRoot ? 13.5 : node.depth === 1 ? 12.5 : 12}
                        fontWeight={isRoot || node.depth === 1 || isActive ? 600 : 500}
                        className={
                          isRoot
                            ? 'fill-white'
                            : isActive
                              ? 'fill-primary-700 dark:fill-primary-300'
                              : 'fill-slate-800 dark:fill-slate-100'
                        }
                      >
                        {node.displayText}
                      </text>

                      {showToggle && (
                        <g
                          role="button"
                          tabIndex={0}
                          data-testid={`mindmap-toggle-${node.id}`}
                          aria-label={
                            node.collapsed
                              ? `展开「${node.text}」下的 ${node.descendantCount} 个子节点`
                              : `折叠「${node.text}」子节点`
                          }
                          className="cursor-pointer"
                          onClick={(event) => {
                            event.stopPropagation();
                            handleToggleCollapse(node.id);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault();
                              event.stopPropagation();
                              handleToggleCollapse(node.id);
                            }
                          }}
                        >
                          <circle
                            cx={toggleCx}
                            cy={toggleCy}
                            r={9}
                            fill={node.collapsed ? theme.accent : theme.badgeBg}
                            stroke={theme.accent}
                            strokeWidth={1}
                          />
                          <text
                            x={toggleCx}
                            y={toggleCy}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={node.collapsed ? 9.5 : 11}
                            fontWeight={700}
                            fill={node.collapsed ? '#ffffff' : theme.badgeText}
                          >
                            {node.collapsed ? `+${node.descendantCount}` : '−'}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}
              </g>
            </svg>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
};

/**
 * Linear 风格阅读大纲（桌面端左侧 sticky 细线导轨）：
 * - 连续 1px 左侧细线 + 2px 锐利天蓝指示条（无圆角折断边框）；
 * - 章节进度计数器（tabular-nums，如 3 / 12）+ 一键「🧠 脑图」交互检视窗；
 * - 仅在 `<nav>` 内部同步 `nav.scrollTop`，绝不调用 `element.scrollIntoView()` 抢占页面滚动；
 * - 动态顶/底渐隐遮罩防止长目录底部半截裁切文字。
 */
const ReadingOutline: React.FC<ReadingOutlineProps> = ({
  headings,
  activeId,
  title = '目录大纲',
  documentTitle,
  sourceUrl,
  asideClassName = 'hidden xl:block w-60 flex-shrink-0 pt-8 ml-6',
  onSelect,
}) => {
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Map<string, HTMLAnchorElement>>(new Map());
  const [mindMapOpen, setMindMapOpen] = useState(false);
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
    <>
      <aside className={asideClassName} aria-label={title}>
        <div className="sticky top-24">
          <div className="flex items-center justify-between gap-1.5 pb-3 mb-2 border-b border-slate-200/80 dark:border-slate-800">
            <div className="inline-flex items-center gap-1.5 min-w-0 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Icons.BookOpen className="w-3.5 h-3.5 shrink-0 text-primary-500 dark:text-primary-400" />
              <span className="truncate">{title}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="outline-mindmap-trigger"
                aria-label="打开交互式文章逻辑脑图"
                title="切换交互式 SVG 逻辑脑图 / 导出 XMind"
                onClick={() => setMindMapOpen(true)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium border border-slate-200/80 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 hover:bg-primary-50/50 dark:hover:bg-primary-500/10 transition-colors"
              >
                <span aria-hidden="true">🧠</span>
                <span>脑图</span>
              </button>
              <span
                className="text-[11px] font-medium text-slate-400 dark:text-slate-500 tabular-nums"
                aria-label={`当前第 ${activeIndex + 1} 节，共 ${headings.length} 节`}
              >
                {activeIndex + 1} / {headings.length}
              </span>
            </div>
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

      <OutlineMindMapModal
        open={mindMapOpen}
        onClose={() => setMindMapOpen(false)}
        headings={headings}
        activeId={activeId}
        documentTitle={documentTitle}
        outlineTitle={title}
        sourceUrl={sourceUrl}
        onSelect={onSelect}
      />
    </>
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
  documentTitle,
  sourceUrl,
  onSelect,
}) => {
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [mindMapOpen, setMindMapOpen] = useState(false);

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

  if ((!open && !mindMapOpen) || headings.length === 0) return null;

  return (
    <>
      {open && (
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
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="mobile-outline-mindmap-trigger"
                  aria-label="打开交互式文章逻辑脑图"
                  onClick={() => {
                    onClose();
                    setMindMapOpen(true);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                >
                  <span aria-hidden="true">🧠</span>
                  <span>脑图</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭目录"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                >
                  <Icons.X className="w-4 h-4" />
                </button>
              </div>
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
      )}

      <OutlineMindMapModal
        open={mindMapOpen}
        onClose={() => setMindMapOpen(false)}
        headings={headings}
        activeId={activeId}
        documentTitle={documentTitle}
        outlineTitle={title}
        sourceUrl={sourceUrl}
        onSelect={onSelect}
      />
    </>
  );
};

export default ReadingOutline;
