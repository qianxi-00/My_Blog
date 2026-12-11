import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowRight, Clock } from 'lucide-react';
import { AiResetEvent, AiResetSource, AiResetsPayload, getAiResets } from '../api/aiExtras';
import { Skeleton } from './Skeleton';

export const STATUS_LABELS: Record<string, { text: string; tone: string; dot: string }> = {
  announced: {
    text: '已预告',
    tone: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/25',
    dot: 'bg-sky-500',
  },
  in_progress: {
    text: '进行中',
    tone: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/25',
    dot: 'bg-amber-500',
  },
  confirmed: {
    text: '已确认',
    tone: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25',
    dot: 'bg-emerald-500',
  },
  likely_completed: {
    text: '可能已完成',
    tone: 'bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-500/10 dark:text-teal-300 dark:border-teal-500/25',
    dot: 'bg-teal-500',
  },
  expired_unconfirmed: {
    text: '过期未确认',
    tone: 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
    dot: 'bg-slate-400',
  },
};

export const PROVIDER_ORDER = ['codex', 'antigravity', 'claude', 'grok-bot'];

export const PROVIDER_META: Record<string, { subtitle: string; monogram: string }> = {
  codex: { subtitle: 'OpenAI Codex 配额与重置卡', monogram: 'CX' },
  antigravity: { subtitle: 'Antigravity 额度刷新与公告', monogram: 'AG' },
  claude: { subtitle: 'Claude / Claude Code 额度重置', monogram: 'CL' },
  'grok-bot': { subtitle: 'Grok Bot 配额刷新动态', monogram: 'GK' },
};

export const statusOfReset = (
  event?: { presentationStatus?: string | null; status?: string | null } | null,
) => {
  if (!event) {
    return {
      text: '暂无事件',
      tone: 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      dot: 'bg-slate-400',
    };
  }
  const key = event.presentationStatus || event.status || '';
  return (
    STATUS_LABELS[key] || {
      text: key || '已记录',
      tone: 'bg-slate-100 text-slate-600 border-slate-200/80 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      dot: 'bg-slate-400',
    }
  );
};

