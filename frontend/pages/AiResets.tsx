import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  CalendarPlus,
  CheckCircle2,
  Download,
  ExternalLink,
  Pin,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { ListSkeleton } from '../components/Skeleton';
import { useToast } from '../components/Toast';
import { AiResetEvent, AiResetSource, AiResetsPayload, getAiResets } from '../api/aiExtras';
import {
  formatResetTime,
  getResetFreshness,
  getSourceRealUpdatedAt,
  orderResetSources,
  QuotaResetCardGrid,
  resetEventTimestamp,
  statusOfReset,
} from '../components/QuotaResetCards';
import { usePageMeta } from '../utils/pageMeta';
import {
  buildQuotaResetIcs,
  downloadTextFile,
  QUOTA_RESET_CATALOG,
  readPinnedResetKeys,
  togglePinnedResetKey,
  writePinnedResetKeys,
} from '../utils/aihotTools';

const noopShowToast = (_message: string, _type?: 'success' | 'error' | 'info') => {};

function useSafeToast(): (message: string, type?: 'success' | 'error' | 'info') => void {
  try {
    return useToast().showToast;
  } catch {
    return noopShowToast;
  }
}

export interface AiResetsProps {
  embedded?: boolean;
}

interface TimelineEntry {
  sourceKey: string;
  sourceLabel: string;
  event: AiResetEvent;
}

