import React from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';
import { ReworkMode } from '../../api/adminOps';
import { ReworkModalTarget } from './pipelineUtils';

interface ReworkModalProps {
  target: ReworkModalTarget | null;
  mode: ReworkMode;
  instruction: string;
  submitting: boolean;
  onModeChange: (mode: ReworkMode) => void;
  onInstructionChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}

const ReworkModal: React.FC<ReworkModalProps> = React.memo(
  ({
    target,
    mode,
    instruction,
    submitting,
    onModeChange,
    onInstructionChange,
    onClose,
    onSubmit,
  }) => {
    if (!target) return null;

    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-xs p-4"
        onClick={() => !submitting && onClose()}
      >
        <div
          className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
                发起返稿回炉精修
              </div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                {target.title}
              </p>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                精修策略
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onModeChange('admin_polish')}
                  className={`text-left rounded-xl border p-3 transition-colors ${
                    mode === 'admin_polish'
                      ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-500/10'
                      : 'border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    返稿精修（保留骨架升级）
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    保留现有结构与草稿，定向补足例题/图表并冲击 ≥85 分
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onModeChange('admin_full_rework')}
                  className={`text-left rounded-xl border p-3 transition-colors ${
                    mode === 'admin_full_rework'
                      ? 'border-amber-500 bg-amber-50/70 dark:bg-amber-500/10'
                      : 'border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    彻底回炉（重调研重写）
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    从原始选题重跑完整 Agentic 写作流水线并覆盖/发布
                  </div>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                定向修改要求（可选）
              </label>
              <textarea
                rows={3}
                value={instruction}
                onChange={(e) => onInstructionChange(e.target.value)}
                placeholder="例如：补充一个可手算的数值推演样例、消除重复段落、替换掉报错配图…"
                className="w-full rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200/90 dark:border-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:border-sky-500"
              />
            </div>

            <div className="rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 px-3 py-2 text-[11px] text-slate-500 dark:text-slate-400">
              入队后将以最高优先级（P10）插队执行；若单次未过 85 分将默认自动重试 3 次，遇上游 HTTP 403 将自动切号重试。
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-8 px-3 rounded-lg border border-slate-200/80 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              取消
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={onSubmit}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold disabled:opacity-50 transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {submitting ? '正在入队…' : '确认送入精修队列'}
            </button>
          </div>
        </div>
      </div>
    );
  }
);

ReworkModal.displayName = 'ReworkModal';
export default ReworkModal;
