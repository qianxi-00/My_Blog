import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowLeft, CheckCircle2, Clock, ExternalLink, Radio, RefreshCw } from 'lucide-react';
import { ListSkeleton } from '../components/Skeleton';
import { AiResetEvent, AiResetSource, AiResetsPayload, getAiResets } from '../api/aiExtras';

export interface AiResetsProps {
  embedded?: boolean;
}

const STATUS_LABELS: Record<string, { text: string; tone: string; dot: string }> = {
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

const PROVIDER_ORDER = ['codex', 'antigravity', 'claude', 'grok-bot'];

const PROVIDER_META: Record<string, { subtitle: string; monogram: string }> = {
  codex: { subtitle: 'OpenAI Codex 配额与重置卡', monogram: 'CX' },
  antigravity: { subtitle: 'Antigravity 额度刷新与公告', monogram: 'AG' },
  claude: { subtitle: 'Claude / Claude Code 额度重置', monogram: 'CL' },
  'grok-bot': { subtitle: 'Grok Bot 配额刷新动态', monogram: 'GK' },
};

const statusOf = (event?: { presentationStatus?: string | null; status?: string | null } | null) => {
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

const eventTimestamp = (event: AiResetEvent): number => {
  const raw = event.updatedAt || event.confirmedAt || event.occurredOn;
  if (!raw) return 0;
  const ts = new Date(raw).getTime();
  return Number.isNaN(ts) ? 0 : ts;
};

const formatTime = (value?: string | null) => {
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

const formatRelative = (value?: string | null) => {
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
  return formatTime(value);
};

interface TimelineEntry {
  sourceKey: string;
  sourceLabel: string;
  event: AiResetEvent;
}

const AiResets: React.FC<AiResetsProps> = ({ embedded = false }) => {
  const [payload, setPayload] = useState<AiResetsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedSource, setSelectedSource] = useState<string>('all');

  useEffect(() => {
    let alive = true;
    setLoading(true);
    getAiResets()
      .then((data) => {
        if (!alive) return;
        setPayload(data);
        setError('');
      })
      .catch((err) => {
        if (!alive) return;
        setError(err?.message || '额度重置数据加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const orderedSources = useMemo<AiResetSource[]>(() => {
    const raw = payload?.sources || [];
    return [...raw].sort((a, b) => {
      const ia = PROVIDER_ORDER.indexOf(a.key);
      const ib = PROVIDER_ORDER.indexOf(b.key);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
    });
  }, [payload]);

  const timeline = useMemo<TimelineEntry[]>(() => {
    const targetSources =
      selectedSource === 'all'
        ? orderedSources
        : orderedSources.filter((s) => s.key === selectedSource);
    const list: TimelineEntry[] = [];
    targetSources.forEach((src) => {
      (src.events || []).forEach((event) => {
        list.push({ sourceKey: src.key, sourceLabel: src.label, event });
      });
    });
    return list.sort((a, b) => eventTimestamp(b.event) - eventTimestamp(a.event));
  }, [orderedSources, selectedSource]);

  const activeSourceObj = useMemo(
    () => (selectedSource === 'all' ? null : orderedSources.find((s) => s.key === selectedSource) || null),
    [orderedSources, selectedSource],
  );

  const totalEvents = useMemo(
    () => orderedSources.reduce((sum, src) => sum + (src.events?.length || 0), 0),
    [orderedSources],
  );

  const wrapperClass = embedded
    ? 'space-y-6'
    : 'max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 md:py-10 space-y-6';

  return (
    <div className={wrapperClass}>
      {!embedded && (
        <header className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 md:p-7">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <Link
              to="/aihot/resets"
              className="no-underline hover:no-underline inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              返回 AI 情报中心
            </Link>
            <div className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              <span>每 30 分钟同步</span>
              {payload?.updatedAt && <span>· {formatTime(payload.updatedAt)}</span>}
            </div>
          </div>

          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                <Activity className="w-3.5 h-3.5" /> Quota Reset Monitor
              </div>
              <h1 className="mt-1.5 text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                额度重置监控
              </h1>
              <p className="mt-2 max-w-2xl text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                持续跟踪 Codex、Antigravity、Claude 与 Grok Bot 的公开配额重置及重置卡发放记录。
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs tabular-nums">
              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 px-3 py-2">
                <div className="text-slate-500 dark:text-slate-400">监控通道</div>
                <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-white">
                  {orderedSources.length || 4}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 px-3 py-2">
                <div className="text-slate-500 dark:text-slate-400">近期事件</div>
                <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-white">
                  {totalEvents}
                </div>
              </div>
            </div>
          </div>
        </header>
      )}

      {loading && <ListSkeleton rows={3} />}

      {!loading && error && (
        <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center">
          <RefreshCw className="w-7 h-7 text-slate-400 mx-auto mb-3" />
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">额度重置数据暂不可用</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{error}</p>
        </div>
      )}

      {!loading && !error && payload && (
        <>
          {/* 4 Provider Status Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {orderedSources.map((src) => {
              const latest = src.events?.[0] || null;
              const status = statusOf(latest);
              const meta = PROVIDER_META[src.key] || {
                subtitle: '配额重置监控',
                monogram: src.label.slice(0, 2).toUpperCase(),
              };
              const isSelected = selectedSource === src.key;
              const count = src.count ?? src.events.length;

              return (
                <button
                  key={src.key}
                  type="button"
                  onClick={() => setSelectedSource((prev) => (prev === src.key ? 'all' : src.key))}
                  className={`group text-left rounded-xl border p-4 transition-colors ${
                    isSelected
                      ? 'border-primary-500 bg-primary-50/40 dark:bg-primary-950/20 dark:border-primary-500/80 ring-1 ring-primary-500/20'
                      : 'border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-xs font-bold tracking-tight ${
                          isSelected
                            ? 'border-primary-200 bg-primary-500 text-white dark:border-primary-500'
                            : 'border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                        }`}
                      >
                        {meta.monogram}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">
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
                        ? formatRelative(latest.updatedAt || latest.confirmedAt || latest.occurredOn)
                        : '暂无记录'}
                    </span>
                  </div>

                  <p className="mt-2.5 text-xs text-slate-600 dark:text-slate-300 line-clamp-2 min-h-[2rem] leading-relaxed">
                    {latest?.title || latest?.displayLabel || '近期未检测到新的重置公告。'}
                  </p>

                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      检查于 {formatTime(src.checkedAt)}
                    </span>
                    {isSelected && (
                      <span className="font-medium text-primary-600 dark:text-primary-400">已筛选</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Filter & Meta Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedSource('all')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors tabular-nums ${
                  selectedSource === 'all'
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                全部通道 ({totalEvents})
              </button>
              {orderedSources.map((src) => {
                const active = selectedSource === src.key;
                return (
                  <button
                    key={src.key}
                    type="button"
                    onClick={() => setSelectedSource(src.key)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors tabular-nums ${
                      active
                        ? 'bg-primary-500 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {src.label} ({src.events.length})
                  </button>
                );
              })}
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <Radio className="w-3.5 h-3.5 text-primary-500" />
              {activeSourceObj
                ? `${activeSourceObj.label} · 最近检查 ${formatTime(activeSourceObj.checkedAt)}`
                : `同步于 ${formatTime(payload.updatedAt)}`}
            </div>
          </div>

          {/* Chronological Timeline */}
          {timeline.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 py-14 text-center">
              <CheckCircle2 className="w-7 h-7 text-slate-400 mx-auto mb-2.5" />
              <div className="text-sm font-medium text-slate-700 dark:text-slate-300">最近没有新的额度重置动态</div>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                可切换其他监控通道，或稍后刷新查看最新同步状态。
              </p>
            </div>
          ) : (
            <div className="relative pl-5 sm:pl-6">
              <div
                aria-hidden
                className="absolute left-2 sm:left-2.5 top-2 bottom-2 w-px bg-slate-200 dark:bg-slate-800"
              />
              <ol className="space-y-3 m-0 p-0 list-none">
                {timeline.map(({ sourceKey, sourceLabel, event }, idx) => {
                  const status = statusOf(event);
                  const post = event.posts?.[0];
                  const ts = event.occurredOn || event.confirmedAt || event.updatedAt;
                  return (
                    <li
                      key={`${sourceKey}-${event.id || idx}`}
                      className="relative m-0 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                    >
                      <span
                        aria-hidden
                        className={`absolute -left-[18px] sm:-left-[20px] top-5 h-2.5 w-2.5 rounded-full ring-4 ring-slate-50 dark:ring-slate-950 ${status.dot}`}
                      />
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {selectedSource === 'all' && (
                          <span className="inline-flex items-center rounded-md border border-slate-200/80 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 font-semibold text-slate-700 dark:text-slate-200">
                            {sourceLabel}
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${status.tone}`}
                        >
                          {status.text}
                        </span>
                        {event.displayLabel && (
                          <span className="text-slate-500 dark:text-slate-400 font-medium">
                            {event.displayLabel}
                          </span>
                        )}
                        {event.scope && (
                          <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {event.scope}
                          </span>
                        )}
                        <span className="ml-auto text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                          {formatTime(ts)}
                        </span>
                      </div>

                      <h3 className="mt-2 text-sm sm:text-base font-semibold text-slate-900 dark:text-white leading-snug">
                        {event.title || `${sourceLabel} 额度重置动态`}
                      </h3>

                      {post?.text && (
                        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed line-clamp-3">
                          {post.text}
                        </p>
                      )}

                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                        {post?.author && <span className="font-mono">@{post.author}</span>}
                        {event.url && (
                          <a
                            href={event.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 text-primary-600 dark:text-primary-400 hover:underline font-medium"
                          >
                            查看详情 <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        {post?.url && post.url !== event.url && (
                          <a
                            href={post.url}
                            target="_blank"
                            rel="noreferrer noopener"
                            className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:underline"
                          >
                            原始帖文 <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          <footer className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-slate-500 dark:text-slate-400">
            <span>
              Data source:{' '}
              <a
                href={payload.sourceUrl || 'https://aihot.news/codex-reset'}
                target="_blank"
                rel="noreferrer noopener"
                className="text-primary-600 dark:text-primary-400 hover:underline"
              >
                AIHOT
              </a>{' '}
              · 状态由 AIHOT 公开监控判定，仅供参考。
            </span>
          </footer>
        </>
      )}
    </div>
  );
};

export default AiResets;
