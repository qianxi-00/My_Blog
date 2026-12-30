import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as m from 'motion/react-m';
import { AnimatePresence } from 'motion/react';
import {
  BookMarked,
  Clock,
  Headphones,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Square,
  Type,
} from 'lucide-react';
import { useToast } from './Toast';
import { useMotion } from '../contexts/MotionContext';
import { LiquidGlassSurface } from './motion/LiquidGlassSurface';
import { RollingNumber } from './motion/RollingNumber';
import { EASE_EDITORIAL, SPRING_PANEL, SPRING_TABS } from '../utils/motionTokens';
import {
  ReaderFontSize,
  ReaderPaperTheme,
  ReaderPreferences,
} from '../utils/readerNotes';
import {
  cleanMarkdownForSpeech,
  extractSpeechSegmentsFromMarkdown,
  SPEECH_RATES,
  SpeechPodcastController,
  SpeechReaderSnapshot,
  splitIntoSpeechSegments,
} from '../utils/speechReader';

export interface ReaderStudioBarProps {
  docKey: string;
  title: string;
  proseContainerRef: React.RefObject<HTMLElement | null>;
  fallbackMarkdown?: string;
  prefs: ReaderPreferences;
  onChangePrefs: (next: ReaderPreferences) => void;
  zenMode: boolean;
  onToggleZen: () => void;
  noteCount: number;
  onOpenNotebook: () => void;
}

export interface ReaderSpeechChapter {
  index: number;
  title: string;
  startSegment: number;
  endSegment: number;
}

export interface ChapterizedSpeechQueue {
  segments: string[];
  chapters: ReaderSpeechChapter[];
}

export type PomodoroPresetMinutes = 25 | 15;
export type PomodoroStatus = 'idle' | 'running' | 'paused' | 'completed';

export interface PomodoroState {
  presetMinutes: PomodoroPresetMinutes;
  remainingSeconds: number;
  status: PomodoroStatus;
  completedSessions: number;
  totalFocusedMinutes: number;
}

export interface ReaderFocusRecord {
  id: string;
  docKey: string;
  title: string;
  minutes: PomodoroPresetMinutes;
  completedAt: string;
}

export const POMODORO_PRESETS: readonly PomodoroPresetMinutes[] = [25, 15] as const;
export const READER_FOCUS_LOG_STORAGE_KEY = 'devlog:reader-focus-sessions:v1';

const FALLBACK_SEGMENTS_PER_CHAPTER = 3;
const MAX_FOCUS_RECORDS = 120;

const CHAPTER_SKIP_SELECTOR =
  'pre, .katex, .katex-display, .katex-mathml, .katex-html, [data-mermaid], .mermaid, svg, script, style, noscript, button, nav, table, [data-quote-ignore="true"], .code-copy-btn';

