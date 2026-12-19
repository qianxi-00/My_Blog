import React from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Heart, Sparkles } from 'lucide-react';
import { Prompt, PromptCategory } from '../../api/prompts';
import { formatCompactNumber } from '../../utils/helpers';
import { CardSkeleton } from '../Skeleton';
import { PROMPT_CATEGORIES } from './types';

export interface GroupedPromptsBucket {
  key: PromptCategory;
  label: string;
  desc: string;
  items: Prompt[];
}

interface PromptsDomainSectionProps {
  loading: boolean;
  totalPromptsCount: number;
  promptCategoryFilter: PromptCategory | 'All';
  promptCategoryCounts: Record<PromptCategory, number>;
  groupedPrompts: GroupedPromptsBucket[];
  copiedPromptId: number | null;
  onSelectCategory: (cat: PromptCategory | 'All') => void;
  onCopyPrompt: (prompt: Prompt, e: React.MouseEvent) => void;
}

export const PromptsDomainSection: React.FC<PromptsDomainSectionProps> = React.memo(
  ({
    loading,
    totalPromptsCount,
    promptCategoryFilter,
    promptCategoryCounts,
    groupedPrompts,
    copiedPromptId,
    onSelectCategory,
    onCopyPrompt,
  }) => {
    return (
      <section className="space-y-4 min-w-0">
        {/* 7 分类快捷筛选 */}
        <div className="flex items-center gap-1.5 max-w-full overflow-x-auto pb-1 custom-scrollbar">
          <button
            type="button"
            onClick={() => onSelectCategory('All')}
            className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors tabular-nums ${
              promptCategoryFilter === 'All'
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            全部分类 ({totalPromptsCount})
          </button>
          {PROMPT_CATEGORIES.map((cat) => {
            const active = promptCategoryFilter === cat.key;
            const count = promptCategoryCounts[cat.key];
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => onSelectCategory(cat.key)}
                className={`shrink-0 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors tabular-nums ${
                  active
                    ? 'bg-sky-50 text-sky-700 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {cat.label} ({count})
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
            <CardSkeleton />
          </div>
        ) : groupedPrompts.length === 0 ? (
          <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 text-center">
            <Sparkles className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              没有找到匹配的 Prompt 提示词
            </p>
          </div>
        ) : (
          <div className="space-y-5">
            {groupedPrompts.map((group) => (
              <div
                key={group.key}
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
              >
                <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {group.label}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 dark:text-slate-500">
                      {group.key}
                    </span>
                    <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400">
                      · {group.desc}
                    </span>
                  </div>
                  <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300 tabular-nums shrink-0">
                    {group.items.length} 条
                  </span>
                </div>

                <div className="p-3 sm:p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
                  {group.items.map((prompt) => {
                    const copied = copiedPromptId === prompt.id;
                    const usage = prompt.use_count ?? prompt.usage_count ?? 0;
                    return (
                      <div
                        key={prompt.id}
                        className="cv-auto-compact min-w-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700 p-4 flex flex-col justify-between gap-3 transition-colors"
                      >
                        <div className="space-y-1.5">
                          <Link
                            to={`/prompts/${prompt.id}`}
                            className="block text-sm font-semibold text-slate-900 dark:text-white hover:text-sky-600 dark:hover:text-sky-400 transition-colors line-clamp-1"
                          >
                            {prompt.title}
                          </Link>
                          <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed">
                            {prompt.description || prompt.content}
                          </p>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200/60 dark:border-slate-800/80">
                          <div className="flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            <span className="inline-flex items-center gap-1">
                              <Copy className="w-3 h-3" />
                              {formatCompactNumber(usage)} 次使用
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Heart className="w-3 h-3" />
                              {formatCompactNumber(prompt.like_count)}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => onCopyPrompt(prompt, e)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                                copied
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200/80 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                              }`}
                            >
                              {copied ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  已复制
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  复制
                                </>
                              )}
                            </button>
                            <Link
                              to={`/prompts/${prompt.id}`}
                              className="px-2.5 py-1 rounded-lg text-xs font-medium text-sky-700 dark:text-sky-300 bg-sky-50/70 dark:bg-sky-500/10 hover:bg-sky-100/80 dark:hover:bg-sky-500/20 transition-colors"
                            >
                              详情
                            </Link>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    );
  },
);

PromptsDomainSection.displayName = 'PromptsDomainSection';
