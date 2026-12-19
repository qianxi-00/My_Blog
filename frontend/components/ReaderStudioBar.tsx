import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Headphones,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Square,
  Type,
} from 'lucide-react';
import {
  ReaderFontSize,
  ReaderPaperTheme,
  ReaderPreferences,
} from '../utils/readerNotes';
import {
  extractSpeechSegmentsFromElement,
  extractSpeechSegmentsFromMarkdown,
  SPEECH_RATES,
  SpeechPodcastController,
  SpeechReaderSnapshot,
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
  const [typoOpen, setTypoOpen] = useState(false);

  // 初始化播客控制器并在卸载/切换文档时彻底 cancel() 清理资源
  useEffect(() => {
    const ctrl = new SpeechPodcastController();
    controllerRef.current = ctrl;
    const unsub = ctrl.subscribe((snap) => setSpeech(snap));
    return () => {
      unsub();
      ctrl.destroy();
      controllerRef.current = null;
    };
  }, [docKey]);

  // 全局快捷键：Alt+Z 开关 Zen 模式，Escape 退出 Zen（未聚焦输入框时）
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
    if (ctrl.getSnapshot().totalSegments > 0) return true;

    let segments = extractSpeechSegmentsFromElement(proseContainerRef.current, title);
    if (segments.length <= 1 && fallbackMarkdown) {
      segments = extractSpeechSegmentsFromMarkdown(fallbackMarkdown, title);
    }
    if (segments.length === 0) return false;
    ctrl.setSegments(segments);
    return true;
  }, [fallbackMarkdown, proseContainerRef, title]);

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

  const isAudioActive = speech.status === 'playing' || speech.status === 'paused';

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

  return (
    <div
      data-quote-ignore="true"
      aria-label="沉浸式科研阅读工作室"
      className={`rounded-xl border px-3 py-2.5 sm:px-3.5 transition-colors ${surfaceTone}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* 左侧：神经网络播客伴读控制器 */}
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <button
            type="button"
            onClick={handleTogglePlay}
            disabled={!speech.supported}
            title={
              !speech.supported
                ? '当前浏览器不支持 Web Speech 语音合成'
                : speech.status === 'playing'
                  ? '暂停播客伴读'
                  : '开启播客伴读（自动跳过代码与 LaTeX 公式）'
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
            <div className="inline-flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => controllerRef.current?.prev()}
                disabled={speech.currentIndex <= 0}
                title="上一段"
                aria-label="上一段"
                className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border transition-colors disabled:opacity-35 ${btnNeutral}`}
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => controllerRef.current?.next()}
                disabled={speech.currentIndex >= speech.totalSegments - 1}
                title="下一段"
                aria-label="下一段"
                className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border transition-colors disabled:opacity-35 ${btnNeutral}`}
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => controllerRef.current?.cycleRate()}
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
                title="停止播读"
                aria-label="停止播读"
                className={`inline-flex items-center justify-center w-7 h-7 rounded-lg border transition-colors ${btnNeutral}`}
              >
                <Square className="w-3 h-3" />
              </button>
            </div>
          )}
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

            {typoOpen && (
              <div
                role="dialog"
                aria-label="阅读排版与纸张底色设置"
                className="absolute right-0 mt-2 w-64 rounded-xl border border-slate-200/90 dark:border-slate-700/90 bg-white dark:bg-slate-900 shadow-xl p-3.5 z-50 text-slate-800 dark:text-slate-100 space-y-3.5"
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
                          className={`flex flex-col items-center justify-center rounded-lg border py-1.5 text-xs transition-colors ${
                            active
                              ? 'border-primary-500 bg-primary-50 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 font-semibold'
                              : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className="font-mono text-[11px] opacity-80">{opt.sample}</span>
                          <span>{opt.label}</span>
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
                          className={`flex flex-col items-center gap-1.5 rounded-lg border py-2 px-1 text-[11px] transition-colors ${
                            active
                              ? 'border-primary-500 bg-primary-50/70 dark:bg-primary-500/15 text-primary-700 dark:text-primary-300 font-semibold'
                              : 'border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          <span className={`w-5 h-5 rounded-full border ${opt.swatchClass}`} />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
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
            title="打开本文研究笔记与 Obsidian 导出抽屉"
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

      {/* 伴读实时进度条 + 当前朗读句预览 */}
      {isAudioActive && speech.totalSegments > 0 && (
        <div className="mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-800/80 space-y-1.5">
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
