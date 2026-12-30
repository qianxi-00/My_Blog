import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import 'katex/dist/katex.min.css';
import { copyToClipboard } from '../utils/helpers';
import { LabLanguage, normalizeLabLanguage } from '../utils/codeSandboxWorker';
import { buildLabShareLink, MAX_SHARE_ENCODED_LEN } from '../utils/personalSnippets';
import { countCodeLines, enhanceCodeBlockFolding, enhanceTablesInContainer } from '../utils/tableEnhancer';
import { mountFormulaInspector } from '../utils/formulaEnhancer';
import MediaLightbox, { MediaLightboxItem, serializeSvgForLightbox } from './MediaLightbox';

export interface PreRenderedArticleProps {
  /** 发布期经服务端预渲染并严格消毒的静态 HTML（含 KaTeX / 代码高亮 / 内联 Mermaid SVG） */
  html: string;
  className?: string;
  /** 可选文章标题上下文（未传时自动从页面 H1 / document.title 推断） */
  articleTitle?: string;
}

/** 服务端预渲染 Mermaid 页内多档缩放预设（与 Wave 18 MermaidChart 100% 对齐） */
export const PRERENDER_MERMAID_ZOOM_PRESETS = [0.75, 1, 1.5, 2] as const;
export type PreRenderMermaidZoomLevel = (typeof PRERENDER_MERMAID_ZOOM_PRESETS)[number];
export const DEFAULT_PRERENDER_MERMAID_ZOOM: PreRenderMermaidZoomLevel = 1;
export const MAX_PRERENDER_STUDIO_URL_LENGTH = 6000;

export interface PreRenderStudioBridgeResult {
  url: string;
  tooLong: boolean;
  hasSource: boolean;
  encodedLength: number;
}

export interface PreRenderStandaloneSvgResult {
  svgText: string;
  filename: string;
  width: number;
  height: number;
}

/**
 * 与 `/studio` `decodeStudioSource` 100% 兼容的 UTF-8 URL-Safe Base64 编码（`u:` 前缀）。
 * 内联实现避免静态引入 `MermaidChart.tsx` / `studioTemplates.ts`，保持详情页首屏零膨胀。
 */
