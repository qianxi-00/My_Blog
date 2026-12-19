import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  FlaskConical,
  GitBranch,
  Layers,
  MessageSquare,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import {
  GLOSSARY_CLUSTER_MAP,
  GlossaryClusterId,
  GlossaryDifficulty,
  GlossaryTerm,
  detectGlossaryTermsInText,
  findGlossaryTermForText,
  getGlossaryLineage,
} from '../utils/glossaryCatalog';
import {
  CardDifficulty,
  FlashcardItem,
  SRS_CUSTOM_CARDS_STORAGE_KEY,
  readCustomCards,
  writeCustomCards,
} from '../utils/srsScheduler';

export const CONCEPT_LENS_STORAGE_KEY = 'devlog_concept_lens_enabled_v1';

const CLUSTER_TO_DECK_TRACK: Record<GlossaryClusterId, string> = {
  optimizers: 'llm-arch-inference',
  'rl-post-training': 'rl-post-training',
  'attention-inference': 'llm-arch-inference',
  'retrieval-agents': 'agent-engineering',
  'embodied-world-models': 'embodied-zero-to-vla',
  'systems-infra': 'custom',
};

const GLOSSARY_TO_CARD_DIFFICULTY: Record<GlossaryDifficulty, CardDifficulty> = {
  foundation: 'beginner',
  engineering: 'intermediate',
  frontier: 'advanced',
};

export interface ForgeGlossaryFlashcardResult {
  card: FlashcardItem;
  cards: FlashcardItem[];
  created: boolean;
  recoveredCorrupted: boolean;
}

/**
 * 确定性词典闪卡 ID（与 `/deck`、`/workspace` 共享 `devlog:srs-custom-cards:v1` 仓，严格幂等去重）。
 */
export function buildGlossaryFlashcardId(termId: string): string {
  return `custom:glossary:${termId.trim().toLowerCase()}`;
}

/**
 * 将概念词典词条锻造为与 `/deck` & `/workspace` 100% 兼容的 SM-2 FlashcardItem：
 * - 正面：术语名 + 中文名 + 所属领域
 * - 背面：物理直觉定义 + 核心公式 + 复杂度阶 + 工程红线踩坑（含可选摘录文章来源）
 */
export function buildFlashcardFromGlossaryTerm(
  term: GlossaryTerm,
  articleTitle?: string | null,
  nowMs: number = Date.now(),
): FlashcardItem {
  const clusterMeta = GLOSSARY_CLUSTER_MAP[term.cluster];
  const cleanArticle = (articleTitle || '').trim();

  const question = `【${clusterMeta.label}】${term.term}（${term.zhName}）的核心直觉、关键公式与工程踩坑是什么？`;

  const backParts: string[] = [
    `【直觉定义】${term.intuition}`,
    `【核心公式】${term.formula}`,
    `【复杂度阶】${term.complexity}`,
    `【工程红线踩坑】${term.pitfall}`,
  ];
  if (cleanArticle) {
    backParts.push(`【阅读来源】《${cleanArticle}》`);
  }

  const cleanTags = Array.from(
    new Set(
      [clusterMeta.shortLabel, term.term, ...term.aliases.slice(0, 2), '概念透镜']
        .map((t) => String(t || '').trim())
        .filter(Boolean),
    ),
  ).slice(0, 5);

  return {
    id: buildGlossaryFlashcardId(term.id),
    deck_track: CLUSTER_TO_DECK_TRACK[term.cluster] ?? 'custom',
    deck_track_label: '自建闪卡',
    question,
    answer: backParts.join('\n\n'),
    key_insight: term.intuition,
    source_type: 'custom',
    source_id: null,
    source_title: cleanArticle
      ? `概念透镜 · ${term.term}（《${cleanArticle}》）`
      : `核心概念词典 · ${term.term}`,
    source_url: `/glossary?term=${encodeURIComponent(term.id)}`,
    tags: cleanTags.length > 0 ? cleanTags : ['概念透镜'],
    difficulty: GLOSSARY_TO_CARD_DIFFICULTY[term.difficulty] ?? 'intermediate',
    createdAt: nowMs,
  };
}

/**
 * 幂等将概念词条存入 `localStorage['devlog:srs-custom-cards:v1']`，遇到损坏 JSON 自动自愈。
 */
