import React, { useEffect, useRef, useState } from 'react';
import { copyToClipboard } from '../utils/helpers';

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

/**
 * 方案 A 零解析器阅读组件：
 * - 零依赖 react-markdown / remark-* / rehype-* / mermaid；
 * - 直接挂载发布期预渲染 HTML/SVG；
 * - 事件委托处理代码块复制与图片灯箱缩放；
 * - 仅当 HTML 中确实存在 `.mermaid-fallback[data-mermaid]` 兜底节点时，
 *   才按需动态 import MermaidChart 渲染该图表。
 */
const PreRenderedArticle: React.FC<PreRenderedArticleProps> = ({ html, className = '' }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [lightboxSrc, setLightboxSrc] = useState<{ src: string; alt: string } | null>(null);

  // 增强预渲染 DOM：代码块复制条、图片懒加载属性、仅在存在 fallback 节点时动态水合 Mermaid
  useEffect(() => {
    const rootEl = containerRef.current;
    if (!rootEl) return;

    // 1) 为所有图片补齐 decoding/loading 与点击放大提示
    const imgs = rootEl.querySelectorAll<HTMLImageElement>('img');
    imgs.forEach((img, idx) => {
      if (!img.getAttribute('loading')) {
        img.setAttribute('loading', idx === 0 ? 'eager' : 'lazy');
      }
      if (!img.getAttribute('decoding')) {
        img.setAttribute('decoding', 'async');
      }
      img.classList.add('cursor-zoom-in');
    });

    // 2) 为未自带复制按钮的 <pre><code> 注入轻量顶部栏（复制动作走下方事件委托）
    const preBlocks = rootEl.querySelectorAll<HTMLPreElement>('pre');
    preBlocks.forEach((pre) => {
      if (pre.dataset.codeEnhanced === '1') return;
      const codeEl = pre.querySelector('code');
      if (!codeEl) return;

      // 如果服务端已经输出了带复制按钮的外壳，只需标记跳过
      const existingWrapper = pre.closest('.code-block-wrapper, .prerender-code-block');
      if (existingWrapper?.querySelector('[data-code-copy], [data-copy-code], .code-copy-btn')) {
        pre.dataset.codeEnhanced = '1';
        return;
      }

      const langMatch = /language-([\w-]+)/.exec(codeEl.className || '');
      const language = (langMatch ? langMatch[1] : 'code').toLowerCase();
      const badge = LANGUAGE_BADGES[language] || '💻';

      const wrapper = document.createElement('div');
      wrapper.className = 'code-block-wrapper prerender-code-block my-6 rounded-xl overflow-hidden shadow-lg border border-slate-200 dark:border-slate-700';

      const header = document.createElement('div');
      header.className = 'bg-slate-800 dark:bg-slate-900 text-slate-300 px-4 py-2.5 text-xs font-mono flex items-center justify-between';

      const left = document.createElement('div');
      left.className = 'flex items-center gap-2.5';
      const langSpan = document.createElement('span');
      langSpan.className = 'font-bold uppercase text-slate-400';
      langSpan.textContent = language;
      const badgeSpan = document.createElement('span');
      badgeSpan.className = 'text-[10px] px-2 py-0.5 bg-slate-700 dark:bg-slate-800 rounded text-slate-300';
      badgeSpan.textContent = badge;
      left.append(langSpan, badgeSpan);

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'code-copy-btn px-3 py-1 rounded text-xs font-semibold transition-all bg-slate-700 dark:bg-slate-800 text-slate-300 hover:bg-slate-600 dark:hover:bg-slate-700';
      copyBtn.setAttribute('data-code-copy', '1');
      copyBtn.textContent = '📋 复制';

      header.append(left, copyBtn);

      pre.dataset.codeEnhanced = '1';
      pre.parentNode?.insertBefore(wrapper, pre);
      wrapper.append(header, pre);
    });

    // 3) 仅当存在 .mermaid-fallback[data-mermaid] 时才按需动态加载 MermaidChart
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

  // ESC 关闭灯箱
  useEffect(() => {
    if (!lightboxSrc) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setLightboxSrc(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxSrc]);

  // 事件委托：代码块复制 + 图片点击灯箱
  const handleContainerClick = async (event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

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

    const imgEl = target.closest<HTMLImageElement>('img');
    if (imgEl && imgEl.src && !imgEl.classList.contains('no-lightbox')) {
      setLightboxSrc({ src: imgEl.currentSrc || imgEl.src, alt: imgEl.alt || '' });
    }
  };

  return (
    <>
      <div
        ref={containerRef}
        onClick={handleContainerClick}
        className={`prerendered-article prose prose-slate dark:prose-invert max-w-none ${className}`.trim()}
        dangerouslySetInnerHTML={{ __html: html }}
      />

      {lightboxSrc && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightboxSrc.alt || '图片预览'}
          onClick={() => setLightboxSrc(null)}
          className="fixed inset-0 z-[100] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4 sm:p-8 cursor-zoom-out"
        >
          <div className="relative max-w-6xl max-h-[90vh] flex flex-col items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxSrc(null)}
              aria-label="关闭预览"
              className="self-end px-3 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-semibold transition-colors"
            >
              关闭 (ESC)
            </button>
            <img
              src={lightboxSrc.src}
              alt={lightboxSrc.alt}
              className="max-w-full max-h-[80vh] object-contain rounded-xl shadow-2xl bg-white dark:bg-slate-900"
            />
            {lightboxSrc.alt && (
              <p className="text-xs sm:text-sm text-slate-200 text-center max-w-2xl">{lightboxSrc.alt}</p>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default PreRenderedArticle;