export const orderResetSources = (sources?: AiResetSource[] | null): AiResetSource[] => {
  const raw = sources || [];
  return [...raw].sort((a, b) => {
    const ia = PROVIDER_ORDER.indexOf(a.key);
    const ib = PROVIDER_ORDER.indexOf(b.key);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
};

export const formatResetTime = (value?: string | null) => {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const formatResetRelative = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60000));
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} 小时前`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 14) return `${diffDay} 天前`;
  return formatResetTime(value);
};

export const resetEventTimestamp = (event: AiResetEvent): number => {
  const raw = event.updatedAt || event.confirmedAt || event.occurredOn;
  if (!raw) return 0;
  const ts = new Date(raw).getTime();
  return Number.isNaN(ts) ? 0 : ts;
};

interface QuotaResetCardGridProps {
  sources: AiResetSource[];
  mode: 'interactive' | 'link';
  selectedSource?: string;
  onSelect?: (sourceKey: string) => void;
}

export const QuotaResetCardGrid: React.FC<QuotaResetCardGridProps> = ({
  sources,
  mode,
  selectedSource,
  onSelect,
}) => {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 stagger-in">
      {sources.map((src) => {
        const latest = src.events?.[0] || null;
        const status = statusOfReset(latest);
        const meta = PROVIDER_META[src.key] || {
          subtitle: '配额重置监控',
          monogram: src.label.slice(0, 2).toUpperCase(),
        };
        const isSelected = mode === 'interactive' && selectedSource === src.key;
        const count = src.count ?? src.events.length;

        const cardBody = (
          <>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-xs font-bold tracking-tight transition-colors ${
                    isSelected
                      ? 'border-primary-200 bg-primary-500 text-white dark:border-primary-500'
                      : 'border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 group-hover:border-primary-300 dark:group-hover:border-primary-500/50 group-hover:text-primary-600 dark:group-hover:text-primary-400'
                  }`}
                >
                  {meta.monogram}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-slate-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                    {src.label}
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {meta.subtitle}
                  </div>
                </div>
              </div>
              <span className="shrink-0 font-mono text-xs font-semibold text-slate-500 dark:text-slate-400 tabular-nums">
                {count} 条
              </span>
            </div>

            <div className="mt-3 flex items-center justify-between gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium ${status.tone}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${status.dot}`} />
                {status.text}
              </span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                {latest
                  ? formatResetRelative(latest.updatedAt || latest.confirmedAt || latest.occurredOn)
                  : '暂无记录'}
              </span>
            </div>

            <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300 line-clamp-2 min-h-[2rem] leading-relaxed">
              {latest?.title || latest?.displayLabel || '近期未检测到新的重置公告。'}
            </p>

            <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3 h-3" />
                检查于 {formatResetTime(src.checkedAt)}
              </span>
              {mode === 'interactive' ? (
                isSelected && (
                  <span className="font-medium text-primary-600 dark:text-primary-400">已筛选</span>
                )
              ) : (
                <span className="inline-flex items-center gap-0.5 font-medium text-slate-400 dark:text-slate-500 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                  详情
                  <ArrowRight className="w-3 h-3 transition-transform duration-200 group-hover:translate-x-0.5" />
                </span>
              )}
            </div>
          </>
        );

        const baseCardClass = `group block text-left rounded-xl border p-4 card-lift ${
          isSelected
            ? 'border-primary-500 bg-primary-50/40 dark:bg-primary-950/20 dark:border-primary-500/80 ring-1 ring-primary-500/20'
            : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-primary-300/80 dark:hover:border-primary-500/40'
        }`;

        if (mode === 'link') {
          return (
            <Link
              key={src.key}
              to={`/aihot/resets?source=${encodeURIComponent(src.key)}`}
              className={`${baseCardClass} no-underline hover:no-underline`}
            >
              {cardBody}
            </Link>
          );
        }

        return (
          <button
            key={src.key}
            type="button"
            onClick={() => onSelect?.(src.key)}
            className={baseCardClass}
          >
            {cardBody}
          </button>
        );
      })}
    </div>
  );
};

export const HomeQuotaResetsSection: React.FC = () => {
  const [payload, setPayload] = useState<AiResetsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    getAiResets()
      .then((data) => {
        if (!alive) return;
        setPayload(data);
        setFailed(false);
      })
      .catch(() => {
        if (!alive) return;
        setFailed(true);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const orderedSources = useMemo(() => orderResetSources(payload?.sources), [payload]);

  if (!loading && (failed || orderedSources.length === 0)) {
    return null;
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <Activity className="w-3.5 h-3.5 text-primary-500" />
            AI 工具额度重置监控
          </span>
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            <span>每 30 分钟自动同步</span>
            {payload?.updatedAt && <span>· {formatResetTime(payload.updatedAt)}</span>}
          </span>
        </div>

        <Link
          to="/aihot/resets"
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-primary-600 dark:hover:text-primary-400 no-underline hover:no-underline transition-colors"
        >
          完整时间线
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {loading ? (
        <div
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
          aria-busy="true"
          aria-label="正在加载额度重置监控"
        >
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
            >
              <div className="flex items-center gap-2.5">
                <Skeleton className="h-8 w-8 rounded-lg shrink-0" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-3.5 w-20" />
                  <Skeleton className="h-2.5 w-28" />
                </div>
              </div>
              <div className="flex items-center justify-between">
                <Skeleton className="h-5 w-16 rounded-md" />
                <Skeleton className="h-3 w-12" />
              </div>
              <div className="space-y-1.5">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-4/5" />
              </div>
              <div className="pt-2.5 border-t border-slate-100 dark:border-slate-800">
                <Skeleton className="h-3 w-28" />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <QuotaResetCardGrid sources={orderedSources} mode="link" />
      )}
    </div>
  );
};
