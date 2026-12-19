import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  targetTitle?: string;
  className?: string;
  compact?: boolean;
}

export interface ReactionItemMeta {
  key: ReactionType;
  emoji: string;
  label: string;
  signalLabel: string;
  activeClass: string;
  badgeActiveClass: string;
  barClass: string;
  insightBadgeClass: string;
}

export interface ReactionBreakdownItem {
  key: ReactionType;
  emoji: string;
  label: string;
  signalLabel: string;
  count: number;
  percentage: number;
  barClass: string;
  insightBadgeClass: string;
}

export interface ReactionInsights {
  total: number;
  dominant: ReactionBreakdownItem | null;
  dominantLabel: string | null;
  breakdown: ReactionBreakdownItem[];
}

const NOOP_TOAST = (_message: string, _type?: 'success' | 'error' | 'info') => {};

function useSafeToast(): (message: string, type?: 'success' | 'error' | 'info') => void {
  try {
    return useToast().showToast;
  } catch {
    return NOOP_TOAST;
  }
}

export const REACTION_ITEMS: readonly ReactionItemMeta[] = [
  {
    key: 'fire',
    emoji: '🔥',
    label: '硬核',
    signalLabel: '硬核共鸣',
    activeClass:
      'border-orange-300/90 dark:border-orange-500/45 bg-orange-50/95 dark:bg-orange-500/15 text-orange-700 dark:text-orange-300 shadow-xs',
    badgeActiveClass: 'bg-orange-100/90 dark:bg-orange-500/25 text-orange-800 dark:text-orange-200',
    barClass: 'bg-orange-400 dark:bg-orange-500',
    insightBadgeClass:
      'border-orange-200/90 bg-orange-50/90 text-orange-800 dark:border-orange-500/35 dark:bg-orange-500/15 dark:text-orange-200',
  },
  {
    key: 'brain',
    emoji: '🧠',
    label: '启发',
    signalLabel: '硬核推导',
    activeClass:
      'border-violet-300/90 dark:border-violet-500/45 bg-violet-50/95 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300 shadow-xs',
    badgeActiveClass: 'bg-violet-100/90 dark:bg-violet-500/25 text-violet-800 dark:text-violet-200',
    barClass: 'bg-violet-400 dark:bg-violet-500',
    insightBadgeClass:
      'border-violet-200/90 bg-violet-50/90 text-violet-800 dark:border-violet-500/35 dark:bg-violet-500/15 dark:text-violet-200',
  },
  {
    key: 'tool',
    emoji: '🛠️',
    label: '实用',
    signalLabel: '工程实用',
    activeClass:
      'border-sky-300/90 dark:border-sky-500/45 bg-sky-50/95 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300 shadow-xs',
    badgeActiveClass: 'bg-sky-100/90 dark:bg-sky-500/25 text-sky-800 dark:text-sky-200',
    barClass: 'bg-sky-400 dark:bg-sky-500',
    insightBadgeClass:
      'border-sky-200/90 bg-sky-50/90 text-sky-800 dark:border-sky-500/35 dark:bg-sky-500/15 dark:text-sky-200',
  },
  {
    key: 'bulb',
    emoji: '💡',
    label: '收藏级',
    signalLabel: '收藏级干货',
    activeClass:
      'border-amber-300/90 dark:border-amber-500/45 bg-amber-50/95 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 shadow-xs',
    badgeActiveClass: 'bg-amber-100/90 dark:bg-amber-500/25 text-amber-800 dark:text-amber-200',
    barClass: 'bg-amber-400 dark:bg-amber-500',
    insightBadgeClass:
      'border-amber-200/90 bg-amber-50/90 text-amber-800 dark:border-amber-500/35 dark:bg-amber-500/15 dark:text-amber-200',
  },
] as const;

const EMPTY_COUNTS: Record<ReactionType, number> = {
  fire: 0,
  brain: 0,
  tool: 0,
  bulb: 0,
};

/**
 * 计算全站读者表态分布占比与主导共鸣信号（纯函数）。
 */
export const computeReactionInsights = (
  counts: Partial<Record<ReactionType, number>>,
): ReactionInsights => {
  const safeCounts: Record<ReactionType, number> = {
    fire: Math.max(0, Number(counts.fire) || 0),
    brain: Math.max(0, Number(counts.brain) || 0),
    tool: Math.max(0, Number(counts.tool) || 0),
    bulb: Math.max(0, Number(counts.bulb) || 0),
  };
  const total = safeCounts.fire + safeCounts.brain + safeCounts.tool + safeCounts.bulb;

  const breakdown: ReactionBreakdownItem[] = REACTION_ITEMS.map((item) => {
    const count = safeCounts[item.key];
    const percentage = total > 0 ? Math.round((count / total) * 100) : 0;
    return {
      key: item.key,
      emoji: item.emoji,
      label: item.label,
      signalLabel: item.signalLabel,
      count,
      percentage,
      barClass: item.barClass,
      insightBadgeClass: item.insightBadgeClass,
    };
  });

  if (total <= 0) {
    return { total: 0, dominant: null, dominantLabel: null, breakdown };
  }

  let dominant: ReactionBreakdownItem | null = null;
  for (const item of breakdown) {
    if (item.count > 0 && (!dominant || item.count > dominant.count)) {
      dominant = item;
    }
  }

  const dominantLabel = dominant
    ? `${dominant.emoji} ${dominant.signalLabel}占比 ${dominant.percentage}%`
    : null;

  return { total, dominant, dominantLabel, breakdown };
};

const TARGET_FALLBACK_LABEL: Record<ReactionTargetType, string> = {
  hotspot: '这篇热点精读',
  article: '这篇技术文章',
  forum_thread: '这篇社区讨论',
};