const FRONTMATTER_STRIP_RE = /^\ufeff?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;
const FENCE_OPEN_RE = /^[ \t]*(```+|~~~+)/;
const HEADING_LINE_RE = /^(#{1,4})\s+(.+)$/;

function cleanHeadingLabel(raw: string): string {
  return (raw || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__|\*|~~)/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+#+\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildFallbackParagraphChapters(
  segments: string[],
  title?: string,
): ChapterizedSpeechQueue {
  if (segments.length === 0) {
    return { segments: [], chapters: [] };
  }
  const cleanTitle = (title || '').trim();
  if (segments.length <= FALLBACK_SEGMENTS_PER_CHAPTER) {
    return {
      segments,
      chapters: [
        {
          index: 0,
          title: cleanTitle || '全文精读',
          startSegment: 0,
          endSegment: segments.length - 1,
        },
      ],
    };
  }

  const chapters: ReaderSpeechChapter[] = [];
  for (let start = 0; start < segments.length; start += FALLBACK_SEGMENTS_PER_CHAPTER) {
    const end = Math.min(segments.length - 1, start + FALLBACK_SEGMENTS_PER_CHAPTER - 1);
    const idx = chapters.length;
    chapters.push({
      index: idx,
      title: idx === 0 && cleanTitle ? cleanTitle : `第 ${idx + 1} 节`,
      startSegment: start,
      endSegment: end,
    });
  }
  return { segments, chapters };
}

/**
 * 按 Markdown 标题（# ~ ####）切分章节化播客朗读队列；无标题时按自然段分节兜底。
 */
export function extractChapterizedSpeechFromMarkdown(
  markdown: string,
  title?: string,
): ChapterizedSpeechQueue {
  const cleanTitle = (title || '').trim();
  const normalized = (markdown || '').replace(/\r\n?/g, '\n').replace(FRONTMATTER_STRIP_RE, '');
  if (!normalized.trim()) {
    return cleanTitle
      ? {
          segments: [cleanTitle],
          chapters: [{ index: 0, title: cleanTitle, startSegment: 0, endSegment: 0 }],
        }
      : { segments: [], chapters: [] };
  }

  const rawSections: Array<{ heading: string; isExplicitHeading: boolean; lines: string[] }> = [];
  let current: { heading: string; isExplicitHeading: boolean; lines: string[] } = {
    heading: cleanTitle || '导读',
    isExplicitHeading: false,
    lines: [],
  };

  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let explicitHeadingCount = 0;

  for (const line of normalized.split('\n')) {
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*$/.test(line.slice(fenceMatch[0].length))) {
        inFence = false;
      }
      current.lines.push(line);
      continue;
    }

    if (!inFence) {
      const headingMatch = HEADING_LINE_RE.exec(line.trim());
      if (headingMatch) {
        const headingText = cleanHeadingLabel(headingMatch[2]);
        if (headingText.length >= 2) {
          if (current.lines.length > 0 || current.isExplicitHeading) {
            rawSections.push(current);
          }
          explicitHeadingCount += 1;
          current = {
            heading: headingText,
            isExplicitHeading: true,
            lines: [line],
          };
          continue;
        }
      }
    }

    current.lines.push(line);
  }

  if (current.lines.length > 0 || current.isExplicitHeading) {
    rawSections.push(current);
  }

  if (explicitHeadingCount === 0) {
    const flat = extractSpeechSegmentsFromMarkdown(markdown, title);
    return buildFallbackParagraphChapters(flat, title);
  }

  const segments: string[] = [];
  const chapters: ReaderSpeechChapter[] = [];

  for (const sec of rawSections) {
    const cleaned = cleanMarkdownForSpeech(sec.lines.join('\n'));
    const secSegments = splitIntoSpeechSegments(cleaned);
    if (secSegments.length === 0) continue;

    const startSegment = segments.length;
    segments.push(...secSegments);
    const endSegment = segments.length - 1;
    chapters.push({
      index: chapters.length,
      title: sec.heading,
      startSegment,
      endSegment,
    });
  }

  if (segments.length === 0) {
    return cleanTitle
      ? {
          segments: [cleanTitle],
          chapters: [{ index: 0, title: cleanTitle, startSegment: 0, endSegment: 0 }],
        }
      : { segments: [], chapters: [] };
  }

  if (cleanTitle && !segments[0].includes(cleanTitle)) {
    const shiftedChapters = chapters.map((c) => ({
      ...c,
      index: c.index + 1,
      startSegment: c.startSegment + 1,
      endSegment: c.endSegment + 1,
    }));
    return {
      segments: [cleanTitle, ...segments],
      chapters: [
        { index: 0, title: cleanTitle, startSegment: 0, endSegment: 0 },
        ...shiftedChapters,
      ],
    };
  }

  return { segments, chapters };
}

/**
 * 从已渲染的正文 DOM 提取章节化播客朗读队列（h1~h4 自动切章，无标题按段分节兜底）。
 */
export function extractChapterizedSpeechFromElement(
  container: HTMLElement | null,
  title?: string,
): ChapterizedSpeechQueue {
  const cleanTitle = (title || '').trim();
  if (!container) {
    return cleanTitle
      ? {
          segments: [cleanTitle],
          chapters: [{ index: 0, title: cleanTitle, startSegment: 0, endSegment: 0 }],
        }
      : { segments: [], chapters: [] };
  }

  const blocks = container.querySelectorAll('h1, h2, h3, h4, p, li, blockquote');
  const rawSections: Array<{ heading: string; isExplicitHeading: boolean; paragraphs: string[] }> = [];
  let current: { heading: string; isExplicitHeading: boolean; paragraphs: string[] } = {
    heading: cleanTitle || '导读',
    isExplicitHeading: false,
    paragraphs: [],
  };
  let explicitHeadingCount = 0;

  blocks.forEach((node) => {
    if (node.closest(CHAPTER_SKIP_SELECTOR)) return;
    if (node.tagName === 'BLOCKQUOTE' && node.querySelector('p')) return;
    if (node.tagName === 'LI' && node.querySelector('p')) return;

    const clone = node.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(CHAPTER_SKIP_SELECTOR).forEach((el) => el.remove());

    const text = (clone.textContent || '')
      .replace(/https?:\/\/\S+/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (text.length < 2) return;

    const isHeading = /^H[1-4]$/.test(node.tagName);
    if (isHeading) {
      if (current.paragraphs.length > 0 || current.isExplicitHeading) {
        rawSections.push(current);
      }
      explicitHeadingCount += 1;
      current = {
        heading: text,
        isExplicitHeading: true,
        paragraphs: [text],
      };
    } else {
      current.paragraphs.push(text);
    }
  });

  if (current.paragraphs.length > 0 || current.isExplicitHeading) {
    rawSections.push(current);
  }

  if (explicitHeadingCount === 0) {
    const flatBody = splitIntoSpeechSegments(
      rawSections.flatMap((s) => s.paragraphs).join('\n'),
    );
    const segments =
      cleanTitle && (flatBody.length === 0 || !flatBody[0].includes(cleanTitle))
        ? [cleanTitle, ...flatBody]
        : flatBody;
    return buildFallbackParagraphChapters(segments, title);
  }

  const segments: string[] = [];
  const chapters: ReaderSpeechChapter[] = [];

  for (const sec of rawSections) {
    const secSegments = splitIntoSpeechSegments(sec.paragraphs.join('\n'));
    if (secSegments.length === 0) continue;
    const startSegment = segments.length;
    segments.push(...secSegments);
    const endSegment = segments.length - 1;
    chapters.push({
      index: chapters.length,
      title: sec.heading,
      startSegment,
      endSegment,
    });
  }

  if (segments.length === 0) {
    return cleanTitle
      ? {
          segments: [cleanTitle],
          chapters: [{ index: 0, title: cleanTitle, startSegment: 0, endSegment: 0 }],
        }
      : { segments: [], chapters: [] };
  }

  if (cleanTitle && !segments[0].includes(cleanTitle)) {
    const shiftedChapters = chapters.map((c) => ({
      ...c,
      index: c.index + 1,
      startSegment: c.startSegment + 1,
      endSegment: c.endSegment + 1,
    }));
    return {
      segments: [cleanTitle, ...segments],
      chapters: [
        { index: 0, title: cleanTitle, startSegment: 0, endSegment: 0 },
        ...shiftedChapters,
      ],
    };
  }

  return { segments, chapters };
}

/**
 * 依据当前朗读分句索引反查所属章节下标（0-based；无章节返回 -1）。
 */
export function findChapterIndexForSegment(
  chapters: readonly ReaderSpeechChapter[],
  segmentIndex: number,
): number {
  if (!chapters || chapters.length === 0) return -1;
  const safeIdx = Math.max(0, Math.floor(Number.isFinite(segmentIndex) ? segmentIndex : 0));
  for (let i = 0; i < chapters.length; i += 1) {
    if (safeIdx >= chapters[i].startSegment && safeIdx <= chapters[i].endSegment) {
      return i;
    }
  }
  return safeIdx < chapters[0].startSegment ? 0 : chapters.length - 1;
}

/**
 * 计算「上一节 / 下一节」跳转目标，越界时返回 null 严防越界崩溃。
 */
export function computeTargetChapterJump(
  chapters: readonly ReaderSpeechChapter[],
  currentSegmentIndex: number,
  direction: 'prev' | 'next',
): { chapterIndex: number; segmentIndex: number } | null {
  if (!chapters || chapters.length <= 1) return null;
  const currentChapterIdx = findChapterIndexForSegment(chapters, currentSegmentIndex);
  if (currentChapterIdx < 0) return null;

  const targetChapterIdx =
    direction === 'prev' ? currentChapterIdx - 1 : currentChapterIdx + 1;
  if (targetChapterIdx < 0 || targetChapterIdx >= chapters.length) {
    return null;
  }

  return {
    chapterIndex: targetChapterIdx,
    segmentIndex: chapters[targetChapterIdx].startSegment,
  };
}

// ============================================================================
// 🍅 25m / 15m 深度精读番茄钟状态机（纯函数 + 本地专注记录）
// ============================================================================

export function createInitialPomodoroState(
  presetMinutes: PomodoroPresetMinutes = 25,
  initialStats?: { completedSessions?: number; totalFocusedMinutes?: number },
): PomodoroState {
  const safePreset: PomodoroPresetMinutes = presetMinutes === 15 ? 15 : 25;
  return {
    presetMinutes: safePreset,
    remainingSeconds: safePreset * 60,
    status: 'idle',
    completedSessions: Math.max(0, Math.floor(initialStats?.completedSessions ?? 0)),
    totalFocusedMinutes: Math.max(0, Math.floor(initialStats?.totalFocusedMinutes ?? 0)),
  };
}

export function startPomodoro(
  state: PomodoroState,
  presetMinutes?: PomodoroPresetMinutes,
): PomodoroState {
  if (presetMinutes !== undefined) {
    const safePreset: PomodoroPresetMinutes = presetMinutes === 15 ? 15 : 25;
    return {
      ...state,
      presetMinutes: safePreset,
      remainingSeconds: safePreset * 60,
      status: 'running',
    };
  }
  const nextRemaining =
    state.status === 'paused' && state.remainingSeconds > 0
      ? state.remainingSeconds
      : state.presetMinutes * 60;
  return {
    ...state,
    remainingSeconds: nextRemaining,
    status: 'running',
  };
}

export function pausePomodoro(state: PomodoroState): PomodoroState {
  if (state.status !== 'running') return state;
  return {
    ...state,
    status: 'paused',
  };
}

export function resetPomodoro(
  state: PomodoroState,
  presetMinutes?: PomodoroPresetMinutes,
): PomodoroState {
  const safePreset: PomodoroPresetMinutes =
    presetMinutes !== undefined
      ? presetMinutes === 15
        ? 15
        : 25
      : state.presetMinutes;
  return {
    ...state,
    presetMinutes: safePreset,
    remainingSeconds: safePreset * 60,
    status: 'idle',
  };
}

export function tickPomodoro(
  state: PomodoroState,
  elapsedSeconds = 1,
): { next: PomodoroState; justCompleted: boolean } {
  if (state.status !== 'running') {
    return { next: state, justCompleted: false };
  }
  const step = Math.max(1, Math.floor(Number.isFinite(elapsedSeconds) ? elapsedSeconds : 1));
  const remaining = Math.max(0, state.remainingSeconds - step);
  if (remaining === 0) {
    return {
      next: {
        ...state,
        remainingSeconds: 0,
        status: 'completed',
        completedSessions: state.completedSessions + 1,
        totalFocusedMinutes: state.totalFocusedMinutes + state.presetMinutes,
      },
      justCompleted: true,
    };
  }
  return {
    next: {
      ...state,
      remainingSeconds: remaining,
    },
    justCompleted: false,
  };
}

export function formatPomodoroClock(remainingSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(remainingSeconds) ? remainingSeconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function readFocusSessionRecords(): ReaderFocusRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(READER_FOCUS_LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is ReaderFocusRecord =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as ReaderFocusRecord).id === 'string' &&
          typeof (item as ReaderFocusRecord).docKey === 'string' &&
          ((item as ReaderFocusRecord).minutes === 25 || (item as ReaderFocusRecord).minutes === 15),
      )
      .slice(0, MAX_FOCUS_RECORDS);
  } catch {
    return [];
  }
}

export function recordCompletedFocusSession(entry: {
  docKey: string;
  title: string;
  minutes: PomodoroPresetMinutes;
  completedAt?: string;
}): ReaderFocusRecord[] {
  const safeMinutes: PomodoroPresetMinutes = entry.minutes === 15 ? 15 : 25;
  const nowIso = entry.completedAt || new Date().toISOString();
  const nextRecord: ReaderFocusRecord = {
    id: `focus_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    docKey: entry.docKey || 'unknown',
    title: (entry.title || '').trim() || '沉浸精读',
    minutes: safeMinutes,
    completedAt: nowIso,
  };
  const updated = [nextRecord, ...readFocusSessionRecords()].slice(0, MAX_FOCUS_RECORDS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(READER_FOCUS_LOG_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // 隐私模式或配额满时静默降级
    }
  }
  return updated;
}

