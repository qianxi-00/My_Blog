import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Brain,
  Check,
  Copy,
  Download,
  Highlighter,
  Layers,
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
import {
  exportDeckToAnkiTsv,
  FlashcardItem,
  readCustomCards,
  triggerTextFileDownload,
  writeCustomCards,
} from '../utils/srsScheduler';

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

export interface ReaderNoteFlashcardMeta {
  docType: ReaderDocType;
  docId: number;
  title: string;
  url: string;
  category?: string | null;
  tags?: string[];
  summary?: string | null;
}

export interface ForgeFlashcardResult {
  card: FlashcardItem;
  cards: FlashcardItem[];
  created: boolean;
  updated: boolean;
}

type FilterTab = 'all' | 'quote' | 'note';

/**
 * 确定性笔记闪卡 ID（保证同一篇文章同一条笔记重复点击「转为复习闪卡」严格幂等）。
 */
export function buildReaderNoteFlashcardId(
  docType: ReaderDocType,
  docId: number,
  noteId: string,
): string {
  return `custom:note:${docType}:${docId}:${noteId}`;
}

function inferReaderNoteDeckTrack(meta: ReaderNoteFlashcardMeta, note: ReaderNoteItem): string {
  const corpus = [
    meta.title,
    meta.category || '',
    ...(meta.tags || []),
    note.heading || '',
    note.content,
    note.quote || '',
  ]
    .join(' ')
    .toLowerCase();

  if (/(具身|embodied|vla|机器人|robot|sim2real)/i.test(corpus)) return 'embodied-zero-to-vla';
  if (/(rlhf|grpo|ppo|dpo|强化学习|\brl\b|reward|对齐|后训练)/i.test(corpus)) {
    return 'rl-post-training';
  }
  if (/(agent|智能体|rag|mcp|tool\s*use|检索|workflow|多智能体)/i.test(corpus)) {
    return 'agent-engineering';
  }
  if (/(多模态|multimodal|世界模型|world\s*model|vlm|dit|diffusion|视觉)/i.test(corpus)) {
    return 'multimodal-world-models';
  }
  if (/(kv[\s-]?cache|flash[\s-]?attention|mla|gqa|moe|推理|量化|transformer|vllm|sglang|rope)/i.test(corpus)) {
    return 'llm-arch-inference';
  }
  return 'custom';
}

