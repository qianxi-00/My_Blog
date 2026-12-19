import React from 'react';
import { Sparkles, ArrowUpRight, Compass } from 'lucide-react';
import { ContextPromptSet } from './contextPrompts';
import { PetTheme } from './petConfig';

interface PetContextStartersProps {
  starterSet: ContextPromptSet;
  theme: PetTheme;
  mode: 'empty' | 'strip';
  disabled?: boolean;
  onSelectPrompt: (prompt: string) => void;
}

/**
 * 路由与文章感知的动态推荐追问胶囊：
 * - empty：空对话态展示 3 条完整极客提问卡片（带当前场景与文章标题提示）
 * - strip：已有对话时在输入框上方展示极简紧凑横向快捷追问条
 */
export const PetContextStarters: React.FC<PetContextStartersProps> = ({
  starterSet,
  theme,
  mode,
  disabled = false,
  onSelectPrompt,
}) => {
  const isCute = theme.id === 'cute';

  if (mode === 'strip') {
    return (
      <div
        data-testid="pet-quick-prompt-strip"
        className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar"
        aria-label="当前页面快捷追问"
      >
        <span
          className={`inline-flex items-center gap-1 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium border ${
            isCute
              ? 'bg-rose-50/90 text-rose-600 border-rose-200/80 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/25'
              : 'bg-slate-100/90 text-slate-600 border-slate-200/80 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700/80'
          }`}
          title={
            starterSet.articleTitle
              ? `当前感知：${starterSet.articleTitle}`
              : `当前场景：${starterSet.sceneLabel}`
          }
        >
          <Compass className="w-2.5 h-2.5 shrink-0" />
          <span>{starterSet.sceneLabel}</span>
        </span>

        {starterSet.prompts.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelectPrompt(item.prompt)}
            title={item.prompt}
            className={`shrink-0 max-w-[210px] truncate rounded-full px-2.5 py-1 text-[11px] font-medium border transition-all disabled:opacity-45 cursor-pointer ${
              isCute
                ? 'bg-white/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-rose-200/70 dark:border-slate-700/80 hover:border-rose-400 hover:text-rose-600 dark:hover:border-rose-400/70 dark:hover:text-rose-300'
                : 'bg-white/90 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700/80 hover:border-sky-400 hover:text-sky-600 dark:hover:border-sky-500/70 dark:hover:text-sky-300'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
    );
  }

  return (
    <div
      data-testid="pet-context-starters"
      className={`mt-2 rounded-xl border p-2.5 space-y-2 ${
        isCute
          ? 'bg-white/80 dark:bg-slate-800/60 border-rose-100/90 dark:border-rose-500/20'
          : 'bg-white/80 dark:bg-slate-800/60 border-slate-200/80 dark:border-slate-700/70'
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles
            className={`w-3.5 h-3.5 shrink-0 ${isCute ? 'text-rose-500' : 'text-sky-500'}`}
          />
          <span className="font-semibold text-slate-700 dark:text-slate-200 shrink-0">
            {starterSet.sceneLabel} · 智能追问
          </span>
        </div>
        {starterSet.articleTitle && (
          <span
            className="truncate text-[10px] text-slate-400 dark:text-slate-400 max-w-[55%]"
            title={starterSet.articleTitle}
          >
            《{starterSet.articleTitle}》
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-1.5">
        {starterSet.prompts.map((item) => (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            onClick={() => onSelectPrompt(item.prompt)}
            data-testid={`starter-prompt-${item.id}`}
            className={`group w-full text-left rounded-lg border px-2.5 py-2 transition-all disabled:opacity-45 cursor-pointer flex items-start justify-between gap-2 ${
              isCute
                ? 'bg-rose-50/45 dark:bg-slate-900/50 border-rose-100 dark:border-slate-700/70 hover:bg-rose-50 dark:hover:bg-rose-500/10 hover:border-rose-300 dark:hover:border-rose-500/40'
                : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200/75 dark:border-slate-700/70 hover:bg-sky-50/60 dark:hover:bg-sky-500/10 hover:border-sky-300 dark:hover:border-sky-500/40'
            }`}
          >
            <div className="min-w-0 space-y-0.5">
              <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 group-hover:text-slate-950 dark:group-hover:text-white">
                {item.label}
              </div>
              <div className="text-[11px] leading-snug text-slate-500 dark:text-slate-400 line-clamp-2">
                {item.prompt}
              </div>
            </div>
            <ArrowUpRight className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400 group-hover:text-primary-500 transition-colors" />
          </button>
        ))}
      </div>
    </div>
  );
};