export interface ReaderThemeClasses {
  pageBgClass: string;
  cardClass: string;
  proseSizeClass: string;
  proseThemeClass: string;
  headerBorderClass: string;
}

/**
 * 统一映射排版偏好（字号 + 纸张底色 + Zen 模式）为页面/卡片/正文 Tailwind 类名。
 */
export function getReaderThemeClasses(prefs: ReaderPreferences): ReaderThemeClasses {
  let proseSizeClass = '';
  if (prefs.fontSize === 'comfortable') {
    proseSizeClass =
      '[&_p]:!text-[16.5px] sm:[&_p]:!text-[17.5px] [&_p]:!leading-[1.95] [&_li]:!text-[16.5px] [&_li]:!leading-[1.9]';
  } else if (prefs.fontSize === 'large') {
    proseSizeClass =
      '[&_p]:!text-[18px] sm:[&_p]:!text-[19.5px] [&_p]:!leading-[2.05] [&_li]:!text-[18px] [&_li]:!leading-[1.95]';
  }

  if (prefs.paperTheme === 'sepia') {
    return {
      pageBgClass: 'bg-[#efe6d2] dark:bg-[#231d15] transition-colors duration-300',
      cardClass:
        '!bg-[#faf4e6] dark:!bg-[#2b241a] !border-[#dfd2b5] dark:!border-[#453a2a] text-[#352a1d] dark:text-[#ece1cc]',
      proseSizeClass,
      proseThemeClass:
        '!text-[#352a1d] dark:!text-[#ece1cc] [&_h1]:!text-[#261d12] dark:[&_h1]:!text-[#f7edd9] [&_h2]:!text-[#261d12] dark:[&_h2]:!text-[#f7edd9] [&_h3]:!text-[#2f2416] dark:[&_h3]:!text-[#f2e5cb] [&_p]:!text-[#3b2f21] dark:[&_p]:!text-[#e4d7be] [&_li]:!text-[#3b2f21] dark:[&_li]:!text-[#e4d7be] [&_strong]:!text-[#1f160d] dark:[&_strong]:!text-[#fff5e1] [&_blockquote]:!border-[#c9b386] [&_blockquote]:!bg-[#f2e8d1]/70 dark:[&_blockquote]:!bg-[#362d20]/80',
      headerBorderClass: '!border-[#e3d6ba] dark:!border-[#453a2a]',
    };
  }

  if (prefs.paperTheme === 'oled') {
    return {
      pageBgClass: '!bg-black transition-colors duration-300',
      cardClass: '!bg-[#050608] !border-zinc-800/90 text-zinc-100',
      proseSizeClass,
      proseThemeClass:
        'prose-invert !text-zinc-200 [&_h1]:!text-white [&_h2]:!text-white [&_h3]:!text-zinc-100 [&_p]:!text-zinc-200 [&_li]:!text-zinc-200 [&_strong]:!text-white [&_blockquote]:!border-zinc-700 [&_blockquote]:!bg-zinc-950',
      headerBorderClass: '!border-zinc-800/90',
    };
  }

  return {
    pageBgClass: 'bg-slate-50/70 dark:bg-slate-950 transition-colors duration-300',
    cardClass: 'bg-white dark:bg-slate-900/90 border-slate-200/80 dark:border-slate-800',
    proseSizeClass,
    proseThemeClass: '',
    headerBorderClass: 'border-slate-200/80 dark:border-slate-800',
  };
}