export function forgeGlossaryTermToFlashcard(
  term: GlossaryTerm,
  articleTitle?: string | null,
  nowMs: number = Date.now(),
): ForgeGlossaryFlashcardResult {
  let recoveredCorrupted = false;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(SRS_CUSTOM_CARDS_STORAGE_KEY);
      if (raw && raw.trim().length > 0) {
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) {
          recoveredCorrupted = true;
        }
      }
    } catch {
      recoveredCorrupted = true;
    }
  }

  const candidate = buildFlashcardFromGlossaryTerm(term, articleTitle, nowMs);
  const existingCards = readCustomCards();
  const existing = existingCards.find((c) => c.id === candidate.id);

  if (existing) {
    return {
      card: existing,
      cards: existingCards,
      created: false,
      recoveredCorrupted: false,
    };
  }

  const nextCards = [candidate, ...existingCards];
  writeCustomCards(nextCards);
  return {
    card: candidate,
    cards: nextCards,
    created: true,
    recoveredCorrupted,
  };
}

/**
 * 构造「结合当前文章上下文追问小魄罗」的深度剖析提问语。
 */
export function buildContextualPoroQuestion(
  term: GlossaryTerm,
  articleTitle?: string | null,
  summary?: string | null,
): string {
  const cleanTitle = (articleTitle || '').trim();
  const cleanSummary = (summary || '').trim().slice(0, 140);
  if (!cleanTitle) {
    return term.poroQuestion;
  }
  const summaryHint = cleanSummary ? `（摘要：${cleanSummary}）` : '';
  return `我正在精读《${cleanTitle}》${summaryHint}，请结合本文上下文深入剖析核心概念「${term.term}（${term.zhName}）」在其中的工程作用、核心公式直觉与落地踩坑：${term.poroQuestion}`;
}

export function readConceptLensEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(CONCEPT_LENS_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function writeConceptLensEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CONCEPT_LENS_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage quota errors
  }
}

export interface ConceptGlossaryPopoverProps {
  proseContainerRef: React.RefObject<HTMLElement | null>;
  title: string;
  summary?: string | null;
  tags?: readonly string[];
  contentText?: string | null;
  className?: string;
}

interface ActiveLensPopover {
  term: GlossaryTerm;
  history: GlossaryTerm[];
  x: number;
  y: number;
  placement: 'top' | 'bottom';
  pinned: boolean;
}

const PROSE_IGNORE_SELECTOR =
  'pre, .katex, .katex-display, [data-mermaid="true"], svg, button, input, textarea, select, a, [data-quote-ignore="true"], .code-copy-btn';

const INLINE_TERM_SELECTOR = 'code, strong, em, b, mark, [data-glossary-term]';

function computePopoverCoords(rect: DOMRect): { x: number; y: number; placement: 'top' | 'bottom' } {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1024;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
  const cardWidth = Math.min(384, vw - 24);
  const half = cardWidth / 2;
  const centerX = rect.left + rect.width / 2;
  const x = Math.max(12 + half, Math.min(vw - 12 - half, centerX));

  const spaceBelow = vh - rect.bottom;
  const spaceAbove = rect.top;
  if (spaceBelow >= 300 || spaceBelow >= spaceAbove) {
    return {
      x,
      y: Math.min(vh - 16, rect.bottom + 10),
      placement: 'bottom',
    };
  }
  return {
    x,
    y: Math.max(16, rect.top - 10),
    placement: 'top',
  };
}

/**
 * 非侵入式「🔍 术语透镜 2.0（Concept Lens）」：
 * 1. 顶部「本文涉及核心概念」自动识别条 + 一键开关（零 DOM 改写、零 CLS 布局偏移）
 * 2. 开启时在 proseContainerRef 上挂载单点轻量事件委托，悬停/点击正文中的内联技术术语（`<code>`/`<strong>` 等，严密避开 `<pre>` 代码块与 KaTeX/Mermaid）即可弹出精致玻璃微卡片
 * 3. 支持浮层内无刷新「前置基石 ➔ 进阶变体」概念血缘连跳 + 历史返回栈、一键加入 SM-2 闪卡仓及结合当前文章追问小魄罗
 */
