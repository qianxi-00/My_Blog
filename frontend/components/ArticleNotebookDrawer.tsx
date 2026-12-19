import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Check,
  Copy,
  Download,
  Highlighter,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useToast } from './Toast';
import {
  addDocNote,
  buildExportFilename,
  buildObsidianMarkdown,
  deleteDocNote,
  downloadMarkdownFile,
  ReaderDocType,
  ReaderNoteItem,
  updateDocNote,
} from '../utils/readerNotes';

export interface ArticleNotebookDrawerProps {
  open: boolean;
  onClose: () => void;
  docType: ReaderDocType;
  docId: number;
  title: string;
  url: string;
  category?: string | null;
  tags?: string[];
  summary?: string | null;
  activeHeading?: string;
  proseContainerRef: React.RefObject<HTMLElement | null>;
  notes: ReaderNoteItem[];
  onNotesChange: (next: ReaderNoteItem[]) => void;
}

type FilterTab = 'all' | 'quote' | 'note';

const ArticleNotebookDrawer: React.FC<ArticleNotebookDrawerProps> = ({
  open,
  onClose,
  docType,
  docId,
  title,
  url,
  category,
  tags,
  summary,
  activeHeading,
  proseContainerRef,
  notes,
  onNotesChange,
}) => {
  const { showToast } = useToast();
  const [draft, setDraft] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [copiedMd, setCopiedMd] = useState(false);
  const lastSelectionRef = useRef<string>('');

  // 静默记忆正文容器内的最近一次有效选区，防止点击打开抽屉时原生选区被清掉
  useEffect(() => {
    const captureSelection = () => {
      const container = proseContainerRef.current;
      if (!container) return;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      const { anchorNode, focusNode } = sel;
      if (!anchorNode || !focusNode) return;
      if (!container.contains(anchorNode) || !container.contains(focusNode)) return;
      const cleaned = sel.toString().replace(/\s+/g, ' ').trim();
      if (cleaned.length >= 6) {
        lastSelectionRef.current = cleaned.slice(0, 600);
      }
    };

    document.addEventListener('selectionchange', captureSelection);
    document.addEventListener('mouseup', captureSelection);
    return () => {
      document.removeEventListener('selectionchange', captureSelection);
      document.removeEventListener('mouseup', captureSelection);
    };
  }, [proseContainerRef]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  const filteredNotes = useMemo(() => {
    if (filter === 'all') return notes;
    return notes.filter((n) => n.kind === filter);
  }, [filter, notes]);

  const quoteCount = useMemo(() => notes.filter((n) => n.kind === 'quote').length, [notes]);
  const thoughtCount = useMemo(() => notes.filter((n) => n.kind === 'note').length, [notes]);

  const resolveActiveHeadingText = (): string | undefined => {
    if (!activeHeading) return undefined;
    const el = document.getElementById(activeHeading);
    return el?.textContent?.trim() || undefined;
  };

  const handleAddNote = () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const updated = addDocNote(docType, docId, {
      kind: 'note',
      content: trimmed,
      heading: resolveActiveHeadingText(),
    });
    onNotesChange(updated);
    setDraft('');
    showToast('已保存随文批注', 'success');
  };

  const handleCaptureSelection = () => {
    let selected = '';
    const container = proseContainerRef.current;
    const liveSel = window.getSelection();
    if (
      container &&
      liveSel &&
      !liveSel.isCollapsed &&
      liveSel.anchorNode &&
      liveSel.focusNode &&
      container.contains(liveSel.anchorNode) &&
      container.contains(liveSel.focusNode)
    ) {
      selected = liveSel.toString().replace(/\s+/g, ' ').trim();
    }
    if (!selected) {
      selected = lastSelectionRef.current;
    }

    if (!selected || selected.length < 4) {
      showToast('请先在正文中划选任意段落，再点击一键摘录', 'info');
      return;
    }

    const updated = addDocNote(docType, docId, {
      kind: 'quote',
      quote: selected.slice(0, 600),
      content: draft.trim(),
      heading: resolveActiveHeadingText(),
    });
    onNotesChange(updated);
    setDraft('');
    lastSelectionRef.current = '';
    showToast('已摘录为高亮书签', 'success');
  };

  const handleSaveEdit = (noteId: string) => {
    const updated = updateDocNote(docType, docId, noteId, editingText);
    onNotesChange(updated);
    setEditingId(null);
    setEditingText('');
    showToast('笔记已更新', 'success');
  };

  const handleDelete = (noteId: string) => {
    const updated = deleteDocNote(docType, docId, noteId);
    onNotesChange(updated);
    if (editingId === noteId) {
      setEditingId(null);
      setEditingText('');
    }
  };

  const buildCurrentMarkdown = () =>
    buildObsidianMarkdown(
      {
        title,
        docType,
        docId,
        url,
        category,
        tags,
        summary,
      },
      notes,
    );

  const handleExportMd = () => {
    const md = buildCurrentMarkdown();
    const filename = buildExportFilename(title, docType, docId);
    const ok = downloadMarkdownFile(filename, md);
    if (ok) {
      showToast(`已导出 ${filename}（兼容 Obsidian / Notion）`, 'success');
    } else {
      showToast('导出失败，可尝试点击“复制 Markdown”', 'error');
    }
  };

  const handleCopyMd = async () => {
    try {
      await navigator.clipboard.writeText(buildCurrentMarkdown());
      setCopiedMd(true);
      showToast('完整研究笔记 Markdown 已复制', 'success');
      window.setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      showToast('复制失败，请手动导出 .md 文件', 'error');
    }
  };

  if (!open) return null;

  return (
    <div
      data-quote-ignore="true"
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="研究笔记抽屉"
    >
      {/* 遮罩 */}
      <div
        className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* 侧滑抽屉 */}
      <aside className="relative z-10 flex h-full w-full max-w-md flex-col bg-white dark:bg-slate-900 border-l border-slate-200/90 dark:border-slate-800 shadow-2xl">
        {/* 顶栏 */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-2 min-w-0">
            <BookMarked className="w-4 h-4 text-primary-500 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
              研究笔记
            </h2>
            <span className="rounded-full bg-primary-50 dark:bg-primary-500/15 border border-primary-200/70 dark:border-primary-500/30 px-2 py-0.5 text-[11px] font-mono tabular-nums text-primary-700 dark:text-primary-300">
              {notes.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭研究笔记"
            className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 快捷录入区 */}
        <div className="px-5 py-4 border-b border-slate-200/70 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/45 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              本地实时保存 · 导出自动附带 YAML Frontmatter
            </span>
            <button
              type="button"
              onClick={handleCaptureSelection}
              className="inline-flex items-center gap-1 rounded-lg border border-amber-300/80 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100/80 dark:hover:bg-amber-500/20 transition-colors shrink-0"
            >
              <Highlighter className="w-3.5 h-3.5" />
              摘录当前选区
            </button>
          </div>

          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                handleAddNote();
              }
            }}
            placeholder="记录个人公式推导、架构批判或复现要点…（Ctrl+Enter 快速保存）"
            className="w-full h-24 rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-white dark:bg-slate-900 px-3 py-2.5 text-xs sm:text-sm text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 resize-none"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-0.5 text-[11px]">
              {(
                [
                  { key: 'all', label: `全部 ${notes.length}` },
                  { key: 'quote', label: `摘录 ${quoteCount}` },
                  { key: 'note', label: `批注 ${thoughtCount}` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilter(tab.key)}
                  className={`rounded-md px-2 py-1 font-medium transition-colors ${
                    filter === tab.key
                      ? 'bg-slate-900 dark:bg-primary-600 text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleAddNote}
              disabled={!draft.trim()}
              className="inline-flex items-center gap-1 rounded-lg bg-primary-600 hover:bg-primary-500 disabled:opacity-40 text-white px-3 py-1.5 text-xs font-medium transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              保存批注
            </button>
          </div>
        </div>

        {/* 笔记列表 */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
          {filteredNotes.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 px-4 py-10 text-center space-y-2">
              <BookMarked className="w-7 h-7 mx-auto text-slate-300 dark:text-slate-600" />
              <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
                还没有研究笔记
              </div>
              <p className="text-xs text-slate-400 dark:text-slate-500 leading-relaxed">
                划选正文段落点击上方「摘录当前选区」，或直接写下你的技术推导；随时一键导出至 Obsidian / Notion。
              </p>
            </div>
          ) : (
            filteredNotes.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <article
                  key={item.id}
                  className={`rounded-xl border p-3.5 space-y-2 transition-colors ${
                    item.kind === 'quote'
                      ? 'border-amber-200/80 dark:border-amber-500/25 bg-amber-50/45 dark:bg-amber-500/5'
                      : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-950/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 dark:text-slate-500">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`rounded px-1.5 py-0.5 font-medium ${
                          item.kind === 'quote'
                            ? 'bg-amber-100/90 dark:bg-amber-500/20 text-amber-800 dark:text-amber-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {item.kind === 'quote' ? '高亮摘录' : '推导批注'}
                      </span>
                      {item.heading && (
                        <span className="truncate max-w-[10rem]" title={item.heading}>
                          · {item.heading}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditingText(item.content);
                        }}
                        aria-label="编辑批注"
                        className="p-1 rounded hover:bg-slate-200/60 dark:hover:bg-slate-800 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(item.id)}
                        aria-label="删除笔记"
                        className="p-1 rounded hover:bg-red-100/70 dark:hover:bg-red-500/15 text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {item.quote && (
                    <blockquote className="border-l-2 border-amber-400/80 dark:border-amber-500/60 pl-3 text-xs leading-relaxed text-slate-700 dark:text-slate-200 italic break-words">
                      “{item.quote}”
                    </blockquote>
                  )}

                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        value={editingText}
                        onChange={(e) => setEditingText(e.target.value)}
                        placeholder="补充或修改你的批注..."
                        className="w-full h-20 rounded-lg border border-primary-300 dark:border-primary-500/40 bg-white dark:bg-slate-900 p-2 text-xs text-slate-800 dark:text-slate-100 focus:outline-none resize-none"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-2.5 py-1 text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveEdit(item.id)}
                          className="px-2.5 py-1 rounded-md bg-primary-600 text-white text-xs font-medium hover:bg-primary-500"
                        >
                          保存
                        </button>
                      </div>
                    </div>
                  ) : item.content ? (
                    <p className="text-xs sm:text-[13px] leading-relaxed text-slate-700 dark:text-slate-200 whitespace-pre-wrap break-words">
                      {item.content}
                    </p>
                  ) : null}

                  <div className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {new Date(item.createdAt).toLocaleString('zh-CN')}
                  </div>
                </article>
              );
            })
          )}
        </div>

        {/* 底部导出栏 */}
        <div className="px-5 py-3.5 border-t border-slate-200/80 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center gap-2">
          <button
            type="button"
            onClick={handleExportMd}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 dark:bg-primary-600 hover:bg-slate-800 dark:hover:bg-primary-500 text-white px-3.5 py-2.5 text-xs font-semibold transition-colors"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>导出研究笔记（.md）</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyMd()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-primary-300 dark:hover:border-primary-500/50 text-slate-700 dark:text-slate-200 px-3 py-2.5 text-xs font-medium transition-colors shrink-0"
          >
            {copiedMd ? (
              <Check className="w-3.5 h-3.5 text-emerald-500" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copiedMd ? '已复制' : '复制 MD'}</span>
          </button>
        </div>
      </aside>
    </div>
  );
};

export default ArticleNotebookDrawer;