const AiResets: React.FC<AiResetsProps> = ({ embedded = false }) => {
  const showToast = useSafeToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [payload, setPayload] = useState<AiResetsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedSource, setSelectedSourceState] = useState<string>(
    () => searchParams.get('source') || 'all',
  );
  const [pinnedKeys, setPinnedKeys] = useState<string[]>(() => readPinnedResetKeys());
  const [onlyPinnedTimeline, setOnlyPinnedTimeline] = useState(false);

  usePageMeta({
    title: embedded ? 'AI 实时情报中枢 · DevLog' : '大模型额度重置监控 · DevLog',
    description: embedded
      ? undefined
      : '持续跟踪 Codex、Antigravity、Claude 与 Grok Bot 的公开配额重置及重置卡发放记录，支持导出标准 RFC 5545 .ics 循环日历提醒。',
    restoreOnUnmount: !embedded,
  });

  // 同步外部链接跳转带入的 ?source= 参数
  useEffect(() => {
    const paramSource = searchParams.get('source') || 'all';
    setSelectedSourceState(paramSource);
  }, [searchParams]);

  const setSelectedSource = useCallback(
    (next: string | ((prev: string) => string)) => {
      setSelectedSourceState((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        const nextParams = new URLSearchParams(searchParams);
        if (resolved === 'all') {
          nextParams.delete('source');
        } else {
          nextParams.set('source', resolved);
        }
        setSearchParams(nextParams, { replace: true });
        return resolved;
      });
    },
    [searchParams, setSearchParams],
  );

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

  const orderedSources = useMemo<AiResetSource[]>(
    () => orderResetSources(payload?.sources),
    [payload],
  );

  // 若 URL 传入的 source 不在可用列表里，温和回落到 all
  useEffect(() => {
    if (
      selectedSource !== 'all' &&
      orderedSources.length > 0 &&
      !orderedSources.some((s) => s.key === selectedSource)
    ) {
      setSelectedSource('all');
    }
  }, [orderedSources, selectedSource, setSelectedSource]);

  const pinnedSet = useMemo(() => new Set(pinnedKeys), [pinnedKeys]);

  const handleTogglePin = useCallback(
    (key: string, label: string) => {
      const next = togglePinnedResetKey(key, pinnedKeys);
      setPinnedKeys(next);
      const nowPinned = next.includes(key.toLowerCase());
      showToast(
        nowPinned ? `已关注 ${label} 的重置周期` : `已取消关注 ${label}`,
        'info',
      );
    },
    [pinnedKeys, showToast],
  );

  const handleClearPins = useCallback(() => {
    setPinnedKeys(writePinnedResetKeys([]));
    setOnlyPinnedTimeline(false);
    showToast('已清空关注列表', 'info');
  }, [showToast]);

  const handleExportIcs = useCallback(
    (scope: 'pinned' | 'all') => {
      const usePinned = scope === 'pinned' && pinnedKeys.length > 0;
      const ics = buildQuotaResetIcs({
        selectedKeys: usePinned ? pinnedKeys : undefined,
        liveSources: orderedSources,
      });
      const filename = usePinned
        ? `devlog-ai-quota-resets-pinned-${pinnedKeys.length}.ics`
        : 'devlog-ai-quota-resets-all.ics';
      downloadTextFile(filename, ics, 'text/calendar;charset=utf-8');
      showToast(
        usePinned
          ? `已导出 ${pinnedKeys.length} 个已关注工具的 .ics 日历提醒，可导入 Apple / Google / Outlook`
          : `已导出全量 ${QUOTA_RESET_CATALOG.length} 个 AI 工具重置日历 (.ics)`,
        'success',
      );
    },
    [orderedSources, pinnedKeys, showToast],
  );

  const timeline = useMemo<TimelineEntry[]>(() => {
    let targetSources =
      selectedSource === 'all'
        ? orderedSources
        : orderedSources.filter((s) => s.key === selectedSource);
    if (onlyPinnedTimeline && pinnedSet.size > 0) {
      targetSources = targetSources.filter((s) => pinnedSet.has(s.key.toLowerCase()));
    }
    const list: TimelineEntry[] = [];
    targetSources.forEach((src) => {
      (src.events || []).forEach((event) => {
        list.push({ sourceKey: src.key, sourceLabel: src.label, event });
      });
    });
    return list.sort((a, b) => resetEventTimestamp(b.event) - resetEventTimestamp(a.event));
  }, [orderedSources, selectedSource, onlyPinnedTimeline, pinnedSet]);

  const activeSourceObj = useMemo(
    () => (selectedSource === 'all' ? null : orderedSources.find((s) => s.key === selectedSource) || null),
    [orderedSources, selectedSource],
  );

  const totalEvents = useMemo(
    () => orderedSources.reduce((sum, src) => sum + (src.events?.length || 0), 0),
    [orderedSources],
  );

  const headerFreshness = useMemo(() => {
    let freshestTs = 0;
    let freshestRaw: string | null = null;
    for (const src of orderedSources) {
      const raw = getSourceRealUpdatedAt(src);
      if (!raw) continue;
      const ts = new Date(raw).getTime();
      if (!Number.isNaN(ts) && ts > freshestTs) {
        freshestTs = ts;
        freshestRaw = raw;
      }
    }
    return getResetFreshness(freshestRaw);
  }, [orderedSources]);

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
            <div className="inline-flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${headerFreshness.badgeClass}`}
              >
                <span aria-hidden="true">{headerFreshness.emoji}</span>
                <span>{headerFreshness.label}</span>
              </span>
              {payload?.updatedAt && <span>巡检于 {formatResetTime(payload.updatedAt)}</span>}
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
          <QuotaResetCardGrid
            sources={orderedSources}
            mode="interactive"
            selectedSource={selectedSource}
            onSelect={(key) => setSelectedSource((prev) => (prev === key ? 'all' : key))}
          />

          {/* Pinned Watchlist & RFC 5545 .ics Calendar Exporter */}
          <section
            data-resets-calendar-panel="1"
            className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                  <CalendarPlus className="w-3.5 h-3.5 text-primary-500 shrink-0" />
                  <span>AI 额度重置日历提醒（RFC 5545 .ics）</span>
                  {pinnedKeys.length > 0 && (
                    <span className="rounded-md bg-primary-50 dark:bg-primary-500/15 px-1.5 py-0.5 text-[11px] font-medium text-primary-700 dark:text-primary-300 tabular-nums">
                      已关注 {pinnedKeys.length} 项
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  勾选你常用的 AI 编程 / 对话工具（本地持久化保存），一键导出标准循环{' '}
                  <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-mono text-slate-700 dark:text-slate-200">
                    .ics
                  </code>{' '}
                  日历导入 Apple / Google / Outlook。
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-resets-export-ics-pinned="1"
                  onClick={() => handleExportIcs(pinnedKeys.length > 0 ? 'pinned' : 'all')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary-500 hover:bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  {pinnedKeys.length > 0 ? `导出已关注 (${pinnedKeys.length}) .ics` : '导出全量 .ics 日历'}
                </button>
                {pinnedKeys.length > 0 && (
                  <>
                    <button
                      type="button"
                      data-resets-export-ics-all="1"
                      onClick={() => handleExportIcs('all')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-primary-400 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                    >
                      导出全量 .ics
                    </button>
                    <button
                      type="button"
                      onClick={handleClearPins}
                      className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 px-1.5 py-1"
                    >
                      清空关注
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {QUOTA_RESET_CATALOG.map((tool) => {
                const pinned = pinnedSet.has(tool.key);
                return (
                  <button
                    key={tool.key}
                    type="button"
                    aria-pressed={pinned}
                    data-reset-pin-key={tool.key}
                    onClick={() => handleTogglePin(tool.key, tool.name)}
                    title={`${tool.vendor} · ${tool.cycleLabel}`}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                      pinned
                        ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <Pin className={`w-3 h-3 ${pinned ? 'text-primary-500' : 'opacity-50'}`} />
                    <span>{tool.name}</span>
                  </button>
                );
              })}
            </div>
          </section>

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
              {pinnedKeys.length > 0 && (
                <button
                  type="button"
                  aria-pressed={onlyPinnedTimeline}
                  onClick={() => setOnlyPinnedTimeline((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    onlyPinnedTimeline
                      ? 'border-primary-500 bg-primary-50 text-primary-700 dark:bg-primary-500/15 dark:text-primary-300'
                      : 'border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Pin className="w-3 h-3" />
                  仅看已关注
                </button>
              )}
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              <Radio className="w-3.5 h-3.5 text-primary-500" />
              {activeSourceObj
                ? `${activeSourceObj.label} · 最近检查 ${formatResetTime(activeSourceObj.checkedAt)}`
                : `同步于 ${formatResetTime(payload.updatedAt)}`}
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
                  const status = statusOfReset(event);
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
                          {formatResetTime(ts)}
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
