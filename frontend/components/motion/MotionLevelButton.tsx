import React, { useId } from 'react';
import * as m from 'motion/react-m';
import { CircleOff, Sparkles, Zap } from 'lucide-react';
import {
  useMotion,
  type EffectiveMotionLevel,
  type MotionPreference,
} from '../../contexts/MotionContext';
import { SPRING_TABS } from '../../utils/motionTokens';

const LEVEL_META: Record<
  EffectiveMotionLevel,
  {
    label: string;
    shortLabel: string;
    desc: string;
    dotClass: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  full: {
    label: '全效动效',
    shortLabel: '全效',
    desc: '启用弹簧交互、光学液态玻璃与环境光效',
    dotClass: 'bg-sky-500',
    Icon: Sparkles,
  },
  lite: {
    label: '精简动效',
    shortLabel: '精简',
    desc: '保留弹簧反馈，暂停背景光效与折射滤镜',
    dotClass: 'bg-amber-500',
    Icon: Zap,
  },
  off: {
    label: '关闭动效',
    shortLabel: '关闭',
    desc: '零动画瞬时响应（适配减少动态偏好）',
    dotClass: 'bg-slate-400 dark:bg-slate-500',
    Icon: CircleOff,
  },
};

export interface MotionLevelButtonProps {
  className?: string;
  testId?: string;
}

/**
 * 顶栏紧凑型动效档位切换按钮（w-9 h-9，与暗黑模式切换按钮视觉对齐）。
 * 点击或按 Alt+M 在「全效 → 精简 → 关闭」间循环切换。
 */
export const MotionLevelButton: React.FC<MotionLevelButtonProps> = ({
  className = '',
  testId = 'motion-level-toggle',
}) => {
  const { effectiveLevel, preference, cycleMotionLevel } = useMotion();
  const meta = LEVEL_META[effectiveLevel];
  const Icon = meta.Icon;
  const suffix = preference === 'auto' ? '（自动）' : '';
  const titleText = `动效档位：${meta.label}${suffix} — 点击或按 Alt+M 切换`;

  return (
    <button
      type="button"
      onClick={cycleMotionLevel}
      data-testid={testId}
      data-motion-level={effectiveLevel}
      title={titleText}
      aria-label={titleText}
      className={`relative flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 ${className}`.trim()}
    >
      <Icon className="w-[17px] h-[17px]" />
      <span
        aria-hidden="true"
        className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ring-2 ring-white dark:ring-slate-950 ${meta.dotClass}`}
      />
    </button>
  );
};

export interface MotionLevelSegmentedProps {
  className?: string;
  testIdPrefix?: string;
}

const SEGMENTED_OPTIONS: readonly EffectiveMotionLevel[] = ['full', 'lite', 'off'];

/**
 * 三段式动效档位选择器（供 KeyboardShortcutsModal 或偏好设置面板嵌入）。
 */
export const MotionLevelSegmented: React.FC<MotionLevelSegmentedProps> = ({
  className = '',
  testIdPrefix = 'motion-segment',
}) => {
  const { effectiveLevel, preference, setPreference, allowSpringLayout } = useMotion();
  const pillId = useId();
  const isOff = effectiveLevel === 'off';

  return (
    <div
      role="radiogroup"
      aria-label="站点动效档位"
      className={`inline-flex items-center gap-0.5 p-1 rounded-xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 ${className}`.trim()}
    >
      {SEGMENTED_OPTIONS.map((level) => {
        const meta = LEVEL_META[level];
        const Icon = meta.Icon;
        const selected = effectiveLevel === level;
        const isExplicit = preference === level;
        return (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={selected}
            data-testid={`${testIdPrefix}-${level}`}
            title={meta.desc}
            onClick={() => setPreference(level as MotionPreference)}
            className={`relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 ${
              selected
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {selected && (
              <m.span
                layoutId={allowSpringLayout ? `motion-seg-${pillId}` : undefined}
                transition={isOff ? { duration: 0 } : SPRING_TABS}
                aria-hidden="true"
                className="absolute inset-0 rounded-lg bg-white dark:bg-slate-900 shadow-sm border border-slate-200/80 dark:border-slate-700"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{meta.shortLabel}</span>
              {selected && !isExplicit && (
                <span className="text-[10px] text-slate-400 dark:text-slate-500">自动</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
};

export default MotionLevelButton;