const resolveCurrentTopicTitle = (targetType: ReactionTargetType, targetTitle?: string): string => {
  const explicit = targetTitle?.trim();
  if (explicit) return explicit;
  if (typeof document !== 'undefined') {
    const h1Text = document.querySelector('h1')?.textContent?.trim();
    if (h1Text) return h1Text;
    const rawTitle = document.title?.trim();
    if (rawTitle) {
      const cleaned = rawTitle.split(/\s*[—–|-]\s*/)[0]?.trim();
      if (cleaned) return cleaned;
    }
  }
  return TARGET_FALLBACK_LABEL[targetType];
};

/**
 * 构造派发给小魄罗（poro-ask）的深度争议追问上下文。
 */
export const buildReactionPoroPrompt = (
  targetType: ReactionTargetType,
  targetTitle?: string,
  dominant?: ReactionBreakdownItem | null,
): string => {
  const topic = resolveCurrentTopicTitle(targetType, targetTitle);
  const signalHint = dominant
    ? `（当前读者共鸣分布偏向「${dominant.emoji} ${dominant.signalLabel}」占 ${dominant.percentage}%）`
    : '';
  return `请结合《${topic}》的核心技术争议与适用边界做一次批判性剖析${signalHint}：1）文中核心结论依赖哪些关键假设或评测口径？2）在实际工程落地中有哪些潜在瓶颈或反例？`;
};

const ReactionBar: React.FC<ReactionBarProps> = ({
  targetType,
  targetId,
  targetTitle,
  className = '',
  compact = false,
}) => {
  const showToast = useSafeToast();
  const [counts, setCounts] = useState<Record<ReactionType, number>>(EMPTY_COUNTS);
  const [reacted, setReacted] = useState<Set<ReactionType>>(new Set());
  const [pendingKeys, setPendingKeys] = useState<Record<string, boolean>>({});
  const [pulsingKey, setPulsingKey] = useState<ReactionType | null>(null);
  const pulseTimerRef = useRef<number | null>(null);

  const insights = useMemo(() => computeReactionInsights(counts), [counts]);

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

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
    };
  }, []);

  const handleToggle = useCallback(
    async (key: ReactionType) => {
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
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
      pulseTimerRef.current = window.setTimeout(() => {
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
      } catch (err: unknown) {
        // 回滚乐观状态
        setCounts(prevCounts);
        setReacted(prevReacted);
        const statusCode = (err as { response?: { status?: number } })?.response?.status;
        if (statusCode === 429) {
          showToast('操作过于频繁，请稍后再试', 'info');
        } else {
          showToast('互动记录失败，请稍后重试', 'error');
        }
      } finally {
        setPendingKeys((prev) => ({ ...prev, [key]: false }));
      }
    },
    [counts, pendingKeys, reacted, showToast, targetId, targetType],
  );

  const handleAskPoro = useCallback(() => {
    const question = buildReactionPoroPrompt(targetType, targetTitle, insights.dominant);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('poro-ask', {
          detail: { question },
        }),
      );
    }
    showToast('已唤起小魄罗剖析本文核心争议', 'info');
  }, [insights.dominant, showToast, targetTitle, targetType]);

  const totalCount = insights.total;

  return (
    <div
      data-quote-ignore="true"
      className={`rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/75 dark:bg-slate-900/65 ${
        compact ? 'px-3.5 py-2.5' : 'px-4 py-3.5 sm:px-5'
      } transition-colors space-y-2.5 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 tracking-tight">
            读完感受如何？
          </span>
          {totalCount > 0 && (
            <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500">
              {totalCount} 次共鸣
            </span>
          )}
          {insights.dominant && insights.dominantLabel && (
            <span
              data-testid="reaction-dominant-badge"
              data-dominant-key={insights.dominant.key}
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums ${insights.dominant.insightBadgeClass}`}
            >
              {insights.dominantLabel}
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

      {/* 表态分布微进度条 + 小魄罗核心争议追问联动 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-slate-200/60 dark:border-slate-800/80">
        {totalCount > 0 ? (
          <div className="flex items-center gap-2.5 flex-1 min-w-[160px]">
            <div
              data-testid="reaction-distribution-bar"
              aria-label="读者表态分布占比"
              className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800"
            >
              {insights.breakdown.map((seg) =>
                seg.count > 0 ? (
                  <div
                    key={seg.key}
                    data-distribution-segment={seg.key}
                    style={{ width: `${Math.max(4, (seg.count / totalCount) * 100)}%` }}
                    title={`${seg.emoji} ${seg.label}：${seg.count} 次（${seg.percentage}%）`}
                    className={`h-full transition-all duration-300 ${seg.barClass}`}
                  />
                ) : null,
              )}
            </div>
            <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
              {insights.breakdown
                .filter((seg) => seg.count > 0)
                .slice(0, 2)
                .map((seg) => `${seg.emoji}${seg.percentage}%`)
                .join(' · ')}
            </span>
          </div>
        ) : (
          <span className="text-[11px] text-slate-400 dark:text-slate-500">
            点一个表态，帮后续读者快速定位本文含金量
          </span>
        )}

        <button
          type="button"
          data-testid="reaction-ask-poro-btn"
          onClick={handleAskPoro}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 dark:border-slate-700/80 bg-white dark:bg-slate-900 px-3 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-primary-400 hover:text-primary-600 dark:hover:border-primary-500/60 dark:hover:text-primary-300 transition-colors shrink-0"
        >
          <span aria-hidden="true">🤖</span>
          <span>结合本文核心争议追问小魄罗</span>
        </button>
      </div>
    </div>
  );
};

export default ReactionBar;
