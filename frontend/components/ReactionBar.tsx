import React, { useEffect, useState } from 'react';
import api from '../api/config';
import { useToast } from './Toast';

export type ReactionTargetType = 'article' | 'hotspot' | 'forum_thread';
export type ReactionType = 'fire' | 'brain' | 'tool' | 'bulb';

interface ReactionSummary {
  target_type: ReactionTargetType;
  target_id: number;
  counts: Record<ReactionType, number>;
  total: number;
  reacted: ReactionType[];
}

export interface ReactionBarProps {
  targetType: ReactionTargetType;
  targetId: number;
  className?: string;
  compact?: boolean;
}

const REACTION_ITEMS: Array<{
  key: ReactionType;
  emoji: string;
  label: string;
  activeClass: string;
  badgeActiveClass: string;
}> = [
  {
    key: 'fire',
    emoji: '🔥',
    label: '硬核',
    activeClass:
      'border-orange-300/90 dark:border-orange-500/45 bg-orange-50/95 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300 shadow-xs',
    badgeActiveClass: 'bg-orange-100/90 dark:bg-orange-500/25 text-orange-800 dark:text-orange-200',
  },
  {
    key: 'brain',
    emoji: '🧠',
    label: '启发',
    activeClass:
      'border-violet-300/90 dark:border-violet-500/45 bg-violet-50/95 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 shadow-xs',
    badgeActiveClass: 'bg-violet-100/90 dark:bg-violet-500/25 text-violet-800 dark:text-violet-200',
  },
  {
    key: 'tool',
    emoji: '🛠️',
    label: '实用',
    activeClass:
      'border-sky-300/90 dark:border-sky-500/45 bg-sky-50/95 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 shadow-xs',
    badgeActiveClass: 'bg-sky-100/90 dark:bg-sky-500/25 text-sky-800 dark:text-sky-200',
  },
  {
    key: 'bulb',
    emoji: '💡',
    label: '收藏级',
    activeClass:
      'border-amber-300/90 dark:border-amber-500/45 bg-amber-50/95 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 shadow-xs',
    badgeActiveClass: 'bg-amber-100/90 dark:bg-amber-500/25 text-amber-800 dark:text-amber-200',
  },
];

const EMPTY_COUNTS: Record<ReactionType, number> = {
  fire: 0,
  brain: 0,
  tool: 0,
  bulb: 0,
};

const ReactionBar: React.FC<ReactionBarProps> = ({
  targetType,
  targetId,
  className = '',
  compact = false,
}) => {
  const { showToast } = useToast();
  const [counts, setCounts] = useState<Record<ReactionType, number>>(EMPTY_COUNTS);
  const [reacted, setReacted] = useState<Set<ReactionType>>(new Set());
  const [pendingKeys, setPendingKeys] = useState<Record<string, boolean>>({});
  const [pulsingKey, setPulsingKey] = useState<ReactionType | null>(null);

  useEffect(() => {
    let alive = true;
    setCounts(EMPTY_COUNTS);
    setReacted(new Set());

    if (!targetId || targetId <= 0) return;

    api
      .get<ReactionSummary>('/reactions', {
        params: { target_type: targetType, target_id: targetId },
      })
      .then((res) => {
        if (!alive || !res.data) return;
        setCounts({
          fire: res.data.counts?.fire ?? 0,
          brain: res.data.counts?.brain ?? 0,
          tool: res.data.counts?.tool ?? 0,
          bulb: res.data.counts?.bulb ?? 0,
        });
        setReacted(new Set(res.data.reacted || []));
      })
      .catch(() => {
        // 静默降级，不阻塞正文阅读
      });

    return () => {
      alive = false;
    };
  }, [targetType, targetId]);

  const handleToggle = async (key: ReactionType) => {
    if (pendingKeys[key]) return;

    const wasActive = reacted.has(key);
    const prevCounts = { ...counts };
    const prevReacted = new Set(reacted);

    // 乐观 UI 更新 + 克制 GPU 微脉冲
    const nextReacted = new Set(reacted);
    if (wasActive) {
      nextReacted.delete(key);
    } else {
      nextReacted.add(key);
    }
    setReacted(nextReacted);
    setCounts((prev) => ({
      ...prev,
      [key]: Math.max(0, (prev[key] || 0) + (wasActive ? -1 : 1)),
    }));
    setPulsingKey(key);
    window.setTimeout(() => {
      setPulsingKey((curr) => (curr === key ? null : curr));
    }, 180);

    setPendingKeys((prev) => ({ ...prev, [key]: true }));
    try {
      const res = await api.post<ReactionSummary & { active: boolean }>('/reactions/toggle', {
        target_type: targetType,
        target_id: targetId,
        reaction_type: key,
      });
      if (res.data?.counts) {
        setCounts({
          fire: res.data.counts.fire ?? 0,
          brain: res.data.counts.brain ?? 0,
          tool: res.data.counts.tool ?? 0,
          bulb: res.data.counts.bulb ?? 0,
        });
        setReacted(new Set(res.data.reacted || []));
      }
    } catch (err: any) {
      // 回滚乐观状态
      setCounts(prevCounts);
      setReacted(prevReacted);
      const statusCode = err?.response?.status;
      if (statusCode === 429) {
        showToast('操作过于频繁，请稍后再试', 'info');
      } else {
        showToast('互动记录失败，请稍后重试', 'error');
      }
    } finally {
      setPendingKeys((prev) => ({ ...prev, [key]: false }));
    }
  };

  const totalCount = counts.fire + counts.brain + counts.tool + counts.bulb;

  return (
    <div
      data-quote-ignore="true"
      className={`rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-900/65 ${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3.5 sm:px-5'
      } transition-colors ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 tracking-tight">
            读完感受如何？
          </span>
          {totalCount > 0 && (
            <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
              {totalCount} 次共鸣
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="技术共鸣表情反应">
          {REACTION_ITEMS.map((item) => {
            const active = reacted.has(item.key);
            const count = counts[item.key] || 0;
            const pulsing = pulsingKey === item.key;

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => void handleToggle(item.key)}
                disabled={Boolean(pendingKeys[item.key])}
                aria-pressed={active}
                aria-label={`${item.label}（当前 ${count}）`}
                className={`group inline-flex items-center gap-1.5 rounded-full border ${
                  compact ? 'px-2.5 py-1 text-xs' : 'px-3 py-1.5 text-xs'
                } font-medium select-none transition-all duration-150 will-change-transform motion-reduce:transition-none active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500/40 ${
                  pulsing ? 'scale-105' : 'scale-100'
                } ${
                  active
                    ? item.activeClass
                    : 'border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800/80'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`text-sm leading-none transition-transform duration-150 motion-reduce:transition-none ${
                    pulsing ? 'scale-125' : 'group-hover:scale-110'
                  }`}
                >
                  {item.emoji}
                </span>
                <span>{item.label}</span>
                <span
                  className={`min-w-[1.25rem] text-center rounded-full px-1.5 py-0.5 text-[11px] font-mono tabular-nums leading-none transition-colors ${
                    active
                      ? item.badgeActiveClass
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export default ReactionBar;