function extractFirstSentence(raw: string, maxLen = 130): string {
  const normalized = (raw || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  const firstLine = normalized
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!firstLine) return '';
  const sentences = firstLine
    .split(/(?<=[。！？!?])\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const picked = sentences[0] || firstLine;
  return picked.length > maxLen ? `${picked.slice(0, maxLen - 1)}…` : picked;
}

/**
 * 自动提取笔记首句 / 问题作为闪卡正面 front（兼容随文批注与纯高亮摘录）。
 */
export function extractNoteFrontQuestion(
  note: ReaderNoteItem,
  meta: Pick<ReaderNoteFlashcardMeta, 'title'>,
): string {
  const contentFirst = extractFirstSentence(note.content, 130);
  if (contentFirst) {
    if (/[?？]$/.test(contentFirst)) {
      return contentFirst;
    }
    if (note.heading && note.heading.trim() && !contentFirst.includes(note.heading.trim())) {
      return `【${note.heading.trim()}】${contentFirst}`;
    }
    return contentFirst;
  }

  const quoteFirst = extractFirstSentence(note.quote || '', 110);
  if (quoteFirst) {
    if (note.heading && note.heading.trim()) {
      return `关于《${meta.title}》「${note.heading.trim()}」：如何理解「${quoteFirst}」？`;
    }
    return `关于《${meta.title}》：如何理解「${quoteFirst}」？`;
  }

  if (note.heading && note.heading.trim()) {
    return `关于《${meta.title}》「${note.heading.trim()}」的核心结论是什么？`;
  }
  return `关于《${meta.title}》的核心原理与推导要点是什么？`;
}

/**
 * 将单条页内研究笔记构造成与 `/deck` & `/workspace` 100% 兼容的 SM-2 FlashcardItem。
 */
export function buildFlashcardFromReaderNote(
  meta: ReaderNoteFlashcardMeta,
  note: ReaderNoteItem,
  nowMs: number = Date.now(),
): FlashcardItem {
  const front = extractNoteFrontQuestion(note, meta);

  const backParts: string[] = [];
  if (note.quote && note.quote.trim()) {
    backParts.push(`> ${note.quote.trim()}`);
  }
  if (note.content && note.content.trim()) {
    backParts.push(note.content.trim());
  }
  const headingSuffix = note.heading?.trim() ? ` · ${note.heading.trim()}` : '';
  const urlSuffix = meta.url?.trim() ? ` (${meta.url.trim()})` : '';
  backParts.push(`出处：《${meta.title}》${headingSuffix}${urlSuffix}`);

  const back = backParts.join('\n\n');
  const keyInsight = extractFirstSentence(note.content || note.quote || meta.title, 80);

  const cleanTags = Array.from(
    new Set(
      [...(meta.tags || []), meta.category || '', '随文笔记']
        .map((t) => String(t || '').trim().replace(/^#+/, ''))
        .filter(Boolean),
    ),
  ).slice(0, 5);

  const sourcePath =
    meta.docType === 'article' ? `/articles/${meta.docId}` : `/hotspots/${meta.docId}`;

  return {
    id: buildReaderNoteFlashcardId(meta.docType, meta.docId, note.id),
    deck_track: inferReaderNoteDeckTrack(meta, note),
    deck_track_label: '自建闪卡',
    question: front,
    answer: back,
    key_insight: keyInsight || front.slice(0, 80),
    source_type: 'custom',
    source_id: null,
    source_title: meta.title,
    source_url: sourcePath,
    tags: cleanTags.length > 0 ? cleanTags : ['随文笔记'],
    difficulty: 'intermediate',
    createdAt: nowMs,
  };
}

/**
 * 幂等写入 `devlog:srs-custom-cards:v1`：
 * - 首次锻造写入本地自定义闪卡仓；
 * - 同一笔记重复点击不产生重复卡片（若笔记内容有修改则原地同步更新）。
 */
export function forgeReaderNoteToFlashcard(
  meta: ReaderNoteFlashcardMeta,
  note: ReaderNoteItem,
  nowMs: number = Date.now(),
): ForgeFlashcardResult {
  const candidate = buildFlashcardFromReaderNote(meta, note, nowMs);
  const existingCards = readCustomCards();
  const existingIdx = existingCards.findIndex((c) => c.id === candidate.id);

  if (existingIdx >= 0) {
    const prev = existingCards[existingIdx];
    const unchanged =
      prev.question === candidate.question &&
      prev.answer === candidate.answer &&
      prev.key_insight === candidate.key_insight;
    if (unchanged) {
      return { card: prev, cards: existingCards, created: false, updated: false };
    }
    const refreshed: FlashcardItem = {
      ...candidate,
      createdAt: prev.createdAt ?? nowMs,
    };
    const nextCards = existingCards.map((c, idx) => (idx === existingIdx ? refreshed : c));
    writeCustomCards(nextCards);
    return { card: refreshed, cards: nextCards, created: false, updated: true };
  }

  const nextCards = [candidate, ...existingCards];
  writeCustomCards(nextCards);
  return { card: candidate, cards: nextCards, created: true, updated: false };
}

/**
 * 将当前文章全部笔记打包为 Anki 2.1+ 原生制表符安全 `.tsv` 文本。
 */
export function buildArticleNotesAnkiTsv(
  meta: ReaderNoteFlashcardMeta,
  notes: readonly ReaderNoteItem[],
): string {
  const cards = notes.map((note) => buildFlashcardFromReaderNote(meta, note));
  return exportDeckToAnkiTsv(cards);
}

export function buildAnkiExportFilename(
  title: string,
  docType: ReaderDocType,
  docId: number,
): string {
  const mdName = buildExportFilename(title, docType, docId);
  return mdName.replace(/^notes-/, 'anki-').replace(/\.md$/i, '.tsv');
}

/**
 * 将当前文章记录的笔记要点打包为「费曼反向提问自测」导师指令，派发给小魄罗 `poro-ask`。
 */
export function buildFeynmanQuizPrompt(
  meta: Pick<ReaderNoteFlashcardMeta, 'title' | 'category' | 'tags' | 'summary'>,
  notes: readonly ReaderNoteItem[],
): string {
  const tagLine =
    meta.tags && meta.tags.length > 0
      ? `（标签：${meta.tags.slice(0, 5).join('、')}）`
      : meta.category
        ? `（领域：${meta.category}）`
        : '';

  if (notes.length === 0) {
    const summaryHint = meta.summary?.trim()
      ? `\n文章摘要：${meta.summary.trim().slice(0, 220)}`
      : '';
    return [
      `请你扮演「费曼学习法导师」，针对我正在精读的文章《${meta.title}》${tagLine}向我发起反向提问自测。${summaryHint}`,
      '要求：',
      '1. 先提出 3 个由浅入深的硬核追问（聚焦核心直觉、边界条件与工程权衡），先不要直接给出答案；',
      '2. 等我用自己的话作答后，再指出我的理解盲区与逻辑漏洞并给出针对性纠偏。',
    ].join('\n');
  }

  const digestLines: string[] = [];
  let charBudget = 1400;
  for (let i = 0; i < Math.min(notes.length, 12); i += 1) {
    const n = notes[i];
    const loc = n.heading?.trim() ? `[${n.heading.trim()}] ` : '';
    const pieces: string[] = [];
    if (n.quote?.trim()) {
      pieces.push(`摘录：“${n.quote.trim().slice(0, 140)}”`);
    }
    if (n.content?.trim()) {
      pieces.push(`批注：${n.content.trim().slice(0, 180)}`);
    }
    const line = `${i + 1}. ${loc}${pieces.join('；')}`;
    if (charBudget - line.length < 0 && digestLines.length > 0) break;
    charBudget -= line.length;
    digestLines.push(line);
  }

  return [
    `请你扮演「费曼学习法导师」，我已经精读《${meta.title}》${tagLine}并记下了以下 ${notes.length} 条研究笔记：`,
    '',
    ...digestLines,
    '',
    '请基于我上面的笔记，找出我可能存在的概念盲区、跳步推导或工程边界遗漏，向我提出 3 个层层递进的反向追问来检验我的真实理解度。先只发问题，等我作答后再点评与纠偏！',
  ].join('\n');
}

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
  const [forgedCardIds, setForgedCardIds] = useState<Set<string>>(
    () => new Set(readCustomCards().map((c) => c.id)),
  );
  const lastSelectionRef = useRef<string>('');

  // 每次打开抽屉或切换文档时同步已锻造的闪卡 ID 集合
  useEffect(() => {
    if (!open) return;
    setForgedCardIds(new Set(readCustomCards().map((c) => c.id)));
  }, [open, docType, docId]);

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

  const flashcardMeta = useMemo<ReaderNoteFlashcardMeta>(
    () => ({
      docType,
      docId,
      title,
      url,
      category,
      tags,
      summary,
    }),
    [category, docId, docType, summary, tags, title, url],
  );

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

  const handleForgeFlashcard = (note: ReaderNoteItem) => {
    const result = forgeReaderNoteToFlashcard(flashcardMeta, note);
    setForgedCardIds(new Set(result.cards.map((c) => c.id)));
    if (result.created) {
      showToast('🗂️ 已锻造为 SM-2 复习闪卡，可在 /deck 开启间隔重复复习', 'success');
    } else if (result.updated) {
      showToast('🗂️ 已同步更新该笔记对应的 SM-2 复习闪卡', 'success');
    } else {
      showToast('该笔记已在本地 SM-2 闪卡仓中（无需重复创建）', 'info');
    }
  };

  const handleExportAnkiTsv = () => {
    if (notes.length === 0) {
      showToast('当前文章还没有笔记，先记录批注或摘录后再导出 Anki 闪卡包', 'info');
      return;
    }
    const tsv = buildArticleNotesAnkiTsv(flashcardMeta, notes);
    const filename = buildAnkiExportFilename(title, docType, docId);
    triggerTextFileDownload(filename, tsv, 'text/tab-separated-values;charset=utf-8');
    showToast(`已导出 ${notes.length} 张闪卡至 ${filename}（Anki 2.1+ 原生兼容）`, 'success');
  };

  const handleWakePoroFeynman = () => {
    const question = buildFeynmanQuizPrompt(flashcardMeta, notes);
    window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question } }));
    showToast(
      notes.length > 0
        ? `🧠 已打包 ${notes.length} 条笔记要点，唤醒小魄罗展开费曼提问自测`
        : '🧠 已唤醒小魄罗导师展开本文费曼提问自测',
      'success',
    );
    onClose();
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
        <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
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

          {/* 顶部记忆锻造与费曼自测联动操作栏 */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportAnkiTsv}
              data-notebook-action="export-anki-tsv"
              title="将本文全部笔记一键导出为 Anki 2.1+ 原生 .tsv 闪卡包"
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200/85 dark:border-indigo-500/35 bg-indigo-50/80 dark:bg-indigo-500/10 px-2.5 py-1.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/20 transition-colors"
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>导出 Anki 闪卡 (.tsv)</span>
            </button>
            <button
              type="button"
              onClick={handleWakePoroFeynman}
              data-notebook-action="feynman-poro-ask"
              title="将当前文章笔记打包发给小魄罗，以费曼导师视角反向提问检验理解盲区"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200/85 dark:border-emerald-500/35 bg-emerald-50/80 dark:bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/20 transition-colors"
            >
              <Brain className="w-3.5 h-3.5 shrink-0" />
              <span>🧠 唤醒小魄罗做费曼提问自测</span>
            </button>
          </div>
        </div>

        {/* 快捷录入区 */}
        <div className="px-5 py-4 border-b border-slate-200/70 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/45 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              本地实时保存 · 支持 SM-2 闪卡锻造与 Obsidian 导出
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
                划选正文段落点击上方「摘录当前选区」，或直接写下你的技术推导；支持一键转为 SM-2 闪卡、导出 Anki .tsv 或导出至 Obsidian / Notion。
              </p>
            </div>
          ) : (
            filteredNotes.map((item) => {
              const isEditing = editingId === item.id;
              const expectedCardId = buildReaderNoteFlashcardId(docType, docId, item.id);
              const isForged = forgedCardIds.has(expectedCardId);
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

                  <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] text-slate-400 dark:text-slate-500 tabular-nums">
                      {new Date(item.createdAt).toLocaleString('zh-CN')}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleForgeFlashcard(item)}
                      data-note-forge-flashcard={item.id}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                        isForged
                          ? 'border-emerald-300/80 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/25'
                          : 'border-indigo-200/85 dark:border-indigo-500/35 bg-indigo-50/75 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/20'
                      }`}
                    >
                      <span>{isForged ? '✅ 已转为复习闪卡' : '🗂️ 转为复习闪卡'}</span>
                    </button>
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
