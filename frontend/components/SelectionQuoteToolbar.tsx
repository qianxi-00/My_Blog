import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from './Toast';
import type { WorkspaceMemoItem } from '../utils/workspaceAggregator';

export interface SelectionQuoteToolbarProps {
  containerRef: React.RefObject<HTMLElement | null>;
  title: string;
  url?: string;
  onQuoteToComment: (selectedText: string) => void;
}

interface ToolbarState {
  text: string;
  x: number;
  y: number;
  placement: 'top' | 'bottom';
}

export const SELECTION_WORKSPACE_MEMOS_KEY = 'devlog:workspace-memos:v1';
export const SELECTION_WORKSPACE_MEMOS_EVENT = 'devlog-workspace-memos-changed';
export const MAX_GLOSSARY_QUERY_CHARS = 48;
const MAX_WORKSPACE_MEMOS = 200;
const MAX_MEMO_CONTENT_CHARS = 4000;

export interface PinSelectionMemoInput {
  text: string;
  title: string;
  url: string;
  storage?: Storage | null;
  extraTags?: string[];
}

export interface PinSelectionMemoResult {
  status: 'added' | 'duplicate' | 'invalid' | 'error';
  item: WorkspaceMemoItem | null;
  memos: WorkspaceMemoItem[];
  healed: boolean;
}

const MIN_SELECTION_CHARS = 8;
const MAX_SELECTION_CHARS = 300;
const IGNORE_SELECTOR =
  'input, textarea, select, button, [contenteditable="true"], [data-quote-ignore="true"], .code-copy-btn, pre button';

function isIgnoredNode(node: Node | null): boolean {
  if (!node) return true;
  const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  if (!el) return true;
  return Boolean(el.closest(IGNORE_SELECTOR));
}

function getSafeStorage(override?: Storage | null): Storage | null {
  if (override !== undefined) return override;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // 隐私模式或受限环境静默降级
  }
  return null;
}

function isValidMemoItem(val: unknown): val is WorkspaceMemoItem {
  if (!val || typeof val !== 'object') return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    r.id.trim().length > 0 &&
    typeof r.content === 'string' &&
    r.content.trim().length > 0
  );
}

function sortWorkspaceMemos(memos: WorkspaceMemoItem[]): WorkspaceMemoItem[] {
  return [...memos].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) {
      return a.pinned ? -1 : 1;
    }
    return (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '');
  });
}

