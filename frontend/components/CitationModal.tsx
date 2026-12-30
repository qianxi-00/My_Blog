import React, { useCallback, useEffect, useMemo, useState } from 'react';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import {
  BookMarked,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useMotion } from '../contexts/MotionContext';
import { EASE_EDITORIAL, SPRING_BOUNCE } from '../utils/motionTokens';
import {
  CITATION_FORMAT_META,
  CitationFormat,
  CitationInput,
  DownloadableCitationFormat,
  OPEN_CITATION_EVENT,
  buildCitationFilename,
  downloadCitationFile,
  generateAllCitations,
} from '../utils/citations';
import { copyToClipboard } from '../utils/helpers';

const DOWNLOADABLE_FORMATS: Partial<
  Record<CitationFormat, { format: DownloadableCitationFormat; label: string }>
> = {
  bibtex: { format: 'bibtex', label: '下载 .bib 文件' },
  ris: { format: 'ris', label: '下载 .ris 文件' },
  csljson: { format: 'csljson', label: '下载 .json 文件' },
};

export interface CitationModalProps {
  /** 受控打开状态（省略时自动以全局事件 `devlog:open-citation` 模式运行） */
  isOpen?: boolean;
  /** 受控关闭回调 */
  onClose?: () => void;
  /** 受控传入的文献元数据 */
  source?: CitationInput | null;
}

