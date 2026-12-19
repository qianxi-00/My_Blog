/**
 * 个人中心 Tab 5: 我的 AI 对话（云端永久同步，DeepSeek 风格时间分组与批量清理）
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  CheckSquare,
  Cloud,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { ListSkeleton } from '../Skeleton';
import { useConfirm } from '../ConfirmDialog';
import { useToast } from '../Toast';
import {
  MyChatSessionItem,
  batchDeleteChatSessions,
  deleteChatSession,
  getMyChatSessions,
} from '../../api/chat';
import { formatCompactTokens } from '../chat/ChatComposerExtras';
import {
  SESSION_BUCKET_LABELS,
  SESSION_FILTER_OPTIONS,
  SessionBatchDeleteBucket,
  SessionTimeFilter,
  getLocalTzOffsetMinutes,
  groupSessionsByTime,
  parseSessionDate,
} from '../../utils/sessionBuckets';
import { errorText } from '../../utils/errors';

const AiChatsTab: React.FC<{ onAuthError: (e: any) => boolean }> = ({ onAuthError }) => {
  const { showToast } = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [sessions, setSessions] = useState<MyChatSessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [timeFilter, setTimeFilter] = useState<SessionTimeFilter>('all');
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getMyChatSessions();
      setSessions(Array.isArray(data) ? data : []);
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '加载同步对话失败'), 'error');
        setSessions([]);
      }
    } finally {
      setLoading(false);
    }
  }, [onAuthError, showToast]);

  useEffect(() => {
    void fetchSessions();
  }, [fetchSessions]);

  const groups = useMemo(() => groupSessionsByTime(sessions, timeFilter), [sessions, timeFilter]);
  const visibleIds = useMemo(() => groups.flatMap((g) => g.items.map((i) => i.id)), [groups]);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleResume = (session: MyChatSessionItem) => {
    window.dispatchEvent(
      new CustomEvent('poro-open-session', { detail: { sessionId: session.id } })
    );
    showToast(`已在小魄罗中恢复「${session.title || '未命名对话'}」`, 'success');
  };

  const handleDelete = async (session: MyChatSessionItem) => {
    const ok = await confirm({
      title: '删除同步 AI 对话',
      message: `确定要删除「${session.title || '未命名对话'}」吗？删除后跨设备历史记录将一并移除且无法恢复。`,
      confirmText: '删除',
      danger: true,
    });
    if (!ok) return;
    setDeletingId(session.id);
    try {
      await deleteChatSession(session.id);
      setSessions((prev) => prev.filter((item) => item.id !== session.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(session.id);
        return next;
      });
      showToast('同步对话已删除', 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '删除对话失败'), 'error');
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handleBatchDeleteSelected = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const ok = await confirm({
      title: '批量删除同步 AI 对话',
      message: `确定要删除已勾选的 ${ids.length} 条同步对话吗？删除后前后台关联记录与附件将一并清理且无法恢复。`,
      confirmText: `删除 ${ids.length} 条`,
      danger: true,
    });
    if (!ok) return;
    setBatchDeleting(true);
    try {
      const res = await batchDeleteChatSessions({
        session_ids: ids,
        tz_offset_minutes: getLocalTzOffsetMinutes(),
      });
      const deletedSet = new Set(res.deleted_ids);
      setSessions((prev) => prev.filter((item) => !deletedSet.has(item.id)));
      setSelectedIds(new Set());
      setBatchMode(false);
      showToast(res.message || `已批量删除 ${res.deleted_count} 条对话`, 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '批量删除失败'), 'error');
      }
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleBatchDeleteBucket = async (bucket: SessionBatchDeleteBucket, countHint?: number) => {
    const label = SESSION_BUCKET_LABELS[bucket];
    const ok = await confirm({
      title: `批量清理「${label}」`,
      message:
        countHint !== undefined
          ? `确定要批量删除「${label}」中的 ${countHint} 条同步对话吗？删除后无法恢复。`
          : `确定要批量清理「${label}」下的全部同步对话吗？删除后无法恢复。`,
      confirmText: '确认清理',
      danger: true,
    });
    if (!ok) return;
    setBatchDeleting(true);
    try {
      const res = await batchDeleteChatSessions({
        bucket,
        tz_offset_minutes: getLocalTzOffsetMinutes(),
      });
      const deletedSet = new Set(res.deleted_ids);
      setSessions((prev) => prev.filter((item) => !deletedSet.has(item.id)));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        deletedSet.forEach((id) => next.delete(id));
        return next;
      });
      showToast(res.message || `已清理 ${res.deleted_count} 条对话`, 'success');
    } catch (error: any) {
      if (!onAuthError(error)) {
        showToast(errorText(error, '批量清理失败'), 'error');
      }
    } finally {
      setBatchDeleting(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              小魄罗 AI 同步对话
              <span className="ml-2 text-xs font-mono font-normal text-slate-400 tabular-nums">
                ({sessions.length})
              </span>
            </h2>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/25">
              <Cloud className="w-3 h-3" />
              云端永久同步
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            默认按今天 / 近 7 天 / 近一个月 / 近一年归类展示，支持多选或按时间分组一键清理
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {sessions.length > 0 && (
            <>
              <button
                type="button"
                onClick={() => void handleBatchDeleteBucket('empty_or_untitled')}
                disabled={batchDeleting}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-600 dark:text-slate-300 disabled:opacity-50 transition-colors"
              >
                清理无用空会话
              </button>
              <button
                type="button"
                onClick={() => {
                  setBatchMode((prev) => {
                    if (prev) setSelectedIds(new Set());
                    return !prev;
                  });
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors ${
                  batchMode
                    ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                {batchMode ? '退出批量' : '批量管理'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void fetchSessions()}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 hover:bg-slate-100 dark:bg-slate-950 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {/* 时间范围筛选条 + 批量操作条 */}
      {sessions.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            {SESSION_FILTER_OPTIONS.map((opt) => {
              const active = timeFilter === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setTimeFilter(opt.key)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {batchMode && (
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={toggleSelectAllVisible}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {allVisibleSelected ? (
                  <CheckSquare className="w-3.5 h-3.5 text-sky-500" />
                ) : (
                  <Square className="w-3.5 h-3.5" />
                )}
                {allVisibleSelected ? '取消全选' : `全选当前 (${visibleIds.length})`}
              </button>
              <button
                type="button"
                disabled={selectedIds.size === 0 || batchDeleting}
                onClick={() => void handleBatchDeleteSelected()}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-medium disabled:opacity-40 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                删除已选 ({selectedIds.size})
              </button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <ListSkeleton rows={3} />
      ) : sessions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-14 text-center space-y-2.5">
          <Bot className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">暂无同步的 AI 对话</p>
          <p className="text-xs text-slate-400 dark:text-slate-500">
            点击页面角落的小魄罗发起提问，对话记录会自动永久同步到这里
          </p>
          <button
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('poro-ask', {
                  detail: { question: '介绍一下本站最新 AI 热点与专栏内容' },
                })
              )
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            立即唤醒小魄罗
          </button>
        </div>
      ) : groups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 py-10 text-center space-y-2">
          <p className="text-sm text-slate-500 dark:text-slate-400">当前时间范围内没有同步对话</p>
          <button
            type="button"
            onClick={() => setTimeFilter('all')}
            className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
          >
            查看全部时间段
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {groups.map((group) => (
            <div key={group.key} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                    {group.label}
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {group.items.length} 条
                  </span>
                </div>
                <button
                  type="button"
                  disabled={batchDeleting}
                  onClick={() => void handleBatchDeleteBucket(group.key, group.items.length)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  清空「{group.label}」
                </button>
              </div>
              {group.items.map((item) => {
                const tokens = item.last_context_tokens || 0;
                const pct = Math.min(100, Math.round((tokens / 500_000) * 100));
                const checked = selectedIds.has(item.id);
                const updatedDate = parseSessionDate(item.updated_at || item.created_at);
                return (
                  <div
                    key={item.id}
                    className={`cv-auto-compact rounded-xl border p-4 transition-colors ${
                      checked
                        ? 'border-sky-400 dark:border-sky-500/60 bg-sky-50/40 dark:bg-sky-500/10'
                        : 'border-slate-200/80 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        {batchMode && (
                          <button
                            type="button"
                            onClick={() => toggleSelect(item.id)}
                            aria-label={checked ? '取消选择' : '选择对话'}
                            className="mt-0.5 shrink-0 text-slate-400 hover:text-sky-600 dark:hover:text-sky-400"
                          >
                            {checked ? (
                              <CheckSquare className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                            ) : (
                              <Square className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {item.title || '未命名对话'}
                            </h3>
                            {item.enable_thinking && (
                              <span className="px-1.5 py-0.5 rounded border border-indigo-200/80 dark:border-indigo-500/25 bg-indigo-50 dark:bg-indigo-500/10 text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                                深度思考
                              </span>
                            )}
                            {item.enable_web_search && (
                              <span className="px-1.5 py-0.5 rounded border border-sky-200/80 dark:border-sky-500/25 bg-sky-50 dark:bg-sky-500/10 text-[10px] font-medium text-sky-700 dark:text-sky-300">
                                联网搜索
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 flex-wrap text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                            <span>{item.message_count} 条消息</span>
                            <span className="text-slate-300 dark:text-slate-700">·</span>
                            <span className="font-mono text-[11.5px]">
                              上下文 {formatCompactTokens(tokens)} / 500K ({pct}%)
                            </span>
                            <span className="text-slate-300 dark:text-slate-700">·</span>
                            <span>
                              更新于{' '}
                              {updatedDate
                                ? updatedDate.toLocaleString('zh-CN', {
                                    month: 'numeric',
                                    day: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : '刚刚'}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleResume(item)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-xs font-medium transition-colors"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          继续对话
                        </button>
                        <button
                          type="button"
                          disabled={deletingId === item.id}
                          onClick={() => void handleDelete(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200/80 dark:border-rose-900/50 bg-rose-50 dark:bg-rose-950/30 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/60 disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          删除
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {confirmDialog}
    </div>
  );
};

export default AiChatsTab;