function hashStableId(seed: string): string {
  // 确定性 FNV-1a 32-bit 双哈希，确保相同划词摘录幂等去重
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i += 1) {
    const ch = seed.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `memo_sel_${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
}

function readSafeWorkspaceMemos(storage: Storage): { memos: WorkspaceMemoItem[]; healed: boolean } {
  let raw: string | null = null;
  try {
    raw = storage.getItem(SELECTION_WORKSPACE_MEMOS_KEY);
  } catch {
    return { memos: [], healed: false };
  }
  if (!raw) return { memos: [], healed: false };
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { memos: [], healed: true };
    }
    let healed = false;
    const seen = new Set<string>();
    const clean: WorkspaceMemoItem[] = [];
    for (const item of parsed) {
      if (!isValidMemoItem(item)) {
        healed = true;
        continue;
      }
      if (seen.has(item.id)) {
        healed = true;
        continue;
      }
      seen.add(item.id);
      const createdAt =
        typeof item.createdAt === 'string' && item.createdAt
          ? item.createdAt
          : new Date().toISOString();
      const updatedAt =
        typeof item.updatedAt === 'string' && item.updatedAt ? item.updatedAt : createdAt;
      clean.push({
        id: item.id,
        content: item.content.trim(),
        tags: Array.isArray(item.tags)
          ? item.tags
              .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
              .slice(0, 8)
          : [],
        pinned: Boolean(item.pinned),
        createdAt,
        updatedAt,
      });
    }
    return { memos: sortWorkspaceMemos(clean).slice(0, MAX_WORKSPACE_MEMOS), healed };
  } catch {
    return { memos: [], healed: true };
  }
}

/** 解析当前精确来源 URL，保留或补齐 `#section` hash */
export function resolveSelectionSourceUrl(explicitUrl?: string): string {
  const winHref = typeof window !== 'undefined' ? window.location.href : '';
  const winHash = typeof window !== 'undefined' ? window.location.hash : '';
  const base = (explicitUrl || winHref).trim();
  if (!base) return winHref;
  if (!base.includes('#') && winHash && winHash.length > 1) {
    return `${base}${winHash}`;
  }
  return base;
}

/** 生成 `/glossary?q=` 概念词典直查链接；超长文本返回 null */
export function buildSelectionGlossaryUrl(selectedText: string): string | null {
  const cleaned = (selectedText || '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned.length > MAX_GLOSSARY_QUERY_CHARS) {
    return null;
  }
  return `/glossary?q=${encodeURIComponent(cleaned)}`;
}

/** 格式化标准学术 Markdown 引用块：`> "选中内容"\n> — 出自 [文章标题](完整URL)` */
export function formatSelectionMarkdownQuote(
  selectedText: string,
  title: string,
  url: string,
): string {
  const normalizedText = (selectedText || '').replace(/\r\n?/g, '\n').trim();
  const safeTitle = (title || '未命名文档').replace(/\r?\n/g, ' ').trim();
  const safeUrl = (url || '').trim();
  const lines = normalizedText.split('\n').map((line) => line.trim());
  const quoteBody =
    lines.length <= 1
      ? `> "${lines[0] || ''}"`
      : lines
          .map((line, idx) => {
            if (idx === 0) return `> "${line}`;
            if (idx === lines.length - 1) return `> ${line}"`;
            return `> ${line}`;
          })
          .join('\n');
  return `${quoteBody}\n> — 出自 [${safeTitle}](${safeUrl})`;
}

/** 将划词内容幂等写入 `localStorage['devlog:workspace-memos:v1']`，损坏 JSON 自动自愈 */
export function pinSelectionToWorkspaceMemo(
  input: PinSelectionMemoInput,
): PinSelectionMemoResult {
  const cleanedText = (input.text || '').replace(/\s+/g, ' ').trim();
  if (!cleanedText) {
    return { status: 'invalid', item: null, memos: [], healed: false };
  }
  const storage = getSafeStorage(input.storage);
  if (!storage) {
    return { status: 'error', item: null, memos: [], healed: false };
  }

  const safeUrl = (input.url || '').trim();
  const { memos: existing, healed } = readSafeWorkspaceMemos(storage);
  const content = formatSelectionMarkdownQuote(cleanedText, input.title, safeUrl).slice(
    0,
    MAX_MEMO_CONTENT_CHARS,
  );
  const id = hashStableId(`${cleanedText}\n${safeUrl}`);

  const duplicate = existing.find((m) => m.id === id || m.content.trim() === content.trim());
  if (duplicate) {
    if (healed) {
      try {
        storage.setItem(SELECTION_WORKSPACE_MEMOS_KEY, JSON.stringify(existing));
      } catch {
        // ignore healing write error
      }
    }
    return { status: 'duplicate', item: duplicate, memos: existing, healed };
  }

  const now = new Date().toISOString();
  const tags = Array.from(
    new Set(
      ['划词摘录', ...(input.extraTags || [])]
        .map((t) => t.trim().replace(/^#+/, '').slice(0, 24))
        .filter(Boolean),
    ),
  ).slice(0, 8);

  const created: WorkspaceMemoItem = {
    id,
    content,
    tags,
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };

  const next = sortWorkspaceMemos([created, ...existing]).slice(0, MAX_WORKSPACE_MEMOS);
  try {
    storage.setItem(SELECTION_WORKSPACE_MEMOS_KEY, JSON.stringify(next));
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent(SELECTION_WORKSPACE_MEMOS_EVENT, { detail: { memos: next } }),
      );
    }
    return { status: 'added', item: created, memos: next, healed };
  } catch {
    return { status: 'error', item: null, memos: existing, healed };
  }
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall back to execCommand
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.pointerEvents = 'none';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

const SelectionQuoteToolbar: React.FC<SelectionQuoteToolbarProps> = ({
  containerRef,
  title,
  url,
  onQuoteToComment,
}) => {
  const { showToast } = useToast();
  const [toolbar, setToolbar] = useState<ToolbarState | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const hideToolbar = useCallback(() => {
    setToolbar(null);
  }, []);

  const evaluateSelection = useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      setToolbar(null);
      return;
    }

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setToolbar(null);
      return;
    }

    const { anchorNode, focusNode } = selection;
    if (!anchorNode || !focusNode) {
      setToolbar(null);
      return;
    }

    // 选区必须在正文容器内，且避开输入框/按钮/代码块复制按钮
    if (!container.contains(anchorNode) || !container.contains(focusNode)) {
      setToolbar(null);
      return;
    }
    if (isIgnoredNode(anchorNode) || isIgnoredNode(focusNode)) {
      setToolbar(null);
      return;
    }

    const cleaned = selection.toString().replace(/\s+/g, ' ').trim();
    if (cleaned.length < MIN_SELECTION_CHARS || cleaned.length > MAX_SELECTION_CHARS) {
      setToolbar(null);
      return;
    }

    const range = selection.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      setToolbar(null);
      return;
    }

    const viewportW = window.innerWidth;
    const rawCenterX = rect.left + rect.width / 2;
    // 预留安全边距，避免在窄屏（390px）溢出视口
    const estimatedHalfW = cleaned.length <= MAX_GLOSSARY_QUERY_CHARS ? 228 : 188;
    const halfWidthGuard = Math.min(estimatedHalfW, Math.max(8, viewportW / 2 - 8));
    const clampedX = Math.max(halfWidthGuard, Math.min(viewportW - halfWidthGuard, rawCenterX));
    const placeBelow = rect.top < 84;
    const y = placeBelow ? rect.bottom + 10 : rect.top - 10;

    setToolbar({
      text: cleaned,
      x: clampedX,
      y,
      placement: placeBelow ? 'bottom' : 'top',
    });
  }, [containerRef]);

  useEffect(() => {
    const scheduleEvaluate = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        evaluateSelection();
      }, 40);
    };

    const handleMouseDown = (ev: MouseEvent) => {
      if (toolbarRef.current && toolbarRef.current.contains(ev.target as Node)) {
        return;
      }
      setToolbar(null);
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setToolbar(null);
      }
    };

    const handleScrollOrResize = () => {
      setToolbar(null);
    };

    document.addEventListener('mouseup', scheduleEvaluate);
    document.addEventListener('keyup', scheduleEvaluate);
    document.addEventListener('selectionchange', scheduleEvaluate);
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScrollOrResize, { passive: true });
    window.addEventListener('resize', handleScrollOrResize, { passive: true });
    window.addEventListener('blur', handleScrollOrResize);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      document.removeEventListener('mouseup', scheduleEvaluate);
      document.removeEventListener('keyup', scheduleEvaluate);
      document.removeEventListener('selectionchange', scheduleEvaluate);
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScrollOrResize);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('blur', handleScrollOrResize);
    };
  }, [evaluateSelection]);

  useEffect(() => {
    if (!toolbar || !toolbarRef.current) return;
    const rect = toolbarRef.current.getBoundingClientRect();
    const viewportW = window.innerWidth;
    if (rect.width <= 0 || viewportW <= 0) return;
    const edgePad = 8;
    let nextX = toolbar.x;
    if (rect.left < edgePad) {
      nextX = toolbar.x + (edgePad - rect.left);
    } else if (rect.right > viewportW - edgePad) {
      nextX = toolbar.x - (rect.right - (viewportW - edgePad));
    }
    if (Math.abs(nextX - toolbar.x) > 1) {
      setToolbar((prev) => (prev ? { ...prev, x: nextX } : null));
    }
  }, [toolbar]);

  const clearNativeSelection = () => {
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // ignore
    }
  };

  const handleQuote = () => {
    if (!toolbar) return;
    const selected = toolbar.text;
    clearNativeSelection();
    hideToolbar();
    onQuoteToComment(selected);
  };

  const handleAskAI = () => {
    if (!toolbar) return;
    const selected = toolbar.text;
    const question = `请针对《${title}》中的这段论述深入解释并分析边界：\n> ${selected}`;
    window.dispatchEvent(
      new CustomEvent('poro-ask', {
        detail: { question },
      }),
    );
    clearNativeSelection();
    hideToolbar();
    showToast('已唤起小魄罗深入解读选中论述', 'info');
  };

  const handlePinToWorkspace = () => {
    if (!toolbar) return;
    const sourceUrl = resolveSelectionSourceUrl(url);
    const result = pinSelectionToWorkspaceMemo({
      text: toolbar.text,
      title,
      url: sourceUrl,
    });
    clearNativeSelection();
    hideToolbar();
    if (result.status === 'added') {
      showToast('已摘录至工作台备忘', 'success');
    } else if (result.status === 'duplicate') {
      showToast('该摘录已在工作台备忘中', 'info');
    } else {
      showToast('摘录保存失败，请检查浏览器存储权限', 'error');
    }
  };

  const handleCopyQuote = async () => {
    if (!toolbar) return;
    const sourceUrl = resolveSelectionSourceUrl(url);
    const quoteCard = formatSelectionMarkdownQuote(toolbar.text, title, sourceUrl);
    const ok = await copyTextWithFallback(quoteCard);
    clearNativeSelection();
    hideToolbar();
    if (ok) {
      showToast('Markdown 引用块已复制', 'success');
    } else {
      showToast('复制失败，请手动复制', 'error');
    }
  };

  if (!toolbar) return null;

  const glossaryUrl = buildSelectionGlossaryUrl(toolbar.text);

  return (
    <div
      ref={toolbarRef}
      data-quote-ignore="true"
      role="toolbar"
      aria-label="划词伴读工具条"
      onMouseDown={(ev) => ev.preventDefault()}
      style={{
        left: `${toolbar.x}px`,
        top: `${toolbar.y}px`,
        transform:
          toolbar.placement === 'top' ? 'translate(-50%, -100%)' : 'translate(-50%, 0)',
      }}
      className="fixed z-50 flex max-w-[calc(100vw-16px)] flex-wrap items-center justify-center gap-0.5 rounded-2xl sm:rounded-full border border-slate-700/80 bg-slate-900/95 dark:bg-slate-950/95 backdrop-blur-md px-1.5 py-1 text-[11px] sm:text-xs font-medium text-slate-100 shadow-xl shadow-slate-950/30 select-none animate-fade-in"
    >
      <button
        type="button"
        onClick={handleQuote}
        className="inline-flex items-center gap-1 rounded-full px-2 sm:px-2.5 py-1 hover:bg-white/10 active:scale-95 transition-all whitespace-nowrap"
      >
        <span aria-hidden="true">💬</span>
        <span>引用探讨</span>
      </button>

      <span className="h-3.5 w-px bg-slate-700/80" aria-hidden="true" />

      <button
        type="button"
        onClick={handleAskAI}
        className="inline-flex items-center gap-1 rounded-full px-2 sm:px-2.5 py-1 text-sky-300 hover:bg-sky-400/15 hover:text-sky-200 active:scale-95 transition-all whitespace-nowrap"
      >
        <span aria-hidden="true">🤖</span>
        <span>追问 AI</span>
      </button>

      <span className="h-3.5 w-px bg-slate-700/80" aria-hidden="true" />

      <button
        type="button"
        onClick={handlePinToWorkspace}
        data-action="pin-workspace"
        title="摘录到工作台备忘 (/workspace)"
        className="inline-flex items-center gap-1 rounded-full px-2 sm:px-2.5 py-1 text-amber-300 hover:bg-amber-400/15 hover:text-amber-200 active:scale-95 transition-all whitespace-nowrap"
      >
        <span aria-hidden="true">📌</span>
        <span>摘录工作台</span>
      </button>

      <span className="h-3.5 w-px bg-slate-700/80" aria-hidden="true" />

      <button
        type="button"
        onClick={() => void handleCopyQuote()}
        data-action="copy-markdown"
        title="复制学术 Markdown 引用块 (.md)"
        className="inline-flex items-center gap-1 rounded-full px-2 sm:px-2.5 py-1 hover:bg-white/10 active:scale-95 transition-all whitespace-nowrap"
      >
        <span aria-hidden="true">📋</span>
        <span>
          引用复制<span className="hidden sm:inline"> (.md)</span>
        </span>
      </button>

      {glossaryUrl && (
        <>
          <span className="h-3.5 w-px bg-slate-700/80" aria-hidden="true" />
          <a
            href={glossaryUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-action="glossary-lookup"
            title="前往概念词典检索该术语"
            onClick={() => {
              clearNativeSelection();
              hideToolbar();
            }}
            className="inline-flex items-center gap-1 rounded-full px-2 sm:px-2.5 py-1 text-emerald-300 hover:bg-emerald-400/15 hover:text-emerald-200 active:scale-95 transition-all whitespace-nowrap"
          >
            <span aria-hidden="true">📖</span>
            <span>查词典</span>
          </a>
        </>
      )}
    </div>
  );
};

export default SelectionQuoteToolbar;
