import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import 'katex/dist/katex.min.css';
import { copyToClipboard } from '../utils/helpers';
import { buildCodeLabUrl, normalizeLabLanguage } from '../utils/codeSandboxWorker';
import { enhanceCodeBlockFolding, enhanceTablesInContainer } from '../utils/tableEnhancer';
import { mountFormulaInspector } from '../utils/formulaEnhancer';
import MediaLightbox, { MediaLightboxItem, serializeSvgForLightbox } from './MediaLightbox';

export interface PreRenderedArticleProps {
  /** 发布期经服务端预渲染并严格消毒的静态 HTML（含 KaTeX / 代码高亮 / 内联 Mermaid SVG） */
  html: string;
  className?: string;
}

const LANGUAGE_BADGES: Record<string, string> = {
  python: '🐍',
  py: '🐍',
  javascript: '📜',
  js: '📜',
  typescript: '📘',
  ts: '📘',
  bash: '🖥️',
  sh: '🖥️',
  shell: '🖥️',
};

const ZOOM_ICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>';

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

const createLabButton = (labLang: string): HTMLButtonElement => {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className =
    'code-lab-btn px-2.5 py-1 rounded-md text-[11px] font-medium border border-sky-500/35 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 hover:text-white transition-colors';
  btn.setAttribute('data-code-lab', '1');
  btn.setAttribute('data-lab-lang', labLang);
  btn.setAttribute('aria-label', '送入交互实验室运行代码');
  btn.setAttribute('title', '在交互实验室沙箱中编辑并运行这段代码');
  btn.textContent = '🧪 实验';
  return btn;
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
const PreRenderedArticle: React.FC<PreRenderedArticleProps> = ({ html, className = '' }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<((to: string) => void) | null>(null);
  const inRouter = useInRouterContext();
  const [lightboxItem, setLightboxItem] = useState<MediaLightboxItem | null>(null);

  // 增强预渲染 DOM：图片/Mermaid 放大按钮、代码块复制条、仅在存在 fallback 节点时动态水合 Mermaid
  useEffect(() => {
    const rootEl = containerRef.current;
    if (!rootEl) return;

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

    // 2) 为预渲染的内联 Mermaid SVG 容器注入右上角「放大查看」按钮（点击图表本身或按钮均可缩放查看）
    const mermaidContainers = rootEl.querySelectorAll<HTMLElement>('.mermaid-chart-container');
    mermaidContainers.forEach((box) => {
      if (box.dataset.zoomEnhanced === '1') return;
      if (!box.querySelector('svg')) return;
      box.dataset.zoomEnhanced = '1';
      box.classList.add('media-zoom-diagram');
      if (!box.querySelector('[data-media-zoom="svg"]')) {
        box.appendChild(createZoomButton('svg', '放大查看图表'));
      }
    });

    // 3) 为代码块注入「🧪 实验」按钮（python/js/ts）及缺失的轻量顶部栏（复制与跳转走下方事件委托）
    const preBlocks = rootEl.querySelectorAll<HTMLPreElement>('pre');
    preBlocks.forEach((pre) => {
      if (pre.dataset.codeEnhanced === '1') return;
      const codeEl = pre.querySelector('code');
      if (!codeEl) return;

      const langMatch = /language-([\w-]+)/.exec(codeEl.className || '');
      const language = (langMatch ? langMatch[1] : 'code').toLowerCase();
      const runnableLang = language !== 'mermaid' ? normalizeLabLanguage(language) : null;

      // 如果服务端已经输出了带复制按钮的外壳，在复制按钮旁优雅插入「🧪 实验」按钮
      const existingWrapper = pre.closest<HTMLElement>('.code-block-wrapper, .prerender-code-block');
      const existingCopyBtn = existingWrapper?.querySelector<HTMLElement>('[data-code-copy], [data-copy-code], .code-copy-btn');
      if (existingWrapper && existingCopyBtn) {
        if (runnableLang && !existingWrapper.querySelector('[data-code-lab]')) {
          const actions = document.createElement('div');
          actions.className = 'flex items-center gap-1.5';
          const labBtn = createLabButton(runnableLang);
          existingCopyBtn.parentNode?.insertBefore(actions, existingCopyBtn);
          actions.append(labBtn, existingCopyBtn);
        }
        pre.dataset.codeEnhanced = '1';
        enhanceCodeBlockFolding(existingWrapper, pre, codeEl);
        return;
      }

      const badge = LANGUAGE_BADGES[language] || '💻';

      const wrapper = document.createElement('div');
      wrapper.className = 'code-block-wrapper prerender-code-block my-6 rounded-xl overflow-hidden shadow-lg border border-slate-200 dark:border-slate-700';

      const header = document.createElement('div');
      header.className = 'bg-slate-800 dark:bg-slate-900 text-slate-300 px-4 py-2.5 text-xs font-mono flex items-center justify-between gap-2';

      const left = document.createElement('div');
      left.className = 'flex items-center gap-2.5';
      const langSpan = document.createElement('span');
      langSpan.className = 'font-bold uppercase text-slate-400';
      langSpan.textContent = language;
      const badgeSpan = document.createElement('span');
      badgeSpan.className = 'text-[10px] px-2 py-0.5 bg-slate-700 dark:bg-slate-800 rounded text-slate-300';
      badgeSpan.textContent = badge;
      left.append(langSpan, badgeSpan);

      const actions = document.createElement('div');
      actions.className = 'flex items-center gap-1.5';
      if (runnableLang) {
        actions.append(createLabButton(runnableLang));
      }

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy-btn px-3 py-1 rounded text-xs font-semibold transition-all bg-slate-700 dark:bg-slate-800 text-slate-300 hover:bg-slate-600 dark:hover:bg-slate-700';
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
    if (fallbackNodes.length === 0) return;

    let cancelled = false;
    const mountedRoots: Array<{ unmount: () => void }> = [];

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

    return () => {
      cancelled = true;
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

    const labBtn = target.closest<HTMLButtonElement>('[data-code-lab]');
    if (labBtn) {
      event.preventDefault();
      event.stopPropagation();
      const block = labBtn.closest('.code-block-wrapper, .prerender-code-block') || labBtn.parentElement?.parentElement?.parentElement;
      const codeEl = block?.querySelector('pre code') || block?.querySelector('code');
      const codeText = (codeEl?.textContent || '').replace(/\n$/, '');
      if (!codeText) return;
      const lang = labBtn.getAttribute('data-lab-lang') || 'javascript';
      const labUrl = buildCodeLabUrl(codeText, lang);
      if (navRef.current) {
        navRef.current(labUrl);
      } else {
        window.location.assign(labUrl);
      }
      return;
    }

    const copyBtn = target.closest<HTMLButtonElement>('[data-code-copy], [data-copy-code], .code-copy-btn');
    if (copyBtn) {
      event.preventDefault();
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
        copyBtn.classList.add('!bg-emerald-600', '!text-white');
        window.setTimeout(() => {
          copyBtn.textContent = originalText;
          copyBtn.classList.remove('!bg-emerald-600', '!text-white');
        }, 1600);
      }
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
        const svgEl = box?.querySelector<SVGSVGElement>('svg');
        if (svgEl) {
          const serialized = serializeSvgForLightbox(svgEl);
          setLightboxItem({ type: 'svg', title: '流程图 / 架构图预览', ...serialized });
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
      const svgEl = mermaidBox.querySelector<SVGSVGElement>('svg');
      if (svgEl) {
        const serialized = serializeSvgForLightbox(svgEl);
        setLightboxItem({ type: 'svg', title: '流程图 / 架构图预览', ...serialized });
      }
    }
  }, []);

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
