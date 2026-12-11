/**
 * ForumMarkdownEditor — 轻量级技术社区 Markdown 编辑器
 * - 仅在点击「预览」标签时才按需懒加载 MarkdownContent，保持论坛列表/发帖页首包极简
 * - 内置紧凑格式化工具栏、字数统计与（登录态）图片上传
 */
import React, { Suspense, useRef, useState } from 'react';
import {
  Bold,
  Code,
  Code2,
  Eye,
  ImagePlus,
  Italic,
  Link2,
  List,
  Loader2,
  PencilLine,
  Quote,
} from 'lucide-react';
import { uploadImage } from '../api/upload';
import { getFileUrl } from '../api/config';
import { useToast } from './Toast';
import { errorText } from '../utils/errors';

// 仅在切换到预览页签后才动态加载重型 Markdown 渲染器
const LazyMarkdownContent = React.lazy(() => import('./MarkdownContent'));

export interface ForumMarkdownEditorProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  minHeightClass?: string;
  maxLength?: number;
  disabled?: boolean;
  compact?: boolean;
  allowImageUpload?: boolean;
  autoFocus?: boolean;
  id?: string;
}

const ForumMarkdownEditor: React.FC<ForumMarkdownEditorProps> = ({
  value,
  onChange,
  placeholder = '支持 Markdown：代码块、列表、引用与链接（默认禁用原始 HTML）...',
  minHeightClass = 'min-h-[200px]',
  maxLength = 20000,
  disabled = false,
  compact = false,
  allowImageUpload = false,
  autoFocus = false,
  id,
}) => {
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');
  const [uploading, setUploading] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { showToast } = useToast();

  const applyWrap = (before: string, after = '', defaultText = '') => {
    if (disabled) return;
    if (tab !== 'edit') setTab('edit');

    const el = textareaRef.current;
    if (!el) {
      const next = `${value}${before}${defaultText}${after}`.slice(0, maxLength);
      onChange(next);
      return;
    }

    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const selected = value.slice(start, end) || defaultText;
    const inserted = `${before}${selected}${after}`;
    const next = (value.slice(0, start) + inserted + value.slice(end)).slice(0, maxLength);
    onChange(next);

    const cursorStart = start + before.length;
    const cursorEnd = cursorStart + selected.length;
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(cursorStart, cursorEnd);
    });
  };

  const applyLinePrefix = (prefix: string, fallbackText: string) => {
    if (disabled) return;
    if (tab !== 'edit') setTab('edit');

    const el = textareaRef.current;
    if (!el) {
      const sep = value && !value.endsWith('\n') ? '\n' : '';
      onChange(`${value}${sep}${prefix}${fallbackText}`.slice(0, maxLength));
      return;
    }

    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const body = selected
      ? selected
          .split('\n')
          .map((line) => `${prefix}${line}`)
          .join('\n')
      : `${prefix}${fallbackText}`;
    const needLeadingNewline = start > 0 && value[start - 1] !== '\n';
    const inserted = `${needLeadingNewline ? '\n' : ''}${body}`;
    const next = (value.slice(0, start) + inserted + value.slice(end)).slice(0, maxLength);
    onChange(next);

    const caret = start + inserted.length;
    requestAnimationFrame(() => {
      if (!textareaRef.current) return;
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(caret, caret);
    });
  };

  const handleImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      showToast('请选择图片文件（PNG / JPG / GIF / WebP）', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('单张图片大小不能超过 10MB', 'error');
      return;
    }

    setUploading(true);
    try {
      const uploaded = await uploadImage(file);
      const url = getFileUrl(uploaded.url);
      const alt = (uploaded.filename || file.name || 'image').replace(/[\[\]]/g, '');
      applyWrap(`\n![${alt}](${url})\n`, '', '');
      showToast('图片已上传并插入', 'success');
    } catch (err: any) {
      showToast(errorText(err, '图片上传失败，请稍后重试'), 'error');
    } finally {
      setUploading(false);
    }
  };

  const onImageButtonClick = () => {
    if (disabled || uploading) return;
    if (!allowImageUpload) {
      showToast('登录后可直接上传图片；游客可使用 ![描述](图片链接) 语法插入', 'info');
      applyWrap('![图片描述](', ')', 'https://');
      return;
    }
    fileInputRef.current?.click();
  };

  const handlePaste: React.ClipboardEventHandler<HTMLTextAreaElement> = (e) => {
    if (!allowImageUpload || disabled || uploading) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void handleImageFile(file);
          return;
        }
      }
    }
  };

  const toolbarBtnCls =
    'inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 disabled:opacity-40 disabled:pointer-events-none transition-colors motion-reduce:transition-none';

  return (
    <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden focus-within:border-primary-500/80 focus-within:ring-2 focus-within:ring-primary-500/15 transition-colors motion-reduce:transition-none">
      {/* Top toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60">
        {/* Edit / Preview Segmented Tabs */}
        <div
          role="tablist"
          aria-label="编辑器视图切换"
          className="inline-flex items-center rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'edit'}
            onClick={() => setTab('edit')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
              tab === 'edit'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <PencilLine className="h-3.5 w-3.5" />
            编辑
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'preview'}
            onClick={() => setTab('preview')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors motion-reduce:transition-none ${
              tab === 'preview'
                ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            预览
          </button>
        </div>

        {/* Formatting tools */}
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="加粗"
            aria-label="加粗"
            disabled={disabled || tab === 'preview'}
            onClick={() => applyWrap('**', '**', '加粗文本')}
            className={toolbarBtnCls}
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="斜体"
            aria-label="斜体"
            disabled={disabled || tab === 'preview'}
            onClick={() => applyWrap('*', '*', '斜体文本')}
            className={toolbarBtnCls}
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="行内代码"
            aria-label="行内代码"
            disabled={disabled || tab === 'preview'}
            onClick={() => applyWrap('`', '`', 'code')}
            className={toolbarBtnCls}
          >
            <Code className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="代码块"
            aria-label="代码块"
            disabled={disabled || tab === 'preview'}
            onClick={() => applyWrap('\n```ts\n', '\n```\n', '// 代码示例')}
            className={toolbarBtnCls}
          >
            <Code2 className="h-3.5 w-3.5" />
          </button>
          <span aria-hidden="true" className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-800" />
          <button
            type="button"
            title="引用"
            aria-label="引用"
            disabled={disabled || tab === 'preview'}
            onClick={() => applyLinePrefix('> ', '引用内容')}
            className={toolbarBtnCls}
          >
            <Quote className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="无序列表"
            aria-label="无序列表"
            disabled={disabled || tab === 'preview'}
            onClick={() => applyLinePrefix('- ', '列表项')}
            className={toolbarBtnCls}
          >
            <List className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="插入链接"
            aria-label="插入链接"
            disabled={disabled || tab === 'preview'}
            onClick={() => applyWrap('[', '](https://)', '链接描述')}
            className={toolbarBtnCls}
          >
            <Link2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title={allowImageUpload ? '上传图片（亦支持粘贴截图）' : '插入图片链接'}
            aria-label={allowImageUpload ? '上传图片' : '插入图片链接'}
            disabled={disabled || uploading || tab === 'preview'}
            onClick={onImageButtonClick}
            className={toolbarBtnCls}
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-500" />
            ) : (
              <ImagePlus className="h-3.5 w-3.5" />
            )}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleImageFile(file);
            }}
          />
        </div>
      </div>

      {/* Body area */}
      {tab === 'edit' ? (
        <textarea
          id={id}
          ref={textareaRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={handlePaste}
          placeholder={placeholder}
          maxLength={maxLength}
          disabled={disabled}
          autoFocus={autoFocus}
          className={`block w-full ${minHeightClass} resize-y bg-white dark:bg-slate-900 px-4 py-3 text-sm leading-relaxed text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none disabled:opacity-60 disabled:cursor-not-allowed font-mono`}
        />
      ) : (
        <div className={`${minHeightClass} px-4 py-3.5 bg-white dark:bg-slate-900`}>
          {value.trim() ? (
            <Suspense
              fallback={
                <div className="flex items-center gap-2 py-8 justify-center text-xs text-slate-400">
                  <Loader2 className="h-4 w-4 animate-spin text-primary-500" />
                  正在加载 Markdown 预览...
                </div>
              }
            >
              <article className="prose prose-slate dark:prose-invert max-w-none text-sm">
                <LazyMarkdownContent allowHtml={false} compact={compact} className="!max-w-none">
                  {value}
                </LazyMarkdownContent>
              </article>
            </Suspense>
          ) : (
            <div className="py-10 text-center text-xs text-slate-400 dark:text-slate-500">
              暂无内容可预览，请先在编辑模式输入 Markdown 正文
            </div>
          )}
        </div>
      )}

      {/* Footer status strip */}
      <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 border-t border-slate-200/70 dark:border-slate-800/80 bg-slate-50/60 dark:bg-slate-950/50 text-[11px] text-slate-500 dark:text-slate-400">
        <span>
          支持 Markdown 语法 · 默认禁用原始 HTML
          {allowImageUpload ? ' · 支持粘贴截图上传' : ''}
        </span>
        <span className="font-mono tabular-nums">
          {value.length.toLocaleString()} / {maxLength.toLocaleString()}
        </span>
      </div>
    </div>
  );
};

export default ForumMarkdownEditor;