const FONT_OPTIONS: Array<{ value: ReaderFontSize; label: string; sample: string }> = [
  { value: 'standard', label: '标准', sample: 'A' },
  { value: 'comfortable', label: '舒朗', sample: 'A+' },
  { value: 'large', label: '大字', sample: 'A++' },
];

const PAPER_OPTIONS: Array<{
  value: ReaderPaperTheme;
  label: string;
  swatchClass: string;
}> = [
  {
    value: 'default',
    label: '极客默认',
    swatchClass: 'bg-gradient-to-br from-white to-slate-200 dark:from-slate-800 dark:to-slate-950 border-slate-300 dark:border-slate-600',
  },
  {
    value: 'sepia',
    label: '羊皮纸',
    swatchClass: 'bg-[#f6eed9] border-[#cfb98b]',
  },
  {
    value: 'oled',
    label: '纯黑 OLED',
    swatchClass: 'bg-black border-zinc-600',
  },
];

const ReaderStudioBar: React.FC<ReaderStudioBarProps> = ({
  docKey,
  title,
  proseContainerRef,
  fallbackMarkdown,
  prefs,
  onChangePrefs,
  zenMode,
  onToggleZen,
  noteCount,
  onOpenNotebook,
}) => {
  const { showToast } = useToast();
  const { effectiveLevel, allowSpringLayout } = useMotion();
  const isOff = effectiveLevel === 'off';
  const controllerRef = useRef<SpeechPodcastController | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [speech, setSpeech] = useState<SpeechReaderSnapshot>({
    supported: typeof window !== 'undefined' && 'speechSynthesis' in window,
    status: 'idle',
    currentIndex: 0,
    totalSegments: 0,
    rate: 1.0,
    progressPercent: 0,
    currentText: '',
    voiceName: null,
  });
  const [chapters, setChapters] = useState<ReaderSpeechChapter[]>([]);
  const [typoOpen, setTypoOpen] = useState(false);

  const [pomodoro, setPomodoro] = useState<PomodoroState>(() => {
    const records = readFocusSessionRecords();
    const totalFocusedMinutes = records.reduce((sum, r) => sum + r.minutes, 0);
    return createInitialPomodoroState(25, {
      completedSessions: records.length,
      totalFocusedMinutes,
    });
  });
  const lastHandledCompletedRef = useRef<number>(pomodoro.completedSessions);

  // 初始化播客控制器并在卸载/切换文档时彻底 cancel() 清理资源
  useEffect(() => {
    setChapters([]);
    const ctrl = new SpeechPodcastController();
    controllerRef.current = ctrl;
    const unsub = ctrl.subscribe((snap) => setSpeech(snap));
    return () => {
      unsub();
      ctrl.destroy();
      controllerRef.current = null;
    };
  }, [docKey]);

  // 番茄钟运行态每秒递减
  useEffect(() => {
    if (pomodoro.status !== 'running') return;
    const timer = window.setInterval(() => {
      setPomodoro((prev) => tickPomodoro(prev, 1).next);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [pomodoro.status]);

  // 番茄钟自然到点：持久化本次专注时长并温和 Toast 提醒（避开 StrictMode updater 副作用重复）
  useEffect(() => {
    if (pomodoro.completedSessions <= lastHandledCompletedRef.current) return;
    lastHandledCompletedRef.current = pomodoro.completedSessions;
    const records = recordCompletedFocusSession({
      docKey,
      title,
      minutes: pomodoro.presetMinutes,
    });
    const totalMins = records.reduce((sum, r) => sum + r.minutes, 0);
    const modeLabel = pomodoro.presetMinutes === 25 ? '深度精读' : '速读聚焦';
    showToast(
      `🍅 已完成 ${pomodoro.presetMinutes} 分钟${modeLabel}！累计专注 ${totalMins} 分钟，稍微歇息一下吧`,
      'success',
    );
  }, [docKey, pomodoro.completedSessions, pomodoro.presetMinutes, showToast, title]);

  // 全局快捷键：Alt+Z 开关 Zen 模式，Escape 退出弹窗
  useEffect(() => {
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.altKey && !ev.ctrlKey && !ev.metaKey && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        onToggleZen();
        return;
      }
      if (ev.key === 'Escape' && typoOpen) {
        setTypoOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onToggleZen, typoOpen]);

  // 点击外部关闭排版弹窗
  useEffect(() => {
    if (!typoOpen) return;
    const handleClickOutside = (ev: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(ev.target as Node)) {
        setTypoOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [typoOpen]);

  const ensureSegmentsLoaded = useCallback((): boolean => {
    const ctrl = controllerRef.current;
    if (!ctrl) return false;
    if (ctrl.getSnapshot().totalSegments > 0 && chapters.length > 0) return true;

    let queue = extractChapterizedSpeechFromElement(proseContainerRef.current, title);
    if (queue.segments.length <= 1 && fallbackMarkdown) {
      queue = extractChapterizedSpeechFromMarkdown(fallbackMarkdown, title);
    }
    if (queue.segments.length === 0) return false;
    setChapters(queue.chapters);
    ctrl.setSegments(queue.segments);
    return true;
  }, [chapters.length, fallbackMarkdown, proseContainerRef, title]);

  const handleTogglePlay = () => {
    const ctrl = controllerRef.current;
    if (!ctrl || !speech.supported) return;
    if (speech.status === 'idle') {
      if (!ensureSegmentsLoaded()) return;
      ctrl.play(0);
    } else {
      ctrl.togglePlay();
    }
  };

  const currentChapterIndex = useMemo(
    () => findChapterIndexForSegment(chapters, speech.currentIndex),
    [chapters, speech.currentIndex],
  );

  const currentChapter =
    currentChapterIndex >= 0 && currentChapterIndex < chapters.length
      ? chapters[currentChapterIndex]
      : null;

  const handleJumpChapter = (direction: 'prev' | 'next') => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    const target = computeTargetChapterJump(chapters, speech.currentIndex, direction);
    if (!target) return;
    ctrl.play(target.segmentIndex);
  };

  const handleStartPomodoroPreset = (minutes: PomodoroPresetMinutes) => {
    setPomodoro((prev) => startPomodoro(prev, minutes));
    showToast(
      `🍅 已开启 ${minutes} 分钟${minutes === 25 ? '深度精读' : '速读聚焦'}番茄钟`,
      'info',
    );
  };

  const handleTogglePomodoroPause = () => {
    setPomodoro((prev) =>
      prev.status === 'running' ? pausePomodoro(prev) : startPomodoro(prev),
    );
  };

  const handleResetPomodoro = () => {
    setPomodoro((prev) => resetPomodoro(prev));
  };

  const isAudioActive = speech.status === 'playing' || speech.status === 'paused';
  const isPomodoroActive = pomodoro.status === 'running' || pomodoro.status === 'paused';

  const surfaceTone = useMemo(() => {
    if (prefs.paperTheme === 'oled') {
      return 'bg-zinc-950/90 border-zinc-800/90 text-zinc-200';
    }
    if (prefs.paperTheme === 'sepia') {
      return 'bg-[#f4ebd6]/90 dark:bg-[#332a1e]/90 border-[#dfd1b2] dark:border-[#4b3e2d] text-[#3a2f22] dark:text-[#ece1cc]';
    }
    return 'bg-slate-50/90 dark:bg-slate-950/75 border-slate-200/80 dark:border-slate-800 text-slate-700 dark:text-slate-200';
  }, [prefs.paperTheme]);

  const btnBase =
    'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 whitespace-nowrap';

  const btnNeutral =
    prefs.paperTheme === 'oled'
      ? 'border-zinc-800 bg-zinc-900/90 text-zinc-200 hover:border-zinc-700 hover:text-white'
      : prefs.paperTheme === 'sepia'
        ? 'border-[#d8c8a6] dark:border-[#514330] bg-[#fbf6ea] dark:bg-[#2a2218] text-[#443625] dark:text-[#ebdfc8] hover:border-[#bfa777]'
        : 'border-slate-200/85 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-primary-300 dark:hover:border-primary-500/50 hover:text-primary-600 dark:hover:text-primary-400';

  const btnActive =
    'border-primary-400/80 dark:border-primary-500/60 bg-primary-50 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300';

  const pomodoroActiveTone =
    prefs.paperTheme === 'oled'
      ? 'border-rose-500/50 bg-rose-950/40 text-rose-200'
      : 'border-rose-300/85 dark:border-rose-500/45 bg-rose-50/90 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300';

  return (
    <div
      data-quote-ignore="true"
      aria-label="沉浸式科研阅读工作室"
      className={`relative rounded-xl border px-3 py-2.5 sm:px-3.5 transition-colors ${surfaceTone}`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 rounded-[inherit] overflow-hidden"
      >
        <LiquidGlassSurface
          cornerRadius={12}
          disabled={prefs.paperTheme !== 'default'}
          className="w-full h-full rounded-[inherit] opacity-85"
          innerClassName="w-full h-full"
        >
          <div className="w-full h-full" />
        </LiquidGlassSurface>
      </div>
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
        {/* 左侧：分章节神经播客伴读控制器 + 番茄深读专注舱 */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={handleTogglePlay}
            disabled={!speech.supported}
            data-tts-action="toggle-play"
            title={
              !speech.supported
                ? '当前浏览器不支持 Web Speech 语音合成'
                : speech.status === 'playing'
                  ? '暂停播客伴读'
                  : '开启分章节播客伴读（自动跳过代码与 LaTeX 公式）'
            }
            className={`${btnBase} ${
              isAudioActive ? btnActive : btnNeutral
            } disabled:opacity-45 disabled:cursor-not-allowed`}
          >
            {speech.status === 'playing' ? (
              <Pause className="w-3.5 h-3.5 shrink-0" />
            ) : isAudioActive ? (
              <Play className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Headphones className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>
              {speech.status === 'playing'
                ? '暂停伴读'
                : speech.status === 'paused'
                  ? '继续伴读'
                  : '播客伴读'}
            </span>
          </button>

          {isAudioActive && (
            <div className="inline-flex flex-wrap items-center gap-1 max-w-full">
              <button
                type="button"
                onClick={() => handleJumpChapter('prev')}
                disabled={currentChapterIndex <= 0}
                data-tts-action="prev-chapter"
                title="跳至上一节开头"
                aria-label="上一节"
                className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg border text-[11px] font-medium transition-colors disabled:opacity-35 whitespace-nowrap ${btnNeutral}`}
              >
                <SkipBack className="w-3 h-3 shrink-0" />
                <span>上一节</span>
              </button>
              <button
                type="button"
                onClick={() => handleJumpChapter('next')}
                disabled={currentChapterIndex < 0 || currentChapterIndex >= chapters.length - 1}
                data-tts-action="next-chapter"
                title="跳至下一节开头"
                aria-label="下一节"
                className={`inline-flex items-center gap-1 h-7 px-2 rounded-lg border text-[11px] font-medium transition-colors disabled:opacity-35 whitespace-nowrap ${btnNeutral}`}
              >
                <span>下一节</span>
                <SkipForward className="w-3 h-3 shrink-0" />
              </button>
              {chapters.length > 0 && currentChapterIndex >= 0 && (
                <span
                  data-tts-chapter-progress="true"
                  className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-primary-50/90 dark:bg-primary-500/15 border border-primary-200/70 dark:border-primary-500/30 text-[11px] font-mono tabular-nums text-primary-700 dark:text-primary-300 whitespace-nowrap"
                  title={currentChapter ? `当前章节：${currentChapter.title}` : '当前章节进度'}
                >
                  第 {currentChapterIndex + 1} / {chapters.length} 节
                </span>
              )}
              <button
                type="button"
                onClick={() => controllerRef.current?.cycleRate()}
                data-tts-action="cycle-rate"
                title={`切换倍速（可选 ${SPEECH_RATES.map((r) => `${r}x`).join(' / ')}）`}
                aria-label="切换朗读倍速"
                className={`inline-flex items-center justify-center h-7 px-2 rounded-lg border font-mono text-[11px] tabular-nums transition-colors ${btnNeutral}`}
              >
                {speech.rate}x
              </button>
              <span
                className="inline-flex items-center gap-1.5 h-7 px-2 rounded-lg bg-slate-200/60 dark:bg-slate-800/80 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300"
                title={speech.voiceName ? `语音引擎：${speech.voiceName}` : '朗读进度'}
              >
                <span>{speech.progressPercent}%</span>
                <span className="opacity-60">
                  {speech.currentIndex + 1}/{speech.totalSegments}
                </span>
              </span>
              <button
                type="button"
                onClick={() => controllerRef.current?.stop()}
                data-tts-action="stop"
                title="停止播读"
                aria-label="停止播读"
                className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border transition-colors ${btnNeutral}`}
              >
                <Square className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* 🍅 25m / 15m 深度精读番茄钟专注胶囊 */}
          <div
            data-pomodoro-capsule="true"
            className="inline-flex flex-wrap items-center gap-1 max-w-full"
          >
            {isPomodoroActive ? (
              <div
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-xs font-medium ${pomodoroActiveTone}`}
              >
                <span aria-hidden="true">🍅</span>
                <span
                  data-pomodoro-clock="true"
                  className="inline-flex items-center font-mono text-xs font-semibold tabular-nums"
                >
                  <RollingNumber
                    value={Math.floor(Math.max(0, pomodoro.remainingSeconds) / 60)}
                    format={{ minimumIntegerDigits: 2, useGrouping: false }}
                  />
                  <span>:</span>
                  <RollingNumber
                    value={Math.max(0, pomodoro.remainingSeconds) % 60}
                    format={{ minimumIntegerDigits: 2, useGrouping: false }}
                  />
                </span>
                <span className="text-[10px] opacity-80 hidden sm:inline">
                  {pomodoro.presetMinutes === 25 ? '精读' : '速读'}
                </span>
                <button
                  type="button"
                  onClick={handleTogglePomodoroPause}
                  data-pomodoro-toggle="true"
                  title={pomodoro.status === 'running' ? '暂停番茄钟' : '继续番茄钟'}
                  aria-label={pomodoro.status === 'running' ? '暂停番茄钟' : '继续番茄钟'}
                  className="inline-flex items-center justify-center w-5 h-5 rounded hover:bg-rose-200/60 dark:hover:bg-rose-500/25 transition-colors"
                >
                  {pomodoro.status === 'running' ? (
                    <Pause className="w-3 h-3" />
                  ) : (
                    <Play className="w-3 h-3" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleResetPomodoro}
                  data-pomodoro-reset="true"
                  title="重置番茄钟"
                  aria-label="重置番茄钟"
                  className="inline-flex items-center justify-center w-5 h-5 rounded hover:bg-rose-200/60 dark:hover:bg-rose-500/25 transition-colors"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => handleStartPomodoroPreset(25)}
                  data-pomodoro-start="25"
                  title="一键启动 25 分钟深度精读番茄钟（到点温和提醒并记录专注时长）"
                  className={`${btnBase} ${btnNeutral}`}
                >
                  <Clock className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                  <span>25m 精读</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStartPomodoroPreset(15)}
                  data-pomodoro-start="15"
                  title="一键启动 15 分钟速读专注倒计时"
                  className={`${btnBase} ${btnNeutral}`}
                >
                  <span>15m 速读</span>
                </button>
                {pomodoro.totalFocusedMinutes > 0 && (
                  <span
                    data-pomodoro-total-minutes={pomodoro.totalFocusedMinutes}
                    className="inline-flex items-center rounded-md bg-rose-50/80 dark:bg-rose-500/10 border border-rose-200/70 dark:border-rose-500/25 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-rose-700 dark:text-rose-300 whitespace-nowrap"
                    title={`已完成 ${pomodoro.completedSessions} 个精读番茄钟`}
                  >
                    🍅 {pomodoro.totalFocusedMinutes}m
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {/* 右侧：排版工作室 + Zen 专注 + 随文研究笔记 */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* 排版设置弹窗 */}
          <div ref={popoverRef} className="relative">
            <button
              type="button"
              onClick={() => setTypoOpen((prev) => !prev)}
              aria-expanded={typoOpen}
              aria-haspopup="dialog"
              className={`${btnBase} ${
                typoOpen || prefs.fontSize !== 'standard' || prefs.paperTheme !== 'default'
                  ? btnActive
                  : btnNeutral
              }`}
            >
              <Type className="w-3.5 h-3.5 shrink-0" />
              <span>排版</span>
            </button>

            <AnimatePresence>
            {typoOpen && (
              <m.div
                key="reader-typo-popover"
                role="dialog"
                aria-label="阅读排版与纸张底色设置"
                initial={isOff ? false : { opacity: 0, y: -6, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={isOff ? undefined : { opacity: 0, y: -4, scale: 0.97, transition: { duration: 0.12, ease: EASE_EDITORIAL } }}
                transition={isOff ? { duration: 0 } : SPRING_PANEL}
                className="absolute right-0 mt-2 w-64 z-50 origin-top-right"
              >
                <LiquidGlassSurface
                  cornerRadius={12}
                  className="rounded-xl border border-slate-200/90 dark:border-slate-700/90 shadow-xl text-slate-800 dark:text-slate-100"
                  innerClassName="relative z-10 p-3.5 space-y-3.5"
                >
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">
                      正文字号
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {FONT_OPTIONS.map((opt) => {
                        const active = prefs.fontSize === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => onChangePrefs({ ...prefs, fontSize: opt.value })}
                            className={`relative flex flex-col items-center justify-center rounded-lg border py-1.5 text-xs transition-colors ${
                              active
                                ? 'border-transparent text-primary-700 dark:text-primary-300 font-semibold'
                                : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {active && (
                              <m.span
                                layoutId={allowSpringLayout ? 'reader-font-size-pill' : undefined}
                                transition={isOff ? { duration: 0 } : SPRING_TABS}
                                aria-hidden="true"
                                className="absolute inset-0 rounded-lg border border-primary-500 bg-primary-50 dark:bg-primary-500/15"
                              />
                            )}
                            <span className="relative z-10 font-mono text-[11px] opacity-80">{opt.sample}</span>
                            <span className="relative z-10">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2">
                      阅读纸张底色
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {PAPER_OPTIONS.map((opt) => {
                        const active = prefs.paperTheme === opt.value;
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => onChangePrefs({ ...prefs, paperTheme: opt.value })}
                            className={`relative flex flex-col items-center gap-1.5 rounded-lg border py-2 px-1 text-[11px] transition-colors ${
                              active
                                ? 'border-transparent text-primary-700 dark:text-primary-300 font-semibold'
                                : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {active && (
                              <m.span
                                layoutId={allowSpringLayout ? 'reader-paper-theme-pill' : undefined}
                                transition={isOff ? { duration: 0 } : SPRING_TABS}
                                aria-hidden="true"
                                className="absolute inset-0 rounded-lg border border-primary-500 bg-primary-50/70 dark:bg-primary-500/15"
                              />
                            )}
                            <span className={`relative z-10 w-5 h-5 rounded-full border ${opt.swatchClass}`} />
                            <span className="relative z-10">{opt.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </LiquidGlassSurface>
              </m.div>
            )}
            </AnimatePresence>
          </div>

          {/* Zen 专注模式 */}
          <button
            type="button"
            onClick={onToggleZen}
            aria-pressed={zenMode}
            title="切换 Zen 沉浸专注阅读模式（快捷键 Alt+Z）"
            className={`${btnBase} ${zenMode ? btnActive : btnNeutral}`}
          >
            {zenMode ? (
              <Minimize2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{zenMode ? '退出专注' : '专注模式'}</span>
            <kbd className="hidden sm:inline-block rounded bg-slate-100 dark:bg-slate-800 px-1 py-0.5 font-mono text-[10px] text-slate-400 dark:text-slate-500">
              Alt+Z
            </kbd>
          </button>

          {/* 随文研究笔记抽屉触发器 */}
          <button
            type="button"
            onClick={onOpenNotebook}
            title="打开本文研究笔记、SM-2 闪卡锻造与 Obsidian 导出抽屉"
            className={`${btnBase} ${noteCount > 0 ? btnActive : btnNeutral}`}
          >
            <BookMarked className="w-3.5 h-3.5 shrink-0" />
            <span>研究笔记</span>
            <span className="rounded-full bg-slate-200/80 dark:bg-slate-800 px-1.5 py-0.2 font-mono text-[11px] tabular-nums">
              {noteCount}
            </span>
          </button>
        </div>
      </div>

      {/* 伴读实时进度条 + 当前章节标题与朗读句预览 */}
      {isAudioActive && speech.totalSegments > 0 && (
        <div className="relative z-10 mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1.5">
          <div className="h-1 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-primary-500 transition-all duration-300"
              style={{ width: `${speech.progressPercent}%` }}
            />
          </div>
          {speech.currentText && (
            <p className="text-[11px] leading-5 text-slate-500 dark:text-slate-400 line-clamp-1">
              <span className="font-medium text-primary-600 dark:text-primary-400 mr-1.5">
                {speech.status === 'playing' ? '正在朗读' : '已暂停'}
                {currentChapter ? ` · ${currentChapter.title}` : ''}
              </span>
              {speech.currentText}
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export default ReaderStudioBar;
