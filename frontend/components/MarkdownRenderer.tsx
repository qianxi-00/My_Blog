import React, { ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import XmindViewer from './XmindViewer';
import { Icons } from './Icons';
import MediaLightbox from './MediaLightbox';
import { lazyWithRetry } from '../utils/lazyWithRetry';
import { copyToClipboard } from '../utils/helpers';
import { countCodeLines } from '../utils/tableEnhancer';
import {
  buildCodeBlockLabBridge,
  buildCodeDownloadMeta,
  formatCodeMetaBadge,
  resolveArticleContextTitle,
  resolveCodeLanguageMeta,
  triggerCodeFileDownload,
} from './PreRenderedArticle';
import {
  buildHeadingIdFromText,
  createHeadingIdGenerator,
  extractHeadingsFromMarkdown,
  MarkdownHeadingItem,
} from '../utils/headings';

// MermaidChart 会动态 import mermaid，自身按需加载，避免把图表引擎拖进首屏包。
// 走 lazyWithRetry：图表 chunk 拉取失败（链路抖动）时重试一次再放弃，
// 否则一个 mermaid chunk 失败就会把整篇文章页打成「页面出错了」。
const MermaidChart = lazyWithRetry(() => import('./MermaidChart'));

/** 可放大查看的正文图片（右上角常驻轻量「放大」按钮 + 点击打开缩放/拖拽灯箱） */
const ZoomableMarkdownImage: React.FC<{ src?: string; alt?: string; imgProps: Record<string, any> }> = ({
  src,
  alt,
  imgProps,
}) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <figure className="my-8">
        <div className="media-zoom-wrap block rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800 group">
          <img
            src={src}
            alt={alt}
            loading={imgProps.loading || 'lazy'}
            onClick={() => src && setOpen(true)}
            className="w-full h-auto bg-slate-100 dark:bg-slate-800 cursor-zoom-in"
            {...imgProps}
          />
          {src && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(true);
              }}
              aria-label="放大查看图片"
              title="放大查看图片"
              data-media-zoom="img"
              className="media-zoom-btn"
            >
              <Icons.ZoomIn className="w-3.5 h-3.5" />
              <span>放大</span>
            </button>
          )}
        </div>
        {alt && <figcaption className="text-center text-sm text-slate-500 mt-2">{alt}</figcaption>}
      </figure>
      {open && src && (
        <MediaLightbox item={{ type: 'image', src, alt: alt || '' }} onClose={() => setOpen(false)} />
      )}
    </>
  );
};