const ConceptGlossaryPopover: React.FC<ConceptGlossaryPopoverProps> = ({
  proseContainerRef,
  title,
  summary,
  tags,
  contentText,
  className = '',
}) => {
  const [lensEnabled, setLensEnabled] = useState<boolean>(() => readConceptLensEnabled());
  const [popover, setPopover] = useState<ActiveLensPopover | null>(null);
  const [savedCardIds, setSavedCardIds] = useState<Set<string>>(
    () => new Set(readCustomCards().map((c) => c.id)),
  );
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);
  const hoverOpenTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
  }, []);

  const detectedTerms = useMemo(
    () =>
      detectGlossaryTermsInText(
        {
          title,
          summary,
          tags,
          body: contentText,
        },
        10,
      ),
    [title, summary, tags, contentText],
  );

  const activeLineage = useMemo(
    () =>
      popover
        ? getGlossaryLineage(popover.term.id)
        : { prerequisites: [], evolvesTo: [], siblings: [] },
    [popover],
  );

  const toggleLens = useCallback(() => {
    setLensEnabled((prev) => {
      const next = !prev;
      writeConceptLensEnabled(next);
      if (!next) {
        clearTimers();
        setPopover(null);
      }
      return next;
    });
  }, [clearTimers]);

  const openForElement = useCallback(
    (term: GlossaryTerm, anchorEl: HTMLElement, pinned: boolean) => {
      clearTimers();
      const rect = anchorEl.getBoundingClientRect();
      const coords = computePopoverCoords(rect);
      setPopover({
        term,
        history: [],
        ...coords,
        pinned,
      });
    },
    [clearTimers],
  );

  const hopToTerm = useCallback(
    (nextTerm: GlossaryTerm) => {
      clearTimers();
      setPopover((prev) => {
        if (!prev) return prev;
        if (prev.term.id === nextTerm.id) {
          return { ...prev, pinned: true };
        }
        return {
          ...prev,
          term: nextTerm,
          history: [...prev.history, prev.term].slice(-20),
          pinned: true,
        };
      });
    },
    [clearTimers],
  );

  const hopBack = useCallback(() => {
    clearTimers();
    setPopover((prev) => {
      if (!prev || prev.history.length === 0) return prev;
      const previousTerm = prev.history[prev.history.length - 1];
      return {
        ...prev,
        term: previousTerm,
        history: prev.history.slice(0, -1),
        pinned: true,
      };
    });
  }, [clearTimers]);

  const handleForgeFlashcard = useCallback(() => {
    if (!popover) return;
    const result = forgeGlossaryTermToFlashcard(popover.term, title);
    setSavedCardIds(new Set(result.cards.map((c) => c.id)));
    setPopover((prev) => (prev ? { ...prev, pinned: true } : prev));
  }, [popover, title]);

  const scheduleHoverClose = useCallback(() => {
    clearTimers();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      setPopover((prev) => (prev && !prev.pinned ? null : prev));
    }, 180);
  }, [clearTimers]);

  // 每次打开浮层或跨标签页变更本地闪卡仓时同步「已在闪卡库」状态
  useEffect(() => {
    if (!popover) return;
    setSavedCardIds(new Set(readCustomCards().map((c) => c.id)));
    const handleStorage = (ev: StorageEvent) => {
      if (ev.key === null || ev.key === SRS_CUSTOM_CARDS_STORAGE_KEY) {
        setSavedCardIds(new Set(readCustomCards().map((c) => c.id)));
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [popover]);

  // 正文容器轻量事件委托：零 DOM 改写，绝不破坏 PreRenderedArticle / 代码块 / KaTeX / Mermaid
  useEffect(() => {
    const container = proseContainerRef.current;
    if (!container) return;

    if (!lensEnabled) {
      container.removeAttribute('data-concept-lens');
      return;
    }
    container.setAttribute('data-concept-lens', 'on');

    const resolveTargetTerm = (
      rawTarget: EventTarget | null,
    ): { term: GlossaryTerm; el: HTMLElement } | null => {
      if (!(rawTarget instanceof HTMLElement)) return null;
      if (rawTarget.closest(PROSE_IGNORE_SELECTOR)) return null;
      const inlineEl = rawTarget.closest(INLINE_TERM_SELECTOR) as HTMLElement | null;
      if (!inlineEl || !container.contains(inlineEl)) return null;
      if (inlineEl.closest(PROSE_IGNORE_SELECTOR)) return null;
      const candidate =
        inlineEl.getAttribute('data-glossary-term') || inlineEl.textContent || '';
      const term = findGlossaryTermForText(candidate);
      if (!term) return null;
      return { term, el: inlineEl };
    };

    const handleClick = (ev: MouseEvent) => {
      // 用户正在划词选择时不抢焦点
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length >= 3) return;
      const hit = resolveTargetTerm(ev.target);
      if (!hit) return;
      openForElement(hit.term, hit.el, true);
    };

    const handlePointerOver = (ev: PointerEvent) => {
      if (ev.pointerType !== 'mouse') return;
      const hit = resolveTargetTerm(ev.target);
      if (!hit) return;
      clearTimers();
      hoverOpenTimerRef.current = window.setTimeout(() => {
        setPopover((prev) => {
          if (prev?.pinned && prev.term.id !== hit.term.id) return prev;
          const coords = computePopoverCoords(hit.el.getBoundingClientRect());
          return {
            term: hit.term,
            history: prev?.term.id === hit.term.id ? prev.history : [],
            ...coords,
            pinned: prev?.pinned && prev.term.id === hit.term.id ? true : false,
          };
        });
      }, 220);
    };

    const handlePointerOut = (ev: PointerEvent) => {
      if (ev.pointerType !== 'mouse') return;
      const related = ev.relatedTarget as Node | null;
      if (related && popoverRef.current?.contains(related)) return;
      const hit = resolveTargetTerm(ev.target);
      if (!hit) return;
      scheduleHoverClose();
    };

    container.addEventListener('click', handleClick);
    container.addEventListener('pointerover', handlePointerOver);
    container.addEventListener('pointerout', handlePointerOut);

    return () => {
      clearTimers();
      container.removeAttribute('data-concept-lens');
      container.removeEventListener('click', handleClick);
      container.removeEventListener('pointerover', handlePointerOver);
      container.removeEventListener('pointerout', handlePointerOut);
    };
  }, [proseContainerRef, lensEnabled, openForElement, scheduleHoverClose, clearTimers]);

  // Escape / 点击外部 / 滚动关闭
  useEffect(() => {
    if (!popover) return;
    const handleKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setPopover(null);
    };
    const handleOutside = (ev: MouseEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.('[data-concept-lens-trigger="true"]')) return;
      if (
        proseContainerRef.current?.contains(target) &&
        (target as HTMLElement).closest?.(INLINE_TERM_SELECTOR)
      ) {
        return;
      }
      setPopover(null);
    };
    const handleScroll = () => {
      setPopover((prev) => (prev && !prev.pinned ? null : prev));
    };

    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('scroll', handleScroll);
    };
  }, [popover, proseContainerRef]);

  const activeCluster = popover ? GLOSSARY_CLUSTER_MAP[popover.term.cluster] : null;
  const activeTermInDeck = popover
    ? savedCardIds.has(buildGlossaryFlashcardId(popover.term.id))
    : false;
  const previousHistoryTerm =
    popover && popover.history.length > 0
      ? popover.history[popover.history.length - 1]
      : null;

  return (
    <>
      {/* 顶部「本文涉及核心概念」自动识别条 + 术语透镜开关 */}
      <div
        data-quote-ignore="true"
        data-testid="concept-lens-bar"
        className={`rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/50 px-3.5 py-2.5 sm:px-4 transition-colors ${className}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 shrink-0">
              <Sparkles className="w-3.5 h-3.5 text-primary-500 dark:text-primary-400" />
              <span>本文涉及核心概念</span>
            </span>

            {detectedTerms.length > 0 ? (
              detectedTerms.map((term) => {
                const isSelected = popover?.term.id === term.id;
                return (
                  <button
                    key={term.id}
                    type="button"
                    data-concept-lens-trigger="true"
                    onClick={(ev) => openForElement(term, ev.currentTarget, true)}
                    onMouseEnter={(ev) => {
                      if (!lensEnabled) return;
                      const el = ev.currentTarget;
                      clearTimers();
                      hoverOpenTimerRef.current = window.setTimeout(() => {
                        setPopover((prev) => {
                          if (prev?.pinned && prev.term.id !== term.id) return prev;
                          const coords = computePopoverCoords(el.getBoundingClientRect());
                          return {
                            term,
                            history: prev?.term.id === term.id ? prev.history : [],
                            ...coords,
                            pinned: false,
                          };
                        });
                      }, 180);
                    }}
                    onMouseLeave={() => {
                      if (!lensEnabled) return;
                      scheduleHoverClose();
                    }}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      isSelected
                        ? 'border-primary-400 dark:border-primary-500 bg-primary-50 dark:bg-primary-500/20 text-primary-700 dark:text-primary-200'
                        : 'border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400'
                    }`}
                  >
                    <span>{term.term}</span>
                  </button>
                );
              })
            ) : (
              <Link
                to="/glossary"
                className="text-[11px] text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
              >
                浏览 80 词 AI 与系统概念百科 →
              </Link>
            )}
          </div>

          <button
            type="button"
            onClick={toggleLens}
            aria-pressed={lensEnabled}
            data-testid="concept-lens-toggle"
            title={
              lensEnabled
                ? '术语透镜已开启：点击或悬停正文技术术语/概念胶囊即弹微卡片'
                : '术语透镜已关闭：点击重新开启'
            }
            className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              lensEnabled
                ? 'border-primary-300/90 dark:border-primary-500/40 bg-primary-50/90 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300'
                : 'border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
            }`}
          >
            <Search className="w-3 h-3" />
            <span>术语透镜</span>
            <span
              className={`inline-block w-1.5 h-1.5 rounded-full ${
                lensEnabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
              }`}
            />
          </button>
        </div>
      </div>

      {/* 玻璃态术语透镜 2.0 微卡片（含页内血缘连跳 + 历史返回 + 一键 SM-2 闪卡） */}
      {popover && activeCluster && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label={`概念释义：${popover.term.term}`}
          data-quote-ignore="true"
          data-testid="concept-lens-popover"
          data-active-term-id={popover.term.id}
          onMouseEnter={clearTimers}
          onMouseLeave={() => {
            if (!popover.pinned) scheduleHoverClose();
          }}
          style={{
            left: `${popover.x}px`,
            top: `${popover.y}px`,
            transform:
              popover.placement === 'bottom'
                ? 'translate(-50%, 0)'
                : 'translate(-50%, -100%)',
          }}
          className="fixed z-[60] w-[min(384px,calc(100vw-24px))] max-h-[min(82vh,580px)] overflow-y-auto rounded-2xl border border-slate-200/90 dark:border-slate-700/85 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl shadow-2xl shadow-slate-900/15 dark:shadow-black/50 p-4 space-y-3 text-left"
        >
          {previousHistoryTerm && (
            <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-100 dark:border-slate-800">
              <button
                type="button"
                data-testid="concept-lens-back"
                onClick={hopBack}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-500/15 transition-colors min-w-0"
              >
                <ArrowLeft className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  ← 返回上一词条（{previousHistoryTerm.term}）
                </span>
              </button>
              <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                第 {popover.history.length + 1} 跳
              </span>
            </div>
          )}

          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                <span
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${activeCluster.badgeClass}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${activeCluster.dotClass}`} />
                  {activeCluster.shortLabel}
                </span>
              </div>
              <div className="text-sm font-bold text-slate-900 dark:text-white leading-snug break-words">
                {popover.term.term}
                <span className="ml-1.5 text-xs font-normal text-slate-500 dark:text-slate-400">
                  {popover.term.zhName}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setPopover(null)}
              aria-label="关闭术语微卡片"
              className="shrink-0 p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-xs text-slate-700 dark:text-slate-200 leading-relaxed break-words">
            {popover.term.intuition}
          </p>

          <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 px-2.5 py-2 space-y-1">
            <code className="block font-mono text-[11px] text-slate-800 dark:text-slate-100 break-words leading-relaxed">
              {popover.term.formula}
            </code>
            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
              {popover.term.complexity}
            </div>
          </div>

          <div className="flex items-start gap-1.5 rounded-lg bg-amber-50/80 dark:bg-amber-500/10 border border-amber-200/70 dark:border-amber-500/20 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200 leading-snug">
            <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span className="min-w-0 break-words">{popover.term.pitfall}</span>
          </div>

          {/* 页内零跳出概念血缘漫游（前置基石 ➔ 进阶变体） */}
          {(activeLineage.prerequisites.length > 0 || activeLineage.evolvesTo.length > 0) && (
            <div
              data-testid="concept-lens-lineage"
              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-950/60 px-2.5 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <GitBranch className="w-3 h-3 text-primary-500 dark:text-primary-400" />
                  <span>前置基石 ➔ 进阶变体</span>
                </span>
                <span className="font-normal opacity-80">页内原地切换</span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {activeLineage.prerequisites.map((pre) => (
                  <button
                    key={`pre-${pre.id}`}
                    type="button"
                    data-lineage-hop="prerequisite"
                    data-lineage-target={pre.id}
                    onClick={() => hopToTerm(pre)}
                    title={`前置基石：${pre.term}（${pre.zhName}）— 点击原地切换`}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-200/90 dark:border-emerald-500/35 bg-emerald-50/85 dark:bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300 hover:border-emerald-400 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/20 transition-colors"
                  >
                    <span className="opacity-70">前置</span>
                    <span>{pre.term}</span>
                  </button>
                ))}

                {activeLineage.prerequisites.length > 0 && activeLineage.evolvesTo.length > 0 && (
                  <span
                    aria-hidden="true"
                    className="text-[10px] text-slate-400 dark:text-slate-500 select-none"
                  >
                    ➔
                  </span>
                )}

                {activeLineage.evolvesTo.map((next) => (
                  <button
                    key={`next-${next.id}`}
                    type="button"
                    data-lineage-hop="evolvesTo"
                    data-lineage-target={next.id}
                    onClick={() => hopToTerm(next)}
                    title={`进阶变体：${next.term}（${next.zhName}）— 点击原地切换`}
                    className="inline-flex items-center gap-1 rounded-full border border-violet-200/90 dark:border-violet-500/35 bg-violet-50/85 dark:bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300 hover:border-violet-400 hover:bg-violet-100/80 dark:hover:bg-violet-500/20 transition-colors"
                  >
                    <span>{next.term}</span>
                    <span className="opacity-70">➔</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 主行动栏：一键加入 SM-2 闪卡 + 结合上文追问小魄罗 */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              data-testid="concept-lens-srs-btn"
              onClick={handleForgeFlashcard}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                activeTermInDeck
                  ? 'border-emerald-300/90 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                  : 'border-indigo-200/90 dark:border-indigo-500/35 bg-indigo-50/85 dark:bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/20'
              }`}
            >
              {activeTermInDeck ? (
                <>
                  <Check className="w-3 h-3 shrink-0" />
                  <span>✓ 已在闪卡库</span>
                </>
              ) : (
                <>
                  <Layers className="w-3 h-3 shrink-0" />
                  <span>🗂️ 加入 SM-2 闪卡</span>
                </>
              )}
            </button>

            <button
              type="button"
              data-testid="concept-lens-poro-ask"
              onClick={() => {
                const q = buildContextualPoroQuestion(popover.term, title, summary);
                setPopover(null);
                window.dispatchEvent(new CustomEvent('poro-ask', { detail: { question: q } }));
              }}
              className="ml-auto inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-primary-600 hover:bg-slate-800 dark:hover:bg-primary-500 text-white px-2.5 py-1 text-[11px] font-medium transition-colors"
            >
              <MessageSquare className="w-3 h-3 shrink-0" />
              <span>🤖 结合上文追问小魄罗</span>
            </button>
          </div>

          {/* 延伸跳转栏：词典详情 / 交互实验室 / 复习闪卡库 */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100/80 dark:border-slate-800/80">
            <Link
              to={`/glossary?term=${encodeURIComponent(popover.term.id)}`}
              onClick={() => setPopover(null)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200/90 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors no-underline hover:no-underline"
            >
              <BookOpen className="w-3 h-3" />
              <span>词典详情</span>
              <ArrowUpRight className="w-3 h-3 opacity-60" />
            </Link>

            {popover.term.labLink && (
              <Link
                to={popover.term.labLink.to}
                onClick={() => setPopover(null)}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/90 dark:border-indigo-500/35 bg-indigo-50 dark:bg-indigo-500/15 px-2.5 py-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25 transition-colors no-underline hover:no-underline"
              >
                <FlaskConical className="w-3 h-3" />
                <span>去实验室</span>
              </Link>
            )}

            {activeTermInDeck && (
              <Link
                to="/deck"
                onClick={() => setPopover(null)}
                data-testid="concept-lens-deck-link"
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-emerald-200/90 dark:border-emerald-500/35 bg-emerald-50/70 dark:bg-emerald-500/10 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-500/20 transition-colors no-underline hover:no-underline"
              >
                <span>去闪卡复习</span>
                <ArrowUpRight className="w-3 h-3 opacity-70" />
              </Link>
            )}
          </div>
        </div>
      )}
    </>
  );
};

export default ConceptGlossaryPopover;