export function encodePreRenderedMermaidForStudio(src: string): string {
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
 * 构造服务端预渲染 Mermaid 图的 `/studio` 跳转载荷：
 * - 带源码时编码为 `/studio?mode=mermaid&src=u:...`（超长时回退 `/studio?mode=mermaid` 并标记 `tooLong: true`）
 * - 存量无源码纯 SVG 时直接返回 `/studio?mode=mermaid` 且 `hasSource: false`
 */
export function buildPreRenderedStudioBridge(
  chartSource: string,
  maxUrlLength: number = MAX_PRERENDER_STUDIO_URL_LENGTH,
): PreRenderStudioBridgeResult {
  const trimmed = (chartSource || '').trim();
  if (!trimmed) {
    return {
      url: '/studio?mode=mermaid',
      tooLong: false,
      hasSource: false,
      encodedLength: 0,
    };
  }

  const params = new URLSearchParams();
  params.set('mode', 'mermaid');
  params.set('src', encodePreRenderedMermaidForStudio(trimmed));
  const fullUrl = `/studio?${params.toString()}`;

  if (fullUrl.length > maxUrlLength) {
    return {
      url: '/studio?mode=mermaid',
      tooLong: true,
      hasSource: true,
      encodedLength: fullUrl.length,
    };
  }

  return {
    url: fullUrl,
    tooLong: false,
    hasSource: true,
    encodedLength: fullUrl.length,
  };
}

export function detectPreRenderedDiagramMeta(chartSource: string): { label: string; slug: string } {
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

function hashPreRenderedShortHex(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

function extractSvgBoxDimensions(
  svgHtml: string,
  svgEl?: SVGSVGElement | null,
): { vbX: number; vbY: number; width: number; height: number } {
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

  if ((width <= 0 || height <= 0) && svgEl && typeof svgEl.getBoundingClientRect === 'function') {
    const rect = svgEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      width = rect.width;
      height = rect.height;
    }
  }

  return {
    vbX,
    vbY,
    width: Math.max(240, Math.ceil(width || 960)),
    height: Math.max(160, Math.ceil(height || 540)),
  };
}

/**
 * 将服务端预渲染容器内的真实 `<svg>` 序列化为可独立打开/嵌入的无损矢量 `.svg` 文本：
 * 补齐 XML 声明、`xmlns`、`xmlns:xlink`、`width`/`height`/`viewBox` 与实体主题背景矩形。
 */
export function buildPreRenderedStandaloneSvg(
  svgInput: SVGSVGElement | string,
  options?: { isDark?: boolean; chartSource?: string },
): PreRenderStandaloneSvgResult {
  const svgEl = typeof svgInput === 'string' ? null : svgInput;
  let rawSvg = '';
  if (typeof svgInput === 'string') {
    rawSvg = svgInput.trim();
  } else if (svgEl) {
    if (typeof XMLSerializer !== 'undefined') {
      try {
        rawSvg = new XMLSerializer().serializeToString(svgEl).trim();
      } catch {
        rawSvg = (svgEl.outerHTML || '').trim();
      }
    } else {
      rawSvg = (svgEl.outerHTML || '').trim();
    }
  }

  const { slug } = detectPreRenderedDiagramMeta(options?.chartSource || '');
  const hash = hashPreRenderedShortHex(options?.chartSource || rawSvg || 'mermaid');
  const filename = `devlog-mermaid-${slug}-${hash}.svg`;

  if (!rawSvg) {
    return { svgText: '', filename, width: 960, height: 540 };
  }

  const { vbX, vbY, width, height } = extractSvgBoxDimensions(rawSvg, svgEl);
  const bgFill = options?.isDark ? '#0f172a' : '#ffffff';

  const normalized = rawSvg.replace(/<svg\b([^>]*)>/i, (_full, attrs: string) => {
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

function triggerSvgFileDownload(svgText: string, filename: string): boolean {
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
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }, 1500);
  return true;
}

export function extractPreRenderedMermaidSource(box: HTMLElement): string {
  const direct = (
    box.getAttribute('data-mermaid-source') ||
    box.getAttribute('data-mermaid') ||
    ''
  ).trim();
  if (direct) return direct;

  const childWithAttr = box.querySelector<HTMLElement>('[data-mermaid-source]');
  const attrVal = (childWithAttr?.getAttribute('data-mermaid-source') || '').trim();
  if (attrVal) return attrVal;

  const hiddenNode = box.querySelector<HTMLElement>(
    'script[type="text/mermaid"], pre.mermaid-source, code.mermaid-source, template[data-mermaid-source]',
  );
  const hiddenText = (hiddenNode?.textContent || '').trim();
  if (hiddenText) return hiddenText;

  return '';
}

export function findPreRenderedDiagramSvg(box: HTMLElement): SVGSVGElement | null {
  const staged = box.querySelector<SVGSVGElement>('[data-mermaid-zoom-stage="1"] svg');
  if (staged) return staged;
  const bmSvg = box.querySelector<SVGSVGElement>('svg.bm-mermaid-svg');
  if (bmSvg && !bmSvg.closest('[data-mermaid-toolbar="1"]')) return bmSvg;
  const svgs = Array.from(box.querySelectorAll<SVGSVGElement>('svg'));
  return (
    svgs.find(
      (el) => !el.closest('[data-mermaid-toolbar="1"]') && !el.closest('[data-media-zoom]'),
    ) || null
  );
}

const ZOOM_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>';

const RESET_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/></svg>';

function triggerCopyButtonSpring(btn: HTMLElement): void {
  if (
    typeof document === 'undefined' ||
    document.documentElement?.dataset?.motionLevel === 'off' ||
    typeof btn.animate !== 'function'
  ) {
    return;
  }
  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    btn.animate(
      [
        { transform: 'scale(0.92)' },
        { transform: 'scale(1.06)' },
        { transform: 'scale(1)' },
      ],
      { duration: 260, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
    );
  } catch {
    // 忽略无 Web Animations API 的测试环境
  }
}

const ZOOM_BTN_ACTIVE_CLASSES = [
  'bg-slate-900',
  'text-white',
  'dark:bg-sky-500',
  'dark:text-slate-950',
];
const ZOOM_BTN_INACTIVE_CLASSES = [
  'text-slate-600',
  'dark:text-slate-300',
  'hover:bg-slate-100',
  'dark:hover:bg-slate-800',
];

function applyPreRenderedZoomState(
  box: HTMLElement,
  level: PreRenderMermaidZoomLevel,
): void {
  const stage = box.querySelector<HTMLElement>('[data-mermaid-zoom-stage="1"]');
  if (stage) {
    stage.setAttribute('data-zoom', String(level));
    stage.style.transform = `scale(${level})`;
    stage.style.transformOrigin = level > 1 ? 'top left' : 'top center';
    stage.style.transition = 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)';
  }

  const zoomButtons = box.querySelectorAll<HTMLButtonElement>('[data-mermaid-action="zoom"]');
  zoomButtons.forEach((btn) => {
    const btnLevel = Number.parseFloat(btn.getAttribute('data-zoom-level') || '1');
    const active = Math.abs(btnLevel - level) < 0.001;
    btn.setAttribute('aria-pressed', String(active));
    btn.classList.remove(...ZOOM_BTN_ACTIVE_CLASSES, ...ZOOM_BTN_INACTIVE_CLASSES);
    btn.classList.add(...(active ? ZOOM_BTN_ACTIVE_CLASSES : ZOOM_BTN_INACTIVE_CLASSES));
  });

  const resetBtn = box.querySelector<HTMLButtonElement>('[data-mermaid-action="zoom-reset"]');
  if (resetBtn) {
    resetBtn.disabled = Math.abs(level - DEFAULT_PRERENDER_MERMAID_ZOOM) < 0.001;
  }
}

function buildPreRenderedMermaidToolbar(
  mermaidSource: string,
  studioBridge: PreRenderStudioBridgeResult,
): HTMLDivElement {
  const diagramMeta = detectPreRenderedDiagramMeta(mermaidSource);

  const toolbar = document.createElement('div');
  toolbar.setAttribute('data-mermaid-toolbar', '1');
  toolbar.setAttribute('data-testid', 'prerender-mermaid-toolbar');
  toolbar.setAttribute('data-quote-ignore', 'true');
  toolbar.className =
    'no-print print:hidden flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-slate-700/80 bg-slate-50/90 dark:bg-slate-800/80 backdrop-blur-sm select-none';

  const left = document.createElement('div');
  left.className = 'flex items-center gap-2 min-w-0';

  const badge = document.createElement('span');
  badge.className =
    'inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold tracking-tight bg-slate-200/75 dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 shrink-0';
  badge.textContent = diagramMeta.label;

  const noticeEl = document.createElement('span');
  noticeEl.setAttribute('role', 'status');
  noticeEl.setAttribute('aria-live', 'polite');
  noticeEl.setAttribute('data-mermaid-notice', '1');
  noticeEl.setAttribute('data-testid', 'prerender-mermaid-notice');
  noticeEl.className =
    'hidden text-[11px] font-medium text-emerald-700 dark:text-emerald-300 truncate max-w-[14rem] sm:max-w-[24rem]';

  left.append(badge, noticeEl);

  const right = document.createElement('div');
  right.className = 'flex flex-wrap items-center gap-1.5 min-w-0';

  // 1) 多档页内缩放 + 一键复位
  const zoomGroup = document.createElement('div');
  zoomGroup.setAttribute('role', 'group');
  zoomGroup.setAttribute('aria-label', '图表缩放控制');
  zoomGroup.className =
    'inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 p-0.5 shrink-0';

  PRERENDER_MERMAID_ZOOM_PRESETS.forEach((level) => {
    const percent = Math.round(level * 100);
    const active = level === DEFAULT_PRERENDER_MERMAID_ZOOM;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.setAttribute('data-mermaid-action', 'zoom');
    btn.setAttribute('data-zoom-level', String(level));
    btn.setAttribute('data-testid', `prerender-mermaid-zoom-${percent}`);
    btn.setAttribute('aria-pressed', String(active));
    btn.setAttribute('aria-label', `缩放至 ${percent}%`);
    btn.setAttribute('title', `缩放至 ${percent}%`);
    btn.className = `px-1.5 py-0.5 rounded-md text-[11px] font-mono font-medium transition-colors cursor-pointer ${
      active ? ZOOM_BTN_ACTIVE_CLASSES.join(' ') : ZOOM_BTN_INACTIVE_CLASSES.join(' ')
    }`;
    btn.textContent = `${percent}%`;
    zoomGroup.appendChild(btn);
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.disabled = true;
  resetBtn.setAttribute('data-mermaid-action', 'zoom-reset');
  resetBtn.setAttribute('data-testid', 'prerender-mermaid-zoom-reset');
  resetBtn.setAttribute('aria-label', '复位缩放');
  resetBtn.setAttribute('title', '一键复位至 100%');
  resetBtn.className =
    'inline-flex items-center justify-center w-6 h-5 ml-0.5 rounded-md text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer';
  resetBtn.innerHTML = RESET_ICON_SVG;
  zoomGroup.appendChild(resetBtn);
  right.appendChild(zoomGroup);

  // 2) 跳转架构图工坊（有源码带 u: 编码二创，存量无源码纯 SVG 仍可一键打开工坊）
  const studioBtn = document.createElement('button');
  studioBtn.type = 'button';
  studioBtn.setAttribute('data-mermaid-action', 'studio');
  studioBtn.setAttribute('data-testid', 'prerender-mermaid-open-studio');
  studioBtn.setAttribute('data-studio-url', studioBridge.url);
  studioBtn.setAttribute('data-studio-has-source', String(studioBridge.hasSource));
  studioBtn.setAttribute('data-studio-too-long', String(studioBridge.tooLong));
  studioBtn.setAttribute(
    'aria-label',
    studioBridge.hasSource ? '在架构图工坊二创编辑' : '打开图表工坊',
  );
  studioBtn.setAttribute(
    'title',
    studioBridge.hasSource
      ? studioBridge.tooLong
        ? '源码较长：将自动复制源码并打开 /studio 工坊'
        : '携带当前 Mermaid 源码在 /studio 架构图工坊实时二创'
      : '在新标签页打开 /studio 图表工坊',
  );
  studioBtn.className =
    'inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-sky-200 dark:border-sky-500/40 bg-sky-50 dark:bg-sky-500/15 hover:bg-sky-100 dark:hover:bg-sky-500/25 text-sky-700 dark:text-sky-300 text-[11px] font-semibold whitespace-nowrap transition-colors shrink-0 cursor-pointer';
  studioBtn.textContent = studioBridge.hasSource ? '🎨 在工坊二创' : '🎨 打开图表工坊';
  right.appendChild(studioBtn);

  // 3) 复制源码（仅在存在 data-mermaid-source / 隐藏源码时展示）
  if (studioBridge.hasSource) {
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.setAttribute('data-mermaid-action', 'copy-source');
    copyBtn.setAttribute('data-testid', 'prerender-mermaid-copy-source');
    copyBtn.setAttribute('aria-label', '复制 Mermaid 源码');
    copyBtn.setAttribute('title', '复制原始 Mermaid 源码');
    copyBtn.className =
      'inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium whitespace-nowrap transition-colors shrink-0 cursor-pointer';
    copyBtn.textContent = '📋 复制源码';
    right.appendChild(copyBtn);
  }

  // 4) 导出 SVG（新旧历史预渲染文章 100% 立即可用）
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.setAttribute('data-mermaid-action', 'export-svg');
  exportBtn.setAttribute('data-testid', 'prerender-mermaid-export-svg');
  exportBtn.setAttribute('aria-label', '导出 SVG 文件');
  exportBtn.setAttribute('title', '下载独立无损矢量 .svg 架构图文件');
  exportBtn.className =
    'inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-medium whitespace-nowrap transition-colors shrink-0 cursor-pointer';
  exportBtn.textContent = '⬇ 导出 SVG';
  right.appendChild(exportBtn);

  // 5) 全屏放大查看（保留 data-media-zoom="svg" 契约零回归）
  const fullscreenBtn = document.createElement('button');
  fullscreenBtn.type = 'button';
  fullscreenBtn.setAttribute('data-mermaid-action', 'fullscreen');
  fullscreenBtn.setAttribute('data-media-zoom', 'svg');
  fullscreenBtn.setAttribute('data-testid', 'prerender-mermaid-fullscreen');
  fullscreenBtn.setAttribute('aria-label', '放大查看图表');
  fullscreenBtn.setAttribute('title', '全屏矢量放大检视与拖拽平移');
  fullscreenBtn.className =
    'inline-flex items-center gap-1 h-7 px-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/90 hover:bg-slate-900 hover:text-white dark:hover:bg-sky-500 dark:hover:text-slate-950 text-slate-700 dark:text-slate-200 text-[11px] font-medium whitespace-nowrap transition-colors shrink-0 cursor-pointer';
  fullscreenBtn.innerHTML = `${ZOOM_ICON_SVG}<span>放大查看</span>`;
  right.appendChild(fullscreenBtn);

  toolbar.append(left, right);
  return toolbar;
}

export interface CodeLanguageMeta {
  label: string;
  ext: string;
  mime: string;
  slug: string;
}

export interface CodeBlockLabBridge {
  url: string;
  lang: LabLanguage;
  encoded: string | null;
  tooLong: boolean;
  title: string;
}

export interface CodeBlockDownloadMeta {
  filename: string;
  ext: string;
  mime: string;
  label: string;
}

const CODE_LANGUAGE_META_MAP: Record<string, CodeLanguageMeta> = {
  python: { label: 'PYTHON', ext: '.py', mime: 'text/x-python;charset=utf-8', slug: 'python' },
  py: { label: 'PYTHON', ext: '.py', mime: 'text/x-python;charset=utf-8', slug: 'python' },
  py3: { label: 'PYTHON', ext: '.py', mime: 'text/x-python;charset=utf-8', slug: 'python' },
  python3: { label: 'PYTHON', ext: '.py', mime: 'text/x-python;charset=utf-8', slug: 'python' },
  javascript: { label: 'JAVASCRIPT', ext: '.js', mime: 'text/javascript;charset=utf-8', slug: 'javascript' },
  js: { label: 'JAVASCRIPT', ext: '.js', mime: 'text/javascript;charset=utf-8', slug: 'javascript' },
  mjs: { label: 'JAVASCRIPT', ext: '.js', mime: 'text/javascript;charset=utf-8', slug: 'javascript' },
  cjs: { label: 'JAVASCRIPT', ext: '.js', mime: 'text/javascript;charset=utf-8', slug: 'javascript' },
  jsx: { label: 'JSX', ext: '.jsx', mime: 'text/javascript;charset=utf-8', slug: 'jsx' },
  typescript: { label: 'TYPESCRIPT', ext: '.ts', mime: 'text/typescript;charset=utf-8', slug: 'typescript' },
  ts: { label: 'TYPESCRIPT', ext: '.ts', mime: 'text/typescript;charset=utf-8', slug: 'typescript' },
  tsx: { label: 'TSX', ext: '.tsx', mime: 'text/typescript;charset=utf-8', slug: 'tsx' },
  bash: { label: 'BASH', ext: '.sh', mime: 'text/x-shellscript;charset=utf-8', slug: 'shell' },
  sh: { label: 'SH', ext: '.sh', mime: 'text/x-shellscript;charset=utf-8', slug: 'shell' },
  shell: { label: 'SHELL', ext: '.sh', mime: 'text/x-shellscript;charset=utf-8', slug: 'shell' },
  zsh: { label: 'ZSH', ext: '.sh', mime: 'text/x-shellscript;charset=utf-8', slug: 'shell' },
  sql: { label: 'SQL', ext: '.sql', mime: 'application/sql;charset=utf-8', slug: 'query' },
  sqlite: { label: 'SQL', ext: '.sql', mime: 'application/sql;charset=utf-8', slug: 'query' },
  postgres: { label: 'SQL', ext: '.sql', mime: 'application/sql;charset=utf-8', slug: 'query' },
  postgresql: { label: 'SQL', ext: '.sql', mime: 'application/sql;charset=utf-8', slug: 'query' },
  mysql: { label: 'SQL', ext: '.sql', mime: 'application/sql;charset=utf-8', slug: 'query' },
  json: { label: 'JSON', ext: '.json', mime: 'application/json;charset=utf-8', slug: 'data' },
  jsonc: { label: 'JSON', ext: '.json', mime: 'application/json;charset=utf-8', slug: 'data' },
  jsonl: { label: 'JSONL', ext: '.jsonl', mime: 'application/json;charset=utf-8', slug: 'data' },
  yaml: { label: 'YAML', ext: '.yaml', mime: 'text/yaml;charset=utf-8', slug: 'config' },
  yml: { label: 'YAML', ext: '.yaml', mime: 'text/yaml;charset=utf-8', slug: 'config' },
  rust: { label: 'RUST', ext: '.rs', mime: 'text/x-rust;charset=utf-8', slug: 'rust' },
  rs: { label: 'RUST', ext: '.rs', mime: 'text/x-rust;charset=utf-8', slug: 'rust' },
  cpp: { label: 'CPP', ext: '.cpp', mime: 'text/x-c++src;charset=utf-8', slug: 'cpp' },
  'c++': { label: 'CPP', ext: '.cpp', mime: 'text/x-c++src;charset=utf-8', slug: 'cpp' },
  cc: { label: 'CPP', ext: '.cpp', mime: 'text/x-c++src;charset=utf-8', slug: 'cpp' },
  cxx: { label: 'CPP', ext: '.cpp', mime: 'text/x-c++src;charset=utf-8', slug: 'cpp' },
  c: { label: 'C', ext: '.c', mime: 'text/x-csrc;charset=utf-8', slug: 'c' },
  cuda: { label: 'CUDA', ext: '.cu', mime: 'text/plain;charset=utf-8', slug: 'cuda' },
  cu: { label: 'CUDA', ext: '.cu', mime: 'text/plain;charset=utf-8', slug: 'cuda' },
  go: { label: 'GO', ext: '.go', mime: 'text/x-go;charset=utf-8', slug: 'go' },
  golang: { label: 'GO', ext: '.go', mime: 'text/x-go;charset=utf-8', slug: 'go' },
  java: { label: 'JAVA', ext: '.java', mime: 'text/x-java-source;charset=utf-8', slug: 'java' },
  html: { label: 'HTML', ext: '.html', mime: 'text/html;charset=utf-8', slug: 'page' },
  css: { label: 'CSS', ext: '.css', mime: 'text/css;charset=utf-8', slug: 'styles' },
  xml: { label: 'XML', ext: '.xml', mime: 'application/xml;charset=utf-8', slug: 'data' },
  markdown: { label: 'MARKDOWN', ext: '.md', mime: 'text/markdown;charset=utf-8', slug: 'doc' },
  md: { label: 'MARKDOWN', ext: '.md', mime: 'text/markdown;charset=utf-8', slug: 'doc' },
  toml: { label: 'TOML', ext: '.toml', mime: 'text/plain;charset=utf-8', slug: 'config' },
  ini: { label: 'INI', ext: '.ini', mime: 'text/plain;charset=utf-8', slug: 'config' },
  nginx: { label: 'NGINX', ext: '.conf', mime: 'text/plain;charset=utf-8', slug: 'nginx' },
  conf: { label: 'CONF', ext: '.conf', mime: 'text/plain;charset=utf-8', slug: 'config' },
  dockerfile: { label: 'DOCKERFILE', ext: '.dockerfile', mime: 'text/plain;charset=utf-8', slug: 'docker' },
  docker: { label: 'DOCKERFILE', ext: '.dockerfile', mime: 'text/plain;charset=utf-8', slug: 'docker' },
  powershell: { label: 'POWERSHELL', ext: '.ps1', mime: 'text/plain;charset=utf-8', slug: 'script' },
  pwsh: { label: 'POWERSHELL', ext: '.ps1', mime: 'text/plain;charset=utf-8', slug: 'script' },
  ps1: { label: 'POWERSHELL', ext: '.ps1', mime: 'text/plain;charset=utf-8', slug: 'script' },
  diff: { label: 'DIFF', ext: '.patch', mime: 'text/x-diff;charset=utf-8', slug: 'changes' },
  patch: { label: 'PATCH', ext: '.patch', mime: 'text/x-diff;charset=utf-8', slug: 'changes' },
};

export function resolveCodeLanguageMeta(rawLang?: string | null): CodeLanguageMeta {
  const cleaned = String(rawLang || '')
    .trim()
    .toLowerCase()
    .replace(/^language-/, '');
  if (cleaned && CODE_LANGUAGE_META_MAP[cleaned]) {
    return CODE_LANGUAGE_META_MAP[cleaned];
  }
  const fallbackLabel = cleaned && cleaned !== 'text' && cleaned !== 'plaintext' ? cleaned.toUpperCase() : 'CODE';
  return {
    label: fallbackLabel,
    ext: '.txt',
    mime: 'text/plain;charset=utf-8',
    slug: 'snippet',
  };
}

export function detectCodeBlockLanguage(codeEl?: Element | null, preEl?: Element | null): string {
  const candidates = [
    codeEl?.getAttribute('class') || '',
    preEl?.getAttribute('class') || '',
    codeEl?.getAttribute('data-lang') || '',
    preEl?.getAttribute('data-lang') || '',
  ];
  for (const raw of candidates) {
    const match = /\blanguage-([\w+#.-]+)/i.exec(raw);
    if (match) {
      return match[1].toLowerCase();
    }
  }
  const attrLang = (codeEl?.getAttribute('data-lang') || preEl?.getAttribute('data-lang') || '').trim().toLowerCase();
  return attrLang || 'text';
}

export function formatCodeMetaBadge(rawLang: string | null | undefined, lineCount: number): string {
  const meta = resolveCodeLanguageMeta(rawLang);
  const safeCount = Math.max(0, Math.floor(lineCount));
  const unit = safeCount === 1 ? 'LINE' : 'LINES';
  return `${meta.label} · ${safeCount} ${unit}`;
}

export function resolveArticleContextTitle(rootEl?: HTMLElement | null, explicitTitle?: string): string {
  const direct = (explicitTitle || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (direct) return direct.slice(0, 100);
  if (rootEl) {
    const localH1 = (rootEl.querySelector('h1')?.textContent || '').replace(/\s+/g, ' ').trim();
    if (localH1) return localH1.slice(0, 100);
  }
  if (typeof document !== 'undefined') {
    const pageH1 = (document.querySelector('article h1, main h1, h1')?.textContent || '')
      .replace(/\s+/g, ' ')
      .trim();
    if (pageH1) return pageH1.slice(0, 100);
    const docTitle = (document.title || '')
      .replace(/\s*[·|–—-]\s*DevLog.*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (docTitle && docTitle.toLowerCase() !== 'devlog') {
      return docTitle.slice(0, 100);
    }
  }
  return '';
}

/**
 * 复用 Wave 14 `buildLabShareLink` 将文章代码块源码与文章标题上下文编码为 `/lab?share=v1...` 直链：
 * - 非 Python/JS/TS 或空代码返回 `null`；
 * - 超出 `MAX_SHARE_ENCODED_LEN` 上限时标记 `tooLong: true` 并回退 `/lab?preset=playground&lang=...`（点击时自动复制源码再打开）。
 */
export function buildCodeBlockLabBridge(
  rawCode: string,
  rawLang?: string | null,
  articleTitle?: string,
): CodeBlockLabBridge | null {
  const lang = normalizeLabLanguage(rawLang);
  if (!lang) return null;
  const code = (rawCode || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
  if (!code.trim()) return null;

  const cleanTitle = (articleTitle || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const langTitleTag = lang === 'python' ? 'Python' : 'JS';
  const snippetTitle = cleanTitle
    ? `${cleanTitle} (${langTitleTag})`.slice(0, 120)
    : `文章 ${langTitleTag} 代码复现`;
  const fallbackUrl = `/lab?preset=playground&lang=${lang}`;

  if (code.length > MAX_SHARE_ENCODED_LEN) {
    return {
      url: fallbackUrl,
      lang,
      encoded: null,
      tooLong: true,
      title: snippetTitle,
    };
  }

  const share = buildLabShareLink('', {
    lang,
    code,
    title: snippetTitle,
    tags: ['文章复现', lang],
    note: cleanTitle ? `来自文章：${cleanTitle}` : '来自 DevLog 文章代码块',
  });

  if (!share || share.encoded.length > MAX_SHARE_ENCODED_LEN) {
    return {
      url: fallbackUrl,
      lang,
      encoded: null,
      tooLong: true,
      title: snippetTitle,
    };
  }

  return {
    url: share.url,
    lang,
    encoded: share.encoded,
    tooLong: false,
    title: snippetTitle,
  };
}

export function buildCodeDownloadMeta(
  rawLang: string | null | undefined,
  codeText: string,
): CodeBlockDownloadMeta {
  const meta = resolveCodeLanguageMeta(rawLang);
  const hash = hashPreRenderedShortHex(codeText || meta.slug);
  return {
    filename: `devlog-${meta.slug}-${hash}${meta.ext}`,
    ext: meta.ext,
    mime: meta.mime,
    label: meta.label,
  };
}

export function triggerCodeFileDownload(
  codeText: string,
  filename: string,
  mime = 'text/plain;charset=utf-8',
): boolean {
  if (
    !codeText ||
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }
  const blob = new Blob([codeText], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }, 1500);
  return true;
}

const createZoomButton = (kind: 'img' | 'svg', label: string): HTMLButtonElement => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = kind === 'svg' ? 'media-zoom-btn media-zoom-btn--diagram' : 'media-zoom-btn';
  btn.setAttribute('data-media-zoom', kind);
  btn.setAttribute('aria-label', label);
  btn.setAttribute('title', label);
  btn.innerHTML = `${ZOOM_ICON_SVG}<span>${kind === 'svg' ? '放大查看' : '放大'}</span>`;
  return btn;
};

const createLabButton = (bridge: CodeBlockLabBridge): HTMLButtonElement => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'code-lab-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border border-sky-500/35 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 hover:text-white transition-colors whitespace-nowrap cursor-pointer';
  btn.setAttribute('data-code-lab', '1');
  btn.setAttribute('data-lab-lang', bridge.lang);
  btn.setAttribute('data-lab-url', bridge.url);
  btn.setAttribute('data-lab-too-long', String(bridge.tooLong));
  btn.setAttribute('data-testid', 'codeblock-open-lab');
  btn.setAttribute('aria-label', '送入实验室运行代码');
  btn.setAttribute(
    'title',
    bridge.tooLong
      ? '代码超出 URL 长度上限：将自动复制源码并打开 /lab 交互实验室'
      : '携带当前源码在 /lab 交互实验室沙箱中改参运行',
  );
  btn.textContent = '🧪 送入实验室运行';
  return btn;
};

const createDownloadButton = (language: string, codeText: string): HTMLButtonElement => {
  const meta = buildCodeDownloadMeta(language, codeText);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'code-download-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border border-slate-700/80 bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors whitespace-nowrap cursor-pointer';
  btn.setAttribute('data-code-download', '1');
  btn.setAttribute('data-download-lang', language);
  btn.setAttribute('data-download-ext', meta.ext);
  btn.setAttribute('data-testid', 'codeblock-download');
  btn.setAttribute('aria-label', `下载 ${meta.label} 脚本 (${meta.ext})`);
  btn.setAttribute('title', `下载为 ${meta.filename}`);
  btn.textContent = '⬇ 下载';
  return btn;
};

const createMetaBadge = (language: string, lineCount: number): HTMLSpanElement => {
  const badge = document.createElement('span');
  badge.className = 'font-medium uppercase tracking-wider text-[11px] text-slate-300 select-none';
  badge.setAttribute('data-code-meta-badge', '1');
  badge.setAttribute('data-testid', 'codeblock-meta-badge');
  badge.setAttribute('data-code-lang', language);
  badge.setAttribute('data-code-lines', String(lineCount));
  badge.textContent = formatCodeMetaBadge(language, lineCount);
  return badge;
};

const RouterNavigateBridge: React.FC<{ navRef: React.MutableRefObject<((to: string) => void) | null> }> = ({
  navRef,
}) => {
  const navigate = useNavigate();
  navRef.current = navigate;
  return null;
};

/**
 * 方案 A 零解析器阅读组件：
 * - 零依赖 react-markdown / remark-* / rehype-* / mermaid；
 * - 直接挂载发布期预渲染 HTML/SVG；
 * - 事件委托处理代码块复制、送入交互实验室、图片与 Mermaid 矢量图放大灯箱（支持滚轮缩放与拖拽平移）；
 * - 仅当 HTML 中确实存在 `.mermaid-fallback[data-mermaid]` 兜底节点时，
 *   才按需动态 import MermaidChart 渲染该图表。
 */
const PreRenderedArticle: React.FC<PreRenderedArticleProps> = ({ html, className = '', articleTitle }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<((to: string) => void) | null>(null);
  const articleTitleRef = useRef<string | undefined>(articleTitle);
  articleTitleRef.current = articleTitle;
  const inRouter = useInRouterContext();
  const [lightboxItem, setLightboxItem] = useState<MediaLightboxItem | null>(null);

  const openSvgLightbox = useCallback((box: HTMLElement) => {
    const svgEl = findPreRenderedDiagramSvg(box);
    if (!svgEl) return;
    const serialized = serializeSvgForLightbox(svgEl);
    setLightboxItem({ type: 'svg', title: '流程图 / 架构图预览', ...serialized });
  }, []);

  const openSvgLightboxRef = useRef(openSvgLightbox);
  openSvgLightboxRef.current = openSvgLightbox;

  // 增强预渲染 DOM：图片/Mermaid 交互工具条水合、代码块复制条、仅在存在 fallback 节点时动态水合 Mermaid
  useEffect(() => {
    const rootEl = containerRef.current;
    if (!rootEl) return;

    const cleanups: Array<() => void> = [];

    // 1) 为所有正文图片补齐 decoding/loading、点击放大提示与右上角「放大」按钮
    const imgs = rootEl.querySelectorAll<HTMLImageElement>('img');
    imgs.forEach((img, idx) => {
      if (!img.getAttribute('loading')) {
        img.setAttribute('loading', idx === 0 ? 'eager' : 'lazy');
      }
      if (!img.getAttribute('decoding')) {
        img.setAttribute('decoding', 'async');
      }
      if (img.classList.contains('no-lightbox') || img.dataset.zoomEnhanced === '1') return;

      img.classList.add('cursor-zoom-in');
      img.dataset.zoomEnhanced = '1';

      const parent = img.parentElement;
      if (parent && parent.classList.contains('media-zoom-wrap')) {
        if (!parent.querySelector('[data-media-zoom="img"]')) {
          parent.appendChild(createZoomButton('img', '放大查看图片'));
        }
        return;
      }

      const wrap = document.createElement('span');
      wrap.className = 'media-zoom-wrap';
      img.parentNode?.insertBefore(wrap, img);
      wrap.appendChild(img);
      wrap.appendChild(createZoomButton('img', '放大查看图片'));
    });

    // 2) 为所有服务端预渲染的内联 Mermaid SVG 容器水合极客交互工具条（兼容存量无源码与新版带 data-mermaid-source HTML）
    const mermaidContainers = rootEl.querySelectorAll<HTMLElement>('.mermaid-chart-container');
    mermaidContainers.forEach((box) => {
      if (box.classList.contains('mermaid-fallback') || box.closest('.mermaid-fallback')) return;

      const svgEl = findPreRenderedDiagramSvg(box);
      if (!svgEl) return;

      const mermaidSource = extractPreRenderedMermaidSource(box);
      const studioBridge = buildPreRenderedStudioBridge(mermaidSource);

      // 幂等 DOM 水合（防重复挂载）
      if (
        box.getAttribute('data-mermaid-toolbar-hydrated') !== '1' ||
        !box.querySelector('[data-mermaid-toolbar="1"]')
      ) {
        box.setAttribute('data-mermaid-toolbar-hydrated', '1');
        box.dataset.zoomEnhanced = '1';
        box.classList.add(
          'media-zoom-diagram',
          '!flex',
          '!flex-col',
          '!items-stretch',
          '!justify-start',
          '!p-0',
          '!overflow-hidden',
          '!cursor-default',
        );

        // 移除可能残留的旧浮层放大按钮，避免与工具条内的「放大查看」重复
        Array.from(box.querySelectorAll<HTMLElement>('[data-media-zoom="svg"]')).forEach((el) => {
          if (!el.closest('[data-mermaid-toolbar="1"]')) {
            el.remove();
          }
        });

        let canvas = box.querySelector<HTMLElement>('[data-mermaid-canvas="1"]');
        let stage = box.querySelector<HTMLElement>('[data-mermaid-zoom-stage="1"]');
        if (!canvas || !stage) {
          canvas = document.createElement('div');
          canvas.setAttribute('data-mermaid-canvas', '1');
          canvas.setAttribute('data-testid', 'prerender-mermaid-canvas');
          canvas.className = 'w-full overflow-auto px-4 py-5 sm:px-6 sm:py-6 cursor-zoom-in';

          stage = document.createElement('div');
          stage.setAttribute('data-mermaid-zoom-stage', '1');
          stage.setAttribute('data-testid', 'prerender-mermaid-zoom-stage');
          stage.setAttribute('data-zoom', String(DEFAULT_PRERENDER_MERMAID_ZOOM));
          stage.className = 'w-full flex justify-center';
          stage.style.transform = `scale(${DEFAULT_PRERENDER_MERMAID_ZOOM})`;
          stage.style.transformOrigin = 'top center';
          stage.style.transition = 'transform 160ms cubic-bezier(0.22, 1, 0.36, 1)';

          stage.appendChild(svgEl);
          canvas.appendChild(stage);
          box.appendChild(canvas);
        }

        const existingToolbar = box.querySelector<HTMLElement>('[data-mermaid-toolbar="1"]');
        if (!existingToolbar) {
          const toolbar = buildPreRenderedMermaidToolbar(mermaidSource, studioBridge);
          box.insertBefore(toolbar, box.firstChild);
        }
      }

      // 绑定事件监听并在卸载时彻底清理（同时兼容 StrictMode 卸载重挂载）
      const toolbar = box.querySelector<HTMLElement>('[data-mermaid-toolbar="1"]');
      if (!toolbar) return;

      let noticeTimer: number | null = null;
      let copyTimer: number | null = null;

      const showNotice = (message: string, durationMs = 2600) => {
        const noticeEl = toolbar.querySelector<HTMLElement>('[data-mermaid-notice="1"]');
        if (!noticeEl) return;
        noticeEl.textContent = message;
        noticeEl.classList.remove('hidden');
        if (noticeTimer !== null) {
          window.clearTimeout(noticeTimer);
        }
        noticeTimer = window.setTimeout(() => {
          noticeEl.textContent = '';
          noticeEl.classList.add('hidden');
          noticeTimer = null;
        }, durationMs);
      };

      const onToolbarClick = async (event: MouseEvent) => {
        event.stopPropagation();
        const target = event.target as HTMLElement | null;
        const actionBtn = target?.closest<HTMLButtonElement>('[data-mermaid-action]');
        if (!actionBtn) return;

        event.preventDefault();
        const action = actionBtn.getAttribute('data-mermaid-action');

        if (action === 'zoom') {
          const rawLevel = Number.parseFloat(actionBtn.getAttribute('data-zoom-level') || '1');
          const matched = PRERENDER_MERMAID_ZOOM_PRESETS.find(
            (preset) => Math.abs(preset - rawLevel) < 0.001,
          );
          if (matched !== undefined) {
            applyPreRenderedZoomState(box, matched);
          }
          return;
        }

        if (action === 'zoom-reset') {
          applyPreRenderedZoomState(box, DEFAULT_PRERENDER_MERMAID_ZOOM);
          return;
        }

        if (action === 'export-svg') {
          const liveSvg = findPreRenderedDiagramSvg(box);
          if (!liveSvg) {
            showNotice('暂无可导出的 SVG 图表');
            return;
          }
          const isDark =
            typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
          const { svgText, filename } = buildPreRenderedStandaloneSvg(liveSvg, {
            isDark,
            chartSource: mermaidSource,
          });
          if (!svgText) {
            showNotice('暂无可导出的 SVG 图表');
            return;
          }
          const ok = triggerSvgFileDownload(svgText, filename);
          showNotice(ok ? `已导出 ${filename}` : '当前环境不支持自动下载 SVG');
          return;
        }

        if (action === 'studio') {
          if (studioBridge.hasSource && studioBridge.tooLong) {
            const copiedOk = await copyToClipboard(mermaidSource);
            if (typeof window !== 'undefined' && typeof window.open === 'function') {
              window.open(studioBridge.url, '_blank', 'noopener,noreferrer');
            }
            showNotice(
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
          showNotice(
            studioBridge.hasSource ? '已在新标签页打开架构图工坊' : '已在新标签页打开图表工坊',
          );
          return;
        }

        if (action === 'copy-source') {
          if (!mermaidSource) return;
          const ok = await copyToClipboard(mermaidSource);
          if (ok) {
            actionBtn.textContent = '✓ 已复制';
            actionBtn.setAttribute('data-copied', 'true');
            actionBtn.classList.add(
              'border-emerald-300',
              'dark:border-emerald-500/50',
              'bg-emerald-50',
              'dark:bg-emerald-500/15',
              'text-emerald-700',
              'dark:text-emerald-300',
              'shadow-[0_0_0_3px_rgba(16,185,129,0.16)]',
            );
            triggerCopyButtonSpring(actionBtn);
            showNotice('已复制 Mermaid 源码');
            if (copyTimer !== null) {
              window.clearTimeout(copyTimer);
            }
            copyTimer = window.setTimeout(() => {
              actionBtn.textContent = '📋 复制源码';
              actionBtn.removeAttribute('data-copied');
              actionBtn.classList.remove(
                'border-emerald-300',
                'dark:border-emerald-500/50',
                'bg-emerald-50',
                'dark:bg-emerald-500/15',
                'text-emerald-700',
                'dark:text-emerald-300',
                'shadow-[0_0_0_3px_rgba(16,185,129,0.16)]',
              );
              copyTimer = null;
            }, 1800);
          } else {
            showNotice('复制失败，请检查剪贴板权限');
          }
          return;
        }

        if (action === 'fullscreen') {
          openSvgLightboxRef.current(box);
        }
      };

      toolbar.addEventListener('click', onToolbarClick);
      cleanups.push(() => {
        toolbar.removeEventListener('click', onToolbarClick);
        if (noticeTimer !== null) {
          window.clearTimeout(noticeTimer);
        }
        if (copyTimer !== null) {
          window.clearTimeout(copyTimer);
        }
      });
    });

    // 3) 为代码块注入语言+行数徽章、「🧪 送入实验室运行」（python/js/ts）与「⬇ 下载」（严格跳过 .mermaid-chart-container，幂等防重复注入）
    const contextTitle = resolveArticleContextTitle(rootEl, articleTitleRef.current);
    const preBlocks = rootEl.querySelectorAll<HTMLPreElement>('pre');
    preBlocks.forEach((pre) => {
      if (
        pre.dataset.codeEnhanced === '1' ||
        pre.closest('.mermaid-chart-container') ||
        pre.closest('.mermaid-fallback') ||
        pre.classList.contains('mermaid-source')
      ) {
        return;
      }
      const codeEl = pre.querySelector('code');
      if (!codeEl || codeEl.classList.contains('mermaid-source')) return;

      const language = detectCodeBlockLanguage(codeEl, pre);
      if (language === 'mermaid') return;

      const codeText = (codeEl.textContent || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
      const hasNonEmptyCode = codeText.trim().length > 0;
      const lineCount = countCodeLines(codeText);
      const labBridge = hasNonEmptyCode
        ? buildCodeBlockLabBridge(codeText, language, contextTitle)
        : null;

      // 如果服务端已经输出了带复制按钮的外壳，在顶栏优雅补齐语言+行数徽章、实验室演练与脚本下载按钮
      const existingWrapper = pre.closest<HTMLElement>('.code-block-wrapper, .prerender-code-block');
      const existingCopyBtn = existingWrapper?.querySelector<HTMLElement>('[data-code-copy], [data-copy-code], .code-copy-btn');
      if (existingWrapper && existingCopyBtn) {
        const headerBar =
          existingCopyBtn.closest<HTMLElement>('[data-code-toolbar="1"]') ||
          existingCopyBtn.parentElement?.closest<HTMLElement>('.code-block-wrapper > div, .prerender-code-block > div') ||
          existingCopyBtn.parentElement;

        if (headerBar && headerBar !== existingWrapper) {
          headerBar.setAttribute('data-code-toolbar', '1');
          headerBar.setAttribute('data-quote-ignore', 'true');
          headerBar.classList.add('no-print', 'print:hidden', 'flex', 'flex-wrap', 'items-center', 'justify-between', 'gap-2');

          let metaBadge = headerBar.querySelector<HTMLElement>('[data-code-meta-badge="1"]');
          if (!metaBadge) {
            const directSpan = Array.from(headerBar.children).find(
              (child): child is HTMLSpanElement => child.tagName === 'SPAN',
            );
            if (directSpan) {
              directSpan.setAttribute('data-code-meta-badge', '1');
              directSpan.setAttribute('data-testid', 'codeblock-meta-badge');
              directSpan.setAttribute('data-code-lang', language);
              directSpan.setAttribute('data-code-lines', String(lineCount));
              directSpan.textContent = formatCodeMetaBadge(language, lineCount);
              metaBadge = directSpan;
            } else {
              metaBadge = createMetaBadge(language, lineCount);
              headerBar.insertBefore(metaBadge, headerBar.firstChild);
            }
          }
        }

        let actions = existingWrapper.querySelector<HTMLElement>('[data-code-actions="1"]');
        if (!actions) {
          actions = document.createElement('div');
          actions.className = 'flex flex-wrap items-center gap-1.5';
          actions.setAttribute('data-code-actions', '1');
          existingCopyBtn.parentNode?.insertBefore(actions, existingCopyBtn);
          actions.appendChild(existingCopyBtn);
        }

        if (labBridge && !existingWrapper.querySelector('[data-code-lab]')) {
          actions.insertBefore(createLabButton(labBridge), existingCopyBtn);
        }
        if (hasNonEmptyCode && !existingWrapper.querySelector('[data-code-download]')) {
          actions.insertBefore(createDownloadButton(language, codeText), existingCopyBtn);
        }

        pre.dataset.codeEnhanced = '1';
        enhanceCodeBlockFolding(existingWrapper, pre, codeEl);
        return;
      }

      const wrapper = document.createElement('div');
      wrapper.className = 'code-block-wrapper prerender-code-block my-6 rounded-xl overflow-hidden shadow-lg border border-slate-200 dark:border-slate-700';

      const header = document.createElement('div');
      header.setAttribute('data-code-toolbar', '1');
      header.setAttribute('data-quote-ignore', 'true');
      header.className =
        'no-print print:hidden bg-slate-800 dark:bg-slate-900 text-slate-300 px-4 py-2.5 text-xs font-mono flex flex-wrap items-center justify-between gap-2 select-none';

      const left = document.createElement('div');
      left.className = 'flex items-center gap-2 min-w-0';
      left.append(createMetaBadge(language, lineCount));

      const actions = document.createElement('div');
      actions.className = 'flex flex-wrap items-center gap-1.5';
      actions.setAttribute('data-code-actions', '1');
      if (labBridge) {
        actions.append(createLabButton(labBridge));
      }
      if (hasNonEmptyCode) {
        actions.append(createDownloadButton(language, codeText));
      }

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy-btn px-3 py-1 rounded text-xs font-semibold transition-all bg-slate-700 dark:bg-slate-800 text-slate-300 hover:bg-slate-600 dark:hover:bg-slate-700 cursor-pointer';
      copyBtn.setAttribute('data-code-copy', '1');
      copyBtn.textContent = '📋 复制';
      actions.append(copyBtn);

      header.append(left, actions);

      pre.dataset.codeEnhanced = '1';
      pre.parentNode?.insertBefore(wrapper, pre);
      wrapper.append(header, pre);
      enhanceCodeBlockFolding(wrapper, pre, codeEl);
    });

    // 3.5) 零侵入增强全站实验对比表格（智能数值/百分比/单位列排序 + 一键复制 CSV）
    enhanceTablesInContainer(rootEl);

    // 4) 仅当存在 .mermaid-fallback[data-mermaid] 时才按需动态加载 MermaidChart
    const fallbackNodes = Array.from(
      rootEl.querySelectorAll<HTMLElement>('.mermaid-fallback[data-mermaid]'),
    );

    let cancelled = false;
    const mountedRoots: Array<{ unmount: () => void }> = [];

    if (fallbackNodes.length > 0) {
      (async () => {
        try {
          const [{ createRoot }, { default: MermaidChart }] = await Promise.all([
            import('react-dom/client'),
            import('./MermaidChart'),
          ]);
          if (cancelled) return;

          for (const node of fallbackNodes) {
            const chartCode = node.getAttribute('data-mermaid') || '';
            if (!chartCode.trim()) continue;
            node.innerHTML = '';
            const root = createRoot(node);
            root.render(React.createElement(MermaidChart, { chart: chartCode }));
            mountedRoots.push(root);
          }
        } catch (err) {
          console.error('动态加载 Mermaid 兜底渲染器失败:', err);
        }
      })();
    }

    return () => {
      cancelled = true;
      cleanups.forEach((cleanup) => {
        try {
          cleanup();
        } catch {
          // ignore cleanup race
        }
      });
      mountedRoots.forEach((root) => {
        try {
          root.unmount();
        } catch {
          // ignore unmount race
        }
      });
    };
  }, [html]);

  const renderedHtml = useMemo(() => ({ __html: html }), [html]);

  // 零侵入 KaTeX 公式显微镜（容器级单点事件委托，0 初始 DOM 节点膨胀）
  useEffect(() => {
    const rootEl = containerRef.current;
    if (!rootEl) return;
    return mountFormulaInspector(rootEl, {
      onNavigate: (url) => {
        if (navRef.current) {
          navRef.current(url);
        } else {
          window.location.assign(url);
        }
      },
    });
  }, []);

  // 事件委托：代码块复制 + 图片/Mermaid 图表放大灯箱
  const handleContainerClick = useCallback(async (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    // 预渲染 Mermaid 交互工具条由自身监听器独立响应并阻断冒泡，此处做纵深防误触兜底
    if (target.closest('[data-mermaid-toolbar="1"]') && !target.closest('[data-media-zoom="svg"]')) {
      return;
    }

    const labBtn = target.closest<HTMLButtonElement>('[data-code-lab]');
    if (labBtn) {
      event.preventDefault();
      event.stopPropagation();
      const block = labBtn.closest('.code-block-wrapper, .prerender-code-block') || labBtn.parentElement?.parentElement?.parentElement;
      const codeEl = block?.querySelector('pre code') || block?.querySelector('code');
      const codeText = (codeEl?.textContent || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
      if (!codeText.trim()) return;
      const lang = labBtn.getAttribute('data-lab-lang') || 'javascript';
      const ctxTitle = resolveArticleContextTitle(containerRef.current, articleTitleRef.current);
      const bridge = buildCodeBlockLabBridge(codeText, lang, ctxTitle);
      if (!bridge) return;

      labBtn.setAttribute('data-lab-url', bridge.url);
      labBtn.setAttribute('data-lab-too-long', String(bridge.tooLong));

      if (bridge.tooLong) {
        await copyToClipboard(codeText);
        const origLabel = labBtn.dataset.originalLabel || labBtn.textContent || '🧪 送入实验室运行';
        labBtn.dataset.originalLabel = origLabel;
        labBtn.textContent = '✓ 已复制源码，打开 /lab';
        window.setTimeout(() => {
          labBtn.textContent = origLabel;
        }, 2200);
      }

      if (typeof window !== 'undefined' && typeof window.open === 'function') {
        window.open(bridge.url, '_blank', 'noopener,noreferrer');
      } else if (navRef.current) {
        navRef.current(bridge.url);
      } else if (typeof window !== 'undefined') {
        window.location.assign(bridge.url);
      }
      return;
    }

    const downloadBtn = target.closest<HTMLButtonElement>('[data-code-download]');
    if (downloadBtn) {
      event.preventDefault();
      event.stopPropagation();
      const block = downloadBtn.closest('.code-block-wrapper, .prerender-code-block') || downloadBtn.parentElement?.parentElement?.parentElement;
      const codeEl = block?.querySelector('pre code') || block?.querySelector('code');
      const codeText = (codeEl?.textContent || '').replace(/\r\n/g, '\n').replace(/\n$/, '');
      if (!codeText.trim()) return;
      const lang = downloadBtn.getAttribute('data-download-lang') || detectCodeBlockLanguage(codeEl);
      const meta = buildCodeDownloadMeta(lang, codeText);
      const ok = triggerCodeFileDownload(codeText, meta.filename, meta.mime);
      if (ok) {
        const originalText = downloadBtn.dataset.originalLabel || downloadBtn.textContent || '⬇ 下载';
        downloadBtn.dataset.originalLabel = originalText;
        downloadBtn.textContent = '✓ 已下载';
        downloadBtn.classList.add('!bg-emerald-600', '!text-white');
        window.setTimeout(() => {
          downloadBtn.textContent = originalText;
          downloadBtn.classList.remove('!bg-emerald-600', '!text-white');
        }, 1600);
      }
      return;
    }

    const copyBtn = target.closest<HTMLButtonElement>('[data-code-copy], [data-copy-code], .code-copy-btn');
    if (copyBtn) {
      event.preventDefault();
      event.stopPropagation();
      let codeText = copyBtn.getAttribute('data-copy-code') || '';
      if (!codeText) {
        const block = copyBtn.closest('.code-block-wrapper, .prerender-code-block') || copyBtn.parentElement?.parentElement;
        const codeEl = block?.querySelector('pre code') || block?.querySelector('code');
        codeText = (codeEl?.textContent || '').replace(/\n$/, '');
      }
      if (!codeText) return;

      const ok = await copyToClipboard(codeText);
      if (ok) {
        const originalText = copyBtn.dataset.originalLabel || copyBtn.textContent || '📋 复制';
        copyBtn.dataset.originalLabel = originalText;
        copyBtn.textContent = '✓ 已复制';
        copyBtn.setAttribute('data-copied', 'true');
        copyBtn.classList.add('!bg-emerald-600', '!text-white', 'shadow-[0_0_0_3px_rgba(16,185,129,0.2)]');
        triggerCopyButtonSpring(copyBtn);
        window.setTimeout(() => {
          copyBtn.textContent = originalText;
          copyBtn.removeAttribute('data-copied');
          copyBtn.classList.remove('!bg-emerald-600', '!text-white', 'shadow-[0_0_0_3px_rgba(16,185,129,0.2)]');
        }, 1600);
      }
      return;
    }

    if (target.closest('[data-code-toolbar="1"]')) {
      event.stopPropagation();
      return;
    }

    // 显式点击「放大 / 放大查看」按钮
    const zoomBtn = target.closest<HTMLButtonElement>('[data-media-zoom]');
    if (zoomBtn) {
      event.preventDefault();
      event.stopPropagation();
      const kind = zoomBtn.getAttribute('data-media-zoom');
      if (kind === 'img') {
        const wrap = zoomBtn.closest('.media-zoom-wrap');
        const imgEl = wrap?.querySelector<HTMLImageElement>('img');
        const imgSrc = imgEl?.currentSrc || imgEl?.src || imgEl?.getAttribute('src') || '';
        if (imgEl && imgSrc) {
          setLightboxItem({ type: 'image', src: imgSrc, alt: imgEl.alt || '' });
        }
        return;
      }
      if (kind === 'svg') {
        const box = zoomBtn.closest<HTMLElement>('.mermaid-chart-container');
        if (box) {
          openSvgLightbox(box);
        }
        return;
      }
    }

    // 直接点击图片也可打开灯箱
    const imgEl = target.closest<HTMLImageElement>('img');
    const directImgSrc = imgEl?.currentSrc || imgEl?.src || imgEl?.getAttribute('src') || '';
    if (imgEl && directImgSrc && !imgEl.classList.contains('no-lightbox')) {
      setLightboxItem({ type: 'image', src: directImgSrc, alt: imgEl.alt || '' });
      return;
    }

    // 直接点击预渲染 Mermaid 容器内的图表也可打开灯箱（fallback 内的由 MermaidChart 自行处理）
    const mermaidBox = target.closest<HTMLElement>('.mermaid-chart-container');
    if (mermaidBox && !mermaidBox.closest('.mermaid-fallback')) {
      openSvgLightbox(mermaidBox);
    }
  }, [openSvgLightbox]);

  return (
    <>
      {inRouter && <RouterNavigateBridge navRef={navRef} />}
      <div
        ref={containerRef}
        onClick={handleContainerClick}
        className={`prerendered-article prose prose-slate dark:prose-invert max-w-none ${className}`.trim()}
        dangerouslySetInnerHTML={renderedHtml}
      />

      <MediaLightbox item={lightboxItem} onClose={() => setLightboxItem(null)} />
    </>
  );
};

export default PreRenderedArticle;