/** 十三期：代码块复制按钮（带"已复制"反馈，Linear 风格纯 Lucide 图标） */
const CodeCopyButton = ({ text }: { text: string }) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  return (
    <button
      type="button"
      data-code-copy="1"
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!text) return;
        const ok = await copyToClipboard(text);
        if (ok) {
          setCopied(true);
          if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
          }
          timerRef.current = window.setTimeout(() => {
            setCopied(false);
            timerRef.current = null;
          }, 1600);
        }
      }}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition-colors border cursor-pointer ${
        copied
          ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
          : 'bg-slate-800 text-slate-300 border-slate-700/80 hover:bg-slate-700 hover:text-white'
      }`}
    >
      {copied ? (
        <>
          <Icons.Check className="w-3.5 h-3.5" />
          <span>已复制</span>
        </>
      ) : (
        <>
          <Icons.Copy className="w-3.5 h-3.5" />
          <span>复制</span>
        </>
      )}
    </button>
  );
};

/** Wave 21：客户端 Markdown 实时渲染代码块（语言+行数徽章、/lab?share 带源码直达与按语言脚本直下） */
export const MarkdownCodeBlock: React.FC<{
  language: string;
  codeText: string;
  articleTitle?: string;
  children?: ReactNode;
}> = ({ language, codeText, articleTitle, children }) => {
  const [downloaded, setDownloaded] = useState(false);
  const [labFeedback, setLabFeedback] = useState<string | null>(null);
  const downloadTimerRef = useRef<number | null>(null);
  const labTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (downloadTimerRef.current !== null) {
        window.clearTimeout(downloadTimerRef.current);
      }
      if (labTimerRef.current !== null) {
        window.clearTimeout(labTimerRef.current);
      }
    };
  }, []);

  const lineCount = countCodeLines(codeText);
  const hasNonEmptyCode = codeText.trim().length > 0;
  const langMeta = resolveCodeLanguageMeta(language);
  const metaBadgeText = formatCodeMetaBadge(language, lineCount);
  const ctxTitle = resolveArticleContextTitle(null, articleTitle);
  const labBridge = hasNonEmptyCode ? buildCodeBlockLabBridge(codeText, language, ctxTitle) : null;
  const downloadMeta = buildCodeDownloadMeta(language, codeText);

  const handleOpenLab = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!labBridge) return;

    if (labBridge.tooLong) {
      await copyToClipboard(codeText);
      setLabFeedback('✓ 已复制源码，打开 /lab');
      if (labTimerRef.current !== null) {
        window.clearTimeout(labTimerRef.current);
      }
      labTimerRef.current = window.setTimeout(() => {
        setLabFeedback(null);
        labTimerRef.current = null;
      }, 2200);
    }

    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(labBridge.url, '_blank', 'noopener,noreferrer');
    } else if (typeof window !== 'undefined') {
      window.location.assign(labBridge.url);
    }
  };

  const handleDownload = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!hasNonEmptyCode) return;
    const ok = triggerCodeFileDownload(codeText, downloadMeta.filename, downloadMeta.mime);
    if (ok) {
      setDownloaded(true);
      if (downloadTimerRef.current !== null) {
        window.clearTimeout(downloadTimerRef.current);
      }
      downloadTimerRef.current = window.setTimeout(() => {
        setDownloaded(false);
        downloadTimerRef.current = null;
      }, 1600);
    }
  };

  return (
    <div className="my-6 rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800 bg-slate-900 dark:bg-[#0a0e1a] code-block-wrapper">
      <div
        data-code-toolbar="1"
        data-quote-ignore="true"
        onClick={(e) => e.stopPropagation()}
        className="no-print print:hidden bg-slate-900/95 dark:bg-slate-950 border-b border-slate-800 text-slate-400 px-4 py-2.5 text-xs font-mono flex flex-wrap items-center justify-between gap-2 select-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            data-code-meta-badge="1"
            data-testid="codeblock-meta-badge"
            data-code-lang={language}
            data-code-lines={String(lineCount)}
            className="font-medium uppercase tracking-wider text-[11px] text-slate-300"
          >
            {metaBadgeText}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" data-code-actions="1">
          {labBridge && (
            <button
              type="button"
              data-code-lab="1"
              data-lab-lang={labBridge.lang}
              data-lab-url={labBridge.url}
              data-lab-too-long={String(labBridge.tooLong)}
              data-testid="codeblock-open-lab"
              aria-label="送入实验室运行代码"
              title={
                labBridge.tooLong
                  ? '代码超出 URL 长度上限：将自动复制源码并打开 /lab 交互实验室'
                  : '携带当前源码在 /lab 交互实验室沙箱中改参运行'
              }
              onClick={handleOpenLab}
              className="code-lab-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium border border-sky-500/35 bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              {labFeedback ?? '🧪 送入实验室运行'}
            </button>
          )}
          {hasNonEmptyCode && (
            <button
              type="button"
              data-code-download="1"
              data-download-lang={language}
              data-download-ext={downloadMeta.ext}
              data-testid="codeblock-download"
              aria-label={`下载 ${langMeta.label} 脚本 (${downloadMeta.ext})`}
              title={`下载为 ${downloadMeta.filename}`}
              onClick={handleDownload}
              className={`code-download-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors border whitespace-nowrap cursor-pointer ${
                downloaded
                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  : 'bg-slate-800 text-slate-300 border-slate-700/80 hover:bg-slate-700 hover:text-white'
              }`}
            >
              {downloaded ? '✓ 已下载' : '⬇ 下载'}
            </button>
          )}
          <CodeCopyButton text={codeText} />
        </div>
      </div>
      {/* 摘掉原 hover:bg-slate-950：选代码时整块变暗是反直觉的 */}
      <pre className="bg-slate-900 dark:bg-[#0a0e1a] text-slate-100 p-4 overflow-x-auto">
        <code className={`language-${language} text-sm leading-relaxed whitespace-pre`}>
          {children}
        </code>
      </pre>
    </div>
  );
};

interface CustomComponentProps {
  children?: ReactNode;
  [key: string]: any;
}

export type { MarkdownHeadingItem };
export { extractHeadingsFromMarkdown };

// 常见视频后缀
const VIDEO_EXTENSIONS = ['.mp4', '.webm', '.ogg', '.mov', '.m4v'];

// 判断是否为视频链接
const isVideoUrl = (url: string = '') => {
  try {
    const pathname = new URL(url, window.location.origin).pathname.toLowerCase();
    return VIDEO_EXTENSIONS.some(ext => pathname.endsWith(ext));
  } catch {
    return false;
  }
};

// 递归获取 ReactNode 的文本内容
export const flattenMarkdownText = (node: ReactNode): string => {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (!node) return '';

  return React.Children.toArray(node).reduce<string>((acc, child: any) => {
    if (typeof child === 'string' || typeof child === 'number') {
      return acc + String(child);
    }
    if (child && child.props && child.props.children) {
      return acc + flattenMarkdownText(child.props.children);
    }
    return acc;
  }, '');
};

// 生成 ID 的通用函数
export const buildHeadingId = (input: ReactNode | string) => {
  const text = typeof input === 'string' ? input : flattenMarkdownText(input);
  return buildHeadingIdFromText(text);
};

/**
 * 创建带文档内标题 ID 去重的 Markdown 组件集合：
 * - 同名标题自动生成 base / base-2 / base-3，与后端 render_markdown.mjs 与 headings.ts 保持一致；
 * - 使用 WeakMap 缓存 HAST node -> id，兼容 React StrictMode 重复调用；
 * - 检测源码 offset 回绕，支持默认共享对象在跨文档重渲染时自动重置计数。
 */
export const createMarkdownComponents = () => {
  let nextHeadingId = createHeadingIdGenerator();
  let lastOffset = -1;
  const nodeIdCache = new WeakMap<object, string>();

  const resolveHeadingId = (children: ReactNode, node?: any): string => {
    const text = flattenMarkdownText(children);
    if (node && typeof node === 'object') {
      const cached = nodeIdCache.get(node);
      if (cached) return cached;

      const offset = node?.position?.start?.offset;
      if (typeof offset === 'number') {
        if (offset <= lastOffset) {
          nextHeadingId = createHeadingIdGenerator();
        }
        lastOffset = offset;
      }

      const id = nextHeadingId(text);
      nodeIdCache.set(node, id);
      return id;
    }

    return buildHeadingIdFromText(text);
  };

  const renderHeading = (Tag: 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6', className: string) => ({ children, node, ...props }: CustomComponentProps) => {
    const id = resolveHeadingId(children, node);
    return (
      <Tag id={id} className={className} {...props}>
        {children}
      </Tag>
    );
  };

  return {
    // 标题 - 添加去重 ID 以支持目录导航
    h1: renderHeading('h1', 'text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white mt-10 mb-6 first:mt-0 scroll-mt-24'),
    h2: renderHeading('h2', 'text-2xl sm:text-[1.65rem] font-bold tracking-tight text-slate-900 dark:text-white mt-10 mb-4 border-b border-slate-200/80 dark:border-slate-800 pb-2.5 scroll-mt-24'),
    h3: renderHeading('h3', 'text-xl sm:text-2xl font-semibold tracking-tight text-slate-800 dark:text-slate-100 mt-8 mb-3 scroll-mt-24'),
    h4: renderHeading('h4', 'text-lg sm:text-xl font-semibold text-slate-800 dark:text-slate-100 mt-6 mb-2 scroll-mt-24'),
    h5: renderHeading('h5', 'text-base sm:text-lg font-semibold text-slate-800 dark:text-slate-100 mt-5 mb-2 scroll-mt-24'),
    h6: renderHeading('h6', 'text-sm font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300 mt-4 mb-2 scroll-mt-24'),

    // 代码渲染
    // NOTE: react-markdown 中，围栏代码块（```）会被解析为 <pre><code>，
    // 且 code 元素上会带有 className="language-xxx"。
    // 行内代码（`code`）则直接是 <code>，没有 language 类名。
    // 由于我们覆盖了 pre 组件（直接透传 children），需要通过 className 判断。
    code: ({ className, children, node, ...props }: any) => {
      const hasLanguage = className && /language-/.test(className);
      const hasHljs = className && /hljs/.test(className);

      if (!hasLanguage && !hasHljs) {
        return (
          <code className="bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-200 px-1.5 py-0.5 rounded text-sm font-mono border border-slate-200/80 dark:border-slate-700" {...props}>
            {children}
          </code>
        );
      }

      const match = /language-([\w+#.-]+)/i.exec(className || '');
      const language = match ? match[1].toLowerCase() : 'text';
      // 十三期 P0 修复：rehype-highlight 先于组件运行，children 已是 hljs span 数组——
      // 原 String(children) 得 "[object Object]"（全站代码块乱码+复制乱码+高亮全丢）。
      // 纯文本只用于复制/mermaid（flattenMarkdownText 递归 span），渲染必须用 {children}。
      const codeText = flattenMarkdownText(children).replace(/\r\n/g, '\n').replace(/\n$/, '');

      if (language == 'mermaid') {
        return (
          <Suspense fallback={null}>
            <MermaidChart chart={codeText} />
          </Suspense>
        );
      }

      return (
        <MarkdownCodeBlock language={language} codeText={codeText}>
          {children}
        </MarkdownCodeBlock>
      );
    },

    // 代码块包装器
    pre: ({ children }: CustomComponentProps) => {
      return <>{children}</>;
    },

    // 图片/视频 - 添加圆角、边框、右上角放大按钮与灯箱预览，拦截视频格式
    img: ({ src, alt, ...props }: any) => {
      if (isVideoUrl(src)) {
        return (
          <figure className="my-8">
            <div className="rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800 bg-slate-900">
              <video
                src={src}
                controls
                className="w-full h-auto max-h-[70vh] object-contain"
                preload="metadata"
                {...props}
              />
            </div>
            {alt && <figcaption className="text-center text-sm text-slate-500 mt-2">{alt}</figcaption>}
          </figure>
        );
      }

      return <ZoomableMarkdownImage src={src} alt={alt} imgProps={props} />;
    },

    video: ({ children, className = '', ...props }: any) => {
      return (
        <figure className="my-8">
          <div className="rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800 bg-slate-900">
            <video
              controls
              preload="metadata"
              className={`w-full h-auto max-h-[70vh] object-contain ${className}`.trim()}
              {...props}
            >
              {children}
            </video>
          </div>
        </figure>
      );
    },

    source: (props: any) => <source {...props} />,

    table: ({ children }: CustomComponentProps) => {
      return (
        <div className="my-6 overflow-x-auto rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/60">
          <table className="w-full border-collapse tabular-nums">
            {children}
          </table>
        </div>
      );
    },

    thead: ({ children }: CustomComponentProps) => {
      return (
        <thead className="bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200/80 dark:border-slate-700/80">
          {children}
        </thead>
      );
    },

    tbody: ({ children }: CustomComponentProps) => {
      return (
        <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
          {children}
        </tbody>
      );
    },

    tr: ({ children, header }: any) => {
      return (
        <tr className={header ? '' : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors'}>
          {children}
        </tr>
      );
    },

    th: ({ children }: CustomComponentProps) => {
      return (
        <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
          {children}
        </th>
      );
    },

    td: ({ children }: CustomComponentProps) => {
      return (
        <td className="px-4 py-3 text-sm text-slate-700 dark:text-slate-300">
          {children}
        </td>
      );
    },

    p: ({ children }: CustomComponentProps) => {
      // 十三期 D1：正文从 16px/1.625 升到 17px/1.85——中文长文（本站均 15min+）
      // 的舒适区。只改这一个组件（compact 评论/聊天气泡不走 markdownComponents）。
      return (
        <p className="text-slate-700 dark:text-slate-300 leading-[1.85] mb-4 text-[17px]">
          {children}
        </p>
      );
    },

    ul: ({ children }: CustomComponentProps) => {
      return (
        <ul className="list-disc list-outside ml-6 space-y-2 mb-4 text-slate-700 dark:text-slate-300">
          {children}
        </ul>
      );
    },

    ol: ({ children, start, ...props }: any) => {
      return (
        <ol start={start} className="list-decimal list-outside ml-6 space-y-2 mb-4 text-slate-700 dark:text-slate-300" {...props}>
          {children}
        </ol>
      );
    },

    li: ({ children }: CustomComponentProps) => {
      return (
        <li className="pl-2 text-slate-700 dark:text-slate-300">
          {children}
        </li>
      );
    },

    blockquote: ({ children }: CustomComponentProps) => {
      return (
        <blockquote className="my-6 pl-4 border-l-[3px] border-primary-500/80 dark:border-primary-400/80 bg-slate-50/80 dark:bg-slate-800/40 py-3.5 pr-4 rounded-r-lg">
          <div className="text-slate-700 dark:text-slate-300">
            {children}
          </div>
        </blockquote>
      );
    },

    hr: () => {
      return <hr className="my-8 border-t border-slate-200/80 dark:border-slate-800" />;
    },

    a: ({ href, children, ...props }: CustomComponentProps) => {
      if (href && href.toLowerCase().endsWith('.xmind')) {
        return <XmindViewer fileUrl={href} title={flattenMarkdownText(children)} />;
      }

      if (isVideoUrl(href)) {
        return (
          <figure className="my-8">
            <div className="rounded-xl overflow-hidden border border-slate-200/80 dark:border-slate-800 bg-slate-900">
              <video
                src={href}
                controls
                className="w-full h-auto max-h-[70vh] object-contain"
                preload="metadata"
              />
            </div>
            {children && <figcaption className="text-center text-sm text-slate-500 mt-2">{children}</figcaption>}
          </figure>
        );
      }

      return (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 underline decoration-primary-300/70 dark:decoration-primary-500/40 underline-offset-4 hover:decoration-primary-500 transition-colors"
          {...props}
        >
          {children}
        </a>
      );
    },

    strong: ({ children }: CustomComponentProps) => {
      return <strong className="font-semibold text-slate-900 dark:text-white">{children}</strong>;
    },

    em: ({ children }: CustomComponentProps) => {
      return <em className="italic text-slate-800 dark:text-slate-300">{children}</em>;
    },
  };
};

// 默认自定义 Markdown 组件渲染（兼容直接引用）
export const markdownComponents = createMarkdownComponents();