export const CitationModal: React.FC<CitationModalProps> = ({
  isOpen,
  onClose,
  source,
}) => {
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isOff = effectiveLevel === 'off';
  const [eventSource, setEventSource] = useState<CitationInput | null>(null);
  const [activeFormat, setActiveFormat] = useState<CitationFormat>('bibtex');
  const [copiedFormat, setCopiedFormat] = useState<CitationFormat | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);

  // 允许用户在弹窗内临时微调作者 / arXiv / DOI（不影响原页面数据）
  const [customAuthor, setCustomAuthor] = useState('');
  const [customArxiv, setCustomArxiv] = useState('');
  const [customDoi, setCustomDoi] = useState('');

  const controlled = typeof isOpen === 'boolean';
  const effectiveOpen = controlled ? isOpen : eventSource !== null;
  const activeInput = controlled ? (source ?? null) : eventSource;

  // 全局事件监听器：允许站内任意页面派发 `devlog:open-citation` 零耦合唤起
  useEffect(() => {
    if (controlled) return;
    const handleOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<CitationInput>).detail;
      if (!detail || typeof detail.title !== 'string' || !detail.title.trim()) return;
      setEventSource(detail);
      setActiveFormat('bibtex');
      setCopiedFormat(null);
      setShowCustomize(false);
    };
    window.addEventListener(OPEN_CITATION_EVENT, handleOpen as EventListener);
    return () => {
      window.removeEventListener(OPEN_CITATION_EVENT, handleOpen as EventListener);
    };
  }, [controlled]);

  // 每次打开新文献时重置微调表单
  useEffect(() => {
    if (!effectiveOpen || !activeInput) return;
    const base = generateAllCitations(activeInput).meta;
    setCustomAuthor(base.authors.join(', '));
    setCustomArxiv(base.arxivId || '');
    setCustomDoi(base.doi || '');
    setCopiedFormat(null);
  }, [effectiveOpen, activeInput]);

  const handleClose = useCallback(() => {
    if (controlled) {
      onClose?.();
    } else {
      setEventSource(null);
    }
  }, [controlled, onClose]);

  // Escape 关闭
  useEffect(() => {
    if (!effectiveOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [effectiveOpen, handleClose]);

  const citationBundle = useMemo(() => {
    if (!activeInput) return null;
    return generateAllCitations({
      ...activeInput,
      author: customAuthor.trim() || activeInput.author,
      authors: undefined,
      arxivId: customArxiv.trim() || undefined,
      doi: customDoi.trim() || undefined,
    });
  }, [activeInput, customAuthor, customArxiv, customDoi]);

  const handleCopyCurrent = useCallback(async () => {
    if (!citationBundle) return;
    const text = citationBundle.formats[activeFormat];
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedFormat(activeFormat);
      window.setTimeout(() => {
        setCopiedFormat((curr) => (curr === activeFormat ? null : curr));
      }, 2000);
    }
  }, [citationBundle, activeFormat]);

  const handleDownloadFile = useCallback(() => {
    if (!citationBundle) return;
    const dl = DOWNLOADABLE_FORMATS[activeFormat];
    if (!dl) return;
    const filename = buildCitationFilename(citationBundle.meta, dl.format);
    downloadCitationFile(filename, citationBundle.formats[dl.format], dl.format);
  }, [citationBundle, activeFormat]);

  if (!effectiveOpen || !citationBundle) return null;

  const { meta, formats } = citationBundle;
  const activeMeta = CITATION_FORMAT_META.find((item) => item.key === activeFormat) || CITATION_FORMAT_META[0];
  const downloadMeta = DOWNLOADABLE_FORMATS[activeFormat];
  const isCopied = copiedFormat === activeFormat;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/60 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="citation-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* 顶栏 */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-4 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0 space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
              <BookMarked className="w-3.5 h-3.5" />
              <span>Academic &amp; Engineering Citation</span>
            </div>
            <h2
              id="citation-modal-title"
              className="text-base sm:text-lg font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug"
            >
              {meta.title}
            </h2>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="关闭引用窗口"
            className="shrink-0 p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 自动识别的文献元信息标签 */}
        <div className="px-4 sm:px-6 pt-3.5 pb-1 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-medium">
              作者：{meta.authors.join(', ')}
            </span>
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-mono tabular-nums">
              {meta.publishedDate}
            </span>
            {meta.arxivId && (
              <a
                href={`https://arxiv.org/abs/${meta.arxivId}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-500/25 font-mono hover:underline"
              >
                <span>arXiv:{meta.arxivId}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {meta.doi && (
              <a
                href={`https://doi.org/${meta.doi}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-500/25 font-mono hover:underline max-w-[220px] truncate"
              >
                <span className="truncate">DOI:{meta.doi}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowCustomize((v) => !v)}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{showCustomize ? '收起字段微调' : '微调作者 / DOI'}</span>
          </button>
        </div>

        {/* 可选字段微调面板 */}
        {showCustomize && (
          <div className="mx-4 sm:mx-6 mt-2.5 p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400">作者（逗号分隔）</span>
              <input
                type="text"
                value={customAuthor}
                onChange={(e) => setCustomAuthor(e.target.value)}
                placeholder="QianXi"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-sky-400"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400">arXiv 编号（可选）</span>
              <input
                type="text"
                value={customArxiv}
                onChange={(e) => setCustomArxiv(e.target.value)}
                placeholder="例如 2502.12345"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-sky-400"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-500 dark:text-slate-400">DOI（可选）</span>
              <input
                type="text"
                value={customDoi}
                onChange={(e) => setCustomDoi(e.target.value)}
                placeholder="例如 10.1145/..."
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 font-mono focus:outline-none focus:border-sky-400"
              />
            </label>
          </div>
        )}

        {/* 7 种格式切换 Tab */}
        <div className="px-4 sm:px-6 pt-3.5 space-y-3">
          <div
            role="tablist"
            aria-label="引用格式切换"
            className="flex flex-wrap items-center gap-1.5"
          >
            {CITATION_FORMAT_META.map((item) => {
              const active = activeFormat === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveFormat(item.key)}
                  className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {item.shortLabel}
                </button>
              );
            })}
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeMeta.description}
          </p>

          {/* 生成结果预览区 */}
          <div className="relative rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3.5 sm:p-4">
            <div className="flex items-center justify-between gap-2 mb-2 text-[11px] font-mono text-slate-400 dark:text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5" />
                <span>{activeMeta.label}</span>
              </span>
              <span>key: {meta.citeKey}</span>
            </div>
            <pre className="text-xs sm:text-[13px] font-mono text-slate-800 dark:text-slate-100 whitespace-pre-wrap break-all leading-relaxed select-all">
              {formats[activeFormat]}
            </pre>
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="px-4 sm:px-6 py-4 mt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2.5 bg-slate-50/50 dark:bg-slate-950/40">
          {downloadMeta && (
            <button
              type="button"
              onClick={handleDownloadFile}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-sky-400 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>{downloadMeta.label}</span>
            </button>
          )}

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={handleClose}
              className="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              关闭
            </button>
            <m.button
              type="button"
              onClick={handleCopyCurrent}
              whileTap={allowSpringLayout ? { scale: 0.96 } : undefined}
              className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all duration-200 ${
                isCopied
                  ? 'bg-emerald-600 text-white shadow-[0_0_0_3px_rgba(16,185,129,0.2)]'
                  : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100'
              }`}
            >
              <AnimatePresence mode="wait" initial={false}>
                {isCopied ? (
                  <m.span
                    key="check"
                    initial={isOff ? false : { scale: 0.55, opacity: 0, rotate: -18 }}
                    animate={{ scale: 1, opacity: 1, rotate: 0 }}
                    exit={isOff ? undefined : { scale: 0.65, opacity: 0 }}
                    transition={isOff ? { duration: 0 } : SPRING_BOUNCE}
                    className="inline-flex items-center justify-center"
                  >
                    <Check className="w-4 h-4" />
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
                    <Copy className="w-4 h-4" />
                  </m.span>
                )}
              </AnimatePresence>
              <span>{isCopied ? `已复制 ${activeMeta.shortLabel}` : `复制 ${activeMeta.shortLabel}`}</span>
            </m.button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default CitationModal;
